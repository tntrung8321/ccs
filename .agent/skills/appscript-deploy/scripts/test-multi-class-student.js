/**
 * Test Suite for CCS v3.14.1: Dynamic Multi-Class Student & 6 Edge Fixes.
 * Covers all 7 core scenarios + all 6 edge cases against real backend & frontend code.
 */
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '../../../..');
const codeFiles = fs.readdirSync(ROOT).filter(f => /^code\d+\.\d+\.\d+\.text$/.test(f));
assert.strictEqual(codeFiles.length, 1, 'Expected exactly 1 code<X.Y.Z>.text at repo root, found: ' + JSON.stringify(codeFiles));
const backendPath = path.join(ROOT, codeFiles[0]);
const backendSrc = fs.readFileSync(backendPath, 'utf8');
const syncSrc = fs.readFileSync(path.join(ROOT, 'sync.txt'), 'utf8');
const rulesSrc = fs.readFileSync(path.join(ROOT, 'js/attendance-rules.js'), 'utf8');
const scheduleSrc = fs.readFileSync(path.join(ROOT, 'js/schedule-config.js'), 'utf8');
const studentSrc = fs.readFileSync(path.join(ROOT, 'js/student.js'), 'utf8');
const teacherSrc = fs.readFileSync(path.join(ROOT, 'js/teacher.js'), 'utf8');
const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const changelogMd = fs.readFileSync(path.join(ROOT, 'changelog.md'), 'utf8');

const sha256 = s => crypto.createHash('sha256').update(String(s)).digest('hex');
const GOOD_CRED = 'CRED_MULTI_CLASS_TEST_998877665544';
const ALT_CRED = 'CRED_ALT_DEVICE_TEST_112233445566';

function check(name, fn) {
  try {
    const r = fn();
    if (r && typeof r.then === 'function') {
      return r.then(() => console.log('  PASS:', name));
    }
    console.log('  PASS:', name);
    return Promise.resolve();
  } catch (e) {
    console.error('  FAIL:', name);
    throw e;
  }
}

// ============================================================================
// BACKEND VM HARNESS
// ============================================================================
function buildBackendEnv(opts = {}) {
  const cacheStore = {};
  const cache = {
    get: k => (k in cacheStore ? cacheStore[k] : null),
    put: (k, v) => { cacheStore[k] = String(v); },
    remove: k => { delete cacheStore[k]; },
    removeAll: ks => (ks || []).forEach(k => delete cacheStore[k])
  };
  const propsStore = Object.assign({ INSTALLATION_ID: 'INST_TEST' }, opts.props || {});
  const devRows = (opts.devices || []).map(r => r.slice());
  const sesRows = (opts.sessions || []).map(r => r.slice());
  const attRows = (opts.attendance || []).map(r => r.slice());

  function makeSheet(rows, cols) {
    const colFmts = {};
    return {
      colFmts,
      getLastRow: () => rows.length + 1,
      getLastColumn: () => cols,
      getRange: (r, c, nr, nc) => ({
        setNumberFormat: f => { colFmts[String(r) + ',' + String(c || '')] = f; return {}; },
        getValue: () => (rows[r - 2] && rows[r - 2][c - 1] !== undefined ? rows[r - 2][c - 1] : ''),
        setValue: v => {
          while (rows.length <= r - 2) rows.push([]);
          rows[r - 2][c - 1] = v;
        },
        setValues: vals => {
          (vals || []).forEach((vr, i) => {
            while (rows.length <= r - 2 + i) rows.push([]);
            vr.forEach((v, j) => { rows[r - 2 + i][c - 1 + j] = v; });
          });
        },
        getValues: () => {
          const out = [];
          for (let i = 0; i < (nr || 1); i++) {
            const row = rows[r - 2 + i] || [];
            const slice = [];
            for (let j = 0; j < (nc || 1); j++) slice.push(row[c - 1 + j] !== undefined ? row[c - 1 + j] : '');
            out.push(slice);
          }
          return out;
        }
      }),
      appendRow: row => rows.push(row.slice())
    };
  }

  const dashSheet = { getRange: cell => ({ getValue: () => (cell === 'B2' ? 'Lecturer Test' : '') }) };
  const devSheet = makeSheet(devRows, 7);
  const sesSheet = makeSheet(sesRows, 11);
  const attSheet = makeSheet(attRows, 14);
  const auditRows = [];
  const auditSheet = makeSheet(auditRows, 6);

  const ss = {
    getSheetByName: name => {
      if (name === 'Setup_&_Dashboard') return dashSheet;
      if (name === 'Device_Registry') return devSheet;
      if (name === 'Sessions_Log') return sesSheet;
      if (name === 'Attendance_Log') return attSheet;
      if (name === 'Audit_Log') return auditSheet;
      return null;
    }
  };

  const ctx = vm.createContext({
    CacheService: { getScriptCache: () => cache },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) },
    SpreadsheetApp: { flush: () => {}, getActiveSpreadsheet: () => ss },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: k => (k in propsStore ? propsStore[k] : null),
        setProperty: (k, v) => { propsStore[k] = String(v); },
        getProperties: () => Object.assign({}, propsStore)
      })
    },
    Utilities: {
      formatDate: (d, tz, fmt) => {
        const dt = new Date((d instanceof Date ? d.getTime() : Number(d)) + 7 * 3600 * 1000);
        const y = dt.getUTCFullYear();
        const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
        const day = String(dt.getUTCDate()).padStart(2, '0');
        const hh = String(dt.getUTCHours()).padStart(2, '0');
        const mm = String(dt.getUTCMinutes()).padStart(2, '0');
        const ss2 = String(dt.getUTCSeconds()).padStart(2, '0');
        if (fmt === 'yyyy-MM-dd') return `${y}-${m}-${day}`;
        if (fmt === 'HH:mm:ss') return `${hh}:${mm}:${ss2}`;
        return `${y}-${m}-${day} ${hh}:${mm}:${ss2}`;
      },
      computeDigest: (_alg, str) => {
        const buf = crypto.createHash('sha256').update(String(str)).digest();
        return Array.from(buf, b => (b > 127 ? b - 256 : b));
      },
      DigestAlgorithm: { SHA_256: 'SHA_256' },
      Charset: { UTF_8: 'UTF_8' }
    },
    console
  });
  vm.runInContext(backendSrc, ctx);

  const classesMap = opts.classesMap || {
    C1: { classId: 'C1', className: 'Class One', rowIndex: 2, regOpen: true, roomLat: 10.8, roomLng: 106.6, radiusMeters: 100 },
    C2: { classId: 'C2', className: 'Class Two', rowIndex: 3, regOpen: true, roomLat: 10.8, roomLng: 106.6, radiusMeters: 100 },
    C3: { classId: 'C3', className: 'Class Three', rowIndex: 4, regOpen: true, roomLat: 10.8, roomLng: 106.6, radiusMeters: 100 }
  };
  const rosters = opts.rosters || {
    C1: { S001: { studentId: 'S001', fullName: 'Student One' } },
    C2: {},
    C3: { S001: { studentId: 'S001', fullName: 'Student One' } }
  };
  const rosterCalls = {};
  ctx.__rosterCalls = rosterCalls;
  ctx.__classesMap = classesMap;
  ctx.__rosters = rosters;
  ctx.__statsStub = opts.statsStub || {
    C1: { presentCount: 1, lateCount: 0, excusedCount: 0, absentCount: 0, history: [] },
    C2: { presentCount: 9, lateCount: 0, excusedCount: 0, absentCount: 0, history: [] },
    C3: { presentCount: 2, lateCount: 0, excusedCount: 0, absentCount: 0, history: [] }
  };

  vm.runInContext(`
    jsonResponse = o => o;
    getClassesMap = () => __classesMap;
    getClassRosterMap = (_ss, cid) => {
      __rosterCalls[cid] = (__rosterCalls[cid] || 0) + 1;
      return __rosters[cid] || {};
    };
    getTodayCalendarEventsCached = () => [];
    getStoredClassSchedulesMap = () => ({});
    getActiveGroupSplitForClass_ = cid => ({ splitId: 'G_' + cid });
    getStudentAttendanceStatsMap = (_ss, _sid, classIds) => {
      const out = {};
      (classIds || []).forEach(cid => { if (__statsStub[cid]) out[cid] = __statsStub[cid]; });
      return out;
    };
  `, ctx);

  if (opts.overrideAfter) {
    vm.runInContext(opts.overrideAfter, ctx);
  }
  return { ctx, ss, cacheStore, cache, rosterCalls, devRows, sesRows, attRows };
}

// ============================================================================
// FRONTEND VM HARNESS (loads real js/attendance-rules.js, schedule-config.js, student.js)
// ============================================================================
function makeElement(id, tag = 'div') {
  const listeners = {};
  let _value = '';
  let _innerHTML = '';
  const el = {
    id,
    tagName: tag.toUpperCase(),
    className: '',
    disabled: false,
    readOnly: false,
    textContent: '',
    options: [],
    style: {},
    dataset: {},
    classList: {
      _set: new Set(),
      add(...cs) { cs.forEach(c => this._set.add(c)); },
      remove(...cs) { cs.forEach(c => this._set.delete(c)); },
      toggle(c, force) {
        if (force === undefined) {
          if (this._set.has(c)) { this._set.delete(c); return false; }
          this._set.add(c); return true;
        }
        if (force) this._set.add(c); else this._set.delete(c);
        return Boolean(force);
      },
      contains(c) { return this._set.has(c); }
    },
    get value() { return _value; },
    set value(v) {
      const s = String(v === undefined || v === null ? '' : v);
      if (el.tagName === 'SELECT') {
        const match = el.options.find(o => o.value === s);
        _value = match ? s : (el.options[0] ? el.options[0].value : '');
      } else {
        _value = s;
      }
    },
    get innerHTML() { return _innerHTML; },
    set innerHTML(html) {
      _innerHTML = String(html || '');
      if (el.tagName === 'SELECT') {
        el.options = [];
        const re = /<option\s+value="([^"]*)"([^>]*)>([\s\S]*?)<\/option>/gi;
        let m;
        while ((m = re.exec(_innerHTML)) !== null) {
          el.options.push({
            value: m[1],
            selected: /\bselected\b/i.test(m[2]),
            text: m[3]
          });
        }
        const selOpt = el.options.find(o => o.selected) || el.options[0];
        _value = selOpt ? selOpt.value : '';
      }
    },
    focus() {},
    addEventListener(ev, fn) { (listeners[ev] = listeners[ev] || []).push(fn); },
    dispatchEvent(ev) { (listeners[ev] || []).forEach(fn => fn()); },
    onchange: null
  };
  return el;
}

function buildFrontendEnv(opts = {}) {
  const localMap = Object.assign({}, opts.localStorage || {});
  const sessionMap = Object.assign({}, opts.sessionStorage || {});
  let cookieJar = opts.cookie || '';
  const idbData = Object.assign({}, opts.idbData || {});
  const idbWrites = [];
  const callBackendLog = [];

  const elements = {
    'sel-student-inst': makeElement('sel-student-inst', 'select'),
    'lbl-student-inst': makeElement('lbl-student-inst', 'label'),
    'sel-student-class': makeElement('sel-student-class', 'select'),
    'stu-schedule-hint': makeElement('stu-schedule-hint', 'div'),
    'stu-bound-info': makeElement('stu-bound-info', 'div'),
    'student-has-courses': makeElement('student-has-courses', 'div'),
    'student-no-courses': makeElement('student-no-courses', 'div'),
    'box-add-course': makeElement('box-add-course', 'div'),
    'inp-student-id': makeElement('inp-student-id', 'input'),
    'lbl-student-id': makeElement('lbl-student-id', 'label'),
    'btn-submit-onboard': makeElement('btn-submit-onboard', 'button'),
    'onboard-compact-rules': makeElement('onboard-compact-rules', 'div'),
    'stu-p2-pin-box': makeElement('stu-p2-pin-box', 'div'),
    'stu-p2-pin-gps-banner': makeElement('stu-p2-pin-gps-banner', 'div'),
    'inp-stu-pin10': makeElement('inp-stu-pin10', 'input'),
    'stu-p2-pin-slots-wrap': makeElement('stu-p2-pin-slots-wrap', 'div'),
    'btn-start-checkin': makeElement('btn-start-checkin', 'button'),
    'gps-dot': makeElement('gps-dot', 'span'),
    'gps-readout': makeElement('gps-readout', 'span'),
    'checkin-inline-status': makeElement('checkin-inline-status', 'div'),
    'student-today-receipt': makeElement('student-today-receipt', 'div'),
    'stu-att-summary-card': makeElement('stu-att-summary-card', 'div'),
    'stu-group-card': makeElement('stu-group-card', 'div')
  };
  for (let i = 0; i < 4; i++) elements['stu-pin-slot-' + i] = makeElement('stu-pin-slot-' + i, 'div');
  elements['stu-p2-pin-box'].classList.add('hidden');
  elements['student-today-receipt'].classList.add('hidden');

  const doc = {
    hidden: false,
    activeElement: null,
    getElementById: id => elements[id] || null,
    createElement: tag => makeElement('anon', tag),
    addEventListener: () => {},
    get cookie() { return cookieJar; },
    set cookie(str) {
      const part = String(str || '').split(';')[0];
      const eqIdx = part.indexOf('=');
      if (eqIdx > 0) {
        const k = part.slice(0, eqIdx).trim();
        const v = part.slice(eqIdx + 1);
        const existing = cookieJar ? cookieJar.split('; ').filter(Boolean) : [];
        const map = {};
        existing.forEach(kv => {
          const i = kv.indexOf('=');
          if (i > 0) map[kv.slice(0, i)] = kv.slice(i + 1);
        });
        map[k] = v;
        cookieJar = Object.keys(map).map(key => key + '=' + map[key]).join('; ');
      }
    }
  };

  const win = {
    location: { search: '' },
    navigator: { userAgent: 'Mozilla/5.0 TestBrowser', platform: 'Win32' },
    screen: { width: 390, height: 844, colorDepth: 24 },
    devicePixelRatio: 2,
    crypto: {
      getRandomValues: arr => {
        for (let i = 0; i < arr.length; i++) arr[i] = (i * 17 + 42) % 256;
        return arr;
      }
    },
    localStorage: {
      getItem: k => (k in localMap ? localMap[k] : null),
      setItem: (k, v) => { localMap[k] = String(v); },
      removeItem: k => { delete localMap[k]; }
    },
    sessionStorage: {
      getItem: k => (k in sessionMap ? sessionMap[k] : null),
      setItem: (k, v) => { sessionMap[k] = String(v); },
      removeItem: k => { delete sessionMap[k]; }
    },
    addEventListener: () => {},
    setTimeout,
    clearTimeout,
    setInterval: () => 0,
    clearInterval: () => {}
  };
  win.window = win;
  win.document = doc;
  win.console = console;
  win.Intl = Intl;
  win.URLSearchParams = URLSearchParams;
  win.Set = Set;
  win.Date = Date;
  win.Math = Math;
  win.JSON = JSON;
  win.Array = Array;
  win.Object = Object;
  win.String = String;
  win.Number = Number;
  win.Boolean = Boolean;
  win.RegExp = RegExp;
  win.Promise = Promise;

  const ctx = vm.createContext(win);
  vm.runInContext(rulesSrc, ctx);
  vm.runInContext(scheduleSrc, ctx);
  vm.runInContext(studentSrc, ctx);

  // Wire vault & network stubs if provided
  ctx.__idbData = idbData;
  ctx.__idbWrites = idbWrites;
  ctx.__callBackendLog = callBackendLog;
  ctx.__callBackendImpl = opts.callBackend || (async () => ({ ok: true, code: 'PONG', classes: [] }));

  vm.runInContext(`
    writeCcsIdbVault_ = async data => {
      Object.assign(__idbData, data || {});
      __idbWrites.push(Object.assign({}, data || {}));
      return true;
    };
    readCcsIdbVault_ = async () => Object.assign({}, __idbData);
    callBackend = async (url, payload, retries) => {
      __callBackendLog.push({ url, payload, retries });
      return await __callBackendImpl(url, payload, retries);
    };
    evaluateStudentAntiCheat = () => ({ browserOk: true, isInApp: false, isPrivate: false, mockSuspect: false, mockReason: '' });
    getAccuratePosition = async () => ({ coords: { latitude: 10.8, longitude: 106.6, accuracy: 12 } });
    sampleGpsReadings = async pos => [pos];
    inspectGpsForSpoofing = () => ({ hardBlock: false, suspect: false, reason: '' });
    renderStudentAttendanceSummary = () => {};
    showStatus = (msg, type, target) => { ctx_lastStatus = { msg, type, target }; };
    hideStatus = () => {};
    pulseButtonConfirm = () => {};
  `, ctx);

  if (opts.ensureVaultFn) {
    ctx.ensureDeviceVaultReady = opts.ensureVaultFn(ctx);
  }

  return { ctx, elements, localMap, idbData, idbWrites, callBackendLog, getCookie: () => cookieJar };
}

// ============================================================================
// RUN ALL TESTS (7 CORE + 6 EDGE)
// ============================================================================
(async () => {
  console.log('--- Core Scenario 1: Authed PING returns enrolledClassIds & scoped studentStats (0 extra reads) ---');
  await check('Authed PING collects enrolledClassIds inside existing roster check & scopes studentStats', () => {
    const env = buildBackendEnv({
      devices: [['S001', 'Student One', sha256(GOOD_CRED), '', 'ACTIVE', 0, '']]
    });
    const res = env.ctx.handlePing(env.ss, { studentId: 'S001', credential: GOOD_CRED });
    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.studentAuth, true);
    assert.deepStrictEqual(Array.from(res.enrolledClassIds), ['C1', 'C3']);
    assert.deepStrictEqual(Object.keys(res.studentStats).sort(), ['C1', 'C3']);
    assert.ok(!('C2' in res.studentStats), 'studentStats must exclude non-enrolled C2');
    assert.strictEqual(env.rosterCalls.C1, 1, 'C1 roster read once');
    assert.strictEqual(env.rosterCalls.C2, 1, 'C2 roster read once');
    assert.strictEqual(env.rosterCalls.C3, 1, 'C3 roster read once');
    const c1 = res.classes.find(c => c.classId === 'C1');
    const c2 = res.classes.find(c => c.classId === 'C2');
    const c3 = res.classes.find(c => c.classId === 'C3');
    assert.ok('activeGroupSplit' in c1 && 'activeGroupSplit' in c3);
    assert.ok(!('activeGroupSplit' in c2));
  });

  console.log('--- Core Scenario 2: Unauthed PING hides enrolledClassIds ---');
  await check('Unauthed / wrong-cred / REVOKED PING never exposes enrolledClassIds', () => {
    const env = buildBackendEnv({
      devices: [
        ['S001', 'Student One', sha256(GOOD_CRED), '', 'ACTIVE', 0, ''],
        ['S002', 'Student Two', sha256(ALT_CRED), '', 'REVOKED', 0, '']
      ]
    });
    const rAnon = env.ctx.handlePing(env.ss, {});
    assert.strictEqual(rAnon.studentAuth, false);
    assert.ok(!('enrolledClassIds' in rAnon));
    assert.ok(!('studentStats' in rAnon));

    const rWrong = env.ctx.handlePing(env.ss, { studentId: 'S001', credential: 'bad_cred_xxxxxxxxxxxxxxxxxxxx' });
    assert.strictEqual(rWrong.studentAuth, false);
    assert.ok(!('enrolledClassIds' in rWrong));

    const rRevoked = env.ctx.handlePing(env.ss, { studentId: 'S002', credential: ALT_CRED });
    assert.strictEqual(rRevoked.studentAuth, false);
    assert.ok(!('enrolledClassIds' in rRevoked));
  });

  console.log('--- Core Scenario 3: ERR_PIN_REQUIRED returns classId + className ---');
  await check('handleStudentCheckIn ERR_PIN_REQUIRED returns smart-fallback classId & className', () => {
    const now = Date.now();
    const env = buildBackendEnv({
      devices: [['S001', 'Student One', sha256(GOOD_CRED), '', 'ACTIVE', 0, '']],
      rosters: {
        C1: { S001: { studentId: 'S001', fullName: 'Student One' } },
        C2: { S001: { studentId: 'S001', fullName: 'Student One' } }
      },
      sessions: [
        ['SES_C2_R2', 'C2', 'R2', new Date(now - 60000), new Date(now + 300000), new Date(now + 600000), '', 10.8, 106.6, 100, 'PIN_10S']
      ],
      overrideAfter: `isRound2Session_ = () => true;`
    });
    const res = env.ctx.handleStudentCheckIn(env.ss, {
      studentId: 'S001',
      classId: '',
      credential: GOOD_CRED,
      qrPayload: 'BUTTON_GPS_CHECKIN',
      requestId: 'REQ_PIN_1',
      lat: 10.8,
      lng: 106.6,
      accuracy: 10
    }, now);
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.code, 'ERR_PIN_REQUIRED');
    assert.strictEqual(res.classId, 'C2');
    assert.strictEqual(res.className, 'Class Two');
    assert.strictEqual(res.round, 2);
    assert.strictEqual(res.sessionId, 'SES_C2_R2');
    assert.strictEqual(res.qrMode, 'PIN_10S');
  });

  console.log('--- Core Scenario 4: resolveActiveClassBySchedule single vs >=2 open vs MULTIPLE_OPEN ---');
  await check('resolveActiveClassBySchedule handles 1 open, >=2 open narrowed by schedule, and MULTIPLE_OPEN', () => {
    const env = buildBackendEnv({ devices: [] }); // unused, using frontend env below
    void env;
    const fe = buildFrontendEnv();
    const resolve = fe.ctx.resolveActiveClassBySchedule;

    // 4a. Exactly 1 open -> OPEN_SESSION
    const oneOpen = resolve([
      { classId: 'C1', className: 'L1', sessionOpenNow: false },
      { classId: 'C2', className: 'L2', sessionOpenNow: true }
    ], new Date(2026, 10, 23, 14, 0));
    assert.strictEqual(oneOpen.matchedClassId, 'C2');
    assert.strictEqual(oneOpen.source, 'OPEN_SESSION');
    assert.strictEqual(oneOpen.isOffHours, false);

    // 4b. >=2 open (C1, C2), C3 closed even though C3 matches calendar; C2 matches sheet period -> narrows to C2
    // Monday 2026-11-23 07:30 (period 123 => 07:00-09:30, day 1 = Mon/T2)
    fe.ctx.window.liveServerSchedule = {
      calendarEvents: [{ classId: 'C3', startTime: '07:00', endTime: '09:30' }],
      classSchedules: {}
    };
    const twoOpenNarrowed = resolve([
      { classId: 'C1', className: 'L1 (456 T2)', sessionOpenNow: true },
      { classId: 'C2', className: 'L2 (123 T2)', sessionOpenNow: true },
      { classId: 'C3', className: 'L3 (123 T2)', sessionOpenNow: false }
    ], new Date(2026, 10, 23, 7, 30));
    assert.strictEqual(twoOpenNarrowed.matchedClassId, 'C2');
    assert.strictEqual(twoOpenNarrowed.source, 'SHEET_PERIODS');
    assert.strictEqual(twoOpenNarrowed.isOffHours, false);

    // 4c. >=2 open (C1, C2), Calendar matches C3 (closed), neither C1 nor C2 matches schedule -> MULTIPLE_OPEN
    const multiOpen = resolve([
      { classId: 'C1', className: 'L1 (789 T4)', sessionOpenNow: true },
      { classId: 'C2', className: 'L2 (10-12 T5)', sessionOpenNow: true },
      { classId: 'C3', className: 'L3 (123 T2)', sessionOpenNow: false }
    ], new Date(2026, 10, 23, 7, 30));
    assert.strictEqual(multiOpen.matchedClassId, '');
    assert.strictEqual(multiOpen.matchedClass, null);
    assert.strictEqual(multiOpen.source, 'MULTIPLE_OPEN');
    assert.strictEqual(multiOpen.isOffHours, false);
  });

  console.log('--- Core Scenario 5: syncStudentLiveScheduleFromServer awaits Vault, rebuilds enrolledClasses, syncs 3 layers ---');
  await check('syncStudentLiveScheduleFromServer awaits ensureDeviceVaultReady, rebuilds enrolledClasses & syncs 3 layers', async () => {
    let vaultResolved = false;
    const vaultedProfiles = {
      INST_1: {
        installationId: 'INST_1',
        lecturerName: 'Dr Test',
        apiUrl: 'https://script.google.com/macros/s/AKfycbyzXVAiaDpcvV4e8upgie6-yM_p7GOgjF5RhP3wmii6Hnx4s5xQZaPweZiPtbBYpO8q/exec',
        studentId: 'S001',
        fullName: 'Student One',
        enrolledClasses: [
          { classId: 'C1', className: 'Old C1' },
          { classId: 'C2', className: 'Dropped C2' }
        ]
      }
    };
    const fe = buildFrontendEnv({
      ensureVaultFn: ctx => async () => {
        await new Promise(r => setTimeout(r, 15));
        ctx.safeSetLocal('cc_student_profiles', JSON.stringify(vaultedProfiles));
        ctx.safeSetLocal('cc_active_inst', 'INST_1');
        ctx.safeSetLocal('cc_device_cred', GOOD_CRED);
        vaultResolved = true;
        return true;
      },
      callBackend: async (_url, payload) => {
        assert.strictEqual(vaultResolved, true, 'ensureDeviceVaultReady MUST resolve before PING');
        assert.strictEqual(payload.studentId, 'S001');
        assert.strictEqual(payload.credential, GOOD_CRED);
        return {
          ok: true,
          code: 'PONG',
          studentAuth: true,
          enrolledClassIds: ['C1', 'C3'],
          classes: [
            { classId: 'C1', className: 'Class One', sessionOpenNow: false, activeRound: 0, activeSessionId: '', activeQrMode: 'STATIC', activeGroupSplit: { g: 1 } },
            { classId: 'C2', className: 'Class Two', sessionOpenNow: false, activeRound: 0, activeSessionId: '', activeQrMode: 'STATIC' },
            { classId: 'C3', className: 'Class Three', sessionOpenNow: true, activeRound: 2, activeSessionId: 'SES_C3_R2', activeQrMode: 'PIN_10S', activeGroupSplit: { g: 3 } }
          ],
          studentStats: {
            C1: { presentCount: 3 },
            C3: { presentCount: 5 }
          },
          calendarEvents: [],
          classSchedules: {}
        };
      }
    });

    await fe.ctx.syncStudentLiveScheduleFromServer();
    const updated = fe.ctx.getStudentProfiles().INST_1;
    assert.deepStrictEqual(Array.from(updated.enrolledClasses.map(c => c.classId)), ['C1', 'C3']);
    assert.strictEqual(updated.enrolledClasses[1].sessionOpenNow, true);
    assert.strictEqual(updated.enrolledClasses[1].activeQrMode, 'PIN_10S');
    assert.strictEqual(updated.enrolledClasses[1].attendanceStats.presentCount, 5);
    assert.ok(fe.localMap.cc_student_profiles.includes('C3'));
    assert.ok(!fe.localMap.cc_student_profiles.includes('C2'));
    assert.ok(fe.getCookie().includes('cc_stu_min_profile='), 'Cookie layer synced');
    assert.ok(fe.idbWrites.length > 0 && fe.idbData.cc_student_profiles.includes('C3'), 'IndexedDB layer synced');
    const optVals = Array.from(fe.elements['sel-student-class'].options.map(o => o.value));
    assert.deepStrictEqual(optVals, ['', 'C1', 'C3']);
  });

  console.log('--- Core Scenario 6: Shared resolveEffectiveStudentClassId_ in 1-tap GPS & executeStudentCheckIn ---');
  await check('handleOneTapGpsCheckIn and executeStudentCheckIn share resolveEffectiveStudentClassId_', async () => {
    const profile = {
      installationId: 'INST_1',
      lecturerName: 'Dr Test',
      apiUrl: 'https://script.google.com/macros/s/AKfycbyzXVAiaDpcvV4e8upgie6-yM_p7GOgjF5RhP3wmii6Hnx4s5xQZaPweZiPtbBYpO8q/exec',
      studentId: 'S001',
      fullName: 'Student One',
      enrolledClasses: [
        { classId: 'C1', className: 'Class One', sessionOpenNow: true, activeRound: 2, activeSessionId: 'SES_C1_R2', activeQrMode: 'PIN_10S' }
      ]
    };
    const fe = buildFrontendEnv({
      localStorage: {
        cc_student_profiles: JSON.stringify({ INST_1: profile }),
        cc_active_inst: 'INST_1',
        cc_device_cred: GOOD_CRED
      },
      callBackend: async (_url, payload) => {
        if (payload.action === 'STUDENT_CHECKIN') {
          return {
            ok: true,
            code: 'CONFIRMED_PRESENT',
            receipt: { studentId: 'S001', classId: payload.classId, status: 'P', time: '08:00:00', distanceMeters: 5 }
          };
        }
        return { ok: true };
      }
    });
    // Start with empty dropdown value
    fe.elements['sel-student-class'].innerHTML = '<option value="">--</option><option value="C1">Class One</option>';
    fe.elements['sel-student-class'].value = '';

    // 1-tap GPS check-in resolves C1 via shared helper and opens PIN box without calling backend yet
    await fe.ctx.handleOneTapGpsCheckIn();
    assert.strictEqual(fe.elements['sel-student-class'].value, 'C1');
    assert.strictEqual(fe.elements['stu-p2-pin-box'].classList.contains('hidden'), false);
    assert.strictEqual(fe.callBackendLog.length, 0);

    // executeStudentCheckIn also resolves C1 via shared helper even if dropdown was cleared
    fe.elements['sel-student-class'].value = '';
    await fe.ctx.executeStudentCheckIn('PIN10:1234', { coords: { latitude: 10.8, longitude: 106.6, accuracy: 10 } });
    const req = fe.callBackendLog.find(x => x.payload.action === 'STUDENT_CHECKIN');
    assert.ok(req && req.payload.classId === 'C1');
  });

  console.log('--- Core Scenario 7: ensureClassInStudentProfile_ on receipt.classId (incl. CHECK_RECEIPT) & ERR_PIN_REQUIRED ---');
  await check('ensureClassInStudentProfile_ handles receipt.classId, CHECK_RECEIPT, and ERR_PIN_REQUIRED', async () => {
    const baseProfile = () => ({
      installationId: 'INST_1',
      lecturerName: 'Dr Test',
      apiUrl: 'https://script.google.com/macros/s/AKfycbyzXVAiaDpcvV4e8upgie6-yM_p7GOgjF5RhP3wmii6Hnx4s5xQZaPweZiPtbBYpO8q/exec',
      studentId: 'S001',
      fullName: 'Student One',
      enrolledClasses: [{ classId: 'C1', className: 'Class One', sessionOpenNow: false }]
    });

    // 7a. Direct receipt.classId = C_DIRECT
    {
      const fe = buildFrontendEnv({
        localStorage: { cc_student_profiles: JSON.stringify({ INST_1: baseProfile() }), cc_active_inst: 'INST_1', cc_device_cred: GOOD_CRED },
        callBackend: async () => ({
          ok: true,
          code: 'CONFIRMED_PRESENT',
          receipt: { studentId: 'S001', classId: 'C_DIRECT', className: 'Direct Class', status: 'P', time: '08:01:00', distanceMeters: 4, attendanceStats: { presentCount: 1 } }
        })
      });
      fe.ctx.renderStudentCourseSelectors();
      fe.elements['sel-student-class'].value = 'C1';
      await fe.ctx.executeStudentCheckIn('BUTTON_GPS_CHECKIN');
      const p = fe.ctx.getStudentProfiles().INST_1;
      assert.ok(p.enrolledClasses.some(c => c.classId === 'C_DIRECT' && c.attendanceStats && c.attendanceStats.presentCount === 1));
      assert.strictEqual(fe.elements['sel-student-class'].value, 'C_DIRECT');
    }

    // 7b. ERR_NETWORK -> CHECK_RECEIPT with receipt.classId = C_RECOVERED
    {
      const fe = buildFrontendEnv({
        localStorage: { cc_student_profiles: JSON.stringify({ INST_1: baseProfile() }), cc_active_inst: 'INST_1', cc_device_cred: GOOD_CRED },
        callBackend: async (_u, payload) => {
          if (payload.action === 'STUDENT_CHECKIN') return { ok: false, code: 'ERR_NETWORK' };
          if (payload.action === 'CHECK_RECEIPT') {
            return {
              ok: true,
              receipt: { studentId: 'S001', classId: 'C_RECOVERED', className: 'Recovered Class', status: 'L', time: '08:20:00', distanceMeters: 8, attendanceStats: { lateCount: 1 } }
            };
          }
          return { ok: true };
        }
      });
      fe.ctx.renderStudentCourseSelectors();
      fe.elements['sel-student-class'].value = 'C1';
      await fe.ctx.executeStudentCheckIn('BUTTON_GPS_CHECKIN');
      const p = fe.ctx.getStudentProfiles().INST_1;
      assert.ok(p.enrolledClasses.some(c => c.classId === 'C_RECOVERED' && c.attendanceStats && c.attendanceStats.lateCount === 1));
      assert.strictEqual(fe.elements['sel-student-class'].value, 'C_RECOVERED');
    }

    // 7c. ERR_PIN_REQUIRED with res.classId = C_PIN
    {
      const fe = buildFrontendEnv({
        localStorage: { cc_student_profiles: JSON.stringify({ INST_1: baseProfile() }), cc_active_inst: 'INST_1', cc_device_cred: GOOD_CRED },
        callBackend: async () => ({
          ok: false,
          code: 'ERR_PIN_REQUIRED',
          classId: 'C_PIN',
          className: 'Pin Class',
          round: 2,
          sessionId: 'SES_PIN_R2',
          qrMode: 'PIN_10S'
        })
      });
      fe.ctx.renderStudentCourseSelectors();
      fe.elements['sel-student-class'].value = 'C1';
      await fe.ctx.executeStudentCheckIn('BUTTON_GPS_CHECKIN');
      const entry = fe.ctx.getStudentProfiles().INST_1.enrolledClasses.find(c => c.classId === 'C_PIN');
      assert.ok(entry && entry.sessionOpenNow === true && entry.activeRound === 2 && entry.activeSessionId === 'SES_PIN_R2' && entry.activeQrMode === 'PIN_10S');
      assert.strictEqual(fe.elements['sel-student-class'].value, 'C_PIN');
      assert.strictEqual(fe.elements['stu-p2-pin-box'].classList.contains('hidden'), false);
    }
  });

  // ==========================================================================
  // 6 EDGE CASES
  // ==========================================================================
  console.log('--- Edge Case #1: DEV_OK_ per-class key isolation ---');
  await check('DEV_OK_<studentId>_<classId> isolates OLD_DEVICE_USED across classes on same day', () => {
    const now = Date.now();
    const env = buildBackendEnv({
      devices: [['S001', 'Student One', sha256(GOOD_CRED), '', 'ACTIVE', 0, '']],
      rosters: {
        C1: { S001: { studentId: 'S001', fullName: 'Student One' } },
        C2: { S001: { studentId: 'S001', fullName: 'Student One' } },
        C3: { S001: { studentId: 'S001', fullName: 'Student One' } }
      },
      sessions: [
        ['SES_C1_1', 'C1', 'R1', new Date(now - 60000), new Date(now + 300000), new Date(now + 600000), '', 10.8, 106.6, 100, 'STATIC'],
        ['SES_C2_1', 'C2', 'R1', new Date(now - 60000), new Date(now + 300000), new Date(now + 600000), '', 10.8, 106.6, 100, 'STATIC']
      ]
    });
    const ci1 = env.ctx.handleStudentCheckIn(env.ss, {
      studentId: 'S001', classId: 'C1', credential: GOOD_CRED, qrPayload: 'BUTTON_GPS_CHECKIN',
      requestId: 'R_C1', lat: 10.8, lng: 106.6, accuracy: 10
    }, now);
    assert.strictEqual(ci1.ok, true);

    const ci2 = env.ctx.handleStudentCheckIn(env.ss, {
      studentId: 'S001', classId: 'C2', credential: GOOD_CRED, qrPayload: 'BUTTON_GPS_CHECKIN',
      requestId: 'R_C2', lat: 10.8, lng: 106.6, accuracy: 10
    }, now + 1000);
    assert.strictEqual(ci2.ok, true);

    assert.ok('DEV_OK_S001_C1' in env.cacheStore);
    assert.ok('DEV_OK_S001_C2' in env.cacheStore);
    assert.strictEqual(env.ctx.usedTodayInClass_(env.cache, 'S001', 'C1'), true);
    assert.strictEqual(env.ctx.usedTodayInClass_(env.cache, 'S001', 'C2'), true);
    assert.strictEqual(env.ctx.usedTodayInClass_(env.cache, 'S001', 'C3'), false);

    // Pending mismatch on C1 is STILL blocked by OLD_DEVICE_USED even after C2 check-in!
    env.cacheStore['DEV_PEND_S001'] = JSON.stringify({
      hash: sha256(ALT_CRED), classId: 'C1', sessionId: 'SES_C1_OTHER', firstMs: now
    });
    const resetC1 = env.ctx.resetStudentCredentialInternal('S001', 'ADMIN', { bindPending: true });
    assert.strictEqual(resetC1.boundPending, false);
    assert.strictEqual(resetC1.reason, 'OLD_DEVICE_USED');

    // Pending mismatch on C3 (not checked in today) MUST NOT be blocked by C1/C2 check-ins!
    env.devRows[0][4] = 'ACTIVE';
    env.cacheStore['DEV_PEND_S001'] = JSON.stringify({
      hash: sha256(ALT_CRED), classId: 'C3', sessionId: 'SES_C3_1', firstMs: now
    });
    const resetC3 = env.ctx.resetStudentCredentialInternal('S001', 'ADMIN', { bindPending: true });
    assert.strictEqual(resetC3.boundPending, true);
  });

  console.log('--- Edge Case #2: MULTIPLE_OPEN removes openSesClass fallback & updates #stu-schedule-hint; teacher.js untouched ---');
  await check('MULTIPLE_OPEN keeps student dropdown unselected with multi-open hint while teacher.js keeps fallback', () => {
    const profile = {
      installationId: 'INST_1',
      lecturerName: 'Dr Test',
      studentId: 'S001',
      fullName: 'Student One',
      enrolledClasses: [
        { classId: 'C1', className: 'Class One (123 T7)', sessionOpenNow: true, activeSessionId: 'S1' },
        { classId: 'C2', className: 'Class Two (456 T7)', sessionOpenNow: true, activeSessionId: 'S2' }
      ]
    };
    const fe = buildFrontendEnv({
      localStorage: { cc_student_profiles: JSON.stringify({ INST_1: profile }), cc_active_inst: 'INST_1' }
    });
    // Force resolveActiveClassBySchedule to return MULTIPLE_OPEN regardless of host clock
    fe.ctx.resolveActiveClassBySchedule = () => ({
      matchedClassId: '',
      matchedClass: null,
      source: 'MULTIPLE_OPEN',
      label: 'Đang có 2 lớp mở điểm danh',
      isOffHours: false
    });
    fe.ctx.renderStudentCourseSelectors();
    assert.strictEqual(fe.elements['sel-student-class'].value, '', 'student.js MUST NOT fallback to openSesClass on MULTIPLE_OPEN');
    const hint = fe.elements['stu-schedule-hint'].textContent;
    assert.ok(hint.includes('nhiều lớp') || hint.toLowerCase().includes('multiple classes'), 'hint must explain multiple open classes, got: ' + hint);
    assert.ok(!hint.includes('Ngoài giờ lịch học') && !hint.includes('Outside scheduled hours'));

    // Verify js/teacher.js:503-506 still keeps openSesClass fallback
    const teaBlock = teacherSrc.match(/const scheduleMatch = resolveActiveClassBySchedule\(cleanClasses, new Date\(\)\);[\s\S]{0,300}/);
    assert.ok(teaBlock && teaBlock[0].includes('const openSesClass = cleanClasses.find(c => c.sessionOpenNow);'), 'teacher.js:504 openSesClass must remain untouched');
  });

  console.log('--- Edge Case #3: lastAutoFocusedOpenSessionId auto-focus once + preserve manual choice across 5s PING ---');
  await check('Single open session auto-focuses once per activeSessionId and preserves subsequent manual choice', () => {
    const profile = {
      installationId: 'INST_1',
      lecturerName: 'Dr Test',
      studentId: 'S001',
      fullName: 'Student One',
      enrolledClasses: [
        { classId: 'C1', className: 'Class One', sessionOpenNow: false },
        { classId: 'C2', className: 'Class Two', sessionOpenNow: true, activeSessionId: 'SES_C2_1' }
      ]
    };
    const fe = buildFrontendEnv({
      localStorage: { cc_student_profiles: JSON.stringify({ INST_1: profile }), cc_active_inst: 'INST_1' }
    });
    fe.ctx.renderStudentCourseSelectors();
    assert.strictEqual(fe.elements['sel-student-class'].value, 'C2', 'first auto-focus jumps to C2');

    // Student manually switches back to C1 while SES_C2_1 is still open
    fe.elements['sel-student-class'].value = 'C1';
    fe.elements['sel-student-class'].onchange();

    // 5s PING tick calls onStudentInstChange(true) with same activeSessionId SES_C2_1 -> MUST preserve C1!
    fe.ctx.onStudentInstChange(true);
    assert.strictEqual(fe.elements['sel-student-class'].value, 'C1', 'manual selection C1 must survive 5s PING');

    // New session SES_C2_2 opens -> auto-focuses once to C2 again
    profile.enrolledClasses[1].activeSessionId = 'SES_C2_2';
    fe.localMap.cc_student_profiles = JSON.stringify({ INST_1: profile });
    fe.ctx.onStudentInstChange(true);
    assert.strictEqual(fe.elements['sel-student-class'].value, 'C2', 'new activeSessionId SES_C2_2 auto-focuses once');
  });

  console.log('--- Edge Case #4: ERR_PIN_REQUIRED & handleOneTapGpsCheckIn render <option> + sessionOpenNow before selClassEl.value so PING keeps PIN_10S open ---');
  await check('5s PING does not close #stu-p2-pin-box when opened via ERR_PIN_REQUIRED before first PING', async () => {
    const profileBeforePing = {
      installationId: 'INST_1',
      lecturerName: 'Dr Test',
      apiUrl: 'https://script.google.com/macros/s/AKfycbyzXVAiaDpcvV4e8upgie6-yM_p7GOgjF5RhP3wmii6Hnx4s5xQZaPweZiPtbBYpO8q/exec',
      studentId: 'S001',
      fullName: 'Student One',
      enrolledClasses: [{ classId: 'C1', className: 'Class One', sessionOpenNow: false }]
    };
    const fe = buildFrontendEnv({
      localStorage: {
        cc_student_profiles: JSON.stringify({ INST_1: profileBeforePing }),
        cc_active_inst: 'INST_1',
        cc_device_cred: GOOD_CRED
      },
      callBackend: async (_url, payload) => {
        if (payload.action === 'STUDENT_CHECKIN') {
          return {
            ok: false,
            code: 'ERR_PIN_REQUIRED',
            classId: 'C2',
            className: 'Class Two',
            round: 2,
            sessionId: 'SES_C2_R2',
            qrMode: 'PIN_10S'
          };
        }
        if (payload.action === 'PING') {
          return {
            ok: true,
            code: 'PONG',
            studentAuth: true,
            enrolledClassIds: ['C1', 'C2'],
            classes: [
              { classId: 'C1', className: 'Class One', sessionOpenNow: false, activeRound: 0, activeSessionId: '', activeQrMode: 'STATIC' },
              { classId: 'C2', className: 'Class Two', sessionOpenNow: true, activeRound: 2, activeSessionId: 'SES_C2_R2', activeQrMode: 'PIN_10S' }
            ],
            studentStats: {},
            calendarEvents: [],
            classSchedules: {}
          };
        }
        return { ok: true };
      }
    });
    fe.ctx.renderStudentCourseSelectors();
    fe.elements['sel-student-class'].value = 'C1';

    // Tap before first PING: ERR_PIN_REQUIRED for C2 (not yet in dropdown or enrolledClasses)
    await fe.ctx.executeStudentCheckIn('BUTTON_GPS_CHECKIN');
    assert.strictEqual(fe.elements['stu-p2-pin-box'].classList.contains('hidden'), false, 'PIN box must be open');
    assert.strictEqual(fe.elements['sel-student-class'].value, 'C2', 'dropdown must hold C2 after <option> render');

    // Now 5s PING fires while student is typing PIN: PIN box MUST stay open!
    await fe.ctx.syncStudentLiveScheduleFromServer();
    assert.strictEqual(fe.elements['stu-p2-pin-box'].classList.contains('hidden'), false, '5s PING must NOT close PIN box');
    assert.strictEqual(fe.elements['sel-student-class'].value, 'C2');

    // Also verify handleOneTapGpsCheckIn renders <option> before setting selClassEl.value if DOM options were empty
    const fe2 = buildFrontendEnv({
      localStorage: {
        cc_student_profiles: JSON.stringify({
          INST_1: {
            installationId: 'INST_1',
            lecturerName: 'Dr Test',
            apiUrl: 'https://script.google.com/macros/s/AKfycbyzXVAiaDpcvV4e8upgie6-yM_p7GOgjF5RhP3wmii6Hnx4s5xQZaPweZiPtbBYpO8q/exec',
            studentId: 'S001',
            fullName: 'Student One',
            enrolledClasses: [{ classId: 'C2', className: 'Class Two', sessionOpenNow: true, activeRound: 2, activeSessionId: 'SES_C2_R2', activeQrMode: 'PIN_10S' }]
          }
        }),
        cc_active_inst: 'INST_1',
        cc_device_cred: GOOD_CRED
      }
    });
    // Intentionally leave #sel-student-class with zero rendered options before handleOneTapGpsCheckIn
    fe2.elements['sel-student-class'].innerHTML = '<option value="">--</option>';
    fe2.elements['sel-student-class'].value = '';
    await fe2.ctx.handleOneTapGpsCheckIn();
    assert.strictEqual(fe2.elements['sel-student-class'].value, 'C2', 'handleOneTapGpsCheckIn must render <option> before setting selClassEl.value');
    assert.strictEqual(fe2.elements['stu-p2-pin-box'].classList.contains('hidden'), false);
  });

  console.log('--- Edge Case #5: Post-await fresh getStudentProfiles()[activeInst] merge in syncStudentLiveScheduleFromServer ---');
  await check('syncStudentLiveScheduleFromServer re-reads fresh profile after await callBackend', async () => {
    const initialProfile = {
      installationId: 'INST_1',
      lecturerName: 'Dr Test',
      apiUrl: 'https://script.google.com/macros/s/AKfycbyzXVAiaDpcvV4e8upgie6-yM_p7GOgjF5RhP3wmii6Hnx4s5xQZaPweZiPtbBYpO8q/exec',
      studentId: 'S001',
      fullName: 'Old Name',
      enrolledClasses: [{ classId: 'C1', className: 'Class One' }]
    };
    const fe = buildFrontendEnv({
      localStorage: {
        cc_student_profiles: JSON.stringify({ INST_1: initialProfile }),
        cc_active_inst: 'INST_1',
        cc_device_cred: GOOD_CRED
      },
      callBackend: async (_url, _payload) => {
        // Simulate concurrent profile update (e.g. onboarding/unlock) while PING is in flight
        const updatedDuringAwait = Object.assign({}, initialProfile, { fullName: 'Freshly Saved Name' });
        fe.ctx.saveStudentProfile('INST_1', updatedDuringAwait);
        return {
          ok: true,
          code: 'PONG',
          studentAuth: true,
          enrolledClassIds: ['C1', 'C2'],
          classes: [
            { classId: 'C1', className: 'Class One', sessionOpenNow: false },
            { classId: 'C2', className: 'Class Two', sessionOpenNow: false }
          ],
          studentStats: {},
          calendarEvents: [],
          classSchedules: {}
        };
      }
    });
    await fe.ctx.syncStudentLiveScheduleFromServer();
    const after = fe.ctx.getStudentProfiles().INST_1;
    assert.strictEqual(after.fullName, 'Freshly Saved Name', 'post-await merge must preserve concurrent save');
    assert.deepStrictEqual(Array.from(after.enrolledClasses.map(c => c.classId)), ['C1', 'C2']);
  });

  console.log('--- Edge Case #6: Full version sync across all files ---');
  await check('SYSTEM_VERSION synchronized across backend, sync.txt, index.html, JS headers, and changelog.md', () => {
    const codeFiles = fs.readdirSync(ROOT).filter(f => /^code\d+\.\d+\.\d+\.text$/.test(f));
    assert.strictEqual(codeFiles.length, 1, 'Expected exactly 1 code<X.Y.Z>.text file at repo root, found: ' + JSON.stringify(codeFiles));
    const verMatch = backendSrc.match(/const SYSTEM_VERSION = '([\d.]+)';/);
    assert.ok(verMatch, 'SYSTEM_VERSION must exist in backend');
    const ver = verMatch[1];
    assert.strictEqual(path.basename(backendPath), `code${ver}.text`);
    assert.ok(!fs.existsSync(path.join(ROOT, 'code3.14.0.text')), 'code3.14.0.text must be removed');
    if (ver !== '3.14.1') assert.ok(!fs.existsSync(path.join(ROOT, 'code3.14.1.text')), 'stale code3.14.1.text must be removed');
    assert.ok(backendSrc.includes(`(v${ver})`));

    const syncLines = syncSrc.split(/\r?\n/);
    assert.ok(syncLines[2].includes(`(v${ver})`), `sync.txt line 3 must be v${ver}`);
    assert.ok(syncLines[5].includes(`Companion    : Code.gs (code${ver}.text)`), `sync.txt line 6 must reference code${ver}.text`);

    const htmlVersions = indexHtml.match(/\?v=[\d.]+/g) || [];
    assert.strictEqual(htmlVersions.length, 5);
    htmlVersions.forEach(v => assert.strictEqual(v, `?v=${ver}`));

    assert.ok(scheduleSrc.includes(`(v${ver})`));
    assert.ok(studentSrc.includes(`v${ver}`));
    assert.ok(teacherSrc.includes(`v${ver}`));
    assert.ok(teacherSrc.includes(`code${ver}.text`) && !teacherSrc.includes('code3.14.0.text'));

    assert.ok(changelogMd.includes(`### Version \`v${ver}\``));
    const cmpIdx = changelogMd.indexOf('## Quick Comparison');
    assert.ok(cmpIdx !== -1);
    const cmpSection = changelogMd.slice(cmpIdx);
    assert.ok(cmpSection.includes(`v${ver}`));
    assert.ok(cmpSection.includes(`?v=${ver}`));
    assert.ok(!cmpSection.includes('?v=3.12.0'), 'stale ?v=3.12.0 must be fixed in Quick Comparison');
    assert.ok(!cmpSection.includes('?v=3.14.0'), 'stale ?v=3.14.0 must be fixed in Quick Comparison');
    if (ver !== '3.14.1') assert.ok(!cmpSection.includes('?v=3.14.1'), 'stale ?v=3.14.1 must be updated in Quick Comparison');
  });

  console.log('--- Edge Case #7: Manual selection of closed class must NOT redirect to another open class ---');
  await check('handleStudentCheckIn rejects manualClassSelected=true on closed class with ERR_SESSION_CLOSED while preserving auto-fallback when false', async () => {
    const nowMs = Date.now();
    const goodHash = sha256(GOOD_CRED);
    const be = buildBackendEnv({
      classesMap: {
        C1: { classId: 'C1', className: 'Class One', rowIndex: 2, regOpen: true, roomLat: 10.8, roomLng: 106.6, radiusMeters: 100 },
        C2: { classId: 'C2', className: 'Class Two', rowIndex: 3, regOpen: true, roomLat: 10.8, roomLng: 106.6, radiusMeters: 100 }
      },
      rosters: {
        C1: { '0012345': { studentId: '0012345', fullName: 'Nguyen Van An' } },
        C2: { '0012345': { studentId: '0012345', fullName: 'Nguyen Van An' } }
      },
      sessions: [
        ['SES_C1_1', 'C1', '01Jan_0800', new Date(nowMs - 60000).toISOString(), new Date(nowMs + 600000).toISOString(), new Date(nowMs + 1800000).toISOString(), '', 10.8, 106.6, 100, 'STATIC']
      ],
      devices: [
        ['0012345', 'Nguyen Van An', goodHash, new Date(nowMs - 86400000).toISOString(), 'ACTIVE', 0, '']
      ]
    });

    // 1. Auto/stale class selection (manualClassSelected: false) still rescues into open C1
    const autoRes = be.ctx.handleStudentCheckIn(be.ss, {
      studentId: '0012345',
      classId: 'C2',
      manualClassSelected: false,
      credential: GOOD_CRED,
      qrPayload: 'BUTTON_GPS_CHECKIN',
      requestId: 'REQ_AUTO_FALLBACK_1',
      lat: 10.8,
      lng: 106.6,
      accuracy: 10
    }, nowMs);
    assert.strictEqual(autoRes.ok, true);
    assert.strictEqual(autoRes.receipt.classId, 'C1');

    // Clear RL_CHK_ 2s anti-spam key before immediate next call
    Object.keys(be.cacheStore).forEach(k => { if (k.startsWith('RL_CHK_')) delete be.cacheStore[k]; });

    // 2. Explicit manual dropdown selection of closed C2 (manualClassSelected: true) MUST fail with ERR_SESSION_CLOSED + openClassId='C1'
    const manualRes = be.ctx.handleStudentCheckIn(be.ss, {
      studentId: '0012345',
      classId: 'C2',
      manualClassSelected: true,
      credential: GOOD_CRED,
      qrPayload: 'BUTTON_GPS_CHECKIN',
      requestId: 'REQ_MANUAL_CLOSED_2',
      lat: 10.8,
      lng: 106.6,
      accuracy: 10
    }, nowMs + 3000);
    assert.strictEqual(manualRes.ok, false, 'Manual pick of closed C2 must NOT report ok:true via C1');
    assert.strictEqual(manualRes.code, 'ERR_SESSION_CLOSED');
    assert.strictEqual(manualRes.openClassId, 'C1');

    Object.keys(be.cacheStore).forEach(k => { if (k.startsWith('RL_CHK_')) delete be.cacheStore[k]; });

    // 3. Frontend sel-student-class onchange sets manualClassSelected=true and surfaces stu_wrong_class_hint
    const fe = buildFrontendEnv({
      localStorage: {
        cc_student_profiles: JSON.stringify({
          INST_1: {
            instId: 'INST_1',
            apiUrl: 'https://script.google.com/macros/s/AKfycbyzXVAiaDpcvV4e8upgie6-yM_p7GOgjF5RhP3wmii6-yM_p7GOgjF5RhP3wmii6Hnx4s5xQZaPweZiPtbBYpO8q/exec',
            studentId: '0012345',
            fullName: 'Nguyen Van An',
            enrolledClasses: [
              { classId: 'C1', className: 'Class One', sessionOpenNow: true, activeSessionId: 'SES_C1_1' },
              { classId: 'C2', className: 'Class Two', sessionOpenNow: false }
            ]
          }
        }),
        cc_active_inst: 'INST_1',
        cc_device_cred: GOOD_CRED
      },
      callBackend: async (_url, payload) => {
        if (payload.action === 'STUDENT_CHECKIN') {
          return be.ctx.handleStudentCheckIn(be.ss, payload, nowMs + 6000);
        }
        return { ok: true };
      }
    });
    fe.ctx.renderStudentCourseSelectors();
    const selEl = fe.elements['sel-student-class'];
    selEl.value = 'C2';
    selEl.onchange();
    await fe.ctx.handleOneTapGpsCheckIn();
    const sentEntry = fe.callBackendLog.find(x => x.payload && x.payload.action === 'STUDENT_CHECKIN');
    assert.ok(sentEntry, 'Expected STUDENT_CHECKIN call');
    assert.strictEqual(sentEntry.payload.classId, 'C2');
    assert.strictEqual(sentEntry.payload.manualClassSelected, true);
    assert.strictEqual(selEl.value, 'C2', 'Dropdown must stay on C2 instead of jumping back to C1');
    const inlineMsg = (fe.ctx.ctx_lastStatus && fe.ctx.ctx_lastStatus.msg) || '';
    assert.strictEqual(fe.ctx.ctx_lastStatus && fe.ctx.ctx_lastStatus.type, 'warn');
    assert.ok(inlineMsg.includes('C2') && inlineMsg.includes('C1'), 'Expected wrong-class hint mentioning C2 and C1, got: ' + inlineMsg);

    // 4. Audit_Log sets text format '@' on column D and preserves leading zero on Target
    const auditSheet = be.ss.getSheetByName('Audit_Log');
    be.ctx.ensureAuditTab(be.ss);
    assert.strictEqual(auditSheet.colFmts['D:D,'], '@');
    be.ctx.logAudit(be.ss, 'TEACHER_APP', 'MANUAL_MARK', '0012345', 'C1 -> P');
    const lastAuditRow = auditSheet.getRange(auditSheet.getLastRow(), 1, 1, 5).getValues()[0];
    assert.strictEqual(lastAuditRow[3], '0012345', 'Audit_Log Target must preserve leading zeros');
  });

  console.log('\nALL MULTI-CLASS STUDENT TESTS PASSED (7 core + 7 edge cases)!');
})().catch(err => {
  console.error(err);
  process.exit(1);
});
