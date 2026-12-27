/**
 * Phase 4 (R5 / v3.14.4) Frontend Cleanup, I18N, Dynamic Schedule Cache & Silent Reload Tests.
 * Usage: node .agent/skills/appscript-deploy/scripts/test-p4-frontend-i18n.js
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '../../../..');
const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const stylesCss = fs.readFileSync(path.join(ROOT, 'css/styles.css'), 'utf8');
const rulesJs = fs.readFileSync(path.join(ROOT, 'js/attendance-rules.js'), 'utf8');
const scheduleJs = fs.readFileSync(path.join(ROOT, 'js/schedule-config.js'), 'utf8');
const studentJs = fs.readFileSync(path.join(ROOT, 'js/student.js'), 'utf8');
const teacherJs = fs.readFileSync(path.join(ROOT, 'js/teacher.js'), 'utf8');
const syncTxt = fs.readFileSync(path.join(ROOT, 'sync.txt'), 'utf8');
const changelogMd = fs.readFileSync(path.join(ROOT, 'changelog.md'), 'utf8');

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

function extractFn(src, name) {
  const start = src.search(new RegExp('(?:async )?function ' + name + '\\('));
  assert.ok(start >= 0, 'Cannot find function ' + name);
  let i = src.indexOf('{', src.indexOf(')', start));
  let depth = 0;
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') {
      depth--;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error('Unbalanced braces in ' + name);
}

function makeMockStorage(initial = {}) {
  const store = Object.assign({}, initial);
  return {
    _store: store,
    getItem: k => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: k => { delete store[k]; }
  };
}

function makeFakeElement(id = '', initialHidden = true) {
  const classes = new Set(initialHidden ? ['hidden'] : []);
  const el = {
    id,
    value: '',
    textContent: '',
    innerHTML: '',
    disabled: false,
    checked: false,
    options: [],
    style: {},
    isConnected: true,
    classList: {
      add: (...c) => c.forEach(x => classes.add(x)),
      remove: (...c) => c.forEach(x => classes.delete(x)),
      toggle: (c, force) => {
        if (force === true) classes.add(c);
        else if (force === false) classes.delete(c);
        else if (classes.has(c)) classes.delete(c);
        else classes.add(c);
      },
      contains: c => classes.has(c)
    },
    querySelector: () => ({ focus: () => {}, classList: { toggle: () => {}, remove: () => {}, add: () => {} } }),
    querySelectorAll: () => [],
    closest: () => null,
    focus: () => {},
    setAttribute: () => {},
    getAttribute: () => ''
  };
  return el;
}

function buildScheduleContext({ localInit = {}, sessionInit = {}, domMap = {}, reloadSpy = null } = {}) {
  const ls = makeMockStorage(localInit);
  const ss = makeMockStorage(sessionInit);
  const defaultEls = {
    'app-modal': makeFakeElement('app-modal', true),
    'app-modal-card': makeFakeElement('app-modal-card', false),
    'app-modal-title': makeFakeElement('app-modal-title', false),
    'app-modal-body': makeFakeElement('app-modal-body', false),
    'app-modal-cancel': makeFakeElement('app-modal-cancel', false),
    'app-modal-extra': makeFakeElement('app-modal-extra', true),
    'app-modal-confirm': makeFakeElement('app-modal-confirm', false),
    'center-modal': makeFakeElement('center-modal', true),
    'confirm-modal': makeFakeElement('confirm-modal', true),
    'confirm-modal-title': makeFakeElement('confirm-modal-title', false),
    'confirm-modal-body': makeFakeElement('confirm-modal-body', false),
    'confirm-modal-cancel': makeFakeElement('confirm-modal-cancel', false),
    'confirm-modal-ok': makeFakeElement('confirm-modal-ok', false),
    'stu-p2-pin-box': makeFakeElement('stu-p2-pin-box', true),
    'btn-start-checkin': makeFakeElement('btn-start-checkin', false),
    'sel-student-class': makeFakeElement('sel-student-class', false),
    'status-banner': makeFakeElement('status-banner', true)
  };
  Object.assign(defaultEls, domMap);

  const win = {
    location: {
      search: '',
      href: 'http://127.0.0.1/',
      reload: () => { if (reloadSpy) reloadSpy(); }
    },
    _pendingReloadVersion: '',
    addEventListener: () => {},
    getComputedStyle: () => ({ display: 'block', visibility: 'visible' })
  };

  const doc = {
    cookie: '',
    hidden: false,
    activeElement: null,
    documentElement: { lang: 'vi' },
    title: '',
    getElementById: id => defaultEls[id] || null,
    querySelectorAll: () => [],
    addEventListener: () => {}
  };

  const ctx = vm.createContext({
    window: win,
    document: doc,
    localStorage: ls,
    sessionStorage: ss,
    navigator: { userAgent: 'Mozilla/5.0' },
    URLSearchParams,
    Intl,
    Math,
    Date,
    Set,
    Array,
    Object,
    JSON,
    Number,
    String,
    Boolean,
    RegExp,
    Promise,
    setTimeout,
    clearTimeout,
    setInterval: () => 1,
    clearInterval: () => {},
    fetch: async () => ({ ok: true, json: async () => ({ ok: true }) }),
    isSubmitting: false,
    isCheckingGps: false,
    teacherControlInFlightCount: 0,
    pendingManualMarks: {}
  });
  win.window = win;
  vm.runInContext(scheduleJs, ctx);
  return { ctx, win, doc, ls, ss, els: defaultEls };
}

console.log('=== Phase 4 Frontend Cleanup, I18N, Cache & Version Reload Tests ===');

// ---------------------------------------------------------------------------
// 1. Dead CSS / DOM / SVG / I18N Removal + Dynamic CSS & Backend Keys Kept
// ---------------------------------------------------------------------------
console.log('--- 1. Dead Code Removal & Dynamic Preservations ---');

check('1.1: All 24 dead CSS selectors and @keyframes ccsCheckDraw removed from css/styles.css', () => {
  const deadSelectors = [
    '.icon-xl',
    '.receipt-card',
    '.receipt-title',
    '.receipt-meta',
    '.teacher-class-meta',
    '.session-control-header',
    '.two-step-confirm-box',
    '.two-step-confirm-label',
    '.course-progress-legend',
    '.strip-legend-item',
    '.btn-strip-cal',
    '.course-progress-chips',
    '.session-chip',
    '.chip-done',
    '.chip-open',
    '.chip-upcoming',
    '.chip-skipped',
    '.chip-count',
    '.hist-quick-pills-row',
    '.hist-quick-pill',
    '.pulse-draw-path',
    'ccsCheckDraw',
    '#printable-poster'
  ];
  deadSelectors.forEach(sel => {
    assert.ok(!stylesCss.includes(sel), 'Dead CSS still present: ' + sel);
  });
});

check('1.2: All 10 dynamic CSS classes & split-view/spotlight rules preserved in css/styles.css', () => {
  const requiredCss = [
    '.st-P', '.st-L', '.st-E', '.st--',
    '.alert-err', '.inline-feedback.alert-err',
    '.chip-dot', '.dot-done', '.dot-open', '.dot-upcoming', '.dot-skipped',
    '@media (min-width: 960px)',
    '.p2-projector-pin-card.pin-spotlight-active'
  ];
  requiredCss.forEach(sel => {
    assert.ok(stylesCss.includes(sel), 'Required dynamic/layout CSS missing: ' + sel);
  });
});

check('1.3: Dead DOM blocks (#student-shield-box, #student-today-receipt) & 6 dead SVG symbols removed', () => {
  const deadDom = [
    'student-shield-box',
    'shield-browser-status',
    'shield-device-status',
    'shield-id-status',
    'student-today-receipt'
  ];
  deadDom.forEach(id => {
    assert.ok(!indexHtml.includes(id), 'Dead DOM ID still in index.html: ' + id);
    assert.ok(!studentJs.includes(id), 'Dead DOM ID still referenced in js/student.js: ' + id);
  });

  const deadSvgs = ['ic-users', 'ic-refresh', 'ic-maximize', 'ic-sliders', 'ic-eye', 'ic-shuffle'];
  deadSvgs.forEach(id => {
    assert.ok(!indexHtml.includes(`id="${id}"`), 'Dead SVG symbol still in index.html: ' + id);
  });

  const activeSvgs = ['ic-shield', 'ic-crosshair', 'ic-user', 'ic-check', 'ic-database', 'ic-lock'];
  activeSvgs.forEach(id => {
    assert.ok(indexHtml.includes(`id="${id}"`), 'Active SVG symbol missing from index.html: ' + id);
  });
});

check('1.4: 17 dead I18N keys removed & all 14 backend-emitted keys (incl. ALREADY_RECORDED) preserved', () => {
  const { ctx } = buildScheduleContext();
  const i18n = vm.runInContext('I18N', ctx);

  const deadKeys = [
    'cam_modal_title', 'stu_add_course_btn', 'stu_scan_onboard_qr', 'stu_toggle_api_link',
    'stu_api_url_label', 'tea_scan_pair_qr', 'tea_fullscreen_btn', 'tea_select_class',
    'tea_confirm_open_prompt', 'tea_confirm_open_btn', 'tea_reopen_btn', 'tea_show_hide_names',
    'perm_guide_retry_btn', 'stu_att_summary_label', 'tea_open_round2_btn', 'tea_reopen_p1_2m_btn',
    'ERR_REOPEN_BLOCKED_BY_P2'
  ];
  deadKeys.forEach(k => {
    assert.strictEqual(i18n.vi[k], undefined, 'Dead key still in I18N.vi: ' + k);
    assert.strictEqual(i18n.en[k], undefined, 'Dead key still in I18N.en: ' + k);
  });

  const backendKeys = [
    'CONFIRMED_PRESENT', 'CONFIRMED_LATE', 'ALREADY_RECORDED',
    'ERR_NOT_ON_ROSTER', 'ERR_DEVICE_BOUND_OTHER', 'ERR_REG_LOCKED',
    'ERR_INVALID_QR', 'ERR_MISSING_FIELDS', 'ERR_INVALID_CLASS',
    'ERR_NOT_FOUND', 'ERR_PIN_ROUND1', 'ERR_AUTH_LOCKED',
    'ERR_P1_STILL_OPEN', 'ERR_ROUND2_ALREADY_USED'
  ];
  const codeFilesNow = fs.readdirSync(ROOT).filter(f => /^code\d+\.\d+\.\d+\.text$/.test(f));
  assert.strictEqual(codeFilesNow.length, 1, 'Expected single code*.text');
  const codePath = path.join(ROOT, codeFilesNow[0]);
  const codeSrc = fs.readFileSync(codePath, 'utf8');
  assert.ok(codeSrc.includes("'ALREADY_RECORDED'"), 'Backend must still emit ALREADY_RECORDED');

  backendKeys.forEach(k => {
    assert.ok(typeof i18n.vi[k] === 'string' && i18n.vi[k].length > 0, 'Backend key missing in I18N.vi: ' + k);
    assert.ok(typeof i18n.en[k] === 'string' && i18n.en[k].length > 0, 'Backend key missing in I18N.en: ' + k);
  });

  // Verify formatServerMessage resolves ALREADY_RECORDED in both languages
  vm.runInContext("currentLang = 'vi'", ctx);
  assert.strictEqual(ctx.formatServerMessage('ALREADY_RECORDED'), i18n.vi.ALREADY_RECORDED);
  vm.runInContext("currentLang = 'en'", ctx);
  assert.strictEqual(ctx.formatServerMessage('ALREADY_RECORDED'), i18n.en.ALREADY_RECORDED);
});

// ---------------------------------------------------------------------------
// 2. I18N 100% Parity, t() Resolution, No Leftover {param}, Zero UI Emojis
// ---------------------------------------------------------------------------
console.log('--- 2. I18N Parity, t() Calls, data-i18n* & Zero Emojis ---');

check('2.1: I18N.vi and I18N.en have 100% symmetric keys and non-empty string values', () => {
  const { ctx } = buildScheduleContext();
  const i18n = vm.runInContext('I18N', ctx);
  const viKeys = Object.keys(i18n.vi);
  const enKeys = Object.keys(i18n.en);
  const onlyVi = viKeys.filter(k => !Object.prototype.hasOwnProperty.call(i18n.en, k));
  const onlyEn = enKeys.filter(k => !Object.prototype.hasOwnProperty.call(i18n.vi, k));
  assert.deepStrictEqual(onlyVi, [], 'Keys only in I18N.vi: ' + onlyVi.join(', '));
  assert.deepStrictEqual(onlyEn, [], 'Keys only in I18N.en: ' + onlyEn.join(', '));
  assert.ok(viKeys.length >= 400, 'Expected full I18N dictionary, got ' + viKeys.length);

  viKeys.forEach(k => {
    assert.strictEqual(typeof i18n.vi[k], 'string', 'Non-string I18N.vi.' + k);
    assert.strictEqual(typeof i18n.en[k], 'string', 'Non-string I18N.en.' + k);
    assert.ok(i18n.vi[k].trim().length > 0, 'Empty I18N.vi.' + k);
    assert.ok(i18n.en[k].trim().length > 0, 'Empty I18N.en.' + k);
  });
});

function extractTCalls(src, fileLabel) {
  const calls = [];
  const re = /(?:^|[^a-zA-Z0-9_$])t\(\s*['"]([a-zA-Z0-9_]+)['"]\s*(?:,|\))/g;
  let m;
  while ((m = re.exec(src)) !== null) {
    const key = m[1];
    let paramKeys = [];
    // If followed by ',', scan balanced object literal if second arg starts with '{'
    const matchEnd = m.index + m[0].length;
    if (m[0].endsWith(',')) {
      let pos = matchEnd;
      while (pos < src.length && /\s/.test(src[pos])) pos++;
      if (src[pos] === '{') {
        let depth = 0;
        let objStart = pos;
        for (; pos < src.length; pos++) {
          if (src[pos] === '{') depth++;
          else if (src[pos] === '}') {
            depth--;
            if (depth === 0) break;
          }
        }
        const objBody = src.slice(objStart + 1, pos);
        // Extract top-level property keys or ES6 shorthand identifiers
        const topLevel = objBody.replace(/\([^)]*\)/g, '()');
        topLevel.split(',').forEach(part => {
          const km = part.trim().match(/^([a-zA-Z0-9_]+)(?:\s*:|$)/);
          if (km) paramKeys.push(km[1]);
        });
      }
    }
    calls.push({ file: fileLabel, key, paramKeys });
  }
  return calls;
}

check('2.2: Every t(...) call and data-i18n* attribute resolves in vi & en without uninterpolated {param}', () => {
  const { ctx } = buildScheduleContext();
  const i18n = vm.runInContext('I18N', ctx);

  // Check all data-i18n* attributes in index.html
  const attrRe = /data-i18n(?:-[a-z]+)?=["']([^"']+)["']/g;
  let am;
  let attrCount = 0;
  while ((am = attrRe.exec(indexHtml)) !== null) {
    attrCount++;
    const key = am[1];
    assert.ok(i18n.vi[key] !== undefined && i18n.en[key] !== undefined, `index.html data-i18n key missing: ${key}`);
    for (const lang of ['vi', 'en']) {
      vm.runInContext(`currentLang = '${lang}'`, ctx);
      const out = ctx.t(key);
      assert.ok(out && !/\{[a-zA-Z0-9_]+\}/.test(out), `Uninterpolated placeholder in ${lang} for data-i18n=${key}: ${out}`);
    }
  }
  assert.ok(attrCount >= 90, 'Expected >= 90 data-i18n* attributes in index.html, found ' + attrCount);

  // Check all static t(...) calls across JS files
  const allCalls = [
    ...extractTCalls(scheduleJs, 'js/schedule-config.js'),
    ...extractTCalls(studentJs, 'js/student.js'),
    ...extractTCalls(teacherJs, 'js/teacher.js')
  ];
  assert.ok(allCalls.length >= 250, 'Expected >= 250 static t() calls, found ' + allCalls.length);

  allCalls.forEach(({ file, key, paramKeys }) => {
    assert.ok(i18n.vi[key] !== undefined, `${file}: t('${key}') missing in I18N.vi`);
    assert.ok(i18n.en[key] !== undefined, `${file}: t('${key}') missing in I18N.en`);
    const dummyParams = {};
    paramKeys.forEach(pk => { dummyParams[pk] = `[${pk}]`; });
    for (const lang of ['vi', 'en']) {
      vm.runInContext(`currentLang = '${lang}'`, ctx);
      const out = ctx.t(key, dummyParams);
      assert.ok(typeof out === 'string' && out.length > 0, `${file}: empty output for t('${key}') in ${lang}`);
      // If call site supplied an object literal (or zero args), verify no uninterpolated {foo} remains
      if (paramKeys.length > 0 || !/t\(\s*['"][^'"]+['"]\s*,/.test(key)) {
        const leftover = out.match(/\{[a-zA-Z0-9_]+\}/g);
        // Only check when call site didn't pass a variable params object
        const callHasVarParams = paramKeys.length === 0 && (
          new RegExp(`t\\(\\s*['"]${key}['"]\\s*,\\s*[a-zA-Z_$]`).test(scheduleJs + studentJs + teacherJs)
        );
        if (!callHasVarParams) {
          assert.strictEqual(leftover, null, `${file}: uninterpolated placeholder in ${lang} for t('${key}'): ${out}`);
        }
      }
    }
  });
});

check('2.3: Zero UI emojis across all 5 frontend files (+ attendance-rules.js)', () => {
  const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu;
  const files = [
    ['index.html', indexHtml],
    ['css/styles.css', stylesCss],
    ['js/attendance-rules.js', rulesJs],
    ['js/schedule-config.js', scheduleJs],
    ['js/student.js', studentJs],
    ['js/teacher.js', teacherJs]
  ];
  files.forEach(([name, src]) => {
    const matches = src.match(emojiRe) || [];
    assert.strictEqual(matches.length, 0, `Found ${matches.length} emoji(s) in ${name}: ${matches.join(' ')}`);
  });
});

// ---------------------------------------------------------------------------
// 3. Audit of Remaining currentLang === 'en' / isEn Occurrences
// ---------------------------------------------------------------------------
console.log('--- 3. currentLang / isEn Consolidation Audit ---');

check('3.1: currentLang / isEn only appear in allowed core/VM-compat locations', () => {
  const checkLines = (src, file, allowedPred) => {
    const violations = [];
    src.split(/\r?\n/).forEach((line, idx) => {
      const code = line.replace(/\/\/.*$/, '');
      if (/\bcurrentLang\b|\bisEn\b|getUiLang_\s*\(\s*\)\s*[!=]==?\s*['"](?:en|vi)['"]/.test(code)) {
        if (!allowedPred(line, idx + 1)) {
          violations.push(`${file}:${idx + 1}: ${line.trim()}`);
        }
      }
    });
    assert.deepStrictEqual(violations, [], 'Disallowed currentLang/isEn occurrences:\n' + violations.join('\n'));
  };

  // student.js: 0 allowed
  checkLines(studentJs, 'js/student.js', () => false);

  // schedule-config.js: only getUiLang_, initCurrentLang_, setUiLang_, and ERR_SERVER_BUSY VM-compat guard
  checkLines(scheduleJs, 'js/schedule-config.js', (line) =>
    line.includes("function getUiLang_") ||
    (line.includes("currentLang === 'en'") && line.includes("return (typeof currentLang")) ||
    line.includes("let currentLang = ") ||
    line.includes("currentLang = norm;") ||
    line.includes("I18N[currentLang].ERR_SERVER_BUSY")
  );

  // teacher.js: only anchorPendingLine VM-compat signature/guard & numeric/date format helpers
  checkLines(teacherJs, 'js/teacher.js', (line) =>
    line.includes('function anchorPendingLine(code, confirmedCount, isEn)') ||
    line.includes("typeof isEn === 'boolean'") ||
    line.includes("typeof isEn !== 'boolean'") ||
    line.includes("const useEn = typeof forceEn === 'boolean'") ||
    line.includes("date: getUiLang_() === 'en' ? dayKey")
  );

  // attendance-rules.js: only describeAttendanceRules(rulesIn, isEn) shared engine
  checkLines(rulesJs, 'js/attendance-rules.js', (line, lineNo) =>
    lineNo >= 155 && lineNo <= 170
  );
});

// ---------------------------------------------------------------------------
// 4. Dynamic cc_cached_schedules & Clean CLASS_SCHEDULE = []
// ---------------------------------------------------------------------------
console.log('--- 4. Dynamic cc_cached_schedules & Clean CLASS_SCHEDULE ---');

check('4.1: CLASS_SCHEDULE is empty [] and no personal class IDs remain in frontend', () => {
  assert.ok(/const\s+CLASS_SCHEDULE\s*=\s*\[\s*\]\s*;/.test(scheduleJs), 'CLASS_SCHEDULE must be []');
  const forbidden = ['2610AVCB002', '2610AVCB003', '2610AVCB004'];
  [indexHtml, stylesCss, rulesJs, scheduleJs, studentJs, teacherJs].forEach(src => {
    forbidden.forEach(cid => {
      assert.ok(!src.includes(cid), 'Hardcoded personal class ID still present: ' + cid);
    });
  });
});

check('4.2: ingestServerScheduleData caches cc_cached_schedules and hydrates cold-start schedule resolution', () => {
  const { ctx, ls } = buildScheduleContext();
  const todayKey = ctx.getTodayDateKey();

  // Verify initially clean
  assert.strictEqual(vm.runInContext('CLASS_SCHEDULE.length', ctx), 0);
  assert.deepStrictEqual(Object.keys(ctx.window.liveServerSchedule.classSchedules), []);

  // Ingest server schedule payload
  ctx.ingestServerScheduleData({
    ok: true,
    todayKey: todayKey,
    calendarEvents: [{ classId: 'DYN_CS101', title: 'DYN_CS101', startTime: '07:00', endTime: '09:30' }],
    classes: [
      {
        classId: 'DYN_CS101',
        className: 'Dynamic CS101',
        scheduleInfo: {
          daysOfWeek: [1, 3],
          startPeriod: 1,
          endPeriod: 3,
          sessionDates: ['01/09/2026', '03/09/2026', '08/09/2026']
        }
      }
    ]
  });

  const rawCached = ls.getItem('cc_cached_schedules');
  assert.ok(rawCached, 'cc_cached_schedules must be saved to localStorage');
  const parsed = JSON.parse(rawCached);
  assert.strictEqual(parsed.todayKey, todayKey);
  assert.strictEqual(parsed.calendarEvents.length, 1);
  assert.ok(parsed.classSchedules.DYN_CS101, 'DYN_CS101 schedule must be persisted');

  // Cold-start simulation with SAME todayKey (calendarEvents + classSchedules both hydrated)
  const coldSameDay = buildScheduleContext({ localInit: { cc_cached_schedules: rawCached } });
  const coldDates = coldSameDay.ctx.getClassCourseSessionDates('DYN_CS101');
  assert.strictEqual(coldDates.length, 3, 'Cold-start getClassCourseSessionDates should return 3 cached dates');
  assert.strictEqual(coldDates[0].dayKey, '2026-09-01');
  assert.strictEqual(coldSameDay.ctx.window.liveServerSchedule.calendarEvents.length, 1);

  // Resolve active class on Monday 07:30 from cached schedule (calendar match)
  const mon0730 = new Date(2026, 8, 7, 7, 30, 0); // Monday Sep 7 2026 07:30
  const resolvedCal = coldSameDay.ctx.resolveActiveClassBySchedule(
    [{ classId: 'DYN_CS101', className: 'Dynamic CS101' }, { classId: 'DYN_OTHER', className: 'Other' }],
    mon0730
  );
  assert.strictEqual(resolvedCal.matchedClassId, 'DYN_CS101');

  // Cold-start simulation with STALE todayKey (calendarEvents dropped, classSchedules retained)
  // Test both Priority 2 (startPeriod/endPeriod -> SHEET_PERIODS) & Priority 3 (startTime/endTime -> CLASS_SCHEDULE)
  const stalePayload = Object.assign({}, parsed, {
    todayKey: '2020-01-01',
    classSchedules: Object.assign({}, parsed.classSchedules, {
      DYN_P3: { daysOfWeek: [1], startTime: '14:00', endTime: '16:30', sessionDates: ['07/09/2026'] }
    })
  });
  const coldStaleDay = buildScheduleContext({ localInit: { cc_cached_schedules: JSON.stringify(stalePayload) } });
  assert.strictEqual(coldStaleDay.ctx.window.liveServerSchedule.calendarEvents.length, 0, 'Stale calendarEvents must not be reused across days');
  assert.strictEqual(coldStaleDay.ctx.getClassCourseSessionDates('DYN_CS101').length, 3, 'classSchedules must still hydrate across days');
  const resolvedCachedP2 = coldStaleDay.ctx.resolveActiveClassBySchedule(
    [{ classId: 'DYN_CS101', className: 'Dynamic CS101' }],
    mon0730
  );
  assert.strictEqual(resolvedCachedP2.matchedClassId, 'DYN_CS101');
  assert.strictEqual(resolvedCachedP2.source, 'SHEET_PERIODS');

  const mon1430 = new Date(2026, 8, 7, 14, 30, 0);
  const resolvedCachedP3 = coldStaleDay.ctx.resolveActiveClassBySchedule(
    [{ classId: 'DYN_P3', className: 'Dynamic P3' }],
    mon1430
  );
  assert.strictEqual(resolvedCachedP3.matchedClassId, 'DYN_P3');
  assert.strictEqual(resolvedCachedP3.source, 'CLASS_SCHEDULE');
});

// ---------------------------------------------------------------------------
// 5. maybeScheduleSilentVersionReload_ Guard, Busy Deferrals & Flush on Close
// ---------------------------------------------------------------------------
console.log('--- 5. Silent Version Reload Guard & Busy Deferrals ---');

check('5.1: maybeScheduleSilentVersionReload_ reloads once on mismatch and enforces sessionStorage guard', () => {
  let reloads = 0;
  const { ctx, ss } = buildScheduleContext({ reloadSpy: () => reloads++ });

  // Matching version -> no reload
  const curVer = (scheduleJs.match(/const\s+CLIENT_APP_VERSION\s*=\s*'([\d.]+)'/) || [])[1] || '3.15.1';
  assert.strictEqual(ctx.maybeScheduleSilentVersionReload_(curVer), false);
  assert.strictEqual(reloads, 0);

  // Empty version -> no reload
  assert.strictEqual(ctx.maybeScheduleSilentVersionReload_(''), false);
  assert.strictEqual(reloads, 0);

  // Older version -> no downgrade reload (Step 15 compareSemver_)
  assert.strictEqual(ctx.maybeScheduleSilentVersionReload_('3.14.5'), false);
  assert.strictEqual(reloads, 0);

  // Newer version when idle -> reloads once & sets sessionStorage guard
  assert.strictEqual(ctx.maybeScheduleSilentVersionReload_('3.99.5'), true);
  assert.strictEqual(reloads, 1);
  assert.strictEqual(ss.getItem('cc_ver_reloaded_3.99.5'), '1');

  // Repeat call for same version -> blocked by sessionStorage loop guard
  assert.strictEqual(ctx.maybeScheduleSilentVersionReload_('3.99.5'), false);
  assert.strictEqual(reloads, 1);
});

check('5.2: maybeScheduleSilentVersionReload_ defers on every busy signal & flushes on modal/PIN close', () => {
  let reloads = 0;
  const { ctx, win, els } = buildScheduleContext({ reloadSpy: () => reloads++ });

  // Load cancelStudentPin10sModal & closeCenterModal dependencies
  vm.runInContext([
    'function syncStudentCheckInButtonState() {}',
    'function renderStudentPin10Slots() {}',
    extractFn(studentJs, 'cancelStudentPin10sModal'),
    'let centerModalState = null;',
    extractFn(teacherJs, 'closeCenterModal')
  ].join('\n'), ctx);

  const busyCases = [
    ['isSubmitting', () => { ctx.isSubmitting = true; }, () => { ctx.isSubmitting = false; }],
    ['isCheckingGps', () => { ctx.isCheckingGps = true; }, () => { ctx.isCheckingGps = false; }],
    ['teacherControlInFlightCount', () => { ctx.teacherControlInFlightCount = 1; }, () => { ctx.teacherControlInFlightCount = 0; }],
    ['pendingManualMarks', () => { ctx.pendingManualMarks = { SV01: 'P' }; }, () => { ctx.pendingManualMarks = {}; }],
    ['#stu-p2-pin-box open', () => els['stu-p2-pin-box'].classList.remove('hidden'), () => els['stu-p2-pin-box'].classList.add('hidden')],
    ['#app-modal open', () => els['app-modal'].classList.remove('hidden'), () => els['app-modal'].classList.add('hidden')],
    ['#center-modal open', () => els['center-modal'].classList.remove('hidden'), () => els['center-modal'].classList.add('hidden')],
    ['#confirm-modal open', () => els['confirm-modal'].classList.remove('hidden'), () => els['confirm-modal'].classList.add('hidden')]
  ];

  busyCases.forEach(([label, setBusy, clearBusy]) => {
    win._pendingReloadVersion = '';
    setBusy();
    const res = ctx.maybeScheduleSilentVersionReload_('3.99.6');
    assert.strictEqual(res, false, 'Expected deferral when ' + label);
    assert.strictEqual(reloads, 0, 'Must not reload when ' + label);
    assert.strictEqual(win._pendingReloadVersion, '3.99.6', 'Must store _pendingReloadVersion when ' + label);
    clearBusy();
  });

  // Flush on closeAppModal
  els['app-modal'].classList.remove('hidden');
  win._pendingReloadVersion = '3.99.7';
  ctx.closeAppModal(true);
  assert.strictEqual(reloads, 1, 'closeAppModal must flush pending reload');

  // Flush on closeConfirmModal
  els['confirm-modal'].classList.remove('hidden');
  win._pendingReloadVersion = '3.99.8';
  ctx.closeConfirmModal(true);
  assert.strictEqual(reloads, 2, 'closeConfirmModal must flush pending reload');

  // Flush on closeCenterModal
  els['center-modal'].classList.remove('hidden');
  win._pendingReloadVersion = '3.99.9';
  ctx.closeCenterModal(true);
  assert.strictEqual(reloads, 3, 'closeCenterModal must flush pending reload');

  // Flush on cancelStudentPin10sModal
  els['stu-p2-pin-box'].classList.remove('hidden');
  win._pendingReloadVersion = '3.99.10';
  ctx.cancelStudentPin10sModal();
  assert.strictEqual(reloads, 4, 'cancelStudentPin10sModal must flush pending reload');
});

// ---------------------------------------------------------------------------
// 6. ensureClassInStudentProfile_ activeSessionId Preservation
// ---------------------------------------------------------------------------
console.log('--- 6. ensureClassInStudentProfile_ activeSessionId Preservation ---');

check('6.1: ensureClassInStudentProfile_ preserves existing activeSessionId when sessionMeta.activeSessionId is empty', () => {
  const { ctx } = buildScheduleContext();
  const profile = {
    studentId: '22000123',
    enrolledClasses: [
      {
        classId: 'CS202',
        className: 'Algorithms',
        sessionOpenNow: true,
        activeRound: 2,
        activeSessionId: 'SES_LIVE_888',
        activeQrMode: 'PIN_10S'
      }
    ]
  };
  let savedProfile = null;
  vm.runInContext([
    'var studentHasManuallySelectedClass = false;',
    'var _testProfiles = {};',
    'var _savedHook = function() {};',
    'function getStudentProfiles() { return _testProfiles; }',
    'function saveStudentProfile(instId, p) { _testProfiles[instId] = p; _savedHook(p); }',
    'function onStudentInstChange() {}',
    'function updateStudentClassSelectionUI() {}',
    extractFn(studentJs, 'ensureClassInStudentProfile_')
  ].join('\n'), ctx);
  ctx._testProfiles = { INST_1: profile };
  ctx._savedHook = p => { savedProfile = JSON.parse(JSON.stringify(p)); };

  // Simulate PIN_WRONG / PIN_EXPIRED / PIN_LOCKED where sessionMeta.activeSessionId is ''
  const entryAfterWrongPin = ctx.ensureClassInStudentProfile_('INST_1', 'CS202', 'Algorithms', {
    sessionOpenNow: true,
    activeRound: 2,
    activeSessionId: '',
    activeQrMode: 'PIN_10S'
  });
  assert.strictEqual(entryAfterWrongPin.activeSessionId, 'SES_LIVE_888', 'Empty sessionMeta.activeSessionId must NOT wipe activeSessionId');
  assert.strictEqual(savedProfile, null, 'No redundant save when nothing changed');

  // Verify non-empty new activeSessionId updates properly
  const entryNewSes = ctx.ensureClassInStudentProfile_('INST_1', 'CS202', 'Algorithms', {
    sessionOpenNow: true,
    activeRound: 2,
    activeSessionId: 'SES_LIVE_999',
    activeQrMode: 'PIN_10S'
  });
  assert.strictEqual(entryNewSes.activeSessionId, 'SES_LIVE_999');
  assert.ok(savedProfile !== null, 'Profile should save when activeSessionId changes to non-empty value');
});

// ---------------------------------------------------------------------------
// 7. Version Sync Across Backend, Frontend & Changelog (3.15.0)
// ---------------------------------------------------------------------------
console.log('--- 7. Version Sync (3.15.0) ---');

check('7.1: Exactly one versioned code<X.Y.Z>.text and full version alignment across all artifacts', () => {
  const curVer = (scheduleJs.match(/const\s+CLIENT_APP_VERSION\s*=\s*'([\d.]+)'/) || [])[1] || '3.15.1';
  const escVer = curVer.replace(/\./g, '\\.');
  const codeFiles = fs.readdirSync(ROOT).filter(f => /^code\d+\.\d+\.\d+\.text$/.test(f));
  assert.deepStrictEqual(codeFiles, [`code${curVer}.text`], `Expected only code${curVer}.text, got ` + JSON.stringify(codeFiles));
  const codeSrc = fs.readFileSync(path.join(ROOT, `code${curVer}.text`), 'utf8');
  assert.ok(new RegExp(`const\\s+SYSTEM_VERSION\\s*=\\s*'${escVer}'`).test(codeSrc), `SYSTEM_VERSION must be ${curVer}`);

  assert.ok(syncTxt.includes(`(v${curVer})`), `sync.txt header must specify (v${curVer})`);
  assert.ok(syncTxt.includes(`code${curVer}.text`), `sync.txt must reference code${curVer}.text`);

  const cssVerMatches = indexHtml.match(new RegExp(`\\?v=${escVer}`, 'g')) || [];
  assert.strictEqual(cssVerMatches.length, 5, `index.html must have 5 ?v=${curVer} cache-busters`);
  const allVerQ = indexHtml.match(/\?v=([\d.]+)/g) || [];
  assert.ok(allVerQ.every(q => q === `?v=${curVer}`), 'Every ?v= query string in index.html must match ' + curVer + ', got ' + JSON.stringify(allVerQ));

  assert.ok(new RegExp(`const\\s+CLIENT_APP_VERSION\\s*=\\s*'${escVer}'`).test(scheduleJs), `CLIENT_APP_VERSION must be ${curVer}`);
  assert.ok(scheduleJs.includes(`(v${curVer})`), `js/schedule-config.js header must be v${curVer}`);
  assert.ok(studentJs.includes(`v${curVer}`), `js/student.js header must be v${curVer}`);
  assert.ok(teacherJs.includes(`v${curVer}`), `js/teacher.js must reference v${curVer}`);

  assert.ok(changelogMd.includes(`v${curVer}`), `changelog.md must document v${curVer}`);
  assert.ok(changelogMd.includes(`?v=${curVer}`), `changelog.md Quick Comparison must reference ?v=${curVer}`);
});

check('7.2: Sticky Group Maker & Random Spot Check only shuffle on explicit Shuffle click and persist across modal/tab reopens', () => {
  const sharedLocal = {};
  function makeTeacherVm() {
    const els = {};
    const mkEl = id => ({
      id,
      innerHTML: '',
      textContent: '',
      disabled: false,
      className: '',
      classList: {
        _s: new Set(id === 'app-modal' ? ['hidden'] : []),
        add(...cs) { cs.forEach(c => this._s.add(c)); },
        remove(...cs) { cs.forEach(c => this._s.delete(c)); },
        toggle(c, f) { if (f === undefined) f = !this._s.has(c); if (f) this._s.add(c); else this._s.delete(c); },
        contains(c) { return this._s.has(c); }
      },
      focus() {},
      addEventListener() {}
    });
    ['app-modal', 'app-modal-card', 'app-modal-title', 'app-modal-body', 'app-modal-cancel', 'app-modal-extra', 'app-modal-confirm', 'sel-tea-class'].forEach(id => { els[id] = mkEl(id); });
    const win = {
      location: { search: '' },
      navigator: { userAgent: 'Mozilla/5.0' },
      localStorage: {
        getItem: k => (k in sharedLocal ? sharedLocal[k] : null),
        setItem: (k, v) => { sharedLocal[k] = String(v); },
        removeItem: k => { delete sharedLocal[k]; }
      },
      sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
      document: {
        hidden: false,
        activeElement: null,
        getElementById: id => els[id] || mkEl(id),
        addEventListener: () => {}
      },
      addEventListener: () => {},
      setTimeout, clearTimeout, setInterval: () => 0, clearInterval: () => {},
      Math, Number, String, Boolean, Array, Object, JSON, Date, Set, Map, RegExp, Intl
    };
    win.window = win;
    const ctx = vm.createContext(win);
    vm.runInContext(rulesJs, ctx);
    vm.runInContext(scheduleJs, ctx);
    vm.runInContext(teacherJs, ctx);
    vm.runInContext(`
      selectedTeacherClassId = 'IT101_G1';
      teacherState = {
        selectedClassId: 'IT101_G1',
        round2OpenedToday: false,
        roster: [
          { studentId: '001', fullName: 'Nguyen Van An', status: 'P', time: '07:05:00' },
          { studentId: '002', fullName: 'Tran Thi Binh', status: 'P', time: '07:06:00' },
          { studentId: '003', fullName: 'Le Quoc Cuong', status: 'P', time: '07:07:00' },
          { studentId: '004', fullName: 'Pham Minh Dung', status: 'L', time: '07:12:00' }
        ]
      };
    `, ctx);
    return { ctx, els };
  }

  // Tab 1: Open Group Maker -> must NOT split yet; uses "Chia nhóm" / "Chia lại" wording
  const t1 = makeTeacherVm();
  t1.ctx.openGroupMakerModal();
  assert.strictEqual(t1.els['app-modal-confirm'].classList.contains('hidden'), true, 'Send button hidden before first split');
  assert.strictEqual(t1.els['app-modal-extra'].textContent, 'Chia nhóm');
  assert.ok(!t1.els['app-modal-body'].innerHTML.includes('group-box'), 'No groups generated before clicking Chia nhóm');

  // Click Chia nhóm (#app-modal-extra) -> generates groups & switches button label to Chia lại
  t1.els['app-modal-extra'].onclick();
  assert.strictEqual(t1.els['app-modal-confirm'].classList.contains('hidden'), false, 'Send button visible after split');
  assert.strictEqual(t1.els['app-modal-extra'].textContent, 'Chia lại');
  const firstGroupsSnap = t1.els['app-modal-body'].innerHTML;
  assert.ok(firstGroupsSnap.includes('group-box'), 'Groups rendered after Chia nhóm');

  // Close & reopen Group Maker (and change group size button without clicking Chia lại) -> exact same group members preserved
  t1.ctx.closeAppModal(true);
  t1.ctx.openGroupMakerModal();
  assert.strictEqual(t1.els['app-modal-body'].innerHTML, firstGroupsSnap, 'Reopening Group Maker must NOT resplit');
  t1.ctx.changeGroupMakerSize(2);
  assert.ok(t1.els['app-modal-body'].innerHTML.includes('nhấn Chia lại'), 'Pending size note uses Chia lại wording without resplitting');

  // Open Random Spot Check -> immediately draws 1/4 without asking confirmation; Reset sits in #app-modal-extra & Next sits in #app-modal-confirm
  t1.ctx.closeAppModal(true);
  t1.ctx.triggerRandomSpotCheck();
  assert.strictEqual(t1.els['app-modal-confirm'].classList.contains('hidden'), false, 'Draws student immediately on 1st open');
  assert.strictEqual(t1.els['app-modal-extra'].textContent, 'Reset', 'Reset placed in bottom navigation bar (#app-modal-extra)');
  assert.strictEqual(t1.els['app-modal-confirm'].textContent, 'Gọi tiếp', 'Gọi tiếp placed in primary right slot (#app-modal-confirm)');
  const firstSpotSnap = t1.els['app-modal-body'].innerHTML;
  assert.ok(firstSpotSnap.includes('1 / 4'), 'Starts at 1 / 4');
  assert.ok(firstSpotSnap.includes('revokeCurrentSpotStudent()'), 'Secondary Revoke action inside spot-call-card');
  assert.ok(!firstSpotSnap.includes('Nhóm'), 'Does not couple Spot Check to group number');

  // Advance to 2 / 4 via Gọi tiếp (#app-modal-confirm)
  t1.els['app-modal-confirm'].onclick();
  const secondSpotSnap = t1.els['app-modal-body'].innerHTML;
  assert.ok(secondSpotSnap.includes('2 / 4'), 'Advances to 2 / 4 on Gọi tiếp');
  assert.notStrictEqual(secondSpotSnap, firstSpotSnap);

  // Simulate closing modal & reopening in a brand-new tab (t2 sharing localStorage): stays on 2 / 4 without advancing!
  const t2 = makeTeacherVm();
  t2.ctx.triggerRandomSpotCheck();
  assert.strictEqual(t2.els['app-modal-body'].innerHTML, secondSpotSnap, 'Reopening Spot Check in new tab stays on 2 / 4');

  // Clicking Reset (#app-modal-extra) starts fresh from 1 / 4 with a newly shuffled queue
  t2.els['app-modal-extra'].onclick();
  assert.ok(t2.els['app-modal-body'].innerHTML.includes('1 / 4'), 'Reset button resets counter back to 1 / 4');

  // Verify boundary whitespace preservation on all 10 I18N prefix/suffix keys (in both VI and EN)
  assert.strictEqual(t2.ctx.t('tea_rules_summary_prefix') + t2.ctx.t('tea_rules_custom'), 'Quy chế chuyên cần: Tùy chỉnh');
  vm.runInContext("currentLang = 'en'", t2.ctx);
  assert.strictEqual(t2.ctx.t('tea_rules_summary_prefix') + t2.ctx.t('tea_rules_custom'), 'Attendance policy: Custom');
  assert.strictEqual('IT101' + t2.ctx.t('stu_opt_session_open_tag'), 'IT101 [SESSION OPEN]');
  assert.strictEqual('IT101' + t2.ctx.t('tea_opt_open_tag'), 'IT101 [OPEN]');
  assert.ok(t2.ctx.t('tea_unlock_suspect_line').startsWith('\n'));

  // Verify zero inline style="..." attributes remain in index.html, js/student.js, and js/teacher.js
  assert.strictEqual((indexHtml.match(/\sstyle="/g) || []).length, 0, 'Zero inline style attributes in index.html');
  assert.strictEqual((studentJs.match(/\sstyle="/g) || []).length, 0, 'Zero inline style attributes in js/student.js');
  assert.strictEqual((teacherJs.match(/\sstyle="/g) || []).length, 0, 'Zero inline style attributes in js/teacher.js');
});

check('7.3: Language preference persists across localStorage/Cookie/storage-sync, disables browser auto-translate & preserves live GPS readout', () => {
  assert.ok(indexHtml.includes('<html lang="vi" translate="no">'), 'html element must set translate="no"');
  assert.ok(indexHtml.includes('<meta name="google" content="notranslate"'), 'head must include google notranslate meta');

  // Toggle VI -> EN writes both localStorage and Cookie
  const listeners = {};
  const gpsEl = makeFakeElement('gps-readout', false);
  gpsEl.getAttribute = attr => (attr === 'data-i18n' ? 'stu_gps_readout_idle' : '');
  const langBtn = makeFakeElement('btn-lang', false);
  const { ctx, win, doc, ls } = buildScheduleContext({
    domMap: { 'gps-readout': gpsEl, 'btn-lang': langBtn }
  });
  win.addEventListener = (ev, fn) => { listeners[ev] = fn; };
  doc.querySelectorAll = sel => (sel === '[data-i18n]' ? [gpsEl] : []);
  win._stuGpsReadoutState = { key: 'stu_gps_ready_readout', params: { acc: 15 } };

  ctx.toggleLanguage();
  assert.strictEqual(ls.getItem('cc_lang'), 'en', 'toggleLanguage must write cc_lang=en to localStorage');
  assert.ok(doc.cookie.includes('cc_lang=en'), 'toggleLanguage must mirror cc_lang=en to Cookie');
  assert.strictEqual(doc.documentElement.lang, 'en', 'html lang must switch to en');
  assert.ok(gpsEl.textContent.includes('15m'), 'applyLanguage must preserve and re-translate live GPS readout instead of resetting to idle');

  // Simulate iOS Safari 7-day localStorage wipe while Cookie survives -> fresh page load restores EN from Cookie
  const { ctx: ctxCookie, ls: lsCookie } = buildScheduleContext({ localInit: {} });
  ctxCookie.document.cookie = 'cc_lang=en';
  assert.strictEqual(ctxCookie.readPersistedUiLang_(), 'en', 'readPersistedUiLang_ must recover en from Cookie when localStorage is empty');
  assert.strictEqual(lsCookie.getItem('cc_lang'), 'en', 'Recovered Cookie language must heal localStorage');

  // Cross-tab storage event syncs language from VI -> EN
  const storageHandlers = [];
  const winSync = {
    location: { search: '', href: 'http://127.0.0.1/', reload: () => {} },
    addEventListener: (ev, fn) => { if (ev === 'storage') storageHandlers.push(fn); },
    getComputedStyle: () => ({ display: 'block', visibility: 'visible' })
  };
  const docSync = {
    cookie: '', hidden: false, activeElement: null, documentElement: { lang: 'vi' }, title: '',
    getElementById: id => (id === 'btn-lang' ? makeFakeElement('btn-lang', false) : null),
    querySelectorAll: () => [], addEventListener: () => {}
  };
  const lsSync = makeMockStorage({});
  const ctxSync = vm.createContext({
    window: winSync, document: docSync, localStorage: lsSync, sessionStorage: makeMockStorage({}),
    navigator: { userAgent: 'Mozilla/5.0' }, URLSearchParams, Intl, Math, Date, Set, Array, Object, JSON,
    Number, String, Boolean, RegExp, Promise, setTimeout, clearTimeout, setInterval: () => 1, clearInterval: () => {}
  });
  winSync.window = winSync;
  vm.runInContext(scheduleJs, ctxSync);
  assert.strictEqual(ctxSync.getUiLang_(), 'vi');
  storageHandlers.forEach(fn => fn({ key: 'cc_lang', newValue: 'en' }));
  assert.strictEqual(ctxSync.getUiLang_(), 'en', 'storage event must sync cc_lang=en across open tabs');
  assert.strictEqual(docSync.documentElement.lang, 'en');
});

console.log(`\nSummary: ${passed} passed, ${failed} failed.`);
process.exit(failed > 0 ? 1 : 0);
