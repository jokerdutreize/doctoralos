from django.contrib import admin
from .models import Patient, PatientAssignment


@admin.register(Patient)
class PatientAdmin(admin.ModelAdmin):
    list_display  = ["patient_id", "name", "sex_display", "age", "status",
                     "operation_date", "meld_score", "child_pugh_category",
                     "primary_doctor", "is_archived"]
    list_filter   = ["status", "sex", "child_pugh_category", "is_archived"]
    search_fields = ["patient_id", "name"]
    ordering      = ["patient_id"]
    readonly_fields = ["created_at", "updated_at", "created_by", "updated_by",
                       "archived_at", "archived_by"]


@admin.register(PatientAssignment)
class PatientAssignmentAdmin(admin.ModelAdmin):
    list_display  = ["patient", "doctor", "assigned_by", "assigned_at", "ended_at"]
    search_fields = ["patient__patient_id", "patient__name", "doctor__email"]
    readonly_fields = ["assigned_at"]
