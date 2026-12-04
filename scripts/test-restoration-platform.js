/**
 * Test Suite: Water Body Leaderboard, Cleaning Dashboard, Daily Progress & Activities
 */

require('dotenv').config();
const mysql = require('mysql2/promise');

const BASE_URL = 'http://localhost:3000';

async function runPlatformTests() {
  console.log('====================================================');
  console.log('STARTING RESTORATION PLATFORM NEW CAPABILITIES SUITE');
  console.log('Testing: Leaderboard, Cleaning Dashboard, Daily Progress & Activities');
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

  const pool = mysql.createPool({
    host: process.env.DB_HOST || '127.0.0.1',
    port: parseInt(process.env.DB_PORT || '3306'),
    user: process.env.DB_USER || 'water_app',
    password: process.env.DB_PASSWORD || 'water_checker_pass',
    database: process.env.DB_NAME || 'water_checker'
  });

  let createdProjectId = null;

  try {
    // 1. TEST LEADERBOARD API
    console.log('[TEST 1] Verifying GET /api/leaderboard...');
    const lbRes = await fetch(`${BASE_URL}/api/leaderboard`);
    assert(lbRes.status === 200, 'GET /api/leaderboard returns HTTP 200');
    const lbData = await lbRes.json();
    assert(lbData.success === true, 'Response reports success: true');
    assert(Array.isArray(lbData.top_improved), 'top_improved is an array');
    assert(Array.isArray(lbData.deteriorating), 'deteriorating is an array');
    assert(Array.isArray(lbData.active_restoration), 'active_restoration is an array');
    assert(Array.isArray(lbData.urgent_attention), 'urgent_attention is an array');
    assert(lbData.summary && lbData.summary.total_monitored >= 10, 'Summary reflects total monitored projects');

    // Verify ordering of top_improved (highest score first)
    if (lbData.top_improved.length >= 2) {
      assert(lbData.top_improved[0].improvement_score >= lbData.top_improved[1].improvement_score, 'top_improved is sorted in descending score order');
      assert(lbData.top_improved[0].improvement_score > 0, 'top_improved items have positive improvement score');
    }

    // Verify deteriorating items have negative score or deteriorating status
    if (lbData.deteriorating.length > 0) {
      const firstDet = lbData.deteriorating[0];
      assert(firstDet.improvement_score < 0 || firstDet.deteriorating_count > 0, 'Deteriorating items accurately flagged');
    }

    // 2. TEST CLEANING IN PROGRESS API
    console.log('\n[TEST 2] Verifying GET /api/restoration/cleaning-in-progress...');
    const cleanRes = await fetch(`${BASE_URL}/api/restoration/cleaning-in-progress`);
    assert(cleanRes.status === 200, 'GET /api/restoration/cleaning-in-progress returns HTTP 200');
    const cleanData = await cleanRes.json();
    assert(cleanData.success === true, 'Cleaning API reports success: true');
    assert(cleanData.count > 0, `Active cleaning projects found (Count: ${cleanData.count})`);
    const sampleActive = cleanData.projects[0];
    assert(sampleActive.water_body_name && sampleActive.status, 'Active project contains water_body_name and status');

    // 3. TEST DAY-BY-DAY PROGRESS API
    console.log('\n[TEST 3] Verifying GET /api/restoration/projects/:id/daily-progress...');
    const dpRes = await fetch(`${BASE_URL}/api/restoration/projects/1/daily-progress`);
    assert(dpRes.status === 200, 'Daily progress returns HTTP 200 for project 1');
    const dpData = await dpRes.json();
    assert(dpData.success === true, 'Daily progress reports success: true');
    assert(Array.isArray(dpData.milestones) && dpData.milestones.length >= 3, 'Milestones array returned with chronological readings');
    const firstM = dpData.milestones[0];
    assert(firstM.day_label === 'Day 1', 'First milestone labeled as Day 1');
    assert(firstM.parameters && typeof firstM.parameters.pH === 'number', 'First milestone contains valid chemical readings');
    assert(dpData.parameter_trajectories && dpData.parameter_trajectories.Turbidity_NTU, 'Parameter trajectories computed for Turbidity');

    // 4. TEST RESTORATION ACTIVITIES API (LOG & FETCH)
    console.log('\n[TEST 4] Verifying GET & POST /api/restoration/projects/:id/activities...');
    const actGetRes = await fetch(`${BASE_URL}/api/restoration/projects/1/activities`);
    assert(actGetRes.status === 200, 'GET activities returns HTTP 200');
    const actGetData = await actGetRes.json();
    assert(Array.isArray(actGetData.activities), 'Activities list returned as array');

    // Post a new activity
    const newActPayload = {
      activity_date: '2024-12-10',
      activity_type: 'Coagulation & Flocculation',
      treatment_approach: 'Jar Testing ASTM D2035 & PAC Dosing',
      responsible_agency: 'Quality Verification Team',
      description: 'Tested varying coagulant concentrations to optimize floc density.',
      observed_outcome: 'Settling rate increased to 2.5 m/h'
    };
    const loginRes = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'engineer@fluviointel.local', password: 'EngineerPass123!' })
    });
    const loginData = await loginRes.json();
    assert(loginRes.status === 200 && loginData.token, 'Logged in as demo district_engineer');
    const authHeaders = { 'Content-Type': 'application/json', 'Authorization': `Bearer ${loginData.token}` };

    const actPostRes = await fetch(`${BASE_URL}/api/restoration/projects/1/activities`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify(newActPayload)
    });
    assert(actPostRes.status === 200 || actPostRes.status === 201, 'POST activity returns HTTP 200/201');
    const actPostData = await actPostRes.json();
    assert(actPostData.success === true && actPostData.activity_id > 0, 'Activity logged and ID returned');

    // 5. TEST STATUS LIFECYCLE & VERIFICATION CONSTRAINT
    console.log('\n[TEST 5] Testing Project Status Transitions & Completion Gate...');
    // Create temporary project with only 1 baseline measurement
    const createRes = await fetch(`${BASE_URL}/api/restoration/projects`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        water_body_id: 1,
        water_body_name: 'Test Project Station',
        district_id: 1,
        water_source_id: 1,
        treatment_approach: 'Bio-filtration',
        start_date: '2024-11-01',
        baseline_measurements: {
          pH: 7.2, Hardness_mgL: 180, TDS_mgL: 12000, Chloramines_mgL: 5.0,
          Sulfate_mgL: 280, Conductivity_uScm: 420, Organic_Carbon_mgL: 12.0,
          Trihalomethanes_ugL: 55.0, Turbidity_NTU: 3.0
        }
      })
    });
    const createData = await createRes.json();
    assert(createData.success === true, 'Created temporary test project');
    createdProjectId = createData.project_id;

    // Try to mark as Completed with only 1 milestone -> MUST FAIL with HTTP 400
    const failCompleteRes = await fetch(`${BASE_URL}/api/restoration/projects/${createdProjectId}/status`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({ status: 'Completed' })
    });
    assert(failCompleteRes.status === 400, 'Rejected premature completion with HTTP 400 (< 3 milestones)');
    const failData = await failCompleteRes.json();
    const failMsg = typeof failData.error === 'string' ? failData.error : (failData.error?.message || '');
    assert(failMsg.includes('minimum 3 milestone'), 'Error message clearly specifies 3 milestone requirement');

    // Valid status transition to 'Monitoring in progress'
    const updateRes = await fetch(`${BASE_URL}/api/restoration/projects/${createdProjectId}/status`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({
        status: 'Monitoring in progress',
        notes: 'Transitioned in verification test'
      })
    });
    assert(updateRes.status === 200, 'Valid status transition succeeded (HTTP 200)');
    const updateData = await updateRes.json();
    assert(updateData.project.status === 'Monitoring in progress', 'Status updated in MySQL');

  } catch (err) {
    console.error('Test error:', err.message);
  } finally {
    if (createdProjectId) {
      console.log('\n[CLEANUP] Removing test project and records...');
      try {
        await pool.query('DELETE FROM restoration_projects WHERE id = ?', [createdProjectId]);
        console.log('  ✓ Test project cleanly dropped from database');
      } catch (e) {
        console.error('Cleanup error:', e.message);
      }
    }
    // Clean up test activity on project 1
    await pool.query("DELETE FROM restoration_activities WHERE description LIKE 'Tested varying coagulant concentrations%'");
    await pool.end();
  }

  console.log('\n====================================================');
  console.log(`PLATFORM CAPABILITIES SUMMARY: ${passed} PASSED, ${failed} FAILED`);
  console.log('====================================================');

  if (failed > 0) process.exit(1);
}

runPlatformTests().catch(err => {
  console.error('Fatal platform test error:', err);
  process.exit(1);
});
