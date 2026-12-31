/**
 * Phase 5 (R6) Adversarial Red-Team Anti-Cheat & Zero-False-Positive Suite
 * - Part A: 10 Red-Team Attack Families (all MUST be blocked or flagged)
 * - Part B: 9 Legitimate Student Personas (STRICTLY 0 false positives)
 * - Executes REAL Code.gs (code*.text) + Sync.gs (sync.txt) + js/schedule-config.js in Node vm
 */
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '../../../..');
const codeFiles = fs.readdirSync(ROOT).filter(f => /^code\d+\.\d+\.\d+\.text$/.test(f)).sort((a, b) => {
  const pa = a.match(/\d+/g).map(Number);
  const pb = b.match(/\d+/g).map(Number);
  return pa[0] - pb[0] || pa[1] - pb[1] || pa[2] - pb[2];
});
assert.strictEqual(codeFiles.length, 1, 'Expected exactly 1 code<X.Y.Z>.text at root, found: ' + JSON.stringify(codeFiles));
const backendSrc = fs.readFileSync(path.join(ROOT, codeFiles[0]), 'utf8');
const syncSrc = fs.readFileSync(path.join(ROOT, 'sync.txt'), 'utf8');
const scheduleSrc = fs.readFileSync(path.join(ROOT, 'js', 'schedule-config.js'), 'utf8');

let passed = 0;
let failed = 0;
function check(name, fn) {
  try {
    fn();
    passed++;
    console.log('  PASS ' + name);
  } catch (e) {
    failed++;
    console.log('  FAIL ' + name + '\n       ' + String(e && e.stack ? e.stack : e).split('\n').slice(0, 6).join('\n       '));
  }
}

const TZ = 'Asia/Ho_Chi_Minh';
function fmtDate(d, tz, fmt) {
  const dt = (d && typeof d.getTime === 'function') ? d : new Date(d);
  const zone = tz || TZ;
  const parts = {};
  new Intl.DateTimeFormat('en-US', {
    timeZone: zone, hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit'
  }).formatToParts(dt).forEach(p => { parts[p.type] = p.value; });
  const monShort = new Intl.DateTimeFormat('en-US', { timeZone: zone, month: 'short' }).format(dt);
  let offStr = '+07:00';
  try {
    const tzName = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'shortOffset' })
      .formatToParts(dt).find(p => p.type === 'timeZoneName').value;
    const m = tzName.match(/GMT([+-])(\d{1,2})(?::?(\d{2}))?/);
    if (m) offStr = m[1] + String(m[2]).padStart(2, '0') + ':' + String(m[3] || '00').padStart(2, '0');
  } catch (e) {}

  if (fmt === "yyyy-MM-dd'T'HH:mm:ssXXX") return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}${offStr}`;
  if (fmt === "yyyy-MM-dd'T'HH:mm:ss") return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`;
  if (fmt === 'yyyy-MM-dd') return `${parts.year}-${parts.month}-${parts.day}`;
  if (fmt === 'dd/MM/yyyy') return `${parts.day}/${parts.month}/${parts.year}`;
  if (fmt === 'HH:mm:ss') return `${parts.hour}:${parts.minute}:${parts.second}`;
  if (fmt === 'HH:mm') return `${parts.hour}:${parts.minute}`;
  if (fmt === 'ddMMM') return `${parts.day}${monShort}`;
  if (fmt === 'ddMMM_HHmm') return `${parts.day}${monShort}_${parts.hour}${parts.minute}`;
  if (fmt === 'yyyyMMdd_HHmmss') return `${parts.year}${parts.month}${parts.day}_${parts.hour}${parts.minute}${parts.second}`;
  return String(fmt).replace(/'([^']*)'|yyyy|MMM|MM|dd|HH|mm|ss/g, (m, lit) => lit !== undefined ? lit : ({
    yyyy: parts.year, MMM: monShort, MM: parts.month, dd: parts.day, HH: parts.hour, mm: parts.minute, ss: parts.second
  })[m]);
}

class FakeSheet {
  constructor(name, rows) {
    this.name = name;
    this.v = (rows || []).map(r => r.slice());
    this.bg = {};
    this.fg = {};
    this.fmt = {};
    this.colFmt = {};
    this.hidden = false;
  }
  getName() { return this.name; }
  hideSheet() { this.hidden = true; return this; }
  setFrozenRows() { return this; }
  setFrozenColumns() { return this; }
  autoResizeColumns() { return this; }
  setTabColor() { return this; }
  setColumnWidth() { return this; }
  getLastRow() {
    let n = this.v.length;
    while (n > 0 && (!this.v[n - 1] || this.v[n - 1].every(x => x === '' || x === undefined || x === null))) n--;
    return n;
  }
  getLastColumn() { return this.v.reduce((m, r) => Math.max(m, r ? r.length : 0), 0); }
  _hasTextFmt(r, c) { return this.fmt[r + ',' + c] === '@' || this.colFmt[c] === '@'; }
  _coerce(r, c, val) {
    if (typeof val !== 'string') return val;
    if (this._hasTextFmt(r, c)) return val;
    if (/^0\d+$/.test(val)) return Number(val);
    return val;
  }
  _get(r, c) { const x = (this.v[r - 1] || [])[c - 1]; return x === undefined ? '' : x; }
  _set(r, c, val) {
    while (this.v.length < r) this.v.push([]);
    const row = this.v[r - 1];
    while (row.length < c - 1) row.push('');
    row[c - 1] = this._coerce(r, c, val);
  }
  appendRow(r) {
    const rowIdx = this.getLastRow() + 1;
    (r || []).forEach((val, idx) => this._set(rowIdx, idx + 1, val));
  }
  deleteRow(r) { if (r >= 1 && r <= this.v.length) this.v.splice(r - 1, 1); }
  clearContents() { this.v.length = 0; this.bg = {}; this.fg = {}; }
  getDataRange() { return this.getRange(1, 1, Math.max(1, this.getLastRow()), Math.max(1, this.getLastColumn())); }
  getRange(r, c, nr, nc) {
    const sh = this;
    if (typeof r === 'string') {
      const mCol = r.match(/^([A-Z]+):([A-Z]+)$/);
      const mCell = r.match(/^([A-Z]+)(\d+)$/);
      const colNum = s => s.split('').reduce((a, ch) => a * 26 + (ch.charCodeAt(0) - 64), 0);
      const rgA1 = {
        setNumberFormat(f) {
          if (mCol) { for (let cc = colNum(mCol[1]); cc <= colNum(mCol[2]); cc++) sh.colFmt[cc] = f; }
          else if (mCell) { sh.fmt[Number(mCell[2]) + ',' + colNum(mCell[1])] = f; }
          return rgA1;
        },
        setValue(val) { if (mCell) sh._set(Number(mCell[2]), colNum(mCell[1]), val); return rgA1; },
        getValue() { return mCell ? sh._get(Number(mCell[2]), colNum(mCell[1])) : ''; },
        clearContent() { if (mCell) sh._set(Number(mCell[2]), colNum(mCell[1]), ''); return rgA1; },
        setFontColor() { return rgA1; },
        setFontWeight() { return rgA1; }
      };
      return rgA1;
    }
    nr = nr === undefined ? 1 : nr;
    nc = nc === undefined ? 1 : nc;
    const grid = fn => {
      const out = [];
      for (let i = 0; i < nr; i++) {
        const line = [];
        for (let j = 0; j < nc; j++) line.push(fn(r + i, c + j));
        out.push(line);
      }
      return out;
    };
    const rg = {
      getValues: () => grid((a, b) => sh._get(a, b)),
      getDisplayValues: () => grid((a, b) => { const v = sh._get(a, b); return v === undefined || v === null ? '' : String(v); }),
      getValue: () => sh._get(r, c),
      getBackgrounds: () => grid((a, b) => sh.bg[a + ',' + b] || '#ffffff'),
      getFontColors: () => grid((a, b) => sh.fg[a + ',' + b] || '#000000'),
      setValues: vals => { (vals || []).forEach((line, i) => (line || []).forEach((x, j) => sh._set(r + i, c + j, x))); return rg; },
      setValue: x => { for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) sh._set(r + i, c + j, x); return rg; },
      setNumberFormat: f => {
        for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) {
          sh.fmt[(r + i) + ',' + (c + j)] = f;
          if (r <= 2 && nr >= 2) sh.colFmt[c + j] = sh.colFmt[c + j] || f;
        }
        return rg;
      },
      setBackground: x => { for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) sh.bg[(r + i) + ',' + (c + j)] = x || '#ffffff'; return rg; },
      setFontColor: x => { for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) sh.fg[(r + i) + ',' + (c + j)] = x || '#000000'; return rg; },
      setFontWeight: () => rg,
      clearContent: () => { for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) sh._set(r + i, c + j, ''); return rg; },
      clearFormat: () => { for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) { delete sh.fmt[(r + i) + ',' + (c + j)]; delete sh.bg[(r + i) + ',' + (c + j)]; } return rg; }
    };
    return rg;
  }
}

const C = { lat: 10.8, lng: 106.6 };
const off = (n, e, base) => {
  const b = base || C;
  return { lat: b.lat + n / 111320, lng: b.lng + e / (111320 * Math.cos(b.lat * Math.PI / 180)) };
};
const CAMPUS2 = off(2500, 1500);
const cred = (sid, tag) => `CRED_${sid}_${tag || 'MAIN'}_1234567890`;

function makeEnv(opts) {
  opts = opts || {};
  let curNow = opts.nowMs || Date.parse('2026-11-26T08:00:00+07:00');
  const props = Object.assign({
    TEACHER_MASTER_KEY: 'MASTER_RT_999',
    INSTALLATION_ID: 'INST_RT',
    TEMP_PC_CODE: '654321',
    TEMP_PC_EXPIRES: String(curNow + 7200e3),
    QR_TIMEZONE: TZ
  }, opts.props || {});
  const cacheStore = {};
  const cacheApi = {
    get: k => (k in cacheStore ? cacheStore[k] : null),
    getAll: ks => { const out = {}; (ks || []).forEach(k => { if (k in cacheStore) out[k] = cacheStore[k]; }); return out; },
    put: (k, v) => { cacheStore[k] = String(v); },
    remove: k => { delete cacheStore[k]; },
    removeAll: ks => { (ks || []).forEach(k => delete cacheStore[k]); }
  };
  const propsApi = {
    getProperty: k => (k in props ? props[k] : null),
    setProperty: (k, v) => { props[k] = String(v); },
    deleteProperty: k => { delete props[k]; },
    getKeys: () => Object.keys(props)
  };

  const c1Center = opts.c1Center === undefined ? C : opts.c1Center;
  const cfgRows = [
    ['Class_ID', 'Class_Name', 'Active_QR_Secret', 'Room_Lat', 'Room_Lng', 'Radius_Meters', 'Present_Mins', 'Late_Mins', 'Registration_Open'],
    ['C1', 'Class C1', 'QR_C1_SECRET', c1Center ? c1Center.lat : '', c1Center ? c1Center.lng : '', 100, 3, 15, opts.c1RegOpen === false ? 'NO' : 'YES'],
    ['C2', 'Class C2', 'QR_C2_SECRET', C.lat, C.lng, 100, 3, 15, 'YES']
  ];
  const roster = opts.roster || [
    { id: '0012345', name: 'Nguyen Van Zero' },
    { id: 'S001', name: 'Student 1' },
    { id: 'S002', name: 'Student 2' },
    { id: 'S003', name: 'Student 3' },
    { id: 'S004', name: 'Student 4' },
    { id: 'S005', name: 'Student 5' },
    { id: 'S006', name: 'Student 6' },
    { id: 'S007', name: 'Student 7' },
    { id: 'S008', name: 'Student 8' }
  ];

  const devTab = new FakeSheet('Device_Registry', [['Student_ID', 'Canonical_Name', 'Credential_Verifier', 'Registered_At', 'Status', 'Reset_Count', 'Last_Reset_At']]);
  devTab.colFmt[1] = '@';
  const attTab = new FakeSheet('Attendance_Log', [['Attendance_ID', 'Request_ID', 'Session_ID', 'Class_ID', 'Student_ID', 'Status', 'Recorded_At', 'Distance_m', 'Accuracy_m', 'Source']]);
  attTab.colFmt[5] = '@';

  const sheets = [
    new FakeSheet('Setup_&_Dashboard', [['Key', 'Val'], ['Lecturer', 'Prof. RedTeam'], ['C3', '']]),
    new FakeSheet('Classes_Config', cfgRows),
    devTab,
    new FakeSheet('Sessions_Log', [['Session_ID', 'Class_ID', 'Session_Label', 'Opened_At', 'Present_Until', 'Closes_At', 'Closed_Manually_At', 'Room_Lat', 'Room_Lng', 'Radius_m', 'QR_Mode']]),
    attTab,
    new FakeSheet('Audit_Log', [['Timestamp', 'Actor', 'Action', 'Target', 'Details']]),
    new FakeSheet('Pin_Check_Log', [['Timestamp', 'Session_ID', 'Class_ID', 'Student_ID', 'Submitted_PIN', 'Server_Bucket', 'Student_Bucket', 'Offset_Into_Bucket_ms', 'Delta_Ms', 'PIN_Grace_Ms', 'Result']])
  ];
  sheets[0].getRange = function(r) {
    if (r === 'B2') return { getValue: () => 'Prof. RedTeam', setValue: () => {} };
    if (r === 'C9') return { clearContent: () => {}, getValue: () => '', setValue: () => {} };
    return FakeSheet.prototype.getRange.apply(sheets[0], arguments);
  };
  ['C1', 'C2'].forEach(cid => {
    const sh = new FakeSheet(cid, [['No.', 'Student_ID', 'Full_Name', 'Total_Present', 'Total_Late']]);
    sh.colFmt[2] = '@';
    roster.forEach((s, idx) => {
      if (cid === 'C2' && s.id === 'S008') return; // S008 only in C1
      sh.v.push([idx + 1, s.id, s.name, 0, 0]);
    });
    sheets.push(sh);
  });

  const ss = {
    sheets,
    getId: () => 'SS_RT',
    getName: () => 'Master_RT',
    getSpreadsheetTimeZone: () => TZ,
    getSheets: () => sheets.slice(),
    getSheetByName: n => sheets.find(s => s.name === n) || null,
    insertSheet: n => { const s = new FakeSheet(n, []); sheets.push(s); return s; },
    deleteSheet: sh => { const i = sheets.indexOf(sh); if (i >= 0) sheets.splice(i, 1); }
  };

  const ctx = vm.createContext({
    console, Math, Number, String, JSON, Array, Object, Boolean, Date, Set, Map, Error, RegExp, isFinite, parseInt, parseFloat,
    CacheService: { getScriptCache: () => cacheApi },
    PropertiesService: { getScriptProperties: () => propsApi },
    LockService: { getScriptLock: () => ({ tryLock: () => true, waitLock: () => {}, releaseLock: () => {}, hasLock: () => false }) },
    SpreadsheetApp: { flush: () => {}, getActiveSpreadsheet: () => ss },
    Utilities: {
      formatDate: fmtDate,
      computeDigest: (_alg, str) => Array.from(crypto.createHash('sha256').update(String(str)).digest(), b => (b > 127 ? b - 256 : b)),
      DigestAlgorithm: { SHA_256: 'SHA_256' },
      Charset: { UTF_8: 'UTF_8' }
    },
    Session: { getScriptTimeZone: () => TZ },
    CalendarApp: { getDefaultCalendar: () => ({ getEventsForDay: () => [] }) }
  });
  ctx.__getNow = () => curNow;
  ctx.__sha = s => crypto.createHash('sha256').update(String(s)).digest('hex');

  vm.runInContext(backendSrc, ctx);
  if (opts.withSync) vm.runInContext(syncSrc, ctx);
  vm.runInContext(`
    Date = class extends Date {
      constructor(...a) { super(...(a.length ? a : [__getNow()])); }
      static now() { return __getNow(); }
    };
    jsonResponse = o => o;
    sha256Hex = s => __sha(s);
    getTodayCalendarEventsCached = () => [];
  `, ctx);

  return {
    ctx, ss, props, cacheStore,
    sheet: n => ss.getSheetByName(n),
    setNow: ms => { curNow = ms; },
    getNow: () => curNow,
    onboardAll: () => {
      roster.forEach(s => {
        const res = ctx.handleStudentOnboard(ss, { studentId: s.id, credential: cred(s.id) });
        assert.strictEqual(res.ok, true);
      });
    },
    startSes: (cid, body) => ctx.handleTeacherStartSession(ss, Object.assign({
      classId: cid || 'C1', requestId: 'ST_' + Math.random(), usePhoneGps: true, lat: C.lat, lng: C.lng, gpsAccuracy: 15
    }, body || {}))
  };
}

function extractFn(src, name) {
  const start = src.search(new RegExp('(?:async )?function ' + name + '\\('));
  assert.ok(start >= 0, 'cannot extract ' + name);
  let i = src.indexOf('{', src.indexOf(')', start));
  let depth = 0;
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) return src.slice(start, i + 1); }
  }
  throw new Error('unbalanced ' + name);
}

// ============================================================================
// PART A: RED-TEAM ATTACK VECTORS (10 ATTACK FAMILIES — ALL BLOCKED / FLAGGED)
// ============================================================================
console.log('=== Part A: Red-Team Attack Vectors (10 Attack Families) ===');

check('RT-01: Unauthenticated PING private-data leak attempts', () => {
  const e = makeEnv();
  e.onboardAll();
  e.ctx.CacheService.getScriptCache().put('GROUP_SPLIT_C1', JSON.stringify({ splitId: 'G1', groups: [['S001']] }), 600);

  const probes = [
    {},
    { studentId: 'S001' },
    { studentId: 'S001', credential: 'short_cred' },
    { studentId: 'S001', credential: cred('S001', 'WRONG') }
  ];
  probes.forEach((body, idx) => {
    const r = e.ctx.handlePing(e.ss, body);
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.studentAuth, false, `probe ${idx} must have studentAuth=false`);
    assert.strictEqual(r.enrolledClassIds, undefined, `probe ${idx} must hide enrolledClassIds`);
    assert.strictEqual(r.studentStats, undefined, `probe ${idx} must hide studentStats`);
    assert.strictEqual(r.anchorNotices, undefined, `probe ${idx} must hide anchorNotices`);
    r.classes.forEach(c => {
      assert.strictEqual(c.activeGroupSplit, undefined, 'unauthed PING must hide activeGroupSplit');
      assert.strictEqual(c.activeQrSecret, undefined, 'PING must never expose activeQrSecret');
    });
  });

  // Revoked device must also fail auth
  e.ctx.resetStudentCredentialInternal('S001', 'TEACHER_APP', {});
  const revPing = e.ctx.handlePing(e.ss, { studentId: 'S001', credential: cred('S001') });
  assert.strictEqual(revPing.studentAuth, false);
  assert.strictEqual(revPing.enrolledClassIds, undefined);
});

check('RT-02: Teacher auth brute-force & identity rotation global lockout (ERR_AUTH_LOCKED)', () => {
  const e = makeEnv();
  // 5 failures on same device -> per-device lock
  for (let i = 1; i <= 4; i++) {
    const r = e.ctx.verifyTeacherToken(e.ss, '000000', { deviceFp: 'ATTACKER_1' });
    assert.strictEqual(r.code, 'ERR_UNAUTHORIZED');
  }
  const lock5 = e.ctx.verifyTeacherToken(e.ss, '000000', { deviceFp: 'ATTACKER_1' });
  assert.strictEqual(lock5.code, 'ERR_AUTH_LOCKED');

  // Rotate deviceFp/credential across 5 more identities x 5 = 25 more failures -> hits 30 total -> global lockout
  for (let id = 2; id <= 6; id++) {
    for (let k = 0; k < 5; k++) {
      e.ctx.verifyTeacherToken(e.ss, '999999', { credential: 'ROT_CRED_' + id });
    }
  }
  // 7th fresh identity trying wrong guesses is blocked globally, while valid TEMP_PC_CODE still works (H2)
  const globalBlocked = e.ctx.verifyTeacherToken(e.ss, '777777', { deviceFp: 'BRAND_NEW_FP_7' });
  assert.strictEqual(globalBlocked.code, 'ERR_AUTH_LOCKED');
  assert.strictEqual(e.ctx.verifyTeacherToken(e.ss, '654321', { deviceFp: 'BRAND_NEW_FP_7' }).ok, true);

  // Master key still succeeds and clears lockouts
  const masterOk = e.ctx.verifyTeacherToken(e.ss, 'MASTER_RT_999', { deviceFp: 'BRAND_NEW_FP_7' });
  assert.strictEqual(masterOk.ok, true);
  assert.strictEqual(e.ctx.verifyTeacherToken(e.ss, '777777', { deviceFp: 'BRAND_NEW_FP_7' }).code, 'ERR_UNAUTHORIZED');
});

check('RT-03: PIN_10S brute-force (PIN_LOCKED), expired PIN (PIN_EXPIRED), wrong PIN & PIN_RELAY', () => {
  const e = makeEnv();
  e.onboardAll();
  const t0 = e.getNow();
  e.startSes('C1');
  e.setNow(t0 + 20000);
  e.ctx.handleTeacherControlSession(e.ss, { classId: 'C1', subAction: 'CLOSE_NOW', requestId: 'CL_1' });
  const r2Time = t0 + 30000;
  e.setNow(r2Time);
  const r2 = e.ctx.handleTeacherControlSession(e.ss, {
    classId: 'C1', subAction: 'OPEN_ROUND_2', qrMode: 'PIN_10S', durationMinutes: 5, requestId: 'OR2_1'
  });
  const seed = r2.activeSession.pin10sSeed;

  // Test PIN_EXPIRED (bucket-2, and bucket-1 beyond 2500ms grace) does not count as PIN_WRONG
  const bucketNow = Math.floor(r2Time / 10000);
  const checkExpiredMs = bucketNow * 10000 + 2501; // offset 2501 > 2500ms grace
  e.setNow(checkExpiredMs);
  const pinPrev = e.ctx.computePin4FromSeed(seed, bucketNow - 1);
  const exp1 = e.ctx.handleStudentCheckIn(e.ss, {
    studentId: 'S001', classId: 'C1', credential: cred('S001'), deviceFp: 'FP_S001',
    requestId: 'EXP_1', qrPayload: 'PIN10:' + pinPrev, lat: C.lat, lng: C.lng, accuracy: 10
  }, checkExpiredMs);
  assert.strictEqual(exp1.code, 'PIN_EXPIRED');

  // 4 wrong PINs -> 3 PIN_WRONG + 4th PIN_LOCKED
  const pinCur = e.ctx.computePin4FromSeed(seed, bucketNow);
  const badPin = pinCur === '0000' ? '9999' : '0000';
  for (let i = 1; i <= 3; i++) {
    const wRes = e.ctx.handleStudentCheckIn(e.ss, {
      studentId: 'S001', classId: 'C1', credential: cred('S001'), deviceFp: 'FP_S001',
      requestId: 'W_' + i, qrPayload: 'PIN10:' + badPin, lat: C.lat, lng: C.lng, accuracy: 10
    }, checkExpiredMs + i * 100);
    assert.strictEqual(wRes.code, 'PIN_WRONG');
  }
  const locked = e.ctx.handleStudentCheckIn(e.ss, {
    studentId: 'S001', classId: 'C1', credential: cred('S001'), deviceFp: 'FP_S001',
    requestId: 'W_4', qrPayload: 'PIN10:' + badPin, lat: C.lat, lng: C.lng, accuracy: 10
  }, checkExpiredMs + 400);
  assert.strictEqual(locked.code, 'PIN_LOCKED');

  // Even valid PIN is blocked during 25s lockout
  const stillLocked = e.ctx.handleStudentCheckIn(e.ss, {
    studentId: 'S001', classId: 'C1', credential: cred('S001'), deviceFp: 'FP_S001',
    requestId: 'W_5', qrPayload: 'PIN10:' + pinCur, lat: C.lat, lng: C.lng, accuracy: 10
  }, checkExpiredMs + 1000);
  assert.strictEqual(stillLocked.code, 'PIN_LOCKED');

  // PIN_RELAY detection on S002: firstKeyIdleMs >= 5000 & pinAgeMs >= 6500
  const relayMs = (bucketNow + 2) * 10000 + 7000;
  e.setNow(relayMs);
  const relayPin = e.ctx.computePin4FromSeed(seed, bucketNow + 2);
  const relayRes = e.ctx.handleStudentCheckIn(e.ss, {
    studentId: 'S002', classId: 'C1', credential: cred('S002'), deviceFp: 'FP_S002',
    requestId: 'RELAY_1', qrPayload: 'PIN10:' + relayPin, lat: C.lat, lng: C.lng, accuracy: 10,
    clientMeta: { firstKeyIdleMs: 5200 }
  }, relayMs);
  assert.strictEqual(relayRes.ok, true);
  assert.ok(/^SUSPECT_PIN_RELAY\|/.test(relayRes.receipt.source), 'Expected SUSPECT_PIN_RELAY source, got ' + relayRes.receipt.source);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(e.ctx.parseSuspectReasonCodes_(relayRes.receipt.source))), ['PIN_RELAY']);
});

check('RT-04: GPS spoofing (frontend inspectGpsForSpoofing + backend teleport & mockGpsSuspect)', () => {
  // Frontend inspectGpsForSpoofing in VM (real js/schedule-config.js)
  let feNow = Date.parse('2026-11-26T08:00:00+07:00');
  const nativeGet = (function () {}).bind(null);
  const feCtx = vm.createContext({
    Date: { now: () => feNow },
    navigator: { geolocation: { getCurrentPosition: nativeGet } },
    Function, Number, Array, Math, isFinite, isNaN
  });
  vm.runInContext(extractFn(scheduleSrc, 'analyzeGpsReadingTrail') + '\n' + extractFn(scheduleSrc, 'inspectGpsForSpoofing'), feCtx);

  const mkPos = (lat, lng, acc, ts, alt) => ({
    timestamp: ts !== undefined ? ts : feNow,
    coords: { latitude: lat, longitude: lng, accuracy: acc, altitude: alt === undefined ? 12 : alt, altitudeAccuracy: alt === undefined ? 4 : alt }
  });
  assert.strictEqual(feCtx.inspectGpsForSpoofing(mkPos(0, 0, 10)).hardBlock, true);
  assert.strictEqual(feCtx.inspectGpsForSpoofing(mkPos(10.8, 106.6, -5)).hardBlock, true);
  assert.strictEqual(feCtx.inspectGpsForSpoofing(mkPos(10.8, 106.6, 1.0, feNow, null)).reason, 'MOCK_ACCURACY_PATTERN');
  assert.strictEqual(feCtx.inspectGpsForSpoofing(mkPos(10.8, 106.6, 12.3, feNow - 200000)).reason, 'STALE_GPS_TIMESTAMP');
  assert.strictEqual(feCtx.inspectGpsForSpoofing(mkPos(10.8, 106.6, 12.3), [{ lat: 10.8, lng: 106.6, acc: 12.3 }, { lat: 10.8, lng: 106.6, acc: 12.3 }, { lat: 10.8, lng: 106.6, acc: 12.3 }]).reason, 'FROZEN_GPS');
  assert.strictEqual(feCtx.inspectGpsForSpoofing(mkPos(10.8, 106.6, 10), [{ lat: 10.8, lng: 106.6, acc: 10 }, { lat: 10.80001, lng: 106.6, acc: 10 }, { lat: 10.80002, lng: 106.6, acc: 10 }]).suspicious, false);

  // F12 override (non-native getCurrentPosition)
  feCtx.navigator.geolocation.getCurrentPosition = () => {};
  assert.strictEqual(feCtx.inspectGpsForSpoofing(mkPos(10.8, 106.6, 15.2)).reason, 'F12_GEO_OVERRIDE');

  // Backend: impossible teleportation / 5km out-of-range + extreme accuracy 9999m + mockGpsSuspect
  const e = makeEnv();
  e.onboardAll();
  e.startSes('C1');
  const far = off(5000, 0);
  const tp = e.ctx.handleStudentCheckIn(e.ss, {
    studentId: 'S001', classId: 'C1', credential: cred('S001'), deviceFp: 'FP_S001',
    requestId: 'TP_1', lat: far.lat, lng: far.lng, accuracy: 9999
  }, e.getNow());
  assert.strictEqual(tp.ok, false);
  assert.strictEqual(tp.code, 'ERR_LOCATION_OUT_OF_RANGE');

  // mockGpsSuspect soft-flags SUSPECT_WITH_DEVTOOLS and blocks DEV_PEND_ creation on mismatch
  const mockIn = e.ctx.handleStudentCheckIn(e.ss, {
    studentId: 'S001', classId: 'C1', credential: cred('S001'), deviceFp: 'FP_S001',
    requestId: 'MOCK_1', lat: C.lat, lng: C.lng, accuracy: 12,
    clientMeta: { mockGpsSuspect: true, mockReason: 'FROZEN_GPS' }
  }, e.getNow());
  assert.strictEqual(mockIn.ok, true);
  assert.ok(/^SUSPECT_WITH_DEVTOOLS\|/.test(mockIn.receipt.source));

  const mockMismatch = e.ctx.handleStudentCheckIn(e.ss, {
    studentId: 'S002', classId: 'C1', credential: cred('S002', 'NEW'), deviceFp: 'FP_S002_NEW',
    requestId: 'MOCK_MM', lat: C.lat, lng: C.lng, accuracy: 12,
    clientMeta: { mockGpsSuspect: true, mockReason: 'F12_GEO_OVERRIDE' }
  }, e.getNow());
  assert.strictEqual(mockMismatch.code, 'ERR_CREDENTIAL_MISMATCH');
  assert.strictEqual(e.cacheStore.DEV_PEND_S002, undefined, 'mockGpsSuspect must NOT create DEV_PEND_');
});

check('RT-05: Collusion rings (duplicate coords + Verified Place revocation + shared deviceFp)', () => {
  const e = makeEnv();
  e.onboardAll();
  const NEW_ROOM = off(400, 0); // MID zone -> LOCKED pendingPlace
  e.startSes('C1', { lat: NEW_ROOM.lat, lng: NEW_ROOM.lng, gpsAccuracy: 15 });

  // S001, S002, S003 check in cleanly -> promotes NEW_ROOM to VERIFIED_PLACES_V1_C1
  const p1 = off(2, 0, NEW_ROOM);
  const p2 = off(0, 2, NEW_ROOM);
  const sharedPt = off(5, 5, NEW_ROOM);
  assert.strictEqual(e.ctx.handleStudentCheckIn(e.ss, { studentId: 'S001', classId: 'C1', credential: cred('S001'), deviceFp: 'FP_1', requestId: 'C_1', lat: p1.lat, lng: p1.lng, accuracy: 10 }, e.getNow()).ok, true);
  assert.strictEqual(e.ctx.handleStudentCheckIn(e.ss, { studentId: 'S002', classId: 'C1', credential: cred('S002'), deviceFp: 'FP_2', requestId: 'C_2', lat: p2.lat, lng: p2.lng, accuracy: 10 }, e.getNow() + 1000).ok, true);
  assert.strictEqual(e.ctx.handleStudentCheckIn(e.ss, { studentId: 'S003', classId: 'C1', credential: cred('S003'), deviceFp: 'FP_3', requestId: 'C_3', lat: sharedPt.lat, lng: sharedPt.lng, accuracy: 10 }, e.getNow() + 2000).ok, true);
  assert.strictEqual(JSON.parse(e.props.VERIFIED_PLACES_V1_C1).length, 1);

  // S004 submits identical 6-decimal coords to S003 -> flags BOTH & revokes VERIFIED_PLACES_V1_C1
  const dupRes = e.ctx.handleStudentCheckIn(e.ss, { studentId: 'S004', classId: 'C1', credential: cred('S004'), deviceFp: 'FP_4', requestId: 'C_4', lat: sharedPt.lat, lng: sharedPt.lng, accuracy: 10 }, e.getNow() + 3000);
  assert.ok(/^SUSPECT_WITH_S003\|.*DUPLICATE_COORDS/.test(dupRes.receipt.source));
  const s3Row = e.sheet('Attendance_Log').v.find(r => r[4] === 'S003');
  assert.ok(/^SUSPECT_WITH_S004\|.*DUPLICATE_COORDS/.test(s3Row[9]), 'S003 must be retroactively flagged');
  assert.strictEqual(e.props.VERIFIED_PLACES_V1_C1, undefined, 'Collusion drop <3 must revoke Verified Place');

  // Shared deviceFp within 20s & <=5m (different coords)
  const fpA = off(-3, 0, NEW_ROOM);
  const fpB = off(-3.5, 0.5, NEW_ROOM);
  e.ctx.handleStudentCheckIn(e.ss, { studentId: 'S005', classId: 'C1', credential: cred('S005'), deviceFp: 'SHARED_HW_FP', requestId: 'C_5', lat: fpA.lat, lng: fpA.lng, accuracy: 10 }, e.getNow() + 4000);
  const fpRes = e.ctx.handleStudentCheckIn(e.ss, { studentId: 'S006', classId: 'C1', credential: cred('S006'), deviceFp: 'SHARED_HW_FP', requestId: 'C_6', lat: fpB.lat, lng: fpB.lng, accuracy: 10 }, e.getNow() + 9000);
  assert.ok(/^SUSPECT_WITH_S005\|/.test(fpRes.receipt.source), 'Shared deviceFp must be flagged SUSPECT_WITH_S005');

  // Shared deviceFp on pending device blocks bindPending
  const pendMm = e.ctx.handleStudentCheckIn(e.ss, { studentId: 'S007', classId: 'C1', credential: cred('S007', 'NEW'), deviceFp: 'SHARED_HW_FP', requestId: 'C_7', lat: fpB.lat, lng: fpB.lng, accuracy: 10 }, e.getNow() + 12000);
  assert.strictEqual(pendMm.code, 'ERR_CREDENTIAL_MISMATCH');
  assert.strictEqual(pendMm.pending, undefined, 'fpMatch pending must NOT be bindable');
  const rst = e.ctx.resetStudentCredentialInternal('S007', 'TEACHER_APP', { bindPending: true });
  assert.strictEqual(rst.boundPending, false);
  assert.strictEqual(rst.reason, 'SUSPECT');
});

check('RT-06: Outlier hijack attempt during COLLECTING_AVG_3 and DUAL', () => {
  // COLLECTING_AVG_3 mode
  const e1 = makeEnv();
  e1.onboardAll();
  e1.startSes('C1', { usePhoneGps: false, anchorMode: 'STUDENT_AVG_3' });
  const outlierPt = off(150, 0);
  assert.strictEqual(e1.ctx.handleStudentCheckIn(e1.ss, { studentId: 'S001', classId: 'C1', credential: cred('S001'), deviceFp: 'FP1', requestId: 'O1', lat: outlierPt.lat, lng: outlierPt.lng, accuracy: 10 }, e1.getNow()).ok, true);
  assert.strictEqual(e1.ctx.handleStudentCheckIn(e1.ss, { studentId: 'S002', classId: 'C1', credential: cred('S002'), deviceFp: 'FP2', requestId: 'O2', lat: off(152, 2).lat, lng: off(152, 2).lng, accuracy: 10 }, e1.getNow() + 1000).ok, true);

  // 3 legitimate students in classroom lock cluster -> outliers reverted to ANCHOR_REVERTED
  for (let i = 3; i <= 5; i++) {
    const pt = off(i * 2, i * 2);
    assert.strictEqual(e1.ctx.handleStudentCheckIn(e1.ss, { studentId: 'S00' + i, classId: 'C1', credential: cred('S00' + i), deviceFp: 'FP' + i, requestId: 'CL' + i, lat: pt.lat, lng: pt.lng, accuracy: 10 }, e1.getNow() + i * 1000).ok, true);
  }
  const s1Row = e1.sheet('Attendance_Log').v.find(r => r[4] === 'S001');
  assert.strictEqual(s1Row[5], '-');
  assert.strictEqual(s1Row[9], 'ANCHOR_REVERTED');
  const rec1 = e1.ctx.handleCheckReceipt(e1.ss, { requestId: 'O1', studentId: 'S001' });
  assert.strictEqual(rec1.code, 'ANCHOR_OUTLIER_REVERTED');
  // Outlier rescan is rejected out of range
  const rescan = e1.ctx.handleStudentCheckIn(e1.ss, { studentId: 'S001', classId: 'C1', credential: cred('S001'), deviceFp: 'FP1', requestId: 'O1_RETRY', lat: outlierPt.lat, lng: outlierPt.lng, accuracy: 10 }, e1.getNow() + 8000);
  assert.strictEqual(rescan.code, 'ERR_LOCATION_OUT_OF_RANGE');

  // DUAL mode (teacher GPS far with good accuracy -> candidates [C, TEACHER_FAR])
  const e2 = makeEnv();
  e2.onboardAll();
  const farTeacher = off(1500, 1500);
  const stDual = e2.startSes('C1', { usePhoneGps: true, lat: farTeacher.lat, lng: farTeacher.lng, gpsAccuracy: 20 });
  assert.strictEqual(stDual.activeSession.anchorInfo.mode, 'DUAL');
  // 1 outlier votes for farTeacher
  assert.strictEqual(e2.ctx.handleStudentCheckIn(e2.ss, { studentId: 'S001', classId: 'C1', credential: cred('S001'), deviceFp: 'FP1', requestId: 'D1', lat: farTeacher.lat, lng: farTeacher.lng, accuracy: 10 }, e2.getNow()).ok, true);
  // 3 classroom students vote for C -> locks to C and reverts S001
  for (let i = 2; i <= 4; i++) {
    const pt = off(i * 2, i, C);
    assert.strictEqual(e2.ctx.handleStudentCheckIn(e2.ss, { studentId: 'S00' + i, classId: 'C1', credential: cred('S00' + i), deviceFp: 'FP' + i, requestId: 'DC' + i, lat: pt.lat, lng: pt.lng, accuracy: 10 }, e2.getNow() + i * 1000).ok, true);
  }
  const s1Dual = e2.sheet('Attendance_Log').v.find(r => r[4] === 'S001');
  assert.strictEqual(s1Dual[9], 'ANCHOR_REVERTED');
});

check('RT-07: Foreign/unbound device PIN_10S pre-check & OLD_DEVICE_USED bypass attempts', () => {
  const e = makeEnv();
  e.onboardAll();
  const t0 = e.getNow();
  e.startSes('C1');
  // S001 checks in on Session 1 (STATIC) with Phone A (sets DEV_OK_S001_C1 = today)
  assert.strictEqual(e.ctx.handleStudentCheckIn(e.ss, {
    studentId: 'S001', classId: 'C1', credential: cred('S001'), deviceFp: 'FP_S001',
    requestId: 'S1_OK', lat: C.lat, lng: C.lng, accuracy: 10
  }, t0 + 1000).ok, true);

  // Close Session 1 and open Round 2 STATIC -> S001 tries Phone B -> pending: true, but reset refuses OLD_DEVICE_USED
  e.setNow(t0 + 10000);
  e.ctx.handleTeacherControlSession(e.ss, { classId: 'C1', subAction: 'CLOSE_NOW', requestId: 'CL_RT7' });
  e.setNow(t0 + 20000);
  const r2 = e.ctx.handleTeacherControlSession(e.ss, { classId: 'C1', subAction: 'OPEN_ROUND_2', qrMode: 'STATIC', durationMinutes: 5, requestId: 'R2_RT7' });
  assert.strictEqual(r2.ok, true);

  const mm = e.ctx.handleStudentCheckIn(e.ss, {
    studentId: 'S001', classId: 'C1', credential: cred('S001', 'B'), deviceFp: 'FP_B',
    requestId: 'S1_B', lat: C.lat, lng: C.lng, accuracy: 10
  }, t0 + 21000);
  assert.strictEqual(mm.code, 'ERR_CREDENTIAL_MISMATCH');
  assert.strictEqual(mm.pending, true);
  const rst = e.ctx.resetStudentCredentialInternal('S001', 'TEACHER_APP', { bindPending: true });
  assert.strictEqual(rst.boundPending, false);
  assert.strictEqual(rst.reason, 'OLD_DEVICE_USED');

  // Switch Round 2 to PIN_10S: foreign/unbound device trying S003 with wrong PIN -> blocked BEFORE Pin_Check_Log
  e.ctx.handleTeacherControlSession(e.ss, { classId: 'C1', subAction: 'SET_QR_MODE', qrMode: 'PIN_10S', requestId: 'MODE_RT7' });
  const pinLogsBefore = e.sheet('Pin_Check_Log').v.length;
  const fPin = e.ctx.handleStudentCheckIn(e.ss, {
    studentId: 'S003', classId: 'C1', credential: cred('S002'), deviceFp: 'FP_S002',
    requestId: 'F_PIN_1', qrPayload: 'PIN10:0000', lat: C.lat, lng: C.lng, accuracy: 10
  }, t0 + 22000);
  assert.strictEqual(fPin.code, 'ERR_CREDENTIAL_MISMATCH');
  assert.strictEqual(e.sheet('Pin_Check_Log').v.length, pinLogsBefore, 'Foreign device must NOT log Pin_Check_Log for victim');
});

check('RT-08: Onboarding flood (RL_ONB_) & check-in rate-limit flood (RL_CHK_)', () => {
  const e = makeEnv();
  e.onboardAll();
  e.startSes('C1');
  // Onboarding flood: 10 attempts allowed, 11th blocked ERR_SERVER_BUSY
  for (let i = 1; i <= 10; i++) {
    e.ctx.handleStudentOnboard(e.ss, { studentId: 'S001', credential: cred('FLOOD_' + i).slice(0, 0) + cred('FLOOD_SAME') });
  }
  const onbBlocked = e.ctx.handleStudentOnboard(e.ss, { studentId: 'S001', credential: cred('FLOOD_SAME') });
  assert.strictEqual(onbBlocked.code, 'ERR_SERVER_BUSY');

  // Check-in flood: rapid different requestIds from same credential within 2s -> ERR_SERVER_BUSY
  const r1 = e.ctx.handleStudentCheckIn(e.ss, {
    studentId: 'S001', classId: 'C1', credential: cred('S001'), deviceFp: 'FP1',
    requestId: 'REQ_FLOOD_1', lat: C.lat, lng: C.lng, accuracy: 10
  }, e.getNow());
  assert.strictEqual(r1.ok, true);
  // Seed RL_CHK_ active (handleStudentCheckIn removes spamKey in finally, simulating concurrent in-flight flood!)
  const spamKey = 'RL_CHK_' + e.ctx.sha256Hex(cred('S001')).slice(0, 16);
  e.ctx.CacheService.getScriptCache().put(spamKey, 'REQ_INFLIGHT_1', 2);
  const flood2 = e.ctx.handleStudentCheckIn(e.ss, {
    studentId: 'S001', classId: 'C1', credential: cred('S001'), deviceFp: 'FP1',
    requestId: 'REQ_FLOOD_2', lat: C.lat, lng: C.lng, accuracy: 10
  }, e.getNow() + 100);
  assert.strictEqual(flood2.code, 'ERR_SERVER_BUSY');
});

check('RT-09: Cross-student requestId replay (REQ_REC_ stolen across student IDs)', () => {
  const e = makeEnv();
  e.onboardAll();
  e.startSes('C1');
  const s1 = e.ctx.handleStudentCheckIn(e.ss, {
    studentId: 'S001', classId: 'C1', credential: cred('S001'), deviceFp: 'FP1',
    requestId: 'REQ_STEAL_ME', lat: C.lat, lng: C.lng, accuracy: 10
  }, e.getNow());
  assert.strictEqual(s1.ok, true);

  // S002 replays S001's requestId via handleCheckReceipt -> MUST fail ERR_NOT_FOUND
  const recStolen = e.ctx.handleCheckReceipt(e.ss, { requestId: 'REQ_STEAL_ME', studentId: 'S002' });
  assert.strictEqual(recStolen.ok, false);
  assert.strictEqual(recStolen.code, 'ERR_NOT_FOUND');

  // S002 replays S001's requestId via handleStudentCheckIn -> must NOT return S001's receipt
  const chkReplay = e.ctx.handleStudentCheckIn(e.ss, {
    studentId: 'S002', classId: 'C1', credential: cred('S002'), deviceFp: 'FP2',
    requestId: 'REQ_STEAL_ME', lat: C.lat, lng: C.lng, accuracy: 10
  }, e.getNow() + 1000);
  assert.strictEqual(chkReplay.ok, true);
  assert.strictEqual(chkReplay.receipt.studentId, 'S002');
});

check('RT-10: Formula Injection across all Sheet writers (Attendance_Log, Audit_Log, Pin_Check_Log, Roster_*, Sync.gs)', () => {
  const e = makeEnv({ withSync: true });
  e.onboardAll();
  e.startSes('C1');
  const payloads = ['=CMD|\'/C calc\'!A0', '+SUM(1,1)', '-1+1', '@IMPORTXML("http://x","//a")', '\t=1+1', '\r=1+1'];

  payloads.forEach((p, idx) => {
    // 1. Attendance_Log via requestId
    const res = e.ctx.handleStudentCheckIn(e.ss, {
      studentId: 'S00' + (idx + 1), classId: 'C1', credential: cred('S00' + (idx + 1)), deviceFp: 'FP_' + idx,
      requestId: p, lat: off(idx * 3, idx * 2).lat, lng: off(idx * 3, idx * 2).lng, accuracy: 10
    }, e.getNow() + idx * 100);
    assert.strictEqual(res.ok, true);
    const attRow = e.sheet('Attendance_Log').v[e.sheet('Attendance_Log').v.length - 1];
    assert.ok(String(attRow[1]).startsWith("'"), `Attendance_Log Request_ID not neutralized for ${JSON.stringify(p)}: ${attRow[1]}`);

    // 2. Audit_Log via logAudit
    e.ctx.logAudit(e.ss, p, 'TEST_INJ', p, p);
    const audRow = e.sheet('Audit_Log').v[e.sheet('Audit_Log').v.length - 1];
    assert.ok(String(audRow[1]).startsWith("'") && String(audRow[3]).startsWith("'") && String(audRow[4]).startsWith("'"), 'Audit_Log must sanitize all columns');

    // 3. Pin_Check_Log via logPinCheckAttempt_
    e.ctx.logPinCheckAttempt_(e.ss, { sessionId: p }, { classId: 'C1' }, 'S001', p, 1, 1, 0, 0, 2500, p);
    const pinRow = e.sheet('Pin_Check_Log').v[e.sheet('Pin_Check_Log').v.length - 1];
    assert.ok(String(pinRow[1]).startsWith("'") && String(pinRow[4]).startsWith("'") && String(pinRow[10]).startsWith("'"), 'Pin_Check_Log must sanitize strings');
  });

  // 4. Roster_* via rebuildSingleClassGrid (hostile Full_Name)
  e.sheet('C1').v[1][2] = '=HYPERLINK("http://evil","Click")';
  e.ctx.rebuildSingleClassGrid(e.ss, 'C1');
  assert.ok(String(e.sheet('C1').v[1][2]).startsWith("'="), 'rebuildSingleClassGrid must neutralize Full_Name formula');

  // 5. Sync.gs rewriteSheetRows_ & safeSheetCell_
  const syncTestSh = new FakeSheet('Sync_Test', []);
  e.ctx.rewriteSheetRows_(syncTestSh, [['H1', 'H2'], ...payloads.map(p => [p, p])]);
  payloads.forEach((p, idx) => {
    const rw = syncTestSh.v[idx + 1];
    assert.ok(String(rw[0]).startsWith("'") && String(rw[1]).startsWith("'"), `Sync.gs rewriteSheetRows_ must neutralize ${JSON.stringify(p)}`);
  });

  // 6. Device_Registry via handleStudentOnboard & verifyStudentCredential auto-bind
  const injIds = ["=CMD|'/C calc'!A0", '+SUM(1,1)', '-1+1', '@IMPORTXML("http://x","//a")', '=1+1'];
  const eDev = makeEnv({ roster: injIds.map((id, i) => ({ id, name: 'Inj ' + i })) });
  injIds.slice(0, 4).forEach((rawId, i) => {
    const norm = eDev.ctx.normalizeId(rawId);
    const onb = eDev.ctx.handleStudentOnboard(eDev.ss, { studentId: rawId, credential: cred('INJ_' + i) });
    assert.strictEqual(onb.ok, true, `handleStudentOnboard should succeed for ${rawId}`);
    const devRow = eDev.sheet('Device_Registry').v.find(r => eDev.ctx.normalizeId(r[0]) === norm);
    assert.ok(devRow && String(devRow[0]).startsWith("'"), `Device_Registry col 1 not neutralized for ${rawId}: ${devRow && devRow[0]}`);
    const ping = eDev.ctx.handlePing(eDev.ss, { studentId: rawId, credential: cred('INJ_' + i) });
    assert.strictEqual(ping.studentAuth, true, `handlePing must still auth neutralized ${rawId}`);
    const rst = eDev.ctx.resetStudentCredentialInternal(norm, 'TEACHER_APP', {});
    assert.strictEqual(rst.ok, true, `resetStudentCredentialInternal must still find neutralized ${rawId}`);
  });
  const autoBind = eDev.ctx.verifyStudentCredential(eDev.ss, '=1+1', cred('INJ_4'), null, 'Inj 4', { checkIn: true });
  assert.strictEqual(autoBind.ok, true);
  const devRowAuto = eDev.sheet('Device_Registry').v.find(r => eDev.ctx.normalizeId(r[0]) === '=1+1');
  assert.ok(devRowAuto && String(devRowAuto[0]).startsWith("'"), 'verifyStudentCredential auto-bind must neutralize Device_Registry col 1');

  // Exact absent marker '-' must NOT be prefixed with apostrophe
  assert.strictEqual(e.ctx.sanitizeSheetCell_('-'), '-');
  assert.strictEqual(e.ctx.safeSheetCell_('-'), '-');
});

// ============================================================================
// PART B: LEGITIMATE STUDENT PERSONAS (9 PERSONAS — STRICTLY 0 FALSE POSITIVES)
// ============================================================================
console.log('=== Part B: Legitimate Student Personas (9 Personas — 0 False Positives) ===');

check('FP-01: Multi-class student sequential classes same day on same bound device', () => {
  const e = makeEnv();
  e.onboardAll();
  const t0 = e.getNow();
  e.startSes('C1');
  const r1 = e.ctx.handleStudentCheckIn(e.ss, {
    studentId: 'S001', classId: 'C1', credential: cred('S001'), deviceFp: 'FP_REAL_1',
    requestId: 'FP1_C1', lat: off(3, 4).lat, lng: off(3, 4).lng, accuracy: 14.3
  }, t0 + 1000);
  assert.strictEqual(r1.ok, true);
  assert.strictEqual(r1.receipt.source, 'STUDENT_APP');
  assert.strictEqual(e.ctx.parseSuspectReasonCodes_(r1.receipt.source).length, 0);

  // Later sequential class C2
  e.setNow(t0 + 9000e3);
  e.startSes('C2');
  const r2 = e.ctx.handleStudentCheckIn(e.ss, {
    studentId: 'S001', classId: 'C2', credential: cred('S001'), deviceFp: 'FP_REAL_1',
    requestId: 'FP1_C2', lat: off(-4, 2).lat, lng: off(-4, 2).lng, accuracy: 16.8
  }, t0 + 9001e3);
  assert.strictEqual(r2.ok, true);
  assert.strictEqual(r2.receipt.source, 'STUDENT_APP');
  assert.strictEqual(e.ctx.parseSuspectReasonCodes_(r2.receipt.source).length, 0);
  const ping = e.ctx.handlePing(e.ss, { studentId: 'S001', credential: cred('S001') });
  assert.deepStrictEqual(JSON.parse(JSON.stringify(ping.enrolledClassIds)), ['C1', 'C2']);
});

check('FP-02: Legitimate classroom GPS jitter & 65m distance with accuracy=25m (frontend + backend 0 FP)', () => {
  const feNow = Date.parse('2026-11-26T08:00:00+07:00');
  const feCtx = vm.createContext({
    Date: { now: () => feNow },
    navigator: { geolocation: { getCurrentPosition: (function () {}).bind(null) } },
    Function, Number, Array, Math, isFinite, isNaN
  });
  vm.runInContext(extractFn(scheduleSrc, 'analyzeGpsReadingTrail') + '\n' + extractFn(scheduleSrc, 'inspectGpsForSpoofing'), feCtx);

  const trail = [
    { lat: 10.80001, lng: 106.60002, acc: 18.4 },
    { lat: 10.80004, lng: 106.59999, acc: 14.7 },
    { lat: 10.80002, lng: 106.60005, acc: 16.1 }
  ];
  const feRes = feCtx.inspectGpsForSpoofing({ timestamp: feNow, coords: { latitude: 10.80002, longitude: 106.60005, accuracy: 16.1, altitude: 15, altitudeAccuracy: 4 } }, trail);
  assert.deepStrictEqual([feRes.suspicious, feRes.hardBlock, feRes.reason], [false, false, '']);

  const e = makeEnv();
  e.onboardAll();
  e.startSes('C1');
  // 65m with acc=25 -> effectiveDist = 40 <= 100
  const pt65 = off(65, 0);
  const res = e.ctx.handleStudentCheckIn(e.ss, {
    studentId: 'S001', classId: 'C1', credential: cred('S001'), deviceFp: 'FP_JITTER',
    requestId: 'FP2_1', lat: pt65.lat, lng: pt65.lng, accuracy: 25
  }, e.getNow());
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.receipt.source, 'STUDENT_APP');
  assert.strictEqual(e.ctx.parseSuspectReasonCodes_(res.receipt.source).length, 0);
});

check('FP-03: 5 classroom neighbors sitting ~1.1m apart with distinct deviceFp & 6-decimal coords', () => {
  const e = makeEnv();
  e.onboardAll();
  e.startSes('C1');
  for (let i = 1; i <= 5; i++) {
    const pt = { lat: C.lat + i * 0.00001, lng: C.lng + i * 0.00001 }; // ~1.5m apart, distinct 6-decimal
    const r = e.ctx.handleStudentCheckIn(e.ss, {
      studentId: 'S00' + i, classId: 'C1', credential: cred('S00' + i), deviceFp: 'DISTINCT_FP_' + i,
      requestId: 'NEIGHBOR_' + i, lat: pt.lat, lng: pt.lng, accuracy: 12.7
    }, e.getNow() + i * 500);
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.receipt.source, 'STUDENT_APP', `Neighbor S00${i} falsely flagged: ${r.receipt.source}`);
    assert.strictEqual(e.ctx.parseSuspectReasonCodes_(r.receipt.source).length, 0);
  }
});

check('FP-04: Verified Place relocation (CAMPUS2, 2.5km away -> LOCKED valid check-in)', () => {
  const e = makeEnv({ props: { VERIFIED_PLACES_V1_C1: JSON.stringify([{ lat: CAMPUS2.lat, lng: CAMPUS2.lng, sessions: 3, lastMs: Date.now() - 86400e3 }]) } });
  e.onboardAll();
  const st = e.startSes('C1', { lat: CAMPUS2.lat, lng: CAMPUS2.lng, gpsAccuracy: 15 });
  assert.strictEqual(st.activeSession.anchorInfo.locked, true);
  const pt = off(5, -4, CAMPUS2);
  const r = e.ctx.handleStudentCheckIn(e.ss, {
    studentId: 'S001', classId: 'C1', credential: cred('S001'), deviceFp: 'FP_CAMP2',
    requestId: 'CAMP2_1', lat: pt.lat, lng: pt.lng, accuracy: 13.5
  }, e.getNow() + 2000);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.receipt.source, 'STUDENT_APP');
  assert.strictEqual(e.ctx.parseSuspectReasonCodes_(r.receipt.source).length, 0);
});

check('FP-05: Leading-zero student ID ("0012345") end-to-end', () => {
  const e = makeEnv();
  e.onboardAll();
  e.startSes('C1');
  const ping = e.ctx.handlePing(e.ss, { studentId: '0012345', credential: cred('0012345') });
  assert.strictEqual(ping.studentAuth, true);
  const r = e.ctx.handleStudentCheckIn(e.ss, {
    studentId: '0012345', classId: 'C1', credential: cred('0012345'), deviceFp: 'FP_0012345',
    requestId: 'LZ_1', lat: C.lat, lng: C.lng, accuracy: 11.2
  }, e.getNow() + 1000);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.receipt.studentId, '0012345');
  const rec = e.ctx.handleCheckReceipt(e.ss, { requestId: 'LZ_1', studentId: '0012345' });
  assert.strictEqual(rec.receipt.studentId, '0012345');
  e.ctx.rebuildSingleClassGrid(e.ss, 'C1');
  assert.strictEqual(String(e.sheet('C1').v[1][1]), '0012345');
  const stats = e.ctx.getClassAttendanceStatsMap_(e.ss, 'C1', true);
  assert.strictEqual(stats['0012345'].P, 1);
});

check('FP-06: CHECK_RECEIPT network retry & same-requestId idempotent retry within 2s (1 row)', () => {
  const e = makeEnv();
  e.onboardAll();
  e.startSes('C1');
  const first = e.ctx.handleStudentCheckIn(e.ss, {
    studentId: 'S001', classId: 'C1', credential: cred('S001'), deviceFp: 'FP1',
    requestId: 'RETRY_IDEM_1', lat: C.lat, lng: C.lng, accuracy: 12.1
  }, e.getNow());
  assert.strictEqual(first.ok, true);

  // Immediate retry within 2s with SAME requestId
  const retry = e.ctx.handleStudentCheckIn(e.ss, {
    studentId: 'S001', classId: 'C1', credential: cred('S001'), deviceFp: 'FP1',
    requestId: 'RETRY_IDEM_1', lat: C.lat, lng: C.lng, accuracy: 12.1
  }, e.getNow() + 300);
  assert.strictEqual(retry.ok, true);
  assert.strictEqual(retry.code, 'CONFIRMED_PRESENT');

  const rec = e.ctx.handleCheckReceipt(e.ss, { requestId: 'RETRY_IDEM_1', studentId: 'S001' });
  assert.strictEqual(rec.ok, true);
  assert.strictEqual(rec.code, 'RECEIPT_FOUND');
  assert.strictEqual(e.sheet('Attendance_Log').v.filter(r => r[4] === 'S001').length, 1);
});

check('FP-07: PIN_10S grace window (offsetIntoBucketMs=1500 <= 2500) & normal typing (0 PIN_RELAY FP)', () => {
  const e = makeEnv();
  e.onboardAll();
  const t0 = e.getNow();
  e.startSes('C1');
  e.setNow(t0 + 10000);
  e.ctx.handleTeacherControlSession(e.ss, { classId: 'C1', subAction: 'CLOSE_NOW', requestId: 'CL_FP7' });
  const r2Start = t0 + 20000;
  e.setNow(r2Start);
  const r2 = e.ctx.handleTeacherControlSession(e.ss, { classId: 'C1', subAction: 'OPEN_ROUND_2', qrMode: 'PIN_10S', durationMinutes: 5, requestId: 'R2_FP7' });
  const bucketNow = Math.floor(r2Start / 10000) + 1;
  const graceMs = bucketNow * 10000 + 1500; // 1500ms into next bucket <= 2500ms grace
  e.setNow(graceMs);
  const prevPin = e.ctx.computePin4FromSeed(r2.activeSession.pin10sSeed, bucketNow - 1);
  const res = e.ctx.handleStudentCheckIn(e.ss, {
    studentId: 'S001', classId: 'C1', credential: cred('S001'), deviceFp: 'FP_REAL',
    requestId: 'GRACE_OK', qrPayload: 'PIN10:' + prevPin, lat: C.lat, lng: C.lng, accuracy: 12.2,
    clientMeta: { firstKeyIdleMs: 1200 }
  }, graceMs);
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.receipt.source, 'STUDENT_APP');
  assert.strictEqual(e.ctx.parseSuspectReasonCodes_(res.receipt.source).length, 0);
});

check('FP-08: Legitimate device replacement (Pending + Lecturer unlock -> DEVICE_REBOUND)', () => {
  const e = makeEnv();
  e.onboardAll();
  e.startSes('C1');
  const safariUa = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1';
  const mm = e.ctx.handleStudentCheckIn(e.ss, {
    studentId: 'S001', classId: 'C1', credential: cred('S001', 'SAFARI'), deviceFp: 'FP_SAFARI',
    requestId: 'REBIND_1', lat: C.lat, lng: C.lng, accuracy: 12.5, ua: safariUa
  }, e.getNow());
  assert.strictEqual(mm.code, 'ERR_CREDENTIAL_MISMATCH');
  assert.strictEqual(mm.pending, true);

  const rst = e.ctx.resetStudentCredentialInternal('S001', 'TEACHER_APP', { bindPending: true });
  assert.strictEqual(rst.boundPending, true);

  const reboundOk = e.ctx.handleStudentCheckIn(e.ss, {
    studentId: 'S001', classId: 'C1', credential: cred('S001', 'SAFARI'), deviceFp: 'FP_SAFARI',
    requestId: 'REBIND_2', lat: C.lat, lng: C.lng, accuracy: 12.5, ua: safariUa
  }, e.getNow() + 5000);
  assert.strictEqual(reboundOk.ok, true);
  assert.strictEqual(reboundOk.receipt.source, 'DEVICE_REBOUND');
  assert.strictEqual(e.ctx.parseSuspectReasonCodes_(reboundOk.receipt.source).length, 0);
  assert.strictEqual(e.sheet('Attendance_Log').v.filter(r => r[4] === 'S001').length, 1);
});

check('FP-09: Teacher manual override (TEACHER_MANUAL) protected from outlier revert + L -> P upgrade', () => {
  const e = makeEnv();
  e.onboardAll();
  const t0 = e.getNow();
  e.startSes('C1', { usePhoneGps: false, anchorMode: 'STUDENT_AVG_3' });

  // Teacher manually marks S001 'P' while anchor is COLLECTING_AVG_3
  const man = e.ctx.handleTeacherManualMark(e.ss, { classId: 'C1', studentId: 'S001', status: 'P', requestId: 'MAN_PROT' });
  assert.strictEqual(man.ok, true);
  // Lock cluster elsewhere with 3 students
  for (let i = 2; i <= 4; i++) {
    const pt = off(i * 2, i * 2);
    assert.strictEqual(e.ctx.handleStudentCheckIn(e.ss, {
      studentId: 'S00' + i, classId: 'C1', credential: cred('S00' + i), deviceFp: 'FP_' + i,
      requestId: 'LOCK_' + i, lat: pt.lat, lng: pt.lng, accuracy: 11
    }, t0 + i * 1000).ok, true);
  }
  const s1Row = e.sheet('Attendance_Log').v.find(r => r[4] === 'S001');
  assert.strictEqual(s1Row[5], 'P');
  assert.strictEqual(s1Row[9], 'TEACHER_MANUAL');

  // L -> P upgrade on same row: S005 checks in late (after presentMins=3m), then EXTEND_2M re-opens present window
  const lateMs = t0 + 4 * 60 * 1000;
  e.setNow(lateMs);
  const lateRes = e.ctx.handleStudentCheckIn(e.ss, {
    studentId: 'S005', classId: 'C1', credential: cred('S005'), deviceFp: 'FP_5',
    requestId: 'LATE_1', lat: C.lat, lng: C.lng, accuracy: 11
  }, lateMs);
  assert.strictEqual(lateRes.ok, true);
  assert.strictEqual(lateRes.receipt.status, 'L');

  e.ctx.handleTeacherControlSession(e.ss, { classId: 'C1', subAction: 'EXTEND_2M', requestId: 'EXT_2M' });
  const upgRes = e.ctx.handleStudentCheckIn(e.ss, {
    studentId: 'S005', classId: 'C1', credential: cred('S005'), deviceFp: 'FP_5',
    requestId: 'UPG_1', lat: C.lat, lng: C.lng, accuracy: 11
  }, lateMs + 5000);
  assert.strictEqual(upgRes.ok, true);
  assert.strictEqual(upgRes.receipt.status, 'P');
  assert.strictEqual(e.sheet('Attendance_Log').v.filter(r => r[4] === 'S005').length, 1, 'L->P upgrade must update existing row in place');
});

check('FP-10: Indoor Wi-Fi AP coords (acc=100m), uniform iPhone Safari FP, and soft GPS wording produce 0 false accusations', () => {
  const e = makeEnv();
  e.onboardAll();
  const t0 = e.getNow();
  e.startSes('C1', { lat: C.lat, lng: C.lng, gpsAccuracy: 15 });

  // 1) 3 honest classmates indoors sharing the classroom Wi-Fi AP coordinates (acc=100m) -> ZERO DUPLICATE_COORDS flags
  const wifiAp = off(15, 0);
  for (let i = 1; i <= 3; i++) {
    const res = e.ctx.handleStudentCheckIn(e.ss, {
      studentId: 'S00' + i, classId: 'C1', credential: cred('S00' + i),
      deviceFp: 'FP_ANDROID_' + i, requestId: 'WIFI_' + i,
      lat: wifiAp.lat, lng: wifiAp.lng, accuracy: 100
    }, t0 + i * 2000);
    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.receipt.source, 'STUDENT_APP', 'Coarse Wi-Fi fix (acc=100m) must not false-flag DUPLICATE_COORDS');
  }
  ['S001', 'S002', 'S003'].forEach(sid => {
    const row = e.sheet('Attendance_Log').v.find(r => r[4] === sid);
    assert.strictEqual(row[9], 'STUDENT_APP', sid + ' must not be retroactively flagged on acc=100m Wi-Fi fix');
  });

  // 2) 2 honest classmates sitting 2m apart both owning iPhones (uniform Safari "|Apple GPU" FP) checking in 3s apart -> ZERO flags
  const iosFp = 'iPhone|390x844|24|3|4||Asia/Ho_Chi_Minh|Apple GPU';
  const rIos1 = e.ctx.handleStudentCheckIn(e.ss, {
    studentId: 'S004', classId: 'C1', credential: cred('S004'), deviceFp: iosFp,
    requestId: 'IOS_1', lat: off(2, 0).lat, lng: off(2, 0).lng, accuracy: 12
  }, t0 + 10000);
  const rIos2 = e.ctx.handleStudentCheckIn(e.ss, {
    studentId: 'S005', classId: 'C1', credential: cred('S005'), deviceFp: iosFp,
    requestId: 'IOS_2', lat: off(4, 0).lat, lng: off(4, 0).lng, accuracy: 14
  }, t0 + 13000);
  assert.strictEqual(rIos1.receipt.source, 'STUDENT_APP');
  assert.strictEqual(rIos2.receipt.source, 'STUDENT_APP', 'Uniform iPhone Safari FP must not false-flag two bound classmates');

  // 3) Soft GPS anomalies use non-accusatory wording, while hard tamper proof keeps "Can thiệp định vị"
  const rSoft = e.ctx.handleStudentCheckIn(e.ss, {
    studentId: 'S006', classId: 'C1', credential: cred('S006'), deviceFp: 'FP_6',
    requestId: 'SOFT_GPS', lat: off(-10, 5).lat, lng: off(-10, 5).lng, accuracy: 15,
    clientMeta: { mockGpsSuspect: true, mockReason: 'STALE_GPS_TIMESTAMP' }
  }, t0 + 20000);
  assert.ok(/^SUSPECT_WITH_DEVTOOLS\|Tín hiệu GPS bất thường/.test(rSoft.receipt.source), 'STALE_GPS_TIMESTAMP uses softened label: ' + rSoft.receipt.source);

  const rHard = e.ctx.handleStudentCheckIn(e.ss, {
    studentId: 'S007', classId: 'C1', credential: cred('S007'), deviceFp: 'FP_7',
    requestId: 'HARD_GPS', lat: off(-15, -5).lat, lng: off(-15, -5).lng, accuracy: 15,
    clientMeta: { mockGpsSuspect: true, mockReason: 'F12_GEO_OVERRIDE' }
  }, t0 + 25000);
  assert.ok(/^SUSPECT_WITH_DEVTOOLS\|Can thiệp định vị \(F12_GEO_OVERRIDE\)/.test(rHard.receipt.source), 'Hard tamper proof keeps Can thiệp định vị: ' + rHard.receipt.source);
});

console.log(`\ntest-p5-redteam summary: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
