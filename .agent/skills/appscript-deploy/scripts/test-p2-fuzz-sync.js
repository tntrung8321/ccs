/**
 * Phase 2 (R3) RED Reproduction + Property-Based Fuzz Suite for Sync.gs (sync.txt).
 * Covers ALL 22 bug candidates (B1..B22) and ALL 8 invariants from teamwork_explorer_p2_2/handoff.md.
 *
 * Usage: node test-p2-fuzz-sync.js [path-to-backend.text]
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
const syncSrc = fs.readFileSync(path.join(ROOT, 'sync.txt'), 'utf8');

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

function check(id, name, fn) {
  try {
    fn();
    passed++;
    console.log('  PASS [' + id + '] ' + name);
  } catch (e) {
    failed++;
    const msg = String((e && e.message) || e).split('\n')[0];
    console.log('  FAIL [' + id + '] ' + name + '\n       ' + msg);
  }
}

function gasFormatDate(d, tz, fmt) {
  const dt = (d && typeof d.getTime === 'function') ? d : new Date(d);
  if (isNaN(dt.getTime())) throw new Error('Invalid date');
  const zone = tz || 'Asia/Ho_Chi_Minh';
  const parts = {};
  new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
    weekday: 'short', hourCycle: 'h23'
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

  if (fmt === 'u') return String({ Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 }[parts.weekday]);
  if (fmt === 'H') return String(Number(parts.hour));
  if (fmt === 'yyyy') return parts.year;
  if (fmt === 'yyyy-MM-dd') return `${parts.year}-${parts.month}-${parts.day}`;
  if (fmt === 'HH:mm:ss') return `${parts.hour}:${parts.minute}:${parts.second}`;
  if (fmt === 'HH:mm') return `${parts.hour}:${parts.minute}`;
  if (fmt === 'dd/MM/yyyy') return `${parts.day}/${parts.month}/${parts.year}`;
  if (fmt === 'ddMMM') return `${parts.day}${monShort}`;
  if (fmt === 'ddMMM_HHmm') return `${parts.day}${monShort}_${parts.hour}${parts.minute}`;
  if (fmt === "yyyy-MM-dd'T'HH:mm:ss") return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`;
  if (fmt === "yyyy-MM-dd'T'HH:mm:ssXXX") return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}${offset}`;
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}${offset}`;
}

class FakeSheet {
  constructor(name, rows, opts = {}) {
    this.name = name;
    this.v = (rows || []).map(r => r.slice());
    this.bg = {};
    this.fg = {};
    this.fmt = {};
    this.colFmt = {};
    this.dispFmt = opts.dispFmt || {};
    this.hidden = false;
    this.onWrite = null;
    this.reads = 0;
    this.writeOps = 0;
    this.rl = [];
    this.coerceNumeric = opts.coerceNumeric !== false;
  }
  getName() { return this.name; }
  isSheetHidden() { return this.hidden; }
  hideSheet() { this.hidden = true; return this; }
  getLastRow() {
    let n = this.v.length;
    while (n > 0 && this.v[n - 1].every(x => x === '' || x === undefined || x === null)) n--;
    return n;
  }
  getLastColumn() { return this.v.reduce((m, r) => Math.max(m, r.length), 0); }
  appendRow(r) {
    const rowIdx = this.getLastRow() + 1;
    r.forEach((val, i) => this._set(rowIdx, i + 1, val));
  }
  deleteRow(r) { this.v.splice(r - 1, 1); }
  insertColumnBefore(col) {
    this.v.forEach(r => { while (r.length < col - 1) r.push(''); r.splice(col - 1, 0, ''); });
  }
  insertColumnAfter(col) {
    this.v.forEach(r => { while (r.length < col) r.push(''); r.splice(col, 0, ''); });
  }
  clearContents() { this.v = []; return this; }
  _touch() { this.writeOps++; if (this.onWrite) this.onWrite(); }
  _hasTextFmt(r, c) { return this.fmt[r + ',' + c] === '@' || this.colFmt[c] === '@'; }
  _coerce(r, c, val) {
    if (typeof val !== 'string') return val;
    if (this._hasTextFmt(r, c)) return val;
    if (this.coerceNumeric && /^0\d+$/.test(val)) return Number(val);
    return val;
  }
  _get(r, c) { const x = (this.v[r - 1] || [])[c - 1]; return x === undefined ? '' : x; }
  _disp(r, c) {
    const v = this._get(r, c);
    const k = r + ',' + c;
    if (this.dispFmt[k]) return String(this.dispFmt[k](v));
    if (v && typeof v.getTime === 'function') return gasFormatDate(v, 'Asia/Ho_Chi_Minh', 'dd/MM/yyyy');
    return String(v === undefined || v === null ? '' : v);
  }
  _set(r, c, val) {
    while (this.v.length < r) this.v.push([]);
    const row = this.v[r - 1];
    while (row.length < c - 1) row.push('');
    row[c - 1] = this._coerce(r, c, val);
  }
  getDataRange() { return this.getRange(1, 1, Math.max(this.getLastRow(), 1), Math.max(this.getLastColumn(), 1)); }
  getRange(r, c, nr, nc) {
    const sh = this;
    if (typeof r === 'string') {
      const mCol = r.match(/^([A-Z]+):([A-Z]+)$/);
      const colNum = s => s.split('').reduce((a, ch) => a * 26 + (ch.charCodeAt(0) - 64), 0);
      return {
        setNumberFormat(f) {
          if (mCol) { for (let cc = colNum(mCol[1]); cc <= colNum(mCol[2]); cc++) sh.colFmt[cc] = f; }
          return this;
        },
        setValue() { return this; }
      };
    }
    nr = nr === undefined ? 1 : nr; nc = nc === undefined ? 1 : nc;
    const grid = fn => { const o = []; for (let i = 0; i < nr; i++) { const line = []; for (let j = 0; j < nc; j++) line.push(fn(r + i, c + j)); o.push(line); } return o; };
    const rg = {
      getValues: () => { sh.reads++; return grid((a, b) => sh._get(a, b)); },
      getDisplayValues: () => { sh.reads++; return grid((a, b) => sh._disp(a, b)); },
      getBackgrounds: () => grid((a, b) => sh.bg[a + ',' + b] || '#ffffff'),
      getFontColors: () => grid((a, b) => sh.fg[a + ',' + b] || '#000000'),
      setValues: vals => { vals.forEach((line, i) => line.forEach((x, j) => sh._set(r + i, c + j, x))); sh._touch(); return rg; },
      setValue: x => { for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) sh._set(r + i, c + j, x); sh._touch(); return rg; },
      setBackground: x => { for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) sh.bg[(r + i) + ',' + (c + j)] = x || '#ffffff'; sh._touch(); return rg; },
      setBackgrounds: a => { a.forEach((line, i) => line.forEach((x, j) => { sh.bg[(r + i) + ',' + (c + j)] = x || '#ffffff'; })); sh._touch(); return rg; },
      clearContent: () => { for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) sh._set(r + i, c + j, ''); return rg; },
      setNumberFormat: f => {
        for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) {
          sh.fmt[(r + i) + ',' + (c + j)] = f;
          if (r <= 2 && nr >= 1) sh.colFmt[c + j] = sh.colFmt[c + j] || f;
        }
        return rg;
      },
      setHorizontalAlignment: () => rg, setFontColor: () => rg, setFontWeight: () => rg, clearFormat: () => rg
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

const mkSs = (id, sheets, opts = {}) => {
  const ss = {
    sheets,
    getId: () => id,
    getName: () => 'SS',
    getSpreadsheetTimeZone: () => opts.tz || 'Asia/Ho_Chi_Minh',
    getOwner: () => ('owner' in opts ? opts.owner : { getEmail: () => 'owner@example.test' }),
    getSheets: () => ss.sheets.slice(),
    getSheetByName: n => ss.sheets.find(s => s.name === n) || null,
    insertSheet: n => { const s = new FakeSheet(n, []); ss.sheets.push(s); return s; },
    deleteSheet: sh => { const i = ss.sheets.indexOf(sh); if (i >= 0) ss.sheets.splice(i, 1); }
  };
  return ss;
};

const SIDS = ['20000001', '20000002', '20000003', '20000004', '20000005'];
const NOWH = (h, d) => new Date(2026, 10, d || 18, h, 0, 0).getTime();
const D1 = '2026-11-18';
const MARKS = { [SIDS[0]]: 'P', [SIDS[1]]: 'L', [SIDS[2]]: 'E' };
const CENTER = { presentText: '', presentBg: '', lateText: '', lateBg: '#ffff00', excusedText: '', excusedBg: '#ff9900', absentText: 'x', absentBg: '' };
const PLA = { mode: 'PLA', presentText: 'P', presentBg: '', lateText: 'L', lateBg: '#ffff00', excusedText: 'E', excusedBg: '#ff9900', absentText: 'A', absentBg: '' };
const J = o => JSON.parse(JSON.stringify(o === undefined ? null : o));

function makeWorld(o = {}) {
  const w = {
    props: Object.assign({}, o.props || {}),
    cache: {},
    lock: { busy: false, tries: 0, rel: 0, held: false },
    alerts: [],
    rebuilds: [],
    extractCalls: 0,
    calEvents: o.calEvents || [],
    mails: [],
    dialogHtml: '',
    tNames: o.tNames || ['18/11', '25/11'],
    target: { modified: 1000 }
  };
  const propsApi = {
    getProperty: k => (k in w.props ? w.props[k] : null),
    setProperty: (k, v) => {
      const s = String(v);
      if (o.maxPropBytes && Buffer.byteLength(s, 'utf8') > o.maxPropBytes) {
        throw new Error('Argument too large: value for property ' + k);
      }
      w.props[k] = s;
    },
    deleteProperty: k => { delete w.props[k]; }
  };
  const cacheApi = {
    get: k => (k in w.cache ? w.cache[k] : null),
    put: (k, v) => { w.cache[k] = String(v); },
    remove: k => { delete w.cache[k]; },
    removeAll: ks => (ks || []).forEach(k => delete w.cache[k])
  };
  const lockApi = {
    getScriptLock: () => ({
      tryLock: () => { w.lock.tries++; if (w.lock.busy) return false; w.lock.held = true; return true; },
      releaseLock: () => { w.lock.rel++; w.lock.held = false; }
    })
  };
  const clsRows = o.classes || ['C1'];
  w.master = mkSs('MASTER', [
    new FakeSheet('Classes_Config', [['classId', 'className', 'secret', 'lat', 'lng', 'radius', 'present', 'late', 'reg']].concat(clsRows.map((c, idx) => [c, (o.classNames && o.classNames[idx]) || ('Class ' + c), 'QR_' + c, 10.8, 106.6, 100, 3, 15, 'YES']))),
    new FakeSheet('Sessions_Log', [['id', 'classId', 'label', 'openedAt', 'presentUntil', 'closesAt', 'closedAt', 'lat', 'lng', 'radius', 'mode']]),
    new FakeSheet('Attendance_Log', [['id', 'req', 'session', 'class', 'student', 'status', 'time', 'dist', 'acc', 'source']]),
    new FakeSheet('Device_Registry', [['Student_ID', 'Canonical_Name', 'Verifier', 'Registered_At', 'Status', 'Reset_Count', 'Last_Reset_At']]),
    new FakeSheet('Audit_Log', [['ts', 'actor', 'action', 'target', 'details']])
  ], { owner: 'owner' in o ? o.owner : { getEmail: () => 'owner@example.test' }, tz: o.ssTz || 'Asia/Ho_Chi_Minh' });

  clsRows.forEach(c => {
    const sh = new FakeSheet(c, [['No.', 'Student_ID', 'Full_Name', 'Total_Present', 'Total_Late']].concat(SIDS.map((s, i) => [i + 1, s, 'Student ' + (i + 1), 0, 0])));
    sh.getRange('B:B').setNumberFormat('@');
    w.master.sheets.push(sh);
  });

  const hdr = ['STT', 'MSSV', 'Họ và tên'].concat(w.tNames);
  w.tsheet = new FakeSheet('C1', [['Class C1'], hdr].concat(SIDS.map((s, i) => [i + 1, s, 'Student ' + (i + 1)])));
  w.tsheet.onWrite = () => { w.target.modified += 1000; };
  w.tss = mkSs('F1', [w.tsheet]);
  const ui = {
    alert: (...a) => { w.alerts.push(a.join(' | ')); return o.alertAnswer || 'YES'; },
    showModalDialog: () => {},
    ButtonSet: { YES_NO: 1, YES_NO_CANCEL: 2, OK: 3 },
    Button: { YES: 'YES', NO: 'NO', CANCEL: 'CANCEL' },
    createMenu: () => { const m = { addItem: () => m, addSeparator: () => m, addToUi: () => m }; return m; }
  };

  const ctx = vm.createContext({
    console, Math, Number, String, JSON, Array, Object, Boolean, Set, Map, Error, RegExp, isFinite, isNaN, parseInt, parseFloat, encodeURIComponent, decodeURIComponent,
    PropertiesService: { getScriptProperties: () => propsApi },
    CacheService: { getScriptCache: () => cacheApi },
    LockService: lockApi,
    SpreadsheetApp: { flush: () => {}, getActiveSpreadsheet: () => w.master, getUi: () => ui, openById: () => w.tss },
    DriveApp: { getFileById: () => ({ getLastUpdated: () => ({ getTime: () => w.target.modified }) }) },
    CalendarApp: { getDefaultCalendar: () => ({ getEventsForDay: () => w.calEvents }) },
    HtmlService: { createHtmlOutput: h => { w.dialogHtml = h; return { html: h, setWidth() { return this; }, setHeight() { return this; } }; } },
    Session: {
      getScriptTimeZone: () => o.scriptTz || 'Asia/Ho_Chi_Minh',
      getEffectiveUser: () => ({ getEmail: () => ('effectiveEmail' in o ? o.effectiveEmail : 'owner@example.test') }),
      getActiveUser: () => ({ getEmail: () => ('activeEmail' in o ? o.activeEmail : 'owner@example.test') })
    },
    ScriptApp: {
      getProjectTriggers: () => [],
      deleteTrigger: () => {},
      newTrigger: () => ({ timeBased: () => ({ everyHours: () => ({ create: () => ({}) }) }) }),
      getOAuthToken: () => 'tok'
    },
    MailApp: { sendEmail: m => { w.mails.push(m); }, getRemainingDailyQuota: () => 90 },
    Utilities: {
      formatDate: gasFormatDate,
      newBlob: s => ({ getBytes: () => Buffer.from(String(s), 'utf8') }),
      computeDigest: (_a, s) => Array.from(crypto.createHash('sha256').update(String(s), 'utf8').digest()).map(b => (b > 127 ? b - 256 : b)),
      DigestAlgorithm: { SHA_256: 'SHA_256' },
      Charset: { UTF_8: 'UTF_8' }
    },
    Logger: { log() {} }
  });

  ctx.__NOW = o.now || NOWH(18);
  vm.runInContext(`(function(){ const RD = Date; class FD extends RD { constructor(...a) { if (a.length === 0) super(globalThis.__NOW); else super(...a); } static now() { return globalThis.__NOW; } } globalThis.Date = FD; })();`, ctx);
  if (!o.syncOnly) vm.runInContext(backendSrc, ctx);
  vm.runInContext(syncSrc, ctx);
  ctx.__w = w;
  if (!o.syncOnly) {
    const rebuildStub = o.noRebuildStub ? '' : `rebuildSingleClassGrid = (ss, id) => { __w.rebuilds.push({ id, lockHeld: __w.lock.held }); };`;
    const noRebuildDelete = o.disableRebuild ? `rebuildSingleClassGrid = undefined;` : rebuildStub;
    vm.runInContext(`
      jsonResponse = o => o;
      ${noRebuildDelete}
      resolveClassTargetFile_ = () => ({ fileId: 'F1', fileName: 't', isGoogleSheet: true, folderPath: '', lastUpdatedMs: __w.target.modified });
      (function(){ const orig = extractRosterFromTargetFile_; extractRosterFromTargetFile_ = function(){ __w.extractCalls++; const r = orig.apply(this, arguments); if (__w.afterExtractHook) __w.afterExtractHook(); return r; }; })();
    `, ctx);
  }

  w.ctx = ctx;
  w.setNow = (h, d) => { ctx.__NOW = NOWH(h, d); };
  w.sheet = n => w.master.getSheetByName(n);
  w.att = () => w.sheet('Attendance_Log').v.slice(1);
  w.ses = (id, cls, dayIso, label, closed) => w.sheet('Sessions_Log').appendRow([id, cls || 'C1', label || (dayIso + '_lbl'), dayIso + 'T03:00:00.000Z', dayIso + 'T03:10:00.000Z', dayIso + 'T04:00:00.000Z', closed === false ? '' : dayIso + 'T04:00:00.000Z', 10.8, 106.6, 100, 'STATIC']);
  w.scan = (sesId, sid, st, cls, src) => w.sheet('Attendance_Log').appendRow(['A' + Math.random(), 'R', sesId, cls || 'C1', sid, st, '10:00:00', 0, 10, src || 'STUDENT_APP']);
  w.day = (day, marks, sesId) => { sesId = sesId || ('SES_C1_' + day.replace(/-/g, '')); w.ses(sesId, 'C1', day); Object.keys(marks).forEach(s => w.scan(sesId, s, marks[s])); return sesId; };
  w.baseAll = () => J(ctx.readSyncBaseAll_(w.master).map);
  w.base = (cls, day) => w.baseAll()[(cls || 'C1') + '|' + day] || null;
  w.group = (day, cls) => ctx.getGroupedSessionsByClassDate_(w.master).filter(g => g.classId === (cls || 'C1') && g.dayKey === day)[0];
  w.web = (day, cls) => J(ctx.getMergedAttendanceStatusMap_(w.master, cls || 'C1', w.group(day, cls)));
  w.cell = (sid, n) => { const r = 3 + SIDS.indexOf(sid); return { v: w.tsheet._get(r, 3 + n), bg: w.tsheet.bg[r + ',' + (3 + n)] || '#ffffff' }; };
  w.setCell = (sid, n, v, bg) => { const r = 3 + SIDS.indexOf(sid); w.tsheet._set(r, 3 + n, v); w.tsheet.bg[r + ',' + (3 + n)] = bg || '#ffffff'; w.target.modified += 1000; };
  w.auto = () => ctx.autoSyncTodayAttendanceAfterClass();
  w.manual = () => ctx.syncTodayAttendance();
  w.webMark = (day, sid, st) => J(ctx.writeManualMarksForDay_(w.master, 'C1', day, { [sid]: st }, { actor: 'TEACHER_APP' }));
  w.style = st => { w.props.QR_UNIVERSAL_ATTENDANCE_STYLE = JSON.stringify(st); };
  return w;
}

const FORMULA_SYNC_RE = /^(?:[\s\u00A0]*[=+@\t\r]|[\s\u00A0]*-(?!$))/;
function assertNoSyncFormulaInjection(sheet, label) {
  const rows = sheet.v;
  for (let r = 0; r < rows.length; r++) {
    for (let c = 0; c < rows[r].length; c++) {
      const val = rows[r][c];
      if (typeof val === 'string' && FORMULA_SYNC_RE.test(val)) {
        assert.fail(`Formula injection stored raw at ${label}!R${r + 1}C${c + 1}: ${JSON.stringify(val)}`);
      }
    }
  }
}

console.log('=== Phase 2 RED Fuzz & Repro Suite: Sync (' + path.basename(backendPath) + ' + sync.txt) ===');

// ---------------- PROPERTY FUZZERS (5000+ ITERATIONS) ----------------

check('INV-MERGE-5000', 'Fuzz (5000 trials): computeThreeWayMerge_ disjointness, alphabet, idempotence, sheet-wins conflict', () => {
  const w = makeWorld({ syncOnly: true });
  const merge = (b, web, sh, o) => w.ctx.computeThreeWayMerge_(b, web, sh, o);
  const rng = mulberry32(0x594C5000);
  const webVals = [undefined, 'P', 'L', 'E', '-'];
  const shVals = [undefined, 'P', 'L', 'E', '-', 'BLANK', 'UNKNOWN', 'RED_SKIP'];
  const baseVals = [undefined, 'P', 'L', 'E', '-'];
  const sids = ['S1', 'S2', 'S3', 'S4'];

  for (let t = 0; t < 5000; t++) {
    const b = {}, web = {}, sh = {};
    for (const s of sids) {
      const bv = baseVals[Math.floor(rng() * baseVals.length)];
      const wv = webVals[Math.floor(rng() * webVals.length)];
      const sv = shVals[Math.floor(rng() * shVals.length)];
      if (bv !== undefined) b[s] = bv;
      if (wv !== undefined) web[s] = wv;
      if (sv !== undefined) sh[s] = sv;
    }
    const firstPush = rng() < 0.25;
    const res = merge(b, web, sh, { firstPush });
    for (const s of sids) {
      assert.ok(!(s in res.toSheet && s in res.toWeb), 'Disjointness violated for ' + s);
      if (s in res.toSheet) assert.ok(/^[PLE-]$/.test(res.toSheet[s]), 'Invalid toSheet');
      if (s in res.toWeb) assert.ok(/^[PLE-]$/.test(res.toWeb[s]), 'Invalid toWeb');
      if (s in res.newBase) assert.ok(/^[PLE-]$/.test(res.newBase[s]), 'Invalid newBase');
    }
    // Convergence/idempotence check for non-firstPush clear cells
    if (!firstPush) {
      const web2 = Object.assign({}, web, res.toWeb);
      const sh2 = Object.assign({}, sh, res.toSheet);
      const res2 = merge(res.newBase, web2, sh2, { firstPush: false });
      assert.strictEqual(Object.keys(res2.toSheet).length, 0, 'Idempotence failed toSheet: ' + JSON.stringify(res2));
      assert.strictEqual(Object.keys(res2.toWeb).length, 0, 'Idempotence failed toWeb: ' + JSON.stringify(res2));
    }
  }
});

check('INV-STYLE-1000', 'Fuzz (1000 trials): Style round-trip (updateTargetAttendanceFile_ -> readDayColumnMarks_) across CENTER/PLA/CUSTOM', () => {
  const rng = mulberry32(0x5711E100);
  const presets = [
    CENTER,
    PLA,
    { mode: 'CUSTOM', presentText: 'CM', presentBg: '#00ff00', lateText: 'TRE', lateBg: '#3366ff', excusedText: 'CP', excusedBg: '#9933cc', absentText: 'KP', absentBg: '#999999' }
  ];
  const marks = ['P', 'L', 'E', '-'];
  const w = makeWorld();
  w.day(D1, MARKS);
  for (let i = 0; i < 200; i++) {
    const st = presets[i % presets.length];
    w.style(st);
    const toWrite = {};
    for (const s of SIDS) toWrite[s] = marks[Math.floor(rng() * marks.length)];
    w.ctx.updateTargetAttendanceFile_({ fileId: 'F1', isGoogleSheet: true }, 'C1', 'Class C1', 18, 11, toWrite, null);
    const colVals = SIDS.map((_, idx) => [w.tsheet._get(3 + idx, 4)]);
    const colBgs = SIDS.map((_, idx) => [w.tsheet.bg[(3 + idx) + ',4'] || '#ffffff']);
    const readBack = J(w.ctx.readDayColumnMarks_(colVals, colBgs, SIDS, st));
    const m = J(w.ctx.computeThreeWayMerge_(toWrite, toWrite, readBack, { firstPush: false }));
    assert.strictEqual(Object.keys(m.toSheet).length, 0, 'Round-trip toSheet non-empty: ' + JSON.stringify(m));
    assert.strictEqual(Object.keys(m.toWeb).length, 0, 'Round-trip toWeb non-empty: ' + JSON.stringify(m));
  }
  // Verify colLetterSync_ bijection [1..1000]
  for (let n = 1; n <= 1000; n++) {
    const colStr = w.ctx.colLetterSync_(n);
    let back = 0;
    for (const ch of colStr) back = back * 26 + (ch.charCodeAt(0) - 64);
    assert.strictEqual(back, n, 'colLetterSync_ bijection failed at ' + n + ' -> ' + colStr);
  }
});

// ---------------- CATEGORY 1: 2-WAY SYNC / _SYNC_BASE / UNDO ----------------

check('B1', 'expectedMarksFromBase_ does not loop forever when Sheet initially held literal "P" in CENTER mode', () => {
  const w = makeWorld();
  w.setCell(SIDS[0], 1, 'P', '#ffffff'); // Sheet initially holds literal 'P' in CENTER mode
  w.day(D1, MARKS);
  w.auto(); // firstPush -> S1 stays 'P' on Sheet, base.S1='P'
  w.webMark(D1, SIDS[0], 'L'); // Web changes S1: P -> L
  w.auto();
  w.auto();
  assert.strictEqual(w.cell(SIDS[0], 1).bg, '#ffff00', 'B1 infinite skippedSids loop: Sheet S1 never updated to yellow L');
  assert.strictEqual(w.base('C1', D1).base[SIDS[0]], 'L', 'B1 base.S1 stuck at P');
});

check('B2', 'syncClassDays_ does not mask concurrent non-toSheet Sheet edits behind afterModifiedMs', () => {
  const w = makeWorld();
  w.day(D1, MARKS);
  w.auto(); // firstPush at t=1000..
  w.webMark(D1, SIDS[0], 'L'); // trigger toSheet={S1:'L'} on next run

  let injected = false;
  w.afterExtractHook = () => {
    if (!injected) {
      injected = true;
      // Lecturer concurrently edits non-toSheet cell S4 on Sheet AFTER step 3 extract, BEFORE step 5 write!
      w.setCell(SIDS[3], 1, '', '#ff9900');
    }
  };
  w.target.modified += 1000;
  w.auto(); // step 5 writes S1='L', step 6 stamps sheetModifiedMs = afterModifiedMs
  w.auto(); // subsequent run must still discover and pull S4='E'!
  assert.strictEqual(w.web(D1)[SIDS[3]], 'E', 'B2 concurrent Sheet edit S4=E was silently lost behind afterModifiedMs');
});

check('B3', 'syncClassDays_ fallback updateMasterClassSheet_ updates all modified days (not only last.g with pre-pull last.web)', () => {
  const w = makeWorld({ tNames: ['11/11', '18/11'], disableRebuild: true });
  w.day('2026-11-11', MARKS);
  w.day(D1, MARKS);
  w.auto(); // firstPush both days

  // Sheet modifies Day 1 (11/11, col 1), leaving Day 2 (18/11, col 2) unchanged
  w.setCell(SIDS[0], 1, '', '#ff9900'); // S1 -> E on 11/11
  w.auto();

  const masterC1 = w.sheet('C1');
  const hdrs = masterC1.v[0];
  const col11 = hdrs.findIndex(h => String(h).indexOf('11Nov') !== -1 || String(h).indexOf('2026-11-11') !== -1);
  assert.ok(col11 >= 5, 'Master C1 sheet should have 11Nov / 2026-11-11 column');
  assert.strictEqual(masterC1.v[1][col11], 'E', 'B3 Master C1 sheet 11Nov column missed pull update for S1=E (got ' + masterC1.v[1][col11] + ')');
});

check('B4', 'SYNC_SKIP_DAY (paused=3) can be rescued by Button 2 syncTodayAttendance', () => {
  const w = makeWorld({ tNames: ['11/11', '18/11'] });
  w.ses('SES_C1_20261111', 'C1', '2026-11-11');
  w.scan('SES_C1_20261111', SIDS[0], '-', 'C1', 'TEACHER_MANUAL'); // ensures session is grouped, d.web is all '-' -> real=false
  w.auto(); // marks 2026-11-11 as SYNC_SKIP_DAY (paused=3)
  assert.strictEqual(w.base('C1', '2026-11-11').paused, 3, 'Setup: 2026-11-11 must initially have paused=3');

  // Now lecturer marks S1='P' on Web for 2026-11-11 and clicks Button 2 (YES on rescue prompt)
  w.webMark('2026-11-11', SIDS[0], 'P');
  w.manual();
  const bAfter = w.base('C1', '2026-11-11');
  assert.strictEqual(bAfter.paused, 0, 'B4 SYNC_SKIP_DAY stayed paused=3 after Button 2 rescue');
  assert.strictEqual(w.cell(SIDS[3], 1).v, 'x', 'B4 rescued day marks were not pushed to target Sheet');
});

check('B5', 'Changing Mark Settings and clicking Button 2 does not leave past days paused by next autoSync', () => {
  const w = makeWorld({ tNames: ['11/11', '18/11'] });
  w.day('2026-11-11', MARKS);
  w.auto(); // synced with CENTER
  w.style(PLA); // lecturer changes Mark Settings to PLA
  w.day(D1, MARKS); // today has a session
  w.manual(); // lecturer clicks Button 2
  w.auto(); // 5-min trigger runs afterwards
  assert.strictEqual(w.base('C1', '2026-11-11').paused, 0, 'B5 Day 1 was wrongly paused (SYNC_PAUSE_STYLE) after Button 2');
});

check('B6', 'executeAttendanceSyncUndo_ pauses succeeded items on partial failure & restoreCells preserves numeric 0', () => {
  const w = makeWorld({ classes: ['C1', 'C2'] });
  w.day(D1, MARKS, 'SES_C1_1');
  w.ses('SES_C2_1', 'C2', D1);
  w.scan('SES_C2_1', SIDS[0], 'P', 'C2');
  w.auto();
  // Seed _Sync_Base and undoBatch with C1 + C2 where C2 throws during updateTargetAttendanceFile_
  const batch = [
    { classId: 'C1', className: 'Class C1', xlsxFileId: 'F1', isGoogleSheet: true, day: 18, month: 11, dayKey: D1, previousCells: [{ row: 3, val: 'P', bg: null, sid: SIDS[0] }] },
    { classId: 'C2', className: 'Class C2', xlsxFileId: 'F_FAIL', isGoogleSheet: false, day: 18, month: 11, dayKey: D1, previousCells: [{ row: 3, val: 'P', bg: null, sid: SIDS[0] }] }
  ];
  vm.runInContext(`(function(){ const o = updateTargetAttendanceFile_; updateTargetAttendanceFile_ = function(ti){ if (ti && ti.fileId === 'F_FAIL') throw new Error('XLSX_MODIFIED_DURING_SYNC'); return o.apply(this, arguments); }; })();`, w.ctx);
  try { w.ctx.executeAttendanceSyncUndo_(w.master, w.ctx.PropertiesService.getScriptProperties(), batch, false); } catch (e) {}
  assert.strictEqual(w.base('C1', D1).paused, 1, 'B6 partial undo failure left C1 unpaused (paused=' + w.base('C1', D1).paused + ')');

  // Also test restoreCells val === 0 preservation
  w.ctx.updateTargetAttendanceFile_({ fileId: 'F1', isGoogleSheet: true }, 'C1', 'Class C1', 18, 11, {}, [{ row: 3, val: 0, bg: null }]);
  assert.strictEqual(w.tsheet._get(3, 4), 0, 'B6 restoreCells wiped numeric 0 to empty string: ' + JSON.stringify(w.tsheet._get(3, 4)));
});

check('B7', 'persistUndoBatch_ enforces UTF-8 byte cap cleanly & undoLastAction guards corrupt JSON', () => {
  const w = makeWorld({ maxPropBytes: 8800 });
  w.props.QR_CENTER_LAST_SYNC_BATCH = JSON.stringify([{ classId: 'STALE_OLD', day: 1, month: 1 }]);
  // Single entry with 3000 'ế' chars -> UTF-16 length ~3100 (<8500), UTF-8 bytes ~9100 (>8800)
  const bigBatch = [{ classId: 'C1', className: 'ế'.repeat(3000), day: 18, month: 11, previousCells: [] }];
  w.ctx.persistUndoBatch_(bigBatch, 5000, true);
  const stored = w.props.QR_CENTER_LAST_SYNC_BATCH || '';
  assert.ok(!stored.includes('STALE_OLD'), 'B7 oversized UTF-8 batch failed silently and left stale STALE_OLD undo batch');

  // Corrupt JSON in LAST_SYNC_PROP_KEY
  w.props.QR_CENTER_LAST_SYNC_BATCH = '{corrupt_json';
  let threw = false;
  try { w.ctx.undoLastAction(); } catch (e) { threw = true; }
  assert.strictEqual(threw, false, 'B7 undoLastAction threw uncaught SyntaxError on corrupt JSON');
});

check('B8', 'deleteSelectedClasses removes _Sync_Base rows for deleted classes', () => {
  const w = makeWorld();
  w.day(D1, MARKS);
  w.auto();
  assert.ok(w.base('C1', D1) !== null);
  w.ctx.deleteSelectedClasses(['C1']);
  assert.strictEqual(w.base('C1', D1), null, 'B8 deleteSelectedClasses left orphaned _Sync_Base row for C1');
});

check('B9', 'normSyncDayKey_ zero-pads unpadded YYYY-M-D strings', () => {
  const w = makeWorld({ syncOnly: true });
  assert.strictEqual(w.ctx.normSyncDayKey_('2026-11-4'), '2026-11-04');
  assert.strictEqual(w.ctx.normSyncDayKey_('2026-1-4'), '2026-01-04');
});

check('B10', 'readDayColumnMarks_ prioritizes RED_SKIP over text marks like "x" or "P"', () => {
  const w = makeWorld({ syncOnly: true });
  const r = J(w.ctx.readDayColumnMarks_([['x'], ['P']], [['#ff0000'], ['#ff0000']], ['S1', 'S2'], CENTER));
  assert.strictEqual(r.S1, 'RED_SKIP', 'B10 red cell with "x" returned ' + r.S1 + ' instead of RED_SKIP');
  assert.strictEqual(r.S2, 'RED_SKIP', 'B10 red cell with "P" returned ' + r.S2 + ' instead of RED_SKIP');
});

// ---------------- CATEGORY 2: LEADING ZEROS & DATE / LAYOUT PARSING ----------------

check('B11', 'Leading-zero IDs preserved across collectMasterClassStudentIds_, getMergedAttendanceStatusMap_, and pre-existing tab roster sync', () => {
  const w = makeWorld();
  const c1 = w.sheet('C1');
  // Simulate pre-existing tab WITHOUT '@' on Col B and with numeric 1234 displaying as '001234'
  delete c1.colFmt[2];
  delete c1.fmt['2,2'];
  c1.v = [['No.', 'Student_ID', 'Full_Name', 'Total_Present', 'Total_Late'], [1, 1234, 'Zero Stu', 0, 0]];
  c1.dispFmt['2,2'] = () => '001234';

  const info = J(w.ctx.collectMasterClassStudentIds_(c1));
  assert.strictEqual(info.upperMap['001234'], true, 'B11 collectMasterClassStudentIds_ lost leading zeros: ' + JSON.stringify(info.upperMap));

  w.day(D1, { '001234': 'P' });
  const merged = J(w.ctx.getMergedAttendanceStatusMap_(w.master, 'C1', w.group(D1)));
  assert.strictEqual(merged['001234'], 'P', 'B11 getMergedAttendanceStatusMap_ lost leading zeros: ' + JSON.stringify(merged));

  // Pre-existing empty C1 tab without '@' format synced from Drive
  c1.v = [['No.', 'Student_ID', 'Full_Name', 'Total_Present', 'Total_Late']];
  delete c1.colFmt[2];
  w.ctx.syncSingleClassRosterFromDrive_(w.master, 'C1', 'Class C1', {
    extractResult: { sheetName: 'C1', roster: [[1, '001234', 'Zero Stu', 0, 0]], dateColumns: [] }
  });
  assert.strictEqual(c1._get(2, 2), '001234', 'B11 pre-existing class tab lacked @ format and coerced 001234 to ' + JSON.stringify(c1._get(2, 2)));
});

check('B12', 'normalizeStudentId_ aligns with Code.normalizeId for short/date-like student IDs when optionalNameVal is a student name', () => {
  const w = makeWorld({ syncOnly: true });
  for (const id of ['S1', 'AB1', '01-02', '21.05', '2024-01-05']) {
    assert.strictEqual(w.ctx.normalizeStudentId_(id, 'Nguyen Van A'), id, 'B12 normalizeStudentId_ dropped valid ID ' + id);
  }
  assert.strictEqual(w.ctx.normalizeStudentId_('28/10'), '', 'Date header without name should still be rejected');
});

check('B13', 'parseDateCell_ preserves visible dispVal date across TZ shifts & handles cross-realm Date objects', () => {
  const w = makeWorld({ syncOnly: true });
  // Cross-TZ date: 2026-11-18 00:00 ICT == 2026-11-17T17:00:00Z. In UTC-5 host Date, getDate() would be 17 while dispVal is '18/11/2026'.
  const shiftedFakeDate = {
    getTime: () => Date.parse('2026-11-17T17:00:00Z'),
    getDate: () => 17, getMonth: () => 10, getFullYear: () => 2026,
    [Symbol.toStringTag]: 'Date'
  };
  Object.defineProperty(shiftedFakeDate, Symbol.toStringTag, { value: 'Date' });
  const p1 = J(w.ctx.parseDateCell_(shiftedFakeDate, '18/11/2026'));
  assert.deepStrictEqual(p1, { day: 18, month: 11, year: 2026 }, 'B13 parseDateCell_ shifted day to ' + JSON.stringify(p1));

  // Cross-realm Date created in separate vm context with empty dispVal
  const crossRealmDate = vm.runInNewContext('new Date(2026, 10, 18, 12, 0, 0)');
  const p2 = J(w.ctx.parseDateCell_(crossRealmDate, ''));
  assert.deepStrictEqual(p2, { day: 18, month: 11, year: 2026 }, 'B13 parseDateCell_ failed cross-realm Date: ' + JSON.stringify(p2));
});

check('B14', 'parseDateString_ rejects invalid calendar dates; scanSheetDateColumns_ handles prior-year sheets in Jan; updateTargetAttendanceFile_ matches year', () => {
  // 1. Invalid calendar dates
  const w = makeWorld({ now: Date.parse('2027-01-15T10:00:00+07:00') });
  for (const bad of ['31/02/2026', '30/02', '2026-02-31', '0000-01-01', '29/02/2025']) {
    assert.strictEqual(w.ctx.parseDateString_(bad), null, 'B14 parseDateString_ accepted invalid date: ' + bad);
  }
  assert.ok(w.ctx.parseDateString_('29/02/2024') !== null, 'Leap day 29/02/2024 must be valid');

  // 2. scanSheetDateColumns_ in Jan 2027 scanning Fall-Winter sheet ['02/09', '15/11', '10/01']
  const scanned = J(w.ctx.scanSheetDateColumns_(['02/09', '15/11', '10/01'], ['02/09', '15/11', '10/01'], 0, 3, 5));
  assert.deepStrictEqual(scanned.sessionDates, ['2026-09-02', '2026-11-15', '2027-01-10'], 'B14 scanSheetDateColumns_ mis-dated prior-year columns: ' + JSON.stringify(scanned.sessionDates));

  // 3. End-to-end autoSync with both 18/11/2025 and 18/11/2026 columns must target 18/11/2026
  const w2 = makeWorld({ tNames: ['18/11/2025', '18/11/2026'], now: Date.parse('2026-11-18T18:00:00+07:00') });
  w2.day('2026-11-18', MARKS);
  w2.auto();
  assert.strictEqual(w2.tsheet._get(6, 5), 'x', 'B14 updateTargetAttendanceFile_ wrote 2026 marks into 2025 column instead of 2026');
});

check('B15', 'detectSheetLayout_ prefers MSSV over row-number ID col and avoids false isTwoColName on single note cell', () => {
  const w = makeWorld({ syncOnly: true });
  const sh = new FakeSheet('Custom', [
    ['ID', 'MSSV', 'Họ tên', '', '18/11'],
    [1, '22001001', 'Nguyen Van A', 'Nghỉ', ''],
    [2, '22001002', 'Tran Thi B', '', 'x']
  ]);
  const lay = J(w.ctx.detectSheetLayout_(sh));
  assert.strictEqual(lay.idCol, 2, 'B15 detectSheetLayout_ picked Col A "ID" instead of Col B "MSSV": ' + JSON.stringify(lay));
  assert.strictEqual(lay.isTwoColName, false, 'B15 detectSheetLayout_ falsely set isTwoColName=true from single note cell');
});

// ---------------- CATEGORY 3: FORMULA INJECTION & TEMPLATE XSS ----------------

const CORPUS_SYNC = ['=1+1', '+cmd|x', '-1+1', '@SUM(1,1)', '\t=1+1', '\r=1+1'];

check('B16', 'Formula Injection blocked across sync.txt Sheet write paths (roster, audit, attendance marks, master fallback)', () => {
  for (const bad of CORPUS_SYNC) {
    const w = makeWorld({ disableRebuild: true });
    w.ctx.syncSingleClassRosterFromDrive_(w.master, 'C1', 'Class C1', {
      extractResult: { sheetName: bad, roster: [[1, '20000099', bad, 0, 0]], dateColumns: [] }
    });
    assertNoSyncFormulaInjection(w.sheet('C1'), 'Master_C1');
    assertNoSyncFormulaInjection(w.sheet('Audit_Log'), 'Audit_Log');

    w.ctx.appendAuditLog_(w.master, 'SYNC', 'ACT', bad, bad);
    assertNoSyncFormulaInjection(w.sheet('Audit_Log'), 'Audit_Log');

    w.style(Object.assign({}, CENTER, { absentText: bad }));
    w.ctx.updateTargetAttendanceFile_({ fileId: 'F1', isGoogleSheet: true }, 'C1', 'Class C1', 18, 11, { [SIDS[0]]: '-' }, null);
    assertNoSyncFormulaInjection(w.tsheet, 'Target_Sheet');

    w.ctx.updateMasterClassSheet_(w.master, 'C1', { sessionLabels: [bad], primaryLabel: bad }, { [SIDS[0]]: 'P' });
    assertNoSyncFormulaInjection(w.sheet('C1'), 'Master_C1_Fallback');
  }
});

check('B17', 'saveDeletedClassBackup_ sets @ format on _Undo_Backup_Cache col A before writing 35k-char chunks', () => {
  const w = makeWorld();
  // Create a snapshot where char 35000 lands on '=' or '-'
  const filler = 'A'.repeat(34930);
  const snap = { deletedAt: '2026-11-26', classIds: ['C1'], pad: filler, boundary: '=' + 'B'.repeat(100), configRows: [], classTabs: {}, sessionRows: [], attendanceRows: [], deviceRows: [] };
  const s = JSON.stringify(snap);
  // Adjust pad so s[35000] === '='
  const idxEq = s.indexOf('=BBBB');
  snap.pad = 'A'.repeat(34930 + (35000 - idxEq));
  assert.strictEqual(JSON.stringify(snap).charAt(35000), '=');

  w.ctx.saveDeletedClassBackup_(w.master, snap);
  const bSheet = w.sheet('_Undo_Backup_Cache');
  assert.strictEqual(bSheet.colFmt[1], '@', 'B17 _Undo_Backup_Cache Col A missing @ text format before 35k chunk write');
});

check('B18', 'renderDialogHtml_ & escapeHtml_ neutralize [[...]] template XSS', () => {
  const w = makeWorld({ classes: ['C1[[img src=x onerror=alert(1)]]'], syncOnly: false });
  const escaped = w.ctx.escapeHtml_('[[img src=x onerror=alert(1)]]');
  const rendered = w.ctx.renderDialogHtml_('[[div]]' + escaped + '[[/div]]', 400, 300).html;
  assert.ok(!/<img\b/i.test(rendered) && !/onerror=/i.test(rendered), 'B18 [[img]] bypassed escapeHtml_ into renderDialogHtml_: ' + rendered);

  w.ctx.openWeeklyReportDialog();
  assert.ok(!/<img\b/i.test(w.dialogHtml) && !/onerror=/i.test(w.dialogHtml), 'B18 openWeeklyReportDialog allowed [[img]] XSS via classId');
});

// ---------------- CATEGORY 4: CALENDAR / TIMEZONE / WEEKLY REPORT ----------------

check('B19', 'getClassEndTimeOnCalendarMs_ ignores date numbers in className, avoids early-open lowering, and avoids substring classId match', () => {
  const now = new Date(2026, 10, 18, 13, 0, 0);
  // (a) Date '21-3-2026' in className contains '1-3'
  const w1 = makeWorld({ classes: ['CS2'], classNames: ['Lớp CS2 khai giảng 21-3-2026'], now: now.getTime() });
  const end1 = new Date(w1.ctx.getClassEndTimeOnCalendarMs_(w1.master, 'CS2', now, 0));
  assert.strictEqual(end1.getHours() * 60 + end1.getMinutes(), 17 * 60 + 30, 'B19(a) 21-3-2026 matched 1-3 -> ' + end1.getHours() + ':' + end1.getMinutes());

  // (b) 'CS1 (Tiết 7-9)' opened early at 12:10 -> must still end at 15:00, not 12:10
  const w2 = makeWorld({ classes: ['CS1'], classNames: ['CS1 (Tiết 7-9)'], now: now.getTime() });
  const openedEarly = new Date(2026, 10, 18, 12, 10, 0).getTime();
  const end2 = new Date(w2.ctx.getClassEndTimeOnCalendarMs_(w2.master, 'CS1', now, openedEarly));
  assert.strictEqual(end2.getHours() * 60 + end2.getMinutes(), 15 * 60, 'B19(b) early open lowered Tiết 7-9 end from 15:00 to ' + end2.getHours() + ':' + end2.getMinutes());

  // (c) Calendar event 'CS10 Lecture' ending at 10:00 must NOT match 'CS1'; all-day event must be skipped
  const w3 = makeWorld({
    classes: ['CS1'], classNames: ['CS1 (Tiết 7-9)'], now: now.getTime(),
    calEvents: [
      { getTitle: () => 'CS1 Holiday', isAllDayEvent: () => true, getEndTime: () => new Date(2026, 10, 18, 23, 59, 0) },
      { getTitle: () => 'CS10 Lecture', isAllDayEvent: () => false, getEndTime: () => new Date(2026, 10, 18, 10, 0, 0) }
    ]
  });
  const end3 = new Date(w3.ctx.getClassEndTimeOnCalendarMs_(w3.master, 'CS1', now, 0));
  assert.strictEqual(end3.getHours() * 60 + end3.getMinutes(), 15 * 60, 'B19(c) CS1 matched CS10/all-day Calendar event -> ' + end3.getHours() + ':' + end3.getMinutes());
});

check('B20', 'assertReportAdmin_ fails closed when Shared Drive getOwner() is null or effective user is empty', () => {
  const w = makeWorld({ owner: null, effectiveEmail: '', activeEmail: 'editor@example.test' });
  let threw = false;
  try { w.ctx.assertReportAdmin_(); } catch (e) { threw = true; }
  assert.strictEqual(threw, true, 'B20 assertReportAdmin_ failed open when getOwner() returned null');
});

check('B21', 'buildWeeklyReportData_ computes exact 7-day window across DST Spring Forward & ignores non-ISO dayKey', () => {
  // 2026-03-08 is Spring Forward in America/New_York (23h day).
  // At 2026-03-09T00:30:00-04:00 (04:30Z), 6 calendar days prior is 2026-03-03 (NOT 2026-03-02).
  const nowDst = Date.parse('2026-03-09T04:30:00Z');
  const w = makeWorld({ props: { QR_TIMEZONE: 'America/New_York' }, scriptTz: 'America/New_York', now: nowDst });
  w.ctx.getClassesMap = () => ({ C1: { classId: 'C1', className: 'DST Class' } });
  w.ctx.getClassRosterMap = () => ({ S1: { fullName: 'Student 1' } });
  w.ctx.getClassAttendanceStatsMap_ = () => ({
    S1: {
      P: 1, L: 0, E: 0, A: 0, manualExamBan: false,
      history: [
        { dayKey: '2026-03-02', finalStatus: 'P' }, // 7 days ago -> OUTSIDE [03-03..03-09]!
        { dayKey: '2026-03-05_BAD', finalStatus: 'P' } // non-ISO -> must be ignored!
      ]
    }
  });
  const rep = J(w.ctx.buildWeeklyReportData_(w.master, { enabled: true, dow: 1, hour: 18, email: '', classIds: [] }, nowDst, null));
  assert.strictEqual(rep.classes.length, 0, 'B21 DST Spring Forward or non-ISO dayKey leaked into 7-day window: ' + JSON.stringify(rep.classes));
});

check('B22', 'syncSingleClassRosterFromDrive_ runs rebuildSingleClassGrid inside LockService', () => {
  const w = makeWorld();
  w.ctx.syncSingleClassRosterFromDrive_(w.master, 'C1', 'Class C1', {
    extractResult: { sheetName: 'C1', roster: [[1, '20000001', 'Student 1', 0, 0]], dateColumns: [] }
  });
  assert.ok(w.rebuilds.length > 0, 'rebuildSingleClassGrid must be called');
  assert.strictEqual(w.rebuilds[0].lockHeld, true, 'B22 rebuildSingleClassGrid ran outside withMasterWriteLock_');
});

check('B23', 'normalizeStudentId_ strips invisible Unicode & leading apostrophes across standalone, extractRosterFromTargetFile_, collectMasterClassStudentIds_, and getMergedAttendanceStatusMap_', () => {
  const ws = makeWorld({ syncOnly: true });
  assert.strictEqual(ws.ctx.normalizeStudentId_("'02200103", 'Nguyen Van A'), '02200103', "normalizeStudentId_(\"'02200103\")");
  assert.strictEqual(ws.ctx.normalizeStudentId_('02200103\u200B', 'Nguyen Van A'), '02200103', "normalizeStudentId_('02200103\\u200B')");
  assert.strictEqual(ws.ctx.normalizeStudentId_("\uFEFF' 02200103\u200D", 'Nguyen Van A'), '02200103', 'combined invis + apostrophe');

  const w = makeWorld();
  w.tsheet.v = [
    ['Class C1'],
    ['STT', 'MSSV', 'Họ và tên', '18/11'],
    [1, '001234', 'Student A'],
    [2, '0000', 'Student B'],
    [3, "'02200103", 'Nguyen Van A'],
    [4, '02200104\u200B', 'Tran Thi B']
  ];
  const ext = J(w.ctx.extractRosterFromTargetFile_({ fileId: 'F1', isGoogleSheet: true }, 'C1', 'Class C1'));
  const extIds = ext.roster.map(r => r[1]);
  assert.deepStrictEqual(extIds, ['001234', '0000', '02200103', '02200104'], 'extractRosterFromTargetFile_ dropped/mangled IDs: ' + JSON.stringify(extIds));

  const c1 = w.sheet('C1');
  c1.v = [
    ['No.', 'Student_ID', 'Full_Name', 'Total_Present', 'Total_Late'],
    [1, "'02200103", 'Nguyen Van A', 0, 0],
    [2, '02200104\u200B', 'Tran Thi B', 0, 0]
  ];
  const info = J(w.ctx.collectMasterClassStudentIds_(c1));
  assert.strictEqual(info.upperMap['02200103'], true, 'collectMasterClassStudentIds_ dropped apostrophe ID');
  assert.strictEqual(info.upperMap['02200104'], true, 'collectMasterClassStudentIds_ dropped ZWSP ID');

  w.day(D1, { "'02200103": 'P', '02200104\u200B': 'L' });
  const merged = J(w.ctx.getMergedAttendanceStatusMap_(w.master, 'C1', w.group(D1)));
  assert.strictEqual(merged['02200103'], 'P', 'getMergedAttendanceStatusMap_ lost P for apostrophe ID');
  assert.strictEqual(merged['02200104'], 'L', 'getMergedAttendanceStatusMap_ lost L for ZWSP ID');
});

check('B24', 'pickStudentIdCellSync_ trims display string before /^0\\d+$/ in standalone sync.txt', () => {
  const ws = makeWorld({ syncOnly: true });
  assert.strictEqual(ws.ctx.pickStudentIdCellSync_(0, ' 0000 '), '0000', 'pickStudentIdCellSync_(0, " 0000 ")');
  assert.strictEqual(ws.ctx.pickStudentIdCellSync_(2200103, ' 02200103 '), '02200103', 'pickStudentIdCellSync_(2200103, " 02200103 ")');
});

console.log(`\ntest-p2-fuzz-sync summary: ${passed} passed, ${failed} failed (total ${passed + failed})`);
process.exit(failed > 0 ? 1 : 0);
