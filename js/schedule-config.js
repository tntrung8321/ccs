/**
 * ============================================================================
 * 0. MASTER SHEET CONNECTION SETTINGS & SCHEDULE ENGINE (v3.16.4)
 * ============================================================================
 */
const CLIENT_APP_VERSION = '3.16.4';
const DEFAULT_LECTURER_API = 'https://script.google.com/macros/s/AKfycbyzXVAiaDpcvV4e8upgie6-yM_p7GOgjF5RhP3wmii6Hnx4s5xQZaPweZiPtbBYpO8q/exec';
const LEGACY_LECTURER_APIS = [
  'https://script.google.com/macros/s/AKfycbzZjnmd3XzGpdccZLPKzxRy84V9KTE8rdI3Y7oSFbZTfv_Fo9sfGbMDHmoG7_4itfmX/exec',
  'https://script.google.com/macros/s/AKfycbyoCPCVBPRuFgm82lwl090wLHgj-UPfj_GTH8EgOjaM_zQZ8OY22V19f1S1FS7KT-oH/exec',
  'https://script.google.com/macros/s/AKfycbxc9TUVcoQ9BFtcXl9_lSvI5c1AntDOn56DwpsDtDiK9p5P8blbutJmgLq_mHEJGWT2/exec',
  'https://script.google.com/macros/s/AKfycbwbpZhoQtQJjPhvmsVg8vNxhPL4v2bcXDWUewxSIlMgf8iGq75lr6vzZZwVMiQ-YaS7/exec',
  'https://script.google.com/macros/s/AKfycbzuSyHCUnHiMsLr6r-VEfPK8ghEHiWO0109azkoo1VstAMhfoBQ9v1agRj3gsHNXIw/exec',
  'https://script.google.com/macros/s/AKfycbz01o_3_O5PxuDq9V8uQ0cJy1ahCgEcM_QSlgNHLvkD8awXq0QCnf3HmoSRQl4PxBQM/exec',
  'https://script.google.com/macros/s/AKfycbzLMWcHD7SZbgN4r0vMO2fC1_9okxL7peI3ZnbBt3YIP_4xPDxqkVjN0TIHJuiPwZEQ/exec',
  'https://script.google.com/macros/s/AKfycbzZP20_1lPpHyQl-bxl9-yVmT01pk_4B8U0mojao1agPnOjLHaK3UipsTmv3AKQvpe3/exec',
  'https://script.google.com/macros/s/AKfycbzST3i7sFqJhmiufFGJAYaEvXSbo9XbqyXI4Ihnpmc/exec'
];
const DEFAULT_LECTURER_NAME = 'Tran Nguyen Trung';
const DEFAULT_INST_ID = 'INST_KfweyxZcv4';

const REMOVED_SAMPLE_CLASSES = ['ENG101_G1'];

function normalizeAttendanceStatusCode(val) {
  const s = String(val === undefined || val === null ? '' : val).trim().toUpperCase();
  if (s === 'P' || s === 'PRESENT' || s === 'CÓ MẶT' || s === 'CO MAT') return 'P';
  if (s === 'L' || s === 'LATE' || s === 'TRỄ' || s === 'TRE' || s === 'ĐI TRỄ' || s === 'DI TRE') return 'L';
  if (s === 'E' || s === 'EXCUSED' || s === 'CÓ PHÉP' || s === 'CO PHEP') return 'E';
  return '-';
}

function mergeAttendance(p1, p2, p2Opened) {
  const s1 = normalizeAttendanceStatusCode(p1);
  if (p2Opened === undefined) {
    const rawP2 = String(p2 === undefined || p2 === null ? '' : p2).trim();
    if (rawP2 === '') return s1;
  } else if (!p2Opened) {
    return s1;
  }
  if (s1 === 'E') return 'E';
  const s2Raw = normalizeAttendanceStatusCode(p2);
  if (s2Raw === 'E') return 'E';
  const s2Present = (s2Raw === 'P' || s2Raw === 'L');
  if (!s2Present) return '-';
  if (s1 === 'P') return 'P';
  return 'L';
}

function computePin4FromSeed(seed, bucket10s) {
  const str = String(seed || '') + ':' + String(bucket10s);
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5 ^ 0x9e3779b9;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= (c + i);
    h2 = Math.imul(h2, 0x01000193);
  }
  const combined = ((h1 >>> 0) ^ (h2 >>> 11)) >>> 0;
  const pinNum = combined % 10000;
  return ('0000' + pinNum).slice(-4);
}

function getStudentEffectiveFinalStatus(st, round2Opened) {
  if (!st) return '-';
  const p1 = st.p1Status !== undefined ? st.p1Status : st.status;
  const p2 = st.p2Status !== undefined ? st.p2Status : '';
  if (round2Opened) {
    return mergeAttendance(p1, p2, true);
  }
  return normalizeAttendanceStatusCode(p1);
}

function getFinalPresentStudentsPool(rosterList, round2Opened) {
  const list = Array.isArray(rosterList) ? rosterList : [];
  return list.filter(st => {
    if (!st || !st.studentId) return false;
    const finalSt = getStudentEffectiveFinalStatus(st, Boolean(round2Opened));
    return finalSt === 'P' || finalSt === 'L';
  });
}

/**
 * Early recognition buffer: allows auto-selecting a class 15 minutes before its start time.
 */
const SCHEDULE_EARLY_BUFFER_MINS = 15;

/**
 * Standard University Period Time Slots:
 *  - Tiết 123 (1-3):   06:30 - 09:00
 *  - Tiết 456 (4-6):   09:00 - 11:30
 *  - Tiết 789 (7-9):   12:30 - 15:00
 *  - Tiết 10-12:       15:00 - 17:30
 *  - Tiết 13-15:       17:30 - 20:00
 *  - Tiết 16-18:       20:00 - 22:30
 * Formula: Each period is 50 mins (3 periods = 150 mins = 2h30m).
 * Morning starts at 06:30 (390m); Afternoon/Evening starts at 12:30 (750m).
 */
const PERIOD_SLOTS_MAP = {
  '123':    { startPeriod: 1,  endPeriod: 3,  startTime: '06:30', endTime: '09:00', label: 'Tiết 1-3 (06:30 - 09:00)' },
  '1-3':    { startPeriod: 1,  endPeriod: 3,  startTime: '06:30', endTime: '09:00', label: 'Tiết 1-3 (06:30 - 09:00)' },
  '456':    { startPeriod: 4,  endPeriod: 6,  startTime: '09:00', endTime: '11:30', label: 'Tiết 4-6 (09:00 - 11:30)' },
  '4-6':    { startPeriod: 4,  endPeriod: 6,  startTime: '09:00', endTime: '11:30', label: 'Tiết 4-6 (09:00 - 11:30)' },
  '789':    { startPeriod: 7,  endPeriod: 9,  startTime: '12:30', endTime: '15:00', label: 'Tiết 7-9 (12:30 - 15:00)' },
  '7-9':    { startPeriod: 7,  endPeriod: 9,  startTime: '12:30', endTime: '15:00', label: 'Tiết 7-9 (12:30 - 15:00)' },
  '101112': { startPeriod: 10, endPeriod: 12, startTime: '15:00', endTime: '17:30', label: 'Tiết 10-12 (15:00 - 17:30)' },
  '10-12':  { startPeriod: 10, endPeriod: 12, startTime: '15:00', endTime: '17:30', label: 'Tiết 10-12 (15:00 - 17:30)' },
  '131415': { startPeriod: 13, endPeriod: 15, startTime: '17:30', endTime: '20:00', label: 'Tiết 13-15 (17:30 - 20:00)' },
  '13-15':  { startPeriod: 13, endPeriod: 15, startTime: '17:30', endTime: '20:00', label: 'Tiết 13-15 (17:30 - 20:00)' },
  '161718': { startPeriod: 16, endPeriod: 18, startTime: '20:00', endTime: '22:30', label: 'Tiết 16-18 (20:00 - 22:30)' },
  '16-18':  { startPeriod: 16, endPeriod: 18, startTime: '20:00', endTime: '22:30', label: 'Tiết 16-18 (20:00 - 22:30)' }
};

/**
 * Fallback / Local Class Schedule Configuration (`CLASS_SCHEDULE`).
 * Populated dynamically from Backend via `cc_cached_schedules` in `localStorage`.
 */
const CLASS_SCHEDULE = [];
const CACHED_SCHEDULES_KEY = 'cc_cached_schedules';

function loadCachedSchedules_() {
  try {
    if (typeof safeGetLocal !== 'function') return null;
    const raw = safeGetLocal(CACHED_SCHEDULES_KEY, '');
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return (parsed && typeof parsed === 'object') ? parsed : null;
  } catch (e) {
    return null;
  }
}

function saveCachedSchedules_() {
  try {
    if (typeof safeSetLocal !== 'function' || !window.liveServerSchedule) return;
    const todayKey = typeof getTodayDateKey === 'function'
      ? getTodayDateKey()
      : formatLocalDateKey_(new Date());
    const payload = {
      updatedAt: Number(window.liveServerSchedule.updatedAt || Date.now()),
      todayKey: todayKey,
      calendarEvents: Array.isArray(window.liveServerSchedule.calendarEvents)
        ? window.liveServerSchedule.calendarEvents
        : [],
      classSchedules: (window.liveServerSchedule.classSchedules && typeof window.liveServerSchedule.classSchedules === 'object')
        ? window.liveServerSchedule.classSchedules
        : {}
    };
    safeSetLocal(CACHED_SCHEDULES_KEY, JSON.stringify(payload));
  } catch (e) {}
}

function getEffectiveScheduleEntries_() {
  const entries = [];
  const seen = new Set();
  if (Array.isArray(CLASS_SCHEDULE)) {
    CLASS_SCHEDULE.forEach(e => {
      if (e && e.classId) {
        seen.add(String(e.classId));
        entries.push(e);
      }
    });
  }
  const cached = loadCachedSchedules_();
  const cachedMap = (cached && cached.classSchedules && typeof cached.classSchedules === 'object')
    ? cached.classSchedules
    : {};
  const liveMap = (window.liveServerSchedule && window.liveServerSchedule.classSchedules && typeof window.liveServerSchedule.classSchedules === 'object')
    ? window.liveServerSchedule.classSchedules
    : {};
  const mergedMap = Object.assign({}, cachedMap, liveMap);
  Object.keys(mergedMap).forEach(cid => {
    if (seen.has(cid)) return;
    const meta = mergedMap[cid];
    if (!meta || typeof meta !== 'object') return;
    const hasDays = (Array.isArray(meta.daysOfWeek) && meta.daysOfWeek.length > 0) || typeof meta.dayOfWeek === 'number';
    const hasTime = Boolean(meta.periods || (meta.startTime && meta.endTime));
    if (hasDays && hasTime) {
      entries.push(Object.assign({ classId: cid }, meta));
    }
  });
  return entries;
}

// Stores live schedule metadata fetched from Backend (Google Calendar + Sheet Period Info) + cc_cached_schedules
window.liveServerSchedule = (function initLiveServerSchedule_() {
  let cached = null;
  try {
    const raw = (typeof localStorage !== 'undefined' && localStorage) ? localStorage.getItem(CACHED_SCHEDULES_KEY) : '';
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') cached = parsed;
    }
  } catch (e) {}
  const d = new Date();
  const todayLocal = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const canReuseCal = Boolean(cached && cached.todayKey === todayLocal && Array.isArray(cached.calendarEvents));
  return {
    updatedAt: cached && Number(cached.updatedAt) ? Number(cached.updatedAt) : 0,
    calendarEvents: canReuseCal ? cached.calendarEvents : [],
    classSchedules: (cached && cached.classSchedules && typeof cached.classSchedules === 'object')
      ? Object.assign({}, cached.classSchedules)
      : {}
  };
})();

function getClassCourseSessionDates(classId, scheduleInfo) {
  const cid = String(classId || '').trim();
  const cached = loadCachedSchedules_();
  const meta =
    scheduleInfo ||
    (window.liveServerSchedule && window.liveServerSchedule.classSchedules && window.liveServerSchedule.classSchedules[cid]) ||
    (cached && cached.classSchedules && cached.classSchedules[cid]) ||
    null;

  const localEntry = CLASS_SCHEDULE.find(e => e.classId === cid || (e.aliases || []).includes(cid));
  let rawDates = (meta && Array.isArray(meta.sessionDates) && meta.sessionDates.length > 0)
    ? meta.sessionDates
    : (localEntry && Array.isArray(localEntry.sessionDates) ? localEntry.sessionDates : []);

  if (!rawDates || rawDates.length === 0) return [];

  const out = [];
  let runningYear = 2026;
  let prevMonth = null;

  rawDates.forEach((raw, idx) => {
    const s = String(raw || '').trim();
    if (!s) return;
    let y = null, m = null, d = null;
    const mIso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    if (mIso) {
      y = parseInt(mIso[1], 10);
      m = parseInt(mIso[2], 10);
      d = parseInt(mIso[3], 10);
      runningYear = y;
      prevMonth = m;
    } else {
      const mDm = s.match(/^(\d{1,2})[\/\-](\d{1,2})(?:[\/\-](\d{2,4}))?$/);
      if (mDm) {
        d = parseInt(mDm[1], 10);
        m = parseInt(mDm[2], 10);
        if (mDm[3]) {
          y = parseInt(mDm[3], 10);
          if (y < 100) y += 2000;
          runningYear = y;
        } else {
          if (prevMonth !== null && m < prevMonth && (prevMonth - m) >= 6) {
            runningYear++;
          }
          y = runningYear;
        }
        prevMonth = m;
      }
    }
    if (y && m && d) {
      const dd = String(d).padStart(2, '0');
      const mm = String(m).padStart(2, '0');
      out.push({
        sessionNumber: idx + 1,
        dayKey: `${y}-${mm}-${dd}`,
        displayDate: `${dd}/${mm}/${y}`,
        shortDate: `${dd}/${mm}`
      });
    }
  });

  return out;
}

function minsToHhMm(totalMins) {
  const clamped = Math.max(0, Math.min(1439, Math.round(totalMins)));
  const h = String(Math.floor(clamped / 60)).padStart(2, '0');
  const m = String(clamped % 60).padStart(2, '0');
  return `${h}:${m}`;
}

function parseHhMmToMins(hhmm) {
  if (!hhmm) return null;
  const m = String(hhmm).trim().match(/^(\d{1,2})[:h](\d{2})$/i);
  if (!m) return null;
  return parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
}

/**
 * Calculates exact [startTime, endTime] from any startPeriod..endPeriod:
 *  - Morning (period 1..6): base 06:30 (390 mins), +50 mins per period
 *  - Afternoon/Evening (period >= 7): base 12:30 (750 mins), +50 mins per period
 */
function getTimeWindowFromPeriodNumbers(startPeriod, endPeriod) {
  const s = Number(startPeriod);
  const e = Number(endPeriod || startPeriod);
  if (isNaN(s) || s < 1 || e < s || e > 20) return null;

  const startMins = s <= 6 ? 390 + (s - 1) * 50 : 750 + (s - 7) * 50;
  const endMins = e <= 6 ? 390 + e * 50 : 750 + (e - 6) * 50;
  const startTime = minsToHhMm(startMins);
  const endTime = minsToHhMm(endMins);

  return {
    startPeriod: s,
    endPeriod: e,
    startTime,
    endTime,
    startMins,
    endMins,
    label: typeof t === 'function'
      ? t('sched_periods_window', { start: s, end: e, startTime, endTime })
      : `Tiết ${s}-${e} (${startTime} - ${endTime})`
  };
}

/**
 * Parses period notation from a code or text string:
 * Supports "123", "456", "789", "101112", "131415", "1-3", "Tiết 7-9", "Tiết 123", "Ca 1".."Ca 5".
 */
function parsePeriodSlotFromText(rawText) {
  if (!rawText) return null;
  const clean = String(rawText).trim();
  if (PERIOD_SLOTS_MAP[clean]) {
    const slot = PERIOD_SLOTS_MAP[clean];
    return getTimeWindowFromPeriodNumbers(slot.startPeriod, slot.endPeriod);
  }

  // Match contiguous digit groups like "123", "456", "789", "101112", "131415"
  const compactMatch = clean.match(/(?:ti[eế]t|t|ca|periods?)?\s*\b(123|456|789|101112|131415|161718)\b/i);
  if (compactMatch && PERIOD_SLOTS_MAP[compactMatch[1]]) {
    const slot = PERIOD_SLOTS_MAP[compactMatch[1]];
    return getTimeWindowFromPeriodNumbers(slot.startPeriod, slot.endPeriod);
  }

  // Match range like "Tiết 1-3", "Tiết 7 - 9", "T10-12", "13-15"
  const rangeMatch = clean.match(/(?:ti[eế]t|t|periods?)?\s*\b(\d{1,2})\s*[-–→to]\s*(\d{1,2})\b/i);
  if (rangeMatch) {
    const sp = parseInt(rangeMatch[1], 10);
    const ep = parseInt(rangeMatch[2], 10);
    if (sp >= 1 && ep >= sp && ep <= 18 && (ep - sp) <= 6) {
      return getTimeWindowFromPeriodNumbers(sp, ep);
    }
  }

  // Match "Ca 1" .. "Ca 5"
  const shiftMatch = clean.match(/\bca\s*([1-6])\b/i);
  if (shiftMatch) {
    const ca = parseInt(shiftMatch[1], 10);
    const sp = (ca - 1) * 3 + 1;
    return getTimeWindowFromPeriodNumbers(sp, sp + 2);
  }

  return null;
}

/**
 * Parses all days of week (0 = Sunday .. 6 = Saturday) from Vietnamese or English text.
 * Supports multi-day patterns such as "T2&6", "T2&T6", "T3&T5", "Thứ 2 & 6", "T2,4,6", "T2-T6".
 */
function parseDaysOfWeekFromText(rawText) {
  if (!rawText) return [];
  const s = String(rawText);
  const days = [];
  const addDay = d => {
    if (typeof d === 'number' && d >= 0 && d <= 6 && !days.includes(d)) {
      days.push(d);
    }
  };

  const thuRegex = /(?:^|[\s,;|(\[/])(?:th[uứ]\s*|t)([2-7](?:\s*(?:[&,+]\s*(?:th[uứ]\s*|t)?|[-–]\s*(?:th[uứ]\s*|t))[2-7])*)\b(?!\s*[-–→to]\s*\d)/ig;
  let m;
  while ((m = thuRegex.exec(s)) !== null) {
    const digits = m[1].match(/[2-7]/g) || [];
    digits.forEach(d => addDay(parseInt(d, 10) - 1)); // Thứ 2 -> 1, Thứ 7 -> 6
  }

  if (/\b(ch[uủ]\s*nh[aậ]t|cn|sunday|sun)\b/i.test(s)) addDay(0);
  if (/\b(monday|mon)\b/i.test(s)) addDay(1);
  if (/\b(tuesday|tue)\b/i.test(s)) addDay(2);
  if (/\b(wednesday|wed)\b/i.test(s)) addDay(3);
  if (/\b(thursday|thu)\b/i.test(s)) addDay(4);
  if (/\b(friday|fri)\b/i.test(s)) addDay(5);
  if (/\b(saturday|sat)\b/i.test(s)) addDay(6);

  return days;
}

function normalizeClassCodeKey(str) {
  return String(str || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function doesClassMatchIdentifier(classObj, targetIdOrAlias) {
  if (!classObj || !targetIdOrAlias) return false;
  const cidNorm = normalizeClassCodeKey(classObj.classId);
  const cnameNorm = normalizeClassCodeKey(classObj.className);
  const targetNorm = normalizeClassCodeKey(targetIdOrAlias);
  if (!targetNorm) return false;
  if (cidNorm === targetNorm || cnameNorm === targetNorm) return true;
  if (cidNorm.endsWith(targetNorm) || targetNorm.endsWith(cidNorm)) return true;
  if (cnameNorm.includes(targetNorm)) return true;
  return false;
}

/**
 * Updates live schedule information returned by Backend (Google Calendar + Sheet metadata).
 */
function ingestServerScheduleData(res) {
  if (!res) return;
  const srvClock = Number(res.serverNowMs || res.serverTimeMs || 0);
  if (Number.isFinite(srvClock) && srvClock > 0) {
    ccsServerClockOffsetMs = srvClock - Date.now();
    if (typeof window !== 'undefined' && window) window.ccsServerClockOffsetMs = ccsServerClockOffsetMs;
  }
  if (typeof res.todayKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(res.todayKey)) {
    const lp = formatLocalDateKey_(new Date()).split('-').map(Number);
    const sp = res.todayKey.split('-').map(Number);
    window.serverDayOffsetDays_ = Math.round((Date.UTC(sp[0], sp[1] - 1, sp[2]) - Date.UTC(lp[0], lp[1] - 1, lp[2])) / 86400000);
  }
  if (Array.isArray(res.calendarEvents)) {
    window.liveServerSchedule.calendarEvents = res.calendarEvents;
    window.liveServerSchedule.updatedAt = Date.now();
  }
  if (res.classSchedules && typeof res.classSchedules === 'object') {
    window.liveServerSchedule.classSchedules = Object.assign(
      {},
      window.liveServerSchedule.classSchedules,
      res.classSchedules
    );
  }
  if (Array.isArray(res.classes)) {
    res.classes.forEach(c => {
      if (c && c.classId && c.scheduleInfo) {
        window.liveServerSchedule.classSchedules[c.classId] = c.scheduleInfo;
      }
    });
  }
  if (typeof saveCachedSchedules_ === 'function') {
    saveCachedSchedules_();
  }
}

/**
 * Resolves which class should be auto-selected right now based on:
 *  1. Currently open attendance session (`isOpen`)
 *  2. Google Calendar live events for today (with 15-min early buffer)
 *  3. Period / Day metadata extracted from Attendance Sheet or `Class_Name` (123, 456, 789, 10-12, 13-15)
 *  4. Local `CLASS_SCHEDULE` configuration (with 15-min early buffer)
 * Returns `{ matchedClassId, matchedClass, source, label, isOffHours }`.
 */
function resolveActiveClassBySchedule(availableClasses, now = new Date()) {
  const list = (availableClasses || []).filter(
    c => c && c.classId && !REMOVED_SAMPLE_CLASSES.includes(String(c.classId).trim().toUpperCase())
  );
  if (list.length === 0) {
    return { matchedClassId: '', matchedClass: null, source: 'EMPTY', label: '', isOffHours: true };
  }

  const currentDay = now.getDay(); // 0..6
  const currentMins = now.getHours() * 60 + now.getMinutes();
  const todayDdMm = `${now.getDate()}/${now.getMonth() + 1}`;

  // Priority 0: If exactly 1 class has an actively open attendance session right now, pick it immediately;
  // if >=2 classes are open simultaneously, narrow schedule resolution (Calendar / Sheet / CLASS_SCHEDULE) to openClasses
  const openClasses = list.filter(c => Boolean(c.sessionOpenNow));
  if (openClasses.length === 1) {
    const openClass = openClasses[0];
    return {
      matchedClassId: openClass.classId,
      matchedClass: openClass,
      source: 'OPEN_SESSION',
      label: typeof t === 'function'
        ? t('sched_open_session_label', { classId: openClass.classId })
        : `${openClass.classId} — Đang mở phiên điểm danh`,
      isOffHours: false
    };
  }
  const candidateList = openClasses.length >= 2 ? openClasses : list;

  // Priority 1: Live Google Calendar Events from Backend
  const calEvents = (window.liveServerSchedule && window.liveServerSchedule.calendarEvents) || [];
  for (let i = 0; i < calEvents.length; i++) {
    const ev = calEvents[i];
    const startMins = parseHhMmToMins(ev.startTime);
    const endMins = parseHhMmToMins(ev.endTime);
    if (startMins !== null && endMins !== null) {
      if (currentMins >= (startMins - SCHEDULE_EARLY_BUFFER_MINS) && currentMins <= endMins) {
        const matched = candidateList.find(
          c => doesClassMatchIdentifier(c, ev.classId) || doesClassMatchIdentifier(c, ev.title)
        );
        if (matched) {
          return {
            matchedClassId: matched.classId,
            matchedClass: matched,
            source: 'GOOGLE_CALENDAR',
            label: typeof t === 'function'
              ? t('sched_google_cal_label', { classId: matched.classId, startTime: ev.startTime, endTime: ev.endTime })
              : `Lịch Google Calendar: ${matched.classId} (${ev.startTime} - ${ev.endTime})`,
            isOffHours: false
          };
        }
      }
    }
  }

  // Priority 2: Attendance Sheet Metadata / Class_Name Period & Date Detection (123, 456, 789, 10-12, 13-15)
  const sheetMatches = [];
  for (let i = 0; i < candidateList.length; i++) {
    const cls = candidateList[i];
    const meta =
      cls.scheduleInfo ||
      (window.liveServerSchedule.classSchedules && window.liveServerSchedule.classSchedules[cls.classId]) ||
      null;

    const combinedText = [
      cls.className || '',
      meta && meta.rawText ? meta.rawText : '',
      meta && meta.periods ? String(meta.periods) : ''
    ].join(' ');

    const periodWindow =
      (meta && meta.startPeriod ? getTimeWindowFromPeriodNumbers(meta.startPeriod, meta.endPeriod) : null) ||
      parsePeriodSlotFromText(combinedText);

    if (periodWindow) {
      const parsedDaysSet = new Set();
      if (meta && Array.isArray(meta.daysOfWeek)) {
        meta.daysOfWeek.forEach(d => {
          if (typeof d === 'number') parsedDaysSet.add(d);
        });
      }
      if (meta && typeof meta.dayOfWeek === 'number') {
        parsedDaysSet.add(meta.dayOfWeek);
      }
      parseDaysOfWeekFromText(combinedText).forEach(d => parsedDaysSet.add(d));
      const parsedDays = Array.from(parsedDaysSet);

      const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
      const todayPadDdMm = `${String(now.getDate()).padStart(2, '0')}/${String(now.getMonth() + 1).padStart(2, '0')}`;
      const hasTodayInAttendanceSheet =
        meta &&
        Array.isArray(meta.sessionDates) &&
        (meta.sessionDates.includes(todayDdMm) || meta.sessionDates.includes(todayPadDdMm) || meta.sessionDates.includes(todayIso));

      const dayMatches =
        hasTodayInAttendanceSheet ||
        (parsedDays.length > 0 && parsedDays.includes(currentDay)) ||
        (parsedDays.length === 0 && (!meta || !meta.sessionDates));

      if (
        dayMatches &&
        currentMins >= (periodWindow.startMins - SCHEDULE_EARLY_BUFFER_MINS) &&
        currentMins <= periodWindow.endMins
      ) {
        sheetMatches.push({
          matchedClassId: cls.classId,
          matchedClass: cls,
          source: 'SHEET_PERIODS',
          label: `${cls.classId} — ${periodWindow.label}`,
          isOffHours: false,
          startMins: periodWindow.startMins,
          endMins: periodWindow.endMins,
          isStartingWindow: currentMins >= (periodWindow.startMins - SCHEDULE_EARLY_BUFFER_MINS) && currentMins < periodWindow.startMins,
          isEndingWindow: currentMins >= (periodWindow.endMins - SCHEDULE_EARLY_BUFFER_MINS)
        });
      }
    }
  }

  if (sheetMatches.length > 0) {
    sheetMatches.sort((a, b) => {
      if (a.isEndingWindow !== b.isEndingWindow) return a.isEndingWindow ? 1 : -1;
      if (a.isStartingWindow !== b.isStartingWindow) return a.isStartingWindow ? -1 : 1;
      return b.startMins - a.startMins;
    });
    const best = sheetMatches[0];
    return {
      matchedClassId: best.matchedClassId,
      matchedClass: best.matchedClass,
      source: best.source,
      label: best.label,
      isOffHours: false
    };
  }

  // Priority 3: Local CLASS_SCHEDULE / Cached Schedules (Supports `periods` or startTime/endTime)
  const scheduleEntries = typeof getEffectiveScheduleEntries_ === 'function' ? getEffectiveScheduleEntries_() : CLASS_SCHEDULE;
  const scheduleMatches = [];
  for (let i = 0; i < scheduleEntries.length; i++) {
    const entry = scheduleEntries[i];
    const entryDays = Array.isArray(entry.daysOfWeek)
      ? entry.daysOfWeek
      : (typeof entry.dayOfWeek === 'number' ? [entry.dayOfWeek] : []);
    if (entryDays.length > 0 && !entryDays.includes(currentDay)) continue;

    let startMins = parseHhMmToMins(entry.startTime);
    let endMins = parseHhMmToMins(entry.endTime);
    let slotLabel = `${entry.startTime} - ${entry.endTime}`;

    if (entry.periods) {
      const pWin = parsePeriodSlotFromText(entry.periods);
      if (pWin) {
        startMins = pWin.startMins;
        endMins = pWin.endMins;
        slotLabel = pWin.label;
      }
    }

    if (startMins !== null && endMins !== null) {
      if (currentMins >= (startMins - SCHEDULE_EARLY_BUFFER_MINS) && currentMins <= endMins) {
        const candidates = [entry.classId].concat(entry.aliases || []);
        const matched = candidateList.find(c => candidates.some(alias => doesClassMatchIdentifier(c, alias)));
        if (matched) {
          scheduleMatches.push({
            matchedClassId: matched.classId,
            matchedClass: matched,
            source: 'CLASS_SCHEDULE',
            label: `${matched.classId} — ${slotLabel}`,
            isOffHours: false,
            startMins,
            endMins,
            isStartingWindow: currentMins >= (startMins - SCHEDULE_EARLY_BUFFER_MINS) && currentMins < startMins,
            isEndingWindow: currentMins >= (endMins - SCHEDULE_EARLY_BUFFER_MINS)
          });
        }
      }
    }
  }

  if (scheduleMatches.length > 0) {
    scheduleMatches.sort((a, b) => {
      if (a.isEndingWindow !== b.isEndingWindow) return a.isEndingWindow ? 1 : -1;
      if (a.isStartingWindow !== b.isStartingWindow) return a.isStartingWindow ? -1 : 1;
      return b.startMins - a.startMins;
    });
    const best = scheduleMatches[0];
    return {
      matchedClassId: best.matchedClassId,
      matchedClass: best.matchedClass,
      source: best.source,
      label: best.label,
      isOffHours: false
    };
  }

  if (openClasses.length >= 2) {
    return {
      matchedClassId: '',
      matchedClass: null,
      source: 'MULTIPLE_OPEN',
      label: typeof t === 'function'
        ? t('sched_multiple_open_label', { count: openClasses.length })
        : `Đang có ${openClasses.length} lớp mở điểm danh — Vui lòng chọn lớp thủ công`,
      isOffHours: false
    };
  }

  return {
    matchedClassId: '',
    matchedClass: null,
    source: 'OFF_HOURS',
    label: typeof t === 'function' ? t('sched_off_hours_label') : 'Ngoài giờ lịch — Chọn lớp thủ công',
    isOffHours: true
  };
}

/**
 * ============================================================================
 * 1. BILINGUAL DICTIONARY (VI / EN) — ZERO EMOJI, PROFESSIONAL TECHNICAL UI
 * ============================================================================
 */
const I18N = {
  vi: {
    app_title: "ClassCheck — Hệ Thống Điểm Danh Định Vị",
    nav_student: "Sinh viên",
    nav_teacher: "Giảng viên",
    aria_student_inst: "Giảng viên",
    aria_student_id: "Mã số sinh viên",
    aria_tea_class: "Lớp học phần",
    aria_roster_search: "Tìm sinh viên",
    aria_stu_pin10: "Mã PIN 4 số điểm danh Phiên 2",
    aria_center_coords: "Tọa độ hoặc liên kết Google Maps tâm lớp học",
    stu_course_title: "Thông tin Sinh viên",
    stu_select_lecturer: "Giảng viên:",
    stu_select_class: "Lớp học phần:",
    stu_unselected_class_opt: "-- Chưa chọn lớp - Ngoài khung giờ --",
    stu_no_course_desc: "Nhập mã số sinh viên để liên kết lớp học (chỉ cần thực hiện 1 lần đầu học kỳ).",
    stu_id_label: "Mã số sinh viên:",
    stu_id_placeholder: "Nhập mã số sinh viên...",
    stu_register_btn: "Lưu và Liên kết thiết bị",
    stu_checkin_title: "Điểm danh Lớp học",
    stu_att_summary_title: "Bấm để xem chi tiết điểm chuyên cần và lịch sử điểm danh",
    stu_gps_readout_idle: "Chưa kiểm tra GPS",
    stu_btn_check_gps: "Kiểm tra GPS",
    btn_cancel_scan: "Đóng",
    modal_confirm_title: "Xác nhận",
    modal_confirm_btn: "Đồng ý",
    modal_confirm_btn_short: "Xác nhận",
    stu_one_tap_checkin_btn: "ĐIỂM DANH NGAY",
    stu_submitting_btn: "Đang gửi dữ liệu...",
    tea_login_title: "Đăng nhập Giảng viên",
    tea_login_desc: "Nhập mã đăng nhập (6 số từ menu 4) hoặc khóa chính (Master Key).",
    tea_config_url_link: "Cấu hình đường dẫn kết nối",
    tea_reset_url_btn: "Khôi phục đường dẫn mặc định",
    tea_api_url_label: "Đường dẫn máy chủ (Ô B4 trên Google Sheet):",
    tea_token_label: "Mã đăng nhập (6 số từ menu 4, hoặc Master Key):",
    tea_token_placeholder: "Nhập mã 6 số từ menu 4 hoặc Master Key...",
    tea_login_btn: "Đăng nhập Giảng viên",
    tea_panel1_title: "1. Điều khiển Phiên điểm danh",
    tea_unselected_class_opt: "-- Chưa chọn lớp - Ngoài khung giờ --",
    tea_open_trigger_btn: "Mở phiên điểm danh",
    tea_cancel_open_btn: "Hủy",
    tea_adv_gps_link: "Chế độ định vị GPS dự phòng",
    tea_set_center_btn: "Đặt tâm lớp",
    tea_center_my_location: "Vị trí của tôi",
    tea_adv_gps_label: "Bật chế độ định vị GPS dự phòng (Khi thiết bị giảng viên không có GPS)",
    tea_adv_gps_hint_default: "Mặc định: Đánh giá khoảng cách theo vị trí của Giảng viên (Tự động chuyển sang chế độ dự phòng nếu thiết bị Giảng viên không có định vị GPS).",
    tea_extend_btn: "+2 Phút",
    tea_close_btn: "Đóng phiên",
    tea_panel2_title: "2. Danh sách Sinh viên",
    tea_spot_check_btn: "Gọi ngẫu nhiên",
    tea_group_maker_btn: "Chia nhóm",
    tea_history_btn: "Lịch sử",
    tea_search_placeholder: "Tìm họ tên hoặc mã số sinh viên (Nhấn Enter để đánh dấu Có mặt)...",
    tea_panel4_title: "3. Quản trị và Đồng bộ dữ liệu",
    tea_rebuild_sheet_btn: "Đồng bộ Sheet",
    tea_logout_btn: "Đăng xuất",
    ONBOARD_CONFIRMED: "[HOÀN TẤT] Đã liên kết sinh viên: {name} ({id}).",
    CONFIRMED_PRESENT: "[THÀNH CÔNG] Ghi nhận CÓ MẶT lúc {time} (Khoảng cách: {dist}m).",
    CONFIRMED_LATE: "[THÀNH CÔNG] Ghi nhận ĐI TRỄ lúc {time} (Khoảng cách: {dist}m).",
    CONFIRMED_MAKEUP_APPLIED: "[HỌC BÙ THÀNH CÔNG] Đã ghi nhận {status} tại lớp {hostClassId} lúc {time} ({dist}m) và tự động quy đổi về lớp {homeClassId} ngày {homeDate}.",
    CONFIRMED_MAKEUP_FUTURE: "[ĐÃ LƯU HỌC BÙ TRƯỚC] Đã ghi nhận {status} tại lớp {hostClassId} lúc {time} ({dist}m). Sẽ tự động cộng vào lớp {homeClassId} ngày {homeDate}.",
    ERR_MAKEUP_GROUP_MISMATCH: "[KHÔNG CÙNG MÔN] Chỉ được điểm danh học bù giữa các lớp cùng nhóm môn học.",
    ERR_MAKEUP_SAME_CLASS: "[ĐÚNG LỚP GỐC] Bạn thuộc danh sách lớp này, hãy điểm danh bình thường.",
    ERR_MAKEUP_ALREADY_PRESENT: "[ĐÃ CÓ MẶT] Bạn đã có mặt hoặc có phép ở lớp {classId} ngày {date}, không cần học bù.",
    ERR_MAKEUP_DUPLICATE: "[TRÙNG HỌC BÙ] Buổi ngày {date} đã có bản ghi học bù hợp lệ tại lớp {hostClassId}.",
    ERR_MAKEUP_DATE_REQUIRED: "[CHỌN NGÀY BÙ] Chưa có mã bài học cho buổi hôm nay. Vui lòng chọn ngày cần bù ở lớp gốc.",
    ERR_MAKEUP_NOT_FOUND: "[KHÔNG TÌM THẤY] Không tìm thấy bản ghi học bù cần xử lý.",
    ALREADY_RECORDED: "[ĐÃ GHI NHẬN] Bạn đã điểm danh buổi này rồi (Trạng thái: {status} lúc {time}).",
    ERR_NOT_ON_ROSTER: "[LỖI] Không tìm thấy mã số sinh viên {id} trong danh sách lớp.",
    ERR_DEVICE_BOUND_OTHER: "[KHÓA THIẾT BỊ] Trình duyệt này đã được gắn cố định với một MSSV khác.",
    ERR_CREDENTIAL_MISMATCH: "[SAI THIẾT BỊ] Thiết bị/trình duyệt không khớp với đăng ký gốc của MSSV {id}. Vui lòng báo Giảng viên mở khóa trong giờ học nếu đổi điện thoại.",
    STU_PENDING_UNLOCK: "Chờ giảng viên mở khóa…",
    STU_UNLOCKED_AUTO: "Đã được mở khóa, đang điểm danh…",
    STU_USE_THIS_BROWSER: "Từ nay hãy dùng đúng trình duyệt này.",
    ERR_REG_LOCKED: "[ĐANG KHÓA] Giảng viên hiện đang khóa cổng đăng ký thiết bị mới.",
    ERR_SESSION_CLOSED: "[ĐANG ĐÓNG] Cổng điểm danh của lớp này hiện đang đóng.",
    ERR_INVALID_QR: "[LỖI] Mã phiên điểm danh không hợp lệ.",
    ERR_LOCATION_OUT_OF_RANGE: "[NGOÀI PHẠM VI] Bạn đang cách tâm phòng học {dist}m (Cho phép tối đa {max}m). Vui lòng di chuyển vào lớp và thử lại.",
    ERR_GPS_UNAVAILABLE: "[LỖI TÍN HIỆU GPS] Trình duyệt đã có quyền Vị trí nhưng điện thoại chưa bắt được sóng định vị trong phòng. Vui lòng bật biểu tượng Wi-Fi (để hỗ trợ định vị trong nhà) và bật Dịch vụ định vị trên điện thoại rồi bấm lại.",
    ERR_SERVER_BUSY: "Hệ thống đang xử lý, vui lòng chờ giây lát...",
    ERR_UNAUTHORIZED: "[TỪ CHỐI] Mật khẩu phiên không đúng hoặc đã hết hạn. Hãy lấy mã mới từ menu 4 (Attendance Admin) hoặc dùng Master Key.",
    ERR_MISSING_FIELDS: "[THIẾU THÔNG TIN] Vui lòng nhập đầy đủ các trường bắt buộc.",
    ERR_INVALID_CLASS: "[LỚP KHÔNG HỢP LỆ] Mã lớp không đúng hoặc không tồn tại.",
    ERR_NOT_FOUND: "[KHÔNG TÌM THẤY] Không tìm thấy dữ liệu được yêu cầu.",
    ERR_NO_SESSION: "[CHƯA CÓ PHIÊN] Chưa có phiên điểm danh nào cho buổi học này.",
    ERR_NETWORK: "[LỖI MẠNG] Không kết nối được tới máy chủ. Vui lòng kiểm tra kết nối mạng rồi thử lại.",
    ERR_TIMEOUT: "[QUÁ THỜI GIAN] Máy chủ phản hồi quá lâu. Vui lòng thử lại.",
    ERR_PIN_ROUND1: "[CHỈ PHIÊN 2] Chế độ mã PIN 10 giây chỉ áp dụng cho Phiên 2.",
    ERR_AUTH_LOCKED: "[TẠM KHÓA] Nhập sai mã 6 số quá nhiều lần. Vui lòng thử lại sau {mins} phút.",
    ERR_REVOKED_BY_TEACHER: "[ĐÃ HỦY ĐIỂM DANH] Giảng viên đã hủy điểm danh và khóa nộp lại trong phiên này.",
    ERR_INVALID_INPUT: "[DỮ LIỆU KHÔNG HỢP LỆ] Dữ liệu gửi lên không hợp lệ. Vui lòng kiểm tra và thử lại.",
    ERR_UNKNOWN: "[LỖI HỆ THỐNG] Đã xảy ra lỗi chưa xác định. Vui lòng thử lại.",
    ERR_SERVER_EXCEPTION: "[LỖI MÁY CHỦ] Máy chủ gặp sự cố khi xử lý yêu cầu. Vui lòng thử lại sau giây lát.",
    ERR_STUDENT_NOT_REGISTERED: "[CHƯA LIÊN KẾT THIẾT BỊ] Mã số sinh viên này chưa đăng ký thiết bị. Vui lòng liên kết thiết bị trước khi điểm danh.",
    ERR_INVALID_RULES: "[QUY CHẾ KHÔNG HỢP LỆ] Thông số quy chế chuyên cần nằm ngoài phạm vi cho phép.",
    ERR_CENTER_REQUIRED: "[CHƯA ĐẶT TÂM LỚP] Vui lòng đặt tâm phòng học cho lớp này trước khi mở phiên điểm danh.",
    ERR_UNKNOWN_ACTION: "[LỆNH KHÔNG HỢP LỆ] Máy chủ không nhận diện được thao tác yêu cầu.",
    ERR_SESSION_TODAY_EXISTS: "[ĐÃ CÓ PHIÊN HÔM NAY] Lớp này đã mở Phiên 1 trong hôm nay. Vui lòng dùng Gia hạn (+2p) hoặc Mở điểm danh Phiên 2.",
    ERR_INVALID_SUBACTION: "[THAO TÁC KHÔNG HỢP LỆ] Lệnh điều khiển phiên không hợp lệ.",
    ERR_RULES_STORAGE: "[ĐẦY BỘ NHỚ CẤU HÌNH] Không thể lưu quy chế chuyên cần do vượt hạn mức bộ nhớ máy chủ.",
    ERR_EMPTY_BODY: "[THIẾU DỮ LIỆU] Yêu cầu gửi lên không có nội dung.",
    ERR_NO_P1_SESSION: "[CHƯA CÓ PHIÊN 1] Lớp này chưa mở Phiên 1 trong hôm nay.",
    ERR_NO_P2_SESSION: "[CHƯA CÓ PHIÊN 2] Lớp này chưa mở Phiên 2 trong hôm nay.",
    ERR_PAYLOAD_TOO_LARGE: "[DỮ LIỆU QUÁ LỚN] Nội dung gửi lên vượt giới hạn cho phép.",
    DEVICE_RESET_OK: "[ĐÃ MỞ KHÓA] Đã đặt lại khóa thiết bị cho sinh viên {id}.",
    btn_open_external_browser: "Mở ngay bằng trình duyệt chính",
    btn_copy_browser_url: "Sao chép link mở Safari / Chrome",
    stu_onboard_rule_title: "Lưu ý tránh bị khóa máy:",
    stu_onboard_rule_1: "• Không mở từ Zalo hoặc Trình quét mã của iPhone.",
    stu_onboard_rule_2: "• Chỉ dùng cố định 1 trình duyệt (Safari hoặc Chrome).",
    perm_guide_title: "Cách mở quyền Vị trí trên thanh địa chỉ:",
    perm_guide_default_step1: "Bấm nút ••• hoặc biểu tượng Menu (hoặc 2 thanh trượt) trên thanh địa chỉ.",
    perm_guide_default_step2: "Chọn Cài đặt trang web (hoặc Quyền) → Vị trí → Cho phép.",
    stu_att_p: "Có mặt",
    stu_att_l: "Đi trễ",
    stu_att_e: "Có phép",
    stu_att_a: "Vắng",
    tea_open_p2_btn: "Mở điểm danh Phiên 2 (Đột xuất)",
    tea_p2_duration_label: "Thời lượng:",
    tea_p2_mins_unit: "phút",
    tea_p2_pin10s_label: "Bật Mã PIN 10s",
    tea_switch_1tap_btn: "Chuyển về 1-Chạm (Không PIN)",
    tea_copy_present_btn: "Sao chép DS",
    stu_round2_checkin_btn: "ĐIỂM DANH PHIÊN 2",
    PIN_EXPIRED: "[MÃ PIN HẾT HẠN] Mã PIN 10 giây vừa đổi. Vui lòng nhìn bảng chiếu và nhập lại 4 số mới.",
    PIN_WRONG: "[SAI MÃ PIN] Mã PIN 4 số không khớp với bảng chiếu. Vui lòng nhập lại.",
    PIN_LOCKED: "[TẠM KHÓA MÃ PIN] Bạn đã nhập sai mã PIN quá nhiều lần. Vui lòng chờ {seconds} giây rồi nhìn bảng chiếu nhập lại.",
    ANCHOR_OUTLIER_REVERTED: "Vị trí không khớp lớp, hãy quét lại.",
    ERR_INVALID_COORDS: "Tọa độ không hợp lệ.",
    ERR_PIN_REQUIRED: "[YÊU CẦU MÃ PIN] Phiên điểm danh Phiên 2 đang bật Mã PIN 10 giây. Vui lòng nhập 4 số trên bảng chiếu.",
    ERR_P1_STILL_OPEN: "[CHƯA ĐÓNG PHIÊN 1] Vui lòng đóng Phiên 1 trước khi mở điểm danh Phiên 2.",
    ERR_ROUND2_ALREADY_USED: "[ĐÃ DÙNG PHIÊN 2] Mỗi buổi học chỉ mở tối đa 1 lần điểm danh Phiên 2.",
    ERR_FINAL_READ_ONLY: "[CHỈ ĐỂ XEM] Tab Kết quả cuối chỉ để xem. Vui lòng chuyển sang tab Phiên 1 hoặc Phiên 2 để chấm tay.",
    ERR_PRIVATE_BROWSING: "Bạn đang mở ở chế độ ẩn danh nên không lưu được thiết bị. Hãy mở link này bằng Safari hoặc Chrome thường (không ẩn danh) rồi thử lại.",
    tea_cancel_mistaken_btn: "Hủy phiên nhầm",
    tea_cancel_mistaken_title: "Xóa bỏ phiên vừa mở nhầm hôm nay (Không tính vào lịch sử)",
    stu_p2_pin_hint: "Tự động nộp ngay khi gõ đủ 4 số",
    stu_p2_pin_gps_banner_default: "Đã khóa tọa độ GPS • Nhập 4 số trên bảng chiếu",
    tea_pin_proj_title: "MÃ PIN ĐIỂM DANH PHIÊN 2 (ĐỔI MỖI 10 GIÂY)",
    tea_pin_proj_title_attr: "Nhấp đúp chuột (Double-click) để phóng to PIN toàn màn hình",
    tea_pin_spot_hint: "Nhấp đúp vào khung PIN để phóng to toàn màn hình • Nhấn Esc để thu nhỏ",
    tea_hide_names: "Ẩn tên",
    tea_show_names: "Hiện tên",
    modal_confirmed_busy: "Đã xác nhận — Đang xử lý...",
    ios_guard_apple_title: "Không dùng \"Trình quét mã\" của iPhone (Tự xóa bộ nhớ)",
    ios_guard_apple_step1: "Bấm biểu tượng Safari ở góc dưới phải màn hình.",
    ios_guard_apple_step2: "Hoặc chép link bên dưới dán vào ứng dụng Safari:",
    ios_guard_zalo_title: "Mở bằng Chrome/Safari, không dùng trình duyệt trong Zalo / Messenger / Google Lens",
    ios_guard_zalo_step1: "Bấm ••• góc trên phải → chọn Mở bằng trình duyệt.",
    ios_guard_zalo_step2: "Hoặc chép link bên dưới dán vào Safari / Chrome:",
    tea_session_closed_default: "PHIÊN ĐANG ĐÓNG",
    tea_live_count_default: "0 / 0 Có mặt",
    tea_pin10s_sub_default: "Đổi mã mới sau: 10s",
    tea_tab_all_default: "Tất cả (0)",
    tea_tab_present_default: "Có mặt (0)",
    tea_tab_absent_default: "Vắng (0)",
    tea_tab_suspect_default: "Nghi vấn (0)",
    tea_round_p1: "Phiên 1",
    tea_round_p2: "Phiên 2",
    tea_round_final: "Kết quả cuối",
    tea_reg_gate_default: "ĐK thiết bị: MỞ",
    tea_rules_summary_default: "Quy chế chuyên cần",
    sched_periods_window: "Tiết {start}-{end} ({startTime} - {endTime})",
    sched_open_session_label: "{classId} — Đang mở phiên điểm danh",
    sched_google_cal_label: "Lịch Google Calendar: {classId} ({startTime} - {endTime})",
    sched_multiple_open_label: "Đang có {count} lớp mở điểm danh — Vui lòng chọn lớp thủ công",
    sched_off_hours_label: "Ngoài giờ lịch — Chọn lớp thủ công",
    gps_err_blocked_ios: "[CHƯA CẤP QUYỀN TRÊN TRÌNH DUYỆT] Bấm nút dấu 3 chấm (•••) hoặc biểu tượng Menu bên trái thanh địa chỉ Safari (hoặc chữ \"AA\" trên iOS cũ) -> Cài đặt trang web -> Vị trí -> Cho phép.",
    gps_err_blocked_other: "[CHƯA CẤP QUYỀN TRÊN TRÌNH DUYỆT] Bấm biểu tượng 2 thanh trượt (hoặc Ổ khóa) ngay bên trái thanh địa chỉ phía trên -> Quyền (Permissions) -> Vị trí (Location) -> Cho phép.",
    perm_guide_ios_step1: "Trên Safari: Bấm ••• (hoặc chữ AA) trên thanh địa chỉ -> \"Cài đặt trang web\" -> \"Vị trí\" -> \"Cho phép\".",
    perm_guide_ios_step2: "Nếu đã Cho phép mà vẫn lỗi: Vào Cài đặt iPhone -> Quyền riêng tư & Bảo mật -> Dịch vụ định vị -> Trang web Safari -> Chọn \"Khi dùng ứng dụng\" & bật \"Vị trí chính xác\".",
    perm_guide_other_step1: "Bấm biểu tượng 2 thanh trượt (hoặc Ổ khóa) bên trái thanh địa chỉ.",
    perm_guide_other_step2: "Chọn \"Quyền\" (Permissions) -> Bật \"Vị trí\" (Location) sang Cho phép.",
    copy_browser_url_done: "ĐÃ CHÉP LINK — DÁN VÀO SAFARI / CHROME",
    offline_bar_msg: "Mất kết nối mạng. Thay đổi chưa thể lưu cho đến khi có mạng lại.",
    stu_pin_closed_left_browser: "Đã đóng khung nhập PIN do bạn rời trình duyệt. Vui lòng nhìn bảng chiếu và bấm lại.",
    stu_opt_session_open_tag: " [ĐANG MỞ ĐIỂM DANH]",
    stu_bound_info_fmt: "{fullName} — Mã số sinh viên: {studentId}",
    stu_hint_scheduled: "Theo lịch học: {label}",
    stu_hint_multiple_open: "Đang có nhiều lớp mở điểm danh cùng lúc — Vui lòng chọn đúng lớp của bạn.",
    stu_hint_off_hours: "Ngoài giờ lịch học — Vui lòng chọn lớp học phần thủ công.",
    stu_hint_selected: "Lớp đang chọn: {classId}",
    stu_group_you: "Bạn",
    stu_group_header: "Nhóm thảo luận trên lớp: Nhóm {num}",
    stu_group_header_makeup: "Nhóm thảo luận ({classId}): Nhóm {num}",
    stu_group_members_unit: "thành viên",
    stu_att_ban_manual: "Đã xử lý cấm thi trên danh sách lớp (Điểm CC: {score}/{base}đ • Vắng quy đổi: {equiv} buổi)",
    stu_att_ban_rule: "Điểm chuyên cần: {score}/{base}đ • Vắng quy đổi: {equiv}{limit} buổi (Vượt mức quy định)",
    stu_att_ban_badge: "CẤM THI",
    stu_att_warn_text: "Điểm chuyên cần: {score}/{base}đ • Vắng quy đổi: {equiv}{limit} buổi — Cảnh báo sát mức cấm thi!",
    stu_att_warn_badge: "CẢNH BÁO",
    stu_att_late_deduct: "Đi trễ (-{deduct}đ)",
    stu_att_excused_deduct: "Có phép (-{deduct}đ, {ratio}x)",
    stu_att_absent_deduct: "Vắng (-{deduct}đ, 1x)",
    stu_att_score_label: "Điểm chuyên cần",
    stu_att_equiv_label: "Vắng quy đổi",
    stu_att_empty_history: "Chưa có dữ liệu buổi điểm danh nào.",
    stu_gps_apple_scanner_readout: "Đang mở bằng Trình quét mã iPhone (Hãy mở Safari)",
    stu_gps_inapp_readout: "Đang mở trong Zalo/Messenger (Hãy mở Safari/Chrome)",
    stu_gps_apple_scanner_err: "Không dùng \"Trình quét mã\" của iPhone (tự xóa bộ nhớ). Hãy bấm Sao chép link phía trên và mở bằng Safari.",
    stu_gps_inapp_err: "Không điểm danh trong Zalo/Messenger. Hãy mở bằng trình duyệt chính (Safari, Chrome).",
    stu_gps_checking: "Đang kiểm tra định vị GPS...",
    stu_gps_invalid_readout: "Tín hiệu định vị GPS không hợp lệ.",
    stu_gps_low_acc_readout: "Sai số GPS đang lớn (±{acc}m) — Hãy bật Vị trí chính xác",
    stu_gps_low_acc_warn: "Đã mở Vị trí nhưng sai số đang quá lớn (±{acc}m). Vui lòng bật mục \"Vị trí chính xác\" (Precise Location) trong cài đặt trình duyệt và bật Wi-Fi để điểm danh.",
    stu_gps_low_acc_btn: "SAI SỐ (±{acc}m)",
    stu_gps_ready_readout: "Đã bật GPS (Sai số ±{acc}m)",
    stu_gps_ok_btn: "GPS TỐT (±{acc}m)",
    stu_gps_perm_blocked: "Chưa cấp quyền Vị trí",
    stu_gps_weak_signal: "Sóng GPS yếu — Hãy bật Wi-Fi & Vị trí",
    stu_onboard_enter_id: "Vui lòng nhập mã số sinh viên.",
    stu_onboard_confirm_title: "Xác nhận Liên kết Thiết bị",
    stu_onboard_confirm_body: "Xác nhận liên kết cố định trình duyệt này với MSSV [{id}]? Mỗi thiết bị chỉ được gắn với 1 MSSV duy nhất.",
    stu_onboard_confirm_btn: "Xác nhận liên kết",
    stu_onboard_confirm_busy: "Đã xác nhận — Đang liên kết...",
    stu_onboard_apple_scanner_err: "Không liên kết thiết bị trong \"Trình quét mã\" của iPhone (tự xóa bộ nhớ khi đóng). Hãy chép link phía trên và mở bằng Safari.",
    stu_onboard_inapp_err: "Vui lòng mở bằng trình duyệt chính (Safari, Chrome, Cốc Cốc, Edge), không mở trong Zalo/Messenger.",
    stu_onboard_verifying: "Đang xác thực mã số sinh viên với máy chủ...",
    stu_onboard_net_err: "Không kết nối được tới máy chủ. Vui lòng kiểm tra mạng.",
    stu_onboard_linked_btn: "ĐÃ LIÊN KẾT THIẾT BỊ",
    stu_onboard_custom_api_warn: "Liên kết này trỏ tới máy chủ riêng (không phải máy chủ mặc định). Bạn chỉ nên xác nhận nếu đây đúng là đường dẫn do Giảng viên của bạn cung cấp.",
    stu_pin_gps_banner_fmt: "Đã khóa tọa độ GPS{accPart} • Nhập 4 số trên bảng chiếu",
    stu_pin_no_paste: "Vui lòng bấm trực tiếp từng chữ số trên bảng chiếu (không dán mã).",
    stu_pin_locking_gps: "Đang khóa vị trí GPS trước khi nhập PIN...",
    stu_gps_invalid_short: "Tín hiệu định vị GPS không hợp lệ.",
    stu_pin_gps_locked_readout: "Đã khóa GPS (±{acc}m) — Nhập 4 số PIN",
    stu_checkin_need_id: "Vui lòng nhập và lưu mã số sinh viên ở khung phía trên trước khi điểm danh.",
    stu_checkin_need_class: "Bạn chưa chọn lớp học phần. Vui lòng chọn lớp học ở ô phía trên trước khi bấm Điểm danh.",
    stu_checkin_inapp_err: "Không điểm danh trong Zalo/Messenger. Hãy mở bằng trình duyệt đã đăng ký.",
    stu_checkin_apple_err: "Không điểm danh trong \"Trình quét mã\" của iPhone (tự xóa bộ nhớ). Hãy chép link phía trên và mở bằng Safari.",
    stu_checkin_verifying_gps_readout: "Đang lấy tọa độ định vị GPS...",
    stu_checkin_submitting_status: "Đang kiểm tra vị trí định vị GPS và gửi điểm danh...",
    stu_checkin_gps_ready_readout: "Đã bật GPS thành công (Sai số ±{acc}m)",
    stu_checkin_net_retry_btn: "LỖI MẠNG — THỬ LẠI",
    stu_checkin_net_retry_status: "Lỗi kết nối mạng, vui lòng thử bấm lại.",
    stu_err_btn_closed: "PHIÊN ĐIỂM DANH ĐANG ĐÓNG",
    stu_err_btn_out_of_range: "NGOÀI BÁN KÍNH PHÒNG HỌC",
    stu_err_btn_failed: "CHƯA ĐIỂM DANH ĐƯỢC",
    stu_wrong_class_hint: "Cổng điểm danh lớp {classId} đang đóng. Gợi ý: Theo khung giờ hiện tại, lớp {matchedId} đang trong ca học — hãy kiểm tra xem bạn có chọn nhầm lớp không.",
    stu_done_r2_btn: "ĐÃ ĐIỂM DANH LẦN 2{timeSuffix}",
    stu_done_late_btn: "ĐÃ GHI NHẬN ĐI TRỄ (L){timeSuffix}",
    stu_done_present_btn: "ĐÃ ĐIỂM DANH CÓ MẶT (P){timeSuffix}",
    tea_pin_spot_hint_active: "Nhấp đúp chuột hoặc nhấn phím Esc để thu nhỏ về bảng điều khiển",
    tea_pin_next_in: "Đổi mã mới sau: {sec}s",
    tea_reset_url_ok: "Đã khôi phục đường dẫn máy chủ mặc định.",
    tea_login_missing_token: "Vui lòng nhập mã đăng nhập (6 số từ menu 4) hoặc khóa chính (Master Key).",
    tea_login_verifying: "Đang xác thực mã đăng nhập...",
    tea_login_verified_btn: "ĐÃ XÁC THỰC",
    tea_login_expired: "Mã đăng nhập đã thay đổi hoặc hết hạn. Vui lòng đăng nhập lại bằng mã mới (menu 4).",
    tea_opt_open_tag: " [ĐANG MỞ]",
    tea_reg_gate_status: "ĐK thiết bị: {state}",
    tea_reg_state_open: "MỞ",
    tea_reg_state_locked: "KHÓA",
    tea_hint_scheduled: "Theo lịch dạy: {label}",
    tea_hint_off_hours: "Ngoài khung giờ dạy — Vui lòng chọn lớp thủ công nếu mở điểm danh bù.",
    tea_hint_selected: "Lớp đang chọn: {classId}",
    tea_open_select_class_first: "Vui lòng chọn một lớp học phần ở danh sách phía trên trước khi mở phiên điểm danh.",
    tea_makeup_warn_text: "[CẢNH BÁO] Hôm nay ({date}) KHÔNG nằm trong lịch trình cột ngày trên Sheet của lớp [{classId}].",
    tea_makeup_chk_label: "Tôi xác nhận mở phiên DẠY BÙ cho lớp [{classId}] (Tự động thêm cột ngày {date} vào lịch & Sheet)",
    tea_makeup_confirm_title: "Xác nhận Mở Phiên Dạy Bù",
    tea_makeup_confirm_btn: "Xác nhận mở phiên dạy bù",
    tea_open_busy: "Đã xác nhận — Đang mở phiên...",
    tea_open_confirm_title: "Xác nhận Mở Phiên Điểm Danh",
    tea_open_confirm_body: "Xác nhận mở phiên điểm danh cho lớp [{classId}] ngay bây giờ?",
    tea_open_confirm_btn: "Xác nhận mở phiên",
    tea_r2_1tap_btn: "Đang mở Phiên 2: 1-Chạm GPS (Bấm để bật lại Mã PIN 10s)",
    tea_completed_r1_r2: "Đã hoàn tất Phiên 1 & Phiên 2 hôm nay",
    tea_reopen_p1_short: "Mở lại P1 (+2p)",
    tea_badge_no_class: "CHƯA CHỌN LỚP",
    tea_badge_no_session: "CHƯA MỞ PHIÊN HÔM NAY",
    tea_badge_r2_closed: "ĐÃ ĐÓNG PHIÊN 2",
    tea_badge_r1_closed: "ĐÃ ĐÓNG PHIÊN 1",
    tea_badge_r2_open: "ĐANG MỞ ĐIỂM DANH PHIÊN 2",
    tea_badge_p1_present: "ĐANG MỞ — GHI NHẬN CÓ MẶT (P)",
    tea_badge_p1_late: "ĐANG MỞ — GHI NHẬN ĐI TRỄ (L)",
    tea_adv_gps_hint_on: "Chế độ dự phòng đang bật: Hệ thống tự động xác định tâm phòng học dự phòng khi thiết bị giảng viên không có GPS.",
    tea_anchor_new_place: "Vị trí mới — chờ 3 sinh viên xác nhận",
    tea_anchor_dual_pending: "Đang xác định vị trí lớp — chờ 3 sinh viên điểm danh",
    tea_anchor_gps_suspect: "Nhiều sinh viên bị từ chối cùng một chỗ{distPart}. GPS giảng viên có thể bị lệch.",
    tea_anchor_switch_fallback: "Chuyển sang định vị dự phòng",
    tea_anchor_no_cluster: "Chưa tìm được cụm vị trí chung của sinh viên.",
    tea_anchor_provisional: "Ghi nhận tạm: {count} sinh viên",
    tea_anchor_reverted: "Đã trả về vắng: {count} sinh viên",
    tea_center_dist_gps: "Cách GPS máy: ",
    tea_select_class_first: "Vui lòng chọn lớp học phần trước.",
    tea_center_input_placeholder: "Dán tọa độ hoặc link Google Maps",
    tea_center_tz_label: "Múi giờ: {tz}",
    tea_center_map_err: "Không tải được bản đồ. Vẫn có thể dán tọa độ.",
    tea_center_no_gps: "Không lấy được vị trí của máy.",
    tea_center_far_ack: "Cách tâm cũ {dist} — bấm Xác nhận lần nữa để dùng",
    tea_center_applied_session: "Đã áp dụng cho phiên này.",
    tea_center_saved: "Đã lưu tâm lớp.",
    tea_center_err_no_session: "Hãy mở phiên trước",
    tea_start_need_class: "Vui lòng chọn lớp học phần trước khi mở phiên điểm danh.",
    tea_start_locating: "Đang định vị phòng học và mở phiên điểm danh...",
    tea_start_hint_gps: "Mặc định: Đánh giá khoảng cách theo vị trí của Giảng viên (Sai số ±{acc}m).",
    tea_start_hint_fallback: "Đang bật: Chế độ định vị GPS dự phòng.",
    tea_start_opening: "Đang mở phiên điểm danh cho lớp {classId}...",
    tea_start_opened_btn: "ĐÃ MỞ PHIÊN ĐIỂM DANH",
    tea_start_opened_gps: "Đã mở phiên lớp {classId} (Đánh giá theo vị trí Giảng viên ±{acc}m).",
    tea_start_opened_fallback: "Đã mở phiên lớp {classId} (Chế độ định vị GPS dự phòng).",
    tea_start_err: "Không thể mở phiên điểm danh.",
    tea_r2_mode_pin10: "Mã PIN 10 giây",
    tea_r2_mode_1tap: "1-Chạm GPS",
    tea_r2_confirm_title: "Xác nhận Mở Điểm Danh Phiên 2",
    tea_r2_confirm_body: "Mở điểm danh Phiên 2 cho lớp [{classId}] ({mins} phút • {mode})? Lưu ý: Mỗi buổi học chỉ mở Phiên 2 tối đa 1 lần.",
    tea_r2_confirm_btn: "Xác nhận mở Phiên 2",
    tea_r2_confirm_busy: "Đã xác nhận — Đang mở Phiên 2...",
    tea_close_confirm_title: "Xác nhận Đóng Phiên Điểm Danh",
    tea_close_confirm_body: "Kết thúc phiên điểm danh Lần {round} đang mở của lớp [{classId}] ngay bây giờ?",
    tea_close_confirm_btn: "Đóng phiên ngay",
    tea_close_confirm_busy: "Đã xác nhận — Đang đóng phiên...",
    tea_ctrl_extending: "Đang cộng thêm 2 phút cho phiên điểm danh...",
    tea_ctrl_closing: "Đang đóng phiên điểm danh...",
    tea_ctrl_deleting: "Đang xóa phiên mở nhầm...",
    tea_copy_err: "Không thể sao chép danh sách vào bộ nhớ tạm.",
    tea_pair_custom_api_warn: "Liên kết ghép nối này trỏ tới máy chủ riêng (không phải máy chủ mặc định). Chỉ xác nhận nếu đây đúng là đường dẫn từ Master Sheet của bạn.",
    tea_ctrl_extended_btn: "ĐÃ +2 PHÚT",
    tea_ctrl_extended_msg: "Đã cộng thêm 2 phút cho phiên điểm danh.",
    tea_ctrl_r2_opened_msg: "Đã mở điểm danh Phiên 2 ({mode}).",
    tea_ctrl_mode_pin10_msg: "Đã bật lại chế độ Mã PIN 10 giây cho Phiên 2.",
    tea_ctrl_mode_1tap_msg: "Đã chuyển Phiên 2 về chế độ 1-Chạm (Không cần PIN). Sinh viên đã nhập đúng PIN trước đó được giữ nguyên.",
    tea_ctrl_closed_btn: "ĐÃ ĐÓNG PHIÊN",
    tea_ctrl_closed_msg: "Đã đóng phiên điểm danh của lớp {classId}.",
    tea_ctrl_deleted_btn: "ĐÃ HỦY PHIÊN NHẦM",
    tea_ctrl_deleted_msg: "Đã hủy và xóa bỏ hoàn toàn phiên mở nhầm của lớp {classId}.",
    tea_cancel_no_session: "Không có phiên nào gần đây để hủy cho lớp này.",
    tea_cancel_confirm_title: "Xác nhận Hủy Phiên Mở Nhầm",
    tea_cancel_confirm_body: "Bạn có chắc chắn muốn HỦY và XÓA BỎ phiên [{label}] vừa mở nhầm của lớp [{classId}] không? Phiên này sẽ được gỡ hoàn toàn khỏi lịch sử và không tính vắng sinh viên.",
    tea_cancel_confirm_btn: "Xóa phiên mở nhầm",
    tea_cancel_confirm_busy: "Đã xác nhận — Đang xóa phiên...",
    tea_suspect_dup_reason: "Trùng thiết bị hoặc tọa độ với {id}",
    tea_roster_select_class: "Vui lòng chọn một lớp học phần để xem danh sách sinh viên.",
    tea_tab_all_fmt: "Tất cả ({count})",
    tea_tab_present_fmt: "Có mặt ({count})",
    tea_tab_absent_fmt: "Vắng ({count})",
    tea_tab_suspect_fmt: "Nghi vấn ({count})",
    tea_roster_hidden_msg: "Đã ẩn danh sách sinh viên trên màn hình chiếu (Gõ họ tên hoặc mã số sinh viên ở ô tìm kiếm phía trên để điểm danh nhanh).",
    tea_suspect_banner: "[CẢNH BÁO KIỂM TRA] Phát hiện {count} trường hợp nghi vấn kỹ thuật (trùng cấu hình máy, trùng tọa độ tuyệt đối hoặc can thiệp định vị GPS).",
    tea_roster_no_match: "Không có sinh viên nào khớp bộ lọc.",
    tea_roster_readonly_title: "Tab Kết quả cuối chỉ để xem. Chuyển sang tab Phiên 1 hoặc Phiên 2 để chấm tay.",
    tea_suspect_tag: "NGHI VẤN",
    tea_mark_p_title: "Đánh dấu Có mặt (P)",
    tea_mark_l_title: "Đánh dấu Đi trễ (L)",
    tea_mark_e_title: "Đánh dấu Có phép (E)",
    tea_mark_dash_title: "Hủy điểm danh (-)",
    tea_unlock_title: "Đặt lại khóa thiết bị",
    tea_unlock_unbound_title: "Sinh viên chưa gắn thiết bị",
    tea_unlock_btn: "Mở khóa",
    tea_quick_marked_p: "Đã ghi nhận CÓ MẶT (P) nhanh cho {name} ({id}).",
    tea_copy_none: "Chưa có sinh viên nào có mặt (P/L) để sao chép.",
    tea_copy_done_btn: "ĐÃ CHÉP ({count})",
    tea_copy_done_msg: "Đã sao chép danh sách {count} sinh viên có mặt/đi trễ (P/L) theo Kết quả cuối.",
    tea_spot_none: "Chưa có sinh viên nào có mặt (P/L) trong buổi này.",
    tea_spot_reset_btn: "Reset",
    tea_spot_called_hdr: "Lượt gọi {called} / {total} sinh viên có mặt",
    tea_spot_meta: "Kết quả: {status} • Điểm danh lúc: {time}",
    tea_spot_modal_title: "Gọi Sinh viên Ngẫu nhiên",
    tea_spot_revoke_btn: "Hủy & Khóa (-)",
    tea_spot_revoked_msg: "Đã hủy điểm danh và khóa nộp lại trong phiên này đối với {name}.",
    tea_spot_revoke_busy: "Đã xác nhận — Đang hủy điểm danh...",
    tea_spot_next_btn: "Gọi tiếp",
    tea_left_tag: "Về",
    tea_left_mark_title: "Đánh dấu đã về sớm (giữ nguyên điểm, chỉ bỏ khỏi gọi tên và chia nhóm hôm nay)",
    tea_left_unmark_title: "Bỏ đánh dấu đã về sớm",
    tea_spot_left_btn: "Đã về",
    tea_spot_left_msg: "Đã bỏ {name} khỏi gọi tên và chia nhóm hôm nay (giữ nguyên điểm).",
    tea_spot_guest_tag: "Học bù · {homeClassId}",
    tea_progress_title: "Tiến độ học phần:",
    tea_progress_unit: "buổi",
    tea_hist_search_placeholder: "Tìm họ tên hoặc MSSV...",
    tea_hist_modal_title: "Lịch Điểm Danh & Lịch Sử — {classId}",
    tea_hist_loading: "Đang tải lịch sử...",
    tea_hist_months: "Tháng 01|Tháng 02|Tháng 03|Tháng 04|Tháng 05|Tháng 06|Tháng 07|Tháng 08|Tháng 09|Tháng 10|Tháng 11|Tháng 12",
    tea_hist_weekdays: "T2|T3|T4|T5|T6|T7|CN",
    tea_hist_month_title_fmt: "{month} / {year}",
    tea_hist_cell_done_title: "Buổi B{num} ({date}): Có mặt {present}/{total}",
    tea_hist_cell_off_title: "Ngày {date} không mở điểm danh (Nghỉ lễ / Đổi lịch dạy bù)",
    tea_hist_off: "Nghỉ",
    tea_hist_cell_sched_title: "Lịch học Buổi {num} ({date}) — Chưa mở phiên",
    tea_hist_legend_done: "Đã điểm danh",
    tea_hist_legend_sched: "Lịch sắp tới",
    tea_hist_empty: "Lớp học phần này chưa có lịch sử buổi điểm danh nào.",
    tea_hist_showing_all: "Đang hiển thị tất cả {count} buổi đã điểm danh",
    tea_hist_no_match: "Không có bản ghi nào khớp điều kiện lọc.",
    tea_past_confirm_title: "Xác nhận sửa điểm danh buổi cũ",
    tea_past_confirm_body: "Xác nhận đổi ngày {date} của {name}: {oldSt} -> {newSt}?",
    tea_past_confirm_btn: "Xác nhận đổi",
    tea_past_confirm_busy: "Đã xác nhận — Đang lưu...",
    tea_past_updated: "Đã cập nhật buổi {dayKey} -> {status} cho MSSV {id}.",
    tea_grp_per_group: "SV/nhóm",
    tea_grp_box_title: "Nhóm {num}",
    tea_grp_idle_hint: "Chưa chia nhóm ({count} sinh viên). Chọn số SV/nhóm rồi nhấn Chia nhóm bên dưới.",
    tea_grp_start_btn: "Chia nhóm",
    tea_grp_size_pending_note: "Đã chọn {size} SV/nhóm — nhấn Chia lại để áp dụng",
    tea_grp_note_full: "Chưa có SV điểm danh phiên này — Đang chia theo danh sách lớp ({count} SV)",
    tea_grp_note_present: "Đang chia {count} sinh viên có mặt thành {groups} nhóm",
    tea_grp_guest_badge: "Học bù",
    tea_grp_none_remaining: "Các sinh viên đã điểm danh đều đã đánh dấu về sớm.",
    tea_grp_clear_btn: "Thu hồi nhóm",
    tea_grp_clear_title: "Thu hồi danh sách chia nhóm",
    tea_grp_clear_body: "Thu hồi danh sách nhóm thảo luận đã gửi trên màn hình điện thoại sinh viên?",
    tea_grp_clear_confirm: "Xác nhận thu hồi",
    tea_grp_clear_busy: "Đã xác nhận — Đang thu hồi...",
    tea_grp_need_roster: "Vui lòng chọn lớp học phần có danh sách sinh viên trước.",
    tea_grp_modal_title: "Chia nhóm Thảo luận trên lớp",
    tea_grp_send_btn: "Gửi nhóm về ĐT Sinh viên",
    tea_grp_send_busy: "Đã xác nhận — Đang gửi nhóm...",
    tea_grp_reshuffle_btn: "Chia lại",
    tea_grp_cleared_msg: "Đã xóa danh sách chia nhóm.",
    tea_grp_sent_msg: "Đã gửi danh sách {count} nhóm về màn hình điện thoại của sinh viên.",
    tea_grp_send_err: "Không gửi được nhóm. Kiểm tra kết nối mạng rồi thử lại.",
    tea_live_count_fmt: "{present} / {total} Có mặt",
    tea_live_count_with_guests_fmt: "{present} / {total} Có mặt (+{guests} bù)",
    tea_live_inclass_both_fmt: "Tại lớp: {inClass} ({home} lớp chính + {guests} SV bù) · {makeupOut} bù lớp khác",
    tea_live_inclass_guests_fmt: "Tại lớp: {inClass} ({home} lớp chính + {guests} SV bù)",
    tea_live_inclass_out_fmt: "Tại lớp: {home} lớp chính · {makeupOut} bù lớp khác",
    tea_roster_makeup_badge: "(Bù ở {classId})",
    tea_roster_makeup_badge_short: "(Học bù)",
    tea_roster_makeup_badge_title: "Điểm quy đổi tự động từ lượt học bù tại lớp {classId}",
    tea_mark_no_session_today: "Hôm nay chưa mở phiên điểm danh cho lớp này. Vui lòng mở phiên trước (hoặc bấm nút Lịch sử để sửa buổi học trước).",
    tea_undo_absent_label: "Vắng / hủy",
    tea_undo_marked: "Đã chấm {name}: {label}",
    tea_undo_btn: "Hoàn tác",
    tea_mark_update_err: "Lỗi cập nhật trạng thái.",
    tea_unlock_suspect_line: "\nNghi gian lận — chỉ mở khóa như cũ.",
    tea_unlock_confirm_title: "Xác nhận Mở khóa Thiết bị",
    tea_unlock_confirm_body: "Gỡ liên kết thiết bị cũ cho sinh viên {label} để sinh viên đăng ký lại trên điện thoại?",
    tea_unlock_confirm_btn: "Mở khóa thiết bị",
    tea_unlock_confirm_busy: "Đã xác nhận — Đang mở khóa...",
    tea_unlocked_btn: "ĐÃ MỞ KHÓA",
    tea_unlock_bound_pending: " Đã gắn đúng máy đang chờ.",
    tea_unlock_not_auto: " Chưa tự gắn: ",
    tea_unlock_reason_NO_PENDING: "không có máy đang chờ",
    tea_unlock_reason_SUSPECT: "nghi vấn",
    tea_unlock_reason_OLD_DEVICE_USED: "máy cũ đã điểm danh",
    tea_unlock_reason_HASH_TAKEN: "máy thuộc sinh viên khác",
    tea_unlock_err: "Không thể mở khóa thiết bị.",
    tea_reg_updating: "Đang cập nhật cổng đăng ký thiết bị...",
    tea_reg_updated: "Đã cập nhật trạng thái cổng đăng ký thiết bị mới.",
    tea_sync_syncing_btn: "Đang đồng bộ...",
    tea_sync_progress: "Đang kiểm tra danh sách Drive và đồng bộ kết quả vào Google Sheet...",
    tea_sync_done_btn: "ĐÃ ĐỒNG BỘ",
    tea_sync_added_msg: "Đã bổ sung {count} sinh viên mới từ Drive{names} và đồng bộ Google Sheet thành công.",
    tea_sync_done_msg: "Đã đồng bộ dữ liệu vào Google Sheet thành công.",
    tea_rules_custom: "Tùy chỉnh",
    tea_rules_summary_prefix: "Quy chế chuyên cần: ",
    tea_rules_mode_BOTH: "Theo số buổi vắng hoặc điểm",
    tea_rules_mode_ABSENCES: "Chỉ theo số buổi vắng",
    tea_rules_mode_SCORE: "Chỉ theo điểm",
    tea_rules_mode_OFF: "Không cấm thi",
    tea_rules_policy: "Quy chế",
    tea_rules_edit_details: "Chỉnh chi tiết",
    tea_rules_ban_mode: "Cách xét cấm thi",
    tea_rules_ban_abs: "Cấm thi khi vắng quá",
    tea_rules_unit_count: "buổi",
    tea_rules_unit_pct: "% tổng số buổi",
    tea_rules_advanced: "Nâng cao",
    tea_rules_save_btn: "Lưu quy chế",
    tea_rules_share_title: "Chia sẻ quy chế của tôi",
    tea_rules_export_btn: "Xuất file quy chế",
    tea_rules_import_btn: "Nhập file quy chế",
    tea_rules_no_change: "Không sinh viên nào đổi trạng thái.",
    tea_rules_changes_count: "{count} sinh viên sẽ đổi trạng thái",
    tea_rules_range_hint: " (cho phép từ {min} đến {max})",
    tea_rules_invalid_prefix: "Giá trị chưa hợp lệ: ",
    tea_rules_not_saved: ". Chưa lưu gì.",
    tea_rules_saved: "Đã lưu quy chế chuyên cần.",
    tea_rules_saved_tail: " {count} sinh viên đổi trạng thái.",
    tea_rules_save_err: "Không lưu được quy chế. Hãy thử lại.",
    tea_rules_export_err: "Không xuất được file.",
    tea_rules_import_invalid: "File này không phải file quy chế của CCS.",
    tea_rules_import_ok: "Đã nạp quy chế. Xem trước rồi bấm Lưu.",
    tea_rules_import_err: "Không đọc được file.",
    tea_rules_field_baseScore: "Điểm gốc",
    tea_rules_field_deductA: "Trừ mỗi buổi vắng",
    tea_rules_field_deductL: "Trừ mỗi buổi trễ",
    tea_rules_field_deductE: "Trừ mỗi buổi có phép",
    tea_rules_field_eToAbsence: "Một buổi có phép tính bằng … buổi vắng",
    tea_rules_field_totalSessions: "Tổng số buổi của môn",
    tea_rules_field_banScoreBelow: "Cấm thi khi điểm dưới",
    tea_rules_field_warnAbsMargin: "Cảnh báo khi cách ngưỡng vắng (buổi)",
    tea_rules_field_warnScoreMargin: "Cảnh báo khi cách ngưỡng điểm (điểm)",
    stu_makeup_title: "Lịch học & Học bù",
    stu_makeup_subtitle: "Xem phòng học mới nhất và buổi học bù",
    stu_makeup_refresh_btn: "Cập nhật",
    stu_makeup_tab_find: "Tìm buổi bù",
    stu_makeup_tab_all: "Lịch các lớp",
    aria_makeup_tablist: "Chế độ xem lịch học bù",
    aria_makeup_class: "Lọc theo lớp học phần",
    stu_makeup_acc_absent_badge: "Vắng",
    stu_makeup_acc_none_left: "Hết lịch bù",
    stu_makeup_acc_none_detail: "Hiện không còn lớp khác mở buổi này.",
    stu_makeup_acc_no_upcoming: "Chưa có buổi học bù nào trong thời gian tới.",
    stu_makeup_step1_own: "Lớp chính của bạn",
    stu_makeup_step1_pick: "Chọn lớp chính của bạn",
    stu_makeup_step2_pick: "Chọn buổi bạn nghỉ hoặc sắp bận",
    stu_makeup_step2_more: "Xem thêm {count} buổi cuối kỳ",
    stu_makeup_step2_less: "Thu gọn danh sách buổi",
    stu_makeup_step3_title: "Lớp khác để đi học bù",
    stu_makeup_step3_count: "{count} buổi phù hợp",
    stu_makeup_step3_count_one: "1 buổi phù hợp",
    stu_makeup_cal_prev: "Tháng trước",
    stu_makeup_cal_next: "Tháng sau",
    stu_makeup_cal_today: "Hôm nay",
    stu_makeup_cal_legend_own: "Lớp bạn",
    stu_makeup_cal_legend_other: "Lớp khác",
    stu_makeup_cal_legend_off: "Nghỉ",
    stu_makeup_cal_day_count: "{count} buổi",
    stu_makeup_cal_day_count_one: "1 buổi",
    stu_makeup_cal_day_empty: "Không có buổi học nào trong ngày này.",
    stu_makeup_class_all: "Tất cả các lớp",
    stu_makeup_loading: "Đang tải lịch phòng và bài học...",
    stu_makeup_empty: "Chưa có dữ liệu lịch học bù từ giảng viên.",
    stu_makeup_err: "Không tải được lịch học bù. Bấm Cập nhật để thử lại.",
    stu_makeup_no_match: "Không có buổi học nào khớp bộ lọc hiện tại.",
    stu_makeup_updated_at: "Cập nhật phòng: {time}",
    stu_makeup_badge_own: "Lớp của bạn",
    stu_makeup_badge_today: "Hôm nay",
    stu_makeup_status_off: "Nghỉ",
    stu_makeup_status_pending: "Chờ phòng",
    stu_makeup_status_online: "Học online",
    stu_makeup_status_changed: "Đổi phòng: {room}",
    stu_makeup_room_tba: "Đang xếp phòng",
    stu_makeup_slot_label: "Tiết {slot}",
    stu_makeup_view_btn: "Xem lịch bù",
    stu_makeup_no_lesson_tag: "Chưa gắn tên bài",
    stu_session_warn_mismatch: "Phiên thiết bị cần xác nhận lại khi lớp mở điểm danh. Hãy dùng đúng trình duyệt đã liên kết ban đầu.",
    stu_ios_homescreen_tip: "iPhone: Bấm Chia sẻ -> Thêm vào MH chính để không bị mất liên kết sau 7 ngày nghỉ.",
    stu_ios_homescreen_dismiss: "Đã hiểu",
    stu_makeup_offline_cached: "Đang xem bản lưu offline (chưa kết nối được máy chủ).",
    stu_makeup_room_src_err: "Chưa đọc được bảng phòng học ngoài; đang hiện phòng theo lịch gốc.",
    stu_makeup_open_badge: "Lớp cùng môn đang mở phiên",
    stu_makeup_mode_toggle: "Điểm danh học bù vào lớp {hostClassId}",
    stu_makeup_mode_toggle_multi: "Điểm danh học bù vào lớp khác đang mở",
    stu_makeup_host_label: "Lớp đang ngồi học bù:",
    aria_makeup_host_select: "Chọn lớp đang ngồi học bù",
    stu_makeup_credit_auto: "Bài hôm nay: {lesson} -> Quy đổi về {homeClassId} ({homeDate})",
    stu_makeup_credit_future: "Bài hôm nay: {lesson} -> Học bù trước cho {homeClassId} ({homeDate})",
    stu_makeup_target_date_label: "Chọn ngày cần bù ở lớp {homeClassId}:",
    stu_makeup_target_date_empty: "-- Chọn ngày vắng / buổi cần bù --",
    aria_makeup_target_date: "Chọn ngày cần bù ở lớp gốc",
    stu_makeup_checkin_btn: "ĐIỂM DANH HỌC BÙ ({hostClassId})",
    stu_makeup_checkin_r2_btn: "HỌC BÙ PHIÊN 2 ({hostClassId})",
    stu_makeup_done_btn: "ĐÃ ĐIỂM DANH HỌC BÙ • {hostClassId}",
    stu_makeup_need_target_date: "Vui lòng chọn ngày cần bù ở lớp gốc trước khi bấm điểm danh học bù.",
    tea_makeup_guests_title: "SV học bù từ lớp khác ({count})",
    tea_makeup_guest_from: "Từ {homeClassId} · bù {homeDate}",
    tea_makeup_guest_p2_wait: "Chờ P2",
    tea_makeup_guest_future: "Bù trước",
    tea_makeup_guest_revoked: "Đã hủy",
    tea_makeup_guest_reverted: "Thiếu P2",
    tea_makeup_revoke_btn: "Hủy",
    tea_makeup_revoke_confirm_title: "Hủy điểm danh học bù?",
    tea_makeup_revoke_confirm_body: "Xác nhận hủy lượt học bù của {name} ({id}) từ lớp {homeClassId} (ngày {homeDate})? Kết quả quy đổi ở lớp gốc sẽ được thu hồi.",
    tea_makeup_revoke_confirm_btn: "Xác nhận hủy",
    tea_makeup_revoke_done: "Đã hủy lượt học bù của {id}.",
    stu_makeup_pending_banner: "Đã học bù sớm: {dates} (chờ cộng khi lớp mở buổi)",
    stu_makeup_pending_row_badge: "Bù sớm ({status} · {hostClassId})",
    tea_add_makeup_btn: "+ Học bù",
    tea_manual_makeup_title: "Ghi nhận SV học bù thủ công",
    tea_manual_makeup_sid_label: "Mã số sinh viên (MSSV)",
    tea_manual_makeup_sid_placeholder: "Nhập MSSV lớp khác...",
    tea_manual_makeup_lookup_btn: "Tra cứu",
    tea_manual_makeup_searching: "Đang tra cứu sinh viên...",
    tea_manual_makeup_found: "{name} ({id})",
    tea_manual_makeup_home_label: "Lớp gốc của sinh viên",
    tea_manual_makeup_date_label: "Ngày cần tính bù ở lớp gốc",
    tea_manual_makeup_date_auto: "Đề xuất theo bài hôm nay",
    tea_manual_makeup_date_absent: "Buổi vắng",
    tea_manual_makeup_date_upcoming: "Buổi sắp tới (bù sớm)",
    tea_manual_makeup_date_custom_opt: "Chọn ngày khác...",
    tea_manual_makeup_custom_date_label: "Ngày tùy chọn (lớp gốc)",
    tea_manual_makeup_status_legend: "Trạng thái tính bù",
    tea_manual_makeup_status_p: "Có mặt (P)",
    tea_manual_makeup_status_l: "Đi trễ (L)",
    tea_manual_makeup_note_label: "Ghi chú (không bắt buộc)",
    tea_manual_makeup_note_placeholder: "VD: Điện thoại hết pin / GPS lỗi...",
    tea_manual_makeup_save_btn: "Ghi nhận học bù",
    tea_manual_makeup_need_lookup: "Vui lòng tra cứu MSSV hợp lệ trước khi lưu.",
    tea_manual_makeup_need_date: "Vui lòng chọn ngày cần tính bù.",
    tea_manual_makeup_saved: "Đã ghi nhận học bù ({status}) cho {name} ({id}) -> {homeClassId} ngày {homeDate}.",
    tea_manual_makeup_diff_group_tag: "khác nhóm môn",
    stu_wd_0: "CN",
    stu_wd_1: "T2",
    stu_wd_2: "T3",
    stu_wd_3: "T4",
    stu_wd_4: "T5",
    stu_wd_5: "T6",
    stu_wd_6: "T7"
  },
  en: {
    app_title: "ClassCheck — Location Attendance System",
    nav_student: "Student",
    nav_teacher: "Lecturer",
    aria_student_inst: "Lecturer",
    aria_student_id: "Student ID",
    aria_tea_class: "Course Section",
    aria_roster_search: "Search students",
    aria_stu_pin10: "4-digit Round 2 attendance PIN",
    aria_center_coords: "Classroom center coordinates or Google Maps link",
    stu_course_title: "Student Information",
    stu_select_lecturer: "Lecturer:",
    stu_select_class: "Course Section:",
    stu_unselected_class_opt: "-- No class selected - Outside scheduled hours --",
    stu_no_course_desc: "Enter your Student ID to link your enrolled classes (only required once per semester).",
    stu_id_label: "Student ID:",
    stu_id_placeholder: "Enter your Student ID...",
    stu_register_btn: "Save and Link Device",
    stu_checkin_title: "Class Attendance",
    stu_att_summary_title: "Click to view attendance score details and session history",
    stu_gps_readout_idle: "GPS not checked",
    stu_btn_check_gps: "Check GPS",
    btn_cancel_scan: "Close",
    modal_confirm_title: "Confirmation",
    modal_confirm_btn: "Confirm",
    modal_confirm_btn_short: "Confirm",
    stu_one_tap_checkin_btn: "CHECK IN NOW",
    stu_submitting_btn: "Submitting attendance...",
    tea_login_title: "Lecturer Sign In",
    tea_login_desc: "Enter the login code (6 digits from menu 4) or your Master Key.",
    tea_config_url_link: "Configure Connection URL",
    tea_reset_url_btn: "Restore Default URL",
    tea_api_url_label: "Server Endpoint (Cell B4 in Google Sheet):",
    tea_token_label: "Login code (6 digits from menu 4, or Master Key):",
    tea_token_placeholder: "Enter 6-digit code from menu 4 or Master Key...",
    tea_login_btn: "Sign In as Lecturer",
    tea_panel1_title: "1. Attendance Session Control",
    tea_unselected_class_opt: "-- No class selected - Outside scheduled hours --",
    tea_open_trigger_btn: "Open Attendance Session",
    tea_cancel_open_btn: "Cancel",
    tea_adv_gps_link: "Fallback GPS Location Mode",
    tea_set_center_btn: "Set class center",
    tea_center_my_location: "My location",
    tea_adv_gps_label: "Enable fallback GPS location mode (When lecturer device has no GPS)",
    tea_adv_gps_hint_default: "Default: Distance is evaluated from the Lecturer location (Automatically switches to fallback mode if the Lecturer device has no GPS).",
    tea_extend_btn: "+2 Mins",
    tea_close_btn: "Close Session",
    tea_panel2_title: "2. Student Roster",
    tea_spot_check_btn: "Random Check",
    tea_group_maker_btn: "Split Groups",
    tea_history_btn: "History",
    tea_search_placeholder: "Search full name or Student ID (Press Enter to mark Present)...",
    tea_panel4_title: "3. Administration and Data Sync",
    tea_rebuild_sheet_btn: "Sync Sheet",
    tea_logout_btn: "Sign Out",
    ONBOARD_CONFIRMED: "[LINKED] Student verified: {name} ({id}).",
    CONFIRMED_PRESENT: "[CONFIRMED] Recorded PRESENT at {time} (Distance: {dist}m).",
    CONFIRMED_LATE: "[CONFIRMED] Recorded LATE at {time} (Distance: {dist}m).",
    CONFIRMED_MAKEUP_APPLIED: "[MAKE-UP CONFIRMED] Recorded {status} in {hostClassId} at {time} ({dist}m) and auto-credited to {homeClassId} ({homeDate}).",
    CONFIRMED_MAKEUP_FUTURE: "[ADVANCE MAKE-UP SAVED] Recorded {status} in {hostClassId} at {time} ({dist}m). Will auto-apply to {homeClassId} on {homeDate}.",
    ERR_MAKEUP_GROUP_MISMATCH: "[COURSE MISMATCH] Make-up check-in is only allowed between classes in the same course group.",
    ERR_MAKEUP_SAME_CLASS: "[OWN CLASS] You are enrolled in this class; please check in normally.",
    ERR_MAKEUP_ALREADY_PRESENT: "[ALREADY PRESENT] You already have attendance on {date} in {classId}.",
    ERR_MAKEUP_DUPLICATE: "[DUPLICATE MAKE-UP] {date} already has an active make-up record from {hostClassId}.",
    ERR_MAKEUP_DATE_REQUIRED: "[SELECT TARGET DATE] No lesson code is mapped for today's host class. Please choose the home-class date to make up.",
    ERR_MAKEUP_NOT_FOUND: "[NOT FOUND] Make-up record not found.",
    ALREADY_RECORDED: "[RECORDED] Attendance already logged ({status} at {time}).",
    ERR_NOT_ON_ROSTER: "[ERROR] Student ID {id} was not found on the class roster.",
    ERR_DEVICE_BOUND_OTHER: "[DEVICE LOCKED] This browser is already bound to another Student ID.",
    ERR_CREDENTIAL_MISMATCH: "[DEVICE MISMATCH] Browser does not match original registration for {id}. Ask your lecturer to unlock your device during class if you changed phones.",
    STU_PENDING_UNLOCK: "Waiting for the lecturer to unlock…",
    STU_UNLOCKED_AUTO: "Unlocked, checking in…",
    STU_USE_THIS_BROWSER: "From now on, use this same browser.",
    ERR_REG_LOCKED: "[LOCKED] New device registration is currently closed.",
    ERR_SESSION_CLOSED: "[CLOSED] Attendance session is currently closed.",
    ERR_INVALID_QR: "[INVALID] Invalid session token.",
    ERR_LOCATION_OUT_OF_RANGE: "[OUT OF RANGE] You are {dist}m away from classroom center (Maximum allowed: {max}m). Please move into the classroom and try again.",
    ERR_GPS_UNAVAILABLE: "[GPS SIGNAL ERROR] Browser has Location permission, but your phone could not lock onto an indoor GPS signal. Please turn on Wi-Fi (for indoor positioning) and Location Services on your phone, then try again.",
    ERR_SERVER_BUSY: "System is processing requests, please wait a moment...",
    ERR_UNAUTHORIZED: "[UNAUTHORIZED] Invalid or expired session code. Get a new code from menu 4 (Attendance Admin) or use your Master Key.",
    ERR_MISSING_FIELDS: "[MISSING INFO] Please fill in all required fields.",
    ERR_INVALID_CLASS: "[INVALID CLASS] Class code is incorrect or does not exist.",
    ERR_NOT_FOUND: "[NOT FOUND] The requested data could not be found.",
    ERR_NO_SESSION: "[NO SESSION] No attendance session has been opened for this class yet.",
    ERR_NETWORK: "[NETWORK ERROR] Could not reach the server. Please check your internet connection and try again.",
    ERR_TIMEOUT: "[TIMEOUT] The server took too long to respond. Please try again.",
    ERR_PIN_ROUND1: "[ROUND 2 ONLY] The 10-second PIN mode only applies to Round 2.",
    ERR_AUTH_LOCKED: "[TEMPORARILY LOCKED] Too many incorrect 6-digit codes. Please try again in {mins} minutes.",
    ERR_REVOKED_BY_TEACHER: "[ATTENDANCE REVOKED] The lecturer revoked your attendance and locked re-submission for this session.",
    ERR_INVALID_INPUT: "[INVALID INPUT] The submitted data is invalid. Please check and try again.",
    ERR_UNKNOWN: "[SYSTEM ERROR] An unexpected error occurred. Please try again.",
    ERR_SERVER_EXCEPTION: "[SERVER ERROR] The server encountered an error while processing your request. Please try again shortly.",
    ERR_STUDENT_NOT_REGISTERED: "[NOT REGISTERED] This Student ID has no linked device yet. Please link your device before checking in.",
    ERR_INVALID_RULES: "[INVALID POLICY] Attendance policy values are outside the allowed range.",
    ERR_CENTER_REQUIRED: "[CENTER REQUIRED] Please set the classroom center before opening an attendance session.",
    ERR_UNKNOWN_ACTION: "[UNKNOWN ACTION] The server did not recognize the requested action.",
    ERR_SESSION_TODAY_EXISTS: "[SESSION ALREADY EXISTS] Round 1 was already opened for this class today. Please use Extend (+2m) or Open Round 2.",
    ERR_INVALID_SUBACTION: "[INVALID COMMAND] The session control sub-action is invalid.",
    ERR_RULES_STORAGE: "[STORAGE QUOTA FULL] Cannot save attendance policy because server property storage is full.",
    ERR_EMPTY_BODY: "[EMPTY REQUEST] The request body is empty.",
    ERR_NO_P1_SESSION: "[NO ROUND 1 SESSION] Round 1 has not been opened for this class today.",
    ERR_NO_P2_SESSION: "[NO ROUND 2 SESSION] Round 2 has not been opened for this class today.",
    ERR_PAYLOAD_TOO_LARGE: "[PAYLOAD TOO LARGE] The submitted request exceeds the allowed size limit.",
    DEVICE_RESET_OK: "[UNLOCKED] Device lock has been reset for Student ID {id}.",
    btn_open_external_browser: "Open in main browser",
    btn_copy_browser_url: "Copy link for Safari / Chrome",
    stu_onboard_rule_title: "Avoid device lock:",
    stu_onboard_rule_1: "• Do not open inside Zalo or iPhone Code Scanner.",
    stu_onboard_rule_2: "• Always use 1 fixed browser (Safari or Chrome).",
    perm_guide_title: "How to allow Location on the address bar:",
    perm_guide_default_step1: "Tap ••• or the Menu / Sliders icon on the address bar.",
    perm_guide_default_step2: "Select Website Settings (or Permissions) -> Location -> Allow.",
    stu_att_p: "Present",
    stu_att_l: "Late",
    stu_att_e: "Excused",
    stu_att_a: "Absent",
    tea_open_p2_btn: "Open Round 2 Check-In (Surprise)",
    tea_p2_duration_label: "Duration:",
    tea_p2_mins_unit: "mins",
    tea_p2_pin10s_label: "Enable 10s PIN",
    tea_switch_1tap_btn: "Switch to 1-Tap (No PIN)",
    tea_copy_present_btn: "Copy List",
    stu_round2_checkin_btn: "CHECK-IN ROUND 2",
    PIN_EXPIRED: "[PIN EXPIRED] The 10-second PIN just rotated. Please check the projector and enter the new 4 digits.",
    PIN_WRONG: "[WRONG PIN] The 4-digit PIN does not match the projector. Please re-enter.",
    PIN_LOCKED: "[PIN TEMPORARILY LOCKED] Too many incorrect PIN attempts. Please wait {seconds}s and check the projector.",
    ANCHOR_OUTLIER_REVERTED: "Your location does not match the class, please scan again.",
    ERR_INVALID_COORDS: "Invalid coordinates.",
    ERR_PIN_REQUIRED: "[PIN REQUIRED] Round 2 check-in requires the 10-second PIN shown on the projector.",
    ERR_P1_STILL_OPEN: "[ROUND 1 OPEN] Please close Round 1 before opening Round 2.",
    ERR_ROUND2_ALREADY_USED: "[ROUND 2 USED] Maximum 1 Round 2 session per class day.",
    ERR_FINAL_READ_ONLY: "[READ ONLY] Final Result tab is read-only. Switch to Round 1 or Round 2 tab to mark manually.",
    ERR_PRIVATE_BROWSING: "You are in private/incognito mode, so this device cannot be saved. Open this link in regular Safari or Chrome (not incognito) and try again.",
    tea_cancel_mistaken_btn: "Cancel Mistaken",
    tea_cancel_mistaken_title: "Delete mistaken session opened today (Excluded from history)",
    stu_p2_pin_hint: "Auto-submits once all 4 digits are typed",
    stu_p2_pin_gps_banner_default: "GPS locked • Enter 4 digits on projector",
    tea_pin_proj_title: "ROUND 2 ATTENDANCE PIN (ROTATES EVERY 10S)",
    tea_pin_proj_title_attr: "Double-click to expand PIN full-screen",
    tea_pin_spot_hint: "Double-click PIN box for full-screen • Press Esc to exit",
    tea_hide_names: "Hide Names",
    tea_show_names: "Show Names",
    modal_confirmed_busy: "Confirmed — Processing...",
    ios_guard_apple_title: "Do not use iPhone \"Code Scanner\" (Auto-wipes storage)",
    ios_guard_apple_step1: "Tap the Safari icon at the bottom-right corner.",
    ios_guard_apple_step2: "Or copy link below and paste into Safari:",
    ios_guard_zalo_title: "Open in Chrome/Safari, not the Zalo / Messenger / Google Lens in-app browser",
    ios_guard_zalo_step1: "Tap ••• at top-right → select Open in Browser.",
    ios_guard_zalo_step2: "Or copy link below and paste into Safari / Chrome:",
    tea_session_closed_default: "SESSION CLOSED",
    tea_live_count_default: "0 / 0 Present",
    tea_pin10s_sub_default: "Next PIN in: 10s",
    tea_tab_all_default: "All (0)",
    tea_tab_present_default: "Present (0)",
    tea_tab_absent_default: "Absent (0)",
    tea_tab_suspect_default: "Suspect (0)",
    tea_round_p1: "Round 1",
    tea_round_p2: "Round 2",
    tea_round_final: "Final Result",
    tea_reg_gate_default: "Device Reg: OPEN",
    tea_rules_summary_default: "Attendance policy",
    sched_periods_window: "Periods {start}-{end} ({startTime} - {endTime})",
    sched_open_session_label: "{classId} — Attendance session is open",
    sched_google_cal_label: "Google Calendar: {classId} ({startTime} - {endTime})",
    sched_multiple_open_label: "{count} classes are currently open — Please select your class manually",
    sched_off_hours_label: "Off-schedule — Select class manually",
    gps_err_blocked_ios: "[LOCATION BLOCKED IN BROWSER] Tap the three-dots (•••) or Page Menu icon on the Safari address bar (or \"AA\" on older iOS) -> Website Settings -> Location -> Allow.",
    gps_err_blocked_other: "[LOCATION BLOCKED IN BROWSER] Tap the Tune/Sliders (or Lock) icon on the left of the address bar -> Permissions -> Location -> Allow.",
    perm_guide_ios_step1: "On Safari address bar: Tap ••• (or \"AA\") -> \"Website Settings\" -> \"Location\" -> \"Allow\".",
    perm_guide_ios_step2: "If still blocked: Open iPhone Settings -> Privacy & Security -> Location Services -> Safari Websites -> Select \"While Using the App\" & turn ON \"Precise Location\".",
    perm_guide_other_step1: "Tap the Tune/Sliders (or Lock) icon on the left of the address bar.",
    perm_guide_other_step2: "Select \"Permissions\" -> Turn ON \"Location\".",
    copy_browser_url_done: "LINK COPIED — PASTE IN SAFARI / CHROME",
    offline_bar_msg: "No internet connection. Changes cannot be saved until you are back online.",
    stu_pin_closed_left_browser: "PIN pad closed because you left the browser. Please check the projector and tap again.",
    stu_opt_session_open_tag: " [SESSION OPEN]",
    stu_bound_info_fmt: "{fullName} — Student ID: {studentId}",
    stu_hint_scheduled: "Scheduled class: {label}",
    stu_hint_multiple_open: "Multiple classes are currently open for attendance — Please select your class manually.",
    stu_hint_off_hours: "Outside scheduled hours — Please select a class section manually.",
    stu_hint_selected: "Selected class: {classId}",
    stu_group_you: "You",
    stu_group_header: "Assigned Discussion Group: Group #{num}",
    stu_group_header_makeup: "Discussion Group ({classId}): Group #{num}",
    stu_group_members_unit: "members",
    stu_att_ban_manual: "Marked ineligible for exam on official class sheet (Score: {score}/{base} • Equiv. absences: {equiv}x)",
    stu_att_ban_rule: "Score: {score}/{base} • Equivalent absences: {equiv}{limit} sessions (Exceeds permitted limit)",
    stu_att_ban_badge: "EXAM BANNED",
    stu_att_warn_text: "Score: {score}/{base} • Equiv. absences: {equiv}{limit} sessions — Near exam ban threshold!",
    stu_att_warn_badge: "WARNING",
    stu_att_late_deduct: "Late (-{deduct}pt)",
    stu_att_excused_deduct: "Excused (-{deduct}pt, {ratio}x)",
    stu_att_absent_deduct: "Absent (-{deduct}pt, 1x)",
    stu_att_score_label: "Attendance Score",
    stu_att_equiv_label: "Equiv. Absences",
    stu_att_empty_history: "No attendance sessions recorded yet.",
    stu_gps_apple_scanner_readout: "iPhone Code Scanner blocked (Open Safari)",
    stu_gps_inapp_readout: "In-app browser blocked (Open Safari/Chrome)",
    stu_gps_apple_scanner_err: "Do not use iPhone Code Scanner (auto-wipes storage). Please copy link above and open in Safari.",
    stu_gps_inapp_err: "Do not check in inside Zalo or Messenger. Please open your main browser (Safari, Chrome).",
    stu_gps_checking: "Checking GPS location...",
    stu_gps_invalid_readout: "Invalid GPS signal detected.",
    stu_gps_low_acc_readout: "GPS accuracy is low (±{acc}m) — Enable Precise Location",
    stu_gps_low_acc_warn: "Location is on, but accuracy is too coarse (±{acc}m). Please enable \"Precise Location\" in your browser/phone settings and turn on Wi-Fi.",
    stu_gps_low_acc_btn: "LOW ACC (±{acc}m)",
    stu_gps_ready_readout: "GPS ready (Accuracy ±{acc}m)",
    stu_gps_ok_btn: "GPS OK (±{acc}m)",
    stu_gps_perm_blocked: "Location permission blocked",
    stu_gps_weak_signal: "Weak GPS signal — Turn on Wi-Fi & Location",
    stu_onboard_enter_id: "Please enter your Student ID.",
    stu_onboard_confirm_title: "Confirm Device Link",
    stu_onboard_confirm_body: "Permanently bind this browser to Student ID [{id}]? Each phone/browser can only link to 1 Student ID.",
    stu_onboard_confirm_btn: "Confirm Link",
    stu_onboard_confirm_busy: "Confirmed — Linking...",
    stu_onboard_apple_scanner_err: "Do not link your device inside iPhone Code Scanner (auto-wipes storage). Please copy link above and open in Safari.",
    stu_onboard_inapp_err: "Please open in your main browser (Safari, Chrome, Edge), not inside Zalo or Messenger.",
    stu_onboard_verifying: "Verifying Student ID with server...",
    stu_onboard_net_err: "Cannot connect to server. Please check your network.",
    stu_onboard_linked_btn: "DEVICE LINKED",
    stu_onboard_custom_api_warn: "This link points to a custom server endpoint (different from the default server). Only confirm if this link was provided by your lecturer.",
    stu_pin_gps_banner_fmt: "GPS Locked{accPart} • Enter 4 digits on projector",
    stu_pin_no_paste: "Please type each digit directly from the projector (pasting is disabled).",
    stu_pin_locking_gps: "Locking live GPS before PIN entry...",
    stu_gps_invalid_short: "Invalid GPS signal.",
    stu_pin_gps_locked_readout: "GPS locked (±{acc}m) — Enter 4-digit PIN",
    stu_checkin_need_id: "Please enter and save your Student ID before checking in.",
    stu_checkin_need_class: "No class section selected. Please select your class above before checking in.",
    stu_checkin_inapp_err: "Do not check in inside Zalo or Messenger. Please open your registered browser.",
    stu_checkin_apple_err: "Do not check in inside iPhone Code Scanner (auto-wipes storage). Please copy link above and open in Safari.",
    stu_checkin_verifying_gps_readout: "Verifying live GPS location...",
    stu_checkin_submitting_status: "Verifying GPS location and submitting attendance...",
    stu_checkin_gps_ready_readout: "GPS ready (Accuracy ±{acc}m)",
    stu_checkin_net_retry_btn: "NETWORK ERROR — RETRY",
    stu_checkin_net_retry_status: "Network connection error, please try again.",
    stu_err_btn_closed: "SESSION IS CLOSED",
    stu_err_btn_out_of_range: "OUTSIDE CLASSROOM RADIUS",
    stu_err_btn_failed: "CHECK-IN NOT COMPLETED",
    stu_wrong_class_hint: "Attendance for {classId} is closed. Hint: {matchedId} is currently scheduled — please check your selected class.",
    stu_done_r2_btn: "CHECKED IN ROUND 2{timeSuffix}",
    stu_done_late_btn: "RECORDED LATE (L){timeSuffix}",
    stu_done_present_btn: "CHECKED IN PRESENT (P){timeSuffix}",
    tea_pin_spot_hint_active: "Double-click anywhere or press Esc to exit full-screen PIN",
    tea_pin_next_in: "Next PIN in: {sec}s",
    tea_reset_url_ok: "Restored default server URL.",
    tea_login_missing_token: "Please enter the login code (6 digits from menu 4) or your Master Key.",
    tea_login_verifying: "Verifying login code...",
    tea_login_verified_btn: "VERIFIED",
    tea_login_expired: "The login code has changed or expired. Please sign in again with the new code (menu 4).",
    tea_opt_open_tag: " [OPEN]",
    tea_reg_gate_status: "Device Reg: {state}",
    tea_reg_state_open: "OPEN",
    tea_reg_state_locked: "LOCKED",
    tea_hint_scheduled: "Scheduled class: {label}",
    tea_hint_off_hours: "Outside scheduled teaching hours — Select a class manually to open a make-up session.",
    tea_hint_selected: "Selected class: {classId}",
    tea_open_select_class_first: "Please select a class section from the dropdown above before opening an attendance session.",
    tea_makeup_warn_text: "[WARNING] Today ({date}) is NOT in the regular Sheet schedule for [{classId}].",
    tea_makeup_chk_label: "I confirm opening a MAKE-UP session for [{classId}] (Auto-add column {date} to schedule & Sheet)",
    tea_makeup_confirm_title: "Confirm Make-up Session",
    tea_makeup_confirm_btn: "Confirm Make-up Session",
    tea_open_busy: "Confirmed — Opening Session...",
    tea_open_confirm_title: "Open Attendance Session",
    tea_open_confirm_body: "Confirm opening Round 1 attendance session for class [{classId}] right now?",
    tea_open_confirm_btn: "Confirm Open",
    tea_r2_1tap_btn: "Round 2 Open: 1-Tap GPS (Tap to re-enable 10s PIN)",
    tea_completed_r1_r2: "Completed Round 1 & Round 2 Today",
    tea_reopen_p1_short: "Reopen P1 (+2m)",
    tea_badge_no_class: "NO CLASS SELECTED",
    tea_badge_no_session: "NO SESSION TODAY",
    tea_badge_r2_closed: "ROUND 2 CLOSED",
    tea_badge_r1_closed: "ROUND 1 CLOSED",
    tea_badge_r2_open: "ROUND 2 OPEN (VERIFICATION)",
    tea_badge_p1_present: "OPEN — RECORDING PRESENT (P)",
    tea_badge_p1_late: "OPEN — RECORDING LATE (L)",
    tea_adv_gps_hint_on: "Fallback mode enabled: System automatically determines fallback classroom center when lecturer device has no GPS.",
    tea_anchor_new_place: "New location - waiting for 3 students to confirm",
    tea_anchor_dual_pending: "Locating the class - waiting for 3 students to check in",
    tea_anchor_gps_suspect: "Several students were rejected at the same spot{distPart}. Lecturer GPS may be off.",
    tea_anchor_switch_fallback: "Switch to fallback location",
    tea_anchor_no_cluster: "No common student location cluster found yet.",
    tea_anchor_provisional: "Provisionally recorded: {count}",
    tea_anchor_reverted: "Returned to absent: {count}",
    tea_center_dist_gps: "Distance to device GPS: ",
    tea_select_class_first: "Please select a class section first.",
    tea_center_input_placeholder: "Paste coordinates or Google Maps link",
    tea_center_tz_label: "Time zone: {tz}",
    tea_center_map_err: "Map could not be loaded. Coordinates can still be pasted.",
    tea_center_no_gps: "Could not get device location.",
    tea_center_far_ack: "{dist} from the old center - press Confirm again to use it",
    tea_center_applied_session: "Applied to this session.",
    tea_center_saved: "Class center saved.",
    tea_center_err_no_session: "Open a session first",
    tea_start_need_class: "Please select a class section before opening an attendance session.",
    tea_start_locating: "Locating classroom and opening attendance session...",
    tea_start_hint_gps: "Default: Evaluated from Lecturer location (Accuracy ±{acc}m).",
    tea_start_hint_fallback: "Active: Fallback GPS location mode.",
    tea_start_opening: "Opening attendance session for {classId}...",
    tea_start_opened_btn: "SESSION OPENED",
    tea_start_opened_gps: "Opened session for {classId} (Evaluated from Lecturer location ±{acc}m).",
    tea_start_opened_fallback: "Opened session for {classId} (Fallback GPS location mode).",
    tea_start_err: "Unable to open attendance session.",
    tea_r2_mode_pin10: "10s Rotating PIN",
    tea_r2_mode_1tap: "1-Tap GPS",
    tea_r2_confirm_title: "Open Round 2 Check-In",
    tea_r2_confirm_body: "Open Round 2 check-in for [{classId}] ({mins} mins • {mode})? Note: Round 2 can only be opened once per class day.",
    tea_r2_confirm_btn: "Confirm Open Round 2",
    tea_r2_confirm_busy: "Confirmed — Opening Round 2...",
    tea_close_confirm_title: "Close Active Session",
    tea_close_confirm_body: "Close the active Round {round} attendance session for class [{classId}] right now?",
    tea_close_confirm_btn: "Close Session Now",
    tea_close_confirm_busy: "Confirmed — Closing...",
    tea_ctrl_extending: "Adding +2 minutes to session...",
    tea_ctrl_closing: "Closing attendance session...",
    tea_ctrl_deleting: "Deleting mistaken session...",
    tea_copy_err: "Could not copy the list to clipboard.",
    tea_pair_custom_api_warn: "This pairing link points to a custom server endpoint (different from the default server). Only confirm if this link is from your own Master Sheet.",
    tea_ctrl_extended_btn: "+2 MINS ADDED",
    tea_ctrl_extended_msg: "Extended attendance window by +2 minutes.",
    tea_ctrl_r2_opened_msg: "Opened Round 2 verification check-in ({mode}).",
    tea_ctrl_mode_pin10_msg: "Re-enabled 10s Rotating PIN for Round 2.",
    tea_ctrl_mode_1tap_msg: "Switched Round 2 to 1-Tap GPS (No PIN required). Previous PIN check-ins are preserved.",
    tea_ctrl_closed_btn: "SESSION CLOSED",
    tea_ctrl_closed_msg: "Closed attendance session for {classId}.",
    tea_ctrl_deleted_btn: "SESSION DELETED",
    tea_ctrl_deleted_msg: "Cancelled and removed the mistaken session for {classId}.",
    tea_cancel_no_session: "No recent session found to cancel for this class.",
    tea_cancel_confirm_title: "Cancel Mistaken Session",
    tea_cancel_confirm_body: "Are you sure you want to CANCEL and DELETE session [{label}] of class [{classId}]? This session will be completely removed from history and students will not be marked absent.",
    tea_cancel_confirm_btn: "Delete Mistaken Session",
    tea_cancel_confirm_busy: "Confirmed — Deleting...",
    tea_suspect_dup_reason: "Duplicate device or coordinates with {id}",
    tea_roster_select_class: "Please select a class section to view the student roster.",
    tea_tab_all_fmt: "All ({count})",
    tea_tab_present_fmt: "Present ({count})",
    tea_tab_absent_fmt: "Absent ({count})",
    tea_tab_suspect_fmt: "Suspect ({count})",
    tea_roster_hidden_msg: "Student roster is hidden on projector (Type a name or Student ID in the search box above for quick attendance).",
    tea_suspect_banner: "[VERIFICATION ALERT] Detected {count} technical anomaly case(s) (duplicate hardware fingerprint, identical coordinates, or GPS tampering).",
    tea_roster_no_match: "No students match the current filter.",
    tea_roster_readonly_title: "Final Result tab is read-only. Switch to Round 1 or Round 2 tab to mark manually.",
    tea_suspect_tag: "SUSPECT",
    tea_mark_p_title: "Mark Present (P)",
    tea_mark_l_title: "Mark Late (L)",
    tea_mark_e_title: "Mark Excused (E)",
    tea_mark_dash_title: "Revoke attendance (-)",
    tea_unlock_title: "Reset device lock",
    tea_unlock_unbound_title: "Student has not linked a device",
    tea_unlock_btn: "Unlock",
    tea_quick_marked_p: "Marked PRESENT (P) for {name} ({id}).",
    tea_copy_none: "No present (P/L) students to copy yet.",
    tea_copy_done_btn: "COPIED ({count})",
    tea_copy_done_msg: "Copied {count} present/late (P/L) students from Final Result.",
    tea_spot_none: "No students have checked in during this session yet.",
    tea_spot_reset_btn: "Reset",
    tea_spot_called_hdr: "Called {called} / {total} present students",
    tea_spot_meta: "Final Status: {status} • Checked in at: {time}",
    tea_spot_modal_title: "Random Student Call",
    tea_spot_revoke_btn: "Revoke & Lock (-)",
    tea_spot_revoked_msg: "Revoked attendance and locked re-submission in this session for {name}.",
    tea_spot_revoke_busy: "Confirmed — Revoking...",
    tea_spot_next_btn: "Call Next",
    tea_left_tag: "Left",
    tea_left_mark_title: "Mark left early (keeps attendance score, excludes from today's call & groups)",
    tea_left_unmark_title: "Clear left-early mark",
    tea_spot_left_btn: "Left Early",
    tea_spot_left_msg: "Excluded {name} from today's call and groups (score kept).",
    tea_spot_guest_tag: "Make-up · {homeClassId}",
    tea_progress_title: "Course Progress:",
    tea_progress_unit: "sessions",
    tea_hist_search_placeholder: "Search student name or ID...",
    tea_hist_modal_title: "Attendance Calendar & History — {classId}",
    tea_hist_loading: "Loading history...",
    tea_hist_months: "January|February|March|April|May|June|July|August|September|October|November|December",
    tea_hist_weekdays: "Mon|Tue|Wed|Thu|Fri|Sat|Sun",
    tea_hist_month_title_fmt: "{month} {year}",
    tea_hist_cell_done_title: "Session B{num} ({date}): {present}/{total} Present",
    tea_hist_cell_off_title: "No session opened on {date} (Holiday / Rescheduled)",
    tea_hist_off: "Off",
    tea_hist_cell_sched_title: "Scheduled Session #{num} ({date})",
    tea_hist_legend_done: "Attended",
    tea_hist_legend_sched: "Scheduled",
    tea_hist_empty: "No attendance sessions recorded for this class yet.",
    tea_hist_showing_all: "Showing all {count} completed sessions",
    tea_hist_no_match: "No matching attendance records found.",
    tea_past_confirm_title: "Confirm Past-Session Change",
    tea_past_confirm_body: "Confirm changing {date} for {name}: {oldSt} -> {newSt}?",
    tea_past_confirm_btn: "Confirm Change",
    tea_past_confirm_busy: "Confirmed — Saving...",
    tea_past_updated: "Updated session {dayKey} -> {status} for {id}.",
    tea_grp_per_group: "per group",
    tea_grp_box_title: "Group #{num}",
    tea_grp_idle_hint: "No groups created yet ({count} students). Pick group size and press Split Groups below.",
    tea_grp_start_btn: "Split Groups",
    tea_grp_size_pending_note: "Selected {size} per group — press Split Again to apply",
    tea_grp_note_full: "No active check-ins yet — splitting all {count} students on roster",
    tea_grp_note_present: "Splitting {count} present students into {groups} groups",
    tea_grp_guest_badge: "Make-up",
    tea_grp_none_remaining: "All checked-in students are marked as left early.",
    tea_grp_clear_btn: "Clear Sent Groups",
    tea_grp_clear_title: "Clear Sent Classroom Groups",
    tea_grp_clear_body: "Remove the published discussion groups from student phones?",
    tea_grp_clear_confirm: "Clear Groups",
    tea_grp_clear_busy: "Confirmed — Clearing...",
    tea_grp_need_roster: "Please select a class with students first.",
    tea_grp_modal_title: "Classroom Group Maker",
    tea_grp_send_btn: "Send Groups to Student Phones",
    tea_grp_send_busy: "Confirmed — Sending Groups...",
    tea_grp_reshuffle_btn: "Split Again",
    tea_grp_cleared_msg: "Cleared classroom groups.",
    tea_grp_sent_msg: "Published {count} groups to students' phones.",
    tea_grp_send_err: "Could not send groups. Check your connection and try again.",
    tea_live_count_fmt: "{present} / {total} Present",
    tea_live_count_with_guests_fmt: "{present} / {total} Present (+{guests} make-up)",
    tea_live_inclass_both_fmt: "In class: {inClass} ({home} main + {guests} make-up) · {makeupOut} made up elsewhere",
    tea_live_inclass_guests_fmt: "In class: {inClass} ({home} main + {guests} make-up)",
    tea_live_inclass_out_fmt: "In class: {home} main · {makeupOut} made up elsewhere",
    tea_roster_makeup_badge: "(Make-up in {classId})",
    tea_roster_makeup_badge_short: "(Make-up)",
    tea_roster_makeup_badge_title: "Auto-credited from make-up attendance in class {classId}",
    tea_mark_no_session_today: "No attendance session opened today yet. Please open a session first (or click History to edit a past session).",
    tea_undo_absent_label: "Absent / revoked",
    tea_undo_marked: "Marked {name}: {label}",
    tea_undo_btn: "Undo",
    tea_mark_update_err: "Error updating status.",
    tea_unlock_suspect_line: "\nSuspected cheating — unlock the old way only.",
    tea_unlock_confirm_title: "Confirm Device Unlock",
    tea_unlock_confirm_body: "Clear the bound device for {label} so they can re-link on their phone?",
    tea_unlock_confirm_btn: "Unlock Device",
    tea_unlock_confirm_busy: "Confirmed — Unlocking...",
    tea_unlocked_btn: "UNLOCKED",
    tea_unlock_bound_pending: " Bound to the waiting device.",
    tea_unlock_not_auto: " Not auto-bound: ",
    tea_unlock_reason_NO_PENDING: "no waiting device",
    tea_unlock_reason_SUSPECT: "suspected",
    tea_unlock_reason_OLD_DEVICE_USED: "old device already checked in",
    tea_unlock_reason_HASH_TAKEN: "device belongs to another student",
    tea_unlock_err: "Unable to unlock device.",
    tea_reg_updating: "Updating device registration gate...",
    tea_reg_updated: "Updated new device registration gate status.",
    tea_sync_syncing_btn: "Syncing...",
    tea_sync_progress: "Checking Drive rosters and syncing attendance to Google Sheet...",
    tea_sync_done_btn: "SYNCED",
    tea_sync_added_msg: "Added {count} new student(s) from Drive{names} and synced Google Sheet.",
    tea_sync_done_msg: "Successfully synced attendance data to Google Sheet.",
    tea_rules_custom: "Custom",
    tea_rules_summary_prefix: "Attendance policy: ",
    tea_rules_mode_BOTH: "By absences or by score",
    tea_rules_mode_ABSENCES: "By absences only",
    tea_rules_mode_SCORE: "By score only",
    tea_rules_mode_OFF: "No exam ban",
    tea_rules_policy: "Policy",
    tea_rules_edit_details: "Edit details",
    tea_rules_ban_mode: "Exam ban rule",
    tea_rules_ban_abs: "Ban when absences exceed",
    tea_rules_unit_count: "sessions",
    tea_rules_unit_pct: "% of total",
    tea_rules_advanced: "Advanced",
    tea_rules_save_btn: "Save policy",
    tea_rules_share_title: "Share my policy",
    tea_rules_export_btn: "Export file",
    tea_rules_import_btn: "Import file",
    tea_rules_no_change: "No student changes status.",
    tea_rules_changes_count: "{count} student(s) will change status",
    tea_rules_range_hint: " (allowed {min} to {max})",
    tea_rules_invalid_prefix: "Invalid value: ",
    tea_rules_not_saved: ". Nothing was saved.",
    tea_rules_saved: "Attendance policy saved.",
    tea_rules_saved_tail: " {count} student(s) changed status.",
    tea_rules_save_err: "Could not save the policy. Try again.",
    tea_rules_export_err: "Export failed.",
    tea_rules_import_invalid: "This is not a valid CCS policy file.",
    tea_rules_import_ok: "Policy loaded. Review the preview, then press Save.",
    tea_rules_import_err: "Could not read the file.",
    tea_rules_field_baseScore: "Base score",
    tea_rules_field_deductA: "Deduct per absence",
    tea_rules_field_deductL: "Deduct per late",
    tea_rules_field_deductE: "Deduct per excused",
    tea_rules_field_eToAbsence: "One excused counts as … absences",
    tea_rules_field_totalSessions: "Total sessions",
    tea_rules_field_banScoreBelow: "Ban when score below",
    tea_rules_field_warnAbsMargin: "Warn within (absences)",
    tea_rules_field_warnScoreMargin: "Warn within (points)",
    stu_makeup_title: "Class Schedule & Make-up",
    stu_makeup_subtitle: "Check updated rooms and make-up sessions",
    stu_makeup_refresh_btn: "Refresh",
    stu_makeup_tab_find: "Find Make-up",
    stu_makeup_tab_all: "All Classes",
    aria_makeup_tablist: "Make-up schedule views",
    aria_makeup_class: "Filter by class section",
    stu_makeup_acc_absent_badge: "Absent",
    stu_makeup_acc_none_left: "No make-up left",
    stu_makeup_acc_none_detail: "No other classes have an upcoming session for this lesson.",
    stu_makeup_acc_no_upcoming: "No upcoming make-up sessions scheduled.",
    stu_makeup_step1_own: "Your main class",
    stu_makeup_step1_pick: "Choose your main class",
    stu_makeup_step2_pick: "Pick the session you missed or will miss",
    stu_makeup_step2_more: "Show {count} more upcoming sessions",
    stu_makeup_step2_less: "Show fewer sessions",
    stu_makeup_step3_title: "Make-up classes available",
    stu_makeup_step3_count: "{count} options",
    stu_makeup_step3_count_one: "1 option",
    stu_makeup_cal_prev: "Previous month",
    stu_makeup_cal_next: "Next month",
    stu_makeup_cal_today: "Today",
    stu_makeup_cal_legend_own: "Your class",
    stu_makeup_cal_legend_other: "Other classes",
    stu_makeup_cal_legend_off: "No class",
    stu_makeup_cal_day_count: "{count} sessions",
    stu_makeup_cal_day_count_one: "1 session",
    stu_makeup_cal_day_empty: "No classes scheduled on this day.",
    stu_makeup_class_all: "All classes",
    stu_makeup_loading: "Loading rooms and lesson schedule...",
    stu_makeup_empty: "No make-up schedule published yet.",
    stu_makeup_err: "Could not load make-up schedule. Tap Refresh to retry.",
    stu_makeup_no_match: "No sessions match the current filter.",
    stu_makeup_updated_at: "Rooms updated: {time}",
    stu_makeup_badge_own: "Your class",
    stu_makeup_badge_today: "Today",
    stu_makeup_status_off: "No class",
    stu_makeup_status_pending: "Room TBA",
    stu_makeup_status_online: "Online",
    stu_makeup_status_changed: "Room changed: {room}",
    stu_makeup_room_tba: "Room TBA",
    stu_makeup_slot_label: "Periods {slot}",
    stu_makeup_view_btn: "Find make-up",
    stu_makeup_no_lesson_tag: "Lesson unlisted",
    stu_session_warn_mismatch: "Device session needs re-verification on next open check-in. Keep using your original browser.",
    stu_ios_homescreen_tip: "iPhone: Tap Share -> Add to Home Screen so Safari keeps your link after a 7-day break.",
    stu_ios_homescreen_dismiss: "Got it",
    stu_makeup_offline_cached: "Showing cached offline schedule (server unreachable).",
    stu_makeup_room_src_err: "External room feed unavailable; showing base schedule rooms.",
    stu_makeup_open_badge: "Sibling class session open",
    stu_makeup_mode_toggle: "Check in for make-up in {hostClassId}",
    stu_makeup_mode_toggle_multi: "Check in for make-up in another open class",
    stu_makeup_host_label: "Host class you are attending:",
    aria_makeup_host_select: "Select host class for make-up",
    stu_makeup_credit_auto: "Today's lesson: {lesson} -> Credits {homeClassId} ({homeDate})",
    stu_makeup_credit_future: "Today's lesson: {lesson} -> Advance make-up for {homeClassId} ({homeDate})",
    stu_makeup_target_date_label: "Choose date to make up in {homeClassId}:",
    stu_makeup_target_date_empty: "-- Select missed / target date --",
    aria_makeup_target_date: "Select home-class date to make up",
    stu_makeup_checkin_btn: "MAKE-UP CHECK-IN ({hostClassId})",
    stu_makeup_checkin_r2_btn: "MAKE-UP ROUND 2 ({hostClassId})",
    stu_makeup_done_btn: "MAKE-UP RECORDED • {hostClassId}",
    stu_makeup_need_target_date: "Please select the home-class date to make up before checking in.",
    tea_makeup_guests_title: "Make-up guests from other classes ({count})",
    tea_makeup_guest_from: "From {homeClassId} · for {homeDate}",
    tea_makeup_guest_p2_wait: "Awaiting P2",
    tea_makeup_guest_future: "Advance",
    tea_makeup_guest_revoked: "Revoked",
    tea_makeup_guest_reverted: "Missed P2",
    tea_makeup_revoke_btn: "Revoke",
    tea_makeup_revoke_confirm_title: "Revoke make-up check-in?",
    tea_makeup_revoke_confirm_body: "Revoke make-up attendance for {name} ({id}) from {homeClassId} ({homeDate})? Any credited mark in their home class will be reverted.",
    tea_makeup_revoke_confirm_btn: "Confirm Revoke",
    tea_makeup_revoke_done: "Revoked make-up record for {id}.",
    stu_makeup_pending_banner: "Advance make-up recorded: {dates} (auto-credited on class day)",
    stu_makeup_pending_row_badge: "Advance ({status} · {hostClassId})",
    tea_add_makeup_btn: "+ Make-up",
    tea_manual_makeup_title: "Record Make-up Student Manually",
    tea_manual_makeup_sid_label: "Student ID",
    tea_manual_makeup_sid_placeholder: "Enter student ID from another class...",
    tea_manual_makeup_lookup_btn: "Look up",
    tea_manual_makeup_searching: "Looking up student...",
    tea_manual_makeup_found: "{name} ({id})",
    tea_manual_makeup_home_label: "Student's home class",
    tea_manual_makeup_date_label: "Home-class date to credit",
    tea_manual_makeup_date_auto: "Suggested for today's lesson",
    tea_manual_makeup_date_absent: "Missed session",
    tea_manual_makeup_date_upcoming: "Upcoming (advance make-up)",
    tea_manual_makeup_date_custom_opt: "Pick another date...",
    tea_manual_makeup_custom_date_label: "Custom home-class date",
    tea_manual_makeup_status_legend: "Attendance status",
    tea_manual_makeup_status_p: "Present (P)",
    tea_manual_makeup_status_l: "Late (L)",
    tea_manual_makeup_note_label: "Note (optional)",
    tea_manual_makeup_note_placeholder: "e.g., Phone battery dead / GPS issue...",
    tea_manual_makeup_save_btn: "Record Make-up",
    tea_manual_makeup_need_lookup: "Please look up a valid student ID before saving.",
    tea_manual_makeup_need_date: "Please choose the target home-class date.",
    tea_manual_makeup_saved: "Recorded make-up ({status}) for {name} ({id}) -> {homeClassId} on {homeDate}.",
    tea_manual_makeup_diff_group_tag: "different course group",
    stu_wd_0: "Sun",
    stu_wd_1: "Mon",
    stu_wd_2: "Tue",
    stu_wd_3: "Wed",
    stu_wd_4: "Thu",
    stu_wd_5: "Fri",
    stu_wd_6: "Sat"
  }
};

function getUiLang_() {
  return (typeof currentLang !== 'undefined' && currentLang === 'en') ? 'en' : 'vi';
}

function t(key, params = {}) {
  const lang = getUiLang_();
  const hasDictEntry = Boolean((I18N[lang] && I18N[lang][key] !== undefined) || (I18N.vi && I18N.vi[key] !== undefined));
  let tpl = (I18N[lang] && I18N[lang][key] !== undefined)
    ? I18N[lang][key]
    : (I18N.vi && I18N.vi[key] !== undefined ? I18N.vi[key] : String(key || ''));
  if (params && typeof params === 'object') {
    Object.keys(params).forEach(k => {
      tpl = tpl.replace(new RegExp('\\{' + k + '\\}', 'g'), params[k] === undefined || params[k] === null ? '' : String(params[k]));
    });
  }
  if (hasDictEntry) {
    return String(tpl).replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, '');
  }
  return typeof stripRemainingEmojis === 'function' ? stripRemainingEmojis(tpl) : tpl;
}

/**
 * ============================================================================
 * 2. STORAGE, DATA MIGRATION (PRESERVING USER DATA) & FINGERPRINT
 * ============================================================================
 */
function safeGetLocal(key, fallback = null) {
  try {
    const val = localStorage.getItem(key);
    return val !== null ? val : fallback;
  } catch (e) {
    return fallback;
  }
}

function safeSetLocal(key, val) {
  try { localStorage.setItem(key, val); } catch (e) {}
}

function safeRemoveLocal(key) {
  try { localStorage.removeItem(key); } catch (e) {}
}

function safeGetSession(key, fallback = null) {
  try {
    const val = sessionStorage.getItem(key);
    return val !== null ? val : fallback;
  } catch (e) {
    return fallback;
  }
}

function safeSetSession(key, val) {
  try { sessionStorage.setItem(key, val); } catch (e) {}
}

function safeRemoveSession(key) {
  try { sessionStorage.removeItem(key); } catch (e) {}
}

function safeGetCookie(key, fallback = '') {
  try {
    const target = encodeURIComponent(key) + '=';
    const parts = (document.cookie || '').split(';');
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i].trim();
      if (part.indexOf(target) === 0) {
        return decodeURIComponent(part.substring(target.length));
      }
    }
  } catch (e) {}
  return fallback;
}

function safeSetCookie(key, val, days = 365) {
  try {
    const maxAge = Math.max(60, Math.round(days * 86400));
    document.cookie = `${encodeURIComponent(key)}=${encodeURIComponent(String(val || ''))}; path=/; max-age=${maxAge}; SameSite=Lax`;
  } catch (e) {}
}

const CCS_IDB_NAME = 'CCS_Security_Vault_v1';
const CCS_IDB_STORE = 'kv';
const CCS_IDB_TIMEOUT_MS = 1500;
let ccsVaultReadyPromise = null;

function withIdbTimeout_(promise, ms, fallbackVal, onTimeout) {
  let timer = null;
  const timeoutPromise = new Promise((resolve) => {
    timer = setTimeout(() => {
      timer = null;
      if (typeof onTimeout === 'function') {
        try { onTimeout(); } catch (e) {}
      }
      resolve(fallbackVal);
    }, ms);
  });
  return Promise.race([
    Promise.resolve(promise).then(
      (val) => { if (timer !== null) { clearTimeout(timer); timer = null; } return val; },
      () => { if (timer !== null) { clearTimeout(timer); timer = null; } return fallbackVal; }
    ),
    timeoutPromise
  ]);
}

function openCcsIdb_() {
  return new Promise((resolve) => {
    let settled = false;
    let timer = setTimeout(() => {
      timer = null;
      if (!settled) {
        settled = true;
        resolve(null);
      }
    }, CCS_IDB_TIMEOUT_MS);
    const finish = (db) => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      if (settled) {
        if (db) { try { db.close(); } catch (e) {} }
        return;
      }
      settled = true;
      resolve(db);
    };
    try {
      if (typeof indexedDB === 'undefined' || !indexedDB) return finish(null);
      const req = indexedDB.open(CCS_IDB_NAME, 1);
      req.onupgradeneeded = () => {
        try {
          const db = req.result;
          if (!db.objectStoreNames.contains(CCS_IDB_STORE)) {
            db.createObjectStore(CCS_IDB_STORE);
          }
        } catch (e) {}
      };
      req.onsuccess = () => finish(req.result || null);
      req.onerror = () => finish(null);
      req.onblocked = () => finish(null);
    } catch (e) {
      finish(null);
    }
  });
}

async function readCcsIdbVault_() {
  const db = await openCcsIdb_();
  if (!db) return null;
  let closed = false;
  const closeDb = () => {
    if (!closed) {
      closed = true;
      try { db.close(); } catch (e) {}
    }
  };
  return withIdbTimeout_(new Promise((resolve) => {
    let done = false;
    const finish = (val) => {
      if (done) return;
      done = true;
      closeDb();
      resolve(val);
    };
    try {
      const tx = db.transaction(CCS_IDB_STORE, 'readonly');
      const store = tx.objectStore(CCS_IDB_STORE);
      const out = {};
      const keys = ['cc_device_cred', 'cc_student_profiles', 'cc_active_inst', 'cc_lang'];
      let pending = keys.length;
      tx.oncomplete = () => finish(out);
      tx.onerror = () => finish(null);
      tx.onabort = () => finish(null);
      keys.forEach((k) => {
        try {
          const r = store.get(k);
          r.onsuccess = () => {
            if (r.result !== undefined && r.result !== null) out[k] = r.result;
            if (--pending === 0) finish(out);
          };
          r.onerror = () => {
            if (--pending === 0) finish(out);
          };
        } catch (e) {
          if (--pending === 0) finish(out);
        }
      });
    } catch (e) {
      finish(null);
    }
  }), CCS_IDB_TIMEOUT_MS, null, closeDb);
}

async function writeCcsIdbVault_(entriesObj) {
  if (!entriesObj || typeof entriesObj !== 'object') return false;
  const db = await openCcsIdb_();
  if (!db) return false;
  let closed = false;
  const closeDb = () => {
    if (!closed) {
      closed = true;
      try { db.close(); } catch (e) {}
    }
  };
  return withIdbTimeout_(new Promise((resolve) => {
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      closeDb();
      resolve(ok);
    };
    try {
      const tx = db.transaction(CCS_IDB_STORE, 'readwrite');
      const store = tx.objectStore(CCS_IDB_STORE);
      Object.keys(entriesObj).forEach((k) => {
        if (entriesObj[k] !== undefined && entriesObj[k] !== null) {
          store.put(entriesObj[k], k);
        }
      });
      tx.oncomplete = () => finish(true);
      tx.onerror = () => finish(false);
      tx.onabort = () => finish(false);
    } catch (e) {
      finish(false);
    }
  }), CCS_IDB_TIMEOUT_MS, false, closeDb);
}

function buildCompactStudentProfileCookie_(instId, p) {
  if (!instId || !p || !p.studentId) return '';
  try {
    return JSON.stringify({
      i: String(instId),
      s: String(p.studentId),
      n: String(p.fullName || p.studentId),
      l: String(p.lecturerName || DEFAULT_LECTURER_NAME),
      a: normalizeApiUrl(p.apiUrl),
      c: Array.isArray(p.enrolledClasses)
        ? p.enrolledClasses.slice(0, 12).map(x => ({
            id: String(x.classId || ''),
            nm: String(x.className || x.classId || '').slice(0, 48)
          }))
        : []
    });
  } catch (e) {
    return '';
  }
}

function restoreProfilesFromCompactCookie_() {
  try {
    const raw = safeGetCookie('cc_stu_min_profile', '');
    if (!raw) return null;
    const m = JSON.parse(raw);
    if (!m || !m.i || !m.s) return null;
    const restored = {};
    restored[m.i] = {
      installationId: m.i,
      lecturerName: m.l || DEFAULT_LECTURER_NAME,
      apiUrl: normalizeApiUrl(m.a),
      studentId: m.s,
      fullName: m.n || m.s,
      enrolledClasses: Array.isArray(m.c)
        ? m.c.filter(x => x && x.id).map(x => ({
            classId: x.id,
            className: x.nm || x.id
          }))
        : []
    };
    return { activeInst: m.i, profiles: restored };
  } catch (e) {
    return null;
  }
}

function ensureDeviceVaultReady() {
  if (ccsVaultReadyPromise) return ccsVaultReadyPromise;
  let timedOut = false;
  const currentPromise = withIdbTimeout_((async () => {
    try {
      const idbData = await withIdbTimeout_(readCcsIdbVault_(), CCS_IDB_TIMEOUT_MS, null);
      if (timedOut || !idbData || typeof idbData !== 'object') {
        if (ccsVaultReadyPromise === currentPromise) ccsVaultReadyPromise = null;
        return false;
      }
      const idbCred = typeof idbData.cc_device_cred === 'string' ? idbData.cc_device_cred.trim() : '';
      const curLocalCred = safeGetLocal('cc_device_cred', '');
      const curCookieCred = safeGetCookie('cc_device_cred', '');

      // Anti-cheat & anti-loss: If IndexedDB already holds an established credential, always restore it
      if (idbCred && idbCred.length >= 20) {
        if (curLocalCred !== idbCred || curCookieCred !== idbCred) {
          safeSetLocal('cc_device_cred', idbCred);
          safeSetCookie('cc_device_cred', idbCred, 365);
          window._ccsCredGeneratedFresh = false;
        }
      } else if (!timedOut) {
        const activeCred = (curLocalCred && curLocalCred.length >= 20)
          ? curLocalCred
          : ((curCookieCred && curCookieCred.length >= 20) ? curCookieCred : getOrCreateDeviceCredential());
        safeSetLocal('cc_device_cred', activeCred);
        safeSetCookie('cc_device_cred', activeCred, 365);
        await withIdbTimeout_(writeCcsIdbVault_({ cc_device_cred: activeCred }), CCS_IDB_TIMEOUT_MS, false);
      }

      if (timedOut) {
        if (ccsVaultReadyPromise === currentPromise) ccsVaultReadyPromise = null;
        return false;
      }

      // Cross-heal student profiles between localStorage, Cookie, and IndexedDB
      const localProfiles = getStudentProfiles();
      const localInstIds = Object.keys(localProfiles);
      if (localInstIds.length === 0 && idbData.cc_student_profiles) {
        try {
          const parsedIdbProfiles = typeof idbData.cc_student_profiles === 'string'
            ? JSON.parse(idbData.cc_student_profiles)
            : idbData.cc_student_profiles;
          const idbKeys = parsedIdbProfiles && typeof parsedIdbProfiles === 'object' ? Object.keys(parsedIdbProfiles) : [];
          if (idbKeys.length > 0 && !timedOut) {
            const actInst = idbData.cc_active_inst && parsedIdbProfiles[idbData.cc_active_inst]
              ? idbData.cc_active_inst
              : idbKeys[0];
            safeSetLocal('cc_student_profiles', JSON.stringify(parsedIdbProfiles));
            safeSetLocal('cc_active_inst', actInst);
            const compact = buildCompactStudentProfileCookie_(actInst, parsedIdbProfiles[actInst]);
            if (compact) safeSetCookie('cc_stu_min_profile', compact, 365);
            if (typeof renderStudentCourseSelectors === 'function') {
              renderStudentCourseSelectors();
            }
          }
        } catch (e) {}
      } else if (localInstIds.length > 0 && !timedOut) {
        const actInst = safeGetLocal('cc_active_inst', localInstIds[0]) || localInstIds[0];
        const compact = buildCompactStudentProfileCookie_(actInst, localProfiles[actInst]);
        if (compact) safeSetCookie('cc_stu_min_profile', compact, 365);
        await withIdbTimeout_(writeCcsIdbVault_({
          cc_device_cred: getOrCreateDeviceCredential(),
          cc_student_profiles: JSON.stringify(localProfiles),
          cc_active_inst: actInst
        }), CCS_IDB_TIMEOUT_MS, false);
      }

      // Cross-heal UI language preference between localStorage, Cookie, and IndexedDB
      if (!timedOut) {
        const idbLang = (idbData.cc_lang === 'en' || idbData.cc_lang === 'vi') ? idbData.cc_lang : '';
        const storedLang = readPersistedUiLang_();
        const langTouched = Boolean(typeof window !== 'undefined' && window._ccsLangTouchedThisSession);
        if (!storedLang && idbLang && !langTouched) {
          setUiLang_(idbLang, { persist: true, writeIdb: false, markTouched: false });
        } else if (storedLang && storedLang !== idbLang) {
          safeSetCookie('cc_lang', storedLang, 365);
          await withIdbTimeout_(writeCcsIdbVault_({ cc_lang: storedLang }), CCS_IDB_TIMEOUT_MS, false);
        }
      }
    } catch (e) {
      if (ccsVaultReadyPromise === currentPromise) ccsVaultReadyPromise = null;
      return false;
    }
    return true;
  })(), CCS_IDB_TIMEOUT_MS, false, () => {
    timedOut = true;
    if (ccsVaultReadyPromise === currentPromise) ccsVaultReadyPromise = null;
  });
  ccsVaultReadyPromise = currentPromise;
  return currentPromise;
}

async function detectPrivateBrowsingMode() {
  try {
    const testKey = '__ccs_storage_test__';
    localStorage.setItem(testKey, '1');
    const readBack = localStorage.getItem(testKey);
    localStorage.removeItem(testKey);
    if (readBack !== '1') {
      return { isPrivate: true, reason: 'LOCALSTORAGE_BLOCKED' };
    }
  } catch (e) {
    return { isPrivate: true, reason: 'LOCALSTORAGE_THROW' };
  }

  return { isPrivate: false, reason: '' };
}

function normalizeApiUrl(url) {
  const clean = String(url || '').trim();
  if (
    !clean ||
    LEGACY_LECTURER_APIS.includes(clean) ||
    !clean.startsWith('https://script.google.com/macros/s/') ||
    !clean.endsWith('/exec')
  ) {
    return DEFAULT_LECTURER_API;
  }
  return clean;
}

/**
 * Preserves 100% of existing student & lecturer profiles while normalizing URLs
 * and stripping the obsolete test sample class `ENG101_G1`.
 */
function migrateStoredUrls() {
  const profiles = getStudentProfiles();
  let changed = false;
  Object.keys(profiles).forEach(k => {
    const p = profiles[k];
    const norm = normalizeApiUrl(p.apiUrl);
    if (p.apiUrl !== norm) {
      p.apiUrl = norm;
      changed = true;
    }
    if (Array.isArray(p.enrolledClasses)) {
      const filtered = p.enrolledClasses.filter(
        c => c && !REMOVED_SAMPLE_CLASSES.includes(String(c.classId || '').trim().toUpperCase())
      );
      if (filtered.length !== p.enrolledClasses.length) {
        p.enrolledClasses = filtered;
        changed = true;
      }
    }
  });
  if (changed) safeSetLocal('cc_student_profiles', JSON.stringify(profiles));

  const tAuth = getTeacherAuth();
  if (tAuth) {
    const norm = normalizeApiUrl(tAuth.apiUrl);
    if (tAuth.apiUrl !== norm) {
      tAuth.apiUrl = norm;
      if (tAuth.persistence === 'SESSION') safeSetSession('cc_teacher_auth', JSON.stringify(tAuth));
      else safeSetLocal('cc_teacher_auth', JSON.stringify(tAuth));
    }
  }

  try {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.getRegistrations().then(regs => {
        (regs || []).forEach(r => r.unregister());
      });
    }
    if (window.caches && typeof window.caches.keys === 'function') {
      window.caches.keys().then(keys => {
        (keys || []).forEach(k => window.caches.delete(k));
      });
    }
  } catch (e) {}
}

function readPersistedUiLang_() {
  const ls = String(safeGetLocal('cc_lang', '') || '').trim().toLowerCase();
  if (ls === 'en' || ls === 'vi') return ls;
  const ck = String(safeGetCookie('cc_lang', '') || '').trim().toLowerCase();
  if (ck === 'en' || ck === 'vi') {
    safeSetLocal('cc_lang', ck);
    return ck;
  }
  return '';
}

function persistUiLang_(lang, writeIdb = true) {
  const norm = lang === 'en' ? 'en' : 'vi';
  safeSetLocal('cc_lang', norm);
  safeSetCookie('cc_lang', norm, 365);
  if (writeIdb && typeof writeCcsIdbVault_ === 'function') {
    try { writeCcsIdbVault_({ cc_lang: norm }); } catch (e) {}
  }
}

let currentLang = (function initCurrentLang_() {
  const saved = readPersistedUiLang_();
  if (saved) {
    safeSetCookie('cc_lang', saved, 365);
    return saved;
  }
  return 'vi';
})();
let currentMode = 'STUDENT';

function getOrCreateDeviceCredential() {
  let cred = safeGetLocal('cc_device_cred', '');
  const cookieCred = safeGetCookie('cc_device_cred', '');
  if ((!cred || cred.length < 20) && cookieCred && cookieCred.length >= 20) {
    cred = cookieCred;
    safeSetLocal('cc_device_cred', cred);
    window._ccsCredGeneratedFresh = false;
  }
  if (!cred || cred.length < 20) {
    const arr = new Uint8Array(24);
    window.crypto.getRandomValues(arr);
    cred = 'CRED_' + Array.from(arr, b => ('0' + b.toString(16)).slice(-2)).join('');
    safeSetLocal('cc_device_cred', cred);
    window._ccsCredGeneratedFresh = true;
  }
  safeSetCookie('cc_device_cred', cred, 365);
  return cred;
}

function getHardwareFingerprint() {
  try {
    const scr = window.screen || {};
    const nav = window.navigator || {};
    let glRenderer = '';
    try {
      const canvas = document.createElement('canvas');
      const gl = canvas.getContext('webgl') || canvas.getContext('experimental-webgl');
      if (gl) {
        const dbg = gl.getExtension('WEBGL_debug_renderer_info');
        if (dbg) glRenderer = gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '';
      }
    } catch (e) {}

    return [
      nav.platform || '',
      scr.width + 'x' + scr.height,
      scr.colorDepth || '',
      window.devicePixelRatio || 1,
      nav.hardwareConcurrency || '',
      nav.deviceMemory || '',
      Intl.DateTimeFormat().resolvedOptions().timeZone || '',
      glRenderer
    ].join('|');
  } catch (e) {
    return 'FP_DEFAULT';
  }
}

function getStudentProfiles() {
  try {
    const raw = safeGetLocal('cc_student_profiles', '');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && Object.keys(parsed).length > 0) {
        return parsed;
      }
    }
  } catch (e) {}
  const restored = restoreProfilesFromCompactCookie_();
  if (restored && restored.profiles) {
    safeSetLocal('cc_student_profiles', JSON.stringify(restored.profiles));
    safeSetLocal('cc_active_inst', restored.activeInst);
    return restored.profiles;
  }
  return {};
}

function requestPersistentStudentStorage_() {
  try {
    if (window._ccsPersistRequested) return;
    window._ccsPersistRequested = true;
    if (navigator && navigator.storage && typeof navigator.storage.persist === 'function') {
      navigator.storage.persist().catch(() => {});
    }
  } catch (e) {}
}

function saveStudentProfile(instId, profileObj) {
  if (profileObj && Array.isArray(profileObj.enrolledClasses)) {
    profileObj.enrolledClasses = profileObj.enrolledClasses.filter(
      c => c && !REMOVED_SAMPLE_CLASSES.includes(String(c.classId || '').trim().toUpperCase())
    );
  }
  const all = getStudentProfiles();
  all[instId] = profileObj;
  const serialized = JSON.stringify(all);
  safeSetLocal('cc_student_profiles', serialized);
  safeSetLocal('cc_active_inst', instId);
  const compact = buildCompactStudentProfileCookie_(instId, profileObj);
  if (compact) safeSetCookie('cc_stu_min_profile', compact, 365);
  writeCcsIdbVault_({
    cc_device_cred: getOrCreateDeviceCredential(),
    cc_student_profiles: serialized,
    cc_active_inst: instId
  });
  requestPersistentStudentStorage_();
}

function getTeacherAuth() {
  const localData = safeGetLocal('cc_teacher_auth', null);
  if (localData) {
    try {
      const parsedLocal = JSON.parse(localData);
      if (parsedLocal && parsedLocal.token) return parsedLocal;
    } catch (e) {
      safeRemoveLocal('cc_teacher_auth');
    }
  }
  const sesData = safeGetSession('cc_teacher_auth', null);
  if (sesData) {
    try {
      const parsed = JSON.parse(sesData);
      if (parsed && parsed.expiresAt && Date.now() > parsed.expiresAt) {
        safeRemoveSession('cc_teacher_auth');
        return null;
      }
      if (parsed && parsed.token) return parsed;
    } catch (e) {
      safeRemoveSession('cc_teacher_auth');
    }
  }
  return null;
}

function saveTeacherAuth(apiUrl, token, persistence) {
  const mode = persistence || 'LOCAL';
  const payloadObj = {
    apiUrl: normalizeApiUrl(apiUrl),
    token,
    persistence: mode,
    expiresAt: mode === 'SESSION' ? (Date.now() + 2 * 60 * 60 * 1000) : null
  };
  const payload = JSON.stringify(payloadObj);
  if (mode === 'LOCAL') {
    safeSetLocal('cc_teacher_auth', payload);
    safeRemoveSession('cc_teacher_auth');
  } else {
    safeSetSession('cc_teacher_auth', payload);
    safeRemoveLocal('cc_teacher_auth');
  }
}

/**
 * ============================================================================
 * 3. ANTI-CHEAT & GPS INTEGRITY / FRESHNESS INSPECTION
 * ============================================================================
 */
function evaluateStudentAntiCheat() {
  const ua = navigator.userAgent || '';
  const isIos =
    /iPhone|iPad|iPod/i.test(ua) ||
    (navigator.platform === 'MacIntel' && Number(navigator.maxTouchPoints || 0) > 1);
  const isZaloOrSocial = /Zalo|FBAN|FBAV|Messenger|Instagram|BytedanceWebview|TikTok|Line\/|MicroMessenger|GSA\/|GoogleApp/i.test(ua);
  const isIosMainBrowser =
    /Version\/[\d.]+.*Safari\/|CriOS\/|FxiOS\/|EdgiOS\/|OPiOS\/|CocCoc|DuckDuckGo/i.test(ua) ||
    Boolean(window.navigator && window.navigator.standalone);
  const isAppleCodeScanner = isIos && !isZaloOrSocial && !isIosMainBrowser && /AppleWebKit/i.test(ua);
  const isInApp = isZaloOrSocial || isAppleCodeScanner;
  const webViewType = isZaloOrSocial ? 'ZALO_SOCIAL' : (isAppleCodeScanner ? 'APPLE_CODE_SCANNER' : '');

  return {
    isInApp,
    webViewType,
    isAppleCodeScanner,
    isSecondaryMobileBrowser: false,
    browserOk: !isInApp,
    deviceOk: true
  };
}

let ccsServerClockOffsetMs = 0;
if (typeof window !== 'undefined' && window) {
  window.ccsServerClockOffsetMs = 0;
}

function analyzeGpsReadingTrail(readings) {
  const COARSE_GPS_ACCURACY_M = 35;
  const r = (Array.isArray(readings) ? readings : []).filter(
    x => x && isFinite(x.lat) && isFinite(x.lng) && isFinite(x.acc)
  );
  if (r.length < 3) return '';
  // Indoor Wi-Fi/network geolocation (acc >= 35m) legitimately stays pinned to the room's AP coordinates
  if (r.some(x => Number(x.acc) >= COARSE_GPS_ACCURACY_M)) return '';
  // If OS timestamps are present, require at least 3 distinct emissions (ignore duplicate cached fixes)
  const tsList = r.map(x => Number(x.ts || 0)).filter(ts => isFinite(ts) && ts > 0);
  if (tsList.length > 0 && new Set(tsList).size < 3) return '';
  const same = (k) => r.every(x => x[k] === r[0][k]);
  if (same('lat') && same('lng') && same('acc')) return 'FROZEN_GPS';
  return '';
}

function sampleGpsReadings(pos, windowMs = 3000) {
  const toReading = (p) => (p && p.coords)
    ? { lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy, ts: Number(p.timestamp || 0) }
    : null;
  const first = toReading(pos);
  const out = first ? [first] : [];
  return new Promise((resolve) => {
    if (!first || !navigator.geolocation || typeof navigator.geolocation.watchPosition !== 'function') {
      return resolve(out);
    }
    let done = false;
    let watchId = null;
    let timer = null;
    const finish = () => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      if (watchId !== null) { try { navigator.geolocation.clearWatch(watchId); } catch (e) {} }
      resolve(out);
    };
    timer = setTimeout(finish, windowMs);
    try {
      watchId = navigator.geolocation.watchPosition(
        (p) => {
          const rd = toReading(p);
          if (!rd) return;
          if (rd.ts > 0 && out.some(x => x.ts > 0 && x.ts === rd.ts)) return;
          out.push(rd);
          // Natural jitter in both coordinates and accuracy means a real receiver: stop waiting
          if (out.length >= 3 || (rd.acc !== first.acc && (rd.lat !== first.lat || rd.lng !== first.lng))) finish();
        },
        finish,
        { enableHighAccuracy: true, maximumAge: 0, timeout: windowMs }
      );
      if (done) { try { navigator.geolocation.clearWatch(watchId); } catch (e) {} }
    } catch (e) {
      finish();
    }
  });
}

function inspectGpsForSpoofing(pos, readings) {
  if (!pos || !pos.coords) return { suspicious: true, hardBlock: true, reason: 'No GPS' };
  const c = pos.coords;
  if (
    typeof c.latitude !== 'number' ||
    typeof c.longitude !== 'number' ||
    isNaN(c.latitude) ||
    isNaN(c.longitude) ||
    (c.latitude === 0 && c.longitude === 0) ||
    typeof c.accuracy !== 'number' ||
    c.accuracy <= 0
  ) {
    return { suspicious: true, hardBlock: true, reason: 'Invalid coordinates or accuracy' };
  }
  // Check if geolocation API was overridden in DevTools console
  try {
    const fnStr = Function.prototype.toString.call(navigator.geolocation.getCurrentPosition);
    if (!fnStr.includes('[native code]')) {
      return { suspicious: true, hardBlock: false, reason: 'F12_GEO_OVERRIDE' };
    }
  } catch (e) {}

  // Check timestamp freshness against server-offset clock (flag if browser returned a stale coordinate > 3 mins old)
  const srvOffset = (typeof window !== 'undefined' && window && Number.isFinite(window.ccsServerClockOffsetMs))
    ? window.ccsServerClockOffsetMs
    : (typeof ccsServerClockOffsetMs !== 'undefined' && Number.isFinite(ccsServerClockOffsetMs) ? ccsServerClockOffsetMs : 0);
  const refNowMs = Date.now() + srvOffset;
  const posTs = Number(pos.timestamp);
  if (pos.timestamp && Math.min(Math.abs(Date.now() - posTs), Math.abs(refNowMs - posTs)) > 180000) {
    return { suspicious: true, hardBlock: false, reason: 'STALE_GPS_TIMESTAMP' };
  }

  // Flag unnatural mock accuracy (e.g. exact 1m or 0.5m with null altitudeAccuracy on mobile)
  if (c.accuracy <= 1.2 && c.altitude === null && c.altitudeAccuracy === null) {
    return { suspicious: true, hardBlock: false, reason: 'MOCK_ACCURACY_PATTERN' };
  }

  const trailFlag = analyzeGpsReadingTrail(readings);
  if (trailFlag) {
    return { suspicious: true, hardBlock: false, reason: trailFlag };
  }

  return { suspicious: false, hardBlock: false, reason: '' };
}

/**
 * ============================================================================
 * 4. TRANSPORT LAYER, CAMERA QR SCANNER & SHARED UI HELPERS
 * ============================================================================
 */
function stripRemainingEmojis(text) {
  if (!text) return '';
  return String(text)
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, '')
    .replace(/[^\S\n]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function getBackendTimeoutMs(action) {
  const a = String(action || '');
  if (a === 'TEACHER_REBUILD_REPORT') return 90000;
  if (a === 'STUDENT_CHECKIN') return 25000;
  if (a.indexOf('TEACHER_') === 0 && a !== 'TEACHER_GET_STATE' && a !== 'TEACHER_AUTH') return 45000;
  return 15000;
}

function isUiBusyForVersionReload_() {
  if (typeof isSubmitting !== 'undefined' && isSubmitting) return true;
  if (typeof isCheckingGps !== 'undefined' && isCheckingGps) return true;
  if (typeof teacherControlInFlightCount !== 'undefined' && teacherControlInFlightCount > 0) return true;
  if (typeof pendingManualMarks !== 'undefined' && pendingManualMarks && Object.keys(pendingManualMarks).length > 0) return true;
  if (typeof document !== 'undefined' && document && typeof document.getElementById === 'function') {
    const pinBox = document.getElementById('stu-p2-pin-box');
    if (pinBox && !pinBox.classList.contains('hidden')) return true;
    const modalIds = ['app-modal', 'center-modal', 'confirm-modal'];
    for (let i = 0; i < modalIds.length; i++) {
      const m = document.getElementById(modalIds[i]);
      if (m && !m.classList.contains('hidden')) return true;
    }
  }
  return false;
}

function compareSemver_(a, b) {
  const ma = String(a || '').trim().match(/^v?(\d+)\.(\d+)\.(\d+)/i);
  const mb = String(b || '').trim().match(/^v?(\d+)\.(\d+)\.(\d+)/i);
  if (!ma || !mb) return 0;
  for (let i = 1; i <= 3; i++) {
    const na = parseInt(ma[i], 10);
    const nb = parseInt(mb[i], 10);
    if (na > nb) return 1;
    if (na < nb) return -1;
  }
  return 0;
}

function hasReloadGuard_(guardKey) {
  if (safeGetSession(guardKey, '') === '1') return true;
  try {
    if (typeof window !== 'undefined' && typeof window.name === 'string' && window.name.indexOf(guardKey + '=1') !== -1) {
      return true;
    }
  } catch (e) {}
  return false;
}

function markReloadGuard_(guardKey) {
  safeSetSession(guardKey, '1');
  if (safeGetSession(guardKey, '') === '1') return;
  try {
    if (typeof window !== 'undefined') {
      const cur = typeof window.name === 'string' ? window.name : '';
      if (cur.indexOf(guardKey + '=1') === -1) {
        window.name = (cur ? cur + ';' : '') + guardKey + '=1';
      }
    }
  } catch (e) {}
}

function maybeScheduleSilentVersionReload_(serverVersion) {
  const srvVer = String(serverVersion || (typeof window !== 'undefined' && window._pendingReloadVersion) || '').trim();
  if (!srvVer || compareSemver_(srvVer, CLIENT_APP_VERSION) <= 0) return false;
  if (typeof window === 'undefined' || !window.location || typeof window.location.reload !== 'function') return false;
  const guardKey = 'cc_ver_reloaded_' + srvVer;
  if (hasReloadGuard_(guardKey)) {
    window._pendingReloadVersion = '';
    return false;
  }
  if (isUiBusyForVersionReload_()) {
    window._pendingReloadVersion = srvVer;
    return false;
  }
  window._pendingReloadVersion = '';
  markReloadGuard_(guardKey);
  window.location.reload();
  return true;
}

async function callBackend(apiUrl, payload, retries = 2) {
  const targetUrl = normalizeApiUrl(apiUrl);
  const action = payload && payload.action ? String(payload.action) : '';
  const reqPayload = (payload && payload.teacherToken && (!payload.credential || !payload.deviceFp))
    ? Object.assign({ credential: getOrCreateDeviceCredential(), deviceFp: getHardwareFingerprint() }, payload)
    : payload;
  const netRetryOk = action !== 'TEACHER_AUTH' && (
    ['PING', 'TEACHER_GET_STATE', 'STUDENT_CHECKIN', 'CHECK_RECEIPT'].indexOf(action) !== -1 ||
    Boolean(reqPayload && reqPayload.requestId)
  );
  const timeoutMs = getBackendTimeoutMs(action);
  let lastErr = { ok: false, code: 'ERR_NETWORK' };
  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    let timedOut = false;
    try {
      const response = await fetch(targetUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(reqPayload),
        redirect: 'follow',
        signal: controller ? controller.signal : undefined
      });
      let data = null;
      try {
        data = await response.json();
      } catch (parseErr) {
        data = null;
      }
      if (timer) clearTimeout(timer);
      if (!data || typeof data !== 'object') {
        lastErr = { ok: false, code: 'ERR_NETWORK', message: response.ok ? 'Invalid response' : 'HTTP ' + response.status };
      } else {
        const srvClock = Number(data.serverNowMs || data.serverTimeMs || 0);
        if (Number.isFinite(srvClock) && srvClock > 0) {
          ccsServerClockOffsetMs = srvClock - Date.now();
          if (typeof window !== 'undefined' && window) window.ccsServerClockOffsetMs = ccsServerClockOffsetMs;
        }
        if (data.calendarEvents || data.classSchedules || data.classes) {
          ingestServerScheduleData(data);
        }
        if (data.code === 'ERR_SERVER_BUSY' && attempt < retries) {
          showStatus(typeof t === 'function' ? t('ERR_SERVER_BUSY') : I18N[currentLang].ERR_SERVER_BUSY, 'warn');
          await new Promise(r => setTimeout(r, 1100 + Math.random() * 800));
          continue;
        }
        if (typeof maybeScheduleSilentVersionReload_ === 'function') {
          if (data.version) maybeScheduleSilentVersionReload_(data.version);
          else if (typeof window !== 'undefined' && window._pendingReloadVersion) maybeScheduleSilentVersionReload_(window._pendingReloadVersion);
        }
        return data;
      }
    } catch (err) {
      if (timer) clearTimeout(timer);
      timedOut = Boolean(err && err.name === 'AbortError');
      lastErr = timedOut
        ? { ok: false, code: 'ERR_TIMEOUT', message: err.message }
        : { ok: false, code: 'ERR_NETWORK', message: err && err.message };
    }
    const noTimeoutRetry = timedOut && (action === 'PING' || action === 'TEACHER_GET_STATE');
    if (!netRetryOk || noTimeoutRetry || attempt === retries) return lastErr;
    await new Promise(r => setTimeout(r, 900));
  }
  return lastErr;
}

let isAppModalBusy = false;
let isConfirmModalBusy = false;

function openAppModal(title, bodyText, confirmLabel, onConfirm, options = {}) {
  isAppModalBusy = false;
  const modalStatusEl = document.getElementById('app-modal-inline-status');
  if (modalStatusEl) modalStatusEl.classList.add('hidden');
  const cardEl = document.getElementById('app-modal-card');
  if (cardEl) {
    cardEl.classList.toggle('modal-wide', Boolean(options && options.wide));
  }
  document.getElementById('app-modal-title').textContent = stripRemainingEmojis(title);
  const bodyEl = document.getElementById('app-modal-body');
  if (options && options.htmlBody) {
    bodyEl.innerHTML = options.htmlBody;
  } else {
    bodyEl.textContent = stripRemainingEmojis(bodyText);
  }

  const cancelBtn = document.getElementById('app-modal-cancel');
  if (cancelBtn) cancelBtn.disabled = false;

  const extraBtn = document.getElementById('app-modal-extra');
  if (extraBtn) {
    if (options && options.extraLabel && typeof options.onExtra === 'function') {
      extraBtn.disabled = false;
      extraBtn.textContent = stripRemainingEmojis(options.extraLabel);
      extraBtn.className = options.extraClass || 'btn btn-primary';
      extraBtn.onclick = async () => {
        if (isAppModalBusy || extraBtn.disabled) return;
        isAppModalBusy = true;
        extraBtn.disabled = true;
        try {
          if (!options.keepOpenOnExtra) closeAppModal(true);
          await options.onExtra();
        } finally {
          isAppModalBusy = false;
          if (extraBtn) extraBtn.disabled = false;
        }
      };
      extraBtn.classList.remove('hidden');
    } else {
      extraBtn.classList.add('hidden');
      extraBtn.onclick = null;
    }
  }

  const confirmBtn = document.getElementById('app-modal-confirm');
  if (options && options.hideConfirm) {
    confirmBtn.classList.add('hidden');
    confirmBtn.onclick = null;
  } else {
    confirmBtn.classList.remove('hidden');
    confirmBtn.disabled = false;
    const defaultConfirm = t('modal_confirm_btn');
    const baseConfirmLabel = stripRemainingEmojis(confirmLabel || defaultConfirm);
    confirmBtn.textContent = baseConfirmLabel;
    confirmBtn.className = (options && options.confirmClass) ? options.confirmClass : 'btn btn-primary';
    confirmBtn.onclick = async () => {
      if (isAppModalBusy || confirmBtn.disabled) return;
      isAppModalBusy = true;
      confirmBtn.disabled = true;
      if (cancelBtn) cancelBtn.disabled = true;
      if (extraBtn) extraBtn.disabled = true;
      if (navigator.vibrate) { try { navigator.vibrate(20); } catch (e) {} }
      if (!(options && options.instantConfirm)) {
        confirmBtn.textContent = stripRemainingEmojis(
          (options && options.busyLabel) || t('modal_confirmed_busy')
        );
      }
      try {
        if (typeof onConfirm === 'function') await onConfirm();
        if (!(options && options.keepOpenOnConfirm)) {
          closeAppModal(true);
        } else if (!(options && options.instantConfirm)) {
          confirmBtn.textContent = baseConfirmLabel;
        }
      } finally {
        isAppModalBusy = false;
        if (cancelBtn) cancelBtn.disabled = false;
        if (extraBtn) extraBtn.disabled = false;
        if (confirmBtn) confirmBtn.disabled = false;
      }
    };
  }
  const modalEl = document.getElementById('app-modal');
  const wasHidden = modalEl ? modalEl.classList.contains('hidden') : true;
  if (wasHidden) {
    appModalReturnFocusEl = document.activeElement;
  }
  if (modalEl) modalEl.classList.remove('hidden');
  syncModalBackgroundInert_();
  if (wasHidden && cardEl && typeof cardEl.focus === 'function') cardEl.focus();
}

let appModalReturnFocusEl = null;
let confirmModalReturnFocusEl = null;
let centerModalReturnFocusEl = null;

function syncModalBackgroundInert_() {
  if (typeof document === 'undefined' || !document) return;
  const anyOpen = Boolean(getTopmostOpenModal_());
  const mainEl = typeof document.getElementById === 'function' ? document.getElementById('main-container') : null;
  const topbarEl = typeof document.getElementById === 'function' ? document.getElementById('app-topbar') : null;
  if (mainEl) mainEl.inert = anyOpen;
  if (topbarEl) topbarEl.inert = anyOpen;
}

function restoreModalFocus_(el) {
  if (el && el.isConnected && typeof el.focus === 'function') {
    try { el.focus(); } catch (e) {}
  }
}

function getTopmostOpenModal_() {
  if (typeof document === 'undefined' || !document || typeof document.getElementById !== 'function') return null;
  const ids = ['confirm-modal', 'center-modal', 'app-modal'];
  for (let i = 0; i < ids.length; i++) {
    const el = document.getElementById(ids[i]);
    if (el && !el.classList.contains('hidden')) return el;
  }
  return null;
}

function getModalFocusableElements_(modalEl) {
  if (!modalEl || typeof modalEl.querySelectorAll !== 'function') return [];
  const candidates = modalEl.querySelectorAll(
    'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
  );
  return Array.from(candidates).filter(el => {
    if (!el || el.closest('.hidden')) return false;
    try {
      const cs = typeof window !== 'undefined' && window.getComputedStyle ? window.getComputedStyle(el) : null;
      if (cs && (cs.display === 'none' || cs.visibility === 'hidden')) return false;
    } catch (e) {}
    return el.offsetWidth > 0 || el.offsetHeight > 0 || (typeof el.getClientRects === 'function' && el.getClientRects().length > 0);
  });
}

function closeAppModal(force = false) {
  if (isAppModalBusy && !force) return;
  document.getElementById('app-modal').classList.add('hidden');
  syncModalBackgroundInert_();
  restoreModalFocus_(appModalReturnFocusEl);
  appModalReturnFocusEl = null;
  const bodyEl = document.getElementById('app-modal-body');
  if (bodyEl) bodyEl.textContent = '';
  const modalStatusEl = document.getElementById('app-modal-inline-status');
  if (modalStatusEl) {
    modalStatusEl.classList.add('hidden');
    modalStatusEl.textContent = '';
  }
  if (typeof teaManualMakeupLookupState !== 'undefined') teaManualMakeupLookupState = null;
  const cardEl = document.getElementById('app-modal-card');
  if (cardEl) cardEl.classList.remove('modal-wide');
  const extraBtn = document.getElementById('app-modal-extra');
  if (extraBtn) {
    extraBtn.classList.add('hidden');
    extraBtn.disabled = false;
    extraBtn.onclick = null;
  }
  const cancelBtn = document.getElementById('app-modal-cancel');
  if (cancelBtn) cancelBtn.disabled = false;
  const confirmBtn = document.getElementById('app-modal-confirm');
  if (confirmBtn) {
    confirmBtn.classList.remove('hidden');
    confirmBtn.disabled = false;
    confirmBtn.className = 'btn btn-primary';
    confirmBtn.onclick = null;
  }
  if (typeof window !== 'undefined' && window._pendingReloadVersion && typeof maybeScheduleSilentVersionReload_ === 'function') {
    maybeScheduleSilentVersionReload_(window._pendingReloadVersion);
  }
}

function openConfirmModal(title, bodyText, confirmLabel, onConfirm, options = {}) {
  const modalEl = document.getElementById('confirm-modal');
  const titleEl = document.getElementById('confirm-modal-title');
  const bodyEl = document.getElementById('confirm-modal-body');
  const cancelBtn = document.getElementById('confirm-modal-cancel');
  const confirmBtn = document.getElementById('confirm-modal-ok');
  if (!modalEl || !confirmBtn || !cancelBtn) return;

  isConfirmModalBusy = false;
  titleEl.textContent = stripRemainingEmojis(title);
  if (options && options.htmlBody) {
    bodyEl.innerHTML = options.htmlBody;
  } else {
    bodyEl.textContent = stripRemainingEmojis(bodyText);
  }

  cancelBtn.disabled = false;
  cancelBtn.textContent = stripRemainingEmojis(
    (options && options.cancelLabel) || t('tea_cancel_open_btn')
  );
  confirmBtn.disabled = Boolean(options && options.initialConfirmDisabled);
  confirmBtn.className = (options && options.confirmClass) ? options.confirmClass : 'btn btn-primary';
  confirmBtn.textContent = stripRemainingEmojis(
    confirmLabel || t('modal_confirm_btn_short')
  );

  confirmBtn.onclick = async () => {
    if (isConfirmModalBusy || confirmBtn.disabled) return;
    isConfirmModalBusy = true;
    confirmBtn.disabled = true;
    cancelBtn.disabled = true;
    if (navigator.vibrate) { try { navigator.vibrate(20); } catch (e) {} }
    confirmBtn.textContent = stripRemainingEmojis(
      (options && options.busyLabel) || t('modal_confirmed_busy')
    );
    try {
      if (typeof onConfirm === 'function') await onConfirm();
    } finally {
      isConfirmModalBusy = false;
      closeConfirmModal(true);
    }
  };

  confirmModalReturnFocusEl = document.activeElement;
  modalEl.classList.remove('hidden');
  syncModalBackgroundInert_();
  const confirmCardEl = modalEl.querySelector('.modal-card');
  if (confirmCardEl && typeof confirmCardEl.focus === 'function') confirmCardEl.focus();
  if (options && typeof options.onMount === 'function') {
    options.onMount(confirmBtn, cancelBtn);
  }
}

function closeConfirmModal(force = false) {
  if (isConfirmModalBusy && !force) return;
  const modalEl = document.getElementById('confirm-modal');
  if (modalEl) modalEl.classList.add('hidden');
  syncModalBackgroundInert_();
  restoreModalFocus_(confirmModalReturnFocusEl);
  confirmModalReturnFocusEl = null;
  const bodyEl = document.getElementById('confirm-modal-body');
  if (bodyEl) bodyEl.textContent = '';
  const cancelBtn = document.getElementById('confirm-modal-cancel');
  if (cancelBtn) cancelBtn.disabled = false;
  const confirmBtn = document.getElementById('confirm-modal-ok');
  if (confirmBtn) {
    confirmBtn.disabled = false;
    confirmBtn.onclick = null;
  }
  if (typeof window !== 'undefined' && window._pendingReloadVersion && typeof maybeScheduleSilentVersionReload_ === 'function') {
    maybeScheduleSilentVersionReload_(window._pendingReloadVersion);
  }
}

document.addEventListener('keydown', (e) => {
  const topModal = getTopmostOpenModal_();
  if (e.key === 'Escape') {
    if (!topModal) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (topModal.id === 'confirm-modal') {
      closeConfirmModal();
    } else if (topModal.id === 'center-modal' && typeof closeCenterModal === 'function') {
      closeCenterModal();
    } else if (topModal.id === 'app-modal') {
      closeAppModal();
    }
    return;
  }
  if (e.key === 'Tab' && topModal) {
    const focusables = getModalFocusableElements_(topModal);
    const cardEl = topModal.querySelector('.modal-card');
    if (focusables.length === 0) {
      e.preventDefault();
      if (cardEl && typeof cardEl.focus === 'function') cardEl.focus();
      return;
    }
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = document.activeElement;
    if (!topModal.contains(active)) {
      e.preventDefault();
      (e.shiftKey ? last : first).focus();
      return;
    }
    if (e.shiftKey) {
      if (active === first || active === cardEl) {
        e.preventDefault();
        last.focus();
      }
    } else if (active === last) {
      e.preventDefault();
      first.focus();
    }
  }
});

window.activeGpsPromise = null;
window.lastVerifiedLiveGps = null; // { pos, verifiedAtMs } — 15s live handshake between Check GPS / Onboard and Check-In

function isValidGpsPos(pos) {
  return Boolean(
    pos &&
    pos.coords &&
    typeof pos.coords.latitude === 'number' &&
    typeof pos.coords.longitude === 'number' &&
    !isNaN(pos.coords.latitude) &&
    !isNaN(pos.coords.longitude) &&
    !(pos.coords.latitude === 0 && pos.coords.longitude === 0) &&
    typeof pos.coords.accuracy === 'number' &&
    pos.coords.accuracy > 0
  );
}

/**
 * Live High-Accuracy GPS Acquisition (`maximumAge: 0`, zero coordinate caching):
 *  - NEVER stores or reuses old GPS coordinates (`window.cachedGPS = null`), preventing walk-away / pre-load cheating.
 *  - Step 1 (Synchronous User-Gesture Trigger): Calls `navigator.geolocation.getCurrentPosition` synchronously
 *    inside the Promise executor so iOS Safari and Android Chrome preserve `userActivation` and ALWAYS display
 *    the native "Allow Location" dialog when site permission is in `'prompt'` state.
 *  - Step 2 (Sequential Hardware Warm-Up): If the initial fix is already accurate (`<= 65m`), resolves immediately.
 *    If the initial fix is a coarse cell-tower seed (`> 65m`), starts `watchPosition` (`enableHighAccuracy: true, maximumAge: 0`)
 *    for up to 3.5s so the GPS chip can lock onto satellites without colliding with Step 1.
 */
function acquireLiveHighAccuracyGps(maxWaitMs = 4500, settleAfterFirstFixMs = 2500, targetAccuracyMeters = 100) {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      return reject({ code: 2, message: 'No Geolocation API' });
    }

    let bestPos = null;
    let settled = false;
    let watchId = null;
    let refineTimer = null;

    const cleanup = () => {
      if (watchId !== null && typeof navigator.geolocation.clearWatch === 'function') {
        try { navigator.geolocation.clearWatch(watchId); } catch (e) {}
        watchId = null;
      }
      if (refineTimer) {
        clearTimeout(refineTimer);
        refineTimer = null;
      }
      if (hardTimer) {
        clearTimeout(hardTimer);
        hardTimer = null;
      }
    };

    const finishResolve = (pos) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(pos);
    };

    const finishReject = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    let hardTimer = setTimeout(() => {
      if (bestPos) {
        finishResolve(bestPos);
      } else {
        finishReject({ code: 3, message: 'GPS timeout' });
      }
    }, maxWaitMs);

    const startRefinementWatch = () => {
      if (settled || typeof navigator.geolocation.watchPosition !== 'function') {
        if (bestPos) finishResolve(bestPos);
        return;
      }
      if (!refineTimer) {
        refineTimer = setTimeout(() => {
          if (bestPos) finishResolve(bestPos);
        }, settleAfterFirstFixMs);
      }
      try {
        watchId = navigator.geolocation.watchPosition(
          (pos) => {
            if (!isValidGpsPos(pos)) return;
            if (!bestPos || pos.coords.accuracy < bestPos.coords.accuracy) {
              bestPos = pos;
            }
            if (bestPos.coords.accuracy <= targetAccuracyMeters) {
              finishResolve(bestPos);
            }
          },
          () => {
            if (bestPos) finishResolve(bestPos);
          },
          {
            enableHighAccuracy: true,
            timeout: settleAfterFirstFixMs,
            maximumAge: 0
          }
        );
      } catch (e) {
        if (bestPos) finishResolve(bestPos);
      }
    };

    // Synchronous call on the click stack guarantees the browser's native Permission Dialog pops up
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (!isValidGpsPos(pos)) {
          startRefinementWatch();
          return;
        }
        bestPos = pos;
        if (pos.coords.accuracy <= targetAccuracyMeters) {
          finishResolve(pos);
        } else {
          // Initial reading was a coarse cell-tower seed (> 65m); warm up satellite sensor briefly
          startRefinementWatch();
        }
      },
      (err) => {
        if (err && err.code === 1) {
          finishReject(err);
          return;
        }
        if (bestPos) {
          finishResolve(bestPos);
          return;
        }
        finishReject(err);
      },
      {
        enableHighAccuracy: true,
        timeout: maxWaitMs,
        maximumAge: 0
      }
    );
  });
}

function getAccuratePosition() {

  if (
    window.lastVerifiedLiveGps &&
    window.lastVerifiedLiveGps.pos &&
    (Date.now() - Number(window.lastVerifiedLiveGps.verifiedAtMs || 0)) <= 15000 &&
    isValidGpsPos(window.lastVerifiedLiveGps.pos)
  ) {
    const freshVerifiedPos = window.lastVerifiedLiveGps.pos;
    window.lastVerifiedLiveGps = null;
    hideGpsPermissionGuideBox();
    return Promise.resolve(freshVerifiedPos);
  }
  window.lastVerifiedLiveGps = null;

  if (window.activeGpsPromise) {
    return window.activeGpsPromise;
  }

  window.activeGpsPromise = (async () => {
    try {
      const pos = await acquireLiveHighAccuracyGps(4500, 2500, 100);
      hideGpsPermissionGuideBox();
      return pos;
    } catch (err1) {
      if (err1 && err1.code === 1) {
        showGpsPermissionGuideBox(err1);
        throw err1;
      }
      // Indoor live fallback: switch to Wi-Fi / cellular positioning (enableHighAccuracy: false) while keeping maximumAge: 0
      return await new Promise((resolve, reject) => {
        if (!navigator.geolocation) return reject(err1);
        navigator.geolocation.getCurrentPosition(
          (pos2) => {
            if (isValidGpsPos(pos2)) {
              hideGpsPermissionGuideBox();
              resolve(pos2);
            } else {
              reject(err1);
            }
          },
          (err2) => {
            if (err2 && err2.code === 1) showGpsPermissionGuideBox(err2);
            reject(err2 || err1);
          },
          { enableHighAccuracy: false, timeout: 4500, maximumAge: 0 }
        );
      });
    } finally {
      window.activeGpsPromise = null;
    }
  })();

  return window.activeGpsPromise;
}

function formatGpsErrorGuide(err) {
  const ua = navigator.userAgent || '';
  const isIos = /iPhone|iPad|iPod/i.test(ua);
  const code = err && typeof err.code === 'number' ? err.code : 0;

  if (code === 1) {
    return t(isIos ? 'gps_err_blocked_ios' : 'gps_err_blocked_other');
  }

  return t('ERR_GPS_UNAVAILABLE');
}

function showGpsPermissionGuideBox() {
  const box = document.getElementById('gps-permission-guide-box');
  if (!box) return;
  const ua = navigator.userAgent || '';
  const isIos = /iPhone|iPad|iPod/i.test(ua);

  const titleEl = document.getElementById('perm-guide-title');
  const step1El = document.getElementById('perm-guide-step1');
  const step2El = document.getElementById('perm-guide-step2');

  if (titleEl) {
    titleEl.textContent = t('perm_guide_title');
  }

  if (isIos) {
    if (step1El) step1El.textContent = t('perm_guide_ios_step1');
    if (step2El) step2El.textContent = t('perm_guide_ios_step2');
  } else {
    if (step1El) step1El.textContent = t('perm_guide_other_step1');
    if (step2El) step2El.textContent = t('perm_guide_other_step2');
  }

  box.classList.remove('hidden');
  hideStatus('checkin-inline-status');
}

function hideGpsPermissionGuideBox() {
  const box = document.getElementById('gps-permission-guide-box');
  if (box) box.classList.add('hidden');
}

let hasBoundPermissionWatcher = false;
function watchBrowserLocationPermission() {
  if (hasBoundPermissionWatcher) return;
  if (!navigator.permissions || typeof navigator.permissions.query !== 'function') return;
  hasBoundPermissionWatcher = true;

  navigator.permissions.query({ name: 'geolocation' }).then((permStatus) => {
    if (permStatus.state === 'denied' && currentMode === 'STUDENT') {
      showGpsPermissionGuideBox();
    }
    permStatus.onchange = () => {
      if (permStatus.state === 'granted') {
        hideGpsPermissionGuideBox();
        hideStatus('checkin-inline-status');
        if (currentMode === 'STUDENT' && typeof handleStudentPreCheckGps === 'function') {
          handleStudentPreCheckGps();
        }
      } else if (permStatus.state === 'denied' && currentMode === 'STUDENT') {
        showGpsPermissionGuideBox();
      }
    };
  }).catch(() => {});
}

function clearButtonPulseState(btnOrId) {
  const btn = typeof btnOrId === 'string' ? document.getElementById(btnOrId) : btnOrId;
  if (!btn) return;
  if (btn._pulseRestoreTimer) {
    clearTimeout(btn._pulseRestoreTimer);
    btn._pulseRestoreTimer = null;
  }
  delete btn._origPulseHtml;
  btn.classList.remove('btn-pulse-success', 'btn-pulse-warn', 'btn-pulse-danger', 'btn-pulse-neutral');
}

function pulseButtonConfirm(btnOrId, confirmLabel = '', variant = 'success', durationMs = 1200, options = {}) {
  const btn = typeof btnOrId === 'string' ? document.getElementById(btnOrId) : btnOrId;
  if (!btn) return Promise.resolve();

  const opts = options && typeof options === 'object' ? options : {};
  const lockAfterPulse = Boolean(opts.lockAfterPulse);

  if (navigator.vibrate) {
    try {
      if (variant === 'danger') navigator.vibrate([55, 45, 55]);
      else if (variant === 'warn') navigator.vibrate([45, 60, 45]);
      else if (variant === 'neutral') navigator.vibrate(20);
      else navigator.vibrate([35, 50, 65]);
    } catch (e) {}
  }

  const pulseCls = variant === 'warn'
    ? 'btn-pulse-warn'
    : variant === 'danger'
      ? 'btn-pulse-danger'
      : variant === 'neutral'
        ? 'btn-pulse-neutral'
        : 'btn-pulse-success';

  if (!btn._origPulseHtml && !opts.skipSaveOrig) {
    btn._origPulseHtml = btn.innerHTML;
  }

  btn.classList.remove('btn-pulse-success', 'btn-pulse-warn', 'btn-pulse-danger', 'btn-pulse-neutral');
  void btn.offsetWidth;
  btn.classList.add(pulseCls);

  if (confirmLabel) {
    const hasHeroLabel = btn.id === 'btn-start-checkin';
    btn.innerHTML = hasHeroLabel
      ? `<svg class="icon icon-lg"><use href="#ic-check"></use></svg><span id="btn-start-checkin-label">${escapeHtml(confirmLabel)}</span>`
      : `<span>${escapeHtml(confirmLabel)}</span>`;
  }

  if (btn._pulseRestoreTimer) {
    clearTimeout(btn._pulseRestoreTimer);
  }

  return new Promise((resolve) => {
    if (durationMs <= 0 || lockAfterPulse) {
      if (lockAfterPulse) {
        btn.disabled = true;
      }
      resolve();
      return;
    }
    btn._pulseRestoreTimer = setTimeout(() => {
      btn.classList.remove('btn-pulse-success', 'btn-pulse-warn', 'btn-pulse-danger', 'btn-pulse-neutral');
      if (btn._origPulseHtml && btn.id !== 'btn-start-checkin' && !opts.skipRestoreHtml) {
        btn.innerHTML = btn._origPulseHtml;
      }
      delete btn._origPulseHtml;
      btn._pulseRestoreTimer = null;
      resolve();
    }, durationMs);
  });
}

function copyCurrentUrlForMainBrowser() {
  const url = window.location.href;
  const doneMsg = t('copy_browser_url_done');

  const fallbackCopy = () => {
    try {
      const ta = document.createElement('textarea');
      ta.value = url;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    } catch (e) {}
  };

  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    navigator.clipboard.writeText(url).catch(() => fallbackCopy());
  } else {
    fallbackCopy();
  }

  pulseButtonConfirm('btn-copy-browser-url', doneMsg, 'success', 1600);
}

function openInExternalMainBrowser() {
  const url = window.location.href;
  const ua = navigator.userAgent || '';
  const isAndroid = /Android/i.test(ua);
  const isIos = /iPhone|iPad|iPod/i.test(ua);

  if (isAndroid) {
    const cleanUrl = url.replace(/^https?:\/\//i, '');
    window.location.href = `intent://${cleanUrl}#Intent;scheme=https;package=com.android.chrome;end`;
    return;
  }
  if (isIos) {
    const safariUrl = url.replace(/^https:\/\//i, 'x-safari-https://').replace(/^http:\/\//i, 'x-safari-http://');
    window.location.href = safariUrl;
  }
}

function syncStudentViewportScrollLock() {
  document.body.classList.remove('student-locked-scroll');
}

function switchMode(mode) {
  currentMode = mode;
  safeSetLocal('cc_active_mode', mode);
  hideStatus();
  if (typeof hideUndoToast === 'function') hideUndoToast();
  checkIosStandaloneNotice();

  const stuBtn = document.getElementById('btn-mode-student');
  const teaBtn = document.getElementById('btn-mode-teacher');
  const stuView = document.getElementById('view-student');
  const teaView = document.getElementById('view-teacher');

  if (mode === 'TEACHER') {
    if (typeof stopStudentLiveSessionPolling === 'function') stopStudentLiveSessionPolling();
    stuBtn.classList.remove('active');
    teaBtn.classList.add('active');
    stuView.classList.add('hidden');
    teaView.classList.remove('hidden');

    const auth = getTeacherAuth();
    if (auth && typeof restoreTeacherSessionOnLoad === 'function') {
      restoreTeacherSessionOnLoad(auth);
    }
  } else {
    if (typeof stopAllTeacherTimers === 'function') stopAllTeacherTimers();
    else if (typeof stopTeacherPolling === 'function') stopTeacherPolling();
    teaBtn.classList.remove('active');
    stuBtn.classList.add('active');
    teaView.classList.add('hidden');
    stuView.classList.remove('hidden');
    if (typeof renderStudentCourseSelectors === 'function') renderStudentCourseSelectors();
    if (typeof renderStudentAttendanceSummary === 'function') {
      const selEl = document.getElementById('sel-student-class');
      renderStudentAttendanceSummary('', selEl ? selEl.value : '');
    }
    if (typeof syncStudentLiveScheduleFromServer === 'function') syncStudentLiveScheduleFromServer();
    if (typeof startStudentLiveSessionPolling === 'function') startStudentLiveSessionPolling();
  }
  syncStudentViewportScrollLock();
}

function syncAllUiAfterLangChange_() {
  applyLanguage();
  if (typeof renderStudentCourseSelectors === 'function') renderStudentCourseSelectors();
  if (typeof renderStudentMakeupScheduleUI === 'function') renderStudentMakeupScheduleUI();
  if (typeof renderStudentMakeupCheckInPanel_ === 'function') renderStudentMakeupCheckInPanel_();
  if (typeof renderTeacherMakeupGuests === 'function') renderTeacherMakeupGuests();
  if (typeof onAdvStudentGpsToggle === 'function') onAdvStudentGpsToggle();
  if (typeof teacherState !== 'undefined' && teacherState && typeof applyTeacherState === 'function') {
    applyTeacherState(teacherState, false);
  }
}

function setUiLang_(nextLang, opts = {}) {
  const norm = nextLang === 'en' ? 'en' : 'vi';
  if (opts.markTouched !== false && typeof window !== 'undefined') {
    window._ccsLangTouchedThisSession = true;
  }
  currentLang = norm;
  if (opts.persist !== false) {
    persistUiLang_(norm, opts.writeIdb !== false);
  }
  if (opts.syncUi !== false) {
    syncAllUiAfterLangChange_();
  }
}

function toggleLanguage() {
  const cur = getUiLang_();
  setUiLang_(cur === 'en' ? 'vi' : 'en', { persist: true, writeIdb: true, markTouched: true, syncUi: true });
}

function applyLanguage() {
  const lang = getUiLang_();
  document.documentElement.lang = lang;
  document.title = t('app_title');
  const langBtn = document.getElementById('btn-lang');
  if (langBtn) langBtn.textContent = lang === 'en' ? 'EN / VI' : 'VI / EN';
  document.querySelectorAll('[data-i18n]').forEach(el => {
    const key = el.getAttribute('data-i18n');
    if (el.id === 'gps-readout' && typeof window !== 'undefined' && window._stuGpsReadoutState && window._stuGpsReadoutState.key) {
      el.textContent = t(window._stuGpsReadoutState.key, window._stuGpsReadoutState.params || {});
      return;
    }
    if (I18N[lang][key] !== undefined) {
      el.textContent = t(key);
    }
  });
  document.querySelectorAll('[data-i18n-placeholder]').forEach(el => {
    const key = el.getAttribute('data-i18n-placeholder');
    if (I18N[lang][key] !== undefined) {
      el.setAttribute('placeholder', t(key));
    }
  });
  document.querySelectorAll('[data-i18n-title]').forEach(el => {
    const key = el.getAttribute('data-i18n-title');
    if (I18N[lang][key] !== undefined) {
      el.setAttribute('title', t(key));
    }
  });
  document.querySelectorAll('[data-i18n-aria]').forEach(el => {
    const key = el.getAttribute('data-i18n-aria');
    if (I18N[lang][key] !== undefined) {
      el.setAttribute('aria-label', t(key));
    }
  });
  if (typeof syncRosterVisibilityButtonUI === 'function') syncRosterVisibilityButtonUI();
  if (typeof onAdvStudentGpsToggle === 'function') onAdvStudentGpsToggle();
  const permBox = document.getElementById('gps-permission-guide-box');
  if (permBox && !permBox.classList.contains('hidden') && typeof showGpsPermissionGuideBox === 'function') {
    showGpsPermissionGuideBox();
  }
  if (typeof updateOfflineBar_ === 'function') updateOfflineBar_();
  checkIosStandaloneNotice();
}

function checkIosStandaloneNotice() {
  const banner = document.getElementById('ios-install-banner');
  if (!banner) return;
  if (currentMode === 'TEACHER') {
    banner.classList.add('hidden');
    return;
  }
  const check = evaluateStudentAntiCheat();
  const titleEl = document.getElementById('t-ios-guard');
  const step1El = document.getElementById('t-ios-guard-step1');
  const step2El = document.getElementById('t-ios-guard-step2');

  if (!check.browserOk) {
    const isAppleQr = check.webViewType === 'APPLE_CODE_SCANNER';
    banner.classList.toggle('guard-apple-qr', isAppleQr);

    if (isAppleQr) {
      if (titleEl) titleEl.textContent = t('ios_guard_apple_title');
      if (step1El) step1El.textContent = t('ios_guard_apple_step1');
      if (step2El) step2El.textContent = t('ios_guard_apple_step2');
    } else {
      if (titleEl) titleEl.textContent = t('ios_guard_zalo_title');
      if (step1El) step1El.textContent = t('ios_guard_zalo_step1');
      if (step2El) step2El.textContent = t('ios_guard_zalo_step2');
    }
    banner.classList.remove('hidden');
  } else {
    banner.classList.add('hidden');
  }
}

function handleUrlDeepLinks() {
  const params = new URLSearchParams(window.location.search);
  const onboardB64 = params.get('onboard');
  const pairB64 = params.get('pair');

  if (onboardB64) {
    try {
      const decoded = JSON.parse(atob(onboardB64.replace(/-/g, '+').replace(/_/g, '/')));
      if (decoded.api) {
        const normApi = normalizeApiUrl(decoded.api);
        const profiles = getStudentProfiles();
        const instIds = Object.keys(profiles);
        const addBox = document.getElementById('box-add-course');
        if (instIds.length === 0) {
          if (addBox) addBox.classList.remove('hidden');
          const defaultNorm = normalizeApiUrl(DEFAULT_LECTURER_API);
          if (normApi === defaultNorm) {
            window.customOnboardApiUrl = normApi;
            window.customOnboardNeedsConfirm = false;
          } else {
            window.customOnboardApiUrl = '';
            window.pendingCustomOnboardApiUrl = normApi;
            window.customOnboardNeedsConfirm = true;
            const confirmModalEl = typeof document !== 'undefined' && document && typeof document.getElementById === 'function'
              ? document.getElementById('confirm-modal')
              : null;
            if (confirmModalEl && typeof openConfirmModal === 'function') {
              openConfirmModal(
                t('modal_confirm_title'),
                t('stu_onboard_custom_api_warn') + '\n' + normApi,
                t('modal_confirm_btn_short'),
                () => {
                  window.customOnboardApiUrl = normApi;
                  window.customOnboardNeedsConfirm = false;
                },
                {
                  onMount: (_okBtn, cancelBtn) => {
                    if (cancelBtn && typeof cancelBtn.addEventListener === 'function') {
                      cancelBtn.addEventListener('click', () => {
                        window.customOnboardNeedsConfirm = false;
                        window.pendingCustomOnboardApiUrl = '';
                      }, { once: true });
                    }
                  }
                }
              );
            } else if (typeof window !== 'undefined' && typeof window.confirm === 'function') {
              if (window.confirm(t('stu_onboard_custom_api_warn') + '\n' + normApi)) {
                window.customOnboardApiUrl = normApi;
                window.customOnboardNeedsConfirm = false;
              }
            }
          }
        } else {
          // Existing student profile(s) on this device: never overwrite saved apiUrl from URL parameters
          window.customOnboardApiUrl = '';
          window.customOnboardNeedsConfirm = false;
          if (addBox) addBox.classList.add('hidden');
        }
      }
    } catch (e) {}
  } else if (pairB64) {
    try {
      const decoded = JSON.parse(atob(pairB64.replace(/-/g, '+').replace(/_/g, '/')));
      if (decoded.api && decoded.tkey) {
        try { history.replaceState(null, '', location.pathname + location.hash); } catch (e) {}
        const normApi = normalizeApiUrl(decoded.api);
        const defaultNorm = typeof DEFAULT_LECTURER_API !== 'undefined' ? normalizeApiUrl(DEFAULT_LECTURER_API) : normApi;
        const existingAuth = typeof getTeacherAuth === 'function' ? getTeacherAuth() : null;
        const isTrustedApi = normApi === defaultNorm && (!existingAuth || normalizeApiUrl(existingAuth.apiUrl) === normApi);
        switchMode('TEACHER');
        const applyPairLogin = () => {
          document.getElementById('inp-tea-api').value = normApi;
          document.getElementById('inp-tea-token').value = decoded.tkey;
          loginTeacher();
        };
        if (isTrustedApi) {
          applyPairLogin();
        } else {
          const confirmModalEl = typeof document !== 'undefined' && document && typeof document.getElementById === 'function'
            ? document.getElementById('confirm-modal')
            : null;
          if (confirmModalEl && typeof openConfirmModal === 'function') {
            openConfirmModal(
              t('modal_confirm_title'),
              t('tea_pair_custom_api_warn') + '\n' + normApi,
              t('modal_confirm_btn_short'),
              applyPairLogin
            );
          } else if (typeof window !== 'undefined' && typeof window.confirm === 'function') {
            if (window.confirm(t('tea_pair_custom_api_warn') + '\n' + normApi)) applyPairLogin();
          }
        }
      }
    } catch (e) {}
  }
}

function formatMakeupNoteForDisplay_(item) {
  const note = String((item && item.note) || '').trim();
  if (!note) return '';
  const lang = getUiLang_();
  if (lang === 'en') {
    const st = String((item && item.status) || '').toUpperCase();
    const folded = typeof foldSearchText === 'function' ? foldSearchText(note) : note.toLowerCase();
    if (st === 'PENDING_ROOM' && /trung tam dang tim phong|dang tim phong|cho phong/.test(folded)) return '';
    if (st === 'ONLINE' && /^tuan hoc online$|^hoc online$/.test(folded)) return '';
  }
  return note;
}

function formatServerMessage(code, params = {}, fallback = '') {
  const lang = getUiLang_();
  let tpl = (I18N[lang] && I18N[lang][code]) || stripRemainingEmojis(fallback) || code;
  Object.keys(params || {}).forEach(k => {
    tpl = tpl.replace(new RegExp('\\{' + k + '\\}', 'g'), params[k]);
  });
  return stripRemainingEmojis(tpl);
}

const INLINE_STATUS_IDS = [
  'onboard-inline-status',
  'checkin-inline-status',
  'tea-login-inline-status',
  'tea-session-inline-status',
  'tea-admin-inline-status',
  'tea-rules-inline-status',
  'app-modal-inline-status'
];

function showInlineStatus(targetId, msg, type = 'warn') {
  const topBox = document.getElementById('status-box');
  if (topBox) topBox.classList.add('hidden');

  const el = document.getElementById(targetId);
  if (!el) return;
  const variant = type === 'success' ? 'success' : type === 'err' ? 'err' : 'warn';
  el.className = 'inline-feedback alert-' + variant;
  el.textContent = stripRemainingEmojis(msg);
  el.classList.remove('hidden');
  if (inlineStatusTimers_[targetId]) { clearTimeout(inlineStatusTimers_[targetId]); delete inlineStatusTimers_[targetId]; }
  if (variant === 'success') {
    const shownText = el.textContent;
    inlineStatusTimers_[targetId] = setTimeout(() => {
      delete inlineStatusTimers_[targetId];
      if (el.textContent === shownText && el.classList.contains('alert-success')) el.classList.add('hidden');
    }, 6000);
  }
}

const inlineStatusTimers_ = {};

function showStatus(msg, type = 'warn', preferredTargetId = '') {
  const appModalEl = document.getElementById('app-modal');
  if (appModalEl && !appModalEl.classList.contains('hidden') && preferredTargetId !== 'center-modal-msg' && document.getElementById('app-modal-inline-status')) {
    showInlineStatus('app-modal-inline-status', msg, type);
    if (!preferredTargetId) return;
  }
  if (preferredTargetId && document.getElementById(preferredTargetId)) {
    showInlineStatus(preferredTargetId, msg, type);
    return;
  }

  if (currentMode === 'STUDENT') {
    const addBox = document.getElementById('box-add-course');
    const isOnboardingVisible = addBox && !addBox.classList.contains('hidden');
    const targetId = isOnboardingVisible && !isSubmitting ? 'onboard-inline-status' : 'checkin-inline-status';
    if (document.getElementById(targetId)) {
      showInlineStatus(targetId, msg, type);
      return;
    }
  } else if (currentMode === 'TEACHER') {
    const loginCard = document.getElementById('card-teacher-login');
    const isLoginVisible = loginCard && !loginCard.classList.contains('hidden');
    const targetId = isLoginVisible ? 'tea-login-inline-status' : 'tea-session-inline-status';
    if (document.getElementById(targetId)) {
      showInlineStatus(targetId, msg, type);
      return;
    }
  }

  const box = document.getElementById('status-box');
  if (!box) return;
  box.className = 'alert alert-' + (type === 'success' ? 'success' : type === 'err' ? 'err' : 'warn');
  box.textContent = stripRemainingEmojis(msg);
  box.classList.remove('hidden');
}

function hideStatus(targetId = '') {
  if (targetId) {
    const el = document.getElementById(targetId);
    if (el) el.classList.add('hidden');
    return;
  }
  const box = document.getElementById('status-box');
  if (box) box.classList.add('hidden');
  INLINE_STATUS_IDS.forEach(id => {
    const el = document.getElementById(id);
    if (el) el.classList.add('hidden');
  });
}

function formatMmSs(totalSec) {
  const m = String(Math.floor(totalSec / 60)).padStart(2, '0');
  const s = String(totalSec % 60).padStart(2, '0');
  return `${m}:${s}`;
}

function formatClassOptionLabel(c) {
  if (!c) return '';
  const id = String(c.classId || '').trim();
  const name = String(c.className || '').trim();
  if (!name || name === id) return id;
  if (name.toUpperCase().startsWith(id.toUpperCase())) return name;
  return `${id} — ${name}`;
}

function foldSearchText(str) {
  return String(str || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase().trim();
}

function escapeHtml(str) {
  return String(str === null || str === undefined ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeJsArg(s) {
  return escapeHtml(String(s === null || s === undefined ? '' : s).replace(/\\/g, '\\\\').replace(/'/g, "\\'"));
}

function formatLocalDateKey_(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function getTodayDateKey() {
  const d = new Date();
  const off = Number(typeof window !== 'undefined' ? window.serverDayOffsetDays_ : 0);
  if (off && isFinite(off)) d.setDate(d.getDate() + off);
  return formatLocalDateKey_(d);
}

/* v3.8.0 offline indicator and undo toast */
let undoToastTimer_ = null;

function hideUndoToast() {
  const el = document.getElementById('undo-toast');
  if (undoToastTimer_) { clearTimeout(undoToastTimer_); undoToastTimer_ = null; }
  if (el) { el.classList.add('hidden'); el.textContent = ''; }
}

function showUndoToast(message, undoLabel, onUndo, ms = 5000) {
  const el = document.getElementById('undo-toast');
  if (!el) return;
  hideUndoToast();
  const span = document.createElement('span');
  span.textContent = stripRemainingEmojis(message);
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.textContent = undoLabel;
  btn.onclick = () => {
    hideUndoToast();
    if (typeof onUndo === 'function') onUndo();
  };
  el.appendChild(span);
  el.appendChild(btn);
  el.classList.remove('hidden');
  undoToastTimer_ = setTimeout(hideUndoToast, ms);
}

function updateOfflineBar_() {
  const el = document.getElementById('offline-bar');
  if (!el) return;
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
  el.textContent = t('offline_bar_msg');
  el.classList.toggle('hidden', !offline);
}

window.addEventListener('online', updateOfflineBar_);
window.addEventListener('offline', updateOfflineBar_);
document.addEventListener('DOMContentLoaded', updateOfflineBar_);
window.addEventListener('storage', (e) => {
  if (!e || e.key !== 'cc_lang') return;
  const next = String(e.newValue || '').trim().toLowerCase();
  if ((next === 'en' || next === 'vi') && next !== getUiLang_()) {
    setUiLang_(next, { persist: true, writeIdb: false, markTouched: false, syncUi: true });
  }
});
window.addEventListener('pageshow', () => {
  const saved = readPersistedUiLang_();
  if (saved && saved !== getUiLang_()) {
    setUiLang_(saved, { persist: false, writeIdb: false, markTouched: false, syncUi: true });
  }
});