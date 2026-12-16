from django.urls import path
from .views import hospital_stats, doctor_dashboard, platform_stats, research_workspace

urlpatterns = [
    path("hospital/", hospital_stats,    name="analytics-hospital"),
    path("me/",       doctor_dashboard,  name="analytics-me"),
    path("platform/", platform_stats,    name="analytics-platform"),
    path("research/", research_workspace, name="analytics-research"),
]
