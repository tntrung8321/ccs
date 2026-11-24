/**
 * v3.14.0 pending-device tests (backend A + B + D). Runs the REAL backend (newest code<X.Y.Z>.text) in a vm with
 * in-memory Sheets/Cache. verifyStudentCredential, resetStudentCredentialInternal, check-in, onboard and
 * handleTeacherGetState are the real functions.
 * Usage: node test-device-pending.js [path-to-backend.text]
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '../../../..');
const newest = fs.readdirSync(ROOT).filter(f => /^code\d+\.\d+\.\d+\.text$/.test(f))
  .sort((a, b) => { const pa = a.match(/\d+/g).map(Number), pb = b.match(/\d+/g).map(Number); for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i]; return 0; }).pop();
const backendSrc = fs.readFileSync(process.argv[2] ? path.resolve(process.argv[2]) : path.join(ROOT, newest), 'utf8');

let failures = 0;
function check(name, fn) {
  try { fn(); console.log('  OK   ' + name); }
  catch (e) { failures++; console.log('  FAIL ' + name + '\n       ' + String(e.stack || e.message).split('\n').slice(0, 3).join('\n       ')); }
}
const eq = (a, b, m) => assert.strictEqual(a, b, m || (a + ' !== ' + b));
const ok = (v, m) => assert.ok(v, m || 'not ok');

const C = { lat: 10.8, lng: 106.6 };
const off = (n, e, base) => { const b = base || C; return { lat: b.lat + n / 111320, lng: b.lng + e / (111320 * Math.cos(b.lat * Math.PI / 180)) }; };
const at = (i, base) => off(i * 3, i * 2, base || C);
const sha = s => crypto.createHash('sha256').update(String(s)).digest('hex');
const cred = (sid, n) => 'cred_' + sid + '_' + (n || 'old') + '_xxxxxxxx';
const sid = i => 'S' + String(i).padStart(3, '0');
const ZALO_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Zalo/23.01.01';

function fmtDate(d, tz, f) {
  const dt = new Date(d);
  if (f === "yyyy-MM-dd'T'HH:mm:ss") return dt.toISOString().slice(0, 19) + 'Z';
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(dt);
  const g = t => parts.find(p => p.type === t).value;
  const mon = new Intl.DateTimeFormat('en-US', { timeZone: tz, month: 'short' }).format(dt);
  return f.replace(/'([^']*)'|yyyy|MMM|MM|dd|HH|mm|ss/g, (m, lit) => lit !== undefined ? lit : ({ yyyy: g('year'), MMM: mon, MM: g('month'), dd: g('day'), HH: g('hour'), mm: g('minute'), ss: g('second') })[m]);
}

function grid(rows) {
  return {
    rows,
    getLastRow: () => rows.length + 1,
    getLastColumn: () => 11,
    appendRow: r => { rows.push(r.slice()); },
    deleteRow: n => { rows.splice(n - 2, 1); },
    getRange: (r, c, nr, nc) => ({
      getValues: () => { const out = []; for (let i = 0; i < (nr || 1); i++) { const row = rows[r - 2 + i] || []; const o = []; for (let j = 0; j < (nc || 1); j++) o.push(row[c - 1 + j] === undefined ? '' : row[c - 1 + j]); out.push(o); } return out; },
      setValues: vals => { for (let i = 0; i < nr; i++) { if (!rows[r - 2 + i]) rows[r - 2 + i] = []; for (let j = 0; j < nc; j++) rows[r - 2 + i][c - 1 + j] = vals[i][j]; } },
      getValue: () => '',
      setValue: v => { if (!rows[r - 2]) rows[r - 2] = []; rows[r - 2][c - 1] = v; }
    })
  };
}

const ROSTER = { C1: [], C2: [] };
for (let i = 1; i <= 8; i++) ROSTER.C1.push({ id: sid(i), name: 'Student ' + i });
for (let i = 101; i <= 103; i++) ROSTER.C2.push({ id: sid(i), name: 'Student ' + i });

function buildEnv() {
  const store = {};
  const cache = { get: k => (k in store ? store[k] : null), put: (k, v) => { store[k] = v; }, remove: k => { delete store[k]; }, removeAll: ks => ks.forEach(k => delete store[k]) };
  const props = {};
  const sheets = {
    Classes_Config: grid([
      ['C1', 'Class 1', 'QR_C1_SECRET', C.lat, C.lng, 100, 3, 15, 'YES'],
      ['C2', 'Class 2', 'QR_C2_SECRET', C.lat, C.lng, 100, 3, 15, 'YES']
    ]),
    Sessions_Log: grid([]), Attendance_Log: grid([]), Device_Registry: grid([]), Audit_Log: grid([]),
    'Setup_&_Dashboard': { getRange: () => ({ getValue: () => '', setValue: () => {} }) }
  };
  const ss = { getSheetByName: n => sheets[n] || null, getName: () => 'M', getId: () => 'X' };
  const sandbox = {
    CacheService: { getScriptCache: () => cache },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) },
    SpreadsheetApp: { flush: () => {}, getActiveSpreadsheet: () => ss },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => (k in props ? props[k] : null), setProperty: (k, v) => { props[k] = String(v); }, deleteProperty: k => { delete props[k]; } }) },
    Utilities: { formatDate: fmtDate },
    console
  };
  const ctx = vm.createContext(sandbox);
  vm.runInContext(backendSrc, ctx);
  const env = { ctx, ss, sheets, store, cache, audit: [], n: 0 };
  ctx.__env = env; ctx.__roster = ROSTER;
  ctx.__sha = s => crypto.createHash('sha256').update(String(s)).digest('hex');
  vm.runInContext(`
    jsonResponse = o => o;
    sha256Hex = s => __sha(s);
    logAudit = (s, actor, action, target, details) => __env.audit.push({ actor, action, target, details });
    getClassRosterMap = (ss, cid) => { const m = {}; (__roster[cid] || []).forEach(s => { m[normalizeId(s.id)] = { studentId: normalizeId(s.id), fullName: s.name }; }); return m; };
    getStoredClassSchedulesMap = () => ({});
    verifyClassroomQr = () => true;
    getStudentClassAttendanceStats = () => ({});
    getTodayCalendarEventsCached = () => [];
    getActiveGroupSplitForClass_ = () => null;
  `, ctx);
  return env;
}

const openSession = (env, classId) => env.ctx.handleTeacherStartSession(env.ss, { classId: classId || 'C1', requestId: 'T' + (++env.n), usePhoneGps: true, lat: C.lat, lng: C.lng, gpsAccuracy: 20 });
const lastSes = env => env.sheets.Sessions_Log.rows[env.sheets.Sessions_Log.rows.length - 1];
const seed = (env, rows) => rows.forEach(r => env.sheets.Device_Registry.rows.push(r));
const dev = (id, c, status, ts) => [id, 'Name ' + id, sha(c), '', status || 'ACTIVE', 0, ts || ''];
const regRow = (env, id) => env.sheets.Device_Registry.rows.find(r => r[0] === id);
function checkIn(env, id, pos, extra, c) {
  env.n++;
  return env.ctx.handleStudentCheckIn(env.ss, Object.assign({
    studentId: id, classId: 'C1', credential: c || cred(id), deviceFp: 'FP_' + id, requestId: 'R' + env.n,
    lat: pos.lat, lng: pos.lng, accuracy: 10
  }, extra || {}), Date.now());
}
const reset = (env, id) => env.ctx.handleTeacherResetDevice(env.ss, { studentId: id });
const state = (env, cid) => env.ctx.handleTeacherGetState(env.ss, { classId: cid || 'C1' });
const pend = (env, id) => { const r = env.store['DEV_PEND_' + id]; return r ? JSON.parse(r) : null; };
const mm = env => env.audit.filter(a => a.action === 'DEVICE_MISMATCH');
const attRows = (env, id) => env.sheets.Attendance_Log.rows.filter(r => r[4] === id);
const ago = (env, id, ms) => { const p = pend(env, id); p.firstMs = Date.now() - ms; env.store['DEV_PEND_' + id] = JSON.stringify(p); };
const NEW = 'new';

function mismatchSetup(opts) {
  opts = opts || {};
  const env = buildEnv();
  seed(env, [dev('S001', cred('S001'), 'ACTIVE'), dev('S002', cred('S002'), 'ACTIVE'), dev('S003', cred('S003'), 'ACTIVE')]);
  openSession(env, 'C1');
  if (opts.mismatch !== false) {
    const r = checkIn(env, 'S001', at(1), { ua: ZALO_UA }, cred('S001', NEW));
    eq(r.code, 'ERR_CREDENTIAL_MISMATCH');
  }
  return env;
}

console.log('--- A. pending created at check-in mismatch ---');
check('mismatch after QR/GPS: pending:true + sessionId, entry in cache only, no Sheet columns added', () => {
  const env = mismatchSetup({ mismatch: false });
  const before = JSON.stringify(env.sheets.Device_Registry.rows);
  const r = checkIn(env, 'S001', at(1), { ua: ZALO_UA }, cred('S001', NEW));
  eq(r.code, 'ERR_CREDENTIAL_MISMATCH'); eq(r.pending, true); eq(r.sessionId, lastSes(env)[0]);
  const p = pend(env, 'S001');
  eq(p.hash, sha(cred('S001', NEW))); eq(p.multi, false); eq(p.fpMatch, ''); eq(p.classId, 'C1'); eq(p.sessionId, lastSes(env)[0]);
  ok(Math.abs(p.firstMs - Date.now()) < 5000, 'firstMs = server arrival');
  eq(JSON.stringify(env.sheets.Device_Registry.rows), before, 'registry untouched');
  eq(env.store['PEND_H_' + sha(cred('S001', NEW))], 'S001');
});
check('uaLabel maps to a fixed label; raw UA never stored, audited or returned', () => {
  const env = mismatchSetup();
  eq(pend(env, 'S001').uaLabel, 'ZALO');
  eq(mm(env).length, 1); ok(/ZALO/.test(mm(env)[0].details));
  const all = JSON.stringify(env.store) + JSON.stringify(env.audit) + JSON.stringify(state(env));
  ok(all.indexOf('Mozilla') < 0 && all.indexOf('iPhone') < 0, 'raw UA leaked');
  eq(env.ctx.uaLabel_('<script>alert(1)</script>'), 'OTHER');
  eq(env.ctx.uaLabel_(''), 'UNKNOWN');
});
check('same hash again keeps firstMs and audit is limited to 1 per 10 min per MSSV', () => {
  const env = mismatchSetup();
  const first = pend(env, 'S001').firstMs;
  ago(env, 'S001', 120000);
  const t0 = pend(env, 'S001').firstMs;
  checkIn(env, 'S001', at(1), {}, cred('S001', NEW));
  eq(pend(env, 'S001').firstMs, t0, 'firstMs not overwritten');
  ok(first >= t0);
  eq(mm(env).length, 1);
});
check('different hash -> multi:true, hashes capped at 3, not bindable', () => {
  const env = mismatchSetup();
  for (let k = 1; k <= 4; k++) checkIn(env, 'S001', at(1), {}, cred('S001', 'x' + k));
  const p = pend(env, 'S001');
  eq(p.multi, true); eq(p.hashes.length, 3);
  const r = checkIn(env, 'S001', at(1), {}, cred('S001', 'x5'));
  eq(r.pending, undefined);
  eq(state(env).pendingDevices.S001.bindable, false);
});
check('fpMatch: same hardware fingerprint as a student who just checked in -> suspect, not bindable', () => {
  const env = mismatchSetup({ mismatch: false });
  eq(checkIn(env, 'S002', at(2), { deviceFp: 'IPHONE|390x844|3' }).ok, true);
  const r = checkIn(env, 'S001', off(1, 1, at(2)), { deviceFp: 'IPHONE|390x844|3' }, cred('S001', NEW));
  eq(r.code, 'ERR_CREDENTIAL_MISMATCH'); eq(r.pending, undefined);
  eq(pend(env, 'S001').fpMatch, 'Student 2');
  eq(JSON.stringify(state(env).pendingDevices.S001), JSON.stringify({ bindable: false, suspect: true }));
});
check('one hash pending for 2 MSSV is blocked', () => {
  const env = mismatchSetup();
  const r = checkIn(env, 'S003', at(3), {}, cred('S001', NEW));
  eq(r.code, 'ERR_CREDENTIAL_MISMATCH'); eq(r.pending, undefined);
  eq(pend(env, 'S003'), null);
});
check('PIN mode: foreign-device early return creates no pending and no hash index', () => {
  const env = mismatchSetup({ mismatch: false });
  lastSes(env)[10] = 'PIN_10S';
  env.cache.removeAll(['ALL_LATEST_SES_V373', 'ALL_LATEST_SES_V35']);
  const r = checkIn(env, 'S001', at(1), { qrPayload: 'PIN:123456' }, cred('S002'));
  eq(r.code, 'ERR_CREDENTIAL_MISMATCH');
  eq(pend(env, 'S001'), null);
  eq(Object.keys(env.store).filter(k => /^(DEV_PEND_|PEND_H_)/.test(k)).length, 0);
  eq(mm(env).length, 0);
});
check('GPS failure never creates a pending entry (check order: GPS before credential)', () => {
  const env = mismatchSetup({ mismatch: false });
  const r = checkIn(env, 'S001', off(5000, 0), {}, cred('S001', NEW));
  eq(r.code, 'ERR_LOCATION_OUT_OF_RANGE');
  eq(pend(env, 'S001'), null);
});

console.log('--- A. pendingDevices in TEACHER_GET_STATE ---');
check('bindable pending -> {bindable:true, suspect:false}; only the viewed class is listed', () => {
  const env = mismatchSetup();
  openSession(env, 'C2');
  seed(env, [dev('S101', cred('S101'), 'ACTIVE')]);
  env.n++;
  const r3 = env.ctx.handleStudentCheckIn(env.ss, { studentId: 'S101', classId: 'C2', credential: cred('S101', NEW), deviceFp: 'F', requestId: 'RR' + env.n, lat: at(5).lat, lng: at(5).lng, accuracy: 10 }, Date.now());
  eq(r3.code, 'ERR_CREDENTIAL_MISMATCH');
  const s1 = state(env, 'C1').pendingDevices;
  eq(JSON.stringify(s1.S001), JSON.stringify({ bindable: true, suspect: false }));
  eq(s1.S101, undefined);
  eq(JSON.stringify(state(env, 'C2').pendingDevices.S101), JSON.stringify({ bindable: true, suspect: false }));
  eq(state(env, 'C2').pendingDevices.S001, undefined);
});

console.log('--- B. reset binds the exact pending device ---');
check('single valid pending -> bound, boundPending:true, audit "bound pending", pending cleared', () => {
  const env = mismatchSetup();
  const r = reset(env, 'S001');
  eq(r.ok, true); eq(r.boundPending, true); eq(r.reason, undefined);
  eq(regRow(env, 'S001')[2], sha(cred('S001', NEW))); eq(regRow(env, 'S001')[4], 'ACTIVE'); eq(regRow(env, 'S001')[5], 1);
  ok(env.audit.some(a => a.action === 'RESET_DEVICE_LOCK' && /bound pending/.test(a.details)));
  eq(pend(env, 'S001'), null);
  eq(env.ctx.isStudentCredentialVerified_(env.ss, 'S001', cred('S001', NEW)), true);
  eq(env.ctx.isStudentCredentialVerified_(env.ss, 'S001', cred('S001')), false);
  eq(env.sheets.Device_Registry.rows.filter(r => r[0] === 'S001').length, 1);
});
check('after binding, the very next check-in succeeds, no duplicate row; extra tap = ALREADY_RECORDED', () => {
  const env = mismatchSetup();
  reset(env, 'S001');
  const r = checkIn(env, 'S001', at(1), {}, cred('S001', NEW));
  eq(r.ok, true); eq(attRows(env, 'S001').length, 1);
  const r2 = checkIn(env, 'S001', at(1), {}, cred('S001', NEW));
  eq(r2.ok, true); eq(r2.code, 'ALREADY_RECORDED'); eq(attRows(env, 'S001').length, 1);
});
check('multi -> REVOKED + reason SUSPECT', () => {
  const env = mismatchSetup();
  checkIn(env, 'S001', at(1), {}, cred('S001', 'other'));
  const r = reset(env, 'S001');
  eq(r.boundPending, false); eq(r.reason, 'SUSPECT'); eq(regRow(env, 'S001')[4], 'REVOKED');
  eq(pend(env, 'S001'), null);
});
check('fpMatch -> REVOKED + reason SUSPECT', () => {
  const env = mismatchSetup({ mismatch: false });
  checkIn(env, 'S002', at(2), { deviceFp: 'IPHONE|1' });
  checkIn(env, 'S001', at(2), { deviceFp: 'IPHONE|1' }, cred('S001', NEW));
  const r = reset(env, 'S001');
  eq(r.boundPending, false); eq(r.reason, 'SUSPECT'); eq(regRow(env, 'S001')[4], 'REVOKED');
});
check('old ACTIVE device checks in -> pending cleared (button no longer red); unlock = REVOKED + NO_PENDING', () => {
  const env = mismatchSetup();
  eq(checkIn(env, 'S001', at(1)).ok, true);
  eq(env.cache.get('DEV_PEND_S001'), null);
  const r = reset(env, 'S001');
  eq(r.boundPending, false); eq(r.reason, 'NO_PENDING'); eq(regRow(env, 'S001')[4], 'REVOKED');
});
check('old device checked in earlier today in another session of the class (round 1) -> OLD_DEVICE_USED', () => {
  const env = mismatchSetup();
  const p = pend(env, 'S001');
  eq(checkIn(env, 'S001', at(1)).ok, true);
  p.sessionId = 'SES_C1_OTHER_R2'; env.store['DEV_PEND_S001'] = JSON.stringify(p);
  const r = reset(env, 'S001');
  eq(r.boundPending, false); eq(r.reason, 'OLD_DEVICE_USED'); eq(regRow(env, 'S001')[4], 'REVOKED');
});
check('typo MSSV: hash index is released when that MSSV checks in, so the right MSSV can queue', () => {
  const env = mismatchSetup({ mismatch: false });
  eq(checkIn(env, 'S003', at(1), {}, cred('S001', NEW)).pending, true);
  eq(checkIn(env, 'S003', at(3)).ok, true);
  eq(env.store['PEND_H_' + sha(cred('S001', NEW))], undefined);
  eq(checkIn(env, 'S001', at(1), {}, cred('S001', NEW)).pending, true);
});
check('mock-GPS suspect mismatch creates no pending', () => {
  const env = mismatchSetup({ mismatch: false });
  const r = checkIn(env, 'S001', at(1), { clientMeta: { mockGpsSuspect: true, mockReason: 'x' } }, cred('S001', NEW));
  eq(r.code, 'ERR_CREDENTIAL_MISMATCH'); eq(r.pending, undefined); eq(pend(env, 'S001'), null);
});
check('hash became ACTIVE for another MSSV in between -> REVOKED + HASH_TAKEN', () => {
  const env = mismatchSetup();
  seed(env, [dev('S004', cred('S001', NEW), 'ACTIVE')]);
  const r = reset(env, 'S001');
  eq(r.boundPending, false); eq(r.reason, 'HASH_TAKEN'); eq(regRow(env, 'S001')[4], 'REVOKED');
});
check('no pending -> REVOKED as before + NO_PENDING', () => {
  const env = mismatchSetup({ mismatch: false });
  const r = reset(env, 'S001');
  eq(r.ok, true); eq(r.boundPending, false); eq(r.reason, 'NO_PENDING'); eq(regRow(env, 'S001')[4], 'REVOKED');
  eq(reset(env, 'S777').code, 'ERR_STUDENT_NOT_REGISTERED');
});
check('REVOKED rebind: check-in in an open session within 15 min binds; older than 15 min does not', () => {
  const env = mismatchSetup({ mismatch: false });
  reset(env, 'S001');
  const r = checkIn(env, 'S001', at(1), {}, cred('S001', NEW));
  eq(r.ok, true); eq(regRow(env, 'S001')[2], sha(cred('S001', NEW))); eq(regRow(env, 'S001')[4], 'ACTIVE');

  const env2 = mismatchSetup({ mismatch: false });
  reset(env2, 'S001');
  regRow(env2, 'S001')[6] = env2.ctx.formatIso(Date.now() - 16 * 60000);
  const r2 = checkIn(env2, 'S001', at(1), {}, cred('S001', NEW));
  eq(r2.code, 'ERR_CREDENTIAL_MISMATCH'); eq(regRow(env2, 'S001')[4], 'REVOKED');
  eq(pend(env2, 'S001').hash, sha(cred('S001', NEW)));
  const r3 = reset(env2, 'S001');
  eq(r3.boundPending, true);
});

console.log('--- onboard ---');
const onb = (env, id, c) => env.ctx.handleStudentOnboard(env.ss, { studentId: id, credential: c || cred(id, NEW) });
check('onboard mismatch: ERR_CREDENTIAL_MISMATCH + openClassId, only a label (no hash), not bindable', () => {
  const env = mismatchSetup({ mismatch: false });
  const r = onb(env, 'S001');
  eq(r.code, 'ERR_CREDENTIAL_MISMATCH'); eq(r.openClassId, 'C1');
  eq(pend(env, 'S001'), null);
  ok(env.store['DEV_SEEN_S001']);
  eq(Object.keys(env.store).filter(k => /^PEND_H_/.test(k)).length, 0);
  eq(JSON.stringify(state(env).pendingDevices.S001), JSON.stringify({ bindable: false, suspect: false }));
  const rr = reset(env, 'S001');
  eq(rr.boundPending, false); eq(rr.reason, 'NO_PENDING');
});
check('onboard mismatch outside any open session: no openClassId', () => {
  const env = buildEnv();
  seed(env, [dev('S001', cred('S001'), 'ACTIVE')]);
  const r = onb(env, 'S001');
  eq(r.code, 'ERR_CREDENTIAL_MISMATCH'); eq(r.openClassId, undefined);
});
check('onboard on a REVOKED row no longer binds: ERR_CREDENTIAL_MISMATCH (+openClassId), row stays REVOKED', () => {
  const env = mismatchSetup({ mismatch: false });
  reset(env, 'S001');
  const r = onb(env, 'S001');
  eq(r.code, 'ERR_CREDENTIAL_MISMATCH'); eq(r.openClassId, 'C1');
  eq(regRow(env, 'S001')[4], 'REVOKED'); eq(regRow(env, 'S001')[2], sha(cred('S001')));
});
check('onboard with the matching credential and a brand-new MSSV still work', () => {
  const env = mismatchSetup({ mismatch: false });
  eq(onb(env, 'S001', cred('S001')).code, 'ONBOARD_CONFIRMED');
  eq(onb(env, 'S005', cred('S005')).code, 'ONBOARD_CONFIRMED');
});

console.log('--- D. borrowed arrival time ---');
const rowTime = (env, id) => attRows(env, id)[0][6];
function borrowFlow(ageMs, pos2) {
  const env = mismatchSetup();
  ago(env, 'S001', ageMs);
  const firstMs = pend(env, 'S001').firstMs;
  const rr = reset(env, 'S001');
  eq(rr.boundPending, true);
  const r = checkIn(env, 'S001', pos2 || at(1), {}, cred('S001', NEW));
  eq(r.ok, true);
  return { env, firstMs, r };
}
check('unlock within 10 min of firstMs and <= 50 m -> arrival = firstMs, source DEVICE_REBOUND', () => {
  const { env, firstMs, r } = borrowFlow(5 * 60000);
  eq(rowTime(env, 'S001'), env.ctx.formatIso(firstMs));
  eq(attRows(env, 'S001')[0][9], 'DEVICE_REBOUND'); eq(r.receipt.source, 'DEVICE_REBOUND');
  eq(env.store['DEV_REBOUND_S001'], undefined, 'consumed');
});
check('unlock more than 10 min after firstMs -> real time, normal source', () => {
  const { env, firstMs } = borrowFlow(11 * 60000);
  ok(rowTime(env, 'S001') !== env.ctx.formatIso(firstMs));
  eq(attRows(env, 'S001')[0][9], 'STUDENT_APP');
});
check('second position 40 m away borrows; 60 m away does not', () => {
  const near = borrowFlow(2 * 60000, off(40, 0, at(1)));
  eq(attRows(near.env, 'S001')[0][9], 'DEVICE_REBOUND');
  const far = borrowFlow(2 * 60000, off(60, 0, at(1)));
  eq(attRows(far.env, 'S001')[0][9], 'STUDENT_APP');
  ok(rowTime(far.env, 'S001') !== far.env.ctx.formatIso(far.firstMs));
});
check('only the same hash borrows: a different browser after the unlock gets real time', () => {
  const env = mismatchSetup();
  ago(env, 'S001', 60000);
  reset(env, 'S001');
  const r = checkIn(env, 'S001', at(1), {}, cred('S001', 'third'));
  eq(r.code, 'ERR_CREDENTIAL_MISMATCH');
});

console.log(failures === 0 ? '\nAll device-pending tests passed.' : '\n' + failures + ' device-pending test(s) FAILED.');
process.exit(failures === 0 ? 0 : 1);
