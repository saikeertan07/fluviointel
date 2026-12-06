const express = require("express");
const path = require("path");
const multer = require("multer");
const pool = require("../db/pool");
const ml = require("../services/mlClient");
const authenticate = (req, _res, next) => {
  req.user = { id: 1, role: "district_engineer", full_name: "System Operator" };
  next();
};
const authorizeRole = () => (_req, _res, next) => next();
const { ApiError } = require("../services/errors");
const { validateSample } = require("../services/validation");
const { buildAnalysis } = require("../services/analysis");
const { summarizeFalseAlarms, getCachedFullDatasetFalseAlarms } = require("../services/falseAlarms");

const PARAMS = [
  "pH", "Hardness_mgL", "TDS_mgL", "Chloramines_mgL", "Sulfate_mgL",
  "Conductivity_uScm", "Organic_Carbon_mgL", "Trihalomethanes_ugL", "Turbidity_NTU"
];
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const isCsv = file.mimetype === "text/csv" ||
      file.mimetype === "application/vnd.ms-excel" ||
      file.mimetype === "text/plain" ||
      path.extname(file.originalname).toLowerCase() === ".csv";
    if (isCsv) cb(null, true);
    else cb(new Error("Only CSV files are permitted for batch water quality upload."));
  }
});

module.exports = function createAnalyticsRouter() {
  const router = express.Router();
router.get("/api/data", async (_req, res) => {
  try {
    const districtId = _req.query.district_id ? parseInt(_req.query.district_id, 10) : null;
    const [metaRows] = await pool.query("SELECT meta_key, meta_value FROM dataset_meta");
    const meta = {};
    for (const row of metaRows) meta[row.meta_key] = row.meta_value;

    const months = JSON.parse(meta.months || "[]");
    const params = JSON.parse(meta.params || JSON.stringify(PARAMS));
    const period = JSON.parse(meta.period || "{}");
    const rows_total = Number(meta.rows_total || 0);
    const overall_potable_pct = Number(meta.overall_potable_pct || 0);

    const [overallRows] = await pool.query("SELECT param_name, mean_val FROM overall_stats");
    const overall = {};
    for (const row of overallRows) overall[row.param_name] = row.mean_val;

    const [locRows] = await pool.query(`
      SELECT
        ls.id AS location_id,
        d.name AS district_name,
        d.lat,
        d.lng,
        ws.source_key,
        ls.sample_count,
        ls.potable_pct
      FROM location_summaries ls
      JOIN districts d ON d.id = ls.district_id
      JOIN water_sources ws ON ws.id = ls.source_id
      ${districtId ? "WHERE d.id = ?" : ""}
      ORDER BY d.name, ws.source_key
    `, districtId ? [districtId] : []);

    const [statRows] = await pool.query(`
      SELECT location_id, param_name, mean_val, min_val, max_val, p05_val, p95_val
      FROM location_param_stats
    `);

    const statsByLoc = {};
    for (const s of statRows) {
      if (!statsByLoc[s.location_id]) statsByLoc[s.location_id] = {};
      statsByLoc[s.location_id][s.param_name] = {
        mean: s.mean_val,
        min: s.min_val,
        max: s.max_val,
        p05: s.p05_val,
        p95: s.p95_val
      };
    }

    const [monthlyRows] = await pool.query(`
      SELECT
        location_id, month_ym, sample_count, potable_pct,
        pH, Hardness_mgL, TDS_mgL, Chloramines_mgL, Sulfate_mgL,
        Conductivity_uScm, Organic_Carbon_mgL, Trihalomethanes_ugL, Turbidity_NTU
      FROM location_monthly_readings
      ORDER BY location_id, month_ym
    `);

    const monthlyByLoc = {};
    for (const m of monthlyRows) {
      if (!monthlyByLoc[m.location_id]) {
        monthlyByLoc[m.location_id] = { n: [], potable_pct: [] };
        for (const p of PARAMS) monthlyByLoc[m.location_id][p] = [];
      }
      const target = monthlyByLoc[m.location_id];
      target.n.push(m.sample_count);
      target.potable_pct.push(m.potable_pct);
      for (const p of PARAMS) target[p].push(m[p]);
    }

    const districts = {};
    for (const loc of locRows) {
      if (!districts[loc.district_name]) {
        districts[loc.district_name] = {
          lat: loc.lat,
          lng: loc.lng,
          sources: {},
        };
      }
      districts[loc.district_name].sources[loc.source_key] = {
        n: loc.sample_count,
        potable_pct: loc.potable_pct,
        stats: statsByLoc[loc.location_id] || {},
        monthly: monthlyByLoc[loc.location_id] || { n: [], potable_pct: [] },
      };
    }

    if (districtId && Object.keys(districts).length === 0) {
      const [[dRow]] = await pool.query("SELECT name, lat, lng FROM districts WHERE id = ?", [districtId]);
      if (dRow && dRow.lat != null && dRow.lng != null) {
        districts[dRow.name] = { lat: dRow.lat, lng: dRow.lng, sources: {} };
      }
    }

    for (const d of Object.values(districts)) {
      const srcList = Object.values(d.sources);
      const totalN = srcList.reduce((acc, s) => acc + (s.n || 0), 0);
      const potN = srcList.reduce((acc, s) => acc + ((s.n || 0) * (s.potable_pct || 0) / 100), 0);
      d.n = totalN;
      d.potable_pct = totalN > 0 ? Number((potN / totalN * 100).toFixed(2)) : 0;
    }

    res.json({
      months,
      params,
      rows_total,
      period,
      overall,
      overall_potable_pct,
      districts,
    });
  } catch (err) {
    console.error("GET /api/data error:", err);
    res.status(500).json({ error: "Failed to load water quality data from MySQL" });
  }
});

/* ==========================================================================
   DASHBOARD STATS & OVERVIEW API
   ========================================================================== */
router.get("/api/dashboard/stats", async (_req, res) => {
  try {
    const districtId = _req.query.district_id ? parseInt(_req.query.district_id, 10) : null;
    let totalSamples = 0;
    let goodSamples = 0;
    let poorSamples = 0;

    if (districtId) {
      const [[distSum]] = await pool.query(
        "SELECT COALESCE(SUM(sample_count), 0) AS total_samples, COALESCE(SUM(ROUND(sample_count * potable_pct / 100)), 0) AS good_samples FROM location_summaries WHERE district_id = ?",
        [districtId]
      );
      totalSamples = Number(distSum?.total_samples || 0);
      goodSamples = Number(distSum?.good_samples || 0);
      poorSamples = Math.max(0, totalSamples - goodSamples);
    } else {
      const [[metaTotalRow]] = await pool.query("SELECT meta_value FROM dataset_meta WHERE meta_key = 'rows_total'");
      totalSamples = metaTotalRow ? parseInt(metaTotalRow.meta_value) : 38500;
      const [[potablePctRow]] = await pool.query("SELECT meta_value FROM dataset_meta WHERE meta_key = 'overall_potable_pct'");
      const potablePct = potablePctRow ? parseFloat(potablePctRow.meta_value) : 24.8;
      goodSamples = Math.round(totalSamples * (potablePct / 100));
      poorSamples = totalSamples - goodSamples;
    }

    const [[distCountRow]] = districtId
      ? [[{ district_count: 1 }]]
      : await pool.query("SELECT COUNT(*) AS district_count FROM districts");
    const [[srcCountRow]] = await pool.query("SELECT COUNT(*) AS source_count FROM water_sources");
    const [[restorationCountRow]] = await pool.query(
      "SELECT COUNT(*) AS restoration_count FROM restoration_projects WHERE status IN ('Treatment in progress', 'Monitoring in progress', 'Assessment pending', 'Verification pending', 'Planned', 'active')" + (districtId ? " AND district_id = ?" : ""),
      districtId ? [districtId] : []
    );
    const [[improvingCountRow]] = await pool.query(
      "SELECT COUNT(*) AS improving_count FROM restoration_projects WHERE restoration_status IN ('Improving', 'Target Met')" + (districtId ? " AND district_id = ?" : ""),
      districtId ? [districtId] : []
    );
    const [[deterioratingCountRow]] = await pool.query(
      "SELECT COUNT(*) AS deteriorating_count FROM restoration_projects WHERE (restoration_status = 'Deteriorating' OR id IN (SELECT DISTINCT project_id FROM alerts WHERE is_resolved = 0))" + (districtId ? " AND district_id = ?" : ""),
      districtId ? [districtId] : []
    );
    const [[activeAlertsRow]] = await pool.query(
      districtId
        ? "SELECT COUNT(*) AS active_alerts FROM alerts WHERE is_resolved = 0 AND project_id IN (SELECT id FROM restoration_projects WHERE district_id = ?)"
        : "SELECT COUNT(*) AS active_alerts FROM alerts WHERE is_resolved = 0",
      districtId ? [districtId] : []
    );

    // Parameter distribution means from overall_stats
    const [overallStats] = await pool.query("SELECT param_name, mean_val FROM overall_stats");
    const paramAvgs = {};
    overallStats.forEach(r => { paramAvgs[`avg_${r.param_name.replace(/_(mgL|ugL|uScm|NTU)$/, "")}`] = r.mean_val; });

    // District-wise distribution
    const [districtDist] = await pool.query(`
      SELECT 
        d.name,
        SUM(ls.sample_count) as sample_count,
        ROUND(AVG(ls.potable_pct), 1) as potability_pct
      FROM districts d
      LEFT JOIN location_summaries ls ON ls.district_id = d.id
      GROUP BY d.id, d.name
      ORDER BY sample_count DESC
    `);

    // Source-wise distribution
    const [sourceDist] = await pool.query(`
      SELECT 
        ws.label,
        ws.source_key,
        ws.color,
        SUM(ls.sample_count) as sample_count,
        ROUND(AVG(ls.potable_pct), 1) as potability_pct
      FROM water_sources ws
      LEFT JOIN location_summaries ls ON ls.source_id = ws.id
      GROUP BY ws.id, ws.label, ws.source_key, ws.color
      ORDER BY sample_count DESC
    `);

    res.json({
      success: true,
      kpis: {
        total_samples: totalSamples,
        good_quality: goodSamples,
        poor_quality: poorSamples,
        anomalous_estimate: Math.round(totalSamples * 0.02),
        active_restorations: restorationCountRow.restoration_count || 0,
        improving_restorations: improvingCountRow.improving_count || 0,
        deteriorating_restorations: deterioratingCountRow.deteriorating_count || 0,
        active_alerts: activeAlertsRow.active_alerts || 0,
        districts_count: distCountRow.district_count || 33,
        sources_count: srcCountRow.source_count || 5
      },
      parameter_averages: paramAvgs,
      district_distribution: districtDist,
      source_distribution: sourceDist
    });
  } catch (err) {
    console.error("GET /api/dashboard/stats error:", err);
    res.status(500).json({ success: false, error: "Failed to fetch dashboard statistics." });
  }
});

/* ==========================================================================
   ANALYTICS & SCIENTIFIC CHARTS DATA API (LIVE FROM MYSQL & ML)
   ========================================================================== */
const SQL_HISTORICAL_ALL = `
  SELECT 
    month_ym,
    SUM(sample_count) AS sample_count,
    ROUND(SUM(potable_pct * sample_count) / SUM(sample_count), 2) AS potability_pct
  FROM location_monthly_readings
  GROUP BY month_ym
  ORDER BY month_ym ASC
`;

const SQL_HISTORICAL_DISTRICT = `
  SELECT 
    lmr.month_ym,
    SUM(lmr.sample_count) AS sample_count,
    ROUND(SUM(lmr.potable_pct * lmr.sample_count) / SUM(lmr.sample_count), 2) AS potability_pct
  FROM location_monthly_readings lmr
  JOIN location_summaries ls ON lmr.location_id = ls.id
  JOIN districts d ON ls.district_id = d.id
  WHERE d.name = ?
  GROUP BY lmr.month_ym
  ORDER BY lmr.month_ym ASC
`;

router.get("/api/analytics/historical-trend", async (req, res) => {
  try {
    const { district } = req.query;
    const hasDistrict = Boolean(district && district !== "All" && district !== "All Districts");
    const [rows] = await pool.query(
      hasDistrict ? SQL_HISTORICAL_DISTRICT : SQL_HISTORICAL_ALL,
      hasDistrict ? [district] : []
    );
    res.json({ success: true, trend: rows });
  } catch (err) {
    console.error("GET /api/analytics/historical-trend error:", err);
    res.status(500).json({ success: false, error: "Failed to fetch historical trend." });
  }
});

router.get("/api/analytics/clusters", async (_req, res) => {
  try {
    const [rows] = await pool.query(`
      SELECT 
        cluster_id,
        COUNT(*) AS count,
        ROUND(AVG(probability_potable) * 100, 1) AS avg_potable_pct,
        ROUND(AVG(pc1), 3) AS avg_pc1,
        ROUND(AVG(pc2), 3) AS avg_pc2
      FROM sample_analyses
      GROUP BY cluster_id
      ORDER BY cluster_id ASC
    `);
    res.json({ success: true, clusters: rows });
  } catch (err) {
    console.error("GET /api/analytics/clusters error:", err);
    res.status(500).json({ success: false, error: "Failed to fetch cluster analytics." });
  }
});

router.get("/api/analytics/anomalies", async (_req, res) => {
  try {
    const [rows] = await pool.query(`
      SELECT 
        anomaly_agreement,
        COUNT(*) AS count
      FROM sample_analyses
      WHERE is_anomaly = 1
      GROUP BY anomaly_agreement
    `);
    if (rows && rows.length > 0) {
      return res.json({ success: true, agreements: rows, source: "sample_analyses" });
    }
    const full = getCachedFullDatasetFalseAlarms();
    if (full && full.agreement_counts) {
      const agreements = Object.entries(full.agreement_counts).map(([anomaly_agreement, count]) => ({
        anomaly_agreement,
        count,
      }));
      return res.json({ success: true, agreements, source: full.source });
    }
    res.json({ success: true, agreements: [], source: "sample_analyses" });
  } catch (err) {
    console.error("GET /api/analytics/anomalies error:", err);
    res.status(500).json({ success: false, error: "Failed to fetch anomaly analytics." });
  }
});

router.get("/api/analytics/false-alarms", async (_req, res) => {
  try {
    const full = getCachedFullDatasetFalseAlarms();
    if (full) {
      return res.json({ success: true, ...full });
    }

    const [saRows] = await pool.query(`
      SELECT
        sa.sample_code,
        sa.district_name,
        sa.water_source,
        sa.input_measurements,
        sa.predicted_label,
        sa.is_anomaly,
        sa.anomaly_agreement,
        sa.anomaly_severity,
        ws.measurement_method
      FROM sample_analyses sa
      LEFT JOIN water_samples ws ON sa.sample_id = ws.id
      ORDER BY sa.id DESC
      LIMIT 5000
    `);

    const parsedRows = saRows.map((r) => {
      let meas = {};
      try {
        meas = typeof r.input_measurements === "string" ? JSON.parse(r.input_measurements) : (r.input_measurements || {});
      } catch {
        meas = {};
      }
      return {
        sample_code: r.sample_code,
        district_name: r.district_name,
        water_source: r.water_source,
        measurements: meas,
        predicted_label: r.predicted_label,
        is_anomaly: Boolean(r.is_anomaly),
        anomaly_agreement: r.anomaly_agreement,
        anomaly_severity: r.anomaly_severity,
        measurement_method: r.measurement_method || "field_sensor",
      };
    });

    const featureStats = {};
    for (const p of PARAMS) {
      const vals = parsedRows.map((r) => Number(r.measurements[p])).filter((v) => Number.isFinite(v));
      if (vals.length > 1) {
        const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
        const variance = vals.reduce((a, b) => a + (b - mean) ** 2, 0) / vals.length;
        featureStats[p] = { mean, std: Math.sqrt(variance) || 1 };
      }
    }

    const summary = summarizeFalseAlarms(parsedRows, featureStats);
    res.json({
      success: true,
      ...summary,
      scored_samples: summary.total_evaluated,
      total_dataset_rows: summary.total_evaluated,
      dataset_potable_share: null,
      metadata_systemic_parameters: summary.systemic_exceedance_parameters,
      source: "sample_analyses",
    });
  } catch (err) {
    console.error("GET /api/analytics/false-alarms error:", err);
    res.status(500).json({ success: false, error: "Failed to compute false-alarm investigation summary." });
  }
});

const SQL_DEEP_TREND_ALL = `
  SELECT lmr.month_ym, ROUND(AVG(lmr.potable_pct), 1) as potability_pct
  FROM location_monthly_readings lmr
  JOIN location_summaries ls ON ls.id = lmr.location_id
  JOIN water_sources ws ON ws.id = ls.source_id
  WHERE ws.source_key = ?
  GROUP BY lmr.month_ym
  ORDER BY lmr.month_ym ASC
`;

const SQL_DEEP_TREND_DISTRICT = `
  SELECT lmr.month_ym, ROUND(AVG(lmr.potable_pct), 1) as potability_pct
  FROM location_monthly_readings lmr
  JOIN location_summaries ls ON ls.id = lmr.location_id
  JOIN districts d ON d.id = ls.district_id
  JOIN water_sources ws ON ws.id = ls.source_id
  WHERE ws.source_key = ? AND d.name = ?
  GROUP BY lmr.month_ym
  ORDER BY lmr.month_ym ASC
`;

router.get("/api/analytics/deep-trends", async (req, res) => {
  try {
    const { district } = req.query;
    const hasDistrict = Boolean(district && district !== "All" && district !== "All Districts");
    const [tapRows] = await pool.query(
      hasDistrict ? SQL_DEEP_TREND_DISTRICT : SQL_DEEP_TREND_ALL,
      hasDistrict ? ["Municipal_Tap", district] : ["Municipal_Tap"]
    );
    const [lakeRows] = await pool.query(
      hasDistrict ? SQL_DEEP_TREND_DISTRICT : SQL_DEEP_TREND_ALL,
      hasDistrict ? ["Lake", district] : ["Lake"]
    );
    res.json({ success: true, tap: tapRows, lake: lakeRows });
  } catch (err) {
    console.error("GET /api/analytics/deep-trends error:", err);
    res.status(500).json({ success: false, error: "Failed to fetch deep trends." });
  }
});

const SQL_SAMPLES_COUNT = `
  SELECT COUNT(*) as total 
  FROM water_samples ws 
  LEFT JOIN districts d ON d.id = ws.district_id 
  WHERE (? IS NULL OR ws.district_id = ?) 
    AND (? IS NULL OR ws.water_source_id = ?) 
    AND (? IS NULL OR ws.sample_code LIKE ? OR d.name LIKE ?)
`;

const SQL_SAMPLES_SELECT = `
  SELECT 
    ws.id, ws.sample_code, ws.sample_name, ws.sampling_date, ws.measurement_method,
    ws.pH, ws.Hardness_mgL, ws.TDS_mgL, ws.Chloramines_mgL, ws.Sulfate_mgL,
    ws.Conductivity_uScm, ws.Organic_Carbon_mgL, ws.Trihalomethanes_ugL, ws.Turbidity_NTU,
    ws.potability_ground_truth,
    d.id as district_id, d.name as district_name,
    src.id as water_source_id, src.label as source_label, src.source_key
  FROM water_samples ws
  LEFT JOIN districts d ON d.id = ws.district_id
  LEFT JOIN water_sources src ON src.id = ws.water_source_id
  WHERE (? IS NULL OR ws.district_id = ?) 
    AND (? IS NULL OR ws.water_source_id = ?) 
    AND (? IS NULL OR ws.sample_code LIKE ? OR d.name LIKE ?)
  ORDER BY ws.id ASC
  LIMIT ? OFFSET ?
`;

/* ==========================================================================
   WATER SAMPLES DIRECTORY
   ========================================================================== */
router.get("/api/samples", async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 25));
    const offset = (page - 1) * limit;
    const districtId = req.query.district_id ? parseInt(req.query.district_id, 10) : null;
    const sourceId = req.query.source_id ? parseInt(req.query.source_id, 10) : null;
    const search = req.query.search ? req.query.search.trim() : null;
    const searchParam = search ? `%${search}%` : null;

    const filterParams = [
      districtId, districtId,
      sourceId, sourceId,
      searchParam, searchParam, searchParam
    ];

    const [[countRow]] = await pool.query(SQL_SAMPLES_COUNT, filterParams);

    const [rows] = await pool.query(SQL_SAMPLES_SELECT, [
      ...filterParams,
      limit,
      offset
    ]);

    res.json({
      success: true,
      total: countRow.total,
      page,
      limit,
      total_pages: Math.ceil(countRow.total / limit),
      samples: rows
    });
  } catch (err) {
    console.error("GET /api/samples error:", err);
    res.status(500).json({ success: false, error: "Failed to fetch water samples." });
  }
});

// Upload and process bulk CSV
router.post("/api/batch-upload", authenticate, authorizeRole(["field_analyst", "district_engineer"]), upload.single("csv_file"), wrap(async (req, res) => {
  if (!req.file) throw new ApiError(400, "FILE_MISSING", "Please upload a CSV file.");
  const content = req.file.buffer.toString("utf8");
  const lines = content.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  if (lines.length < 2) throw new ApiError(400, "EMPTY_FILE", "CSV must have a header row and at least 1 data row.");

  const headers = lines[0].split(",").map(h => h.trim());
  const samples = [];
  const errors = [];

  for (let i = 1; i < lines.length && i <= 200; i++) {
    const row = lines[i].split(",").map(c => c.trim());
    const m = {};
    headers.forEach((h, idx) => {
      const val = row[idx];
      if (val !== undefined && val !== "") {
        const num = Number(val);
        m[h] = isNaN(num) ? val : num;
      }
    });
    samples.push({
      sample_id: m.Sample_ID || m.sample_id || `CSV-ROW-${i}`,
      measurements: m,
      district: m.District || m.district || "Telangana",
      water_source: m.Water_Source || m.water_source || "Municipal_Tap"
    });
  }

  const info = await ml.modelInfo();
  const validSlots = [];
  samples.forEach((s, idx) => {
    try {
      const v = validateSample(s, info.features);
      validSlots.push({ index: idx, sample: s, validated: v });
    } catch (e) {
      errors.push({ index: idx, sample_id: s.sample_id, error: e.message });
    }
  });

  if (!validSlots.length) {
    return res.status(422).json({ error: "No valid samples found in CSV.", details: errors });
  }

  const { results, model_version } = await ml.infer(validSlots.map(s => s.validated.values));

  const processed = validSlots.map((slot, i) => {
    const an = buildAnalysis({ validated: slot.validated, ml: results[i], modelInfo: info });
    const isPotable = an.classification.predicted_label === "potable";
    const isAnomaly = an.anomaly_detection.is_anomaly;
    let matrixCell = "Normal + Good";
    if (!isAnomaly && isPotable) matrixCell = "Normal + Good";
    else if (isAnomaly && isPotable) matrixCell = "Anomaly + Good";
    else if (!isAnomaly && !isPotable) matrixCell = "Normal + Poor";
    else if (isAnomaly && !isPotable) matrixCell = "Anomaly + Poor";

    return {
      sample_id: slot.sample.sample_id,
      measurements: slot.validated.values,
      analysis: an,
      matrix_cell: matrixCell
    };
  });

  const summary = {
    total_submitted: samples.length,
    processed_count: processed.length,
    rejected_count: errors.length,
    potable_count: processed.filter(p => p.analysis.classification.predicted_label === "potable").length,
    anomalous_count: processed.filter(p => p.analysis.anomaly_detection.is_anomaly).length,
    cluster_counts: processed.reduce((acc, p) => {
      const c = p.analysis.clustering.cluster_id;
      acc[c] = (acc[c] || 0) + 1;
      return acc;
    }, {})
  };

  res.json({
    success: true,
    summary,
    results: processed,
    errors,
    model_version
  });
}));

router.get("/api/reverse-geocode", async (req, res) => {
  const lat = Number(req.query.lat);
  const lng = Number(req.query.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return res.status(400).json({ success: false, error: "Valid lat and lng are required." });
  }
  try {
    const r = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=17&addressdetails=1&lat=${lat}&lon=${lng}`,
      {
        headers: { "User-Agent": "FluvioIntel-WaterChecker/1.0" },
        signal: AbortSignal.timeout(2500),
      }
    );
    if (!r.ok) return res.json({ success: true, label: null, city: null, address: null });
    const j = await r.json();
    const a = j.address || {};
    const place = j.name || a.road || a.neighbourhood || a.suburb || a.village || a.town || a.city || "";
    const city = a.city || a.town || a.village || a.state_district || a.county || "";
    res.json({
      success: true,
      label: [place, city && city !== place ? city : ""].filter(Boolean).join(", ") || null,
      city: city || null,
      address: j.display_name || null,
    });
  } catch {
    res.json({ success: true, label: null, city: null, address: null });
  }
});

router.get("/api/district-samples", async (req, res) => {
  const district = (req.query.district || "").trim();
  const source = (req.query.source || "").trim();
  if (!district || !source) {
    return res.status(400).json({ success: false, error: "district and source are required." });
  }
  try {
    const fs = require("fs");
    const path = require("path");
    const csvPath = path.join(__dirname, "..", "data", "telangana_water_quality_comprehensive.csv");
    const raw = fs.readFileSync(csvPath, "utf8");
    const lines = raw.split(/\r?\n/);
    const normSrc = source.toLowerCase().replace(/\s+/g, "_");
    const matches = [];
    const fallbackBySource = [];
    for (let i = 1; i < lines.length && matches.length < 50; i++) {
      const c = lines[i].split(",");
      if (c.length < 15) continue;
      const d = (c[2] || "").trim();
      const s = (c[3] || "").trim().toLowerCase().replace(/\s+/g, "_");
      if (s !== normSrc) continue;

      const rowObj = {
        sample_id: c[0],
        timestamp: c[1],
        district: d || district,
        water_source: c[3],
        pH: c[5],
        Hardness_mgL: c[6],
        TDS_mgL: c[7],
        Chloramines_mgL: c[8],
        Sulfate_mgL: c[9],
        Conductivity_uScm: c[10],
        Organic_Carbon_mgL: c[11],
        Trihalomethanes_ugL: c[12],
        Turbidity_NTU: c[13],
        potable: Number(c[14]) === 1
      };

      if (d.toLowerCase() === district.toLowerCase()) {
        matches.push(rowObj);
      } else if (fallbackBySource.length < 50) {
        fallbackBySource.push(rowObj);
      }
    }
    const finalSamples = matches.length > 0 ? matches : fallbackBySource;
    res.json({ success: true, district, source, count: finalSamples.length, samples: finalSamples });
  } catch (err) {
    console.error("GET /api/district-samples error:", err);
    res.status(500).json({ success: false, error: "Failed to load district source samples." });
  }
});

  return router;
};
