from django.urls import path
from .views import mortality_risk, rejection_risk, infection_risk, risk_overview, risk_insights

urlpatterns = [
    path("patient/<int:patient_id>/mortality-risk/", mortality_risk, name="predictions-mortality-risk"),
    path("patient/<int:patient_id>/rejection-risk/", rejection_risk, name="predictions-rejection-risk"),
    path("patient/<int:patient_id>/infection-risk/", infection_risk, name="predictions-infection-risk"),
    path("patient/<int:patient_id>/overview/",       risk_overview,  name="predictions-overview"),
    path("patient/<int:patient_id>/insights/",       risk_insights,  name="predictions-insights"),
]
