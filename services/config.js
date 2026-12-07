const fs = require("fs");
const path = require("path");

const standardsPath = process.env.STANDARDS_FILE || path.resolve(__dirname, "../config/standards.json");
const standards = JSON.parse(fs.readFileSync(standardsPath, "utf8"));

module.exports = {
  port: Number(process.env.PORT || 3000),
  mlBaseUrl: (process.env.EXTERNAL_ML_URL || process.env.ML_API_BASE || "").replace(/\/+$/, ""),
  mlTimeoutMs: Number(process.env.ML_TIMEOUT_MS || 30000),
  maxBatch: Number(process.env.MAX_BATCH || 200),
  corsOrigin: process.env.CORS_ORIGIN ? process.env.CORS_ORIGIN.split(",") : "*",
  standards,
  standardsPath,
  // Measurement methods a request may declare. Only the ones listed in
  // standards.measurement_validity.confirmed_requires_measurement_method can support a CONFIRMED_VIOLATION.
  measurementMethods: ["laboratory_accredited", "laboratory_unaccredited", "field_sensor", "field_test_kit", "unknown"],
  // Friendly names -> canonical dataset columns. Units are assumed to be the dataset's (see /api/model-info).
  aliases: {
    ph: "pH", hardness: "Hardness_mgL", solids: "TDS_mgL", tds: "TDS_mgL", chloramines: "Chloramines_mgL",
    sulfate: "Sulfate_mgL", sulphate: "Sulfate_mgL", conductivity: "Conductivity_uScm", organic_carbon: "Organic_Carbon_mgL",
    trihalomethanes: "Trihalomethanes_ugL", thm: "Trihalomethanes_ugL", turbidity: "Turbidity_NTU",
  },
  // Sanity cap to reject garbage (not a safety limit): values above this multiple of the training maximum are refused.
  sanityCapFactor: 100,
};
