/**
 * Phase 5 (R6) Full-Semester Digital Twin Simulation
 * - 6 classes x 60 students x 30 sessions (10,800 student-session matrix + >=10,800 Attendance_Log rows)
 * - Runs REAL Code.gs (code*.text) + Sync.gs (sync.txt) + js/attendance-rules.js in Node vm
 * - Multi-class enrollment & DEV_OK_<sid>_<cid> isolation
 * - Make-up session -> CANCEL_MISTAKEN_SESSION + deleteSelectedClasses / restoreDeletedClassBackup_ (48h TTL)
 * - Two-way XLSX vs Web sync conflicts (_Sync_Base, SYNC_CONFLICT_SHEET_WINS, mergeAttendance) & Web/Sync Undo
 * - 10,800-row O(1)/O(tail) scale benchmarks (incl. 4e1a22e vs HEAD comparison) & Roster_* vs attendance-rules parity
 * - startNewSemesterWizard archival & zero-leftover cleanup verification
 */
const assert = require('assert');
const { execSync } = require('child_process');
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
const backendFile = codeFiles[0];
const backendSrc = fs.readFileSync(path.join(ROOT, backendFile), 'utf8');
const syncSrc = fs.readFileSync(path.join(ROOT, 'sync.txt'), 'utf8');
const rulesSrc = fs.readFileSync(path.join(ROOT, 'js', 'attendance-rules.js'), 'utf8');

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
  if (isNaN(dt.getTime())) throw new Error('Invalid date in fmtDate');
  const zone = tz || TZ;
  const parts = {};
  new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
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
  if (fmt === 'yyyy-MM-dd_HHmm') return `${parts.year}-${parts.month}-${parts.day}_${parts.hour}${parts.minute}`;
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
    this.onWrite = null;
    this.stats = { getRangeCalls: 0, rowsRead: 0, writeOps: 0 };
    this.rl = [];
  }
  getName() { return this.name; }
  isSheetHidden() { return this.hidden; }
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
  getLastColumn() {
    return this.v.reduce((m, r) => Math.max(m, r ? r.length : 0), 0);
  }
  _hasTextFmt(r, c) {
    return this.fmt[r + ',' + c] === '@' || this.colFmt[c] === '@';
  }
  _coerce(r, c, val) {
    if (typeof val !== 'string') return val;
    if (this._hasTextFmt(r, c)) return val;
    if (/^0\d+$/.test(val)) return Number(val);
    return val;
  }
  _get(r, c) {
    const x = (this.v[r - 1] || [])[c - 1];
    return x === undefined ? '' : x;
  }
  _set(r, c, val) {
    while (this.v.length < r) this.v.push([]);
    const row = this.v[r - 1];
    while (row.length < c - 1) row.push('');
    row[c - 1] = this._coerce(r, c, val);
  }
  _touch() {
    this.stats.writeOps++;
    if (this.onWrite) this.onWrite();
  }
  appendRow(r) {
    const rowIdx = this.getLastRow() + 1;
    (r || []).forEach((val, idx) => this._set(rowIdx, idx + 1, val));
    this._touch();
  }
  deleteRow(r) {
    if (r >= 1 && r <= this.v.length) this.v.splice(r - 1, 1);
    this._touch();
  }
  insertColumnBefore() {}
  insertColumnAfter() {}
  clearContents() {
    this.v.length = 0;
    this.bg = {};
    this.fg = {};
    this._touch();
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
        setValue(val) { if (mCell) sh._set(Number(mCell[2]), colNum(mCell[1]), val); sh._touch(); return rgA1; },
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
      getValues() {
        sh.stats.getRangeCalls++;
        sh.stats.rowsRead += nr;
        return grid((a, b) => sh._get(a, b));
      },
      getDisplayValues() {
        return grid((a, b) => {
          const val = sh._get(a, b);
          return val === undefined || val === null ? '' : String(val);
        });
      },
      getValue() { sh.stats.getRangeCalls++; sh.stats.rowsRead += 1; return sh._get(r, c); },
      getBackgrounds() { return grid((a, b) => sh.bg[a + ',' + b] || '#ffffff'); },
      getFontColors() { return grid((a, b) => sh.fg[a + ',' + b] || '#000000'); },
      setValues(vals) {
        (vals || []).forEach((line, i) => (line || []).forEach((x, j) => sh._set(r + i, c + j, x)));
        sh._touch();
        return rg;
      },
      setValue(x) {
        for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) sh._set(r + i, c + j, x);
        sh._touch();
        return rg;
      },
      setNumberFormat(f) {
        for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) {
          sh.fmt[(r + i) + ',' + (c + j)] = f;
          if (r <= 2 && nr >= 2) sh.colFmt[c + j] = sh.colFmt[c + j] || f;
        }
        return rg;
      },
      setBackground(x) {
        for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) sh.bg[(r + i) + ',' + (c + j)] = x || '#ffffff';
        sh._touch();
        return rg;
      },
      setBackgrounds(arr) {
        (arr || []).forEach((line, i) => (line || []).forEach((x, j) => { sh.bg[(r + i) + ',' + (c + j)] = x || '#ffffff'; }));
        sh._touch();
        return rg;
      },
      setFontColor(x) {
        for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) sh.fg[(r + i) + ',' + (c + j)] = x || '#000000';
        return rg;
      },
      setFontWeight() { return rg; },
      setHorizontalAlignment() { return rg; },
      clearContent() {
        for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) sh._set(r + i, c + j, '');
        sh._touch();
        return rg;
      },
      clearFormat() {
        for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) {
          delete sh.fmt[(r + i) + ',' + (c + j)];
          delete sh.bg[(r + i) + ',' + (c + j)];
        }
        return rg;
      }
    };
    return rg;
  }
  getRangeList(a1s) {
    const sh = this;
    const cells = a1s.map(a => {
      const m = a.match(/^([A-Z]+)(\d+)$/);
      let col = 0;
      for (const ch of m[1]) col = col * 26 + (ch.charCodeAt(0) - 64);
      return [Number(m[2]), col];
    });
    const rl = {
      setValue(x) { cells.forEach(([a, b]) => sh._set(a, b, x)); sh.rl.push({ op: 'v', a1s, x }); sh._touch(); return rl; },
      setBackground(x) { cells.forEach(([a, b]) => { sh.bg[a + ',' + b] = x || '#ffffff'; }); sh.rl.push({ op: 'bg', a1s, x }); sh._touch(); return rl; },
      setHorizontalAlignment() { return rl; }
    };
    return rl;
  }
}

const CENTER = { lat: 10.8, lng: 106.6 };
const off = (n, e, base) => {
  const b = base || CENTER;
  return { lat: b.lat + n / 111320, lng: b.lng + e / (111320 * Math.cos(b.lat * Math.PI / 180)) };
};
const CAMPUS2 = off(2500, 1500);

function makeSs(id, name, sheetsArr) {
  const ss = {
    sheets: sheetsArr.slice(),
    getId: () => id,
    getName: () => name,
    getSpreadsheetTimeZone: () => TZ,
    getSheets: () => ss.sheets.slice(),
    getSheetByName: n => ss.sheets.find(s => s.name === n) || null,
    insertSheet: n => {
      const s = new FakeSheet(n, []);
      ss.sheets.push(s);
      return s;
    },
    deleteSheet: sh => {
      const idx = ss.sheets.indexOf(sh);
      if (idx >= 0) ss.sheets.splice(idx, 1);
    }
  };
  return ss;
}

// ============================================================================
// BUILD 6-CLASS x 60-STUDENT DIGITAL TWIN WORLD
// ============================================================================
const CLASS_IDS = ['C1', 'C2', 'C3', 'C4', 'C5', 'C6'];
const SHARED_STUDENTS = [
  { id: '0012345', name: 'Nguyen Van An', classes: ['C1', 'C2', 'C3'] },
  { id: '02200103', name: 'Tran Thi Binh', classes: ['C1', 'C4'] },
  { id: 'B21DCCN123', name: 'Le Quoc Cuong', classes: ['C2', 'C5', 'C6'] }
];

const ROSTERS = {};
const ALL_STUDENTS = {};
CLASS_IDS.forEach((cid, ci) => {
  ROSTERS[cid] = [];
  SHARED_STUDENTS.forEach(s => {
    if (s.classes.indexOf(cid) !== -1) {
      ROSTERS[cid].push({ id: s.id, name: s.name });
      ALL_STUDENTS[s.id] = s.name;
    }
  });
  let seq = 1;
  while (ROSTERS[cid].length < 60) {
    const id = `2026${ci + 1}${String(seq).padStart(3, '0')}`;
    const name = `Student ${cid}_${String(seq).padStart(2, '0')}`;
    ROSTERS[cid].push({ id, name });
    ALL_STUDENTS[id] = name;
    seq++;
  }
  assert.strictEqual(ROSTERS[cid].length, 60);
});

// 30 semester days (Sept 1 - Sept 30, 2026); days 4, 9, 14, 19, 24, 29 (0-based 3,8,13,18,23,28) open Round 2 PIN_10S
const SEM_DAYS = Array.from({ length: 30 }, (_, d) => `2026-09-${String(d + 1).padStart(2, '0')}`);
const R2_DAY_SET = new Set([3, 8, 13, 18, 23, 28]);
const TARGET_DATE_HEADERS = SEM_DAYS.map(dk => `${dk.slice(8, 10)}/${dk.slice(5, 7)}`);

function buildWorld(opts) {
  opts = opts || {};
  let curNow = opts.nowMs || Date.parse('2026-09-01T07:30:00+07:00');
  const props = Object.assign({
    TEACHER_MASTER_KEY: 'MASTER_TWIN_999',
    INSTALLATION_ID: 'INST_TWIN_01',
    TEMP_PC_CODE: '123456',
    TEMP_PC_EXPIRES: String(curNow + 7200e3),
    QR_TIMEZONE: TZ,
    QR_SECRET_X: 'SEC_X'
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
  const lockApi = { getScriptLock: () => ({ tryLock: () => true, waitLock: () => {}, releaseLock: () => {}, hasLock: () => false }) };

  const dashSheet = new FakeSheet('Setup_&_Dashboard', [['Key', 'Val'], ['Lecturer', 'Prof. Twin'], ['C3', '']]);
  dashSheet.getRange = function(r) {
    if (r === 'B2') return { getValue: () => 'Prof. Twin', setValue: () => {} };
    if (r === 'C9') return { clearContent: () => {}, getValue: () => '', setValue: () => {} };
    return FakeSheet.prototype.getRange.apply(dashSheet, arguments);
  };

  const cfgRows = [['Class_ID', 'Class_Name', 'Active_QR_Secret', 'Room_Lat', 'Room_Lng', 'Radius_Meters', 'Present_Mins', 'Late_Mins', 'Registration_Open']];
  CLASS_IDS.forEach((cid, idx) => {
    cfgRows.push([cid, `Software Eng ${cid} (Tiết 1-3 Thứ ${idx + 2})`, `QR_${cid}_SEC`, CENTER.lat, CENTER.lng, 100, 3, 15, 'YES']);
  });

  const devTab = new FakeSheet('Device_Registry', [['Student_ID', 'Canonical_Name', 'Credential_Verifier', 'Registered_At', 'Status', 'Reset_Count', 'Last_Reset_At']]);
  devTab.colFmt[1] = '@';
  const attTab = new FakeSheet('Attendance_Log', [['Attendance_ID', 'Request_ID', 'Session_ID', 'Class_ID', 'Student_ID', 'Status', 'Recorded_At', 'Distance_m', 'Accuracy_m', 'Source']]);
  attTab.colFmt[5] = '@';

  const masterSheets = [
    dashSheet,
    new FakeSheet('Classes_Config', cfgRows),
    devTab,
    new FakeSheet('Sessions_Log', [['Session_ID', 'Class_ID', 'Session_Label', 'Opened_At', 'Present_Until', 'Closes_At', 'Closed_Manually_At', 'Room_Lat', 'Room_Lng', 'Radius_m', 'QR_Mode']]),
    attTab,
    new FakeSheet('Audit_Log', [['Timestamp', 'Actor', 'Action', 'Target', 'Details']]),
    new FakeSheet('Pin_Check_Log', [['Timestamp', 'Session_ID', 'Class_ID', 'Student_ID', 'Submitted_PIN', 'Server_Bucket', 'Student_Bucket', 'Offset_Into_Bucket_ms', 'Delta_Ms', 'PIN_Grace_Ms', 'Result']])
  ];

  // Create class roster tabs with text format on Student_ID column
  CLASS_IDS.forEach(cid => {
    const sh = new FakeSheet(cid, [['No.', 'Student_ID', 'Full_Name', 'Total_Present', 'Total_Late']]);
    sh.colFmt[2] = '@';
    ROSTERS[cid].forEach((s, idx) => {
      sh.v.push([idx + 1, s.id, s.name, 0, 0]);
    });
    masterSheets.push(sh);
  });

  const masterSs = makeSs('MASTER_TWIN', 'CCS_Master_Twin', masterSheets);

  // Target Drive Spreadsheets for Two-Way Sync (one per class)
  const targetFiles = {};
  CLASS_IDS.forEach(cid => {
    const tRows = [
      [`Class ${cid}`],
      ['STT', 'MSSV', 'Họ và tên'].concat(TARGET_DATE_HEADERS)
    ];
    ROSTERS[cid].forEach((s, idx) => {
      tRows.push([idx + 1, s.id, s.name].concat(TARGET_DATE_HEADERS.map(() => '')));
    });
    const tSh = new FakeSheet(cid, tRows);
    tSh.colFmt[2] = '@';
    const fileInfo = { fileId: 'FILE_' + cid, fileName: `Target_${cid}`, isGoogleSheet: true, modifiedMs: 10000, ss: makeSs('FILE_' + cid, `Target_${cid}`, [tSh]), sheet: tSh };
    tSh.onWrite = () => { fileInfo.modifiedMs += 1000; };
    targetFiles[cid] = fileInfo;
  });

  const log = { alerts: [], copies: [] };
  const ui = {
    ButtonSet: { YES_NO: 'YN', OK: 'OK', YES_NO_CANCEL: 'YNC' },
    Button: { YES: 'YES', NO: 'NO', CANCEL: 'CANCEL' },
    alert: (t, m) => { log.alerts.push([t, m]); return opts.uiAnswer || 'YES'; }
  };

  const ctx = vm.createContext({
    console, Math, Number, String, JSON, Array, Object, Boolean, Date, Set, Map, Error, RegExp, isFinite, parseInt, parseFloat,
    CacheService: { getScriptCache: () => cacheApi },
    PropertiesService: { getScriptProperties: () => propsApi },
    LockService: lockApi,
    SpreadsheetApp: {
      flush: () => {},
      getActiveSpreadsheet: () => masterSs,
      getUi: () => ui,
      openById: fid => {
        const hit = Object.values(targetFiles).find(f => f.fileId === fid);
        if (!hit) throw new Error('Target file not found: ' + fid);
        return hit.ss;
      }
    },
    DriveApp: {
      getFileById: fid => {
        if (fid === 'MASTER_TWIN') {
          return {
            makeCopy: name => {
              if (opts.backupFails) throw new Error('Drive quota');
              log.copies.push(name);
              return { getId: () => 'BACKUP_ARCHIVE_01' };
            }
          };
        }
        const hit = Object.values(targetFiles).find(f => f.fileId === fid);
        return { getLastUpdated: () => ({ getTime: () => (hit ? hit.modifiedMs : 0) }) };
      }
    },
    Utilities: {
      formatDate: fmtDate,
      computeDigest: (_alg, str) => {
        const buf = crypto.createHash('sha256').update(String(str)).digest();
        return Array.from(buf, b => (b > 127 ? b - 256 : b));
      },
      DigestAlgorithm: { SHA_256: 'SHA_256' },
      Charset: { UTF_8: 'UTF_8' },
      getUuid: () => 'uuid-' + Math.random().toString(36).slice(2, 10),
      sleep: () => {}
    },
    Session: { getScriptTimeZone: () => TZ },
    CalendarApp: { getDefaultCalendar: () => ({ getEventsForDay: () => [] }) },
    Logger: { log: () => {} }
  });

  ctx.__getNow = () => curNow;
  ctx.__sha = s => crypto.createHash('sha256').update(String(s)).digest('hex');
  ctx.__targetFiles = targetFiles;

  if (!opts.customBackendSrc) {
    vm.runInContext(backendSrc, ctx);
    if (opts.withSync !== false) vm.runInContext(syncSrc, ctx);
  } else {
    vm.runInContext(opts.customBackendSrc, ctx);
  }

  vm.runInContext(`
    Date = class extends Date {
      constructor(...a) { super(...(a.length ? a : [__getNow()])); }
      static now() { return __getNow(); }
    };
    jsonResponse = o => o;
    sha256Hex = s => __sha(s);
    getTodayCalendarEventsCached = () => [];
    if (typeof resolveClassTargetFile_ === 'function') {
      resolveClassTargetFile_ = (ss, cid) => {
        const f = __targetFiles[cid];
        return f ? { fileId: f.fileId, fileName: f.fileName, isGoogleSheet: true, folderPath: '', lastUpdatedMs: f.modifiedMs } : null;
      };
    }
  `, ctx);

  return {
    ctx, ss: masterSs, props, cacheStore, targetFiles, log,
    setNow: ms => { curNow = ms; },
    getNow: () => curNow,
    sheet: n => masterSs.getSheetByName(n)
  };
}

// Load real js/attendance-rules.js in isolated vm context for independent frontend rule parity
const rulesCtx = vm.createContext({ console, Math, Number, String, JSON, Array, Object, Boolean });
vm.runInContext(rulesSrc + ';this.__rules = { evaluateAttendanceRules, normalizeAttendanceRules };', rulesCtx);

const credFor = sid => `CRED_${sid}_9876543210ABCDEF`;

console.log('=== Phase 5 Digital Twin Simulation (6 classes x 60 students x 30 sessions = 10,800) ===');

const w = buildWorld();

// ---------------------------------------------------------------------------
// PHASE A: Multi-Class Onboarding, PING Privacy Gate & DEV_OK_ Per-Class Isolation
// ---------------------------------------------------------------------------
console.log('--- Phase A: Multi-class enrollment, PING & DEV_OK_ isolation ---');
check('DT-01: Multi-class onboarding + handlePing auth gating & enrolledClassIds accuracy', () => {
  // Configure per-class attendance rules via real handleTeacherSetRules
  assert.strictEqual(w.ctx.handleTeacherSetRules(w.ss, {
    classId: 'C4',
    rules: {
      presetId: 'pct20', baseScore: 10, deductA: 1, deductL: 0.5, deductE: 0.5, eToAbsence: 0.5,
      banMode: 'ABSENCES', banAbsences: 20, banAbsUnit: 'PERCENT', totalSessions: 30,
      banScoreBelow: 0, warnAbsMargin: 0.5, warnScoreMargin: 1
    }
  }).ok, true);
  assert.strictEqual(w.ctx.handleTeacherSetRules(w.ss, {
    classId: 'C6',
    rules: {
      presetId: 'no_ban', baseScore: 10, deductA: 1, deductL: 0.5, deductE: 0.5, eToAbsence: 0.5,
      banMode: 'OFF', banAbsences: 6, banAbsUnit: 'COUNT', totalSessions: 30,
      banScoreBelow: 0, warnAbsMargin: 0.5, warnScoreMargin: 1
    }
  }).ok, true);

  // Onboard ALL unique students across the 6 classes
  Object.keys(ALL_STUDENTS).forEach(sid => {
    const res = w.ctx.handleStudentOnboard(w.ss, { studentId: sid, credential: credFor(sid) });
    assert.strictEqual(res.ok, true, 'Onboard failed for ' + sid + ': ' + JSON.stringify(res));
  });

  // Shared student 0012345 (enrolled in C1, C2, C3)
  const unauthPing = w.ctx.handlePing(w.ss, { studentId: '0012345' });
  assert.strictEqual(unauthPing.studentAuth, false);
  assert.strictEqual(unauthPing.enrolledClassIds, undefined);
  assert.strictEqual(unauthPing.studentStats, undefined);

  const authPing = w.ctx.handlePing(w.ss, { studentId: '0012345', credential: credFor('0012345') });
  assert.strictEqual(authPing.studentAuth, true);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(authPing.enrolledClassIds)), ['C1', 'C2', 'C3']);
  assert.deepStrictEqual(Object.keys(authPing.studentStats).sort(), ['C1', 'C2', 'C3']);
});

check('DT-02: DEV_OK_<sid>_<cid> per-class isolation across C1, C2, C3', () => {
  const t0 = Date.parse('2026-09-01T08:00:00+07:00');
  w.setNow(t0);
  // Open Day 1 sessions for all 6 classes
  CLASS_IDS.forEach((cid, idx) => {
    const st = w.ctx.handleTeacherStartSession(w.ss, {
      classId: cid, requestId: `START_D1_${cid}`, usePhoneGps: true, lat: CENTER.lat, lng: CENTER.lng, gpsAccuracy: 15
    });
    assert.strictEqual(st.ok, true, 'Start D1 failed for ' + cid);
  });

  // Shared student 0012345 checks into C1 and C2 (NOT C3)
  const pt1 = off(4, 2);
  const pt2 = off(6, -3);
  const r1 = w.ctx.handleStudentCheckIn(w.ss, {
    studentId: '0012345', classId: 'C1', credential: credFor('0012345'),
    deviceFp: 'FP_0012345', requestId: 'REQ_D1_C1_0012345', lat: pt1.lat, lng: pt1.lng, accuracy: 12
  }, t0 + 1000);
  const r2 = w.ctx.handleStudentCheckIn(w.ss, {
    studentId: '0012345', classId: 'C2', credential: credFor('0012345'),
    deviceFp: 'FP_0012345', requestId: 'REQ_D1_C2_0012345', lat: pt2.lat, lng: pt2.lng, accuracy: 12
  }, t0 + 2000);
  assert.strictEqual(r1.ok, true);
  assert.strictEqual(r2.ok, true);
  assert.strictEqual(w.cacheStore['DEV_OK_0012345_C1'], '2026-09-01');
  assert.strictEqual(w.cacheStore['DEV_OK_0012345_C2'], '2026-09-01');
  assert.strictEqual(w.cacheStore['DEV_OK_0012345_C3'], undefined);

  // Attempting new device on C3 must allow pending bind (OLD_DEVICE_USED must NOT leak from C1/C2!)
  const newCred = 'NEW_CRED_0012345_TEMP_123456';
  const pt3 = off(-5, 5);
  const mmC3 = w.ctx.handleStudentCheckIn(w.ss, {
    studentId: '0012345', classId: 'C3', credential: newCred,
    deviceFp: 'FP_NEW_0012345', requestId: 'REQ_D1_C3_NEW', lat: pt3.lat, lng: pt3.lng, accuracy: 12,
    ua: 'Mozilla/5.0 Safari/604.1'
  }, t0 + 3000);
  assert.strictEqual(mmC3.code, 'ERR_CREDENTIAL_MISMATCH');
  assert.strictEqual(mmC3.pending, true);
  const resetC3 = w.ctx.resetStudentCredentialInternal('0012345', 'TEACHER_APP', { bindPending: true });
  assert.strictEqual(resetC3.boundPending, true, 'C3 reset should bind pending because DEV_OK_ is per-class');

  // Rebind back to original credential cleanly for rest of semester
  w.ctx.resetStudentCredentialInternal('0012345', 'TEACHER_APP', {});
  const rebindC3 = w.ctx.handleStudentCheckIn(w.ss, {
    studentId: '0012345', classId: 'C3', credential: credFor('0012345'),
    deviceFp: 'FP_0012345', requestId: 'REQ_D1_C3_ORIG', lat: pt3.lat, lng: pt3.lng, accuracy: 12
  }, t0 + 4000);
  assert.strictEqual(rebindC3.ok, true);
});

// ---------------------------------------------------------------------------
// PHASE B: 30-Session Full Semester Rollout (6 x 60 x 30 = 10,800 Outcomes)
// ---------------------------------------------------------------------------
console.log('--- Phase B: 30-session semester rollout (10,800 matrix + Round 2 PIN_10S) ---');

// Deterministic attendance pattern per student index (0..59) across 30 days (0..29)
// Ensures realistic mix of OK, WARN (5.5 / 6.0), BAN (absences > 6 and score < 0) across classes
function plannedOutcome(stuIdx, dayIdx) {
  if (stuIdx < 35) {
    // High-attendance students (OK): occasional late (stuIdx=0, dayIdx=0 is 'P' matching DT-02)
    const p1 = (stuIdx + dayIdx + 1) % 17 === 0 ? 'L' : 'P';
    return { p1, p2: R2_DAY_SET.has(dayIdx) ? 'P' : null };
  }
  if (stuIdx < 45) {
    // 2-3 absences, a few late/excused (OK)
    if (dayIdx === 2 || dayIdx === 11) return { p1: '-', p2: R2_DAY_SET.has(dayIdx) ? '-' : null };
    if (dayIdx === 6) return { p1: 'E', p2: R2_DAY_SET.has(dayIdx) ? 'E' : null };
    const p1 = (stuIdx + dayIdx) % 7 === 0 ? 'L' : 'P';
    return { p1, p2: R2_DAY_SET.has(dayIdx) ? 'P' : null };
  }
  if (stuIdx < 52) {
    // WARN boundary: 5 absences + 1 excused (equiv = 5.5) or 6 absences (equiv = 6.0)
    const absentDays = stuIdx % 2 === 0 ? [1, 4, 7, 10, 14, 19] : [1, 4, 7, 10, 14];
    if (absentDays.indexOf(dayIdx) !== -1) return { p1: '-', p2: R2_DAY_SET.has(dayIdx) ? '-' : null };
    if (stuIdx % 2 === 1 && dayIdx === 16) return { p1: 'E', p2: R2_DAY_SET.has(dayIdx) ? 'E' : null };
    return { p1: 'P', p2: R2_DAY_SET.has(dayIdx) ? 'P' : null };
  }
  if (stuIdx < 57) {
    // BAN by absences: 8 absences (equiv = 8.0 > 6.0)
    const absentDays = [0, 2, 5, 7, 11, 15, 20, 25];
    if (absentDays.indexOf(dayIdx) !== -1) return { p1: '-', p2: R2_DAY_SET.has(dayIdx) ? '-' : null };
    return { p1: 'P', p2: R2_DAY_SET.has(dayIdx) ? 'P' : null };
  }
  // stuIdx 57..59: BAN by score (<0) in BOTH/SCORE classes, OK in ABSENCES-only C4 (6 absences <= 6, 11 Lates -> score = 10 - 6 - 5.5 = -1.5 < 0)
  const absentDays = [1, 5, 10, 15, 20, 25];
  if (absentDays.indexOf(dayIdx) !== -1) return { p1: '-', p2: R2_DAY_SET.has(dayIdx) ? '-' : null };
  if (dayIdx >= 2 && dayIdx <= 14) return { p1: 'L', p2: R2_DAY_SET.has(dayIdx) ? 'P' : null };
  return { p1: 'P', p2: R2_DAY_SET.has(dayIdx) ? 'P' : null };
}

function oracleMerge(p1, p2, p2Opened) {
  if (!p2Opened) return p1;
  if (p1 === 'E' || p2 === 'E') return 'E';
  if (p2 !== 'P' && p2 !== 'L') return '-';
  return p1 === 'P' ? 'P' : 'L';
}

// Track independent full-semester oracle
const ORACLE = {};
CLASS_IDS.forEach(cid => {
  ORACLE[cid] = {};
  ROSTERS[cid].forEach(s => { ORACLE[cid][s.id] = { P: 0, L: 0, E: 0, A: 0 }; });
});

let realCheckInCalls = 0;
const simT0 = Date.now();

check('DT-03: Simulate all 30 sessions across C1..C6 (real check-ins on early + final 10,800-row sessions)', () => {
  const sesSheet = w.sheet('Sessions_Log');
  const attSheet = w.sheet('Attendance_Log');

  for (let d = 0; d < 30; d++) {
    const dayIso = SEM_DAYS[d];
    const openMs = Date.parse(`${dayIso}T08:00:00+07:00`);
    const pUntilMs = openMs + 3 * 60 * 1000;
    const closeMs = openMs + 18 * 60 * 1000;
    const r2OpenMs = openMs + 25 * 60 * 1000;
    const r2CloseMs = r2OpenMs + 5 * 60 * 1000;
    const isR2 = R2_DAY_SET.has(d);
    const useRealApi = (d === 0 || d === 1 || d === 29); // Day 1, 2 (early) + Day 30 (at ~10,800 rows!)

    CLASS_IDS.forEach((cid, ci) => {
      const ptSes = d < 15 ? CENTER : CAMPUS2;
      if (useRealApi) {
        if (d > 0) {
          w.setNow(openMs);
          const st = w.ctx.handleTeacherStartSession(w.ss, {
            classId: cid, requestId: `START_${cid}_${d}`, usePhoneGps: true,
            lat: ptSes.lat, lng: ptSes.lng, gpsAccuracy: 15
          });
          assert.strictEqual(st.ok, true);
        }
        const sesRows = sesSheet.v;
        let sesId = '';
        for (let r = sesRows.length - 1; r >= 1; r--) {
          if (sesRows[r][1] === cid && !String(sesRows[r][0]).endsWith('_R2')) { sesId = sesRows[r][0]; break; }
        }

        ROSTERS[cid].forEach((stu, stuIdx) => {
          const out = plannedOutcome(stuIdx, d);
          const geo = off(((stuIdx % 10) - 5) * 3, (Math.floor(stuIdx / 10) - 3) * 3, ptSes);
          if (d === 0 && cid <= 'C3' && stu.id === '0012345') {
            // Already checked in during DT-02!
          } else if (out.p1 === 'P' || out.p1 === 'L') {
            const chkMs = out.p1 === 'P' ? openMs + 30000 + stuIdx * 500 : pUntilMs + 60000 + stuIdx * 500;
            w.setNow(chkMs);
            const res = w.ctx.handleStudentCheckIn(w.ss, {
              studentId: stu.id, classId: cid, credential: credFor(stu.id),
              deviceFp: 'FP_' + stu.id, requestId: `REQ_${cid}_${d}_${stu.id}`,
              lat: geo.lat, lng: geo.lng, accuracy: 12.4
            }, chkMs);
            assert.strictEqual(res.ok, true, `Check-in failed d=${d} ${cid} ${stu.id}: ${JSON.stringify(res)}`);
            assert.strictEqual(res.receipt.status, out.p1);
            realCheckInCalls++;
          } else if (out.p1 === 'E') {
            w.setNow(openMs + 60000);
            const mr = w.ctx.handleTeacherManualMark(w.ss, { classId: cid, studentId: stu.id, status: 'E', requestId: `MAN_${cid}_${d}_${stu.id}` });
            assert.strictEqual(mr.ok, true);
          }
        });

        // Close Round 1 after all students checked in
        w.setNow(closeMs + 1000);
        w.ctx.handleTeacherControlSession(w.ss, { classId: cid, subAction: 'CLOSE_NOW', requestId: `CLOSE_${cid}_${d}` });

        if (isR2) {
          w.setNow(r2OpenMs);
          const r2Res = w.ctx.handleTeacherControlSession(w.ss, {
            classId: cid, subAction: 'OPEN_ROUND_2', qrMode: 'PIN_10S', durationMinutes: 5, requestId: `OPEN_R2_${cid}_${d}`
          });
          assert.strictEqual(r2Res.ok, true);
          const pinSeed = r2Res.activeSession.pin10sSeed;
          const bucket = Math.floor((r2OpenMs + 15000) / 10000);
          const pin = w.ctx.computePin4FromSeed(pinSeed, bucket);

          ROSTERS[cid].forEach((stu, stuIdx) => {
            const out = plannedOutcome(stuIdx, d);
            const geo = off(((stuIdx % 10) - 5) * 3, (Math.floor(stuIdx / 10) - 3) * 3, ptSes);
            if (out.p2 === 'P') {
              const chkMs = r2OpenMs + 15000 + (stuIdx % 5) * 200;
              w.setNow(chkMs);
              const res = w.ctx.handleStudentCheckIn(w.ss, {
                studentId: stu.id, classId: cid, credential: credFor(stu.id),
                deviceFp: 'FP_' + stu.id, requestId: `REQ_R2_${cid}_${d}_${stu.id}`,
                qrPayload: 'PIN10:' + pin, lat: geo.lat, lng: geo.lng, accuracy: 12.4
              }, chkMs);
              assert.strictEqual(res.ok, true, `R2 PIN check-in failed d=${d} ${cid} ${stu.id}: ${JSON.stringify(res)}`);
              realCheckInCalls++;
            } else if (out.p2 === 'E') {
              w.ctx.handleTeacherManualMark(w.ss, { classId: cid, studentId: stu.id, status: 'E', targetRound: 'P2', requestId: `MAN_R2_${cid}_${d}_${stu.id}` });
            }
          });
          w.setNow(r2CloseMs + 1000);
          w.ctx.handleTeacherControlSession(w.ss, { classId: cid, subAction: 'CLOSE_NOW', requestId: `CLOSE_R2_${cid}_${d}` });
        }
      } else {
        // Populate days 3..29 in Sessions_Log + Attendance_Log directly so full 10,800+ dataset runs quickly
        const sesId = `SES_${cid}_${dayIso.replace(/-/g, '')}_080000`;
        const lbl = fmtDate(new Date(openMs), TZ, 'ddMMM_HHmm');
        sesSheet.v.push([sesId, cid, lbl, fmtDate(openMs, TZ, "yyyy-MM-dd'T'HH:mm:ssXXX"), fmtDate(pUntilMs, TZ, "yyyy-MM-dd'T'HH:mm:ssXXX"), fmtDate(closeMs, TZ, "yyyy-MM-dd'T'HH:mm:ssXXX"), fmtDate(closeMs, TZ, "yyyy-MM-dd'T'HH:mm:ssXXX"), ptSes.lat, ptSes.lng, 100, 'STATIC']);
        let r2Id = '';
        if (isR2) {
          r2Id = sesId + '_R2';
          sesSheet.v.push([r2Id, cid, lbl + '_P2', fmtDate(r2OpenMs, TZ, "yyyy-MM-dd'T'HH:mm:ssXXX"), fmtDate(r2CloseMs, TZ, "yyyy-MM-dd'T'HH:mm:ssXXX"), fmtDate(r2CloseMs, TZ, "yyyy-MM-dd'T'HH:mm:ssXXX"), fmtDate(r2CloseMs, TZ, "yyyy-MM-dd'T'HH:mm:ssXXX"), ptSes.lat, ptSes.lng, 100, 'PIN_10S']);
        }
        ROSTERS[cid].forEach((stu, stuIdx) => {
          const out = plannedOutcome(stuIdx, d);
          if (out.p1 !== '-') {
            const ts = out.p1 === 'P' ? openMs + 30000 : pUntilMs + 60000;
            attSheet.v.push([`ATT_${cid}_${d}_${stuIdx}`, `REQ_${cid}_${d}_${stuIdx}`, sesId, cid, stu.id, out.p1, fmtDate(ts, TZ, "yyyy-MM-dd'T'HH:mm:ssXXX"), 11, 12, out.p1 === 'E' ? 'TEACHER_MANUAL' : 'STUDENT_APP']);
          }
          if (isR2 && out.p2 && out.p2 !== '-') {
            attSheet.v.push([`ATT_R2_${cid}_${d}_${stuIdx}`, `REQ_R2_${cid}_${d}_${stuIdx}`, r2Id, cid, stu.id, out.p2, fmtDate(r2OpenMs + 15000, TZ, "yyyy-MM-dd'T'HH:mm:ssXXX"), 11, 12, out.p2 === 'E' ? 'TEACHER_MANUAL' : 'STUDENT_APP']);
          }
        });
      }

      // Accumulate independent oracle for this class-day
      ROSTERS[cid].forEach((stu, stuIdx) => {
        const out = plannedOutcome(stuIdx, d);
        const f = oracleMerge(out.p1, out.p2 || '', isR2);
        if (f === 'P') ORACLE[cid][stu.id].P++;
        else if (f === 'L') ORACLE[cid][stu.id].L++;
        else if (f === 'E') ORACLE[cid][stu.id].E++;
        else ORACLE[cid][stu.id].A++;
      });
    });
  }

  // Clear caches and rebuild all 6 Roster_* grids after semester rollout
  w.ctx.invalidateSystemCache();
  CLASS_IDS.forEach(cid => w.ctx.rebuildSingleClassGrid(w.ss, cid));

  const attRowCount = attSheet.v.length - 1;
  assert.ok(attRowCount >= 10800, `Expected >= 10,800 Attendance_Log rows, got ${attRowCount}`);
  console.log(`       (Simulated ${realCheckInCalls} live handleStudentCheckIn calls + ${attRowCount} Attendance_Log rows across 10,800 class-student-session slots in ${Date.now() - simT0} ms)`);
});

check('DT-04: 100% parity across all 360 enrollments: Roster_* totals, getClassAttendanceStatsMap_, oracle & js/attendance-rules.js', () => {
  let banCount = 0;
  let warnCount = 0;
  let okCount = 0;

  CLASS_IDS.forEach(cid => {
    const statsMap = w.ctx.getClassAttendanceStatsMap_(w.ss, cid, true);
    const rules = w.ctx.getClassRules_(cid);
    const rosterSh = w.sheet(cid);
    assert.strictEqual(rosterSh.getLastRow() - 1, 60);
    // 5 base cols + 30 days * 3 cols = 95 columns
    assert.strictEqual(rosterSh.getLastColumn(), 5 + 30 * 3);

    ROSTERS[cid].forEach((stu, idx) => {
      const exp = ORACLE[cid][stu.id];
      const got = statsMap[w.ctx.normalizeId(stu.id)];
      assert.ok(got, `Missing stats for ${cid}/${stu.id}`);
      assert.strictEqual(got.total, 30, `Total days != 30 for ${cid}/${stu.id}`);
      assert.deepStrictEqual({ P: got.P, L: got.L, E: got.E, A: got.A }, exp, `Mismatch for ${cid}/${stu.id}`);

      // Verify Roster_* sheet row Total_Present (col 4) & Total_Late (col 5)
      const row = rosterSh.v[idx + 1];
      assert.strictEqual(String(row[1]), stu.id, `Leading zero/ID lost in ${cid} row ${idx + 2}`);
      assert.strictEqual(row[3], exp.P, `Roster_${cid} Total_Present mismatch for ${stu.id}`);
      assert.strictEqual(row[4], exp.L, `Roster_${cid} Total_Late mismatch for ${stu.id}`);

      // Verify js/attendance-rules.js parity
      const feEval = rulesCtx.__rules.evaluateAttendanceRules(exp.P, exp.L, exp.E, exp.A, false, rules);
      assert.strictEqual(got.equivAbsences, feEval.equivAbsences, `equivAbsences mismatch ${cid}/${stu.id}`);
      assert.strictEqual(got.attendanceScore, feEval.attendanceScore, `score mismatch ${cid}/${stu.id}`);
      assert.strictEqual(got.examStatus, feEval.examStatus, `examStatus mismatch ${cid}/${stu.id}`);

      if (feEval.examStatus === 'BAN') banCount++;
      else if (feEval.examStatus === 'WARN') warnCount++;
      else okCount++;
    });
  });

  // Verify C6 (banMode: 'OFF') has 0 BAN/WARN and C4 (ABSENCES only) spares score-only low scorers
  const c6Stats = w.ctx.getClassAttendanceStatsMap_(w.ss, 'C6', false);
  assert.strictEqual(Object.values(c6Stats).filter(s => s.examStatus !== 'OK').length, 0, 'C6 banMode=OFF must have 0 WARN/BAN');
  const c4Stats = w.ctx.getClassAttendanceStatsMap_(w.ss, 'C4', false);
  assert.strictEqual(c4Stats[w.ctx.normalizeId(ROSTERS.C4[58].id)].examStatus, 'WARN', 'C4 ABSENCES mode ignores score<0 when absences=6');
  const c1Stats = w.ctx.getClassAttendanceStatsMap_(w.ss, 'C1', false);
  assert.strictEqual(c1Stats[w.ctx.normalizeId(ROSTERS.C1[58].id)].examStatus, 'BAN', 'C1 BOTH mode bans score<0');
  assert.ok(banCount > 0 && warnCount > 0 && okCount > 0, `Expected non-zero OK/WARN/BAN counts, got OK=${okCount} WARN=${warnCount} BAN=${banCount}`);
});

// ---------------------------------------------------------------------------
// PHASE C: Make-Up Session -> CANCEL_MISTAKEN_SESSION + Delete/Restore Class Backup
// ---------------------------------------------------------------------------
console.log('--- Phase C: Make-up session cancel + Delete/Restore Class Backup (48h TTL) ---');

check('DT-05: Make-up session on C4 -> check-ins -> CANCEL_MISTAKEN_SESSION full cleanup', () => {
  const makeupDay = '2026-10-03';
  const makeupMs = Date.parse(`${makeupDay}T14:00:00+07:00`);
  w.setNow(makeupMs);
  const MAKEUP_PT = off(500, 500);

  const st = w.ctx.handleTeacherStartSession(w.ss, {
    classId: 'C4', requestId: 'MAKEUP_START_C4', isMakeUpSession: true,
    usePhoneGps: true, lat: MAKEUP_PT.lat, lng: MAKEUP_PT.lng, gpsAccuracy: 15
  });
  assert.strictEqual(st.ok, true);
  const sesId = st.activeSession.sessionId;
  const metaBefore = JSON.parse(w.props.QR_CLASS_SCHEDULE_META_MAP || '{}');
  assert.ok(metaBefore.C4 && metaBefore.C4.makeUpDates.indexOf(makeupDay) !== -1, 'makeUpDates must contain makeupDay');

  // Record 3 clean check-ins (triggers VERIFIED_PLACES_V1_C4 promotion of MAKEUP_PT) and seed a _Sync_Base row for makeupDay
  for (let i = 0; i < 3; i++) {
    const stu = ROSTERS.C4[i];
    const pt = off(3 + i * 2, 2 + i, MAKEUP_PT);
    const r = w.ctx.handleStudentCheckIn(w.ss, {
      studentId: stu.id, classId: 'C4', credential: credFor(stu.id),
      deviceFp: 'FP_' + stu.id, requestId: `MK_REQ_${i}`, lat: pt.lat, lng: pt.lng, accuracy: 10
    }, makeupMs + 5000 + i * 1000);
    assert.strictEqual(r.ok, true);
  }
  const placesBeforeCancel = JSON.parse(w.props.VERIFIED_PLACES_V1_C4 || '[]');
  assert.ok(placesBeforeCancel.some(p => Math.abs(p.lat - MAKEUP_PT.lat) < 0.001), 'MAKEUP_PT promoted before cancel');
  w.ctx.writeSyncBaseBatch_(w.ss, [{ classId: 'C4', dayKey: makeupDay, fileId: 'FILE_C4', base: { [ROSTERS.C4[0].id]: 'P' }, sheetModifiedMs: 10000, styleHash: 'S1', paused: 0 }], []);
  assert.ok(w.ctx.readSyncBaseAll_(w.ss).map['C4|' + makeupDay]);

  const cancelRes = w.ctx.handleTeacherControlSession(w.ss, {
    classId: 'C4', subAction: 'CANCEL_MISTAKEN_SESSION', requestId: 'MK_CANCEL_C4'
  });
  assert.strictEqual(cancelRes.ok, true);

  assert.strictEqual(w.sheet('Sessions_Log').v.some(r => r[0] === sesId), false, 'Mistaken session row must be deleted');
  assert.strictEqual(w.sheet('Attendance_Log').v.some(r => r[2] === sesId), false, 'Mistaken attendance rows must be deleted');
  const placesAfterCancel = JSON.parse(w.props.VERIFIED_PLACES_V1_C4 || '[]');
  assert.strictEqual(placesAfterCancel.some(p => Math.abs(p.lat - MAKEUP_PT.lat) < 0.001), false, 'Cancelled MAKEUP_PT must NOT remain in VERIFIED_PLACES_V1_C4');
  const metaAfter = JSON.parse(w.props.QR_CLASS_SCHEDULE_META_MAP || '{}');
  assert.strictEqual((metaAfter.C4 && metaAfter.C4.makeUpDates || []).indexOf(makeupDay), -1, 'makeUpDates must remove cancelled date');
  assert.strictEqual(w.ctx.readSyncBaseAll_(w.ss).map['C4|' + makeupDay], undefined, '_Sync_Base row for cancelled makeup day must be removed');
  assert.strictEqual(w.sheet('C4').getLastColumn(), 5 + 30 * 3, 'Roster_C4 must still have exact 30 days');
});

check('DT-06: deleteSelectedClasses(C5) preserves shared Device_Registry + restoreDeletedClassBackup_ sets 48h TTL', () => {
  const nowDel = Date.parse('2026-10-04T10:00:00+07:00');
  w.setNow(nowDel);
  // Seed _Sync_Base row for C5 to verify backup + restore
  w.ctx.writeSyncBaseBatch_(w.ss, [{ classId: 'C5', dayKey: '2026-09-01', fileId: 'FILE_C5', base: { [ROSTERS.C5[0].id]: 'P' }, sheetModifiedMs: 10000, styleHash: 'S1', paused: 0 }], []);

  const c5SesBefore = w.sheet('Sessions_Log').v.filter(r => r[1] === 'C5').length;
  const c5AttBefore = w.sheet('Attendance_Log').v.filter(r => r[3] === 'C5').length;
  const devBefore = w.sheet('Device_Registry').v.length;

  const delRes = w.ctx.deleteSelectedClasses(['C5']);
  assert.strictEqual(delRes.cancelled, false);
  assert.strictEqual(w.ss.getSheetByName('C5'), null, 'C5 tab must be deleted');
  assert.strictEqual(w.sheet('Sessions_Log').v.filter(r => r[1] === 'C5').length, 0);
  assert.strictEqual(w.sheet('Attendance_Log').v.filter(r => r[3] === 'C5').length, 0);
  assert.strictEqual(w.ctx.readSyncBaseAll_(w.ss).map['C5|2026-09-01'], undefined);

  // Shared student B21DCCN123 (in C2, C5, C6) MUST remain in Device_Registry!
  const remainingDevs = w.sheet('Device_Registry').v.slice(1).map(r => String(r[0]));
  assert.ok(remainingDevs.indexOf('B21DCCN123') !== -1, 'Shared multi-class student B21DCCN123 device must NOT be deleted');
  assert.ok(w.sheet('Device_Registry').v.length < devBefore, 'C5-only students removed from Device_Registry');

  // Restore via real undoLastAction -> executeClassDeleteUndo_ -> restoreDeletedClassBackup_
  const snap = w.ctx.readDeletedClassBackup_(w.ss);
  assert.ok(snap && snap.classIds[0] === 'C5');
  w.ctx.executeClassDeleteUndo_(w.ss, PropertiesServiceMock(w.props), snap, false);

  assert.ok(w.ss.getSheetByName('C5'), 'C5 tab restored');
  assert.strictEqual(w.sheet('Sessions_Log').v.filter(r => r[1] === 'C5').length, c5SesBefore);
  assert.strictEqual(w.sheet('Attendance_Log').v.filter(r => r[3] === 'C5').length, c5AttBefore);
  assert.ok(w.ctx.readSyncBaseAll_(w.ss).map['C5|2026-09-01'], 'C5 _Sync_Base restored');

  const padObj = JSON.parse(w.props.QR_SES_RESTORE_TAIL_PAD || '{}');
  assert.strictEqual(padObj.pad, c5SesBefore);
  assert.strictEqual(padObj.expiresAtMs, nowDel + 48 * 3600 * 1000);

  // Open a new session on C1 today and verify getTodayClassSessionsBundle_ finds it past restored tail rows
  const todayCheck = Date.parse('2026-10-04T11:00:00+07:00');
  w.setNow(todayCheck);
  // Put C1 session BEFORE restored C5 rows in Sessions_Log to force tail scan across restored pad!
  const c1Ses = w.ctx.handleTeacherStartSession(w.ss, {
    classId: 'C1', requestId: 'START_AFTER_RESTORE', usePhoneGps: true, lat: CENTER.lat, lng: CENTER.lng, gpsAccuracy: 15
  });
  assert.strictEqual(c1Ses.ok, true);
  // Move the just-added C1 row before the restored C5 rows to exercise QR_SES_RESTORE_TAIL_PAD
  const sesRows = w.sheet('Sessions_Log').v;
  const lastC1Row = sesRows.pop();
  const insertAt = Math.max(1, sesRows.length - c5SesBefore);
  sesRows.splice(insertAt, 0, lastC1Row);
  const bundle = w.ctx.getTodayClassSessionsBundle_(w.ss, 'C1', '2026-10-04');
  assert.strictEqual(bundle.p1Session && bundle.p1Session.sessionId, c1Ses.activeSession.sessionId, 'Tail pad must traverse restored C5 rows');

  // Verify 48h TTL expiry cleans up QR_SES_RESTORE_TAIL_PAD
  w.setNow(nowDel + 48 * 3600 * 1000 + 5000);
  w.ctx.getTodayClassSessionsBundle_(w.ss, 'C1', '2026-10-04');
  assert.strictEqual(w.props.QR_SES_RESTORE_TAIL_PAD, undefined, 'Expired QR_SES_RESTORE_TAIL_PAD must auto-delete after 48h');
});

function PropertiesServiceMock(props) {
  return {
    getProperty: k => (k in props ? props[k] : null),
    setProperty: (k, v) => { props[k] = String(v); },
    deleteProperty: k => { delete props[k]; }
  };
}

// ---------------------------------------------------------------------------
// PHASE D: Two-Way XLSX vs Web Sync Conflicts, mergeAttendance & Web/Sync Undo
// ---------------------------------------------------------------------------
console.log('--- Phase D: Two-way sync conflicts, mergeAttendance & Web/Sync Undo ---');

check('DT-07: Two-way sync initial push, conflict (SYNC_CONFLICT_SHEET_WINS), mergeAttendance & Undo', () => {
  // Verify mergeAttendance priority table matches RULES
  assert.strictEqual(w.ctx.mergeAttendance('P', 'P', true), 'P');
  assert.strictEqual(w.ctx.mergeAttendance('L', 'P', true), 'L');
  assert.strictEqual(w.ctx.mergeAttendance('P', '-', true), '-');
  assert.strictEqual(w.ctx.mergeAttendance('E', '-', true), 'E');
  assert.strictEqual(w.ctx.mergeAttendance('L', 'E', true), 'E');
  assert.strictEqual(w.ctx.mergeAttendance('P', '', false), 'P');

  // Close the temporary C1 2026-10-04 session from DT-06 first so sync runs on clean closed days
  w.setNow(Date.parse('2026-10-04T11:30:00+07:00'));
  w.ctx.handleTeacherControlSession(w.ss, { classId: 'C1', subAction: 'CLOSE_NOW', requestId: 'CLOSE_OCT04' });

  // Run initial two-way sync on C1's Day 1 group (2026-09-01)
  w.setNow(Date.parse('2026-09-01T18:00:00+07:00'));
  const groupsC1 = w.ctx.getGroupedSessionsByClassDate_(w.ss).filter(g => g.classId === 'C1' && g.dayKey === '2026-09-01');
  assert.strictEqual(groupsC1.length, 1);
  const envSync = w.ctx.makeSyncEnv_(w.ss, new Date(w.getNow()));
  const firstSync = w.ctx.syncClassDays_(w.ss, envSync, 'C1', 'Class C1', groupsC1, { manual: true });
  assert.strictEqual(firstSync.errors, 0);
  assert.strictEqual(w.sheet('_Sync_Base').hidden, true, '_Sync_Base must be hidden');
  const baseRow = w.ctx.readSyncBaseAll_(w.ss).map['C1|2026-09-01'];
  assert.ok(baseRow && baseRow.base['0012345'] === 'P');

  // Conflict: Web marks 0012345 -> 'E' AND Target Sheet marks 0012345 -> 'L' (yellow background)
  const webMark = w.ctx.handleTeacherManualMark(w.ss, {
    classId: 'C1', studentId: '0012345', status: 'E', targetDayKey: '2026-09-01', requestId: 'CONFLICT_WEB_E'
  });
  assert.strictEqual(webMark.ok, true);
  // Row 3 on Target C1 (row 1 title, row 2 header, row 3 student 0012345), col 4 (01/09)
  const tSh = w.targetFiles.C1.sheet;
  tSh._set(3, 4, 'L');
  tSh.bg['3,4'] = '#ffff00';
  w.targetFiles.C1.modifiedMs += 2000;

  const envSync2 = w.ctx.makeSyncEnv_(w.ss, new Date(w.getNow()));
  const conflictSync = w.ctx.syncClassDays_(w.ss, envSync2, 'C1', 'Class C1', groupsC1, { manual: true });
  assert.strictEqual(conflictSync.errors, 0);
  assert.strictEqual(conflictSync.days[0].conflicts, 1, 'Conflict count must be 1');
  const baseAfterConflict = w.ctx.readSyncBaseAll_(w.ss).map['C1|2026-09-01'];
  assert.strictEqual(baseAfterConflict.base['0012345'], 'L', 'Sheet wins on conflict -> _Sync_Base updated to L');
  const conflictAudits = w.sheet('Audit_Log').v.filter(r => r[2] === 'SYNC_CONFLICT_SHEET_WINS');
  assert.ok(conflictAudits.length >= 1, 'SYNC_CONFLICT_SHEET_WINS must be audited');

  // Web UI Undo (TEACHER_MANUAL_MARK back to P -> updates Attendance_Log, Roster_C1 & stats)
  const webUndo = w.ctx.handleTeacherManualMark(w.ss, {
    classId: 'C1', studentId: '0012345', status: 'P', targetDayKey: '2026-09-01', requestId: 'WEB_UNDO_P'
  });
  assert.strictEqual(webUndo.ok, true);
  const envSync3 = w.ctx.makeSyncEnv_(w.ss, new Date(w.getNow()));
  const pushUndoSync = w.ctx.syncClassDays_(w.ss, envSync3, 'C1', 'Class C1', groupsC1, { manual: true });
  assert.ok(pushUndoSync.undoEntries.length >= 1, 'Web change pushed to Target sheet must produce undoEntry');
  assert.strictEqual(tSh._get(3, 4), '', 'P written back to target sheet (blank)');

  // Sync Undo via executeAttendanceSyncUndo_ -> restores sheet cell & sets SYNC_PAUSE_UNDO = 1
  w.ctx.executeAttendanceSyncUndo_(w.ss, PropertiesServiceMock(w.props), pushUndoSync.undoEntries, false);
  const basePaused = w.ctx.readSyncBaseAll_(w.ss).map['C1|2026-09-01'];
  assert.strictEqual(basePaused.paused, 1, '_Sync_Base paused must be SYNC_PAUSE_UNDO (1)');
  assert.strictEqual(tSh._get(3, 4), 'L', 'Target sheet cell restored to previous value L');
});

// ---------------------------------------------------------------------------
// PHASE E: 10,800-Row Benchmarks (v3.14.4 vs 4e1a22e Baseline)
// ---------------------------------------------------------------------------
console.log('--- Phase E: 10,800-row O(1)/O(tail) scale & latency benchmarks (4e1a22e vs HEAD) ---');

check('DT-08: 10,800-row latency & sheet-read benchmarks (getVerifiedPlaces_, getTodayClassSessionsBundle_, handlePing, handleStudentCheckIn, handleTeacherGetState)', () => {
  // Load 4e1a22e baseline backend into an identical VM harness at 10,800 rows
  const baselineSrc = execSync('git show 4e1a22e:code3.14.0.text', { cwd: ROOT, maxBuffer: 10 * 1024 * 1024 }).toString('utf8');
  const ses10k = [];
  const att10k = [];
  const todayMs = Date.parse('2026-11-26T09:00:00+07:00');
  const baseMs = todayMs - 180 * 86400000;
  for (let i = 0; i < 10790; i++) {
    const t = baseMs + Math.floor(i / 60) * 86400000;
    const cid = 'C' + ((i % 6) + 1);
    const pt = (i % 2 === 0) ? CENTER : CAMPUS2;
    ses10k.push([`SES_10K_${i}`, cid, 'hist', new Date(t), new Date(t + 180e3), new Date(t + 900e3), new Date(t + 900e3), pt.lat, pt.lng, 100, 'STATIC']);
  }
  for (let c = 1; c <= 6; c++) {
    ses10k.push([`SES_TODAY_C${c}`, 'C' + c, '26Nov_0900', new Date(todayMs - 120000), new Date(todayMs + 180000), new Date(todayMs + 900000), '', CENTER.lat, CENTER.lng, 100, 'STATIC']);
  }
  for (let i = 0; i < 10800; i++) {
    const c = (i % 6) + 1;
    const s = Math.floor(i / 60) % 30 + 1;
    const u = i % 60;
    const stu = ROSTERS['C' + c][u];
    att10k.push([`ATT_B_${i}`, `REQ_B_${i}`, `SES_10K_${(c - 1) + (s - 1) * 6}`, 'C' + c, stu.id, 'P', new Date(baseMs + s * 86400000), 10, 10, 'STUDENT_APP']);
  }

  function makeBenchWorld(customSrc) {
    const bw = buildWorld({ nowMs: todayMs, customBackendSrc: customSrc, withSync: false });
    bw.sheet('Sessions_Log').v = [['Session_ID', 'Class_ID', 'Session_Label', 'Opened_At', 'Present_Until', 'Closes_At', 'Closed_Manually_At', 'Room_Lat', 'Room_Lng', 'Radius_m', 'QR_Mode']].concat(ses10k);
    bw.sheet('Attendance_Log').v = [['Attendance_ID', 'Request_ID', 'Session_ID', 'Class_ID', 'Student_ID', 'Status', 'Recorded_At', 'Distance_m', 'Accuracy_m', 'Source']].concat(att10k);
    ROSTERS.C1.forEach(stu => {
      bw.sheet('Device_Registry').v.push([stu.id, stu.name, bw.ctx.sha256Hex(credFor(stu.id)), '2026-09-01T07:00:00+07:00', 'ACTIVE', 0, '']);
    });
    return bw;
  }

  const bwOld = makeBenchWorld(baselineSrc);
  const bwNew = makeBenchWorld(null);

  // Warm lazy backfill on bwNew so VERIFIED_PLACES_V1_C1 exists, then evict CacheService PLACES_C1
  bwNew.ctx.getVerifiedPlaces_(bwNew.ss, 'C1');
  delete bwOld.cacheStore.PLACES_C1;
  delete bwNew.cacheStore.PLACES_C1;

  const resetCounters = bw => {
    ['Sessions_Log', 'Attendance_Log'].forEach(n => {
      bw.sheet(n).stats.getRangeCalls = 0;
      bw.sheet(n).stats.rowsRead = 0;
    });
  };

  // 1. getVerifiedPlaces_ (cache miss at 10,800 Attendance_Log rows)
  resetCounters(bwOld);
  const vpOldT0 = process.hrtime.bigint();
  for (let i = 0; i < 10; i++) { delete bwOld.cacheStore.PLACES_C1; bwOld.ctx.getVerifiedPlaces_(bwOld.ss, 'C1'); }
  const vpOldMs = Number(process.hrtime.bigint() - vpOldT0) / 1e6 / 10;
  const vpOldReads = bwOld.sheet('Attendance_Log').stats.rowsRead / 10 + bwOld.sheet('Sessions_Log').stats.rowsRead / 10;

  resetCounters(bwNew);
  const vpNewT0 = process.hrtime.bigint();
  for (let i = 0; i < 10; i++) { delete bwNew.cacheStore.PLACES_C1; bwNew.ctx.getVerifiedPlaces_(bwNew.ss, 'C1'); }
  const vpNewMs = Number(process.hrtime.bigint() - vpNewT0) / 1e6 / 10;
  const vpNewReads = bwNew.sheet('Attendance_Log').stats.rowsRead / 10 + bwNew.sheet('Sessions_Log').stats.rowsRead / 10;

  // 2. getTodayClassSessionsBundle_ (at 10,796 Sessions_Log rows)
  resetCounters(bwOld);
  const sesOldT0 = process.hrtime.bigint();
  const sesOldOut = bwOld.ctx.getTodayClassSessionsBundle_(bwOld.ss, 'C1', '2026-11-26');
  const sesOldMs = Number(process.hrtime.bigint() - sesOldT0) / 1e6;
  const sesOldReads = bwOld.sheet('Sessions_Log').stats.rowsRead;

  resetCounters(bwNew);
  const sesNewT0 = process.hrtime.bigint();
  const sesNewOut = bwNew.ctx.getTodayClassSessionsBundle_(bwNew.ss, 'C1', '2026-11-26');
  const sesNewMs = Number(process.hrtime.bigint() - sesNewT0) / 1e6;
  const sesNewReads = bwNew.sheet('Sessions_Log').stats.rowsRead;

  assert.strictEqual(sesNewOut.p1Session.sessionId, sesOldOut.p1Session.sessionId);
  assert.strictEqual(vpNewReads, 0, 'HEAD getVerifiedPlaces_ cache miss must read 0 sheet rows');
  assert.ok(sesNewReads <= 100, 'HEAD getTodayClassSessionsBundle_ must read <= 100 rows, got ' + sesNewReads);
  assert.ok(sesOldReads > 10000, '4e1a22e baseline read full 10k+ rows');

  // 3. Measure handlePing (cold & warm), handleStudentCheckIn, handleTeacherGetState at 10,800 rows on HEAD
  const pColdT0 = process.hrtime.bigint();
  const pingOut = bwNew.ctx.handlePing(bwNew.ss, { studentId: '0012345', credential: credFor('0012345') });
  const pingColdMs = Number(process.hrtime.bigint() - pColdT0) / 1e6;
  assert.strictEqual(pingOut.studentAuth, true);

  const pWarmT0 = process.hrtime.bigint();
  const pingWarmOut = bwNew.ctx.handlePing(bwNew.ss, { studentId: '0012345', credential: credFor('0012345') });
  const pingWarmMs = Number(process.hrtime.bigint() - pWarmT0) / 1e6;
  assert.strictEqual(pingWarmOut.studentAuth, true);

  const chkT0 = process.hrtime.bigint();
  const chkOut = bwNew.ctx.handleStudentCheckIn(bwNew.ss, {
    studentId: '0012345', classId: 'C1', credential: credFor('0012345'),
    deviceFp: 'FP_BENCH', requestId: 'REQ_BENCH_10K', lat: CENTER.lat, lng: CENTER.lng, accuracy: 12
  }, todayMs);
  const chkMs = Number(process.hrtime.bigint() - chkT0) / 1e6;
  assert.strictEqual(chkOut.ok, true);

  const stT0 = process.hrtime.bigint();
  const teaOut = bwNew.ctx.handleTeacherGetState(bwNew.ss, { classId: 'C1' });
  const teaMs = Number(process.hrtime.bigint() - stT0) / 1e6;
  assert.strictEqual(teaOut.ok, true);

  console.log('       --- Quantitative 10,800-Row Benchmark ---');
  console.log(`       getVerifiedPlaces_ (cache miss): 4e1a22e=${vpOldMs.toFixed(2)}ms (${vpOldReads} rows) -> ${backendFile}=${vpNewMs.toFixed(2)}ms (${vpNewReads} rows)`);
  console.log(`       getTodayClassSessionsBundle_   : 4e1a22e=${sesOldMs.toFixed(2)}ms (${sesOldReads} rows) -> ${backendFile}=${sesNewMs.toFixed(2)}ms (${sesNewReads} rows)`);
  console.log(`       handlePing (authed 10.8k)      : cold=${pingColdMs.toFixed(2)}ms, warm=${pingWarmMs.toFixed(2)}ms`);
  console.log(`       handleStudentCheckIn (10.8k)   : ${chkMs.toFixed(2)}ms`);
  console.log(`       handleTeacherGetState (10.8k)  : ${teaMs.toFixed(2)}ms`);
});

// ---------------------------------------------------------------------------
// PHASE F: startNewSemesterWizard Archival & Complete Cleanup
// ---------------------------------------------------------------------------
console.log('--- Phase F: startNewSemesterWizard archival & full cleanup ---');

check('DT-09: startNewSemesterWizard archives first and leaves zero stale rows/tabs/props/cache keys', () => {
  const endMs = Date.parse('2026-12-20T12:00:00+07:00');
  w.setNow(endMs);
  // Seed extra semester props/caches that must be wiped
  w.props.QR_MANUAL_EXAM_BAN_MAP = JSON.stringify({ C1: { '0012345': true } });
  w.props.QR_SES_RESTORE_TAIL_PAD = JSON.stringify({ pad: 15, expiresAtMs: endMs + 3600e3 });
  w.props.VERIFIED_PLACES_V1_C1 = JSON.stringify([{ lat: CENTER.lat, lng: CENTER.lng, sessions: 10, lastMs: endMs }]);
  w.cacheStore['DEV_OK_0012345_C1'] = '2026-12-20';
  w.cacheStore['PLACES_C1'] = '[]';

  const auditBefore = w.sheet('Audit_Log').v.length;
  w.ctx.startNewSemesterWizard();

  assert.strictEqual(w.log.copies.length, 1, 'DriveApp makeCopy must be called once');
  assert.ok(/ARCHIVE/.test(w.log.copies[0]));

  // All 6 class tabs + _Sync_Base + _Undo_Backup_Cache deleted
  CLASS_IDS.concat(['_Sync_Base', '_Undo_Backup_Cache']).forEach(tab => {
    assert.strictEqual(w.ss.getSheetByName(tab), null, `Tab ${tab} must be deleted`);
  });

  // Core log tabs keep headers only, 0 data rows
  ['Classes_Config', 'Device_Registry', 'Sessions_Log', 'Attendance_Log', 'Pin_Check_Log'].forEach(tab => {
    const sh = w.sheet(tab);
    assert.strictEqual(sh.getLastRow(), 1, `${tab} must have header row only after reset, got lastRow=${sh.getLastRow()}`);
  });

  // Semester properties wiped, system properties kept
  ['QR_CLASS_SCHEDULE_META_MAP', 'CLASS_RULES_V1', 'QR_MANUAL_EXAM_BAN_MAP', 'QR_SES_RESTORE_TAIL_PAD', 'VERIFIED_PLACES_V1_C1', 'VERIFIED_PLACES_V1_C2', 'QR_SYNC2W_CURSOR']
    .forEach(k => assert.strictEqual(w.props[k], undefined, `Property ${k} must be deleted`));
  ['TEACHER_MASTER_KEY', 'INSTALLATION_ID', 'QR_TIMEZONE', 'QR_SECRET_X']
    .forEach(k => assert.ok(w.props[k], `System property ${k} must be preserved`));

  // Cache keys wiped
  assert.strictEqual(w.cacheStore['DEV_OK_0012345_C1'], undefined);
  assert.strictEqual(w.cacheStore['DEV_HASH_0012345'], undefined);
  assert.strictEqual(w.cacheStore['PLACES_C1'], undefined);

  // Audit_Log preserved + NEW_SEMESTER_ARCHIVE appended
  assert.strictEqual(w.sheet('Audit_Log').v.length, auditBefore + 1);
  assert.strictEqual(w.sheet('Audit_Log').v[w.sheet('Audit_Log').v.length - 1][2], 'NEW_SEMESTER_ARCHIVE');

  // Fresh class creation works cleanly after reset
  w.sheet('Classes_Config').appendRow(['N1', 'New Sem Course', 'QR_N1', CENTER.lat, CENTER.lng, 100, 3, 15, 'YES']);
  const newTab = w.ctx.createFormattedRosterTab(w.ss, 'N1', true);
  assert.ok(newTab && w.ss.getSheetByName('N1'));
  const nMap = w.ctx.getClassesMap(w.ss, true);
  assert.deepStrictEqual(Object.keys(nMap), ['N1']);
});

console.log(`\ntest-p5-digital-twin summary: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
