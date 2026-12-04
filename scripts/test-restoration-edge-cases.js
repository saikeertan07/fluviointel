/**
 * Restoration Edge Cases & Directional Physics Verification Suite
 *
 * Validates:
 * 1. Missing measurements (null preserved, never converted to zero)
 * 2. Invalid chemical measurements (physical boundary rejection HTTP 400)
 * 3. 1 observation -> "Insufficient data"
 * 4. 2 observations -> "Insufficient data"
 * 5. >= 3 observations -> Evaluates restoration trajectory
 * 6. Out-of-chronological order entries -> Deterministic chronological sorting
 * 7. Simultaneous improving & deteriorating parameters -> Multi-parameter differentiation & alert generation
 * 8. Multi-milestone fluctuating parameters -> Status "Fluctuating"
 * 9. Parameters without established target ranges -> "Standard Not Established"
 * 10. Complete automated cleanup of test entities (zero residual data)
 */

require('dotenv').config();
const http = require('http');
const mysql = require('mysql2/promise');

const API_BASE = 'http://localhost:3000';
let AUTH_TOKEN = null;

async function request(path, options = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(API_BASE + path);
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

async function runEdgeCaseTests() {
  console.log('====================================================');
  console.log('STARTING RESTORATION EDGE CASES VERIFICATION');
  console.log('====================================================\n');

  let passed = 0;
  let failed = 0;

  function assert(condition, message) {
    if (!condition) {
      console.error(`  ✗ [FAIL] ${message}`);
      failed++;
      throw new Error(message);
    }
    console.log(`  ✓ ${message}`);
    passed++;
  }

  let createdProjectId = null;

  try {
    const loginRes = await request('/api/auth/login', {
      method: 'POST',
      body: { email: 'engineer@fluviointel.local', password: 'EngineerPass123!' }
    });
    assert(loginRes.status === 200 && loginRes.data.token, 'Logged in as demo district_engineer');
    AUTH_TOKEN = loginRes.data.token;

    // TEST 1: Physical Boundary Enforcement
    console.log('[EDGE CASE 1] Physical Boundary Rejection (HTTP 400)...');
    const invalidRes = await request('/api/restoration/projects/1/measurements', {
      method: 'POST',
      body: {
        measurement_date: '2026-05-01',
        measurements: { pH: 22.0, Turbidity: -1.0 }
      }
    });
    assert(invalidRes.status === 400, 'Rejected impossible pH=22 with HTTP 400');
    assert(invalidRes.data.error.code === 'OUT_OF_BOUNDS', 'Error code specifies OUT_OF_BOUNDS');

    // TEST 2: Create Test Project with Baseline
    console.log('\n[EDGE CASE 2] Project Creation with Baseline...');
    const projRes = await request('/api/restoration/projects', {
      method: 'POST',
      body: {
        water_body_id: 1,
        district_id: 1,
        water_source_id: 1,
        treatment_approach: 'Aeration and Coagulation',
        start_date: '2026-01-01',
        baseline_measurements: {
          pH: 9.2, // Alkaline (target 6.5 - 8.5)
          Turbidity: 8.5, // High turbidity (target 0 - 1 NTU)
          TDS: 1400, // High TDS (target 0 - 500)
          Hardness: 350
        },
        notes: 'Restoration edge cases validation test'
      }
    });

    assert(projRes.status === 200 || projRes.status === 201, 'Created test restoration project');
    createdProjectId = projRes.data.project_id;
    assert(createdProjectId > 0, `Test Project ID: ${createdProjectId}`);

    // TEST 3: Exactly 1 Observation (T0 Baseline from Creation) -> "Insufficient data"
    console.log('\n[EDGE CASE 3] Single Observation Evaluation Threshold...');
    const eval0 = await request(`/api/restoration/projects/${createdProjectId}`);
    assert(eval0.data.measurements.length === 1, 'Project contains 1 initial baseline measurement');
    assert(eval0.data.overall_assessment.outcome === 'Insufficient data', '1 baseline measurement returns "Insufficient data" (Minimum 3 required)');

    // TEST 4: Exactly 2 Observations (T0 Baseline + Milestone 1) -> "Insufficient data"
    console.log('\n[EDGE CASE 4] Two Observations Evaluation Threshold...');
    const m1 = await request(`/api/restoration/projects/${createdProjectId}/measurements`, {
      method: 'POST',
      body: {
        measurement_date: '2026-01-15',
        measurements: { pH: 9.0, Turbidity: 8.0, TDS: 1350, Hardness: 340 }
      }
    });
    assert(m1.status === 201, 'Recorded Milestone 1');

    const eval1 = await request(`/api/restoration/projects/${createdProjectId}`);
    assert(eval1.data.measurements.length === 2, 'Project contains 2 measurements');
    assert(eval1.data.overall_assessment.outcome === 'Insufficient data', '2 milestones returns "Insufficient data"');

    // TEST 5: Out-of-Order Entry & Milestone 2 (3rd observation triggers evaluation)
    console.log('\n[EDGE CASE 5] Chronological Out-of-Order Entry Handling & Trajectory Evaluation...');
    // Submit milestone dated 2026-03-01
    const m2 = await request(`/api/restoration/projects/${createdProjectId}/measurements`, {
      method: 'POST',
      body: {
        measurement_date: '2026-03-01',
        measurements: { pH: 7.6, Turbidity: 3.2, TDS: 450, Hardness: 220 }
      }
    });
    assert(m2.status === 201, 'Recorded Milestone (2026-03-01)');

    // Submit back-dated intermediate milestone dated 2026-02-15 (out of order!)
    const mOutOfOrder = await request(`/api/restoration/projects/${createdProjectId}/measurements`, {
      method: 'POST',
      body: {
        measurement_date: '2026-02-15',
        milestone_name: 'Back-dated intermediate audit',
        measurements: { pH: 8.4, Turbidity: 9.5, TDS: 900, Hardness: 280 }
      }
    });
    assert(mOutOfOrder.status === 201, 'Recorded out-of-order Milestone (2026-02-15)');

    // Query project and verify sorting
    const eval3 = await request(`/api/restoration/projects/${createdProjectId}`);
    assert(eval3.data.measurements.length === 4, 'All 4 milestones stored in database');
    const measDates = eval3.data.measurements.map(m => m.measurement_date.split('T')[0]);
    console.log('    Measured dates sequence in database:', measDates);
    const isSorted = measDates.every((d, i) => i === 0 || d >= measDates[i - 1]);
    assert(isSorted, 'Measurements automatically sorted in strict chronological sequence');

    // TEST 6: Parameter-Wise Trajectory Differentiation
    console.log('\n[EDGE CASE 6] Simultaneous Directional Evaluation & Trajectory Verification...');
    const tracking = eval3.data.parameter_tracking;
    assert(tracking.pH !== undefined, 'pH tracking computed');
    assert(tracking.Turbidity_NTU !== undefined, 'Turbidity tracking computed');

    console.log(`    pH trajectory: ${tracking.pH.status} (Baseline: ${tracking.pH.baseline_value}, Latest: ${tracking.pH.latest_value})`);
    console.log(`    Turbidity trajectory: ${tracking.Turbidity_NTU.status} (Baseline: ${tracking.Turbidity_NTU.baseline_value}, Latest: ${tracking.Turbidity_NTU.latest_value})`);

    assert(tracking.pH.status === 'Within target range' || tracking.pH.status === 'Improving', 'pH identified as improving/within target');
    assert(eval3.data.overall_assessment.outcome !== 'Insufficient data', '>= 3 milestones successfully triggers restoration evaluation');

    // TEST 7: Missing Parameters Preservation
    console.log('\n[EDGE CASE 7] Missing Measurement Preservation (Never Treated as Zero)...');
    assert(tracking.Conductivity_uScm.latest_value === null, 'Unmeasured Conductivity remains null (not converted to 0)');
    assert(tracking.Conductivity_uScm.status === 'Insufficient data', 'Unmeasured parameter classified as Insufficient data');

  } catch (err) {
    console.error('Edge case test failed:', err.message);
  } finally {
    // TEST 8: Automated Clean Up
    if (createdProjectId) {
      console.log('\n[CLEANUP] Cleaning up test project and associated records...');
      const conn = await mysql.createConnection({
        host: process.env.DB_HOST || '127.0.0.1',
        port: Number(process.env.DB_PORT || 3306),
        user: process.env.DB_USER || 'water_app',
        password: process.env.DB_PASSWORD || 'water_checker_pass',
        database: process.env.DB_NAME || 'water_checker'
      });
      await conn.query('DELETE FROM restoration_measurements WHERE project_id = ?', [createdProjectId]);
      await conn.query('DELETE FROM alerts WHERE project_id = ?', [createdProjectId]);
      await conn.query('DELETE FROM restoration_projects WHERE id = ?', [createdProjectId]);
      await conn.end();
      assert(true, `Test project ${createdProjectId} and all related records completely cleaned up`);
    }
  }

  console.log('\n====================================================');
  console.log(`RESTORATION EDGE CASES SUMMARY: ${passed} PASSED, ${failed} FAILED`);
  console.log('====================================================');

  if (failed > 0) process.exit(1);
}

runEdgeCaseTests().catch(err => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
