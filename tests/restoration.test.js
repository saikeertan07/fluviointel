const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const {
  getStandardRange,
  getTolerance,
  distanceToTarget,
  classifyChange,
  gradeAlertSeverity,
  evaluateDeteriorationAlerts,
  computeRestorationStatus,
  recomputeProjectStateAfterMeasurementChange,
} = require("../services/restoration");

describe("services/restoration.js", () => {
  it("distanceToTarget returns 0 inside [min, max] and positive distance outside", () => {
    assert.equal(distanceToTarget(7.2, { min: 6.5, max: 8.5 }), 0);
    assert.equal(distanceToTarget(6.5, { min: 6.5, max: 8.5 }), 0);
    assert.ok(Math.abs(distanceToTarget(9.2, { min: 6.5, max: 8.5 }) - 0.7) < 1e-9);
    assert.ok(Math.abs(distanceToTarget(5.9, { min: 6.5, max: 8.5 }) - 0.6) < 1e-9);
    assert.equal(distanceToTarget(null, { min: 6.5, max: 8.5 }), null);
  });

  it("classifyChange handles pH 9.2 -> 7.4 improvement and turbidity 3.2 -> 7.8 worsening", () => {
    const phRange = getStandardRange("pH");
    const phTol = getTolerance("pH", phRange);
    assert.equal(classifyChange(9.2, 7.4, phRange, phTol), "improved");
    assert.equal(classifyChange(7.2, 7.25, phRange, phTol), "unchanged");

    const turbRange = getStandardRange("Turbidity_NTU");
    const turbTol = getTolerance("Turbidity_NTU", turbRange);
    assert.equal(classifyChange(3.2, 7.8, turbRange, turbTol), "worsened");
    assert.equal(classifyChange(3.2, 3.25, turbRange, turbTol), "unchanged");
  });

  it("requires 2 consecutive worsenings OR >2x tolerance spike to raise an alert", () => {
    const project = { id: 1, project_code: "REST-TEST", treatment_approach: "Alum Coagulation" };
    const baseline = { pH: 7.2, Turbidity_NTU: 1.0, TDS_mgL: 400 };

    // Small single worsening within 2x tolerance (0.1 < tol*2 = 0.2): NO alert
    const smallWorse = evaluateDeteriorationAlerts({
      project,
      cleanedMeasurements: { Turbidity_NTU: 1.15 },
      baseline,
      priorMeasurements: [],
      measurementDate: "2026-01-10",
    });
    assert.equal(smallWorse.length, 0);

    // Second consecutive worsening (1.15 -> 1.30): raises alert with consecutive confirmation
    const secondWorse = evaluateDeteriorationAlerts({
      project,
      cleanedMeasurements: { Turbidity_NTU: 1.30 },
      baseline,
      priorMeasurements: [{ measurement_date: "2026-01-10", sequence_order: 1, Turbidity_NTU: 1.15 }],
      measurementDate: "2026-01-15",
    });
    assert.equal(secondWorse.length, 1);
    assert.equal(secondWorse[0].parameter_name, "Turbidity_NTU");
    assert.equal(secondWorse[0].confirmation_basis, "consecutive_readings");
    assert.ok(secondWorse[0].recommendation.includes("diminishing efficacy"));

    // Single large spike (> 2x tolerance): raises alert immediately
    const bigSpike = evaluateDeteriorationAlerts({
      project,
      cleanedMeasurements: { Turbidity_NTU: 7.8 },
      baseline,
      priorMeasurements: [],
      measurementDate: "2026-01-10",
    });
    assert.equal(bigSpike.length, 1);
    assert.equal(bigSpike[0].confirmation_basis, "single_reading_spike");
    assert.equal(bigSpike[0].severity, "High"); // 7.8 vs permissible 5.0 -> excess 2.8/5.0 = 0.56 >= 0.50
  });

  it("grades severity Low / Medium / High based on exceedance ratio and confirmation", () => {
    const turbRange = getStandardRange("Turbidity_NTU");
    // Permissible max = 5.0. 5.2 -> ratio 0.04 < 0.15 => Low (or Medium if consecutive)
    assert.equal(gradeAlertSeverity({ curValue: 5.2, range: turbRange, isConsecutiveConfirmed: false }), "Low");
    assert.equal(gradeAlertSeverity({ curValue: 5.2, range: turbRange, isConsecutiveConfirmed: true }), "Medium");
    // 6.0 -> ratio 0.20 >= 0.15 => Medium (or High if consecutive)
    assert.equal(gradeAlertSeverity({ curValue: 6.0, range: turbRange, isConsecutiveConfirmed: false }), "Medium");
    assert.equal(gradeAlertSeverity({ curValue: 6.0, range: turbRange, isConsecutiveConfirmed: true }), "High");
    // 8.0 -> ratio 0.60 >= 0.50 => High
    assert.equal(gradeAlertSeverity({ curValue: 8.0, range: turbRange, isConsecutiveConfirmed: false }), "High");
  });

  it("handles duplicate dates via sequence_order and skips missing parameters (never treats null as 0)", () => {
    const project = { id: 2, project_code: "REST-DUP", treatment_approach: "Filtration" };
    const baseline = { pH: 7.0, Turbidity_NTU: 2.0, TDS_mgL: 400 };
    const prior = [
      { measurement_date: "2026-02-01", sequence_order: 2, Turbidity_NTU: 2.15 },
      { measurement_date: "2026-02-01", sequence_order: 1, Turbidity_NTU: 2.05 },
    ];
    // Missing TDS_mgL (null) should NOT be treated as 0 and should not trigger TDS alerts
    const alerts = evaluateDeteriorationAlerts({
      project,
      cleanedMeasurements: { Turbidity_NTU: 2.30, TDS_mgL: null },
      baseline,
      priorMeasurements: prior,
      measurementDate: "2026-02-01",
    });
    assert.equal(alerts.length, 1);
    assert.equal(alerts[0].parameter_name, "Turbidity_NTU");
    assert.equal(alerts[0].previous_value, 2.15); // picked sequence_order 2, not 1
  });

  it("computes restoration_status across the 5-value enum", () => {
    const baseline = { pH: 9.2, Turbidity_NTU: 6.0, TDS_mgL: 800 };
    assert.equal(computeRestorationStatus(baseline, []), "Not Assessed");
    assert.equal(
      computeRestorationStatus(baseline, [{ measurement_date: "2026-01-05", pH: 7.4, Turbidity_NTU: 0.8, TDS_mgL: 450 }]),
      "Target Met"
    );
    assert.equal(
      computeRestorationStatus(baseline, [{ measurement_date: "2026-01-05", pH: 8.8, Turbidity_NTU: 3.5, TDS_mgL: 650 }]),
      "Improving"
    );
    assert.equal(
      computeRestorationStatus(baseline, [{ measurement_date: "2026-01-05", pH: 9.6, Turbidity_NTU: 8.5, TDS_mgL: 1100 }]),
      "Deteriorating"
    );
  });

  it("recomputeProjectStateAfterMeasurementChange updates status, deletes obsolete unresolved alerts, and preserves resolved alerts", () => {
    const project = {
      id: 10,
      project_code: "REST-REC",
      treatment_approach: "Filtration",
      baseline_measurements: { pH: 7.2, Turbidity_NTU: 2.0, TDS_mgL: 400 },
    };
    const remainingMeasurements = [
      { id: 1, measurement_date: "2026-01-05", sequence_order: 1, pH: 7.2, Turbidity_NTU: 1.5, TDS_mgL: 380 },
      { id: 2, measurement_date: "2026-01-10", sequence_order: 1, pH: 7.1, Turbidity_NTU: 0.9, TDS_mgL: 360 },
    ];
    const existingAlerts = [
      { id: 101, alert_type: "PARAMETER_DETERIORATION", parameter_name: "Turbidity_NTU", sample_code: "REST-REC-2026-01-10", is_resolved: 0 },
      { id: 102, alert_type: "PARAMETER_DETERIORATION", parameter_name: "TDS_mgL", sample_code: "REST-REC-2026-01-05", is_resolved: 1 },
    ];

    const res = recomputeProjectStateAfterMeasurementChange({
      project,
      remainingMeasurements,
      existingAlerts,
    });
    assert.equal(res.restorationStatus, "Target Met");
    assert.equal(res.currentMeasurements.Turbidity_NTU, 0.9);
    assert.deepEqual(res.alertIdsToDelete, [101]); // unresolved obsolete alert removed; resolved 102 preserved
    assert.equal(res.alertsToInsert.length, 0);
  });
});
