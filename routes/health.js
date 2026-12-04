const express = require("express");
const pool = require("../db/pool");
const ml = require("../services/mlClient");
const config = require("../services/config");

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

module.exports = function createHealthRouter() {
  const router = express.Router();
/* ==========================================================================
   HEALTH & METADATA APIS
   ========================================================================== */
router.get("/api/health", async (_req, res) => {
  const t = Date.now();
  try {
    await pool.query("SELECT 1");
    let mlHealth = null;
    try {
      mlHealth = await ml.health();
    } catch (e) {
      mlHealth = { reachable: false, error: e.message };
    }
    res.json({
      status: "ok",
      database: { connected: true, name: process.env.DB_NAME || "water_checker" },
      ml_service: { reachable: !!(mlHealth && mlHealth.status === "ok"), latency_ms: Date.now() - t, ...mlHealth },
      timestamp: new Date().toISOString()
    });
  } catch (err) {
    console.error("GET /api/health error:", err);
    res.status(500).json({ status: "error", message: "Health check encountered an internal failure." });
  }
});

router.get("/api/model-info", wrap(async (req, res) => {
  const info = await ml.modelInfo();
  res.json({
    success: true,
    model_version: info.model_version,
    trained_at_utc: info.trained_at_utc,
    models: info.models,
    dataset: info.dataset,
    features: info.features,
    feature_order: info.feature_order,
    metrics: info.metrics,
    standards: {
      default_profile: config.standards.default_profile,
      profiles: Object.fromEntries(
        Object.entries(config.standards.profiles).map(([k, p]) => [
          k,
          {
            name: p.name,
            publisher: p.publisher,
            url: p.url,
            verified: p.verified,
            verification_note: p.verification_note,
            parameters_covered: Object.keys(p.parameters).filter((x) => p.parameters[x].acceptable || p.parameters[x].screening)
          }
        ])
      ),
      measurement_validity: config.standards.measurement_validity
    }
  });
}));
  return router;
};
