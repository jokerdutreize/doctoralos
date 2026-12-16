import datetime

from django.utils import timezone
from rest_framework import serializers
from rest_framework.exceptions import PermissionDenied

from accounts import rbac
from .models import DataQualityFlag, Patient, PatientTimepoint, PatientAssignment


# ── Field groups ──────────────────────────────────────────────────────────────
# Editing each group requires its own permission; reading CLINICAL_FIELDS
# requires patients.view_clinical (receptionists see demographics only).
DEMOGRAPHIC_FIELDS = [
    "patient_id", "mrn", "hospitalization_number",
    "name", "first_name", "last_name", "date_of_birth", "sex", "age",
    "blood_type", "nationality", "phone", "address",
    "emergency_contact_name", "emergency_contact_phone", "emergency_contact_relation",
    "insurance_provider", "insurance_number",
    "department", "admission_date", "discharge_date",
]
CLINICAL_FIELDS = [
    "status", "operation_date", "date_of_death", "last_followup_date",
    "diagnosis_pathological", "diagnosis_etiological", "diagnosis_coexisting",
    "bmi", "meld_score", "child_pugh_score", "child_pugh_category",
    "cold_ischemia_time", "warm_ischemia_time", "operative_time", "anhepatic_phase_time",
    "intraoperative_bleeding", "intubation_time", "icu_days", "postop_hospital_days",
    "transplant_program", "graft_type", "donor_type",
    "graft_weight", "recipient_weight", "grwr", "graft_volume", "estimated_regeneration",
    "surgeon", "surgical_team", "transplant_center", "transplant_type",
    "rolf_days", "split_composition", "split_etiology", "preop_complications",
]
# Extra read-only clinical keys that are not model fields
CLINICAL_DERIVED = ["is_critical", "timepoints", "data_quality_flags"]


def _user(serializer):
    request = serializer.context.get("request")
    return getattr(request, "user", None)


class ClinicalVisibilityMixin:
    """Remove clinical data from the output for users without patients.view_clinical."""

    def to_representation(self, instance):
        data = super().to_representation(instance)
        user = _user(self)
        if user is not None and not rbac.has_perm(user, "patients.view_clinical"):
            for f in CLINICAL_FIELDS + CLINICAL_DERIVED:
                data.pop(f, None)
        return data


def _name(user):
    return user.get_full_name() if user else None


class PatientTimepointSerializer(serializers.ModelSerializer):
    timepoint_label = serializers.CharField(source="get_timepoint_display", read_only=True)

    class Meta:
        model   = PatientTimepoint
        exclude = ["patient"]


class PatientListSerializer(ClinicalVisibilityMixin, serializers.ModelSerializer):
    """Compact — used in list, search, and global search results."""
    sex_display         = serializers.ReadOnlyField()
    is_critical         = serializers.ReadOnlyField()
    primary_doctor_name = serializers.SerializerMethodField()

    class Meta:
        model  = Patient
        fields = [
            "id", "patient_id", "mrn", "name", "sex", "sex_display",
            "age", "status", "operation_date",
            "hospitalization_number",
            "bmi", "meld_score", "child_pugh_score", "child_pugh_category",
            "cold_ischemia_time", "icu_days",
            # Transplant program (new architecture)
            "transplant_program", "graft_type", "donor_type",
            "grwr", "estimated_regeneration",
            # Legacy
            "transplant_type",
            "primary_doctor", "primary_doctor_name",
            "department", "is_critical",
            # Lifecycle
            "is_archived", "archived_at", "created_at", "updated_at",
        ]

    def get_primary_doctor_name(self, obj):
        return _name(obj.primary_doctor)


class DataQualityFlagSerializer(serializers.ModelSerializer):
    resolved_by_name = serializers.SerializerMethodField()

    class Meta:
        model = DataQualityFlag
        fields = ["id", "field", "code", "severity", "recorded_value", "source_value", "description",
                  "detected_by", "detected_at", "status", "resolved_by_name", "resolved_at", "resolution_note"]
        read_only_fields = fields

    def get_resolved_by_name(self, obj):
        return obj.resolved_by.get_full_name() if obj.resolved_by else None


class PatientDetailSerializer(ClinicalVisibilityMixin, serializers.ModelSerializer):
    """Full serializer — includes timepoints and doctor name."""
    sex_display         = serializers.ReadOnlyField()
    is_critical         = serializers.ReadOnlyField()
    timepoints          = PatientTimepointSerializer(many=True, read_only=True)
    data_quality_flags  = serializers.SerializerMethodField()
    primary_doctor_name = serializers.SerializerMethodField()
    department_name     = serializers.SerializerMethodField()
    created_by_name     = serializers.SerializerMethodField()
    updated_by_name     = serializers.SerializerMethodField()
    archived_by_name    = serializers.SerializerMethodField()

    class Meta:
        model  = Patient
        fields = "__all__"

    def get_data_quality_flags(self, obj):
        return DataQualityFlagSerializer(obj.data_quality_flags.filter(status="open")
                                         .order_by("severity", "field"), many=True).data

    def get_primary_doctor_name(self, obj):
        return _name(obj.primary_doctor)

    def get_department_name(self, obj):
        return obj.department.name if obj.department else None

    def get_created_by_name(self, obj):
        return _name(obj.created_by)

    def get_updated_by_name(self, obj):
        return _name(obj.updated_by)

    def get_archived_by_name(self, obj):
        return _name(obj.archived_by)


class PatientWriteSerializer(serializers.ModelSerializer):
    """
    Create / update. Field-level authorization:
      * demographic fields  → patients.edit_demographics (or patients.create on create)
      * clinical fields     → patients.edit_clinical
    primary_doctor is only accepted on create, and only from users holding
    patients.assign — reassignment has its own audited endpoint.
    """
    patient_id = serializers.CharField(max_length=20, required=False, allow_blank=True)
    name       = serializers.CharField(max_length=120, required=False, allow_blank=True)

    class Meta:
        model  = Patient
        fields = DEMOGRAPHIC_FIELDS + CLINICAL_FIELDS + ["primary_doctor"]
        extra_kwargs = {"primary_doctor": {"required": False, "allow_null": True}}

    # ── authorization ────────────────────────────────────────────────────────
    def _check_field_permissions(self, keys: set):
        user = _user(self)
        perms = rbac.effective_permissions(user)
        denied = []
        demo = keys & set(DEMOGRAPHIC_FIELDS)
        clin = keys & set(CLINICAL_FIELDS)
        if self.instance is None:
            if "patients.create" not in perms:
                raise PermissionDenied("You are not allowed to register patients.")
        elif demo and "patients.edit_demographics" not in perms:
            denied += sorted(demo)
        if clin and "patients.edit_clinical" not in perms:
            denied += sorted(clin)
        if "primary_doctor" in keys:
            if self.instance is not None:
                raise serializers.ValidationError(
                    {"primary_doctor": "Use the assign endpoint to change the assigned doctor."})
            if "patients.assign" not in perms:
                denied.append("primary_doctor")
        if denied:
            raise PermissionDenied(
                "You are not allowed to modify: " + ", ".join(denied))

    # ── field validation ─────────────────────────────────────────────────────
    def validate_patient_id(self, value):
        value = (value or "").strip()
        if not value:
            return value
        qs = Patient.objects.filter(patient_id__iexact=value)
        if self.instance:
            qs = qs.exclude(pk=self.instance.pk)
        if qs.exists():
            raise serializers.ValidationError("This patient ID is already in use.")
        return value

    def validate_date_of_birth(self, value):
        if value and value > timezone.now().date():
            raise serializers.ValidationError("Date of birth cannot be in the future.")
        if value and value < datetime.date(1900, 1, 1):
            raise serializers.ValidationError("Date of birth is not plausible.")
        return value

    def validate_primary_doctor(self, value):
        if value is not None and (value.role not in rbac.DOCTOR_ROLES or not value.is_active):
            raise serializers.ValidationError("Patients can only be assigned to active doctors.")
        return value

    RANGES = {
        "age": (0, 120), "meld_score": (6, 40), "child_pugh_score": (5, 15),
        "bmi": (8, 80), "grwr": (0, 10), "estimated_regeneration": (0, 200),
        "icu_days": (0, 365), "postop_hospital_days": (0, 1000),
    }

    def validate(self, attrs):
        keys = set(self.initial_data.keys()) & set(self.Meta.fields)
        self._check_field_permissions(keys)

        for field, (lo, hi) in self.RANGES.items():
            v = attrs.get(field)
            if v is not None and not (lo <= v <= hi):
                raise serializers.ValidationError({field: f"Must be between {lo} and {hi}."})

        adm = attrs.get("admission_date", getattr(self.instance, "admission_date", None))
        dis = attrs.get("discharge_date", getattr(self.instance, "discharge_date", None))
        if adm and dis and dis < adm:
            raise serializers.ValidationError({"discharge_date": "Discharge cannot precede admission."})

        # Follow-up dates must be consistent with the outcome and the operation.
        today  = timezone.now().date()
        op     = attrs.get("operation_date", getattr(self.instance, "operation_date", None))
        status = attrs.get("status", getattr(self.instance, "status", "")) or ""
        death  = attrs.get("date_of_death", getattr(self.instance, "date_of_death", None))
        last   = attrs.get("last_followup_date", getattr(self.instance, "last_followup_date", None))
        for field, value in (("date_of_death", death), ("last_followup_date", last)):
            if value and value > today:
                raise serializers.ValidationError({field: "Cannot be in the future."})
            if value and op and value < op:
                raise serializers.ValidationError({field: "Cannot precede the operation date."})
        if death and status != "Dead":
            raise serializers.ValidationError({"date_of_death": "Set the status to Dead to record a date of death."})
        if death and last and last > death:
            raise serializers.ValidationError({"last_followup_date": "Cannot be after the date of death."})

        # Compose / require a display name
        first = attrs.get("first_name", getattr(self.instance, "first_name", "")) or ""
        last  = attrs.get("last_name", getattr(self.instance, "last_name", "")) or ""
        name  = (attrs.get("name") if "name" in attrs else getattr(self.instance, "name", "")) or ""
        if not name.strip():
            name = f"{first} {last}".strip()
            if not name:
                raise serializers.ValidationError({"name": "A patient name is required."})
            attrs["name"] = name
        elif "name" in attrs:
            attrs["name"] = name.strip()

        if self.instance is None and not attrs.get("patient_id"):
            attrs["patient_id"] = _next_patient_id()
        elif "patient_id" in attrs and not attrs["patient_id"]:
            attrs.pop("patient_id")     # blank on update → keep existing
        return attrs


def _next_patient_id() -> str:
    year = timezone.now().year
    prefix = f"DTL-{year}-"
    n = Patient.objects.filter(patient_id__startswith=prefix).count() + 1
    while Patient.objects.filter(patient_id=f"{prefix}{n:04d}").exists():
        n += 1
    return f"{prefix}{n:04d}"


class PatientAssignmentSerializer(serializers.ModelSerializer):
    doctor_name      = serializers.SerializerMethodField()
    assigned_by_name = serializers.SerializerMethodField()

    class Meta:
        model  = PatientAssignment
        fields = ["id", "doctor", "doctor_name", "assigned_by", "assigned_by_name",
                  "assigned_at", "ended_at", "note"]

    def get_doctor_name(self, obj):
        return _name(obj.doctor)

    def get_assigned_by_name(self, obj):
        return _name(obj.assigned_by) or ("System" if obj.assigned_by_id is None else None)
