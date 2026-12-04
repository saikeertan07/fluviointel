const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { computeMatrix } = require("../services/matrix");

describe("services/matrix.js", () => {
  it("returns Normal + Good when potable and not anomalous", () => {
    const res = computeMatrix({
      classification: { predicted_label: "potable" },
      anomaly: { is_anomaly: false },
    });
    assert.equal(res.matrix_cell, "Normal + Good");
  });

  it("returns Anomaly + Good when potable and anomalous", () => {
    const res = computeMatrix({
      classification: { predicted_label: "potable" },
      anomaly: { is_anomaly: true },
    });
    assert.equal(res.matrix_cell, "Anomaly + Good");
  });

  it("returns Normal + Poor when not_potable and not anomalous", () => {
    const res = computeMatrix({
      classification: { predicted_label: "not_potable" },
      anomaly: { is_anomaly: false },
    });
    assert.equal(res.matrix_cell, "Normal + Poor");
  });

  it("returns Anomaly + Poor when not_potable and anomalous", () => {
    const res = computeMatrix({
      classification: { predicted_label: "not_potable" },
      anomaly: { is_anomaly: true },
    });
    assert.equal(res.matrix_cell, "Anomaly + Poor");
  });

  it("returns Insufficient data when unreliable is true or inputs missing", () => {
    const res1 = computeMatrix({
      classification: { predicted_label: "potable" },
      anomaly: { is_anomaly: true },
      unreliable: true,
    });
    assert.equal(res1.matrix_cell, "Insufficient data");

    const res2 = computeMatrix({
      classification: { predicted_label: "unassessed" },
      anomaly: { is_anomaly: false },
    });
    assert.equal(res2.matrix_cell, "Insufficient data");
  });
});
