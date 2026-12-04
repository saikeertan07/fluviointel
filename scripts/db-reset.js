/**
 * Database Reset Script (EXPLICIT DEVELOPMENT ONLY)
 * 
 * Requires --confirm flag.
 * Drops tables cleanly in reverse dependency order and re-applies schema.
 */

require('dotenv').config();
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');

async function resetDatabase() {
  const args = process.argv.slice(2);
  const confirmed = args.includes('--confirm');

  console.log('╔══════════════════════════════════════════════════════════════════╗');
  console.log('║        ⚠️  EXPLICIT DATABASE RESET (DEVELOPMENT ONLY)            ║');
  console.log('╚══════════════════════════════════════════════════════════════════╝');

  if (!confirmed) {
    console.error('\n[ABORTED] Missing required confirmation flag.');
    console.error('This destructive operation will permanently drop all tables and data.');
    console.error('To proceed, run:');
    console.error('  npm run db:reset -- --confirm\n');
    process.exit(1);
  }

  const dbName = process.env.DB_NAME || 'water_checker';
  console.log(`\nProceeding with full reset of database '${dbName}'...`);

  const conn = await mysql.createConnection({
    host: process.env.DB_HOST || '127.0.0.1',
    port: parseInt(process.env.DB_PORT || '3306'),
    user: process.env.DB_USER || 'water_app',
    password: process.env.DB_PASSWORD || 'water_checker_pass',
    multipleStatements: true
  });

  try {
    await conn.query(`USE \`${dbName}\``);
    await conn.query('SET FOREIGN_KEY_CHECKS = 0');

    const tablesToDrop = [
      'alerts',
      'restoration_activities',
      'restoration_measurements',
      'restoration_projects',
      'sample_analyses',
      'water_samples',
      'water_bodies',
      'telangana_locations',
      'location_monthly_readings',
      'location_param_stats',
      'location_summaries',
      'districts',
      'water_sources',
      'treatment_knowledge_base',
      'overall_stats',
      'dataset_meta',
      'predictions',
      'users'
    ];

    console.log(`Dropping ${tablesToDrop.length} tables...`);
    for (const t of tablesToDrop) {
      await conn.query(`DROP TABLE IF EXISTS \`${t}\``);
    }
    await conn.query('SET FOREIGN_KEY_CHECKS = 1');

    console.log('Re-applying complete schema from db/schema.sql...');
    const schemaSql = fs.readFileSync(path.join(__dirname, '..', 'db', 'schema.sql'), 'utf8');
    await conn.query(schemaSql);

    console.log('\n✓ Database cleanly reset. Run `npm run db:seed` to populate baseline data.\n');
  } catch (err) {
    console.error('Reset error:', err.message);
    process.exit(1);
  } finally {
    await conn.end();
  }
}

if (require.main === module) {
  resetDatabase();
}

module.exports = { resetDatabase };
