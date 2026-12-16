"""DRF permission classes backed by accounts.rbac."""
from rest_framework.permissions import BasePermission

from .rbac import has_perm, is_super_admin


class IsSuperAdmin(BasePermission):
    message = "Super administrator access required."

    def has_permission(self, request, view):
        return is_super_admin(request.user)


def HasPerm(*perms: str, any_of: bool = False):
    """
    Build a permission class requiring every listed permission
    (or at least one of them with ``any_of=True``)::

        permission_classes = [HasPerm("audit.view")]
    """
    class _HasPerm(BasePermission):
        message = "You do not have permission to perform this action."

        def has_permission(self, request, view):
            checks = [has_perm(request.user, p) for p in perms]
            return any(checks) if any_of else all(checks)

    _HasPerm.__name__ = f"HasPerm({', '.join(perms)})"
    return _HasPerm
