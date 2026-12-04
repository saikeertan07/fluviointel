/**
 * Four-Cell Comparison Matrix: compares supervised potability classification
 * with unsupervised statistical anomaly detection.
 *
 * Pure function, independent of Express/MySQL so it can be unit-tested directly.
 */
function computeMatrix({ classification, anomaly, unreliable = false } = {}) {
  if (unreliable || !classification || !anomaly || classification.predicted_label === "unassessed") {
    return {
      matrix_cell: "Insufficient data",
      matrix_explanation:
        "Statistical anomaly comparison is unavailable or unreliable because too many chemical parameters were missing or imputed."
    };
  }

  const isPotable = classification.predicted_label === "potable";
  const isAnomaly = Boolean(anomaly.is_anomaly);

  if (!isAnomaly && isPotable) {
    return {
      matrix_cell: "Normal + Good",
      matrix_explanation:
        "Sample follows the typical multi-parameter distribution and is predicted potable. No statistical anomaly or extreme values detected."
    };
  }

  if (isAnomaly && isPotable) {
    return {
      matrix_cell: "Anomaly + Good",
      matrix_explanation:
        "Sample is flagged as a statistical anomaly by Isolation Forest or LOF, yet predicted potable. Demonstrates an 'unusual but valid' mineral balance (false alarm candidate for safety hazards)."
    };
  }

  if (!isAnomaly && !isPotable) {
    return {
      matrix_cell: "Normal + Poor",
      matrix_explanation:
        "Sample adheres to typical multi-parameter patterns of impaired water in the dataset. Common contamination pattern requiring standard treatment."
    };
  }

  return {
    matrix_cell: "Anomaly + Poor",
    matrix_explanation:
      "Sample combines severe statistical outlier behavior with non-potability. High risk of sensor failure, industrial spike, or severe chemical contamination."
  };
}

module.exports = { computeMatrix };
