/**
 * v3.15.1 Zero-Trust Audit Regression & Shared Harness Suite (`test-v3151-audit.js`)
 * Covers all acceptance criteria across Waves 1–5 (Steps 1–18 + Opus 5.5 7-track audit findings):
 *  - Step 1 [C1]: 100x30 stats cache <= 95KB on 100KB-throwing CacheService, 0 sheet reads on 2nd PING, 1x overflow audit, 4ab0c92 reproducer
 *  - Step 2 [H5]: True tail-scan on cache miss + 0 full-sheet getValues on check-ins 2..N + unlocked reader race guard + 4ab0c92 reproducer
 *  - Step 3 [H6]: Arrival at presentUntil - 1s (+5s lock delay) -> 'P'; late arrival -> 'L'; EXTEND_2M canUpgradeLate in-place 'L' -> 'P'
 *  - Step 4 [H1]: REQ_REC_ / SES_ATT_ / REVOKED / CHECK_RECEIPT gated by credential; RL_CREC_ isolated per credential hash
 *  - Step 5 [H2]: Per-device 5-fail lockout blocks 6-digit code on attacker device, 30-fail global lock allows lecturer login, >=150 hard flood blocks unauthenticated guesses while keeping authenticated lecturer polls alive, TEMP_PC_PREV returns ERR_UNAUTHORIZED without counting
 *  - Step 6 [H7] & Step 9 [H8]: Backup-first deleteSelectedClasses, safe rewriteSheetRows_, Date-first parseDateCell_ + cross-TZ XLSX
 *  - Step 7 [H3], Step 8 [H4], Step 10 [H9]: 2h SESSION TTL, corrupt localStorage isolation, ?onboard= & ?pair= custom API confirmation, iPhone GPS & dual-clock STALE_GPS_TIMESTAMP
 *  - Steps 11–16: Backend, Sync & Frontend medium fixes, IDB timeout vault safety, Spot Check / Clipboard / Modal inline error, a11y & CSS
 */
const assert = require('assert');
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const {
  createGasRuntime
} = require('./harness');

const ROOT = path.resolve(__dirname, '../../../..');

let passed = 0;
let failed = 0;
const tasks = [];
function check(name, fn) {
  tasks.push({ name, fn });
}

console.log('=== v3.15.1 Zero-Trust Audit & Shared Harness Suite ===');

// ---------------------------------------------------------------------------
// 1. Step 17 & 18: doPost HTTP Router, doGet, Dead Endpoint Removal & TEACHER_* Auth Wall
// ---------------------------------------------------------------------------
check('17.1: doGet, doPost routing, empty body, clockOnly PING, dead endpoint & full TEACHER_* auth wall', () => {
  const rt = createGasRuntime({ rootDir: ROOT });
  const getRes = rt.callDoGet();
  assert.strictEqual(getRes.ok, true);
  assert.strictEqual(getRes.service, 'QR_Attendance_Backend');

  const emptyRes = JSON.parse(rt.ctx.doPost({}).getContent());
  assert.strictEqual(emptyRes.ok, false);
  assert.strictEqual(emptyRes.code, 'ERR_EMPTY_BODY');

  const clockRes = rt.callDoPost({ action: 'PING', clockOnly: true });
  assert.strictEqual(clockRes.ok, true);
  assert.strictEqual(clockRes.code, 'PONG');

  const unkRes = rt.callDoPost({ action: 'NO_SUCH_ENDPOINT' });
  assert.strictEqual(unkRes.ok, false);
  assert.strictEqual(unkRes.code, 'ERR_UNKNOWN_ACTION');

  // Step 18: TEACHER_ROTATE_STATIC_QR removed from router
  const deadAct = rt.callDoPost({ action: 'TEACHER_ROTATE_STATIC_QR', teacherToken: 'HARNESS_MASTER_KEY_2026', classId: 'C1' });
  assert.strictEqual(deadAct.ok, false);
  assert.strictEqual(deadAct.code, 'ERR_UNKNOWN_ACTION');

  const teacherActions = [
    'TEACHER_AUTH', 'TEACHER_GET_STATE', 'TEACHER_START_SESSION', 'TEACHER_CONTROL_SESSION',
    'TEACHER_MANUAL_MARK', 'TEACHER_RESET_DEVICE', 'TEACHER_TOGGLE_REG',
    'TEACHER_SET_RULES', 'TEACHER_REBUILD_REPORT', 'TEACHER_PUBLISH_GROUPS', 'TEACHER_LOGOUT'
  ];
  teacherActions.forEach(act => {
    const res = rt.callDoPost({ action: act, classId: 'C1' });
    assert.strictEqual(res.ok, false, act + ' without token must fail');
    assert.strictEqual(res.code, 'ERR_UNAUTHORIZED', act + ' must return ERR_UNAUTHORIZED');
  });
});

// ---------------------------------------------------------------------------
// 2. Step 1 [C1]: 100 Students x 30 Sessions Stats Cache <= 95KB + 4ab0c92 Reproducer
// ---------------------------------------------------------------------------
check('C1: 100x30 fits <= 95KB, 2nd PING reads 0 Sheet rows, >95KB logs Audit once, and 4ab0c92 reproduces >100KB failure', () => {
  const roster100 = [];
  for (let i = 1; i <= 100; i++) {
    roster100.push({ id: String(i).padStart(7, '0'), name: 'Student Name Long Vietnamese ' + i });
  }
  const baseMs = Date.parse('2026-09-01T00:30:00Z');

  function seed100x30(rt) {
    const sesSheet = rt.ss.getSheetByName('Sessions_Log');
    const attSheet = rt.ss.getSheetByName('Attendance_Log');
    for (let d = 0; d < 30; d++) {
      const openMs = baseMs + d * 86400000;
      const sid = 'SES_C1_D' + String(d + 1).padStart(2, '0');
      const dayLbl = `2026-09-${String((d % 28) + 1).padStart(2, '0')}_S${d + 1}`;
      sesSheet.v.push([
        sid, 'C1', dayLbl,
        new Date(openMs), new Date(openMs + 180000), new Date(openMs + 900000), new Date(openMs + 900000),
        10.762622, 106.660172, 100, 'STATIC'
      ]);
      for (let s = 0; s < 100; s++) {
        const st = (s + d) % 5 === 0 ? 'L' : 'P';
        attSheet.v.push([
          `ATT_${d}_${s}`, `REQ_${d}_${s}`, sid, 'C1', roster100[s].id,
          st, new Date(openMs + 60000).toISOString(), 12, 10, 'GPS_1TAP'
        ]);
      }
    }
  }

  const oldCodePath = path.join('C:/Users/Windows/.gemini/antigravity/brain/91a03911-cc1e-4057-8a27-3c49d2f2c9d7/scratch/diffs/old_code3.15.0.txt');
  const oldCodeSrc = fs.existsSync(oldCodePath)
    ? fs.readFileSync(oldCodePath, 'utf8')
    : execSync('git show 4ab0c92:code3.15.0.text', { cwd: ROOT, encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 });

  const rtOld = createGasRuntime({
    rootDir: ROOT,
    codeSrc: oldCodeSrc,
    codeFile: 'code3.15.0.text',
    sheetOpts: { rosters: { C1: roster100 } }
  });
  seed100x30(rtOld);
  rtOld.ctx.getClassAttendanceStatsMap_(rtOld.ss, 'C1', false);
  assert.ok(rtOld.cache.stats.oversizeThrows >= 1, '4ab0c92 must trigger >100KB CacheService oversize throw on 100x30 class');

  const rt = createGasRuntime({
    rootDir: ROOT,
    initialMs: baseMs + 31 * 86400000,
    sheetOpts: { rosters: { C1: roster100 } }
  });
  seed100x30(rt);

  const cred1 = 'cred_student_0000001_valid_token_abc';
  assert.strictEqual(rt.callDoPost({ action: 'STUDENT_ONBOARD', classId: 'C1', studentId: '0000001', credential: cred1 }).ok, true);

  const ping1 = rt.callDoPost({ action: 'PING', classId: 'C1', studentId: '0000001', credential: cred1 });
  assert.strictEqual(ping1.ok, true);
  assert.strictEqual(rt.cache.stats.oversizeThrows, 0, 'Fixed code must have 0 oversize throws');

  const cachedStatsEntry = rt.cache.entries.get('CLASS_ATT_STATS_V36_C1');
  assert.ok(cachedStatsEntry && cachedStatsEntry.bytes <= 95000, `Expected <= 95000 bytes, got ${cachedStatsEntry && cachedStatsEntry.bytes}`);
  const parsedMap = JSON.parse(cachedStatsEntry.value);
  assert.strictEqual(parsedMap['0000001'].history, undefined, 'Shared class cache must not embed per-day history');
  assert.strictEqual(ping1.studentStats.C1.history.length, 30, 'Student PING must still receive full 30-day history');

  const attSheet = rt.ss.getSheetByName('Attendance_Log');
  const c1Sheet = rt.ss.getSheetByName('C1');
  attSheet.resetStats();
  c1Sheet.resetStats();
  const ping2 = rt.callDoPost({ action: 'PING', classId: 'C1', studentId: '0000001', credential: cred1 });
  assert.strictEqual(ping2.ok, true);
  assert.strictEqual(attSheet.stats.rowsRead, 0, '2nd PING must read 0 rows from Attendance_Log');
  assert.strictEqual(c1Sheet.stats.rowsRead, 0, '2nd PING must read 0 rows from C1 tab');

  // >95KB guard logs STATS_CACHE_OVERFLOW only ONCE per 6h window
  const bigMap = {};
  for (let k = 0; k < 900; k++) {
    bigMap['SV_LONG_ID_' + String(k).padStart(6, '0')] = { P: 20, L: 5, E: 2, A: 3, total: 30, equivAbsences: 4, attendanceScore: 5.5, manualExamBan: false, examStatus: 'WARN' };
  }
  const audSheet = rt.ss.getSheetByName('Audit_Log');
  const audBefore = audSheet.getLastRow();
  assert.strictEqual(rt.ctx.putClassStatsMapCacheSafe_(rt.ss, rt.cache.api.getScriptCache(), 'C1', bigMap), false);
  assert.strictEqual(rt.ctx.putClassStatsMapCacheSafe_(rt.ss, rt.cache.api.getScriptCache(), 'C1', bigMap), false);
  assert.strictEqual(audSheet.getLastRow() - audBefore, 1, 'Overflow must write Audit_Log only once within 6h cooldown');

  // Put failure still returns computed stats, not blank fallback
  const rtTinyCache = createGasRuntime({
    rootDir: ROOT,
    cacheOpts: { maxValueBytes: 50 },
    sheetOpts: { rosters: { C1: roster100.slice(0, 5) } }
  });
  rtTinyCache.ss.getSheetByName('Sessions_Log').v.push(['SES_1', 'C1', '2026-09-01', new Date(baseMs), new Date(baseMs + 180000), new Date(baseMs + 900000), new Date(baseMs + 900000), 10.762622, 106.660172, 100, 'STATIC']);
  rtTinyCache.ss.getSheetByName('Attendance_Log').v.push(['ATT_1', 'REQ_1', 'SES_1', 'C1', '0000001', 'L', new Date(baseMs + 200000).toISOString(), 10, 10, 'GPS_1TAP']);
  const stRes = rtTinyCache.ctx.updateStudentClassAttendanceStatsCacheInPlace_('C1', { sessionId: 'SES_1', openedAtMs: baseMs, sessionLabel: '2026-09-01' }, '0000001', 'L', false, rtTinyCache.ss);
  assert.ok(stRes.total >= 1 && stRes.L >= 1, 'Put failure must still return computed stats');
});

// ---------------------------------------------------------------------------
// 3. Step 2 [H5], Step 3 [H6], Step 4 [H1] & Step 17 10-Student Lock Contention + Immediate Retry
// ---------------------------------------------------------------------------
check('H5 + H6 + H1 + 10-Check-in Lock Contention: tail scan on miss, 0 full scans on hit, P/L/upgrade arrivalMs, H1 gates, & immediate retry after busy', () => {
  const roster = [];
  for (let i = 1; i <= 18; i++) {
    roster.push({ id: '2200' + String(i).padStart(3, '0'), name: 'SV ' + i });
  }
  const t0 = Date.parse('2026-11-27T00:30:00Z');
  const oldIso = new Date(t0 - 7 * 86400000).toISOString();

  function setupH5Env(codeSrcOpt) {
    const env = createGasRuntime({
      rootDir: ROOT,
      codeSrc: codeSrcOpt || undefined,
      codeFile: codeSrcOpt ? 'code3.15.0.text' : undefined,
      initialMs: t0,
      sheetOpts: { rosters: { C1: roster } }
    });
    const att = env.ss.getSheetByName('Attendance_Log');
    for (let i = 0; i < 2500; i++) {
      att.v.push([`HIST_A_${i}`, `HIST_R_${i}`, 'SES_OLD_' + (i % 20), 'C1', '2200001', 'P', oldIso, 10, 10, 'GPS_1TAP']);
    }
    const creds = {};
    roster.forEach(s => {
      creds[s.id] = `cred_${s.id}_secure_device_token_12345`;
      assert.strictEqual(env.callDoPost({ action: 'STUDENT_ONBOARD', classId: 'C1', studentId: s.id, credential: creds[s.id] }).ok, true);
    });
    assert.strictEqual(env.callDoPost({
      action: 'TEACHER_START_SESSION', teacherToken: 'HARNESS_MASTER_KEY_2026', classId: 'C1',
      presentMins: 3, lateMins: 15, lat: 10.762622, lng: 106.660172, accuracy: 10, radiusMeters: 100
    }).ok, true);
    return { env, att, creds };
  }

  // Reproducer on 4ab0c92: check-in #2 reads full 2,500+ row Attendance_Log inside lock
  const oldCodePath = path.join('C:/Users/Windows/.gemini/antigravity/brain/91a03911-cc1e-4057-8a27-3c49d2f2c9d7/scratch/diffs/old_code3.15.0.txt');
  const oldCodeSrc = fs.existsSync(oldCodePath)
    ? fs.readFileSync(oldCodePath, 'utf8')
    : execSync('git show 4ab0c92:code3.15.0.text', { cwd: ROOT, encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 });
  const oldEnv = setupH5Env(oldCodeSrc);
  oldEnv.env.clock.advance(5000);
  oldEnv.env.callDoPost({ action: 'STUDENT_CHECKIN', requestId: 'OLD_1', classId: 'C1', studentId: '2200001', credential: oldEnv.creds['2200001'], qrPayload: 'BUTTON_GPS_CHECKIN', lat: 10.76263, lng: 106.66018, accuracy: 12, deviceFp: 'FP_1' });
  oldEnv.att.resetStats();
  oldEnv.env.callDoPost({ action: 'STUDENT_CHECKIN', requestId: 'OLD_2', classId: 'C1', studentId: '2200002', credential: oldEnv.creds['2200002'], qrPayload: 'BUTTON_GPS_CHECKIN', lat: 10.76264, lng: 106.66019, accuracy: 12, deviceFp: 'FP_2' });
  assert.ok(oldEnv.att.stats.rowsRead >= 2500, '4ab0c92 must scan all >=2,500 Attendance_Log rows inside lock on check-in #2');

  // Current v3.15.1 verification
  const { env: rt, att: attSheet, creds } = setupH5Env(null);
  const sesId = String(rt.ss.getSheetByName('Sessions_Log').v[1][0]);

  // Evict warm cache to test TRUE cache-miss tail scan on 2,500-row Attendance_Log
  rt.cache.api.getScriptCache().remove('SES_ATT_MAP_V36_' + sesId);
  attSheet.resetStats();
  rt.clock.advance(5000);
  const chk1 = rt.callDoPost({
    action: 'STUDENT_CHECKIN', requestId: 'REQ_CHK_001', classId: 'C1', studentId: '2200001',
    credential: creds['2200001'], qrPayload: 'BUTTON_GPS_CHECKIN', lat: 10.76263, lng: 106.66018, accuracy: 12, deviceFp: 'FP_1'
  });
  assert.strictEqual(chk1.ok, true);
  assert.strictEqual(chk1.receipt.status, 'P');
  assert.ok(attSheet.stats.rowsRead <= 300, `H5 miss tail-scan must read <=300 rows (1 tail chunk), got ${attSheet.stats.rowsRead}`);

  // [H1]: Wrong credential blocked on REQ_REC_, SES_ATT_, CHECK_RECEIPT, and attacker RL_CREC_ does NOT DoS real student
  const leak1 = rt.callDoPost({ action: 'STUDENT_CHECKIN', requestId: 'REQ_CHK_001', classId: 'C1', studentId: '2200001', credential: 'wrong_cred_1', qrPayload: 'BUTTON_GPS_CHECKIN', lat: 10.76263, lng: 106.66018, accuracy: 12, deviceFp: 'FP_X' });
  assert.strictEqual(leak1.ok, false);
  assert.strictEqual(leak1.receipt, undefined);
  const leak2 = rt.callDoPost({ action: 'STUDENT_CHECKIN', requestId: 'REQ_NEW_ATK', classId: 'C1', studentId: '2200001', credential: 'wrong_cred_2', qrPayload: 'BUTTON_GPS_CHECKIN', lat: 10.76263, lng: 106.66018, accuracy: 12, deviceFp: 'FP_X' });
  assert.strictEqual(leak2.ok, false);
  assert.strictEqual(leak2.receipt, undefined);
  const badCrec = rt.callDoPost({ action: 'CHECK_RECEIPT', requestId: 'REQ_CHK_001', studentId: '2200001', credential: 'wrong_cred_3', sessionId: sesId });
  assert.strictEqual(badCrec.code, 'ERR_CREDENTIAL_MISMATCH');
  for (let k = 0; k < 7; k++) {
    rt.callDoPost({ action: 'CHECK_RECEIPT', requestId: 'REQ_MISS_' + k, studentId: '2200001' });
  }
  rt.cache.api.getScriptCache().remove('REQ_REC_REQ_CHK_001');
  const ownerCrec = rt.callDoPost({ action: 'CHECK_RECEIPT', requestId: 'REQ_CHK_001', studentId: '2200001', credential: creds['2200001'], sessionId: sesId });
  assert.strictEqual(ownerCrec.ok, true, 'Real student CHECK_RECEIPT must hit SES_ATT_ and not be DoS-blocked by unauthenticated spam');

  // [H1]: Revoked student cache entry must NOT leak ERR_REVOKED_BY_TEACHER to wrong credential
  rt.callDoPost({ action: 'TEACHER_MANUAL_MARK', teacherToken: 'HARNESS_MASTER_KEY_2026', classId: 'C1', studentId: '2200018', status: '-' });
  const revLeak = rt.callDoPost({ action: 'STUDENT_CHECKIN', requestId: 'REQ_REV_ATK', classId: 'C1', studentId: '2200018', credential: 'wrong_cred_rev', qrPayload: 'BUTTON_GPS_CHECKIN', lat: 10.76263, lng: 106.66018, accuracy: 12, deviceFp: 'FP_Z' });
  assert.notStrictEqual(revLeak.code, 'ERR_REVOKED_BY_TEACHER', 'H1: Must not leak REVOKED status to wrong credential');

  // [H5]: Check-ins #2..#6 hit cache -> 0 Attendance_Log reads!
  attSheet.resetStats();
  for (let i = 2; i <= 6; i++) {
    const sid = '2200' + String(i).padStart(3, '0');
    const r = rt.callDoPost({
      action: 'STUDENT_CHECKIN', requestId: 'REQ_CHK_00' + i, classId: 'C1', studentId: sid,
      credential: creds[sid], qrPayload: 'BUTTON_GPS_CHECKIN', lat: 10.762625 + i * 0.00001, lng: 106.660175 + i * 0.00001, accuracy: 11, deviceFp: 'FP_' + i
    });
    assert.strictEqual(r.ok, true);
  }
  assert.strictEqual(attSheet.stats.rowsRead, 0, `H5: Expected 0 Attendance_Log rows read on warm cache check-ins #2..#6, got ${attSheet.stats.rowsRead}`);

  // [Step 17]: Sync holds ScriptLock while 10 check-ins arrive -> ERR_SERVER_BUSY, spamKey cleared, immediate retry (+50ms) succeeds!
  const rowsBeforeBusy = attSheet.getLastRow();
  rt.lock.holdExternal('TWO_WAY_SYNC');
  assert.strictEqual(rt.lock.api.getScriptLock().hasLock(), false, 'Harness hasLock() must be false when held externally');
  for (let i = 7; i <= 16; i++) {
    const sid = '2200' + String(i).padStart(3, '0');
    const busyRes = rt.callDoPost({
      action: 'STUDENT_CHECKIN', requestId: 'REQ_BUSY_' + i, classId: 'C1', studentId: sid,
      credential: creds[sid], qrPayload: 'BUTTON_GPS_CHECKIN', lat: 10.76264, lng: 106.66019, accuracy: 12, deviceFp: 'FP_' + i
    });
    assert.strictEqual(busyRes.code, 'ERR_SERVER_BUSY');
    assert.strictEqual(rt.cache.api.getScriptCache().get('RL_CHK_' + sid), null, 'spamKey must be cleared immediately on ERR_SERVER_BUSY');
  }
  assert.strictEqual(attSheet.getLastRow(), rowsBeforeBusy, 'No partial rows written while lock held');
  rt.lock.releaseExternal();

  // Immediate retry only +50ms later (well inside 2s RL_CHK_ TTL!) must succeed
  rt.clock.advance(50);
  const immRetry = rt.callDoPost({
    action: 'STUDENT_CHECKIN', requestId: 'REQ_BUSY_7_RETRY', classId: 'C1', studentId: '2200007',
    credential: creds['2200007'], qrPayload: 'BUTTON_GPS_CHECKIN', lat: 10.76264, lng: 106.66019, accuracy: 12, deviceFp: 'FP_7'
  });
  assert.strictEqual(immRetry.ok, true, 'Immediate retry 50ms after lock release must succeed');

  // [H6]: Arrival at presentUntil - 1s (+5s lock delay) -> 'P'; arrival after presentUntil -> 'L'; EXTEND_2M + arrivalMs upgrades 'L' -> 'P' in-place
  rt.clock.set(t0 + 179000);
  rt.lock.setOnTryLock(() => { rt.clock.advance(5000); });
  const h6Present = rt.callDoPost({
    action: 'STUDENT_CHECKIN', requestId: 'REQ_H6_P', classId: 'C1', studentId: '2200008',
    credential: creds['2200008'], qrPayload: 'BUTTON_GPS_CHECKIN', lat: 10.76265, lng: 106.66020, accuracy: 14, deviceFp: 'FP_8'
  });
  rt.lock.setOnTryLock(null);
  assert.strictEqual(h6Present.receipt.status, 'P', 'H6: Arrival 1s before presentUntil with +5s lock delay must record P');

  rt.clock.set(t0 + 200000); // > presentUntil (180s)
  const h6Late = rt.callDoPost({
    action: 'STUDENT_CHECKIN', requestId: 'REQ_H6_L', classId: 'C1', studentId: '2200009',
    credential: creds['2200009'], qrPayload: 'BUTTON_GPS_CHECKIN', lat: 10.76266, lng: 106.66021, accuracy: 14, deviceFp: 'FP_9'
  });
  assert.strictEqual(h6Late.receipt.status, 'L', 'H6: Arrival after presentUntil must record L');
  const rowsBeforeUpgrade = attSheet.getLastRow();

  // Lecturer extends +2m (presentUntil becomes t0 + 320_000); SV 9 taps at t0 + 319_000 with +5s lock delay -> upgraded L -> P in-place!
  rt.callDoPost({ action: 'TEACHER_CONTROL_SESSION', teacherToken: 'HARNESS_MASTER_KEY_2026', classId: 'C1', subAction: 'EXTEND_2M', requestId: 'EXT_1' });
  rt.clock.set(t0 + 319000);
  rt.lock.setOnTryLock(() => { rt.clock.advance(5000); });
  const h6Upgraded = rt.callDoPost({
    action: 'STUDENT_CHECKIN', requestId: 'REQ_H6_UPG', classId: 'C1', studentId: '2200009',
    credential: creds['2200009'], qrPayload: 'BUTTON_GPS_CHECKIN', lat: 10.76266, lng: 106.66021, accuracy: 14, deviceFp: 'FP_9'
  });
  rt.lock.setOnTryLock(null);
  assert.strictEqual(h6Upgraded.receipt.status, 'P', 'H6: canUpgradeLate must use arrivalMs to upgrade L -> P');
  assert.strictEqual(attSheet.getLastRow(), rowsBeforeUpgrade, 'L -> P upgrade must overwrite existing row in-place');
});

// ---------------------------------------------------------------------------
// 4. Step 5 [H2]: Per-Device Lock, Global Lockout Exemption for Lecturer, & Hard Flood Ceiling (>=150)
// ---------------------------------------------------------------------------
check('H2: per-device 5-fail blocks same device, 30-fail allows lecturer PC, >=150 flood blocks unauthenticated bots while keeping active lecturer poll alive', () => {
  const rt = createGasRuntime({ rootDir: ROOT });
  rt.ctx.refreshTempPcCode(rt.ss, true);
  const firstCode = rt.props.store.TEMP_PC_CODE;
  rt.ctx.refreshTempPcCode(rt.ss, true);
  const secondCode = rt.props.store.TEMP_PC_CODE;
  assert.strictEqual(rt.props.store.TEMP_PC_PREV, firstCode);

  // TEMP_PC_PREV fails with ERR_UNAUTHORIZED on both TEACHER_AUTH & TEACHER_GET_STATE without incrementing AUTH_FAIL_GLOBAL
  assert.strictEqual(rt.callDoPost({ action: 'TEACHER_AUTH', teacherToken: firstCode, deviceFp: 'TEA_PC_1' }).code, 'ERR_UNAUTHORIZED');
  for (let i = 0; i < 6; i++) {
    assert.strictEqual(rt.callDoPost({ action: 'TEACHER_GET_STATE', teacherToken: firstCode, classId: 'C1', deviceFp: 'TEA_PC_1' }).code, 'ERR_UNAUTHORIZED');
  }
  assert.strictEqual(rt.cache.api.getScriptCache().get('AUTH_FAIL_GLOBAL'), null);

  // 5 wrong attempts on SAME_ATK_DEV locks that device even if 6th attempt guesses secondCode!
  const wrongToken = secondCode === '000000' ? '999999' : '000000';
  for (let i = 0; i < 5; i++) {
    rt.callDoPost({ action: 'TEACHER_AUTH', teacherToken: wrongToken, deviceFp: 'SAME_ATK_DEV' });
  }
  const sameDevRightGuess = rt.callDoPost({ action: 'TEACHER_AUTH', teacherToken: secondCode, deviceFp: 'SAME_ATK_DEV' });
  assert.strictEqual(sameDevRightGuess.ok, false);
  assert.strictEqual(sameDevRightGuess.code, 'ERR_AUTH_LOCKED', 'Locked device must not accept 6-digit guesses');

  // 25 more wrong attempts across rotating devices -> hits 30 global lockout
  for (let i = 0; i < 25; i++) {
    rt.callDoPost({ action: 'TEACHER_AUTH', teacherToken: wrongToken, deviceFp: 'BOT_' + i });
  }
  assert.strictEqual(rt.callDoPost({ action: 'TEACHER_AUTH', teacherToken: wrongToken, deviceFp: 'BOT_99' }).code, 'ERR_AUTH_LOCKED');

  // Legitimate lecturer PC (TEA_PC_2) still logs in cleanly at globalFails ~31!
  const goodAuth = rt.callDoPost({ action: 'TEACHER_AUTH', teacherToken: secondCode, deviceFp: 'TEA_PC_2' });
  assert.strictEqual(goodAuth.ok, true);

  // Bot floods 130 more rotating-device guesses -> globalFails >= 150 hard ceiling
  for (let i = 100; i < 230; i++) {
    rt.callDoPost({ action: 'TEACHER_AUTH', teacherToken: wrongToken, deviceFp: 'BOT_' + i });
  }
  // Unauthenticated bot guessing secondCode is now BLOCKED by >=150 hard ceiling!
  const floodBotRightGuess = rt.callDoPost({ action: 'TEACHER_AUTH', teacherToken: secondCode, deviceFp: 'BOT_LUCKY_999' });
  assert.strictEqual(floodBotRightGuess.ok, false);
  assert.strictEqual(floodBotRightGuess.code, 'ERR_AUTH_LOCKED', 'Hard >=150 flood ceiling must reject unauthenticated 6-digit brute-force');

  // Already-authenticated lecturer PC (TEA_PC_2) STILL polls TEACHER_GET_STATE without interruption!
  const goodPoll = rt.callDoPost({ action: 'TEACHER_GET_STATE', teacherToken: secondCode, classId: 'C1', deviceFp: 'TEA_PC_2' });
  assert.strictEqual(goodPoll.ok, true, 'Authenticated lecturer PC polling must stay alive even during >=150 bot flood');

  // Master key always works and clears lockouts
  assert.strictEqual(rt.callDoPost({ action: 'TEACHER_AUTH', teacherToken: 'HARNESS_MASTER_KEY_2026', deviceFp: 'SAME_ATK_DEV' }).ok, true);
});

// ---------------------------------------------------------------------------
// 5. Step 6 [H7], Step 9 [H8] & Step 14: Safe Delete/Restore, Hydrate ISO Dates, Tail Pad & Fast No-op Stamp
// ---------------------------------------------------------------------------
check('H7 + H8 + Step 14: backup-first delete, restore hydrates ISO Dates + tail pad, parseDateCell_ cross-TZ, import busy retry & fast no-op mutation marker', () => {
  const t0 = Date.parse('2026-11-27T01:00:00Z');
  const rt = createGasRuntime({
    rootDir: ROOT,
    loadSync: true,
    initialMs: t0,
    sheetOpts: {
      locale: 'en_US',
      classes: [{ id: 'C1', name: 'Class 1' }, { id: 'C2', name: 'Class 2' }],
      rosters: {
        C1: [{ id: '0012345', name: 'SV C1' }],
        C2: [{ id: '0099999', name: 'SV C2' }]
      }
    }
  });

  const sesSheet = rt.ss.getSheetByName('Sessions_Log');
  const attSheet = rt.ss.getSheetByName('Attendance_Log');
  const isoOpen = new Date(t0 - 86400000).toISOString();
  sesSheet.appendRow(['SES_C1', 'C1', '26Nov_0800', new Date(isoOpen), new Date(isoOpen), new Date(isoOpen), '', 10.76, 106.66, 100, 'STATIC']);
  sesSheet.appendRow(['SES_C2', 'C2', '27Nov_0800', new Date(t0), new Date(t0 + 180000), new Date(t0 + 900000), '', 10.76, 106.66, 100, 'STATIC']);
  attSheet.appendRow(['ATT_1', 'REQ_1', 'SES_C1', 'C1', '0012345', 'P', new Date(isoOpen), 10, 10, 'GPS_1TAP']);
  attSheet.appendRow(['ATT_2', 'REQ_2', 'SES_C2', 'C2', '0099999', 'L', new Date(t0 + 190000), 10, 10, 'GPS_1TAP']);

  // Warm C2 session map cache (rowIndex = 3 before C1 deletion)
  const c2MapBefore = rt.ctx.getSessionAttendanceMap(rt.ss, 'SES_C2', false);
  assert.strictEqual(c2MapBefore['0099999'].rowIndex, 3);

  // Simulated setValues failure preserves all rows AND already wrote backup
  attSheet.beforeSetValues = () => { throw new Error('Simulated setValues failure'); };
  assert.throws(() => rt.ctx.deleteSelectedClasses(['C1']), /Simulated setValues failure/);
  attSheet.beforeSetValues = null;
  assert.strictEqual(attSheet.getLastRow(), 3);
  const firstBk = rt.ctx.readDeletedClassBackup_(rt.ss);
  assert.ok(firstBk && firstBk.classTabs.C1 && firstBk.sessionRows.length === 1);

  // Restore SES_C1 row rewritten prior to simulated attSheet failure, then run clean deleteSelectedClasses(['C1'])
  sesSheet.v.splice(1, 0, ['SES_C1', 'C1', '26Nov_0800', new rt.clock.Date(isoOpen), new rt.clock.Date(isoOpen), new rt.clock.Date(isoOpen), '', 10.76, 106.66, 100, 'STATIC']);
  rt.ctx.deleteSelectedClasses(['C1']);
  assert.strictEqual(attSheet.getLastRow(), 2);
  assert.strictEqual(rt.cache.api.getScriptCache().get('SES_ATT_MAP_V36_SES_C2'), null, 'Surviving class session map cache must be invalidated after row shift');

  // Restore C1 from JSON backup (where Dates became ISO UTC strings like v3.15.0) -> hydrates back to Date objects & sets QR_ATT_RESTORE_TAIL_PAD!
  const bkSnap = rt.ctx.readDeletedClassBackup_(rt.ss);
  assert.strictEqual(typeof bkSnap.sessionRows[0][3], 'string', 'JSON backup stores Date as ISO string');
  const restRes = rt.ctx.restoreDeletedClassBackup_(rt.ss, bkSnap);
  assert.strictEqual(restRes.busy, false);
  const restoredSesRow = sesSheet.v[sesSheet.v.length - 1];
  const restoredAttRow = attSheet.v[attSheet.v.length - 1];
  assert.ok(restoredSesRow[3] && typeof restoredSesRow[3].getTime === 'function', 'Restored Sessions_Log timestamp must be hydrated back to Date');
  assert.ok(restoredAttRow[6] && typeof restoredAttRow[6].getTime === 'function', 'Restored Attendance_Log timestamp must be hydrated back to Date');
  assert.strictEqual(restoredAttRow[4], '0012345', 'Leading-zero MSSV must stay string, never converted to Date/Number');
  const padProp = JSON.parse(rt.props.store.QR_ATT_RESTORE_TAIL_PAD);
  assert.ok(padProp.pad >= 1 && padProp.expiresAtMs > t0, 'QR_ATT_RESTORE_TAIL_PAD must be recorded with 48h TTL');

  // [H8]: Real Date object + cross-TZ XLSX sheet timezone
  const nov12 = new Date(Date.UTC(2026, 10, 12, 0, 0, 0)); // Midnight UTC (00:00Z on Nov 12)
  const parsedUtc = rt.ctx.parseDateCell_(nov12, '11/12/2026', 'UTC');
  assert.strictEqual(parsedUtc.day, 12);
  assert.strictEqual(parsedUtc.month, 11);
  const parsedShort = rt.ctx.parseDateCell_('12/11', '12/11', 'Asia/Ho_Chi_Minh');
  assert.strictEqual(parsedShort.day, 12);
  assert.strictEqual(parsedShort.month, 11);

  // [Step 14g]: normStyleMarkText_ backward-compat with leading apostrophe '+ and safeSheetCell_ against '=CMD'
  assert.strictEqual(rt.ctx.normStyleMarkText_("'+"), '+');
  assert.strictEqual(rt.ctx.safeSheetCell_('=IMPORTXML()'), "'=IMPORTXML()");

  // [Step 14h]: Fast no-op stamp invalidated by bumpSyncWebMutation_() (e.g. in-place L -> P upgrade)
  rt.ctx.saveSync2wNoopStamp_(rt.ss, rt.props.api.getScriptProperties(), new Date(t0), {});
  assert.strictEqual(rt.ctx.isSync2wFastNoop_(rt.ss, rt.props.api.getScriptProperties(), new Date(t0)), true);
  rt.ctx.bumpSyncWebMutation_();
  assert.strictEqual(rt.ctx.isSync2wFastNoop_(rt.ss, rt.props.api.getScriptProperties(), new Date(t0)), false, 'bumpSyncWebMutation_ must break fast no-op stamp');

  // [Step 14b]: importPastDaysFromSheet_ hitting lock busy mid-loop sets _lastBusy = true
  rt.lock.holdExternal('CHECKIN_LOCK');
  const impCnt = rt.ctx.importPastDaysFromSheet_(rt.ss, 'C2', { fileId: 'F1', lastUpdatedMs: 123 }, [
    { dayKey: '2026-10-01', marks: { '0099999': 'P' } },
    { dayKey: '2026-10-02', marks: { '0099999': 'L' } }
  ], { lockWaitMs: 10 });
  rt.lock.releaseExternal();
  assert.strictEqual(impCnt, 0);
  assert.strictEqual(rt.ctx.importPastDaysFromSheet_._lastBusy, true, 'Must flag _lastBusy when lock is busy mid-import');
});

// ---------------------------------------------------------------------------
// 6. Step 13 Backend Mediums: _HIST Today, deleteSheetRowsDescending_, SubAction/QrMode/Duration, REBUILD_DIRTY_, PIN_CGUARD_, & writeManualMarksForDay_ P2
// ---------------------------------------------------------------------------
check('Step 13 Backend Mediums: _HIST today allowed, batch deleteRows + frozen row 2, subAction/qrMode/duration, REBUILD_DIRTY_ backoff, PIN_CGUARD_ & P2 manual rowIndex', () => {
  const t0 = Date.parse('2026-11-27T02:00:00Z');
  const rt = createGasRuntime({
    rootDir: ROOT,
    initialMs: t0,
    propsOpts: { maxValueBytes: 120 },
    sheetOpts: { rosters: { C1: [{ id: '2200001', name: 'SV 1' }, { id: '2200002', name: 'SV 2' }] } }
  });

  // 13e: Storage quota exceeded returns dedicated ERR_RULES_STORAGE
  const rulesQuotaRes = rt.callDoPost({
    action: 'TEACHER_SET_RULES', teacherToken: 'HARNESS_MASTER_KEY_2026', classId: 'C1',
    rules: { baseScore: 10, deductA: 1, deductL: 0.5, deductE: 0.5, eToAbsence: 0.5, banMode: 'BOTH', banAbsences: 6, banAbsUnit: 'COUNT', totalSessions: 30, banScoreBelow: 0, warnAbsMargin: 0.5, warnScoreMargin: 1 }
  });
  assert.strictEqual(rulesQuotaRes.ok, false);
  assert.strictEqual(rulesQuotaRes.code, 'ERR_RULES_STORAGE');

  const rt2 = createGasRuntime({
    rootDir: ROOT,
    initialMs: t0,
    sheetOpts: { rosters: { C1: [{ id: '2200001', name: 'SV 1' }, { id: '2200002', name: 'SV 2' }] } }
  });

  // 13a: _HIST session row for today must NOT block opening a real live P1 session!
  const sesSheet = rt2.ss.getSheetByName('Sessions_Log');
  sesSheet.appendRow(['SES_C1_20261127_HIST', 'C1', '2026-11-27_HIST', new Date(t0 - 1000), new Date(t0 - 1000), new Date(t0 - 1000), new Date(t0 - 1000), 10.762622, 106.660172, 100, 'STATIC']);
  const openAfterHist = rt2.callDoPost({
    action: 'TEACHER_START_SESSION', teacherToken: 'HARNESS_MASTER_KEY_2026', classId: 'C1',
    lat: 10.762622, lng: 106.660172, accuracy: 10, radiusMeters: 100
  });
  assert.strictEqual(openAfterHist.ok, true, '_HIST row must not block opening real live P1 session');

  // 13d: Invalid subAction, qrMode, durationMinutes
  assert.strictEqual(rt2.callDoPost({ action: 'TEACHER_CONTROL_SESSION', teacherToken: 'HARNESS_MASTER_KEY_2026', classId: 'C1', subAction: 'BOGUS_CMD' }).code, 'ERR_INVALID_SUBACTION');
  assert.strictEqual(rt2.callDoPost({ action: 'TEACHER_CONTROL_SESSION', teacherToken: 'HARNESS_MASTER_KEY_2026', classId: 'C1', subAction: 'CLOSE_NOW' }).ok, true);
  assert.strictEqual(rt2.callDoPost({ action: 'TEACHER_CONTROL_SESSION', teacherToken: 'HARNESS_MASTER_KEY_2026', classId: 'C1', subAction: 'OPEN_ROUND_2', durationMinutes: 'NaN' }).code, 'ERR_INVALID_INPUT');
  assert.strictEqual(rt2.callDoPost({ action: 'TEACHER_CONTROL_SESSION', teacherToken: 'HARNESS_MASTER_KEY_2026', classId: 'C1', subAction: 'OPEN_ROUND_2', durationMinutes: 0 }).code, 'ERR_INVALID_INPUT');
  assert.strictEqual(rt2.callDoPost({ action: 'TEACHER_CONTROL_SESSION', teacherToken: 'HARNESS_MASTER_KEY_2026', classId: 'C1', subAction: 'OPEN_ROUND_2', qrMode: 'ROTATING' }).code, 'ERR_INVALID_INPUT');
  assert.strictEqual(rt2.callDoPost({ action: 'TEACHER_CONTROL_SESSION', teacherToken: 'HARNESS_MASTER_KEY_2026', classId: 'C1', subAction: 'OPEN_ROUND_2', durationMinutes: 5, qrMode: 'PIN_10S' }).ok, true);

  // PIN_CGUARD_ on unregistered student ('2200002') locks attacker's credential without locking victim's PIN_GUARD_!
  rt2.callDoPost({ action: 'STUDENT_ONBOARD', classId: 'C1', studentId: '2200001', credential: 'cred_reg_sv1_valid_token_999' });
  for (let k = 0; k < 4; k++) {
    rt2.callDoPost({
      action: 'STUDENT_CHECKIN', requestId: 'PIN_ATK_' + k, classId: 'C1', studentId: '2200002',
      credential: 'attacker_unreg_cred_123456', qrPayload: 'PIN10:999999999999', lat: 10.762622, lng: 106.660172, accuracy: 10, deviceFp: 'ATK_FP'
    });
  }
  const activeR2Id = String(sesSheet.v[sesSheet.v.length - 1][0]);
  assert.strictEqual(rt2.cache.api.getScriptCache().get('PIN_GUARD_' + activeR2Id + '_2200002'), null, 'Unregistered student PIN_GUARD_ must NOT be poisoned by stranger credential');
  const realUnregOnboard = rt2.callDoPost({ action: 'STUDENT_ONBOARD', classId: 'C1', studentId: '2200002', credential: 'real_sv2_cred_abcdef123456' });
  assert.strictEqual(realUnregOnboard.ok, true);

  // Registered student ('2200001') submitting long PIN truncates Pin_Check_Log Submitted_PIN to <= 8 chars
  rt2.callDoPost({
    action: 'STUDENT_CHECKIN', requestId: 'PIN_LONG_1', classId: 'C1', studentId: '2200001',
    credential: 'cred_reg_sv1_valid_token_999', qrPayload: 'PIN10:ABCDEFGHIJKLMNOP', lat: 10.762622, lng: 106.660172, accuracy: 10, deviceFp: 'SV1_FP'
  });
  const pinSheet = rt2.ss.getSheetByName('Pin_Check_Log');
  assert.ok(pinSheet && String(pinSheet.v[pinSheet.v.length - 1][4]).length <= 8, 'Pin_Check_Log Submitted_PIN must be truncated to <= 8 chars');

  // writeManualMarksForDay_ with both P1 & P2 stores distinct rowIndex per sessionId in SES_ATT_
  const dayKey = rt2.ctx.Utilities.formatDate(new Date(t0), 'Asia/Ho_Chi_Minh', 'yyyy-MM-dd');
  const wmRes = rt2.ctx.writeManualMarksForDay_(rt2.ss, 'C1', dayKey, { '2200001': 'P' }, { lockHeld: true });
  assert.strictEqual(wmRes.ok, true);
  assert.ok(wmRes.sessionIds.length >= 2);
  const p1Rec = JSON.parse(rt2.cache.api.getScriptCache().get('SES_ATT_' + wmRes.sessionIds[0] + '_2200001'));
  const p2Rec = JSON.parse(rt2.cache.api.getScriptCache().get('SES_ATT_' + wmRes.sessionIds[1] + '_2200001'));
  assert.notStrictEqual(p1Rec.rowIndex, p2Rec.rowIndex, 'P1 and P2 manual mark cache entries must have distinct rowIndex values');

  // 13b: deleteSheetRowsDescending_ batches contiguous runs & safely clears frozen row 2 when touching maxRows
  const testSh = rt2.ss.insertSheet('Del_Test');
  testSh.v = [['HDR'], ['R2'], ['R3'], ['R4'], ['R5'], ['R6']];
  let batchDeleteCalls = 0;
  const origDelRows = testSh.deleteRows.bind(testSh);
  testSh.deleteRows = (s, c) => { batchDeleteCalls++; return origDelRows(s, c); };
  rt2.ctx.deleteSheetRowsDescending_(testSh, [6, 5, 3]);
  assert.strictEqual(batchDeleteCalls, 1, 'Contiguous rows [5,6] must use 1 deleteRows(5, 2) call');
  assert.deepStrictEqual(testSh.v.map(r => r[0]), ['HDR', 'R2', 'R4']);
  // Deleting all remaining data rows [3, 2] up to maxRows keeps frozen header + cleared row 2 without throwing
  rt2.ctx.deleteSheetRowsDescending_(testSh, [3, 2]);
  assert.strictEqual(testSh.v[0][0], 'HDR');

  // 13c: REBUILD_DIRTY_ set when lock busy, and REBUILD_BACKOFF_ set for 60s if rebuild throws during TEACHER_GET_STATE
  rt2.lock.holdExternal('SYNC_HOLD');
  const skipRb = rt2.ctx.rebuildSingleClassGrid(rt2.ss, 'C1');
  rt2.lock.releaseExternal();
  assert.strictEqual(skipRb.rebuildSkipped, true);
  assert.strictEqual(rt2.cache.api.getScriptCache().get('REBUILD_DIRTY_C1'), '1');
  const c1Sh = rt2.ss.getSheetByName('C1');
  c1Sh.beforeSetValues = () => { throw new Error('Grid formula error'); };
  const stWithErr = rt2.callDoPost({ action: 'TEACHER_GET_STATE', teacherToken: 'HARNESS_MASTER_KEY_2026', classId: 'C1' });
  c1Sh.beforeSetValues = null;
  assert.strictEqual(stWithErr.ok, true);
  assert.strictEqual(stWithErr.rebuildSkipped, true);
  assert.strictEqual(rt2.cache.api.getScriptCache().get('REBUILD_BACKOFF_C1'), '1', 'Failed dirty rebuild must set 60s REBUILD_BACKOFF_');
});

// ---------------------------------------------------------------------------
// 7. Steps 7, 8, 10, 11, 12, 15, 16 & 17 Comprehensive Frontend Behavioral Suite
// ---------------------------------------------------------------------------
check('Frontend Steps 7–16: H3/H4/?pair=/H9, Check-in button state (not stuck), IDB timeout safety, Spot Check/Clipboard/Modal error, & a11y/CSS', async () => {
  const scSrc = fs.readFileSync(path.join(ROOT, 'js', 'schedule-config.js'), 'utf8');
  const arSrc = fs.readFileSync(path.join(ROOT, 'js', 'attendance-rules.js'), 'utf8');
  const stuSrc = fs.readFileSync(path.join(ROOT, 'js', 'student.js'), 'utf8');
  const teaSrc = fs.readFileSync(path.join(ROOT, 'js', 'teacher.js'), 'utf8');
  const cssSrc = fs.readFileSync(path.join(ROOT, 'css', 'styles.css'), 'utf8');

  // Step 16 CSS static verification: .stu-pin-hidden-input font-size: 16px & #15803d contrast
  assert.ok(/\.stu-pin-hidden-input\s*\{[^}]*font-size:\s*16px/s.test(cssSrc), '.stu-pin-hidden-input must set font-size: 16px for iOS zoom prevention');
  assert.ok(cssSrc.includes('#15803d'), 'styles.css must use #15803d AA contrast green');

  let fakeNow = Date.parse('2026-11-27T01:00:00Z');
  class VmDate extends Date {
    constructor(...a) { if (a.length) super(...a); else super(fakeNow); }
    static now() { return fakeNow; }
  }

  const localStore = {};
  const sessionStore = {};
  const allCreatedEls = [];
  const makeEl = (id) => {
    const el = {
      id, value: '', textContent: '', innerHTML: '', disabled: false, open: false, className: '',
      style: {}, dataset: {}, attributes: {}, _listeners: {}, offsetWidth: 100,
      classList: {
        _s: new Set(['box-teacher-dashboard', 'app-modal', 'center-modal', 'confirm-modal', 'stu-p2-pin-box', 'app-modal-inline-status', 'tea-session-inline-status', 'checkin-inline-status'].includes(id) ? ['hidden'] : []),
        add(...cs) { cs.forEach(c => this._s.add(c)); },
        remove(...cs) { cs.forEach(c => this._s.delete(c)); },
        contains(c) { return this._s.has(c); },
        toggle(c, f) { if (f === undefined) { this._s.has(c) ? this._s.delete(c) : this._s.add(c); } else { f ? this._s.add(c) : this._s.delete(c); } }
      },
      setAttribute(k, v) { this.attributes[k] = String(v); },
      getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attributes, k) ? this.attributes[k] : null; },
      removeAttribute(k) { delete this.attributes[k]; },
      addEventListener(ev, fn) { (this._listeners[ev] || (this._listeners[ev] = [])).push(fn); },
      removeEventListener() {},
      appendChild() {},
      removeChild() {},
      select() {},
      querySelector: () => null,
      querySelectorAll: () => [],
      focus() { doc.activeElement = el; }
    };
    allCreatedEls.push(el);
    return el;
  };
  const els = {};
  const getEl = (id) => (els[id] || (els[id] = makeEl(id)));
  getEl('app-modal-title').setAttribute('data-i18n', 'modal_confirm_title');

  let searchStr = '';
  let fetchHandler = async () => ({ ok: true, json: async () => ({ ok: true, classes: [], serverNowMs: fakeNow }) });
  let idbShouldTimeout = false;
  const idbBacking = { cc_device_cred: 'ORIG_IDB_ESTABLISHED_CRED_9876543210' };
  const timers = [];

  const fakeIndexedDB = {
    open() {
      const req = { result: null, onsuccess: null, onerror: null, onupgradeneeded: null, onblocked: null };
      if (!idbShouldTimeout) {
        Promise.resolve().then(() => {
          req.result = {
            objectStoreNames: { contains: () => true },
            close() {},
            transaction(_store, mode) {
              const tx = {
                oncomplete: null, onerror: null, onabort: null,
                objectStore() {
                  return {
                    get(k) {
                      const r = { result: idbBacking[k], onsuccess: null, onerror: null };
                      Promise.resolve().then(() => { if (r.onsuccess) r.onsuccess(); });
                      return r;
                    },
                    put(v, k) {
                      if (mode === 'readwrite') idbBacking[k] = v;
                    }
                  };
                }
              };
              Promise.resolve().then(() => Promise.resolve().then(() => { if (tx.oncomplete) tx.oncomplete(); }));
              return tx;
            }
          };
          if (req.onsuccess) req.onsuccess();
        });
      }
      return req;
    }
  };

  const win = {
    Date: VmDate,
    name: '',
    indexedDB: fakeIndexedDB,
    location: { get search() { return searchStr; }, pathname: '/', hash: '', href: 'https://ccs.example.edu/', reload() {} },
    history: { replaceState() {} },
    localStorage: { getItem: k => localStore[k] ?? null, setItem: (k, v) => { localStore[k] = String(v); }, removeItem: k => { delete localStore[k]; } },
    sessionStorage: { getItem: k => sessionStore[k] ?? null, setItem: (k, v) => { sessionStore[k] = String(v); }, removeItem: k => { delete sessionStore[k]; } },
    navigator: {
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18.0 Mobile/15E148 Safari/604.1',
      geolocation: {
        getCurrentPosition: null,
        watchPosition(ok) {
          ok({ coords: { latitude: 10.762623, longitude: 106.660173, accuracy: 11 } });
          ok({ coords: { latitude: 10.762625, longitude: 106.660175, accuracy: 12 } });
          return 1;
        },
        clearWatch() {}
      },
      clipboard: { writeText: async () => { throw new Error('Clipboard denied'); } }
    },
    addEventListener() {},
    removeEventListener() {},
    setTimeout: (fn, ms) => {
      const id = timers.length + 1;
      const entry = { id, fn, ms: Number(ms || 0), cleared: false };
      timers.push(entry);
      if (entry.ms < 1200) {
        Promise.resolve().then(() => { if (!entry.cleared) fn(); });
      }
      return id;
    },
    clearTimeout: (id) => { const t = timers.find(x => x.id === id); if (t) t.cleared = true; },
    setInterval: () => 1,
    clearInterval() {},
    requestAnimationFrame: cb => cb(),
    fetch: (...args) => fetchHandler(...args)
  };
  win.navigator.geolocation.getCurrentPosition = (function (ok) {
    ok({ coords: { latitude: 10.762622, longitude: 106.660172, accuracy: 10, altitude: 12, altitudeAccuracy: 4 }, timestamp: fakeNow });
  }).bind(null);

  const doc = {
    title: 'CCS',
    cookie: '',
    readyState: 'complete',
    documentElement: { lang: 'vi' },
    body: makeEl('body'),
    activeElement: null,
    execCommand: () => false,
    getElementById: id => getEl(id),
    querySelector: () => null,
    querySelectorAll: (sel) => {
      if (sel === '[data-i18n]') return allCreatedEls.filter(e => e.getAttribute('data-i18n'));
      if (sel === '.roster-info-clickable[data-roster-sid]') return allCreatedEls.filter(e => e.getAttribute('data-roster-sid'));
      return [];
    },
    createElement: tag => makeEl(tag),
    addEventListener() {}
  };
  win.document = doc;

  const ctx = vm.createContext(Object.assign({}, win, {
    window: win, document: doc, navigator: win.navigator, location: win.location, history: win.history,
    localStorage: win.localStorage, sessionStorage: win.sessionStorage, indexedDB: fakeIndexedDB,
    fetch: (...args) => fetchHandler(...args),
    setTimeout: win.setTimeout, clearTimeout: win.clearTimeout, setInterval: win.setInterval, clearInterval: win.clearInterval,
    console, Math, Number, String, JSON, Array, Object, Boolean, Set, Map, Error, RegExp, Promise,
    Date: VmDate, URLSearchParams, atob, btoa, isFinite, isNaN, parseInt, parseFloat, encodeURIComponent, decodeURIComponent
  }));

  vm.runInContext(arSrc, ctx, { filename: 'attendance-rules.js' });
  vm.runInContext(scSrc, ctx, { filename: 'schedule-config.js' });
  vm.runInContext(stuSrc, ctx, { filename: 'student.js' });
  vm.runInContext(teaSrc, ctx, { filename: 'teacher.js' });

  // [Step 15.1]: ensureDeviceVaultReady timeout (>1500ms) must NOT overwrite IDB cc_device_cred and must retry cleanly!
  localStore.cc_device_cred = 'TEMP_FRESH_CRED_LOCAL_111111111111111';
  idbShouldTimeout = true;
  const pTimeout = ctx.ensureDeviceVaultReady();
  timers.filter(t => !t.cleared && t.ms >= 1500).forEach(t => t.fn());
  const resTimeout = await pTimeout;
  assert.strictEqual(resTimeout, false, 'Timed-out ensureDeviceVaultReady must resolve false');
  assert.strictEqual(idbBacking.cc_device_cred, 'ORIG_IDB_ESTABLISHED_CRED_9876543210', 'IDB timeout must NEVER overwrite original IDB credential');
  idbShouldTimeout = false;
  const resRetry = await ctx.ensureDeviceVaultReady();
  assert.strictEqual(resRetry, true);
  assert.strictEqual(localStore.cc_device_cred, 'ORIG_IDB_ESTABLISHED_CRED_9876543210', 'Subsequent ensureDeviceVaultReady retry must restore original IDB credential');

  // [H4]: New device (no profiles) + foreign ?onboard= keeps customOnboardApiUrl = '' until confirmed; existing profile unaffected
  delete localStore.cc_student_profiles;
  const evilUrl = 'https://script.google.com/macros/s/EVIL_DEPLOY_ENDPOINT_12345/exec';
  searchStr = '?onboard=' + Buffer.from(JSON.stringify({ api: evilUrl })).toString('base64url');
  ctx.handleUrlDeepLinks();
  assert.strictEqual(win.customOnboardApiUrl, '', 'Unconfirmed foreign ?onboard= must NOT set customOnboardApiUrl');
  assert.strictEqual(getEl('confirm-modal').classList.contains('hidden'), false, 'Foreign ?onboard= must open confirmation modal');
  ctx.closeConfirmModal();

  // [?pair=]: Foreign API pairing link also opens confirmation modal instead of auto-submitting Master Key!
  getEl('inp-tea-api').value = 'https://script.google.com/macros/s/ORIG_TEA/exec';
  searchStr = '?pair=' + Buffer.from(JSON.stringify({ api: evilUrl, tkey: 'MASTER_SECRET' })).toString('base64url');
  ctx.handleUrlDeepLinks();
  assert.strictEqual(getEl('inp-tea-api').value, 'https://script.google.com/macros/s/ORIG_TEA/exec', 'Foreign ?pair= must not overwrite #inp-tea-api before confirmation');
  assert.strictEqual(getEl('confirm-modal').classList.contains('hidden'), false);
  ctx.closeConfirmModal();

  // [H4 existing profile]:
  localStore.cc_student_profiles = JSON.stringify({
    INST_1: {
      installationId: 'INST_1', studentId: '0012345', fullName: 'SV Test',
      apiUrl: 'https://script.google.com/macros/s/ORIG_DEPLOY_ENDPOINT_12345/exec',
      enrolledClasses: [{
        classId: 'C1', className: 'Class 1', sessionOpenNow: true, activeRound: 1, activeSessionId: 'SES_LIVE_1',
        attendanceStats: { P: 5, L: 1, E: 0, A: 1, total: 7, attendanceScore: 17, equivAbsences: 1, examStatus: 'OK', rules: { baseScore: 20 }, history: [{ dayKey: '2026-11-20', date: '20/11/2026', status: 'P' }] }
      }]
    }
  });
  localStore.cc_active_inst = 'INST_1';
  searchStr = '?onboard=' + Buffer.from(JSON.stringify({ api: evilUrl })).toString('base64url');
  ctx.handleUrlDeepLinks();
  assert.strictEqual(JSON.parse(localStore.cc_student_profiles).INST_1.apiUrl, 'https://script.google.com/macros/s/ORIG_DEPLOY_ENDPOINT_12345/exec');

  // [Step 11.4 & Step 16c]: / ${baseVal} custom baseScore 20 & aria-expanded toggle on #stu-attendance-summary
  getEl('sel-student-class').value = 'C1';
  ctx.renderStudentAttendanceSummary('INST_1', 'C1');
  assert.ok(getEl('stu-attendance-summary').innerHTML.includes('/ 20'), 'Must render custom baseScore / 20 instead of hardcoded / 10');
  assert.strictEqual(getEl('stu-attendance-summary').getAttribute('aria-expanded'), 'false');
  ctx.toggleStudentAttendanceHistory();
  assert.strictEqual(getEl('stu-attendance-summary').getAttribute('aria-expanded'), 'true');

  // [Step 11.1]: Successful executeStudentCheckIn transitions button immediately to btn-checkin-done-P (NOT stuck on submitting!)
  let lastPostedBody = null;
  fetchHandler = async (_url, opts) => {
    lastPostedBody = JSON.parse(opts.body);
    return {
      ok: true,
      json: async () => ({
        ok: true, code: 'CONFIRMED_PRESENT', serverNowMs: fakeNow,
        receipt: { sessionId: 'SES_LIVE_1', round: 1, classId: 'C1', studentId: '0012345', status: 'P', time: '08:01:00', distanceMeters: 8 }
      })
    };
  };
  await ctx.executeStudentCheckIn('BUTTON_GPS_CHECKIN');
  assert.strictEqual(getEl('btn-start-checkin').classList.contains('btn-checkin-done-P'), true, 'Button must immediately transition to btn-checkin-done-P after check-in');
  assert.ok(!getEl('btn-start-checkin').innerHTML.includes(ctx.t('stu_submitting_btn')), 'Button must NOT stay stuck on submitting text');

  // [Step 11.2]: ERR_TIMEOUT on STUDENT_CHECKIN triggers CHECK_RECEIPT WITH credential & sessionId!
  localStore['cc_receipt_C1_' + ctx.getTodayDateKey()] = '';
  const seenActions = [];
  fetchHandler = async (_url, opts) => {
    const b = JSON.parse(opts.body);
    seenActions.push(b);
    if (b.action === 'STUDENT_CHECKIN') {
      const abErr = new Error('Aborted');
      abErr.name = 'AbortError';
      throw abErr;
    }
    return {
      ok: true,
      json: async () => ({
        ok: true, code: 'RECEIPT_FOUND',
        receipt: { sessionId: 'SES_LIVE_1', round: 1, classId: 'C1', studentId: '0012345', status: 'P', time: '08:02:00', distanceMeters: 9 }
      })
    };
  };
  await ctx.executeStudentCheckIn('BUTTON_GPS_CHECKIN');
  const crecCall = seenActions.find(x => x.action === 'CHECK_RECEIPT');
  assert.ok(crecCall && crecCall.credential && crecCall.sessionId === 'SES_LIVE_1', 'CHECK_RECEIPT must include credential and active sessionId');
  assert.strictEqual(getEl('btn-start-checkin').classList.contains('btn-checkin-done-P'), true);

  // [H9]: Dual-clock STALE_GPS_TIMESTAMP: skewed client clock (+10m server offset) passes BOTH server-stamped and client-stamped fresh fixes, flags >3m old fix!
  win.ccsServerClockOffsetMs = 600000;
  const freshClientPos = { coords: { latitude: 10.762622, longitude: 106.660172, accuracy: 12, altitude: 15, altitudeAccuracy: 5 }, timestamp: fakeNow - 2000 };
  const freshServerPos = { coords: { latitude: 10.762622, longitude: 106.660172, accuracy: 12, altitude: 15, altitudeAccuracy: 5 }, timestamp: fakeNow + 600000 - 2000 };
  const trulyStalePos = { coords: { latitude: 10.762622, longitude: 106.660172, accuracy: 12, altitude: 15, altitudeAccuracy: 5 }, timestamp: fakeNow - 240000 };
  const movingTrail = [
    { lat: 10.762621, lng: 106.660171, acc: 10 },
    { lat: 10.762624, lng: 106.660173, acc: 10 },
    { lat: 10.762622, lng: 106.660175, acc: 10 }
  ];
  assert.strictEqual(ctx.inspectGpsForSpoofing(freshClientPos, movingTrail).suspicious, false, 'Browser Date.now() timestamp on skewed phone must not false-flag STALE');
  assert.strictEqual(ctx.inspectGpsForSpoofing(freshServerPos, movingTrail).suspicious, false);
  assert.strictEqual(ctx.inspectGpsForSpoofing(trulyStalePos, movingTrail).reason, 'STALE_GPS_TIMESTAMP');

  // [H3]: Corrupt localStorage.cc_teacher_auth must not break valid sessionStorage SESSION auth; +61m alive; +126m logs out
  ctx.saveTeacherAuth('https://script.google.com/macros/s/ORIG_DEPLOY/exec', '123456', 'SESSION');
  localStore.cc_teacher_auth = '{corrupt_json';
  assert.ok(ctx.getTeacherAuth(), 'Corrupt localStorage must not break valid sessionStorage teacher auth');
  getEl('box-teacher-dashboard').classList.remove('hidden');
  fakeNow += 61 * 60 * 1000;
  assert.ok(ctx.getTeacherAuth(), 'SESSION auth must stay valid at +61m');
  fakeNow += 65 * 60 * 1000;
  await ctx.refreshTeacherState();
  assert.strictEqual(getEl('box-teacher-dashboard').classList.contains('hidden'), true);

  // [Step 12]: Teacher clipboard error uses I18N tea_copy_err (not ERR_UNKNOWN), Spot Check failed revoke keeps student, & modal error shows inside #app-modal-inline-status!
  ctx.saveTeacherAuth('https://script.google.com/macros/s/ORIG_DEPLOY/exec', 'MASTER_1', 'LOCAL');
  vm.runInContext(`
    selectedTeacherClassId = 'C1';
    teacherState = {
      selectedClassId: 'C1',
      round2OpenedToday: true,
      roster: [{ studentId: '0012345', fullName: 'SV One', status: 'P', p1Status: 'P', p2Status: 'P' }]
    };
  `, ctx);
  await ctx.copyPresentStudentsList();
  assert.strictEqual(getEl('tea-session-inline-status').textContent, ctx.t('tea_copy_err'), 'Clipboard failure must display tea_copy_err, not ERR_UNKNOWN');

  // Spot Check revoke failure when backend returns ERR_SERVER_BUSY -> must NOT overwrite error with tea_spot_revoked_msg!
  ctx.triggerRandomSpotCheck('RESET');
  fetchHandler = async () => ({ ok: true, json: async () => ({ ok: false, code: 'ERR_SERVER_BUSY' }) });
  await ctx.revokeCurrentSpotStudent();
  assert.ok(!getEl('app-modal-inline-status').textContent.includes(ctx.t('tea_spot_revoked_msg', { name: 'SV One' })), 'Failed spot-check revoke must not report false success');
  assert.strictEqual(getEl('app-modal-inline-status').classList.contains('hidden'), false, 'Error while #app-modal is open must be visible in #app-modal-inline-status');

  // [Step 17]: Open modal + toggleLanguage() translates [data-i18n] elements cleanly without closing modal
  vm.runInContext(`currentLang = 'vi'; applyLanguage();`, ctx);
  assert.strictEqual(getEl('app-modal-title').textContent, 'Xác nhận');
  ctx.toggleLanguage();
  assert.strictEqual(getEl('app-modal').classList.contains('hidden'), false);
  assert.strictEqual(getEl('app-modal-title').textContent, 'Confirmation');
  ctx.closeAppModal();

  // 3-state Unlock button: unbound -> disabled + btn-unlock-disabled, bound -> enabled, pending -> btn-unlock-alert
  vm.runInContext(`
    showRosterNames = true;
    selectedTeacherClassId = 'C1';
    teacherState = {
      selectedClassId: 'C1',
      round2OpenedToday: false,
      activeSession: null,
      pendingDevices: { '2200003': { bindable: true, suspect: false }, '2200001': { bindable: false, suspect: false } },
      roster: [
        { studentId: '2200001', fullName: 'Unbound SV', status: '-', p1Status: '-', deviceBound: false },
        { studentId: '2200002', fullName: 'Bound SV', status: '-', p1Status: '-', deviceBound: true },
        { studentId: '2200003', fullName: 'Pending SV', status: '-', p1Status: '-', deviceBound: true }
      ]
    };
    renderTeacherRoster();
  `, ctx);
  const rosterHtml = getEl('tea-roster-container').innerHTML;
  assert.ok(/id="btn-unlock-2200001"[^>]*btn-unlock-disabled" disabled/.test(rosterHtml), 'Unbound student unlock button must be disabled with btn-unlock-disabled');
  assert.ok(!/id="btn-unlock-2200001"[^>]*btn-unlock-alert/.test(rosterHtml), 'Unbound student must not show btn-unlock-alert');
  assert.ok(/id="btn-unlock-2200002" class="btn btn-outline btn-sm"\s+title=/.test(rosterHtml), 'Bound student without pending switch must stay clickable');
  assert.ok(/id="btn-unlock-2200003" class="btn btn-outline btn-sm btn-unlock-alert"\s+title=/.test(rosterHtml), 'Bound student with pending switch must show btn-unlock-alert');
});

// ---------------------------------------------------------------------------
// 8. Backend deviceBound flag & DEV_BOUND_SET_V1 cache invalidation
// ---------------------------------------------------------------------------
check('Backend deviceBound reflects Device_Registry ACTIVE/REVOKED state & invalidates DEV_BOUND_SET_V1 cache cleanly', () => {
  const rt = createGasRuntime({
    rootDir: ROOT,
    sheetOpts: {
      classes: [{ id: 'C1', name: 'Class 1', regOpen: 'YES' }],
      rosters: { C1: [{ id: '2200001', name: 'SV A' }, { id: '2200002', name: 'SV B' }] }
    }
  });
  const st0 = rt.callDoPost({ action: 'TEACHER_GET_STATE', teacherToken: 'HARNESS_MASTER_KEY_2026', classId: 'C1' });
  assert.strictEqual(st0.ok, true);
  assert.strictEqual(st0.roster.find(r => r.studentId === '2200001').deviceBound, false);
  assert.strictEqual(st0.roster.find(r => r.studentId === '2200002').deviceBound, false);
  assert.ok(rt.cache.api.getScriptCache().get('DEV_BOUND_SET_V1') !== null, 'DEV_BOUND_SET_V1 must be populated');

  // Bind 2200001 via STUDENT_ONBOARD -> cache invalidated -> deviceBound flips true
  const reg = rt.callDoPost({ action: 'STUDENT_ONBOARD', studentId: '2200001', credential: 'CRED_2200001_VALID_16CH' });
  assert.strictEqual(reg.ok, true);
  const st1 = rt.callDoPost({ action: 'TEACHER_GET_STATE', teacherToken: 'HARNESS_MASTER_KEY_2026', classId: 'C1' });
  assert.strictEqual(st1.roster.find(r => r.studentId === '2200001').deviceBound, true);
  assert.strictEqual(st1.roster.find(r => r.studentId === '2200002').deviceBound, false);

  // Teacher unlocks 2200001 (REVOKED, fresh 15-min window) -> cache invalidated -> deviceBound flips false
  const rst = rt.callDoPost({ action: 'TEACHER_RESET_DEVICE', teacherToken: 'HARNESS_MASTER_KEY_2026', studentId: '2200001', requestId: 'RST_1' });
  assert.strictEqual(rst.ok, true);
  const st2 = rt.callDoPost({ action: 'TEACHER_GET_STATE', teacherToken: 'HARNESS_MASTER_KEY_2026', classId: 'C1' });
  assert.strictEqual(st2.roster.find(r => r.studentId === '2200001').deviceBound, false);

  // Advance 10 min (still within 15-min window -> deviceBound=false, refreshes DEV_BOUND_SET_V1 cache for 10 more min)
  rt.clock.advance(10 * 60 * 1000);
  const st2b = rt.callDoPost({ action: 'TEACHER_GET_STATE', teacherToken: 'HARNESS_MASTER_KEY_2026', classId: 'C1' });
  assert.strictEqual(st2b.roster.find(r => r.studentId === '2200001').deviceBound, false);

  // Advance 6 more min (16 min total > 15-min REVOKED_REBIND_WINDOW_MS_) while DEV_BOUND_SET_V1 is STILL cached:
  // Student check-in mismatch must invalidate DEV_BOUND_SET_V1 so deviceBound flips true & pendingDevices appears
  rt.clock.advance(6 * 60 * 1000);
  const openRes = rt.callDoPost({ action: 'TEACHER_START_SESSION', teacherToken: 'HARNESS_MASTER_KEY_2026', classId: 'C1', lat: 10.822, lng: 106.687, radiusMeters: 100, presentMins: 5, lateMins: 60 });
  assert.strictEqual(openRes.ok, true);
  const ciFail = rt.callDoPost({
    action: 'STUDENT_CHECKIN',
    classId: 'C1',
    studentId: '2200001',
    credential: 'CRED_2200001_NEW_PHONE_99',
    qrToken: openRes.activeSession.qrToken,
    lat: openRes.activeSession.roomLat,
    lng: openRes.activeSession.roomLng,
    accuracy: 15
  });
  assert.strictEqual(ciFail.ok, false);
  assert.strictEqual(ciFail.code, 'ERR_CREDENTIAL_MISMATCH');
  const st3 = rt.callDoPost({ action: 'TEACHER_GET_STATE', teacherToken: 'HARNESS_MASTER_KEY_2026', classId: 'C1' });
  assert.strictEqual(st3.roster.find(r => r.studentId === '2200001').deviceBound, true, 'Expired REVOKED must report deviceBound=true so lecturer can unlock again');
  assert.ok(st3.pendingDevices && st3.pendingDevices['2200001'], 'Pending device mismatch must surface for expired REVOKED student');

  // Lecturer clicks Unlock again -> binds pending device immediately and sets ACTIVE
  const rst2 = rt.callDoPost({ action: 'TEACHER_RESET_DEVICE', teacherToken: 'HARNESS_MASTER_KEY_2026', studentId: '2200001', requestId: 'RST_2' });
  assert.strictEqual(rst2.ok, true);
  assert.strictEqual(rst2.boundPending, true);
  const st4 = rt.callDoPost({ action: 'TEACHER_GET_STATE', teacherToken: 'HARNESS_MASTER_KEY_2026', classId: 'C1' });
  assert.strictEqual(st4.roster.find(r => r.studentId === '2200001').deviceBound, true);

  // Exam Ban (.att-ban-solid) CSS contrast guard: history rows have white background so text must NOT be forced white
  const cssSrc = fs.readFileSync(path.join(ROOT, 'css', 'styles.css'), 'utf8');
  assert.ok(!/\.att-ban-solid\s+\.att-history-time[\s\S]{0,120}color:\s*#fff/i.test(cssSrc), '.att-ban-solid must not force white text onto white .att-history-row cards');
  assert.ok(/\.att-ban-solid\s+\.stu-att-chips\s+\.att-dot\.dot-a/.test(cssSrc), '.att-ban-solid .dot-a must remain distinguishable on red background');
});

(async () => {
  for (const t of tasks) {
    try {
      await t.fn();
      passed++;
      console.log('  PASS ' + t.name);
    } catch (e) {
      failed++;
      console.log('  FAIL ' + t.name + '\n       ' + String(e && e.stack ? e.stack : e).split('\n').slice(0, 8).join('\n       '));
    }
  }
  console.log(`\ntest-v3151-audit summary: ${passed} passed, ${failed} failed.`);
  process.exit(failed > 0 ? 1 : 0);
})();
