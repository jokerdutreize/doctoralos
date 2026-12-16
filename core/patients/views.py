from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from rest_framework import viewsets, filters, status
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from accounts import rbac
from accounts.models import User
from accounts.permissions import HasPerm, IsSuperAdmin
from audit.utils import log_action, diff
from .models import DataQualityFlag, Patient, PatientTimepoint
from .serializers import (
    PatientListSerializer, PatientDetailSerializer, PatientTimepointSerializer,
    PatientWriteSerializer, PatientAssignmentSerializer, DataQualityFlagSerializer,
    DEMOGRAPHIC_FIELDS, CLINICAL_FIELDS,
)
from .services.assignment import assign_patient, AssignmentError
from .services.clinical_summary import generate_clinical_summary
from .services.patient_record import medical_history, research_profile


class PatientViewSet(viewsets.ModelViewSet):
    """
    Every query starts from rbac.accessible_patients(user): doctors only ever
    see their assigned patients; records outside scope return 404.

    GET    /api/patients/                    paginated list
        ?search=  ?program=  ?donor=  ?graft=  ?risk=critical|high
        ?doctor=<id>|unassigned   ?status=   ?archived=include|only
    POST   /api/patients/                    register        (patients.create)
    GET    /api/patients/{pk}/               detail
    PATCH  /api/patients/{pk}/               update          (edit_demographics / edit_clinical)
    DELETE /api/patients/{pk}/               permanent delete (super admin, archived only)
    POST   /api/patients/{pk}/archive/       soft delete     (patients.archive)
    POST   /api/patients/{pk}/restore/       undo archive    (patients.archive)
    POST   /api/patients/{pk}/assign/        {doctor: id|null, note}  (patients.assign)
    POST   /api/patients/bulk-assign/        {patients: [ids], doctor, note}
    GET    /api/patients/{pk}/assignments/   assignment history
    GET    /api/patients/search/?q=          quick search (top 50)
    GET    /api/patients/critical/           critical patients
    GET    /api/patients/{pk}/timepoints/    (patients.view_clinical)
    GET    /api/patients/{pk}/clinical-summary/ (patients.view_clinical)
    GET    /api/patients/{pk}/medical-history/  (patients.view_clinical)
    GET    /api/patients/{pk}/research/         (patients.view_clinical)
    """
    filter_backends = [filters.SearchFilter, filters.OrderingFilter]
    search_fields   = ["patient_id", "mrn", "name", "status", "child_pugh_category",
                       "primary_doctor__first_name", "primary_doctor__last_name"]
    ordering_fields = ["patient_id", "name", "age", "operation_date", "status",
                       "meld_score", "child_pugh_score", "created_at", "updated_at",
                       "primary_doctor__last_name"]
    ordering = ["patient_id"]
    http_method_names = ["get", "post", "patch", "delete", "head", "options"]

    ACTION_PERMS = {
        "create":           [HasPerm("patients.create")],
        "partial_update":   [HasPerm("patients.edit_demographics", "patients.edit_clinical", any_of=True)],
        "destroy":          [IsSuperAdmin],
        "archive":          [HasPerm("patients.archive")],
        "restore":          [HasPerm("patients.archive")],
        "assign":           [HasPerm("patients.assign")],
        "bulk_assign":      [HasPerm("patients.assign")],
        "timepoints":       [HasPerm("patients.view_clinical")],
        "medical_history":  [HasPerm("patients.view_clinical")],
        "research":         [HasPerm("patients.view_clinical")],
        "resolve_flag":     [HasPerm("patients.view_clinical"), HasPerm("patients.edit_clinical")],
        "clinical_summary": [HasPerm("patients.view_clinical")],
    }

    def get_permissions(self):
        classes = [IsAuthenticated] + self.ACTION_PERMS.get(self.action, [])
        return [c() for c in classes]

    # ── querysets ────────────────────────────────────────────────────────────
    def get_queryset(self):
        user   = self.request.user
        params = self.request.query_params
        archived = params.get("archived")
        # Detail actions may target archived records (restore, delete, view);
        # accessible_patients only honours this for users holding patients.archive.
        include_archived = self.detail or archived in ("include", "only")
        qs = rbac.accessible_patients(user, include_archived=include_archived)
        qs = qs.select_related("primary_doctor")

        if self.detail:
            return qs
        if archived == "only":
            qs = qs.filter(is_archived=True)

        if program := params.get("program"):
            qs = qs.filter(transplant_program=program)
        if donor := params.get("donor"):
            qs = qs.filter(donor_type=donor)
        if graft := params.get("graft"):
            qs = qs.filter(graft_type=graft)
        if st := params.get("status"):
            qs = qs.filter(status=st)
        doctor = params.get("doctor")
        if doctor == "unassigned":
            qs = qs.filter(primary_doctor__isnull=True)
        elif doctor and doctor.isdigit():
            qs = qs.filter(primary_doctor_id=int(doctor))

        risk = params.get("risk")
        if risk == "critical":
            qs = qs.filter(Q(child_pugh_category="C") | Q(meld_score__gte=30))
        elif risk == "high":
            qs = qs.filter(Q(child_pugh_category="C") | Q(meld_score__gte=25))
        return qs

    def get_serializer_class(self):
        if self.action in ("create", "partial_update"):
            return PatientWriteSerializer
        if self.action == "retrieve":
            return PatientDetailSerializer
        return PatientListSerializer

    def _detail(self, patient, code=status.HTTP_200_OK):
        patient = Patient.objects.select_related(
            "primary_doctor", "department", "created_by", "updated_by", "archived_by",
        ).get(pk=patient.pk)
        return Response(PatientDetailSerializer(patient, context=self.get_serializer_context()).data,
                        status=code)

    # ── CRUD ─────────────────────────────────────────────────────────────────
    @transaction.atomic
    def create(self, request, *args, **kwargs):
        ser = self.get_serializer(data=request.data)
        ser.is_valid(raise_exception=True)
        user = request.user
        doctor = ser.validated_data.pop("primary_doctor", None)
        if doctor is None and user.role in rbac.DOCTOR_ROLES:
            doctor = user   # a doctor registering a patient becomes its doctor
        patient = ser.save(created_by=user, updated_by=user)
        log_action(request, "CREATE", patient,
                   f"Registered patient {patient.patient_id} ({patient.name})",
                   changes={k: [None, str(v)] for k, v in ser.validated_data.items() if v not in (None, "")})
        if doctor is not None:
            assign_patient(patient, doctor, by=user, request=request, note="Assigned at registration")
        return self._detail(patient, status.HTTP_201_CREATED)

    @transaction.atomic
    def partial_update(self, request, *args, **kwargs):
        patient = self.get_object()
        if patient.is_archived:
            raise ValidationError({"detail": "Archived patients are read-only. Restore the record first."})
        ser = self.get_serializer(patient, data=request.data, partial=True)
        ser.is_valid(raise_exception=True)
        fields = list(ser.validated_data.keys())
        before = {f: getattr(patient, f) for f in fields}
        patient = ser.save(updated_by=request.user)
        changes = diff(before, {f: getattr(patient, f) for f in fields})
        if changes:
            groups = []
            if set(changes) & set(DEMOGRAPHIC_FIELDS):
                groups.append("demographics")
            if set(changes) & set(CLINICAL_FIELDS):
                groups.append("clinical data")
            log_action(request, "UPDATE", patient,
                       f"Updated {' and '.join(groups)} of patient {patient.patient_id} ({patient.name})",
                       changes=changes)
            # Model inputs changed → store the new prediction in the risk history
            from predictions.model_loader import model_available, _load_model
            if model_available() and set(changes) & set(_load_model()["features"]):
                from predictions.services import refresh_after_update
                refresh_after_update(patient, request.user)
        return self._detail(patient)

    def update(self, request, *args, **kwargs):
        return self.partial_update(request, *args, **kwargs)

    def destroy(self, request, *args, **kwargs):
        patient = self.get_object()
        if not patient.is_archived:
            raise ValidationError({"detail": "Archive the patient before deleting it permanently."})
        label = f"{patient.patient_id} ({patient.name})"
        pk = patient.pk
        patient.delete()
        log_action(request, "DELETE", ("Patient", pk), f"Permanently deleted patient {label}")
        return Response(status=status.HTTP_204_NO_CONTENT)

    @action(detail=True, methods=["post"])
    def archive(self, request, pk=None):
        patient = self.get_object()
        if not patient.is_archived:
            reason = str(request.data.get("reason", ""))[:500]
            patient.is_archived = True
            patient.archived_at = timezone.now()
            patient.archived_by = request.user
            patient.updated_by  = request.user
            patient.save(update_fields=["is_archived", "archived_at", "archived_by", "updated_by", "updated_at"])
            log_action(request, "ARCHIVE", patient,
                       f"Archived patient {patient.patient_id} ({patient.name})",
                       changes={"reason": reason} if reason else {})
        return self._detail(patient)

    @action(detail=True, methods=["post"])
    def restore(self, request, pk=None):
        patient = self.get_object()
        if patient.is_archived:
            patient.is_archived = False
            patient.archived_at = None
            patient.archived_by = None
            patient.updated_by  = request.user
            patient.save(update_fields=["is_archived", "archived_at", "archived_by", "updated_by", "updated_at"])
            log_action(request, "RESTORE", patient,
                       f"Restored patient {patient.patient_id} ({patient.name})")
        return self._detail(patient)

    # ── assignment ───────────────────────────────────────────────────────────
    def _doctor_from(self, data):
        doctor_id = data.get("doctor")
        if doctor_id in (None, "", "null"):
            return None
        try:
            return User.objects.get(pk=int(doctor_id))
        except (User.DoesNotExist, ValueError, TypeError):
            raise ValidationError({"doctor": "Doctor not found."})

    @action(detail=True, methods=["post"])
    def assign(self, request, pk=None):
        patient = self.get_object()
        if patient.is_archived:
            raise ValidationError({"detail": "Archived patients cannot be reassigned."})
        doctor = self._doctor_from(request.data)
        try:
            assign_patient(patient, doctor, by=request.user, request=request,
                           note=str(request.data.get("note", "")))
        except AssignmentError as exc:
            raise ValidationError({"doctor": str(exc)})
        return self._detail(patient)

    @action(detail=False, methods=["post"], url_path="bulk-assign")
    @transaction.atomic
    def bulk_assign(self, request):
        ids = request.data.get("patients")
        if not isinstance(ids, list) or not ids or len(ids) > 500:
            raise ValidationError({"patients": "Provide a list of 1–500 patient ids."})
        doctor = self._doctor_from(request.data)
        patients = list(rbac.accessible_patients(request.user).filter(pk__in=ids))
        if len(patients) != len(set(ids)):
            raise ValidationError({"patients": "Some patients were not found or are not accessible."})
        changed = 0
        try:
            for p in patients:
                changed += assign_patient(p, doctor, by=request.user, request=request,
                                          note=str(request.data.get("note", "")))
        except AssignmentError as exc:
            raise ValidationError({"doctor": str(exc)})
        return Response({"updated": changed, "total": len(patients)})

    @action(detail=True, methods=["get"])
    def assignments(self, request, pk=None):
        patient = self.get_object()
        qs = patient.assignments.select_related("doctor", "assigned_by")
        return Response(PatientAssignmentSerializer(qs, many=True).data)

    # ── read-only helpers (pre-existing endpoints, now scoped) ───────────────
    @action(detail=False, methods=["get"], url_path="search")
    def search(self, request):
        """Quick search: /api/patients/search/?q=garcia"""
        q  = request.query_params.get("q", "").strip()
        qs = rbac.accessible_patients(request.user).select_related("primary_doctor")
        if q:
            qs = qs.filter(
                Q(name__icontains=q)            |
                Q(patient_id__icontains=q)      |
                Q(mrn__icontains=q)             |
                Q(status__iexact=q)             |
                Q(child_pugh_category__iexact=q)
            )
        results = qs[:50]
        return Response({
            "results": PatientListSerializer(results, many=True, context=self.get_serializer_context()).data,
            "count":   qs.count(),
        })

    @action(detail=True, methods=["get"], url_path="timepoints")
    def timepoints(self, request, pk=None):
        patient = self.get_object()
        qs = PatientTimepoint.objects.filter(patient=patient)
        return Response(PatientTimepointSerializer(qs, many=True).data)

    @action(detail=True, methods=["get"], url_path="clinical-summary")
    def clinical_summary(self, request, pk=None):
        patient = self.get_object()
        return Response(generate_clinical_summary(patient))

    @action(detail=True, methods=["get"], url_path="medical-history")
    def medical_history(self, request, pk=None):
        """GET /api/patients/{pk}/medical-history/ — chronological record from recorded data."""
        return Response(medical_history(self.get_object()))

    @action(detail=True, methods=["get"], url_path="research")
    def research(self, request, pk=None):
        """GET /api/patients/{pk}/research/ — patient-level research variables, outcome, eligibility."""
        return Response(research_profile(self.get_object()))

    @action(detail=True, methods=["post"], url_path=r"data-quality/(?P<flag_id>\d+)/resolve")
    def resolve_flag(self, request, pk=None, flag_id=None):
        """
        Record a clinician's decision on a data-quality flag. The patient value
        itself is corrected (if needed) through the normal, audited edit; this
        only documents the decision. A note is mandatory.
        """
        patient = self.get_object()
        flag = DataQualityFlag.objects.filter(pk=flag_id, patient=patient).first()
        if flag is None:
            return Response({"detail": "Not found."}, status=status.HTTP_404_NOT_FOUND)
        if flag.status != "open":
            raise ValidationError({"status": f"This flag was already marked {flag.status}; that decision is kept."})
        new_status = request.data.get("status")
        note = (request.data.get("note") or "").strip()
        if new_status not in ("confirmed", "corrected", "dismissed"):
            raise ValidationError({"status": "Choose confirmed, corrected or dismissed."})
        if not note:
            raise ValidationError({"note": "Explain the decision (source checked, value verified, ...)."})
        current = getattr(patient, flag.field, "")
        current = "" if current is None else str(current)
        if new_status == "corrected" and current == flag.recorded_value:
            raise ValidationError({"status": "The recorded value is unchanged. Edit the patient record first, "
                                             "then mark the flag as corrected."})
        old_status = flag.status
        flag.status, flag.resolution_note = new_status, note
        flag.resolved_by, flag.resolved_at = request.user, timezone.now()
        flag.save()
        log_action(request, "UPDATE", ("DataQualityFlag", flag.pk),
                   f"Data-quality flag {flag.code} on {flag.field} of patient {patient.patient_id} marked {new_status}",
                   changes={"status": [old_status, new_status], "note": [None, note],
                            "value": [flag.recorded_value, current]},
                   patient=patient)
        return Response(DataQualityFlagSerializer(flag).data)


    @action(detail=False, methods=["get"], url_path="critical")
    def critical(self, request):
        """Critical patients: Child-Pugh C or MELD ≥ 25, ordered by severity."""
        if not rbac.has_perm(request.user, "patients.view_clinical"):
            raise PermissionDenied("Clinical data access required.")
        try:
            limit = max(1, min(int(request.query_params.get("limit", 15)), 200))
        except ValueError:
            limit = 15
        qs = rbac.accessible_patients(request.user).filter(
            Q(child_pugh_category="C") | Q(meld_score__gte=25)
        ).order_by("-meld_score", "-child_pugh_score")
        return Response({
            "results": PatientListSerializer(qs[:limit], many=True, context=self.get_serializer_context()).data,
            "count":   qs.count(),
        })
