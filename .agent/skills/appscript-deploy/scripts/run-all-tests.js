const { spawnSync } = require('child_process');
const path = require('path');

const scripts = ['test-deploy-appscript.js', 'test-v371-ux.js', 'test-v376-session.js', 'test-core.js', 'test-sim-class.js', 'test-attendance-rules.js', 'test-sync-marks.js', 'test-two-way-sync.js', 'test-gps-anchor.js', 'test-gps-places.js', 'test-gps-ui.js', 'test-new-semester.js', 'test-weekly-report.js', 'test-device-pending.js', 'test-multi-class-student.js', 'test-p2-fuzz-backend.js', 'test-p2-fuzz-sync.js', 'test-p3-scale-dedup.js', 'test-p4-frontend-i18n.js', 'test-p4-chromium-audit.js', 'test-p5-digital-twin.js', 'test-p5-redteam.js', 'test-v3151-audit.js', 'test-makeup-schedule.js', 'test-makeup-attendance.js'];

const results = scripts.map((name) => {
  const r = spawnSync(process.execPath, [path.join(__dirname, name)], { stdio: 'inherit' });
  return { name, code: r.status === null ? 1 : r.status };
});

console.log('');
for (const r of results) {
  console.log(`${r.code === 0 ? 'PASS' : 'FAIL'} ${r.name} (exit ${r.code})`);
}

process.exit(results.some((r) => r.code !== 0) ? 1 : 0);
