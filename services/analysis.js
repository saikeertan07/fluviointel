const { assess, compareSignals } = require("./safety");
const { recommend } = require("./recommendations");
const { computeMatrix } = require("./matrix");

const UNIT_BY_SUFFIX = { _mgL: "mg/L", _ugL: "ug/L", _uScm: "uS/cm", _NTU: "NTU" };
const unitOf = (f) => (f === "pH" ? "pH units" : Object.entries(UNIT_BY_SUFFIX).find(([s]) => f.endsWith(s))?.[1] || null);

/** Combine one ML inference result with rule-based safety logic into the full analysis object. */
function buildAnalysis({ validated, ml, modelInfo }) {
  const { values, warnings, context, standard } = validated;
  const safety = assess({ values, imputed: ml.imputed_features, anomaly: ml.anomaly_detection, profileName: standard, method: context.measurement_method });

  const globalImp = modelInfo.metrics.classification.shap_mean_abs_val || {};
  const shapByFeature = Object.fromEntries((ml.classification.explanation?.contributions || []).map((c, i) => [c.feature, { ...c, rank: i + 1 }]));
  const stdStatus = (p) =>
    safety.violations.some((x) => x.parameter === p) ? "confirmed_violation"
      : safety.potential_concerns.some((x) => x.parameter === p) ? "potential_concern"
      : safety.within_limits.includes(p) ? "within_limits" : "not_evaluated";

  const parameterInsights = ml.parameters.map((p) => {
    const s = shapByFeature[p.feature];
    return {
      feature: p.feature, unit: unitOf(p.feature), value: p.value, training_mean: p.training_mean, training_std: p.training_std,
      typical_range_p5_p95: p.typical_range_p5_p95, z_score: p.z_score, training_percentile: p.training_percentile,
      unusual: p.unusual, within_training_range: p.within_training_range,
      prediction_influence: s ? { shap_log_odds: s.shap_log_odds, effect: s.effect, rank_for_this_sample: s.rank } : null,
      global_importance_mean_abs_shap: globalImp[p.feature] ?? null,
      standard_status: stdStatus(p.feature),
    };
  }).sort((a, b) => (a.prediction_influence?.rank ?? 99) - (b.prediction_influence?.rank ?? 99));

  const missing = ml.imputed_features.map((f) => ({ feature: f, unit: unitOf(f), note: "not supplied; filled with the training median for the models and excluded from standard checks" }));

  const matrix = computeMatrix({
    classification: ml.classification,
    anomaly: ml.anomaly_detection,
    unreliable: ml.anomaly_detection?.status === "unreliable_due_to_missing_inputs" || ml.imputed_features.length > 2
  });

  return {
    classification: ml.classification,
    anomaly_detection: ml.anomaly_detection,
    clustering: ml.clustering,
    pca: ml.pca,
    parameter_insights: parameterInsights,
    missing_parameters: missing,
    safety_assessment: safety,
    matrix_cell: matrix.matrix_cell,
    matrix_explanation: matrix.matrix_explanation,
    model_comparison: compareSignals(ml.classification, ml.anomaly_detection, safety),
    recommendations: recommend({ safety, anomaly: ml.anomaly_detection, imputed: ml.imputed_features, warnings, classification: ml.classification }),
  };
}

module.exports = { buildAnalysis, unitOf };
