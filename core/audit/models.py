from django.conf import settings
from django.core.exceptions import PermissionDenied
from django.db import models


class AuditLogQuerySet(models.QuerySet):
    """Audit entries are append-only: bulk updates and deletes are refused."""

    def update(self, **kwargs):
        raise PermissionDenied("Audit log entries cannot be modified.")

    def delete(self):
        raise PermissionDenied("Audit log entries cannot be deleted.")


class AuditLog(models.Model):
    ACTION_CHOICES = [
        ("CREATE", "Create"),
        ("READ",   "Read"),
        ("UPDATE", "Update"),
        ("DELETE", "Delete"),
        ("LOGIN",  "Login"),
        ("LOGOUT", "Logout"),
        ("EXPORT", "Export"),
        ("ARCHIVE",     "Archive"),
        ("RESTORE",     "Restore"),
        ("ASSIGN",      "Assign"),
        ("ACTIVATE",    "Activate"),
        ("DEACTIVATE",  "Deactivate"),
        ("PERMISSIONS", "Permissions changed"),
        ("LOGIN_FAILED", "Failed login"),
    ]

    user          = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL,
                                      null=True, blank=True, related_name="audit_logs")
    # Snapshots taken when the action happens, so the trail stays accurate if
    # the account is later renamed, re-roled or deleted.
    actor_email   = models.CharField(max_length=254, blank=True)
    actor_role    = models.CharField(max_length=20, blank=True)
    # Affected patient (Patient pk), also for actions on appointments, events…
    patient_ref   = models.CharField(max_length=40, blank=True, db_index=True)
    action        = models.CharField(max_length=20, choices=ACTION_CHOICES, db_index=True)
    resource_type = models.CharField(max_length=60)
    resource_id   = models.CharField(max_length=40, blank=True)
    timestamp     = models.DateTimeField(auto_now_add=True, db_index=True)
    ip_address    = models.GenericIPAddressField(null=True, blank=True)
    changes       = models.JSONField(default=dict, blank=True)
    description   = models.TextField(blank=True)

    objects = AuditLogQuerySet.as_manager()

    class Meta:
        ordering     = ["-timestamp"]
        verbose_name = "Audit Log"
        indexes      = [
            models.Index(fields=["user", "timestamp"]),
            models.Index(fields=["resource_type", "resource_id"]),
        ]

    def save(self, *args, **kwargs):
        if self.pk is not None and not self._state.adding:
            raise PermissionDenied("Audit log entries cannot be modified.")
        super().save(*args, **kwargs)

    def delete(self, *args, **kwargs):
        raise PermissionDenied("Audit log entries cannot be deleted.")

    def __str__(self):
        user_str = self.user.email if self.user else "system"
        return f"[{self.action}] {self.resource_type} by {user_str} @ {self.timestamp:%Y-%m-%d %H:%M}"
