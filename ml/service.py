"""Model-inference service. Loads trained artifacts ONCE at start-up; never trains.

    python ml/service.py            # listens on 127.0.0.1:5001 (override with ML_PORT)

Contract (consumed by the Node API):
    GET  /health        -> {status, model_version, ...}
    GET  /model-info    -> full metadata.json (metrics, features, versions)
    GET  /reference/pca -> background PCA points for dashboards
    POST /infer         -> {"samples": [{feature: number|null, ...}]} -> {"results": [...]}
"""
import json, os, time
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
import uvicorn
from fastapi import FastAPI, HTTPException, Request

ART = Path(__file__).resolve().parent / "artifacts"
STARTED = time.time()
B = joblib.load(ART / "bundle.joblib")
META = json.loads((ART / "metadata.json").read_text())
REF = json.loads((ART / "reference_pca.json").read_text())
F = B["features"]
N_IF, N_LOF, N_T2 = len(B["iforest_sorted"]), len(B["lof_sorted"]), len(B["t2_sorted"])
LAMBDA = B["pca"].explained_variance_
MEDIANS = B["imputer"].statistics_
ROBUST_MEDIANS = B.get("robust_medians", {f: float(MEDIANS[j]) for j, f in enumerate(F)})
ROBUST_SIGMAS = B.get("robust_sigmas", {f: float(B["stats"][f]["std"] or 1.0) for f in F})
ROBUST_Z_THR = float(B.get("robust_z_thr", 3.5))
MAX_IMPUTED_FOR_ANOMALY = 2
CLASS_LABELS = {0: "not_potable", 1: "potable"}
app = FastAPI(title="FluvioIntel ML Service", version="2.0.0")


def pct(sorted_arr, v):
    """Share of training values <= v (0..1)."""
    return float(np.searchsorted(sorted_arr, v, side="right") / len(sorted_arr))


def severity(p):
    # Rarity relative to the training distribution - NOT a measure of health risk.
    return "high" if p >= 0.999 else "moderate" if p >= 0.995 else "low"


def prep(df):
    return B["scaler"].transform(B["imputer"].transform(df[F]))


def infer(rows):
    df = pd.DataFrame([{f: (np.nan if r.get(f) is None else float(r[f])) for f in F} for r in rows], columns=F)
    missing = df.isna().values
    Z = prep(df)
    # ---- classification (raw values, NaN handled natively by the selected model) -----
    p1 = B["classifier"].predict_proba(df)[:, 1]
    shap_vals = base = None
    if B["explainer"] is not None:
        sv = B["explainer"].shap_values(df if B["explainer_input"] == "raw_with_nan" else B["imputer"].transform(df))
        sv = sv[1] if isinstance(sv, list) else (sv[:, :, 1] if np.ndim(sv) == 3 else sv)
        shap_vals = sv
        ev = B["explainer"].expected_value
        base = float(np.ravel(ev)[-1])
    # ---- anomaly ----------------------------------------------------------------------
    s_if, s_lof = -B["iforest"].score_samples(Z), -B["lof"].score_samples(Z)
    # occlusion attribution: how much does each detector's score drop if one feature is set to the training median?
    drop_if, drop_lof = np.zeros_like(Z), np.zeros_like(Z)
    for j in range(len(F)):
        Zj = Z.copy(); Zj[:, j] = 0.0  # standardised median-imputed value == 0
        drop_if[:, j] = s_if + B["iforest"].score_samples(Zj)
        drop_lof[:, j] = s_lof + B["lof"].score_samples(Zj)
    # ---- clustering / pca ---------------------------------------------------------------
    km = B["kmeans"]; cl = km.predict(Z)
    dist = np.linalg.norm(Z - km.cluster_centers_[cl], axis=1)
    P = B["pca"].transform(Z)
    t2 = np.sum(P ** 2 / LAMBDA, axis=1)
    t2_99, t2_999 = B["pca_thresholds"]["t2"][99], B["pca_thresholds"]["t2"][99.9]
    out = []
    for i in range(len(df)):
        row = df.iloc[i]
        imputed = [F[j] for j in range(len(F)) if missing[i, j]]
        # parameters (descriptive, vs training distribution)
        params, contrib = [], []
        for j, f in enumerate(F):
            if missing[i, j]:
                continue
            v, st = float(row[f]), B["stats"][f]
            z = (v - st["mean"]) / st["std"] if st["std"] else 0.0
            p = pct(B["sorted_cols"][f], v)
            d = {"feature": f, "value": v, "training_mean": st["mean"], "training_std": st["std"], "z_score": round(z, 3),
                 "training_percentile": round(p * 100, 2), "typical_range_p5_p95": [st["percentiles"]["5"], st["percentiles"]["95"]],
                 "within_training_range": bool(st["min"] <= v <= st["max"]), "unusual": bool(abs(z) >= 3 or p <= 0.005 or p >= 0.995)}
            params.append(d)
            contrib.append({"feature": f, "value": v, "z_score": round(z, 3), "training_percentile": round(p * 100, 2),
                            "if_score_drop_when_typical": round(float(drop_if[i, j]), 5), "lof_score_drop_when_typical": round(float(drop_lof[i, j]), 5),
                            "extreme": bool(abs(z) >= 4), "direction": "high" if z > 0 else "low"})
        contrib.sort(key=lambda c: -abs(c["z_score"]))
        if_p, lof_p = pct(B["iforest_sorted"], s_if[i]), pct(B["lof_sorted"], s_lof[i])
        if_flag, lof_flag = bool(s_if[i] >= B["if_thr"]), bool(s_lof[i] >= B["lof_thr"])
        rz_per_feature = {
            f: round(abs(float(row[f]) - ROBUST_MEDIANS[f]) / (ROBUST_SIGMAS[f] or 1.0), 3)
            for j, f in enumerate(F) if not missing[i, j]
        }
        max_rz = max(rz_per_feature.values(), default=0.0)
        rz_flag = bool(max_rz >= ROBUST_Z_THR)
        unreliable_missing = len(imputed) > MAX_IMPUTED_FOR_ANOMALY
        if unreliable_missing:
            flagged = False
            agreement = "unreliable_due_to_missing_inputs"
            anom_status = "unreliable_due_to_missing_inputs"
        else:
            flagged = if_flag or lof_flag or rz_flag
            anom_status = "ok"
            active = [name for name, on in (("if", if_flag), ("lof", lof_flag), ("robust_z", rz_flag)) if on]
            if len(active) == 3:
                agreement = "all_three"
            elif if_flag and lof_flag:
                agreement = "both"
            elif len(active) == 1:
                agreement = {"if": "isolation_forest_only", "lof": "lof_only", "robust_z": "robust_z_only"}[active[0]]
            elif len(active) == 2:
                agreement = "+".join(active)
            else:
                agreement = "neither"
        # classification block
        prob = float(p1[i]); pred = int(prob >= B["threshold"])
        shap_block = None
        if shap_vals is not None:
            items = sorted(({"feature": F[j], "value": None if missing[i, j] else float(row[F[j]]), "shap_log_odds": round(float(shap_vals[i, j]), 4),
                             "effect": "toward_potable" if shap_vals[i, j] > 0 else "toward_not_potable"} for j in range(len(F))), key=lambda c: -abs(c["shap_log_odds"]))
            shap_block = {"method": "SHAP TreeExplainer (log-odds of potable)", "base_value_log_odds": round(base, 4),
                          "output_log_odds": round(base + float(shap_vals[i].sum()), 4), "contributions": items}
        # cluster block
        c = int(cl[i]); prof = B["cluster_profiles"][c]
        cmp_ = []
        for j, f in enumerate(F):
            if missing[i, j]:
                continue
            m_, s_ = prof["mean"][f], prof["std"][f]
            cmp_.append({"feature": f, "value": float(row[f]), "cluster_mean": m_, "cluster_std": s_,
                         "z_within_cluster": round((float(row[f]) - m_) / s_, 3) if s_ else 0.0})
        out.append({
            "imputed_features": imputed,
            "classification": {"predicted_class": pred, "predicted_label": CLASS_LABELS[pred], "probability_potable": round(prob, 4),
                               "probabilities": {"not_potable": round(1 - prob, 4), "potable": round(prob, 4)},
                               "confidence": round(prob if pred else 1 - prob, 4), "decision_threshold": B["threshold"],
                               "model": {"name": B["classifier_name"], "version": META["model_version"],
                                         "test_roc_auc": META["metrics"]["classification"]["test"]["roc_auc"]},
                               "explanation": shap_block,
                               "caveat": "Predicts the dataset's Potability label, which was not derived from a regulatory standard. It is not a safety determination."},
            "anomaly_detection": {"status": anom_status, "is_anomaly": flagged, "robust_z_flag": rz_flag, "agreement": agreement,
                                  "severity": severity(max(if_p, lof_p)) if flagged else "none",
                                  "severity_basis": "rarity vs training distribution, not health risk",
                                  "anomaly_score": round(max(if_p, lof_p), 4),
                                  "anomaly_score_note": "percentile of the training score distribution (0-1, higher = more unusual); max of IF/LOF detectors",
                                  "detectors": {"isolation_forest": {"flagged": if_flag, "raw_score": round(float(s_if[i]), 5), "threshold": round(B["if_thr"], 5), "percentile": round(if_p, 4)},
                                                "lof": {"flagged": lof_flag, "raw_score": round(float(s_lof[i]), 5), "threshold": round(B["lof_thr"], 5), "percentile": round(lof_p, 4)},
                                                "robust_z_score": {"flagged": rz_flag, "max_abs_robust_z": round(max_rz, 3), "threshold": ROBUST_Z_THR}},
                                  "contributing_features": contrib[:5], "all_feature_deviations": contrib},
            "clustering": {"cluster_id": c, "quality": "weak",
                           "caveat": META["metrics"]["clustering"]["interpretation_note"],
                           "distance_to_centroid": round(float(dist[i]), 3), "far_from_centroid": bool(dist[i] > B["cluster_dist_p95"][c]),
                           "cluster_profile": {k: prof[k] for k in ("size", "share", "potable_rate", "mean", "std", "median")},
                           "comparison_to_cluster": cmp_,
                           "quality_metrics": {"silhouette": META["metrics"]["clustering"]["test"]["silhouette"],
                                               "seed_stability_ari": META["metrics"]["clustering"]["stability_ari_across_seeds"],
                                               "note": META["metrics"]["clustering"]["interpretation_note"]}},
            "pca": {"coordinates": {f"PC{k+1}": round(float(P[i, k]), 4) for k in range(P.shape[1])}, "pc1": round(float(P[i, 0]), 4), "pc2": round(float(P[i, 1]), 4),
                    "explained_variance_ratio": META["metrics"]["pca"]["explained_variance_ratio"],
                    "hotelling_t2": round(float(t2[i]), 3), "t2_percentile": round(pct(B["t2_sorted"], t2[i]), 4),
                    "outside_typical_distribution": bool(t2[i] > t2_99), "distance_level": "far" if t2[i] > t2_999 else "outside_p99" if t2[i] > t2_99 else "typical",
                    "thresholds": {"p99": t2_99, "p99_9": t2_999},
                    "top_loadings": {f"PC{k+1}": sorted(META["metrics"]["pca"]["loadings"][f"PC{k+1}"].items(), key=lambda kv: -abs(kv[1]))[:3] for k in range(2)}},
            "parameters": params})
    return out


@app.get("/health")
def health():
    return {"status": "ok", "model_version": META["model_version"], "classifier": B["classifier_name"], "uptime_seconds": round(time.time() - STARTED, 1)}


@app.get("/model-info")
def model_info():
    return META


@app.get("/reference/pca")
def ref_pca():
    return {**REF, "explained_variance_ratio": META["metrics"]["pca"]["explained_variance_ratio"][:2]}


@app.post("/infer")
async def do_infer(request: Request):
    try:
        body = await request.json()
    except Exception:
        body = None
    if not body or not isinstance(body.get("samples"), list) or not body["samples"]:
        raise HTTPException(status_code=400, detail="body must be {'samples': [..]}")
    t = time.time()
    res = infer(body["samples"])
    return {"results": res, "model_version": META["model_version"], "inference_ms": round((time.time() - t) * 1000, 1)}


if __name__ == "__main__":
    uvicorn.run(app, host="127.0.0.1", port=int(os.environ.get("ML_PORT", 5001)))
