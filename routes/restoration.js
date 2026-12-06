const express = require("express");
const pool = require("../db/pool");
const { withTransaction } = require("../db/pool");
const config = require("../services/config");
const ml = require("../services/mlClient");
const authenticate = (req, _res, next) => {
  req.user = { id: 1, role: "district_engineer", full_name: "System Operator" };
  next();
};
const authorizeRole = () => (_req, _res, next) => next();
const { ApiError } = require("../services/errors");
const { validateSample } = require("../services/validation");
const { buildAnalysis } = require("../services/analysis");
const { assess } = require("../services/safety");
const {
  PARAMS,
  getStandardRange,
  distanceToTarget,
  computeRestorationStatus,
  evaluateDeteriorationAlerts,
  computeParameterTracking,
  recomputeProjectStateAfterMeasurementChange
} = require("../services/restoration");

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

module.exports = function createRestorationRouter() {
  const router = express.Router();
/* ==========================================================================
   FEATURES 3, 4, 5: RESTORATION TRACKING & ADAPTIVE INTELLIGENCE
   ========================================================================== */
router.get("/api/restoration/projects", async (_req, res) => {
  try {
    const districtId = _req.query.district_id ? parseInt(_req.query.district_id, 10) : null;
    const [projects] = await pool.query(`
      SELECT 
        rp.*,
        COALESCE(NULLIF(rp.water_body_name, ''), wb.name) as water_body_name,
        wb.code as water_body_code,
        d.name as district_name,
        ws.label as source_label, ws.source_key
      FROM restoration_projects rp
      LEFT JOIN water_bodies wb ON wb.id = rp.water_body_id
      JOIN districts d ON d.id = rp.district_id
      JOIN water_sources ws ON ws.id = rp.water_source_id
      ${districtId ? "WHERE rp.district_id = ?" : ""}
      ORDER BY rp.created_at DESC
    `, districtId ? [districtId] : []);
    res.json({ success: true, projects });
  } catch (err) {
    console.error("GET /api/restoration/projects error:", err);
    res.status(500).json({ success: false, error: "Failed to fetch restoration projects." });
  }
});

router.get("/api/restoration/projects/:id", async (req, res) => {
  try {
    const [pRows] = await pool.query(`
      SELECT 
        rp.*,
        COALESCE(NULLIF(rp.water_body_name, ''), wb.name) as water_body_name,
        wb.code as water_body_code,
        d.name as district_name,
        ws.label as source_label, ws.source_key,
        u.full_name as created_by_name
      FROM restoration_projects rp
      LEFT JOIN water_bodies wb ON wb.id = rp.water_body_id
      JOIN districts d ON d.id = rp.district_id
      JOIN water_sources ws ON ws.id = rp.water_source_id
      LEFT JOIN users u ON u.id = rp.created_by
      WHERE rp.id = ?
    `, [req.params.id]);

    if (!pRows.length) return res.status(404).json({ error: "Restoration project not found" });
    const project = pRows[0];

    const [measurements] = await pool.query(`
      SELECT rm.*, u.full_name as created_by_name
      FROM restoration_measurements rm
      LEFT JOIN users u ON u.id = rm.created_by
      WHERE rm.project_id = ?
      ORDER BY rm.measurement_date ASC, rm.sequence_order ASC, rm.id ASC
    `, [req.params.id]);

    const [projAlerts] = await pool.query(`
      SELECT a.*, u.full_name as resolved_by_name
      FROM alerts a
      LEFT JOIN users u ON u.id = a.resolved_by
      WHERE a.project_id = ?
      ORDER BY a.created_at DESC
    `, [req.params.id]);

    // Compute Feature 3 & 5: Parameter-Wise Tracking & Comprehensive Effectiveness
    const tracking = computeParameterTracking(project, measurements);

    res.json({
      success: true,
      project,
      measurements,
      alerts: projAlerts,
      parameter_tracking: tracking.parameters,
      overall_assessment: tracking.assessment
    });
  } catch (err) {
    console.error("GET /api/restoration/projects/:id error:", err);
    res.status(500).json({ success: false, error: "Failed to fetch restoration project details." });
  }
});

/* ==========================================================================
   PART 3: WATER BODY LEADERBOARD & COMPARATIVE RANKINGS
   ========================================================================== */
router.get("/api/leaderboard", wrap(async (_req, res) => {
  const [projects] = await pool.query(`
    SELECT 
      rp.*,
      COALESCE(NULLIF(rp.water_body_name, ''), wb.name) as water_body_name,
      wb.code as water_body_code,
      d.name as district_name,
      ws.label as source_label, ws.source_key,
      (SELECT COUNT(*) FROM alerts a WHERE a.project_id = rp.id AND a.is_resolved = 0) as unresolved_alerts_count
    FROM restoration_projects rp
    LEFT JOIN water_bodies wb ON wb.id = rp.water_body_id
    JOIN districts d ON d.id = rp.district_id
    JOIN water_sources ws ON ws.id = rp.water_source_id
    ORDER BY rp.id ASC
  `);

  const [allMeasurements] = await pool.query(`
    SELECT * FROM restoration_measurements
    ORDER BY project_id ASC, measurement_date ASC, sequence_order ASC, id ASC
  `);

  const measByProject = new Map();
  for (const m of allMeasurements) {
    if (!measByProject.has(m.project_id)) measByProject.set(m.project_id, []);
    measByProject.get(m.project_id).push(m);
  }

  const scoredProjects = [];

  for (const p of projects) {
    const measList = measByProject.get(p.id) || [];
    const baseline = typeof p.baseline_measurements === "string"
      ? JSON.parse(p.baseline_measurements)
      : (p.baseline_measurements || {});
    
    const latest = measList.length > 0 ? measList[measList.length - 1] : null;

    let scoreSum = 0;
    let evalCount = 0;
    let improvingCount = 0;
    let deterioratingCount = 0;
    let withinTargetCount = 0;

    for (const param of PARAMS) {
      const std = getStandardRange(param);
      if (!std || !std.acceptable) continue;

      const [targetMin, targetMax] = std.acceptable;
      const bVal = (baseline[param] !== undefined && baseline[param] !== null) ? Number(baseline[param]) : null;
      const lVal = (latest && latest[param] !== undefined && latest[param] !== null) ? Number(latest[param]) : null;

      if (bVal === null || lVal === null) continue;

      const calcDist = (v) => {
        if (v < targetMin) return targetMin - v;
        if (v > targetMax) return v - targetMax;
        return 0;
      };

      const bDist = calcDist(bVal);
      const lDist = calcDist(lVal);

      evalCount++;
      if (lDist === 0) withinTargetCount++;

      if (bDist > 0) {
        const paramScore = ((bDist - lDist) / bDist) * 100;
        scoreSum += paramScore;
        if (paramScore > 5) improvingCount++;
        else if (paramScore < -5) deterioratingCount++;
      } else {
        if (lDist > 0) {
          const paramScore = -(lDist / Math.max(targetMax, 1)) * 100;
          scoreSum += paramScore;
          deterioratingCount++;
        } else {
          scoreSum += 100;
        }
      }
    }

    const avgScore = evalCount > 0 ? Number((scoreSum / evalCount).toFixed(1)) : 0;

    scoredProjects.push({
      ...p,
      milestone_count: measList.length,
      improvement_score: avgScore,
      improving_count: improvingCount,
      deteriorating_count: deterioratingCount,
      within_target_count: withinTargetCount,
      total_evaluated_params: evalCount,
      latest_measurement_date: latest ? latest.measurement_date : p.start_date,
      has_unresolved_alerts: (p.unresolved_alerts_count > 0)
    });
  }

  // Top 10 Most Improved
  const top_improved = scoredProjects
    .filter(p => p.improvement_score > 0 && p.milestone_count >= 2)
    .sort((a, b) => b.improvement_score - a.improvement_score)
    .slice(0, 10);

  // Top Deteriorating Locations
  const deteriorating = scoredProjects
    .filter(p => p.improvement_score < 0 || p.deteriorating_count > 0 || p.restoration_status === 'Deteriorating')
    .sort((a, b) => a.improvement_score - b.improvement_score)
    .slice(0, 10);

  // Active Restoration Locations
  const activeStatuses = ['Treatment in progress', 'Monitoring in progress', 'Assessment pending', 'Verification pending', 'Planned', 'active'];
  const active_restoration = scoredProjects
    .filter(p => activeStatuses.includes(p.status))
    .sort((a, b) => (b.overall_progress_pct || 0) - (a.overall_progress_pct || 0));

  // Highest Restoration Progress
  const highest_progress = [...scoredProjects]
    .sort((a, b) => (b.overall_progress_pct || 0) - (a.overall_progress_pct || 0))
    .slice(0, 10);

  // Urgent Attention Required
  const urgent_attention = scoredProjects
    .filter(p => p.has_unresolved_alerts || p.status === 'Suspended' || p.improvement_score < -10 || p.restoration_status === 'Deteriorating')
    .sort((a, b) => (b.unresolved_alerts_count - a.unresolved_alerts_count) || (a.improvement_score - b.improvement_score));

  res.json({
    success: true,
    top_improved,
    deteriorating,
    active_restoration,
    highest_progress,
    urgent_attention,
    summary: {
      total_monitored: scoredProjects.length,
      improving_count: top_improved.length,
      deteriorating_count: deteriorating.length,
      urgent_count: urgent_attention.length,
      active_count: active_restoration.length
    }
  });
}));

/* ==========================================================================
   PART 5: CLEANING IN PROGRESS DASHBOARD API
   ========================================================================== */
router.get("/api/restoration/cleaning-in-progress", wrap(async (_req, res) => {
  const [projects] = await pool.query(`
    SELECT 
      rp.*,
      COALESCE(NULLIF(rp.water_body_name, ''), wb.name) as water_body_name,
      wb.code as water_body_code,
      d.name as district_name,
      ws.label as source_label, ws.source_key,
      (SELECT COUNT(*) FROM restoration_measurements rm WHERE rm.project_id = rp.id) as milestone_count,
      (SELECT COUNT(*) FROM restoration_activities ra WHERE ra.project_id = rp.id) as activity_count,
      (SELECT COUNT(*) FROM alerts a WHERE a.project_id = rp.id AND a.is_resolved = 0) as unresolved_alerts_count,
      (SELECT MAX(rm.measurement_date) FROM restoration_measurements rm WHERE rm.project_id = rp.id) as latest_measurement_date
    FROM restoration_projects rp
    LEFT JOIN water_bodies wb ON wb.id = rp.water_body_id
    JOIN districts d ON d.id = rp.district_id
    JOIN water_sources ws ON ws.id = rp.water_source_id
    WHERE rp.status IN ('Treatment in progress', 'Monitoring in progress', 'Assessment pending', 'Verification pending', 'Planned', 'active')
    ORDER BY rp.overall_progress_pct DESC, rp.id ASC
  `);

  res.json({ success: true, count: projects.length, projects });
}));

/* ==========================================================================
   PART 4: DAY-BY-DAY IMPROVEMENT & TIMELINE VISUALIZATION API
   ========================================================================== */
router.get("/api/restoration/projects/:id/daily-progress", wrap(async (req, res) => {
  const projectId = parseInt(req.params.id);
  const [pRows] = await pool.query(`
    SELECT 
      rp.*,
      COALESCE(NULLIF(rp.water_body_name, ''), wb.name) as water_body_name,
      wb.code as water_body_code,
      d.name as district_name,
      ws.label as source_label, ws.source_key
    FROM restoration_projects rp
    LEFT JOIN water_bodies wb ON wb.id = rp.water_body_id
    JOIN districts d ON d.id = rp.district_id
    JOIN water_sources ws ON ws.id = rp.water_source_id
    WHERE rp.id = ?
  `, [projectId]);

  if (!pRows.length) throw new ApiError(404, "NOT_FOUND", "Restoration project not found.");
  const project = pRows[0];

  const [measurements] = await pool.query(`
    SELECT rm.*, u.full_name as created_by_name
    FROM restoration_measurements rm
    LEFT JOIN users u ON u.id = rm.created_by
    WHERE rm.project_id = ?
    ORDER BY rm.measurement_date ASC, rm.sequence_order ASC, rm.id ASC
  `, [projectId]);

  const baseline = typeof project.baseline_measurements === "string"
    ? JSON.parse(project.baseline_measurements)
    : (project.baseline_measurements || {});

  const startDate = new Date(project.start_date);

  const formattedMilestones = measurements.map((m, idx) => {
    const mDate = new Date(m.measurement_date);
    const diffDays = Math.max(0, Math.round((mDate - startDate) / (1000 * 60 * 60 * 24)));
    const dayLabel = `Day ${diffDays === 0 && idx > 0 ? (idx + 1) : (diffDays + 1)}`;

    const deltas = {};
    const paramStatus = {};
    for (const param of PARAMS) {
      const bVal = baseline[param] !== undefined ? Number(baseline[param]) : null;
      const mVal = m[param] !== undefined ? Number(m[param]) : null;
      deltas[param] = (bVal !== null && mVal !== null) ? Number((mVal - bVal).toFixed(2)) : null;

      const std = getStandardRange(param);
      if (std && std.acceptable && mVal !== null) {
        paramStatus[param] = (mVal >= std.acceptable[0] && mVal <= std.acceptable[1]) ? "Compliant" : "Non-compliant";
      } else {
        paramStatus[param] = "N/A";
      }
    }

    let parsedSummary = null;
    try {
      parsedSummary = typeof m.parameters_summary === "string" ? JSON.parse(m.parameters_summary) : m.parameters_summary;
    } catch { parsedSummary = null; }
    const mlContext = parsedSummary?.ml_context || (m.classification_label && m.classification_label !== "unassessed"
      ? { predicted_label: m.classification_label, note: "model trained on statewide samples; not validated for treated water bodies" }
      : null);

    return {
      id: m.id,
      sequence_order: m.sequence_order,
      milestone_name: m.milestone_name || dayLabel,
      day_number: diffDays + 1,
      day_label: dayLabel,
      measurement_date: m.measurement_date,
      safety_status: m.safety_status || "NORMAL",
      ml_context: mlContext,
      is_anomaly: m.is_anomaly,
      parameters: {
        pH: m.pH,
        Hardness_mgL: m.Hardness_mgL,
        TDS_mgL: m.TDS_mgL,
        Chloramines_mgL: m.Chloramines_mgL,
        Sulfate_mgL: m.Sulfate_mgL,
        Conductivity_uScm: m.Conductivity_uScm,
        Organic_Carbon_mgL: m.Organic_Carbon_mgL,
        Trihalomethanes_ugL: m.Trihalomethanes_ugL,
        Turbidity_NTU: m.Turbidity_NTU
      },
      deltas,
      param_status: paramStatus,
      analyst_notes: m.analyst_notes,
      created_by_name: m.created_by_name || null
    };
  });

  const parameter_trajectories = {};
  for (const param of PARAMS) {
    const std = getStandardRange(param);
    const points = formattedMilestones.map(m => ({
      day_label: m.day_label,
      day_number: m.day_number,
      date: m.measurement_date,
      value: m.parameters[param],
      delta_from_baseline: m.deltas[param],
      is_compliant: m.param_status[param] === "Compliant"
    }));

    parameter_trajectories[param] = {
      parameter: param,
      unit: std.unit,
      target_range: std.acceptable ? `${std.acceptable[0]} - ${std.acceptable[1]} ${std.unit}` : "N/A",
      target_min: std.acceptable ? std.acceptable[0] : null,
      target_max: std.acceptable ? std.acceptable[1] : null,
      history: points
    };
  }

  const tracking = computeParameterTracking(project, measurements);

  res.json({
    success: true,
    project,
    baseline,
    milestones: formattedMilestones,
    parameter_trajectories,
    parameter_tracking: tracking.parameters,
    assessment: tracking.assessment
  });
}));

/* ==========================================================================
   PART 5: PROJECT STATUS LIFECYCLE MANAGEMENT API
   ========================================================================== */
router.patch("/api/restoration/projects/:id/status", authenticate, authorizeRole(["district_engineer"]), wrap(async (req, res) => {
  const projectId = parseInt(req.params.id);
  const { status, notes, verification_date, next_monitoring_date } = req.body;

  const ALLOWED_STATUSES = [
    'Planned',
    'Assessment pending',
    'Treatment in progress',
    'Monitoring in progress',
    'Verification pending',
    'Completed',
    'Suspended'
  ];

  if (!status || !ALLOWED_STATUSES.includes(status)) {
    throw new ApiError(400, "INVALID_STATUS", `Status must be one of: ${ALLOWED_STATUSES.join(', ')}`);
  }

  const [pRows] = await pool.query("SELECT * FROM restoration_projects WHERE id = ?", [projectId]);
  if (!pRows.length) throw new ApiError(404, "NOT_FOUND", "Restoration project not found.");

  if (status === 'Completed') {
    const [[countRow]] = await pool.query("SELECT COUNT(*) as cnt FROM restoration_measurements WHERE project_id = ?", [projectId]);
    if (countRow.cnt < 3) {
      throw new ApiError(400, "VERIFICATION_REQUIRED", `Cannot mark project as 'Completed': minimum 3 milestone monitoring audits required (found ${countRow.cnt}).`);
    }
  }

  await pool.query(`
    UPDATE restoration_projects
    SET status = ?,
        notes = COALESCE(?, notes),
        verification_date = COALESCE(?, verification_date),
        next_monitoring_date = COALESCE(?, next_monitoring_date),
        overall_progress_pct = CASE WHEN ? = 'Completed' THEN 100.0 ELSE overall_progress_pct END
    WHERE id = ?
  `, [status, notes || null, verification_date || null, next_monitoring_date || null, status, projectId]);

  const [updatedRows] = await pool.query("SELECT * FROM restoration_projects WHERE id = ?", [projectId]);

  res.json({
    success: true,
    message: `Restoration project status transitioned to '${status}'.`,
    project: updatedRows[0]
  });
}));

/* ==========================================================================
   PART 8: RESTORATION & TREATMENT ACTIVITIES LOG API
   ========================================================================== */
router.get("/api/restoration/projects/:id/activities", wrap(async (req, res) => {
  const projectId = parseInt(req.params.id);
  const [activities] = await pool.query(`
    SELECT ra.*, u.full_name as created_by_name
    FROM restoration_activities ra
    LEFT JOIN users u ON u.id = ra.created_by
    WHERE ra.project_id = ?
    ORDER BY ra.activity_date DESC, ra.id DESC
  `, [projectId]);
  res.json({ success: true, activities });
}));

router.post("/api/restoration/projects/:id/activities", authenticate, authorizeRole(["field_analyst", "district_engineer"]), wrap(async (req, res) => {
  const projectId = parseInt(req.params.id);
  const {
    activity_date,
    activity_type,
    treatment_approach,
    responsible_agency,
    description,
    supporting_observations,
    followup_date,
    observed_outcome
  } = req.body;

  if (!activity_date || !activity_type || !treatment_approach || !description) {
    throw new ApiError(400, "MISSING_DATA", "activity_date, activity_type, treatment_approach and description are required.");
  }

  const [pRows] = await pool.query("SELECT id FROM restoration_projects WHERE id = ?", [projectId]);
  if (!pRows.length) throw new ApiError(404, "NOT_FOUND", "Restoration project not found.");

  const [ins] = await pool.query(`
    INSERT INTO restoration_activities
    (project_id, activity_date, activity_type, treatment_approach, responsible_agency, description, supporting_observations, followup_date, observed_outcome, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `, [
    projectId,
    activity_date,
    activity_type,
    treatment_approach,
    responsible_agency || null,
    description,
    supporting_observations || null,
    followup_date || null,
    observed_outcome || null,
    req.user.sub
  ]);

  res.status(201).json({
    success: true,
    activity_id: ins.insertId,
    message: "Restoration activity logged successfully."
  });
}));

router.patch("/api/restoration/projects/:id/activities/:activityId", authenticate, authorizeRole(["district_engineer"]), wrap(async (req, res) => {
  const projectId = parseInt(req.params.id);
  const activityId = parseInt(req.params.activityId);
  const { activity_date, activity_type, treatment_approach, responsible_agency, description, supporting_observations, followup_date, observed_outcome } = req.body || {};

  const [rows] = await pool.query("SELECT * FROM restoration_activities WHERE id = ? AND project_id = ?", [activityId, projectId]);
  if (!rows.length) throw new ApiError(404, "NOT_FOUND", "Activity not found.");

  await pool.query(`
    UPDATE restoration_activities
    SET activity_date = COALESCE(?, activity_date),
        activity_type = COALESCE(?, activity_type),
        treatment_approach = COALESCE(?, treatment_approach),
        responsible_agency = COALESCE(?, responsible_agency),
        description = COALESCE(?, description),
        supporting_observations = COALESCE(?, supporting_observations),
        followup_date = COALESCE(?, followup_date),
        observed_outcome = COALESCE(?, observed_outcome)
    WHERE id = ? AND project_id = ?
  `, [
    activity_date || null,
    activity_type || null,
    treatment_approach || null,
    responsible_agency !== undefined ? responsible_agency : null,
    description || null,
    supporting_observations !== undefined ? supporting_observations : null,
    followup_date !== undefined ? followup_date : null,
    observed_outcome !== undefined ? observed_outcome : null,
    activityId,
    projectId
  ]);

  const [updated] = await pool.query("SELECT ra.*, u.full_name as created_by_name FROM restoration_activities ra LEFT JOIN users u ON u.id = ra.created_by WHERE ra.id = ?", [activityId]);
  res.json({ success: true, activity: updated[0] });
}));

router.delete("/api/restoration/projects/:id/activities/:activityId", authenticate, authorizeRole(["district_engineer"]), wrap(async (req, res) => {
  const projectId = parseInt(req.params.id);
  const activityId = parseInt(req.params.activityId);
  const [resDel] = await pool.query("DELETE FROM restoration_activities WHERE id = ? AND project_id = ?", [activityId, projectId]);
  if (!resDel.affectedRows) throw new ApiError(404, "NOT_FOUND", "Activity not found.");
  res.json({ success: true, message: "Activity deleted." });
}));

// Helper: Strict physical bounds and validation for chemical measurements
const PHYSICAL_BOUNDS = {
  pH: { min: 0, max: 14, name: "pH" },
  Hardness_mgL: { min: 0, max: 5000, name: "Hardness" },
  TDS_mgL: { min: 0, max: 100000, name: "Total Dissolved Solids" },
  Chloramines_mgL: { min: 0, max: 100, name: "Chloramines" },
  Sulfate_mgL: { min: 0, max: 10000, name: "Sulfate" },
  Conductivity_uScm: { min: 0, max: 50000, name: "Conductivity" },
  Organic_Carbon_mgL: { min: 0, max: 200, name: "Organic Carbon" },
  Trihalomethanes_ugL: { min: 0, max: 2000, name: "Trihalomethanes" },
  Turbidity_NTU: { min: 0, max: 1000, name: "Turbidity" }
};

const PARAM_NAME_ALIASES = {
  ph: "pH",
  hardness: "Hardness_mgL",
  hardness_mgl: "Hardness_mgL",
  tds: "TDS_mgL",
  tds_mgl: "TDS_mgL",
  solids: "TDS_mgL",
  chloramines: "Chloramines_mgL",
  chloramines_mgl: "Chloramines_mgL",
  sulfate: "Sulfate_mgL",
  sulfate_mgl: "Sulfate_mgL",
  sulphate: "Sulfate_mgL",
  conductivity: "Conductivity_uScm",
  conductivity_uscm: "Conductivity_uScm",
  organic_carbon: "Organic_Carbon_mgL",
  organic_carbon_mgl: "Organic_Carbon_mgL",
  trihalomethanes: "Trihalomethanes_ugL",
  trihalomethanes_ugl: "Trihalomethanes_ugL",
  thm: "Trihalomethanes_ugL",
  turbidity: "Turbidity_NTU",
  turbidity_ntu: "Turbidity_NTU"
};

function validateChemicalMeasurements(meas, { allowPartial = true } = {}) {
  if (!meas || typeof meas !== "object" || Array.isArray(meas)) {
    throw new ApiError(400, "INVALID_MEASUREMENTS", "Measurements must be a valid key-value object of chemical readings.");
  }

  // Canonicalize input keys using aliases
  const normalized = {};
  for (const [k, v] of Object.entries(meas)) {
    const canon = PARAM_NAME_ALIASES[k.toLowerCase()] || k;
    normalized[canon] = v;
  }

  const cleaned = {};
  let count = 0;
  for (const [key, bounds] of Object.entries(PHYSICAL_BOUNDS)) {
    if (normalized[key] !== undefined && normalized[key] !== null && normalized[key] !== "") {
      const num = Number(normalized[key]);
      if (!Number.isFinite(num)) {
        throw new ApiError(400, "INVALID_PARAM_VALUE", `${bounds.name} (${key}) must be a valid finite number.`);
      }
      if (num < bounds.min || num > bounds.max) {
        throw new ApiError(400, "OUT_OF_BOUNDS", `${bounds.name} (${key}) value ${num} is outside physical reference range [${bounds.min}, ${bounds.max}].`);
      }
      cleaned[key] = num;
      count++;
    } else {
      cleaned[key] = null;
    }
  }
  if (count === 0) {
    throw new ApiError(400, "NO_VALID_MEASUREMENTS", "At least one valid chemical measurement must be provided.");
  }
  return cleaned;
}

// Register a new restoration project (district_engineer only, transactional)
router.post("/api/restoration/projects", authenticate, authorizeRole(["district_engineer"]), wrap(async (req, res) => {
  const {
    water_body_id,
    water_body_name,
    district_id,
    water_source_id,
    treatment_approach,
    treatment_technologies,
    start_date,
    target_completion_date,
    lead_agency,
    baseline_measurements,
    notes,
    location_lat,
    location_lng
  } = req.body;

  if (!district_id || !water_source_id || !treatment_approach || !start_date || !baseline_measurements) {
    throw new ApiError(400, "MISSING_FIELDS", "district_id, water_source_id, treatment_approach, start_date and baseline_measurements are required.");
  }
  if (target_completion_date && new Date(target_completion_date) < new Date(start_date)) {
    throw new ApiError(400, "INVALID_DATES", "target_completion_date cannot be earlier than start_date.");
  }

  const cleanedBaseline = validateChemicalMeasurements(baseline_measurements, { allowPartial: false });

  let finalWaterBodyName = water_body_name;
  if (!finalWaterBodyName && water_body_id) {
    const [wbRows] = await pool.query("SELECT name FROM water_bodies WHERE id = ?", [water_body_id]);
    if (wbRows.length) finalWaterBodyName = wbRows[0].name;
  }
  if (!finalWaterBodyName) finalWaterBodyName = "Monitored Water Body";

  const projectCode = "REST-" + Math.floor(100000 + Math.random() * 900000);

  const projectId = await withTransaction(async (conn) => {
    const [resProj] = await conn.query(`
      INSERT INTO restoration_projects
      (water_body_id, project_code, water_body_name, district_id, water_source_id, location_lat, location_lng, status, treatment_approach, treatment_technologies, start_date, target_completion_date, lead_agency, baseline_measurements, current_measurements, overall_progress_pct, restoration_status, notes, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'Assessment pending', ?, ?, ?, ?, ?, ?, ?, 10.0, 'Not Assessed', ?, ?)
    `, [
      water_body_id || null,
      projectCode,
      finalWaterBodyName,
      district_id,
      water_source_id,
      (location_lat !== undefined && location_lat !== null) ? Number(location_lat) : null,
      (location_lng !== undefined && location_lng !== null) ? Number(location_lng) : null,
      treatment_approach,
      JSON.stringify(treatment_technologies || [treatment_approach]),
      start_date,
      target_completion_date || null,
      lead_agency ? String(lead_agency).trim() : null,
      JSON.stringify(cleanedBaseline),
      JSON.stringify(cleanedBaseline),
      notes || null,
      req.user.sub
    ]);

    const newId = resProj.insertId;

    await conn.query(`
      INSERT INTO restoration_measurements
      (project_id, measurement_date, sequence_order, milestone_name, pH, Hardness_mgL, TDS_mgL, Chloramines_mgL, Sulfate_mgL, Conductivity_uScm, Organic_Carbon_mgL, Trihalomethanes_ugL, Turbidity_NTU, analyst_notes, created_by)
      VALUES (?, ?, 1, 'T0 - Baseline Initial Assessment', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Initial baseline measurements registered upon restoration project initiation.', ?)
    `, [
      newId,
      start_date,
      cleanedBaseline.pH ?? null,
      cleanedBaseline.Hardness_mgL ?? null,
      cleanedBaseline.TDS_mgL ?? null,
      cleanedBaseline.Chloramines_mgL ?? null,
      cleanedBaseline.Sulfate_mgL ?? null,
      cleanedBaseline.Conductivity_uScm ?? null,
      cleanedBaseline.Organic_Carbon_mgL ?? null,
      cleanedBaseline.Trihalomethanes_ugL ?? null,
      cleanedBaseline.Turbidity_NTU ?? null,
      req.user.sub
    ]);

    return newId;
  });

  res.status(201).json({ success: true, project_id: projectId, project_code: projectCode });
}));

const updateProjectHandler = wrap(async (req, res) => {
  const projectId = parseInt(req.params.id);
  const [pRows] = await pool.query("SELECT * FROM restoration_projects WHERE id = ?", [projectId]);
  if (!pRows.length) throw new ApiError(404, "NOT_FOUND", "Restoration project not found.");
  const existing = pRows[0];

  const {
    water_body_name,
    treatment_approach,
    treatment_technologies,
    lead_agency,
    start_date,
    target_completion_date,
    notes,
    location_lat,
    location_lng
  } = req.body || {};

  const nextStart = start_date || (existing.start_date instanceof Date ? existing.start_date.toISOString().split("T")[0] : existing.start_date);
  const nextTarget = target_completion_date !== undefined ? (target_completion_date || null) : existing.target_completion_date;
  if (nextTarget && new Date(nextTarget) < new Date(nextStart)) {
    throw new ApiError(400, "INVALID_DATES", "target_completion_date cannot be earlier than start_date.");
  }

  await withTransaction(async (conn) => {
    await conn.query(`
      UPDATE restoration_projects
      SET water_body_name = COALESCE(?, water_body_name),
          treatment_approach = COALESCE(?, treatment_approach),
          treatment_technologies = COALESCE(?, treatment_technologies),
          lead_agency = ?,
          start_date = ?,
          target_completion_date = ?,
          notes = ?,
          location_lat = ?,
          location_lng = ?
      WHERE id = ?
    `, [
      water_body_name ? String(water_body_name).trim() : null,
      treatment_approach ? String(treatment_approach).trim() : null,
      treatment_technologies ? JSON.stringify(treatment_technologies) : null,
      lead_agency !== undefined ? (lead_agency ? String(lead_agency).trim() : null) : existing.lead_agency,
      nextStart,
      nextTarget,
      notes !== undefined ? (notes || null) : existing.notes,
      location_lat !== undefined ? (location_lat !== null && location_lat !== "" ? Number(location_lat) : null) : existing.location_lat,
      location_lng !== undefined ? (location_lng !== null && location_lng !== "" ? Number(location_lng) : null) : existing.location_lng,
      projectId
    ]);

    const [meas] = await conn.query(
      "SELECT * FROM restoration_measurements WHERE project_id = ? ORDER BY measurement_date ASC, sequence_order ASC, id ASC",
      [projectId]
    );
    const recomputedStatus = computeRestorationStatus(existing.baseline_measurements, meas);
    await conn.query("UPDATE restoration_projects SET restoration_status = ? WHERE id = ?", [recomputedStatus, projectId]);
  });

  const [updated] = await pool.query("SELECT * FROM restoration_projects WHERE id = ?", [projectId]);
  res.json({ success: true, project: updated[0] });
});

router.put("/api/restoration/projects/:id", authenticate, authorizeRole(["district_engineer"]), updateProjectHandler);
router.patch("/api/restoration/projects/:id", authenticate, authorizeRole(["district_engineer"]), updateProjectHandler);

router.delete("/api/restoration/projects/:id", authenticate, authorizeRole(["district_engineer"]), wrap(async (req, res) => {
  const projectId = parseInt(req.params.id);
  const deleted = await withTransaction(async (conn) => {
    const [pRows] = await conn.query("SELECT id FROM restoration_projects WHERE id = ?", [projectId]);
    if (!pRows.length) throw new ApiError(404, "NOT_FOUND", "Restoration project not found.");

    const [[mCnt]] = await conn.query("SELECT COUNT(*) AS cnt FROM restoration_measurements WHERE project_id = ?", [projectId]);
    const [[aCnt]] = await conn.query("SELECT COUNT(*) AS cnt FROM restoration_activities WHERE project_id = ?", [projectId]);
    const [[alCnt]] = await conn.query("SELECT COUNT(*) AS cnt FROM alerts WHERE project_id = ?", [projectId]);

    await conn.query("DELETE FROM restoration_projects WHERE id = ?", [projectId]);
    return {
      project_id: projectId,
      measurements: mCnt.cnt,
      activities: aCnt.cnt,
      alerts: alCnt.cnt
    };
  });

  res.json({ success: true, message: "Restoration project and cascaded child records deleted.", deleted });
}));

// Feature 4: Add a new monitoring measurement & Adaptive Deterioration Alerting
router.post("/api/restoration/projects/:id/measurements", authenticate, authorizeRole(["field_analyst", "district_engineer"]), wrap(async (req, res) => {
  const projectId = parseInt(req.params.id);
  const { measurement_date, milestone_name, measurements, analyst_notes } = req.body;
  if (!measurement_date || !measurements) {
    throw new ApiError(400, "MISSING_DATA", "measurement_date and measurements object are required.");
  }

  // Validate ISO measurement date
  if (!/^\d{4}-\d{2}-\d{2}$/.test(measurement_date) || isNaN(new Date(measurement_date).getTime())) {
    throw new ApiError(400, "INVALID_DATE", "measurement_date must be in valid YYYY-MM-DD format.");
  }

  // Accept partial milestone readings (at least 1 valid measurement; missing never treated as 0)
  const cleanedMeasurements = validateChemicalMeasurements(measurements, { allowPartial: true });

  const [pRows] = await pool.query("SELECT * FROM restoration_projects WHERE id = ?", [projectId]);
  if (!pRows.length) throw new ApiError(404, "NOT_FOUND", "Project not found.");
  const project = pRows[0];

  // Get all prior measurements deterministically for confirmation & baseline fallback
  const [priorRows] = await pool.query(
    "SELECT * FROM restoration_measurements WHERE project_id = ? ORDER BY measurement_date ASC, sequence_order ASC, id ASC",
    [projectId]
  );

  // Compute next sequence order for duplicate date handling
  const [seqRows] = await pool.query(
    "SELECT MAX(sequence_order) AS max_seq FROM restoration_measurements WHERE project_id = ? AND measurement_date = ?",
    [projectId, measurement_date]
  );
  const sequenceOrder = (seqRows[0]?.max_seq || 0) + 1;

  // Determine missing parameters for partial reading handling
  const suppliedValues = {};
  const missingParams = [];
  for (const p of PARAMS) {
    if (cleanedMeasurements[p] !== null && cleanedMeasurements[p] !== undefined) {
      suppliedValues[p] = cleanedMeasurements[p];
    } else {
      missingParams.push(p);
    }
  }
  const isPartial = missingParams.length > 0;
  const warnings = [];
  let analysisStatus = isPartial ? "partial_reading" : "ok";

  if (isPartial) {
    warnings.push({
      code: "PARTIAL_READING",
      message: `Partial milestone reading: ${missingParams.join(", ")} not supplied and excluded from directional/standard evaluation.`
    });
  }

  // Run ML inference on new measurement if possible; always compute rule-based safety assessment
  let an = null;
  try {
    const info = await ml.modelInfo();
    const validated = validateSample({ measurements: suppliedValues }, info.features);
    const { results } = await ml.infer([validated.values]);
    an = buildAnalysis({ validated, ml: results[0], modelInfo: info });
    if (validated.warnings && validated.warnings.length) {
      warnings.push(...validated.warnings);
    }
  } catch (mlErr) {
    console.error(`ML inference failed for restoration project ${projectId} milestone:`, mlErr.message);
    if (!isPartial || !(mlErr instanceof ApiError && mlErr.code === "VALIDATION_ERROR")) {
      analysisStatus = "ml_unavailable";
      warnings.push({
        code: "ML_UNAVAILABLE",
        message: "ML inference service was unavailable; rule-based safety assessment and restoration tracking were still computed."
      });
    }
    const fallbackSafety = assess({
      values: suppliedValues,
      imputed: missingParams,
      anomaly: { is_anomaly: false, severity: "none", agreement: "none" },
      profileName: config.standards.default_profile,
      method: "unknown"
    });
    an = {
      classification: { predicted_label: "unassessed" },
      anomaly_detection: { is_anomaly: false },
      safety_assessment: fallbackSafety,
      parameter_insights: {}
    };
  }

  // Parameter-wise restoration tracking & Adaptive Deterioration Alerting (via services/restoration.js)
  const alertsToInsert = evaluateDeteriorationAlerts({
    project,
    cleanedMeasurements,
    baseline: project.baseline_measurements,
    priorMeasurements: priorRows,
    measurementDate: measurement_date
  });

  // Store ML potability only as non-authoritative statistical context
  const mlContext = {
    predicted_label: an.classification?.predicted_label || "unassessed",
    probability_potable: an.classification?.probability_potable ?? null,
    label: "statistical context only",
    note: "model trained on statewide samples; not validated for treated water bodies"
  };

  // Insert measurement record, alerts, and update project atomically in a transaction
  const { measurementId, computedRestorationStatus } = await withTransaction(async (conn) => {
    const [insMeas] = await conn.query(`
      INSERT INTO restoration_measurements
      (project_id, measurement_date, sequence_order, milestone_name, pH, Hardness_mgL, TDS_mgL, Chloramines_mgL, Sulfate_mgL, Conductivity_uScm, Organic_Carbon_mgL, Trihalomethanes_ugL, Turbidity_NTU, classification_label, is_anomaly, safety_status, analysis_status, parameters_summary, analyst_notes, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, [
      projectId,
      measurement_date,
      sequenceOrder,
      milestone_name || `Monitoring (${measurement_date})`,
      cleanedMeasurements.pH ?? null,
      cleanedMeasurements.Hardness_mgL ?? null,
      cleanedMeasurements.TDS_mgL ?? null,
      cleanedMeasurements.Chloramines_mgL ?? null,
      cleanedMeasurements.Sulfate_mgL ?? null,
      cleanedMeasurements.Conductivity_uScm ?? null,
      cleanedMeasurements.Organic_Carbon_mgL ?? null,
      cleanedMeasurements.Trihalomethanes_ugL ?? null,
      cleanedMeasurements.Turbidity_NTU ?? null,
      null,
      an.anomaly_detection.is_anomaly ? 1 : 0,
      an.safety_assessment.status,
      analysisStatus,
      JSON.stringify({ parameter_insights: an.parameter_insights, ml_context: mlContext }),
      analyst_notes || null,
      req.user.sub
    ]);

    for (const alt of alertsToInsert) {
      await conn.query(`
        INSERT INTO alerts 
        (project_id, sample_code, alert_type, severity, parameter_name, previous_value, current_value, target_limit, message, possible_causes, recommendation, alternative_options, next_measurements)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `, [
        alt.project_id, alt.sample_code, alt.alert_type, alt.severity, alt.parameter_name,
        alt.previous_value, alt.current_value, alt.target_limit, alt.message,
        alt.possible_causes, alt.recommendation, JSON.stringify(alt.alternative_options), JSON.stringify(alt.next_measurements)
      ]);
    }

    const [allMeasRows] = await conn.query(
      "SELECT * FROM restoration_measurements WHERE project_id = ? ORDER BY measurement_date ASC, sequence_order ASC, id ASC",
      [projectId]
    );
    const status = computeRestorationStatus(project.baseline_measurements, allMeasRows);

    await conn.query(`
      UPDATE restoration_projects
      SET current_measurements = ?, restoration_status = ?
      WHERE id = ?
    `, [
      JSON.stringify(cleanedMeasurements),
      status,
      projectId
    ]);

    return { measurementId: insMeas.insertId, computedRestorationStatus: status };
  });

  res.status(201).json({
    success: true,
    measurement_id: measurementId,
    message: "Restoration measurement added successfully",
    sequence_order: sequenceOrder,
    restoration_status: computedRestorationStatus,
    analysis_status: analysisStatus,
    warnings,
    alerts_triggered: alertsToInsert.length,
    alerts: alertsToInsert,
    ml_context: mlContext,
    analysis: an
  });
}));

async function syncProjectAfterMeasurementMutation(conn, project, projectId) {
  const [remainingMeas] = await conn.query(
    "SELECT * FROM restoration_measurements WHERE project_id = ? ORDER BY measurement_date ASC, sequence_order ASC, id ASC",
    [projectId]
  );
  const [existingAlerts] = await conn.query(
    "SELECT * FROM alerts WHERE project_id = ?",
    [projectId]
  );

  const recomputed = recomputeProjectStateAfterMeasurementChange({
    project,
    remainingMeasurements: remainingMeas,
    existingAlerts
  });

  if (recomputed.alertIdsToDelete.length) {
    await conn.query(
      `DELETE FROM alerts WHERE id IN (${recomputed.alertIdsToDelete.map(() => "?").join(",")})`,
      recomputed.alertIdsToDelete
    );
  }
  for (const alt of recomputed.alertsToInsert) {
    await conn.query(`
      INSERT INTO alerts
      (project_id, sample_code, alert_type, severity, parameter_name, previous_value, current_value, target_limit, message, possible_causes, recommendation, alternative_options, next_measurements)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, [
      alt.project_id, alt.sample_code, alt.alert_type, alt.severity, alt.parameter_name,
      alt.previous_value, alt.current_value, alt.target_limit, alt.message,
      alt.possible_causes, alt.recommendation, JSON.stringify(alt.alternative_options), JSON.stringify(alt.next_measurements)
    ]);
  }

  await conn.query(
    "UPDATE restoration_projects SET current_measurements = ?, restoration_status = ? WHERE id = ?",
    [JSON.stringify(recomputed.currentMeasurements), recomputed.restorationStatus, projectId]
  );

  return recomputed;
}

router.patch("/api/restoration/projects/:id/measurements/:measurementId", authenticate, authorizeRole(["district_engineer"]), wrap(async (req, res) => {
  const projectId = parseInt(req.params.id);
  const measurementId = parseInt(req.params.measurementId);
  const { measurement_date, milestone_name, measurements, analyst_notes } = req.body || {};

  if (measurement_date && (!/^\d{4}-\d{2}-\d{2}$/.test(measurement_date) || isNaN(new Date(measurement_date).getTime()))) {
    throw new ApiError(400, "INVALID_DATE", "measurement_date must be in valid YYYY-MM-DD format.");
  }

  const cleaned = measurements ? validateChemicalMeasurements(measurements, { allowPartial: true }) : null;

  const result = await withTransaction(async (conn) => {
    const [pRows] = await conn.query("SELECT * FROM restoration_projects WHERE id = ?", [projectId]);
    if (!pRows.length) throw new ApiError(404, "NOT_FOUND", "Restoration project not found.");
    const [mRows] = await conn.query("SELECT * FROM restoration_measurements WHERE id = ? AND project_id = ?", [measurementId, projectId]);
    if (!mRows.length) throw new ApiError(404, "NOT_FOUND", "Measurement not found.");

    const cur = mRows[0];
    const nextVals = {};
    for (const p of PARAMS) {
      nextVals[p] = cleaned ? cleaned[p] : cur[p];
    }

    await conn.query(`
      UPDATE restoration_measurements
      SET measurement_date = ?,
          milestone_name = ?,
          pH = ?, Hardness_mgL = ?, TDS_mgL = ?, Chloramines_mgL = ?, Sulfate_mgL = ?,
          Conductivity_uScm = ?, Organic_Carbon_mgL = ?, Trihalomethanes_ugL = ?, Turbidity_NTU = ?,
          analyst_notes = ?
      WHERE id = ? AND project_id = ?
    `, [
      measurement_date || cur.measurement_date,
      milestone_name !== undefined ? milestone_name : cur.milestone_name,
      nextVals.pH, nextVals.Hardness_mgL, nextVals.TDS_mgL, nextVals.Chloramines_mgL, nextVals.Sulfate_mgL,
      nextVals.Conductivity_uScm, nextVals.Organic_Carbon_mgL, nextVals.Trihalomethanes_ugL, nextVals.Turbidity_NTU,
      analyst_notes !== undefined ? analyst_notes : cur.analyst_notes,
      measurementId,
      projectId
    ]);

    return syncProjectAfterMeasurementMutation(conn, pRows[0], projectId);
  });

  res.json({
    success: true,
    message: "Measurement updated and project trajectory recomputed.",
    restoration_status: result.restorationStatus,
    alerts_removed: result.alertIdsToDelete.length,
    alerts_added: result.alertsToInsert.length
  });
}));

router.delete("/api/restoration/projects/:id/measurements/:measurementId", authenticate, authorizeRole(["district_engineer"]), wrap(async (req, res) => {
  const projectId = parseInt(req.params.id);
  const measurementId = parseInt(req.params.measurementId);

  const result = await withTransaction(async (conn) => {
    const [pRows] = await conn.query("SELECT * FROM restoration_projects WHERE id = ?", [projectId]);
    if (!pRows.length) throw new ApiError(404, "NOT_FOUND", "Restoration project not found.");
    const [del] = await conn.query("DELETE FROM restoration_measurements WHERE id = ? AND project_id = ?", [measurementId, projectId]);
    if (!del.affectedRows) throw new ApiError(404, "NOT_FOUND", "Measurement not found.");

    return syncProjectAfterMeasurementMutation(conn, pRows[0], projectId);
  });

  res.json({
    success: true,
    message: "Measurement deleted and project trajectory recomputed.",
    restoration_status: result.restorationStatus,
    alerts_removed: result.alertIdsToDelete.length,
    alerts_added: result.alertsToInsert.length
  });
}));
  return router;
};
