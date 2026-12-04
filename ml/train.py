"""Train and export all models for the Water Quality Analysis API.

Run once (not per request):
    python ml/train.py --data /path/to/telangana_water_quality_comprehensive.csv

Writes ml/artifacts/{bundle.joblib, metadata.json, reference_pca.json}.
Every reported metric comes from held-out data; unsupervised models never see labels.
"""
import argparse, hashlib, json, time
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
import shap
import sklearn
from sklearn.cluster import KMeans
from sklearn.decomposition import PCA
from sklearn.ensemble import HistGradientBoostingClassifier, IsolationForest, RandomForestClassifier
from sklearn.impute import SimpleImputer
from sklearn.inspection import permutation_importance
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (accuracy_score, adjusted_rand_score, average_precision_score, brier_score_loss,
                             calinski_harabasz_score, confusion_matrix, davies_bouldin_score, f1_score,
                             normalized_mutual_info_score, precision_score, recall_score, roc_auc_score,
                             silhouette_score)
from sklearn.model_selection import GroupKFold, StratifiedKFold, cross_val_score, train_test_split
from sklearn.neighbors import LocalOutlierFactor
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

ROOT = Path(__file__).resolve().parent
ART = ROOT / "artifacts"
STANDARDS = ROOT.parent / "config" / "standards.json"
SEED = 42
# Order is the contract between training and inference. Never reorder without retraining.
FEATURES = ["pH", "Hardness_mgL", "TDS_mgL", "Chloramines_mgL", "Sulfate_mgL",
            "Conductivity_uScm", "Organic_Carbon_mgL", "Trihalomethanes_ugL", "Turbidity_NTU"]
TARGET = "Potability"
CONTAMINATION = 0.02


def r(x, n=4):
    return None if x is None else round(float(x), n)


def cls_metrics(y, p, thr):
    pred = (p >= thr).astype(int)
    tn, fp, fn, tp = confusion_matrix(y, pred).ravel()
    return {"threshold": r(thr), "accuracy": r(accuracy_score(y, pred)), "precision": r(precision_score(y, pred, zero_division=0)),
            "recall": r(recall_score(y, pred)), "f1": r(f1_score(y, pred)),
            "confusion_matrix": {"labels": ["not_potable(0)", "potable(1)"], "matrix": [[int(tn), int(fp)], [int(fn), int(tp)]]}}


def exceedance(profile, feat, values):
    """Rule-based exceedance vs a standards profile (same logic the Node API applies)."""
    spec = profile["parameters"].get(feat)
    if not spec or spec.get("applicable") is False or "acceptable" not in spec:
        return None, None
    acc, per = spec["acceptable"], spec.get("permissible") or spec["acceptable"]
    v = np.asarray(values, dtype=float)
    out_acc = np.zeros(len(v), bool); out_per = np.zeros(len(v), bool)
    if "max" in acc: out_acc |= v > acc["max"]
    if "min" in acc: out_acc |= v < acc["min"]
    if "max" in per: out_per |= v > per["max"]
    if "min" in per: out_per |= v < per["min"]
    out_acc &= ~np.isnan(v); out_per &= ~np.isnan(v)
    return out_acc, out_per


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", required=True)
    a = ap.parse_args()
    t0 = time.time()
    ART.mkdir(exist_ok=True)
    raw = Path(a.data).read_bytes()
    df = pd.read_csv(a.data)
    assert set(FEATURES + [TARGET]) <= set(df.columns), "dataset columns changed"
    X, y = df[FEATURES].astype(float), df[TARGET].astype(int)

    # ---- split 60/20/20, stratified -------------------------------------------------
    Xtr, Xtmp, ytr, ytmp = train_test_split(X, y, test_size=0.4, stratify=y, random_state=SEED)
    Xva, Xte, yva, yte = train_test_split(Xtmp, ytmp, test_size=0.5, stratify=ytmp, random_state=SEED)

    # ---- supervised: compare candidates on validation -------------------------------
    candidates = {
        "HistGradientBoosting": HistGradientBoostingClassifier(max_iter=400, learning_rate=0.05, max_leaf_nodes=15,
                                                                 l2_regularization=1.0, early_stopping=True,
                                                                 validation_fraction=0.15, random_state=SEED),
        "RandomForest": make_pipeline(SimpleImputer(strategy="median"),
                                      RandomForestClassifier(n_estimators=300, min_samples_leaf=20, n_jobs=-1, random_state=SEED)),
        "LogisticRegression": make_pipeline(SimpleImputer(strategy="median"), StandardScaler(),
                                            LogisticRegression(max_iter=1000)),
    }
    val_scores = {}
    for name, m in candidates.items():
        m.fit(Xtr, ytr)
        val_scores[name] = r(roc_auc_score(yva, m.predict_proba(Xva)[:, 1]))
    best = max(val_scores, key=val_scores.get)
    clf = candidates[best]
    pva = clf.predict_proba(Xva)[:, 1]
    # decision threshold tuned on VALIDATION (maximise F1); test set untouched until now
    grid = np.linspace(0.05, 0.95, 91)
    thr = float(grid[int(np.argmax([f1_score(yva, pva >= t) for t in grid]))])
    pte = clf.predict_proba(Xte)[:, 1]
    cv_auc = cross_val_score(candidates[best].__class__(**candidates[best].get_params()) if best == "HistGradientBoosting" else clf,
                             pd.concat([Xtr, Xva]), pd.concat([ytr, yva]), cv=StratifiedKFold(5, shuffle=True, random_state=SEED),
                             scoring="roc_auc", n_jobs=1)
    perm = permutation_importance(clf, Xva, yva, scoring="roc_auc", n_repeats=5, random_state=SEED)

    # ---- grouped split by District (5-fold GroupKFold) ------------------------------
    grouped_eval = {"available": False}
    if "District" in df.columns:
        groups = df["District"].fillna("Unknown").astype(str)
        gkf = GroupKFold(n_splits=min(5, groups.nunique()))
        grp_cand_aucs = {}
        for cname, cm in candidates.items():
            oof_p = np.zeros(len(y), dtype=float)
            for tr_idx, te_idx in gkf.split(X, y, groups):
                m_clone = cm.__class__(**cm.get_params()) if cname == "HistGradientBoosting" else make_pipeline(
                    SimpleImputer(strategy="median"),
                    *( [StandardScaler()] if cname == "LogisticRegression" else [] ),
                    cm.steps[-1][1].__class__(**cm.steps[-1][1].get_params())
                )
                m_clone.fit(X.iloc[tr_idx], y.iloc[tr_idx])
                oof_p[te_idx] = m_clone.predict_proba(X.iloc[te_idx])[:, 1]
            grp_cand_aucs[cname] = r(roc_auc_score(y, oof_p))
            if cname == best:
                grp_best_oof = oof_p
        grouped_eval = {
            "available": True,
            "method": f"{gkf.n_splits}-fold GroupKFold by District",
            "n_districts": int(groups.nunique()),
            "candidates_roc_auc": grp_cand_aucs,
            "selected_model": best,
            "roc_auc": r(roc_auc_score(y, grp_best_oof)),
            "pr_auc": r(average_precision_score(y, grp_best_oof)),
            "recall_at_0.5": r(recall_score(y, (grp_best_oof >= 0.5).astype(int)))
        }

    # ---- temporal split (earliest 80% train, latest 20% test) -----------------------
    temporal_eval = {"available": False}
    if "Timestamp" in df.columns:
        ts = pd.to_datetime(df["Timestamp"], errors="coerce")
        valid_ts = ts.notna()
        if valid_ts.sum() >= 100:
            order = np.argsort(ts[valid_ts].values)
            cut = int(0.8 * len(order))
            tr_idx, te_idx = order[:cut], order[cut:]
            X_t_tr, y_t_tr = X[valid_ts].iloc[tr_idx], y[valid_ts].iloc[tr_idx]
            X_t_te, y_t_te = X[valid_ts].iloc[te_idx], y[valid_ts].iloc[te_idx]
            m_temp = candidates[best].__class__(**candidates[best].get_params()) if best == "HistGradientBoosting" else clf
            m_temp.fit(X_t_tr, y_t_tr)
            p_temp = m_temp.predict_proba(X_t_te)[:, 1]
            temporal_eval = {
                "available": True,
                "method": "chronological 80/20 split by Timestamp",
                "train_n": int(len(y_t_tr)),
                "test_n": int(len(y_t_te)),
                "train_end": str(ts[valid_ts].iloc[tr_idx[-1]]),
                "test_start": str(ts[valid_ts].iloc[te_idx[0]]),
                "roc_auc": r(roc_auc_score(y_t_te, p_temp)),
                "pr_auc": r(average_precision_score(y_t_te, p_temp)),
                "recall_at_0.5": r(recall_score(y_t_te, (p_temp >= 0.5).astype(int)))
            }

    classification = {
        "candidates_validation_roc_auc": val_scores, "selected": best,
        "test": {"n": int(len(yte)), "roc_auc": r(roc_auc_score(yte, pte)), "pr_auc": r(average_precision_score(yte, pte)),
                 "brier_score": r(brier_score_loss(yte, pte)),
                 "majority_class_accuracy_baseline": r(1 - yte.mean()),
                 "at_tuned_threshold": cls_metrics(yte, pte, thr), "at_0.5": cls_metrics(yte, pte, 0.5)},
        "grouped_by_district": grouped_eval,
        "temporal_split": temporal_eval,
        "cv_roc_auc_5fold_train+val": {"mean": r(cv_auc.mean()), "std": r(cv_auc.std())},
        "permutation_importance_val_roc_auc": {f: r(v) for f, v in sorted(zip(FEATURES, perm.importances_mean), key=lambda t: -t[1])},
    }

    # ---- SHAP explainer (tree models only; falls back to none) ----------------------
    explainer, shap_global = None, None
    try:
        core = clf.steps[-1][1] if hasattr(clf, "steps") else clf
        if best in ("HistGradientBoosting", "RandomForest"):
            explainer = shap.TreeExplainer(core)
            Xs = Xva.sample(1500, random_state=SEED)
            Xs_in = clf.steps[0][1].transform(Xs) if hasattr(clf, "steps") else Xs.values
            sv = explainer.shap_values(Xs_in)
            sv = sv[1] if isinstance(sv, list) else (sv[:, :, 1] if np.ndim(sv) == 3 else sv)
            shap_global = {f: r(v) for f, v in sorted(zip(FEATURES, np.abs(sv).mean(0)), key=lambda t: -t[1])}
    except Exception as e:  # pragma: no cover
        explainer = None
        print("SHAP unavailable:", e)
    classification["shap_mean_abs_val"] = shap_global

    # ---- shared preprocessing for unsupervised models (fit on TRAIN only) -----------
    imputer = SimpleImputer(strategy="median").fit(Xtr)
    scaler = StandardScaler().fit(imputer.transform(Xtr))
    prep = lambda D: scaler.transform(imputer.transform(D[FEATURES] if isinstance(D, pd.DataFrame) else D))
    Ztr, Zte = prep(Xtr), prep(Xte)

    # ---- anomaly detection ----------------------------------------------------------
    iforest = IsolationForest(n_estimators=300, contamination=CONTAMINATION, random_state=SEED, n_jobs=-1).fit(Ztr)
    lof = LocalOutlierFactor(n_neighbors=50, contamination=CONTAMINATION, novelty=True, n_jobs=-1).fit(Ztr)
    if_tr = np.sort(-iforest.score_samples(Ztr)); lof_tr = np.sort(-lof.score_samples(Ztr))
    if_thr = float(np.quantile(if_tr, 1 - CONTAMINATION)); lof_thr = float(np.quantile(lof_tr, 1 - CONTAMINATION))
    if_te, lof_te = -iforest.score_samples(Zte), -lof.score_samples(Zte)
    if_flag, lof_flag = if_te >= if_thr, lof_te >= lof_thr

    robust_medians = Xtr.median()
    mad = (Xtr - robust_medians).abs().median()
    robust_sigmas = (1.4826 * mad).where(mad > 0, Xtr.std()).replace(0, 1.0)
    robust_z_thr = 3.5

    def max_robust_z(df_in):
        z_rz = ((df_in[FEATURES].fillna(robust_medians) - robust_medians) / robust_sigmas).abs()
        return z_rz.max(axis=1).values

    rz_tr = max_robust_z(Xtr)
    rz_te = max_robust_z(Xte)
    rz_flag = rz_te >= robust_z_thr
    union = if_flag | lof_flag | rz_flag

    # synthetic-injection sanity check (labelled as such: NOT real anomaly ground truth)
    rng = np.random.default_rng(SEED)
    sd = Xtr.std().values
    inj = {}
    for k in (3, 5, 8):
        S = Xte.sample(1000, random_state=SEED).copy()
        cols = rng.integers(0, len(FEATURES), len(S))
        for i, c in enumerate(cols):
            S.iat[i, c] = S.iat[i, c] + rng.choice([-1, 1]) * k * sd[c]
        Zs = prep(S)
        f1_, f2_ = (-iforest.score_samples(Zs)) >= if_thr, (-lof.score_samples(Zs)) >= lof_thr
        f3_ = max_robust_z(S) >= robust_z_thr
        inj[f"single_feature_shift_{k}sd"] = {
            "isolation_forest_recall": r(f1_.mean()),
            "lof_recall": r(f2_.mean()),
            "robust_z_recall": r(f3_.mean()),
            "any_three_recall": r((f1_ | f2_ | f3_).mean()),
        }

    # false-positive analysis against verified standards + the dataset label
    std = json.loads(STANDARDS.read_text())
    prof = std["profiles"][std["default_profile"]]
    exc_acc, exc_per, any_per_test = {}, {}, np.zeros(len(Xte), bool)
    for f in FEATURES:
        oa, op = exceedance(prof, f, Xte[f].values)
        if oa is not None:
            exc_acc[f] = r(oa.mean()); exc_per[f] = r(op.mean()); any_per_test |= op
    exc_per_train_potable = {}
    for f in FEATURES:
        _, op = exceedance(prof, f, Xtr[f].values[ytr.values == 1])
        if op is not None: exc_per_train_potable[f] = r(op.mean())
    flagged_idx = np.where(union)[0]
    # exceedances restricted to "non-systemic" params to show anomaly/standard overlap even when TDS/chloramines always exceed
    sys_params = [f for f in exc_per if exc_per[f] > 0.9]
    anomaly = {
        "algorithms": {
            "isolation_forest": {"n_estimators": 300, "contamination": CONTAMINATION, "threshold_on_train_score": r(if_thr, 5)},
            "local_outlier_factor": {"n_neighbors": 50, "novelty": True, "contamination": CONTAMINATION, "threshold_on_train_score": r(lof_thr, 5)},
            "robust_z_score": {"method": "median_and_scaled_mad", "threshold": robust_z_thr, "train_flag_rate": r((rz_tr >= robust_z_thr).mean())},
        },
        "decision_rule": "is_anomaly = flagged by Isolation Forest OR LOF OR Robust Z-Score (|z| >= 3.5)",
        "ground_truth_available": False,
        "ground_truth_note": "The dataset has no anomaly labels. Real anomaly accuracy cannot be measured; the injection test below is a synthetic sanity check only.",
        "test_flag_rates": {
            "isolation_forest": r(if_flag.mean()),
            "lof": r(lof_flag.mean()),
            "robust_z_score": r(rz_flag.mean()),
            "any_three": r(union.mean()),
            "both_if_lof": r((if_flag & lof_flag).mean()),
            "agreement_rate_of_if_lof_flags": r((if_flag & lof_flag).sum() / max((if_flag | lof_flag).sum(), 1)),
        },
        "synthetic_injection_sanity_check": inj,
        "relation_to_dataset_label": {
            "potable_rate_among_flagged": r(yte.values[union].mean()) if union.any() else None,
            "potable_rate_among_unflagged": r(yte.values[~union].mean()),
            "note": "If these are similar, 'unusual' says little about the dataset's Potability label - unusual does not mean unsafe."},
        "false_positive_analysis": {
            "standard_profile": std["default_profile"],
            "test_exceedance_rate_acceptable_limit": exc_acc, "test_exceedance_rate_permissible_limit": exc_per,
            "potable_labelled_train_rows_exceeding_permissible": exc_per_train_potable,
            "parameters_exceeding_in_>90pct_of_samples": sys_params,
            "flagged_anomalies_without_any_permissible_exceedance": r((~any_per_test[union]).mean()) if union.any() else None,
            "flagged_anomalies_with_no_exceedance_excluding_systemic_params": r(np.mean([
                not any(exceedance(prof, f, Xte.iloc[[i]][f].values)[1][0] for f in exc_per if f not in sys_params)
                for i in flagged_idx])) if union.any() else None,
            "note": "Anomalies are rarity relative to this training set, not regulatory violations. Flagged samples that meet every verified limit (excluding parameters where nearly the whole dataset exceeds the limit) are 'unusual but valid' false positives for safety purposes."}}

    # ---- clustering -----------------------------------------------------------------
    sub = np.random.default_rng(SEED).choice(len(Ztr), 8000, replace=False)
    sel = {}
    for k in range(2, 9):
        km = KMeans(k, n_init=5, random_state=SEED).fit(Ztr)
        sel[k] = r(silhouette_score(Ztr[sub], km.labels_[sub]))
    k_best = max(sel, key=sel.get)
    km = KMeans(k_best, n_init=20, random_state=SEED).fit(Ztr)
    lab_tr, lab_te = km.labels_, km.predict(Zte)
    seeds_ari = [adjusted_rand_score(lab_tr, KMeans(k_best, n_init=5, random_state=s).fit(Ztr).labels_) for s in (1, 2, 3)]
    d_tr = np.linalg.norm(Ztr - km.cluster_centers_[lab_tr], axis=1)
    profiles = []
    for c in range(k_best):
        m = lab_tr == c
        sub_df = Xtr[m]
        profiles.append({"cluster_id": c, "size": int(m.sum()), "share": r(m.mean()),
                         "potable_rate": r(ytr.values[m].mean()),
                         "mean": {f: r(sub_df[f].mean(), 3) for f in FEATURES}, "std": {f: r(sub_df[f].std(), 3) for f in FEATURES},
                         "median": {f: r(sub_df[f].median(), 3) for f in FEATURES},
                         "distance_to_centroid_p95": r(np.quantile(d_tr[m], 0.95))})
    clustering = {"algorithm": "KMeans", "k": int(k_best), "k_selection_silhouette": {str(k): v for k, v in sel.items()},
                  "test": {"silhouette": r(silhouette_score(Zte, lab_te)), "davies_bouldin": r(davies_bouldin_score(Zte, lab_te)),
                           "calinski_harabasz": r(calinski_harabasz_score(Zte, lab_te))},
                  "stability_ari_across_seeds": r(np.mean(seeds_ari)),
                  "agreement_with_label_diagnostic": {"adjusted_rand_vs_potability": r(adjusted_rand_score(yte, lab_te)),
                                                      "nmi_vs_potability": r(normalized_mutual_info_score(yte, lab_te))},
                  "profiles": profiles,
                  "interpretation_note": "Silhouette near 0 means weak cluster structure: groups are soft partitions of a continuous cloud, not distinct water types."}

    # ---- PCA ------------------------------------------------------------------------
    pca = PCA(n_components=len(FEATURES), random_state=SEED).fit(Ztr)
    Ptr = pca.transform(Ztr)
    t2 = lambda P: np.sum(P ** 2 / pca.explained_variance_, axis=1)
    t2_tr = t2(Ptr)
    pq = {"t2": {p: r(np.quantile(t2_tr, p / 100)) for p in (95, 99, 99.9)}}
    Pte = pca.transform(Zte)
    pca_meta = {"n_components": len(FEATURES), "explained_variance_ratio": [r(v) for v in pca.explained_variance_ratio_],
                "cumulative_explained_variance": [r(v) for v in np.cumsum(pca.explained_variance_ratio_)],
                "loadings": {f"PC{i+1}": {f: r(pca.components_[i][j]) for j, f in enumerate(FEATURES)} for i in range(len(FEATURES))},
                "distance_thresholds_train": {"hotelling_t2": pq["t2"]},
                "test_share_beyond_train_p99": {"t2": r((t2(Pte) > pq["t2"][99]).mean())},
                "distance_note": "Hotelling T2 over all components (equivalent to squared Mahalanobis distance). A reconstruction-error (Q) statistic is omitted: with all components kept it is identically ~0.",
                "interpretation_note": "If explained variance is spread evenly across components, the features are nearly uncorrelated and 2-D plots show little structure."}

    # reference cloud for dashboard scatter plots (train points only)
    ridx = np.random.default_rng(SEED).choice(len(Ztr), 1500, replace=False)
    ref = [{"pc1": r(Ptr[i, 0], 3), "pc2": r(Ptr[i, 1], 3), "cluster": int(lab_tr[i]), "potability": int(ytr.values[i])} for i in ridx]
    (ART / "reference_pca.json").write_text(json.dumps({"n": len(ref), "points": ref}))

    # ---- training-distribution statistics used for per-feature insights -------------
    pct_levels = [1, 5, 25, 50, 75, 95, 99]
    stats = {f: {"mean": r(Xtr[f].mean(), 4), "std": r(Xtr[f].std(), 4), "median": r(Xtr[f].median(), 4), "min": r(Xtr[f].min(), 4), "max": r(Xtr[f].max(), 4),
                 "missing_rate": r(Xtr[f].isna().mean()), "percentiles": {str(p): r(np.nanpercentile(Xtr[f], p), 4) for p in pct_levels}} for f in FEATURES}
    sorted_cols = {f: np.sort(Xtr[f].dropna().values) for f in FEATURES}

    # data-consistency finding reported to users (TDS vs conductivity)
    ratio = (df["TDS_mgL"] / df["Conductivity_uScm"])
    lo, hi = std["measurement_validity"]["tds_to_conductivity_ratio"]["min"], std["measurement_validity"]["tds_to_conductivity_ratio"]["max"]
    dataset_checks = {"tds_to_conductivity_ratio": {"median": r(ratio.median(), 2), "share_within_plausible_range": r(((ratio >= lo) & (ratio <= hi)).mean()),
                                                  "plausible_range": [lo, hi]},
                      "label_vs_standard": {"potable_rows_exceeding_permissible_limit": exc_per_train_potable,
                                            "note": "Potability was NOT derived from the standard (large shares of 'potable' rows exceed BIS limits). The classifier reproduces the dataset's label; it is not a regulatory safety classifier."}}

    # ---- export full-dataset scores for Node-side false-alarm investigation ---------
    Z_all = prep(X)
    p_all = clf.predict_proba(X)[:, 1]
    pred_all = (p_all >= 0.5).astype(int)
    if_all = (-iforest.score_samples(Z_all)) >= if_thr
    lof_all = (-lof.score_samples(Z_all)) >= lof_thr
    rz_all = max_robust_z(X) >= robust_z_thr
    is_anom_all = if_all | lof_all | rz_all

    def fmt_agreement(a_if, a_lof, a_rz):
        active = [name for name, on in (("if", a_if), ("lof", a_lof), ("robust_z", a_rz)) if on]
        if len(active) == 3:
            return "all_three"
        if a_if and a_lof:
            return "both"
        if len(active) == 1:
            return {"if": "isolation_forest_only", "lof": "lof_only", "robust_z": "robust_z_only"}[active[0]]
        if len(active) == 2:
            return "+".join(active)
        return "neither"

    scores_df = pd.DataFrame({
        "sample_id": df["Sample_ID"] if "Sample_ID" in df.columns else [f"ROW_{i}" for i in range(len(df))],
        "district": df["District"] if "District" in df.columns else "",
        "water_source": df["Water_Source"] if "Water_Source" in df.columns else "",
        **{f: df[f] for f in FEATURES},
        "predicted_label": np.where(pred_all == 1, "potable", "not_potable"),
        "is_anomaly": is_anom_all.astype(int),
        "anomaly_agreement": [fmt_agreement(bool(a), bool(b), bool(c)) for a, b, c in zip(if_all, lof_all, rz_all)],
    })
    scores_df.to_csv(ART / "dataset_scores.csv", index=False)

    bundle = {"features": FEATURES, "classifier": clf, "threshold": 0.5, "tuned_threshold_f1": thr, "explainer": explainer, "classifier_name": best,
              "imputer": imputer, "scaler": scaler, "iforest": iforest, "lof": lof,
              "iforest_sorted": if_tr, "lof_sorted": lof_tr, "if_thr": if_thr, "lof_thr": lof_thr,
              "robust_medians": robust_medians.to_dict(), "robust_sigmas": robust_sigmas.to_dict(), "robust_z_thr": robust_z_thr,
              "kmeans": km, "cluster_profiles": profiles, "cluster_dist_p95": {p["cluster_id"]: p["distance_to_centroid_p95"] for p in profiles},
              "pca": pca, "pca_thresholds": pq, "t2_sorted": np.sort(t2_tr),
              "stats": stats, "sorted_cols": sorted_cols, "explainer_input": "raw_with_nan" if best == "HistGradientBoosting" else "imputed"}
    joblib.dump(bundle, ART / "bundle.joblib", compress=3)

    meta = {"model_version": time.strftime("%Y.%m.%d") + "-" + hashlib.sha1(raw).hexdigest()[:8],
            "trained_at_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            "training_seconds": r(time.time() - t0, 1),
            "library_versions": {"scikit-learn": sklearn.__version__, "shap": shap.__version__, "numpy": np.__version__, "pandas": pd.__version__},
            "dataset": {"file": Path(a.data).name, "sha1": hashlib.sha1(raw).hexdigest(), "rows": int(len(df)), "target": TARGET,
                        "target_balance": {"potable(1)": int(y.sum()), "not_potable(0)": int((1 - y).sum()), "potable_share": r(y.mean())},
                        "split": {"train": len(Xtr), "validation": len(Xva), "test": len(Xte), "method": "stratified random 60/20/20, seed 42"},
                        "missing_rate_per_feature": {f: r(X[f].isna().mean()) for f in FEATURES},
                        "columns_not_used_as_model_inputs": ["Sample_ID", "Timestamp", "District", "Water_Source", "Sensor_ID"],
                        "caveats": ["Rows have per-feature clipping (e.g. TDS floor of 300, sulfate cap of 500), suggesting the data may be synthetic or processed.",
                                    "Provenance and labelling criteria of Potability are not documented."] , "checks": dataset_checks},
            "features": [{"name": f, "required": f not in ("pH", "Sulfate_mgL", "Trihalomethanes_ugL"), "training_range": [stats[f]["min"], stats[f]["max"]]} for f in FEATURES],
            "feature_order": FEATURES, "preprocessing": {"classifier": "raw values, NaN handled natively" if best == "HistGradientBoosting" else "median imputation (+scaling for logistic)",
                                                          "unsupervised": "median imputation -> StandardScaler (fit on train split)"},
            "models": {"classifier": {"name": best, "task": "binary Potability", "decision_threshold": 0.5, "threshold_selection": "fixed at 0.5: higher precision than the F1-tuned threshold (see metrics), so fewer unsafe samples are called potable", "f1_tuned_threshold_validation": r(thr)},
                       "anomaly_primary": "IsolationForest", "anomaly_secondary": "LocalOutlierFactor(novelty=True)", "anomaly_tertiary": "RobustZScore(median/MAD)",
                       "clustering": "KMeans", "dimensionality_reduction": "PCA", "explainability": "SHAP TreeExplainer" if explainer is not None else "permutation importance only"},
            "metrics": {"classification": classification, "anomaly_detection": anomaly, "clustering": clustering, "pca": pca_meta}}
    (ART / "metadata.json").write_text(json.dumps(meta, indent=2))
    print(json.dumps({"selected": best, "val_auc": val_scores, "test_auc": classification["test"]["roc_auc"], "k": k_best,
                      "silhouette": clustering["test"]["silhouette"], "seconds": meta["training_seconds"]}, indent=1))


if __name__ == "__main__":
    main()
