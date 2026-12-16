from django.contrib import admin
from django.contrib.auth.admin import UserAdmin as BaseUserAdmin
from .models import User, DoctorProfile


class DoctorProfileInline(admin.StackedInline):
    model     = DoctorProfile
    can_delete = False
    verbose_name_plural = "Doctor Profile"


@admin.register(User)
class UserAdmin(BaseUserAdmin):
    inlines         = [DoctorProfileInline]
    list_display    = ["email", "first_name", "last_name", "role", "is_active", "is_staff"]
    list_filter     = ["role", "is_active", "is_staff"]
    search_fields   = ["email", "first_name", "last_name"]
    ordering        = ["email"]
    fieldsets       = (
        (None,           {"fields": ("email", "password")}),
        ("Personal",     {"fields": ("first_name", "last_name", "phone", "role")}),
        ("Access",       {"fields": ("permission_overrides",)}),
        ("Permissions",  {"fields": ("is_active", "is_staff", "is_superuser",
                                     "groups", "user_permissions")}),
        ("Timestamps",   {"fields": ("last_login", "created_at")}),
    )
    add_fieldsets   = (
        (None, {
            "classes": ("wide",),
            "fields":  ("email", "first_name", "last_name", "role",
                        "password1", "password2"),
        }),
    )
    readonly_fields = ["last_login", "created_at"]
