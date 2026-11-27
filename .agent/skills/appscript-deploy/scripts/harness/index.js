/**
 * Shared Realistic Google Apps Script Test Harness (`scripts/harness/index.js`)
 * Enforces real GAS platform limits & semantics:
 *  - Contended LockService (`tryLock` returns false when held; supports contention latency hook)
 *  - Virtual-clock TTL CacheService + 100KB value limit throw + 21,600s max TTL cap
 *  - PropertiesService with 9KB per-property value limit throw (+ 500KB total quota)
 *  - Intl-backed `gasFormatDate` across IANA timezones + `Utilities.newBlob` UTF-8 bytes
 *  - `ContentService` + `doPost` / `doGet` end-to-end JSON execution
 *  - `FakeSheet` / `FakeSpreadsheet` with read/write telemetry, `deleteRows`, locale display overrides & error hooks
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const DEFAULT_TZ = 'Asia/Ho_Chi_Minh';
const CACHE_MAX_VALUE_BYTES = 100 * 1024; // 102,400 bytes (GAS CacheService limit)
const CACHE_MAX_TTL_SEC = 21600;          // 6 hours max TTL
const CACHE_DEFAULT_TTL_SEC = 600;        // 10 minutes default TTL
const PROPS_MAX_VALUE_BYTES = 9 * 1024;   // 9,216 bytes per property value
const PROPS_MAX_TOTAL_BYTES = 500 * 1024; // 500 KB total ScriptProperties

function findVersionedCodeFile(rootDir) {
  const files = fs.readdirSync(rootDir)
    .filter(f => /^code\d+\.\d+\.\d+\.text$/.test(f))
    .sort((a, b) => {
      const pa = a.match(/\d+/g).map(Number);
      const pb = b.match(/\d+/g).map(Number);
      return pa[0] - pb[0] || pa[1] - pb[1] || pa[2] - pb[2];
    });
  if (files.length === 0) {
    throw new Error('No code<X.Y.Z>.text found in ' + rootDir);
  }
  return files[files.length - 1];
}

function createVirtualClock(initialMs = Date.parse('2026-11-27T01:00:00Z')) {
  let nowMs = initialMs;
  class VirtualDate extends Date {
    constructor(...args) {
      if (args.length === 0) super(nowMs);
      else super(...args);
    }
    static now() { return nowMs; }
  }
  return {
    Date: VirtualDate,
    now: () => nowMs,
    set: (ms) => { nowMs = Number(ms); return nowMs; },
    advance: (deltaMs) => { nowMs += Number(deltaMs); return nowMs; }
  };
}

function gasFormatDate(d, tz, fmt) {
  const dt = (d && typeof d.getTime === 'function') ? new Date(d.getTime()) : new Date(d);
  if (isNaN(dt.getTime())) throw new Error('Invalid date passed to Utilities.formatDate: ' + d);
  const zone = tz || DEFAULT_TZ;
  const parts = {};
  new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    weekday: 'short'
  }).formatToParts(dt).forEach(p => { parts[p.type] = p.value; });
  const monShort = new Intl.DateTimeFormat('en-US', { timeZone: zone, month: 'short' }).format(dt);
  let offStr = '+00:00';
  try {
    const tzPart = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'shortOffset' })
      .formatToParts(dt).find(p => p.type === 'timeZoneName');
    const tzName = tzPart ? tzPart.value : '';
    const m = tzName.match(/GMT([+-])(\d{1,2})(?::?(\d{2}))?/);
    if (m) offStr = m[1] + String(m[2]).padStart(2, '0') + ':' + String(m[3] || '00').padStart(2, '0');
  } catch (e) {}

  if (fmt === 'u') {
    return String({ Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 }[parts.weekday] || 1);
  }
  if (fmt === 'H') return String(Number(parts.hour));
  if (fmt === "yyyy-MM-dd'T'HH:mm:ssXXX") return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}${offStr}`;
  if (fmt === "yyyy-MM-dd'T'HH:mm:ss") return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`;
  return String(fmt).replace(/'([^']*)'|yyyy|MMM|MM|dd|HH|mm|ss|XXX/g, (m, lit) => {
    if (lit !== undefined) return lit;
    return ({
      yyyy: parts.year,
      MMM: monShort,
      MM: parts.month,
      dd: parts.day,
      HH: parts.hour,
      mm: parts.minute,
      ss: parts.second,
      XXX: offStr
    })[m] || m;
  });
}

function createLockService(opts = {}) {
  let onTryLock = opts.onTryLock || null;
  const stats = { tryCalls: 0, acquired: 0, contended: 0, releases: 0 };

  function makeLockInstance() {
    let state = { heldBy: null };
    const inst = {
      _state: state,
      tryLock(timeoutMs) {
        stats.tryCalls++;
        if (typeof onTryLock === 'function') {
          onTryLock(timeoutMs, { heldBy: state.heldBy });
        }
        if (state.heldBy !== null) {
          stats.contended++;
          return false;
        }
        state.heldBy = 'SCRIPT';
        stats.acquired++;
        return true;
      },
      waitLock(timeoutMs) {
        if (!inst.tryLock(timeoutMs)) {
          throw new Error('Lock timeout after ' + timeoutMs + 'ms');
        }
      },
      releaseLock() {
        if (state.heldBy === 'SCRIPT') {
          state.heldBy = null;
          stats.releases++;
        }
      },
      hasLock() {
        return state.heldBy === 'SCRIPT';
      }
    };
    return inst;
  }

  const scriptLock = makeLockInstance();
  const docLock = makeLockInstance();
  const userLock = makeLockInstance();

  return {
    api: {
      getScriptLock: () => scriptLock,
      getDocumentLock: () => docLock,
      getUserLock: () => userLock
    },
    holdExternal(owner = 'EXTERNAL_SYNC') { scriptLock._state.heldBy = owner; },
    releaseExternal() { if (scriptLock._state.heldBy !== 'SCRIPT') scriptLock._state.heldBy = null; },
    isHeld: () => scriptLock._state.heldBy !== null,
    setOnTryLock(fn) { onTryLock = fn; },
    stats
  };
}

function createCacheService(clock, opts = {}) {
  const maxBytes = opts.maxValueBytes || CACHE_MAX_VALUE_BYTES;
  const entries = new Map(); // key -> { value: string, expiresAtMs: number, ttlSec: number }
  const stats = { gets: 0, hits: 0, misses: 0, puts: 0, oversizeThrows: 0 };

  function isAlive(key) {
    const item = entries.get(String(key));
    if (!item) return null;
    if (clock.now() >= item.expiresAtMs) {
      entries.delete(String(key));
      return null;
    }
    return item;
  }

  function putInternal(key, value, expirationInSeconds) {
    const k = String(key);
    if (k.length > 250) throw new Error('Argument too large: key');
    const str = String(value === undefined || value === null ? '' : value);
    const bytes = Buffer.byteLength(str, 'utf8');
    if (bytes > maxBytes) {
      stats.oversizeThrows++;
      throw new Error(`Argument too large: value (${bytes} bytes > ${maxBytes} bytes)`);
    }
    const rawTtl = expirationInSeconds === undefined ? CACHE_DEFAULT_TTL_SEC : Number(expirationInSeconds);
    const clampedTtl = Math.max(1, Math.min(CACHE_MAX_TTL_SEC, Math.floor(Number.isFinite(rawTtl) ? rawTtl : CACHE_DEFAULT_TTL_SEC)));
    entries.set(k, {
      value: str,
      bytes,
      ttlSec: clampedTtl,
      rawRequestedTtl: rawTtl,
      expiresAtMs: clock.now() + clampedTtl * 1000
    });
    stats.puts++;
  }

  const cacheObj = {
    get(key) {
      stats.gets++;
      const item = isAlive(key);
      if (!item) { stats.misses++; return null; }
      stats.hits++;
      return item.value;
    },
    getAll(keys) {
      const out = {};
      (keys || []).forEach(k => {
        stats.gets++;
        const item = isAlive(k);
        if (item) { stats.hits++; out[String(k)] = item.value; }
        else stats.misses++;
      });
      return out;
    },
    put(key, value, expirationInSeconds) {
      putInternal(key, value, expirationInSeconds);
    },
    putAll(values, expirationInSeconds) {
      Object.keys(values || {}).forEach(k => putInternal(k, values[k], expirationInSeconds));
    },
    remove(key) {
      entries.delete(String(key));
    },
    removeAll(keys) {
      (keys || []).forEach(k => entries.delete(String(k)));
    }
  };

  return {
    api: {
      getScriptCache: () => cacheObj,
      getDocumentCache: () => cacheObj,
      getUserCache: () => cacheObj
    },
    entries,
    stats,
    clearAll: () => entries.clear()
  };
}

function createPropertiesService(initialProps = {}, opts = {}) {
  const maxValBytes = opts.maxValueBytes || PROPS_MAX_VALUE_BYTES;
  const maxTotalBytes = opts.maxTotalBytes || PROPS_MAX_TOTAL_BYTES;
  const store = Object.assign({}, initialProps);
  const stats = { reads: 0, writes: 0, quotaThrows: 0 };

  function writeOne(k, v) {
    const key = String(k);
    const str = String(v === undefined || v === null ? '' : v);
    const valBytes = Buffer.byteLength(str, 'utf8');
    if (valBytes > maxValBytes) {
      stats.quotaThrows++;
      throw new Error(`Limit exceeded: Properties value size (${valBytes} > ${maxValBytes})`);
    }
    const prev = store[key];
    store[key] = str;
    const totalBytes = Object.keys(store).reduce((acc, kk) => acc + Buffer.byteLength(kk + store[kk], 'utf8'), 0);
    if (totalBytes > maxTotalBytes) {
      if (prev === undefined) delete store[key]; else store[key] = prev;
      stats.quotaThrows++;
      throw new Error(`Limit exceeded: Properties total storage (${totalBytes} > ${maxTotalBytes})`);
    }
    stats.writes++;
  }

  const propsObj = {
    getProperty(k) { stats.reads++; return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
    getProperties() { stats.reads++; return Object.assign({}, store); },
    getKeys() { return Object.keys(store); },
    setProperty(k, v) { writeOne(k, v); return propsObj; },
    setProperties(obj, deleteAllOthers) {
      if (deleteAllOthers) Object.keys(store).forEach(k => delete store[k]);
      Object.keys(obj || {}).forEach(k => writeOne(k, obj[k]));
      return propsObj;
    },
    deleteProperty(k) { delete store[k]; return propsObj; },
    deleteAllProperties() { Object.keys(store).forEach(k => delete store[k]); return propsObj; }
  };

  return {
    api: {
      getScriptProperties: () => propsObj,
      getDocumentProperties: () => propsObj,
      getUserProperties: () => propsObj
    },
    store,
    stats
  };
}

function createContentService() {
  const MimeType = { JSON: 'application/json', TEXT: 'text/plain', CSV: 'text/csv' };
  return {
    MimeType,
    createTextOutput(content = '') {
      let text = String(content);
      let mime = MimeType.TEXT;
      const out = {
        setContent(c) { text = String(c); return out; },
        append(c) { text += String(c); return out; },
        setMimeType(m) { mime = m; return out; },
        getContent() { return text; },
        getMimeType() { return mime; }
      };
      return out;
    }
  };
}

class FakeSheet {
  constructor(name, rows, opts = {}) {
    this.name = name;
    this.v = (rows || []).map(r => r.slice());
    this.bg = {};
    this.fg = {};
    this.fmt = {};
    this.colFmt = {};
    this.dispOverride = {}; // "r,c" -> display string (e.g. en-US "11/12/2026")
    this.hidden = false;
    this.locale = opts.locale || 'vi_VN';
    this.onWrite = null;
    this.beforeSetValues = null; // hook(sheet, r, c, nr, nc, vals) — can throw to simulate GAS failure
    this.stats = { getRangeCalls: 0, getValuesCalls: 0, rowsRead: 0, writeOps: 0, deleteRowsCalls: 0, deleteRowCalls: 0 };
  }
  getName() { return this.name; }
  isSheetHidden() { return this.hidden; }
  hideSheet() { this.hidden = true; return this; }
  showSheet() { this.hidden = false; return this; }
  setFrozenRows() { return this; }
  setFrozenColumns() { return this; }
  autoResizeColumns() { return this; }
  setTabColor() { return this; }
  setColumnWidth() { return this; }
  resetStats() {
    this.stats = { getRangeCalls: 0, getValuesCalls: 0, rowsRead: 0, writeOps: 0, deleteRowsCalls: 0, deleteRowCalls: 0 };
  }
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
    if (val.startsWith("'")) return val.slice(1);
    if (this._hasTextFmt(r, c)) return val;
    if (/^-?\d+(\.\d+)?$/.test(val) && (/^0\d+$/.test(val) || val.length < 15)) return Number(val);
    return val;
  }
  _get(r, c) {
    const x = (this.v[r - 1] || [])[c - 1];
    return x === undefined ? '' : x;
  }
  _getDisplay(r, c) {
    const key = r + ',' + c;
    if (Object.prototype.hasOwnProperty.call(this.dispOverride, key)) return this.dispOverride[key];
    const val = this._get(r, c);
    if (val === undefined || val === null || val === '') return '';
    if (val && typeof val.getTime === 'function') {
      const d = gasFormatDate(val, DEFAULT_TZ, 'dd/MM/yyyy');
      if (this.locale === 'en_US') {
        const [dd, mm, yyyy] = d.split('/');
        return `${Number(mm)}/${Number(dd)}/${yyyy}`;
      }
      return d;
    }
    return String(val);
  }
  _set(r, c, val) {
    while (this.v.length < r) this.v.push([]);
    const row = this.v[r - 1];
    while (row.length < c - 1) row.push('');
    if (typeof val === 'string' && val.startsWith("'")) {
      this.fmt[r + ',' + c] = '@';
    }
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
    return this;
  }
  deleteRow(r) {
    this.stats.deleteRowCalls++;
    if (r >= 1 && r <= this.v.length) this.v.splice(r - 1, 1);
    this._touch();
    return this;
  }
  deleteRows(rowPosition, howMany = 1) {
    this.stats.deleteRowsCalls++;
    if (rowPosition >= 1 && howMany > 0 && rowPosition <= this.v.length) {
      this.v.splice(rowPosition - 1, howMany);
    }
    this._touch();
    return this;
  }
  insertColumnBefore() { return this; }
  insertColumnAfter() { return this; }
  clearContents() {
    this.v.length = 0;
    this.bg = {};
    this.fg = {};
    this._touch();
    return this;
  }
  clearContent() { return this.clearContents(); }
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
        getDisplayValue() { return mCell ? sh._getDisplay(Number(mCell[2]), colNum(mCell[1])) : ''; },
        clearContent() { if (mCell) sh._set(Number(mCell[2]), colNum(mCell[1]), ''); sh._touch(); return rgA1; },
        clearContents() { return rgA1.clearContent(); },
        setFontColor() { return rgA1; },
        setFontWeight() { return rgA1; }
      };
      return rgA1;
    }
    sh.stats.getRangeCalls++;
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
        sh.stats.getValuesCalls++;
        sh.stats.rowsRead += nr;
        return grid((a, b) => sh._get(a, b));
      },
      getDisplayValues() {
        return grid((a, b) => sh._getDisplay(a, b));
      },
      getValue() { sh.stats.getValuesCalls++; sh.stats.rowsRead += 1; return sh._get(r, c); },
      getDisplayValue() { return sh._getDisplay(r, c); },
      getBackgrounds() { return grid((a, b) => sh.bg[a + ',' + b] || '#ffffff'); },
      getFontColors() { return grid((a, b) => sh.fg[a + ',' + b] || '#000000'); },
      setValues(vals) {
        if (typeof sh.beforeSetValues === 'function') {
          sh.beforeSetValues(sh, r, c, nr, nc, vals);
        }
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
      clearContents() { return rg.clearContent(); },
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
    const cells = (a1s || []).map(a => {
      const m = a.match(/^([A-Z]+)(\d+)$/);
      let col = 0;
      for (const ch of m[1]) col = col * 26 + (ch.charCodeAt(0) - 64);
      return [Number(m[2]), col];
    });
    const rl = {
      setValue(x) { cells.forEach(([a, b]) => sh._set(a, b, x)); sh._touch(); return rl; },
      setBackground(x) { cells.forEach(([a, b]) => { sh.bg[a + ',' + b] = x || '#ffffff'; }); sh._touch(); return rl; },
      setHorizontalAlignment() { return rl; }
    };
    return rl;
  }
}

function createMasterSpreadsheet(opts = {}) {
  const tz = opts.timeZone || DEFAULT_TZ;
  const locale = opts.locale || 'vi_VN';
  const center = opts.center || { lat: 10.762622, lng: 106.660172 };
  const classes = opts.classes || [{ id: 'C1', name: 'Class C1', secret: 'QR_C1_SEC', radius: 100, presentMins: 3, lateMins: 15, regOpen: 'YES' }];
  const rosters = opts.rosters || { C1: [{ id: '0012345', name: 'Nguyen Van A' }] };

  const dashSheet = new FakeSheet('Setup_&_Dashboard', [['Key', 'Val'], ['Lecturer', 'Prof. Test'], ['C3', '']], { locale });
  const origGetRange = dashSheet.getRange.bind(dashSheet);
  dashSheet.getRange = function(r, ...rest) {
    if (r === 'B2') return { getValue: () => 'Prof. Test', setValue: () => {} };
    if (r === 'C9') return { clearContent: () => {}, clearContents: () => {}, getValue: () => '', setValue: () => {} };
    return origGetRange(r, ...rest);
  };

  const cfgRows = [['Class_ID', 'Class_Name', 'Active_QR_Secret', 'Room_Lat', 'Room_Lng', 'Radius_Meters', 'Present_Mins', 'Late_Mins', 'Registration_Open']];
  classes.forEach(c => {
    cfgRows.push([c.id, c.name || c.id, c.secret || ('QR_' + c.id), c.lat ?? center.lat, c.lng ?? center.lng, c.radius ?? 100, c.presentMins ?? 3, c.lateMins ?? 15, c.regOpen || 'YES']);
  });

  const devTab = new FakeSheet('Device_Registry', [['Student_ID', 'Canonical_Name', 'Credential_Verifier', 'Registered_At', 'Status', 'Reset_Count', 'Last_Reset_At']], { locale });
  devTab.colFmt[1] = '@';
  const attTab = new FakeSheet('Attendance_Log', [['Attendance_ID', 'Request_ID', 'Session_ID', 'Class_ID', 'Student_ID', 'Status', 'Recorded_At', 'Distance_m', 'Accuracy_m', 'Source']], { locale });
  attTab.colFmt[5] = '@';
  const sesTab = new FakeSheet('Sessions_Log', [['Session_ID', 'Class_ID', 'Session_Label', 'Opened_At', 'Present_Until', 'Closes_At', 'Closed_Manually_At', 'Room_Lat', 'Room_Lng', 'Radius_m', 'QR_Mode']], { locale });
  const auditTab = new FakeSheet('Audit_Log', [['Timestamp', 'Actor', 'Action', 'Target', 'Details']], { locale });
  const pinTab = new FakeSheet('Pin_Check_Log', [['Timestamp', 'Session_ID', 'Class_ID', 'Student_ID', 'Submitted_PIN', 'Server_Bucket', 'Student_Bucket', 'Offset_Into_Bucket_ms', 'Delta_Ms', 'PIN_Grace_Ms', 'Result']], { locale });

  const sheets = [
    dashSheet,
    new FakeSheet('Classes_Config', cfgRows, { locale }),
    devTab,
    sesTab,
    attTab,
    auditTab,
    pinTab
  ];

  Object.keys(rosters).forEach(cid => {
    const sh = new FakeSheet(cid, [['No.', 'Student_ID', 'Full_Name', 'Total_Present', 'Total_Late']], { locale });
    sh.colFmt[2] = '@';
    (rosters[cid] || []).forEach((s, i) => {
      sh.v.push([i + 1, s.id, s.name, 0, 0]);
    });
    sheets.push(sh);
  });

  const ss = {
    sheets,
    getId: () => opts.id || 'SS_HARNESS_MASTER',
    getName: () => opts.name || 'CCS_Harness_Master',
    getSpreadsheetLocale: () => locale,
    getSpreadsheetTimeZone: () => tz,
    getSheets: () => sheets.slice(),
    getSheetByName: n => sheets.find(s => s.name === n) || null,
    insertSheet(n) {
      const s = new FakeSheet(n, [], { locale });
      sheets.push(s);
      return s;
    },
    deleteSheet(sh) {
      const i = sheets.indexOf(sh);
      if (i >= 0) sheets.splice(i, 1);
    }
  };

  return ss;
}

function createGasRuntime(opts = {}) {
  const rootDir = opts.rootDir || path.resolve(__dirname, '../../../../..');
  const tz = opts.timeZone || DEFAULT_TZ;
  const clock = opts.clock || createVirtualClock(opts.initialMs);
  const lock = createLockService(opts.lockOpts || {});
  const cache = createCacheService(clock, opts.cacheOpts || {});
  const props = createPropertiesService(Object.assign({
    INSTALLATION_ID: 'INST_HARNESS_01',
    TEACHER_MASTER_KEY: 'HARNESS_MASTER_KEY_2026'
  }, opts.initialProps || {}), opts.propsOpts || {});
  const contentService = createContentService();
  const ss = opts.ss || createMasterSpreadsheet(opts.sheetOpts || {});
  const uiAlerts = [];

  const uiMock = {
    ButtonSet: { OK: 'OK', YES_NO: 'YES_NO', OK_CANCEL: 'OK_CANCEL' },
    Button: { OK: 'OK', YES: 'YES', NO: 'NO', CANCEL: 'CANCEL' },
    alert(title, prompt, buttons) {
      uiAlerts.push({ title, prompt, buttons });
      return opts.uiAlertResponse || 'YES';
    },
    showModalDialog() {},
    createMenu() {
      const m = { addItem: () => m, addSeparator: () => m, addSubMenu: () => m, addToUi: () => {} };
      return m;
    }
  };

  const utilitiesApi = {
    Charset: { UTF_8: 'UTF-8' },
    DigestAlgorithm: { SHA_256: 'SHA_256' },
    formatDate: (d, zone, fmt) => gasFormatDate(d, zone || tz, fmt),
    computeDigest(alg, val) {
      const buf = crypto.createHash('sha256').update(String(val), 'utf8').digest();
      return Array.from(buf).map(b => (b > 127 ? b - 256 : b));
    },
    base64EncodeWebSafe: (str) => Buffer.from(String(str), 'utf8').toString('base64url'),
    base64DecodeWebSafe: (b64) => Array.from(Buffer.from(String(b64), 'base64url')),
    newBlob(str) {
      const buf = Buffer.from(String(str === undefined || str === null ? '' : str), 'utf8');
      return {
        getBytes: () => Array.from(buf),
        getDataAsString: () => buf.toString('utf8')
      };
    },
    getUuid: () => crypto.randomUUID(),
    sleep: (ms) => { clock.advance(Number(ms) || 0); }
  };

  const ctx = vm.createContext({
    console, Math, Number, String, JSON, Array, Object, Boolean, Set, Map, Error, RegExp,
    isFinite, isNaN, parseInt, parseFloat, encodeURIComponent, decodeURIComponent, Buffer,
    Date: clock.Date,
    CacheService: cache.api,
    PropertiesService: props.api,
    LockService: lock.api,
    ContentService: contentService,
    Utilities: utilitiesApi,
    Logger: { log() {}, getLog: () => '', clear() {} },
    Session: {
      getScriptTimeZone: () => tz,
      getEffectiveUser: () => ({ getEmail: () => 'lecturer@harness.edu' })
    },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ss,
      openById: (id) => (opts.openById ? opts.openById(id) : ss),
      getUi: () => uiMock,
      flush: () => {}
    },
    ScriptApp: {
      getProjectTriggers: () => [],
      newTrigger: () => ({ timeBased: () => ({ everyMinutes: () => ({ create: () => {} }), everyHours: () => ({ create: () => {} }) }) }),
      deleteTrigger: () => {},
      getService: () => ({ getUrl: () => 'https://script.google.com/macros/s/AKfycbyzXVAiaDpcvV4e8upgie6-yM_p7GOgjF5RhP3wmii6Hnx4s5xQZaPweZiPtbBYpO8q/exec' })
    },
    DriveApp: opts.driveApp || {
      getFilesByName: () => ({ hasNext: () => false, next: () => null }),
      getFileById: () => ({ getLastUpdated: () => new clock.Date(), makeCopy: () => ({ getName: () => 'Backup' }) })
    },
    MailApp: opts.mailApp || { sendEmail: () => {}, getRemainingDailyQuota: () => 100 },
    CalendarApp: { getDefaultCalendar: () => null }
  });

  if (opts.loadBackend !== false) {
    const codeFile = opts.codeFile || findVersionedCodeFile(rootDir);
    const codeSrc = opts.codeSrc || fs.readFileSync(path.join(rootDir, codeFile), 'utf8');
    vm.runInContext(codeSrc, ctx, { filename: codeFile });
  }
  if (opts.loadSync) {
    const syncSrc = opts.syncSrc || fs.readFileSync(path.join(rootDir, 'sync.txt'), 'utf8');
    vm.runInContext(syncSrc, ctx, { filename: 'sync.txt' });
  }

  function callDoPost(payload) {
    const raw = typeof payload === 'string' ? payload : JSON.stringify(payload);
    const out = ctx.doPost({ postData: { contents: raw, type: 'application/json' } });
    assertTextOutput(out);
    return JSON.parse(out.getContent());
  }

  function callDoGet(parameter = {}) {
    const out = ctx.doGet({ parameter });
    assertTextOutput(out);
    return JSON.parse(out.getContent());
  }

  return { ctx, clock, lock, cache, props, ss, uiAlerts, callDoPost, callDoGet };
}

function assertTextOutput(out) {
  if (!out || typeof out.getContent !== 'function' || typeof out.getMimeType !== 'function') {
    throw new Error('Expected ContentService TextOutput, got: ' + typeof out);
  }
  if (out.getMimeType() !== 'application/json') {
    throw new Error('Expected application/json MimeType, got: ' + out.getMimeType());
  }
}

module.exports = {
  CACHE_MAX_VALUE_BYTES,
  CACHE_MAX_TTL_SEC,
  PROPS_MAX_VALUE_BYTES,
  findVersionedCodeFile,
  createVirtualClock,
  gasFormatDate,
  createLockService,
  createCacheService,
  createPropertiesService,
  createContentService,
  FakeSheet,
  createMasterSpreadsheet,
  createGasRuntime
};
