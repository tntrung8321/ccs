/**
 * Phase 1 Make-up & Room Schedule Tests (v3.16.0):
 *  - Universal parsers (extractDriveSpreadsheetId_, normalizeScheduleDateKey_, normalizeSlotText_, inferCourseGroupFromClassId_, inferLessonCodeFromText_)
 *  - External Room Sheet reader (mtime cache, OFF / PENDING_ROOM / ONLINE / roomChanged) & Class Folder multi-row importer
 *  - GET_MAKEUP_SCHEDULE endpoint: public read-only payload, zero-trust credential gate for studentAbsentDates, 30s forceRefresh cooldown
 *  - syncLessonScheduleFromSources_ preserving manual rows + startNewSemesterWizard cleanup
 *  - Frontend student makeup schedule renderer: lesson-code matching across offset classes, absent chips, week/class filters, keyboard tabs
 *
 * Usage: node .agent/skills/appscript-deploy/scripts/test-makeup-schedule.js
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { createGasRuntime } = require('./harness');

const ROOT = path.resolve(__dirname, '../../../..');
let passed = 0;
let failed = 0;

function check(name, fn) {
  try {
    fn();
    passed++;
    console.log('  PASS ' + name);
  } catch (e) {
    failed++;
    console.log('  FAIL ' + name + '\n       ' + String(e.stack || e.message).split('\n').slice(0, 6).join('\n       '));
  }
}

console.log('=== v3.16.0 Make-up & Room Schedule Test Suite ===');

check('1.1: Universal ID, date, slot, courseGroup & lessonCode parsers', () => {
  const rt = createGasRuntime({ rootDir: ROOT });
  const c = rt.ctx;

  assert.strictEqual(c.extractDriveSpreadsheetId_('https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWx/edit#gid=0'), '1AbCdEfGhIjKlMnOpQrStUvWx');
  assert.strictEqual(c.extractDriveSpreadsheetId_('1AbCdEfGhIjKlMnOpQrStUvWx'), '1AbCdEfGhIjKlMnOpQrStUvWx');
  assert.strictEqual(c.extractDriveSpreadsheetId_('not a link'), '');

  assert.strictEqual(c.normalizeScheduleDateKey_('2026-12-28'), '2026-12-28');
  assert.strictEqual(c.normalizeScheduleDateKey_('28/12/2026'), '2026-12-28');
  assert.strictEqual(c.normalizeScheduleDateKey_('1-January', 2027), '2027-01-01');
  assert.strictEqual(c.normalizeScheduleDateKey_(new Date(Date.UTC(2026, 11, 29, 5, 0, 0))), '2026-12-29');

  assert.strictEqual(c.normalizeSlotText_('10-12'), '10-12');
  assert.strictEqual(c.normalizeSlotText_('13–15'), '13-15');
  assert.strictEqual(c.normalizeSlotText_(new Date(2026, 11, 10)), '10-12');
  assert.strictEqual(c.normalizeSlotText_(new Date(2026, 2, 1)), '1-3');

  assert.strictEqual(c.inferCourseGroupFromClassId_('TESTAVCB002'), 'TESTAVCB');
  assert.strictEqual(c.inferCourseGroupFromClassId_('TESTAVCB004'), 'TESTAVCB');
  assert.strictEqual(c.inferCourseGroupFromClassId_('ENG102_G1'), 'ENG102');
  assert.strictEqual(c.inferCourseGroupFromClassId_('2610A21.003'), '2610A21');

  assert.strictEqual(c.inferLessonCodeFromText_('UNIT 7 (7A & 7B)\n- 7A. At the weekend'), 'U7AB');
  assert.strictEqual(c.inferLessonCodeFromText_("UNIT 7 - PRACTICAL ENGLISH 4\n- Episode 4: What's the date?"), 'PE4');
  assert.strictEqual(c.inferLessonCodeFromText_('REVIEW UNIT 7 + 8\n(Revise and Check)'), 'R78');
  assert.strictEqual(c.inferLessonCodeFromText_('UNIT 9 (9A & 9B)\n- 9A...'), 'U9AB');
  assert.strictEqual(c.inferLessonCodeFromText_('REVIEW UNIT 9 + 10\nPROGRESS TEST 3+4'), 'R910_PT34');
  assert.strictEqual(c.inferLessonCodeFromText_('REVIEW UNIT 5 + 6\nREVIEW FOR THE MIDTERM TEST'), 'MIDTERM_REVIEW');
  assert.strictEqual(c.inferLessonCodeFromText_('MIDTERM TEST\n(READING + LISTENING)'), 'MIDTERM');
  assert.strictEqual(c.inferLessonCodeFromText_('FINAL REVIEW 3\n(Speaking & Mock Final Test)'), 'FINAL3');
  assert.strictEqual(c.inferLessonCodeFromText_('NGHỈ TẾT DƯƠNG LỊCH'), '');
  assert.strictEqual(c.inferLessonCodeFromText_('NGHỈ'), '');
  assert.ok(c.inferLessonCodeFromText_('Business Pitch Deck Workshop').startsWith('L_'));
});

check('1.2: parseExternalRoomSheetRows_ & parseClassFolderSheetRows_ handle rooms, holidays, pending & multi-row blocks', () => {
  const rt = createGasRuntime({ rootDir: ROOT });
  const c = rt.ctx;

  const roomRows = [
    ['LỊCH PHÒNG THEO NGÀY'],
    ['STT', 'Ngày', 'Thứ', 'Tiết', 'Mã lớp', 'Phòng', 'Ghi chú'],
    [1, '28/12/2026', 'Thứ 2', '10-12', 'C002', 'C3.01', ''],
    [2, '01/01/2027', 'Thứ 6', '10-12', 'C002', '—', 'Nghỉ Tết Dương lịch'],
    [3, '05/01/2027', 'Thứ 3', '10-12', 'C004', 'Hết phòng', 'Trung tâm đang tìm phòng khác'],
    [4, '25/01/2027', 'Thứ 2', '10-12', 'C002', 'Học online', 'Tuần học online']
  ];
  const rMap = c.parseExternalRoomSheetRows_(roomRows);
  assert.strictEqual(rMap['C002|2026-12-28'].room, 'C3.01');
  assert.strictEqual(rMap['C002|2026-12-28'].status, 'OK');
  assert.strictEqual(rMap['C002|2027-01-01'].status, 'OFF');
  assert.strictEqual(rMap['C004|2027-01-05'].status, 'PENDING_ROOM');
  assert.strictEqual(rMap['C002|2027-01-25'].status, 'ONLINE');

  const folderRows = [
    ['CLASS FOLDER', '', '', '', '', '', 'Ngày khai giảng: 23/10/2026', ''],
    ['Tuần', '', 'Ngày', 'Tiết', 'Phòng học', 'Nội dung bài giảng - Bài tập', 'Tình hình', 'Ghi chú'],
    [11, 21, '28-December', '10-12', 'C3.01', 'UNIT 9 - PRACTICAL ENGLISH 5\n- Episode 5: Would you like to come?', '', ''],
    ['', '', '', '', '', '', '', ''],
    ['', '—', '1-January', '10-12', '—', 'NGHỈ TẾT DƯƠNG LỊCH', '', 'Nghỉ lễ'],
    [12, 23, '8-January', '10-12', 'C2.02', 'REVIEW UNIT 9 + 10\n(Revise and Check)', '', ''],
    ['', '', '', '', '', '', '', ''],
    ['', '', '', '', '', 'PROGRESS TEST 3+4\n(GRAMMAR + VOCABULARY)', '', ''],
    ['', 30, '30-January', '10-12', 'Học online', 'FINAL REVIEW 3\n(Speaking & Mock Final Test)', '', 'Dự kiến bù nghỉ 01/01 (tuần online cuối)'],
    ['Ngày 18 tháng 10 năm 2026', '', '', '', '', '', 'Giảng viên', '']
  ];
  const parsed = c.parseClassFolderSheetRows_('C002', folderRows, 'COURSE_A');
  assert.strictEqual(parsed.length, 4);
  assert.strictEqual(parsed[0][0], '2026-12-28');
  assert.strictEqual(parsed[0][5], 'PE5');
  assert.strictEqual(parsed[0][7], 'OK');
  assert.strictEqual(parsed[1][0], '2027-01-01', 'Yearless Dec -> Jan rollover must advance to 2027');
  assert.strictEqual(parsed[1][5], '');
  assert.strictEqual(parsed[1][7], 'OFF');
  assert.strictEqual(parsed[2][0], '2027-01-08');
  assert.strictEqual(parsed[2][5], 'R910_PT34');
  assert.ok(parsed[2][6].includes('PROGRESS TEST 3+4'));
  assert.strictEqual(parsed[3][0], '2027-01-30');
  assert.strictEqual(parsed[3][5], 'FINAL3', 'Make-up holiday note ("bù nghỉ") must not misclassify FINAL REVIEW 3 as OFF');
  assert.strictEqual(parsed[3][7], 'ONLINE');
});

check('1.3: GET_MAKEUP_SCHEDULE returns public schedule, merges external rooms, and gates studentAbsentDates behind credential', () => {
  const baseMs = Date.parse('2026-12-26T04:00:00Z');
  const rt = createGasRuntime({
    rootDir: ROOT,
    initialMs: baseMs,
    sheetOpts: {
      classes: [
        { id: 'COURSE002', name: 'COURSE002 (10-12 T2&6)', regOpen: 'YES' },
        { id: 'COURSE004', name: 'COURSE004 (10-12 T3&5)', regOpen: 'YES' }
      ],
      rosters: {
        COURSE002: [{ id: '22001001', name: 'Nguyen Van A' }, { id: '22001099', name: 'Le Van C' }],
        COURSE004: [{ id: '22001002', name: 'Tran Thi B' }]
      }
    }
  });

  // Seed Lesson_Schedule
  const ls = rt.ctx.ensureLessonScheduleTab(rt.ss);
  ls.appendRow(['2026-12-25', 'COURSE002', 'COURSE', '10-12', 'C3.01', 'U9AB', 'UNIT 9 (9A & 9B)', 'OK', '']);
  ls.appendRow(['2026-12-29', 'COURSE004', 'COURSE', '10-12', 'A4.09', 'U9AB', 'UNIT 9 (9A & 9B)', 'OK', '']);
  ls.appendRow(['2027-01-01', 'COURSE002', 'COURSE', '10-12', '—', '', 'NGHỈ TẾT DƯƠNG LỊCH', 'OFF', 'Nghỉ lễ']);

  // Seed external room sheet override: COURSE004 on 2026-12-29 moved from A4.09 -> C3.02
  rt.ctx.PropertiesService.getScriptProperties().setProperty('ROOM_SOURCE_SHEET_ID', 'ROOM_SHEET_ID_123456789');
  rt.ctx.DriveApp = {
    getFileById: () => ({ getLastUpdated: () => new Date(baseMs) })
  };
  const fakeExtSheet = {
    getName: () => 'Lịch theo ngày',
    getLastRow: () => 2,
    getLastColumn: () => 7,
    getRange: () => ({
      getValues: () => [
        ['STT', 'Ngày', 'Thứ', 'Tiết', 'Mã lớp', 'Phòng', 'Ghi chú'],
        [1, '29/12/2026', 'Thứ 3', '10-12', 'COURSE004', 'C3.02', '']
      ]
    })
  };
  rt.ctx.SpreadsheetApp.openById = (id) => {
    assert.strictEqual(id, 'ROOM_SHEET_ID_123456789');
    return { getSheetByName: () => fakeExtSheet, getSheets: () => [fakeExtSheet] };
  };

  // Seed 1 past session on 2026-12-25 for COURSE002 where 22001001 was absent (another check-in makes session non-ghost)
  const sesMs = Date.parse('2026-12-25T08:00:00Z');
  rt.ss.getSheetByName('Sessions_Log').v.push([
    'SES_COURSE002_20261225', 'COURSE002', '25Dec_1500',
    new Date(sesMs), new Date(sesMs + 180000), new Date(sesMs + 900000), new Date(sesMs + 900000),
    10.822, 106.687, 100, 'STATIC'
  ]);
  rt.ss.getSheetByName('Attendance_Log').v.push([
    'ATT_0', 'REQ_0', 'SES_COURSE002_20261225', 'COURSE002', '22001099',
    'P', new Date(sesMs + 60000).toISOString(), 10, 10, 'GPS_1TAP'
  ]);
  rt.ss.getSheetByName('Attendance_Log').v.push([
    'ATT_1', 'REQ_1', 'SES_COURSE002_20261225', 'COURSE002', '22001001',
    '-', new Date(sesMs + 910000).toISOString(), 0, 0, 'TEACHER_MANUAL'
  ]);

  // Register device for 22001001
  const cred = 'CRED_TEST_22001001';
  const credHash = rt.ctx.sha256Hex(cred);
  rt.ss.getSheetByName('Device_Registry').v.push([
    '22001001', 'Nguyen Van A', credHash, new Date(sesMs).toISOString(), 'ACTIVE', 0, ''
  ]);

  // 1) Unauthenticated request: must return items + room override, MUST NOT leak studentAbsentDates
  const pubRes = rt.callDoPost({ action: 'GET_MAKEUP_SCHEDULE', studentId: '22001001', credential: 'WRONG_CRED' });
  assert.strictEqual(pubRes.ok, true);
  assert.strictEqual(pubRes.studentAuth, false);
  assert.strictEqual(pubRes.studentAbsentDates, undefined);
  assert.strictEqual(pubRes.enrolledClassIds, undefined);
  assert.strictEqual(pubRes.items.length, 3);
  const c4 = pubRes.items.find(i => i.classId === 'COURSE004' && i.date === '2026-12-29');
  assert.strictEqual(c4.room, 'C3.02');
  assert.strictEqual(c4.roomChanged, true);

  // 2) Authenticated request: returns studentAbsentDates for 2026-12-25
  const authRes = rt.callDoPost({ action: 'GET_MAKEUP_SCHEDULE', studentId: '22001001', credential: cred });
  assert.strictEqual(authRes.ok, true);
  assert.strictEqual(authRes.studentAuth, true);
  assert.deepStrictEqual(authRes.enrolledClassIds, ['COURSE002']);
  assert.deepStrictEqual(authRes.studentAbsentDates, { COURSE002: ['2026-12-25'] });

  // 3) forceRefresh cooldown guard (only first call bypasses cache within 30s)
  let openCount = 0;
  rt.ctx.SpreadsheetApp.openById = () => { openCount++; return { getSheetByName: () => fakeExtSheet, getSheets: () => [fakeExtSheet] }; };
  rt.callDoPost({ action: 'GET_MAKEUP_SCHEDULE', forceRefresh: true });
  rt.callDoPost({ action: 'GET_MAKEUP_SCHEDULE', forceRefresh: true });
  assert.strictEqual(openCount, 1, '30s MAKEUP_REFRESH_RL must prevent repeat external openById');
});

check('1.4: syncLessonScheduleFromSources_ preserves manual classes and imports mapped Class Folders', () => {
  const rt = createGasRuntime({ rootDir: ROOT });
  const ls = rt.ctx.ensureLessonScheduleTab(rt.ss);
  ls.appendRow(['2026-12-30', 'MANUAL_CLS', 'MANUAL', '7-9', 'B2.01', 'U1A', 'Intro', 'OK', 'Kept']);
  ls.appendRow(['2026-12-01', 'C002', 'C', '10-12', 'OLD', 'OLD', 'Stale', 'OK', '']);

  rt.ctx.PropertiesService.getScriptProperties().setProperty('LESSON_SOURCE_MAP_V1', JSON.stringify({ C002: 'FOLDER_SHEET_ID_999999' }));
  const fakeSrcSheet = {
    getName: () => 'C002',
    getLastRow: () => 3,
    getLastColumn: () => 8,
    getRange: () => ({
      getValues: () => [
        ['Tuần', '', 'Ngày', 'Tiết', 'Phòng học', 'Nội dung bài giảng - Bài tập', '', 'Ghi chú'],
        [11, 21, '2026-12-28', '10-12', 'C3.01', 'UNIT 9 - PRACTICAL ENGLISH 5', '', ''],
        ['', '—', '2027-01-01', '10-12', '—', 'NGHỈ TẾT DƯƠNG LỊCH', '', 'Nghỉ lễ']
      ]
    })
  };
  rt.ctx.SpreadsheetApp.openById = () => ({ getSheetByName: () => fakeSrcSheet, getSheets: () => [fakeSrcSheet] });

  const res = rt.ctx.syncLessonScheduleFromSources_(rt.ss);
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.rowCount, 3);
  const rows = rt.ss.getSheetByName('Lesson_Schedule').v.slice(1);
  assert.ok(rows.some(r => r[1] === 'MANUAL_CLS' && r[4] === 'B2.01'), 'Manual class row preserved');
  assert.ok(!rows.some(r => r[1] === 'C002' && r[4] === 'OLD'), 'Stale imported row replaced');
  assert.ok(rows.some(r => r[1] === 'C002' && r[5] === 'PE5'), 'Imported PE5 present');
  assert.ok(rows.some(r => r[1] === 'C002' && r[7] === 'OFF'), 'Holiday row present');

  // Verify sheet-level K2:L10 fallback works when ScriptProperties are empty
  rt.ctx.PropertiesService.getScriptProperties().deleteProperty('LESSON_SOURCE_MAP_V1');
  const lsSheet = rt.ss.getSheetByName('Lesson_Schedule');
  while (lsSheet.v[0].length < 12) lsSheet.v[0].push('');
  lsSheet.v[0][10] = 'Config_Key';
  lsSheet.v[0][11] = 'Config_Value';
  while (lsSheet.v[1].length < 12) lsSheet.v[1].push('');
  lsSheet.v[1][10] = 'LESSON_SOURCE_MAP_V1';
  lsSheet.v[1][11] = JSON.stringify({ C002: 'FOLDER_SHEET_ID_999999' });
  const resSheetCfg = rt.ctx.syncLessonScheduleFromSources_(rt.ss);
  assert.strictEqual(resSheetCfg.ok, true);
  assert.strictEqual(resSheetCfg.importedCount, 1, 'Sheet-level K2:L10 LESSON_SOURCE_MAP_V1 fallback imports cleanly');
});

check('1.5: Frontend renderStudentMakeupScheduleUI matches make-up sessions across offset classes & renders absent chips', () => {
  const rulesJs = fs.readFileSync(path.join(ROOT, 'js/attendance-rules.js'), 'utf8');
  const scheduleJs = fs.readFileSync(path.join(ROOT, 'js/schedule-config.js'), 'utf8');
  const studentJs = fs.readFileSync(path.join(ROOT, 'js/student.js'), 'utf8');

  const els = {};
  const mkEl = (id, initVal = '') => {
    const cls = new Set();
    const attrs = {};
    const el = {
      id, value: initVal, innerHTML: '', textContent: '', hidden: false, open: false, disabled: false,
      classList: {
        add: (...a) => a.forEach(x => cls.add(x)),
        remove: (...a) => a.forEach(x => cls.delete(x)),
        toggle: (x, f) => (f === undefined ? (cls.has(x) ? cls.delete(x) : cls.add(x)) : (f ? cls.add(x) : cls.delete(x))),
        contains: x => cls.has(x)
      },
      setAttribute: (k, v) => { attrs[k] = String(v); },
      getAttribute: k => attrs[k] || '',
      focus: () => {},
      scrollIntoView: () => {}
    };
    els[id] = el;
    el.removeAttribute = () => {};
    return el;
  };
  [
    'stu-makeup-details', 'stu-makeup-updated', 'btn-makeup-refresh',
    'tab-makeup-find', 'tab-makeup-all', 'panel-makeup-find', 'panel-makeup-all',
    'stu-makeup-matches', 'sel-makeup-class', 'stu-makeup-calendar', 'stu-makeup-all-list',
    'sel-student-class', 'stu-attendance-summary'
  ].forEach(id => mkEl(id, ''));

  const localStore = {
    cc_active_inst: 'INST_TEST',
    cc_student_profiles: JSON.stringify({
      INST_TEST: {
        studentId: '22001001',
        fullName: 'Nguyen Van A',
        apiUrl: 'https://example.invalid/exec',
        enrolledClasses: [{ classId: 'CLS_002', className: 'CLS_002' }]
      }
    })
  };
  const win = { location: { search: '', href: 'http://127.0.0.1/' }, addEventListener: () => {} };
  const ctx = vm.createContext({
    window: win,
    self: win,
    console, Math, Date, JSON, Array, Object, String, Number, Boolean, Set, Map, RegExp, Promise,
    localStorage: {
      getItem: k => (k in localStore ? localStore[k] : null),
      setItem: (k, v) => { localStore[k] = String(v); },
      removeItem: k => { delete localStore[k]; }
    },
    sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    navigator: { userAgent: 'Chrome/130' },
    document: {
      cookie: '',
      documentElement: { lang: 'vi' },
      getElementById: id => els[id] || null,
      querySelectorAll: () => [],
      addEventListener: () => {}
    },
    setTimeout, clearTimeout, setInterval, clearInterval
  });
  vm.runInContext(rulesJs + '\n' + scheduleJs + '\n' + studentJs, ctx);

  const makeupState = vm.runInContext('stuMakeupState', ctx);
  makeupState.loaded = true;
  makeupState.data = {
    todayKey: '2026-12-26',
    roomUpdatedAt: '2026-12-26T00:28:00Z',
    hasExternalRoomSource: true,
    enrolledClassIds: ['CLS_002'],
    studentAbsentDates: { CLS_002: ['2026-12-25'] },
    classes: [
      { classId: 'CLS_002', className: 'CLS_002', courseGroup: 'CLS' },
      { classId: 'CLS_004', className: 'CLS_004', courseGroup: 'CLS' }
    ],
    items: [
      { date: '2026-10-26', classId: 'CLS_002', className: 'CLS_002', courseGroup: 'CLS', slot: '10-12', room: 'C3.01', roomChanged: false, lessonCode: 'U2A', lessonTitle: 'UNIT 2 • - 2A. Are you on holiday?', status: 'OK', note: '' },
      { date: '2026-12-18', classId: 'CLS_002', className: 'CLS_002', courseGroup: 'CLS', slot: '10-12', room: 'C3.01', roomChanged: false, lessonCode: 'U8AB', lessonTitle: 'UNIT 8 (8A & 8B) • - 8A. Can I park here?', status: 'OK', note: '' },
      { date: '2026-12-25', classId: 'CLS_002', className: 'CLS_002', courseGroup: 'CLS', slot: '10-12', room: 'C3.01', roomChanged: false, lessonCode: 'U9AB', lessonTitle: 'UNIT 9 (9A & 9B)', status: 'OK', note: '' },
      { date: '2026-12-29', classId: 'CLS_004', className: 'CLS_004', courseGroup: 'CLS', slot: '10-12', room: 'C3.02', roomChanged: true, lessonCode: 'U9AB', lessonTitle: 'UNIT 9 (9A & 9B)', status: 'OK', note: '' },
      { date: '2027-01-01', classId: 'CLS_002', className: 'CLS_002', courseGroup: 'CLS', slot: '10-12', room: '—', roomChanged: false, lessonCode: '', lessonTitle: 'NGHỈ TẾT DƯƠNG LỊCH', status: 'OFF', note: 'Nghỉ lễ' }
    ]
  };

  ctx.renderStudentMakeupScheduleUI();
  assert.strictEqual(makeupState.selectedLessonCode, 'U9AB', 'Should auto-select absent lesson that has an upcoming make-up session');
  const matchesHtml = els['stu-makeup-matches'].innerHTML;
  assert.ok(matchesHtml.includes('makeup-step-val') && matchesHtml.includes('CLS_002'), 'Step 1 auto-displays logged-in main class CLS_002');
  assert.ok(matchesHtml.includes('makeup-step-sess-btn is-absent is-selected'), 'Step 2 highlights and auto-selects missed session U9AB');
  assert.ok(matchesHtml.includes('25/12'), 'Step 2 displays short own-class date 25/12');
  assert.ok(matchesHtml.includes('makeup-step-result-box') && matchesHtml.includes('CLS_004'), 'Step 3 result shows CLS_004 make-up option');
  assert.ok(matchesHtml.includes('C3.02'), 'Step 3 shows updated room C3.02');
  assert.ok(matchesHtml.includes('is-makeup-choice'), 'Make-up option row highlighted');
  assert.ok(!matchesHtml.includes('Are you on holiday'), 'Stale lesson older than 14 days (Oct 26) must be omitted from Step 2');
  assert.ok(!matchesHtml.includes('Can I park here'), 'Non-absent past lesson with 0 upcoming make-up options omitted from Step 2');

  // Verify formatMakeupLessonDisplay_ prevents duplicate UNIT 2 headings
  const d2a = ctx.formatMakeupLessonDisplay_('U2A', 'UNIT 2 • - 2A. Are you on holiday?');
  const d2b = ctx.formatMakeupLessonDisplay_('U2B', 'UNIT 2 • - 2B. What number is the bus?');
  assert.strictEqual(d2a.title, 'Unit 2A');
  assert.strictEqual(d2b.title, 'Unit 2B');
  const dpe = ctx.formatMakeupLessonDisplay_('PE5', 'UNIT 9 - PRACTICAL ENGLISH 5 • - Episode 5: Would you like to come?');
  assert.strictEqual(dpe.title, 'PE5 · Practical English 5');

  // Switch to ALL tab via keyboard & verify Monthly Calendar + Selected-Day Agenda (Dec -> Jan OFF day)
  ctx.onMakeupTablistKeydown({ key: 'ArrowRight', preventDefault: () => {} });
  assert.strictEqual(makeupState.activeTab, 'ALL');
  assert.strictEqual(els['panel-makeup-find'].hidden, true);
  assert.strictEqual(els['panel-makeup-all'].hidden, false);
  assert.ok(els['stu-makeup-calendar'].innerHTML.includes('makeup-cal-grid'), 'Monthly calendar grid rendered');
  assert.strictEqual(makeupState.calSelectedDate, '2026-12-29', 'Auto-selects nearest upcoming session day in Dec');
  assert.ok(els['stu-makeup-all-list'].innerHTML.includes('CLS_004'), 'Dec 29 agenda shows CLS_004');
  ctx.changeMakeupCalendarMonth(1);
  assert.strictEqual(makeupState.calSelectedDate, '2027-01-01', 'Next month auto-selects Jan 1 holiday');
  assert.ok(els['stu-makeup-calendar'].innerHTML.includes('dot-off'), 'Calendar marks holiday with red dot');
  assert.ok(els['stu-makeup-all-list'].innerHTML.includes('NGHỈ TẾT DƯƠNG LỊCH'), 'Jan 1 agenda shows holiday title');

  // Verify formatMakeupNoteForDisplay_ hides redundant Vietnamese auto-notes in EN mode while preserving custom notes
  assert.strictEqual(ctx.formatMakeupNoteForDisplay_({ status: 'PENDING_ROOM', note: 'Trung tâm đang tìm phòng khác' }), 'Trung tâm đang tìm phòng khác');
  vm.runInContext("currentLang = 'en'", ctx);
  assert.strictEqual(ctx.formatMakeupNoteForDisplay_({ status: 'PENDING_ROOM', note: 'Trung tâm đang tìm phòng khác' }), '', 'Redundant VI pending note hidden under EN Pending room badge');
  assert.strictEqual(ctx.formatMakeupNoteForDisplay_({ status: 'ONLINE', note: 'Tuần học online' }), '', 'Redundant VI online note hidden under EN Online badge');
  assert.strictEqual(ctx.formatMakeupNoteForDisplay_({ status: 'OK', note: 'Lab H5.1' }), 'Lab H5.1', 'Custom notes remain visible in EN mode');
  vm.runInContext("currentLang = 'vi'", ctx);

  // Verify attendance history drawer renders inline make-up link for absent ('A' or '-') rows
  localStore.cc_student_profiles = JSON.stringify({
    INST_TEST: {
      studentId: '22001001',
      fullName: 'Nguyen Van A',
      apiUrl: 'https://example.invalid/exec',
      enrolledClasses: [{
        classId: 'CLS_002',
        className: 'CLS_002',
        attendanceStats: {
          P: 1, L: 0, E: 0, A: 1, total: 2,
          history: [{ date: '25/12/2026', dayKey: '2026-12-25', status: '-', time: '' }]
        }
      }]
    }
  });
  ctx.renderStudentAttendanceSummary('INST_TEST', 'CLS_002');
  assert.ok(els['stu-attendance-summary'].innerHTML.includes('openMakeupForLesson'), 'History drawer absent row must include Find make-up button');
});

console.log(`\ntest-makeup-schedule: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
