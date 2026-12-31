/**
 * Phase 1.5 & Phase 2 Make-up Attendance + Resilience Tests (v3.16.0):
 *  - Phase 1.5: PING credential auto-rehydrate, reset cache invalidation, roomSourceError flag,
 *               frontend smart priority sort, guest own-class fallback & offline notice
 *  - Phase 2:   Cross-class make-up AFTER Home Date (auto-credit Home Class, 100% Host isolation),
 *               BEFORE Home Date (PENDING_FUTURE -> auto-apply on Home Date), TEACHER_MANUAL precedence,
 *               Host Round 2 PIN_10S enforcement & auto-revert on skipped Host P2,
 *               anti-abuse guards (group mismatch, same class, already present, duplicate, device lock, GPS),
 *               Tier 2 manual targetHomeDate fallback, TEACHER_REVOKE_MAKEUP, Sync.gs compatibility,
 *               and startNewSemesterWizard cleanup.
 *
 * Usage: node .agent/skills/appscript-deploy/scripts/test-makeup-attendance.js
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { createGasRuntime } = require('./harness');

const ROOT = path.resolve(__dirname, '../../../..');
let passed = 0;
let failed = 0;

const pendingChecks = [];

function check(name, fn) {
  try {
    const ret = fn();
    if (ret && typeof ret.then === 'function') {
      pendingChecks.push(ret.then(() => {
        passed++;
        console.log('  PASS ' + name);
      }).catch(e => {
        failed++;
        console.log('  FAIL ' + name + '\n       ' + String(e.stack || e.message).split('\n').slice(0, 8).join('\n       '));
      }));
      return;
    }
    passed++;
    console.log('  PASS ' + name);
  } catch (e) {
    failed++;
    console.log('  FAIL ' + name + '\n       ' + String(e.stack || e.message).split('\n').slice(0, 8).join('\n       '));
  }
}

const TEACHER_KEY = 'TKEY_MAKEUP_TEST_1234567890';

function makeBaseRuntime(initialMs, extraClasses = [], extraRosters = {}) {
  const classes = [
    { id: 'COURSE002', name: 'COURSE002 (10-12 T2&6)', regOpen: 'YES', lat: 10.8220, lng: 106.6870, radius: 100 },
    { id: 'COURSE004', name: 'COURSE004 (10-12 T3&5)', regOpen: 'YES', lat: 10.8230, lng: 106.6880, radius: 100 }
  ].concat(extraClasses);
  const rosters = Object.assign({
    COURSE002: [
      { id: '22001001', name: 'Nguyen Van A' },
      { id: '22001003', name: 'Pham Minh D' },
      { id: '22001099', name: 'Le Van C' }
    ],
    COURSE004: [
      { id: '22001002', name: 'Tran Thi B' }
    ]
  }, extraRosters);
  const rt = createGasRuntime({
    rootDir: ROOT,
    initialMs: initialMs,
    loadSync: true,
    initialProps: { TEACHER_MASTER_KEY: TEACHER_KEY },
    sheetOpts: { classes, rosters }
  });
  rt.teacherKey = TEACHER_KEY;
  rt.setNow = (ms) => rt.clock.set(ms);
  rt.advanceMs = (d) => rt.clock.advance(d);
  rt.now = () => rt.clock.now();
  const cfgSh = rt.ss.getSheetByName('Classes_Config');
  for (let i = 1; i < cfgSh.v.length; i++) {
    const cDef = classes.find(c => c.id === cfgSh.v[i][0]);
    if (cDef && cDef.lat) {
      cfgSh.v[i][3] = cDef.lat;
      cfgSh.v[i][4] = cDef.lng;
      cfgSh.v[i][5] = cDef.radius || 100;
    }
  }
  return rt;
}

function bindDevice(rt, sid, name, cred, isoTime) {
  const hash = rt.ctx.sha256Hex(cred);
  rt.ss.getSheetByName('Device_Registry').v.push([sid, name, hash, isoTime, 'ACTIVE', 0, '']);
  return hash;
}

function openSession(rt, classId, opts = {}) {
  return rt.callDoPost(Object.assign({
    action: 'TEACHER_START_SESSION',
    authMode: 'MASTER',
    teacherToken: rt.teacherKey,
    classId: classId,
    usePhoneGps: true,
    lat: opts.lat !== undefined ? opts.lat : 10.8230,
    lng: opts.lng !== undefined ? opts.lng : 106.6880
  }, opts));
}

console.log('=== v3.16.0 Phase 1.5 & Phase 2 Make-up Attendance Test Suite ===');

check('1.5.1: PING auto-rehydrates ACTIVE student by credential and clears cache on TEACHER_RESET_DEVICE', () => {
  const baseMs = Date.parse('2026-12-26T04:00:00Z');
  const rt = makeBaseRuntime(baseMs);
  const cred = 'CRED_RECOVER_22001001_ABCDEF';
  bindDevice(rt, '22001001', 'Nguyen Van A', cred, new Date(baseMs).toISOString());

  // PING with ONLY credential (lost localStorage profile) -> recovers student
  const pingRec = rt.callDoPost({ action: 'PING', credential: cred });
  assert.strictEqual(pingRec.ok, true);
  assert.strictEqual(pingRec.studentAuth, true);
  assert.deepStrictEqual(pingRec.recoveredStudent, { studentId: '22001001', fullName: 'Nguyen Van A' });
  assert.deepStrictEqual(pingRec.enrolledClassIds, ['COURSE002']);

  // Unknown credential must NOT recover
  const pingUnknown = rt.callDoPost({ action: 'PING', credential: 'CRED_UNKNOWN_1234567890123456' });
  assert.strictEqual(pingUnknown.studentAuth, false);
  assert.strictEqual(pingUnknown.recoveredStudent, undefined);

  // After lecturer resets device -> cached CRED_SID_ must be invalidated, old cred cannot recover
  const rst = rt.callDoPost({
    action: 'TEACHER_RESET_DEVICE',
    authMode: 'MASTER',
    teacherToken: rt.teacherKey,
    classId: 'COURSE002',
    studentId: '22001001'
  });
  assert.strictEqual(rst.ok, true);
  const pingAfterReset = rt.callDoPost({ action: 'PING', credential: cred });
  assert.strictEqual(pingAfterReset.studentAuth, false);
  assert.strictEqual(pingAfterReset.recoveredStudent, undefined);
});

check('1.5.2: GET_MAKEUP_SCHEDULE exposes roomSourceError & frontend sorts make-up choices first + guest own-class fallback', () => {
  const baseMs = Date.parse('2026-12-26T04:00:00Z');
  const rt = makeBaseRuntime(baseMs);
  const ls = rt.ctx.ensureLessonScheduleTab(rt.ss);
  ls.appendRow(['2026-12-25', 'COURSE002', 'COURSE', '10-12', 'C3.01', 'U9AB', 'UNIT 9 (9A & 9B)', 'OK', '']);
  ls.appendRow(['2026-12-29', 'COURSE004', 'COURSE', '10-12', 'A4.09', 'U9AB', 'UNIT 9 (9A & 9B)', 'OK', '']);

  rt.ctx.PropertiesService.getScriptProperties().setProperty('ROOM_SOURCE_SHEET_ID', 'BROKEN_ROOM_SHEET_ID_123');
  rt.ctx.SpreadsheetApp.openById = () => { throw new Error('Permission denied'); };

  const res = rt.callDoPost({ action: 'GET_MAKEUP_SCHEDULE' });
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.roomSourceError, true);
  assert.strictEqual(res.items.length, 2, 'Base schedule still returned despite external room error');

  // Verify frontend smart priority sort + guest own class + offline/roomSourceError notice
  const rulesJs = fs.readFileSync(path.join(ROOT, 'js/attendance-rules.js'), 'utf8');
  const scheduleJs = fs.readFileSync(path.join(ROOT, 'js/schedule-config.js'), 'utf8');
  const studentJs = fs.readFileSync(path.join(ROOT, 'js/student.js'), 'utf8');
  const els = {};
  const mkEl = (id, initVal = '') => {
    const cls = new Set();
    return {
      id, value: initVal, innerHTML: '', textContent: '', hidden: false, open: false, disabled: false, checked: false,
      classList: {
        add: (...a) => a.forEach(x => cls.add(x)),
        remove: (...a) => a.forEach(x => cls.delete(x)),
        toggle: (x, f) => (f === undefined ? (cls.has(x) ? cls.delete(x) : cls.add(x)) : (f ? cls.add(x) : cls.delete(x))),
        contains: x => cls.has(x)
      },
      setAttribute: () => {},
      removeAttribute: () => {},
      getAttribute: () => '',
      focus: () => {},
      scrollIntoView: () => {}
    };
  };
  ['stu-makeup-updated', 'stu-makeup-notice',
    'stu-makeup-matches', 'stu-makeup-calendar',
    'sel-makeup-class', 'stu-makeup-all-list', 'sel-student-class'
  ].forEach(id => { els[id] = mkEl(id, ''); });

  const storage = { cc_makeup_guest_class: 'COURSE002' };
  const sandbox = {
    console, Date, Math, JSON, Set, Map, Array, Object, Number, String, Boolean, RegExp, Promise,
    setTimeout: () => 0, clearTimeout: () => {}, setInterval: () => 0, clearInterval: () => {},
    navigator: { userAgent: 'Mozilla/5.0' },
    localStorage: {
      getItem: k => (Object.prototype.hasOwnProperty.call(storage, k) ? storage[k] : null),
      setItem: (k, v) => { storage[k] = String(v); },
      removeItem: k => { delete storage[k]; }
    },
    sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    document: {
      cookie: '', hidden: false, activeElement: null,
      body: { classList: { add: () => {}, remove: () => {} } },
      addEventListener: () => {},
      getElementById: id => els[id] || null
    },
    window: { addEventListener: () => {}, location: { search: '', href: 'http://localhost/' } }
  };
  sandbox.window.document = sandbox.document;
  vm.createContext(sandbox);
  vm.runInContext(rulesJs + '\n' + scheduleJs + '\n' + studentJs, sandbox);

  // Unauthenticated student with guest own class = COURSE002
  const mkpState = vm.runInContext('stuMakeupState', sandbox);
  mkpState.loaded = true;
  mkpState.selectedLessonCode = 'U9AB';
  mkpState.data = {
    todayKey: '2026-12-26',
    roomUpdatedAt: '',
    roomSourceError: true,
    items: [
      { date: '2026-12-25', classId: 'COURSE002', courseGroup: 'COURSE', slot: '10-12', room: 'C3.01', lessonCode: 'U9AB', lessonTitle: 'UNIT 9', status: 'OK' },
      { date: '2026-12-28', classId: 'COURSE002', courseGroup: 'COURSE', slot: '10-12', room: 'C3.01', lessonCode: 'U9AB', lessonTitle: 'UNIT 9', status: 'OK' },
      { date: '2026-12-29', classId: 'COURSE004', courseGroup: 'COURSE', slot: '10-12', room: 'A4.09', lessonCode: 'U9AB', lessonTitle: 'UNIT 9', status: 'OK' }
    ]
  };
  sandbox.renderStudentMakeupScheduleUI();
  assert.strictEqual(els['stu-makeup-notice'].classList.contains('hidden'), false, 'roomSourceError notice visible');
  assert.ok(els['stu-makeup-matches'].innerHTML.includes('makeup-step-cls-pill is-active') && els['stu-makeup-matches'].innerHTML.includes('COURSE002'), 'Guest Step 1 renders 1-tap class pill selector with COURSE002 active');
  assert.ok(els['stu-makeup-matches'].innerHTML.includes('makeup-step-result-box') && els['stu-makeup-matches'].innerHTML.includes('COURSE004'), 'Step 3 shows upcoming make-up option COURSE004');
});

check('2.1: Make-up AFTER Home Date (offset classes) auto-credits Home Class and isolates Host Class', () => {
  // Dec 25: COURSE002 holds U9AB; 22001001 is absent ('-').
  const dec25Ms = Date.parse('2026-12-25T08:00:00Z');
  const rt = makeBaseRuntime(dec25Ms);
  const credA = 'CRED_22001001_OFFSET_TEST_1234';
  bindDevice(rt, '22001001', 'Nguyen Van A', credA, new Date(dec25Ms).toISOString());

  const ls = rt.ctx.ensureLessonScheduleTab(rt.ss);
  ls.appendRow(['2026-12-25', 'COURSE002', 'COURSE', '10-12', 'C3.01', 'U9AB', 'UNIT 9 (9A & 9B)', 'OK', '']);
  ls.appendRow(['2026-12-29', 'COURSE004', 'COURSE', '10-12', 'A4.09', 'U9AB', 'UNIT 9 (9A & 9B)', 'OK', '']);

  // Seed closed Dec 25 session on COURSE002 where 22001099 was P and 22001001 was absent
  rt.ss.getSheetByName('Sessions_Log').v.push([
    'SES_COURSE002_20261225', 'COURSE002', '25Dec_1500',
    new Date(dec25Ms), new Date(dec25Ms + 180000), new Date(dec25Ms + 900000), new Date(dec25Ms + 900000),
    10.8220, 106.6870, 100, 'STATIC'
  ]);
  rt.ss.getSheetByName('Attendance_Log').v.push([
    'ATT_C2_99', 'REQ_C2_99', 'SES_COURSE002_20261225', 'COURSE002', '22001099',
    'P', new Date(dec25Ms + 60000).toISOString(), 8, 10, 'STUDENT_APP'
  ]);

  // Dec 29: COURSE004 opens U9AB session
  const dec29Ms = Date.parse('2026-12-29T08:00:00Z');
  rt.setNow(dec29Ms);
  const startRes = openSession(rt, 'COURSE004', { lat: 10.8230, lng: 106.6880 });
  assert.strictEqual(startRes.ok, true);

  // PING shows COURSE004 open with courseGroup & todayLessonCode
  const ping = rt.callDoPost({ action: 'PING', studentId: '22001001', credential: credA });
  const c4Pub = ping.classes.find(c => c.classId === 'COURSE004');
  assert.strictEqual(c4Pub.courseGroup, 'COURSE');
  assert.strictEqual(c4Pub.todayLessonCode, 'U9AB');

  // 22001001 performs cross-class make-up check-in at COURSE004
  rt.advanceMs(30000);
  const mkpRes = rt.callDoPost({
    action: 'STUDENT_CHECKIN',
    makeupMode: true,
    homeClassId: 'COURSE002',
    hostClassId: 'COURSE004',
    classId: 'COURSE004',
    studentId: '22001001',
    credential: credA,
    qrPayload: 'BUTTON_GPS_CHECKIN',
    lat: 10.8230,
    lng: 106.6880,
    accuracy: 12,
    requestId: 'REQ_MKP_AFTER_1'
  });
  assert.strictEqual(mkpRes.ok, true);
  assert.strictEqual(mkpRes.code, 'CONFIRMED_MAKEUP_APPLIED');
  assert.strictEqual(mkpRes.receipt.homeDate, '2026-12-25');
  assert.strictEqual(mkpRes.receipt.lessonCode, 'U9AB');
  assert.strictEqual(mkpRes.receipt.status, 'P');
  assert.strictEqual(mkpRes.receipt.state, 'APPLIED');

  // Home Class Attendance_Log credited with MAKEUP_APP_COURSE004; Host Class has ZERO Attendance_Log rows for 22001001
  const attRows = rt.ss.getSheetByName('Attendance_Log').v.slice(1);
  assert.ok(attRows.some(r => r[3] === 'COURSE002' && r[4] === '22001001' && r[5] === 'P' && r[9] === 'MAKEUP_APP_COURSE004'));
  assert.ok(!attRows.some(r => r[3] === 'COURSE004' && r[4] === '22001001'), 'Host Class Attendance_Log must remain 100% isolated');

  // Home Class stats updated: 22001001 now has P=1, A=0
  assert.strictEqual(mkpRes.receipt.attendanceStats.P, 1);
  assert.strictEqual(mkpRes.receipt.attendanceStats.A, 0);

  // Lecturer state for COURSE004 lists 22001001 under makeupGuests, NOT roster
  const teaState = rt.callDoPost({
    action: 'TEACHER_GET_STATE',
    authMode: 'MASTER',
    teacherToken: rt.teacherKey,
    classId: 'COURSE004'
  });
  assert.strictEqual(teaState.roster.length, 1);
  assert.strictEqual(teaState.makeupGuests.length, 1);
  assert.strictEqual(teaState.makeupGuests[0].studentId, '22001001');
  assert.strictEqual(teaState.makeupGuests[0].homeClassId, 'COURSE002');
  assert.strictEqual(teaState.makeupGuests[0].homeDate, '2026-12-25');

  // Verify Sync.gs sees P for 22001001 on COURSE002 (2026-12-25) and does NOT see 22001001 on COURSE004
  const groups = rt.ctx.getGroupedSessionsByClassDate_(rt.ss);
  const c2Grp = groups.find(g => g.classId === 'COURSE002' && g.dayKey === '2026-12-25');
  const c4Grp = groups.find(g => g.classId === 'COURSE004' && g.dayKey === '2026-12-29');
  assert.ok(c2Grp && c4Grp);
  const c2Map = rt.ctx.getMergedAttendanceStatusMap_(rt.ss, 'COURSE002', c2Grp);
  const c4Map = rt.ctx.getMergedAttendanceStatusMap_(rt.ss, 'COURSE004', c4Grp);
  assert.strictEqual(c2Map['22001001'], 'P', 'Sync.gs reads credited make-up P on Home Class');
  assert.strictEqual(c4Map['22001001'], undefined, 'Sync.gs sees ZERO guest pollution on Host Class');
});

check('2.2: Make-up BEFORE Home Date (PENDING_FUTURE) auto-applies on Home Date and respects TEACHER_MANUAL', () => {
  const jan02Ms = Date.parse('2027-01-02T08:00:00Z');
  const rt = makeBaseRuntime(jan02Ms);
  const credA = 'CRED_22001001_FUTURE_TEST_1234';
  const credD = 'CRED_22001003_FUTURE_TEST_1234';
  bindDevice(rt, '22001001', 'Nguyen Van A', credA, new Date(jan02Ms).toISOString());
  bindDevice(rt, '22001003', 'Pham Minh D', credD, new Date(jan02Ms).toISOString());

  const ls = rt.ctx.ensureLessonScheduleTab(rt.ss);
  ls.appendRow(['2027-01-02', 'COURSE004', 'COURSE', '10-12', 'A4.09', 'U10AB', 'UNIT 10', 'OK', '']);
  ls.appendRow(['2027-01-04', 'COURSE002', 'COURSE', '10-12', 'C3.01', 'U10AB', 'UNIT 10', 'OK', '']);

  openSession(rt, 'COURSE004', { lat: 10.8230, lng: 106.6880 });
  rt.advanceMs(30000);

  const resA = rt.callDoPost({
    action: 'STUDENT_CHECKIN', makeupMode: true, homeClassId: 'COURSE002', hostClassId: 'COURSE004',
    classId: 'COURSE004', studentId: '22001001', credential: credA, qrPayload: 'BUTTON_GPS_CHECKIN',
    lat: 10.8230, lng: 106.6880, accuracy: 10, requestId: 'REQ_FUT_A'
  });
  const resD = rt.callDoPost({
    action: 'STUDENT_CHECKIN', makeupMode: true, homeClassId: 'COURSE002', hostClassId: 'COURSE004',
    classId: 'COURSE004', studentId: '22001003', credential: credD, qrPayload: 'BUTTON_GPS_CHECKIN',
    lat: 10.82301, lng: 106.68801, accuracy: 10, requestId: 'REQ_FUT_D'
  });
  assert.strictEqual(resA.ok, true);
  assert.strictEqual(resA.code, 'CONFIRMED_MAKEUP_FUTURE');
  assert.strictEqual(resA.receipt.state, 'PENDING_FUTURE');
  assert.strictEqual(resD.ok, true);

  // On Jan 02: COURSE002 has ZERO Sessions_Log rows yet (no fake future session)
  const sesBefore = rt.ss.getSheetByName('Sessions_Log').v.slice(1).filter(r => r[1] === 'COURSE002');
  assert.strictEqual(sesBefore.length, 0);

  // Advance to Jan 04 and open COURSE002 session -> PENDING_FUTURE auto-applies!
  const jan04Ms = Date.parse('2027-01-04T08:00:00Z');
  rt.setNow(jan04Ms);
  const startC2 = openSession(rt, 'COURSE002', { lat: 10.8220, lng: 106.6870 });
  assert.strictEqual(startC2.ok, true);

  const stA = startC2.roster.find(r => r.studentId === '22001001');
  const stD = startC2.roster.find(r => r.studentId === '22001003');
  assert.strictEqual(stA.status, 'P', 'Advance make-up auto-materialized as P on Home Date');
  assert.strictEqual(stD.status, 'P');

  const mkpRows = rt.ctx.readMakeupLogRows_(rt.ss);
  assert.strictEqual(mkpRows.find(r => r.studentId === '22001001').state, 'APPLIED');

  // Home lecturer manually overrides 22001003 to 'E' (TEACHER_MANUAL) -> MUST win over make-up
  const manRes = rt.callDoPost({
    action: 'TEACHER_MANUAL_MARK', authMode: 'MASTER', teacherToken: rt.teacherKey,
    classId: 'COURSE002', studentId: '22001003', status: 'E'
  });
  assert.strictEqual(manRes.ok, true);
  const daysAfter = rt.ctx.buildGroupedClassDayRecords_(rt.ss, 'COURSE002');
  const jan04Day = daysAfter.find(d => d.dayKey === '2027-01-04');
  assert.strictEqual(jan04Day.marks['22001001'], 'P');
  assert.strictEqual(jan04Day.marks['22001003'], 'E', 'TEACHER_MANUAL must always win over MAKEUP_APP');
});

check('2.3: Host Round 2 PIN_10S enforcement & auto-revert on skipped Host P2', () => {
  const dec25Ms = Date.parse('2026-12-25T08:00:00Z');
  const rt = makeBaseRuntime(dec25Ms);
  const credA = 'CRED_22001001_P2_TEST_123456';
  const credD = 'CRED_22001003_P2_TEST_123456';
  bindDevice(rt, '22001001', 'Nguyen Van A', credA, new Date(dec25Ms).toISOString());
  bindDevice(rt, '22001003', 'Pham Minh D', credD, new Date(dec25Ms).toISOString());

  const ls = rt.ctx.ensureLessonScheduleTab(rt.ss);
  ls.appendRow(['2026-12-25', 'COURSE002', 'COURSE', '10-12', 'C3.01', 'U9AB', 'UNIT 9', 'OK', '']);
  ls.appendRow(['2026-12-29', 'COURSE004', 'COURSE', '10-12', 'A4.09', 'U9AB', 'UNIT 9', 'OK', '']);

  rt.ss.getSheetByName('Sessions_Log').v.push([
    'SES_COURSE002_20261225', 'COURSE002', '25Dec_1500',
    new Date(dec25Ms), new Date(dec25Ms + 180000), new Date(dec25Ms + 900000), new Date(dec25Ms + 900000),
    10.8220, 106.6870, 100, 'STATIC'
  ]);
  rt.ss.getSheetByName('Attendance_Log').v.push([
    'ATT_C2_99', 'REQ_C2_99', 'SES_COURSE002_20261225', 'COURSE002', '22001099',
    'P', new Date(dec25Ms + 60000).toISOString(), 8, 10, 'STUDENT_APP'
  ]);

  const dec29Ms = Date.parse('2026-12-29T08:00:00Z');
  rt.setNow(dec29Ms);
  openSession(rt, 'COURSE004', { lat: 10.8230, lng: 106.6880 });
  rt.advanceMs(30000);

  // Both guests check into Host P1
  const p1A = rt.callDoPost({
    action: 'STUDENT_CHECKIN', makeupMode: true, homeClassId: 'COURSE002', hostClassId: 'COURSE004',
    classId: 'COURSE004', studentId: '22001001', credential: credA, qrPayload: 'BUTTON_GPS_CHECKIN',
    lat: 10.8230, lng: 106.6880, accuracy: 10, requestId: 'REQ_P1_A'
  });
  const p1D = rt.callDoPost({
    action: 'STUDENT_CHECKIN', makeupMode: true, homeClassId: 'COURSE002', hostClassId: 'COURSE004',
    classId: 'COURSE004', studentId: '22001003', credential: credD, qrPayload: 'BUTTON_GPS_CHECKIN',
    lat: 10.82302, lng: 106.68802, accuracy: 10, requestId: 'REQ_P1_D'
  });
  assert.strictEqual(p1A.ok, true);
  assert.strictEqual(p1D.ok, true);

  // Host closes P1 and opens Round 2 with PIN_10S
  rt.advanceMs(300000);
  rt.callDoPost({ action: 'TEACHER_CONTROL_SESSION', authMode: 'MASTER', teacherToken: rt.teacherKey, classId: 'COURSE004', subAction: 'CLOSE_NOW' });
  rt.advanceMs(60000);
  const r2Open = rt.callDoPost({
    action: 'TEACHER_CONTROL_SESSION', authMode: 'MASTER', teacherToken: rt.teacherKey,
    classId: 'COURSE004', subAction: 'OPEN_ROUND_2', durationMinutes: 5, qrMode: 'PIN_10S'
  });
  assert.strictEqual(r2Open.ok, true);
  assert.strictEqual(r2Open.activeSession.qrMode, 'PIN_10S');

  // Guest A tries BUTTON_GPS_CHECKIN without PIN -> ERR_PIN_REQUIRED with makeupMode: true
  const needPin = rt.callDoPost({
    action: 'STUDENT_CHECKIN', makeupMode: true, homeClassId: 'COURSE002', hostClassId: 'COURSE004',
    classId: 'COURSE004', studentId: '22001001', credential: credA, qrPayload: 'BUTTON_GPS_CHECKIN',
    lat: 10.8230, lng: 106.6880, accuracy: 10, requestId: 'REQ_P2_A_NOPIN'
  });
  assert.strictEqual(needPin.ok, false);
  assert.strictEqual(needPin.code, 'ERR_PIN_REQUIRED');
  assert.strictEqual(needPin.makeupMode, true);

  // Guest A submits valid PIN_10S -> succeeds; Guest D skips P2
  const hostCfg = rt.ctx.getClassesMap(rt.ss, false)['COURSE004'];
  const pinSeed = rt.ctx.getRound2PinSeed_(hostCfg.activeQrSecret, r2Open.activeSession.sessionId);
  const bucket = Math.floor(rt.now() / 10000);
  const validPin = rt.ctx.computePin4FromSeed(pinSeed, bucket);

  rt.advanceMs(3000);
  const p2A = rt.callDoPost({
    action: 'STUDENT_CHECKIN', makeupMode: true, homeClassId: 'COURSE002', hostClassId: 'COURSE004',
    classId: 'COURSE004', studentId: '22001001', credential: credA, qrPayload: 'PIN10:' + validPin,
    lat: 10.8230, lng: 106.6880, accuracy: 10, requestId: 'REQ_P2_A_OK'
  });
  assert.strictEqual(p2A.ok, true);
  assert.strictEqual(p2A.receipt.status, 'P');

  // Host closes Round 2 -> Guest D (who skipped P2) is auto-reverted in Makeup_Log AND Home Class!
  rt.advanceMs(30000);
  rt.callDoPost({ action: 'TEACHER_CONTROL_SESSION', authMode: 'MASTER', teacherToken: rt.teacherKey, classId: 'COURSE004', subAction: 'CLOSE_NOW' });

  const mkpRows = rt.ctx.readMakeupLogRows_(rt.ss);
  const rowA = mkpRows.find(r => r.studentId === '22001001');
  const rowD = mkpRows.find(r => r.studentId === '22001003');
  assert.strictEqual(rowA.state, 'APPLIED');
  assert.strictEqual(rowA.finalStatus, 'P');
  assert.strictEqual(rowD.state, 'REVERTED_P2');
  assert.strictEqual(rowD.finalStatus, '-');

  const c2Days = rt.ctx.buildGroupedClassDayRecords_(rt.ss, 'COURSE002');
  const dec25Day = c2Days.find(d => d.dayKey === '2026-12-25');
  assert.strictEqual(dec25Day.marks['22001001'], 'P', 'Guest who completed P2 keeps P on Home Class');
  assert.strictEqual(dec25Day.marks['22001003'], '-', 'Guest who skipped Host P2 is reverted to - on Home Class');
});

check('2.4: Anti-abuse guards (course mismatch, same class, already present, duplicate, device lock, GPS)', () => {
  const dec25Ms = Date.parse('2026-12-25T08:00:00Z');
  const rt = makeBaseRuntime(
    dec25Ms,
    [{ id: 'MATH101', name: 'MATH101 (10-12 T3)', regOpen: 'YES', lat: 10.8230, lng: 106.6880, radius: 100 }],
    { MATH101: [{ id: '22009999', name: 'Math Student' }] }
  );
  const credA = 'CRED_22001001_GUARD_12345678';
  const credB = 'CRED_22001002_GUARD_12345678';
  const credC = 'CRED_22001099_GUARD_12345678';
  bindDevice(rt, '22001001', 'Nguyen Van A', credA, new Date(dec25Ms).toISOString());
  bindDevice(rt, '22001002', 'Tran Thi B', credB, new Date(dec25Ms).toISOString());
  bindDevice(rt, '22001099', 'Le Van C', credC, new Date(dec25Ms).toISOString());

  const ls = rt.ctx.ensureLessonScheduleTab(rt.ss);
  ls.appendRow(['2026-12-25', 'COURSE002', 'COURSE', '10-12', 'C3.01', 'U9AB', 'UNIT 9', 'OK', '']);
  ls.appendRow(['2026-12-29', 'COURSE004', 'COURSE', '10-12', 'A4.09', 'U9AB', 'UNIT 9', 'OK', '']);
  ls.appendRow(['2026-12-29', 'MATH101', 'MATH', '10-12', 'B1.01', 'M1', 'Algebra', 'OK', '']);

  // Seed Dec 25 COURSE002 where 22001099 was ALREADY PRESENT
  rt.ss.getSheetByName('Sessions_Log').v.push([
    'SES_COURSE002_20261225', 'COURSE002', '25Dec_1500',
    new Date(dec25Ms), new Date(dec25Ms + 180000), new Date(dec25Ms + 900000), new Date(dec25Ms + 900000),
    10.8220, 106.6870, 100, 'STATIC'
  ]);
  rt.ss.getSheetByName('Attendance_Log').v.push([
    'ATT_C2_99', 'REQ_C2_99', 'SES_COURSE002_20261225', 'COURSE002', '22001099',
    'P', new Date(dec25Ms + 60000).toISOString(), 8, 10, 'STUDENT_APP'
  ]);

  const dec29Ms = Date.parse('2026-12-29T08:00:00Z');
  rt.setNow(dec29Ms);
  openSession(rt, 'COURSE004', { lat: 10.8230, lng: 106.6880 });
  openSession(rt, 'MATH101', { lat: 10.8230, lng: 106.6880 });
  rt.advanceMs(15000);

  // 1) Different course group -> ERR_MAKEUP_GROUP_MISMATCH
  const diffGrp = rt.callDoPost({
    action: 'STUDENT_CHECKIN', makeupMode: true, homeClassId: 'COURSE002', hostClassId: 'MATH101',
    classId: 'MATH101', studentId: '22001001', credential: credA, qrPayload: 'BUTTON_GPS_CHECKIN',
    lat: 10.8230, lng: 106.6880, accuracy: 10, requestId: 'REQ_G1'
  });
  assert.strictEqual(diffGrp.ok, false);
  assert.strictEqual(diffGrp.code, 'ERR_MAKEUP_GROUP_MISMATCH');

  // 2) Out of GPS range from Host room -> ERR_LOCATION_OUT_OF_RANGE
  const farGps = rt.callDoPost({
    action: 'STUDENT_CHECKIN', makeupMode: true, homeClassId: 'COURSE002', hostClassId: 'COURSE004',
    classId: 'COURSE004', studentId: '22001001', credential: credA, qrPayload: 'BUTTON_GPS_CHECKIN',
    lat: 10.8500, lng: 106.7100, accuracy: 10, requestId: 'REQ_G2'
  });
  assert.strictEqual(farGps.ok, false);
  assert.strictEqual(farGps.code, 'ERR_LOCATION_OUT_OF_RANGE');

  // 3) Wrong device credential -> ERR_CREDENTIAL_MISMATCH
  const wrongDev = rt.callDoPost({
    action: 'STUDENT_CHECKIN', makeupMode: true, homeClassId: 'COURSE002', hostClassId: 'COURSE004',
    classId: 'COURSE004', studentId: '22001001', credential: 'CRED_FORGED_DEVICE_000000000', qrPayload: 'BUTTON_GPS_CHECKIN',
    lat: 10.8230, lng: 106.6880, accuracy: 10, requestId: 'REQ_G3'
  });
  assert.strictEqual(wrongDev.ok, false);
  assert.strictEqual(wrongDev.code, 'ERR_CREDENTIAL_MISMATCH');

  // 4) Already Present on Home Date -> ERR_MAKEUP_ALREADY_PRESENT
  const alreadyPres = rt.callDoPost({
    action: 'STUDENT_CHECKIN', makeupMode: true, homeClassId: 'COURSE002', hostClassId: 'COURSE004',
    classId: 'COURSE004', studentId: '22001099', credential: credC, qrPayload: 'BUTTON_GPS_CHECKIN',
    lat: 10.8230, lng: 106.6880, accuracy: 10, requestId: 'REQ_G4'
  });
  assert.strictEqual(alreadyPres.ok, false);
  assert.strictEqual(alreadyPres.code, 'ERR_MAKEUP_ALREADY_PRESENT');

  // 5) Same student tries duplicate make-up for same Home Date at a 3rd class -> ERR_MAKEUP_DUPLICATE
  const okFirst = rt.callDoPost({
    action: 'STUDENT_CHECKIN', makeupMode: true, homeClassId: 'COURSE002', hostClassId: 'COURSE004',
    classId: 'COURSE004', studentId: '22001001', credential: credA, qrPayload: 'BUTTON_GPS_CHECKIN',
    lat: 10.8230, lng: 106.6880, accuracy: 10, requestId: 'REQ_G5'
  });
  assert.strictEqual(okFirst.ok, true);

  // Add COURSE003 teaching U9AB on Dec 30 and try duplicate
  rt.ss.getSheetByName('Classes_Config').v.push(['COURSE003', 'COURSE003 (10-12 T4)', 'SEC3', 10.8230, 106.6880, 100, 15, 60, 'YES', '']);
  ls.appendRow(['2026-12-30', 'COURSE003', 'COURSE', '10-12', 'C2.01', 'U9AB', 'UNIT 9', 'OK', '']);
  rt.ctx.invalidateSystemCache();
  rt.setNow(Date.parse('2026-12-30T08:00:00Z'));
  openSession(rt, 'COURSE003', { lat: 10.8230, lng: 106.6880 });
  rt.advanceMs(10000);

  const dupRes = rt.callDoPost({
    action: 'STUDENT_CHECKIN', makeupMode: true, homeClassId: 'COURSE002', hostClassId: 'COURSE003',
    classId: 'COURSE003', studentId: '22001001', credential: credA, qrPayload: 'BUTTON_GPS_CHECKIN',
    lat: 10.8230, lng: 106.6880, accuracy: 10, requestId: 'REQ_G6'
  });
  assert.strictEqual(dupRes.ok, false);
  assert.strictEqual(dupRes.code, 'ERR_MAKEUP_DUPLICATE');
});

check('2.5: Tier 2 manual targetHomeDate fallback, TEACHER_REVOKE_MAKEUP & startNewSemesterWizard cleanup', () => {
  const dec25Ms = Date.parse('2026-12-25T08:00:00Z');
  const rt = makeBaseRuntime(dec25Ms);
  const credA = 'CRED_22001001_TIER2_12345678';
  bindDevice(rt, '22001001', 'Nguyen Van A', credA, new Date(dec25Ms).toISOString());

  // Seed closed Dec 25 session on COURSE002 where 22001001 was absent, and NO Lesson_Schedule rows!
  rt.ss.getSheetByName('Sessions_Log').v.push([
    'SES_COURSE002_20261225', 'COURSE002', '25Dec_1500',
    new Date(dec25Ms), new Date(dec25Ms + 180000), new Date(dec25Ms + 900000), new Date(dec25Ms + 900000),
    10.8220, 106.6870, 100, 'STATIC'
  ]);
  rt.ss.getSheetByName('Attendance_Log').v.push([
    'ATT_C2_99', 'REQ_C2_99', 'SES_COURSE002_20261225', 'COURSE002', '22001099',
    'P', new Date(dec25Ms + 60000).toISOString(), 8, 10, 'STUDENT_APP'
  ]);

  const dec29Ms = Date.parse('2026-12-29T08:00:00Z');
  rt.setNow(dec29Ms);
  openSession(rt, 'COURSE004', { lat: 10.8230, lng: 106.6880 });
  rt.advanceMs(15000);

  // Without targetHomeDate -> ERR_MAKEUP_DATE_REQUIRED with absentDates
  const needDate = rt.callDoPost({
    action: 'STUDENT_CHECKIN', makeupMode: true, homeClassId: 'COURSE002', hostClassId: 'COURSE004',
    classId: 'COURSE004', studentId: '22001001', credential: credA, qrPayload: 'BUTTON_GPS_CHECKIN',
    lat: 10.8230, lng: 106.6880, accuracy: 10, requestId: 'REQ_T2_1'
  });
  assert.strictEqual(needDate.ok, false);
  assert.strictEqual(needDate.code, 'ERR_MAKEUP_DATE_REQUIRED');
  assert.deepStrictEqual(needDate.absentDates, ['2026-12-25']);

  // With valid targetHomeDate -> succeeds with MANUAL_TARGET_DATE note
  rt.advanceMs(5000);
  const okTier2 = rt.callDoPost({
    action: 'STUDENT_CHECKIN', makeupMode: true, homeClassId: 'COURSE002', hostClassId: 'COURSE004',
    classId: 'COURSE004', studentId: '22001001', credential: credA, qrPayload: 'BUTTON_GPS_CHECKIN',
    targetHomeDate: '2026-12-25', lat: 10.8230, lng: 106.6880, accuracy: 10, requestId: 'REQ_T2_2'
  });
  assert.strictEqual(okTier2.ok, true);
  assert.strictEqual(okTier2.code, 'CONFIRMED_MAKEUP_APPLIED');
  const mkpRow = rt.ctx.readMakeupLogRows_(rt.ss)[0];
  assert.ok(mkpRow.note.includes('MANUAL_TARGET_DATE'));

  // Host lecturer revokes make-up 1-tap -> reverts Home Class mark back to '-' and blocks re-check-in
  const revRes = rt.callDoPost({
    action: 'TEACHER_REVOKE_MAKEUP', authMode: 'MASTER', teacherToken: rt.teacherKey,
    classId: 'COURSE004', makeupId: mkpRow.makeupId
  });
  assert.strictEqual(revRes.ok, true);
  assert.strictEqual(revRes.makeupGuests[0].state, 'REVOKED_TEACHER');

  const c2DaysAfterRev = rt.ctx.buildGroupedClassDayRecords_(rt.ss, 'COURSE002');
  assert.strictEqual(c2DaysAfterRev.find(d => d.dayKey === '2026-12-25').marks['22001001'], '-');

  rt.advanceMs(5000);
  const retryAfterRev = rt.callDoPost({
    action: 'STUDENT_CHECKIN', makeupMode: true, homeClassId: 'COURSE002', hostClassId: 'COURSE004',
    classId: 'COURSE004', studentId: '22001001', credential: credA, qrPayload: 'BUTTON_GPS_CHECKIN',
    targetHomeDate: '2026-12-25', lat: 10.8230, lng: 106.6880, accuracy: 10, requestId: 'REQ_T2_3'
  });
  assert.strictEqual(retryAfterRev.ok, false);
  assert.strictEqual(retryAfterRev.code, 'ERR_REVOKED_BY_TEACHER');

  // startNewSemesterWizard clears Makeup_Log only after backup succeeds
  rt.ctx.SpreadsheetApp.getUi = () => ({
    Button: { YES: 'YES', OK: 'OK' },
    ButtonSet: { YES_NO: 'YES_NO', OK: 'OK' },
    alert: () => 'YES'
  });
  rt.ctx.DriveApp = {
    getFileById: () => ({ makeCopy: () => ({ getId: () => 'ARCHIVE_BACKUP_ID_001' }) })
  };
  rt.ctx.startNewSemesterWizard();
  assert.strictEqual(rt.ctx.readMakeupLogRows_(rt.ss).length, 0, 'startNewSemesterWizard must clear Makeup_Log after backup');
});

check('2.6: Frontend Phase 2 student make-up check-in banner & lecturer make-up guest list UI', () => {
  const rulesJs = fs.readFileSync(path.join(ROOT, 'js/attendance-rules.js'), 'utf8');
  const scheduleJs = fs.readFileSync(path.join(ROOT, 'js/schedule-config.js'), 'utf8');
  const studentJs = fs.readFileSync(path.join(ROOT, 'js/student.js'), 'utf8');
  const teacherJs = fs.readFileSync(path.join(ROOT, 'js/teacher.js'), 'utf8');

  const els = {};
  const mkEl = (id, initVal = '') => {
    const cls = new Set();
    return {
      id, value: initVal, innerHTML: '', textContent: '', hidden: false, disabled: false, checked: false,
      classList: {
        add: (...a) => a.forEach(x => cls.add(x)),
        remove: (...a) => a.forEach(x => cls.delete(x)),
        toggle: (x, f) => (f === undefined ? (cls.has(x) ? cls.delete(x) : cls.add(x)) : (f ? cls.add(x) : cls.delete(x))),
        contains: x => cls.has(x)
      },
      setAttribute: () => {},
      getAttribute: () => '',
      focus: () => {}
    };
  };
  ['stu-makeup-checkin-banner', 'chk-stu-makeup-mode', 'lbl-stu-makeup-mode', 'stu-makeup-checkin-fields',
    'stu-makeup-host-wrap', 'sel-makeup-host-class', 'stu-makeup-credit-hint', 'stu-makeup-target-date-wrap',
    'lbl-makeup-target-date', 'sel-makeup-target-date', 'btn-start-checkin', 'sel-student-class',
    'tea-makeup-guests-box'
  ].forEach(id => { els[id] = mkEl(id, id === 'sel-student-class' ? 'COURSE002' : ''); });

  const storage = {
    cc_active_inst: 'INST_1',
    cc_student_profiles: JSON.stringify({
      INST_1: {
        studentId: '22001001',
        fullName: 'Nguyen Van A',
        apiUrl: 'https://script.google.com/macros/s/TEST/exec',
        enrolledClasses: [{ classId: 'COURSE002', className: 'COURSE002', sessionOpenNow: false }]
      }
    })
  };
  const ctx = vm.createContext({
    console, Date, Math, JSON, Set, Map, Array, Object, Number, String, Boolean, RegExp, Promise,
    setTimeout: () => 0, clearTimeout: () => {}, setInterval: () => 0, clearInterval: () => {},
    navigator: { userAgent: 'Mozilla/5.0' },
    localStorage: {
      getItem: k => (Object.prototype.hasOwnProperty.call(storage, k) ? storage[k] : null),
      setItem: (k, v) => { storage[k] = String(v); },
      removeItem: k => { delete storage[k]; }
    },
    sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    document: {
      cookie: '', hidden: false, activeElement: null,
      body: { classList: { add: () => {}, remove: () => {} } },
      addEventListener: () => {},
      getElementById: id => els[id] || null,
      querySelectorAll: () => []
    },
    window: { addEventListener: () => {}, location: { search: '', href: 'http://localhost/' } }
  });
  ctx.window.document = ctx.document;
  vm.runInContext(rulesJs + '\n' + scheduleJs + '\n' + studentJs + '\n' + teacherJs, ctx);

  // Student sees sibling COURSE004 open with U9AB mapped to COURSE002 (2026-12-25)
  vm.runInContext(`
    stuLivePublicClasses = [
      { classId: 'COURSE002', courseGroup: 'COURSE', sessionOpenNow: false },
      { classId: 'COURSE004', courseGroup: 'COURSE', sessionOpenNow: true, activeRound: 1, activeQrMode: 'STATIC', todayLessonCode: 'U9AB', todayLessonTitle: 'UNIT 9 (9A & 9B)' }
    ];
    stuMakeupState.data = {
      todayKey: '2026-12-29',
      items: [
        { date: '2026-12-25', classId: 'COURSE002', courseGroup: 'COURSE', lessonCode: 'U9AB', lessonTitle: 'UNIT 9 (9A & 9B)', status: 'OK' },
        { date: '2026-12-29', classId: 'COURSE004', courseGroup: 'COURSE', lessonCode: 'U9AB', lessonTitle: 'UNIT 9 (9A & 9B)', status: 'OK' }
      ]
    };
  `, ctx);
  ctx.renderStudentMakeupCheckInPanel_();
  assert.strictEqual(els['stu-makeup-checkin-banner'].classList.contains('hidden'), false, 'Banner appears when sibling class is open');
  assert.ok(els['lbl-stu-makeup-mode'].textContent.includes('COURSE004'));

  // Toggle make-up mode ON -> shows auto-credit hint and switches main CTA to make-up label
  ctx.onStudentMakeupModeToggle(true);
  assert.strictEqual(els['stu-makeup-checkin-fields'].classList.contains('hidden'), false);
  assert.strictEqual(els['stu-makeup-credit-hint'].classList.contains('hidden'), false);
  assert.ok(els['stu-makeup-credit-hint'].textContent.includes('25/12/2026'));
  assert.ok(els['btn-start-checkin'].innerHTML.includes('COURSE004'));

  // Lecturer make-up guests box renders guest row + revoke button & respects Hide Names privacy mode
  vm.runInContext(`
    selectedTeacherClassId = 'COURSE004';
    showRosterNames = true;
    teacherState = {
      makeupGuests: [{
        makeupId: 'MKP_TEST_01', studentId: '22001001', fullName: 'Nguyen Van A',
        homeClassId: 'COURSE002', homeDate: '2026-12-25', lessonCode: 'U9AB',
        finalStatus: 'P', state: 'APPLIED', p2Pending: false
      }]
    };
  `, ctx);
  ctx.renderTeacherMakeupGuests();
  assert.strictEqual(els['tea-makeup-guests-box'].classList.contains('hidden'), false);
  assert.ok(els['tea-makeup-guests-box'].innerHTML.includes('Nguyen Van A'));
  assert.ok(els['tea-makeup-guests-box'].innerHTML.includes('promptTeacherRevokeMakeup'));

  vm.runInContext('showRosterNames = false;', ctx);
  ctx.renderTeacherMakeupGuests();
  assert.ok(!els['tea-makeup-guests-box'].innerHTML.includes('Nguyen Van A'), 'Privacy mode hides full name of make-up guests too');
  assert.ok(els['tea-makeup-guests-box'].innerHTML.includes('***001'));
});

check('2.7: End-to-end scoring (P/L/BAN recovery) + Master Grid + Two-Way Sync.gs push to Drive Class Sheet', () => {
  const dec25Ms = Date.parse('2026-12-25T08:00:00Z');
  const rt = makeBaseRuntime(dec25Ms);
  const credA = 'CRED_22001001_SCORE_SYNC_1234';
  const credD = 'CRED_22001003_SCORE_SYNC_1234';
  bindDevice(rt, '22001001', 'Nguyen Van A', credA, new Date(dec25Ms).toISOString());
  bindDevice(rt, '22001003', 'Pham Minh D', credD, new Date(dec25Ms).toISOString());

  const ls = rt.ctx.ensureLessonScheduleTab(rt.ss);
  ls.appendRow(['2026-12-25', 'COURSE002', 'COURSE', '10-12', 'C3.01', 'U9AB', 'UNIT 9', 'OK', '']);
  ls.appendRow(['2026-12-29', 'COURSE004', 'COURSE', '10-12', 'A4.09', 'U9AB', 'UNIT 9', 'OK', '']);

  // Seed 7 past sessions for COURSE002 where 22001001 was absent on all 7 -> BAN (A=7 > banAbsences=6, score=3.0)
  const pastDays = [
    { d: '2026-12-04', ms: Date.parse('2026-12-04T08:00:00Z'), lbl: '04Dec_1500' },
    { d: '2026-12-08', ms: Date.parse('2026-12-08T08:00:00Z'), lbl: '08Dec_1500' },
    { d: '2026-12-11', ms: Date.parse('2026-12-11T08:00:00Z'), lbl: '11Dec_1500' },
    { d: '2026-12-15', ms: Date.parse('2026-12-15T08:00:00Z'), lbl: '15Dec_1500' },
    { d: '2026-12-18', ms: Date.parse('2026-12-18T08:00:00Z'), lbl: '18Dec_1500' },
    { d: '2026-12-22', ms: Date.parse('2026-12-22T08:00:00Z'), lbl: '22Dec_1500' },
    { d: '2026-12-25', ms: dec25Ms, lbl: '25Dec_1500' }
  ];
  pastDays.forEach((pd, idx) => {
    const sid = 'SES_COURSE002_' + pd.d.replace(/-/g, '');
    rt.ss.getSheetByName('Sessions_Log').v.push([
      sid, 'COURSE002', pd.lbl,
      new Date(pd.ms), new Date(pd.ms + 180000), new Date(pd.ms + 900000), new Date(pd.ms + 900000),
      10.8220, 106.6870, 100, 'STATIC'
    ]);
    // 22001099 present on all 7; 22001003 present on first 6, absent on Dec 25; 22001001 absent on all 7
    rt.ss.getSheetByName('Attendance_Log').v.push([
      'ATT_99_' + idx, 'REQ_99_' + idx, sid, 'COURSE002', '22001099',
      'P', new Date(pd.ms + 60000).toISOString(), 8, 10, 'STUDENT_APP'
    ]);
    if (idx < 6) {
      rt.ss.getSheetByName('Attendance_Log').v.push([
        'ATT_D_' + idx, 'REQ_D_' + idx, sid, 'COURSE002', '22001003',
        'P', new Date(pd.ms + 60000).toISOString(), 8, 10, 'STUDENT_APP'
      ]);
    }
  });

  // Verify BEFORE make-up: 22001001 is BAN (A=7, score=3.0); 22001003 is OK (P=6, A=1, score=9.0)
  const beforeStats = rt.ctx.getClassAttendanceStatsMap_(rt.ss, 'COURSE002', true);
  assert.strictEqual(beforeStats['22001001'].A, 7);
  assert.strictEqual(beforeStats['22001001'].attendanceScore, 3);
  assert.strictEqual(beforeStats['22001001'].examStatus, 'BAN');
  assert.strictEqual(beforeStats['22001003'].P, 6);
  assert.strictEqual(beforeStats['22001003'].A, 1);
  assert.strictEqual(beforeStats['22001003'].attendanceScore, 9);

  // Seed _Sync_Base as if Dec 25 was ALREADY synced previously to Drive Sheet ('22001001': '-', '22001003': '-', '22001099': 'P')
  const driveUpdatedMs = Date.parse('2026-12-25T11:00:00Z');
  rt.ctx.writeSyncBaseBatch_(rt.ss, [{
    classId: 'COURSE002',
    dayKey: '2026-12-25',
    fileId: 'DRIVE_SHEET_C2',
    base: { '22001001': '-', '22001003': '-', '22001099': 'P' },
    sheetModifiedMs: driveUpdatedMs,
    styleHash: rt.ctx.syncStyleKey_(),
    paused: 0
  }], []);

  // Dec 29: COURSE004 opens U9AB; 22001001 arrives ON TIME (P), 22001003 arrives LATE (L)
  const dec29Ms = Date.parse('2026-12-29T08:00:00Z');
  rt.setNow(dec29Ms);
  openSession(rt, 'COURSE004', { lat: 10.8230, lng: 106.6880 });

  rt.advanceMs(30000); // within presentMins -> P
  const mkpA = rt.callDoPost({
    action: 'STUDENT_CHECKIN', makeupMode: true, homeClassId: 'COURSE002', hostClassId: 'COURSE004',
    classId: 'COURSE004', studentId: '22001001', credential: credA, qrPayload: 'BUTTON_GPS_CHECKIN',
    lat: 10.8230, lng: 106.6880, accuracy: 10, requestId: 'REQ_SCORE_A'
  });
  assert.strictEqual(mkpA.ok, true);
  assert.strictEqual(mkpA.receipt.status, 'P');

  rt.advanceMs(4 * 60000); // past 3-min presentMins, within lateMins -> L
  const mkpD = rt.callDoPost({
    action: 'STUDENT_CHECKIN', makeupMode: true, homeClassId: 'COURSE002', hostClassId: 'COURSE004',
    classId: 'COURSE004', studentId: '22001003', credential: credD, qrPayload: 'BUTTON_GPS_CHECKIN',
    lat: 10.82301, lng: 106.68801, accuracy: 10, requestId: 'REQ_SCORE_D'
  });
  assert.strictEqual(mkpD.ok, true);
  assert.strictEqual(mkpD.receipt.status, 'L');

  // 1) Verify Attendance Score & Exam Status AFTER make-up:
  //    22001001: A drops 7 -> 6, P rises 0 -> 1, score rises 3.0 -> 4.0, examStatus recovers BAN -> WARN!
  //    22001003: A drops 1 -> 0, L rises 0 -> 1, score rises 9.0 -> 9.5 (-0.5 for Late)!
  const afterStats = rt.ctx.getClassAttendanceStatsMap_(rt.ss, 'COURSE002', true);
  assert.strictEqual(afterStats['22001001'].P, 1);
  assert.strictEqual(afterStats['22001001'].A, 6);
  assert.strictEqual(afterStats['22001001'].attendanceScore, 4);
  assert.strictEqual(afterStats['22001001'].examStatus, 'WARN', 'Making up 1 class lifts student out of BAN');
  assert.strictEqual(afterStats['22001003'].P, 6);
  assert.strictEqual(afterStats['22001003'].L, 1);
  assert.strictEqual(afterStats['22001003'].A, 0);
  assert.strictEqual(afterStats['22001003'].attendanceScore, 9.5, 'Late make-up deducts 0.5pt instead of 1.0pt');

  // 2) Verify Master Sheet Class Tab (COURSE002) rebuilt with exact Total_Present / Total_Late
  const c2Tab = rt.ss.getSheetByName('COURSE002').v;
  const rowA = c2Tab.find(r => String(r[1]) === '22001001');
  const rowD = c2Tab.find(r => String(r[1]) === '22001003');
  assert.strictEqual(rowA[3], 1, 'Master tab COURSE002 Total_Present updated to 1 for 22001001');
  assert.strictEqual(rowD[3], 6, 'Master tab COURSE002 Total_Present stays 6 for 22001003');
  assert.strictEqual(rowD[4], 1, 'Master tab COURSE002 Total_Late updated to 1 for 22001003');

  // 3) Verify BOTH Button 2 (syncTodayAttendance) & Sync.gs push ONLY the changed past cells ('22001001': 'P', '22001003': 'L') to Drive Target Sheet for Dec 25!
  const pushedCalls = [];
  rt.ctx.resolveClassTargetFile_ = (ss, cid) => (cid === 'COURSE002'
    ? { fileId: 'DRIVE_SHEET_C2', isGoogleSheet: true, lastUpdatedMs: driveUpdatedMs, name: 'COURSE002' }
    : null);
  rt.ctx.updateTargetAttendanceFile_ = (ti, cid, cname, day, month, toSheet) => {
    pushedCalls.push({ fileId: ti.fileId, cid, day, month, toSheet: Object.assign({}, toSheet) });
    return { sheetName: 'COURSE002', afterModifiedMs: rt.now(), previousCells: [], skippedSids: [] };
  };
  rt.ctx.DriveApp = {
    getFileById: () => ({ getLastUpdated: () => new Date(driveUpdatedMs) })
  };
  rt.ctx.extractRosterFromTargetFile_ = () => ({
    sheetName: 'COURSE002',
    dateColumns: [{
      dayKey: '2026-12-25',
      marks: { '22001001': '-', '22001003': '-', '22001099': 'P' }
    }]
  });

  // Button 2 (syncTodayAttendance) with NO prompt needed for already-synced past days that have pushDiff
  rt.ctx.SpreadsheetApp.getUi = () => ({
    Button: { YES: 'YES', NO: 'NO', OK: 'OK' },
    ButtonSet: { YES_NO: 'YES_NO', OK: 'OK' },
    alert: () => 'NO' // decline unsynced earlier days, ONLY already-synced Dec 25 pushDiff + today should run
  });
  rt.ctx.syncTodayAttendance();
  const c2Push = pushedCalls.find(p => p.cid === 'COURSE002' && p.day === 25 && p.month === 12);
  assert.ok(c2Push, 'Button 2 (syncTodayAttendance) must push past Dec 25 make-up changes to Drive Sheet immediately');
  assert.deepStrictEqual(c2Push.toSheet, { '22001001': 'P', '22001003': 'L' });

  // Confirm _Sync_Base updated to P/L so subsequent syncs are no-ops
  const baseAfter = rt.ctx.readSyncBaseAll_(rt.ss).map['COURSE002|2026-12-25'];
  assert.strictEqual(baseAfter.base['22001001'], 'P');
  assert.strictEqual(baseAfter.base['22001003'], 'L');
});

check('2.8: Home Class OPEN_ROUND_2 mirrors APPLIED & PENDING_FUTURE make-ups onto live P2 roster', () => {
  const dec26Ms = Date.parse('2026-12-26T02:00:00Z'); // 09:00 VN
  const rt = makeBaseRuntime(dec26Ms);
  const credA = 'CRED_22001001_R2_PROP_123456';
  const credD = 'CRED_22001003_R2_PROP_123456';
  bindDevice(rt, '22001001', 'Nguyen Van A', credA, new Date(dec26Ms).toISOString());
  bindDevice(rt, '22001003', 'Pham Minh D', credD, new Date(dec26Ms).toISOString());

  const ls = rt.ctx.ensureLessonScheduleTab(rt.ss);
  ls.appendRow(['2026-12-26', 'COURSE004', 'COURSE', '1-3', 'A4.09', 'U10AB', 'UNIT 10', 'OK', '']);
  ls.appendRow(['2026-12-27', 'COURSE002', 'COURSE', '7-9', 'C3.01', 'U10AB', 'UNIT 10', 'OK', '']);
  ls.appendRow(['2026-12-27', 'COURSE004', 'COURSE', '1-3', 'A4.09', 'U10AB', 'UNIT 10', 'OK', '']);

  // Dec 26: 22001001 makes up U10AB EARLY at COURSE004 (PENDING_FUTURE for COURSE002 Dec 27)
  openSession(rt, 'COURSE004', { lat: 10.8230, lng: 106.6880 });
  rt.advanceMs(30000);
  const earlyRes = rt.callDoPost({
    action: 'STUDENT_CHECKIN', makeupMode: true, homeClassId: 'COURSE002', hostClassId: 'COURSE004',
    classId: 'COURSE004', studentId: '22001001', credential: credA, qrPayload: 'BUTTON_GPS_CHECKIN',
    lat: 10.8230, lng: 106.6880, accuracy: 10, requestId: 'REQ_R2P_EARLY'
  });
  assert.strictEqual(earlyRes.ok, true);
  assert.strictEqual(earlyRes.receipt.state, 'PENDING_FUTURE');

  // Dec 27 morning (08:00 VN = 01:00 UTC): 22001003 makes up SAME-DAY morning at COURSE004 (APPLIED for COURSE002 Dec 27)
  rt.setNow(Date.parse('2026-12-27T01:00:00Z'));
  openSession(rt, 'COURSE004', { lat: 10.8230, lng: 106.6880 });
  rt.advanceMs(30000);
  const sameDayRes = rt.callDoPost({
    action: 'STUDENT_CHECKIN', makeupMode: true, homeClassId: 'COURSE002', hostClassId: 'COURSE004',
    classId: 'COURSE004', studentId: '22001003', credential: credD, qrPayload: 'BUTTON_GPS_CHECKIN',
    lat: 10.82301, lng: 106.68801, accuracy: 10, requestId: 'REQ_R2P_SAMEDAY'
  });
  assert.strictEqual(sameDayRes.ok, true);
  assert.strictEqual(sameDayRes.receipt.state, 'APPLIED');

  // Dec 27 afternoon (13:00 VN = 06:00 UTC): COURSE002 opens P1 -> BOTH 22001001 & 22001003 show P on live P1 roster
  rt.setNow(Date.parse('2026-12-27T06:00:00Z'));
  openSession(rt, 'COURSE002', { lat: 10.8220, lng: 106.6870 });
  const stateP1 = rt.callDoPost({
    action: 'TEACHER_GET_STATE', authMode: 'MASTER', teacherToken: rt.teacherKey, classId: 'COURSE002'
  });
  assert.strictEqual(stateP1.roster.find(r => r.studentId === '22001001').finalStatus, 'P');
  assert.strictEqual(stateP1.roster.find(r => r.studentId === '22001003').finalStatus, 'P');

  // Close P1 and open Round 2 on COURSE002 -> BOTH make-up students MUST stay P (NOT '-') on live Round 2 roster!
  rt.advanceMs(20 * 60000);
  rt.callDoPost({
    action: 'TEACHER_CONTROL_SESSION', authMode: 'MASTER', teacherToken: rt.teacherKey,
    classId: 'COURSE002', subAction: 'CLOSE_NOW'
  });
  rt.advanceMs(60000);
  const openR2 = rt.callDoPost({
    action: 'TEACHER_CONTROL_SESSION', authMode: 'MASTER', teacherToken: rt.teacherKey,
    classId: 'COURSE002', subAction: 'OPEN_ROUND_2', durationMinutes: 5, qrMode: 'PIN_10S'
  });
  assert.strictEqual(openR2.ok, true);
  assert.strictEqual(openR2.round2OpenedToday, true);
  const rowA = openR2.roster.find(r => r.studentId === '22001001');
  const rowD = openR2.roster.find(r => r.studentId === '22001003');
  const row99 = openR2.roster.find(r => r.studentId === '22001099');
  assert.strictEqual(rowA.p2Status, 'P', 'Advance make-up student must be mirrored to Home Class P2');
  assert.strictEqual(rowA.finalStatus, 'P', 'Advance make-up student must stay P on Home Class live P2 roster');
  assert.strictEqual(rowD.p2Status, 'P', 'Same-day make-up student must be mirrored to Home Class P2');
  assert.strictEqual(rowD.finalStatus, 'P', 'Same-day make-up student must stay P on Home Class live P2 roster');
  assert.strictEqual(row99.finalStatus, '-', 'Absent student who did not attend remains -');
});

check('2.9: Lecturer TEACHER_LOOKUP_MAKEUP_STUDENT + TEACHER_MANUAL_MAKEUP (past, future, P2-immune, guards)', () => {
  const dec25Ms = Date.parse('2026-12-25T08:00:00Z');
  const rt = makeBaseRuntime(dec25Ms);

  const ls = rt.ctx.ensureLessonScheduleTab(rt.ss);
  ls.appendRow(['2026-12-25', 'COURSE002', 'COURSE', '10-12', 'C3.01', 'U9AB', 'UNIT 9', 'OK', '']);
  ls.appendRow(['2026-12-29', 'COURSE004', 'COURSE', '10-12', 'A4.09', 'U9AB', 'UNIT 9', 'OK', '']);
  ls.appendRow(['2026-12-30', 'COURSE002', 'COURSE', '10-12', 'C3.01', 'U10AB', 'UNIT 10', 'OK', '']);

  // Seed Dec 25 session where 22001001 was absent
  rt.ss.getSheetByName('Sessions_Log').v.push([
    'SES_COURSE002_20261225', 'COURSE002', '25Dec_1500',
    new Date(dec25Ms), new Date(dec25Ms + 180000), new Date(dec25Ms + 900000), new Date(dec25Ms + 900000),
    10.8220, 106.6870, 100, 'STATIC'
  ]);

  rt.setNow(Date.parse('2026-12-29T08:00:00Z'));

  // Lookup student on same Host roster -> rejected
  const sameCls = rt.callDoPost({
    action: 'TEACHER_LOOKUP_MAKEUP_STUDENT', authMode: 'MASTER', teacherToken: rt.teacherKey,
    hostClassId: 'COURSE004', studentId: '22001002'
  });
  assert.strictEqual(sameCls.ok, false);
  assert.strictEqual(sameCls.code, 'ERR_MAKEUP_SAME_CLASS');

  // Lookup unknown student -> rejected
  const unknownStu = rt.callDoPost({
    action: 'TEACHER_LOOKUP_MAKEUP_STUDENT', authMode: 'MASTER', teacherToken: rt.teacherKey,
    hostClassId: 'COURSE004', studentId: '99999999'
  });
  assert.strictEqual(unknownStu.ok, false);
  assert.strictEqual(unknownStu.code, 'ERR_NOT_ON_ROSTER');

  // Lookup valid sibling student 22001001 -> suggests COURSE002 and Dec 25 (U9AB) + Dec 30 upcoming
  const found = rt.callDoPost({
    action: 'TEACHER_LOOKUP_MAKEUP_STUDENT', authMode: 'MASTER', teacherToken: rt.teacherKey,
    hostClassId: 'COURSE004', studentId: '22001001'
  });
  assert.strictEqual(found.ok, true);
  assert.strictEqual(found.fullName, 'Nguyen Van A');
  assert.strictEqual(found.homeClasses[0].classId, 'COURSE002');
  assert.strictEqual(found.homeClasses[0].suggestedDate, '2026-12-25');
  assert.ok(found.homeClasses[0].dateOptions.some(o => o.date === '2026-12-30' && o.kind === 'UPCOMING'));

  // Lecturer manually records 22001001 as L for past Dec 25 (even without opening Host session!)
  const manRes = rt.callDoPost({
    action: 'TEACHER_MANUAL_MAKEUP', authMode: 'MASTER', teacherToken: rt.teacherKey,
    classId: 'COURSE004', studentId: '22001001', homeClassId: 'COURSE002',
    homeDate: '2026-12-25', status: 'L', note: 'Phone battery dead', requestId: 'REQ_MAN_1'
  });
  assert.strictEqual(manRes.ok, true);
  assert.strictEqual(manRes.makeupGuests.length, 1);
  assert.strictEqual(manRes.makeupGuests[0].finalStatus, 'L');
  assert.strictEqual(manRes.makeupGuests[0].state, 'APPLIED');

  // Verify Home Class credited L and score = 9.5
  const c2Stats = rt.ctx.getClassAttendanceStatsMap_(rt.ss, 'COURSE002', true);
  assert.strictEqual(c2Stats['22001001'].L, 1);
  assert.strictEqual(c2Stats['22001001'].attendanceScore, 9.5);

  // Even if Host opens & closes Round 2 later, lecturer's manual make-up is NOT reverted!
  openSession(rt, 'COURSE004', { lat: 10.8230, lng: 106.6880 });
  rt.advanceMs(20 * 60000);
  rt.callDoPost({
    action: 'TEACHER_CONTROL_SESSION', authMode: 'MASTER', teacherToken: rt.teacherKey,
    classId: 'COURSE004', subAction: 'CLOSE_NOW'
  });
  rt.advanceMs(60000);
  rt.callDoPost({
    action: 'TEACHER_CONTROL_SESSION', authMode: 'MASTER', teacherToken: rt.teacherKey,
    classId: 'COURSE004', subAction: 'OPEN_ROUND_2', durationMinutes: 5, qrMode: 'PIN_10S'
  });
  rt.advanceMs(6 * 60000);
  rt.callDoPost({
    action: 'TEACHER_CONTROL_SESSION', authMode: 'MASTER', teacherToken: rt.teacherKey,
    classId: 'COURSE004', subAction: 'CLOSE_NOW'
  });
  const mkpAfterR2 = rt.ctx.readMakeupLogRows_(rt.ss)[0];
  assert.strictEqual(mkpAfterR2.state, 'APPLIED', 'Teacher manual make-up must not be reverted by Host Round 2');
  assert.strictEqual(mkpAfterR2.finalStatus, 'L');

  // Lecturer manually records 22001003 for future Dec 30 -> PENDING_FUTURE
  const manFut = rt.callDoPost({
    action: 'TEACHER_MANUAL_MAKEUP', authMode: 'MASTER', teacherToken: rt.teacherKey,
    classId: 'COURSE004', studentId: '22001003', homeClassId: 'COURSE002',
    homeDate: '2026-12-30', status: 'P', requestId: 'REQ_MAN_2'
  });
  assert.strictEqual(manFut.ok, true);
  assert.strictEqual(manFut.makeupGuests.find(g => g.studentId === '22001003').state, 'PENDING_FUTURE');
});

check('2.10: PING pendingMakeupReceipts persistence across days + Student pending banner & history row UI', () => {
  const dec26Ms = Date.parse('2026-12-26T08:00:00Z');
  const rt = makeBaseRuntime(dec26Ms);
  const credA = 'CRED_22001001_PENDING_UI_1234';
  bindDevice(rt, '22001001', 'Nguyen Van A', credA, new Date(dec26Ms).toISOString());

  const ls = rt.ctx.ensureLessonScheduleTab(rt.ss);
  ls.appendRow(['2026-12-26', 'COURSE004', 'COURSE', '10-12', 'A4.09', 'U10AB', 'UNIT 10', 'OK', '']);
  ls.appendRow(['2026-12-28', 'COURSE002', 'COURSE', '10-12', 'C3.01', 'U10AB', 'UNIT 10', 'OK', '']);

  openSession(rt, 'COURSE004', { lat: 10.8230, lng: 106.6880 });
  rt.advanceMs(30000);
  const early = rt.callDoPost({
    action: 'STUDENT_CHECKIN', makeupMode: true, homeClassId: 'COURSE002', hostClassId: 'COURSE004',
    classId: 'COURSE004', studentId: '22001001', credential: credA, qrPayload: 'BUTTON_GPS_CHECKIN',
    lat: 10.8230, lng: 106.6880, accuracy: 10, requestId: 'REQ_PEND_1'
  });
  assert.strictEqual(early.ok, true);
  assert.strictEqual(early.receipt.state, 'PENDING_FUTURE');

  // Next day (Dec 27, BEFORE Dec 28 home session): todayMakeupReceipts is [], but pendingMakeupReceipts STILL shows Dec 28!
  rt.setNow(Date.parse('2026-12-27T04:00:00Z'));
  const pingNextDay = rt.callDoPost({ action: 'PING', studentId: '22001001', credential: credA });
  assert.strictEqual(pingNextDay.studentAuth, true);
  assert.deepStrictEqual(pingNextDay.todayMakeupReceipts, []);
  assert.strictEqual(pingNextDay.pendingMakeupReceipts.length, 1);
  assert.strictEqual(pingNextDay.pendingMakeupReceipts[0].homeDate, '2026-12-28');
  assert.strictEqual(pingNextDay.pendingMakeupReceipts[0].hostClassId, 'COURSE004');

  // Verify frontend renderStudentAttendanceSummary displays pending banner & pending history row
  const rulesJs = fs.readFileSync(path.join(ROOT, 'js/attendance-rules.js'), 'utf8');
  const scheduleJs = fs.readFileSync(path.join(ROOT, 'js/schedule-config.js'), 'utf8');
  const studentJs = fs.readFileSync(path.join(ROOT, 'js/student.js'), 'utf8');

  const barCls = new Set();
  const barEl = {
    innerHTML: '',
    classList: {
      add: (...a) => a.forEach(x => barCls.add(x)),
      remove: (...a) => a.forEach(x => barCls.delete(x)),
      toggle: (x, f) => (f ? barCls.add(x) : barCls.delete(x))
    },
    setAttribute: () => {}
  };
  const storage = {
    cc_active_inst: 'INST_1',
    cc_student_profiles: JSON.stringify({
      INST_1: {
        studentId: '22001001', fullName: 'Nguyen Van A',
        apiUrl: 'https://script.google.com/macros/s/TEST/exec',
        enrolledClasses: [{ classId: 'COURSE002', className: 'COURSE002', attendanceStats: { P: 1, L: 0, E: 0, A: 0, history: [] } }]
      }
    })
  };
  const ctx = vm.createContext({
    console, Date, Math, JSON, Set, Map, Array, Object, Number, String, Boolean, RegExp, Promise,
    setTimeout: () => 0, clearTimeout: () => {}, setInterval: () => 0, clearInterval: () => {},
    navigator: { userAgent: 'Mozilla/5.0' },
    localStorage: {
      getItem: k => (Object.prototype.hasOwnProperty.call(storage, k) ? storage[k] : null),
      setItem: (k, v) => { storage[k] = String(v); },
      removeItem: k => { delete storage[k]; }
    },
    sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    document: {
      cookie: '', hidden: false, activeElement: null,
      body: { classList: { add: () => {}, remove: () => {} } },
      addEventListener: () => {},
      getElementById: id => (id === 'stu-attendance-summary' ? barEl : null),
      querySelectorAll: () => []
    },
    window: { addEventListener: () => {}, location: { search: '', href: 'http://localhost/' } }
  });
  ctx.window.document = ctx.document;
  vm.runInContext(rulesJs + '\n' + scheduleJs + '\n' + studentJs, ctx);
  vm.runInContext('stuPendingMakeupReceipts = ' + JSON.stringify(pingNextDay.pendingMakeupReceipts) + ';', ctx);
  ctx.renderStudentAttendanceSummary('INST_1', 'COURSE002');
  assert.ok(barEl.innerHTML.includes('stu-att-pending-makeup-banner'), 'Pending make-up banner rendered');
  assert.ok(barEl.innerHTML.includes('28/12/2026'), 'Formatted homeDate shown in pending banner');
  assert.ok(barEl.innerHTML.includes('att-history-row-pending-makeup'), 'Pending make-up history row rendered');
  assert.ok(barEl.innerHTML.includes('COURSE004'), 'Host class shown in pending history row');

  // Once Dec 28 Home Class opens, pendingMakeupReceipts clears automatically
  rt.setNow(Date.parse('2026-12-28T08:00:00Z'));
  openSession(rt, 'COURSE002', { lat: 10.8220, lng: 106.6870 });
  const pingAfterMaterialize = rt.callDoPost({ action: 'PING', studentId: '22001001', credential: credA });
  assert.deepStrictEqual(pingAfterMaterialize.pendingMakeupReceipts, [], 'Pending receipt clears once materialized to APPLIED');
});

check('2.13: Host TEACHER_PUBLISH_GROUPS reaches active make-up student via PING and renderStudentGroupCard', () => {
  const baseMs = Date.parse('2026-12-26T04:00:00Z');
  const rt = makeBaseRuntime(baseMs);
  const credA = 'CRED_GRP_MAKEUP_22001001_ABCDEF';
  bindDevice(rt, '22001001', 'Nguyen Van A', credA, new Date(baseMs).toISOString());

  const ls = rt.ctx.ensureLessonScheduleTab(rt.ss);
  ls.appendRow(['2026-12-26', 'COURSE004', 'COURSE', '10-12', 'A4.09', 'U10AB', 'UNIT 10', 'OK', '']);
  ls.appendRow(['2026-12-28', 'COURSE002', 'COURSE', '10-12', 'C3.01', 'U10AB', 'UNIT 10', 'OK', '']);

  openSession(rt, 'COURSE004', { lat: 10.8230, lng: 106.6880 });
  rt.advanceMs(30000);
  const mk = rt.callDoPost({
    action: 'STUDENT_CHECKIN', makeupMode: true, homeClassId: 'COURSE002', hostClassId: 'COURSE004',
    classId: 'COURSE004', studentId: '22001001', credential: credA, qrPayload: 'BUTTON_GPS_CHECKIN',
    lat: 10.8230, lng: 106.6880, accuracy: 10, requestId: 'REQ_MKP_GRP_1'
  });
  assert.strictEqual(mk.ok, true);

  // Lecturer publishes groups on Host Class COURSE004 including make-up guest 22001001
  const pubRes = rt.callDoPost({
    action: 'TEACHER_PUBLISH_GROUPS',
    authMode: 'MASTER',
    teacherToken: rt.teacherKey,
    classId: 'COURSE004',
    groupSize: 2,
    groups: [{
      groupNumber: 1,
      members: [
        { studentId: '22001002', fullName: 'Tran Thi B' },
        { studentId: '22001001', fullName: 'Nguyen Van A', isMakeupGuest: true, homeClassId: 'COURSE002' }
      ]
    }]
  });
  assert.strictEqual(pubRes.ok, true);
  assert.strictEqual(pubRes.activeGroupSplit.groups[0].members[1].isMakeupGuest, true);
  assert.strictEqual(pubRes.activeGroupSplit.groups[0].members[1].homeClassId, 'COURSE002');
  assert.strictEqual(pubRes.activeGroupSplit.groups[0].members[0].isMakeupGuest, undefined);

  // Student 22001001 (enrolled only in COURSE002) receives COURSE004's activeGroupSplit via PING
  const ping = rt.callDoPost({ action: 'PING', studentId: '22001001', credential: credA });
  assert.strictEqual(ping.studentAuth, true);
  const hostPub = ping.classes.find(c => c.classId === 'COURSE004');
  assert.ok(hostPub && hostPub.activeGroupSplit, 'Host class activeGroupSplit exposed to active make-up student');
  assert.strictEqual(hostPub.activeGroupSplit.groups[0].groupNumber, 1);

  // Frontend renderStudentGroupCard renders the host class group card for 22001001
  const rulesJs = fs.readFileSync(path.join(ROOT, 'js/attendance-rules.js'), 'utf8');
  const scheduleJs = fs.readFileSync(path.join(ROOT, 'js/schedule-config.js'), 'utf8');
  const studentJs = fs.readFileSync(path.join(ROOT, 'js/student.js'), 'utf8');
  const cardCls = new Set(['hidden']);
  const cardEl = {
    innerHTML: '',
    classList: {
      add: (...a) => a.forEach(x => cardCls.add(x)),
      remove: (...a) => a.forEach(x => cardCls.delete(x)),
      contains: x => cardCls.has(x)
    }
  };
  const ctx = vm.createContext({
    console, Date, Math, JSON, Set, Map, Array, Object, Number, String, Boolean, RegExp, Promise,
    setTimeout: () => 0, clearTimeout: () => {}, setInterval: () => 0, clearInterval: () => {},
    navigator: { userAgent: 'Mozilla/5.0' },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    document: {
      cookie: '', hidden: false, activeElement: null,
      body: { classList: { add: () => {}, remove: () => {} } },
      addEventListener: () => {},
      getElementById: id => (id === 'stu-group-card' ? cardEl : null),
      querySelectorAll: () => []
    },
    window: { addEventListener: () => {}, location: { search: '', href: 'http://localhost/' } }
  });
  ctx.window.document = ctx.document;
  vm.runInContext(rulesJs + '\n' + scheduleJs + '\n' + studentJs, ctx);
  // Align frontend getTodayDateKey with test date 2026-12-26
  vm.runInContext('getTodayDateKey = () => "2026-12-26";', ctx);
  vm.runInContext('stuLivePublicClasses = ' + JSON.stringify(ping.classes) + ';', ctx);
  vm.runInContext('stuTodayMakeupReceipts = ' + JSON.stringify(ping.todayMakeupReceipts) + ';', ctx);
  ctx.renderStudentGroupCard('22001001', { classId: 'COURSE002', activeGroupSplit: null });
  assert.strictEqual(cardEl.classList.contains('hidden'), false, 'Group card visible for make-up guest');
  assert.ok(cardEl.innerHTML.includes('COURSE004'), 'Host class ID shown in group card header');
  assert.ok(cardEl.innerHTML.includes('Tran Thi B'), 'Host class teammate shown in group card');
  assert.ok(cardEl.innerHTML.includes('Nguyen Van A'), 'Make-up student highlighted in group card');

  // Once lecturer clears groups -> PING no longer returns host activeGroupSplit
  const clr = rt.callDoPost({
    action: 'TEACHER_PUBLISH_GROUPS', authMode: 'MASTER', teacherToken: rt.teacherKey,
    classId: 'COURSE004', clear: true
  });
  assert.strictEqual(clr.ok, true);
  const pingAfterClear = rt.callDoPost({ action: 'PING', studentId: '22001001', credential: credA });
  const hostAfterClear = pingAfterClear.classes.find(c => c.classId === 'COURSE004');
  assert.strictEqual(hostAfterClear.activeGroupSplit, undefined);
});

check('2.14: Lecturer classroom tools include active make-up guests and honor score-preserving left-early toggle', async () => {
  const rulesJs = fs.readFileSync(path.join(ROOT, 'js/attendance-rules.js'), 'utf8');
  const scheduleJs = fs.readFileSync(path.join(ROOT, 'js/schedule-config.js'), 'utf8');
  const teacherJs = fs.readFileSync(path.join(ROOT, 'js/teacher.js'), 'utf8');

  const storage = {};
  const els = {};
  const makeEl = (id, initHidden = false) => {
    const cls = new Set(initHidden ? ['hidden'] : []);
    const el = {
      id, value: '', textContent: '', innerHTML: '', disabled: false, style: {},
      classList: {
        add: (...a) => a.forEach(x => cls.add(x)),
        remove: (...a) => a.forEach(x => cls.delete(x)),
        toggle: (x, f) => (f ? cls.add(x) : cls.delete(x)),
        contains: x => cls.has(x)
      },
      setAttribute: () => {},
      querySelector: () => null,
      querySelectorAll: () => []
    };
    els[id] = el;
    return el;
  };
  ['tea-roster-container', 'tea-suspect-banner', 'tea-makeup-guests-box',
    'tab-filter-all', 'tab-filter-present', 'tab-filter-absent', 'tab-filter-suspect',
    'app-modal-body', 'status-banner', 'tea-session-inline-status'].forEach(id => makeEl(id));

  let lastModalHtml = '';
  let lastCopiedText = '';
  let backendCalls = [];
  const ctx = vm.createContext({
    console, Date, Math, JSON, Set, Map, Array, Object, Number, String, Boolean, RegExp, Promise,
    setTimeout: () => 0, clearTimeout: () => {}, setInterval: () => 0, clearInterval: () => {},
    navigator: {
      userAgent: 'Mozilla/5.0',
      clipboard: { writeText: async (txt) => { lastCopiedText = txt; } }
    },
    localStorage: {
      getItem: k => (Object.prototype.hasOwnProperty.call(storage, k) ? storage[k] : null),
      setItem: (k, v) => { storage[k] = String(v); },
      removeItem: k => { delete storage[k]; }
    },
    sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    document: {
      cookie: '', hidden: false, activeElement: null,
      body: { classList: { add: () => {}, remove: () => {} } },
      addEventListener: () => {},
      getElementById: id => els[id] || null,
      querySelectorAll: () => []
    },
    window: { addEventListener: () => {}, location: { search: '', href: 'http://localhost/' } }
  });
  ctx.window.document = ctx.document;
  vm.runInContext(rulesJs + '\n' + scheduleJs + '\n' + teacherJs, ctx);
  ctx.openAppModal = (title, body, confirmLbl, onConfirm, opts) => { lastModalHtml = (opts && opts.htmlBody) || body || ''; };
  ctx.closeAppModal = () => {};
  ctx.showStatus = () => {};
  ctx.getTeacherAuth = () => ({ apiUrl: 'https://example.test/exec', token: 'TOK' });
  ctx.callBackend = async (url, payload) => {
    backendCalls.push(payload);
    if (payload.action === 'TEACHER_REVOKE_MAKEUP') {
      const st = vm.runInContext('teacherState', ctx);
      return {
        ok: true,
        roster: st.roster,
        round2OpenedToday: false,
        makeupGuests: st.makeupGuests.map(g =>
          g.makeupId === payload.makeupId ? Object.assign({}, g, { state: 'REVOKED_TEACHER', finalStatus: '-' }) : g
        )
      };
    }
    return { ok: true };
  };

  vm.runInContext(`
    selectedTeacherClassId = 'COURSE004';
    showRosterNames = true;
    teacherState = {
      round2OpenedToday: false,
      activeSession: { sessionId: 'SES_1', classId: 'COURSE004', isOpen: true },
      roster: [
        { studentId: '22001002', fullName: 'Tran Thi B', status: 'P', p1Status: 'P', time: '07:31', deviceBound: true },
        { studentId: '22001005', fullName: 'Do Van E', status: 'L', p1Status: 'L', time: '07:45', deviceBound: true },
        { studentId: '22001006', fullName: 'Bui Thi F', status: '-', p1Status: '-', time: '', deviceBound: true }
      ],
      makeupGuests: [
        { makeupId: 'MKP_1', studentId: '22001001', fullName: 'Nguyen Van A', homeClassId: 'COURSE002', homeDate: '2026-12-25', finalStatus: 'P', p1Status: 'P', state: 'APPLIED', recordedAt: '2026-12-26T07:33:00+07:00' },
        { makeupId: 'MKP_2', studentId: '22001099', fullName: 'Le Van C', homeClassId: 'COURSE002', homeDate: '2026-12-25', finalStatus: '-', p1Status: 'P', state: 'REVOKED_TEACHER', recordedAt: '2026-12-26T07:35:00+07:00' }
      ]
    };
  `, ctx);

  // 1. Unified pool includes active P/L roster + active make-up guest, excludes absent & revoked guest
  const pool0 = ctx.getTeacherPresentParticipantsPool_({ includeGuests: true, excludeLeftEarly: true });
  assert.deepStrictEqual(Array.from(pool0.map(s => s.studentId)).sort(), ['22001001', '22001002', '22001005']);

  // 2. Roster renders compact ic-leave icon ONLY on P/L rows (not on '-')
  ctx.renderTeacherRoster();
  const rosterHtml = els['tea-roster-container'].innerHTML;
  const leaveBtns = rosterHtml.match(/btn-left-early/g) || [];
  assert.strictEqual(leaveBtns.length, 2, 'Leave icon rendered only for 2 present/late roster rows');
  assert.ok(!rosterHtml.includes("toggleStudentLeftEarlyToday('22001006')"), 'Absent student has no leave button');

  // 3. Make-up guests box renders ic-leave icon ONLY for active guest (not revoked)
  ctx.renderTeacherMakeupGuests();
  const guestsHtml = els['tea-makeup-guests-box'].innerHTML;
  assert.ok(guestsHtml.includes("toggleStudentLeftEarlyToday('22001001')"), 'Active make-up guest has leave icon');
  assert.ok(!guestsHtml.includes("toggleStudentLeftEarlyToday('22001099')"), 'Revoked guest has no leave icon');

  // 4. Mark 22001002 left early -> keeps status 'P', excludes from Random Call & Group Maker, STILL in Copy Present List
  ctx.toggleStudentLeftEarlyToday('22001002');
  assert.strictEqual(vm.runInContext('teacherState.roster[0].status', ctx), 'P', 'Attendance status stays P when marked left early');
  const poolAfterLeft = ctx.getTeacherPresentParticipantsPool_({ includeGuests: true, excludeLeftEarly: true });
  assert.deepStrictEqual(Array.from(poolAfterLeft.map(s => s.studentId)).sort(), ['22001001', '22001005']);
  assert.ok(els['tea-roster-container'].innerHTML.includes('roster-left-tag'), 'Left badge shown on roster row');

  const grpHtml = ctx.renderGroupMakerModalContent(2, true);
  assert.ok(!grpHtml.includes('Tran Thi B'), 'Left-early student excluded from Group Maker');
  assert.ok(grpHtml.includes('Nguyen Van A'), 'Active make-up guest included in Group Maker');
  assert.ok(grpHtml.includes('group-member-guest'), 'Make-up guest badge rendered in Group Maker');

  // Copy Present List STILL includes Tran Thi B (P kept) + active make-up guest Nguyen Van A
  await ctx.copyPresentStudentsList();
  assert.ok(lastCopiedText.includes('22001002 - Tran Thi B (P)'), 'Excused left-early student still in copied present list');
  assert.ok(lastCopiedText.includes('22001001 - Nguyen Van A (P) ['), 'Active make-up guest included in copied present list');
  assert.ok(lastCopiedText.includes('COURSE002'), 'Make-up guest home class noted in copied list');

  // 5. Random Call shows 'Đã về' button & markCurrentSpotStudentLeftEarly skips without mutating status
  ctx.triggerRandomSpotCheck('RESET');
  assert.ok(lastModalHtml.includes('btn-spot-left'), 'Spot check modal includes compact Left Early button');
  assert.ok(lastModalHtml.includes('btn-spot-revoke'), 'Spot check modal keeps Revoke button');

  ctx.saveClassSpotState_('COURSE004', '22001005', ['22001005', '22001001'], 0);
  ctx.markCurrentSpotStudentLeftEarly();
  assert.strictEqual(vm.runInContext('teacherState.roster[1].status', ctx), 'L', 'Spot-check Left Early keeps L status untouched');
  const poolAfterSpotLeft = ctx.getTeacherPresentParticipantsPool_({ includeGuests: true, excludeLeftEarly: true });
  assert.deepStrictEqual(Array.from(poolAfterSpotLeft.map(s => s.studentId)), ['22001001'], 'Only guest remains after both roster students marked left early');
  assert.ok(lastModalHtml.includes('spot-call-guest-tag'), 'Spot check renders make-up guest tag when calling guest');

  // Unmark 22001005 -> immediately returns to pool
  ctx.toggleStudentLeftEarlyToday('22001005');
  assert.deepStrictEqual(Array.from(ctx.getTeacherPresentParticipantsPool_({ includeGuests: true, excludeLeftEarly: true }).map(s => s.studentId)).sort(), ['22001001', '22001005']);

  // Force spot state to guest 22001001 and test revokeCurrentSpotStudent routes to TEACHER_REVOKE_MAKEUP
  ctx.saveClassSpotState_('COURSE004', '22001001', ['22001001', '22001005'], 0);
  await ctx.revokeCurrentSpotStudent();
  assert.ok(backendCalls.some(c => c.action === 'TEACHER_REVOKE_MAKEUP' && c.makeupId === 'MKP_1'), 'Spot-check revoke routes guest to TEACHER_REVOKE_MAKEUP');
});

check('2.15: Roster MAKEUP_APP_* badge replaces (0m) and live counter separates main class + make-up headcount', async () => {
  const rulesJs = fs.readFileSync(path.join(ROOT, 'js/attendance-rules.js'), 'utf8');
  const scheduleJs = fs.readFileSync(path.join(ROOT, 'js/schedule-config.js'), 'utf8');
  const teacherJs = fs.readFileSync(path.join(ROOT, 'js/teacher.js'), 'utf8');

  const els = {};
  const makeEl = (id, initHidden = false) => {
    const cls = new Set(initHidden ? ['hidden'] : []);
    const el = {
      id, value: '', textContent: '', innerHTML: '', disabled: false, style: {},
      classList: {
        add: (...a) => a.forEach(x => cls.add(x)),
        remove: (...a) => a.forEach(x => cls.delete(x)),
        toggle: (x, f) => (f ? cls.add(x) : cls.delete(x)),
        contains: x => cls.has(x)
      },
      setAttribute: () => {},
      querySelector: () => null,
      querySelectorAll: () => []
    };
    els[id] = el;
    return el;
  };
  ['tea-roster-container', 'tea-suspect-banner', 'tea-makeup-guests-box',
    'tea-live-count', 'tea-live-breakdown', 'tea-live-makeup-meta', 'tea-pin-spot-count',
    'tab-filter-all', 'tab-filter-present', 'tab-filter-absent', 'tab-filter-suspect',
    'tea-round-segmented', 'seg-round-p1', 'seg-round-p2', 'seg-round-final',
    'tea-session-inline-status', 'status-banner'].forEach(id => makeEl(id, id === 'tea-live-makeup-meta'));

  let lastCopiedText = '';
  const ctx = vm.createContext({
    console, Date, Math, JSON, Set, Map, Array, Object, Number, String, Boolean, RegExp, Promise,
    setTimeout: () => 0, clearTimeout: () => {}, setInterval: () => 0, clearInterval: () => {},
    navigator: {
      userAgent: 'Mozilla/5.0',
      clipboard: { writeText: async (txt) => { lastCopiedText = txt; } }
    },
    localStorage: (() => {
      const st = {};
      return {
        getItem: k => (Object.prototype.hasOwnProperty.call(st, k) ? st[k] : null),
        setItem: (k, v) => { st[k] = String(v); },
        removeItem: k => { delete st[k]; }
      };
    })(),
    sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    document: {
      cookie: '', hidden: false, activeElement: null,
      documentElement: { lang: 'vi' },
      body: { classList: { add: () => {}, remove: () => {} } },
      addEventListener: () => {},
      getElementById: id => els[id] || null,
      querySelectorAll: () => []
    },
    window: { addEventListener: () => {}, location: { search: '', href: 'http://localhost/' } }
  });
  ctx.window.document = ctx.document;
  vm.runInContext(rulesJs + '\n' + scheduleJs + '\n' + teacherJs, ctx);
  let lastSpotModalHtml = '';
  ctx.openAppModal = (_t, body, _c, _cb, opts) => { lastSpotModalHtml = (opts && opts.htmlBody) || body || ''; };
  ctx.showStatus = () => {};

  // Case 1: Both home students made up elsewhere (MAKEUP_APP_COURSE003, dist=0) AND 1 guest from COURSE002 in class
  vm.runInContext(`
    selectedTeacherClassId = 'COURSE004';
    showRosterNames = true;
    activeRosterRoundView = 'P1';
    teacherState = {
      round2OpenedToday: true,
      activeSession: { sessionId: 'SES_R2', classId: 'COURSE004', isOpen: true },
      roster: [
        { studentId: '22001001', fullName: 'Tran Thi B', status: 'P', p1Status: 'P', p2Status: 'P', p1Time: '15:17', p2Time: '17:22', p1Distance: 19, p2Distance: 14, p1Source: 'STUDENT_APP', p2Source: 'STUDENT_APP', deviceBound: true },
        { studentId: '22001002', fullName: 'Le Van C', status: 'P', p1Status: 'P', p2Status: 'P', p1Time: '15:20', p2Time: '17:23', p1Distance: 0, p2Distance: 0, p1Source: 'TEACHER_MANUAL', p2Source: 'TEACHER_MANUAL', deviceBound: true },
        { studentId: '22001003', fullName: 'Pham Minh D', status: 'P', p1Status: 'P', p2Status: 'P', p1Time: '15:17', p2Time: '17:21', p1Distance: 0, p2Distance: 0, p1Source: 'MAKEUP_APP_COURSE003', p2Source: 'MAKEUP_APP_COURSE003', deviceBound: true },
        { studentId: '22001004', fullName: 'Do Van E', status: 'L', p1Status: 'L', p2Status: 'P', p1Time: '15:17', p2Time: '17:21', p1Distance: 0, p2Distance: 0, p1Source: 'MAKEUP_APP_COURSE002', p2Source: 'MAKEUP_APP_COURSE002', deviceBound: true },
        { studentId: '22001005', fullName: 'Bui Thi F', status: '-', p1Status: '-', p2Status: '-', time: '', deviceBound: true }
      ],
      makeupGuests: [
        { makeupId: 'MKP_G1', studentId: '22009001', fullName: 'Guest One', homeClassId: 'COURSE002', homeDate: '2026-12-28', p1Status: 'P', p2Status: '', finalStatus: 'P', p2Pending: true, state: 'APPLIED', recordedAt: '2026-12-31T15:18:00+07:00' }
      ]
    };
  `, ctx);

  // P1 view: MAKEUP_APP_* renders (Bù ở COURSE003) / (Bù ở COURSE002) with NO (0m); normal GPS keeps (19m); manual keeps (m)
  ctx.renderTeacherRoster();
  ctx.updateTeacherLiveCountersFromRoster();
  const p1Html = els['tea-roster-container'].innerHTML;
  assert.ok(p1Html.includes('roster-meta-badge-makeup'), 'Make-up badge class rendered');
  assert.ok(p1Html.includes('(Bù ở COURSE003)'), 'Host class shown for MAKEUP_APP_COURSE003');
  assert.ok(p1Html.includes('(Bù ở COURSE002)'), 'Host class shown for MAKEUP_APP_COURSE002');
  assert.ok(!p1Html.includes('(0m)'), 'Never displays misleading (0m) for MAKEUP_APP_* rows');
  assert.ok(p1Html.includes('(19m)'), 'Normal GPS student keeps distance badge');
  assert.ok(p1Html.includes('(m)'), 'Manual mark keeps (m) badge');
  assert.strictEqual(els['tea-live-count'].textContent, '4 / 5 Có mặt (+1 bù)');
  assert.strictEqual(els['tea-pin-spot-count'].textContent, '4 / 5 Có mặt (+1 bù)');
  assert.strictEqual(els['tea-live-makeup-meta'].classList.contains('hidden'), false);
  assert.strictEqual(els['tea-live-makeup-meta'].textContent, 'Tại lớp: 3 (2 lớp chính + 1 SV bù) · 2 bù lớp khác');

  // P2 view while guest has NOT yet checked in P2 -> guest count is 0 in P2, only home + makeup-out shown
  ctx.setTeacherRosterRoundView('P2');
  assert.ok(!els['tea-roster-container'].innerHTML.includes('(0m)'), 'P2 view never displays (0m) for MAKEUP_APP_* rows');
  assert.strictEqual(els['tea-live-count'].textContent, '4 / 5 Có mặt');
  assert.strictEqual(els['tea-live-makeup-meta'].textContent, 'Tại lớp: 2 lớp chính · 2 bù lớp khác');

  // Guest checks in P2 -> P2 and FINAL both include +1 guest; FINAL collapsed & expanded show make-up badge without (0m)
  vm.runInContext(`
    teacherState.makeupGuests[0].p2Status = 'P';
    teacherState.makeupGuests[0].p2Pending = false;
  `, ctx);
  ctx.setTeacherRosterRoundView('FINAL');
  const finalCollapsedHtml = els['tea-roster-container'].innerHTML;
  assert.ok(finalCollapsedHtml.includes('(Bù ở COURSE003)'), 'FINAL collapsed still notes make-up credit rows');
  assert.strictEqual(els['tea-live-count'].textContent, '4 / 5 Có mặt (+1 bù)');
  assert.strictEqual(els['tea-live-makeup-meta'].textContent, 'Tại lớp: 3 (2 lớp chính + 1 SV bù) · 2 bù lớp khác');

  // Expand P1|P2 detail for make-up row -> shows (Bù ở COURSE003) cleanly without (0m)
  ctx.toggleStudentRowP2Detail('22001003');
  const finalExpandedHtml = els['tea-roster-container'].innerHTML;
  assert.ok(finalExpandedHtml.includes('P1: P (Bù ở COURSE003) | P2: P (Bù ở COURSE003)'), 'Expanded FINAL detail shows make-up badge cleanly');
  assert.ok(!finalExpandedHtml.includes('(0m)'), 'Expanded FINAL detail never shows (0m)');

  // Copy Present List includes make-up note for credited home students & guests
  await ctx.copyPresentStudentsList();
  assert.ok(lastCopiedText.includes('22001003 - Pham Minh D (P) (Bù ở COURSE003)'));
  assert.ok(lastCopiedText.includes('22009001 - Guest One (P) [Học bù · COURSE002]'));

  // Remote make-up home students (MAKEUP_APP_*) are excluded from Random Call, Group Maker & Left-Early button
  const inClassPool = ctx.getTeacherPresentParticipantsPool_({ includeGuests: true, excludeLeftEarly: true });
  assert.deepStrictEqual(
    Array.from(inClassPool.map(s => s.studentId)).sort(),
    ['22001001', '22001002', '22009001'],
    'In-class pool excludes MAKEUP_APP_* home students while keeping main in-class + make-up guest'
  );
  const grpHtml = ctx.renderGroupMakerModalContent(2, true);
  assert.ok(grpHtml.includes('Tran Thi B') && grpHtml.includes('Le Van C') && grpHtml.includes('Guest One'));
  assert.ok(!grpHtml.includes('Pham Minh D') && !grpHtml.includes('Do Van E'), 'Group Maker excludes remote make-up students');

  ctx.triggerRandomSpotCheck('RESET');
  assert.ok(lastSpotModalHtml.includes('1 / 3'), 'Spot Check draws from 3 physically present students, not 5');
  const spotState = ctx.loadClassSpotState_('COURSE004');
  assert.deepStrictEqual(Array.from(spotState.queueIds).sort(), ['22001001', '22001002', '22009001']);

  assert.ok(p1Html.includes("toggleStudentLeftEarlyToday('22001001')"), 'In-class student shows Left-Early icon');
  assert.ok(!p1Html.includes("toggleStudentLeftEarlyToday('22001003')"), 'Remote make-up student hides Left-Early icon');
  assert.ok(!p1Html.includes("toggleStudentLeftEarlyToday('22001004')"), 'Remote make-up student hides Left-Early icon');

  // EN language parity
  vm.runInContext("currentLang = 'en';", ctx);
  ctx.renderTeacherRoster();
  ctx.updateTeacherLiveCountersFromRoster();
  assert.strictEqual(els['tea-live-count'].textContent, '4 / 5 Present (+1 make-up)');
  assert.strictEqual(els['tea-live-makeup-meta'].textContent, 'In class: 3 (2 main + 1 make-up) · 2 made up elsewhere');
  assert.ok(els['tea-roster-container'].innerHTML.includes('(Make-up in COURSE003)'));

  // Case 2: Only guests in (0 home made-up elsewhere)
  vm.runInContext(`
    currentLang = 'vi';
    teacherState.roster = teacherState.roster.slice(0, 2);
  `, ctx);
  ctx.updateTeacherLiveCountersFromRoster();
  assert.strictEqual(els['tea-live-count'].textContent, '2 / 2 Có mặt (+1 bù)');
  assert.strictEqual(els['tea-live-makeup-meta'].textContent, 'Tại lớp: 3 (2 lớp chính + 1 SV bù)');

  // Case 3: Normal session (0 guests, 0 home made-up elsewhere) -> meta line hidden
  vm.runInContext(`teacherState.makeupGuests = [];`, ctx);
  ctx.updateTeacherLiveCountersFromRoster();
  assert.strictEqual(els['tea-live-count'].textContent, '2 / 2 Có mặt');
  assert.strictEqual(els['tea-live-makeup-meta'].classList.contains('hidden'), true);
});

Promise.all(pendingChecks).then(() => {
  console.log('\nRESULT: ' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed > 0 ? 1 : 0);
});
