"""
Detect invalid or implausible clinical values and record them as
DataQualityFlag rows. Patient records are NEVER modified by this command.

    python manage.py audit_data_quality
    python manage.py audit_data_quality --wlt-source path/to/WLT_PATIENTS_cleaned.txt

Re-running is safe: existing flags are matched on (patient, field, code) and
only refreshed while still open; resolved flags are left alone.
"""
import re

from django.core.management.base import BaseCommand
from django.db import transaction

from patients.management.commands.import_patients import _parse_status
from patients.models import DataQualityFlag, Patient

# Fields of the WLT text file that follow the status token, in order.
WLT_AFTER_STATUS = [
    "hospitalization_number", "diagnosis_pathological", "diagnosis_etiological", "diagnosis_coexisting",
    "bmi", "meld_score", "child_pugh_score", "child_pugh_category",
    "cold_ischemia_time", "warm_ischemia_time", "operative_time", "anhepatic_phase_time",
    "intraoperative_bleeding", "intubation_time", "icu_days", "postop_hospital_days",
]
CP_RANGES = {"A": (5, 6), "B": (7, 9), "C": (10, 15)}


def _s(v):
    return "" if v is None else str(v)


class Command(BaseCommand):
    help = "Flag invalid or implausible clinical values (does not modify patient records)."

    def add_arguments(self, parser):
        parser.add_argument("--wlt-source", help="Original WLT text export, to detect import column shifts.")

    def handle(self, *args, **opts):
        found = []

        def flag(p, field, code, severity, desc, source_value=""):
            found.append(dict(patient=p, field=field, code=code, severity=severity, description=desc,
                              recorded_value=_s(getattr(p, field, "")), source_value=_s(source_value)))

        shifted = self._shifted_rows(opts.get("wlt_source")) if opts.get("wlt_source") else {}
        patients = {p.patient_id: p for p in Patient.objects.all()}

        for pid, source in shifted.items():
            p = patients.get(pid)
            if not p:
                continue
            for field, src in source.items():
                if _s(getattr(p, field)) != src and not (src == "" and getattr(p, field) in (None, "")):
                    flag(p, field, "import_column_shift", "error",
                         "Import misalignment: the source row has a stray date fragment after the status, so this "
                         "and the following columns were stored one position off. The source value is shown; "
                         "verify against the clinical record before correcting.", source_value=src)

        for p in patients.values():
            cat, score, meld, bmi = p.child_pugh_category, p.child_pugh_score, p.meld_score, p.bmi
            if cat and cat not in CP_RANGES:
                flag(p, "child_pugh_category", "invalid_child_pugh_class", "error",
                     f"Child-Pugh class must be A, B or C; “{cat}” is recorded.")
            if score is not None and not 5 <= score <= 15:
                flag(p, "child_pugh_score", "child_pugh_score_out_of_range", "error",
                     f"Child-Pugh score must be 5–15; {score} is recorded.")
            elif cat in CP_RANGES and score is not None:
                lo, hi = CP_RANGES[cat]
                if not lo <= score <= hi:
                    flag(p, "child_pugh_category", "child_pugh_class_score_mismatch", "warning",
                         f"Class {cat} corresponds to a score of {lo}–{hi}, but the recorded score is {score}.")
            if meld is not None:
                if meld < 0:
                    flag(p, "meld_score", "meld_impossible", "error",
                         f"MELD {meld:g} is negative, which no MELD version can produce.")
                elif meld < 6:
                    flag(p, "meld_score", "meld_below_standard_floor", "warning",
                         f"MELD {meld:g} is below 6, the lowest value of the standard (UNOS) MELD, whose lab "
                         "values are floored at 1.0. Possibly an unbounded calculation; methodology unknown.")
                elif meld > 40:
                    flag(p, "meld_score", "meld_above_standard_cap", "warning",
                         f"MELD {meld:g} is above 40, the cap of the standard (UNOS) MELD. Possibly an uncapped "
                         "calculation; methodology unknown.")
            if bmi is not None and not 12 <= bmi <= 70:
                flag(p, "bmi", "bmi_implausible", "error" if bmi < 8 else "warning",
                     f"BMI {bmi:g} is outside the physiologically plausible range.")

        created = refreshed = 0
        with transaction.atomic():
            for f in found:
                obj, new = DataQualityFlag.objects.get_or_create(
                    patient=f["patient"], field=f["field"], code=f["code"],
                    defaults={**f, "detected_by": "audit_data_quality"})
                if new:
                    created += 1
                elif obj.status == "open":
                    for k in ("severity", "description", "recorded_value", "source_value"):
                        setattr(obj, k, f[k])
                    obj.save()
                    refreshed += 1

        by_code = {}
        for f in found:
            by_code.setdefault((f["code"], f["severity"]), set()).add(f["patient"].patient_id)
        for (code, sev), ids in sorted(by_code.items()):
            self.stdout.write(f"  {code:34} {sev:8} {len(ids):4} patient(s)")
        self.stdout.write(self.style.SUCCESS(
            f"{len(found)} issue(s): {created} new flag(s), {refreshed} refreshed. Patient records unchanged."))

    def _shifted_rows(self, path):
        """{patient_id: {field: source value}} for rows with a stray token after the status."""
        out = {}
        with open(path, encoding="utf-8", errors="replace") as fh:
            for line in fh:
                m = re.match(r"\s*(\d{9})\s", line)
                if not m:
                    continue
                toks = line.split()
                _, si = _parse_status(toks)
                if si < 0:
                    continue
                after = toks[si + 1:]
                if after and not re.fullmatch(r"\d{6,}", after[0]):
                    out[m.group(1)] = dict(zip(WLT_AFTER_STATUS, after[1:]))
        return out
