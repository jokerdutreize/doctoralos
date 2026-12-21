from io import StringIO

from django.core.management import call_command
from rest_framework.test import APITestCase

from accounts.models import User
from audit.models import AuditLog
from patients.models import DataQualityFlag, Patient

PW = "S3cure-Passw0rd!"


class DataQualityTests(APITestCase):

    def setUp(self):
        self.doc = User.objects.create_user("d@t.org", PW, first_name="D", last_name="Oc", role="doctor")
        self.other = User.objects.create_user("o@t.org", PW, first_name="O", last_name="Th", role="doctor")
        self.res = User.objects.create_user("r@t.org", PW, first_name="R", last_name="Es", role="researcher")
        self.recep = User.objects.create_user("c@t.org", PW, first_name="C", last_name="Ep", role="receptionist")
        self.bad = Patient.objects.create(patient_id="B1", name="Bad", primary_doctor=self.doc,
                                          child_pugh_category="10", child_pugh_score=9, meld_score=-3,
                                          cold_ischemia_time=300)
        self.ok = Patient.objects.create(patient_id="G1", name="Good", primary_doctor=self.doc,
                                         child_pugh_category="B", child_pugh_score=8, meld_score=18,
                                         cold_ischemia_time=300)

    def audit(self):
        call_command("audit_data_quality", stdout=StringIO())

    def auth(self, user):
        r = self.client.post("/api/auth/login/", {"email": user.email, "password": PW}, format="json")
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {r.data['access']}")

    def resolve_url(self, flag):
        return f"/api/patients/{flag.patient_id}/data-quality/{flag.pk}/resolve/"

    # ── detection ────────────────────────────────────────────────────────────
    def test_audit_flags_without_modifying_records(self):
        before = list(Patient.objects.values().order_by("pk"))
        self.audit()
        self.audit()                                              # idempotent
        self.assertEqual(list(Patient.objects.values().order_by("pk")), before)
        codes = set(DataQualityFlag.objects.filter(patient=self.bad).values_list("code", flat=True))
        self.assertEqual(codes, {"invalid_child_pugh_class", "meld_impossible"})
        self.assertFalse(DataQualityFlag.objects.filter(patient=self.ok).exists())
        self.assertEqual(DataQualityFlag.objects.get(code="invalid_child_pugh_class").recorded_value, "10")

    def test_rerun_keeps_resolved_decisions(self):
        self.audit()
        f = DataQualityFlag.objects.get(code="meld_impossible")
        f.status, f.resolution_note = "confirmed", "checked"
        f.save()
        self.audit()
        f.refresh_from_db()
        self.assertEqual(f.status, "confirmed")

    # ── API exposure and safety gate ─────────────────────────────────────────
    def test_detail_exposes_open_flags_and_gate_blocks_score(self):
        self.audit()
        self.auth(self.doc)
        d = self.client.get(f"/api/patients/{self.bad.pk}/").data
        self.assertEqual({f["code"] for f in d["data_quality_flags"]}, {"invalid_child_pugh_class", "meld_impossible"})
        mort = self.client.get(f"/api/predictions/patient/{self.bad.pk}/overview/").data["risks"][0]
        self.assertEqual(mort["status"], "data_under_verification")
        self.assertNotIn("probability", mort)
        self.assertEqual([f["field"] for f in mort["flagged_inputs"]], ["meld_score"])
        ok = self.client.get(f"/api/predictions/patient/{self.ok.pk}/overview/").data["risks"][0]
        self.assertEqual(ok["status"], "available")

    def test_receptionist_does_not_see_flags(self):
        self.audit()
        self.auth(self.recep)
        d = self.client.get(f"/api/patients/{self.bad.pk}/").data
        self.assertNotIn("data_quality_flags", d)

    # ── resolution ───────────────────────────────────────────────────────────
    def test_resolve_requires_note_and_valid_status(self):
        self.audit()
        f = DataQualityFlag.objects.get(code="invalid_child_pugh_class")
        self.auth(self.doc)
        self.assertEqual(self.client.post(self.resolve_url(f), {"status": "confirmed"}, format="json").status_code, 400)
        self.assertEqual(self.client.post(self.resolve_url(f), {"status": "fixed", "note": "x"}, format="json").status_code, 400)
        f.refresh_from_db()
        self.assertEqual(f.status, "open")

    def test_corrected_requires_an_actual_edit(self):
        self.audit()
        f = DataQualityFlag.objects.get(code="invalid_child_pugh_class")
        self.auth(self.doc)
        r = self.client.post(self.resolve_url(f), {"status": "corrected", "note": "per chart"}, format="json")
        self.assertEqual(r.status_code, 400)
        r = self.client.patch(f"/api/patients/{self.bad.pk}/", {"child_pugh_category": "B"}, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        r = self.client.post(self.resolve_url(f), {"status": "corrected", "note": "per chart"}, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        f.refresh_from_db()
        self.assertEqual((f.status, f.resolved_by, f.recorded_value), ("corrected", self.doc, "10"))  # original kept
        log = AuditLog.objects.filter(resource_type="DataQualityFlag", resource_id=str(f.pk)).get()
        self.assertEqual(log.patient_ref, str(self.bad.pk))
        self.assertEqual(log.changes["value"], ["10", "B"])
        # already resolved → decision cannot be overwritten
        r = self.client.post(self.resolve_url(f), {"status": "dismissed", "note": "x"}, format="json")
        self.assertEqual(r.status_code, 400)

    def test_resolve_permissions_and_scope(self):
        self.audit()
        f = DataQualityFlag.objects.get(code="meld_impossible")
        body = {"status": "confirmed", "note": "checked"}
        self.auth(self.res)            # view_clinical but not edit_clinical
        self.assertEqual(self.client.post(self.resolve_url(f), body, format="json").status_code, 403)
        self.auth(self.other)          # doctor not assigned to this patient
        self.assertEqual(self.client.post(self.resolve_url(f), body, format="json").status_code, 404)
        self.auth(self.recep)
        self.assertIn(self.client.post(self.resolve_url(f), body, format="json").status_code, (403, 404))
        f.refresh_from_db()
        self.assertEqual(f.status, "open")


class PseudonymizePatients(APITestCase):
    """pseudonymize_patients: names replaced, clinical values and IDs untouched, dry run writes nothing."""

    def setUp(self):
        self.m = Patient.objects.create(patient_id="P1", name="Zed Original Male", sex=1, meld_score=12.5,
                                        phone="123", emergency_contact_name="Kin")
        self.f = Patient.objects.create(patient_id="P2", name="Yva Original Female", sex=2, meld_score=20)

    def test_dry_run_changes_nothing(self):
        call_command("pseudonymize_patients", stdout=StringIO())
        self.m.refresh_from_db()
        self.assertEqual(self.m.name, "Zed Original Male")

    def test_confirm_replaces_names_only(self):
        call_command("pseudonymize_patients", "--confirm", stdout=StringIO())
        from patients.management.commands.pseudonymize_patients import FEMALE, MALE
        self.m.refresh_from_db(); self.f.refresh_from_db()
        self.assertNotIn("Original", self.m.name + self.f.name)
        self.assertIn(self.m.first_name, MALE)
        self.assertIn(self.f.first_name, FEMALE)
        self.assertEqual(self.m.name, f"{self.m.first_name} {self.m.last_name}")
        self.assertNotEqual(self.m.name, self.f.name)
        self.assertEqual((self.m.patient_id, self.m.meld_score), ("P1", 12.5))
        self.assertEqual((self.m.phone, self.m.emergency_contact_name), ("", ""))

    def test_ids_replaced_everywhere_but_not_credentials(self):
        self.m.patient_id, self.m.hospitalization_number = "201912345", "1640633"
        self.m.save()
        slt = Patient.objects.create(patient_id="SLT-1777777", hospitalization_number="1777777", name="S", sex=1)
        flag = DataQualityFlag.objects.create(patient=self.f, field="hospitalization_number", code="x",
                                              severity="error", recorded_value="2018-09-", source_value="1555555",
                                              description="source has 1555555; see 201912345")
        user = User.objects.create_user("h@t.org", "pw-1640633-x", first_name="A", last_name="B", role="doctor")
        hashed = user.password
        call_command("pseudonymize_patients", "--confirm", "--ids", stdout=StringIO())
        self.m.refresh_from_db(); slt.refresh_from_db(); flag.refresh_from_db(); user.refresh_from_db()
        self.assertRegex(self.m.patient_id, r"^PS\d{7}$")
        self.assertRegex(self.m.hospitalization_number, r"^HN\d{7}$")
        self.assertRegex(slt.patient_id, r"^SLT-PS\d{7}$")
        self.assertEqual(flag.recorded_value, "2018-09-")           # not an identifier: kept
        self.assertRegex(flag.source_value, r"^HN\d{7}$")
        self.assertNotIn("1555555", flag.description)
        self.assertIn(self.m.patient_id, flag.description)          # cross-reference follows the new ID
        self.assertEqual(user.password, hashed)
        self.assertEqual(self.m.meld_score, 12.5)
