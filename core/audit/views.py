from django.utils.dateparse import parse_date
from rest_framework import filters
from rest_framework.permissions import IsAuthenticated
from rest_framework.viewsets import ReadOnlyModelViewSet

from accounts.permissions import HasPerm
from .models import AuditLog
from .serializers import AuditLogSerializer


class AuditLogViewSet(ReadOnlyModelViewSet):
    """
    GET /api/audit/logs/   (audit.view)
        ?search=  ?action=CREATE,UPDATE  ?resource_type=Patient  ?resource_id=
        ?user=<id>  ?patient=<patient pk>  ?date_from=YYYY-MM-DD  ?date_to=YYYY-MM-DD
    Read-only by design: there are no create/update/delete endpoints, and the
    model itself refuses modification or deletion.
    """
    serializer_class   = AuditLogSerializer
    permission_classes = [IsAuthenticated, HasPerm("audit.view")]
    filter_backends    = [filters.SearchFilter, filters.OrderingFilter]
    search_fields      = ["user__email", "user__first_name", "user__last_name",
                          "resource_type", "resource_id", "description", "action"]
    ordering_fields    = ["timestamp", "action", "resource_type"]
    ordering           = ["-timestamp"]

    def get_queryset(self):
        qs = AuditLog.objects.select_related("user")
        p = self.request.query_params
        if actions := p.get("action"):
            qs = qs.filter(action__in=[a.strip().upper() for a in actions.split(",") if a.strip()])
        if rt := p.get("resource_type"):
            qs = qs.filter(resource_type=rt)
        if rid := p.get("resource_id"):
            qs = qs.filter(resource_id=rid)
        if pat := p.get("patient"):
            qs = qs.filter(patient_ref=pat)
        if (uid := p.get("user")) and uid.isdigit():
            qs = qs.filter(user_id=int(uid))
        if d := parse_date(p.get("date_from") or ""):
            qs = qs.filter(timestamp__date__gte=d)
        if d := parse_date(p.get("date_to") or ""):
            qs = qs.filter(timestamp__date__lte=d)
        return qs

    def paginate_queryset(self, queryset):
        page = super().paginate_queryset(queryset)
        rows = page if page is not None else queryset
        refs = {r.patient_ref for r in rows if r.patient_ref and r.patient_ref.isdigit()}
        from patients.models import Patient
        self._patient_labels = {str(pk): pid for pk, pid in
                                Patient.objects.filter(pk__in=refs).values_list("pk", "patient_id")}
        return page

    def get_serializer_context(self):
        return {**super().get_serializer_context(), "patient_labels": getattr(self, "_patient_labels", {})}
