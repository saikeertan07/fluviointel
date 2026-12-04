/**
 * Safety assessment: rule-based, driven ONLY by config/standards.json.
 * The ML outputs (anomaly flag, classifier label) are never used to declare a sample unsafe.
 *
 * Status ladder (highest applicable wins):
 *   CONFIRMED_VIOLATION        - a verified standard's limit is exceeded AND measurement is valid
 *                                (declared accredited-lab method, parameter observed not imputed, no data-consistency problem,
 *                                 enforceable profile).
 *   POTENTIAL_QUALITY_CONCERN  - a limit is exceeded (or a screening trigger fires) but confirmation conditions are not met.
 *   ANOMALOUS                  - statistically unusual only; no configured limit exceeded.
 *   NORMAL                     - nothing unusual, nothing exceeded. NOT a claim that water is safe.
 */
const config = require("./config");

const exceeds = (lim, v) => lim && ((lim.max !== undefined && v > lim.max) || (lim.min !== undefined && v < lim.min));
const fmtLim = (lim) => [lim.min !== undefined ? `min ${lim.min}` : null, lim.max !== undefined ? `max ${lim.max}` : null].filter(Boolean).join(", ");

function dataQuality(values, method) {
  const cfg = config.standards.measurement_validity;
  const issues = [];
  const unreliable = new Set();
  const r = cfg.tds_to_conductivity_ratio;
  if (values.TDS_mgL !== undefined && values.Conductivity_uScm) {
    const ratio = values.TDS_mgL / values.Conductivity_uScm;
    if (ratio < r.min || ratio > r.max) {
      issues.push({
        code: "TDS_CONDUCTIVITY_INCONSISTENT", ratio: Number(ratio.toFixed(2)), expected_range: [r.min, r.max],
        message: `TDS/conductivity ratio is ${ratio.toFixed(1)} (expected ${r.min}-${r.max}). One of the two readings, or its units, is probably wrong, so TDS-based findings are not treated as confirmable.`,
      });
      unreliable.add("TDS_mgL");
    }
  }
  const labOk = cfg.confirmed_requires_measurement_method.includes(method);
  if (!labOk) {
    issues.push({
      code: "MEASUREMENT_METHOD_NOT_CONFIRMATORY", method,
      message: `Measurement method is '${method}'. A confirmed violation requires one of: ${cfg.confirmed_requires_measurement_method.join(", ")}. Declare context.measurement_method if the data come from such a laboratory.`,
    });
  }
  return { issues, unreliable, labOk };
}

function assess({ values, imputed = [], anomaly = {}, profileName, method, tier = "acceptable", ignoreParameters = [] }) {
  const profile = config.standards.profiles[profileName];
  const dq = dataQuality(values, method);
  const violations = [], concerns = [], notEvaluated = [], withinLimits = [];
  const ignoreSet = ignoreParameters instanceof Set ? ignoreParameters : new Set(ignoreParameters || []);

  for (const [param, spec] of Object.entries(profile.parameters)) {
    if (ignoreSet.has(param)) {
      notEvaluated.push({ parameter: param, reason: "Ignored as systemic parameter in this view." });
      continue;
    }
    if (spec.applicable === false && !spec.screening) {
      notEvaluated.push({ parameter: param, reason: spec.note || "No applicable limit in this standard." });
      continue;
    }
    if (values[param] === undefined) {
      if (spec.acceptable || spec.screening) notEvaluated.push({ parameter: param, reason: imputed.includes(param) ? "Not supplied; cannot be assessed against the standard." : "Not supplied." });
      continue;
    }
    const v = values[param];
    const src = { profile: profileName, url: profile.url, table: spec.table || null };

    if (spec.applicable === false && spec.screening) {
      if (v > spec.screening.max) {
        concerns.push({ parameter: param, value: v, unit: spec.unit, tier: "screening_trigger", limit: { max: spec.screening.max }, source: src,
          message: `${param}=${v} ${spec.unit} is above the screening level ${spec.screening.max}. ${spec.screening.reason}` });
      } else notEvaluated.push({ parameter: param, reason: spec.note });
      continue;
    }

    const acc = spec.acceptable, per = spec.permissible || spec.acceptable;
    const aboveAcc = exceeds(acc, v), aboveLimit = exceeds(per, v);
    if (tier === "permissible" ? !aboveLimit : !aboveAcc) { withinLimits.push(param); continue; }

    const finding = {
      parameter: param, value: v, unit: spec.unit, source: src,
      acceptable_limit: acc, permissible_limit: spec.permissible || null,
      tier: aboveLimit ? "exceeds_limit" : "exceeds_acceptable_limit",
    };
    if (!aboveLimit) {
      finding.message = `${param}=${v} ${spec.unit} is above the acceptable limit (${fmtLim(acc)}) but within the permissible limit (${fmtLim(spec.permissible)}) of ${profile.name}.`;
      concerns.push(finding);
      continue;
    }
    // Limit exceeded - decide confirmed vs potential.
    const blockers = [];
    if (!profile.verified) blockers.push("standards profile is not marked verified");
    if (profile.health_based === false) blockers.push("this profile lists acceptability (non-enforceable) values only");
    if (!dq.labOk) blockers.push(`measurement method '${method}' is not confirmatory`);
    if (dq.unreliable.has(param)) blockers.push("reading is inconsistent with other measurements");
    if (imputed.includes(param)) blockers.push("value was not supplied");
    finding.message = `${param}=${v} ${spec.unit} exceeds the ${spec.permissible ? "permissible" : "(no-relaxation)"} limit (${fmtLim(per)}) of ${profile.name}.`;
    if (blockers.length === 0) violations.push({ ...finding, confirmed: true });
    else concerns.push({ ...finding, confirmed: false, not_confirmed_because: blockers });
  }

  const anomalous = (anomaly?.status === "unreliable_due_to_missing_inputs" || imputed.length > 2) ? false : !!anomaly.is_anomaly;
  let status, reason;
  if (violations.length) {
    status = "CONFIRMED_VIOLATION";
    reason = `Documented limit exceeded (${violations.map((x) => x.parameter).join(", ")}) under ${profile.name}, with a declared confirmatory measurement.`;
  } else if (concerns.length) {
    status = "POTENTIAL_QUALITY_CONCERN";
    const unconfirmed = concerns.filter((c) => c.tier === "exceeds_limit").map((c) => c.parameter);
    reason = `${concerns.map((c) => c.parameter).join(", ")} outside ${profile.name} criteria` +
      (unconfirmed.length ? `; ${unconfirmed.join(", ")} exceed a limit but cannot be confirmed from this input (see not_confirmed_because).` : ".");
  } else if (anomalous) {
    status = "ANOMALOUS";
    reason = "Measurement pattern is statistically unusual compared with the training data. No configured limit was exceeded, so this is NOT evidence that the water is unsafe.";
  } else {
    status = "NORMAL";
    reason = "No unusual statistical pattern and no evaluated parameter exceeded the configured limits. This is not a determination that the water is safe to drink.";
  }

  return {
    status,
    requires_review: status !== "NORMAL" || dq.issues.some((i) => i.code === "TDS_CONDUCTIVITY_INCONSISTENT"),
    lab_verification_recommended: status !== "NORMAL" || dq.issues.length > 0 || imputed.length > 0,
    reason,
    standard: { profile: profileName, name: profile.name, publisher: profile.publisher, url: profile.url, verified: profile.verified, verification_note: profile.verification_note },
    violations,
    potential_concerns: concerns,
    within_limits: withinLimits,
    not_evaluated: notEvaluated,
    statistical_flags: { is_anomaly: anomalous, severity: anomaly.severity, agreement: anomaly.agreement },
    data_quality: { measurement_method: method, issues: dq.issues },
    disclaimer: "Rule-based screening against the configured standard. Not a certification that water is safe or unsafe to drink.",
  };
}

/** Compare the supervised label, the unsupervised flag and the rule-based findings. */
function compareSignals(classification, anomaly, safety) {
  const exceeded = [...safety.violations, ...safety.potential_concerns].map((x) => x.parameter);
  const notes = [];
  const label = classification.predicted_label;
  if (label === "potable" && exceeded.length)
    notes.push(`Classifier predicts the dataset label 'potable' although ${exceeded.join(", ")} fall outside ${safety.standard.profile} criteria. The label is not derived from that standard, so it must not be read as 'safe'.`);
  if (label === "not_potable" && !exceeded.length)
    notes.push("Classifier predicts 'not_potable' but no evaluated parameter exceeds the configured limits; this signal is statistical only.");
  if (anomaly.is_anomaly && !exceeded.length)
    notes.push("Flagged as unusual but meets every evaluated limit: an 'unusual but valid' case (anomaly detection false positive for safety purposes).");
  if (!anomaly.is_anomaly && exceeded.length)
    notes.push("Not statistically unusual, yet outside configured criteria: limit exceedances do not depend on rarity.");
  if (anomaly.is_anomaly && exceeded.length)
    notes.push("Unusual and also outside configured criteria; the rule-based finding, not the anomaly flag, determines the safety status.");
  if (!notes.length) notes.push("Classifier, anomaly detector and rule-based check show no conflict.");
  return {
    classifier_label: label, classifier_probability_potable: classification.probability_potable,
    anomaly_flag: anomaly.is_anomaly, standard_status: safety.status,
    agreement: { classifier_vs_standard: (label === "potable") === (exceeded.length === 0) ? "consistent" : "inconsistent",
                 anomaly_vs_standard: anomaly.is_anomaly === (exceeded.length > 0) ? "consistent" : "inconsistent" },
    notes,
  };
}

module.exports = { assess, compareSignals };
