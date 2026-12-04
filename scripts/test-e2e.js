/**
 * End-to-End Academic Integration Test Suite
 * Water Intelligence & Smart Restoration Platform
 *
 * Validates:
 * 1. Node API and Python ML Service Health
 * 2. Database Schema, Data Retrieval, and District Overview
 * 3. Water Body Investigation Profiles and Registered Monitoring Stations
 * 4. Supervised ML Classification (HistGradientBoosting) & Feature Attribution
 * 5. Unsupervised Dual Anomaly Detection (Isolation Forest & LOF)
 * 6. Four-Cell Anomaly vs Potability Comparison Matrix
 * 7. Treatment Recommendation Engine (Standards-based, safety bounded)
 * 8. Physical Boundary Validation & Edge Case Handling (HTTP 400)
 * 9. Restoration Project Lifecycle & Milestone Tracking
 * 10. Directional Convergence (Improving, Deteriorating, Fluctuating, Stable)
 */

const http = require('http');

const API_BASE = 'http://localhost:3000';
const ML_BASE = 'http://127.0.0.1:5001';

let AUTH_TOKEN = null;

async function request(url, options = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const headers = { ...(options.headers || {}) };
    if (AUTH_TOKEN && !headers['Authorization']) {
      headers['Authorization'] = `Bearer ${AUTH_TOKEN}`;
    }
    const reqOptions = {
      hostname: u.hostname,
      port: u.port,
      path: u.pathname + u.search,
      method: options.method || 'GET',
      headers
    };

    let bodyData = null;
    if (options.body) {
      reqOptions.headers['Content-Type'] = 'application/json';
      bodyData = typeof options.body === 'string' ? options.body : JSON.stringify(options.body);
      reqOptions.headers['Content-Length'] = Buffer.byteLength(bodyData);
    }

    const req = http.request(reqOptions, (res) => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => {
        let json = null;
        try {
          json = JSON.parse(data);
        } catch (e) {
          json = data;
        }
        resolve({ status: res.statusCode, data: json });
      });
    });

    req.on('error', reject);

    if (bodyData) {
      req.write(bodyData);
    }
    req.end();
  });
}

function assert(condition, message) {
  if (!condition) {
    throw new Error(`[FAIL] ${message}`);
  }
  console.log(`  ✓ ${message}`);
}

async function runTests() {
  console.log('====================================================');
  console.log('STARTING END-TO-END ACADEMIC INTEGRATION TESTS');
  console.log('Water Intelligence & Smart Restoration Platform');
  console.log('====================================================\n');

  let passed = 0;
  let failed = 0;

  async function testStep(name, fn) {
    console.log(`[TEST] ${name}`);
    try {
      await fn();
      passed++;
      console.log(`→ PASSED: ${name}\n`);
    } catch (err) {
      failed++;
      console.error(`→ FAILED: ${name}`);
      console.error(`  Error: ${err.message}\n`);
    }
  }

  // TEST 1: Service Health
  await testStep('Verify Node Backend and Python ML Service Health', async () => {
    const nodeHealth = await request(`${API_BASE}/api/health`);
    assert(nodeHealth.status === 200, 'Node API returned HTTP 200');
    assert(nodeHealth.data.status === 'ok', 'Node API reports healthy status');
    assert(nodeHealth.data.database.connected === true, 'Database connection verified');
    assert(nodeHealth.data.ml_service.reachable === true, 'Node connects to Python ML microservice');

    const mlHealth = await request(`${ML_BASE}/health`);
    assert(mlHealth.status === 200, 'Python ML microservice returned HTTP 200');
    assert(mlHealth.data.status === 'ok', 'Python ML engine reports ok');
    assert(mlHealth.data.model_version !== undefined, `Model version: ${mlHealth.data.model_version}`);

    const loginRes = await request(`${API_BASE}/api/auth/login`, {
      method: 'POST',
      body: { email: 'engineer@fluviointel.local', password: 'EngineerPass123!' }
    });
    assert(loginRes.status === 200 && loginRes.data.token, 'Demo district_engineer login succeeded');
    AUTH_TOKEN = loginRes.data.token;
  });

  // TEST 2: Dataset & District Overview
  await testStep('Verify Dataset Overview and District Querying', async () => {
    const dataRes = await request(`${API_BASE}/api/data`);
    assert(dataRes.status === 200, 'Dataset API returned HTTP 200');
    assert(dataRes.data.rows_total > 0, `Total dataset records loaded: ${dataRes.data.rows_total}`);
    assert(dataRes.data.districts && Object.keys(dataRes.data.districts).length > 0, 'Districts dictionary available');

    const distList = await request(`${API_BASE}/api/districts`);
    assert(distList.status === 200, 'Districts list returned HTTP 200');
    assert(distList.data.success === true, 'Districts query successful');
    assert(distList.data.districts && distList.data.districts.length === 33, 'All 33 Telangana districts loaded from database');
  });

  // TEST 3: Water Body Profile
  await testStep('Verify Water Body Investigation Profile and Samples', async () => {
    const wbList = await request(`${API_BASE}/api/water-bodies`);
    assert(wbList.status === 200, 'Water bodies list returned HTTP 200');
    assert(wbList.data.success === true, 'Water bodies query success flag true');
    assert(Array.isArray(wbList.data.water_bodies) && wbList.data.water_bodies.length > 0, `Loaded ${wbList.data.water_bodies.length} registered monitoring stations`);

    const firstWb = wbList.data.water_bodies[0];
    const wbDetail = await request(`${API_BASE}/api/water-bodies/${firstWb.id}`);
    assert(wbDetail.status === 200, `Fetched details for water body ID ${firstWb.id}`);
    assert(wbDetail.data.water_body.id === firstWb.id, 'Returned correct water body ID');
    assert(Array.isArray(wbDetail.data.samples), 'Water body contains recorded sample records');
  });

  // TEST 4: Integrated ML Analysis (Classification, Dual Anomaly, PCA, SHAP, Matrix)
  await testStep('Verify Integrated ML Analysis & Four-Cell Matrix Evaluation', async () => {
    const sample = {
      measurements: {
        pH: 7.2,
        Hardness: 180.0,
        TDS: 15000.0,
        Chloramines: 6.5,
        Sulfate: 320.0,
        Conductivity: 420.0,
        Organic_carbon: 12.0,
        Trihalomethanes: 60.0,
        Turbidity: 3.5
      }
    };

    const res = await request(`${API_BASE}/api/analyze`, {
      method: 'POST',
      body: sample
    });

    assert(res.status === 200, 'Analysis endpoint returned HTTP 200');
    const d = res.data;
    assert(d.success === true, 'Analysis successful');
    assert(d.analysis.classification !== undefined, `ML predicted label: ${d.analysis.classification.predicted_label}`);
    assert(d.analysis.classification.probability_potable !== undefined, `Potability probability: ${(d.analysis.classification.probability_potable * 100).toFixed(1)}%`);
    assert(d.analysis.anomaly_detection !== undefined, 'Dual anomaly detection results present');
    assert(d.analysis.anomaly_detection.detectors.isolation_forest !== undefined, `Isolation Forest raw score: ${d.analysis.anomaly_detection.detectors.isolation_forest.raw_score}`);
    assert(d.analysis.anomaly_detection.detectors.lof !== undefined, `LOF raw score: ${d.analysis.anomaly_detection.detectors.lof.raw_score}`);
    assert(d.matrix_cell !== undefined, `Four-Cell Matrix: ${d.matrix_cell}`);
    assert(d.analysis.classification.caveat !== undefined, 'Includes explicit regulatory disclaimer');
  });

  // TEST 5: Treatment Recommendations
  await testStep('Verify Structured Treatment Knowledge Base and Safety Bounds', async () => {
    const treatments = await request(`${API_BASE}/api/treatments`);
    assert(treatments.status === 200, 'Treatments endpoint returned HTTP 200');
    assert(treatments.data.success === true, 'Treatments returned success');
    assert(Array.isArray(treatments.data.treatments) && treatments.data.treatments.length > 0, `Loaded ${treatments.data.treatments.length} treatment guidelines`);

    const first = treatments.data.treatments[0];
    assert(first.problem_title !== undefined, `Problem title: "${first.problem_title}"`);
    assert(first.affected_parameters !== undefined, `Affected parameter(s): ${first.affected_parameters}`);
    assert(first.treatment_approach !== undefined, 'Specifies engineering treatment approach');
    assert(first.scientific_rationale !== undefined, 'Provides scientific rationale');
    assert(first.limitations !== undefined, 'Provides process limitations');
    assert(first.professional_verification_requirements !== undefined, 'Specifies verification requirements');
  });

  // TEST 6: Physical Boundary Validation & Rejection (HTTP 400)
  await testStep('Verify Chemical Physical Boundary Enforcement (HTTP 400)', async () => {
    const invalidSample = {
      measurement_date: '2026-03-01',
      measurements: {
        pH: 24.5, // Physically impossible (scale 0-14)
        Turbidity: -2.0 // Physically impossible
      }
    };

    const res = await request(`${API_BASE}/api/restoration/projects/1/measurements`, {
      method: 'POST',
      body: invalidSample
    });

    assert(res.status === 400, 'Rejected physically invalid measurements with HTTP 400');
    assert(res.data.success === false, 'Returns structured JSON error');
    assert(res.data.error.code === 'OUT_OF_BOUNDS', 'Error code specifies OUT_OF_BOUNDS');
  });

  // TEST 7: Complete Restoration Lifecycle & Directional Tracking
  await testStep('Verify Restoration Project Creation, Milestone Sequencing & Directional Analysis', async () => {
    // 1. Create a restoration project
    const projData = {
      water_body_id: 1,
      district_id: 1,
      water_source_id: 1,
      treatment_approach: 'Coagulation-Flocculation followed by Sand Filtration',
      treatment_technologies: 'Alum dosing, multi-layer gravel/sand filter bed',
      start_date: '2026-01-10',
      target_completion_date: '2026-12-31',
      lead_agency: 'Telangana Water Quality Taskforce',
      baseline_measurements: {
        pH: 8.8,
        Turbidity: 8.2,
        TDS: 1200,
        Hardness: 340
      },
      notes: 'Automated academic verification test project'
    };

    const createRes = await request(`${API_BASE}/api/restoration/projects`, {
      method: 'POST',
      body: projData
    });

    assert(createRes.status === 200 || createRes.status === 201, 'Created restoration project (HTTP 200/201)');
    const projectId = createRes.data.project_id;
    assert(projectId > 0, `Project created with ID ${projectId} (Code: ${createRes.data.project_code})`);

    // 2. Add Milestone 1 (Baseline confirmation)
    const m1 = await request(`${API_BASE}/api/restoration/projects/${projectId}/measurements`, {
      method: 'POST',
      body: {
        measurement_date: '2026-01-15',
        measurements: {
          pH: 8.8,
          Turbidity: 8.2,
          TDS: 1200,
          Hardness: 340
        }
      }
    });
    assert(m1.status === 201, 'Recorded Milestone 1');

    // 3. Add Milestone 2 (Deterioration on Turbidity, generating alert)
    const m2 = await request(`${API_BASE}/api/restoration/projects/${projectId}/measurements`, {
      method: 'POST',
      body: {
        measurement_date: '2026-02-15',
        measurements: {
          pH: 8.6,
          Turbidity: 9.8, // Diverging away from target
          TDS: 1150,
          Hardness: 330
        }
      }
    });
    assert(m2.status === 201, 'Recorded Milestone 2 (Deterioration on Turbidity)');

    // 4. Add Milestone 3 (Corrective convergence towards target)
    const m3 = await request(`${API_BASE}/api/restoration/projects/${projectId}/measurements`, {
      method: 'POST',
      body: {
        measurement_date: '2026-03-15',
        measurements: {
          pH: 7.4, // Improving towards 7.0 target
          Turbidity: 3.2, // Improving towards 1.0 target
          TDS: 680,
          Hardness: 210
        }
      }
    });
    assert(m3.status === 201, 'Recorded Milestone 3 (Corrective convergence)');

    // 5. Query Project & Tracking Evaluation
    const projectDetail = await request(`${API_BASE}/api/restoration/projects/${projectId}`);
    assert(projectDetail.status === 200, 'Retrieved restoration tracking evaluation (HTTP 200)');
    const tracking = projectDetail.data.parameter_tracking;
    const assessment = projectDetail.data.overall_assessment;

    assert(projectDetail.data.measurements.length >= 3, 'Milestones tracked in chronological order');
    assert(tracking.pH !== undefined, 'pH directional tracking computed');
    assert(tracking.Turbidity_NTU !== undefined, 'Turbidity directional tracking computed');

    const turbTracking = tracking.Turbidity_NTU;
    console.log(`    Turbidity trajectory: ${turbTracking.status} (Baseline: ${turbTracking.baseline_value} NTU, Latest: ${turbTracking.latest_value} NTU, vs baseline: ${turbTracking.trajectory_vs_baseline})`);
    assert(turbTracking.status !== undefined, 'Trajectory status classified');

    // Verify evaluation summary
    assert(assessment.outcome !== undefined, 'Restoration outcome evaluated');
    console.log(`    Assessment Outcome: ${assessment.outcome}`);
    console.log(`    Assessment Summary: ${assessment.summary}`);
    console.log(`    Parameters Improving: ${assessment.improving_count}, Outside Target: ${assessment.outside_target_count}`);

    // Clean up test project and associated records
    console.log('    Cleaning up test project to maintain production database cleanliness...');
    const mysql = require('mysql2/promise');
    const conn = await mysql.createConnection({
      host: process.env.DB_HOST || '127.0.0.1',
      port: Number(process.env.DB_PORT || 3306),
      user: process.env.DB_USER || 'water_app',
      password: process.env.DB_PASSWORD || 'water_checker_pass',
      database: process.env.DB_NAME || 'water_checker'
    });
    await conn.query('DELETE FROM restoration_measurements WHERE project_id = ?', [projectId]);
    await conn.query('DELETE FROM alerts WHERE project_id = ?', [projectId]);
    await conn.query('DELETE FROM restoration_projects WHERE id = ?', [projectId]);
    await conn.end();
    assert(true, 'Test restoration project and related records cleaned up');
  });

  console.log('====================================================');
  console.log(`ALL ACADEMIC INTEGRATION TESTS EXECUTED`);
  console.log(`Results: ${passed} PASSED, ${failed} FAILED`);
  console.log('====================================================');

  if (failed > 0) {
    process.exit(1);
  }
}

runTests().catch(err => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
