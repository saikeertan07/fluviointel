/** Plain-language observations derived from the actual findings. No treatment or health claims. */
function recommend({ safety, anomaly, imputed, warnings, classification }) {
  const out = [];
  const add = (priority, type, message, parameters = []) => out.push({ priority, type, message, parameters });

  for (const v of safety.violations)
    add("high", "confirmed_violation", `${v.parameter} (${v.value} ${v.unit}) exceeds the limit in ${safety.standard.name}. Repeat the analysis to confirm and inform the responsible water authority per local procedure.`, [v.parameter]);

  for (const c of safety.potential_concerns) {
    if (c.tier === "exceeds_limit")
      add("high", "potential_concern", `${c.parameter} (${c.value} ${c.unit}) is above the limit in ${safety.standard.name} but cannot be treated as confirmed: ${c.not_confirmed_because.join("; ")}. Verify with an accredited laboratory.`, [c.parameter]);
    else if (c.tier === "screening_trigger")
      add("medium", "screening", c.message + " Request laboratory speciation.", [c.parameter]);
    else
      add("medium", "potential_concern", `${c.parameter} (${c.value} ${c.unit}) exceeds the acceptable limit but is within the permissible limit; the standard allows this only when no better source exists. Re-test and consider the source.`, [c.parameter]);
  }

  const dqTds = safety.data_quality.issues.find((i) => i.code === "TDS_CONDUCTIVITY_INCONSISTENT");
  if (dqTds) add("high", "data_quality", `${dqTds.message} Check sensor calibration and units before acting on either value.`, ["TDS_mgL", "Conductivity_uScm"]);

  if (anomaly.is_anomaly) {
    const top = anomaly.contributing_features.filter((f) => Math.abs(f.z_score) >= 2).slice(0, 3);
    const names = top.map((f) => `${f.feature} (${f.direction}, z=${f.z_score})`).join(", ");
    add("medium", "anomaly",
      `Flagged as statistically unusual (${anomaly.severity}; ${anomaly.agreement.replace(/_/g, " ")}).` + (names ? ` Most deviating: ${names}.` : " No single parameter is extreme; the combination is unusual.") +
      " Unusual does not mean unsafe - re-measure and inspect the sensor/sample first.", top.map((f) => f.feature));
  }

  if (imputed.length)
    add("medium", "missing_data", `${imputed.join(", ")} not supplied, so the model filled in typical values and those parameters were not checked against the standard. Measure them for a fuller assessment.`, imputed);

  const oor = warnings.filter((w) => w.code === "OUTSIDE_TRAINING_RANGE").map((w) => w.field);
  if (oor.length) add("medium", "model_reliability", `${oor.join(", ")} lie outside the range the models were trained on; ML outputs for this sample are extrapolations.`, oor);

  if (classification.confidence < 0.6)
    add("low", "model_reliability", `The classifier is uncertain (confidence ${classification.confidence}). Treat its label as weak evidence.`);

  for (const n of safety.not_evaluated.filter((x) => !x.reason.startsWith("Not supplied")))
    if (n.parameter === "Trihalomethanes_ugL") add("low", "coverage", n.reason, [n.parameter]);

  if (safety.lab_verification_recommended)
    add("high", "lab_verification", "Laboratory verification is recommended before relying on this result.");
  add("info", "disclaimer", "This tool screens against a configured standard and statistical patterns. It does not establish that water is safe to drink, and its absence of flags is not a safety clearance.");

  const rank = { high: 0, medium: 1, low: 2, info: 3 };
  return out.sort((a, b) => rank[a.priority] - rank[b.priority]);
}

module.exports = { recommend };
