from rest_framework import viewsets, filters
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from accounts import rbac
from accounts.permissions import HasPerm
from audit.utils import diff, log_action, snapshot
from .models import ClinicalEvent
from .serializers import ClinicalEventSerializer, ClinicalEventListSerializer


class ClinicalEventViewSet(viewsets.ModelViewSet):
    """
    GET  /api/clinical/events/           events of accessible patients (filterable)
    GET  /api/clinical/events/:id/       single event with subtype
    POST /api/clinical/events/           create event          (patients.edit_clinical)
    GET  /api/clinical/events/patient/:pid/timeline/  patient timeline

    Reading requires patients.view_clinical; writing requires
    patients.edit_clinical and access to the event's patient.
    """
    filter_backends = [filters.SearchFilter, filters.OrderingFilter]
    search_fields   = ["patient__patient_id", "patient__name", "description"]
    ordering_fields = ["timestamp", "event_type"]
    ordering        = ["-timestamp"]

    def get_permissions(self):
        write = self.action in ("create", "update", "partial_update", "destroy")
        perm = "patients.edit_clinical" if write else "patients.view_clinical"
        return [IsAuthenticated(), HasPerm(perm)()]

    def get_queryset(self):
        return ClinicalEvent.objects.select_related(
            "patient", "doctor",
            "lab_result", "diagnosis", "prescription",
            "imaging_study", "procedure", "clinical_note", "vitals",
        ).filter(rbac.accessible_patient_filter(self.request.user))

    def get_serializer_class(self):
        if self.action == "list":
            return ClinicalEventListSerializer
        return ClinicalEventSerializer

    def _check_patient(self, serializer):
        patient = serializer.validated_data.get("patient")
        if patient is not None and not rbac.accessible_patients(self.request.user).filter(pk=patient.pk).exists():
            raise PermissionDenied("You do not have access to this patient.")

    def perform_create(self, serializer):
        self._check_patient(serializer)
        event = serializer.save(doctor=serializer.validated_data.get("doctor") or self.request.user)
        log_action(self.request, "CREATE", event,
                   f"Added {event.get_event_type_display().lower()} for patient {event.patient.patient_id}")

    def perform_update(self, serializer):
        self._check_patient(serializer)
        before = snapshot(serializer.instance)
        event = serializer.save()
        log_action(self.request, "UPDATE", event, changes=diff(before, snapshot(event)), description=
                   f"Updated {event.get_event_type_display().lower()} for patient {event.patient.patient_id}")

    def perform_destroy(self, instance):
        desc = f"Deleted {instance.get_event_type_display().lower()} for patient {instance.patient.patient_id}"
        pk, patient_pk, before = instance.pk, instance.patient_id, snapshot(instance)
        instance.delete()
        log_action(self.request, "DELETE", ("ClinicalEvent", pk), desc, patient=patient_pk,
                   changes={k: [v, None] for k, v in before.items() if v not in (None, "")})

    @action(detail=False, methods=["get"], url_path=r"patient/(?P<patient_id>[^/.]+)/timeline")
    def patient_timeline(self, request, patient_id=None):
        qs = self.get_queryset().filter(patient__patient_id=patient_id)
        event_type = request.query_params.get("type")
        if event_type:
            qs = qs.filter(event_type=event_type)
        page = self.paginate_queryset(qs)
        if page is not None:
            return self.get_paginated_response(
                ClinicalEventSerializer(page, many=True).data
            )
        return Response(ClinicalEventSerializer(qs, many=True).data)
