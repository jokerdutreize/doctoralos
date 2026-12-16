"""
RBAC end-to-end tests. Every request goes through real JWT login so that
authentication, deactivation and permission checks are exercised exactly as
in production.

Run:  python manage.py test accounts
"""
from rest_framework.test import APITestCase

from accounts.models import User
from audit.models import AuditLog
from patients.models import Patient, PatientAssignment
from clinical.models import ClinicalEvent


PW = "S3cure-Passw0rd!"


class RBACTestBase(APITestCase):
    def setUp(self):
        self.root = User.objects.create_user("root@test.org", PW, first_name="Root",
                                             last_name="Admin", role="super_admin")
        self.doc_a = User.objects.create_user("a@test.org", PW, first_name="Alice",
                                              last_name="Doc", role="doctor")
        self.doc_b = User.objects.create_user("b@test.org", PW, first_name="Bob",
                                              last_name="Doc", role="doctor")
        self.nurse = User.objects.create_user("n@test.org", PW, first_name="Nina",
                                              last_name="Nurse", role="nurse")
        self.recep = User.objects.create_user("r@test.org", PW, first_name="Rita",
                                              last_name="Desk", role="receptionist")
        self.p_a = Patient.objects.create(patient_id="P-A", name="Pat A",
                                          primary_doctor=self.doc_a, meld_score=20)
        self.p_b = Patient.objects.create(patient_id="P-B", name="Pat B",
                                          primary_doctor=self.doc_b, meld_score=30)

    def login(self, user):
        r = self.client.post("/api/auth/login/", {"email": user.email, "password": PW}, format="json")
        self.assertEqual(r.status_code, 200, r.content)
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {r.data['access']}")
        return r.data

    def logout(self):
        self.client.credentials()


class SuperAdminFlows(RBACTestBase):
    def test_1_super_admin_creates_doctor(self):
        self.login(self.root)
        r = self.client.post("/api/auth/users/", {
            "email": "new.doc@test.org", "first_name": "New", "last_name": "Doc",
            "role": "doctor", "password": PW,
            "doctor_profile": {"specialty": "Hepatology"},
            "permission_overrides": {"patients.create": True},
        }, format="json")
        self.assertEqual(r.status_code, 201, r.content)
        self.assertIn("patients.create", r.data["permissions"])
        self.assertTrue(AuditLog.objects.filter(action="CREATE", resource_type="User",
                                                resource_id=str(r.data["id"])).exists())
        # The new doctor can log in
        self.logout()
        r = self.client.post("/api/auth/login/", {"email": "new.doc@test.org", "password": PW}, format="json")
        self.assertEqual(r.status_code, 200)

    def test_2_super_admin_registers_patient(self):
        self.login(self.root)
        r = self.client.post("/api/patients/", {"first_name": "Jane", "last_name": "Roe",
                                                "sex": 2, "meld_score": 18}, format="json")
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual(r.data["name"], "Jane Roe")
        self.assertTrue(r.data["patient_id"].startswith("DTL-"))
        self.assertIsNone(r.data["primary_doctor"])
        self.assertTrue(AuditLog.objects.filter(action="CREATE", resource_type="Patient").exists())

    def test_3_and_4_assign_and_reassign(self):
        self.login(self.root)
        p = Patient.objects.create(patient_id="P-NEW", name="Unassigned")
        r = self.client.post(f"/api/patients/{p.pk}/assign/", {"doctor": self.doc_a.pk}, format="json")
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(r.data["primary_doctor"], self.doc_a.pk)

        r = self.client.post(f"/api/patients/{p.pk}/assign/",
                             {"doctor": self.doc_b.pk, "note": "Workload"}, format="json")
        self.assertEqual(r.status_code, 200)
        p.refresh_from_db()
        self.assertEqual(p.primary_doctor, self.doc_b)

        history = self.client.get(f"/api/patients/{p.pk}/assignments/").data
        self.assertEqual(len(history), 2)
        self.assertEqual(history[0]["doctor"], self.doc_b.pk)
        self.assertIsNone(history[0]["ended_at"])
        self.assertIsNotNone(history[1]["ended_at"])
        self.assertEqual(AuditLog.objects.filter(action="ASSIGN", resource_id=str(p.pk)).count(), 2)

        # Doctor's patient list reflects the assignment
        r = self.client.get(f"/api/auth/users/{self.doc_b.pk}/patients/")
        self.assertIn("P-NEW", [x["patient_id"] for x in r.data["results"]])

    def test_cannot_assign_to_non_doctor_or_inactive(self):
        self.login(self.root)
        r = self.client.post(f"/api/patients/{self.p_a.pk}/assign/", {"doctor": self.nurse.pk}, format="json")
        self.assertEqual(r.status_code, 400)
        self.doc_b.is_active = False
        self.doc_b.save()
        r = self.client.post(f"/api/patients/{self.p_a.pk}/assign/", {"doctor": self.doc_b.pk}, format="json")
        self.assertEqual(r.status_code, 400)

    def test_bulk_assign(self):
        self.login(self.root)
        r = self.client.post("/api/patients/bulk-assign/",
                             {"patients": [self.p_a.pk, self.p_b.pk], "doctor": self.doc_a.pk}, format="json")
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(r.data["updated"], 1)   # p_a already belonged to doc_a
        self.assertEqual(Patient.objects.filter(primary_doctor=self.doc_a).count(), 2)

    def test_archive_restore_and_permanent_delete(self):
        self.login(self.root)
        r = self.client.delete(f"/api/patients/{self.p_a.pk}/")
        self.assertEqual(r.status_code, 400)   # must archive first
        self.assertEqual(self.client.post(f"/api/patients/{self.p_a.pk}/archive/").status_code, 200)
        listed = [x["id"] for x in self.client.get("/api/patients/").data["results"]]
        self.assertNotIn(self.p_a.pk, listed)
        archived = [x["id"] for x in self.client.get("/api/patients/?archived=only").data["results"]]
        self.assertEqual(archived, [self.p_a.pk])
        self.assertEqual(self.client.post(f"/api/patients/{self.p_a.pk}/restore/").status_code, 200)
        self.client.post(f"/api/patients/{self.p_a.pk}/archive/")
        self.assertEqual(self.client.delete(f"/api/patients/{self.p_a.pk}/").status_code, 204)
        self.assertFalse(Patient.objects.filter(pk=self.p_a.pk).exists())
        for act in ("ARCHIVE", "RESTORE", "DELETE"):
            self.assertTrue(AuditLog.objects.filter(action=act, resource_type="Patient").exists(), act)

    def test_platform_stats(self):
        self.login(self.root)
        r = self.client.get("/api/analytics/platform/")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.data["kpis"]["total_patients"], 2)
        self.assertEqual(r.data["kpis"]["active_doctors"], 2)


class DoctorScoping(RBACTestBase):
    def test_5_doctor_only_sees_assigned_patients(self):
        self.login(self.doc_a)
        ids = [p["id"] for p in self.client.get("/api/patients/").data["results"]]
        self.assertEqual(ids, [self.p_a.pk])
        self.assertEqual(self.client.get(f"/api/patients/{self.p_a.pk}/").status_code, 200)
        # Another doctor's patient: 404 (existence not revealed)
        for url in [f"/api/patients/{self.p_b.pk}/",
                    f"/api/patients/{self.p_b.pk}/timepoints/",
                    f"/api/patients/{self.p_b.pk}/clinical-summary/",
                    f"/api/predictions/patient/{self.p_b.pk}/mortality-risk/"]:
            self.assertEqual(self.client.get(url).status_code, 404, url)
        search = self.client.get("/api/patients/search/?q=Pat").data
        self.assertEqual([p["id"] for p in search["results"]], [self.p_a.pk])
        critical = self.client.get("/api/patients/critical/").data
        self.assertEqual(critical["count"], 0)   # p_b (MELD 30) is not theirs
        stats = self.client.get("/api/analytics/hospital/").data
        self.assertEqual(stats["kpis"]["total_patients"], 1)

    def test_doctor_can_never_be_granted_view_all(self):
        # Even a stored override is ignored for doctors...
        self.doc_a.permission_overrides = {"patients.view_all": True}
        self.doc_a.save()
        self.login(self.doc_a)
        ids = [p["id"] for p in self.client.get("/api/patients/").data["results"]]
        self.assertEqual(ids, [self.p_a.pk])
        # ...and the API refuses to grant it.
        self.logout()
        self.login(self.root)
        r = self.client.patch(f"/api/auth/users/{self.doc_b.pk}/",
                              {"permission_overrides": {"patients.view_all": True}}, format="json")
        self.assertEqual(r.status_code, 400)

    def test_doctor_appointments_limited_to_assigned_patients(self):
        from django.utils import timezone
        from appointments.models import Appointment
        Appointment.objects.create(patient=self.p_b, doctor=self.doc_a, scheduled_at=timezone.now())
        self.login(self.doc_a)
        self.assertEqual(self.client.get("/api/appointments/").data["count"], 0)

    def test_doctor_can_edit_own_patient(self):
        self.login(self.doc_a)
        r = self.client.patch(f"/api/patients/{self.p_a.pk}/", {"phone": "555", "meld_score": 22}, format="json")
        self.assertEqual(r.status_code, 200, r.content)
        log = AuditLog.objects.get(action="UPDATE", resource_type="Patient")
        self.assertEqual(log.user, self.doc_a)
        self.assertEqual(log.changes["meld_score"], [20.0, 22.0])

    def test_6_doctor_without_edit_permission_cannot_modify(self):
        self.doc_a.permission_overrides = {"patients.edit_demographics": False,
                                           "patients.edit_clinical": False}
        self.doc_a.save()
        self.login(self.doc_a)
        r = self.client.patch(f"/api/patients/{self.p_a.pk}/", {"phone": "555"}, format="json")
        self.assertEqual(r.status_code, 403)
        # Partial permission: clinical only
        self.doc_a.permission_overrides = {"patients.edit_demographics": False}
        self.doc_a.save()
        r = self.client.patch(f"/api/patients/{self.p_a.pk}/", {"phone": "555"}, format="json")
        self.assertEqual(r.status_code, 403)
        r = self.client.patch(f"/api/patients/{self.p_a.pk}/", {"meld_score": 21}, format="json")
        self.assertEqual(r.status_code, 200)
        # Cannot edit another doctor's patient at all
        r = self.client.patch(f"/api/patients/{self.p_b.pk}/", {"meld_score": 21}, format="json")
        self.assertEqual(r.status_code, 404)

    def test_7_doctor_without_archive_permission_cannot_delete(self):
        self.login(self.doc_a)
        self.assertEqual(self.client.post(f"/api/patients/{self.p_a.pk}/archive/").status_code, 403)
        self.assertEqual(self.client.delete(f"/api/patients/{self.p_a.pk}/").status_code, 403)
        self.assertTrue(Patient.objects.filter(pk=self.p_a.pk, is_archived=False).exists())

    def test_doctor_with_granted_archive_permission(self):
        self.doc_a.permission_overrides = {"patients.archive": True}
        self.doc_a.save()
        self.login(self.doc_a)
        self.assertEqual(self.client.post(f"/api/patients/{self.p_a.pk}/archive/").status_code, 200)
        self.assertEqual(self.client.post(f"/api/patients/{self.p_b.pk}/archive/").status_code, 404)
        # Permanent deletion stays super-admin only
        self.assertEqual(self.client.delete(f"/api/patients/{self.p_a.pk}/").status_code, 403)

    def test_doctor_create_requires_permission_and_self_assigns(self):
        self.login(self.doc_a)
        self.assertEqual(self.client.post("/api/patients/", {"name": "X"}, format="json").status_code, 403)
        self.doc_a.permission_overrides = {"patients.create": True}
        self.doc_a.save()
        r = self.client.post("/api/patients/", {"name": "X"}, format="json")
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual(r.data["primary_doctor"], self.doc_a.pk)
        # but cannot choose another doctor without patients.assign
        r = self.client.post("/api/patients/", {"name": "Y", "primary_doctor": self.doc_b.pk}, format="json")
        self.assertEqual(r.status_code, 403)


class UnauthorizedRequests(RBACTestBase):
    def test_8_handcrafted_requests_rejected(self):
        # Anonymous
        for url in ["/api/patients/", "/api/analytics/hospital/", "/api/audit/logs/",
                    "/api/auth/users/", "/api/analytics/platform/"]:
            self.assertEqual(self.client.get(url).status_code, 401, url)

        self.login(self.doc_a)
        forbidden = [
            ("get",   "/api/auth/users/", None),
            ("post",  "/api/auth/users/", {"email": "x@y.z", "first_name": "x", "last_name": "y",
                                           "role": "doctor", "password": PW}),
            ("patch", f"/api/auth/users/{self.doc_a.pk}/", {"role": "admin"}),
            ("get",   "/api/audit/logs/", None),
            ("get",   "/api/analytics/platform/", None),
            ("get",   "/api/auth/doctors/", None),
            ("post",  f"/api/patients/{self.p_a.pk}/assign/", {"doctor": self.doc_b.pk}),
            ("post",  "/api/patients/bulk-assign/", {"patients": [self.p_a.pk], "doctor": self.doc_b.pk}),
        ]
        for method, url, body in forbidden:
            r = getattr(self.client, method)(url, body, format="json")
            self.assertEqual(r.status_code, 403, f"{method} {url}")
        # Self-service profile update cannot change role
        self.client.put("/api/auth/me/", {"role": "super_admin", "first_name": "Al"}, format="json")
        self.doc_a.refresh_from_db()
        self.assertEqual(self.doc_a.role, "doctor")

    def test_role_escalation_blocked_even_for_super_admin_api(self):
        self.login(self.root)
        r = self.client.patch(f"/api/auth/users/{self.doc_a.pk}/", {"role": "super_admin"}, format="json")
        self.assertEqual(r.status_code, 400)
        r = self.client.patch(f"/api/auth/users/{self.doc_a.pk}/",
                              {"permission_overrides": {"users.manage": True}}, format="json")
        self.assertEqual(r.status_code, 400)
        r = self.client.patch(f"/api/auth/users/{self.doc_a.pk}/",
                              {"permission_overrides": {"bogus.perm": True}}, format="json")
        self.assertEqual(r.status_code, 400)
        r = self.client.post(f"/api/auth/users/{self.root.pk}/deactivate/")
        self.assertEqual(r.status_code, 400)   # cannot lock yourself out

    def test_clinical_events_scoped(self):
        from django.utils import timezone
        ClinicalEvent.objects.create(patient=self.p_b, event_type="note", timestamp=timezone.now())
        self.login(self.doc_a)
        self.assertEqual(self.client.get("/api/clinical/events/").data["count"], 0)
        r = self.client.post("/api/clinical/events/", {"patient": self.p_b.pk, "event_type": "note",
                                                        "timestamp": timezone.now().isoformat()}, format="json")
        self.assertEqual(r.status_code, 403)

    def test_receptionist_sees_no_clinical_data(self):
        self.login(self.recep)
        r = self.client.get(f"/api/patients/{self.p_b.pk}/")
        self.assertEqual(r.status_code, 200)
        self.assertNotIn("meld_score", r.data)
        self.assertEqual(self.client.get(f"/api/patients/{self.p_b.pk}/timepoints/").status_code, 403)
        self.assertEqual(self.client.patch(f"/api/patients/{self.p_b.pk}/",
                                           {"meld_score": 10}, format="json").status_code, 403)
        self.assertEqual(self.client.patch(f"/api/patients/{self.p_b.pk}/",
                                           {"phone": "123"}, format="json").status_code, 200)
        r = self.client.post("/api/patients/", {"name": "Walk In"}, format="json")
        self.assertEqual(r.status_code, 201)
        self.assertIsNone(r.data["primary_doctor"])


class Deactivation(RBACTestBase):
    def test_9_deactivated_doctor_cannot_access(self):
        tokens = self.login(self.doc_a)
        self.assertEqual(self.client.get("/api/patients/").status_code, 200)

        self.logout()
        self.login(self.root)
        r = self.client.post(f"/api/auth/users/{self.doc_a.pk}/deactivate/")
        self.assertEqual(r.status_code, 200)
        self.assertFalse(r.data["is_active"])

        # Existing access token stops working immediately
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {tokens['access']}")
        self.assertEqual(self.client.get("/api/patients/").status_code, 401)
        # Refresh token is refused
        self.logout()
        r = self.client.post("/api/auth/refresh/", {"refresh": tokens["refresh"]}, format="json")
        self.assertEqual(r.status_code, 401)
        # New login refused with a generic message
        r = self.client.post("/api/auth/login/", {"email": self.doc_a.email, "password": PW}, format="json")
        self.assertEqual(r.status_code, 401)
        self.assertTrue(AuditLog.objects.filter(action="DEACTIVATE", resource_id=str(self.doc_a.pk)).exists())
        self.assertTrue(AuditLog.objects.filter(action="LOGIN_FAILED", user=self.doc_a).exists())


class ActivityLog(RBACTestBase):
    def test_10_admin_actions_recorded(self):
        self.login(self.root)
        r = self.client.post("/api/auth/users/", {
            "email": "d2@test.org", "first_name": "D", "last_name": "Two",
            "role": "doctor", "password": PW}, format="json")
        uid = r.data["id"]
        self.client.patch(f"/api/auth/users/{uid}/", {"permission_overrides": {"patients.create": True}},
                          format="json")
        pid = self.client.post("/api/patients/", {"name": "Logged"}, format="json").data["id"]
        self.client.patch(f"/api/patients/{pid}/", {"phone": "1"}, format="json")
        self.client.post(f"/api/patients/{pid}/assign/", {"doctor": uid}, format="json")
        self.client.post(f"/api/patients/{pid}/archive/")

        logs = self.client.get("/api/audit/logs/?page=1").data["results"]
        actions = {(l["action"], l["resource_type"]) for l in logs}
        for expected in [("LOGIN", "User"), ("CREATE", "User"), ("PERMISSIONS", "User"),
                         ("CREATE", "Patient"), ("UPDATE", "Patient"),
                         ("ASSIGN", "Patient"), ("ARCHIVE", "Patient")]:
            self.assertIn(expected, actions)
        self.assertTrue(all(l["user_email"] == self.root.email for l in logs))
        self.assertTrue(all(l["timestamp"] for l in logs))
        # Filtering by action works
        only = self.client.get("/api/audit/logs/?action=ASSIGN").data["results"]
        self.assertEqual({l["action"] for l in only}, {"ASSIGN"})


class CompromisedCredentialRotation(APITestCase):
    """rotate_compromised_credentials: dry run by default; rotates only published passwords."""

    def setUp(self):
        self.exposed = User.objects.create_user("seed@t.org", "doctor1234", first_name="S", last_name="E", role="doctor")
        self.safe = User.objects.create_user("safe@t.org", PW, first_name="S", last_name="A", role="doctor")

    def test_dry_run_changes_nothing_and_apply_rotates(self):
        import tempfile, os
        from io import StringIO
        from django.core.management import call_command
        out = StringIO()
        call_command("rotate_compromised_credentials", stdout=out)
        self.assertIn("seed@t.org", out.getvalue())
        self.assertNotIn("safe@t.org", out.getvalue())
        self.exposed.refresh_from_db()
        self.assertTrue(self.exposed.check_password("doctor1234"))

        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "creds.txt")
            call_command("rotate_compromised_credentials", apply=True, output=path, stdout=StringIO())
            content = open(path, encoding="utf-8").read()
        self.exposed.refresh_from_db(); self.safe.refresh_from_db()
        self.assertFalse(self.exposed.check_password("doctor1234"))
        self.assertTrue(self.safe.check_password(PW))
        new_pw = [l.split("\t")[2] for l in content.splitlines() if l.startswith("seed@t.org")][0]
        self.assertTrue(self.exposed.check_password(new_pw))
        self.assertTrue(AuditLog.objects.filter(resource_type="User", resource_id=str(self.exposed.pk)).exists())

    def test_refuses_to_write_inside_repository(self):
        from django.conf import settings
        from django.core.management import call_command
        from django.core.management.base import CommandError
        from io import StringIO
        with self.assertRaises(CommandError):
            call_command("rotate_compromised_credentials", apply=True,
                         output=str(settings.BASE_DIR / "creds.txt"), stdout=StringIO())
        self.assertFalse((settings.BASE_DIR / "creds.txt").exists())
