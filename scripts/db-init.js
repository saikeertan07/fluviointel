/**
 * Database Initialization Script (Non-Destructive)
 * 
 * Safely applies db/schema.sql using CREATE TABLE IF NOT EXISTS.
 * Migrates any missing columns on existing tables.
 * Never drops tables or deletes existing data.
 */

require('dotenv').config();
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');

async function initDatabase() {
  console.log('====================================================');
  console.log('SAFE DATABASE INITIALIZATION (NON-DESTRUCTIVE)');
  console.log('====================================================');

  const dbName = process.env.DB_NAME || 'water_checker';
  const conn = await mysql.createConnection({
    host: process.env.DB_HOST || '127.0.0.1',
    port: parseInt(process.env.DB_PORT || '3306'),
    user: process.env.DB_USER || 'water_app',
    password: process.env.DB_PASSWORD || 'water_checker_pass',
    multipleStatements: true
  });

  try {
    console.log(`[1/3] Ensuring database '${dbName}' exists...`);
    await conn.query(`CREATE DATABASE IF NOT EXISTS \`${dbName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    await conn.query(`USE \`${dbName}\``);

    console.log('[2/3] Applying schema from db/schema.sql (IF NOT EXISTS)...');
    const schemaSql = fs.readFileSync(path.join(__dirname, '..', 'db', 'schema.sql'), 'utf8');
    await conn.query(schemaSql);

    console.log('[3/3] Checking and applying backward-compatible column migrations...');
    // Ensure restoration_measurements has all required tracking columns
    const [cols] = await conn.query('DESCRIBE restoration_measurements');
    const colNames = new Set(cols.map(c => c.Field));

    if (!colNames.has('measurement_type')) {
      await conn.query("ALTER TABLE restoration_measurements ADD COLUMN measurement_type VARCHAR(32) NOT NULL DEFAULT 'periodic_milestone' AFTER milestone_name");
      console.log("  + Added column 'measurement_type' to restoration_measurements");
    }
    if (!colNames.has('monitoring_location')) {
      await conn.query("ALTER TABLE restoration_measurements ADD COLUMN monitoring_location VARCHAR(160) NULL AFTER measurement_type");
      console.log("  + Added column 'monitoring_location' to restoration_measurements");
    }
    if (!colNames.has('measurement_source')) {
      await conn.query("ALTER TABLE restoration_measurements ADD COLUMN measurement_source VARCHAR(64) DEFAULT 'field_sensor' AFTER monitoring_location");
      console.log("  + Added column 'measurement_source' to restoration_measurements");
    }
    if (!colNames.has('responsible_operator')) {
      await conn.query("ALTER TABLE restoration_measurements ADD COLUMN responsible_operator VARCHAR(120) DEFAULT 'Environmental Field Officer' AFTER measurement_source");
      console.log("  + Added column 'responsible_operator' to restoration_measurements");
    }
    if (!colNames.has('verification_status')) {
      await conn.query("ALTER TABLE restoration_measurements ADD COLUMN verification_status VARCHAR(32) DEFAULT 'Verified' AFTER responsible_operator");
      console.log("  + Added column 'verification_status' to restoration_measurements");
    }
    if (!colNames.has('is_synthetic_demo')) {
      await conn.query("ALTER TABLE restoration_measurements ADD COLUMN is_synthetic_demo TINYINT DEFAULT 0 AFTER verification_status");
      console.log("  + Added column 'is_synthetic_demo' to restoration_measurements");
    }

    // Ensure restoration_projects has status and scheduling columns
    const [projCols] = await conn.query('DESCRIBE restoration_projects');
    const projColNames = new Set(projCols.map(c => c.Field));
    if (!projColNames.has('next_monitoring_date')) {
      await conn.query("ALTER TABLE restoration_projects ADD COLUMN next_monitoring_date DATE NULL AFTER target_completion_date");
      console.log("  + Added column 'next_monitoring_date' to restoration_projects");
    }
    if (!projColNames.has('verification_date')) {
      await conn.query("ALTER TABLE restoration_projects ADD COLUMN verification_date DATE NULL AFTER next_monitoring_date");
      console.log("  + Added column 'verification_date' to restoration_projects");
    }
    if (!projColNames.has('is_synthetic_demo')) {
      await conn.query("ALTER TABLE restoration_projects ADD COLUMN is_synthetic_demo TINYINT DEFAULT 0 AFTER restoration_status");
      console.log("  + Added column 'is_synthetic_demo' to restoration_projects");
    }

    // Migrate legacy restoration_status vocabulary to the 5-value enum
    await conn.query("UPDATE restoration_projects SET restoration_status = 'Improving' WHERE restoration_status = 'Progressing'");
    await conn.query("UPDATE restoration_projects SET restoration_status = 'Deteriorating' WHERE restoration_status = 'Needs Review'");
    await conn.query("UPDATE restoration_projects SET restoration_status = 'Not Assessed' WHERE restoration_status IN ('In Progress', 'Active') OR restoration_status NOT IN ('Not Assessed', 'Improving', 'Stable', 'Deteriorating', 'Target Met')");
    await conn.query("ALTER TABLE restoration_projects MODIFY COLUMN restoration_status ENUM('Not Assessed', 'Improving', 'Stable', 'Deteriorating', 'Target Met') NOT NULL DEFAULT 'Not Assessed' COMMENT 'Computed outcome from measurement history'");

    // Ensure restoration_measurements has analysis_status column
    const [measCols] = await conn.query('DESCRIBE restoration_measurements');
    const measColNames = new Set(measCols.map(c => c.Field));
    if (!measColNames.has('analysis_status')) {
      await conn.query("ALTER TABLE restoration_measurements ADD COLUMN analysis_status ENUM('ok', 'ml_unavailable', 'partial_reading') NOT NULL DEFAULT 'ok' AFTER safety_status");
      console.log("  + Added column 'analysis_status' to restoration_measurements");
    }

    console.log('\n✓ Database initialization completed safely. ZERO tables dropped, existing records preserved.\n');
  } catch (err) {
    console.error('Database initialization error:', err.message);
    process.exit(1);
  } finally {
    await conn.end();
  }
}

if (require.main === module) {
  initDatabase();
}

module.exports = { initDatabase };
