from django.db.models import Count, Q
from django.utils import timezone
from rest_framework import filters, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import AuthenticationFailed, PermissionDenied, ValidationError
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework_simplejwt.tokens import RefreshToken
from rest_framework_simplejwt.exceptions import TokenError

from audit.utils import log_action, diff
from . import rbac
from .authentication import UserJWTAuthentication
from .models import User
from .permissions import HasPerm, IsSuperAdmin
from .serializers import (
    UserSerializer, UserUpdateSerializer,
    LoginSerializer, ChangePasswordSerializer,
    ManagedUserSerializer, DoctorOptionSerializer,
)


def _get_tokens(user: User) -> dict:
    refresh = RefreshToken()
    access  = refresh.access_token

    claims = {
        "user_id":  user.id,
        "email":    user.email,
        "role":     user.role,
        "full_name": user.get_full_name(),
    }
    for k, v in claims.items():
        refresh[k] = v
        access[k]  = v

    return {"access": str(access), "refresh": str(refresh)}


class LoginView(APIView):
    permission_classes = [AllowAny]

    def post(self, request):
        ser = LoginSerializer(data=request.data)
        ser.is_valid(raise_exception=True)

        email    = ser.validated_data["email"].strip().lower()
        password = ser.validated_data["password"]

        user = User.objects.filter(email__iexact=email).first()
        if user is None or not user.check_password(password):
            log_action(request, "LOGIN_FAILED", ("User", user.pk if user else ""),
                       f"Failed login for {email}", user=user)
            raise AuthenticationFailed("Invalid credentials.")
        if not user.is_active:
            # Same message as a bad password: don't reveal which accounts exist.
            log_action(request, "LOGIN_FAILED", user,
                       f"Login attempt on deactivated account {email}", user=user)
            raise AuthenticationFailed("Invalid credentials.")

        user.last_login = timezone.now()
        user.save(update_fields=["last_login"])
        log_action(request, "LOGIN", user, f"{user.get_full_name()} signed in", user=user)

        tokens = _get_tokens(user)
        return Response({**tokens, "doctor": UserSerializer(user).data})


class LogoutView(APIView):
    authentication_classes = [UserJWTAuthentication]
    permission_classes     = [IsAuthenticated]

    def post(self, request):
        refresh_token = request.data.get("refresh")
        if not refresh_token:
            return Response({"detail": "refresh token required."}, status=status.HTTP_400_BAD_REQUEST)
        try:
            RefreshToken(refresh_token).blacklist()
        except TokenError:
            pass
        log_action(request, "LOGOUT", request.user, f"{request.user.get_full_name()} signed out")
        return Response(status=status.HTTP_204_NO_CONTENT)


class TokenRefreshView(APIView):
    permission_classes = [AllowAny]

    def post(self, request):
        refresh_str = request.data.get("refresh")
        if not refresh_str:
            return Response({"detail": "refresh token required."}, status=status.HTTP_400_BAD_REQUEST)
        try:
            refresh = RefreshToken(refresh_str)
            user_id = refresh.get("user_id")
            user    = User.objects.get(id=user_id, is_active=True)
        except (TokenError, KeyError, User.DoesNotExist):
            return Response({"detail": "Invalid or expired refresh token."}, status=status.HTTP_401_UNAUTHORIZED)

        tokens = _get_tokens(user)
        return Response({"access": tokens["access"]})


class MeView(APIView):
    authentication_classes = [UserJWTAuthentication]
    permission_classes     = [IsAuthenticated]

    def get(self, request):
        return Response(UserSerializer(request.user).data)

    def put(self, request):
        ser = UserUpdateSerializer(request.user, data=request.data, partial=True)
        ser.is_valid(raise_exception=True)
        ser.save()
        return Response(UserSerializer(request.user).data)


class ChangePasswordView(APIView):
    authentication_classes = [UserJWTAuthentication]
    permission_classes     = [IsAuthenticated]

    def post(self, request):
        ser = ChangePasswordSerializer(data=request.data)
        ser.is_valid(raise_exception=True)

        user = request.user
        if not user.check_password(ser.validated_data["current_password"]):
            raise ValidationError({"current_password": "Incorrect password."})

        user.set_password(ser.validated_data["new_password"])
        user.save(update_fields=["password"])
        log_action(request, "UPDATE", user, "Changed own password")
        return Response({"detail": "Password updated successfully."})


# ── Permission catalogue ─────────────────────────────────────────────────────

class PermissionCatalogView(APIView):
    """GET /api/auth/permissions/ — every permission, role defaults, assignable roles."""
    permission_classes = [IsSuperAdmin]

    def get(self, request):
        return Response({
            "permissions": [
                {"key": k, "label": v, "locked": k in rbac.LOCKED_PERMISSIONS}
                for k, v in rbac.PERMISSIONS.items()
            ],
            "roles": [
                {"key": r, "label": label,
                 "defaults": sorted(rbac.role_defaults(r)),
                 "forbidden": sorted(rbac.ROLE_FORBIDDEN.get(r, set())),
                 "assignable": r != rbac.SUPER_ADMIN}
                for r, label in User.ROLE_CHOICES
            ],
        })


# ── User management (super admin only) ───────────────────────────────────────

AUDITED_USER_FIELDS = ["email", "first_name", "last_name", "phone", "role", "permission_overrides"]


def _snapshot(user: User) -> dict:
    data = {f: getattr(user, f) for f in AUDITED_USER_FIELDS}
    profile = getattr(user, "doctor_profile", None)
    if profile:
        for f in ["specialty", "license_number", "hospital", "department"]:
            data[f"profile.{f}"] = getattr(profile, f)
    return data


class UserManagementViewSet(viewsets.ModelViewSet):
    """
    /api/auth/users/                         list (?role=doctor&is_active=true&search=)
    /api/auth/users/{id}/                    retrieve / update / delete
    /api/auth/users/{id}/activate/           POST
    /api/auth/users/{id}/deactivate/         POST
    /api/auth/users/{id}/patients/           GET — patients assigned to this user
    """
    serializer_class   = ManagedUserSerializer
    permission_classes = [IsSuperAdmin]
    filter_backends    = [filters.SearchFilter, filters.OrderingFilter]
    search_fields      = ["email", "first_name", "last_name", "doctor_profile__specialty"]
    ordering_fields    = ["last_name", "email", "role", "created_at", "last_login", "patient_count"]
    ordering           = ["last_name", "first_name"]

    def get_queryset(self):
        qs = (User.objects.select_related("doctor_profile")
              .annotate(patient_count=Count("assigned_patients",
                                            filter=Q(assigned_patients__is_archived=False))))
        params = self.request.query_params
        role = params.get("role")
        if role == "staff":
            qs = qs.exclude(role__in=rbac.DOCTOR_ROLES)
        elif role:
            qs = qs.filter(role=role)
        active = params.get("is_active")
        if active in ("true", "false"):
            qs = qs.filter(is_active=(active == "true"))
        return qs

    def _guard_target(self, target: User):
        """Super admins cannot be modified by others through the API, and nobody locks themselves out."""
        if target.role == rbac.SUPER_ADMIN and target.pk != self.request.user.pk:
            raise PermissionDenied("Other super administrator accounts can only be changed from the server console.")

    def perform_create(self, serializer):
        user = serializer.save()
        log_action(self.request, "CREATE", user,
                   f"Created {user.get_role_display().lower()} account {user.email}",
                   changes={"role": user.role, "permission_overrides": user.permission_overrides})

    def perform_update(self, serializer):
        target = serializer.instance
        self._guard_target(target)
        before = _snapshot(target)
        password_changed = bool(serializer.validated_data.get("password"))
        user = serializer.save()
        user = User.objects.select_related("doctor_profile").get(pk=user.pk)
        changes = diff(before, _snapshot(user))
        if password_changed:
            changes["password"] = ["••••", "reset"]
        perm_changed = "role" in changes or "permission_overrides" in changes
        log_action(self.request, "PERMISSIONS" if perm_changed else "UPDATE", user,
                   f"Updated account {user.email}" + (" (role/permissions)" if perm_changed else ""),
                   changes=changes)

    def perform_destroy(self, instance):
        self._guard_target(instance)
        if instance.pk == self.request.user.pk:
            raise PermissionDenied("You cannot delete your own account.")
        n_patients = instance.assigned_patients.count()
        email = instance.email
        pk = instance.pk
        instance.delete()   # primary_doctor is SET_NULL → patients become unassigned
        log_action(self.request, "DELETE", ("User", pk),
                   f"Deleted account {email}; {n_patients} patient(s) left unassigned",
                   changes={"unassigned_patients": n_patients})

    def _set_active(self, request, value: bool):
        user = self.get_object()
        self._guard_target(user)
        if user.pk == request.user.pk and not value:
            raise ValidationError({"detail": "You cannot deactivate your own account."})
        if user.is_active != value:
            user.is_active = value
            user.save(update_fields=["is_active", "updated_at"])
            log_action(request, "ACTIVATE" if value else "DEACTIVATE", user,
                       f"{'Activated' if value else 'Deactivated'} account {user.email}")
        user.patient_count = user.assigned_patients.filter(is_archived=False).count()
        return Response(self.get_serializer(user).data)

    @action(detail=True, methods=["post"])
    def activate(self, request, pk=None):
        return self._set_active(request, True)

    @action(detail=True, methods=["post"])
    def deactivate(self, request, pk=None):
        return self._set_active(request, False)

    @action(detail=True, methods=["get"])
    def patients(self, request, pk=None):
        from patients.serializers import PatientListSerializer
        user = self.get_object()
        qs = user.assigned_patients.filter(is_archived=False).order_by("patient_id")
        page = self.paginate_queryset(qs)
        data = PatientListSerializer(page if page is not None else qs, many=True).data
        return self.get_paginated_response(data) if page is not None else Response(data)


class DoctorOptionsView(APIView):
    """GET /api/auth/doctors/ — doctors available for patient assignment."""
    permission_classes = [HasPerm("patients.assign", "users.manage", any_of=True)]

    def get(self, request):
        qs = (User.objects.filter(role__in=rbac.DOCTOR_ROLES)
              .select_related("doctor_profile")
              .annotate(patient_count=Count("assigned_patients",
                                            filter=Q(assigned_patients__is_archived=False)))
              .order_by("last_name", "first_name"))
        if request.query_params.get("include_inactive") != "true":
            qs = qs.filter(is_active=True)
        return Response(DoctorOptionSerializer(qs, many=True).data)
