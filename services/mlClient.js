// ==================================================
// FEATURE: External ML Predictions (ngrok /api/predict) & Health Client
// ==================================================
const config = require("./config");
const { ApiError } = require("./errors");

const NGROK_UNREACHABLE_MSG =
  "The external ML service is not reachable. Check that the ngrok tunnel is running and EXTERNAL_ML_URL is current.";

/** getBaseUrl(none) — Handles get base url operation. */
function getBaseUrl() {
  const base = (
    config.mlBaseUrl ||
    process.env.EXTERNAL_ML_URL ||
    process.env.ML_API_BASE ||
    ""
  ).replace(/\/+$/, "");
  if (!base) {
    throw new ApiError(503, "ML_SERVICE_UNAVAILABLE", "ML service URL is not configured (set EXTERNAL_ML_URL)");
  }
  return base;
}

/** call(pathname, options = {}) — Handles call operation. */
async function call(pathname, options = {}) {
  const base = getBaseUrl();
  const cleanPath = pathname.startsWith("/") ? pathname : "/" + pathname;
  const url = base + cleanPath;
  const timeoutMs = Number(options.timeoutMs || config.mlTimeoutMs || 30000);

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const headers = {
    ...(options.headers || {}),
    "ngrok-skip-browser-warning": "true",
  };

  try {
    const res = await fetch(url, { ...options, headers, signal: ctrl.signal });
    const ct = (res.headers && res.headers.get && res.headers.get("content-type")) || "";
    const text = await res.text();

    if (
      ct.toLowerCase().includes("text/html") ||
      text.includes("ERR_NGROK") ||
      ((res.status === 404 || res.status === 502) && text.toLowerCase().includes("ngrok"))
    ) {
      throw new ApiError(503, "ML_SERVICE_UNAVAILABLE", NGROK_UNREACHABLE_MSG);
    }
    if (!res.ok) {
      throw new ApiError(502, "ML_SERVICE_ERROR", `ML service returned HTTP ${res.status}`);
    }
    try {
      return text ? JSON.parse(text) : {};
    } catch {
      throw new ApiError(503, "ML_SERVICE_UNAVAILABLE", NGROK_UNREACHABLE_MSG);
    }
  } catch (e) {
    if (e instanceof ApiError) throw e;
    throw new ApiError(503, "ML_SERVICE_UNAVAILABLE", NGROK_UNREACHABLE_MSG);
  } finally {
    clearTimeout(timer);
  }
}

/** normalizePredictResponse(sample, ext) — Handles normalize predict response operation. */
function normalizePredictResponse(sample, ext) {
  const raw = ext && typeof ext === "object" ? ext : {};
  const potVal = raw.Potability ?? raw.potability;
  const predictedLabel =
    potVal === 1 || potVal === true || potVal === "potable"
      ? "potable"
      : potVal === 0 || potVal === false || potVal === "not_potable"
        ? "not_potable"
        : null;
  const safetyPct = raw.Drinking_Safety_Pct ?? raw.safety_pct;
  const confidence = safetyPct != null && Number.isFinite(Number(safetyPct)) ? Number(safetyPct) / 100 : null;
  const isAnom = raw.is_anomaly != null ? Boolean(raw.is_anomaly) : null;
  const clusterId = raw.Cluster_ID ?? raw.cluster_id ?? null;

  return {
    classification: {
      predicted_label: predictedLabel,
      confidence,
      explanation: { contributions: [] },
    },
    anomaly_detection: {
      is_anomaly: isAnom,
      anomaly_score: raw.anomaly_score != null ? Number(raw.anomaly_score) : null,
      severity: isAnom === true ? "High" : isAnom === false ? "Normal" : null,
      status: isAnom === true ? "anomalous" : isAnom === false ? "normal" : null,
    },
    clustering: {
      cluster_id: clusterId,
      quality_label: null,
    },
    pca: {
      pc1: null,
      pc2: null,
    },
    parameters: Object.entries(sample || {}).map(([name, value]) => ({ name, value })),
    imputed_features: [],
    external_ml: ext || null,
  };
}

/** externalPredict(sample) — Handles external predict operation. */
async function externalPredict(sample) {
  if (!sample) return null;
  try {
    return await call("/api/predict", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        District: sample.District || "Hyderabad",
        Water_Source: sample.Water_Source || "Lake",
        pH: sample.pH,
        Hardness_mgL: sample.Hardness_mgL,
        TDS_mgL: sample.TDS_mgL,
        Chloramines_mgL: sample.Chloramines_mgL,
        Sulfate_mgL: sample.Sulfate_mgL,
        Turbidity_NTU: sample.Turbidity_NTU,
      }),
    });
  } catch {
    return null;
  }
}

/** infer(samples) — Handles infer operation. */
async function infer(samples) {
  const list = Array.isArray(samples) ? samples : [];
  const results = new Array(list.length);
  const concurrency = 5;
  let idx = 0;

  async function worker() {
    while (idx < list.length) {
      const i = idx++;
      const s = list[i] || {};
      const ext = await call("/api/predict", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          District: s.District || "Hyderabad",
          Water_Source: s.Water_Source || "Lake",
          pH: s.pH,
          Hardness_mgL: s.Hardness_mgL,
          TDS_mgL: s.TDS_mgL,
          Chloramines_mgL: s.Chloramines_mgL,
          Sulfate_mgL: s.Sulfate_mgL,
          Turbidity_NTU: s.Turbidity_NTU,
        }),
      });
      results[i] = normalizePredictResponse(s, ext);
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(list.length, 1)) }, worker));
  return { results, model_version: "external" };
}

let modelInfoCache = null;

/** modelInfo(none) — Handles model info operation. */
async function modelInfo() {
  getBaseUrl();
  if (!modelInfoCache) {
    modelInfoCache = {
      model_version: "external",
      models: [],
      features: [
        "pH", "Hardness_mgL", "TDS_mgL", "Chloramines_mgL",
        "Sulfate_mgL", "Conductivity_uScm", "Organic_Carbon_mgL",
        "Trihalomethanes_ugL", "Turbidity_NTU",
      ].map((name) => ({ name })),
      metrics: null,
    };
  }
  return modelInfoCache;
}

/** health(none) — Handles health operation. */
async function health() {
  await call("/api/health", { method: "GET", timeoutMs: 5000 }).catch(async (err) => {
    if (err instanceof ApiError && err.code === "ML_SERVICE_UNAVAILABLE") throw err;
    // Fallback to base URL GET if /api/health isn't defined on external service
    await call("/", { method: "GET", timeoutMs: 5000 });
  });
  return { status: "ok" };
}

const referencePca = async () => null;
const resetCache = () => { modelInfoCache = null; };

module.exports = { call, modelInfo, infer, externalPredict, health, referencePca, resetCache };
