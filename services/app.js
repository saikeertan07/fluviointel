const crypto = require("crypto");
const express = require("express");
const config = require("./config");
const ml = require("./mlClient");
const { ApiError } = require("./errors");
const { validateSample } = require("./validation");
const { buildAnalysis } = require("./analysis");
const { getStandardRange } = require("./restoration");

const API_VERSION = "1.0.0";
const newId = () => "WS-" + crypto.randomBytes(4).toString("hex").toUpperCase();
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

/**
 * Shared analysis & inference router mounted by server.js.
 * Consolidates /api/analyze, /api/predict, /api/anomaly-detection, /api/batch-analyze, and /api/reference/pca.
 */
function createAnalysisRouter({ pool, authenticate, authorizeRole }) {
  const router = express.Router();
  const authMiddleware = authenticate && authorizeRole
    ? [authenticate, authorizeRole(["field_analyst", "district_engineer"])]
    : [];

  const meta = (modelVersion, extra = {}) => ({ api_version: API_VERSION, model_version: modelVersion, ...extra });

  async function prepare(input, features) {
    const validated = validateSample(input, features);
    return { validated, sampleId: validated.sampleId || newId() };
  }

  // ---- POST /api/analyze --------------------------------------------------------------
  router.post("/api/analyze", ...authMiddleware, wrap(async (req, res) => {
    const DEFAULT_FEATURES = [
      "pH", "Hardness_mgL", "TDS_mgL", "Chloramines_mgL",
      "Sulfate_mgL", "Conductivity_uScm", "Organic_Carbon_mgL",
      "Trihalomethanes_ugL", "Turbidity_NTU"
    ];
    let info;
    let mlAvailable = true;
    try {
      info = await ml.modelInfo();
    } catch (_err) {
      mlAvailable = false;
      info = { features: DEFAULT_FEATURES, model_version: "bis-fallback" };
    }
    const input = req.body;
    const { validated, sampleId } = await prepare(input, info.features || DEFAULT_FEATURES);
    const t = Date.now();

    let mlRow;
    let model_version = info.model_version || "bis-fallback";
    if (mlAvailable) {
      try {
        const inferRes = await ml.infer([validated.values]);
        mlRow = inferRes.results[0];
        model_version = inferRes.model_version || model_version;
      } catch (_err) {
        mlAvailable = false;
      }
    }
    if (!mlRow) {
      mlRow = {
        predicted_label: "not_potable",
        potability_probability: 0.5,
        is_anomaly: false,
        anomaly_score: 0,
        cluster_id: 0,
        shap_top_features: [],
        ml_unavailable: true
      };
    }
    const analysis = buildAnalysis({ validated, ml: mlRow, modelInfo: info });

    const matrixCell = analysis.matrix_cell;
    const matrixExplanation = analysis.matrix_explanation;
    const isAnomaly = analysis.anomaly_detection.is_anomaly;

    // Priority classification
    let priority = "Routine";
    let priorityReason = "Measurements align with expected operational baseline.";
    const safetyStatus = analysis.safety_assessment.status;
    if (safetyStatus === "CONFIRMED_VIOLATION") {
      priority = "Critical";
      priorityReason = `Confirmed standard limit violation detected (${analysis.safety_assessment.violations.map((v) => v.parameter).join(", ")}). Immediate containment recommended.`;
    } else if (safetyStatus === "POTENTIAL_QUALITY_CONCERN") {
      priority = isAnomaly ? "High" : "Moderate";
      priorityReason = isAnomaly
        ? "Potential limit exceedance coupled with multi-parameter statistical anomaly. Re-testing and sensor calibration required."
        : "Parameter outside standard threshold; requires repeat confirmatory testing.";
    } else if (isAnomaly) {
      priority = "Moderate";
      priorityReason = "Statistical outlier detected; potential sensor shift or unusual valid mineral mix without verified safety violations.";
    }

    // Intelligent Treatment Procedure Engine (reads limits from config/standards.json)
    const enrichedTreatments = [];
    if (pool) {
      const [kbRows] = await pool.query("SELECT * FROM treatment_knowledge_base");
      for (const kb of kbRows) {
        const affected = typeof kb.affected_parameters === "string" ? JSON.parse(kb.affected_parameters) : kb.affected_parameters;
        const proc = typeof kb.step_by_step_procedure === "string" ? JSON.parse(kb.step_by_step_procedure) : (kb.step_by_step_procedure || []);
        const alt = typeof kb.alternative_approaches === "string" ? JSON.parse(kb.alternative_approaches) : (kb.alternative_approaches || []);
        const verif = typeof kb.verification_measurements === "string" ? JSON.parse(kb.verification_measurements) : (kb.verification_measurements || []);

        let triggered = false;
        const primaryParam = affected[0];
        let measuredVal = validated.values[primaryParam] !== undefined ? validated.values[primaryParam] : null;
        const std = getStandardRange(primaryParam, validated.standard);
        let applicableLimit = "Standard Not Established";

        const phVal = validated.values.pH !== undefined ? validated.values.pH : 7.0;

        if (kb.condition_key === "ABNORMAL_PH_ACIDIC") {
          const phStd = getStandardRange("pH", validated.standard);
          const phMin = phStd.acceptable ? phStd.acceptable[0] : 6.5;
          triggered = phVal < phMin;
          measuredVal = phVal;
          applicableLimit = phStd.acceptable ? `${phStd.acceptable[0]} - ${phStd.acceptable[1]} pH units` : "6.5 - 8.5 pH units";
        } else if (kb.condition_key === "ABNORMAL_PH_ALKALINE") {
          const phStd = getStandardRange("pH", validated.standard);
          const phMax = phStd.acceptable ? phStd.acceptable[1] : 8.5;
          triggered = phVal > phMax;
          measuredVal = phVal;
          applicableLimit = phStd.acceptable ? `${phStd.acceptable[0]} - ${phStd.acceptable[1]} pH units` : "6.5 - 8.5 pH units";
        } else {
          triggered = affected.some((p) => {
            const insight = analysis.parameter_insights.find((pi) => pi.feature === p);
            if (!insight) return false;
            return insight.standard_status === "confirmed_violation" || insight.standard_status === "potential_concern" || insight.unusual;
          });
          if (std.permissible) {
            applicableLimit = `max ${std.permissible[1]} ${std.unit}`.trim();
          } else if (std.acceptable) {
            applicableLimit = `max ${std.acceptable[1]} ${std.unit}`.trim();
          } else if (std.screening) {
            applicableLimit = `screening max ${std.screening.max} ${std.unit}`.trim();
          }
        }

        if (triggered) {
          const causes = typeof kb.possible_causes === "string" ? JSON.parse(kb.possible_causes) : (kb.possible_causes || []);
          enrichedTreatments.push({
            condition_key: kb.condition_key,
            problem: kb.problem_title,
            affected_parameters: affected,
            measured_value: measuredVal,
            applicable_reference_limit: applicableLimit,
            problem_explanation: `${kb.problem_title} detected with measured reading of ${measuredVal} exceeding the benchmark limit (${applicableLimit}).`,
            possible_causes: causes,
            treatment_approach: kb.treatment_approach,
            potential_treatment_methods: [kb.treatment_approach, ...alt],
            step_by_step_procedure: proc,
            scientific_rationale: kb.scientific_rationale || kb.mechanism_description,
            limitations: kb.limitations,
            environmental_considerations: kb.environmental_considerations,
            alternative_approaches: alt,
            verification_measurements: verif,
            professional_verification_requirements: kb.professional_verification_requirements || "Perform certified laboratory testing and on-site jar testing before equipment deployment.",
            approved_treatment_decisions: "Diagnostic decision support recommendation only. Specific chemical dosing rates and operational parameters must be jar-tested and approved by a certified environmental engineer."
          });
        }
      }

      // Save to sample_analyses table
      try {
        await pool.query(
          `INSERT INTO sample_analyses
           (sample_code, district_name, water_source, input_measurements, predicted_class, predicted_label, probability_potable, confidence, shap_explanation, is_anomaly, anomaly_score, anomaly_agreement, anomaly_severity, cluster_id, pc1, pc2, hotelling_t2, safety_status, matrix_cell, investigation_priority, treatment_summary)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            sampleId,
            input.district || "Telangana",
            input.water_source || "Municipal_Tap",
            JSON.stringify(validated.values),
            analysis.classification.predicted_class,
            analysis.classification.predicted_label,
            analysis.classification.probability_potable,
            analysis.classification.confidence,
            JSON.stringify(analysis.classification.explanation),
            isAnomaly ? 1 : 0,
            analysis.anomaly_detection.anomaly_score,
            analysis.anomaly_detection.agreement,
            analysis.anomaly_detection.severity,
            analysis.clustering.cluster_id,
            analysis.pca.pc1,
            analysis.pca.pc2,
            analysis.pca.hotelling_t2,
            safetyStatus,
            matrixCell,
            priority,
            JSON.stringify(enrichedTreatments)
          ]
        );
      } catch (dbErr) {
        console.warn("Failed to save analysis to sample_analyses:", dbErr.message);
      }
    }

    res.json({
      success: true,
      sample_id: sampleId,
      analysis,
      matrix_cell: matrixCell,
      matrix_explanation: matrixExplanation,
      investigation: {
        priority,
        reason: priorityReason,
        is_anomaly_only: isAnomaly && safetyStatus === "NORMAL"
      },
      treatments: enrichedTreatments,
      warnings: validated.warnings,
      meta: meta(model_version, {
        processing_ms: Date.now() - t,
        standard_profile: validated.standard
      })
    });
  }));

  // ---- POST /api/predict (supervised only) ---------------------------------------------
  router.post("/api/predict", ...authMiddleware, wrap(async (req, res) => {
    const info = await ml.modelInfo();
    const { validated, sampleId } = await prepare(req.body, info.features);
    const { results, model_version } = await ml.infer([validated.values]);
    res.json({
      success: true,
      sample_id: sampleId,
      classification: results[0].classification,
      imputed_features: results[0].imputed_features,
      warnings: validated.warnings,
      meta: meta(model_version)
    });
  }));

  // ---- POST /api/anomaly-detection -------------------------------------------------------
  router.post("/api/anomaly-detection", ...authMiddleware, wrap(async (req, res) => {
    const info = await ml.modelInfo();
    const { validated, sampleId } = await prepare(req.body, info.features);
    const { results, model_version } = await ml.infer([validated.values]);
    const r = results[0];
    res.json({
      success: true,
      sample_id: sampleId,
      anomaly_detection: r.anomaly_detection,
      interpretation: r.anomaly_detection.is_anomaly
        ? "Statistically unusual relative to the training data. This is not, by itself, evidence of unsafe water; use /api/analyze for the rule-based safety assessment."
        : "Not statistically unusual relative to the training data. This is not a safety clearance.",
      imputed_features: r.imputed_features,
      warnings: validated.warnings,
      meta: meta(model_version)
    });
  }));

  // ---- POST /api/batch-analyze -------------------------------------------------------------
  router.post("/api/batch-analyze", ...authMiddleware, wrap(async (req, res) => {
    const b = req.body;
    if (!b || typeof b !== "object" || !Array.isArray(b.samples) || b.samples.length === 0) {
      throw new ApiError(400, "INVALID_BODY", "Body must contain a non-empty 'samples' array of {sample_id?, measurements, context?, standard?}.");
    }
    if (b.samples.length > config.maxBatch) {
      throw new ApiError(413, "BATCH_TOO_LARGE", `At most ${config.maxBatch} samples per request (got ${b.samples.length}).`);
    }
    const info = await ml.modelInfo();
    const slots = b.samples.map((s, i) => {
      try {
        const merged = { ...(s && typeof s === "object" ? s : {}) };
        if (merged.context === undefined && b.context !== undefined) merged.context = b.context;
        if (merged.standard === undefined && b.standard !== undefined) merged.standard = b.standard;
        const validated = validateSample(merged, info.features);
        return { index: i, sampleId: validated.sampleId || `WS-${String(i + 1).padStart(3, "0")}`, validated };
      } catch (e) {
        if (!(e instanceof ApiError)) throw e;
        return { index: i, sampleId: (s && typeof s.sample_id === "string" && s.sample_id) || `WS-${String(i + 1).padStart(3, "0")}`, error: e };
      }
    });
    const good = slots.filter((s) => !s.error);
    if (good.length === 0) {
      throw new ApiError(422, "VALIDATION_ERROR", "No valid samples in batch.", slots.map((s) => ({ index: s.index, sample_id: s.sampleId, code: s.error.code, message: s.error.message, details: s.error.details })));
    }
    const t = Date.now();
    const { results: ir, model_version } = await ml.infer(good.map((s) => s.validated.values));
    let k = 0;
    const results = slots.map((s) => {
      if (s.error) return { success: false, index: s.index, sample_id: s.sampleId, error: { code: s.error.code, message: s.error.message, details: s.error.details } };
      return { success: true, index: s.index, sample_id: s.sampleId, analysis: buildAnalysis({ validated: s.validated, ml: ir[k++], modelInfo: info }), warnings: s.validated.warnings };
    });
    const ok = results.filter((r) => r.success);
    const counts = {};
    ok.forEach((r) => { const st = r.analysis.safety_assessment.status; counts[st] = (counts[st] || 0) + 1; });
    res.json({
      success: true,
      summary: {
        total: results.length,
        succeeded: ok.length,
        failed: results.length - ok.length,
        safety_status_counts: counts,
        anomalies: ok.filter((r) => r.analysis.anomaly_detection.is_anomaly).length,
        predicted_potable: ok.filter((r) => r.analysis.classification.predicted_label === "potable").length,
      },
      results,
      meta: meta(model_version, { processing_ms: Date.now() - t })
    });
  }));

  // ---- GET /api/reference/pca --------------------------------------------------------------
  router.get("/api/reference/pca", wrap(async (_req, res) => {
    res.json({ success: true, ...(await ml.referencePca()) });
  }));

  return router;
}

module.exports = { createAnalysisRouter };
