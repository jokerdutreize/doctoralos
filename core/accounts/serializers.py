from django.contrib.auth.password_validation import validate_password
from django.db import transaction
from rest_framework import serializers

from .models import User, DoctorProfile
from . import rbac


class DoctorProfileSerializer(serializers.ModelSerializer):
    class Meta:
        model  = DoctorProfile
        fields = ["specialty", "license_number", "hospital", "department"]


class UserSerializer(serializers.ModelSerializer):
    """The signed-in user (login + /me). Includes effective permissions."""
    full_name      = serializers.SerializerMethodField()
    doctor_profile = DoctorProfileSerializer(read_only=True)
    permissions    = serializers.SerializerMethodField()

    class Meta:
        model  = User
        fields = [
            "id", "email", "first_name", "last_name", "full_name",
            "role", "is_active", "last_login", "created_at",
            "doctor_profile", "permissions",
        ]
        read_only_fields = fields

    def get_full_name(self, obj: User) -> str:
        return obj.get_full_name()

    def get_permissions(self, obj: User) -> list[str]:
        return sorted(rbac.effective_permissions(obj))


class UserUpdateSerializer(serializers.ModelSerializer):
    """Self-service profile update. Deliberately excludes role/permissions/is_active."""
    specialty  = serializers.CharField(write_only=True, required=False, allow_blank=True)
    hospital   = serializers.CharField(write_only=True, required=False, allow_blank=True)
    department = serializers.CharField(write_only=True, required=False, allow_blank=True)

    class Meta:
        model  = User
        fields = ["first_name", "last_name", "specialty", "hospital", "department"]

    def update(self, instance, validated_data):
        profile_fields = {k: validated_data.pop(k)
                         for k in ["specialty", "hospital", "department"]
                         if k in validated_data}
        for attr, val in validated_data.items():
            setattr(instance, attr, val)
        instance.save()
        if profile_fields:
            profile, _ = DoctorProfile.objects.get_or_create(user=instance)
            for attr, val in profile_fields.items():
                setattr(profile, attr, val)
            profile.save()
        return instance


class LoginSerializer(serializers.Serializer):
    email    = serializers.EmailField()
    password = serializers.CharField(write_only=True, style={"input_type": "password"})


class ChangePasswordSerializer(serializers.Serializer):
    current_password = serializers.CharField(write_only=True)
    new_password     = serializers.CharField(write_only=True, min_length=8)
    confirm_password = serializers.CharField(write_only=True)

    def validate(self, data):
        if data["new_password"] != data["confirm_password"]:
            raise serializers.ValidationError("Passwords do not match.")
        validate_password(data["new_password"])
        return data


# ── Super-admin user management ───────────────────────────────────────────────

ASSIGNABLE_ROLES = [r for r, _ in User.ROLE_CHOICES if r != rbac.SUPER_ADMIN]


class ManagedUserSerializer(serializers.ModelSerializer):
    """
    Read/write representation of any account for the user-management screens.
    Role escalation guard: ``super_admin`` can never be set through the API —
    use ``manage.py create_super_admin`` instead.
    """
    full_name      = serializers.SerializerMethodField()
    doctor_profile = DoctorProfileSerializer(required=False)
    permissions    = serializers.SerializerMethodField()
    patient_count  = serializers.IntegerField(read_only=True, default=None)
    role           = serializers.ChoiceField(choices=User.ROLE_CHOICES)
    password       = serializers.CharField(write_only=True, required=False,
                                           style={"input_type": "password"})
    permission_overrides = serializers.JSONField(required=False)

    class Meta:
        model  = User
        fields = [
            "id", "email", "first_name", "last_name", "full_name", "phone",
            "role", "is_active", "last_login", "created_at", "updated_at",
            "doctor_profile", "permission_overrides", "permissions",
            "patient_count", "password",
        ]
        read_only_fields = ["id", "is_active", "last_login", "created_at", "updated_at"]

    def get_full_name(self, obj):
        return obj.get_full_name()

    def get_permissions(self, obj):
        return sorted(rbac.effective_permissions(obj))

    # ── validation ────────────────────────────────────────────────────────────
    def validate_email(self, value):
        value = value.strip().lower()
        qs = User.objects.filter(email__iexact=value)
        if self.instance:
            qs = qs.exclude(pk=self.instance.pk)
        if qs.exists():
            raise serializers.ValidationError("A user with this email already exists.")
        return value

    def validate_role(self, value):
        if value == rbac.SUPER_ADMIN and not (self.instance and self.instance.role == rbac.SUPER_ADMIN):
            raise serializers.ValidationError(
                "The super administrator role cannot be granted through the API."
            )
        if self.instance and self.instance.role == rbac.SUPER_ADMIN and value != rbac.SUPER_ADMIN:
            raise serializers.ValidationError(
                "A super administrator cannot be demoted through the API."
            )
        return value

    def validate(self, attrs):
        if not self.instance and not attrs.get("password"):
            raise serializers.ValidationError({"password": "A password is required for new accounts."})
        if attrs.get("password"):
            probe = User(email=attrs.get("email", getattr(self.instance, "email", "")),
                         first_name=attrs.get("first_name", getattr(self.instance, "first_name", "")),
                         last_name=attrs.get("last_name", getattr(self.instance, "last_name", "")))
            try:
                validate_password(attrs["password"], user=probe)
            except Exception as exc:  # django ValidationError → DRF
                raise serializers.ValidationError({"password": list(getattr(exc, "messages", [str(exc)]))})

        role = attrs.get("role", getattr(self.instance, "role", "doctor"))
        if "permission_overrides" in attrs or "role" in attrs:
            overrides = attrs.get("permission_overrides",
                                  getattr(self.instance, "permission_overrides", {}) or {})
            if role == rbac.SUPER_ADMIN:
                attrs["permission_overrides"] = {}
            else:
                try:
                    attrs["permission_overrides"] = rbac.clean_overrides(role, overrides)
                except ValueError as exc:
                    raise serializers.ValidationError({"permission_overrides": str(exc)})
        return attrs

    # ── persistence ──────────────────────────────────────────────────────────
    @transaction.atomic
    def create(self, validated_data):
        profile  = validated_data.pop("doctor_profile", None)
        password = validated_data.pop("password")
        user = User.objects.create_user(password=password, **validated_data)
        if profile or user.role == "doctor":
            DoctorProfile.objects.create(user=user, **(profile or {}))
        return user

    @transaction.atomic
    def update(self, instance, validated_data):
        profile  = validated_data.pop("doctor_profile", None)
        password = validated_data.pop("password", None)
        for attr, val in validated_data.items():
            setattr(instance, attr, val)
        if password:
            instance.set_password(password)
        instance.save()
        if profile is not None:
            obj, _ = DoctorProfile.objects.get_or_create(user=instance)
            for attr, val in profile.items():
                setattr(obj, attr, val)
            obj.save()
        return instance


class DoctorOptionSerializer(serializers.ModelSerializer):
    """Compact doctor entry for assignment pickers."""
    full_name     = serializers.SerializerMethodField()
    specialty     = serializers.CharField(source="doctor_profile.specialty", default="", read_only=True)
    patient_count = serializers.IntegerField(read_only=True, default=None)

    class Meta:
        model  = User
        fields = ["id", "full_name", "email", "specialty", "is_active", "patient_count"]

    def get_full_name(self, obj):
        return obj.get_full_name()
