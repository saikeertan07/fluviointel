/**
 * Full CRUD Lifecycle + RBAC (401 / 403) Integration Test
 * Skips gracefully if the Node server or MySQL is unavailable.
 */
const http = require("http");

const API_BASE = "http://localhost:3000";

function req(path, { method = "GET", body = null, token = null } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(API_BASE + path);
    const headers = {};
    if (token) headers["Authorization"] = `Bearer ${token}`;
    let payload = null;
    if (body !== null) {
      payload = JSON.stringify(body);
      headers["Content-Type"] = "application/json";
      headers["Content-Length"] = Buffer.byteLength(payload);
    }
    const r = http.request(
      { hostname: u.hostname, port: u.port, path: u.pathname + u.search, method, headers },
      (res) => {
        let data = "";
        res.on("data", (c) => (data += c));
        res.on("end", () => {
          try {
            resolve({ status: res.statusCode, data: JSON.parse(data) });
          } catch {
            resolve({ status: res.statusCode, data });
          }
        });
      }
    );
    r.on("error", reject);
    if (payload) r.write(payload);
    r.end();
  });
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
  console.log(`  ✓ ${msg}`);
}

async function main() {
  console.log("====================================================");
  console.log("STARTING CRUD LIFECYCLE & RBAC INTEGRATION TEST");
  console.log("====================================================\n");

  try {
    const health = await req("/api/health");
    if (health.status !== 200) {
      console.log("[SKIP] Server health not 200; skipping live CRUD/RBAC test.");
      process.exit(0);
    }
  } catch {
    console.log("[SKIP] Server not running on localhost:3000; skipping live CRUD/RBAC test.");
    process.exit(0);
  }

  let createdProjectId = null;
  let engToken = null;

  try {
    // 1. Unauthenticated write -> 401
    const unauthProj = await req("/api/restoration/projects", { method: "POST", body: {} });
    assert(unauthProj.status === 401, "Unauthenticated POST /api/restoration/projects returns 401");
    const unauthAnalyze = await req("/api/analyze", { method: "POST", body: {} });
    assert(unauthAnalyze.status === 401, "Unauthenticated POST /api/analyze returns 401");

    // 2. Register new user + duplicate 409
    const randEmail = `crud_test_${Date.now()}@fluviointel.local`;
    const reg1 = await req("/api/auth/register", {
      method: "POST",
      body: { full_name: "CRUD Tester", email: randEmail, password: "TestPassword123!", role: "authority" },
    });
    assert(reg1.status === 201 && reg1.data.token, "POST /api/auth/register creates user (201)");
    const regDup = await req("/api/auth/register", {
      method: "POST",
      body: { full_name: "CRUD Tester", email: randEmail, password: "TestPassword123!", role: "authority" },
    });
    assert(regDup.status === 409, "Duplicate email registration returns 409");

    // 3. Login as all 3 demo roles
    const loginAuth = await req("/api/auth/login", { method: "POST", body: { email: "authority@fluviointel.local", password: "AuthorityPass123!" } });
    const loginAnal = await req("/api/auth/login", { method: "POST", body: { email: "analyst@fluviointel.local", password: "AnalystPass123!" } });
    const loginEng = await req("/api/auth/login", { method: "POST", body: { email: "engineer@fluviointel.local", password: "EngineerPass123!" } });
    assert(loginAuth.status === 200 && loginAuth.data.user.role === "authority", "Authority login succeeded");
    assert(loginAnal.status === 200 && loginAnal.data.user.role === "field_analyst", "Field analyst login succeeded");
    assert(loginEng.status === 200 && loginEng.data.user.role === "district_engineer", "District engineer login succeeded");

    const authToken = loginAuth.data.token;
    const analToken = loginAnal.data.token;
    engToken = loginEng.data.token;

    const sess = await req("/api/auth/session", { token: engToken });
    assert(sess.status === 200 && sess.data.user.email === "engineer@fluviointel.local", "GET /api/auth/session returns authenticated user");

    // 4. RBAC 403 checks
    const authWrite = await req("/api/restoration/projects", { method: "POST", token: authToken, body: {} });
    assert(authWrite.status === 403, "Authority POST /api/restoration/projects returns 403");
    const analCreateProj = await req("/api/restoration/projects", { method: "POST", token: analToken, body: {} });
    assert(analCreateProj.status === 403, "Field analyst POST /api/restoration/projects returns 403");

    // 5. Full CRUD lifecycle
    const createProj = await req("/api/restoration/projects", {
      method: "POST",
      token: engToken,
      body: {
        water_body_name: "CRUD Test Basin",
        district_id: 1,
        water_source_id: 1,
        treatment_approach: "Aeration & Bio-filter",
        start_date: "2026-01-01",
        baseline_measurements: {
          pH: 7.2, Hardness_mgL: 180, TDS_mgL: 420, Chloramines_mgL: 2.5,
          Sulfate_mgL: 180, Conductivity_uScm: 650, Organic_Carbon_mgL: 10,
          Trihalomethanes_ugL: 40, Turbidity_NTU: 1.5,
        },
      },
    });
    assert(createProj.status === 201 && createProj.data.project_id, "Engineer created restoration project (201)");
    createdProjectId = createProj.data.project_id;

    const readProj = await req(`/api/restoration/projects/${createdProjectId}`);
    assert(readProj.status === 200 && readProj.data.project.created_by_name, "Read project includes created_by_name audit field");

    const patchProj = await req(`/api/restoration/projects/${createdProjectId}`, {
      method: "PATCH",
      token: engToken,
      body: { water_body_name: "CRUD Test Basin Updated", notes: "Updated via integration test" },
    });
    assert(patchProj.status === 200 && patchProj.data.project.water_body_name === "CRUD Test Basin Updated", "Engineer updated project (PATCH 200)");

    // Field analyst adds measurement that triggers spike alert
    const addM1 = await req(`/api/restoration/projects/${createdProjectId}/measurements`, {
      method: "POST",
      token: analToken,
      body: {
        measurement_date: "2026-01-10",
        milestone_name: "T1 Spike",
        measurements: {
          pH: 7.2, Hardness_mgL: 180, TDS_mgL: 420, Chloramines_mgL: 2.5,
          Sulfate_mgL: 180, Conductivity_uScm: 650, Organic_Carbon_mgL: 10,
          Trihalomethanes_ugL: 40, Turbidity_NTU: 7.8,
        },
      },
    });
    assert(addM1.status === 201 && addM1.data.measurement_id && addM1.data.alerts_triggered >= 1, "Analyst added measurement and triggered alert");
    const measId = addM1.data.measurement_id;

    // Fetch alerts for project, test analyst 403 on resolve, then engineer resolve + reopen
    const projAfterM1 = await req(`/api/restoration/projects/${createdProjectId}`);
    const alertId = projAfterM1.data.alerts[0]?.id;
    assert(Boolean(alertId), "Alert persisted in DB");

    const analResolve = await req(`/api/alerts/${alertId}/resolve`, { method: "POST", token: analToken });
    assert(analResolve.status === 403, "Field analyst resolve alert returns 403");

    const engResolve = await req(`/api/alerts/${alertId}/resolve`, { method: "POST", token: engToken });
    assert(engResolve.status === 200, "Engineer resolved alert (200)");
    const engReopen = await req(`/api/alerts/${alertId}/reopen`, { method: "POST", token: engToken });
    assert(engReopen.status === 200, "Engineer reopened alert (200)");

    // Engineer edits measurement -> recomputes status back to Target Met and removes obsolete unresolved alert
    const editM1 = await req(`/api/restoration/projects/${createdProjectId}/measurements/${measId}`, {
      method: "PATCH",
      token: engToken,
      body: {
        milestone_name: "T1 Corrected",
        measurements: {
          pH: 7.2, Hardness_mgL: 180, TDS_mgL: 420, Chloramines_mgL: 2.5,
          Sulfate_mgL: 180, Conductivity_uScm: 650, Organic_Carbon_mgL: 10,
          Trihalomethanes_ugL: 40, Turbidity_NTU: 0.8,
        },
      },
    });
    assert(editM1.status === 200 && editM1.data.restoration_status === "Target Met" && editM1.data.alerts_removed >= 1, "Engineer edited measurement and recomputed status + removed obsolete alert");

    const delM1 = await req(`/api/restoration/projects/${createdProjectId}/measurements/${measId}`, {
      method: "DELETE",
      token: engToken,
    });
    assert(delM1.status === 200, "Engineer deleted measurement (200)");

    // Delete project (cascades remaining baseline measurement/activities/alerts)
    const delProj = await req(`/api/restoration/projects/${createdProjectId}`, {
      method: "DELETE",
      token: engToken,
    });
    assert(delProj.status === 200 && delProj.data.deleted.project_id === createdProjectId, "Engineer deleted project with cascade summary (200)");
    createdProjectId = null;

    console.log("\n★ CRUD & RBAC INTEGRATION TEST PASSED ★\n");
    process.exit(0);
  } catch (err) {
    console.error("\n✗ CRUD & RBAC TEST FAILED:", err.message);
    if (createdProjectId && engToken) {
      try { await req(`/api/restoration/projects/${createdProjectId}`, { method: "DELETE", token: engToken }); } catch {}
    }
    process.exit(1);
  }
}

main();
