/**
 * Phase 3 (R4 / v3.14.3) Verification Suite:
 * - O(1) Verified Places persistence in ScriptProperties (at 10,800 rows)
 * - O(tail) Reverse-Scan Sessions_Log in getTodayClassSessionsBundle_ (at 10,800 rows)
 * - 5-Cluster Backend Deduplication (Combined Code+Sync AND Standalone syncOnly)
 * - Verified Dead-Code Cleanup invariants
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '../../../..');
const codeFiles = fs.readdirSync(ROOT).filter(f => /^code\d+\.\d+\.\d+\.text$/.test(f));
assert.strictEqual(codeFiles.length, 1, 'Expected exactly 1 code<X.Y.Z>.text at root, found: ' + JSON.stringify(codeFiles));
const backendPath = path.join(ROOT, codeFiles[0]);
const backendSrc = fs.readFileSync(backendPath, 'utf8');
const syncSrc = fs.readFileSync(path.join(ROOT, 'sync.txt'), 'utf8');

let passed = 0;
let failed = 0;
function check(name, fn) {
  try {
    fn();
    passed++;
    console.log('  PASS ' + name);
  } catch (e) {
    failed++;
    console.log('  FAIL ' + name + '\n       ' + String(e.stack || e.message).split('\n').slice(0, 5).join('\n       '));
  }
}

function fmtDate(d, tz, f) {
  const dt = new Date(d);
  if (f === "yyyy-MM-dd'T'HH:mm:ssXXX") {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit'
    }).formatToParts(dt);
    const g = t => parts.find(p => p.type === t).value;
    const tzName = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'shortOffset' })
      .formatToParts(dt).find(p => p.type === 'timeZoneName').value;
    const m = tzName.match(/GMT([+-])(\d{1,2})(?::?(\d{2}))?/);
    let offStr = '+00:00';
    if (m) offStr = m[1] + String(m[2]).padStart(2, '0') + ':' + String(m[3] || '00').padStart(2, '0');
    return `${g('year')}-${g('month')}-${g('day')}T${g('hour')}:${g('minute')}:${g('second')}${offStr}`;
  }
  if (f === "yyyy-MM-dd'T'HH:mm:ss") {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit'
    }).formatToParts(dt);
    const g = t => parts.find(p => p.type === t).value;
    return `${g('year')}-${g('month')}-${g('day')}T${g('hour')}:${g('minute')}:${g('second')}`;
  }
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit'
  }).formatToParts(dt);
  const g = t => parts.find(p => p.type === t).value;
  const mon = new Intl.DateTimeFormat('en-US', { timeZone: tz, month: 'short' }).format(dt);
  return f.replace(/'([^']*)'|yyyy|MMM|MM|dd|HH|mm|ss/g, (m, lit) => lit !== undefined ? lit : ({
    yyyy: g('year'), MMM: mon, MM: g('month'), dd: g('day'), HH: g('hour'), mm: g('minute'), ss: g('second')
  })[m]);
}

function makeGrid(rows, numCols) {
  const cols = numCols || 11;
  const stats = { getRangeCalls: 0, rowsRead: 0 };
  const sh = {
    rows,
    stats,
    getLastRow: () => rows.length + 1,
    getLastColumn: () => cols,
    clearContents: () => { rows.length = 0; },
    appendRow: r => { rows.push(r.slice()); },
    deleteRow: n => { rows.splice(n - 2, 1); },
    getDataRange: () => sh.getRange(1, 1, rows.length + 1, cols),
    getRange: (r, c, nr, nc) => {
      const nRows = nr || 1;
      const nCols = nc || 1;
      return {
        getValues: () => {
          stats.getRangeCalls++;
          stats.rowsRead += nRows;
          const out = [];
          for (let i = 0; i < nRows; i++) {
            const idx = r - 2 + i;
            const row = idx >= 0 ? (rows[idx] || []) : [];
            const o = [];
            for (let j = 0; j < nCols; j++) o.push(row[c - 1 + j] === undefined ? '' : row[c - 1 + j]);
            out.push(o);
          }
          return out;
        },
        getDisplayValues: () => {
          const out = [];
          for (let i = 0; i < nRows; i++) {
            const idx = r - 2 + i;
            const row = idx >= 0 ? (rows[idx] || []) : [];
            const o = [];
            for (let j = 0; j < nCols; j++) o.push(row[c - 1 + j] === undefined ? '' : String(row[c - 1 + j]));
            out.push(o);
          }
          return out;
        },
        setValues: vals => {
          for (let i = 0; i < nRows; i++) {
            const idx = r - 2 + i;
            if (!rows[idx]) rows[idx] = [];
            for (let j = 0; j < nCols; j++) rows[idx][c - 1 + j] = vals[i][j];
          }
        },
        setValue: v => {
          const idx = r - 2;
          if (!rows[idx]) rows[idx] = [];
          rows[idx][c - 1] = v;
        },
        setNumberFormat: () => {},
        getValue: () => ''
      };
    }
  };
  return sh;
}

const C = { lat: 10.8, lng: 106.6 };
const off = (n, e, base) => {
  const b = base || C;
  return { lat: b.lat + n / 111320, lng: b.lng + e / (111320 * Math.cos(b.lat * Math.PI / 180)) };
};
const CAMPUS2 = off(2500, 1500);

function makeEnv(opts) {
  opts = opts || {};
  const nowStart = opts.nowMs || Date.parse('2026-11-27T08:00:00+07:00');
  let curNow = nowStart;
  const cacheStore = {};
  const props = Object.assign({ QR_TIMEZONE: 'Asia/Ho_Chi_Minh' }, opts.props || {});
  const classRows = opts.classRows || [
    ['C1', 'Class C1 (Tiết 1-3 Thứ 2)', 'QR_C1_SEC', C.lat, C.lng, 100, 3, 15, 'YES']
  ];
  const sheets = {
    Classes_Config: makeGrid(classRows, 9),
    Sessions_Log: makeGrid(opts.sessionRows || [], 11),
    Attendance_Log: makeGrid(opts.attendanceRows || [], 10),
    Device_Registry: makeGrid(opts.deviceRows || [], 5),
    Audit_Log: makeGrid([], 5),
    Pin_Check_Log: makeGrid([], 11),
    'Setup_&_Dashboard': { getRange: () => ({ getValue: () => '', setValue: () => {} }) }
  };
  const allSheets = Object.keys(sheets).map(n => sheets[n]);
  const ss = {
    getId: () => 'SS_P3',
    getName: () => 'Master_P3',
    getSpreadsheetTimeZone: () => 'Asia/Ho_Chi_Minh',
    getSheets: () => allSheets,
    getSheetByName: n => sheets[n] || null,
    insertSheet: n => { const g = makeGrid([], 10); sheets[n] = g; allSheets.push(g); return g; },
    deleteSheet: sh => {
      const k = Object.keys(sheets).find(n => sheets[n] === sh);
      if (k) delete sheets[k];
    }
  };
  const cache = {
    get: k => (k in cacheStore ? cacheStore[k] : null),
    put: (k, v) => { cacheStore[k] = String(v); },
    remove: k => { delete cacheStore[k]; },
    removeAll: ks => (ks || []).forEach(k => delete cacheStore[k])
  };
  const propsApi = {
    getProperty: k => (k in props ? props[k] : null),
    setProperty: (k, v) => { props[k] = String(v); },
    deleteProperty: k => { delete props[k]; }
  };
  const ctx = vm.createContext({
    console, Math, Number, String, JSON, Array, Object, Boolean, Date, Set, Map, Error, isFinite, parseInt, parseFloat,
    CacheService: { getScriptCache: () => cache },
    LockService: { getScriptLock: () => ({ tryLock: () => true, waitLock: () => {}, releaseLock: () => {} }) },
    SpreadsheetApp: { flush: () => {}, getActiveSpreadsheet: () => ss },
    PropertiesService: { getScriptProperties: () => propsApi },
    Utilities: { formatDate: fmtDate },
    Session: { getScriptTimeZone: () => 'Asia/Ho_Chi_Minh' },
    CalendarApp: { getDefaultCalendar: () => ({ getEventsForDay: () => [] }) }
  });
  ctx.__getNow = () => curNow;
  ctx.__sha = s => crypto.createHash('sha256').update(String(s)).digest('hex');

  if (!opts.syncOnly) {
    vm.runInContext(backendSrc, ctx);
  }
  if (opts.withSync || opts.syncOnly) {
    vm.runInContext(syncSrc, ctx);
  }

  if (!opts.syncOnly) {
    const students = opts.students || Array.from({ length: 10 }, (_, i) => ({
      id: 'S' + String(i + 1).padStart(3, '0'),
      name: 'Student ' + (i + 1)
    }));
    ctx.__students = students;
    vm.runInContext(`
      Date = class extends Date {
        constructor(...a) { super(...(a.length ? a : [__getNow()])); }
        static now() { return __getNow(); }
      };
      jsonResponse = o => o;
      sha256Hex = s => __sha(s);
      verifyClassroomQr = () => true;
      verifyStudentCredential = () => ({ ok: true });
      isStudentCredentialVerified_ = () => true;
      getTodayCalendarEventsCached = () => [];
      getActiveGroupSplitForClass_ = () => null;
      getClassRosterMap = () => {
        const m = {};
        __students.forEach(s => { m[normalizeId(s.id)] = { studentId: normalizeId(s.id), fullName: s.name }; });
        return m;
      };
    `, ctx);
  }

  return {
    ctx, ss, sheets, cacheStore, props,
    setNow: ms => { curNow = ms; },
    getNow: () => curNow
  };
}

console.log('=== Phase 3 Scale, Deduplication & Cleanup Tests ===');

// ---------------------------------------------------------------------------
// 1. O(1) Verified Places at 10,800 Attendance_Log rows
// ---------------------------------------------------------------------------
check('P3-01: getVerifiedPlaces_ is O(1) on 10,800 Attendance_Log rows after CacheService eviction', () => {
  const sesRows = [];
  const attRows = [];
  const baseMs = Date.parse('2026-09-01T08:00:00+07:00');
  // 6 classes x 30 sessions x 60 students = 10,800 Attendance_Log rows
  for (let c = 1; c <= 6; c++) {
    const cid = 'C' + c;
    for (let s = 1; s <= 30; s++) {
      const sid = `SES_${cid}_${s}`;
      const tMs = baseMs + (s * 86400000);
      const pt = s <= 15 ? C : CAMPUS2;
      sesRows.push([sid, cid, 'hist', new Date(tMs), new Date(tMs + 180000), new Date(tMs + 900000), new Date(tMs + 900000), pt.lat, pt.lng, 100, 'STATIC']);
      for (let u = 1; u <= 60; u++) {
        attRows.push([`ATT_${c}_${s}_${u}`, `REQ_${c}_${s}_${u}`, sid, cid, `2026${c}${String(u).padStart(3, '0')}`, 'P', new Date(tMs + 10000), 12, 10, 'STUDENT_APP']);
      }
    }
  }
  assert.strictEqual(attRows.length, 10800);

  const env = makeEnv({ sessionRows: sesRows, attendanceRows: attRows });
  // First call: lazy backfill from Sheets -> populates ScriptProperties + CacheService
  const initial = env.ctx.getVerifiedPlaces_(env.ss, 'C1');
  assert.strictEqual(initial.length, 2);
  assert.strictEqual(initial[0].sessions, 15);
  assert.strictEqual(initial[1].sessions, 15);
  assert.ok(env.props.VERIFIED_PLACES_V1_C1, 'VERIFIED_PLACES_V1_C1 must be persisted in ScriptProperties');

  // Evict CacheService PLACES_C1 (simulating 10-min TTL expiry) and reset read counters
  delete env.cacheStore.PLACES_C1;
  env.sheets.Sessions_Log.stats.getRangeCalls = 0;
  env.sheets.Sessions_Log.stats.rowsRead = 0;
  env.sheets.Attendance_Log.stats.getRangeCalls = 0;
  env.sheets.Attendance_Log.stats.rowsRead = 0;

  const t0 = Date.now();
  const warmFromProps = env.ctx.getVerifiedPlaces_(env.ss, 'C1');
  const elapsedMs = Date.now() - t0;

  assert.strictEqual(env.sheets.Sessions_Log.stats.getRangeCalls, 0, 'Sessions_Log must NOT be read when VERIFIED_PLACES_V1_C1 exists');
  assert.strictEqual(env.sheets.Attendance_Log.stats.getRangeCalls, 0, 'Attendance_Log must NOT be read when VERIFIED_PLACES_V1_C1 exists');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(warmFromProps)), JSON.parse(JSON.stringify(initial)));
  assert.ok(env.cacheStore.PLACES_C1, 'CacheService PLACES_C1 must be re-warmed');
  assert.ok(elapsedMs < 50, 'O(1) read should take <50ms, took ' + elapsedMs + 'ms');

  // bypassCache === true must recompute from Sheets and sync ScriptProperties
  const extraPt = off(4000, -1000);
  sesRows.push(['SES_C1_EXTRA', 'C1', 'hist', new Date(baseMs + 40 * 86400000), new Date(baseMs + 40 * 86400000 + 180000), new Date(baseMs + 40 * 86400000 + 900000), new Date(baseMs + 40 * 86400000 + 900000), extraPt.lat, extraPt.lng, 100, 'STATIC']);
  for (let u = 1; u <= 3; u++) {
    attRows.push([`ATT_EX_${u}`, `REQ_EX_${u}`, 'SES_C1_EXTRA', 'C1', `2026100${u}`, 'P', new Date(baseMs + 40 * 86400000 + 5000), 8, 10, 'STUDENT_APP']);
  }
  const recomputed = env.ctx.getVerifiedPlaces_(env.ss, 'C1', true);
  assert.strictEqual(recomputed.length, 3);
  assert.strictEqual(JSON.parse(env.props.VERIFIED_PLACES_V1_C1).length, 3);
});

check('P3-02: Incremental SES_VP_TRK_ 3rd check-in promotion, dupWith revocation, and CANCEL_MISTAKEN_SESSION cleanup', () => {
  const env = makeEnv({ withSync: true });
  env.props.VERIFIED_PLACES_V1_C1 = JSON.stringify([{ lat: C.lat, lng: C.lng, sessions: 2, lastMs: env.getNow() - 86400000 }]);
  const NEW_ROOM = off(400, 0); // MID zone -> LOCKED pendingPlace

  const st = env.ctx.handleTeacherStartSession(env.ss, {
    classId: 'C1', requestId: 'START_1', usePhoneGps: true, lat: NEW_ROOM.lat, lng: NEW_ROOM.lng, gpsAccuracy: 15
  });
  assert.strictEqual(st.ok, true);
  const sesId = st.activeSession.sessionId;

  const chk = (sid, pt, req) => env.ctx.handleStudentCheckIn(env.ss, {
    studentId: sid, classId: 'C1', credential: 'CRED_' + sid + '_123456', requestId: req,
    lat: pt.lat, lng: pt.lng, accuracy: 10
  }, env.getNow());

  // 1st and 2nd student: not yet 3 distinct students -> VERIFIED_PLACES_V1_C1 still length 1
  assert.strictEqual(chk('S001', off(2, 0, NEW_ROOM), 'R1').ok, true);
  assert.strictEqual(chk('S002', off(0, 2, NEW_ROOM), 'R2').ok, true);
  assert.strictEqual(JSON.parse(env.props.VERIFIED_PLACES_V1_C1).length, 1);

  // 3rd student: promotes NEW_ROOM incrementally without scanning 10k rows
  const dupPt = off(5, 5, NEW_ROOM);
  assert.strictEqual(chk('S003', dupPt, 'R3').ok, true);
  const after3 = JSON.parse(env.props.VERIFIED_PLACES_V1_C1);
  assert.strictEqual(after3.length, 2);
  assert.ok(after3.some(p => Math.abs(p.lat - NEW_ROOM.lat) < 0.001 && p.sessions === 1));

  // 4th student submits IDENTICAL coords to S003 -> dupWith flags S003, count drops from 3 to 2 -> revokes promotion
  assert.strictEqual(chk('S004', dupPt, 'R4').ok, true);
  assert.strictEqual(env.props.VERIFIED_PLACES_V1_C1, undefined, 'dupWith revocation must delete VERIFIED_PLACES_V1_C1');
  const trkAfterDup = JSON.parse(env.cacheStore['SES_VP_TRK_' + sesId]);
  assert.strictEqual(trkAfterDup.recorded, false);
  assert.strictEqual(Object.keys(trkAfterDup.sids).length, 2);

  // 5th clean student restores 3 valid students -> re-promotes cleanly with sessions === 1 (no double count!)
  assert.strictEqual(chk('S005', off(-4, 4, NEW_ROOM), 'R5').ok, true);
  const after5 = JSON.parse(env.props.VERIFIED_PLACES_V1_C1);
  assert.strictEqual(after5.length, 1);
  assert.strictEqual(after5[0].sessions, 1);

  // persistClassCenter_ & invalidateClassCache must KEEP VERIFIED_PLACES_V1_C1
  env.ctx.invalidateClassCache('C1');
  assert.ok(env.props.VERIFIED_PLACES_V1_C1, 'invalidateClassCache must NOT clear VERIFIED_PLACES_V1_C1');

  // CANCEL_MISTAKEN_SESSION must clear VERIFIED_PLACES_V1_C1, PLACES_C1, SES_VP_TRK_ (and post-cancel state refresh backfills to [] without mistaken place)
  const cancelRes = env.ctx.handleTeacherControlSession(env.ss, { classId: 'C1', subAction: 'CANCEL_MISTAKEN_SESSION', requestId: 'CAN_1' });
  assert.strictEqual(cancelRes.ok, true);
  assert.deepStrictEqual(JSON.parse(env.props.VERIFIED_PLACES_V1_C1 || '[]'), []);
  assert.deepStrictEqual(JSON.parse(env.cacheStore.PLACES_C1 || '[]'), []);
  assert.strictEqual(env.cacheStore['SES_VP_TRK_' + sesId], undefined);

  // sync.txt invalidateCachesAfterClassMutation_ must also clear VERIFIED_PLACES_V1_C1 & PLACES_C1
  env.props.VERIFIED_PLACES_V1_C1 = '[]';
  env.cacheStore.PLACES_C1 = '[]';
  env.ctx.invalidateCachesAfterClassMutation_({ classIds: ['C1'], sessionRows: [], deviceRows: [] });
  assert.strictEqual(env.props.VERIFIED_PLACES_V1_C1, undefined);
  assert.strictEqual(env.cacheStore.PLACES_C1, undefined);
});

// ---------------------------------------------------------------------------
// 2. O(tail) Reverse-Scan Sessions_Log at 10,800 rows
// ---------------------------------------------------------------------------
function oracleFullScanBundle(ctx, ss, classId, dayKey) {
  const sheet = ss.getSheetByName('Sessions_Log');
  const res = { p1Session: null, p2Session: null, round2OpenedToday: false, activeSession: null };
  if (!sheet || sheet.getLastRow() < 2) return res;
  const nowMs = ctx.__getNow();
  const actualTodayKey = fmtDate(new Date(nowMs), 'Asia/Ho_Chi_Minh', 'yyyy-MM-dd');
  const dk = dayKey || actualTodayKey;
  const isQueryingToday = dk === actualTodayKey;
  const data = sheet.getRange(2, 1, sheet.getLastRow() - 1, 11).getValues();
  for (let i = 0; i < data.length; i++) {
    const cid = String(data[i][1] || '').trim();
    if (cid !== classId) continue;
    const openedAtMs = ctx.parseSheetTimeMs(data[i][3]);
    const sesDayKey = openedAtMs > 0 ? fmtDate(new Date(openedAtMs), 'Asia/Ho_Chi_Minh', 'yyyy-MM-dd') : '';
    const closesAtMs = ctx.parseSheetTimeMs(data[i][5]);
    const closedManual = String(data[i][6] || '').trim();
    const manualCloseMs = ctx.parseSheetTimeMs(data[i][6]);
    const isOpen = !closedManual && closesAtMs > 0 && nowMs <= closesAtMs;
    const closeDayKey = closesAtMs > 0 ? fmtDate(new Date(closesAtMs), 'Asia/Ho_Chi_Minh', 'yyyy-MM-dd') : '';
    const manualDayKey = manualCloseMs > 0 ? fmtDate(new Date(manualCloseMs), 'Asia/Ho_Chi_Minh', 'yyyy-MM-dd') : '';
    const isOvernightForDay = (isQueryingToday && isOpen) ||
      (manualCloseMs > 0 && manualDayKey === dk && openedAtMs > 0 && (manualCloseMs - openedAtMs) <= 18 * 3600 * 1000) ||
      (!closedManual && closesAtMs > 0 && closeDayKey === dk && openedAtMs > 0 && (closesAtMs - openedAtMs) <= 12 * 3600 * 1000);
    if (sesDayKey !== dk && !isOvernightForDay) continue;
    const sid = String(data[i][0] || '').trim();
    const lbl = String(data[i][2] || '').trim();
    const isR2 = ctx.isRound2Session_(sid, lbl);
    const obj = {
      rowIndex: i + 2, sessionId: sid, classId: cid, sessionLabel: lbl,
      openedAtMs, presentUntilMs: ctx.parseSheetTimeMs(data[i][4]), closesAtMs, closedManual, isOpen,
      roomLat: Number(data[i][7]), roomLng: Number(data[i][8]), radiusMeters: Number(data[i][9] || 100),
      qrMode: String(data[i][10] || 'STATIC'), round: isR2 ? 2 : 1
    };
    if (isR2) { res.p2Session = obj; res.round2OpenedToday = true; } else { res.p1Session = obj; }
  }
  res.activeSession = res.p2Session || res.p1Session || null;
  if (res.activeSession) {
    res.activeSession.round2OpenedToday = res.round2OpenedToday;
    res.activeSession.p1SessionId = res.p1Session ? res.p1Session.sessionId : '';
    res.activeSession.p2SessionId = res.p2Session ? res.p2Session.sessionId : '';
  }
  return res;
}

check('P3-03: getTodayClassSessionsBundle_ reads <=1 chunk (<=100 rows) out of 10,800 rows incl. trailing _HIST', () => {
  const nowMs = Date.parse('2026-11-27T09:30:00+07:00');
  const rows = [];
  const oldStart = nowMs - 180 * 86400000;
  for (let i = 0; i < 10790; i++) {
    const t = oldStart + Math.floor(i / 60) * 86400000;
    const cid = 'C' + ((i % 6) + 1);
    rows.push([`SES_OLD_${i}`, cid, 'old', new Date(t), new Date(t + 180e3), new Date(t + 900e3), new Date(t + 900e3), C.lat, C.lng, 100, 'STATIC']);
  }
  // Today's P1 (closed) and P2 (open) for C1
  const p1Open = nowMs - 3600e3;
  rows.push(['SES_C1_TODAY_P1', 'C1', '27Nov_0830', new Date(p1Open), new Date(p1Open + 180e3), new Date(p1Open + 900e3), new Date(p1Open + 900e3), C.lat, C.lng, 100, 'STATIC']);
  rows.push(['SES_C1_TODAY_P2_R2', 'C1', '27Nov_0925_P2', new Date(nowMs - 300e3), new Date(nowMs + 300e3), new Date(nowMs + 300e3), '', C.lat, C.lng, 100, 'PIN_10S']);
  // Trailing _HIST rows added after today's sessions (must NOT trigger early stop!)
  for (let h = 0; h < 30; h++) {
    const ht = nowMs - (30 + h) * 86400000;
    rows.push([`HIST_C2_${h}`, 'C2', '10Oct_HIST', new Date(ht), new Date(ht), new Date(ht), new Date(ht), C.lat, C.lng, 100, 'STATIC']);
  }
  assert.ok(rows.length > 10800);

  const env = makeEnv({ nowMs, sessionRows: rows });
  const expected = oracleFullScanBundle(env.ctx, env.ss, 'C1', '2026-11-27');

  env.sheets.Sessions_Log.stats.getRangeCalls = 0;
  env.sheets.Sessions_Log.stats.rowsRead = 0;
  const actual = env.ctx.getTodayClassSessionsBundle_(env.ss, 'C1', '2026-11-27');

  assert.strictEqual(env.sheets.Sessions_Log.stats.getRangeCalls, 1, 'Expected 1 chunk read, got ' + env.sheets.Sessions_Log.stats.getRangeCalls);
  assert.ok(env.sheets.Sessions_Log.stats.rowsRead <= 100, 'Expected <=100 rows read, got ' + env.sheets.Sessions_Log.stats.rowsRead);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(actual)), JSON.parse(JSON.stringify(expected)));
});

check('P3-04: Reverse scan preserves overnight 23:50->00:05 rollover and restoreDeletedClassBackup_ tail pad at 10,800 rows', () => {
  const tOpen = Date.parse('2026-11-26T23:50:00+07:00');
  const tQuery = Date.parse('2026-11-27T00:05:00+07:00');
  const rows = [];
  const oldStart = tOpen - 180 * 86400000;
  for (let i = 0; i < 10799; i++) {
    const t = oldStart + Math.floor(i / 60) * 86400000;
    rows.push([`SES_H_${i}`, 'C2', 'old', new Date(t), new Date(t + 180e3), new Date(t + 900e3), new Date(t + 900e3), C.lat, C.lng, 100, 'STATIC']);
  }
  rows.push(['SES_OVERNIGHT', 'C1', '26Nov_2350', new Date(tOpen), new Date(tOpen + 600e3), new Date(tOpen + 1800e3), '', C.lat, C.lng, 100, 'STATIC']);

  const env = makeEnv({ nowMs: tQuery, sessionRows: rows, withSync: true });
  const expectedOpen = oracleFullScanBundle(env.ctx, env.ss, 'C1', '2026-11-27');
  env.sheets.Sessions_Log.stats.getRangeCalls = 0;
  env.sheets.Sessions_Log.stats.rowsRead = 0;
  const actualOpen = env.ctx.getTodayClassSessionsBundle_(env.ss, 'C1', '2026-11-27');
  assert.strictEqual(env.sheets.Sessions_Log.stats.getRangeCalls, 1);
  assert.ok(env.sheets.Sessions_Log.stats.rowsRead <= 100);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(actualOpen)), JSON.parse(JSON.stringify(expectedOpen)));
  assert.strictEqual(actualOpen.p1Session.sessionId, 'SES_OVERNIGHT');

  // Simulate restoreDeletedClassBackup_ appending 40 old rows for C9 at the tail AFTER SES_OVERNIGHT
  const restoredRows = [];
  for (let r = 0; r < 40; r++) {
    const rt = tOpen - (40 + r) * 86400000;
    restoredRows.push([`SES_RESTORED_${r}`, 'C9', 'restored', new Date(rt), new Date(rt + 180e3), new Date(rt + 900e3), new Date(rt + 900e3), C.lat, C.lng, 100, 'STATIC']);
  }
  env.ctx.restoreDeletedClassBackup_(env.ss, {
    classIds: ['C9'],
    classTabs: {},
    configRows: [],
    sessionRows: restoredRows,
    attendanceRows: [],
    deviceRows: []
  });
  const padObj04 = JSON.parse(env.props.QR_SES_RESTORE_TAIL_PAD);
  assert.strictEqual(padObj04.pad, 40);
  assert.strictEqual(padObj04.expiresAtMs, tQuery + 48 * 3600 * 1000);

  env.sheets.Sessions_Log.stats.getRangeCalls = 0;
  env.sheets.Sessions_Log.stats.rowsRead = 0;
  const afterRestore = env.ctx.getTodayClassSessionsBundle_(env.ss, 'C1', '2026-11-27');
  assert.ok(env.sheets.Sessions_Log.stats.getRangeCalls <= 2, 'Expected <=2 tail chunks with restorePad=40, got ' + env.sheets.Sessions_Log.stats.getRangeCalls);
  assert.ok(env.sheets.Sessions_Log.stats.rowsRead <= 200, 'Expected <=200 rows read out of 10,840, got ' + env.sheets.Sessions_Log.stats.rowsRead);
  assert.strictEqual(afterRestore.p1Session.sessionId, 'SES_OVERNIGHT', 'Tail pad must allow scanning past restored old rows');
});

// ---------------------------------------------------------------------------
// 3. All 5 Deduplication Clusters (Combined AND Standalone syncOnly)
// ---------------------------------------------------------------------------
check('P3-05: Cluster 1 (mergeAttendanceSync_ / isRound2SessionSync_) combined & standalone', () => {
  const combined = makeEnv({ withSync: true });
  const standalone = makeEnv({ syncOnly: true });
  const statuses = ['P', 'L', 'E', '-', ''];
  for (const p1 of statuses) {
    for (const p2 of statuses) {
      for (const opened of [undefined, false, true]) {
        const ref = combined.ctx.mergeAttendance(p1, p2, opened);
        assert.strictEqual(combined.ctx.mergeAttendanceSync_(p1, p2, opened), ref);
        assert.strictEqual(standalone.ctx.mergeAttendanceSync_(p1, p2, opened), ref);
      }
    }
  }
  for (const [sid, lbl, exp] of [['SES_1_R2', 'x', true], ['SES_1', '15Nov_0900_P2', true], ['SES_1', '15Nov_0900', false]]) {
    assert.strictEqual(combined.ctx.isRound2Session_(sid, lbl), exp);
    assert.strictEqual(combined.ctx.isRound2SessionSync_(sid, lbl), exp);
    assert.strictEqual(standalone.ctx.isRound2SessionSync_(sid, lbl), exp);
  }
});

check('P3-06: Cluster 2 (pickStudentIdCellSync_ / normalizeStudentId_) combined & standalone', () => {
  const combined = makeEnv({ withSync: true });
  const standalone = makeEnv({ syncOnly: true });
  const cellCases = [
    ['', '0000', ''],
    [0, ' 0000 ', '0000'],
    [2200103, ' 02200103 ', '02200103'],
    ['AB123', 'AB123', 'AB123'],
    [123, '00999', 123]
  ];
  for (const [raw, disp, exp] of cellCases) {
    assert.strictEqual(combined.ctx.pickStudentIdCell_(raw, disp), exp);
    assert.strictEqual(combined.ctx.pickStudentIdCellSync_(raw, disp), exp);
    assert.strictEqual(standalone.ctx.pickStudentIdCellSync_(raw, disp), exp);
  }
  const idCases = [
    ["\uFEFF' 02200103\u200D", 'Nguyen Van A', '02200103'],
    ['2200103.0', 'Tran Thi B', '2200103'],
    ['ab12345', 'Le Van C', 'AB12345']
  ];
  for (const [raw, nm, exp] of idCases) {
    assert.strictEqual(combined.ctx.normalizeId(raw), exp);
    assert.strictEqual(combined.ctx.normalizeStudentId_(raw, nm), exp);
    assert.strictEqual(standalone.ctx.normalizeStudentId_(raw, nm), exp);
  }
});

check('P3-07: Cluster 3 (classifySheetCellColorLocal_ / classifySheetCellColor_) combined & standalone', () => {
  const combined = makeEnv({ withSync: true });
  const standalone = makeEnv({ syncOnly: true });
  const codeOnly = makeEnv({ withSync: false });
  // In combined mode, Code.gs delegates to Sync.gs's superior classifier (3-char, 8-char ARGB, swatches)
  assert.strictEqual(combined.ctx.classifySheetCellColorLocal_('#ffff00'), 'YELLOW');
  assert.strictEqual(combined.ctx.classifySheetCellColorLocal_('#ff9900'), 'ORANGE');
  assert.strictEqual(combined.ctx.classifySheetCellColorLocal_('FFC00000'), 'RED');
  assert.strictEqual(combined.ctx.classifySheetCellColorLocal_('#f00'), 'RED');
  // Standalone Sync.gs and Code.gs-only both work
  assert.strictEqual(standalone.ctx.classifySheetCellColor_('FFE06666'), 'RED');
  assert.strictEqual(codeOnly.ctx.classifySheetCellColorLocal_('#ff9900'), 'ORANGE');
});

check('P3-08: Cluster 4 (parseClassScheduleInfoBackend / parseScheduleInfoSync_ incl. B19) combined & standalone', () => {
  const combined = makeEnv({ withSync: true });
  const standalone = makeEnv({ syncOnly: true });

  // B19 date-in-name must return null in both Code.gs and Sync.gs
  assert.strictEqual(combined.ctx.parseClassScheduleInfoBackend('Lớp CS2 khai giảng 21-3-2026'), null);
  assert.strictEqual(combined.ctx.parseScheduleInfoSync_('Lớp CS2 khai giảng 21-3-2026'), null);
  assert.strictEqual(standalone.ctx.parseScheduleInfoSync_('Lớp CS2 khai giảng 21-3-2026'), null);

  // Colon/dot separator + Thứ parsing
  const expected = { startPeriod: 7, endPeriod: 9, dayOfWeek: 2, daysOfWeek: [2] };
  for (const res of [
    combined.ctx.parseClassScheduleInfoBackend('Lớp A | Thứ 3 | Tiết: 7-9'),
    combined.ctx.parseScheduleInfoSync_('Lớp A | Thứ 3 | Tiết: 7-9'),
    standalone.ctx.parseScheduleInfoSync_('Lớp A | Thứ 3 | Tiết: 7-9')
  ]) {
    assert.strictEqual(res.startPeriod, expected.startPeriod);
    assert.strictEqual(res.endPeriod, expected.endPeriod);
    assert.strictEqual(res.dayOfWeek, expected.dayOfWeek);
    assert.deepStrictEqual(Array.from(res.daysOfWeek), expected.daysOfWeek);
  }

  // Verify saveClassScheduleMetaFromSheet_ & getClassEndTimeOnCalendarMs_ use parseScheduleInfoSync_ in standalone
  standalone.ctx.saveClassScheduleMetaFromSheet_('K1', 'Lớp K1 (Tiết: 10-12 Thứ 5)', []);
  const meta = JSON.parse(standalone.props.QR_CLASS_SCHEDULE_META_MAP).K1;
  assert.strictEqual(meta.startPeriod, 10);
  assert.strictEqual(meta.endPeriod, 12);
  assert.strictEqual(meta.dayOfWeek, 4);
});

check('P3-09: Cluster 5 (safeSheetCell_ / sanitizeSheetCell_) combined & standalone', () => {
  const combined = makeEnv({ withSync: true });
  const standalone = makeEnv({ syncOnly: true });
  const corpus = ['=1+1', '+cmd|x', '-1+1', '@SUM(1,1)', '\t=1+1', '\r=1+1', ' - ', '-', 'safe\tcell\nrow', null, undefined, 42];
  for (const v of corpus) {
    const exp = combined.ctx.sanitizeSheetCell_(v);
    assert.strictEqual(combined.ctx.safeSheetCell_(v), exp, 'combined mismatch for ' + JSON.stringify(v));
    assert.strictEqual(standalone.ctx.safeSheetCell_(v), exp, 'standalone mismatch for ' + JSON.stringify(v));
  }
});

// ---------------------------------------------------------------------------
// 4. Dead-Code Cleanup Invariants
// ---------------------------------------------------------------------------
check('P3-10: Removed dead code is absent while required legacy/test hooks remain intact', () => {
  assert.ok(!/CLASSES_MAP_V32_/.test(backendSrc), 'CLASSES_MAP_V32_ loop must be removed');
  assert.ok(!/REOPEN_5M/.test(backendSrc), 'REOPEN_5M must be removed');
  assert.ok(!/parsed\.mode === 'ROTATING'/.test(backendSrc), 'ROTATING QR verification must be removed');
  const pastHistMatches = backendSrc.match(/QR_SHEET_PAST_HISTORY_/g) || [];
  assert.strictEqual(pastHistMatches.length, 1, 'QR_SHEET_PAST_HISTORY_ must remain ONLY in startNewSemesterWizard cleanup');
  assert.ok(!/function dongBoTatCaLop/.test(syncSrc), 'dongBoTatCaLop must be removed');
  assert.ok(!/function undoLanVuaDongBo/.test(syncSrc), 'undoLanVuaDongBo must be removed');
  assert.ok(!/function undoLastAttendanceSync/.test(syncSrc), 'undoLastAttendanceSync must be removed');
  assert.ok(/function taoMenuDongBo/.test(syncSrc) && /function tuDongDongBoSauGioHoc/.test(syncSrc), 'GAS trigger aliases must be kept');
  assert.ok(/function updateSyncedSessionsMap_/.test(syncSrc) && /function isDayEligibleForPull_/.test(syncSrc), 'Test-pinned helpers must be kept');
});

check('P3-11: Consecutive restoreDeletedClassBackup_ accumulates JSON TTL pad, survives RESET-A/RESET-B, and expires via TTL or startNewSemesterWizard', () => {
  const nowMs = Date.parse('2026-11-27T09:30:00+07:00');
  const todayDayKey = '2026-11-27';
  const makeOldRows = (prefix, cid, count, offsetDays) => {
    const out = [];
    for (let i = 0; i < count; i++) {
      const t = nowMs - (offsetDays + i) * 86400000;
      out.push([`${prefix}_${i}`, cid, 'restored', new Date(t), new Date(t + 180e3), new Date(t + 900e3), new Date(t + 900e3), C.lat, C.lng, 100, 'STATIC']);
    }
    return out;
  };

  // (a1) EX-04 + RESET-A: C1 has open session SES_C1_OPEN_NOW today -> consecutive restores (30 + 30)
  //      -> C2 starts a session -> C1's today bundle MUST still match oracle and manual mark MUST succeed.
  const rowsA = makeOldRows('SES_BASE', 'C2', 40, 100);
  rowsA.push(['SES_C1_OPEN_NOW', 'C1', '27Nov_0920', new Date(nowMs - 600e3), new Date(nowMs + 300e3), new Date(nowMs + 900e3), '', C.lat, C.lng, 100, 'STATIC']);
  const envA = makeEnv({
    nowMs,
    sessionRows: rowsA,
    withSync: true,
    classRows: [
      ['C1', 'Class C1 (Tiết 1-3 Thứ 2)', 'QR_C1_SEC', C.lat, C.lng, 100, 3, 15, 'YES'],
      ['C2', 'Class C2 (Tiết 4-6 Thứ 2)', 'QR_C2_SEC', C.lat, C.lng, 100, 3, 15, 'YES']
    ]
  });

  envA.ctx.restoreDeletedClassBackup_(envA.ss, {
    classIds: ['C8'], classTabs: {}, configRows: [], sessionRows: makeOldRows('RES_A1', 'C8', 30, 30), attendanceRows: [], deviceRows: []
  });
  const padA1 = JSON.parse(envA.props.QR_SES_RESTORE_TAIL_PAD);
  assert.strictEqual(padA1.pad, 30);
  assert.strictEqual(padA1.expiresAtMs, nowMs + 48 * 3600 * 1000);

  envA.ctx.restoreDeletedClassBackup_(envA.ss, {
    classIds: ['C9'], classTabs: {}, configRows: [], sessionRows: makeOldRows('RES_A2', 'C9', 30, 70), attendanceRows: [], deviceRows: []
  });
  const padA2 = JSON.parse(envA.props.QR_SES_RESTORE_TAIL_PAD);
  assert.strictEqual(padA2.pad, 60, 'Consecutive restore must accumulate tail pad (30 + 30 = 60)');
  assert.strictEqual(padA2.expiresAtMs, nowMs + 48 * 3600 * 1000);

  const expectedA = oracleFullScanBundle(envA.ctx, envA.ss, 'C1', todayDayKey);
  const actualA = envA.ctx.getTodayClassSessionsBundle_(envA.ss, 'C1', todayDayKey);
  assert.ok(actualA.activeSession && actualA.activeSession.sessionId === 'SES_C1_OPEN_NOW', 'EX-04: must find SES_C1_OPEN_NOW past 60 restored rows');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(actualA)), JSON.parse(JSON.stringify(expectedA)));

  // RESET-A: C2 calls handleTeacherStartSession -> must NOT delete QR_SES_RESTORE_TAIL_PAD
  const startC2 = envA.ctx.handleTeacherStartSession(envA.ss, {
    classId: 'C2', requestId: 'P3_11_START_C2', usePhoneGps: false
  });
  assert.strictEqual(startC2.ok, true);
  assert.strictEqual(JSON.parse(envA.props.QR_SES_RESTORE_TAIL_PAD).pad, 60, 'RESET-A: handleTeacherStartSession must preserve QR_SES_RESTORE_TAIL_PAD');

  const expectedAAfterC2 = oracleFullScanBundle(envA.ctx, envA.ss, 'C1', todayDayKey);
  const actualAAfterC2 = envA.ctx.getTodayClassSessionsBundle_(envA.ss, 'C1', todayDayKey);
  assert.ok(actualAAfterC2.activeSession && actualAAfterC2.activeSession.sessionId === 'SES_C1_OPEN_NOW', 'RESET-A: C1 open session must remain visible after C2 starts session');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(actualAAfterC2)), JSON.parse(JSON.stringify(expectedAAfterC2)));

  const markA = envA.ctx.handleTeacherManualMark(envA.ss, {
    classId: 'C1', studentId: 'S001', status: 'P', requestId: 'P3_11_MARK_A'
  });
  assert.strictEqual(markA.ok, true, 'RESET-A: handleTeacherManualMark on C1 must succeed');
  assert.ok(envA.sheets.Attendance_Log.rows.some(r => r[2] === 'SES_C1_OPEN_NOW' && r[4] === 'S001' && r[5] === 'P'), 'RESET-A: mark must land on SES_C1_OPEN_NOW');

  // (a2) RS-04 + RESET-B: C1 has closed P1 today (S001 = 'P') -> consecutive restores (60 + 50)
  //      -> C1 OPEN_ROUND_2 -> C1's p1Session, handleTeacherGetState S001.p1Status, and targetRound='P1' manual mark MUST stay intact.
  const rowsB = makeOldRows('SES_BASE_B', 'C2', 40, 100);
  rowsB.push(['SES_C1_P1_TODAY', 'C1', '27Nov_0800', new Date(nowMs - 5400e3), new Date(nowMs - 4800e3), new Date(nowMs - 3600e3), new Date(nowMs - 3600e3), C.lat, C.lng, 100, 'STATIC']);
  const envB = makeEnv({
    nowMs,
    sessionRows: rowsB,
    attendanceRows: [
      ['ATT_P1_S001', 'REQ_P1_S001', 'SES_C1_P1_TODAY', 'C1', 'S001', 'P', new Date(nowMs - 5300e3), 5, 10, 'STUDENT_APP']
    ],
    withSync: true
  });
  envB.ctx.restoreDeletedClassBackup_(envB.ss, {
    classIds: ['C8'], classTabs: {}, configRows: [], sessionRows: makeOldRows('RES_B1', 'C8', 60, 20), attendanceRows: [], deviceRows: []
  });
  envB.ctx.restoreDeletedClassBackup_(envB.ss, {
    classIds: ['C9'], classTabs: {}, configRows: [], sessionRows: makeOldRows('RES_B2', 'C9', 50, 90), attendanceRows: [], deviceRows: []
  });
  const padB = JSON.parse(envB.props.QR_SES_RESTORE_TAIL_PAD);
  assert.strictEqual(padB.pad, 110, 'RS-04: consecutive restore must accumulate tail pad (60 + 50 = 110)');
  const expectedB = oracleFullScanBundle(envB.ctx, envB.ss, 'C1', todayDayKey);
  const actualB = envB.ctx.getTodayClassSessionsBundle_(envB.ss, 'C1', todayDayKey);
  assert.ok(actualB.p1Session && actualB.p1Session.sessionId === 'SES_C1_P1_TODAY', 'RS-04: must find SES_C1_P1_TODAY past 110 restored rows');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(actualB)), JSON.parse(JSON.stringify(expectedB)));

  const openR2 = envB.ctx.handleTeacherControlSession(envB.ss, {
    classId: 'C1', subAction: 'OPEN_ROUND_2', requestId: 'P3_11_OPEN_R2'
  });
  assert.strictEqual(openR2.ok, true);
  assert.strictEqual(JSON.parse(envB.props.QR_SES_RESTORE_TAIL_PAD).pad, 110, 'RESET-B: OPEN_ROUND_2 must preserve QR_SES_RESTORE_TAIL_PAD');

  const expectedBAfterR2 = oracleFullScanBundle(envB.ctx, envB.ss, 'C1', todayDayKey);
  const actualBAfterR2 = envB.ctx.getTodayClassSessionsBundle_(envB.ss, 'C1', todayDayKey);
  assert.ok(actualBAfterR2.p1Session && actualBAfterR2.p1Session.sessionId === 'SES_C1_P1_TODAY', 'RESET-B: p1Session must remain visible after OPEN_ROUND_2');
  assert.ok(actualBAfterR2.p2Session && /_R2$/.test(actualBAfterR2.p2Session.sessionId), 'RESET-B: p2Session must exist after OPEN_ROUND_2');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(actualBAfterR2)), JSON.parse(JSON.stringify(expectedBAfterR2)));

  const stateB = envB.ctx.handleTeacherGetState(envB.ss, { classId: 'C1' });
  const sv001State = (stateB.roster || []).find(s => s.studentId === 'S001');
  assert.ok(sv001State && sv001State.p1Status === 'P', 'RESET-B: handleTeacherGetState must preserve S001 p1Status === P');

  const markP1 = envB.ctx.handleTeacherManualMark(envB.ss, {
    classId: 'C1', studentId: 'S002', status: 'P', targetRound: 'P1', requestId: 'P3_11_MARK_P1'
  });
  assert.strictEqual(markP1.ok, true);
  const s002Rows = envB.sheets.Attendance_Log.rows.filter(r => r[4] === 'S002');
  assert.strictEqual(s002Rows.length, 1);
  assert.strictEqual(s002Rows[0][2], 'SES_C1_P1_TODAY', 'RESET-B: targetRound=P1 manual mark must write to P1, not P2');

  // Legacy plain numeric string compatibility
  const legacyRows = makeOldRows('SES_LEG_BASE', 'C2', 10, 100);
  legacyRows.push(['SES_LEG_TODAY', 'C1', '27Nov_0800', new Date(nowMs - 3600e3), new Date(nowMs + 300e3), new Date(nowMs + 900e3), '', C.lat, C.lng, 100, 'STATIC']);
  legacyRows.push(...makeOldRows('SES_LEG_TAIL', 'C8', 35, 30));
  const envLegacy = makeEnv({
    nowMs,
    sessionRows: legacyRows,
    props: { QR_SES_RESTORE_TAIL_PAD: '35' }
  });
  const legacyBundle = envLegacy.ctx.getTodayClassSessionsBundle_(envLegacy.ss, 'C1', todayDayKey);
  assert.ok(legacyBundle.activeSession && legacyBundle.activeSession.sessionId === 'SES_LEG_TODAY', 'Legacy numeric QR_SES_RESTORE_TAIL_PAD must remain supported');

  // (d) TTL-EXPIRY & startNewSemesterWizard cleanup
  const ttlRows = makeOldRows('SES_TTL_BASE', 'C2', 10, 100);
  ttlRows.push(['SES_TTL_TODAY', 'C1', '27Nov_0800', new Date(nowMs - 3600e3), new Date(nowMs + 300e3), new Date(nowMs + 900e3), '', C.lat, C.lng, 100, 'STATIC']);
  ttlRows.push(...makeOldRows('SES_TTL_TAIL', 'C8', 30, 30));
  const envTtl = makeEnv({
    nowMs,
    sessionRows: ttlRows,
    withSync: true,
    props: { QR_SES_RESTORE_TAIL_PAD: JSON.stringify({ pad: 120, expiresAtMs: nowMs - 1000 }) }
  });
  const afterExpiry = envTtl.ctx.getTodayClassSessionsBundle_(envTtl.ss, 'C1', todayDayKey);
  assert.strictEqual(afterExpiry.activeSession, null, 'TTL-EXPIRY: expired pad must revert oldStopThreshold to 25 (pad = 0)');
  assert.strictEqual(envTtl.props.QR_SES_RESTORE_TAIL_PAD, undefined, 'TTL-EXPIRY: getTodayClassSessionsBundle_ must delete expired QR_SES_RESTORE_TAIL_PAD');

  // Expired pad before another restore must reset prevPad to 0
  envTtl.props.QR_SES_RESTORE_TAIL_PAD = JSON.stringify({ pad: 120, expiresAtMs: nowMs - 1000 });
  envTtl.ctx.restoreDeletedClassBackup_(envTtl.ss, {
    classIds: ['C9'], classTabs: {}, configRows: [], sessionRows: makeOldRows('RES_TTL', 'C9', 30, 50), attendanceRows: [], deviceRows: []
  });
  assert.strictEqual(JSON.parse(envTtl.props.QR_SES_RESTORE_TAIL_PAD).pad, 30, 'TTL-EXPIRY: expired pad must be treated as prevPad = 0 on next restore');

  // startNewSemesterWizard must also delete QR_SES_RESTORE_TAIL_PAD
  const envSem = makeEnv({
    nowMs,
    props: { QR_SES_RESTORE_TAIL_PAD: JSON.stringify({ pad: 80, expiresAtMs: nowMs + 100000 }) }
  });
  Object.values(envSem.sheets).forEach(sh => {
    if (sh && typeof sh.getRange === 'function' && sh.getLastRow) {
      const origGetRange = sh.getRange.bind(sh);
      sh.getRange = (...args) => Object.assign(origGetRange(...args), { clearContent: () => {} });
    }
  });
  envSem.ctx.SpreadsheetApp.getUi = () => ({
    ButtonSet: { YES_NO: 1, OK: 2 },
    Button: { YES: 'YES' },
    alert: () => 'YES'
  });
  envSem.ctx.DriveApp = {
    getFileById: () => ({ makeCopy: () => ({ getId: () => 'BACKUP_ID_1' }) })
  };
  envSem.ctx.startNewSemesterWizard();
  assert.strictEqual(envSem.props.QR_SES_RESTORE_TAIL_PAD, undefined, 'startNewSemesterWizard must delete QR_SES_RESTORE_TAIL_PAD');
});

check('P3-12: PROBE-5B & PROBE-5D CacheService SES_VP_TRK_ eviction idempotency and dupWith revocation (single & multi-session)', () => {
  const NEW_ROOM = off(400, 0);

  // (1) PROBE-5B: CacheService eviction must NOT double-count sessions on 4th/5th clean check-in
  const env5b = makeEnv({ props: { VERIFIED_PLACES_V1_C1: '[]' } });
  const st5b = env5b.ctx.handleTeacherStartSession(env5b.ss, {
    classId: 'C1', requestId: 'P3_12_5B_START', usePhoneGps: true, lat: NEW_ROOM.lat, lng: NEW_ROOM.lng, gpsAccuracy: 15
  });
  assert.strictEqual(st5b.ok, true);
  const ses5b = st5b.activeSession.sessionId;
  const chk5b = (sid, pt, req) => env5b.ctx.handleStudentCheckIn(env5b.ss, {
    studentId: sid, classId: 'C1', credential: 'CRED_' + sid + '_123456', requestId: req,
    lat: pt.lat, lng: pt.lng, accuracy: 10
  }, env5b.getNow());

  assert.strictEqual(chk5b('S001', off(2, 0, NEW_ROOM), 'R5B_1').ok, true);
  assert.strictEqual(chk5b('S002', off(0, 2, NEW_ROOM), 'R5B_2').ok, true);
  assert.strictEqual(chk5b('S003', off(-2, 0, NEW_ROOM), 'R5B_3').ok, true);
  assert.strictEqual(JSON.parse(env5b.props.VERIFIED_PLACES_V1_C1).length, 1);
  assert.strictEqual(JSON.parse(env5b.props.VERIFIED_PLACES_V1_C1)[0].sessions, 1);

  // Evict SES_VP_TRK_ before S004 clean check-in
  delete env5b.cacheStore['SES_VP_TRK_' + ses5b];
  assert.strictEqual(chk5b('S004', off(0, -2, NEW_ROOM), 'R5B_4').ok, true);
  const after5b4 = JSON.parse(env5b.props.VERIFIED_PLACES_V1_C1);
  const oracle5b = env5b.ctx.computeVerifiedPlacesFromSheets_(env5b.ss, 'C1');
  assert.strictEqual(after5b4.length, 1);
  assert.strictEqual(after5b4[0].sessions, 1, 'PROBE-5B: sessions must remain 1 after SES_VP_TRK_ eviction + S004');
  assert.strictEqual(after5b4[0].sessions, oracle5b[0].sessions);

  // Also evict both SES_VP_TRK_ and SES_ATT_MAP_V36_ before S005
  delete env5b.cacheStore['SES_VP_TRK_' + ses5b];
  delete env5b.cacheStore['SES_ATT_MAP_V36_' + ses5b];
  assert.strictEqual(chk5b('S005', off(3, 3, NEW_ROOM), 'R5B_5').ok, true);
  assert.strictEqual(JSON.parse(env5b.props.VERIFIED_PLACES_V1_C1)[0].sessions, 1, 'PROBE-5B: sessions must remain 1 after double cache eviction + S005');

  // (2) PROBE-5D (single session): CacheService eviction must NOT skip dupWith revocation
  const env5d = makeEnv({ props: { VERIFIED_PLACES_V1_C1: '[]' } });
  const st5d = env5d.ctx.handleTeacherStartSession(env5d.ss, {
    classId: 'C1', requestId: 'P3_12_5D_START', usePhoneGps: true, lat: NEW_ROOM.lat, lng: NEW_ROOM.lng, gpsAccuracy: 15
  });
  assert.strictEqual(st5d.ok, true);
  const ses5d = st5d.activeSession.sessionId;
  const chk5d = (sid, pt, req) => env5d.ctx.handleStudentCheckIn(env5d.ss, {
    studentId: sid, classId: 'C1', credential: 'CRED_' + sid + '_123456', requestId: req,
    lat: pt.lat, lng: pt.lng, accuracy: 10
  }, env5d.getNow());
  const dupPt = off(5, 5, NEW_ROOM);
  assert.strictEqual(chk5d('S001', off(2, 0, NEW_ROOM), 'R5D_1').ok, true);
  assert.strictEqual(chk5d('S002', off(0, 2, NEW_ROOM), 'R5D_2').ok, true);
  assert.strictEqual(chk5d('S003', dupPt, 'R5D_3').ok, true);
  assert.strictEqual(JSON.parse(env5d.props.VERIFIED_PLACES_V1_C1).length, 1);

  delete env5d.cacheStore['SES_VP_TRK_' + ses5d];
  assert.strictEqual(chk5d('S004', dupPt, 'R5D_4').ok, true);
  assert.strictEqual(env5d.props.VERIFIED_PLACES_V1_C1, undefined, 'PROBE-5D: dupWith after cache eviction must delete VERIFIED_PLACES_V1_C1');
  assert.strictEqual(env5d.cacheStore.PLACES_C1, undefined, 'PROBE-5D: dupWith after cache eviction must remove PLACES_C1');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(env5d.ctx.getVerifiedPlaces_(env5d.ss, 'C1'))), [], 'PROBE-5D: getVerifiedPlaces_ must return [] matching sheet oracle');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(env5d.ctx.computeVerifiedPlacesFromSheets_(env5d.ss, 'C1'))), []);

  // (3) PROBE-5D (multi-session): Place A from SES_0 remains intact after SES_1 phantom Place B is revoked on dupWith + cache eviction,
  //     and subsequent clean S005+S006 (with cache eviction) re-promote Place B cleanly once.
  const nowMs = Date.parse('2026-11-27T09:00:00+07:00');
  const yestMs = nowMs - 86400000;
  const envMulti = makeEnv({
    nowMs,
    sessionRows: [
      ['SES_0', 'C1', '26Nov_0800', new Date(yestMs), new Date(yestMs + 180e3), new Date(yestMs + 900e3), new Date(yestMs + 900e3), C.lat, C.lng, 100, 'STATIC']
    ],
    attendanceRows: [
      ['ATT_0_1', 'REQ_0_1', 'SES_0', 'C1', 'S001', 'P', new Date(yestMs + 10e3), 5, 10, 'STUDENT_APP'],
      ['ATT_0_2', 'REQ_0_2', 'SES_0', 'C1', 'S002', 'P', new Date(yestMs + 20e3), 5, 10, 'STUDENT_APP'],
      ['ATT_0_3', 'REQ_0_3', 'SES_0', 'C1', 'S003', 'P', new Date(yestMs + 30e3), 5, 10, 'STUDENT_APP']
    ]
  });
  const initMulti = envMulti.ctx.getVerifiedPlaces_(envMulti.ss, 'C1');
  assert.strictEqual(initMulti.length, 1);
  assert.ok(Math.abs(initMulti[0].lat - C.lat) < 0.001);

  const st1 = envMulti.ctx.handleTeacherStartSession(envMulti.ss, {
    classId: 'C1', requestId: 'P3_12_M_START', usePhoneGps: true, lat: NEW_ROOM.lat, lng: NEW_ROOM.lng, gpsAccuracy: 15
  });
  assert.strictEqual(st1.ok, true);
  const ses1 = st1.activeSession.sessionId;
  const chkM = (sid, pt, req) => envMulti.ctx.handleStudentCheckIn(envMulti.ss, {
    studentId: sid, classId: 'C1', credential: 'CRED_' + sid + '_123456', requestId: req,
    lat: pt.lat, lng: pt.lng, accuracy: 10
  }, envMulti.getNow());
  assert.strictEqual(chkM('S001', off(2, 0, NEW_ROOM), 'RM_1').ok, true);
  assert.strictEqual(chkM('S002', off(0, 2, NEW_ROOM), 'RM_2').ok, true);
  assert.strictEqual(chkM('S003', dupPt, 'RM_3').ok, true);
  assert.strictEqual(JSON.parse(envMulti.props.VERIFIED_PLACES_V1_C1).length, 2);

  delete envMulti.cacheStore['SES_VP_TRK_' + ses1];
  assert.strictEqual(chkM('S004', dupPt, 'RM_4').ok, true);
  assert.strictEqual(envMulti.props.VERIFIED_PLACES_V1_C1, undefined);

  const afterRevoke = envMulti.ctx.getVerifiedPlaces_(envMulti.ss, 'C1');
  assert.strictEqual(afterRevoke.length, 1, 'Multi-session: Place A from SES_0 must remain intact after SES_1 phantom Place B revocation');
  assert.ok(Math.abs(afterRevoke[0].lat - C.lat) < 0.001 && afterRevoke[0].sessions === 1);
  assert.deepStrictEqual(
    JSON.parse(JSON.stringify(afterRevoke)),
    JSON.parse(JSON.stringify(envMulti.ctx.computeVerifiedPlacesFromSheets_(envMulti.ss, 'C1')))
  );

  // Recovery: evict SES_VP_TRK_, S005 re-promotes Place B, then evict SES_VP_TRK_ before S006 -> still 1 session on Place B
  delete envMulti.cacheStore['SES_VP_TRK_' + ses1];
  assert.strictEqual(chkM('S005', off(-3, 3, NEW_ROOM), 'RM_5').ok, true);
  assert.strictEqual(JSON.parse(envMulti.props.VERIFIED_PLACES_V1_C1).length, 2);
  delete envMulti.cacheStore['SES_VP_TRK_' + ses1];
  assert.strictEqual(chkM('S006', off(4, -4, NEW_ROOM), 'RM_6').ok, true);
  const afterRecover = JSON.parse(envMulti.props.VERIFIED_PLACES_V1_C1);
  assert.strictEqual(afterRecover.length, 2);
  const placeB = afterRecover.find(p => Math.abs(p.lat - NEW_ROOM.lat) < 0.001);
  assert.ok(placeB && placeB.sessions === 1, 'Multi-session recovery: Place B must have sessions === 1');
});

console.log(`\ntest-p3-scale-dedup summary: ${passed} passed, ${failed} failed (total ${passed + failed})`);
process.exit(failed > 0 ? 1 : 0);
