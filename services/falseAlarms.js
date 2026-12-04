/**
 * False-Alarm Investigation Engine: pure, unit-testable logic that cross-checks
 * anomaly-flagged samples against rule-based BIS IS 10500:2012 safety checks
 * (services/safety.js) and four-cell matrix buckets (services/matrix.js)
 * across three tiered definitions of "valid":
 *   1. strict      : no exceedance of the BIS acceptable limit on any evaluated parameter
 *   2. permissible : no exceedance of the BIS permissible limit (or acceptable where no relaxation exists)
 *   3. adjusted    : permissible, excluding data-driven systemic parameters (>90% exceedance share)
 */
const fs = require("fs");
const path = require("path");
const config = require("./config");
const { assess } = require("./safety");
const { computeMatrix } = require("./matrix");

const PARAMS = [
  "pH",
  "Hardness_mgL",
  "TDS_mgL",
  "Chloramines_mgL",
  "Sulfate_mgL",
  "Conductivity_uScm",
  "Organic_Carbon_mgL",
  "Trihalomethanes_ugL",
  "Turbidity_NTU",
];

const VIEW_DEFINITIONS = {
  strict: "Valid = no exceedance of the BIS acceptable limit on any evaluated parameter.",
  permissible: "Valid = no exceedance of the BIS permissible limit (or acceptable limit where no relaxation exists) on any evaluated parameter.",
  adjusted: "Valid = no exceedance of the BIS permissible limit, excluding systemic parameters exceeding permissible limits in >90% of scored rows.",
};

/**
 * Find the parameter with the largest |z-score| relative to reference stats.
 */
function findTopDrivingParameter(measurements, featureStats = {}, ignoreSet = new Set()) {
  let topParam = null;
  let maxZ = -1;

  for (const param of PARAMS) {
    if (ignoreSet.has(param)) continue;
    const v = measurements[param];
    if (v === null || v === undefined || !Number.isFinite(Number(v))) continue;
    const num = Number(v);
    const st = featureStats[param];
    let z = 0;
    if (st && Number.isFinite(st.mean) && Number.isFinite(st.std) && st.std > 0) {
      z = Math.abs((num - st.mean) / st.std);
    } else {
      z = Math.abs(num);
    }
    if (z > maxZ) {
      maxZ = z;
      topParam = param;
    }
  }

  return { parameter: topParam, z_score: maxZ >= 0 ? Number(maxZ.toFixed(2)) : null };
}

/**
 * Detect systemic parameters from the scored rows using services/safety.js permissible checks.
 * A parameter is systemic if it exceeds its permissible (or acceptable if no permissible) limit
 * in more than `thresholdShare` (default 0.9 from config/standards.json) of evaluated rows.
 */
function detectSystemicParameters(
  rows = [],
  profileName = config.standards.default_profile,
  thresholdShare = config.standards.false_alarm?.systemic_exceedance_share ?? 0.9
) {
  if (!rows.length) return { systemicParams: [], exceedanceShares: {} };
  const profile = config.standards.profiles[profileName];
  if (!profile || !profile.parameters) return { systemicParams: [], exceedanceShares: {} };

  const exceedCounts = {};
  const observedCounts = {};

  for (const row of rows) {
    const meas = row.measurements || {};
    for (const [param, spec] of Object.entries(profile.parameters)) {
      if (spec.applicable === false || !spec.acceptable) continue;
      const v = meas[param];
      if (v === undefined || v === null || !Number.isFinite(Number(v))) continue;
      observedCounts[param] = (observedCounts[param] || 0) + 1;
      const lim = spec.permissible || spec.acceptable;
      const over = (lim.max !== undefined && Number(v) > lim.max) || (lim.min !== undefined && Number(v) < lim.min);
      if (over) {
        exceedCounts[param] = (exceedCounts[param] || 0) + 1;
      }
    }
  }

  const systemicParams = [];
  const exceedanceShares = {};
  for (const param of Object.keys(observedCounts)) {
    const share = exceedCounts[param] ? exceedCounts[param] / rows.length : 0;
    exceedanceShares[param] = Number(share.toFixed(4));
    if (share > thresholdShare) {
      systemicParams.push(param);
    }
  }

  return { systemicParams, exceedanceShares };
}

function createEmptyViewAccumulator() {
  return {
    safety_breakdown: {
      CONFIRMED_VIOLATION: 0,
      POTENTIAL_QUALITY_CONCERN: 0,
      ANOMALOUS: 0,
      NORMAL: 0,
    },
    matrix_counts: {
      "Normal + Good": 0,
      "Anomaly + Good": 0,
      "Normal + Poor": 0,
      "Anomaly + Poor": 0,
    },
    anomaly_flagged_total: 0,
    unusual_but_valid_count: 0,
    anomaly_with_violation_count: 0,
    driving_parameter_counts: {},
    examples: [],
  };
}

function pickTopParameter(counts) {
  let top = null;
  let best = 0;
  for (const [p, c] of Object.entries(counts)) {
    if (c > best) {
      best = c;
      top = p;
    }
  }
  return top;
}

/**
 * Summarize false alarms ("unusual but valid") vs BIS exceedances across all three views
 * (`strict`, `permissible`, `adjusted`) in a single pass.
 */
function summarizeFalseAlarms(
  rows = [],
  featureStats = {},
  profileName = config.standards.default_profile,
  { maxExamples = 10, systemicParams: explicitSystemicParams = null } = {}
) {
  const thresholdShare = config.standards.false_alarm?.systemic_exceedance_share ?? 0.9;
  const detected = detectSystemicParameters(rows, profileName, thresholdShare);
  const systemicParams = Array.isArray(explicitSystemicParams) ? explicitSystemicParams : detected.systemicParams;
  const systemicSet = new Set(systemicParams);

  const acc = {
    strict: createEmptyViewAccumulator(),
    permissible: createEmptyViewAccumulator(),
    adjusted: createEmptyViewAccumulator(),
  };
  const agreementCounts = {};
  let predictedPotableCount = 0;

  for (const row of rows) {
    const measurements = row.measurements || {};
    const isAnomaly = Boolean(row.is_anomaly);
    const predictedLabel = row.predicted_label || (row.potability_ground_truth === 1 ? "potable" : "not_potable");
    if (predictedLabel === "potable") predictedPotableCount += 1;
    const method = row.measurement_method || "field_sensor";

    const anomalyObj = {
      is_anomaly: isAnomaly,
      severity: row.anomaly_severity || (isAnomaly ? "low" : "none"),
      agreement: row.anomaly_agreement || (isAnomaly ? "flagged" : "neither"),
    };

    const matrix = computeMatrix({
      classification: { predicted_label: predictedLabel },
      anomaly: { is_anomaly: isAnomaly },
    });

    if (isAnomaly) {
      const agr = row.anomaly_agreement || "flagged";
      agreementCounts[agr] = (agreementCounts[agr] || 0) + 1;
    }

    const viewConfigs = [
      ["strict", "acceptable", []],
      ["permissible", "permissible", []],
      ["adjusted", "permissible", systemicParams],
    ];

    for (const [viewKey, tier, ignoreList] of viewConfigs) {
      const viewAcc = acc[viewKey];
      const safety = assess({
        values: measurements,
        imputed: [],
        anomaly: anomalyObj,
        profileName,
        method,
        tier,
        ignoreParameters: ignoreList,
      });

      if (viewAcc.safety_breakdown[safety.status] !== undefined) {
        viewAcc.safety_breakdown[safety.status] += 1;
      }
      if (viewAcc.matrix_counts[matrix.matrix_cell] !== undefined) {
        viewAcc.matrix_counts[matrix.matrix_cell] += 1;
      }

      if (isAnomaly) {
        viewAcc.anomaly_flagged_total += 1;
        const hasExceedance = safety.violations.length > 0 || safety.potential_concerns.length > 0;
        if (!hasExceedance) {
          viewAcc.unusual_but_valid_count += 1;
          const driver = findTopDrivingParameter(
            measurements,
            featureStats,
            viewKey === "adjusted" ? systemicSet : new Set()
          );
          if (driver.parameter) {
            viewAcc.driving_parameter_counts[driver.parameter] =
              (viewAcc.driving_parameter_counts[driver.parameter] || 0) + 1;
          }
          if (viewAcc.examples.length < maxExamples) {
            viewAcc.examples.push({
              sample_code: row.sample_code || row.sample_id || null,
              district_name: row.district_name || row.district || null,
              water_source: row.water_source || null,
              safety_status: safety.status,
              predicted_label: predictedLabel,
              driving_parameter: driver.parameter,
              max_z_score: driver.z_score,
              exceeded_parameters: [],
              measurements,
            });
          }
        } else {
          viewAcc.anomaly_with_violation_count += 1;
        }
      }
    }
  }

  const finalizeView = (viewAcc) => ({
    ...viewAcc,
    top_driving_parameter: pickTopParameter(viewAcc.driving_parameter_counts),
  });

  const views = {
    strict: finalizeView(acc.strict),
    permissible: finalizeView(acc.permissible),
    adjusted: finalizeView(acc.adjusted),
  };

  const headline = views.adjusted;
  const classifierPotableShare = rows.length > 0 ? Number((predictedPotableCount / rows.length).toFixed(4)) : 0;

  return {
    total_evaluated: rows.length,
    headline_view: "adjusted",
    definitions: VIEW_DEFINITIONS,
    views,
    strict: views.strict,
    permissible: views.permissible,
    adjusted: views.adjusted,
    systemic_exceedance_parameters: systemicParams,
    systemic_exceedance_shares: detected.exceedanceShares,
    systemic_exceedance_share_threshold: thresholdShare,
    confirmed_violation_note:
      "Dataset rows use measurement_method='field_sensor' (not 'laboratory_accredited'), so CONFIRMED_VIOLATION is 0 by design; exceedances are classified as POTENTIAL_QUALITY_CONCERN.",
    classifier_potable_share: classifierPotableShare,
    // Legacy top-level keys mapped to headline (adjusted) view
    anomaly_flagged_total: headline.anomaly_flagged_total,
    unusual_but_valid_count: headline.unusual_but_valid_count,
    anomaly_with_bis_violation_count: headline.anomaly_with_violation_count,
    top_driving_parameter: headline.top_driving_parameter,
    driving_parameter_counts: headline.driving_parameter_counts,
    agreement_counts: agreementCounts,
    safety_breakdown: headline.safety_breakdown,
    matrix_counts: headline.matrix_counts,
    examples: headline.examples,
  };
}

let cachedFullSummary = null;

function parseDatasetScoresCsv(csvText) {
  const lines = csvText.trim().split(/\r?\n/);
  if (lines.length < 2) return [];
  const headers = lines[0].split(",");
  const rows = [];

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    const cols = line.split(",");
    const rec = {};
    for (let c = 0; c < headers.length; c++) {
      rec[headers[c]] = cols[c];
    }
    const measurements = {};
    for (const p of PARAMS) {
      const raw = rec[p];
      if (raw !== undefined && raw !== "" && Number.isFinite(Number(raw))) {
        measurements[p] = Number(raw);
      }
    }
    rows.push({
      sample_code: rec.sample_id || `ROW_${i}`,
      district_name: rec.district || null,
      water_source: rec.water_source || null,
      measurements,
      predicted_label: rec.predicted_label || "not_potable",
      is_anomaly: rec.is_anomaly === "1" || rec.is_anomaly === "true",
      anomaly_agreement: rec.anomaly_agreement || "neither",
      measurement_method: "field_sensor",
    });
  }
  return rows;
}

function getCachedFullDatasetFalseAlarms({
  csvPath = path.resolve(__dirname, "../ml/artifacts/dataset_scores.csv"),
  metadataPath = path.resolve(__dirname, "../ml/artifacts/metadata.json"),
  forceRefresh = false,
} = {}) {
  if (cachedFullSummary && !forceRefresh) return cachedFullSummary;
  if (!fs.existsSync(csvPath)) return null;

  const csvText = fs.readFileSync(csvPath, "utf8");
  const rows = parseDatasetScoresCsv(csvText);

  const featureStats = {};
  for (const p of PARAMS) {
    let sum = 0;
    let sumSq = 0;
    let n = 0;
    for (const r of rows) {
      const v = r.measurements[p];
      if (v !== undefined && Number.isFinite(v)) {
        sum += v;
        sumSq += v * v;
        n += 1;
      }
    }
    if (n > 1) {
      const mean = sum / n;
      const variance = Math.max(0, sumSq / n - mean * mean);
      featureStats[p] = { mean, std: Math.sqrt(variance) || 1 };
    }
  }

  let metadataSystemicParams = [];
  let totalDatasetRows = rows.length;
  let datasetPotableShare = null;
  if (fs.existsSync(metadataPath)) {
    try {
      const meta = JSON.parse(fs.readFileSync(metadataPath, "utf8"));
      metadataSystemicParams =
        meta?.metrics?.anomaly_detection?.false_positive_analysis?.["parameters_exceeding_in_>90pct_of_samples"] || [];
      totalDatasetRows = meta?.dataset?.rows || rows.length;
      datasetPotableShare = meta?.dataset?.target_balance?.potable_share ?? null;
    } catch {
      metadataSystemicParams = [];
    }
  }

  const summary = summarizeFalseAlarms(rows, featureStats, config.standards.default_profile, {
    maxExamples: 10,
  });

  cachedFullSummary = {
    ...summary,
    scored_samples: summary.total_evaluated,
    total_dataset_rows: totalDatasetRows,
    dataset_potable_share: datasetPotableShare,
    metadata_systemic_parameters: metadataSystemicParams,
    source: "ml/artifacts/dataset_scores.csv",
  };
  return cachedFullSummary;
}

module.exports = {
  summarizeFalseAlarms,
  findTopDrivingParameter,
  detectSystemicParameters,
  parseDatasetScoresCsv,
  getCachedFullDatasetFalseAlarms,
  VIEW_DEFINITIONS,
};
