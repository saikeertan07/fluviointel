/**
 * Database Verification & Row Count Audit Report
 */

require('dotenv').config();
const mysql = require('mysql2/promise');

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

async function verifyDatabase() {
  console.log('╔══════════════════════════════════════════════════════════════════╗');
  console.log('║       DATABASE INTEGRITY & RECORD VERIFICATION AUDIT            ║');
  console.log('╚══════════════════════════════════════════════════════════════════╝\n');

  const dbName = process.env.DB_NAME || 'water_checker';
  const conn = await mysql.createConnection({
    host: process.env.DB_HOST || '127.0.0.1',
    port: parseInt(process.env.DB_PORT || '3306'),
    user: process.env.DB_USER || 'water_app',
    password: process.env.DB_PASSWORD || 'water_checker_pass'
  });

  try {
    await conn.query(`USE \`${dbName}\``);

    console.log(`Auditing Database: [${dbName}] on ${process.env.DB_HOST || '127.0.0.1'}\n`);

    const [tableRows] = await conn.query('SHOW TABLES');
    const existingTables = new Set(tableRows.map(r => Object.values(r)[0]));

    console.log('Table Record Counts:');
    console.log('──────────────────────────────────────────────────────────────────');
    console.log(sprintf('%-30s | %-12s | %-15s', 'Table Name', 'Row Count', 'Status'));
    console.log('──────────────────────────────────────────────────────────────────');

    let totalRows = 0;
    let missingTables = 0;

    for (const table of EXPECTED_TABLES) {
      if (!existingTables.has(table)) {
        console.log(sprintf('%-30s | %-12s | ✗ MISSING', table, '0'));
        missingTables++;
        continue;
      }

      const [[countRow]] = await conn.query(`SELECT COUNT(*) as cnt FROM \`${table}\``);
      const cnt = countRow.cnt;
      totalRows += cnt;

      const status = cnt > 0 ? '✓ Populated' : '○ Empty (Ready)';
      console.log(sprintf('%-30s | %-12d | %s', table, cnt, status));
    }

    console.log('──────────────────────────────────────────────────────────────────');
    console.log(`Total Tables Audited: ${EXPECTED_TABLES.length} (Present: ${EXPECTED_TABLES.length - missingTables}, Missing: ${missingTables})`);
    console.log(`Total Relational Records: ${totalRows.toLocaleString()}`);

    // Check FKs
    const [fkRows] = await conn.query(`
      SELECT COUNT(*) as fk_count
      FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE
      WHERE TABLE_SCHEMA = ? AND REFERENCED_TABLE_NAME IS NOT NULL
    `, [dbName]);
    console.log(`Active Foreign Key Constraints: ${fkRows[0].fk_count}`);

    // Verify daily vs periodic measurements breakdown
    const [measTypes] = await conn.query(`
      SELECT 
        COALESCE(measurement_type, 'unspecified') as type,
        COUNT(*) as cnt,
        SUM(CASE WHEN is_synthetic_demo = 1 THEN 1 ELSE 0 END) as simulated_count
      FROM restoration_measurements
      GROUP BY measurement_type
    `);
    console.log('\nRestoration Measurements Breakdown:');
    measTypes.forEach(m => {
      console.log(`  • ${m.type}: ${m.cnt} records (${m.simulated_count} marked Simulated Demonstration)`);
    });

    console.log('\n==================================================================');
    if (missingTables === 0) {
      console.log('★ DATABASE VERIFICATION PASSED: All 18 relational tables verified ★');
    } else {
      console.error(`✗ DATABASE VERIFICATION FAILED: ${missingTables} tables missing`);
      process.exit(1);
    }
  } catch (err) {
    console.error('Verification error:', err.message);
    process.exit(1);
  } finally {
    await conn.end();
  }
}

function sprintf(format, ...args) {
  let i = 0;
  return format.replace(/%(-)?(\d+)?([sdf])/g, (match, leftAlign, width, type) => {
    let val = args[i++];
    if (val === undefined) return match;
    let str = String(val);
    if (width) {
      const padLen = parseInt(width) - str.length;
      if (padLen > 0) {
        const pad = ' '.repeat(padLen);
        str = leftAlign ? (str + pad) : (pad + str);
      }
    }
    return str;
  });
}

if (require.main === module) {
  verifyDatabase();
}

module.exports = { verifyDatabase };
