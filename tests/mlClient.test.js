const test = require("node:test");
const assert = require("node:assert/strict");

const config = require("../services/config");
const mlClient = require("../services/mlClient");

test("services/mlClient.js", async (t) => {
  const origFetch = global.fetch;
  const origBaseUrl = config.mlBaseUrl;
  const origEnv = process.env.EXTERNAL_ML_URL;

  t.afterEach(() => {
    global.fetch = origFetch;
    config.mlBaseUrl = origBaseUrl;
    if (origEnv === undefined) delete process.env.EXTERNAL_ML_URL;
    else process.env.EXTERNAL_ML_URL = origEnv;
    mlClient.resetCache();
  });

  await t.test("sends ngrok-skip-browser-warning header and builds URL without double slash", async () => {
    config.mlBaseUrl = "https://demo-tunnel.ngrok-free.dev///".replace(/\/+$/, "");
    let capturedUrl = null;
    let capturedHeaders = null;

    global.fetch = async (url, opts) => {
      capturedUrl = url;
      capturedHeaders = opts.headers;
      return {
        ok: true,
        status: 200,
        headers: { get: () => "application/json" },
        text: async () => JSON.stringify({ Potability: 1, Drinking_Safety_Pct: 82, is_anomaly: false, Cluster_ID: 2 }),
      };
    };

    const res = await mlClient.infer([{ District: "Hyderabad", Water_Source: "Lake", pH: 7.2 }]);
    assert.equal(capturedUrl, "https://demo-tunnel.ngrok-free.dev/api/predict");
    assert.equal(capturedHeaders["ngrok-skip-browser-warning"], "true");
    assert.equal(res.results.length, 1);
    assert.equal(res.results[0].classification.predicted_label, "potable");
    assert.equal(res.results[0].clustering.cluster_id, 2);
    assert.equal(res.results[0].pca.pc1, null);
  });

  await t.test("turns HTML / ngrok-offline response into 503 ML_SERVICE_UNAVAILABLE", async () => {
    config.mlBaseUrl = "https://offline-tunnel.ngrok-free.dev";
    global.fetch = async () => ({
      ok: false,
      status: 404,
      headers: { get: () => "text/html; charset=utf-8" },
      text: async () => "<!DOCTYPE html><html>ERR_NGROK_3200 offline</html>",
    });

    await assert.rejects(
      () => mlClient.infer([{ pH: 7.0 }]),
      (err) => err.status === 503 && err.code === "ML_SERVICE_UNAVAILABLE"
    );
  });

  await t.test("returns 503 ML_SERVICE_UNAVAILABLE when EXTERNAL_ML_URL is not configured", async () => {
    config.mlBaseUrl = "";
    delete process.env.EXTERNAL_ML_URL;
    delete process.env.ML_API_BASE;

    await assert.rejects(
      () => mlClient.infer([{ pH: 7.0 }]),
      (err) =>
        err.status === 503 &&
        err.code === "ML_SERVICE_UNAVAILABLE" &&
        err.message.includes("ML service URL is not configured (set EXTERNAL_ML_URL)")
    );
  });
});
