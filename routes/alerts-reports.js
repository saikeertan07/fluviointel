const express = require("express");
const pool = require("../db/pool");
const authenticate = (req, _res, next) => {
  req.user = { id: 1, role: "district_engineer", full_name: "System Operator" };
  next();
};
const authorizeRole = () => (_req, _res, next) => next();

module.exports = function createAlertsReportsRouter() {
  const router = express.Router();
/* ==========================================================================
   ALERTS MANAGEMENT API
   ========================================================================== */
router.get("/api/alerts", async (_req, res) => {
  try {
    const districtId = _req.query.district_id ? parseInt(_req.query.district_id, 10) : null;
    const [alerts] = await pool.query(`
      SELECT 
        a.*,
        rp.water_body_name,
        d.name as district_name,
        u.full_name as resolved_by_name
      FROM alerts a
      LEFT JOIN restoration_projects rp ON rp.id = a.project_id
      LEFT JOIN districts d ON d.id = rp.district_id
      LEFT JOIN users u ON u.id = a.resolved_by
      ${districtId ? "WHERE rp.district_id = ?" : ""}
      ORDER BY a.created_at DESC
    `, districtId ? [districtId] : []);
    res.json({ success: true, alerts });
  } catch (err) {
    console.error("GET /api/alerts error:", err);
    res.status(500).json({ success: false, error: "Failed to fetch active alerts." });
  }
});

router.post("/api/alerts/:id/resolve", authenticate, authorizeRole(["district_engineer"]), async (req, res) => {
  try {
    const [result] = await pool.query(
      "UPDATE alerts SET is_resolved = 1, resolved_by = ?, resolved_at = NOW() WHERE id = ?",
      [req.user.sub, req.params.id]
    );
    if (!result.affectedRows) {
      return res.status(404).json({ success: false, error: "Alert not found.", code: "NOT_FOUND" });
    }
    res.json({ success: true, message: "Alert marked as reviewed/resolved." });
  } catch (err) {
    console.error("POST /api/alerts/:id/resolve error:", err);
    res.status(500).json({ success: false, error: "Failed to resolve alert." });
  }
});

router.post("/api/alerts/:id/reopen", authenticate, authorizeRole(["district_engineer"]), async (req, res) => {
  try {
    const [result] = await pool.query(
      "UPDATE alerts SET is_resolved = 0, resolved_by = NULL, resolved_at = NULL WHERE id = ?",
      [req.params.id]
    );
    if (!result.affectedRows) {
      return res.status(404).json({ success: false, error: "Alert not found.", code: "NOT_FOUND" });
    }
    res.json({ success: true, message: "Alert reopened." });
  } catch (err) {
    console.error("POST /api/alerts/:id/reopen error:", err);
    res.status(500).json({ success: false, error: "Failed to reopen alert." });
  }
});

router.delete("/api/alerts/:id", authenticate, authorizeRole(["district_engineer"]), async (req, res) => {
  try {
    const [result] = await pool.query("DELETE FROM alerts WHERE id = ?", [req.params.id]);
    if (!result.affectedRows) {
      return res.status(404).json({ success: false, error: "Alert not found.", code: "NOT_FOUND" });
    }
    res.json({ success: true, message: "Alert deleted." });
  } catch (err) {
    console.error("DELETE /api/alerts/:id error:", err);
    res.status(500).json({ success: false, error: "Failed to delete alert." });
  }
});

/* ==========================================================================
   TREATMENT KNOWLEDGE BASE API (FEATURE 2)
   ========================================================================== */
router.get("/api/treatments", async (_req, res) => {
  try {
    const [rows] = await pool.query("SELECT * FROM treatment_knowledge_base ORDER BY problem_title ASC");
    res.json({ success: true, treatments: rows });
  } catch (err) {
    console.error("GET /api/treatments error:", err);
    res.status(500).json({ success: false, error: "Failed to fetch treatments." });
  }
});

/* ==========================================================================
   ANALYTICAL REPORT EXPORT API
   ========================================================================== */
router.get("/api/reports/summary", async (_req, res) => {
  try {
    const [[kpi]] = await pool.query(`
      SELECT 
        (SELECT COUNT(*) FROM water_samples) as total_samples,
        (SELECT COUNT(*) FROM restoration_projects) as total_restorations,
        (SELECT COUNT(*) FROM alerts WHERE is_resolved = 0) as active_alerts,
        (SELECT COUNT(*) FROM sample_analyses) as total_analyses
    `);
    const [recentAnalyses] = await pool.query("SELECT * FROM sample_analyses ORDER BY created_at DESC LIMIT 50");
    const [projects] = await pool.query("SELECT * FROM restoration_projects ORDER BY created_at DESC");

    res.json({
      success: true,
      generated_at: new Date().toISOString(),
      platform: "FluvioIntel Environmental Intelligence Platform",
      standards_reference: "Bureau of Indian Standards (BIS IS 10500:2012) & WHO Guidelines",
      kpis: kpi,
      recent_analyses: recentAnalyses,
      restoration_projects: projects
    });
  } catch (err) {
    console.error("GET /api/reports/summary error:", err);
    res.status(500).json({ success: false, error: "Failed to generate analytical report summary." });
  }
});
  return router;
};
