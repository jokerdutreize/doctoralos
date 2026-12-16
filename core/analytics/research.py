"""
Hospital-wide research workspace — cohort statistics, survival analysis,
model explainability and model evaluation, computed only from recorded data.

Every analysis returns either real results or an explicit
``{"status": "insufficient_data" | "unavailable", "reason": ..., "requires": [...]}``
so the UI never has to invent numbers. Nothing here writes to the database.
"""
import bisect
import json
import math
import random
from collections import Counter
from datetime import date
from pathlib import Path

from patients.models import DataQualityFlag, Patient, PatientTimepoint
from predictions import model_loader
from predictions.services import FACTOR_INFO, model_version

# Minimums below which an analysis is reported as insufficient rather than shown.
KM_MIN_PATIENTS = 20
KM_MIN_EVENTS = 5
ROC_MIN_EVENTS = 5
EVENT_WARNING_THRESHOLD = 10          # fewer events → estimates flagged as unstable
BOOTSTRAP_REPS = 2000
BOOTSTRAP_SEED = 20240601

EVAL_PATH = Path(model_loader.MODEL_PATH).with_name("mortality_model_eval.json")
DEAD = "Dead"
KM_TIMES_MONTHS = [0, 3, 6, 12, 24, 36, 48, 60]
DAYS_PER_MONTH = 365.25 / 12


# ── Cohort statistics ─────────────────────────────────────────────────────────

def _bucket(counter: Counter, order: list[str]) -> list[dict]:
    total = sum(counter.values()) or 1
    keys = [k for k in order if k in counter] + sorted(k for k in counter if k not in order)
    return [{"label": k, "count": counter[k], "pct": round(100 * counter[k] / total, 1)} for k in keys]


def _band(value, edges: list[tuple[float, str]], top: str) -> str:
    if value is None:
        return "Not recorded"
    for upper, label in edges:
        if value < upper:
            return label
    return top


def _child_pugh_label(v: str) -> str:
    if not v:
        return "Not recorded"
    if v in ("A", "B", "C"):
        return f"Class {v}"
    # Source data quality: some records hold a score instead of a class.
    return f"Invalid value “{v}”"


PROGRAM_LABELS = {"WHOLE_LIVER": "Whole liver (WLT)", "SPLIT_LIVER": "Split liver (SLT)"}
SEX_LABELS = {1: "Male", 2: "Female"}

COMPLETENESS_FIELDS = [
    ("age", "Age"), ("sex", "Sex"), ("bmi", "BMI"), ("meld_score", "MELD score"),
    ("child_pugh_category", "Child-Pugh class"), ("operation_date", "Operation date"),
    ("cold_ischemia_time", "Cold ischaemia time"), ("warm_ischemia_time", "Warm ischaemia time"),
    ("operative_time", "Operative time"), ("intraoperative_bleeding", "Intra-operative bleeding"),
    ("icu_days", "ICU days"), ("postop_hospital_days", "Post-op hospital days"),
    ("status", "Vital status"), ("date_of_death", "Date of death"),
    ("last_followup_date", "Last follow-up date"),
]


def _filled(p: Patient, field: str) -> bool:
    v = getattr(p, field)
    return v is not None and v != ""


FLAGGED = "Flagged as incorrect"


def _error_flags(ids) -> set[tuple[int, str]]:
    """(patient pk, field) pairs whose recorded value is known to be wrong."""
    return set(DataQualityFlag.objects.filter(patient_id__in=ids, status="open", severity="error")
               .values_list("patient_id", "field"))


def _data_quality_summary(ids) -> dict:
    rows = (DataQualityFlag.objects.filter(patient_id__in=ids, status="open")
            .values_list("code", "severity", "patient_id"))
    by = {}
    for code, sev, pid in rows:
        by.setdefault((code, sev), set()).add(pid)
    return {"open_flags": [{"code": c, "severity": s, "patients": len(p)} for (c, s), p in sorted(by.items())],
            "note": "Values flagged as known-incorrect are shown as “Flagged as incorrect” and excluded from "
                    "analyses; warnings (e.g. MELD outside 6–40) are kept but should be interpreted with care."}


def cohort_statistics(patients: list[Patient]) -> dict:
    n = len(patients)
    ids = [p.id for p in patients]
    bad = _error_flags(ids)

    dist = {
        "program": _bucket(Counter(PROGRAM_LABELS.get(p.transplant_program, p.transplant_program or "Not recorded")
                                   for p in patients), list(PROGRAM_LABELS.values())),
        "sex": _bucket(Counter(SEX_LABELS.get(p.sex, "Not recorded") for p in patients),
                       ["Male", "Female", "Not recorded"]),
        "age": _bucket(Counter(_band(p.age, [(18, "< 18"), (40, "18–39"), (60, "40–59")], "≥ 60") for p in patients),
                       ["< 18", "18–39", "40–59", "≥ 60", "Not recorded"]),
        "meld": _bucket(Counter(FLAGGED if (p.id, "meld_score") in bad else
                                _band(p.meld_score, [(6, "< 6 (below standard floor)"), (15, "6–14"), (20, "15–19"),
                                                     (25, "20–24"), (30, "25–29"), (40.0001, "30–40")], "> 40 (above standard cap)")
                                for p in patients),
                        ["< 6 (below standard floor)", "6–14", "15–19", "20–24", "25–29", "30–40",
                         "> 40 (above standard cap)", FLAGGED, "Not recorded"]),
        "child_pugh": _bucket(Counter(FLAGGED if (p.id, "child_pugh_category") in bad else
                                      _child_pugh_label(p.child_pugh_category) for p in patients),
                              ["Class A", "Class B", "Class C", FLAGGED, "Not recorded"]),
        "graft_type": _bucket(Counter(p.get_graft_type_display() if p.graft_type else "Not recorded" for p in patients), []),
        "operation_year": _bucket(Counter(str(p.operation_date.year) if p.operation_date else "Not recorded"
                                          for p in patients), []),
    }

    # Outcomes: a missing value is never counted as a negative outcome.
    vital = Counter("Died" if p.status == DEAD else ("No death recorded" if p.status else "Not recorded")
                    for p in patients)
    rej_by_patient: dict[int, list] = {}
    for pid, val in PatientTimepoint.objects.filter(patient_id__in=ids).values_list("patient_id", "rejection_episode"):
        rej_by_patient.setdefault(pid, []).append(val)
    rejection = Counter()
    for pid in ids:
        vals = [v for v in rej_by_patient.get(pid, []) if v is not None]
        rejection["≥ 1 episode recorded" if any(vals) else "No episode (recorded)" if vals else "Not recorded"] += 1

    completeness = []
    for field, label in COMPLETENESS_FIELDS:
        filled = sum(_filled(p, field) for p in patients)
        completeness.append({"key": field, "label": label, "filled": filled, "total": n,
                             "pct": round(100 * filled / n, 1) if n else 0})

    tp_rows = PatientTimepoint.objects.filter(patient_id__in=ids)
    phases = []
    for key, label in PatientTimepoint.TIMEPOINT_CHOICES:
        sub = tp_rows.filter(timepoint=key)
        phases.append({"key": key, "label": label,
                       "patients": sub.values("patient_id").distinct().count(),
                       "dated": sub.exclude(date=None).count()})

    return {
        "n": n,
        "data_quality": _data_quality_summary(ids),
        "distributions": dist,
        "outcomes": {
            "vital_status": _bucket(vital, ["Died", "No death recorded", "Not recorded"]),
            "rejection": _bucket(rejection, ["≥ 1 episode recorded", "No episode (recorded)", "Not recorded"]),
            "note": "“Not recorded” means the outcome is missing; it is not counted as a negative outcome.",
        },
        "completeness": completeness,
        "follow_up": {
            "phases": phases,
            "with_operation_date": sum(1 for p in patients if p.operation_date),
            "with_date_of_death": sum(1 for p in patients if p.date_of_death),
            "with_last_followup": sum(1 for p in patients if p.last_followup_date),
            "note": "Follow-up phases (pre-op, week 1, month 1, year 1) hold lab values but no measurement dates.",
        },
    }


# ── Survival analysis (Kaplan–Meier) ──────────────────────────────────────────

def _survival_rows(patients: list[Patient]):
    """(time_days, event) per evaluable patient, plus exclusion counts."""
    rows, excluded = [], Counter()
    for p in patients:
        if not p.operation_date:
            excluded["No operation date"] += 1
            continue
        if p.status == DEAD:
            if not p.date_of_death:
                excluded["Died, date of death not recorded"] += 1
                continue
            end, event = p.date_of_death, 1
        elif p.status:
            if not p.last_followup_date:
                excluded["Alive, last follow-up date not recorded"] += 1
                continue
            end, event = p.last_followup_date, 0
        else:
            excluded["Vital status not recorded"] += 1
            continue
        days = (end - p.operation_date).days
        if days < 0:
            excluded["Follow-up date before operation date"] += 1
            continue
        rows.append((days, event))
    return rows, excluded


def kaplan_meier(rows: list[tuple[float, int]]) -> list[dict]:
    """Product-limit estimate with Greenwood variance and log(-log) 95% CI."""
    rows = sorted(rows)
    n_at_risk, surv, greenwood = len(rows), 1.0, 0.0
    steps = [{"t": 0.0, "s": 1.0, "lo": 1.0, "hi": 1.0, "at_risk": n_at_risk, "events": 0, "censored": 0}]
    i = 0
    while i < len(rows):
        t = rows[i][0]
        d = c = 0
        while i < len(rows) and rows[i][0] == t:
            d += rows[i][1]
            c += 1 - rows[i][1]
            i += 1
        if d:
            surv *= 1 - d / n_at_risk
            if n_at_risk > d:
                greenwood += d / (n_at_risk * (n_at_risk - d))
        lo, hi = _loglog_ci(surv, greenwood)
        if d or c:
            steps.append({"t": t, "s": surv, "lo": lo, "hi": hi, "at_risk": n_at_risk, "events": d, "censored": c})
        n_at_risk -= d + c
    return steps


def _loglog_ci(s: float, greenwood: float, z: float = 1.959964):
    if s <= 0 or s >= 1 or greenwood <= 0:
        return s, s
    se = math.sqrt(greenwood) / abs(math.log(s))
    lo = s ** math.exp(z * se)
    hi = s ** math.exp(-z * se)
    return lo, hi


def _at(steps: list[dict], t: float) -> dict:
    last = steps[0]
    for st in steps:
        if st["t"] <= t:
            last = st
        else:
            break
    return last


def survival_analysis(patients: list[Patient]) -> dict:
    rows, excluded = _survival_rows(patients)
    n_events = sum(e for _, e in rows)
    base = {
        "outcome": "All-cause death after transplantation",
        "time_origin": "Operation (transplant) date",
        "censoring": "Patients without a recorded death are censored at their last follow-up date (last known alive).",
        "n_cohort": len(patients),
        "n_evaluable": len(rows),
        "n_events": n_events,
        "excluded": [{"reason": k, "count": v} for k, v in excluded.most_common()],
        "requires": [
            "Operation date for each patient",
            "Date of death for patients who died",
            "Last follow-up date (last known alive) for patients without a recorded death",
        ],
    }
    if len(rows) < KM_MIN_PATIENTS or n_events < KM_MIN_EVENTS:
        return {**base, "status": "insufficient_data",
                "reason": (f"A Kaplan–Meier estimate needs at least {KM_MIN_PATIENTS} evaluable patients and "
                           f"{KM_MIN_EVENTS} deaths with dates; {len(rows)} evaluable patient(s) and {n_events} "
                           f"dated death(s) are recorded.")}

    steps = kaplan_meier(rows)
    max_days = max(t for t, _ in rows)
    curve = [{"month": round(st["t"] / DAYS_PER_MONTH, 2), "survival": round(st["s"], 4),
              "ci_low": round(st["lo"], 4), "ci_high": round(st["hi"], 4),
              "at_risk": st["at_risk"], "events": st["events"], "censored": st["censored"]} for st in steps]
    table = []
    for m in KM_TIMES_MONTHS:
        if m * DAYS_PER_MONTH > max_days:
            break
        days = m * DAYS_PER_MONTH
        st = _at(steps, days)
        table.append({"month": m, "survival": round(st["s"], 4), "ci_low": round(st["lo"], 4),
                      "ci_high": round(st["hi"], 4),
                      "at_risk": sum(1 for t, _ in rows if t >= days)})
    ops = [p.operation_date for p in patients if p.operation_date]
    return {**base, "status": "available", "curve": curve, "table": table,
            "median_followup_months": round(_median([t for t, _ in rows]) / DAYS_PER_MONTH, 1),
            "max_followup_months": round(max_days / DAYS_PER_MONTH, 1),
            "observation_period": {"first_operation": min(ops).isoformat(), "last_operation": max(ops).isoformat()},
            "ci_method": "95% CI, Greenwood variance with log(−log) transformation",
            "warning": (f"Only {n_events} deaths: estimates are imprecise." if n_events < EVENT_WARNING_THRESHOLD else None)}


def _median(values):
    v = sorted(values)
    n = len(v)
    return (v[n // 2] if n % 2 else (v[n // 2 - 1] + v[n // 2]) / 2) if n else 0


# ── Model explainability (exact SHAP for the linear model) ────────────────────

def explainability(patients: list[Patient]) -> dict:
    if not model_loader.model_available():
        return {"status": "unavailable", "reason": "No trained model artifact is installed."}
    m = model_loader._load_model()
    feats, coef = m["features"], m["coef"]
    means, scales = m["scaler_mean"], m["scaler_scale"]

    bad = _error_flags([p.id for p in patients])
    complete = [p for p in patients if all(getattr(p, f) is not None and (p.id, f) not in bad for f in feats)]
    if not complete:
        return {"status": "insufficient_data", "reason": "No patient in this cohort has every model input recorded."}

    features = []
    for j, f in enumerate(feats):
        pts = []
        for p in complete:
            x = float(getattr(p, f))
            pts.append({"value": x, "shap": round(coef[j] * (x - means[j]) / scales[j], 4)})
        abs_mean = sum(abs(q["shap"]) for q in pts) / len(pts)
        features.append({
            "key": f, "label": FACTOR_INFO.get(f, {}).get("label", f),
            "unit": FACTOR_INFO.get(f, {}).get("unit", ""),
            "coefficient": round(coef[j], 4),
            "direction": "higher value → higher score" if coef[j] > 0 else "higher value → lower score",
            "mean_abs_shap": round(abs_mean, 4),
            "points": sorted(pts, key=lambda q: q["value"]),
        })
    features.sort(key=lambda r: -r["mean_abs_shap"])
    return {
        "status": "available",
        "model_version": model_version(),
        "method": ("Exact SHAP values for a linear model: coefficient × (standardised value − training mean), "
                   "on the log-odds scale. Equivalent to shap.LinearExplainer with the training cohort as "
                   "background and features treated as independent."),
        "base_value_log_odds": round(m["intercept"], 4),
        "n_explained": len(complete),
        "n_excluded_missing_inputs": len(patients) - len(complete),   # missing or flagged as incorrect
        "features": features,
        "only_model_features": ("Only variables used by the deployed model can be explained. Other clinical "
                                "variables have no attribution because the model does not use them."),
        "caveat": "Attribution describes the model's arithmetic, not a causal effect on outcome.",
    }


# ── Model evaluation (out-of-fold ROC) ────────────────────────────────────────

def _auc(pos: list[float], neg_sorted: list[float]) -> float:
    """Mann–Whitney AUROC (ties count ½)."""
    total = 0.0
    for p in pos:
        lo = bisect.bisect_left(neg_sorted, p)
        hi = bisect.bisect_right(neg_sorted, p)
        total += lo + 0.5 * (hi - lo)
    return total / (len(pos) * len(neg_sorted))


def _roc_points(labels: list[int], probs: list[float]) -> list[dict]:
    P = sum(labels)
    N = len(labels) - P
    pairs = sorted(zip(probs, labels), key=lambda r: -r[0])
    pts, tp, fp, i = [{"fpr": 0.0, "tpr": 0.0, "threshold": None}], 0, 0, 0
    while i < len(pairs):
        thr = pairs[i][0]
        while i < len(pairs) and pairs[i][0] == thr:
            tp += pairs[i][1]
            fp += 1 - pairs[i][1]
            i += 1
        pts.append({"fpr": round(fp / N, 4), "tpr": round(tp / P, 4), "threshold": round(thr, 4)})
    return pts


_EVAL_CACHE: dict = {}


def model_evaluation() -> dict:
    if not model_loader.model_available():
        return {"status": "unavailable", "reason": "No trained model artifact is installed."}
    version = model_version()
    if not EVAL_PATH.exists():
        return {"status": "unavailable",
                "reason": "No out-of-fold predictions are available. Run `python evaluate.py` in ml-service/.",
                "model_version": version}
    if _EVAL_CACHE.get("key") == (version, EVAL_PATH.stat().st_mtime):
        return _EVAL_CACHE["value"]

    ev = json.loads(EVAL_PATH.read_text(encoding="utf-8"))
    if ev.get("model_version") != version:
        return {"status": "unavailable", "model_version": version,
                "reason": (f"The stored evaluation belongs to model {ev.get('model_version')}, not the deployed "
                           f"model {version}. Re-run evaluate.py.")}
    labels, probs = ev["labels"], ev["probabilities"]
    pos = [p for p, y in zip(probs, labels) if y == 1]
    neg = sorted(p for p, y in zip(probs, labels) if y == 0)
    m = model_loader._load_model()
    from predictions.services import INTENDED_USE, _validation_report, model_limitations
    report = _validation_report()
    base = {"intended_use": INTENDED_USE, "limitations": model_limitations(m, report), "model_version": version, "model_name": "Post-transplant mortality risk — logistic regression",
            "features": [FACTOR_INFO.get(f, {}).get("label", f) for f in m["features"]],
            "outcome": "Recorded death (status “Dead”) in the training export; follow-up duration not recorded",
            "method": ev["method_note"], "n": len(labels), "n_events": len(pos), "n_non_events": len(neg),
            "excluded_missing_features": ev.get("excluded_missing_features", 0),
            "cohort": "Training export (ml-service/data/patients_training.csv): patients with a recorded vital status"}
    if len(pos) < ROC_MIN_EVENTS or not neg:
        out = {**base, "status": "insufficient_data",
               "reason": f"An ROC curve needs at least {ROC_MIN_EVENTS} events; {len(pos)} recorded."}
    else:
        auc = _auc(pos, neg)
        rng = random.Random(BOOTSTRAP_SEED)
        boots = []
        for _ in range(BOOTSTRAP_REPS):
            bp = [pos[rng.randrange(len(pos))] for _ in pos]
            bn = sorted(neg[rng.randrange(len(neg))] for _ in neg)
            boots.append(_auc(bp, bn))
        boots.sort()
        out = {**base, "status": "available", "auroc": round(auc, 3),
               "auroc_ci": [round(boots[int(0.025 * BOOTSTRAP_REPS)], 3), round(boots[int(0.975 * BOOTSTRAP_REPS) - 1], 3)],
               "ci_method": f"Stratified bootstrap, {BOOTSTRAP_REPS} resamples, percentile 95% interval",
               "roc": _roc_points(labels, probs),
               "calibration": (f"Calibration is poor (mean out-of-fold score {report['calibration']['mean_predicted']:.0%} "
                               f"vs {report['calibration']['observed_rate']:.1%} observed); scores are relative, not probabilities."
                               if report else "Not assessed: the model uses balanced class weights, so scores are "
                               "not calibrated probabilities."),
               "delong_ci": report["procedures"]["nested_selection"]["delong_95ci"] if report else None,
               "warning": (f"Only {len(pos)} events: the AUROC and its interval are unstable and should be read as "
                           "exploratory." if len(pos) < EVENT_WARNING_THRESHOLD else None)}
    _EVAL_CACHE.update(key=(version, EVAL_PATH.stat().st_mtime), value=out)
    return out


# ── Entry point ───────────────────────────────────────────────────────────────

def research_workspace(patients: list[Patient], scope_label: str) -> dict:
    return {
        "generated_at": date.today().isoformat(),
        "scope": scope_label,
        "cohort": cohort_statistics(patients),
        "survival": survival_analysis(patients),
        "explainability": explainability(patients),
        "evaluation": model_evaluation(),
        "data_requirements": [
            {"analysis": "Survival analysis",
             "needs": "Date of death (for deaths) and last follow-up date (for everyone else), relative to the operation date."},
            {"analysis": "Rejection / infection modelling",
             "needs": "Recorded rejection episodes (yes/no) and infection outcomes with dates; none are recorded today."},
            {"analysis": "Independent model validation",
             "needs": "Outcomes for patients not used in training (e.g. a later transplant period or another centre)."},
            {"analysis": "Calibration",
             "needs": "A model fitted without class re-weighting, or a recalibration step, plus more recorded events."},
        ],
    }
