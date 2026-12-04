const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { assess } = require("../services/safety");

const BASE_VALID_VALUES = {
  pH: 7.2,
  Hardness_mgL: 150,
  TDS_mgL: 300,
  Chloramines_mgL: 2.0,
  Sulfate_mgL: 150,
  Conductivity_uScm: 500, // TDS/Conductivity = 0.6 (within 0.4-1.0)
  Organic_Carbon_mgL: 5.0,
  Trihalomethanes_ugL: 30,
  Turbidity_NTU: 0.8,
};

describe("services/safety.js", () => {
  it("returns NORMAL when all evaluated parameters are within limits and no anomaly", () => {
    const res = assess({
      values: BASE_VALID_VALUES,
      imputed: [],
      anomaly: { is_anomaly: false, severity: "none", agreement: "neither" },
      profileName: "BIS_IS_10500_2012",
      method: "laboratory_accredited",
    });
    assert.equal(res.status, "NORMAL");
    assert.equal(res.violations.length, 0);
    assert.equal(res.potential_concerns.length, 0);
  });

  it("returns ANOMALOUS when no limits are exceeded but anomaly flag is true", () => {
    const res = assess({
      values: BASE_VALID_VALUES,
      imputed: [],
      anomaly: { is_anomaly: true, severity: "moderate", agreement: "isolation_forest_only" },
      profileName: "BIS_IS_10500_2012",
      method: "laboratory_accredited",
    });
    assert.equal(res.status, "ANOMALOUS");
    assert.equal(res.statistical_flags.is_anomaly, true);
  });

  it("does NOT return ANOMALOUS when anomaly is unreliable_due_to_missing_inputs", () => {
    const res = assess({
      values: BASE_VALID_VALUES,
      imputed: ["pH", "Hardness_mgL", "Sulfate_mgL"],
      anomaly: { status: "unreliable_due_to_missing_inputs", is_anomaly: true, severity: "high", agreement: "unreliable_due_to_missing_inputs" },
      profileName: "BIS_IS_10500_2012",
      method: "laboratory_accredited",
    });
    assert.equal(res.status, "NORMAL");
    assert.equal(res.statistical_flags.is_anomaly, false);
  });

  it("returns CONFIRMED_VIOLATION when permissible limit is exceeded with accredited_lab and valid data", () => {
    const res = assess({
      values: { ...BASE_VALID_VALUES, Turbidity_NTU: 8.5 },
      imputed: [],
      anomaly: { is_anomaly: false, severity: "none", agreement: "neither" },
      profileName: "BIS_IS_10500_2012",
      method: "laboratory_accredited",
    });
    assert.equal(res.status, "CONFIRMED_VIOLATION");
    assert.equal(res.violations.length, 1);
    assert.equal(res.violations[0].parameter, "Turbidity_NTU");
    assert.equal(res.violations[0].confirmed, true);
  });

  it("downgrades to POTENTIAL_QUALITY_CONCERN when measurement method is non-confirmatory", () => {
    const res = assess({
      values: { ...BASE_VALID_VALUES, Turbidity_NTU: 8.5 },
      imputed: [],
      anomaly: { is_anomaly: false, severity: "none", agreement: "neither" },
      profileName: "BIS_IS_10500_2012",
      method: "field_kit",
    });
    assert.equal(res.status, "POTENTIAL_QUALITY_CONCERN");
    assert.equal(res.violations.length, 0);
    assert.equal(res.potential_concerns.length, 1);
    assert.ok(res.potential_concerns[0].not_confirmed_because.some((b) => b.includes("not confirmatory")));
  });

  it("downgrades TDS violation to POTENTIAL_QUALITY_CONCERN when TDS/Conductivity ratio is inconsistent", () => {
    const res = assess({
      values: { ...BASE_VALID_VALUES, TDS_mgL: 5000, Conductivity_uScm: 100 }, // ratio = 50
      imputed: [],
      anomaly: { is_anomaly: false, severity: "none", agreement: "neither" },
      profileName: "BIS_IS_10500_2012",
      method: "laboratory_accredited",
    });
    assert.equal(res.status, "POTENTIAL_QUALITY_CONCERN");
    assert.equal(res.violations.length, 0);
    assert.ok(res.data_quality.issues.some((i) => i.code === "TDS_CONDUCTIVITY_INCONSISTENT"));
    assert.ok(res.potential_concerns[0].not_confirmed_because.some((b) => b.includes("inconsistent")));
  });

  it("blocks confirmation when the violating parameter is in imputed list", () => {
    const res = assess({
      values: { ...BASE_VALID_VALUES, Turbidity_NTU: 8.5 },
      imputed: ["Turbidity_NTU"],
      anomaly: { is_anomaly: false, severity: "none", agreement: "neither" },
      profileName: "BIS_IS_10500_2012",
      method: "laboratory_accredited",
    });
    assert.equal(res.status, "POTENTIAL_QUALITY_CONCERN");
    assert.equal(res.violations.length, 0);
    assert.ok(res.potential_concerns[0].not_confirmed_because.some((b) => b.includes("not supplied")));
  });

  it("triggers POTENTIAL_QUALITY_CONCERN for screening-only Trihalomethanes_ugL > 60", () => {
    const res = assess({
      values: { ...BASE_VALID_VALUES, Trihalomethanes_ugL: 75 },
      imputed: [],
      anomaly: { is_anomaly: false, severity: "none", agreement: "neither" },
      profileName: "BIS_IS_10500_2012",
      method: "laboratory_accredited",
    });
    assert.equal(res.status, "POTENTIAL_QUALITY_CONCERN");
    assert.equal(res.potential_concerns[0].parameter, "Trihalomethanes_ugL");
    assert.equal(res.potential_concerns[0].tier, "screening_trigger");
  });
});
