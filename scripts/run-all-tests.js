/**
 * Master Academic Test Suite Runner
 * Water Intelligence & Smart Restoration Platform
 *
 * Runs all testing suites in order:
 * 1. Syntax & Compilation (JS + Python)
 * 2. Database Schema & Relational Integrity (17 tables, FKs, composite indexes, CRUD)
 * 3. Restoration Directional Physics & Edge Cases (thresholds, ordering, fluctuations, missing values)
 * 4. End-to-End Workflows (Classification, Anomaly Detection, PCA, SHAP, Restoration lifecycle)
 */

const { execSync } = require('child_process');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

const suites = [
  { name: 'Pure Unit Tests (Safety, Restoration, Matrix)', cmd: 'node --test tests/*.test.js' },
  { name: 'JavaScript & Python Syntax Compilation', script: 'scripts/test-syntax.js' },
  { name: 'Database 18-Table Schema & Relational Integrity (Isolated Test DB)', script: 'scripts/test-db-integrity.js' },
  { name: 'Restoration Directional Physics & Edge Cases', script: 'scripts/test-restoration-edge-cases.js' },
  { name: 'Leaderboard, Cleaning Dashboard & Daily Progress Capabilities', script: 'scripts/test-restoration-platform.js' },
  { name: 'End-to-End System Integration', script: 'scripts/test-e2e.js' },
  { name: 'Full CRUD Lifecycle & RBAC (401/403) Integration', script: 'scripts/test-crud-rbac.js' },
  { name: 'Live User Workflows 1-5 (Classification, Anomaly, PCA/SHAP, Restoration, Treatments)', script: 'scripts/verify-workflows.js' }
];

console.log('╔══════════════════════════════════════════════════════════════════╗');
console.log('║       MASTER TEST RUNNER — WATER INTELLIGENCE PLATFORM           ║');
console.log('╚══════════════════════════════════════════════════════════════════╝\n');

let allPassed = true;
const summary = [];

for (const suite of suites) {
  console.log(`\n▶ RUNNING: ${suite.name}...`);
  const startTime = Date.now();
  try {
    const command = suite.cmd || `node "${path.join(ROOT, suite.script)}"`;
    const output = execSync(command, {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: 'inherit'
    });
    const elapsed = ((Date.now() - startTime) / 1000).toFixed(2);
    summary.push({ name: suite.name, status: 'PASSED', time: `${elapsed}s` });
  } catch (err) {
    const elapsed = ((Date.now() - startTime) / 1000).toFixed(2);
    summary.push({ name: suite.name, status: 'FAILED', time: `${elapsed}s` });
    allPassed = false;
  }
}

console.log('\n╔══════════════════════════════════════════════════════════════════╗');
console.log('║                      TEST EXECUTION SUMMARY                      ║');
console.log('╚══════════════════════════════════════════════════════════════════╝');
summary.forEach((s, idx) => {
  const icon = s.status === 'PASSED' ? '✓' : '✗';
  console.log(`  ${idx + 1}. [${s.status}] ${icon} ${s.name} (${s.time})`);
});
console.log('──────────────────────────────────────────────────────────────────');

if (allPassed) {
  console.log('★ ALL TEST SUITES PASSED CLEANLY! ZERO RESIDUAL TEST DATA ★\n');
  process.exit(0);
} else {
  console.error('✖ ONE OR MORE TEST SUITES FAILED.\n');
  process.exit(1);
}
