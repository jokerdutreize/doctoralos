from django.utils import timezone
from rest_framework import viewsets, filters
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied
from rest_framework.response import Response

from accounts import rbac
from audit.utils import diff, log_action, snapshot
from .models import Appointment
from .serializers import AppointmentSerializer


class AppointmentViewSet(viewsets.ModelViewSet):
    """
    GET  /api/appointments/          doctor's appointments (today + upcoming)
    POST /api/appointments/          create
    GET  /api/appointments/today/    today's schedule
    """
    serializer_class = AppointmentSerializer
    filter_backends  = [filters.SearchFilter, filters.OrderingFilter]
    search_fields    = ["patient__name", "patient__patient_id"]
    ordering_fields  = ["scheduled_at", "status"]
    ordering         = ["scheduled_at"]

    def get_queryset(self):
        qs = Appointment.objects.select_related(
            "patient", "doctor", "department"
        )
        # Strictly scoped to accessible patients (doctors: assigned patients only)
        qs = qs.filter(rbac.accessible_patient_filter(self.request.user))
        status = self.request.query_params.get("status")
        if status:
            qs = qs.filter(status=status)
        patient_id = self.request.query_params.get("patient")
        if patient_id:
            qs = qs.filter(patient__patient_id=patient_id)
        return qs

    def _check_patient(self, serializer):
        patient = serializer.validated_data.get("patient")
        if patient is not None and not rbac.accessible_patients(self.request.user).filter(pk=patient.pk).exists():
            raise PermissionDenied("You do not have access to this patient.")

    def perform_create(self, serializer):
        self._check_patient(serializer)
        appt = serializer.save()
        log_action(self.request, "CREATE", appt,
                   f"Scheduled appointment for patient {appt.patient.patient_id}")

    def perform_update(self, serializer):
        self._check_patient(serializer)
        before = snapshot(serializer.instance)
        appt = serializer.save()
        log_action(self.request, "UPDATE", appt, changes=diff(before, snapshot(appt)), description=
                   f"Updated appointment for patient {appt.patient.patient_id}")

    def perform_destroy(self, instance):
        desc = f"Deleted appointment for patient {instance.patient.patient_id}"
        pk, patient_pk, before = instance.pk, instance.patient_id, snapshot(instance)
        instance.delete()
        log_action(self.request, "DELETE", ("Appointment", pk), desc, patient=patient_pk,
                   changes={k: [v, None] for k, v in before.items() if v not in (None, "")})

    @action(detail=False, methods=["get"], url_path="today")
    def today(self, request):
        now   = timezone.now()
        today = now.date()
        qs    = self.get_queryset().filter(scheduled_at__date=today)
        return Response({
            "results": AppointmentSerializer(qs, many=True).data,
            "count":   qs.count(),
        })
