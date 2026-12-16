"""
Role-based access control — single source of truth.

Every authorization decision in the API goes through this module:

* ``PERMISSIONS``      the catalogue of capabilities a user can hold.
* ``ROLE_DEFAULTS``    what each role gets out of the box.
* ``effective_permissions(user)``
                       role defaults, adjusted by the per-user overrides
                       stored in ``User.permission_overrides``.
* ``accessible_patients(user)``
                       the patient queryset a user may see. Views must start
                       from this queryset rather than ``Patient.objects``.

Super admins always hold every permission; their set cannot be reduced.
``users.manage`` is reserved to super admins and can never be granted through
an override, so a compromised or over-privileged staff account cannot hand
itself account-management rights.
"""
from __future__ import annotations

from django.db.models import Q, QuerySet

SUPER_ADMIN = "super_admin"

# ── Permission catalogue ─────────────────────────────────────────────────────
PERMISSIONS: dict[str, str] = {
    "patients.view_all":          "View every patient, not only those assigned to them",
    "patients.view_clinical":     "View clinical records (labs, timeline, AI predictions)",
    "patients.create":            "Register new patients",
    "patients.edit_demographics": "Edit demographic, contact and insurance details",
    "patients.edit_clinical":     "Edit clinical data and clinical events",
    "patients.archive":           "Archive and restore patient records",
    "patients.assign":            "Assign and reassign patients to doctors",
    "analytics.platform":         "View platform-wide statistics",
    "audit.view":                 "View the activity log",
    "users.manage":               "Manage user accounts, roles and permissions",
}

# Permissions that can never be granted by override — only by role.
LOCKED_PERMISSIONS = {"users.manage"}

# Per-role permissions that can never be granted by override. Doctors are
# strictly limited to the patients assigned to them.
ROLE_FORBIDDEN: dict[str, set[str]] = {
    "doctor": {"patients.view_all"},
}

ALL = set(PERMISSIONS)

ROLE_DEFAULTS: dict[str, set[str]] = {
    SUPER_ADMIN: ALL,
    "admin": {
        "patients.view_all", "patients.view_clinical", "patients.create",
        "patients.edit_demographics", "patients.edit_clinical",
        "patients.assign", "analytics.platform", "audit.view",
    },
    # Doctors see and edit only the patients assigned to them. Registering,
    # archiving and assigning must be granted explicitly.
    "doctor": {
        "patients.view_clinical", "patients.edit_demographics",
        "patients.edit_clinical",
    },
    "nurse": {
        "patients.view_all", "patients.view_clinical", "patients.edit_clinical",
    },
    "receptionist": {
        "patients.view_all", "patients.create", "patients.edit_demographics",
    },
    "researcher": {
        "patients.view_all", "patients.view_clinical", "analytics.platform",
    },
}

# Roles whose accounts are listed as "doctors" (can be assigned patients).
DOCTOR_ROLES = {"doctor"}


def role_defaults(role: str) -> set[str]:
    return set(ROLE_DEFAULTS.get(role, set()))


def effective_permissions(user) -> set[str]:
    """Role defaults + per-user overrides. Empty for anonymous/inactive users."""
    if not user or not getattr(user, "is_authenticated", False) or not user.is_active:
        return set()
    if user.role == SUPER_ADMIN:
        return set(ALL)
    perms = role_defaults(user.role)
    for perm, granted in (user.permission_overrides or {}).items():
        if perm not in PERMISSIONS or perm in LOCKED_PERMISSIONS:
            continue
        if perm in ROLE_FORBIDDEN.get(user.role, set()):
            continue
        if granted:
            perms.add(perm)
        else:
            perms.discard(perm)
    return perms


def has_perm(user, perm: str) -> bool:
    return perm in effective_permissions(user)


def is_super_admin(user) -> bool:
    return bool(user and getattr(user, "is_authenticated", False)
                and user.is_active and user.role == SUPER_ADMIN)


def clean_overrides(role: str, overrides: dict) -> dict:
    """
    Validate and normalise a permission-override payload. Keeps only entries
    that differ from the role default, so changing a user's role later does
    not leave stale overrides behind.
    """
    if not isinstance(overrides, dict):
        raise ValueError("permission_overrides must be an object of {permission: bool}.")
    defaults = role_defaults(role)
    cleaned = {}
    for perm, granted in overrides.items():
        if perm not in PERMISSIONS:
            raise ValueError(f"Unknown permission: {perm}")
        if perm in LOCKED_PERMISSIONS:
            raise ValueError(f"'{perm}' cannot be granted individually.")
        if granted and perm in ROLE_FORBIDDEN.get(role, set()):
            raise ValueError(f"'{perm}' cannot be granted to the {role} role.")
        if not isinstance(granted, bool):
            raise ValueError(f"Value for '{perm}' must be true or false.")
        if granted != (perm in defaults):
            cleaned[perm] = granted
    return cleaned


# ── Patient scoping ──────────────────────────────────────────────────────────
def accessible_patients(user, include_archived: bool = False) -> QuerySet:
    """
    The patients ``user`` may see. Archived patients are excluded unless
    requested *and* the user may manage archives.
    """
    from patients.models import Patient

    perms = effective_permissions(user)
    if not perms:
        return Patient.objects.none()

    qs = Patient.objects.all()
    if "patients.view_all" not in perms:
        qs = qs.filter(primary_doctor=user)
    if not (include_archived and "patients.archive" in perms):
        qs = qs.filter(is_archived=False)
    return qs


def can_access_patient(user, patient) -> bool:
    return accessible_patients(user, include_archived=True).filter(pk=patient.pk).exists()


def accessible_patient_filter(user, prefix: str = "patient") -> Q:
    """Q object restricting a related model (e.g. Appointment) to accessible patients."""
    perms = effective_permissions(user)
    if not perms:
        return Q(pk__in=[])
    q = Q(**{f"{prefix}__is_archived": False})
    if "patients.view_all" not in perms:
        q &= Q(**{f"{prefix}__primary_doctor": user})
    return q
