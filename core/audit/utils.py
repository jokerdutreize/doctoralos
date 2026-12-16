"""Helpers for writing audit-trail entries from views."""
from django.db.models import Model
from django.forms.models import model_to_dict

from .models import AuditLog


def client_ip(request):
    if request is None:
        return None
    forwarded = request.META.get("HTTP_X_FORWARDED_FOR")
    if forwarded:
        return forwarded.split(",")[0].strip() or None
    return request.META.get("REMOTE_ADDR") or None


def log_action(request, action: str, resource, description: str = "",
               changes: dict | None = None, user=None, patient=None) -> AuditLog:
    """
    Record an action. ``resource`` is a model instance or a
    ``(resource_type, resource_id)`` tuple. The affected patient is taken from
    ``patient`` (instance or pk), or inferred when the resource is a Patient or
    has a ``patient`` foreign key.
    """
    if isinstance(resource, Model):
        resource_type = resource.__class__.__name__
        resource_id   = str(resource.pk)
    else:
        resource_type, resource_id = resource
    actor = user if user is not None else getattr(request, "user", None)
    if actor is not None and not getattr(actor, "is_authenticated", False):
        actor = None

    if patient is None and isinstance(resource, Model):
        if resource_type == "Patient":
            patient = resource.pk
        elif hasattr(resource, "patient_id"):
            patient = resource.patient_id
    if patient is None and resource_type == "Patient":
        patient = resource_id
    patient_ref = str(patient.pk if isinstance(patient, Model) else patient) if patient not in (None, "") else ""

    return AuditLog.objects.create(
        user=actor,
        actor_email=getattr(actor, "email", "") or "",
        actor_role=getattr(actor, "role", "") or "",
        patient_ref=patient_ref,
        action=action,
        resource_type=resource_type,
        resource_id=str(resource_id or ""),
        ip_address=client_ip(request),
        changes=changes or {},
        description=description[:2000],
    )


def diff(before: dict, after: dict) -> dict:
    """{field: [old, new]} for fields whose value changed (JSON-safe)."""
    out = {}
    for k, new in after.items():
        old = before.get(k)
        if old != new:
            out[k] = [_safe(old), _safe(new)]
    return out


def _safe(v):
    if v is None or isinstance(v, (str, int, float, bool)):
        return v
    return str(v)


def snapshot(instance: Model, exclude: tuple = ("id",)) -> dict:
    """JSON-safe dict of an instance's editable fields, for before/after diffs."""
    return {k: _safe(v) for k, v in model_to_dict(instance).items() if k not in exclude}
