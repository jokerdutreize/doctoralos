"""
Audit of the mortality model's validation procedure. EVALUATION ONLY: this
script never refits or overwrites models/mortality_model.json.

It checks, on the same training CSV that train.py used:
  1. Reproducibility: refitting with train.py's code gives the artifact's coefficients.
  2. Preprocessing leakage: train.py fits the StandardScaler on the whole cohort
     before cross-validation. Here the scaler is refitted inside every fold.
  3. Feature-selection leakage: train.py picks MELD-only vs MELD + cold ischemia on
     the same LOO AUC it then reports. Here the selection rule runs inside each
     outer fold (nested cross-validation), so the reported AUC is not used to choose.
  4. Sensitivity to values flagged by audit_data_quality (MELD < 0 or > 40).
  5. Uncertainty: DeLong 95% CI and the spread over repeated stratified 4-fold CV.
  6. Calibration of the out-of-fold probabilities.

Output: models/mortality_validation_report.json (summary numbers, no patient data).

Usage (from ml-service/, venv active):  python validate_procedure.py
"""
import hashlib
import json
from datetime import datetime, timezone

import numpy as np
import pandas as pd
from joblib import Parallel, delayed
from scipy import stats
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import brier_score_loss, roc_auc_score
from sklearn.model_selection import LeaveOneOut, RepeatedStratifiedKFold, cross_val_predict
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

import train

DATA_PATH, MODEL_PATH = train.DATA_PATH, train.MODEL_PATH
REPORT_PATH = "models/mortality_validation_report.json"
SEED = 20240601
MELD, BOTH = ["meld_score"], ["meld_score", "cold_ischemia_time"]


def pipe():
    return make_pipeline(StandardScaler(), LogisticRegression(class_weight="balanced"))


def loo_oof(X, y):
    return cross_val_predict(pipe(), X, y, cv=LeaveOneOut(), method="predict_proba")[:, 1]


def delong_ci(y, p, level=0.95):
    """AUC with DeLong's variance (DeLong et al., 1988; Sun & Xu fast form)."""
    pos, neg = p[y == 1], p[y == 0]
    m, n = len(pos), len(neg)
    psi = (pos[:, None] > neg[None, :]) + 0.5 * (pos[:, None] == neg[None, :])
    auc = psi.mean()
    v10, v01 = psi.mean(axis=1), psi.mean(axis=0)
    se = np.sqrt(v10.var(ddof=1) / m + v01.var(ddof=1) / n)
    z = stats.norm.ppf(0.5 + level / 2)
    return float(auc), float(se), [float(max(0, auc - z * se)), float(min(1, auc + z * se))]


def calibration(y, p):
    p = np.clip(p, 1e-6, 1 - 1e-6)
    logit = np.log(p / (1 - p)).reshape(-1, 1)
    slope_fit = LogisticRegression(C=1e6).fit(logit, y)
    return {
        "mean_predicted": float(p.mean()), "observed_rate": float(y.mean()),
        "calibration_in_the_large_ratio": float(p.mean() / y.mean()) if y.mean() else None,
        "calibration_slope": float(slope_fit.coef_[0][0]),
        "brier": float(brier_score_loss(y, p)),
        "brier_of_predicting_observed_rate": float(brier_score_loss(y, np.full_like(p, y.mean()))),
    }


def selection_rule(train_df):
    """train.py's rule applied to a training subset: returns the chosen feature list."""
    def auc(feats):
        sub = train_df.dropna(subset=feats)
        X, y = sub[feats].to_numpy(float), sub["event"].to_numpy(int)
        if y.sum() < 2:
            return np.nan
        Xs = StandardScaler().fit_transform(X)              # as train.py does
        oof = cross_val_predict(LogisticRegression(class_weight="balanced"), Xs, y,
                                cv=LeaveOneOut(), method="predict_proba")[:, 1]
        return roc_auc_score(y, oof)
    base = auc(MELD)
    if train_df["cold_ischemia_time"].notna().sum() >= train_df["meld_score"].notna().sum() * 0.9:
        cand = auc(BOTH)
        if cand > base + 0.02:
            return BOTH
    return MELD


def nested_one(df, cc_index, i):
    """Outer LOO fold i over the complete-case cohort; selection sees only the other rows."""
    held = cc_index[i]
    train_df = df.drop(index=held)
    feats = selection_rule(train_df)
    fit_df = train_df.dropna(subset=feats)
    model = pipe().fit(fit_df[feats].to_numpy(float), fit_df["event"].to_numpy(int))
    return float(model.predict_proba(df.loc[[held], feats].to_numpy(float))[0, 1]), feats == BOTH


def main():
    raw = open(MODEL_PATH, "rb").read()
    artifact = json.loads(raw)
    df = pd.read_csv(DATA_PATH)
    feats = artifact["features"]
    cc = df.dropna(subset=feats)
    X, y = cc[feats].to_numpy(float), cc["event"].to_numpy(int)
    report = {"model_version": hashlib.sha256(raw).hexdigest()[:10], "features": feats,
              "n": int(len(y)), "n_events": int(y.sum()), "seed": SEED}

    # 1. Reproducibility
    refit = train._fit_and_score(df, feats)
    report["reproducibility"] = {
        "coef_max_abs_diff": float(np.max(np.abs(np.array(refit["coef"]) - artifact["coef"]))),
        "intercept_abs_diff": abs(refit["intercept"] - artifact["intercept"]),
        "cv_auc_abs_diff": abs(refit["cv_auc"] - artifact["cv_auc"]),
    }

    # Reported procedure (scaler outside folds, features already chosen)
    p_orig = cross_val_predict(LogisticRegression(class_weight="balanced"),
                               StandardScaler().fit_transform(X), y, cv=LeaveOneOut(),
                               method="predict_proba")[:, 1]
    # 2. Scaler inside folds
    p_pipe = loo_oof(X, y)
    # 3. Nested selection
    idx = list(cc.index)
    res = Parallel(n_jobs=-1)(delayed(nested_one)(df, idx, i) for i in range(len(idx)))
    p_nested = np.array([r[0] for r in res])
    chose_both = sum(r[1] for r in res)

    def summary(p, note):
        auc, se, ci = delong_ci(y, p)
        return {"auc": auc, "delong_se": se, "delong_95ci": ci, "note": note}

    report["procedures"] = {
        "as_reported": summary(p_orig, "train.py: scaler fitted on all rows before LOO; features chosen on this AUC"),
        "scaler_inside_folds": summary(p_pipe, "Scaler refitted in each LOO fold; features fixed to the deployed ones"),
        "nested_selection": {**summary(p_nested, "Outer LOO; train.py's selection rule rerun inside each outer "
                                                 "training set (inner LOO), so selection never sees the held-out patient"),
                             "folds_choosing_meld_plus_cit": int(chose_both), "folds": len(idx)},
    }

    # 4. Sensitivity: exclude values flagged by audit_data_quality (MELD outside the standard 6–40 range
    #    or negative). The deployed model was trained including them.
    for label, mask in {
        "exclude_meld_below_0_or_above_40": (cc["meld_score"] >= 0) & (cc["meld_score"] <= 40),
        "exclude_meld_outside_6_to_40": (cc["meld_score"] >= 6) & (cc["meld_score"] <= 40),
    }.items():
        Xs, ys = cc.loc[mask, feats].to_numpy(float), cc.loc[mask, "event"].to_numpy(int)
        auc, se, ci = delong_ci(ys, loo_oof(Xs, ys))
        report.setdefault("sensitivity", {})[label] = {"n": int(len(ys)), "n_events": int(ys.sum()),
                                                       "auc": auc, "delong_95ci": ci}

    # 5. Repeated stratified 4-fold CV (2 deaths per test fold): spread of fold-pooled AUC.
    rskf = RepeatedStratifiedKFold(n_splits=4, n_repeats=200, random_state=SEED)
    aucs, buf = [], np.zeros(len(y))
    for k, (tr, te) in enumerate(rskf.split(X, y)):
        buf[te] = pipe().fit(X[tr], y[tr]).predict_proba(X[te])[:, 1]
        if k % 4 == 3:
            aucs.append(roc_auc_score(y, buf))
    report["repeated_cv"] = {"scheme": "4-fold stratified x 200 repeats, scaler inside folds, pooled AUC per repeat",
                             "median": float(np.median(aucs)),
                             "p2_5": float(np.percentile(aucs, 2.5)), "p97_5": float(np.percentile(aucs, 97.5))}

    # 6. Calibration of out-of-fold probabilities (scaler inside folds)
    report["calibration"] = {**calibration(y, p_pipe),
                             "note": "class_weight='balanced' reweights the 8 deaths to half the training weight, "
                                     "so outputs are not probabilities of death on this cohort's scale."}

    # Events per variable
    report["events_per_variable"] = y.sum() / len(feats)
    report["evaluated_at"] = datetime.now(timezone.utc).isoformat()
    with open(REPORT_PATH, "w", encoding="utf-8") as fh:
        json.dump(report, fh, indent=2)
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
