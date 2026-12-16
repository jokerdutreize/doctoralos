# Mortality model: validation audit

Model `f48f182018` (`ml-service/models/mortality_model.json`): standardised logistic regression on MELD
and cold ischemia time, `class_weight="balanced"`, 427 patients, 8 deaths. **Not modified by this audit.**
Reproduce with `cd ml-service && python validate_procedure.py` (about 7 minutes). Output:
`models/mortality_validation_report.json`, which holds summary numbers only.

| Check | Result |
|---|---|
| Reproducibility | Refitting with `train.py` code gives identical coefficients, intercept and CV AUC (difference 0.0) |
| Preprocessing leakage | `train.py` fits the scaler on all rows before LOO. Refitting it inside each fold gives the same AUROC (0.732): negligible here, but the code pattern is wrong |
| Feature-selection leakage | `train.py` chooses MELD-only vs MELD+CIT on the AUC it reports. Nested LOO (selection inside each outer fold) picked MELD+CIT in 427/427 folds; AUROC 0.732 |
| Uncertainty | DeLong 95% CI **0.54–0.92**. Repeated stratified 4-fold CV (200×): median 0.726, 2.5–97.5% 0.666–0.768 |
| Flagged inputs | Trained including 8 negative and 3 > 40 MELD values. Without MELD < 0 or > 40: AUROC 0.737 (0.54–0.94). Without MELD outside 6–40: 0.682 (**0.46–0.90**, includes chance) |
| Calibration | Mean out-of-fold score 37.5% vs 1.9% observed (≈20×), slope 0.63, Brier 0.184 vs 0.018 for predicting the base rate. **Uncalibrated**; the output is not a probability |
| Events per variable | 4 (8 deaths, 2 predictors). Usual minimum: 10–20 |
| Outcome definition | Recorded status "Dead" at export time, with no fixed horizon and unknown follow-up length; unknown status is excluded (not counted as alive) |
| External validation | None |

## What the application now states
On the Risk Prediction tab and the Research model-evaluation card, a notice built from the numbers above:
exploratory, internal validation only, 8 deaths, no external validation, uncalibrated, not for autonomous
clinical decisions. The score is shown as "37/100", not "37%". The wording "validated model" was removed.

## Recommendations (need your authorization; not done)
- Move scaling and selection into a `Pipeline` in `train.py` (no change to today's numbers, but correct).
- Decide on the MELD inconsistency (see DATA_QUALITY.md) before any retraining.
- Define a fixed-horizon outcome (e.g. 90-day or 1-year mortality) with follow-up dates.
- Recalibrate (or train without class weights) before anything is shown as a probability.
- External or temporal validation before any clinical use.
