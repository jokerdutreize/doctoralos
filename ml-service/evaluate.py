"""
Internal validation of the deployed mortality model — does NOT refit or
overwrite the model artifact.

The model (models/mortality_model.json) was fitted on the whole training
cohort, so scoring that cohort with it would report optimistic,
training-data performance. Instead this script reproduces the exact
leave-one-out cross-validation that train.py used to select the model and
stores the out-of-fold probabilities: each patient's probability comes from a
model that never saw that patient.

Output: models/mortality_model_eval.json, read by the Django research
workspace to draw the ROC curve and compute AUROC with a bootstrap CI.

Usage (from ml-service/, venv active):
    python evaluate.py
"""
import hashlib
import json
from datetime import datetime, timezone

import pandas as pd
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import roc_auc_score
from sklearn.model_selection import LeaveOneOut, cross_val_predict
from sklearn.preprocessing import StandardScaler

DATA_PATH = "data/patients_training.csv"
MODEL_PATH = "models/mortality_model.json"
EVAL_PATH = "models/mortality_model_eval.json"


def main():
    with open(MODEL_PATH, "rb") as fh:
        raw = fh.read()
    artifact = json.loads(raw)
    # Same identifier the Django app shows as the model version.
    model_version = hashlib.sha256(raw).hexdigest()[:10]
    features = artifact["features"]

    df = pd.read_csv(DATA_PATH)
    sub = df.dropna(subset=features)

    # Identical procedure to train._fit_and_score (scaler fitted on the full
    # cohort before cross-validation, balanced class weights, LOO CV).
    X = StandardScaler().fit_transform(sub[features].to_numpy(dtype=float))
    y = sub["event"].to_numpy(dtype=int)
    oof = cross_val_predict(LogisticRegression(class_weight="balanced"), X, y,
                            cv=LeaveOneOut(), method="predict_proba")[:, 1]
    auc = float(roc_auc_score(y, oof))

    if abs(auc - artifact["cv_auc"]) > 1e-9:
        raise SystemExit(
            f"Recomputed CV AUC {auc:.6f} does not match the artifact's {artifact['cv_auc']:.6f}: "
            "the training data or code changed since the model was trained. Not writing evaluation.")

    out = {
        "model_version": model_version,
        "features": features,
        "method": "leave_one_out_cv",
        "method_note": (
            "Out-of-fold probabilities from leave-one-out cross-validation, reproducing train.py. "
            "Internal validation on the development cohort; no independent external validation set exists. "
            "The feature scaler was fitted on the full cohort before cross-validation (as in train.py), "
            "a minor source of optimism."),
        "n": int(len(y)),
        "n_events": int(y.sum()),
        "excluded_missing_features": int(len(df) - len(sub)),
        "auc": auc,
        "labels": y.tolist(),
        "probabilities": [round(float(p), 6) for p in oof],
        "evaluated_at": datetime.now(timezone.utc).isoformat(),
    }
    with open(EVAL_PATH, "w", encoding="utf-8") as fh:
        json.dump(out, fh)
    print(f"LOO-CV AUROC {auc:.3f} (n={out['n']}, events={out['n_events']}) — matches artifact. Wrote {EVAL_PATH}")


if __name__ == "__main__":
    main()
