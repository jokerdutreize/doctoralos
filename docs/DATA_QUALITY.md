# Clinical data quality

Detection: `python manage.py audit_data_quality [--wlt-source WLT_PATIENTS_cleaned.txt]`.
The command **never modifies patient records**. Each finding becomes a `DataQualityFlag` holding the field,
the rule, the recorded value as stored, and the value in the source file when known. Re-running is safe:
open flags are refreshed, resolved flags are left alone.

## Findings (run 2026-12-16, 474 patients, 205 flags)

| Rule | Severity | Patients | Meaning |
|---|---|---|---|
| `import_column_shift` | error | 6 (89 field flags) | Source row has a stray date fragment after the status, so 14 columns were stored one position off |
| `invalid_child_pugh_class` | error | 6 | Class is `7`, `9` or `10` instead of A/B/C |
| `child_pugh_score_out_of_range` | error | 1 | Score 18 (valid 5–15) |
| `meld_impossible` | error | 8 | Negative MELD (−0.1 to −2.9) |
| `bmi_implausible` | error | 4 | BMI 0 or 4 |
| `child_pugh_class_score_mismatch` | warning | 20 | Class and score disagree (e.g. class B with score 10) |
| `meld_below_standard_floor` | warning | 74 | MELD < 6 |
| `meld_above_standard_cap` | warning | 3 | MELD 42.8, 44.5, 63 |

### The six invalid Child-Pugh classes
All six belong to the six shifted rows (patient IDs are listed by `audit_data_quality` and in the admin's
data-quality flags; they are kept out of this repository). The "class" column holds the Child-Pugh **score**, and the real class is the next column in
the source file (B, B, B, B, B, C). The same rows have wrong MELD, BMI, timings and diagnoses. Each flag
shows the source value next to the stored one. The values are **not** corrected automatically: a clinician
must confirm them against the clinical record (the source file is itself an export).

The importer bug is fixed (`import_patients` now skips the stray token), so a re-import would not repeat it.

### MELD methodology
Stored MELD values range from −2.9 to 63 (median 11; 350 of 474 are non-integers). The standard UNOS MELD
floors bilirubin, INR and creatinine at 1.0, so it cannot go below 6, and it is capped at 40. Values outside
6–40 therefore come from a different, uncapped and unfloored formula, or from errors. There are no lab
inputs (bilirubin, INR, creatinine at listing) in the dataset to recalculate MELD, so **every MELD here is
imported, not calculated**. Which MELD version the source hospital used is unknown and must be confirmed
with them. Until then, negative values are flagged as errors and values outside 6–40 as warnings.

## How flags affect the application
- Patient profile: a banner lists open flags with recorded and source values.
- Mortality model: if a model input (MELD, cold ischemia time) has an open **error** flag, no score is
  shown (`data_under_verification`). Warnings do not block the score.
- Research workspace: values with open error flags are counted as "Flagged as incorrect" in the
  distributions and left out of the explainability analysis. Warnings stay in, shown in their own MELD bands.

## Correcting a value (documented, reversible)
1. Check the source (operative report, lab system, listing record).
2. Edit the value through **Edit details**. The change is written to the audit log with before and after values.
3. On the flag, choose **Resolve → Corrected** with a note saying what was checked. "Corrected" is refused if
   the value was not changed. The flag keeps the original recorded value; the audit entry records it with
   the new value, the user and the time.
4. If the stored value is right, choose **Confirmed** (or **Dismissed** for a false positive), with a note.

A resolved flag cannot be reopened or re-resolved through the API, so the original decision stays on record.

## Corrections made
None. No patient values have been changed.
