/**
 * Restoration Engine: pure, unit-testable functions for directional tracking,
 * per-parameter tolerance classification, alert confirmation, severity grading,
 * and restoration_status computation.
 *
 * All limits and tolerances are read from config/standards.json (via services/config).
 * Generic investigation prompts are read from config/restoration_playbook.json.
 *
 * Note on Trihalomethanes_ugL, Conductivity_uScm, and Organic_Carbon_mgL:
 * In BIS IS 10500:2012, these parameters have no acceptable/permissible range
 * (Trihalomethanes_ugL is screening-only at 60 ug/L; Conductivity and Organic Carbon have no limit).
 * Directional restoration tracking skips them and evaluates the 6 parameters with defined limits.
 */
const fs = require("fs");
const path = require("path");
const config = require("./config");

const playbookPath = path.resolve(__dirname, "../config/restoration_playbook.json");
const playbook = JSON.parse(fs.readFileSync(playbookPath, "utf8"));

const PARAMS = [
  "pH",
  "Hardness_mgL",
  "TDS_mgL",
  "Chloramines_mgL",
  "Sulfate_mgL",
  "Conductivity_uScm",
  "Organic_Carbon_mgL",
  "Trihalomethanes_ugL",
  "Turbidity_NTU"
];

const RESTORATION_STATUS_ENUM = [
  "Not Assessed",
  "Improving",
  "Stable",
  "Deteriorating",
  "Target Met"
];

function getStandardRange(param, profileName = config.standards.default_profile) {
  const profile = config.standards.profiles[profileName];
  if (!profile || !profile.parameters || !profile.parameters[param]) {
    return { param, unit: "", acceptable: null, permissible: null, applicable: false };
  }
  const spec = profile.parameters[param];
  if (!spec.acceptable) {
    return {
      param,
      unit: spec.unit || "",
      acceptable: null,
      permissible: null,
      screening: spec.screening || null,
      applicable: false
    };
  }
  const min = spec.acceptable.min !== undefined ? spec.acceptable.min : 0;
  const max = spec.acceptable.max;
  const perMin = spec.permissible ? (spec.permissible.min !== undefined ? spec.permissible.min : 0) : null;
  const perMax = spec.permissible ? spec.permissible.max : null;

  return {
    param,
    unit: spec.unit || "",
    min,
    max,
    acceptable: [min, max],
    permissible: spec.permissible ? [perMin, perMax] : null,
    applicable: true
  };
}

/**
 * Per-parameter noise-floor tolerance from config/standards.json.
 * Reasoning: fixed 0.05 fails for parameters spanning orders of magnitude
 * (e.g., TDS at 500-2000 mg/L vs pH at 6.5-8.5 vs Turbidity at 1-5 NTU).
 */
function getTolerance(param, range) {
  const restCfg = config.standards.restoration || {};
  const tolSpec = restCfg.tolerance && restCfg.tolerance[param];
  if (!tolSpec) return 0.05;
  if (tolSpec.type === "relative_to_acceptable_max" && range && Number.isFinite(range.max)) {
    return Number((range.max * tolSpec.value).toFixed(4));
  }
  return Number(tolSpec.value);
}

/**
 * Distance outside [min, max]: 0 when inside or on boundary, positive outside.
 */
function distanceToTarget(value, { min, max }) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return null;
  const v = Number(value);
  if (v < min) return min - v;
  if (v > max) return v - max;
  return 0;
}

/**
 * Classify change between two readings relative to a target range and per-parameter tolerance.
 * Returns 'improved' | 'worsened' | 'unchanged'.
 */
function classifyChange(prev, cur, range, tolerance) {
  if (prev === null || prev === undefined || cur === null || cur === undefined) return "unchanged";
  if (!range || range.min === undefined || range.max === undefined) return "unchanged";

  const prevDist = distanceToTarget(prev, range);
  const curDist = distanceToTarget(cur, range);
  if (prevDist === null || curDist === null) return "unchanged";

  const tol = Number.isFinite(tolerance) ? tolerance : 0;
  const delta = curDist - prevDist;

  if (delta < -tol) return "improved";
  if (delta > tol && curDist > 0) return "worsened";
  return "unchanged";
}

/**
 * Grade alert severity ('Low' | 'Medium' | 'High') by exceedance ratio beyond the enforceable limit
 * (permissible max if defined, else acceptable limit/width) and consecutive-reading confirmation.
 *
 * Thresholds (from config/standards.json -> restoration.severity_thresholds):
 *   ratio >= 0.50 -> High
 *   ratio >= 0.15 -> Medium
 *   ratio <  0.15 -> Low
 *   Confirmed consecutive worsenings escalate severity by 1 tier (Low -> Medium, Medium -> High).
 */
function gradeAlertSeverity({ curValue, range, isConsecutiveConfirmed = false }) {
  const restCfg = config.standards.restoration || {};
  const thresholds = restCfg.severity_thresholds || { high_ratio: 0.5, medium_ratio: 0.15 };

  let ratio = 0;
  if (range.permissible) {
    const [pMin, pMax] = range.permissible;
    const excess = distanceToTarget(curValue, { min: pMin, max: pMax }) || 0;
    const denom = pMax > 0 ? pMax : Math.max(1, pMax - pMin);
    ratio = excess / denom;
  } else {
    const excess = distanceToTarget(curValue, { min: range.min, max: range.max }) || 0;
    const denom = range.min > 0 ? (range.max - range.min) : Math.max(1, range.max);
    ratio = excess / denom;
  }

  let tier = 0; // 0=Low, 1=Medium, 2=High
  if (ratio >= thresholds.high_ratio) tier = 2;
  else if (ratio >= thresholds.medium_ratio) tier = 1;

  if (isConsecutiveConfirmed && tier < 2) {
    tier += 1;
  }

  return tier === 2 ? "High" : tier === 1 ? "Medium" : "Low";
}

function sortMeasurementsChronologically(measurements = []) {
  return [...measurements].sort((a, b) => {
    const da = new Date(a.measurement_date).getTime();
    const db = new Date(b.measurement_date).getTime();
    if (da !== db) return da - db;
    return (a.sequence_order || a.id || 0) - (b.sequence_order || b.id || 0);
  });
}

/**
 * Evaluate deterioration alerts for a newly recorded milestone.
 * Confirmation rule (configurable in config/standards.json):
 *   Raise alert only if:
 *     (a) parameter worsened beyond tolerance on `confirm_consecutive_worsenings` (default 2) consecutive steps, OR
 *     (b) parameter is out of range AND worsened beyond `single_reading_spike_multiplier` (default 2x) tolerance in one step.
 */
function evaluateDeteriorationAlerts({
  project,
  cleanedMeasurements,
  baseline,
  priorMeasurements = [],
  measurementDate,
  profileName = config.standards.default_profile
}) {
  const restCfg = config.standards.restoration || {};
  const spikeMult = restCfg.single_reading_spike_multiplier ?? 2;
  const baseObj = typeof baseline === "string" ? JSON.parse(baseline) : (baseline || {});
  const sortedPrior = sortMeasurementsChronologically(priorMeasurements);

  // Full chronological series prior to the new reading: [baseline (if not already first), ...sortedPrior]
  const prev1 = sortedPrior.length >= 1 ? sortedPrior[sortedPrior.length - 1] : baseObj;
  const prev2 = sortedPrior.length >= 2 ? sortedPrior[sortedPrior.length - 2] : (sortedPrior.length === 1 ? baseObj : null);

  const alerts = [];

  for (const param of PARAMS) {
    const std = getStandardRange(param, profileName);
    if (!std.applicable) continue;

    const curVal = cleanedMeasurements[param] !== undefined && cleanedMeasurements[param] !== null
      ? Number(cleanedMeasurements[param])
      : null;
    const prev1Val = prev1 && prev1[param] !== undefined && prev1[param] !== null
      ? Number(prev1[param])
      : null;

    // Only evaluate parameters present in BOTH current and immediate previous reading
    if (curVal === null || prev1Val === null) continue;

    const tol = getTolerance(param, std);
    const step1 = classifyChange(prev1Val, curVal, std, tol);
    if (step1 !== "worsened") continue;

    const prev1Dist = distanceToTarget(prev1Val, std);
    const curDist = distanceToTarget(curVal, std);
    const delta = curDist - prev1Dist;

    const prev2Val = prev2 && prev2[param] !== undefined && prev2[param] !== null
      ? Number(prev2[param])
      : null;
    const isConsecutiveConfirmed = prev2Val !== null && classifyChange(prev2Val, prev1Val, std, tol) === "worsened";
    const isSingleSpikeConfirmed = curDist > 0 && delta > spikeMult * tol;

    if (!isConsecutiveConfirmed && !isSingleSpikeConfirmed) {
      continue;
    }

    const severity = gradeAlertSeverity({ curValue: curVal, range: std, isConsecutiveConfirmed });
    const pb = playbook.parameters[param] || playbook.default;
    const nextMeas = Array.from(new Set([param, ...(pb.next_measurements || ["pH", "Turbidity_NTU"])]));

    const recommendation = isConsecutiveConfirmed
      ? `Engineering Alert: ${param} has worsened across two consecutive readings under ${project.treatment_approach}, showing diminishing efficacy. Schedule equipment inspection and jar testing with a certified engineer before modifying chemical procedures.`
      : `Engineering Alert: ${param} showed a sharp single-reading deterioration beyond 2x tolerance (${curVal} ${std.unit}). Verify sensor calibration and evaluate treatment options with a certified engineer.`;

    alerts.push({
      project_id: project.id,
      sample_code: `${project.project_code}-${measurementDate}`,
      alert_type: "PARAMETER_DETERIORATION",
      severity,
      parameter_name: param,
      previous_value: prev1Val,
      current_value: curVal,
      target_limit: `${std.min} - ${std.max} ${std.unit}`.trim(),
      message: `${param} deteriorated from ${prev1Val} to ${curVal} ${std.unit}, moving farther away from acceptable compliance target.`,
      possible_causes: pb.possible_causes,
      recommendation,
      alternative_options: pb.options_to_evaluate,
      next_measurements: nextMeas,
      confirmation_basis: isConsecutiveConfirmed ? "consecutive_readings" : "single_reading_spike"
    });
  }

  return alerts;
}

/**
 * Compute restoration_status ('Not Assessed' | 'Improving' | 'Stable' | 'Deteriorating' | 'Target Met')
 * from baseline measurements and chronological milestone measurements.
 */
function computeRestorationStatus(baseline, measurements, profileName = config.standards.default_profile) {
  if (!measurements || measurements.length === 0) {
    return "Not Assessed";
  }

  const baseObj = typeof baseline === "string" ? JSON.parse(baseline) : (baseline || {});
  const sorted = sortMeasurementsChronologically(measurements);
  const latest = sorted[sorted.length - 1];
  const prev = sorted.length >= 2 ? sorted[sorted.length - 2] : baseObj;

  let evaluated = 0;
  let withinTarget = 0;
  let improving = 0;
  let deteriorating = 0;

  for (const param of PARAMS) {
    const std = getStandardRange(param, profileName);
    if (!std.applicable) continue;

    const lVal = latest[param] !== undefined && latest[param] !== null ? Number(latest[param]) : null;
    if (lVal === null) continue;

    evaluated++;
    const lDist = distanceToTarget(lVal, std);
    if (lDist === 0) withinTarget++;

    const pVal = prev && prev[param] !== undefined && prev[param] !== null ? Number(prev[param]) : null;
    const bVal = baseObj[param] !== undefined && baseObj[param] !== null ? Number(baseObj[param]) : null;
    const refVal = pVal !== null ? pVal : bVal;

    if (refVal !== null) {
      const tol = getTolerance(param, std);
      const chg = classifyChange(refVal, lVal, std, tol);
      if (chg === "improved" || (lDist === 0 && bVal !== null && distanceToTarget(bVal, std) > 0)) {
        improving++;
      } else if (chg === "worsened") {
        deteriorating++;
      }
    }
  }

  if (evaluated === 0) return "Not Assessed";
  if (withinTarget === evaluated) return "Target Met";
  if (deteriorating > 0 && (deteriorating >= improving || improving === 0)) return "Deteriorating";
  if (improving > 0) return "Improving";
  return "Stable";
}

/**
 * Compute parameter-wise directional tracking across all 9 parameters for a restoration project.
 */
function computeParameterTracking(project, measurements, profileName = config.standards.default_profile) {
  if (!project) {
    return {
      parameters: {},
      assessment: { outcome: "Insufficient data", summary: "Project details unavailable." }
    };
  }

  const baseline = typeof project.baseline_measurements === "string"
    ? JSON.parse(project.baseline_measurements)
    : (project.baseline_measurements || {});

  if (!measurements || measurements.length < 3) {
    const paramsMap = {};
    for (const param of PARAMS) {
      const std = getStandardRange(param, profileName);
      const bVal = (baseline[param] !== undefined && baseline[param] !== null) ? Number(baseline[param]) : null;
      const latestMeas = (measurements && measurements.length) ? measurements[measurements.length - 1] : null;
      const lVal = (latestMeas && latestMeas[param] !== undefined && latestMeas[param] !== null) ? Number(latestMeas[param]) : null;
      const targetRangeStr = std.applicable ? `${std.min} - ${std.max} ${std.unit}`.trim() : "Standard range not established";

      paramsMap[param] = {
        parameter: param,
        unit: std.unit || "",
        baseline_value: bVal,
        previous_value: null,
        latest_value: lVal,
        target_range: targetRangeStr,
        percentage_change_vs_baseline: null,
        status: "Insufficient data",
        trajectory_vs_baseline: "Insufficient data",
        trajectory_vs_previous: "Insufficient data",
        is_within_target: (lVal !== null && std.applicable) ? (lVal >= std.min && lVal <= std.max) : null,
        distance_to_target: null
      };
    }

    return {
      parameters: paramsMap,
      assessment: {
        outcome: "Insufficient data",
        summary: `Insufficient measurements recorded (${measurements ? measurements.length : 0} of 3 required milestones). Minimum 3 chronological audits required before evaluating restoration effectiveness.`,
        total_parameters_evaluated: PARAMS.length,
        within_target_count: 0,
        outside_target_count: 0,
        improving_count: 0,
        deteriorating_count: 0,
        fluctuating_count: 0
      }
    };
  }

  const sorted = sortMeasurementsChronologically(measurements);
  const latest = sorted[sorted.length - 1];
  const previous = sorted[sorted.length - 2];

  const resultParams = {};
  let improvingCount = 0;
  let deterioratingCount = 0;
  let fluctuatingCount = 0;
  let withinTargetCount = 0;
  let outsideTargetCount = 0;
  let evaluatedParamsCount = 0;

  for (const param of PARAMS) {
    const std = getStandardRange(param, profileName);
    const bVal = (baseline[param] !== undefined && baseline[param] !== null) ? Number(baseline[param]) : null;
    const pVal = (previous[param] !== undefined && previous[param] !== null) ? Number(previous[param]) : null;
    const lVal = (latest[param] !== undefined && latest[param] !== null) ? Number(latest[param]) : null;
    const targetRangeStr = std.applicable ? `${std.min} - ${std.max} ${std.unit}`.trim() : "Standard range not established";

    if (lVal === null) {
      resultParams[param] = {
        parameter: param,
        unit: std.unit || "",
        baseline_value: bVal,
        previous_value: pVal,
        latest_value: null,
        target_range: targetRangeStr,
        percentage_change_vs_baseline: null,
        status: "Insufficient data",
        trajectory_vs_baseline: "Not Measured",
        trajectory_vs_previous: "Not Measured",
        is_within_target: null,
        distance_to_target: null
      };
      continue;
    }

    evaluatedParamsCount++;
    const tol = getTolerance(param, std);
    const isWithin = std.applicable ? (lVal >= std.min && lVal <= std.max) : null;
    if (isWithin === true) withinTargetCount++;
    else if (isWithin === false) outsideTargetCount++;

    const bDist = std.applicable ? distanceToTarget(bVal, std) : null;
    const lDist = std.applicable ? distanceToTarget(lVal, std) : null;

    let pctChange = null;
    if (bVal !== null && bVal !== 0) {
      pctChange = Math.round(((lVal - bVal) / bVal) * 100);
    }

    let trajBaseline = "Stable";
    if (!std.applicable) trajBaseline = "Standard Not Established";
    else if (bVal === null) trajBaseline = "Baseline Not Measured";
    else {
      const chg = classifyChange(bVal, lVal, std, tol);
      trajBaseline = chg === "improved" ? "Improving" : chg === "worsened" ? "Deteriorating" : "Stable";
    }

    let trajPrev = "Stable";
    if (!std.applicable) trajPrev = "Standard Not Established";
    else if (pVal === null) trajPrev = "Previous Not Measured";
    else {
      const chg = classifyChange(pVal, lVal, std, tol);
      trajPrev = chg === "improved" ? "Improving" : chg === "worsened" ? "Deteriorating" : "Stable";
    }

    let isFluctuating = false;
    if (std.applicable) {
      const historyDists = sorted
        .map((m) => (m[param] !== undefined && m[param] !== null) ? distanceToTarget(Number(m[param]), std) : null)
        .filter((d) => d !== null);

      if (historyDists.length >= 3) {
        let directionChanges = 0;
        for (let i = 1; i < historyDists.length - 1; i++) {
          const diff1 = historyDists[i] - historyDists[i - 1];
          const diff2 = historyDists[i + 1] - historyDists[i];
          if ((diff1 > tol && diff2 < -tol) || (diff1 < -tol && diff2 > tol)) {
            directionChanges++;
          }
        }
        if (directionChanges >= 1) isFluctuating = true;
      }
    }

    let status = "Stable";
    if (!std.applicable) {
      status = "Standard Not Established";
    } else if (lDist === 0) {
      status = "Within target range";
      if (bDist !== null && bDist > 0) improvingCount++;
    } else if (trajPrev === "Deteriorating") {
      status = "Deteriorating";
      deterioratingCount++;
    } else if (isFluctuating) {
      status = "Fluctuating";
      fluctuatingCount++;
    } else if (trajPrev === "Improving" || trajBaseline === "Improving") {
      status = "Improving";
      improvingCount++;
    }

    resultParams[param] = {
      parameter: param,
      unit: std.unit || "",
      baseline_value: bVal,
      previous_value: pVal,
      latest_value: lVal,
      target_range: targetRangeStr,
      percentage_change_vs_baseline: pctChange,
      status,
      trajectory_vs_baseline: trajBaseline,
      trajectory_vs_previous: trajPrev,
      is_within_target: isWithin,
      distance_to_target: lDist !== null ? Number(lDist.toFixed(2)) : null
    };
  }

  let outcome = "No meaningful improvement";
  let summary = "";

  if (deterioratingCount > 0 && deterioratingCount >= improvingCount) {
    outcome = "Deterioration detected";
    summary = `Alert: Deterioration detected in ${deterioratingCount} parameters moving farther away from compliance targets. Immediate treatment reassessment recommended.`;
  } else if (deterioratingCount > 0) {
    outcome = "Partial improvement with localized deterioration";
    summary = `${improvingCount} parameters improving, but active deterioration detected in ${deterioratingCount} parameter(s) requiring targeted engineering attention.`;
  } else if (improvingCount >= 4 && withinTargetCount >= 6 && deterioratingCount === 0) {
    outcome = "Significant improvement observed";
    summary = `Major water quality recovery confirmed: ${improvingCount} parameters improving toward compliance targets and ${withinTargetCount} of ${evaluatedParamsCount} within acceptable standards.`;
  } else if (improvingCount >= 1) {
    outcome = "Partial improvement observed";
    summary = `Progress observed with ${improvingCount} improving parameters, but ${outsideTargetCount} parameters remain outside permissible limits.`;
  } else {
    outcome = "No meaningful improvement";
    summary = "Parameters remain stable at baseline without significant progress toward regulatory thresholds.";
  }

  return {
    parameters: resultParams,
    assessment: {
      outcome,
      summary,
      total_parameters_evaluated: evaluatedParamsCount,
      within_target_count: withinTargetCount,
      outside_target_count: outsideTargetCount,
      improving_count: improvingCount,
      deteriorating_count: deterioratingCount,
      fluctuating_count: fluctuatingCount
    }
  };
}

/**
 * Pure recomputation after a measurement edit or delete:
 * - Sorts remainingMeasurements chronologically
 * - Recomputes restoration_status and latest current_measurements
 * - Re-evaluates PARAMETER_DETERIORATION alerts across the remaining series
 * - Keeps resolved alerts intact, removes unresolved alerts that no longer apply,
 *   and avoids duplicating alerts that already exist (resolved or unresolved).
 */
function recomputeProjectStateAfterMeasurementChange({
  project,
  remainingMeasurements = [],
  existingAlerts = [],
  profileName = config.standards.default_profile
}) {
  const sorted = sortMeasurementsChronologically(remainingMeasurements);
  const baseObj = typeof project.baseline_measurements === "string"
    ? JSON.parse(project.baseline_measurements)
    : (project.baseline_measurements || {});

  const restorationStatus = computeRestorationStatus(baseObj, sorted, profileName);
  const latestRow = sorted.length ? sorted[sorted.length - 1] : null;
  const currentMeasurements = {};
  for (const p of PARAMS) {
    const val = latestRow && latestRow[p] !== undefined && latestRow[p] !== null
      ? Number(latestRow[p])
      : (baseObj[p] !== undefined && baseObj[p] !== null ? Number(baseObj[p]) : null);
    currentMeasurements[p] = val;
  }

  // Recompute expected deterioration alerts across the chronological series
  const expectedAlerts = [];
  for (let i = 0; i < sorted.length; i++) {
    const cur = sorted[i];
    const prior = sorted.slice(0, i);
    const dateStr = cur.measurement_date instanceof Date
      ? cur.measurement_date.toISOString().split("T")[0]
      : String(cur.measurement_date || "").split("T")[0];
    const stepAlerts = evaluateDeteriorationAlerts({
      project,
      cleanedMeasurements: cur,
      baseline: baseObj,
      priorMeasurements: prior,
      measurementDate: dateStr,
      profileName
    });
    expectedAlerts.push(...stepAlerts);
  }

  const alertKey = (a) => `${a.alert_type || "PARAMETER_DETERIORATION"}|${a.parameter_name}|${a.sample_code}`;
  const expectedKeys = new Set(expectedAlerts.map(alertKey));
  const existingKeys = new Set(existingAlerts.map(alertKey));

  const alertIdsToDelete = existingAlerts
    .filter((a) => !a.is_resolved && a.alert_type === "PARAMETER_DETERIORATION" && !expectedKeys.has(alertKey(a)))
    .map((a) => a.id);

  const alertsToInsert = expectedAlerts.filter((a) => !existingKeys.has(alertKey(a)));

  return {
    restorationStatus,
    currentMeasurements,
    alertIdsToDelete,
    alertsToInsert
  };
}

module.exports = {
  PARAMS,
  RESTORATION_STATUS_ENUM,
  getStandardRange,
  getTolerance,
  distanceToTarget,
  classifyChange,
  gradeAlertSeverity,
  evaluateDeteriorationAlerts,
  computeRestorationStatus,
  computeParameterTracking,
  recomputeProjectStateAfterMeasurementChange
};
