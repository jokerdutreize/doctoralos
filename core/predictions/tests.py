from rest_framework.test import APITestCase

from accounts.models import User
from patients.models import Patient, PatientTimepoint
from predictions import model_loader
from predictions.models import PredictionRecord

PW = "S3cure-Passw0rd!"


class RiskFixture(APITestCase):
    """Shared users/patients; holds no tests so subclasses don't re-run them."""

    def setUp(self):
        self.doc = User.objects.create_user("d@t.org", PW, first_name="D", last_name="Oc", role="doctor")
        self.other = User.objects.create_user("o@t.org", PW, first_name="O", last_name="Th", role="doctor")
        self.recep = User.objects.create_user("r@t.org", PW, first_name="R", last_name="Ec", role="receptionist")
        self.p = Patient.objects.create(patient_id="P1", name="Pat", primary_doctor=self.doc,
                                        meld_score=18, cold_ischemia_time=300)
        self.p_missing = Patient.objects.create(patient_id="P2", name="NoCit", primary_doctor=self.doc,
                                                meld_score=18)
        PatientTimepoint.objects.create(patient=self.p, timepoint="month1", bilirubin=20)
        PatientTimepoint.objects.create(patient=self.p, timepoint="year1", bilirubin=40)

    def auth(self, user):
        r = self.client.post("/api/auth/login/", {"email": user.email, "password": PW}, format="json")
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {r.data['access']}")

    def url(self, p):
        return f"/api/predictions/patient/{p.pk}/overview/"


class RiskOverviewTests(RiskFixture):

    def test_overview_matches_existing_model_output(self):
        self.auth(self.doc)
        r = self.client.get(self.url(self.p))
        self.assertEqual(r.status_code, 200)
        mort, rej, inf = r.data["risks"]
        expected = model_loader.predict_mortality(self.p)
        self.assertEqual(mort["probability"], expected["probability"])      # methodology unchanged
        self.assertEqual(mort["risk_band"], expected["risk_band"])
        self.assertFalse(mort["uncertainty"]["available"])                  # no invented confidence
        self.assertAlmostEqual(sum(f["contribution_pct"] for f in mort["factors"]), 100, delta=0.2)
        self.assertEqual(rej["status"], "insufficient_training_data")
        self.assertEqual(inf["status"], "no_outcome_data")
        self.assertIn("Bilirubin rose", " ".join(i["text"] for i in r.data["insights"]["review_areas"]))

    def test_missing_input_is_explained(self):
        self.auth(self.doc)
        mort = self.client.get(self.url(self.p_missing)).data["risks"][0]
        self.assertEqual(mort["status"], "missing_input")
        self.assertEqual([m["field"] for m in mort["missing_inputs"]], ["cold_ischemia_time"])
        self.assertFalse(PredictionRecord.objects.filter(patient=self.p_missing).exists())

    def test_history_only_records_real_changes(self):
        self.auth(self.doc)
        self.client.get(self.url(self.p))
        self.client.get(self.url(self.p))                      # unchanged → no new row
        self.assertEqual(PredictionRecord.objects.filter(patient=self.p).count(), 1)
        # Editing a model input through the API records a new prediction
        self.client.patch(f"/api/patients/{self.p.pk}/", {"meld_score": 35}, format="json")
        recs = PredictionRecord.objects.filter(patient=self.p).order_by("created_at")
        self.assertEqual(recs.count(), 2)
        self.assertEqual(recs.last().trigger, "data_update")
        hist = self.client.get(self.url(self.p)).data["history"]
        self.assertEqual(len(hist), 2)
        self.assertEqual(hist[1]["changed_inputs"]["meld_score"], [18.0, 35.0])
        self.assertIsNotNone(hist[1]["change"])
        mort = self.client.get(self.url(self.p)).data["risks"][0]
        self.assertIn(mort["trend"]["direction"], ("increasing", "decreasing", "stable"))

    def test_access_control(self):
        self.auth(self.other)
        self.assertEqual(self.client.get(self.url(self.p)).status_code, 404)    # not their patient
        self.auth(self.recep)
        self.assertEqual(self.client.get(self.url(self.p)).status_code, 403)    # no clinical access
        self.client.credentials()
        self.assertEqual(self.client.get(self.url(self.p)).status_code, 401)


class PatientTabEndpointTests(RiskFixture):
    def test_patient_tab_endpoints_scoped(self):
        urls = [f"/api/patients/{self.p.pk}/medical-history/", f"/api/patients/{self.p.pk}/research/",
                f"/api/predictions/patient/{self.p.pk}/insights/"]
        self.auth(self.doc)
        for u in urls:
            self.assertEqual(self.client.get(u).status_code, 200, u)
        self.auth(self.other)
        for u in urls:
            self.assertEqual(self.client.get(u).status_code, 404, u)
        self.auth(self.recep)
        for u in urls:
            self.assertEqual(self.client.get(u).status_code, 403, u)

    def test_insights_endpoint_does_not_record(self):
        self.auth(self.doc)
        self.client.get(f"/api/predictions/patient/{self.p.pk}/insights/")
        self.assertFalse(PredictionRecord.objects.filter(patient=self.p).exists())

    def test_research_profile_content(self):
        self.auth(self.doc)
        r = self.client.get(f"/api/patients/{self.p.pk}/research/").data
        names = {e["name"]: e for e in r["eligibility"]}
        self.assertTrue(names["Mortality model — scoring"]["eligible"])
        self.assertFalse(names["Rejection outcome analyses"]["eligible"])
        self.assertEqual([p["timepoint"] for p in r["longitudinal"]["series"]], ["month1", "year1"])
        r = self.client.get(f"/api/patients/{self.p_missing.pk}/research/").data
        scoring = next(e for e in r["eligibility"] if e["name"] == "Mortality model — scoring")
        self.assertFalse(scoring["eligible"])


class ModelSafetyLabelling(RiskFixture):

    def test_model_card_states_limitations(self):
        self.auth(self.doc)
        card = self.client.get(self.url(self.p)).data["model"]
        self.assertIn("not for autonomous clinical decisions", card["intended_use"])
        text = " ".join(card["limitations"])
        for phrase in ("Internal validation only", "No external", "Not calibrated", "8 deaths"):
            self.assertIn(phrase, text)
        self.assertFalse(card["validation"]["external_validation"])
