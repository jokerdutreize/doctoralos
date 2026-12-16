"""
Patient-level views assembled strictly from recorded data:

* medical_history(patient)  — chronological record (dated events first,
                              undated follow-up records listed separately)
* research_profile(patient) — research variables, longitudinal observations,
                              outcome, dataset/model eligibility and cohort position

Nothing is inferred or simulated. Where a date or value is not recorded the
response says so instead of estimating it.
"""
from __future__ import annotations

import csv
from pathlib import Path

from django.conf import settings

from ..models import Patient, PatientTimepoint

TIMEPOINT_ORDER = ["preop", "surgery", "week1", "month1", "year1"]
LAB_FIELDS = [("alt", "ALT"), ("ast", "AST"), ("bilirubin", "Bilirubin"), ("ggt", "GGT"), ("alp", "ALP"),
              ("creatinine", "Creatinine"), ("inr", "INR"), ("albumin", "Albumin"),
              ("wbc", "WBC"), ("hemoglobin", "Hemoglobin"), ("platelets", "Platelets"),
              ("tacrolimus_level", "Tacrolimus")]


def _d(v):
    return v.isoformat() if v else None


def _name(u):
    return u.get_full_name() if u else None


# ── Medical history ───────────────────────────────────────────────────────────

def medical_history(patient: Patient) -> dict:
    events = []

    def add(date, kind, title, detail="", source="Patient record"):
        events.append({"date": _d(date) if hasattr(date, "isoformat") else date,
                       "kind": kind, "title": title, "detail": detail, "source": source})

    if patient.admission_date:
        add(patient.admission_date, "admission", "Hospital admission",
            f"Hospitalisation no. {patient.hospitalization_number}" if patient.hospitalization_number else "")
    if patient.operation_date:
        parts = [patient.get_transplant_program_display(), patient.get_graft_type_display(),
                 patient.get_donor_type_display()]
        team = ", ".join(x for x in [patient.surgeon, patient.transplant_center] if x)
        add(patient.operation_date, "transplant", "Liver transplantation",
            " · ".join(parts) + (f" — {team}" if team else ""))
    if patient.discharge_date:
        add(patient.discharge_date, "discharge", "Hospital discharge",
            f"Post-operative stay {patient.postop_hospital_days:g} days" if patient.postop_hospital_days else "")

    # Clinical events (diagnoses, procedures, notes …)
    from clinical.models import ClinicalEvent
    for e in ClinicalEvent.objects.filter(patient=patient).select_related("doctor").order_by("timestamp")[:500]:
        add(e.timestamp.date(), e.event_type, e.get_event_type_display(),
            (e.description or "") + (f" — {_name(e.doctor)}" if e.doctor else ""), "Clinical events")

    # Appointments
    from appointments.models import Appointment
    for a in Appointment.objects.filter(patient=patient).select_related("doctor").order_by("scheduled_at")[:500]:
        add(a.scheduled_at.date(), "appointment", f"{a.get_type_display()} ({a.get_status_display().lower()})",
            (f"Dr. {_name(a.doctor)}" if a.doctor else "") + (f" — {a.notes}" if a.notes else ""), "Appointments")

    # Care-team assignments. Rows back-filled by migration carry the migration
    # date, not the real start date, so they are reported as undated.
    pre_tracking = []
    for asg in patient.assignments.select_related("doctor", "assigned_by").order_by("assigned_at"):
        if asg.assigned_by_id is None and asg.note == "Initial assignment (pre-existing)":
            pre_tracking.append(f"Assigned to Dr. {_name(asg.doctor)} before assignment tracking began "
                                "(start date not recorded).")
            continue
        add(asg.assigned_at.date(), "assignment",
            f"Assigned to Dr. {_name(asg.doctor)}" if asg.doctor else "Doctor assignment",
            (f"by {_name(asg.assigned_by)}" if asg.assigned_by else "pre-existing assignment")
            + (f" — {asg.note}" if asg.note else ""), "Assignment history")

    if patient.is_archived:
        add(patient.archived_at.date() if patient.archived_at else None, "archive", "Record archived",
            f"by {_name(patient.archived_by)}" if patient.archived_by else "")

    dated = sorted([e for e in events if e["date"]], key=lambda e: e["date"], reverse=True)

    # Follow-up timepoints carry no date in the dataset — list them by phase
    phases = []
    for t in sorted(PatientTimepoint.objects.filter(patient=patient),
                    key=lambda t: TIMEPOINT_ORDER.index(t.timepoint) if t.timepoint in TIMEPOINT_ORDER else 99):
        recorded = [label for f, label in LAB_FIELDS if getattr(t, f) is not None]
        extra = []
        if t.rejection_episode is not None:
            extra.append(f"rejection: {'yes' if t.rejection_episode else 'no'}"
                         + (f" (grade {t.rejection_grade})" if t.rejection_grade else ""))
        if t.notes:
            extra.append(t.notes)
        phases.append({"timepoint": t.timepoint, "label": t.get_timepoint_display(), "date": _d(t.date),
                       "recorded": recorded, "notes": "; ".join(extra)})

    diagnoses = [
        {"label": "Pathological diagnosis", "code": patient.diagnosis_pathological},
        {"label": "Etiological diagnosis",  "code": patient.diagnosis_etiological},
        {"label": "Coexisting diagnosis",   "code": patient.diagnosis_coexisting},
    ]
    narrative = [
        {"label": "Pre-operative complications", "text": patient.preop_complications},
        {"label": "Split-liver recipient etiology", "text": patient.split_etiology},
        {"label": "Split-liver donor composition", "text": patient.split_composition},
    ]
    return {
        "events": dated,
        "undated_followup": phases,
        "diagnoses": diagnoses,
        "narrative": [n for n in narrative if n["text"]],
        "severity_at_listing": {
            "meld_score": patient.meld_score, "child_pugh_score": patient.child_pugh_score,
            "child_pugh_category": patient.child_pugh_category, "bmi": patient.bmi,
        },
        "notes": pre_tracking + ([
            "Follow-up lab phases have no recorded measurement date, so they are listed by phase rather than placed on the timeline.",
        ] if phases and not any(p["date"] for p in phases) else []),
    }


# ── Research profile ──────────────────────────────────────────────────────────

RESEARCH_VARIABLES = [
    ("Recipient", [("age", "Age", "years"), ("sex_display", "Sex", ""), ("bmi", "BMI", "kg/m²"),
                   ("blood_type", "Blood type", "")]),
    ("Disease severity", [("meld_score", "MELD score", ""), ("child_pugh_score", "Child-Pugh score", ""),
                          ("child_pugh_category", "Child-Pugh class", "")]),
    ("Transplant", [("transplant_program", "Program", ""), ("graft_type", "Graft type", ""),
                    ("donor_type", "Donor type", ""), ("operation_date", "Operation date", "")]),
    ("Graft", [("graft_weight", "Graft weight", "g"), ("recipient_weight", "Recipient weight", "kg"),
               ("grwr", "GRWR", "%"), ("graft_volume", "Graft volume", "mL"),
               ("estimated_regeneration", "Estimated regeneration", "%")]),
    ("Operative", [("cold_ischemia_time", "Cold ischemia time", "min"), ("warm_ischemia_time", "Warm ischemia time", "min"),
                   ("operative_time", "Operative time", "min"), ("anhepatic_phase_time", "Anhepatic phase", "min"),
                   ("intraoperative_bleeding", "Intra-operative bleeding", "mL")]),
    ("Post-operative course", [("intubation_time", "Intubation", "h"), ("icu_days", "ICU stay", "days"),
                               ("postop_hospital_days", "Hospital stay", "days"), ("rolf_days", "Recovery of liver function", "days")]),
]
NUMERIC_FOR_PERCENTILE = {"age", "bmi", "meld_score", "child_pugh_score", "grwr", "cold_ischemia_time",
                          "warm_ischemia_time", "operative_time", "intraoperative_bleeding", "icu_days",
                          "postop_hospital_days"}

_training_ids_cache: dict = {}


def _training_ids():
    """Exact membership from the exported training CSV, when present on this server."""
    path = Path(settings.BASE_DIR).parent / "ml-service" / "data" / "patients_training.csv"
    if not path.exists():
        return None
    mtime = path.stat().st_mtime
    if _training_ids_cache.get("mtime") != mtime:
        with open(path, newline="", encoding="utf-8") as fh:
            _training_ids_cache.update(mtime=mtime, ids={r["patient_id"] for r in csv.DictReader(fh)})
    return _training_ids_cache["ids"]


def _percentile(field, value, cohort_qs):
    vals = list(cohort_qs.filter(**{f"{field}__isnull": False}).values_list(field, flat=True))
    if not vals or value is None:
        return None, len(vals)
    below = sum(1 for v in vals if v < value)
    equal = sum(1 for v in vals if v == value)
    return round((below + 0.5 * equal) / len(vals) * 100, 1), len(vals)


def research_profile(patient: Patient) -> dict:
    cohort = Patient.objects.filter(is_archived=False)
    program_cohort = cohort.filter(transplant_program=patient.transplant_program)

    groups, total, filled = [], 0, 0
    for title, fields in RESEARCH_VARIABLES:
        rows = []
        for key, label, unit in fields:
            raw = getattr(patient, key, None)
            display = raw
            if key in ("transplant_program", "graft_type", "donor_type"):
                display = getattr(patient, f"get_{key}_display")()
            if hasattr(raw, "isoformat"):
                display = raw.isoformat()
            present = raw not in (None, "", "UNKNOWN")
            total += 1
            filled += present
            pct, n = (_percentile(key, raw, program_cohort) if key in NUMERIC_FOR_PERCENTILE and present else (None, 0))
            rows.append({"key": key, "label": label, "unit": unit, "value": display if present else None,
                         "program_percentile": pct, "program_n": n})
        groups.append({"title": title, "variables": rows})

    # Longitudinal observations (phase-ordered, no dates in the dataset)
    tps = {t.timepoint: t for t in PatientTimepoint.objects.filter(patient=patient)}
    series = []
    for code in TIMEPOINT_ORDER:
        t = tps.get(code)
        if t is None:
            continue
        point = {"timepoint": code, "label": t.get_timepoint_display(), "date": _d(t.date)}
        for f, _ in LAB_FIELDS:
            point[f] = getattr(t, f)
        series.append(point)
    measured = [label for f, label in LAB_FIELDS if any(p[f] is not None for p in series)]

    # Outcome — as recorded (point-in-time status, not a fixed-horizon endpoint)
    outcome = {
        "status": patient.status or None,
        "event": patient.status == "Dead" if patient.status else None,
        "rejection_episodes_recorded": PatientTimepoint.objects.filter(patient=patient, rejection_episode=True).count(),
        "rejection_records": PatientTimepoint.objects.filter(patient=patient, rejection_episode__isnull=False).count(),
        "note": "Status is a point-in-time value as recorded; the dataset has no follow-up end date, "
                "so survival time cannot be computed for this patient.",
    }

    # Dataset / model eligibility
    from predictions import model_loader
    features = model_loader._load_model()["features"] if model_loader.model_available() else []
    missing_features = [f for f in features if getattr(patient, f, None) is None]
    training_ids = _training_ids()
    if training_ids is not None:
        in_training = patient.patient_id in training_ids
        training_basis = "Exact match against the exported training dataset (patients_training.csv)."
    else:
        in_training = bool(patient.status) and patient.meld_score is not None and not missing_features
        training_basis = ("Derived from the export criteria (known status, MELD and all model inputs recorded); "
                          "the training CSV is not present on this server.")
    lft_phases = sum(1 for p in series if any(p[f] is not None for f in ("alt", "ast", "bilirubin")))
    eligibility = [
        {
            "name": "Mortality model — training cohort",
            "eligible": in_training,
            "criteria": "Known clinical status · MELD recorded · all model inputs recorded",
            "unmet": [c for c, ok in [("Clinical status not recorded", bool(patient.status)),
                                      ("MELD not recorded", patient.meld_score is not None)] if not ok]
                     + [f"{f} not recorded" for f in missing_features],
            "basis": training_basis,
        },
        {
            "name": "Mortality model — scoring",
            "eligible": not missing_features and bool(features),
            "criteria": "All model inputs recorded: " + (", ".join(features) or "model unavailable"),
            "unmet": [f"{f} not recorded" for f in missing_features] or ([] if features else ["Model not deployed"]),
            "basis": "Model artifact feature list.",
        },
        {
            "name": "Rejection outcome analyses",
            "eligible": outcome["rejection_records"] > 0,
            "criteria": "At least one follow-up timepoint with a recorded rejection outcome",
            "unmet": [] if outcome["rejection_records"] else ["No rejection outcome recorded at any timepoint"],
            "basis": "Patient timepoints.",
        },
        {
            "name": "Longitudinal liver-function analyses",
            "eligible": lft_phases >= 2,
            "criteria": "ALT/AST/bilirubin recorded at ≥ 2 follow-up phases",
            "unmet": [] if lft_phases >= 2 else [f"Liver tests recorded at {lft_phases} phase(s)"],
            "basis": "Patient timepoints.",
        },
    ]

    return {
        "variables": groups,
        "completeness": {"filled": filled, "total": total, "pct": round(filled / total * 100) if total else 0},
        "comparison_cohort": {"label": patient.get_transplant_program_display(), "size": program_cohort.count()},
        "longitudinal": {"series": series, "measured": measured,
                         "dated": any(p["date"] for p in series)},
        "outcome": outcome,
        "eligibility": eligibility,
    }
