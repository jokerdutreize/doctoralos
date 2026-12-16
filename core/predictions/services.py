"""
Clinical decision-support assembly for the Risk Prediction page.

Everything here is *derived* from data that exists — the patient record,
lab timepoints, stored prediction records and the trained model artifact.
The prediction method itself lives in model_loader.predict_mortality and is
deliberately not changed here; this module only adds explanation,
transparency and history around it.

Nothing is invented: when something is unknown (model uncertainty,
measurement dates, rejection/infection outcomes) the response says so and
says why.
"""
from __future__ import annotations

import hashlib
import json
import math

from django.utils import timezone

from patients.models import Patient, PatientTimepoint
from . import model_loader
from .models import PredictionRecord

MODEL_NAME = "Post-transplant mortality risk — logistic regression"

# Trend / significance thresholds (absolute change in model score)
TREND_THRESHOLD       = 0.02
SIGNIFICANT_THRESHOLD = 0.10
BAND_THRESHOLDS       = {"moderate": 0.20, "high": 0.50}   # as used by model_loader
EXTRAPOLATION_Z       = 3.0

# Static, factual descriptions of model inputs. Reference ranges are the
# standard published scales; they describe the measure, not this model.
FACTOR_INFO = {
    "meld_score": {
        "label": "MELD score",
        "unit": "",
        "source": "Patient record · pre-transplant MELD",
        "reference": "Standard scale 6–40 (higher = more severe liver dysfunction). "
                     "Severity bands commonly used: <10, 10–19, 20–29, ≥30.",
        "reference_low": 6, "reference_high": 40,
        "explanation": "Model for End-Stage Liver Disease score, computed from bilirubin, INR and "
                       "creatinine (± sodium). It is a validated predictor of short-term mortality "
                       "in end-stage liver disease and is used for transplant allocation.",
        "caveat": None,
    },
    "cold_ischemia_time": {
        "label": "Cold ischemia time",
        "unit": "min",
        "source": "Patient record · operative data",
        "reference": "Published guidance commonly targets ≤ 8–12 h (480–720 min) for deceased-donor "
                     "liver grafts; longer times are associated with poorer graft outcomes.",
        "reference_low": None, "reference_high": 720,
        "explanation": "Time the donor liver was preserved cold between procurement and reperfusion.",
        "caveat": None,   # filled in dynamically when the fitted sign contradicts the literature
    },
    "age": {
        "label": "Age", "unit": "years", "source": "Patient record · demographics",
        "reference": None, "reference_low": None, "reference_high": None,
        "explanation": "Recipient age at transplant.", "caveat": None,
    },
}

# Clinically relevant fields checked for completeness (not model inputs)
COMPLETENESS_FIELDS = [
    ("meld_score", "MELD score"), ("cold_ischemia_time", "Cold ischemia time"),
    ("child_pugh_score", "Child-Pugh score"), ("child_pugh_category", "Child-Pugh class"),
    ("bmi", "BMI"), ("operation_date", "Operation date"), ("status", "Clinical status"),
    ("warm_ischemia_time", "Warm ischemia time"), ("icu_days", "ICU stay"),
    ("donor_type", "Donor type"),
]
LAB_FIELDS = [
    ("alt", "ALT"), ("ast", "AST"), ("bilirubin", "Bilirubin"), ("ggt", "GGT"), ("alp", "ALP"),
    ("creatinine", "Creatinine"), ("urea", "Urea"), ("inr", "INR"), ("albumin", "Albumin"),
    ("wbc", "WBC"), ("hemoglobin", "Hemoglobin"), ("platelets", "Platelets"),
    ("tacrolimus_level", "Tacrolimus level"),
]
TIMEPOINT_ORDER = ["preop", "surgery", "week1", "month1", "year1"]


# ── Model metadata ────────────────────────────────────────────────────────────

_version_cache: dict = {}


def model_version() -> str | None:
    if not model_loader.model_available():
        return None
    path = model_loader.MODEL_PATH
    mtime = path.stat().st_mtime
    if _version_cache.get("mtime") != mtime:
        digest = hashlib.sha256(path.read_bytes()).hexdigest()[:10]
        _version_cache.update(mtime=mtime, version=digest)
    return _version_cache["version"]


VALIDATION_REPORT = model_loader.MODEL_PATH.with_name("mortality_validation_report.json")
INTENDED_USE = ("Exploratory research model. Not clinically validated; not for autonomous clinical "
                "decisions. Any output must be interpreted by a clinician alongside the full record.")


def _validation_report() -> dict | None:
    """ml-service/validate_procedure.py output, only if it describes the deployed model."""
    try:
        r = json.loads(VALIDATION_REPORT.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    return r if r.get("model_version") == model_version() else None


def model_limitations(m: dict, report: dict | None) -> list[str]:
    out = [
        f"Internal validation only (leave-one-out cross-validation on the {m['n_total']} training patients). "
        "No external or temporal validation.",
        f"Only {m['n_events']} deaths in the training data ({m['n_events'] / max(len(m['features']), 1):.0f} "
        "events per variable), so estimates are unstable.",
        "Not calibrated: trained with balanced class weights, the score is not a probability of death.",
        "The outcome is the recorded status at export time, without a fixed follow-up horizon.",
    ]
    if report:
        lo, hi = report["procedures"]["nested_selection"]["delong_95ci"]
        cal = report["calibration"]
        sens = report.get("sensitivity", {}).get("exclude_meld_outside_6_to_40")
        out[0] += f" AUROC {report['procedures']['nested_selection']['auc']:.2f} (DeLong 95% CI {lo:.2f}–{hi:.2f})."
        out[2] += (f" Mean score {cal['mean_predicted']:.0%} vs {cal['observed_rate']:.1%} observed mortality "
                   f"(≈{cal['calibration_in_the_large_ratio']:.0f}× too high).")
        if sens:
            out.append(f"Training data included MELD values outside the standard 6–40 range. Excluding them, "
                       f"AUROC is {sens['auc']:.2f} (95% CI {sens['delong_95ci'][0]:.2f}–{sens['delong_95ci'][1]:.2f}).")
    return out


def model_card() -> dict | None:
    if not model_loader.model_available():
        return None
    m = model_loader._load_model()
    base_rate = m["n_events"] / m["n_total"] if m["n_total"] else None
    report = _validation_report()
    return {
        "name": MODEL_NAME,
        "version": model_version(),
        "algorithm": "Standardised logistic regression (class-weight balanced)",
        "features": [{"key": f, "label": FACTOR_INFO.get(f, {}).get("label", f)} for f in m["features"]],
        "trained_at": m["trained_at"],
        "n_total": m["n_total"],
        "n_events": m["n_events"],
        "observed_event_rate": round(base_rate, 4) if base_rate is not None else None,
        "validation": {
            "method": "Leave-one-out cross-validation on the training cohort (internal only)",
            "cv_auc": round(m["cv_auc"], 3),
            "external_validation": False,
            "calibration": (f"Poor: mean out-of-fold score {report['calibration']['mean_predicted']:.0%} vs "
                            f"{report['calibration']['observed_rate']:.1%} observed; calibration slope "
                            f"{report['calibration']['calibration_slope']:.2f}. The output is a relative score, "
                            "not a probability." if report else
                            "Not assessed. The model was fitted with balanced class weights, so its "
                            "output is a relative risk score and is not calibrated to the observed "
                            f"event rate ({base_rate:.1%})." if base_rate is not None else "Not assessed."),
        },
        "band_thresholds": BAND_THRESHOLDS,
        "caveat": m["caveat"],
        "intended_use": INTENDED_USE,
        "limitations": model_limitations(m, report),
        "validation_report": None if report is None else {
            k: report[k] for k in ("procedures", "sensitivity", "repeated_cv", "calibration", "reproducibility")},
    }


# ── Mortality assessment ──────────────────────────────────────────────────────

def _cohort_values(field: str) -> list[float]:
    return sorted(
        v for v in Patient.objects.filter(is_archived=False, **{f"{field}__isnull": False})
        .values_list(field, flat=True)
    )


def _percentile(sorted_vals: list[float], x: float) -> float | None:
    if not sorted_vals:
        return None
    below = sum(1 for v in sorted_vals if v < x)
    equal = sum(1 for v in sorted_vals if v == x)
    return round((below + 0.5 * equal) / len(sorted_vals) * 100, 1)


def _cohort_score_percentile(prob: float) -> float | None:
    """Where this patient's model score sits among all scorable patients."""
    m = model_loader._load_model()
    feats = m["features"]
    rows = Patient.objects.filter(is_archived=False).values_list(*feats)
    scores = []
    for row in rows:
        if any(v is None for v in row):
            continue
        z = [(v - mu) / sd for v, mu, sd in zip(row, m["scaler_mean"], m["scaler_scale"])]
        logit = m["intercept"] + sum(c * x for c, x in zip(m["coef"], z))
        scores.append(1 / (1 + math.exp(-logit)))
    return _percentile(sorted(scores), prob)


def _input_warnings(feature: str, value: float) -> list[str]:
    w = []
    if feature == "meld_score":
        if value < 6:
            w.append(f"Recorded MELD ({value:.1f}) is below the standard minimum of 6 — the stored value "
                     "may be an uncapped/raw calculation. Verify against source documentation.")
        elif value > 40:
            w.append(f"Recorded MELD ({value:.1f}) exceeds the standard cap of 40. Verify the value.")
    if feature == "cold_ischemia_time" and value == 0:
        w.append("Cold ischemia time recorded as 0 min — may indicate a missing value coded as zero.")
    return w


def mortality_assessment(patient: Patient) -> dict:
    if not model_loader.model_available():
        return {
            "risk_type": "mortality", "label": "Mortality risk", "status": "model_unavailable",
            "status_label": "Model unavailable",
            "reason": "The mortality model artifact is not deployed on this server (run ml-service/train.py).",
        }

    m = model_loader._load_model()
    feats = m["features"]
    missing = [{"field": f, "label": FACTOR_INFO.get(f, {}).get("label", f)}
               for f in feats if getattr(patient, f, None) is None]
    if missing:
        return {
            "risk_type": "mortality", "label": "Mortality risk", "status": "missing_input",
            "status_label": "Missing input data",
            "reason": "The model requires " + ", ".join(x["label"] for x in missing)
                      + ", which is not recorded for this patient.",
            "missing_inputs": missing,
        }

    # Safety gate: no score from inputs known to be wrong (open "error" data-quality flags).
    from patients.models import DataQualityFlag
    flagged = list(DataQualityFlag.objects.filter(patient=patient, field__in=feats, status="open", severity="error")
                   .values("field", "code", "description", "recorded_value", "source_value"))
    if flagged:
        return {
            "risk_type": "mortality", "label": "Mortality risk", "status": "data_under_verification",
            "status_label": "Inputs under verification",
            "reason": "No score is shown because " + ", ".join(sorted({FACTOR_INFO.get(f["field"], {}).get("label", f["field"])
                                                                        for f in flagged}))
                      + " is flagged as incorrect in this patient's record. Resolve the data-quality flag first.",
            "flagged_inputs": flagged,
        }

    result = model_loader.predict_mortality(patient)   # unchanged prediction method
    prob = result["probability"]

    coef_sign_contradicts = {}
    factors = []
    for f, coef, mu, sd in zip(feats, m["coef"], m["scaler_mean"], m["scaler_scale"]):
        value = float(getattr(patient, f))
        z = (value - mu) / sd
        logodds = coef * z
        info = FACTOR_INFO.get(f, {"label": f, "unit": "", "explanation": "", "reference": None,
                                  "source": "Patient record", "caveat": None})
        caveat = info.get("caveat")
        if f == "cold_ischemia_time" and coef < 0:
            coef_sign_contradicts[f] = True
            caveat = ("In this model, longer cold ischemia is associated with a LOWER score. This "
                      "contradicts published evidence and most likely reflects the very small number of "
                      f"deaths ({m['n_events']}) in the training data. Do not interpret it clinically.")
        factors.append({
            "key": f,
            "label": info["label"],
            "value": round(value, 2),
            "unit": info.get("unit", ""),
            "source": info.get("source"),
            "reference": info.get("reference"),
            "reference_low": info.get("reference_low"),
            "reference_high": info.get("reference_high"),
            "explanation": info.get("explanation"),
            "caveat": caveat,
            "training_mean": round(mu, 2),
            "training_sd": round(sd, 2),
            "z_score": round(z, 2),
            "outside_training_distribution": abs(z) > EXTRAPOLATION_Z,
            "cohort_percentile": _percentile(_cohort_values(f), value),
            "coefficient": round(coef, 4),
            "log_odds_contribution": round(logodds, 4),
            "direction": "increases_risk" if logodds > 0 else "decreases_risk",
            "warnings": _input_warnings(f, value),
        })
    total_abs = sum(abs(x["log_odds_contribution"]) for x in factors) or 1.0
    for x in factors:
        x["contribution_pct"] = round(abs(x["log_odds_contribution"]) / total_abs * 100, 1)
    factors.sort(key=lambda x: x["contribution_pct"], reverse=True)

    return {
        "risk_type": "mortality", "label": "Mortality risk", "status": "available",
        "status_label": "Available",
        "probability": prob,
        "risk_band": result["risk_band"],
        "score_kind": "uncalibrated_score",
        "intercept": round(m["intercept"], 4),
        "cohort_percentile": _cohort_score_percentile(prob),
        "factors": factors,
        "inputs": {f["key"]: f["value"] for f in factors},
        "uncertainty": {
            "available": False,
            "reason": "The model artifact stores point estimates only (no coefficient covariance or "
                      "bootstrap results), so a confidence interval cannot be computed honestly. "
                      "Discrimination on internal validation: LOO AUC "
                      f"{m['cv_auc']:.2f} from {m['n_events']} events.",
        },
    }


def rejection_assessment(patient: Patient) -> dict:
    total = PatientTimepoint.objects.count()
    labelled = PatientTimepoint.objects.filter(rejection_episode__isnull=False).count()
    mine = PatientTimepoint.objects.filter(patient=patient, rejection_episode__isnull=False).count()
    return {
        "risk_type": "rejection", "label": "Rejection risk", "status": "insufficient_training_data",
        "status_label": "Insufficient training data",
        "reason": f"No model exists: only {labelled} of {total} follow-up timepoints in the cohort have a "
                  "recorded rejection outcome, so a rejection model cannot be trained or validated.",
        "data_needed": "Biopsy-confirmed rejection episodes (yes/no and grade) recorded per follow-up "
                       "timepoint, plus tacrolimus trough levels.",
        "patient_records_with_outcome": mine,
    }


def infection_assessment(patient: Patient) -> dict:
    return {
        "risk_type": "infection", "label": "Infection risk", "status": "no_outcome_data",
        "status_label": "No outcome data",
        "reason": "No model exists: the database has no field for post-transplant infection outcomes, "
                  "so there is nothing to train or validate a model on.",
        "data_needed": "Documented infection episodes (date, site, organism, severity) and their "
                       "relevant predictors (e.g. WBC, immunosuppression levels).",
    }


# ── History ───────────────────────────────────────────────────────────────────

def record_mortality(patient: Patient, assessment: dict, user=None, trigger: str = "view"):
    """Persist the prediction if it differs from the latest stored one."""
    if assessment.get("status") != "available":
        return None
    version = model_version()
    last = (PredictionRecord.objects.filter(patient=patient, risk_type="mortality")
            .order_by("-created_at", "-id").first())
    inputs = assessment["inputs"]
    if last and last.model_version == version and last.inputs == inputs:
        last.save(update_fields=["last_computed_at"])
        return last
    return PredictionRecord.objects.create(
        patient=patient, risk_type="mortality",
        probability=assessment["probability"], risk_band=assessment["risk_band"],
        inputs=inputs,
        contributions=[{k: f[k] for k in ("key", "label", "value", "log_odds_contribution",
                                          "contribution_pct", "direction")}
                       for f in assessment["factors"]],
        model_version=version or "", trigger=trigger,
        computed_by=user if getattr(user, "is_authenticated", False) else None,
    )


def refresh_after_update(patient: Patient, user=None):
    """Called when model inputs change on the patient record."""
    try:
        record_mortality(patient, mortality_assessment(patient), user, trigger="data_update")
    except Exception:   # never block a record update on the prediction layer
        pass


def history(patient: Patient, risk_type: str = "mortality") -> list[dict]:
    rows = (PredictionRecord.objects.filter(patient=patient, risk_type=risk_type)
            .select_related("computed_by").order_by("created_at", "id"))
    out, prev = [], None
    for r in rows:
        change = None if prev is None else round(r.probability - prev.probability, 4)
        changed_inputs = {}
        if prev is not None:
            for k, v in r.inputs.items():
                if prev.inputs.get(k) != v:
                    changed_inputs[k] = [prev.inputs.get(k), v]
        out.append({
            "id": r.id,
            "timestamp": r.created_at.isoformat(),
            "last_computed_at": r.last_computed_at.isoformat(),
            "probability": r.probability,
            "risk_band": r.risk_band,
            "inputs": r.inputs,
            "model_version": r.model_version,
            "trigger": r.trigger,
            "computed_by": r.computed_by.get_full_name() if r.computed_by else None,
            "change": change,
            "significant": change is not None and (
                abs(change) >= SIGNIFICANT_THRESHOLD or r.risk_band != prev.risk_band),
            "band_changed": prev is not None and r.risk_band != prev.risk_band,
            "model_changed": prev is not None and r.model_version != prev.model_version,
            "changed_inputs": changed_inputs,
        })
        prev = r
    return out


def _trend(hist: list[dict]) -> dict:
    if len(hist) < 2:
        return {"direction": None, "previous": None, "previous_at": None, "change": None}
    cur, prev = hist[-1], hist[-2]
    d = cur["probability"] - prev["probability"]
    direction = "increasing" if d >= TREND_THRESHOLD else "decreasing" if d <= -TREND_THRESHOLD else "stable"
    return {"direction": direction, "previous": prev["probability"], "previous_band": prev["risk_band"],
            "previous_at": prev["timestamp"], "change": round(d, 4)}


# ── Data transparency ─────────────────────────────────────────────────────────

def _labs(patient: Patient) -> dict:
    tps = {t.timepoint: t for t in PatientTimepoint.objects.filter(patient=patient)}
    phases = []
    for code in TIMEPOINT_ORDER:
        t = tps.get(code)
        if not t:
            continue
        recorded = [label for f, label in LAB_FIELDS if getattr(t, f) is not None]
        phases.append({
            "timepoint": code, "label": t.get_timepoint_display(), "date": t.date.isoformat() if t.date else None,
            "recorded": recorded,
            "values": {f: getattr(t, f) for f, _ in LAB_FIELDS if getattr(t, f) is not None},
        })
    ever = {label for p in phases for label in p["recorded"]}
    never = [label for _, label in LAB_FIELDS if label not in ever]
    return {"phases": phases, "never_recorded": never,
            "dates_recorded": any(p["date"] for p in phases)}


def data_transparency(patient: Patient, mortality: dict) -> dict:
    labs = _labs(patient)
    used = mortality.get("factors", []) if mortality["status"] == "available" else []
    used_keys = {f["key"] for f in used}
    missing = [{"field": f, "label": label} for f, label in COMPLETENESS_FIELDS
               if f != "donor_type" and getattr(patient, f, None) in (None, "")]
    if patient.donor_type == "UNKNOWN":
        missing.append({"field": "donor_type", "label": "Donor type", "note": "stored as “Unknown”"})
    available_unused = [{"field": f, "label": label, "value": getattr(patient, f)}
                        for f, label in COMPLETENESS_FIELDS
                        if f not in used_keys and getattr(patient, f, None) not in (None, "", "UNKNOWN")]
    latest_phase = labs["phases"][-1] if labs["phases"] else None
    return {
        "inputs_used": [{"key": f["key"], "label": f["label"], "value": f["value"], "unit": f["unit"],
                         "source": f["source"]} for f in used],
        "missing_model_inputs": mortality.get("missing_inputs", []),
        "missing_clinical_fields": missing,
        "available_not_used": available_unused,
        "labs": labs,
        "latest_measurement": {
            "phase": latest_phase["label"] if latest_phase else None,
            "date": latest_phase["date"] if latest_phase else None,
            "note": None if (latest_phase and latest_phase["date"]) else
                    "Lab results are stored by follow-up phase without a measurement date, so the exact "
                    "date of the latest measurement is not known.",
        },
        "record_last_updated": patient.updated_at.isoformat(),
        "operation_date": patient.operation_date.isoformat() if patient.operation_date else None,
    }


# ── Grounded insights ─────────────────────────────────────────────────────────

def _fmt_pct(p):
    return f"{p * 100:.0f}%"


def clinical_insights(patient: Patient, mortality: dict, hist: list[dict], transparency: dict) -> dict:
    """
    Rule-based statements, each citing the data it is derived from. No
    language model is involved and no treatment is suggested.
    """
    summary, key_factors, gaps, review = [], [], [], []

    def item(text, basis, severity="info"):
        return {"text": text, "basis": basis, "severity": severity}

    # Summary
    if mortality["status"] == "available":
        pct = mortality.get("cohort_percentile")
        txt = (f"Mortality model score is {_fmt_pct(mortality['probability'])} "
               f"({mortality['risk_band']} band)")
        if pct is not None:
            txt += f", higher than {pct:.0f}% of scorable patients in this cohort"
        txt += ". The score ranks patients relative to each other; it is not a calibrated probability of death."
        summary.append(item(txt, "Model output · cohort comparison",
                            "high" if mortality["risk_band"] == "high" else "info"))
        t = _trend(hist)
        if t["direction"]:
            summary.append(item(
                f"Score is {t['direction']} since the previous prediction "
                f"({_fmt_pct(t['previous'])} → {_fmt_pct(mortality['probability'])}).",
                f"Prediction history ({len(hist)} records)",
                "high" if t["direction"] == "increasing" and abs(t["change"]) >= SIGNIFICANT_THRESHOLD else "info"))
    else:
        summary.append(item(f"Mortality risk cannot be estimated: {mortality['reason']}",
                            mortality["status_label"], "warning"))
    summary.append(item("Rejection and infection risk cannot be estimated — no outcome data exists to build "
                        "those models.", "Database schema & cohort labels", "info"))

    # Key factors
    if mortality["status"] == "available":
        for f in mortality["factors"]:
            arrow = "raises" if f["direction"] == "increases_risk" else "lowers"
            unit = f" {f['unit']}" if f["unit"] else ""
            txt = (f"{f['label']} ({f['value']}{unit}) {arrow} this patient's score — "
                   f"{f['contribution_pct']:.0f}% of the total attribution")
            if f["cohort_percentile"] is not None:
                txt += f"; value is at the {f['cohort_percentile']:.0f}th percentile of the cohort"
            key_factors.append(item(txt + ".", "Model attribution (coefficient × standardised value)",
                                    "high" if f["direction"] == "increases_risk" and f["contribution_pct"] >= 50 else "info"))
            if f["caveat"]:
                key_factors.append(item(f["caveat"], "Model coefficient vs. published evidence", "warning"))

    # Data gaps / quality
    for m in transparency["missing_model_inputs"]:
        gaps.append(item(f"{m['label']} is missing — required by the mortality model.", "Patient record", "warning"))
    if mortality["status"] == "available":
        for f in mortality["factors"]:
            for w in f["warnings"]:
                gaps.append(item(w, f"Patient record · {f['label']}", "warning"))
    for m in transparency["missing_clinical_fields"]:
        if m["field"] not in {x["field"] for x in transparency["missing_model_inputs"]}:
            gaps.append(item(f"{m['label']} not recorded" + (f" ({m['note']})" if m.get("note") else "") + ".",
                             "Patient record", "info"))
    if transparency["labs"]["never_recorded"]:
        gaps.append(item("Never recorded for this patient: " + ", ".join(transparency["labs"]["never_recorded"]) + ".",
                         "Lab timepoints", "info"))
    if not transparency["labs"]["dates_recorded"] and transparency["labs"]["phases"]:
        gaps.append(item("Lab results have no measurement dates, so it cannot be determined how current they are.",
                         "Lab timepoints", "warning"))
    age_days = (timezone.now() - patient.updated_at).days
    if age_days > 180:
        gaps.append(item(f"Patient record last updated {age_days} days ago — values used by the model may be outdated.",
                         "Record timestamp", "warning"))

    # Areas for clinical review (descriptive prompts — no treatment advice)
    if patient.meld_score is not None and patient.meld_score >= 25:
        review.append(item(f"Pre-transplant MELD {patient.meld_score:.1f} indicates severe liver dysfunction at listing.",
                           "Patient record · MELD", "high"))
    if patient.child_pugh_category == "C":
        review.append(item("Child-Pugh class C recorded.", "Patient record · Child-Pugh", "high"))
    if mortality["status"] == "available":
        ext = [f for f in mortality["factors"] if f["outside_training_distribution"]]
        for f in ext:
            review.append(item(
                f"{f['label']} ({f['value']}) lies {abs(f['z_score']):.1f} SD from the training mean — the "
                "prediction is an extrapolation and is less reliable.", "Model training distribution", "warning"))
    sig = [h for h in hist if h["significant"]]
    if sig:
        last = sig[-1]
        review.append(item(
            f"Significant change in predicted score on {last['timestamp'][:10]} "
            f"({'+' if last['change'] > 0 else ''}{last['change'] * 100:.0f} points"
            f"{', band changed' if last['band_changed'] else ''}).", "Prediction history", "warning"))
    phases = [p for p in transparency["labs"]["phases"] if p["values"]]
    if len(phases) >= 2:
        a, b = phases[-2], phases[-1]
        for f, label in [("bilirubin", "Bilirubin"), ("alt", "ALT"), ("ast", "AST")]:
            va, vb = a["values"].get(f), b["values"].get(f)
            if va and vb and va > 0 and vb >= va * 1.5:
                review.append(item(
                    f"{label} rose from {va:g} ({a['label']}) to {vb:g} ({b['label']}).",
                    "Lab timepoints", "warning"))
    if patient.status == "":
        review.append(item("Current clinical status is not recorded.", "Patient record · status", "info"))

    return {
        "generated_at": timezone.now().isoformat(),
        "method": "Rule-based summary of recorded data and model output. No generative AI and no treatment "
                  "recommendations; every statement cites the data it is derived from.",
        "summary": summary,
        "key_factors": key_factors,
        "data_gaps": gaps,
        "review_areas": review,
    }


# ── Entry point ───────────────────────────────────────────────────────────────

def overview(patient: Patient, user=None) -> dict:
    mortality = mortality_assessment(patient)
    record = record_mortality(patient, mortality, user)
    hist = history(patient)
    if mortality["status"] == "available":
        mortality["trend"] = _trend(hist)
        mortality["last_prediction_at"] = record.last_computed_at.isoformat() if record else None
        mortality["first_computed_at"] = record.created_at.isoformat() if record else None
    transparency = data_transparency(patient, mortality)
    return {
        "patient": {"id": patient.id, "patient_id": patient.patient_id, "name": patient.name},
        "computed_at": timezone.now().isoformat(),
        "risks": [mortality, rejection_assessment(patient), infection_assessment(patient)],
        "history": hist,
        "thresholds": {"trend": TREND_THRESHOLD, "significant": SIGNIFICANT_THRESHOLD, "bands": BAND_THRESHOLDS},
        "model": model_card(),
        "transparency": transparency,
        "insights": clinical_insights(patient, mortality, hist, transparency),
    }


def insights_only(patient: Patient) -> dict:
    """Read-only variant for the AI Insights tab: does not record a prediction."""
    mortality = mortality_assessment(patient)
    hist = history(patient)
    transparency = data_transparency(patient, mortality)
    return {
        "patient": {"id": patient.id, "patient_id": patient.patient_id, "name": patient.name},
        "insights": clinical_insights(patient, mortality, hist, transparency),
        "labs": transparency["labs"],
    }
