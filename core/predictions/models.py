from django.conf import settings
from django.db import models


class PredictionRecord(models.Model):
    """
    A model output that was actually computed for a patient. A new row is
    written only when the prediction changes (different inputs or model
    version); re-viewing an unchanged prediction just refreshes
    ``last_computed_at``. History is therefore real and never back-filled.
    """
    RISK_TYPES = [
        ("mortality", "Mortality"),
        ("rejection", "Rejection"),
        ("infection", "Infection"),
    ]

    patient          = models.ForeignKey("patients.Patient", on_delete=models.CASCADE,
                                         related_name="prediction_records")
    risk_type        = models.CharField(max_length=20, choices=RISK_TYPES, db_index=True)
    probability      = models.FloatField()
    risk_band        = models.CharField(max_length=10)
    inputs           = models.JSONField(default=dict)     # {feature: value} used for this prediction
    contributions    = models.JSONField(default=list)     # attribution snapshot
    model_version    = models.CharField(max_length=64)
    trigger          = models.CharField(max_length=20, default="view")   # view | data_update
    computed_by      = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL,
                                         null=True, blank=True, related_name="+")
    created_at       = models.DateTimeField(auto_now_add=True, db_index=True)
    last_computed_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["created_at", "id"]
        indexes  = [models.Index(fields=["patient", "risk_type", "created_at"])]
        verbose_name = "Prediction record"

    def __str__(self):
        return f"{self.patient.patient_id} {self.risk_type} {self.probability:.3f} @ {self.created_at:%Y-%m-%d}"
