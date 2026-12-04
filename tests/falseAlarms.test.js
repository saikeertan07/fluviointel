const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {
  summarizeFalseAlarms,
  findTopDrivingParameter,
  getCachedFullDatasetFalseAlarms,
} = require("../services/falseAlarms");

const REF_STATS = {
  pH: { mean: 7.1, std: 0.5 },
  Hardness_mgL: { mean: 190, std: 30 },
  TDS_mgL: { mean: 350, std: 50 },
  Chloramines_mgL: { mean: 2.0, std: 0.5 },
  Sulfate_mgL: { mean: 150, std: 30 },
  Conductivity_uScm: { mean: 600, std: 80 },
  Organic_Carbon_mgL: { mean: 12, std: 3 },
  Trihalomethanes_ugL: { mean: 35, std: 10 },
  Turbidity_NTU: { mean: 0.8, std: 0.2 },
};

describe("services/falseAlarms.js", () => {
  it("findTopDrivingParameter identifies the parameter with highest |z-score|", () => {
    const res = findTopDrivingParameter(
      { pH: 7.1, Hardness_mgL: 190, Organic_Carbon_mgL: 24.0 },
      REF_STATS
    );
    assert.equal(res.parameter, "Organic_Carbon_mgL");
    assert.equal(res.z_score, 4.0);
  });

  it("separates unusual-but-valid anomalies from anomalies with BIS violations and computes 4-cell matrix counts", () => {
    const rows = [
      {
        sample_code: "SMP-UV-1",
        district_name: "Hyderabad",
        water_source: "Lake",
        predicted_label: "potable",
        is_anomaly: true,
        measurement_method: "laboratory_accredited",
        measurements: {
          pH: 7.1,
          Hardness_mgL: 190,
          TDS_mgL: 350,
          Chloramines_mgL: 2.0,
          Sulfate_mgL: 150,
          Conductivity_uScm: 600,
          Organic_Carbon_mgL: 27.0,
          Trihalomethanes_ugL: 35,
          Turbidity_NTU: 0.8,
        },
      },
      {
        sample_code: "SMP-VIOL-1",
        district_name: "Warangal",
        water_source: "Borewell",
        predicted_label: "not_potable",
        is_anomaly: true,
        measurement_method: "laboratory_accredited",
        measurements: {
          pH: 7.2,
          Hardness_mgL: 190,
          TDS_mgL: 350,
          Chloramines_mgL: 2.0,
          Sulfate_mgL: 150,
          Conductivity_uScm: 600,
          Organic_Carbon_mgL: 12.0,
          Trihalomethanes_ugL: 35,
          Turbidity_NTU: 8.5,
        },
      },
      {
        sample_code: "SMP-NORM-1",
        district_name: "Nizamabad",
        water_source: "Reservoir",
        predicted_label: "potable",
        is_anomaly: false,
        measurement_method: "laboratory_accredited",
        measurements: {
          pH: 7.0,
          Hardness_mgL: 180,
          TDS_mgL: 340,
          Chloramines_mgL: 2.0,
          Sulfate_mgL: 140,
          Conductivity_uScm: 580,
          Organic_Carbon_mgL: 11.0,
          Trihalomethanes_ugL: 30,
          Turbidity_NTU: 0.7,
        },
      },
    ];

    const summary = summarizeFalseAlarms(rows, REF_STATS);
    assert.equal(summary.total_evaluated, 3);
    assert.equal(summary.anomaly_flagged_total, 2);
    assert.equal(summary.unusual_but_valid_count, 1);
    assert.equal(summary.anomaly_with_bis_violation_count, 1);
    assert.equal(summary.top_driving_parameter, "Organic_Carbon_mgL");
    assert.equal(summary.safety_breakdown.ANOMALOUS, 1);
    assert.equal(summary.safety_breakdown.CONFIRMED_VIOLATION, 1);
    assert.equal(summary.safety_breakdown.NORMAL, 1);
    assert.equal(summary.matrix_counts["Anomaly + Good"], 1);
    assert.equal(summary.matrix_counts["Anomaly + Poor"], 1);
    assert.equal(summary.matrix_counts["Normal + Good"], 1);
    assert.equal(summary.examples.length, 1);
    assert.equal(summary.examples[0].sample_code, "SMP-UV-1");
  });

  it("20-row tiered fixture tests strict, permissible, and data-driven adjusted views + legacy top-level keys", () => {
    const clean = {
      pH: 7.1, Hardness_mgL: 180, TDS_mgL: 350, Chloramines_mgL: 2.0,
      Sulfate_mgL: 150, Conductivity_uScm: 600, Organic_Carbon_mgL: 12, Trihalomethanes_ugL: 30, Turbidity_NTU: 0.8,
    };
    // 19 out of 20 rows (95% > 90%) have TDS_mgL = 2500 (> permissible 2000) so TDS_mgL is detected as systemic.
    const rows = [
      // 1. Clean sample (even under strict), Normal + Good
      { sample_code: "R1", predicted_label: "potable", is_anomaly: false, measurement_method: "field_sensor", measurements: { ...clean } },
      // 2. Turbidity-only acceptable exceedance (2.5 NTU: >1.0 acceptable, <=5.0 permissible) + systemic TDS, Normal + Good
      { sample_code: "R2", predicted_label: "potable", is_anomaly: false, measurement_method: "field_sensor", measurements: { ...clean, TDS_mgL: 2500, Turbidity_NTU: 2.5 } },
      // 3. TDS-only permissible exceedance (systemic), Normal + Poor
      { sample_code: "R3", predicted_label: "not_potable", is_anomaly: false, measurement_method: "field_sensor", measurements: { ...clean, TDS_mgL: 2500 } },
      // 4. Anomaly-flagged with NO exceedance under adjusted, but acceptable exceedance (Turbidity 2.5) + systemic TDS under strict/permissible, Anomaly + Good
      { sample_code: "R4", predicted_label: "potable", is_anomaly: true, anomaly_agreement: "robust_z_only", measurement_method: "field_sensor", measurements: { ...clean, TDS_mgL: 2500, Turbidity_NTU: 2.5, Organic_Carbon_mgL: 42 } },
      // 5. Anomaly-flagged with real permissible exceedance of non-systemic parameter (Sulfate 450 > 400), Anomaly + Poor
      { sample_code: "R5", predicted_label: "not_potable", is_anomaly: true, anomaly_agreement: "all_three", measurement_method: "field_sensor", measurements: { ...clean, TDS_mgL: 2500, Sulfate_mgL: 450 } },
    ];
    // Rows 6..20: TDS-only systemic exceedance, not anomalous (10 Normal + Poor, 5 Normal + Good)
    for (let i = 6; i <= 20; i++) {
      rows.push({
        sample_code: `R${i}`,
        predicted_label: i <= 15 ? "not_potable" : "potable",
        is_anomaly: false,
        measurement_method: "field_sensor",
        measurements: { ...clean, TDS_mgL: 2500 },
      });
    }

    const summary = summarizeFalseAlarms(rows, REF_STATS);
    assert.equal(summary.total_evaluated, 20);
    assert.deepEqual(summary.systemic_exceedance_parameters, ["TDS_mgL"]);

    // Strict view: only R1 is NORMAL (0 anomalous valid because R4 & R5 exceed acceptable)
    assert.equal(summary.views.strict.safety_breakdown.NORMAL, 1);
    assert.equal(summary.views.strict.safety_breakdown.ANOMALOUS, 0);
    assert.equal(summary.views.strict.unusual_but_valid_count, 0);

    // Permissible view: R1 is NORMAL; R2..R20 exceed TDS permissible -> 19 POTENTIAL_QUALITY_CONCERN, 0 ANOMALOUS
    assert.equal(summary.views.permissible.safety_breakdown.NORMAL, 1);
    assert.equal(summary.views.permissible.unusual_but_valid_count, 0);

    // Adjusted view (excludes systemic TDS_mgL): R1, R2, R3, R6..R20 (18 rows) are NORMAL; R4 is ANOMALOUS (unusual but valid); R5 is POTENTIAL_QUALITY_CONCERN
    assert.equal(summary.views.adjusted.safety_breakdown.NORMAL, 18);
    assert.equal(summary.views.adjusted.safety_breakdown.ANOMALOUS, 1);
    assert.equal(summary.views.adjusted.safety_breakdown.POTENTIAL_QUALITY_CONCERN, 1);
    assert.equal(summary.views.adjusted.unusual_but_valid_count, 1);
    assert.equal(summary.views.adjusted.anomaly_with_violation_count, 1);
    assert.equal(summary.views.adjusted.top_driving_parameter, "Organic_Carbon_mgL");

    // All four matrix cells populated
    assert.equal(summary.matrix_counts["Normal + Good"], 7);
    assert.equal(summary.matrix_counts["Anomaly + Good"], 1);
    assert.equal(summary.matrix_counts["Normal + Poor"], 11);
    assert.equal(summary.matrix_counts["Anomaly + Poor"], 1);

    // Legacy top-level keys preserved and mapped to adjusted view
    assert.equal(summary.unusual_but_valid_count, summary.views.adjusted.unusual_but_valid_count);
    assert.equal(summary.safety_breakdown.ANOMALOUS, summary.views.adjusted.safety_breakdown.ANOMALOUS);
    assert.equal(summary.examples.length, 1);
    assert.equal(summary.examples[0].sample_code, "R4");
    assert.ok(summary.definitions.strict && summary.definitions.permissible && summary.definitions.adjusted);
    assert.ok(summary.confirmed_violation_note);
  });

  it("getCachedFullDatasetFalseAlarms runs over real dataset_scores.csv when present", {
    skip: !fs.existsSync(path.resolve(__dirname, "../ml/artifacts/dataset_scores.csv")),
  }, () => {
    const csvPath = path.resolve(__dirname, "../ml/artifacts/dataset_scores.csv");
    const lineCount = fs.readFileSync(csvPath, "utf8").trim().split(/\r?\n/).length - 1;
    const summary = getCachedFullDatasetFalseAlarms({ forceRefresh: true });
    assert.ok(summary);
    assert.equal(summary.total_evaluated, lineCount);
    assert.ok(summary.views.adjusted.unusual_but_valid_count > 0);
    assert.ok(summary.views.adjusted.unusual_but_valid_count <= summary.anomaly_flagged_total);
    assert.ok(summary.views.strict.unusual_but_valid_count <= summary.views.adjusted.unusual_but_valid_count);
  });
});
