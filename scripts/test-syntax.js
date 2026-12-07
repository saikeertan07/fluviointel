/**
 * Automated Syntax & Compilation Verification Suite
 * Checks all JavaScript and Python files across the platform.
 */

const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

console.log('====================================================');
console.log('STARTING SYNTAX & COMPILATION CHECKS');
console.log('====================================================\n');

let passed = 0;
let failed = 0;

function checkJsFile(relPath) {
  const fullPath = path.join(ROOT, relPath);
  if (!fs.existsSync(fullPath)) return;
  try {
    execSync(`node --check "${fullPath}"`, { stdio: 'pipe' });
    console.log(`  ✓ JS Syntax Valid: ${relPath}`);
    passed++;
  } catch (err) {
    console.error(`  ✗ JS Syntax Error: ${relPath}`);
    console.error(err.stderr.toString());
    failed++;
  }
}

function checkPyFile(relPath) {
  const fullPath = path.join(ROOT, relPath);
  if (!fs.existsSync(fullPath)) return;
  const pyCmd = process.platform === "win32" ? "python" : "python3";
  try {
    execSync(`${pyCmd} -m py_compile "${fullPath}"`, { stdio: "pipe" });
    console.log(`  ✓ Python Compilation Succeeded: ${relPath}`);
    passed++;
  } catch (err) {
    console.error(`  ✗ Python Compilation Error: ${relPath}`);
    console.error(err.stderr.toString());
    failed++;
  }
}

// 1. Check Node backend files
checkJsFile('server.js');
checkJsFile('db/pool.js');
checkJsFile('routes/health.js');
checkJsFile('routes/auth.js');
checkJsFile('routes/water-bodies.js');
checkJsFile('routes/analytics.js');
checkJsFile('routes/restoration.js');
checkJsFile('routes/alerts-reports.js');
checkJsFile('services/app.js');
checkJsFile('services/config.js');
checkJsFile('services/errors.js');
checkJsFile('services/mlClient.js');
checkJsFile('services/validation.js');
checkJsFile('services/safety.js');
checkJsFile('services/analysis.js');
checkJsFile('services/matrix.js');
checkJsFile('services/falseAlarms.js');
checkJsFile('services/restoration.js');
checkJsFile('services/recommendations.js');
checkJsFile('db/seed.js');

// 2. Check Frontend JS files
checkJsFile('js/main.js');
checkJsFile('js/helpers.js');

// 3. Check Python ML Engine files
checkPyFile('ml/service.py');
checkPyFile('ml/train.py');

console.log('\n====================================================');
console.log(`SYNTAX SUMMARY: ${passed} PASSED, ${failed} FAILED`);
console.log('====================================================');

if (failed > 0) process.exit(1);
