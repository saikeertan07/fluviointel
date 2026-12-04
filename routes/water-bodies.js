const express = require("express");
const pool = require("../db/pool");

module.exports = function createWaterBodiesRouter() {
  const router = express.Router();
/* ==========================================================================
   FEATURE 1: WATER BODIES & LOCATION DIRECTORY
   ========================================================================== */
router.get("/api/water-bodies", async (req, res) => {
  try {
    const districtId = req.query.district_id ? parseInt(req.query.district_id, 10) : null;

    const [rows] = await pool.query(
      `SELECT 
        wb.id, wb.code, wb.name, wb.category, wb.lat, wb.lng, wb.description,
        d.id as district_id, d.name as district_name,
        ws.id as water_source_id, ws.source_key, ws.label as source_label, ws.color, ws.icon,
        ls.sample_count, ls.potable_pct,
        (SELECT COUNT(*) FROM restoration_projects rp WHERE rp.water_body_id = wb.id AND rp.status = 'active') as active_restoration_count
      FROM water_bodies wb
      JOIN districts d ON d.id = wb.district_id
      JOIN water_sources ws ON ws.id = wb.water_source_id
      LEFT JOIN location_summaries ls ON ls.district_id = wb.district_id AND ls.source_id = wb.water_source_id
      WHERE (? IS NULL OR wb.district_id = ?)
      ORDER BY d.name, wb.name`,
      [districtId, districtId]
    );

    res.json({
      success: true,
      authenticity_notice: "Records represent aggregated district-level monitoring locations. Coordinates represent approximate district administrative reference centroids, not specific water body GPS locations.",
      water_bodies: rows
    });
  } catch (err) {
    console.error("GET /api/water-bodies error:", err);
    res.status(500).json({ success: false, error: "Failed to fetch water bodies" });
  }
});

router.get("/api/water-bodies/:id", async (req, res) => {
  try {
    const [wbRows] = await pool.query(`
      SELECT 
        wb.*,
        d.name as district_name,
        ws.source_key, ws.label as source_label, ws.color, ws.icon,
        ls.sample_count, ls.potable_pct
      FROM water_bodies wb
      JOIN districts d ON d.id = wb.district_id
      JOIN water_sources ws ON ws.id = wb.water_source_id
      LEFT JOIN location_summaries ls ON ls.district_id = wb.district_id AND ls.source_id = wb.water_source_id
      WHERE wb.id = ? OR wb.code = ?
    `, [req.params.id, req.params.id]);

    if (!wbRows.length) return res.status(404).json({ error: "Water body not found" });
    const wb = wbRows[0];

    // Get chemical param stats
    const [statsRows] = await pool.query(`
      SELECT lps.param_name, lps.mean_val, lps.min_val, lps.max_val, lps.p05_val, lps.p95_val
      FROM location_param_stats lps
      JOIN location_summaries ls ON ls.id = lps.location_id
      WHERE ls.district_id = ? AND ls.source_id = ?
    `, [wb.district_id, wb.water_source_id]);

    const stats = {};
    statsRows.forEach(r => stats[r.param_name] = r);

    // Get total count of recorded samples from water_samples
    const [[{ total_samples }]] = await pool.query(`
      SELECT COUNT(*) as total_samples FROM water_samples
      WHERE water_body_id = ? OR (district_id = ? AND water_source_id = ?)
    `, [wb.id, wb.district_id, wb.water_source_id]);
    wb.total_samples = total_samples;

    // Get recorded samples from water_samples
    const [samples] = await pool.query(`
      SELECT * FROM water_samples
      WHERE water_body_id = ? OR (district_id = ? AND water_source_id = ?)
      ORDER BY sampling_date DESC, id DESC
      LIMIT 25
    `, [wb.id, wb.district_id, wb.water_source_id]);

    // Get restoration projects for this water body
    const [projects] = await pool.query(`
      SELECT * FROM restoration_projects
      WHERE water_body_id = ? OR (district_id = ? AND water_source_id = ?)
      ORDER BY created_at DESC
    `, [wb.id, wb.district_id, wb.water_source_id]);

    // Active project measurements if any
    let activeRestoration = null;
    if (projects.length) {
      const activeProj = projects[0];
      const [measurements] = await pool.query(`
        SELECT * FROM restoration_measurements
        WHERE project_id = ?
        ORDER BY measurement_date ASC
      `, [activeProj.id]);
      const [projAlerts] = await pool.query(`
        SELECT * FROM alerts
        WHERE project_id = ?
        ORDER BY created_at DESC
      `, [activeProj.id]);
      activeRestoration = {
        project: activeProj,
        measurements,
        alerts: projAlerts
      };
    }

    res.json({
      success: true,
      water_body: wb,
      authenticity_metadata: {
        is_aggregated_district_location: true,
        coordinates_type: "approximate_district_centroid",
        note: "Aggregated district-level monitoring location based on recorded Telangana district dataset samples. Coordinates indicate approximate district reference centroid, not specific lake or GPS coordinates."
      },
      param_statistics: stats,
      samples,
      restoration_projects: projects,
      active_restoration: activeRestoration
    });
  } catch (err) {
    console.error("GET /api/water-bodies/:id error:", err);
    res.status(500).json({ success: false, error: "Failed to fetch water body details." });
  }
});

/* ==========================================================================
   LOCATION & DATASET OVERVIEW APIS (REUSED & PRESERVED)
   ========================================================================== */
router.get("/api/districts", async (_req, res) => {
  try {
    const [districts] = await pool.query(`
      SELECT d.id, d.name, d.lat, d.lng, COUNT(wb.id) AS water_bodies_count
      FROM districts d
      LEFT JOIN water_bodies wb ON wb.district_id = d.id
      GROUP BY d.id, d.name, d.lat, d.lng
      ORDER BY d.name
    `);
    res.json({ success: true, districts });
  } catch (err) {
    console.error("GET /api/districts error:", err);
    res.status(500).json({ success: false, error: "Failed to fetch districts." });
  }
});

router.get("/api/locations", async (_req, res) => {
  try {
    const [districts] = await pool.query("SELECT id, name, lat, lng FROM districts ORDER BY name");
    const [locations] = await pool.query(`
      SELECT tl.id, tl.name, d.name AS district_name, tl.location_type, tl.lat, tl.lng
      FROM telangana_locations tl
      JOIN districts d ON d.id = tl.district_id
      ORDER BY d.name, tl.name
    `);
    const [sources] = await pool.query("SELECT id, source_key, label, color, icon, angle FROM water_sources ORDER BY label");
    res.json({ districts, locations, sources });
  } catch (err) {
    console.error("GET /api/locations error:", err);
    res.status(500).json({ error: "Failed to load locations from MySQL" });
  }
});
  return router;
};
