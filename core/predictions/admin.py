from django.contrib import admin
from .models import PredictionRecord


@admin.register(PredictionRecord)
class PredictionRecordAdmin(admin.ModelAdmin):
    list_display  = ["patient", "risk_type", "probability", "risk_band", "model_version", "trigger", "created_at"]
    list_filter   = ["risk_type", "risk_band", "trigger"]
    search_fields = ["patient__patient_id", "patient__name"]
    readonly_fields = [f.name for f in PredictionRecord._meta.fields]
