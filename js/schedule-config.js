/**
 * ============================================================================
 * 0. MASTER SHEET CONNECTION SETTINGS & SCHEDULE ENGINE (v3.14.1)
 * ============================================================================
 */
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
 * Supports either `periods` ('123', '456', '789', '10-12', '13-15') or explicit `startTime`/`endTime`.
 * Note: Live Google Calendar events & Attendance Sheet period/date metadata automatically take priority when available.
 */
const CLASS_SCHEDULE = [
  {
    classId: '2610AVCB002',
    aliases: ['AVCB 002', 'AVCB002', '2610AVCB002'],
    daysOfWeek: [1, 5], // Thứ 2 & Thứ 6 (0 = CN, 1 = Thứ 2, ..., 6 = Thứ 7)
    dayOfWeek: 1,
    periods: '10-12',
    startTime: '15:00',
    endTime: '17:30',
    sessionDates: [
      '2026-10-23', '2026-10-26', '2026-10-30', '2026-11-02', '2026-11-06', '2026-11-09',
      '2026-11-13', '2026-11-16', '2026-11-20', '2026-11-23', '2026-11-27', '2026-11-30',
      '2026-12-04', '2026-12-07', '2026-12-11', '2026-12-14', '2026-12-18', '2026-12-21',
      '2026-12-25', '2026-12-28', '2027-01-01', '2027-01-04', '2027-01-08', '2027-01-11',
      '2027-01-15', '2027-01-18', '2027-01-22', '2027-01-25', '2027-01-29', '2027-02-01'
    ]
  },
  {
    classId: '2610AVCB003',
    aliases: ['AVCB 003', 'AVCB003', '2610AVCB003'],
    daysOfWeek: [1, 5], // Thứ 2 & Thứ 6
    dayOfWeek: 1,
    periods: '13-15',
    startTime: '17:30',
    endTime: '20:00',
    sessionDates: [
      '2026-10-19', '2026-10-23', '2026-10-26', '2026-10-30', '2026-11-02', '2026-11-06',
      '2026-11-09', '2026-11-13', '2026-11-16', '2026-11-20', '2026-11-23', '2026-11-27',
      '2026-11-30', '2026-12-04', '2026-12-07', '2026-12-11', '2026-12-14', '2026-12-18',
      '2026-12-21', '2026-12-25', '2026-12-28', '2027-01-01', '2027-01-04', '2027-01-08',
      '2027-01-11', '2027-01-15', '2027-01-18', '2027-01-22', '2027-01-25', '2027-01-29'
    ]
  },
  {
    classId: '2610AVCB004',
    aliases: ['AVCB 004', 'AVCB004', '2610AVCB004'],
    daysOfWeek: [2, 4], // Thứ 3 & Thứ 5
    dayOfWeek: 2,
    periods: '10-12',
    startTime: '15:00',
    endTime: '17:30',
    sessionDates: [
      '2026-10-20', '2026-10-22', '2026-10-27', '2026-10-29', '2026-11-03', '2026-11-05',
      '2026-11-10', '2026-11-12', '2026-11-17', '2026-11-19', '2026-11-24', '2026-11-26',
      '2026-12-01', '2026-12-03', '2026-12-08', '2026-12-10', '2026-12-15', '2026-12-17',
      '2026-12-22', '2026-12-24', '2026-12-29', '2026-12-31', '2027-01-05', '2027-01-07',
      '2027-01-12', '2027-01-14', '2027-01-19', '2027-01-21', '2027-01-26', '2027-01-28'
    ]
  }
];

// Stores live schedule metadata fetched from Backend (Google Calendar + Sheet Period Info)
window.liveServerSchedule = {
  updatedAt: 0,
  calendarEvents: [],
  classSchedules: {}
};

function getClassCourseSessionDates(classId, scheduleInfo) {
  const cid = String(classId || '').trim();
  const meta =
    scheduleInfo ||
    (window.liveServerSchedule && window.liveServerSchedule.classSchedules && window.liveServerSchedule.classSchedules[cid]) ||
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

  const isEn = typeof currentLang !== 'undefined' && currentLang === 'en';
  return {
    startPeriod: s,
    endPeriod: e,
    startTime,
    endTime,
    startMins,
    endMins,
    label: isEn ? `Periods ${s}-${e} (${startTime} - ${endTime})` : `Tiết ${s}-${e} (${startTime} - ${endTime})`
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
      label: currentLang === 'en'
        ? `${openClass.classId} — Attendance session is open`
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
            label: currentLang === 'en'
              ? `Google Calendar: ${matched.classId} (${ev.startTime} - ${ev.endTime})`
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

  // Priority 3: Local CLASS_SCHEDULE Array (Supports `periods: '123' | '456' | '789' | '10-12' | '13-15'` or startTime/endTime)
  const scheduleMatches = [];
  for (let i = 0; i < CLASS_SCHEDULE.length; i++) {
    const entry = CLASS_SCHEDULE[i];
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
      label: currentLang === 'en'
        ? `${openClasses.length} classes are currently open — Please select your class manually`
        : `Đang có ${openClasses.length} lớp mở điểm danh — Vui lòng chọn lớp thủ công`,
      isOffHours: false
    };
  }

  return {
    matchedClassId: '',
    matchedClass: null,
    source: 'OFF_HOURS',
    label: currentLang === 'en' ? 'Off-schedule — Select class manually' : 'Ngoài giờ lịch — Chọn lớp thủ công',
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
    nav_student: "Sinh viên",
    nav_teacher: "Giảng viên",
    cam_modal_title: "Quét mã QR",
    stu_course_title: "Thông tin Sinh viên",
    stu_add_course_btn: "Đổi mã số sinh viên",
    stu_select_lecturer: "Giảng viên:",
    stu_select_class: "Lớp học phần:",
    stu_unselected_class_opt: "-- Chưa chọn lớp - Ngoài khung giờ --",
    stu_no_course_desc: "Nhập mã số sinh viên để liên kết lớp học (chỉ cần thực hiện 1 lần đầu học kỳ).",
    stu_scan_onboard_qr: "Quét mã QR Khóa học",
    stu_toggle_api_link: "Cài đặt kết nối nâng cao",
    stu_api_url_label: "Đường dẫn máy chủ (Web App URL):",
    stu_id_label: "Mã số sinh viên:",
    stu_id_placeholder: "Nhập mã số sinh viên...",
    stu_register_btn: "Lưu và Liên kết thiết bị",
    stu_checkin_title: "Điểm danh Lớp học",
    stu_gps_readout_idle: "Chưa kiểm tra GPS",
    stu_btn_check_gps: "Kiểm tra GPS",
    btn_cancel_scan: "Đóng",
    modal_confirm_title: "Xác nhận",
    modal_confirm_btn: "Đồng ý",
    stu_one_tap_checkin_btn: "ĐIỂM DANH NGAY",
    stu_submitting_btn: "Đang gửi dữ liệu...",
    tea_login_title: "Đăng nhập Giảng viên",
    tea_login_desc: "Nhập mã đăng nhập (6 số từ menu 4) hoặc khóa chính (Master Key).",
    tea_scan_pair_qr: "Quét mã QR Ghép nối",
    tea_config_url_link: "Cấu hình đường dẫn kết nối",
    tea_reset_url_btn: "Khôi phục đường dẫn mặc định",
    tea_api_url_label: "Đường dẫn máy chủ (Ô B4 trên Google Sheet):",
    tea_token_label: "Mã đăng nhập (6 số từ menu 4, hoặc Master Key):",
    tea_token_placeholder: "Nhập mã 6 số từ menu 4 hoặc Master Key...",
    tea_login_btn: "Đăng nhập Giảng viên",
    tea_panel1_title: "1. Điều khiển Phiên điểm danh",
    tea_fullscreen_btn: "Toàn màn hình",
    tea_select_class: "Lớp học phần đang điều khiển:",
    tea_unselected_class_opt: "-- Chưa chọn lớp - Ngoài khung giờ --",
    tea_open_trigger_btn: "Mở phiên điểm danh",
    tea_confirm_open_prompt: "Xác nhận mở phiên điểm danh cho lớp học phần này?",
    tea_confirm_open_btn: "Xác nhận mở phiên",
    tea_cancel_open_btn: "Hủy",
    tea_adv_gps_link: "Chế độ định vị GPS dự phòng",
    tea_set_center_btn: "Đặt tâm lớp",
    tea_adv_gps_label: "Bật chế độ định vị GPS dự phòng (Khi thiết bị giảng viên không có GPS)",
    tea_extend_btn: "+2 Phút",
    tea_reopen_btn: "Mở lại 5 phút",
    tea_close_btn: "Đóng phiên",
    tea_panel2_title: "2. Danh sách Sinh viên",
    tea_spot_check_btn: "Gọi ngẫu nhiên",
    tea_group_maker_btn: "Chia nhóm",
    tea_history_btn: "Lịch sử",
    tea_show_hide_names: "Ẩn/Hiện tên",
    tea_search_placeholder: "Tìm họ tên hoặc mã số sinh viên (Nhấn Enter để đánh dấu Có mặt)...",
    tea_panel4_title: "3. Quản trị và Đồng bộ dữ liệu",
    tea_rebuild_sheet_btn: "Đồng bộ Sheet",
    tea_logout_btn: "Đăng xuất",
    ONBOARD_CONFIRMED: "[HOÀN TẤT] Đã liên kết sinh viên: {name} ({id}).",
    CONFIRMED_PRESENT: "[THÀNH CÔNG] Ghi nhận CÓ MẶT lúc {time} (Khoảng cách: {dist}m).",
    CONFIRMED_LATE: "[THÀNH CÔNG] Ghi nhận ĐI TRỄ lúc {time} (Khoảng cách: {dist}m).",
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
    DEVICE_RESET_OK: "[ĐÃ MỞ KHÓA] Đã đặt lại khóa thiết bị cho sinh viên {id}.",
    btn_open_external_browser: "Mở ngay bằng trình duyệt chính",
    btn_copy_browser_url: "Sao chép link mở Safari / Chrome",
    stu_onboard_rule_title: "Lưu ý tránh bị khóa máy:",
    stu_onboard_rule_1: "• Không mở từ Zalo hoặc Trình quét mã của iPhone.",
    stu_onboard_rule_2: "• Chỉ dùng cố định 1 trình duyệt (Safari hoặc Chrome).",
    perm_guide_title: "Cách mở quyền Vị trí trên thanh địa chỉ:",
    perm_guide_retry_btn: "Kiểm tra lại GPS",
    stu_att_summary_label: "Chuyên cần:",
    stu_att_p: "Có mặt",
    stu_att_l: "Đi trễ",
    stu_att_e: "Có phép",
    stu_att_a: "Vắng",
    tea_open_p2_btn: "Mở điểm danh Phiên 2 (Đột xuất)",
    tea_open_round2_btn: "Mở điểm danh Phiên 2 (Đột xuất)",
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
    ERR_REOPEN_BLOCKED_BY_P2: "[KHÓA MỞ LẠI P1] Không thể mở lại Phiên 1 vì Phiên 2 đã được mở trong buổi học này.",
    ERR_FINAL_READ_ONLY: "[CHỈ ĐỂ XEM] Tab Kết quả cuối chỉ để xem. Vui lòng chuyển sang tab Phiên 1 hoặc Phiên 2 để chấm tay.",
    ERR_PRIVATE_BROWSING: "Bạn đang mở ở chế độ ẩn danh nên không lưu được thiết bị. Hãy mở link này bằng Safari hoặc Chrome thường (không ẩn danh) rồi thử lại.",
    tea_cancel_mistaken_btn: "Hủy phiên nhầm",
    tea_cancel_mistaken_title: "Xóa bỏ phiên vừa mở nhầm hôm nay (Không tính vào lịch sử)",
    stu_p2_pin_hint: "Tự động nộp ngay khi gõ đủ 4 số",
    tea_pin_proj_title: "MÃ PIN ĐIỂM DANH PHIÊN 2 (ĐỔI MỖI 10 GIÂY)",
    tea_pin_spot_hint: "Nhấp đúp vào khung PIN để phóng to toàn màn hình • Nhấn Esc để thu nhỏ",
    tea_hide_names: "Ẩn tên",
    tea_show_names: "Hiện tên",
    tea_reopen_p1_2m_btn: "Mở lại P1 (+2p)",
    modal_confirmed_busy: "Đã xác nhận — Đang xử lý..."
  },
  en: {
    nav_student: "Student",
    nav_teacher: "Lecturer",
    cam_modal_title: "Scan QR Code",
    stu_course_title: "Student Information",
    stu_add_course_btn: "Change Student ID",
    stu_select_lecturer: "Lecturer:",
    stu_select_class: "Course Section:",
    stu_unselected_class_opt: "-- No class selected - Outside scheduled hours --",
    stu_no_course_desc: "Enter your Student ID to link your enrolled classes (only required once per semester).",
    stu_scan_onboard_qr: "Scan Course QR Code",
    stu_toggle_api_link: "Advanced Connection Settings",
    stu_api_url_label: "Server Endpoint (Web App URL):",
    stu_id_label: "Student ID:",
    stu_id_placeholder: "Enter your Student ID...",
    stu_register_btn: "Save and Link Device",
    stu_checkin_title: "Class Attendance",
    stu_gps_readout_idle: "GPS not checked",
    stu_btn_check_gps: "Check GPS",
    btn_cancel_scan: "Close",
    modal_confirm_title: "Confirmation",
    modal_confirm_btn: "Confirm",
    stu_one_tap_checkin_btn: "CHECK IN NOW",
    stu_submitting_btn: "Submitting attendance...",
    tea_login_title: "Lecturer Sign In",
    tea_login_desc: "Enter the login code (6 digits from menu 4) or your Master Key.",
    tea_scan_pair_qr: "Scan Pairing QR Code",
    tea_config_url_link: "Configure Connection URL",
    tea_reset_url_btn: "Restore Default URL",
    tea_api_url_label: "Server Endpoint (Cell B4 in Google Sheet):",
    tea_token_label: "Login code (6 digits from menu 4, or Master Key):",
    tea_token_placeholder: "Enter 6-digit code from menu 4 or Master Key...",
    tea_login_btn: "Sign In as Lecturer",
    tea_panel1_title: "1. Attendance Session Control",
    tea_fullscreen_btn: "Fullscreen",
    tea_select_class: "Active Class Section:",
    tea_unselected_class_opt: "-- No class selected - Outside scheduled hours --",
    tea_open_trigger_btn: "Open Attendance Session",
    tea_confirm_open_prompt: "Confirm opening attendance session for this class section?",
    tea_confirm_open_btn: "Confirm Open",
    tea_cancel_open_btn: "Cancel",
    tea_adv_gps_link: "Fallback GPS Location Mode",
    tea_set_center_btn: "Set class center",
    tea_adv_gps_label: "Enable fallback GPS location mode (When lecturer device has no GPS)",
    tea_extend_btn: "+2 Mins",
    tea_reopen_btn: "Reopen 5 Mins",
    tea_close_btn: "Close Session",
    tea_panel2_title: "2. Student Roster",
    tea_spot_check_btn: "Random Check",
    tea_group_maker_btn: "Split Groups",
    tea_history_btn: "History",
    tea_show_hide_names: "Show/Hide Names",
    tea_search_placeholder: "Search full name or Student ID (Press Enter to mark Present)...",
    tea_panel4_title: "3. Administration and Data Sync",
    tea_rebuild_sheet_btn: "Sync Sheet",
    tea_logout_btn: "Sign Out",
    ONBOARD_CONFIRMED: "[LINKED] Student verified: {name} ({id}).",
    CONFIRMED_PRESENT: "[CONFIRMED] Recorded PRESENT at {time} (Distance: {dist}m).",
    CONFIRMED_LATE: "[CONFIRMED] Recorded LATE at {time} (Distance: {dist}m).",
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
    DEVICE_RESET_OK: "[UNLOCKED] Device lock has been reset for Student ID {id}.",
    btn_open_external_browser: "Open in main browser",
    btn_copy_browser_url: "Copy link for Safari / Chrome",
    stu_onboard_rule_title: "Avoid device lock:",
    stu_onboard_rule_1: "• Do not open inside Zalo or iPhone Code Scanner.",
    stu_onboard_rule_2: "• Always use 1 fixed browser (Safari or Chrome).",
    perm_guide_title: "How to allow Location on the address bar:",
    perm_guide_retry_btn: "Re-check GPS",
    stu_att_summary_label: "Attendance:",
    stu_att_p: "Present",
    stu_att_l: "Late",
    stu_att_e: "Excused",
    stu_att_a: "Absent",
    tea_open_p2_btn: "Open Round 2 Check-In (Surprise)",
    tea_open_round2_btn: "Open Round 2 Check-In (Surprise)",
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
    ERR_REOPEN_BLOCKED_BY_P2: "[REOPEN P1 BLOCKED] Cannot reopen Round 1 because Round 2 has already been opened today.",
    ERR_FINAL_READ_ONLY: "[READ ONLY] Final Result tab is read-only. Switch to Round 1 or Round 2 tab to mark manually.",
    ERR_PRIVATE_BROWSING: "You are in private/incognito mode, so this device cannot be saved. Open this link in regular Safari or Chrome (not incognito) and try again.",
    tea_cancel_mistaken_btn: "Cancel Mistaken",
    tea_cancel_mistaken_title: "Delete mistaken session opened today (Excluded from history)",
    stu_p2_pin_hint: "Auto-submits once all 4 digits are typed",
    tea_pin_proj_title: "ROUND 2 ATTENDANCE PIN (ROTATES EVERY 10S)",
    tea_pin_spot_hint: "Double-click PIN box for full-screen • Press Esc to exit",
    tea_hide_names: "Hide Names",
    tea_show_names: "Show Names",
    tea_reopen_p1_2m_btn: "Reopen P1 (+2m)",
    modal_confirmed_busy: "Confirmed — Processing..."
  }
};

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
let ccsVaultReadyPromise = null;

function openCcsIdb_() {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined' || !indexedDB) return resolve(null);
      const req = indexedDB.open(CCS_IDB_NAME, 1);
      req.onupgradeneeded = () => {
        try {
          const db = req.result;
          if (!db.objectStoreNames.contains(CCS_IDB_STORE)) {
            db.createObjectStore(CCS_IDB_STORE);
          }
        } catch (e) {}
      };
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch (e) {
      resolve(null);
    }
  });
}

async function readCcsIdbVault_() {
  const db = await openCcsIdb_();
  if (!db) return {};
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(CCS_IDB_STORE, 'readonly');
      const store = tx.objectStore(CCS_IDB_STORE);
      const out = {};
      const keys = ['cc_device_cred', 'cc_student_profiles', 'cc_active_inst'];
      let pending = keys.length;
      keys.forEach((k) => {
        try {
          const r = store.get(k);
          r.onsuccess = () => {
            if (r.result !== undefined && r.result !== null) out[k] = r.result;
            if (--pending === 0) resolve(out);
          };
          r.onerror = () => {
            if (--pending === 0) resolve(out);
          };
        } catch (e) {
          if (--pending === 0) resolve(out);
        }
      });
    } catch (e) {
      resolve({});
    }
  });
}

async function writeCcsIdbVault_(entriesObj) {
  if (!entriesObj || typeof entriesObj !== 'object') return false;
  const db = await openCcsIdb_();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(CCS_IDB_STORE, 'readwrite');
      const store = tx.objectStore(CCS_IDB_STORE);
      Object.keys(entriesObj).forEach((k) => {
        if (entriesObj[k] !== undefined && entriesObj[k] !== null) {
          store.put(entriesObj[k], k);
        }
      });
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch (e) {
      resolve(false);
    }
  });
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
  ccsVaultReadyPromise = (async () => {
    try {
      const idbData = await readCcsIdbVault_();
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
      } else {
        const activeCred = (curLocalCred && curLocalCred.length >= 20)
          ? curLocalCred
          : ((curCookieCred && curCookieCred.length >= 20) ? curCookieCred : getOrCreateDeviceCredential());
        safeSetLocal('cc_device_cred', activeCred);
        safeSetCookie('cc_device_cred', activeCred, 365);
        await writeCcsIdbVault_({ cc_device_cred: activeCred });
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
          if (idbKeys.length > 0) {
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
      } else if (localInstIds.length > 0) {
        const actInst = safeGetLocal('cc_active_inst', localInstIds[0]) || localInstIds[0];
        const compact = buildCompactStudentProfileCookie_(actInst, localProfiles[actInst]);
        if (compact) safeSetCookie('cc_stu_min_profile', compact, 365);
        await writeCcsIdbVault_({
          cc_student_profiles: JSON.stringify(localProfiles),
          cc_active_inst: actInst
        });
      }
    } catch (e) {}
    return true;
  })();
  return ccsVaultReadyPromise;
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

  // If this browser already has a saved student profile, it is a verified persistent browser
  if (Object.keys(getStudentProfiles()).length > 0 && !window._ccsCredGeneratedFresh) {
    return { isPrivate: false, reason: '' };
  }

  try {
    if (typeof window.openDatabase === 'function') {
      try {
        window.openDatabase(null, null, null, null);
      } catch (e) {
        return { isPrivate: true, reason: 'SAFARI_OPENDB_PRIVATE' };
      }
    }
    if (navigator.storage && typeof navigator.storage.estimate === 'function') {
      const est = await navigator.storage.estimate();
      if (est && typeof est.quota === 'number' && est.quota > 0 && est.quota < 120 * 1024 * 1024) {
        return { isPrivate: true, reason: 'EPHEMERAL_RAM_QUOTA' };
      }
    }
  } catch (e) {}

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
      safeSetLocal('cc_teacher_auth', JSON.stringify(tAuth));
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

let currentLang = safeGetLocal('cc_lang', 'vi');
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
}

function getTeacherAuth() {
  try {
    const localData = safeGetLocal('cc_teacher_auth', null);
    if (localData) return JSON.parse(localData);
    const sesData = safeGetSession('cc_teacher_auth', null);
    if (sesData) {
      const parsed = JSON.parse(sesData);
      if (parsed.expiresAt && Date.now() > parsed.expiresAt) {
        safeRemoveSession('cc_teacher_auth');
        return null;
      }
      return parsed;
    }
  } catch (e) {}
  return null;
}

function saveTeacherAuth(apiUrl, token, persistence) {
  const payloadObj = {
    apiUrl: normalizeApiUrl(apiUrl),
    token,
    persistence: persistence || 'LOCAL',
    expiresAt: persistence === 'SESSION' ? (Date.now() + 60 * 60 * 1000) : null
  };
  const payload = JSON.stringify(payloadObj);
  if (persistence === 'LOCAL') {
    safeSetLocal('cc_teacher_auth', payload);
  } else {
    safeSetSession('cc_teacher_auth', payload);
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

function analyzeGpsReadingTrail(readings) {
  const r = (Array.isArray(readings) ? readings : []).filter(
    x => x && isFinite(x.lat) && isFinite(x.lng) && isFinite(x.acc)
  );
  if (r.length < 3) return '';
  const same = (k) => r.every(x => x[k] === r[0][k]);
  if (same('lat') && same('lng') && same('acc')) return 'FROZEN_GPS';
  if (same('acc') && Number.isInteger(r[0].acc) && r[0].acc > 0 && r[0].acc % 5 === 0) return 'ROUND_ACCURACY';
  return '';
}

function sampleGpsReadings(pos, windowMs = 3000) {
  const toReading = (p) => (p && p.coords)
    ? { lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy }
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

  // Check timestamp freshness (flag if browser returned a stale coordinate > 3 mins old)
  if (pos.timestamp && Math.abs(Date.now() - Number(pos.timestamp)) > 180000) {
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

async function callBackend(apiUrl, payload, retries = 2) {
  const targetUrl = normalizeApiUrl(apiUrl);
  const action = payload && payload.action ? String(payload.action) : '';
  const netRetryOk = action !== 'TEACHER_AUTH' && (
    ['PING', 'TEACHER_GET_STATE', 'STUDENT_CHECKIN', 'CHECK_RECEIPT'].indexOf(action) !== -1 ||
    Boolean(payload && payload.requestId)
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
        body: JSON.stringify(payload),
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
        if (data.calendarEvents || data.classSchedules || data.classes) {
          ingestServerScheduleData(data);
        }
        if (data.code === 'ERR_SERVER_BUSY' && attempt < retries) {
          showStatus(I18N[currentLang].ERR_SERVER_BUSY, 'warn');
          await new Promise(r => setTimeout(r, 1100 + Math.random() * 800));
          continue;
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
    if (!netRetryOk || attempt === retries) return lastErr;
    await new Promise(r => setTimeout(r, 900));
  }
  return lastErr;
}

let isAppModalBusy = false;
let isConfirmModalBusy = false;

function openAppModal(title, bodyText, confirmLabel, onConfirm, options = {}) {
  isAppModalBusy = false;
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
    const defaultConfirm = currentLang === 'en' ? 'Confirm' : 'Đồng ý';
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
      confirmBtn.textContent = stripRemainingEmojis(
        (options && options.busyLabel) || I18N[currentLang].modal_confirmed_busy
      );
      try {
        if (typeof onConfirm === 'function') await onConfirm();
        if (!(options && options.keepOpenOnConfirm)) {
          closeAppModal(true);
        } else {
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
  appModalReturnFocusEl = document.activeElement;
  document.getElementById('app-modal').classList.remove('hidden');
  if (cardEl && typeof cardEl.focus === 'function') cardEl.focus();
}

let appModalReturnFocusEl = null;
let confirmModalReturnFocusEl = null;

function restoreModalFocus_(el) {
  if (el && el.isConnected && typeof el.focus === 'function') {
    try { el.focus(); } catch (e) {}
  }
}

function closeAppModal(force = false) {
  if (isAppModalBusy && !force) return;
  document.getElementById('app-modal').classList.add('hidden');
  restoreModalFocus_(appModalReturnFocusEl);
  appModalReturnFocusEl = null;
  const cardEl = document.getElementById('app-modal-card');
  if (cardEl) cardEl.classList.remove('modal-wide');
  const extraBtn = document.getElementById('app-modal-extra');
  if (extraBtn) {
    extraBtn.classList.add('hidden');
    extraBtn.disabled = false;
  }
  const cancelBtn = document.getElementById('app-modal-cancel');
  if (cancelBtn) cancelBtn.disabled = false;
  const confirmBtn = document.getElementById('app-modal-confirm');
  if (confirmBtn) {
    confirmBtn.classList.remove('hidden');
    confirmBtn.disabled = false;
    confirmBtn.className = 'btn btn-primary';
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
    (options && options.cancelLabel) || (currentLang === 'en' ? 'Cancel' : 'Hủy')
  );
  confirmBtn.disabled = Boolean(options && options.initialConfirmDisabled);
  confirmBtn.className = (options && options.confirmClass) ? options.confirmClass : 'btn btn-primary';
  confirmBtn.textContent = stripRemainingEmojis(
    confirmLabel || (currentLang === 'en' ? 'Confirm' : 'Xác nhận')
  );

  confirmBtn.onclick = async () => {
    if (isConfirmModalBusy || confirmBtn.disabled) return;
    isConfirmModalBusy = true;
    confirmBtn.disabled = true;
    cancelBtn.disabled = true;
    if (navigator.vibrate) { try { navigator.vibrate(20); } catch (e) {} }
    confirmBtn.textContent = stripRemainingEmojis(
      (options && options.busyLabel) || I18N[currentLang].modal_confirmed_busy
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
  restoreModalFocus_(confirmModalReturnFocusEl);
  confirmModalReturnFocusEl = null;
  const cancelBtn = document.getElementById('confirm-modal-cancel');
  if (cancelBtn) cancelBtn.disabled = false;
  const confirmBtn = document.getElementById('confirm-modal-ok');
  if (confirmBtn) confirmBtn.disabled = false;
}

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  const confirmModal = document.getElementById('confirm-modal');
  if (confirmModal && !confirmModal.classList.contains('hidden')) {
    closeConfirmModal();
    return;
  }
  const appModal = document.getElementById('app-modal');
  if (appModal && !appModal.classList.contains('hidden')) {
    closeAppModal();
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
  const isEn = currentLang === 'en';
  const ua = navigator.userAgent || '';
  const isIos = /iPhone|iPad|iPod/i.test(ua);
  const code = err && typeof err.code === 'number' ? err.code : 0;

  if (code === 1) {
    if (isIos) {
      return isEn
        ? '[LOCATION BLOCKED IN BROWSER] Tap the three-dots (•••) or Page Menu icon on the Safari address bar (or "AA" on older iOS) -> Website Settings -> Location -> Allow.'
        : '[CHƯA CẤP QUYỀN TRÊN TRÌNH DUYỆT] Bấm nút dấu 3 chấm (•••) hoặc biểu tượng Menu bên trái thanh địa chỉ Safari (hoặc chữ "AA" trên iOS cũ) -> Cài đặt trang web -> Vị trí -> Cho phép.';
    }
    return isEn
      ? '[LOCATION BLOCKED IN BROWSER] Tap the Tune/Sliders (or Lock) icon on the left of the address bar -> Permissions -> Location -> Allow.'
      : '[CHƯA CẤP QUYỀN TRÊN TRÌNH DUYỆT] Bấm biểu tượng 2 thanh trượt (hoặc Ổ khóa) ngay bên trái thanh địa chỉ phía trên -> Quyền (Permissions) -> Vị trí (Location) -> Cho phép.';
  }

  return isEn
    ? '[GPS SIGNAL ERROR] Browser has Location permission, but your phone could not lock onto an indoor GPS signal. Please turn on Wi-Fi (for indoor positioning) and Location Services on your phone, then try again.'
    : '[LỖI TÍN HIỆU GPS] Trình duyệt đã có quyền Vị trí nhưng điện thoại chưa bắt được sóng định vị trong phòng. Vui lòng bật biểu tượng Wi-Fi (để hỗ trợ định vị trong nhà) và bật Dịch vụ định vị trên điện thoại rồi bấm lại.';
}

function showGpsPermissionGuideBox() {
  const box = document.getElementById('gps-permission-guide-box');
  if (!box) return;
  const isEn = currentLang === 'en';
  const ua = navigator.userAgent || '';
  const isIos = /iPhone|iPad|iPod/i.test(ua);

  const titleEl = document.getElementById('perm-guide-title');
  const step1El = document.getElementById('perm-guide-step1');
  const step2El = document.getElementById('perm-guide-step2');

  if (titleEl) {
    titleEl.textContent = I18N[currentLang].perm_guide_title;
  }

  if (isIos) {
    if (step1El) {
      step1El.textContent = isEn
        ? 'On Safari address bar: Tap ••• (or "AA") -> "Website Settings" -> "Location" -> "Allow".'
        : 'Trên Safari: Bấm ••• (hoặc chữ AA) trên thanh địa chỉ -> "Cài đặt trang web" -> "Vị trí" -> "Cho phép".';
    }
    if (step2El) {
      step2El.textContent = isEn
        ? 'If still blocked: Open iPhone Settings -> Privacy & Security -> Location Services -> Safari Websites -> Select "While Using the App" & turn ON "Precise Location".'
        : 'Nếu đã Cho phép mà vẫn lỗi: Vào Cài đặt iPhone -> Quyền riêng tư & Bảo mật -> Dịch vụ định vị -> Trang web Safari -> Chọn "Khi dùng ứng dụng" & bật "Vị trí chính xác".';
    }
  } else {
    if (step1El) {
      step1El.textContent = isEn
        ? 'Tap the Tune/Sliders (or Lock) icon on the left of the address bar.'
        : 'Bấm biểu tượng 2 thanh trượt (hoặc Ổ khóa) bên trái thanh địa chỉ.';
    }
    if (step2El) {
      step2El.textContent = isEn
        ? 'Select "Permissions" -> Turn ON "Location".'
        : 'Chọn "Quyền" (Permissions) -> Bật "Vị trí" (Location) sang Cho phép.';
    }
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
  const isEn = currentLang === 'en';
  const doneMsg = isEn ? 'LINK COPIED — PASTE IN SAFARI / CHROME' : 'ĐÃ CHÉP LINK — DÁN VÀO SAFARI / CHROME';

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
  checkIosStandaloneNotice();

  const stuBtn = document.getElementById('btn-mode-student');
  const teaBtn = document.getElementById('btn-mode-teacher');
  const stuView = document.getElementById('view-student');
  const teaView = document.getElementById('view-teacher');

  if (mode === 'TEACHER') {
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
  }
  syncStudentViewportScrollLock();
}

function toggleLanguage() {
  currentLang = currentLang === 'en' ? 'vi' : 'en';
  safeSetLocal('cc_lang', currentLang);
  applyLanguage();
  if (typeof renderStudentCourseSelectors === 'function') renderStudentCourseSelectors();
  if (typeof onAdvStudentGpsToggle === 'function') onAdvStudentGpsToggle();
  if (typeof teacherState !== 'undefined' && teacherState && typeof applyTeacherState === 'function') {
    applyTeacherState(teacherState, false);
  }
}

function applyLanguage() {
  document.documentElement.lang = currentLang;
  document.getElementById('btn-lang').textContent = currentLang === 'en' ? 'EN / VI' : 'VI / EN';
  document.querySelectorAll('[data-i18n]').forEach(el => {
    const key = el.getAttribute('data-i18n');
    if (I18N[currentLang][key]) {
      el.textContent = I18N[currentLang][key];
    }
  });
  document.querySelectorAll('[data-i18n-placeholder]').forEach(el => {
    const key = el.getAttribute('data-i18n-placeholder');
    if (I18N[currentLang][key]) {
      el.setAttribute('placeholder', I18N[currentLang][key]);
    }
  });
  document.querySelectorAll('[data-i18n-title]').forEach(el => {
    const key = el.getAttribute('data-i18n-title');
    if (I18N[currentLang][key]) {
      el.setAttribute('title', I18N[currentLang][key]);
    }
  });
  if (typeof syncRosterVisibilityButtonUI === 'function') syncRosterVisibilityButtonUI();
  if (typeof onAdvStudentGpsToggle === 'function') onAdvStudentGpsToggle();
  const permBox = document.getElementById('gps-permission-guide-box');
  if (permBox && !permBox.classList.contains('hidden') && typeof showGpsPermissionGuideBox === 'function') {
    showGpsPermissionGuideBox();
  }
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
  const isEn = currentLang === 'en';
  const titleEl = document.getElementById('t-ios-guard');
  const step1El = document.getElementById('t-ios-guard-step1');
  const step2El = document.getElementById('t-ios-guard-step2');

  if (!check.browserOk) {
    const isAppleQr = check.webViewType === 'APPLE_CODE_SCANNER';
    banner.classList.toggle('guard-apple-qr', isAppleQr);

    if (isAppleQr) {
      if (titleEl) {
        titleEl.textContent = isEn
          ? 'Do not use iPhone "Code Scanner" (Auto-wipes storage)'
          : 'Không dùng "Trình quét mã" của iPhone (Tự xóa bộ nhớ)';
      }
      if (step1El) {
        step1El.textContent = isEn
          ? 'Tap the Safari icon at the bottom-right corner.'
          : 'Bấm biểu tượng Safari ở góc dưới phải màn hình.';
      }
      if (step2El) {
        step2El.textContent = isEn
          ? 'Or copy link below and paste into Safari:'
          : 'Hoặc chép link bên dưới dán vào ứng dụng Safari:';
      }
    } else {
      if (titleEl) {
        titleEl.textContent = isEn
          ? 'Open in Chrome/Safari, not the Zalo / Messenger / Google Lens in-app browser'
          : 'Mở bằng Chrome/Safari, không dùng trình duyệt trong Zalo / Messenger / Google Lens';
      }
      if (step1El) {
        step1El.textContent = isEn
          ? 'Tap ••• at top-right → select Open in Browser.'
          : 'Bấm ••• góc trên phải → chọn Mở bằng trình duyệt.';
      }
      if (step2El) {
        step2El.textContent = isEn
          ? 'Or copy link below and paste into Safari / Chrome:'
          : 'Hoặc chép link bên dưới dán vào Safari / Chrome:';
      }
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
        window.customOnboardApiUrl = normApi;
        const profiles = getStudentProfiles();
        const instIds = Object.keys(profiles);
        if (instIds.length === 0) {
          const addBox = document.getElementById('box-add-course');
          if (addBox) addBox.classList.remove('hidden');
        } else {
          // Student already bound their MSSV on this device: keep MSSV input hidden and update API URL silently
          instIds.forEach(k => {
            profiles[k].apiUrl = normApi;
          });
          safeSetLocal('cc_student_profiles', JSON.stringify(profiles));
          const addBox = document.getElementById('box-add-course');
          if (addBox) addBox.classList.add('hidden');
        }
      }
    } catch (e) {}
  } else if (pairB64) {
    try {
      const decoded = JSON.parse(atob(pairB64.replace(/-/g, '+').replace(/_/g, '/')));
      if (decoded.api && decoded.tkey) {
        try { history.replaceState(null, '', location.pathname + location.hash); } catch (e) {}
        switchMode('TEACHER');
        document.getElementById('inp-tea-api').value = normalizeApiUrl(decoded.api);
        document.getElementById('inp-tea-token').value = decoded.tkey;
        loginTeacher();
      }
    } catch (e) {}
  }
}

function formatServerMessage(code, params = {}, fallback = '') {
  let tpl = I18N[currentLang][code] || stripRemainingEmojis(fallback) || code;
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
  'tea-rules-inline-status'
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
  el.textContent = currentLang === 'en'
    ? 'No internet connection. Changes cannot be saved until you are back online.'
    : 'Mất kết nối mạng. Thay đổi chưa thể lưu cho đến khi có mạng lại.';
  el.classList.toggle('hidden', !offline);
}

window.addEventListener('online', updateOfflineBar_);
window.addEventListener('offline', updateOfflineBar_);
document.addEventListener('DOMContentLoaded', updateOfflineBar_);