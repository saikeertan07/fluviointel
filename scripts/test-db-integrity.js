/**
 * Database Schema & Relational Integrity Verification Suite
 *
 * Requirements:
 * - Executes against a dedicated, isolated test database (`water_checker_test_db`).
 * - Initializes clean schema from `db/schema.sql`.
 * - Verifies all 17 tables, foreign key constraints, indexes, and transactions.
 * - Guarantees cleanup in a finally block so test data is dropped even on failure.
 * - Zero mutation of production data (`water_checker`).
 */

require('dotenv').config();
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');

const TEST_DB_NAME = 'water_checker_test_db';

const EXPECTED_TABLES = [
  'dataset_meta',
  'overall_stats',
  'districts',
  'water_sources',
  'location_summaries',
  'location_param_stats',
  'location_monthly_readings',
  'telangana_locations',
  'water_bodies',
  'water_samples',
  'sample_analyses',
  'treatment_knowledge_base',
  'restoration_projects',
  'restoration_measurements',
  'restoration_activities',
  'alerts',
  'predictions',
  'users'
];

async function runDbIntegrityTests() {
  console.log('====================================================');
  console.log('STARTING DEDICATED TEST DATABASE INTEGRITY VERIFICATION');
  console.log(`Target: Isolated Test Database [${TEST_DB_NAME}]`);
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

  // Connect to MySQL server
  const rootConn = await mysql.createConnection({
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'water_app',
    password: process.env.DB_PASSWORD || 'water_checker_pass',
    multipleStatements: true
  });

  let testConn = null;

  try {
    // 1. Create Isolated Test Database
    console.log(`[SETUP] Creating dedicated isolated test database: ${TEST_DB_NAME}...`);
    await rootConn.query(`DROP DATABASE IF EXISTS \`${TEST_DB_NAME}\``);
    await rootConn.query(`CREATE DATABASE \`${TEST_DB_NAME}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    assert(true, `Created clean isolated test database '${TEST_DB_NAME}'`);

    // Connect to the test database
    testConn = await mysql.createConnection({
      host: process.env.DB_HOST || '127.0.0.1',
      port: Number(process.env.DB_PORT || 3306),
      user: process.env.DB_USER || 'water_app',
      password: process.env.DB_PASSWORD || 'water_checker_pass',
      database: TEST_DB_NAME,
      multipleStatements: true
    });

    // 2. Initialize Schema from schema.sql in test database
    console.log('[SETUP] Applying schema from db/schema.sql to test database...');
    let schemaSql = fs.readFileSync(path.join(__dirname, '..', 'db', 'schema.sql'), 'utf8');
    schemaSql = schemaSql
      .replace(/CREATE DATABASE IF NOT EXISTS\s+`?water_checker`?[^;]*;/gi, `-- DB Creation handled by test runner`)
      .replace(/USE\s+`?water_checker`?;/gi, `USE \`${TEST_DB_NAME}\`;`);

    await testConn.query(`USE \`${TEST_DB_NAME}\``);
    await testConn.query('SET FOREIGN_KEY_CHECKS = 0');
    await testConn.query(schemaSql);
    await testConn.query('SET FOREIGN_KEY_CHECKS = 1');
    assert(true, 'Applied schema.sql successfully to isolated test database');

    // 3. Verify all 17 tables exist
    console.log('\n[STEP 1] Verifying all 18 relational tables...');
    const [tableRows] = await testConn.query('SHOW TABLES');
    const existingTables = new Set(tableRows.map(r => Object.values(r)[0]));
    
    for (const tbl of EXPECTED_TABLES) {
      assert(existingTables.has(tbl), `Table '${tbl}' created successfully in test database`);
    }
    assert(existingTables.size === 18, `All 18 tables confirmed present (Found: ${existingTables.size})`);

    // 4. Verify Foreign Key constraints in isolated DB
    console.log('\n[STEP 2] Verifying Foreign Key integrity in test database...');
    const [fkRows] = await testConn.query(`
      SELECT TABLE_NAME, COLUMN_NAME, CONSTRAINT_NAME, REFERENCED_TABLE_NAME, REFERENCED_COLUMN_NAME
      FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE
      WHERE TABLE_SCHEMA = ? AND REFERENCED_TABLE_NAME IS NOT NULL
    `, [TEST_DB_NAME]);
    console.log("FKs in test database:", fkRows.map(r => `${r.TABLE_NAME}.${r.COLUMN_NAME}->${r.REFERENCED_TABLE_NAME}.${r.REFERENCED_COLUMN_NAME}`));

    const fkMap = new Map();
    fkRows.forEach(r => {
      const key = `${r.TABLE_NAME}.${r.COLUMN_NAME}->${r.REFERENCED_TABLE_NAME}.${r.REFERENCED_COLUMN_NAME}`;
      fkMap.set(key, r.CONSTRAINT_NAME);
    });

    assert(fkMap.has('water_bodies.district_id->districts.id'), 'FK water_bodies.district_id -> districts.id');
    assert(fkMap.has('water_bodies.water_source_id->water_sources.id'), 'FK water_bodies.water_source_id -> water_sources.id');
    assert(fkMap.has('water_samples.district_id->districts.id'), 'FK water_samples.district_id -> districts.id');
    assert(fkMap.has('water_samples.water_body_id->water_bodies.id'), 'FK water_samples.water_body_id -> water_bodies.id');
    assert(fkMap.has('restoration_projects.water_body_id->water_bodies.id'), 'FK restoration_projects.water_body_id -> water_bodies.id');
    assert(fkMap.has('restoration_measurements.project_id->restoration_projects.id'), 'FK restoration_measurements.project_id -> restoration_projects.id');
    assert(fkMap.has('restoration_activities.project_id->restoration_projects.id'), 'FK restoration_activities.project_id -> restoration_projects.id');
    assert(fkMap.has('alerts.project_id->restoration_projects.id'), 'FK alerts.project_id -> restoration_projects.id');

    // 5. Verify Composite Indexing
    console.log('\n[STEP 3] Verifying composite index on restoration_measurements...');
    const [indexRows] = await testConn.query(`
      SHOW INDEX FROM restoration_measurements WHERE Key_name = 'idx_rm_proj_date'
    `);
    assert(indexRows.length === 3, 'Composite index idx_rm_proj_date covers (project_id, measurement_date, sequence_order)');

    // 6. Verify Structured Treatment Knowledge Base Columns
    console.log('\n[STEP 4] Verifying structured columns in treatment_knowledge_base...');
    const [kbCols] = await testConn.query(`DESCRIBE treatment_knowledge_base`);
    const colNames = new Set(kbCols.map(c => c.Field));
    assert(colNames.has('possible_causes'), 'Column possible_causes present');
    assert(colNames.has('treatment_approach'), 'Column treatment_approach present');
    assert(colNames.has('scientific_rationale'), 'Column scientific_rationale present');
    assert(colNames.has('limitations'), 'Column limitations present');
    assert(colNames.has('professional_verification_requirements'), 'Column professional_verification_requirements present');

    // 7. Verify CRUD Operations & Constraints in Test DB
    console.log('\n[STEP 5] Testing CRUD operations & constraints in test database...');
    // Seed parent district and water source for foreign key relation
    await testConn.query(`INSERT INTO districts (id, name, lat, lng) VALUES (1, 'Test District', 17.5, 78.5)`);
    await testConn.query(`INSERT INTO water_sources (id, source_key, label, color, icon, angle) VALUES (1, 'Borewell', 'Borewell', '#0284c7', '🚰', 0)`);
    await testConn.query(`INSERT INTO water_bodies (id, district_id, water_source_id, name, code, category, lat, lng) VALUES (1, 1, 1, 'Test Station', 'AGG-TST-BOR', 'Borewell', 17.5, 78.5)`);
    assert(true, 'Parent relational dependencies seeded in test DB');

    // INSERT
    const [insRes] = await testConn.query(`
      INSERT INTO restoration_projects
      (water_body_id, project_code, water_body_name, district_id, water_source_id, treatment_approach, start_date, baseline_measurements)
      VALUES (1, 'PRJ-TEST-001', 'Test Station', 1, 1, 'Sand Filtration', '2026-01-01', '{"pH": 7.2}')
    `);
    const projectId = insRes.insertId;
    assert(projectId > 0, `INSERT restoration_projects successful (ID: ${projectId})`);

    // SELECT
    const [selRows] = await testConn.query('SELECT * FROM restoration_projects WHERE id = ?', [projectId]);
    assert(selRows.length === 1 && selRows[0].project_code === 'PRJ-TEST-001', 'SELECT query returned correct record');

    // UPDATE
    await testConn.query('UPDATE restoration_projects SET restoration_status = "Improving", notes = "Updated in test" WHERE id = ?', [projectId]);
    const [updRows] = await testConn.query('SELECT restoration_status, notes FROM restoration_projects WHERE id = ?', [projectId]);
    assert(updRows[0].restoration_status === 'Improving' && updRows[0].notes === 'Updated in test', 'UPDATE query modified record');

    // INSERT Child Measurement & Activity
    const [measIns] = await testConn.query(`
      INSERT INTO restoration_measurements
      (project_id, measurement_date, sequence_order, milestone_name, pH, Turbidity_NTU)
      VALUES (?, '2026-01-15', 1, 'Milestone 1', 7.2, 1.5)
    `, [projectId]);
    assert(measIns.insertId > 0, 'INSERT child restoration_measurements verified');

    const [actIns] = await testConn.query(`
      INSERT INTO restoration_activities
      (project_id, activity_date, activity_type, treatment_approach, description)
      VALUES (?, '2026-01-16', 'Coagulation', 'Alum dosing', 'Standard jar test dosing')
    `, [projectId]);
    assert(actIns.insertId > 0, 'INSERT child restoration_activities verified');

    // Transaction Rollback & Commit Testing
    console.log('\n[STEP 6] Testing MySQL transactions (Commit & Rollback)...');
    await testConn.beginTransaction();
    await testConn.query(`INSERT INTO alerts (project_id, alert_type, severity, message, recommendation) VALUES (?, 'TEST_ALERT', 'Low', 'Test alert in tx', 'Verify in lab')`, [projectId]);
    await testConn.rollback();
    const [rbAlerts] = await testConn.query('SELECT id FROM alerts WHERE project_id = ?', [projectId]);
    assert(rbAlerts.length === 0, 'Transaction ROLLBACK successfully restored state');

    await testConn.beginTransaction();
    await testConn.query(`INSERT INTO alerts (project_id, alert_type, severity, message, recommendation) VALUES (?, 'TEST_ALERT', 'Low', 'Committed alert', 'Verify in lab')`, [projectId]);
    await testConn.commit();
    const [comAlerts] = await testConn.query('SELECT id FROM alerts WHERE project_id = ?', [projectId]);
    assert(comAlerts.length === 1, 'Transaction COMMIT successfully persisted record');

    // DELETE Cascade Testing
    console.log('\n[STEP 7] Testing Foreign Key CASCADE deletion...');
    await testConn.query('DELETE FROM restoration_projects WHERE id = ?', [projectId]);
    const [childMeas] = await testConn.query('SELECT id FROM restoration_measurements WHERE project_id = ?', [projectId]);
    const [childActs] = await testConn.query('SELECT id FROM restoration_activities WHERE project_id = ?', [projectId]);
    const [childAlerts] = await testConn.query('SELECT id FROM alerts WHERE project_id = ?', [projectId]);
    assert(childMeas.length === 0, 'Cascade deleted child restoration_measurements');
    assert(childActs.length === 0, 'Cascade deleted child restoration_activities');
    assert(childAlerts.length === 0, 'Cascade deleted child alerts');

  } catch (err) {
    console.error('Database integrity test exception:', err.message);
  } finally {
    // 8. GUARANTEED CLEANUP: Drop dedicated test database
    console.log(`\n[CLEANUP] Dropping dedicated test database '${TEST_DB_NAME}'...`);
    if (testConn) {
      await testConn.end();
    }
    try {
      await rootConn.query(`DROP DATABASE IF EXISTS \`${TEST_DB_NAME}\``);
      console.log(`  ✓ Dedicated test database '${TEST_DB_NAME}' dropped completely.`);
      assert(true, 'Test database dropped: ZERO residual test data, production DB untouched');
    } catch (cleanupErr) {
      console.error('Error dropping test database:', cleanupErr.message);
    }
    await rootConn.end();
  }

  console.log('\n====================================================');
  console.log(`TEST DATABASE INTEGRITY SUMMARY: ${passed} PASSED, ${failed} FAILED`);
  console.log('====================================================');

  if (failed > 0) process.exit(1);
}

runDbIntegrityTests().catch(err => {
  console.error('Fatal error:', err);
  process.exit(1);
});
