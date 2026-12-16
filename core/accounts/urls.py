from django.urls import path
from rest_framework.routers import SimpleRouter

from .views import (
    LoginView, LogoutView, TokenRefreshView,
    MeView, ChangePasswordView,
    PermissionCatalogView, UserManagementViewSet, DoctorOptionsView,
)

router = SimpleRouter()
router.register(r"users", UserManagementViewSet, basename="user")

urlpatterns = [
    path("login/",           LoginView.as_view(),             name="auth-login"),
    path("logout/",          LogoutView.as_view(),            name="auth-logout"),
    path("refresh/",         TokenRefreshView.as_view(),      name="auth-refresh"),
    path("me/",              MeView.as_view(),                name="auth-me"),
    path("change-password/", ChangePasswordView.as_view(),    name="auth-change-password"),
    path("permissions/",     PermissionCatalogView.as_view(), name="auth-permissions"),
    path("doctors/",         DoctorOptionsView.as_view(),     name="auth-doctors"),
] + router.urls
