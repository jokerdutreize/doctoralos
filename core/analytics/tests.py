"""
Research workspace and audit-trail tests.

Run:  python manage.py test analytics
"""
import datetime as dt

from django.core.exceptions import PermissionDenied
from django.test import SimpleTestCase
from django.utils import timezone

from accounts.tests import PW, RBACTestBase
from appointments.models import Appointment
from audit.models import AuditLog
from patients.models import Patient

from . import research


class KaplanMeierMath(SimpleTestCase):
    def test_product_limit_and_greenwood(self):
        # n=4: death t1, censor t2, death t3, censor t4
        steps = research.kaplan_meier([(1, 1), (2, 0), (3, 1), (4, 0)])
        s = {st["t"]: st for st in steps}
        self.assertAlmostEqual(s[1]["s"], 0.75)
        self.assertEqual(s[1]["at_risk"], 4)
        self.assertAlmostEqual(s[3]["s"], 0.375)
        self.assertEqual(s[3]["at_risk"], 2)
        # CI brackets the estimate
        self.assertLess(s[3]["lo"], 0.375)
        self.assertGreater(s[3]["hi"], 0.375)

    def test_auc_mann_whitney(self):
        self.assertAlmostEqual(research._auc([0.9, 0.8], sorted([0.1, 0.2])), 1.0)
        self.assertAlmostEqual(research._auc([0.5], sorted([0.5])), 0.5)     # tie = ½


class ResearchWorkspaceTests(RBACTestBase):
    URL = "/api/analytics/research/"

    def test_receptionist_forbidden(self):
        self.login(self.recep)
        self.assertEqual(self.client.get(self.URL).status_code, 403)

    def test_doctor_cohort_is_scoped(self):
        self.login(self.doc_a)
        r = self.client.get(self.URL)
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.data["cohort"]["n"], 1)
        self.assertEqual(r.data["scope"], "Patients assigned to you")

    def test_survival_insufficient_without_dates(self):
        self.login(self.root)
        r = self.client.get(self.URL)
        self.assertEqual(r.data["survival"]["status"], "insufficient_data")
        self.assertNotIn("curve", r.data["survival"])

    def test_missing_outcome_is_not_negative(self):
        Patient.objects.create(patient_id="P-X", name="No status", status="")
        Patient.objects.create(patient_id="P-Y", name="Alive", status="Alive")
        self.login(self.root)
        vital = {b["label"]: b["count"] for b in self.client.get(self.URL).data["cohort"]["outcomes"]["vital_status"]}
        self.assertEqual(vital["Not recorded"], 3)       # P-A, P-B, P-X have no status
        self.assertEqual(vital["No death recorded"], 1)

    def test_survival_computed_from_recorded_dates_with_censoring(self):
        op = dt.date(2020, 1, 1)
        for i in range(30):
            dead = i < 6
            Patient.objects.create(
                patient_id=f"S-{i}", name=f"S {i}", operation_date=op,
                status="Dead" if dead else "Alive",
                date_of_death=op + dt.timedelta(days=30 * (i + 1)) if dead else None,
                last_followup_date=None if dead else op + dt.timedelta(days=400 + 10 * i))
        self.login(self.root)
        s = self.client.get(self.URL).data["survival"]
        self.assertEqual(s["status"], "available")
        self.assertEqual(s["n_evaluable"], 30)
        self.assertEqual(s["n_events"], 6)
        self.assertAlmostEqual(s["curve"][-1]["survival"], 24 / 30, places=4)   # no deaths after censoring starts
        self.assertEqual(s["table"][0]["at_risk"], 30)
        self.assertTrue(all(row["ci_low"] <= row["survival"] <= row["ci_high"] for row in s["table"]))


class FollowUpValidation(RBACTestBase):
    def test_death_date_requires_dead_status_and_no_future(self):
        self.login(self.root)
        url = f"/api/patients/{self.p_a.pk}/"
        r = self.client.patch(url, {"date_of_death": "2021-01-01"}, format="json")
        self.assertEqual(r.status_code, 400)
        future = (timezone.now().date() + dt.timedelta(days=5)).isoformat()
        r = self.client.patch(url, {"last_followup_date": future}, format="json")
        self.assertEqual(r.status_code, 400)
        r = self.client.patch(url, {"status": "Dead", "date_of_death": "2021-01-01"}, format="json")
        self.assertEqual(r.status_code, 200, r.content)


class AuditTrailTests(RBACTestBase):
    def test_entries_are_append_only(self):
        self.login(self.doc_a)
        log = AuditLog.objects.filter(action="LOGIN").latest("timestamp")
        log.description = "tampered"
        with self.assertRaises(PermissionDenied):
            log.save()
        with self.assertRaises(PermissionDenied):
            log.delete()
        with self.assertRaises(PermissionDenied):
            AuditLog.objects.all().delete()
        with self.assertRaises(PermissionDenied):
            AuditLog.objects.update(description="x")

    def test_no_write_endpoints(self):
        self.login(self.root)
        log = AuditLog.objects.latest("timestamp")
        self.assertEqual(self.client.delete(f"/api/audit/logs/{log.pk}/").status_code, 405)
        self.assertEqual(self.client.patch(f"/api/audit/logs/{log.pk}/", {"description": "x"}, format="json").status_code, 405)
        self.assertEqual(self.client.post("/api/audit/logs/", {}, format="json").status_code, 405)

    def test_doctor_cannot_read_audit_log(self):
        self.login(self.doc_a)
        self.assertEqual(self.client.get("/api/audit/logs/").status_code, 403)

    def test_patient_update_records_actor_role_patient_and_diff(self):
        self.login(self.doc_a)
        r = self.client.patch(f"/api/patients/{self.p_a.pk}/", {"meld_score": 25}, format="json")
        self.assertEqual(r.status_code, 200, r.content)
        log = AuditLog.objects.filter(action="UPDATE", resource_type="Patient").latest("timestamp")
        self.assertEqual(log.actor_email, self.doc_a.email)
        self.assertEqual(log.actor_role, "doctor")
        self.assertEqual(log.patient_ref, str(self.p_a.pk))
        self.assertEqual(log.changes["meld_score"], [20.0, 25.0])

    def test_appointment_update_and_delete_capture_changes(self):
        appt = Appointment.objects.create(patient=self.p_a, doctor=self.doc_a,
                                          scheduled_at=timezone.now() + dt.timedelta(days=2), notes="first")
        self.login(self.doc_a)
        r = self.client.patch(f"/api/appointments/{appt.pk}/", {"notes": "second"}, format="json")
        self.assertEqual(r.status_code, 200, r.content)
        upd = AuditLog.objects.filter(action="UPDATE", resource_type="Appointment").latest("timestamp")
        self.assertEqual(upd.changes["notes"], ["first", "second"])
        self.assertEqual(upd.patient_ref, str(self.p_a.pk))
        self.assertEqual(self.client.delete(f"/api/appointments/{appt.pk}/").status_code, 204)
        dele = AuditLog.objects.filter(action="DELETE", resource_type="Appointment").latest("timestamp")
        self.assertEqual(dele.patient_ref, str(self.p_a.pk))
        self.assertEqual(dele.changes["notes"], ["second", None])

    def test_filter_by_patient_and_role_snapshot_survives_role_change(self):
        self.login(self.doc_a)
        self.client.patch(f"/api/patients/{self.p_a.pk}/", {"meld_score": 22}, format="json")
        self.doc_a.role = "nurse"
        self.doc_a.save()
        self.login(self.root)
        r = self.client.get("/api/audit/logs/", {"patient": self.p_a.pk, "action": "UPDATE"})
        rows = r.data["results"] if isinstance(r.data, dict) else r.data
        self.assertTrue(rows)
        self.assertEqual(rows[0]["user_role"], "doctor")          # role at the time, not today's
        self.assertEqual(rows[0]["patient_label"], "P-A")
