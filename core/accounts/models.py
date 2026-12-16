from django.contrib.auth.models import AbstractBaseUser, BaseUserManager, PermissionsMixin
from django.db import models


class UserManager(BaseUserManager):
    def create_user(self, email, password=None, **extra_fields):
        if not email:
            raise ValueError("Email is required.")
        email = self.normalize_email(email)
        user = self.model(email=email, **extra_fields)
        user.set_password(password)
        user.save(using=self._db)
        return user

    def create_superuser(self, email, password=None, **extra_fields):
        extra_fields.setdefault("is_staff", True)
        extra_fields.setdefault("is_superuser", True)
        extra_fields.setdefault("role", "super_admin")
        return self.create_user(email, password, **extra_fields)


class User(AbstractBaseUser, PermissionsMixin):
    ROLE_CHOICES = [
        ("super_admin",  "Super Administrator"),
        ("admin",        "Administrator"),
        ("doctor",       "Doctor"),
        ("nurse",        "Nurse"),
        ("receptionist", "Receptionist"),
        ("researcher",   "Researcher"),
    ]

    email      = models.EmailField(unique=True, db_index=True)
    first_name = models.CharField(max_length=60)
    last_name  = models.CharField(max_length=60)
    role       = models.CharField(max_length=20, choices=ROLE_CHOICES, default="doctor")
    is_active  = models.BooleanField(default=True)
    is_staff   = models.BooleanField(default=False)
    # Per-user deviations from the role's default permissions:
    # {"patients.create": true, "patients.edit_clinical": false}.
    # See accounts/rbac.py — only values that differ from the role default are kept.
    permission_overrides = models.JSONField(default=dict, blank=True)
    phone      = models.CharField(max_length=30, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    objects = UserManager()

    USERNAME_FIELD  = "email"
    REQUIRED_FIELDS = ["first_name", "last_name"]

    class Meta:
        verbose_name        = "User"
        verbose_name_plural = "Users"
        ordering            = ["last_name", "first_name"]

    def __str__(self):
        return f"{self.get_full_name()} <{self.email}>"

    def get_full_name(self) -> str:
        return f"{self.first_name} {self.last_name}".strip()

    def get_short_name(self) -> str:
        return self.first_name

    @property
    def permissions(self) -> set:
        from .rbac import effective_permissions
        return effective_permissions(self)

    def has_rbac_perm(self, perm: str) -> bool:
        return perm in self.permissions


class DoctorProfile(models.Model):
    """Extended profile for users with role='doctor'."""
    user           = models.OneToOneField(User, on_delete=models.CASCADE,
                                          related_name="doctor_profile")
    specialty      = models.CharField(max_length=100, blank=True)
    license_number = models.CharField(max_length=50, blank=True)
    hospital       = models.CharField(max_length=120, blank=True)
    department     = models.CharField(max_length=100, blank=True)

    class Meta:
        verbose_name = "Doctor Profile"

    def __str__(self):
        return f"Dr. {self.user.get_full_name()}"
