const config = require("./config");
const { ApiError } = require("./errors");

async function call(pathname, options = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), config.mlTimeoutMs);
  try {
    const res = await fetch(config.mlUrl + pathname, { ...options, signal: ctrl.signal });
    if (!res.ok) throw new ApiError(502, "ML_SERVICE_ERROR", `ML service returned HTTP ${res.status}`);
    return await res.json();
  } catch (e) {
    if (e instanceof ApiError) throw e;
    throw new ApiError(503, "ML_SERVICE_UNAVAILABLE", "The ML inference service is not reachable. Start it with: python ml/service.py");
  } finally {
    clearTimeout(timer);
  }
}

let modelInfoCache = null;

// Model info never changes while the service runs (models are loaded once), so cache it.
async function modelInfo() {
  if (!modelInfoCache) modelInfoCache = await call("/model-info");
  return modelInfoCache;
}

const EXTERNAL_ML_URL = process.env.EXTERNAL_ML_URL || "https://overture-stomp-comrade.ngrok-free.dev";

async function externalPredict(sample) {
  if (!sample) return null;
  try {
    const res = await fetch(`${EXTERNAL_ML_URL}/api/predict`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "ngrok-skip-browser-warning": "true",
      },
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
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

async function infer(samples) {
  const data = await call("/infer", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ samples }),
  });
  if (Array.isArray(samples) && samples.length === 1 && data && Array.isArray(data.results) && data.results[0]) {
    const ext = await externalPredict(samples[0]);
    if (ext) data.results[0].external_ml = ext;
  }
  return data;
}

const health = () => call("/health");
const referencePca = () => call("/reference/pca");
const resetCache = () => { modelInfoCache = null; };

module.exports = { modelInfo, infer, externalPredict, health, referencePca, resetCache };
