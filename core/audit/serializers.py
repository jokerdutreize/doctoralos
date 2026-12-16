from rest_framework import serializers
from .models import AuditLog


class AuditLogSerializer(serializers.ModelSerializer):
    user_email    = serializers.SerializerMethodField()
    user_name     = serializers.SerializerMethodField()
    action_display = serializers.CharField(source="get_action_display", read_only=True)
    # Role at the time of the action; None for entries written before it was recorded.
    user_role      = serializers.SerializerMethodField()
    patient_label  = serializers.SerializerMethodField()

    class Meta:
        model   = AuditLog
        fields  = ["id", "user", "user_email", "user_name", "user_role", "action", "action_display",
                   "resource_type", "resource_id", "timestamp", "ip_address",
                   "changes", "description", "patient_ref", "patient_label"]
        read_only_fields = fields

    def get_user_name(self, obj):
        if obj.user:
            return obj.user.get_full_name()
        return obj.actor_email or "System"

    def get_user_email(self, obj):
        return obj.actor_email or (obj.user.email if obj.user else None)

    def get_user_role(self, obj):
        return obj.actor_role or None

    def get_patient_label(self, obj):
        labels = self.context.get("patient_labels") or {}
        return labels.get(obj.patient_ref) if obj.patient_ref else None
