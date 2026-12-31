/**
 * ============================================================================
 * STUDENT CONTROLLER (js/student.js — v3.16.4)
 *  - Course & Lecturer Selector with Real-Time Period / Calendar Auto-Select
 *  - Official Attendance Score (Base 10.0), Same-Day Session Merging, Near-Limit Warning & Exam Ban (CẤM THI)
 *  - Live Classroom Group Assignment Card (#stu-group-card)
 *  - Permanent Student ID Lock after first onboarding (hides input & button)
 *  - Pre-Check & Activate GPS Panel (#gps-panel) with Live High-Accuracy Warm-Up (No GPS Caching)
 *  - Instant 2-Step Address Bar Permission Guide (#gps-permission-guide-box) & Live Permission Recovery
 *  - Anti-Spam Submission Lock (`isSubmitting`) & Today's Verified Receipt Card
 * ============================================================================
 */

let isSubmitting = false;
let stuPendingUnlock = null;
let stuTempProfile = null;
let stuForcedClassId = '';

function getClientUaShort() {
  return String(navigator.userAgent || '').slice(0, 200);
}

async function autoCheckInAfterUnlock() {
  const p = stuPendingUnlock;
  if (!p || p.submitting || isSubmitting) return;
  p.submitting = true;
  showStatus(formatServerMessage('STU_UNLOCKED_AUTO'), 'warn', 'checkin-inline-status');
  stuForcedClassId = p.classId;
  try {
    await executeStudentCheckIn('BUTTON_GPS_CHECKIN');
  } finally {
    stuForcedClassId = '';
    if (stuPendingUnlock === p) stuPendingUnlock = null;
  }
}

async function finishUnlockedCheckIn(profile, instId) {
  const wasTemp = profile === stuTempProfile;
  stuPendingUnlock = null;
  if (wasTemp) {
    const ob = await callBackend(profile.apiUrl, {
      action: 'STUDENT_ONBOARD',
      studentId: profile.studentId,
      credential: getOrCreateDeviceCredential(),
      deviceFp: getHardwareFingerprint(),
      clientMeta: evaluateStudentAntiCheat(),
      ua: getClientUaShort()
    });
    if (ob && ob.ok) {
      saveStudentProfile(profile.installationId || DEFAULT_INST_ID, {
        installationId: profile.installationId || DEFAULT_INST_ID,
        lecturerName: profile.lecturerName || DEFAULT_LECTURER_NAME,
        apiUrl: profile.apiUrl,
        studentId: ob.studentId,
        fullName: ob.fullName,
        enrolledClasses: ob.enrolledClasses
      });
      stuTempProfile = null;
      const addBox = document.getElementById('box-add-course');
      if (addBox) addBox.classList.add('hidden');
      renderStudentCourseSelectors();
      syncStudentViewportScrollLock();
    }
  }
  showStatus(formatServerMessage('STU_USE_THIS_BROWSER'), 'success', 'checkin-inline-status');
}
let isCheckingGps = false;
let checkInCooldownTimer = null;
let stuAttHistoryExpanded = false;
let studentLivePollTimer = null;
let studentModeEpoch = 0;
let lastStudentWakeSyncMs = 0;
window.lockedRound2GpsPos = null; // Pre-locked live GPS coordinate during Round 2 10-second PIN entry
window.pinBoxOpenedAtMs = 0;
window.pinFirstKeyAtMs = 0;
window.pinLastCleanVal = '';

document.addEventListener('visibilitychange', () => {
  if (document.hidden && !isSubmitting) {
    const pinBox = document.getElementById('stu-p2-pin-box');
    if (pinBox && !pinBox.classList.contains('hidden')) {
      cancelStudentPin10sModal();
      showStatus(t('stu_pin_closed_left_browser'), 'warn', 'checkin-inline-status');
    }
  } else if (!document.hidden && currentMode === 'STUDENT') {
    const now = Date.now();
    if (now - lastStudentWakeSyncMs > 1000 && typeof syncStudentLiveScheduleFromServer === 'function') {
      lastStudentWakeSyncMs = now;
      syncStudentLiveScheduleFromServer();
    }
  }
});

window.addEventListener('pageshow', () => {
  if (!document.hidden && currentMode === 'STUDENT') {
    const now = Date.now();
    if (now - lastStudentWakeSyncMs > 1000 && typeof syncStudentLiveScheduleFromServer === 'function') {
      lastStudentWakeSyncMs = now;
      syncStudentLiveScheduleFromServer();
    }
  }
});

window.addEventListener('DOMContentLoaded', () => {
  if (typeof ensureDeviceVaultReady === 'function') {
    ensureDeviceVaultReady().then(() => {
      if (Object.keys(getStudentProfiles()).length > 0 && typeof requestPersistentStudentStorage_ === 'function') {
        requestPersistentStudentStorage_();
      }
    }).catch(() => { getOrCreateDeviceCredential(); });
  } else {
    getOrCreateDeviceCredential();
  }
  migrateStoredUrls();

  const teaApiInput = document.getElementById('inp-tea-api');
  if (teaApiInput) teaApiInput.value = DEFAULT_LECTURER_API;

  applyLanguage();
  checkIosStandaloneNotice();
  handleUrlDeepLinks();
  renderStudentCourseSelectors();
  if (typeof watchBrowserLocationPermission === 'function') {
    watchBrowserLocationPermission();
  }

  const urlParams = new URLSearchParams(window.location.search);
  if (!urlParams.get('onboard') && !urlParams.get('pair') && safeGetLocal('cc_active_mode', 'STUDENT') === 'TEACHER' && getTeacherAuth()) {
    switchMode('TEACHER');
  } else {
    syncStudentViewportScrollLock();
    syncStudentLiveScheduleFromServer();
    startStudentLiveSessionPolling();
  }
});

function startStudentLiveSessionPolling() {
  if (studentLivePollTimer) {
    clearInterval(studentLivePollTimer);
    studentLivePollTimer = null;
  }
  if (typeof currentMode !== 'undefined' && currentMode !== 'STUDENT') return;
  studentLivePollTimer = setInterval(() => {
    if (!document.hidden && currentMode === 'STUDENT' && !isSubmitting && !pingInFlight) {
      const now = Date.now();
      if (pingNextAllowedAtMs > 0 && now < pingNextAllowedAtMs) return;
      // Idle (no open session on the last PING): poll every 10s instead of 5s to spare the server quota.
      if (pingBackoffMs === 0 && !studentAnySessionOpen && now - studentLastPollMs < 9000) return;
      studentLastPollMs = now;
      syncStudentLiveScheduleFromServer();
    }
  }, 5000);
}

function stopStudentLiveSessionPolling() {
  studentModeEpoch++;
  pingSeq++;
  pingInFlight = false;
  pingBackoffMs = 0;
  pingNextAllowedAtMs = 0;
  if (studentLivePollTimer) {
    clearInterval(studentLivePollTimer);
    studentLivePollTimer = null;
  }
  if (checkInCooldownTimer) {
    clearInterval(checkInCooldownTimer);
    checkInCooldownTimer = null;
  }
  const pinBox = document.getElementById('stu-p2-pin-box');
  if (pinBox && !pinBox.classList.contains('hidden')) {
    cancelStudentPin10sModal();
  }
  if (typeof window !== 'undefined') {
    window.lockedRound2GpsPos = null;
    window.lockedRound2TrailReadings = null;
  }
}

let pingInFlight = false;
let pingSeq = 0;
let pingBackoffMs = 0;
let pingNextAllowedAtMs = 0;
let studentAnySessionOpen = true;
let studentLastPollMs = 0;
let studentHasManuallySelectedClass = false;
let studentExplicitClassId = '';
let lastAutoFocusedOpenSessionId = '';
let studentAuthMismatchStreak = 0;
let stuMakeupPreloadScheduled = false;
let stuLivePublicClasses = [];
let stuTodayMakeupReceipts = [];
let stuPendingMakeupReceipts = [];
let stuMakeupCheckInActive = false;
let stuMakeupHostClassId = '';
let stuMakeupTargetDate = '';
let stuMakeupFallbackDates = [];

function isIosSafariNonStandalone_() {
  try {
    const ua = String(navigator.userAgent || '');
    const isIos = /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && Number(navigator.maxTouchPoints || 0) > 1);
    if (!isIos) return false;
    const isStandalone = Boolean(window.navigator.standalone) || Boolean(window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
    const isWebView = /Zalo|FBAN|FBAV|Line|Instagram|MicroMessenger|CriOS|FxiOS|EdgiOS/i.test(ua);
    return !isStandalone && !isWebView;
  } catch (e) {
    return false;
  }
}

function dismissIosHomeScreenTip() {
  safeSetLocal('cc_ios_homescreen_tip_dismissed', '1');
  const el = document.getElementById('stu-ios-homescreen-tip');
  if (el) el.classList.add('hidden');
}

function renderStudentSessionResilienceBanners_(activeProfile) {
  const warnEl = document.getElementById('stu-session-warn-banner');
  if (warnEl) {
    if (activeProfile && activeProfile.studentId && studentAuthMismatchStreak >= 2) {
      warnEl.textContent = t('stu_session_warn_mismatch');
      warnEl.classList.remove('hidden');
    } else {
      warnEl.classList.add('hidden');
      warnEl.textContent = '';
    }
  }
  const tipEl = document.getElementById('stu-ios-homescreen-tip');
  if (tipEl) {
    const dismissed = safeGetLocal('cc_ios_homescreen_tip_dismissed', '') === '1';
    const showTip = Boolean(activeProfile && activeProfile.studentId && !dismissed && isIosSafariNonStandalone_());
    tipEl.classList.toggle('hidden', !showTip);
  }
}

/**
 * Fetches live Google Calendar & Period Schedule metadata from Backend in background
 * while preserving 100% of existing student profile data.
 */
async function syncStudentLiveScheduleFromServer() {
  if (typeof currentMode !== 'undefined' && currentMode !== 'STUDENT') return;
  if (pingInFlight) return;
  const epoch = studentModeEpoch;
  const seq = ++pingSeq;
  pingInFlight = true;

  try {
    if (typeof ensureDeviceVaultReady === 'function') {
      try { await ensureDeviceVaultReady(); } catch (e) {}
    }
    if (seq !== pingSeq || epoch !== studentModeEpoch || (typeof currentMode !== 'undefined' && currentMode !== 'STUDENT')) return;
    const profiles = getStudentProfiles();
    const instIds = Object.keys(profiles);
    const activeInst = safeGetLocal('cc_active_inst', instIds[0] || '');
    const activeProfile = profiles[activeInst];
    const apiUrl = activeProfile ? activeProfile.apiUrl : (stuPendingUnlock && stuPendingUnlock.apiUrl) || DEFAULT_LECTURER_API;

    const pingPayload = { action: 'PING' };
    const pingSid = (activeProfile && activeProfile.studentId) || (stuPendingUnlock ? stuPendingUnlock.studentId : '');
    const pingCred = safeGetLocal('cc_device_cred', '') || safeGetCookie('cc_device_cred', '');
    if (pingSid) {
      pingPayload.studentId = pingSid;
      if (pingCred && pingCred.length >= 20) pingPayload.credential = pingCred;
    } else if (pingCred && pingCred.length >= 20 && !window._ccsCredGeneratedFresh) {
      pingPayload.credential = pingCred;
    }
    const pingRes = await callBackend(apiUrl, pingPayload, 1);
    if (seq !== pingSeq || epoch !== studentModeEpoch || (typeof currentMode !== 'undefined' && currentMode !== 'STUDENT')) return;
    if (!pingRes || !pingRes.ok) {
      pingBackoffMs = pingBackoffMs > 0 ? Math.min(30000, pingBackoffMs * 2) : 10000;
      pingNextAllowedAtMs = Date.now() + pingBackoffMs;
      return;
    }
    pingBackoffMs = 0;
    pingNextAllowedAtMs = 0;
    if (isSubmitting) return;

    studentAnySessionOpen = Array.isArray(pingRes.classes) ? pingRes.classes.some(c => c && c.sessionOpenNow) : true;
    stuLivePublicClasses = Array.isArray(pingRes.classes) ? pingRes.classes.slice() : [];
    if (pingRes.studentAuth === true && Array.isArray(pingRes.todayMakeupReceipts)) {
      stuTodayMakeupReceipts = pingRes.todayMakeupReceipts.slice();
    }
    if (pingRes.studentAuth === true && Array.isArray(pingRes.pendingMakeupReceipts)) {
      stuPendingMakeupReceipts = pingRes.pendingMakeupReceipts.slice();
    }
    if (stuPendingUnlock && !stuPendingUnlock.submitting) {
      const pend = stuPendingUnlock;
      const pendCls = (Array.isArray(pingRes.classes) ? pingRes.classes : []).find(c => c && c.classId === pend.classId);
      const stillOpen = !pendCls || (pendCls.sessionOpenNow &&
        (!pend.sessionId || String(pendCls.activeSessionId || '') === pend.sessionId));
      if (!stillOpen) {
        stuPendingUnlock = null;
      } else if (pingRes.studentAuth === true) {
        autoCheckInAfterUnlock();
      }
    }
    ingestServerScheduleData(pingRes);
    notifyAnchorRevertedIfAny(pingRes);
    const latestProfiles = getStudentProfiles();
    let latestInstIds = Object.keys(latestProfiles);
    if (latestInstIds.length === 0 && pingRes.studentAuth === true && pingRes.recoveredStudent && pingRes.recoveredStudent.studentId) {
      const recInstId = pingRes.installationId || DEFAULT_INST_ID;
      const serverClassMapRec = {};
      (Array.isArray(pingRes.classes) ? pingRes.classes : []).forEach(sc => {
        if (sc && sc.classId) serverClassMapRec[sc.classId] = sc;
      });
      const recStatsMap = (pingRes.studentStats && typeof pingRes.studentStats === 'object') ? pingRes.studentStats : {};
      const recEnrolled = (Array.isArray(pingRes.enrolledClassIds) ? pingRes.enrolledClassIds : []).map(cid => {
        const sc = serverClassMapRec[cid];
        return sc ? {
          classId: sc.classId,
          className: sc.className || sc.classId,
          scheduleInfo: sc.scheduleInfo || null,
          sessionOpenNow: Boolean(sc.sessionOpenNow),
          activeRound: Number(sc.activeRound || 1),
          activeSessionId: String(sc.activeSessionId || ''),
          activeQrMode: String(sc.activeQrMode || 'STATIC'),
          round2OpenedToday: Boolean(sc.round2OpenedToday),
          activeGroupSplit: sc.activeGroupSplit || null,
          attendanceStats: recStatsMap[cid] || null
        } : { classId: cid, className: cid, attendanceStats: recStatsMap[cid] || null };
      });
      saveStudentProfile(recInstId, {
        installationId: recInstId,
        lecturerName: pingRes.lecturerName || DEFAULT_LECTURER_NAME,
        apiUrl: apiUrl,
        studentId: pingRes.recoveredStudent.studentId,
        fullName: pingRes.recoveredStudent.fullName || pingRes.recoveredStudent.studentId,
        enrolledClasses: recEnrolled
      });
      studentAuthMismatchStreak = 0;
      if (recEnrolled.length > 0) {
        safeSetLocal('cc_last_known_own_classes', JSON.stringify(recEnrolled.map(c => c.classId)));
      }
      renderStudentCourseSelectors();
      syncStudentViewportScrollLock();
      latestInstIds = Object.keys(getStudentProfiles());
    }
    const refreshedProfiles = getStudentProfiles();
    let latestActiveInst = safeGetLocal('cc_active_inst', latestInstIds[0] || '');
    if (!refreshedProfiles[latestActiveInst]) latestActiveInst = latestInstIds[0] || '';
    const latestActiveProfile = latestActiveInst ? refreshedProfiles[latestActiveInst] : null;
    if (latestActiveProfile && latestActiveProfile.studentId) {
      if (pingRes.studentAuth === true) {
        studentAuthMismatchStreak = 0;
        if (Array.isArray(pingRes.enrolledClassIds) && pingRes.enrolledClassIds.length > 0) {
          safeSetLocal('cc_last_known_own_classes', JSON.stringify(pingRes.enrolledClassIds));
        }
      } else {
        studentAuthMismatchStreak++;
      }
    } else {
      studentAuthMismatchStreak = 0;
    }
    renderStudentSessionResilienceBanners_(latestActiveProfile);
    if (!stuMakeupPreloadScheduled && !stuMakeupState.loaded && !stuMakeupState.loading) {
      stuMakeupPreloadScheduled = true;
      setTimeout(() => {
        if (currentMode === 'STUDENT' && !stuMakeupState.loaded && !stuMakeupState.loading) {
          loadStudentMakeupSchedule(false);
        }
      }, 1200);
    }
    let enrolledChanged = false;
    // Merge any updated class metadata and dynamically sync enrolledClassIds when authenticated
    if (latestActiveProfile && Array.isArray(pingRes.classes)) {
      const serverClassMap = {};
      pingRes.classes.forEach(sc => {
        if (sc && sc.classId) serverClassMap[sc.classId] = sc;
      });
      const statsMap = (pingRes.studentStats && typeof pingRes.studentStats === 'object') ? pingRes.studentStats : {};
      const stuAuthed = pingRes.studentAuth === true;
      const prevEnrolled = Array.isArray(latestActiveProfile.enrolledClasses) ? latestActiveProfile.enrolledClasses : [];
      const enrolledBeforeJson = JSON.stringify(prevEnrolled);
      const mapEnrolledEntry = (ec, sc) => {
        const base = ec ? Object.assign({}, ec) : { classId: sc.classId, className: sc.className || sc.classId };
        delete base.activeQrSecret;
        const cid = base.classId || (sc && sc.classId) || '';
        const st = (stuAuthed && statsMap[cid]) || base.attendanceStats || null;
        return sc ? Object.assign({}, base, {
          className: sc.className || base.className,
          scheduleInfo: sc.scheduleInfo || base.scheduleInfo,
          sessionOpenNow: Boolean(sc.sessionOpenNow),
          activeRound: Number(sc.activeRound || 1),
          activeSessionId: String(sc.activeSessionId || ''),
          activeQrMode: String(sc.activeQrMode || 'STATIC'),
          round2OpenedToday: Boolean(sc.round2OpenedToday),
          activeGroupSplit: (stuAuthed && sc.activeGroupSplit !== undefined) ? sc.activeGroupSplit : (base.activeGroupSplit || null),
          attendanceStats: st
        }) : Object.assign({}, base, { attendanceStats: st });
      };
      if (stuAuthed && Array.isArray(pingRes.enrolledClassIds)) {
        const prevById = {};
        prevEnrolled.forEach(ec => {
          if (ec && ec.classId) prevById[ec.classId] = ec;
        });
        const nextEnrolled = [];
        const seenIds = new Set();
        pingRes.enrolledClassIds.forEach(rawCid => {
          const cid = String(rawCid || '').trim();
          if (!cid || seenIds.has(cid)) return;
          if (typeof REMOVED_SAMPLE_CLASSES !== 'undefined' && REMOVED_SAMPLE_CLASSES.includes(cid.toUpperCase())) return;
          seenIds.add(cid);
          const sc = serverClassMap[cid] || null;
          const ec = prevById[cid] || null;
          if (!ec && !sc) {
            nextEnrolled.push({ classId: cid, className: cid, attendanceStats: statsMap[cid] || null });
          } else {
            nextEnrolled.push(mapEnrolledEntry(ec, sc));
          }
        });
        latestActiveProfile.enrolledClasses = nextEnrolled;
      } else if (Array.isArray(latestActiveProfile.enrolledClasses)) {
        latestActiveProfile.enrolledClasses = prevEnrolled.map(ec => mapEnrolledEntry(ec, ec && serverClassMap[ec.classId]));
      }
      enrolledChanged = JSON.stringify(latestActiveProfile.enrolledClasses) !== enrolledBeforeJson;
      if (enrolledChanged && latestActiveInst) saveStudentProfile(latestActiveInst, latestActiveProfile);
    }
    if (!isSubmitting && currentMode === 'STUDENT' && latestInstIds.length > 0) {
      const pinBox = document.getElementById('stu-p2-pin-box');
      const isPinBoxOpen = Boolean(pinBox && !pinBox.classList.contains('hidden'));
      if (isPinBoxOpen) {
        const selClassEl = document.getElementById('sel-student-class');
        const curClassId = selClassEl ? selClassEl.value : '';
        const activeCls = stuMakeupCheckInActive
          ? getActiveMakeupHostClassObj_()
          : ((latestActiveProfile && Array.isArray(latestActiveProfile.enrolledClasses))
              ? latestActiveProfile.enrolledClasses.find(c => c && c.classId === curClassId)
              : null);
        if (activeCls && activeCls.sessionOpenNow && Number(activeCls.activeRound || 1) === 2) {
          if (String(activeCls.activeQrMode || 'STATIC').toUpperCase() !== 'PIN_10S') {
            const savedGps = window.lockedRound2GpsPos;
            cancelStudentPin10sModal();
            if (!isSubmitting) {
              executeStudentCheckIn('BUTTON_GPS_CHECKIN', savedGps);
            }
          }
          return;
        }
        cancelStudentPin10sModal();
      }
      renderStudentMakeupCheckInPanel_();
      const selFocusEl = document.getElementById('sel-student-class');
      if (enrolledChanged || !selFocusEl || document.activeElement !== selFocusEl) onStudentInstChange(true);
    }
  } catch (e) {
    if (seq === pingSeq && epoch === studentModeEpoch && (typeof currentMode === 'undefined' || currentMode === 'STUDENT')) {
      pingBackoffMs = pingBackoffMs > 0 ? Math.min(30000, pingBackoffMs * 2) : 10000;
      pingNextAllowedAtMs = Date.now() + pingBackoffMs;
    }
  } finally {
    if (seq === pingSeq) {
      pingInFlight = false;
    }
  }
}

let anchorRevertShownKey_ = '';

function notifyAnchorRevertedIfAny(res) {
  if (!res) return;
  const CODE = 'ANCHOR_OUTLIER_REVERTED';
  let hitKey = '';
  if (res.code === CODE) hitKey = 'top';
  const stats = res.studentStats && typeof res.studentStats === 'object' ? res.studentStats : {};
  Object.keys(stats).forEach(cid => { if (!hitKey && stats[cid] && stats[cid].code === CODE) hitKey = cid + ':' + (stats[cid].sessionId || ''); });
  (Array.isArray(res.classes) ? res.classes : []).forEach(c => { if (!hitKey && c && c.code === CODE) hitKey = c.classId + ':' + (c.activeSessionId || ''); });
  if (!hitKey || hitKey === anchorRevertShownKey_) return;
  anchorRevertShownKey_ = hitKey;
  showStatus(formatServerMessage(CODE), 'warn', 'checkin-inline-status');
}

function renderStudentCourseSelectors() {
  const profiles = getStudentProfiles();
  const instIds = Object.keys(profiles);
  const hasBox = document.getElementById('student-has-courses');
  const noBox = document.getElementById('student-no-courses');
  const addBox = document.getElementById('box-add-course');
  const inpId = document.getElementById('inp-student-id');
  const lblId = document.getElementById('lbl-student-id');
  const btnSubmit = document.getElementById('btn-submit-onboard');
  const rulesBox = document.getElementById('onboard-compact-rules');

  if (instIds.length === 0) {
    hasBox.classList.add('hidden');
    noBox.classList.remove('hidden');
    addBox.classList.remove('hidden');
    if (rulesBox) rulesBox.classList.remove('hidden');
    if (inpId) {
      inpId.disabled = false;
      inpId.readOnly = false;
      inpId.classList.remove('hidden');
    }
    if (lblId) lblId.classList.remove('hidden');
    if (btnSubmit) {
      btnSubmit.disabled = false;
      btnSubmit.classList.remove('hidden');
    }
    renderStudentAttendanceSummary('', '');
    syncStudentCheckInButtonState('', false);
    return;
  }

  // Once Student ID is entered and linked, permanently lock and hide the MSSV input & submit button
  hasBox.classList.remove('hidden');
  noBox.classList.add('hidden');
  addBox.classList.add('hidden');
  if (rulesBox) {
    const ac = evaluateStudentAntiCheat();
    rulesBox.classList.toggle('hidden', Boolean(ac && ac.browserOk));
  }
  if (inpId) {
    inpId.disabled = true;
    inpId.readOnly = true;
    inpId.classList.add('hidden');
  }
  if (lblId) lblId.classList.add('hidden');
  if (btnSubmit) {
    btnSubmit.disabled = true;
    btnSubmit.classList.add('hidden');
  }

  const selInst = document.getElementById('sel-student-inst');
  const lblInst = document.getElementById('lbl-student-inst');
  const showMultiLecturer = instIds.length > 1;
  selInst.classList.toggle('hidden', !showMultiLecturer);
  if (lblInst) lblInst.classList.toggle('hidden', !showMultiLecturer);

  let activeInst = safeGetLocal('cc_active_inst', instIds[0]);
  if (!profiles[activeInst]) activeInst = instIds[0];
  selInst.innerHTML = instIds.map(id => {
    const p = profiles[id];
    return `<option value="${escapeHtml(id)}" ${id === activeInst ? 'selected' : ''}>${escapeHtml(p.lecturerName)} (${escapeHtml(p.studentId)})</option>`;
  }).join('');
  selInst.value = activeInst;

  const hasExistingSel = Boolean(document.getElementById('sel-student-class') && document.getElementById('sel-student-class').value);
  onStudentInstChange(hasExistingSel);
  renderStudentSessionResilienceBanners_(profiles[activeInst]);
}

function onStudentInstChange(preserveManualSelection = false) {
  if (!preserveManualSelection) {
    studentHasManuallySelectedClass = false;
    studentExplicitClassId = '';
  }
  const profiles = getStudentProfiles();
  const instIds = Object.keys(profiles);
  const selInstEl = document.getElementById('sel-student-inst');
  const selInst = (selInstEl && selInstEl.value && profiles[selInstEl.value]) ? selInstEl.value : (instIds[0] || '');
  const p = profiles[selInst];
  if (!p) return;

  safeSetLocal('cc_active_inst', selInst);
  const selClass = document.getElementById('sel-student-class');
  const currentSelectedVal = preserveManualSelection ? selClass.value : '';

  const enrolled = (p.enrolledClasses || []).filter(
    c => c && !REMOVED_SAMPLE_CLASSES.includes(String(c.classId || '').trim().toUpperCase())
  );

  // Track single-open-session auto-focus once per activeSessionId while preserving subsequent manual choices
  const openClasses = enrolled.filter(c => c && c.sessionOpenNow);
  if (openClasses.length === 1) {
    const openSesId = String(openClasses[0].activeSessionId || openClasses[0].classId || '');
    if (openSesId && openSesId !== lastAutoFocusedOpenSessionId) {
      studentHasManuallySelectedClass = false;
      studentExplicitClassId = '';
      lastAutoFocusedOpenSessionId = openSesId;
    }
  }

  // Resolve real-time class from Open Session / Google Calendar / Period Slots / CLASS_SCHEDULE
  // When MULTIPLE_OPEN (matchedClassId === ''), do NOT fall back to the first open class
  const scheduleMatch = resolveActiveClassBySchedule(enrolled, new Date());
  const hasValidCurrentSel = Boolean(currentSelectedVal && enrolled.some(c => c.classId === currentSelectedVal));
  const autoClassId = (preserveManualSelection && studentHasManuallySelectedClass && hasValidCurrentSel)
    ? currentSelectedVal
    : (scheduleMatch.matchedClassId || '');

  const unselectedLabel = t('stu_unselected_class_opt');
  const optionsHtml = [
    `<option value="" ${autoClassId === '' ? 'selected' : ''}>${escapeHtml(unselectedLabel)}</option>`
  ].concat(
    enrolled.map(c => {
      const isSelected = c.classId === autoClassId;
      const openTag = c.sessionOpenNow ? t('stu_opt_session_open_tag') : '';
      return `<option value="${escapeHtml(c.classId)}" ${isSelected ? 'selected' : ''}>${escapeHtml(formatClassOptionLabel(c) + openTag)}</option>`;
    })
  );

  selClass.innerHTML = optionsHtml.join('');
  selClass.value = autoClassId;
  updateStudentClassSelectionUI(selInst, scheduleMatch);

  selClass.onchange = () => {
    studentHasManuallySelectedClass = true;
    studentExplicitClassId = selClass.value || '';
    if (selClass.value) {
      safeSetLocal('cc_last_class_' + selInst, selClass.value);
    }
    updateStudentClassSelectionUI(selInst, scheduleMatch);
  };

  document.getElementById('stu-bound-info').textContent = t('stu_bound_info_fmt', {
    fullName: p.fullName,
    studentId: p.studentId
  });
}

function updateStudentClassSelectionUI(instId, scheduleMatch) {
  const selClass = document.getElementById('sel-student-class');
  const hintBar = document.getElementById('stu-schedule-hint');
  const selectedClassId = selClass ? selClass.value : '';

  if (selClass) {
    selClass.classList.toggle('unselected-warning', !selectedClassId);
  }

  if (hintBar) {
    if (scheduleMatch && !scheduleMatch.isOffHours && scheduleMatch.matchedClassId) {
      hintBar.className = 'schedule-hint-bar matched';
      hintBar.textContent = t('stu_hint_scheduled', { label: scheduleMatch.label });
      hintBar.classList.remove('hidden');
    } else if (scheduleMatch && scheduleMatch.source === 'MULTIPLE_OPEN' && !selectedClassId) {
      hintBar.className = 'schedule-hint-bar off-hours';
      hintBar.textContent = t('stu_hint_multiple_open');
      hintBar.classList.remove('hidden');
    } else if (!selectedClassId) {
      hintBar.className = 'schedule-hint-bar off-hours';
      hintBar.textContent = t('stu_hint_off_hours');
      hintBar.classList.remove('hidden');
    } else {
      hintBar.className = 'schedule-hint-bar';
      hintBar.textContent = t('stu_hint_selected', { classId: selectedClassId });
      hintBar.classList.remove('hidden');
    }
  }

  renderStudentAttendanceSummary(instId, selectedClassId);
  renderTodayStudentReceipt(selectedClassId);
}

function normalizeSessionDayKey(sessionKey) {
  const raw = String(sessionKey || '').trim();
  if (!raw) return getTodayDateKey();
  // Match SES_<classId>_20261103_151600 or HIST_<classId>_20261020 -> 2026-11-03
  const mSes = raw.match(/_(\d{4})(\d{2})(\d{2})(?:_|$)/);
  if (mSes) return `${mSes[1]}-${mSes[2]}-${mSes[3]}`;
  // Match 2026-11-03
  const mIso = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (mIso) return `${mIso[1]}-${mIso[2]}-${mIso[3]}`;
  // Match 03/11/2026
  const mDmy = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (mDmy) {
    return `${mDmy[3]}-${String(mDmy[2]).padStart(2, '0')}-${String(mDmy[1]).padStart(2, '0')}`;
  }
  return raw;
}

function formatDisplayDateFromKey(dayKey) {
  const norm = normalizeSessionDayKey(dayKey);
  const m = norm.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  const d = new Date();
  const pad2 = n => String(n).padStart(2, '0');
  return `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${d.getFullYear()}`;
}

function formatNowTimeHhMmSs() {
  const d = new Date();
  const pad2 = n => String(n).padStart(2, '0');
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

function recordLocalStudentSessionMark(studentId, classId, sessionKey, status, timeStr = '') {
  const sid = String(studentId || '').trim().toUpperCase();
  const cid = String(classId || '').trim();
  const dayKey = normalizeSessionDayKey(sessionKey);
  const st = String(status || '').trim().toUpperCase();
  if (!sid || !cid || !dayKey) return;

  const storageKey = `cc_stu_att_marks_${sid}_${cid}`;
  let map = {};
  try {
    const raw = safeGetLocal(storageKey, null);
    if (raw) map = JSON.parse(raw) || {};
  } catch (e) {
    map = {};
  }

  if (st === 'P' || st === 'L' || st === 'E' || st === 'A' || st === '-') {
    const normalizedStatus = st === '-' ? 'A' : st;
    const prev = map[dayKey];
    const prevTime = (prev && typeof prev === 'object' && prev.time) ? prev.time : '';
    map[dayKey] = {
      status: normalizedStatus,
      date: formatDisplayDateFromKey(dayKey),
      time: timeStr || prevTime || formatNowTimeHhMmSs(),
      ts: (prev && typeof prev === 'object' && prev.ts) ? prev.ts : Date.now()
    };
    safeSetLocal(storageKey, JSON.stringify(map));
  }
}

function getLocalStudentAttendanceHistory(studentId, classId) {
  const sid = String(studentId || '').trim().toUpperCase();
  const cid = String(classId || '').trim();
  if (!sid || !cid) return [];

  // Ensure today's receipt (if any) is synced into local marks
  try {
    const todayRecRaw = safeGetLocal(`cc_receipt_${cid}_${getTodayDateKey()}`, null);
    if (todayRecRaw) {
      const rec = JSON.parse(todayRecRaw);
      if (rec && (!rec.studentId || String(rec.studentId).trim().toUpperCase() === sid) && rec.status) {
        recordLocalStudentSessionMark(sid, cid, getTodayDateKey(), rec.status, rec.time || '');
      }
    }
  } catch (e) {}

  let localMap = {};
  try {
    const raw = safeGetLocal(`cc_stu_att_marks_${sid}_${cid}`, null);
    if (raw) localMap = JSON.parse(raw) || {};
  } catch (e) {
    localMap = {};
  }

  const list = [];
  Object.keys(localMap).forEach(k => {
    const item = localMap[k];
    if (!item) return;
    if (typeof item === 'string') {
      list.push({
        dayKey: k,
        status: item === '-' ? 'A' : item,
        date: formatDisplayDateFromKey(k),
        time: '',
        ts: 0
      });
    } else if (typeof item === 'object' && item.status) {
      list.push({
        dayKey: k,
        status: item.status === '-' ? 'A' : item.status,
        date: item.date || formatDisplayDateFromKey(k),
        time: item.time || '',
        ts: Number(item.ts || 0)
      });
    }
  });

  list.sort((a, b) => {
    if (b.dayKey !== a.dayKey) return b.dayKey.localeCompare(a.dayKey);
    return b.ts - a.ts;
  });
  return list;
}

function computeAttendanceScoreAndExamStatus(countP, countL, countE, countA, manualExamBan = false, rules = null) {
  return evaluateAttendanceRules(countP, countL, countE, countA, manualExamBan, rules);
}

function getMergedStudentClassStats(studentId, classId, serverStats) {
  const sid = String(studentId || '').trim().toUpperCase();
  const cid = String(classId || '').trim();
  const srv = (serverStats && typeof serverStats === 'object')
    ? serverStats
    : { P: 0, L: 0, E: 0, A: 0, total: 0, manualExamBan: false, history: [] };

  if (!sid || !cid) {
    const base = computeAttendanceScoreAndExamStatus(srv.P, srv.L, srv.E, srv.A, srv.manualExamBan, srv.rules);
    base.history = [];
    return base;
  }

  // Merge sheet history (already deduplicated by dayKey on backend) + local device history by calendar dayKey
  // Strictly show only past/completed sessions that exist on the Sheet schedule, hiding future & accidental dates
  const todayKey = getTodayDateKey();
  const courseDates = (typeof getClassCourseSessionDates === 'function')
    ? getClassCourseSessionDates(cid, null)
    : [];
  const allowedSheetSet = new Set(courseDates.map(cd => cd.dayKey));
  const hasSheetSchedule = allowedSheetSet.size > 0;

  const dayMap = {};
  if (Array.isArray(srv.history)) {
    srv.history.forEach(item => {
      if (!item) return;
      const dKey = normalizeSessionDayKey(item.dayKey || item.date || item.sessionId || '');
      if (!dKey) return;
      const rawSt = String(item.status || '-').trim().toUpperCase();
      if (rawSt === 'OPEN') return;
      if (/^\d{4}-\d{2}-\d{2}$/.test(dKey) && dKey > todayKey && rawSt !== 'P' && rawSt !== 'L' && rawSt !== 'E') {
        return;
      }
      if (hasSheetSchedule && /^\d{4}-\d{2}-\d{2}$/.test(dKey) && !allowedSheetSet.has(dKey)) {
        return;
      }
      const normSt = (rawSt === '-' || rawSt === 'X') ? 'A' : rawSt;
      dayMap[dKey] = {
        dayKey: dKey,
        status: normSt,
        date: item.date || formatDisplayDateFromKey(dKey),
        time: item.time || '',
        ts: 0,
        fromServer: true
      };
    });
  }

  const serverDayKeys = new Set();
  if (Array.isArray(srv.history)) {
    srv.history.forEach(item => {
      if (!item) return;
      const k = normalizeSessionDayKey(item.dayKey || item.date || item.sessionId || '');
      if (k && String(item.status || '-').trim().toUpperCase() !== 'OPEN') serverDayKeys.add(k);
    });
  }
  const srvCountTotal = Number(srv.total || 0) || (Number(srv.P || 0) + Number(srv.L || 0) + Number(srv.E || 0) + Number(srv.A || 0));
  const useLocalSupplement = (Array.isArray(srv.history) && srv.history.length > 0) || srvCountTotal === 0;

  let supP = 0, supL = 0, supE = 0, supA = 0;
  const localHistory = useLocalSupplement ? getLocalStudentAttendanceHistory(sid, cid) : [];
  localHistory.forEach(item => {
    if (!item || !item.dayKey) return;
    const dKey = normalizeSessionDayKey(item.dayKey);
    if (hasSheetSchedule && /^\d{4}-\d{2}-\d{2}$/.test(dKey) && !allowedSheetSet.has(dKey)) {
      return;
    }
    if (serverDayKeys.has(dKey) || dayMap[dKey]) return;
    const localSt = item.status === '-' ? 'A' : item.status;
    dayMap[dKey] = {
      dayKey: dKey,
      status: localSt,
      date: item.date || formatDisplayDateFromKey(dKey),
      time: item.time || '',
      ts: Number(item.ts || 0),
      fromServer: false
    };
    if (localSt === 'P') supP++;
    else if (localSt === 'L') supL++;
    else if (localSt === 'E') supE++;
    else if (localSt === 'A') supA++;
  });

  const mergedHistory = Object.values(dayMap).sort((a, b) => {
    if (b.dayKey !== a.dayKey) return b.dayKey.localeCompare(a.dayKey);
    return b.ts - a.ts;
  });

  const finalP = Number(srv.P || 0) + supP;
  const finalL = Number(srv.L || 0) + supL;
  const finalE = Number(srv.E || 0) + supE;
  const finalA = Number(srv.A || 0) + supA;

  const computed = computeAttendanceScoreAndExamStatus(finalP, finalL, finalE, finalA, srv.manualExamBan, srv.rules);
  computed.rules = srv.rules || null;
  computed.history = mergedHistory;
  return computed;
}

function updateStoredStudentClassStats(instId, classId, statsObj) {
  if (!instId || !classId || !statsObj) return;
  const profiles = getStudentProfiles();
  const p = profiles[instId];
  if (!p || !Array.isArray(p.enrolledClasses)) return;
  p.enrolledClasses = p.enrolledClasses.map(ec =>
    ec && ec.classId === classId
      ? Object.assign({}, ec, {
          attendanceStats: statsObj.rules
            ? statsObj
            : Object.assign({}, statsObj, { rules: ec.attendanceStats ? ec.attendanceStats.rules : undefined })
        })
      : ec
  );
  saveStudentProfile(instId, p);
}

function toggleStudentAttendanceHistory() {
  stuAttHistoryExpanded = !stuAttHistoryExpanded;
  if (stuAttHistoryExpanded && !stuMakeupState.loaded && !stuMakeupState.loading) {
    loadStudentMakeupSchedule(false);
  }
  const selClassEl = document.getElementById('sel-student-class');
  renderStudentAttendanceSummary('', selClassEl ? selClassEl.value : '');
}

function renderStudentGroupCard(studentId, classObj) {
  const card = document.getElementById('stu-group-card');
  if (!card) return;
  const sid = String(studentId || '').trim().toUpperCase();
  const todayKey = getTodayDateKey();
  if (!sid) {
    card.classList.add('hidden');
    card.innerHTML = '';
    return;
  }

  const candidates = [];
  const tryPushSplit = (split, splitClassId, isMakeupHost) => {
    if (!split || !Array.isArray(split.groups) || split.groups.length === 0) return;
    const splitDayKey = split.publishedAt ? String(split.publishedAt).slice(0, 10) : '';
    if (splitDayKey && splitDayKey !== todayKey) return;
    const found = split.groups.find(g =>
      g && Array.isArray(g.members) && g.members.some(m => String(m.studentId || '').trim().toUpperCase() === sid)
    );
    if (!found) return;
    candidates.push({
      group: found,
      classId: String(splitClassId || split.classId || '').trim(),
      publishedAt: String(split.publishedAt || ''),
      isMakeupHost: Boolean(isMakeupHost)
    });
  };

  if (classObj && classObj.activeGroupSplit) {
    tryPushSplit(classObj.activeGroupSplit, classObj.classId || '', false);
  }
  if (Array.isArray(stuTodayMakeupReceipts) && stuTodayMakeupReceipts.length > 0 && Array.isArray(stuLivePublicClasses)) {
    const seenHost = {};
    stuTodayMakeupReceipts.forEach(r => {
      if (!r || !r.hostClassId || seenHost[r.hostClassId]) return;
      if (r.state === 'REVOKED_TEACHER' || r.state === 'REVERTED_P2') return;
      seenHost[r.hostClassId] = true;
      const hostCls = stuLivePublicClasses.find(c => c && c.classId === r.hostClassId);
      if (hostCls && hostCls.activeGroupSplit) {
        tryPushSplit(hostCls.activeGroupSplit, hostCls.classId, true);
      }
    });
  }

  if (candidates.length === 0) {
    card.classList.add('hidden');
    card.innerHTML = '';
    return;
  }

  candidates.sort((a, b) => {
    const cmp = b.publishedAt.localeCompare(a.publishedAt);
    if (cmp !== 0) return cmp;
    return (b.isMakeupHost ? 1 : 0) - (a.isMakeupHost ? 1 : 0);
  });
  const best = candidates[0];
  const myGroup = best.group;
  const headerText = (best.isMakeupHost && best.classId)
    ? t('stu_group_header_makeup', { num: String(myGroup.groupNumber), classId: best.classId })
    : t('stu_group_header', { num: String(myGroup.groupNumber) });

  const memberNames = (myGroup.members || []).map(m => {
    const isMe = String(m.studentId || '').trim().toUpperCase() === sid;
    return isMe ? `<strong>${escapeHtml(m.fullName)} (${escapeHtml(t('stu_group_you'))})</strong>` : escapeHtml(m.fullName);
  }).join(' • ');

  card.innerHTML = `
    <div class="stu-group-header">
      <span>${escapeHtml(headerText)}</span>
      <span>${(myGroup.members || []).length} ${escapeHtml(t('stu_group_members_unit'))}</span>
    </div>
    <div class="stu-group-members">${memberNames}</div>
  `;
  card.classList.remove('hidden');
}

function renderStudentAttendanceSummary(instId, classId) {
  const bar = document.getElementById('stu-attendance-summary');
  if (!bar) return;

  const profiles = getStudentProfiles();
  const instIds = Object.keys(profiles);
  // Support both renderStudentAttendanceSummary(instId, classId) and renderStudentAttendanceSummary(classId)
  if (classId === undefined && instId && !profiles[instId]) {
    classId = instId;
    instId = '';
  }
  const activeInst = (instId && profiles[instId]) ? instId : safeGetLocal('cc_active_inst', instIds[0] || '');
  const p = profiles[activeInst];

  let targetStudentId = p ? p.studentId : '';
  let targetClassId = classId || '';
  let serverStats = null;
  let activeClassObj = null;

  if (p && Array.isArray(p.enrolledClasses) && p.enrolledClasses.length > 0) {
    if (!targetClassId) {
      targetClassId = safeGetLocal('cc_last_class_' + activeInst, '') || p.enrolledClasses[0].classId;
    }
    const cls = p.enrolledClasses.find(c => c && c.classId === targetClassId) || p.enrolledClasses[0];
    if (cls) {
      activeClassObj = cls;
      targetClassId = cls.classId;
      serverStats = cls.attendanceStats || null;
    }
  }

  // If Lecturer is testing on the same browser and just marked a student in Lecturer mode, allow live preview sync
  if (typeof getTeacherAuth === 'function' && getTeacherAuth()) {
    try {
      const lastPreviewRaw = safeGetLocal('cc_tea_last_preview_mark', null);
      if (lastPreviewRaw) {
        const preview = JSON.parse(lastPreviewRaw);
        if (preview && preview.studentId && preview.classId) {
          if (p && p.studentId === preview.studentId && (!targetClassId || preview.classId === targetClassId)) {
            targetClassId = preview.classId;
          }
        }
      }
    } catch (e) {}
  }

  renderStudentGroupCard(targetStudentId, activeClassObj);

  const st = getMergedStudentClassStats(targetStudentId, targetClassId, serverStats);
  const countP = Number(st.P || 0);
  const countL = Number(st.L || 0);
  const countE = Number(st.E || 0);
  const countA = Number(st.A || 0);
  const rl = normalizeAttendanceRules(st.rules);
  const baseVal = rl.baseScore;
  const banAbsVal = effectiveBanAbsences(rl);
  const showAbsLimit = rl.banMode === 'BOTH' || rl.banMode === 'ABSENCES';
  const scoreVal = typeof st.attendanceScore === 'number' ? st.attendanceScore : baseVal;
  const equivVal = typeof st.equivAbsences === 'number' ? st.equivAbsences : 0;
  const examStatus = st.examStatus || 'OK';
  const absLimitTxt = showAbsLimit ? `/${banAbsVal}` : '';
  const historyList = Array.isArray(st.history) ? st.history : [];

  bar.classList.remove('att-warn-light', 'att-ban-solid');
  if (examStatus === 'BAN') {
    bar.classList.add('att-ban-solid');
  } else if (examStatus === 'WARN') {
    bar.classList.add('att-warn-light');
  }

  let warningBannerHtml = '';
  if (examStatus === 'BAN') {
    const banReason = st.manualExamBan
      ? t('stu_att_ban_manual', { score: scoreVal, base: baseVal, equiv: equivVal })
      : t('stu_att_ban_rule', { score: scoreVal, base: baseVal, equiv: equivVal, limit: absLimitTxt });
    warningBannerHtml = `
      <div id="stu-att-warning-banner" class="stu-att-warning-banner">
        <span class="exam-ban-badge">${escapeHtml(t('stu_att_ban_badge'))}</span>
        <span>${escapeHtml(banReason)}</span>
      </div>
    `;
  } else if (examStatus === 'WARN') {
    const warnText = t('stu_att_warn_text', { score: scoreVal, base: baseVal, equiv: equivVal, limit: absLimitTxt });
    warningBannerHtml = `
      <div id="stu-att-warning-banner" class="stu-att-warning-banner">
        <span class="exam-warn-badge">${escapeHtml(t('stu_att_warn_badge'))}</span>
        <span>${escapeHtml(warnText)}</span>
      </div>
    `;
  } else {
    warningBannerHtml = `<div id="stu-att-warning-banner" class="stu-att-warning-banner hidden"></div>`;
  }

  function formatStatusRowBadge(statusChar) {
    if (statusChar === 'P') {
      return `<span class="att-dot dot-p"></span><span>${escapeHtml(t('stu_att_p'))}</span>`;
    }
    if (statusChar === 'L') {
      return `<span class="att-dot dot-l"></span><span>${escapeHtml(t('stu_att_late_deduct', { deduct: rl.deductL }))}</span>`;
    }
    if (statusChar === 'E') {
      return `<span class="att-dot dot-e"></span><span>${escapeHtml(t('stu_att_excused_deduct', { deduct: rl.deductE, ratio: rl.eToAbsence }))}</span>`;
    }
    return `<span class="att-dot dot-a"></span><span>${escapeHtml(t('stu_att_absent_deduct', { deduct: rl.deductA }))}</span>`;
  }

  const scoreMetaRowHtml = `
    <div class="att-history-row att-history-row-summary">
      <span class="att-history-time">${escapeHtml(t('stu_att_score_label'))}: ${scoreVal} / ${baseVal}</span>
      <span class="att-history-status">${escapeHtml(t('stu_att_equiv_label'))}: ${equivVal}${showAbsLimit ? ' / ' + banAbsVal : ''}</span>
    </div>
  `;

  const historyDayKeysSet = new Set(historyList.map(item => normalizeSessionDayKey(item.dayKey || item.date)).filter(Boolean));
  const pendingMakeupsForClass = Array.isArray(stuPendingMakeupReceipts)
    ? stuPendingMakeupReceipts.filter(r =>
        r &&
        r.homeClassId === targetClassId &&
        r.state === 'PENDING_FUTURE' &&
        r.homeDate &&
        !historyDayKeysSet.has(normalizeSessionDayKey(r.homeDate))
      )
    : [];

  const pendingBannerHtml = pendingMakeupsForClass.length > 0
    ? `<div id="stu-att-pending-makeup-banner" class="stu-att-pending-makeup-banner">${escapeHtml(t('stu_makeup_pending_banner', {
        dates: pendingMakeupsForClass.map(r => formatDisplayDateFromKey(r.homeDate)).join(', ')
      }))}</div>`
    : '';

  const pendingRowsHtml = pendingMakeupsForClass.map(r => {
    const dispD = formatDisplayDateFromKey(r.homeDate);
    const lessonPart = r.lessonCode ? ` · ${escapeHtml(r.lessonCode)}` : '';
    const badgeTxt = t('stu_makeup_pending_row_badge', { status: r.finalStatus || 'P', hostClassId: r.hostClassId || '' });
    return `
      <div class="att-history-row-wrap att-history-row-pending-makeup">
        <div class="att-history-row">
          <span class="att-history-time">${escapeHtml(dispD)}${lessonPart}</span>
          <span class="att-history-status"><span class="att-dot dot-pending-makeup"></span><span>${escapeHtml(badgeTxt)}</span></span>
        </div>
      </div>
    `;
  }).join('');

  const historyRowsHtml = historyList.length > 0
    ? historyList.map(item => {
        const timePart = item.time ? ` • ${escapeHtml(item.time)}` : '';
        const itemDayKey = normalizeSessionDayKey(item.dayKey || item.date);
        const isAbsentRow = item.status === '-' || item.status === 'A';
        const schedMatch = (isAbsentRow && targetClassId && itemDayKey)
          ? findCachedMakeupItemByClassDate_(targetClassId, itemDayKey)
          : null;
        const makeupLinkHtml = (schedMatch && schedMatch.lessonCode)
          ? `<div class="att-history-makeup-row"><span class="att-history-lesson">${escapeHtml(formatMakeupLessonDisplay_(schedMatch.lessonCode, schedMatch.lessonTitle).title)}</span><button type="button" class="btn-link-inline" onclick="event.stopPropagation();openMakeupForLesson('${escapeHtml(schedMatch.lessonCode)}')">${escapeHtml(t('stu_makeup_view_btn'))}</button></div>`
          : '';
        return `
          <div class="att-history-row-wrap">
            <div class="att-history-row">
              <span class="att-history-time">${escapeHtml(item.date)}${timePart}</span>
              <span class="att-history-status">${formatStatusRowBadge(item.status)}</span>
            </div>
            ${makeupLinkHtml}
          </div>
        `;
      }).join('')
    : (pendingRowsHtml ? '' : `<div class="att-history-empty">${escapeHtml(t('stu_att_empty_history'))}</div>`);

  const historyHtml = scoreMetaRowHtml + pendingRowsHtml + historyRowsHtml;

  bar.classList.toggle('expanded', stuAttHistoryExpanded);
  bar.setAttribute('aria-expanded', stuAttHistoryExpanded ? 'true' : 'false');
  bar.innerHTML = `
    <div class="stu-att-header-row">
      <div class="stu-att-chips">
        <span class="att-stat-item"><span class="att-dot dot-p"></span><span>${escapeHtml(t('stu_att_p'))}:</span> <strong>${countP}</strong></span>
        <span class="att-stat-item"><span class="att-dot dot-l"></span><span>${escapeHtml(t('stu_att_l'))}:</span> <strong>${countL}</strong></span>
        <span class="att-stat-item"><span class="att-dot dot-e"></span><span>${escapeHtml(t('stu_att_e'))}:</span> <strong>${countE}</strong></span>
        <span class="att-stat-item"><span class="att-dot dot-a"></span><span>${escapeHtml(t('stu_att_a'))}:</span> <strong>${countA}</strong></span>
      </div>
      <svg class="att-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"></polyline></svg>
    </div>
    ${warningBannerHtml}
    ${pendingBannerHtml}
    <div id="stu-att-history-drawer" class="stu-att-history-drawer ${stuAttHistoryExpanded ? '' : 'hidden'}">
      ${historyHtml}
    </div>
  `;
  bar.classList.remove('hidden');
}

/**
 * ============================================================================
 * REQUIREMENT 3: PRE-CHECK & ACTIVATE GPS PANEL (#gps-panel)
 *  - Streamlined single-line GPS status readout (#gps-dot + #gps-readout) with zero repetition.
 *  - Does NOT cache/store old coordinates (`window.cachedGPS = null`), preventing walk-away cheating.
 *  - Checks browser environment and warns if Precise Location (Vị trí chính xác) is off (`accuracy > 100m`).
 * ============================================================================
 */
function setStudentGpsReadout_(key, params = {}) {
  if (typeof window !== 'undefined') {
    window._stuGpsReadoutState = key ? { key: key, params: params || {} } : null;
  }
  const readout = document.getElementById('gps-readout');
  if (readout && key) {
    readout.textContent = t(key, params || {});
  }
}

async function handleStudentPreCheckGps() {
  if (isCheckingGps) return;
  isCheckingGps = true;

  const dot = document.getElementById('gps-dot');
  const btn = document.getElementById('btn-check-gps');

  const check = evaluateStudentAntiCheat();
  if (!check.browserOk) {
    isCheckingGps = false;
    checkIosStandaloneNotice();
    if (dot) dot.className = 'status-dot dot-err';
    const isAppleQr = check.webViewType === 'APPLE_CODE_SCANNER';
    setStudentGpsReadout_(isAppleQr ? 'stu_gps_apple_scanner_readout' : 'stu_gps_inapp_readout');
    showStatus(
      t(isAppleQr ? 'stu_gps_apple_scanner_err' : 'stu_gps_inapp_err'),
      'err',
      'checkin-inline-status'
    );
    return;
  }

  if (btn) btn.disabled = true;
  if (dot) dot.className = 'status-dot dot-busy';
  setStudentGpsReadout_('stu_gps_checking');

  try {
    const pos = await getAccuratePosition();
    const spoofCheck = inspectGpsForSpoofing(pos);

    if (spoofCheck.hardBlock) {
      if (dot) dot.className = 'status-dot dot-err';
      setStudentGpsReadout_('stu_gps_invalid_readout');
    } else {
      const accVal = Math.round(pos.coords.accuracy);
      if (accVal > 100) {
        if (dot) dot.className = 'status-dot dot-busy';
        setStudentGpsReadout_('stu_gps_low_acc_readout', { acc: accVal });
        showStatus(
          t('stu_gps_low_acc_warn', { acc: accVal }),
          'warn',
          'checkin-inline-status'
        );
        if (typeof pulseButtonConfirm === 'function') {
          pulseButtonConfirm(
            'btn-check-gps',
            t('stu_gps_low_acc_btn', { acc: accVal }),
            'warn',
            1300
          );
        }
      } else {
        window.lastVerifiedLiveGps = { pos: pos, verifiedAtMs: Date.now() };
        if (dot) dot.className = 'status-dot dot-ok';
        setStudentGpsReadout_('stu_gps_ready_readout', { acc: accVal });
        hideStatus('checkin-inline-status');
        if (typeof pulseButtonConfirm === 'function') {
          pulseButtonConfirm(
            'btn-check-gps',
            t('stu_gps_ok_btn', { acc: accVal }),
            'success',
            1300
          );
        }
      }
    }
  } catch (err) {
    if (dot) dot.className = 'status-dot dot-err';
    if (err && err.code === 1) {
      setStudentGpsReadout_('stu_gps_perm_blocked');
      if (typeof showGpsPermissionGuideBox === 'function') {
        showGpsPermissionGuideBox();
      }
      hideStatus('checkin-inline-status');
    } else {
      setStudentGpsReadout_('stu_gps_weak_signal');
      if (typeof formatGpsErrorGuide === 'function') {
        showStatus(formatGpsErrorGuide(err), 'err', 'checkin-inline-status');
      }
    }
  } finally {
    isCheckingGps = false;
    if (btn) btn.disabled = false;
    if (typeof window !== 'undefined' && window._pendingReloadVersion && typeof maybeScheduleSilentVersionReload_ === 'function') {
      maybeScheduleSilentVersionReload_(window._pendingReloadVersion);
    }
  }
}

/**
 * ============================================================================
 * STUDENT ONBOARDING (LINK STUDENT ID — ONE-TIME PERMANENT LOCK)
 * ============================================================================
 */
function promptStudentOnboardConfirm() {
  const existingProfiles = getStudentProfiles();
  if (Object.keys(existingProfiles).length > 0) {
    renderStudentCourseSelectors();
    return;
  }
  const check = evaluateStudentAntiCheat();
  if (!check.browserOk) {
    submitStudentOnboarding();
    return;
  }
  const studentId = document.getElementById('inp-student-id').value.trim().toUpperCase();
  if (!studentId) {
    showStatus(t('stu_onboard_enter_id'), 'err', 'onboard-inline-status');
    document.getElementById('inp-student-id').focus();
    return;
  }
  const defaultApiNorm = normalizeApiUrl(DEFAULT_LECTURER_API);
  const rawCustomUrl = typeof window !== 'undefined'
    ? String(window.customOnboardApiUrl || (window.customOnboardNeedsConfirm ? window.pendingCustomOnboardApiUrl : '') || '').trim()
    : '';
  const normCustomUrl = rawCustomUrl ? normalizeApiUrl(rawCustomUrl) : '';
  const needsCustomWarn = Boolean(
    (normCustomUrl && normCustomUrl !== defaultApiNorm) ||
    (typeof window !== 'undefined' && window.customOnboardNeedsConfirm)
  );
  let confirmBody = t('stu_onboard_confirm_body', { id: studentId });
  if (needsCustomWarn) {
    const warnUrl = normCustomUrl || rawCustomUrl;
    let warnLine = t('stu_onboard_custom_api_warn', { url: warnUrl });
    if (warnUrl && !warnLine.includes(warnUrl)) {
      warnLine += '\n' + warnUrl;
    }
    confirmBody += '\n\n' + warnLine;
  }
  openConfirmModal(
    t('stu_onboard_confirm_title'),
    confirmBody,
    t('stu_onboard_confirm_btn'),
    async () => {
      if (typeof window !== 'undefined' && window.customOnboardNeedsConfirm && window.pendingCustomOnboardApiUrl) {
        window.customOnboardApiUrl = normalizeApiUrl(window.pendingCustomOnboardApiUrl);
        window.customOnboardNeedsConfirm = false;
      }
      await submitStudentOnboarding();
    },
    {
      busyLabel: t('stu_onboard_confirm_busy')
    }
  );
}

async function submitStudentOnboarding() {
  const existingProfiles = getStudentProfiles();
  if (Object.keys(existingProfiles).length > 0) {
    renderStudentCourseSelectors();
    return true;
  }

  const check = evaluateStudentAntiCheat();
  if (!check.browserOk) {
    checkIosStandaloneNotice();
    const isAppleQr = check.webViewType === 'APPLE_CODE_SCANNER';
    showStatus(
      t(isAppleQr ? 'stu_onboard_apple_scanner_err' : 'stu_onboard_inapp_err'),
      'err',
      'onboard-inline-status'
    );
    return false;
  }

  const apiUrl = normalizeApiUrl(window.customOnboardApiUrl || DEFAULT_LECTURER_API);
  const studentId = document.getElementById('inp-student-id').value.trim().toUpperCase();

  if (!studentId) {
    showStatus(t('stu_onboard_enter_id'), 'err', 'onboard-inline-status');
    return false;
  }

  const btnSubmit = document.getElementById('btn-submit-onboard');
  if (btnSubmit) btnSubmit.disabled = true;

  // Start getAccuratePosition() synchronously on click stack and retain in window.lastVerifiedLiveGps (15s max)
  // so if student tapped "ĐIỂM DANH NGAY" directly, line 1100 reuses this exact fix without firing a 2nd GPS call
  if (typeof getAccuratePosition === 'function') {
    getAccuratePosition()
      .then((pos) => {
        if (pos && pos.coords && pos.coords.accuracy <= 100) {
          window.lastVerifiedLiveGps = { pos: pos, verifiedAtMs: Date.now() };
        }
      })
      .catch(() => {});
  }

  showStatus(t('stu_onboard_verifying'), 'warn', 'onboard-inline-status');

  if (typeof ensureDeviceVaultReady === 'function') {
    await ensureDeviceVaultReady();
  }
  if (typeof detectPrivateBrowsingMode === 'function') {
    const privCheck = await detectPrivateBrowsingMode();
    if (privCheck && privCheck.isPrivate) {
      if (btnSubmit) btnSubmit.disabled = false;
      showStatus(t('ERR_PRIVATE_BROWSING'), 'err', 'onboard-inline-status');
      return false;
    }
  }

  const pingRes = await callBackend(apiUrl, { action: 'PING' });
  if (!pingRes || !pingRes.ok) {
    if (btnSubmit) btnSubmit.disabled = false;
    showStatus(t('stu_onboard_net_err'), 'err', 'onboard-inline-status');
    return false;
  }

  const res = await callBackend(apiUrl, {
    action: 'STUDENT_ONBOARD',
    studentId: studentId,
    credential: getOrCreateDeviceCredential(),
    deviceFp: getHardwareFingerprint(),
    clientMeta: check,
    ua: getClientUaShort()
  });

  if (res && !res.ok && res.code === 'ERR_CREDENTIAL_MISMATCH' && res.openClassId) {
    if (btnSubmit) btnSubmit.disabled = false;
    stuTempProfile = {
      installationId: pingRes.installationId || DEFAULT_INST_ID,
      lecturerName: pingRes.lecturerName || DEFAULT_LECTURER_NAME,
      apiUrl: apiUrl,
      studentId: studentId,
      fullName: '',
      enrolledClasses: [{ classId: res.openClassId }]
    };
    stuForcedClassId = String(res.openClassId);
    await executeStudentCheckIn('BUTTON_GPS_CHECKIN');
    stuForcedClassId = '';
    return false;
  }

  if (!res || !res.ok) {
    if (btnSubmit) btnSubmit.disabled = false;
    showStatus(formatServerMessage(res ? res.code : 'ERR_NETWORK', res ? res.params : {}, res ? res.message : ''), 'err', 'onboard-inline-status');
    return false;
  }

  saveStudentProfile(pingRes.installationId || DEFAULT_INST_ID, {
    installationId: pingRes.installationId || DEFAULT_INST_ID,
    lecturerName: pingRes.lecturerName || DEFAULT_LECTURER_NAME,
    apiUrl: apiUrl,
    studentId: res.studentId,
    fullName: res.fullName,
    enrolledClasses: res.enrolledClasses
  });

  hideStatus('onboard-inline-status');
  if (typeof pulseButtonConfirm === 'function') {
    await pulseButtonConfirm('btn-submit-onboard', t('stu_onboard_linked_btn'), 'success', 550);
  }
  document.getElementById('box-add-course').classList.add('hidden');
  renderStudentCourseSelectors();
  syncStudentViewportScrollLock();
  if (typeof renderStudentMakeupScheduleUI === 'function') renderStudentMakeupScheduleUI();
  if (typeof renderStudentMakeupCheckInPanel_ === 'function') renderStudentMakeupCheckInPanel_();
  if (typeof loadStudentMakeupSchedule === 'function' && stuMakeupState && !stuMakeupState.loading) {
    loadStudentMakeupSchedule(false);
  }
  showStatus(formatServerMessage('ONBOARD_CONFIRMED', {
    name: res.fullName,
    id: res.studentId,
    count: (res.enrolledClasses || []).length
  }), 'success', 'checkin-inline-status');
  return true;
}

/**
 * ============================================================================
 * REQUIREMENT 3: STUDENT CHECK-IN WITH ANTI-SPAM LOCK & SEAMLESS GPS REUSE
 * ============================================================================
 */
function getSelectedStudentEnrolledClassObj(classId) {
  const profiles = getStudentProfiles();
  const instIds = Object.keys(profiles);
  const selInstEl = document.getElementById('sel-student-inst');
  const instId = (selInstEl && selInstEl.value && profiles[selInstEl.value]) ? selInstEl.value : safeGetLocal('cc_active_inst', instIds[0] || '');
  const p = profiles[instId];
  if (!p || !Array.isArray(p.enrolledClasses)) return null;
  const targetCid = classId || (document.getElementById('sel-student-class') ? document.getElementById('sel-student-class').value : '');
  return p.enrolledClasses.find(c => c && c.classId === targetCid) || null;
}

function focusStudentPin10Input() {
  const inp = document.getElementById('inp-stu-pin10');
  if (inp) {
    inp.focus();
  }
}

function renderStudentPin10Slots(val) {
  const clean = String(val || '').replace(/\D/g, '').slice(0, 4);
  for (let i = 0; i < 4; i++) {
    const slot = document.getElementById('stu-pin-slot-' + i);
    if (!slot) continue;
    const ch = clean.charAt(i) || '';
    slot.textContent = ch;
    slot.classList.toggle('filled', Boolean(ch));
    slot.classList.toggle('active', i === clean.length || (clean.length === 4 && i === 3));
  }
}

function openStudentPin10sBox(pos) {
  if (pos) {
    window.lockedRound2GpsPos = pos;
  }
  window.pinBoxOpenedAtMs = Date.now();
  window.pinFirstKeyAtMs = 0;
  window.pinLastCleanVal = '';
  const box = document.getElementById('stu-p2-pin-box');
  const banner = document.getElementById('stu-p2-pin-gps-banner');
  const inp = document.getElementById('inp-stu-pin10');
  const accVal = (window.lockedRound2GpsPos && window.lockedRound2GpsPos.coords && window.lockedRound2GpsPos.coords.accuracy)
    ? Math.round(window.lockedRound2GpsPos.coords.accuracy)
    : null;
  if (banner) {
    banner.textContent = t('stu_pin_gps_banner_fmt', { accPart: accVal ? ` (±${accVal}m)` : '' });
  }
  if (inp) inp.value = '';
  renderStudentPin10Slots('');
  const heroBtn = document.getElementById('btn-start-checkin');
  if (heroBtn) heroBtn.classList.add('hidden');
  if (box) box.classList.remove('hidden');
  setTimeout(() => focusStudentPin10Input(), 40);
}

function cancelStudentPin10sModal() {
  const box = document.getElementById('stu-p2-pin-box');
  const inp = document.getElementById('inp-stu-pin10');
  if (inp) inp.value = '';
  window.pinBoxOpenedAtMs = 0;
  window.pinFirstKeyAtMs = 0;
  window.pinLastCleanVal = '';
  renderStudentPin10Slots('');
  if (box) box.classList.add('hidden');
  const heroBtn = document.getElementById('btn-start-checkin');
  if (heroBtn) heroBtn.classList.remove('hidden');
  window.lockedRound2GpsPos = null;
  const selClassEl = document.getElementById('sel-student-class');
  syncStudentCheckInButtonState(selClassEl ? selClassEl.value : '', false);
  if (typeof window !== 'undefined' && window._pendingReloadVersion && typeof maybeScheduleSilentVersionReload_ === 'function') {
    maybeScheduleSilentVersionReload_(window._pendingReloadVersion);
  }
}

async function onStudentPin10Input(rawVal) {
  const clean = String(rawVal || '').replace(/\D/g, '').slice(0, 4);
  const inp = document.getElementById('inp-stu-pin10');
  const prevLen = (window.pinLastCleanVal || '').length;
  if (clean.length - prevLen > 1) {
    if (inp) inp.value = '';
    window.pinLastCleanVal = '';
    window.pinFirstKeyAtMs = 0;
    renderStudentPin10Slots('');
    showStatus(t('stu_pin_no_paste'), 'warn', 'checkin-inline-status');
    return;
  }
  if (clean.length === 0) {
    window.pinFirstKeyAtMs = 0;
  } else if (clean.length === 1 && !window.pinFirstKeyAtMs) {
    window.pinFirstKeyAtMs = Date.now();
  }
  window.pinLastCleanVal = clean;
  if (inp && inp.value !== clean) {
    inp.value = clean;
  }
  renderStudentPin10Slots(clean);
  if (clean.length === 4 && !isSubmitting) {
    const nowMs = Date.now();
    const firstKeyMs = window.pinFirstKeyAtMs || nowMs;
    const openedMs = window.pinBoxOpenedAtMs || firstKeyMs;
    const pinTimingMeta = {
      firstKeyIdleMs: Math.max(0, firstKeyMs - openedMs),
      pinTypedDurationMs: Math.max(0, nowMs - firstKeyMs)
    };
    await executeStudentCheckIn('PIN10:' + clean, window.lockedRound2GpsPos, pinTimingMeta);
  }
}

function resolveEffectiveStudentClassId_(profile, instId, forcedClassId) {
  const selClassEl = document.getElementById('sel-student-class');
  let classId = forcedClassId || (selClassEl ? selClassEl.value : '');
  if (!classId && profile) {
    const enrolled = (profile.enrolledClasses || []).filter(
      c => c && !REMOVED_SAMPLE_CLASSES.includes(String(c.classId || '').trim().toUpperCase())
    );
    const liveMatch = resolveActiveClassBySchedule(enrolled, new Date());
    if (liveMatch && liveMatch.matchedClassId) {
      classId = liveMatch.matchedClassId;
    } else if (enrolled.length === 1) {
      classId = enrolled[0].classId;
    } else {
      const lastSaved = safeGetLocal('cc_last_class_' + instId, '');
      if (lastSaved && enrolled.some(c => c.classId === lastSaved)) {
        classId = lastSaved;
      }
    }
    if (classId && selClassEl) {
      selClassEl.value = classId;
      updateStudentClassSelectionUI(instId, liveMatch);
    }
  }
  return classId;
}

function ensureClassInStudentProfile_(instId, classId, className, sessionMeta) {
  if (!instId || !classId) return null;
  const profiles = getStudentProfiles();
  const p = profiles[instId];
  if (!p) return null;
  if (!Array.isArray(p.enrolledClasses)) p.enrolledClasses = [];
  let entry = p.enrolledClasses.find(c => c && c.classId === classId);
  let changed = false;
  if (!entry) {
    entry = { classId: classId, className: className || classId };
    p.enrolledClasses.push(entry);
    changed = true;
  } else if (className && !entry.className) {
    entry.className = className;
    changed = true;
  }
  if (sessionMeta && typeof sessionMeta === 'object') {
    if (sessionMeta.sessionOpenNow !== undefined && entry.sessionOpenNow !== Boolean(sessionMeta.sessionOpenNow)) {
      entry.sessionOpenNow = Boolean(sessionMeta.sessionOpenNow);
      changed = true;
    }
    if (sessionMeta.activeRound !== undefined && Number(entry.activeRound || 0) !== Number(sessionMeta.activeRound)) {
      entry.activeRound = Number(sessionMeta.activeRound);
      changed = true;
    }
    if (sessionMeta.activeSessionId && String(entry.activeSessionId || '') !== String(sessionMeta.activeSessionId)) {
      entry.activeSessionId = String(sessionMeta.activeSessionId);
      changed = true;
    }
    if (sessionMeta.activeQrMode !== undefined && String(entry.activeQrMode || '') !== String(sessionMeta.activeQrMode)) {
      entry.activeQrMode = String(sessionMeta.activeQrMode);
      changed = true;
    }
  }
  if (changed) {
    saveStudentProfile(instId, p);
  }
  const selClassEl = document.getElementById('sel-student-class');
  if (selClassEl) {
    const hasOpt = Array.from(selClassEl.options || []).some(o => o.value === classId);
    if (!hasOpt || changed) {
      onStudentInstChange(true);
    }
    selClassEl.value = classId;
    studentHasManuallySelectedClass = true;
    updateStudentClassSelectionUI(instId, resolveActiveClassBySchedule(p.enrolledClasses || [], new Date()));
  }
  return entry;
}

async function handleOneTapGpsCheckIn() {
  if (isSubmitting) return;
  const profiles = getStudentProfiles();
  const instIds = Object.keys(profiles);
  const selInstEl = document.getElementById('sel-student-inst');
  const instId = (selInstEl && selInstEl.value && profiles[selInstEl.value])
    ? selInstEl.value
    : safeGetLocal('cc_active_inst', instIds[0] || '');
  const profile = profiles[instId] || stuTempProfile;
  const selClassEl = document.getElementById('sel-student-class');
  const classId = resolveEffectiveStudentClassId_(profile, instId, stuForcedClassId || '');
  const makeupHost = stuMakeupCheckInActive ? getActiveMakeupHostClassObj_() : null;
  const clsObj = makeupHost || getSelectedStudentEnrolledClassObj(classId);

  if (makeupHost && profile) {
    const preview = resolveClientMakeupCreditPreview_(classId, makeupHost);
    if ((!preview || !preview.homeDate) && !stuMakeupTargetDate) {
      showStatus(t('stu_makeup_need_target_date'), 'warn', 'checkin-inline-status');
      const selTarget = document.getElementById('sel-makeup-target-date');
      if (selTarget && typeof selTarget.focus === 'function') selTarget.focus();
      return;
    }
  }

  if (
    clsObj &&
    clsObj.sessionOpenNow &&
    Number(clsObj.activeRound || 1) === 2 &&
    String(clsObj.activeQrMode || '').toUpperCase() === 'PIN_10S'
  ) {
    // Step 1: Lock live GPS before opening 4-digit PIN pad so submitting the 4th digit has 0ms GPS delay
    const dot = document.getElementById('gps-dot');
    const btn = document.getElementById('btn-start-checkin');
    if (btn) btn.disabled = true;
    if (dot) dot.className = 'status-dot dot-busy';
    setStudentGpsReadout_('stu_pin_locking_gps');
    try {
      if (typeof ensureDeviceVaultReady === 'function') {
        try { ensureDeviceVaultReady(); } catch (e) {}
      }
      const pos = await getAccuratePosition();
      const trailReadings = await sampleGpsReadings(pos);
      window.lockedRound2TrailReadings = trailReadings;
      const spoofCheck = inspectGpsForSpoofing(pos, trailReadings);
      if (spoofCheck.hardBlock) {
        if (dot) dot.className = 'status-dot dot-err';
        showStatus(t('stu_gps_invalid_short'), 'err', 'checkin-inline-status');
        if (btn) btn.disabled = false;
        return;
      }
      const accVal = Math.round(pos.coords.accuracy);
      if (dot) dot.className = 'status-dot dot-ok';
      setStudentGpsReadout_('stu_pin_gps_locked_readout', { acc: accVal });
      hideStatus('checkin-inline-status');
      if (classId && selClassEl) {
        const hasOpt = Array.from(selClassEl.options || []).some(o => o.value === classId);
        if (!hasOpt) {
          onStudentInstChange(true);
        }
        selClassEl.value = classId;
        studentHasManuallySelectedClass = true;
      }
      openStudentPin10sBox(pos);
    } catch (gpsErr) {
      if (btn) btn.disabled = false;
      if (dot) dot.className = 'status-dot dot-err';
      showStatus(formatGpsErrorGuide(gpsErr), 'err', 'checkin-inline-status');
    }
    return;
  }

  await executeStudentCheckIn('BUTTON_GPS_CHECKIN');
}

async function executeStudentCheckIn(qrString, preLockedGpsPos = null, pinTimingMeta = null) {
  if (isSubmitting) return;
  const isPin10Attempt = String(qrString || '').startsWith('PIN10:');

  let profiles = getStudentProfiles();
  let instIds = Object.keys(profiles);

  // If student typed their MSSV into #inp-student-id and tapped "ĐIỂM DANH NGAY" directly without tapping "Lưu" first, auto-onboard them seamlessly
  const forcedClassId = stuForcedClassId;
  stuForcedClassId = '';

  if (instIds.length === 0 && !stuTempProfile) {
    const inpIdEl = document.getElementById('inp-student-id');
    const typedId = inpIdEl ? inpIdEl.value.trim() : '';
    if (typedId) {
      const onboardedOk = await submitStudentOnboarding();
      if (!onboardedOk) return;
      profiles = getStudentProfiles();
      instIds = Object.keys(profiles);
    }
  }

  const selInstEl = document.getElementById('sel-student-inst');
  const instId = (selInstEl && selInstEl.value) ? selInstEl.value : (instIds[0] || '');
  const profile = profiles[instId] || stuTempProfile;

  if (!profile) {
    document.getElementById('box-add-course').classList.remove('hidden');
    syncStudentViewportScrollLock();
    showStatus(t('stu_checkin_need_id'), 'err', 'checkin-inline-status');
    const inpIdEl = document.getElementById('inp-student-id');
    if (inpIdEl) inpIdEl.focus();
    return;
  }

  const selClassEl = document.getElementById('sel-student-class');
  const classId = resolveEffectiveStudentClassId_(profile, instId, forcedClassId);

  if (!classId) {
    showStatus(t('stu_checkin_need_class'), 'warn', 'checkin-inline-status');
    if (selClassEl) selClassEl.focus();
    return;
  }

  const check = evaluateStudentAntiCheat();
  if (!check.browserOk) {
    checkIosStandaloneNotice();
    const isAppleQr = check.webViewType === 'APPLE_CODE_SCANNER';
    showStatus(
      t(isAppleQr ? 'stu_checkin_apple_err' : 'stu_checkin_inapp_err'),
      'err',
      'checkin-inline-status'
    );
    return;
  }

  // Immediately lock button to block rapid spam taps
  try {
    isSubmitting = true;
    const btn = document.getElementById('btn-start-checkin');
    const btnLabel = document.getElementById('btn-start-checkin-label');
    const dot = document.getElementById('gps-dot');

    if (btn) {
      btn.disabled = true;
      if (btnLabel) {
        btnLabel.textContent = t('stu_submitting_btn');
      } else {
        btn.textContent = t('stu_submitting_btn');
      }
    }

    if (dot) dot.className = 'status-dot dot-busy';
    setStudentGpsReadout_('stu_checkin_verifying_gps_readout');
    showStatus(t('stu_checkin_submitting_status'), 'warn', 'checkin-inline-status');

    // Always acquire fresh live GPS on check-in (or use the just-locked Round 2 GPS fix during 10s PIN entry)
    let pos =(preLockedGpsPos && isValidGpsPos(preLockedGpsPos) && (Date.now() - Number(preLockedGpsPos.timestamp)) <= 60000) ? preLockedGpsPos : null;
    const isFreshGpsFix = !pos;
    try {
      if (!pos) {
        pos = await getAccuratePosition();
      }
      if (typeof hideGpsPermissionGuideBox === 'function') hideGpsPermissionGuideBox();
    } catch (gpsErr) {
      if (dot) dot.className = 'status-dot dot-err';
      if (gpsErr && gpsErr.code === 1) {
        setStudentGpsReadout_('stu_gps_perm_blocked');
        if (typeof showGpsPermissionGuideBox === 'function') {
          showGpsPermissionGuideBox();
        }
        hideStatus('checkin-inline-status');
      } else {
        setStudentGpsReadout_('stu_gps_weak_signal');
        const errMsg = typeof formatGpsErrorGuide === 'function'
          ? formatGpsErrorGuide(gpsErr)
          : t('ERR_GPS_UNAVAILABLE');
        showStatus(errMsg, 'err', 'checkin-inline-status');
      }
      resetCheckInButtonImmediate();
      return;
    }

    const trailReadings = isFreshGpsFix ? await sampleGpsReadings(pos) : (window.lockedRound2TrailReadings || null);
    window.lockedRound2TrailReadings = null;
    const spoofCheck = inspectGpsForSpoofing(pos, trailReadings);
    if (spoofCheck.hardBlock) {
      if (dot) dot.className = 'status-dot dot-err';
      showStatus(t('stu_gps_invalid_short'), 'err', 'checkin-inline-status');
      resetCheckInButtonImmediate();
      return;
    }

    const accVal = Math.round(pos.coords.accuracy);
    if (dot) dot.className = 'status-dot dot-ok';
    setStudentGpsReadout_('stu_checkin_gps_ready_readout', { acc: accVal });

    if (!isPin10Attempt) {
      if (typeof ensureDeviceVaultReady === 'function') {
        await ensureDeviceVaultReady();
      }
      if (typeof detectPrivateBrowsingMode === 'function') {
        const privCheck = await detectPrivateBrowsingMode();
        if (privCheck && privCheck.isPrivate) {
          showStatus(t('ERR_PRIVATE_BROWSING'), 'err', 'checkin-inline-status');
          resetCheckInButtonImmediate();
          return;
        }
      }
    }

    const requestId = 'REQ_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
    const activeMakeupHost = stuMakeupCheckInActive ? getActiveMakeupHostClassObj_() : null;
    const isMakeupSubmit = Boolean(activeMakeupHost && activeMakeupHost.classId && activeMakeupHost.classId !== classId);
    const payload = {
      action: 'STUDENT_CHECKIN',
      studentId: profile.studentId,
      classId: isMakeupSubmit ? activeMakeupHost.classId : classId,
      manualClassSelected: Boolean(!isMakeupSubmit && classId && studentExplicitClassId === classId),
      credential: getOrCreateDeviceCredential(),
      deviceFp: getHardwareFingerprint(),
      ua: getClientUaShort(),
      qrPayload: qrString || 'BUTTON_GPS_CHECKIN',
      requestId: requestId,
      lat: pos.coords.latitude,
      lng: pos.coords.longitude,
      accuracy: pos.coords.accuracy,
      clientMeta: {
        isInApp: check.isInApp,
        isSecondaryMobileBrowser: false,
        deviceOk: true,
        mockGpsSuspect: spoofCheck.suspicious,
        mockReason: spoofCheck.reason,
        firstKeyIdleMs: (pinTimingMeta && typeof pinTimingMeta.firstKeyIdleMs === 'number') ? pinTimingMeta.firstKeyIdleMs : 0,
        pinTypedDurationMs: (pinTimingMeta && typeof pinTimingMeta.pinTypedDurationMs === 'number') ? pinTimingMeta.pinTypedDurationMs : 0
      }
    };
    if (isMakeupSubmit) {
      payload.makeupMode = true;
      payload.homeClassId = classId;
      payload.hostClassId = activeMakeupHost.classId;
      if (stuMakeupTargetDate) payload.targetHomeDate = stuMakeupTargetDate;
    }

    const res = await callBackend(profile.apiUrl, payload, isPin10Attempt ? 0 : 2);

    if (res && res.ok && res.receipt) {
      const r = res.receipt;
      const isMakeupRes = Boolean(r.makeupMode);
      const recordedClassId = isMakeupRes ? (r.homeClassId || classId) : (r.classId || classId);
      const isLate = r.status === 'L';
      const pinBox = document.getElementById('stu-p2-pin-box');
      if (pinBox) pinBox.classList.add('hidden');
      if (btn) btn.classList.remove('hidden');
      window.lockedRound2GpsPos = null;
      if (isMakeupRes) {
        upsertLocalTodayMakeupReceipt_(r);
        if (r.attendanceStats) {
          updateStoredStudentClassStats(instId, recordedClassId, r.attendanceStats);
        }
        renderStudentAttendanceSummary(instId, recordedClassId);
        renderStudentMakeupCheckInPanel_();
        showStatus(formatServerMessage(res.code, res.params || {
          hostClassId: r.hostClassId,
          homeClassId: recordedClassId,
          homeDate: formatDisplayDateFromKey(r.homeDate || ''),
          status: r.status,
          time: r.time,
          dist: r.distanceMeters
        }), isLate ? 'warn' : 'success', 'checkin-inline-status');
        isSubmitting = false;
        syncStudentCheckInButtonState(recordedClassId, true);
      } else {
        ensureClassInStudentProfile_(instId, recordedClassId, r.className || '');
        if (r.attendanceStats) {
          updateStoredStudentClassStats(instId, recordedClassId, r.attendanceStats);
        }
        saveTodayStudentReceipt(recordedClassId, r);
        renderStudentAttendanceSummary(instId, recordedClassId);
        showStatus(formatServerMessage(res.code, {
          status: r.status,
          time: r.time,
          dist: r.distanceMeters
        }), isLate ? 'warn' : 'success', 'checkin-inline-status');
        if ((stuPendingUnlock && stuPendingUnlock.studentId === profile.studentId) || profile === stuTempProfile) {
          await finishUnlockedCheckIn(profile, instId);
        }
        isSubmitting = false;
        renderTodayStudentReceipt(recordedClassId, true);
      }
    } else if (res && (res.code === 'ERR_NETWORK' || res.code === 'ERR_TIMEOUT')) {
      const curClsObj = getSelectedStudentEnrolledClassObj(classId);
      const checkRec = await callBackend(profile.apiUrl, {
        action: 'CHECK_RECEIPT',
        requestId: requestId,
        studentId: profile.studentId,
        credential: getOrCreateDeviceCredential(),
        sessionId: (curClsObj && curClsObj.activeSessionId) ? String(curClsObj.activeSessionId) : ''
      }, 1);
      if (checkRec && checkRec.ok && checkRec.receipt) {
        const recordedClassId = checkRec.receipt.classId || classId;
        const isLate = checkRec.receipt.status === 'L';
        const pinBox = document.getElementById('stu-p2-pin-box');
        if (pinBox) pinBox.classList.add('hidden');
        if (btn) btn.classList.remove('hidden');
        window.lockedRound2GpsPos = null;
        ensureClassInStudentProfile_(instId, recordedClassId, checkRec.receipt.className || '');
        if (checkRec.receipt.attendanceStats) {
          updateStoredStudentClassStats(instId, recordedClassId, checkRec.receipt.attendanceStats);
        }
        saveTodayStudentReceipt(recordedClassId, checkRec.receipt);
        renderStudentAttendanceSummary(instId, recordedClassId);
        isSubmitting = false;
        renderTodayStudentReceipt(recordedClassId, true);
        showStatus(formatServerMessage('CONFIRMED_' + (checkRec.receipt.status === 'P' ? 'PRESENT' : 'LATE'), {
          time: checkRec.receipt.time,
          dist: checkRec.receipt.distanceMeters
        }), isLate ? 'warn' : 'success', 'checkin-inline-status');
      } else {
        const pinBox = document.getElementById('stu-p2-pin-box');
        const isPinPadOpen = isPin10Attempt || Boolean(pinBox && !pinBox.classList.contains('hidden'));
        if (isPinPadOpen && res.code === 'ERR_TIMEOUT') {
          window.lockedRound2TrailReadings = trailReadings;
          openStudentPin10sBox(pos);
          showStatus(
            formatServerMessage('ERR_TIMEOUT', res.params || {}, res.message || ''),
            'warn',
            'checkin-inline-status'
          );
          return;
        }
        if (pinBox && !pinBox.classList.contains('hidden')) {
          cancelStudentPin10sModal();
        }
        startCheckInButtonCooldown(3);
        if (typeof pulseButtonConfirm === 'function') {
          pulseButtonConfirm(
            'btn-start-checkin',
            t('stu_checkin_net_retry_btn'),
            'danger',
            1150,
            { skipSaveOrig: true }
          );
        }
        showStatus(
          res.code === 'ERR_TIMEOUT'
            ? formatServerMessage('ERR_TIMEOUT', res.params || {}, res.message || '')
            : t('stu_checkin_net_retry_status'),
          'err',
          'checkin-inline-status'
        );
      }
    } else {
      const errCode = res ? res.code : 'ERR_UNKNOWN';
      if (errCode === 'ERR_PIN_REQUIRED' || errCode === 'PIN_EXPIRED' || errCode === 'PIN_WRONG' || errCode === 'PIN_LOCKED') {
        // Keep GPS locked, ensure class & session metadata exist in profile + dropdown, keep 4-digit PIN pad open
        const pinClassId = (res && res.classId) ? res.classId : classId;
        if (res && res.makeupMode) {
          const hCid = res.hostClassId || pinClassId;
          const pubHit = stuLivePublicClasses.find(c => c && c.classId === hCid);
          if (pubHit) {
            pubHit.sessionOpenNow = true;
            pubHit.activeRound = Number(res.round || 2);
            pubHit.activeSessionId = String(res.sessionId || pubHit.activeSessionId || '');
            pubHit.activeQrMode = String(res.qrMode || 'PIN_10S');
          }
        } else if (pinClassId) {
          ensureClassInStudentProfile_(instId, pinClassId, res ? res.className : '', {
            sessionOpenNow: true,
            activeRound: Number((res && res.round) || 2),
            activeSessionId: String((res && res.sessionId) || ''),
            activeQrMode: String((res && res.qrMode) || 'PIN_10S')
          });
        }
        window.lockedRound2TrailReadings = trailReadings;
        openStudentPin10sBox(pos);
        const slotsWrap = document.getElementById('stu-p2-pin-slots-wrap');
        if (slotsWrap && (errCode === 'PIN_EXPIRED' || errCode === 'PIN_WRONG' || errCode === 'PIN_LOCKED')) {
          slotsWrap.classList.remove('pin-shake');
          void slotsWrap.offsetWidth;
          slotsWrap.classList.add('pin-shake');
        }
        showStatus(
          formatServerMessage(errCode, res ? res.params : {}, res ? res.message : ''),
          errCode === 'PIN_EXPIRED' ? 'warn' : 'err',
          'checkin-inline-status'
        );
        return;
      }
      if (errCode === 'ERR_MAKEUP_DATE_REQUIRED') {
        stuMakeupFallbackDates = Array.isArray(res && res.absentDates) ? res.absentDates.slice() : [];
        renderStudentMakeupCheckInPanel_(true);
        showStatus(formatServerMessage(errCode, res ? res.params : {}, res ? res.message : ''), 'warn', 'checkin-inline-status');
        resetCheckInButtonImmediate();
        syncStudentCheckInButtonState(classId, false);
        const selTarget = document.getElementById('sel-makeup-target-date');
        if (selTarget && typeof selTarget.focus === 'function') selTarget.focus();
        return;
      }
      const pinBox = document.getElementById('stu-p2-pin-box');
      const isPinPadOpen = isPin10Attempt || Boolean(pinBox && !pinBox.classList.contains('hidden'));
      if (isPinPadOpen && (errCode === 'ERR_SERVER_BUSY' || errCode === 'ERR_TIMEOUT')) {
        window.lockedRound2TrailReadings = trailReadings;
        openStudentPin10sBox(pos);
        showStatus(
          formatServerMessage(errCode, res ? res.params : {}, res ? res.message : ''),
          'warn',
          'checkin-inline-status'
        );
        return;
      }
      if (pinBox && !pinBox.classList.contains('hidden')) {
        cancelStudentPin10sModal();
      }
      startCheckInButtonCooldown(3);
      const shortErrBtnLabel = errCode === 'ERR_SESSION_CLOSED'
        ? t('stu_err_btn_closed')
        : errCode === 'ERR_LOCATION_OUT_OF_RANGE'
          ? t('stu_err_btn_out_of_range')
          : t('stu_err_btn_failed');
      if (typeof pulseButtonConfirm === 'function') {
        pulseButtonConfirm('btn-start-checkin', shortErrBtnLabel, 'danger', 1150, { skipSaveOrig: true });
      }
      // Smart wrong-class hint: if this class is closed, check if another enrolled class is open or scheduled
      if (errCode === 'ERR_SESSION_CLOSED' && Array.isArray(profile.enrolledClasses) && profile.enrolledClasses.length > 1) {
        const openHintId = (res && res.openClassId) ? String(res.openClassId) : '';
        const sched = resolveActiveClassBySchedule(profile.enrolledClasses, new Date());
        const targetHintId = openHintId || sched.matchedClassId || '';
        if (targetHintId && targetHintId !== classId) {
          showStatus(
            t('stu_wrong_class_hint', { classId, matchedId: targetHintId }),
            'warn',
            'checkin-inline-status'
          );
          return;
        }
      }
      if (errCode === 'ERR_CREDENTIAL_MISMATCH' && res && res.pending === true) {
        stuPendingUnlock = {
          studentId: profile.studentId,
          classId: classId,
          sessionId: String(res.sessionId || ''),
          apiUrl: profile.apiUrl,
          submitting: false
        };
        showStatus(formatServerMessage('STU_PENDING_UNLOCK'), 'warn', 'checkin-inline-status');
      } else {
        showStatus(formatServerMessage(errCode, res ? res.params : {}, res ? res.message : ''), 'err', 'checkin-inline-status');
      }
    }
  } finally {
    isSubmitting = false;
    if (typeof window !== 'undefined' && window._pendingReloadVersion && typeof maybeScheduleSilentVersionReload_ === 'function') {
      maybeScheduleSilentVersionReload_(window._pendingReloadVersion);
    }
  }
}

function resetCheckInButtonImmediate() {
  const btn = document.getElementById('btn-start-checkin');
  const defaultText = t('stu_one_tap_checkin_btn');
  if (btn) {
    btn.disabled = false;
    btn.classList.remove('btn-pulse-success', 'btn-pulse-warn', 'btn-pulse-danger', 'btn-pulse-neutral', 'btn-checkin-done-P', 'btn-checkin-done-L');
    btn.innerHTML = `<svg class="icon icon-lg"><use href="#ic-check"></use></svg><span id="btn-start-checkin-label" data-i18n="stu_one_tap_checkin_btn">${escapeHtml(defaultText)}</span>`;
  }
}

function startCheckInButtonCooldown(seconds) {
  const btn = document.getElementById('btn-start-checkin');
  if (checkInCooldownTimer) {
    clearInterval(checkInCooldownTimer);
    checkInCooldownTimer = null;
  }
  if (typeof currentMode !== 'undefined' && currentMode !== 'STUDENT') return;
  let rem = seconds;
  if (btn) btn.disabled = true;
  checkInCooldownTimer = setInterval(() => {
    if (typeof currentMode !== 'undefined' && currentMode !== 'STUDENT') {
      clearInterval(checkInCooldownTimer);
      checkInCooldownTimer = null;
      return;
    }
    rem--;
    if (rem <= 0) {
      clearInterval(checkInCooldownTimer);
      checkInCooldownTimer = null;
      const selClassEl = document.getElementById('sel-student-class');
      syncStudentCheckInButtonState(selClassEl ? selClassEl.value : '', false);
    }
  }, 1000);
}

function syncStudentCheckInButtonState(classId, animatePulse = false) {
  if (isSubmitting) return;
  const btn = document.getElementById('btn-start-checkin');
  if (!btn) return;
  if (checkInCooldownTimer) {
    clearInterval(checkInCooldownTimer);
    checkInCooldownTimer = null;
  }

  const makeupHost = stuMakeupCheckInActive ? getActiveMakeupHostClassObj_() : null;
  if (makeupHost) {
    const mkpRec = findLocalTodayMakeupReceipt_(makeupHost.classId);
    const isHostR2Open = Number(makeupHost.activeRound || 1) === 2;
    const doneHostR2 = Boolean(mkpRec && mkpRec.p2Status === 'P');
    const doneHostR1 = Boolean(mkpRec && (mkpRec.p1Status === 'P' || mkpRec.p1Status === 'L' || mkpRec.status === 'P' || mkpRec.status === 'L'));
    const svgHtml = '<svg class="icon icon-lg"><use href="#ic-check"></use></svg>';
    if (isHostR2Open && !doneHostR2) {
      btn.disabled = false;
      btn.classList.remove('btn-pulse-success', 'btn-pulse-warn', 'btn-pulse-danger', 'btn-pulse-neutral', 'btn-checkin-done-P', 'btn-checkin-done-L');
      btn.classList.add('btn-checkin-round2');
      btn.innerHTML = `${svgHtml}<span id="btn-start-checkin-label">${escapeHtml(t('stu_makeup_checkin_r2_btn', { hostClassId: makeupHost.classId }))}</span>`;
      return;
    }
    if ((isHostR2Open && doneHostR2) || (!isHostR2Open && doneHostR1)) {
      btn.disabled = true;
      btn.classList.remove('btn-pulse-success', 'btn-pulse-warn', 'btn-pulse-danger', 'btn-pulse-neutral', 'btn-checkin-round2', 'btn-checkin-done-L');
      btn.classList.add('btn-checkin-done-P');
      if (animatePulse) {
        void btn.offsetWidth;
        btn.classList.add('btn-pulse-success');
      }
      btn.innerHTML = `${svgHtml}<span id="btn-start-checkin-label">${escapeHtml(t('stu_makeup_done_btn', { hostClassId: makeupHost.classId }))}</span>`;
      return;
    }
    btn.disabled = false;
    btn.classList.remove('btn-pulse-success', 'btn-pulse-warn', 'btn-pulse-danger', 'btn-pulse-neutral', 'btn-checkin-done-P', 'btn-checkin-done-L');
    btn.classList.add('btn-checkin-round2');
    btn.innerHTML = `${svgHtml}<span id="btn-start-checkin-label">${escapeHtml(t('stu_makeup_checkin_btn', { hostClassId: makeupHost.classId }))}</span>`;
    return;
  }

  const todayKey = getTodayDateKey();
  let todayRec = null;

  if (classId) {
    const raw = safeGetLocal(`cc_receipt_${classId}_${todayKey}`, null);
    if (raw) {
      try {
        todayRec = JSON.parse(raw);
      } catch (e) {
        todayRec = null;
      }
    }
    if (!todayRec) {
      try {
        const profiles = getStudentProfiles();
        const instIds = Object.keys(profiles);
        const activeInst = safeGetLocal('cc_active_inst', instIds[0] || '');
        const p = profiles[activeInst];
        if (p && p.studentId) {
          const localHist = getLocalStudentAttendanceHistory(p.studentId, classId);
          const foundToday = localHist.find(h => h && h.dayKey === todayKey && (h.status === 'P' || h.status === 'L'));
          if (foundToday) {
            todayRec = { status: foundToday.status, time: foundToday.time || '' };
          }
        }
      } catch (e) {}
    }
  }

  const clsObj = getSelectedStudentEnrolledClassObj(classId);
  const isRound1OpenNow = Boolean(
    clsObj &&
    clsObj.sessionOpenNow &&
    Number(clsObj.activeRound || 1) === 1
  );
  const isRound2OpenNow = Boolean(
    clsObj &&
    clsObj.sessionOpenNow &&
    Number(clsObj.activeRound || 1) === 2
  );
  const activeSesId = (clsObj && clsObj.activeSessionId) ? String(clsObj.activeSessionId).trim() : '';
  const recSesId = (todayRec && todayRec.sessionId) ? String(todayRec.sessionId).trim() : '';
  const serverHistToday = (clsObj && clsObj.attendanceStats && Array.isArray(clsObj.attendanceStats.history))
    ? clsObj.attendanceStats.history.find(h => h && normalizeSessionDayKey(h.dayKey || h.date || '') === todayKey)
    : null;
  const isCanceledToday = Boolean(
    todayRec &&
    clsObj &&
    clsObj.attendanceStats &&
    Array.isArray(clsObj.attendanceStats.history) &&
    !clsObj.sessionOpenNow &&
    !serverHistToday
  );
  const isStaleR1Receipt = Boolean(isRound1OpenNow && activeSesId && recSesId && recSesId !== activeSesId);
  const isStaleR2Receipt = Boolean(isRound2OpenNow && Number(todayRec && todayRec.round || 1) === 2 && activeSesId && recSesId && recSesId !== activeSesId);
  if (classId && (isStaleR1Receipt || isStaleR2Receipt || isCanceledToday)) {
    safeRemoveLocal(`cc_receipt_${classId}_${todayKey}`);
    try {
      const sidClean = String((todayRec && todayRec.studentId) || '').trim().toUpperCase();
      if (sidClean) {
        const mkKey = `cc_stu_att_marks_${sidClean}_${classId}`;
        const rawMk = safeGetLocal(mkKey, null);
        if (rawMk) {
          const parsedMk = JSON.parse(rawMk) || {};
          delete parsedMk[todayKey];
          safeSetLocal(mkKey, JSON.stringify(parsedMk));
        }
      }
    } catch (e) {}
    todayRec = null;
  }
  const hasCheckedInRound2 = Boolean(
    todayRec &&
    (todayRec.status === 'P' || todayRec.status === 'L') &&
    ((Number(todayRec.round || 1) === 2 && (!activeSesId || !recSesId || recSesId === activeSesId)) || (activeSesId && recSesId === activeSesId))
  );

  // If Round 2 is currently open and student has only checked in Round 1 (or not at all), unlock button for Round 2
  if (isRound2OpenNow && !hasCheckedInRound2) {
    const r2Label = t('stu_round2_checkin_btn');
    btn.disabled = false;
    btn.classList.remove('btn-pulse-success', 'btn-pulse-warn', 'btn-pulse-danger', 'btn-pulse-neutral', 'btn-checkin-done-P', 'btn-checkin-done-L');
    btn.classList.add('btn-checkin-round2');
    btn.innerHTML = `<svg class="icon icon-lg"><use href="#ic-check"></use></svg><span id="btn-start-checkin-label">${escapeHtml(r2Label)}</span>`;
    return;
  }

  btn.classList.remove('btn-checkin-round2');
  if (todayRec && !isStaleR1Receipt && (todayRec.status === 'P' || todayRec.status === 'L')) {
    const isLate = todayRec.status === 'L';
    const shortTime = todayRec.time ? String(todayRec.time).slice(0, 5) : '';
    const timeSuffix = shortTime ? ` • ${shortTime}` : '';
    const isR2Rec = Number(todayRec.round || 1) === 2;
    const labelText = isR2Rec
      ? t('stu_done_r2_btn', { timeSuffix })
      : isLate
        ? t('stu_done_late_btn', { timeSuffix })
        : t('stu_done_present_btn', { timeSuffix });
    const svgHtml = '<svg class="icon icon-lg"><use href="#ic-check"></use></svg>';

    btn.disabled = true;
    btn.classList.remove('btn-pulse-success', 'btn-pulse-warn', 'btn-pulse-danger', 'btn-pulse-neutral', 'btn-checkin-done-P', 'btn-checkin-done-L');
    btn.classList.add((isLate && !isR2Rec) ? 'btn-checkin-done-L' : 'btn-checkin-done-P');
    if (animatePulse) {
      void btn.offsetWidth;
      btn.classList.add((isLate && !isR2Rec) ? 'btn-pulse-warn' : 'btn-pulse-success');
    }
    btn.innerHTML = `${svgHtml}<span id="btn-start-checkin-label">${escapeHtml(labelText)}</span>`;
  } else {
    resetCheckInButtonImmediate();
  }
}

/**
 * Saves and displays today's attendance receipt locally so students can verify or show
 * their receipt to the lecturer even if they refresh the page.
 */
function saveTodayStudentReceipt(classId, receiptObj) {
  if (!classId || !receiptObj) return;
  const key = `cc_receipt_${classId}_${getTodayDateKey()}`;
  safeSetLocal(key, JSON.stringify(receiptObj));
  if (receiptObj.studentId && receiptObj.status) {
    recordLocalStudentSessionMark(
      receiptObj.studentId,
      classId,
      receiptObj.sessionId || getTodayDateKey(),
      receiptObj.status,
      receiptObj.time || ''
    );
  }
}

function renderTodayStudentReceipt(classId, animatePulse = false) {
  if (classId) {
    const key = `cc_receipt_${classId}_${getTodayDateKey()}`;
    const raw = safeGetLocal(key, null);
    if (raw) {
      try {
        const r = JSON.parse(raw);
        if (r && r.studentId && r.status) {
          recordLocalStudentSessionMark(
            r.studentId,
            classId,
            r.sessionId || getTodayDateKey(),
            r.status,
            r.time || ''
          );
        }
      } catch (e) {}
    }
  }
  syncStudentCheckInButtonState(classId, animatePulse);
}

/**
 * ============================================================================
 * CLASS ROOM & MAKE-UP SCHEDULE VIEWER (v3.16.0 — Phase 1 Read-Only)
 * ============================================================================
 */
const CACHED_MAKEUP_SCHEDULE_KEY = 'cc_cached_makeup_schedule';
let stuMakeupState = {
  loaded: false,
  loading: false,
  error: false,
  fetchedAtMs: 0,
  activeTab: 'FIND',
  selectedOwnClassId: '',
  selectedLessonCode: '',
  showAllUpcoming: false,
  calYear: 0,
  calMonth: -1,
  calSelectedDate: '',
  data: null
};

function loadCachedMakeupSchedule_() {
  try {
    const raw = safeGetLocal(CACHED_MAKEUP_SCHEDULE_KEY, '');
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return (parsed && typeof parsed === 'object' && Array.isArray(parsed.items)) ? parsed : null;
  } catch (e) {
    return null;
  }
}

function getEffectiveMakeupScheduleData_() {
  if (stuMakeupState.data && Array.isArray(stuMakeupState.data.items)) {
    return stuMakeupState.data;
  }
  const cached = loadCachedMakeupSchedule_();
  if (cached) {
    stuMakeupState.data = cached;
    return cached;
  }
  return null;
}

function findCachedMakeupItemByClassDate_(classId, dayKey) {
  const data = getEffectiveMakeupScheduleData_();
  if (!data || !Array.isArray(data.items) || !classId || !dayKey) return null;
  return data.items.find(it => it && it.classId === classId && it.date === dayKey) || null;
}

function getWeekdayShortLabel_(dayKey) {
  const m = String(dayKey || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return '';
  const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (isNaN(dt.getTime())) return '';
  switch (dt.getDay()) {
    case 0: return t('stu_wd_0');
    case 1: return t('stu_wd_1');
    case 2: return t('stu_wd_2');
    case 3: return t('stu_wd_3');
    case 4: return t('stu_wd_4');
    case 5: return t('stu_wd_5');
    case 6: return t('stu_wd_6');
    default: return '';
  }
}

function formatMakeupSlotDisplay_(slotStr) {
  const s = String(slotStr || '').trim();
  if (!s) return '';
  const meta = (typeof PERIOD_SLOTS_MAP !== 'undefined' && PERIOD_SLOTS_MAP[s]) ? PERIOD_SLOTS_MAP[s] : null;
  const base = t('stu_makeup_slot_label', { slot: s });
  return meta ? `${base} (${meta.startTime} - ${meta.endTime})` : base;
}

function addDaysToKey_(dayKey, deltaDays) {
  const m = String(dayKey || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return '';
  const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (isNaN(dt.getTime())) return '';
  dt.setDate(dt.getDate() + deltaDays);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

function getActiveStudentMakeupContext_() {
  const profiles = getStudentProfiles();
  const instIds = Object.keys(profiles);
  const activeInst = safeGetLocal('cc_active_inst', instIds[0] || '');
  const profile = profiles[activeInst] || null;
  const selClassEl = document.getElementById('sel-student-class');
  const selectedClassId = selClassEl && selClassEl.value ? selClassEl.value : (activeInst ? safeGetLocal('cc_last_class_' + activeInst, '') : '');
  const enrolledClassIds = (profile && Array.isArray(profile.enrolledClasses))
    ? profile.enrolledClasses.map(c => c && c.classId).filter(Boolean)
    : [];
  const apiUrl = (profile && profile.apiUrl) ? normalizeApiUrl(profile.apiUrl) : normalizeApiUrl(DEFAULT_LECTURER_API);
  return { activeInst, profile, selectedClassId, enrolledClassIds, apiUrl };
}

function onStudentMakeupDetailsToggle(detailsEl) {
  if (!detailsEl || !detailsEl.open) return;
  const now = Date.now();
  if (!stuMakeupState.loaded || (now - stuMakeupState.fetchedAtMs > 120000)) {
    loadStudentMakeupSchedule(false);
  } else {
    renderStudentMakeupScheduleUI();
  }
}

async function loadStudentMakeupSchedule(forceRefresh = false) {
  if (stuMakeupState.loading) return;
  if (typeof ensureDeviceVaultReady === 'function') {
    try { await ensureDeviceVaultReady(); } catch (e) {}
  }
  const ctx = getActiveStudentMakeupContext_();
  if (!ctx.apiUrl) return;

  stuMakeupState.loading = true;
  stuMakeupState.error = false;
  renderStudentMakeupScheduleUI();

  const btnRef = document.getElementById('btn-makeup-refresh');
  if (btnRef) btnRef.disabled = true;

  try {
    const payload = {
      action: 'GET_MAKEUP_SCHEDULE',
      forceRefresh: Boolean(forceRefresh)
    };
    if (ctx.profile && ctx.profile.studentId) {
      payload.studentId = ctx.profile.studentId;
      payload.credential = getOrCreateDeviceCredential();
    }
    const res = await callBackend(ctx.apiUrl, payload, 1);
    if (res && res.ok && Array.isArray(res.items)) {
      stuMakeupState.data = {
        todayKey: res.todayKey || getTodayDateKey(),
        roomUpdatedAt: res.roomUpdatedAt || '',
        hasExternalRoomSource: Boolean(res.hasExternalRoomSource),
        roomSourceError: Boolean(res.roomSourceError),
        cachedAtMs: Date.now(),
        classes: Array.isArray(res.classes) ? res.classes : [],
        items: res.items,
        enrolledClassIds: Array.isArray(res.enrolledClassIds) ? res.enrolledClassIds : [],
        studentAbsentDates: (res.studentAbsentDates && typeof res.studentAbsentDates === 'object') ? res.studentAbsentDates : {}
      };
      stuMakeupState.loaded = true;
      stuMakeupState.fetchedAtMs = Date.now();
      stuMakeupState.error = false;
      safeSetLocal(CACHED_MAKEUP_SCHEDULE_KEY, JSON.stringify({
        todayKey: stuMakeupState.data.todayKey,
        roomUpdatedAt: stuMakeupState.data.roomUpdatedAt,
        hasExternalRoomSource: stuMakeupState.data.hasExternalRoomSource,
        roomSourceError: stuMakeupState.data.roomSourceError,
        cachedAtMs: stuMakeupState.data.cachedAtMs,
        classes: stuMakeupState.data.classes,
        items: stuMakeupState.data.items
      }));
      const selClassEl = document.getElementById('sel-student-class');
      renderStudentAttendanceSummary('', selClassEl ? selClassEl.value : '');
    } else {
      stuMakeupState.error = true;
    }
  } catch (e) {
    stuMakeupState.error = true;
  } finally {
    stuMakeupState.loading = false;
    if (btnRef) btnRef.disabled = false;
    renderStudentMakeupScheduleUI();
  }
}

function selectMakeupStepOwnClass(classId) {
  const cid = String(classId || '').trim();
  if (!cid) return;
  stuMakeupState.selectedOwnClassId = cid;
  stuMakeupState.selectedLessonCode = '';
  stuMakeupState.showAllUpcoming = false;
  safeSetLocal('cc_makeup_guest_class', cid);
  renderStudentMakeupScheduleUI();
}

function selectMakeupStepLesson(lessonCode) {
  const code = String(lessonCode || '').trim();
  if (!code) return;
  stuMakeupState.selectedLessonCode = code;
  renderStudentMakeupScheduleUI();
}

function toggleMakeupStepShowMore() {
  stuMakeupState.showAllUpcoming = !stuMakeupState.showAllUpcoming;
  renderStudentMakeupScheduleUI();
}

function switchMakeupScheduleTab(tabId) {
  const next = tabId === 'ALL' ? 'ALL' : 'FIND';
  stuMakeupState.activeTab = next;
  const tabFind = document.getElementById('tab-makeup-find');
  const tabAll = document.getElementById('tab-makeup-all');
  const panelFind = document.getElementById('panel-makeup-find');
  const panelAll = document.getElementById('panel-makeup-all');

  if (tabFind) {
    tabFind.setAttribute('aria-selected', next === 'FIND' ? 'true' : 'false');
    tabFind.setAttribute('tabindex', next === 'FIND' ? '0' : '-1');
  }
  if (tabAll) {
    tabAll.setAttribute('aria-selected', next === 'ALL' ? 'true' : 'false');
    tabAll.setAttribute('tabindex', next === 'ALL' ? '0' : '-1');
  }
  if (panelFind) panelFind.hidden = (next !== 'FIND');
  if (panelAll) panelAll.hidden = (next !== 'ALL');
  renderStudentMakeupScheduleUI();
}

function onMakeupTablistKeydown(event) {
  if (!event) return;
  const key = event.key;
  if (key !== 'ArrowLeft' && key !== 'ArrowRight' && key !== 'Home' && key !== 'End') return;
  event.preventDefault();
  const nextTab = (key === 'Home' || (key === 'ArrowLeft' && stuMakeupState.activeTab === 'ALL') || (key === 'ArrowRight' && stuMakeupState.activeTab === 'ALL'))
    ? 'FIND'
    : 'ALL';
  switchMakeupScheduleTab(nextTab);
  const el = document.getElementById(nextTab === 'FIND' ? 'tab-makeup-find' : 'tab-makeup-all');
  if (el && typeof el.focus === 'function') el.focus();
}

function openMakeupForLesson(lessonCode) {
  const code = String(lessonCode || '').trim();
  if (code) stuMakeupState.selectedLessonCode = code;
  const details = document.getElementById('stu-makeup-details');
  if (details) details.open = true;
  switchMakeupScheduleTab('FIND');
  if (!stuMakeupState.loaded && !stuMakeupState.loading) {
    loadStudentMakeupSchedule(false);
  }
  const card = document.getElementById('card-makeup-schedule');
  if (card && typeof card.scrollIntoView === 'function') {
    try { card.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (e) {}
  }
}

function formatShortDayMonth_(dayKey) {
  const m = String(dayKey || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[3]}/${m[2]}` : String(dayKey || '');
}

function formatMakeupSlotTimeRange_(slotStr) {
  const s = String(slotStr || '').trim();
  if (!s) return '';
  const meta = (typeof PERIOD_SLOTS_MAP !== 'undefined' && PERIOD_SLOTS_MAP[s]) ? PERIOD_SLOTS_MAP[s] : null;
  return meta ? `${meta.startTime}–${meta.endTime}` : '';
}

function toReadableLessonHeading_(str) {
  const clean = String(str || '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  // Only normalize ALL-CAPS ASCII English syllabus headings (keep mixed-case / Vietnamese titles intact)
  if (!/[a-zà-ỹ]/.test(clean) && /[A-Z]{3,}/.test(clean)) {
    return clean.toLowerCase().replace(/(^|[\s\-(/])([a-z])/g, (m, p1, p2) => p1 + p2.toUpperCase())
      .replace(/\b(\d+[a-d])\b/gi, m => m.toUpperCase())
      .replace(/\b(USA|UK|PE\d+|PT\d+)\b/gi, m => m.toUpperCase());
  }
  return clean;
}

function formatMakeupLessonDisplay_(lessonCode, rawTitle) {
  const code = String(lessonCode || '').trim().toUpperCase();
  const raw = String(rawTitle || '').trim();
  const parts = raw
    .split('•')
    .map(p => p.replace(/^[\s\-–—]+/, '').trim())
    .filter(Boolean);
  if (parts.length === 0) {
    return { title: code || t('stu_makeup_no_lesson_tag'), sub: '' };
  }

  let head = parts[0];
  let rest = parts.slice(1);

  // Merge "UNIT 2" + "2A. Are you on holiday?" -> title: "Unit 2A", sub: "Are you on holiday?"
  if (/^UNIT\s+\d+$/i.test(head) && rest.length > 0) {
    const mSub = rest[0].match(/^(\d+[A-D])[\.\s:\-–]+(.+)$/i);
    if (mSub) {
      head = `Unit ${mSub[1].toUpperCase()}`;
      rest[0] = mSub[2].trim();
    }
  }

  // Friendly Practical English & Progress Test headings
  const peMatch = code.match(/^PE(\d+)$/);
  if (peMatch) {
    const ep = rest.find(p => /episode\s*\d/i.test(p)) || rest.find(p => !/^UNIT\s+\d+$/i.test(p)) || '';
    const hasUnitPart = rest.find(p => /^\d+[A-D][\.\s]/i.test(p));
    const unitTag = hasUnitPart ? `Unit ${hasUnitPart.match(/^(\d+[A-D])/i)[1].toUpperCase()} & ` : '';
    return {
      title: `PE${peMatch[1]} · ${unitTag}Practical English ${peMatch[1]}`,
      sub: ep.replace(/^Practical English:\s*/i, '').trim()
    };
  }

  const ptPart = rest.find(p => /PROGRESS\s+TEST/i.test(p));
  if (/^REVIEW\s+UNIT/i.test(head) && ptPart) {
    const nums = head.replace(/^REVIEW\s+UNIT\s*/i, '').replace(/\s*\+\s*/g, '+').trim();
    const ptClean = toReadableLessonHeading_(ptPart);
    const subParts = rest
      .filter(p => p !== ptPart && !/^\(?GRAMMAR\s*\+\s*VOCABULARY\)?$/i.test(p))
      .map(p => p.replace(/^\((.+)\)$/, '$1').trim());
    return {
      title: `Review ${nums} & ${ptClean}`,
      sub: subParts.join(' · ')
    };
  }

  const title = toReadableLessonHeading_(head)
    .replace(/^Review Unit\s+(\d+)\s*\+\s*(\d+)/i, 'Review Unit $1+$2');
  const cleanSub = rest
    .filter(p => !/^UNIT\s+\d+$/i.test(p))
    .map(p => p.replace(/^\((.+)\)$/, '$1').trim())
    .map(p => toReadableLessonHeading_(p))
    .join(' · ');
  return { title, sub: cleanSub };
}

function buildMakeupCompactRoomBadgeHtml_(item) {
  if (!item) return '';
  const st = String(item.status || 'OK').toUpperCase();
  if (st === 'OFF') {
    return `<span class="makeup-acc-room is-off">${escapeHtml(t('stu_makeup_status_off'))}</span>`;
  }
  if (st === 'PENDING_ROOM') {
    return `<span class="makeup-acc-room is-pending">${escapeHtml(t('stu_makeup_status_pending'))}</span>`;
  }
  if (st === 'ONLINE') {
    return `<span class="makeup-acc-room is-online">${escapeHtml(t('stu_makeup_status_online'))}</span>`;
  }
  const room = String(item.room || '').trim();
  if (!room || room === '—' || room === '-') {
    return `<span class="makeup-acc-room is-pending">${escapeHtml(t('stu_makeup_room_tba'))}</span>`;
  }
  if (item.roomChanged) {
    return `<span class="makeup-acc-room is-changed" title="${escapeHtml(t('stu_makeup_status_changed', { room }))}">${escapeHtml(room)}</span>`;
  }
  return `<span class="makeup-acc-room">${escapeHtml(room)}</span>`;
}

function buildMakeupAccordionOptionHtml_(item, todayKey) {
  const isToday = item.date === todayKey;
  const wd = getWeekdayShortLabel_(item.date);
  const shortDate = formatShortDayMonth_(item.date);
  const dateHead = isToday
    ? `${t('stu_makeup_badge_today')}, ${shortDate}`
    : (wd ? `${wd}, ${shortDate}` : shortDate);
  const timeRange = formatMakeupSlotTimeRange_(item.slot);
  const whenText = timeRange ? `${dateHead} · ${timeRange}` : dateHead;
  const slotPart = item.slot ? ` · ${t('stu_makeup_slot_label', { slot: item.slot })}` : '';
  const displayNote = formatMakeupNoteForDisplay_(item);
  const noteHtml = displayNote ? `<span class="makeup-acc-opt-note">${escapeHtml(displayNote)}</span>` : '';
  const highlightCls = item.date >= todayKey ? ' is-makeup-choice' : '';
  return `
    <div class="makeup-acc-option${highlightCls}">
      <div class="makeup-acc-opt-left">
        <span class="makeup-acc-opt-when">${escapeHtml(whenText)}</span>
        <span class="makeup-acc-opt-sub"><span class="makeup-acc-opt-cls">${escapeHtml(item.classId)}</span>${escapeHtml(slotPart)}</span>
        ${noteHtml}
      </div>
      ${buildMakeupCompactRoomBadgeHtml_(item)}
    </div>
  `;
}

function buildMakeupStepFinderHtml_(stepOwnChoices, activeOwnClassId, isSingleAuthedOwn, primaryLessons, selectedEntry, todayKey) {
  // Step 1: Own class (auto-completed 1 line if logged in with 1 class; 1-tap pill row otherwise)
  let step1Html = '';
  if (isSingleAuthedOwn && activeOwnClassId) {
    step1Html = `
      <div class="makeup-step-block">
        <div class="makeup-step-head">
          <span class="makeup-step-num is-done">1</span>
          <span>${escapeHtml(t('stu_makeup_step1_own'))}</span>
          <span class="makeup-step-val">${escapeHtml(activeOwnClassId)}</span>
        </div>
      </div>
    `;
  } else if (stepOwnChoices.length > 0) {
    const colCls = stepOwnChoices.length === 2 ? ' cols-2' : (stepOwnChoices.length === 3 ? ' cols-3' : '');
    const pillsHtml = stepOwnChoices.map(cid => {
      const act = cid === activeOwnClassId;
      return `<button type="button" class="makeup-step-cls-pill${act ? ' is-active' : ''}" aria-pressed="${act ? 'true' : 'false'}" onclick="selectMakeupStepOwnClass('${escapeJsArg(cid)}')">${escapeHtml(cid)}</button>`;
    }).join('');
    step1Html = `
      <div class="makeup-step-block">
        <div class="makeup-step-head">
          <span class="makeup-step-num">1</span>
          <span>${escapeHtml(t('stu_makeup_step1_pick'))}</span>
        </div>
        <div class="makeup-step-cls-pills${colCls}">${pillsHtml}</div>
      </div>
    `;
  }

  // Step 2: Compact 2-column grid of your class sessions (auto-shows up to 6 + subtle toggle)
  const STEP2_LIMIT = 6;
  const selIdx = selectedEntry ? primaryLessons.findIndex(e => e.code === selectedEntry.code) : -1;
  const expanded = Boolean(stuMakeupState.showAllUpcoming || selIdx >= STEP2_LIMIT);
  const visibleLessons = expanded ? primaryLessons : primaryLessons.slice(0, STEP2_LIMIT);
  const hiddenCount = Math.max(0, primaryLessons.length - STEP2_LIMIT);

  const cardsHtml = visibleLessons.map(en => {
    const wd = getWeekdayShortLabel_(en.displayDate);
    const shortD = formatShortDayMonth_(en.displayDate);
    const dateLbl = wd ? `${wd} ${shortD}` : shortD;
    const isSel = Boolean(selectedEntry && en.code === selectedEntry.code);
    const cls = [
      'makeup-step-sess-btn',
      en.isAbsent ? 'is-absent' : '',
      isSel ? 'is-selected' : ''
    ].filter(Boolean).join(' ');
    const absTag = en.isAbsent
      ? `<span class="makeup-step-abs-tag">${escapeHtml(t('stu_makeup_acc_absent_badge'))}</span>`
      : '';
    return `
      <button type="button" class="${cls}" data-lesson-code="${escapeHtml(en.code)}" aria-pressed="${isSel ? 'true' : 'false'}" onclick="selectMakeupStepLesson('${escapeJsArg(en.code)}')">
        <span class="makeup-step-sess-top">
          <span class="makeup-step-sess-date">${escapeHtml(dateLbl)}</span>
          ${absTag}
        </span>
        <span class="makeup-step-sess-name">${escapeHtml(en.title)}</span>
      </button>
    `;
  }).join('');

  const moreBtnHtml = hiddenCount > 0
    ? `<button type="button" class="makeup-step-more-btn" onclick="toggleMakeupStepShowMore()">${escapeHtml(expanded ? t('stu_makeup_step2_less') : t('stu_makeup_step2_more', { count: hiddenCount }))}</button>`
    : '';

  const step2Html = `
    <div class="makeup-step-block">
      <div class="makeup-step-head">
        <span class="makeup-step-num">2</span>
        <span>${escapeHtml(t('stu_makeup_step2_pick'))}</span>
      </div>
      <div class="makeup-step-sess-grid">${cardsHtml}</div>
      ${moreBtnHtml}
    </div>
  `;

  // Step 3: Clean result box showing ONLY other classes available for make-up
  let step3Html = '';
  if (selectedEntry) {
    const opts = selectedEntry.makeupOptions;
    const metaTxt = opts.length === 0
      ? t('stu_makeup_acc_none_left')
      : (opts.length === 1 ? t('stu_makeup_step3_count_one') : t('stu_makeup_step3_count', { count: opts.length }));
    const topicLine = selectedEntry.sub
      ? `<strong>${escapeHtml(selectedEntry.title)}</strong> · ${escapeHtml(selectedEntry.sub)}`
      : `<strong>${escapeHtml(selectedEntry.title)}</strong>`;
    const listHtml = opts.length > 0
      ? opts.map(it => buildMakeupAccordionOptionHtml_(it, todayKey)).join('')
      : `<div class="makeup-acc-empty-opt">${escapeHtml(t('stu_makeup_acc_none_detail'))}</div>`;
    step3Html = `
      <div class="makeup-step-block">
        <div class="makeup-step-head">
          <span class="makeup-step-num is-result">3</span>
          <span>${escapeHtml(t('stu_makeup_step3_title'))}</span>
          <span class="makeup-step-meta">${escapeHtml(metaTxt)}</span>
        </div>
        <div class="makeup-step-result-box">
          <div class="makeup-step-result-topic">${topicLine}</div>
          ${listHtml}
        </div>
      </div>
    `;
  }

  return step1Html + step2Html + step3Html;
}

function changeMakeupCalendarMonth(delta) {
  const data = getEffectiveMakeupScheduleData_();
  const todayKey = (data && data.todayKey) ? data.todayKey : getTodayDateKey();
  const baseY = stuMakeupState.calYear || Number(String(todayKey).slice(0, 4)) || new Date().getFullYear();
  const baseM = stuMakeupState.calMonth >= 0 ? stuMakeupState.calMonth : (Number(String(todayKey).slice(5, 7)) - 1);
  const dt = new Date(baseY, baseM + Number(delta || 0), 1);
  stuMakeupState.calYear = dt.getFullYear();
  stuMakeupState.calMonth = dt.getMonth();
  stuMakeupState.calSelectedDate = '';
  renderStudentMakeupScheduleUI();
}

function jumpMakeupCalendarToday() {
  const data = getEffectiveMakeupScheduleData_();
  const todayKey = (data && data.todayKey) ? data.todayKey : getTodayDateKey();
  const m = String(todayKey || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) {
    stuMakeupState.calYear = Number(m[1]);
    stuMakeupState.calMonth = Number(m[2]) - 1;
    stuMakeupState.calSelectedDate = todayKey;
  }
  renderStudentMakeupScheduleUI();
}

function selectMakeupCalendarDay(dayKey) {
  const dk = String(dayKey || '').trim();
  if (!dk) return;
  stuMakeupState.calSelectedDate = dk;
  const m = dk.match(/^(\d{4})-(\d{2})-\d{2}$/);
  if (m) {
    stuMakeupState.calYear = Number(m[1]);
    stuMakeupState.calMonth = Number(m[2]) - 1;
  }
  renderStudentMakeupScheduleUI();
}

function onMakeupCalendarClassChange() {
  stuMakeupState.calSelectedDate = '';
  renderStudentMakeupScheduleUI();
}

function buildMakeupCalendarAgendaRowHtml_(item, ownClassIds) {
  const isOwn = ownClassIds.indexOf(item.classId) >= 0;
  const isOff = String(item.status || '').toUpperCase() === 'OFF';
  const timeRange = formatMakeupSlotTimeRange_(item.slot);
  const slotLabel = item.slot ? t('stu_makeup_slot_label', { slot: item.slot }) : '';
  const timePart = timeRange ? `${timeRange}` : slotLabel;
  const disp = formatMakeupLessonDisplay_(item.lessonCode, item.lessonTitle);
  const ownTag = isOwn ? `<span class="makeup-cal-own-pill">${escapeHtml(t('stu_makeup_badge_own'))}</span>` : '';
  const subHtml = (!isOff && disp.sub) ? `<span class="makeup-cal-row-sub">${escapeHtml(disp.sub)}</span>` : '';
  const displayNote = formatMakeupNoteForDisplay_(item);
  const noteHtml = displayNote ? `<span class="makeup-acc-opt-note">${escapeHtml(displayNote)}</span>` : '';
  const rowCls = ['makeup-cal-row', isOwn ? 'is-own' : '', isOff ? 'is-off' : ''].filter(Boolean).join(' ');
  return `
    <div class="${rowCls}">
      <div class="makeup-cal-row-left">
        <div class="makeup-cal-row-meta">
          ${timePart ? `<span class="makeup-cal-row-time">${escapeHtml(timePart)}</span>` : ''}
          <span class="makeup-acc-opt-cls">${escapeHtml(item.classId)}</span>
          ${ownTag}
        </div>
        <span class="makeup-cal-row-title">${escapeHtml(disp.title)}</span>
        ${subHtml}
        ${noteHtml}
      </div>
      ${buildMakeupCompactRoomBadgeHtml_(item)}
    </div>
  `;
}

function renderStudentMakeupCalendar_(calBoxEl, agendaEl, items, todayKey, ownClassIds) {
  if (!agendaEl) return;
  const todayMatch = String(todayKey || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const todayY = todayMatch ? Number(todayMatch[1]) : new Date().getFullYear();
  const todayM = todayMatch ? (Number(todayMatch[2]) - 1) : new Date().getMonth();

  if (!stuMakeupState.calYear || stuMakeupState.calMonth < 0) {
    stuMakeupState.calYear = todayY;
    stuMakeupState.calMonth = todayM;
  }
  const year = stuMakeupState.calYear;
  const month = stuMakeupState.calMonth;
  const monthPrefix = `${year}-${String(month + 1).padStart(2, '0')}-`;

  const byDate = {};
  const monthDates = [];
  let monthHasOff = false;
  let monthHasOwn = false;
  let monthHasOther = false;
  (items || []).forEach(it => {
    if (!it || !it.date) return;
    if (!byDate[it.date]) byDate[it.date] = [];
    byDate[it.date].push(it);
    if (it.date.startsWith(monthPrefix)) {
      if (monthDates.indexOf(it.date) === -1) monthDates.push(it.date);
      const isOff = String(it.status || '').toUpperCase() === 'OFF';
      const isOwn = ownClassIds.indexOf(it.classId) >= 0;
      if (isOff) monthHasOff = true;
      else if (isOwn) monthHasOwn = true;
      else monthHasOther = true;
    }
  });
  monthDates.sort();

  const sortDayItems = (a, b) => {
    const aOwn = ownClassIds.indexOf(a.classId) >= 0 ? 0 : 1;
    const bOwn = ownClassIds.indexOf(b.classId) >= 0 ? 0 : 1;
    if (aOwn !== bOwn) return aOwn - bOwn;
    return String(a.slot || '').localeCompare(String(b.slot || '')) || String(a.classId || '').localeCompare(String(b.classId || ''));
  };

  // Pick a helpful default selected date in the displayed month
  let selDate = stuMakeupState.calSelectedDate;
  if (!selDate || !selDate.startsWith(monthPrefix)) {
    if (year === todayY && month === todayM) {
      if (byDate[todayKey] && byDate[todayKey].length > 0) {
        selDate = todayKey;
      } else {
        const nextUpcomingInMonth = monthDates.find(dk => dk >= todayKey);
        selDate = nextUpcomingInMonth || monthDates[monthDates.length - 1] || todayKey;
      }
    } else {
      selDate = monthDates[0] || `${monthPrefix}01`;
    }
    stuMakeupState.calSelectedDate = selDate;
  }

  if (calBoxEl) {
    const monthNames = String(t('tea_hist_months') || '').split('|');
    const monthLabel = monthNames[month] ? `${monthNames[month]}, ${year}` : `${String(month + 1).padStart(2, '0')}/${year}`;
    const weekdays = String(t('tea_hist_weekdays') || 'T2|T3|T4|T5|T6|T7|CN').split('|');
    const firstDow = (new Date(year, month, 1).getDay() + 6) % 7; // Mon = 0 .. Sun = 6
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const showTodayBtn = !(year === todayY && month === todayM && selDate === todayKey);

    const cellsHtml = [];
    for (let i = 0; i < firstDow; i++) {
      cellsHtml.push('<span class="makeup-cal-pad" aria-hidden="true"></span>');
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const dk = `${monthPrefix}${String(d).padStart(2, '0')}`;
      const dayItems = byDate[dk] || [];
      const hasOwn = dayItems.some(it => String(it.status || '').toUpperCase() !== 'OFF' && ownClassIds.indexOf(it.classId) >= 0);
      const hasOther = dayItems.some(it => String(it.status || '').toUpperCase() !== 'OFF' && ownClassIds.indexOf(it.classId) === -1);
      const hasOff = dayItems.some(it => String(it.status || '').toUpperCase() === 'OFF');
      const dots = [
        hasOwn ? '<span class="makeup-cal-dot dot-own"></span>' : '',
        hasOther ? '<span class="makeup-cal-dot dot-other"></span>' : '',
        hasOff ? '<span class="makeup-cal-dot dot-off"></span>' : ''
      ].join('');
      const cls = [
        'makeup-cal-cell',
        dayItems.length > 0 ? 'has-events' : '',
        dk === todayKey ? 'is-today' : '',
        dk === selDate ? 'is-selected' : ''
      ].filter(Boolean).join(' ');
      const ariaLbl = `${formatDisplayDateFromKey(dk)}${dayItems.length > 0 ? ` (${dayItems.length})` : ''}`;
      cellsHtml.push(`
        <button type="button" class="${cls}" aria-pressed="${dk === selDate ? 'true' : 'false'}" aria-label="${escapeHtml(ariaLbl)}" onclick="selectMakeupCalendarDay('${escapeHtml(dk)}')">
          <span class="makeup-cal-num">${d}</span>
          <span class="makeup-cal-dots" aria-hidden="true">${dots}</span>
        </button>
      `);
    }

    const legendParts = [];
    if (ownClassIds.length > 0 && monthHasOwn) {
      legendParts.push(`<span><i class="makeup-cal-dot dot-own"></i>${escapeHtml(t('stu_makeup_cal_legend_own'))}</span>`);
    }
    if (monthHasOther || ownClassIds.length === 0) {
      legendParts.push(`<span><i class="makeup-cal-dot dot-other"></i>${escapeHtml(t('stu_makeup_cal_legend_other'))}</span>`);
    }
    if (monthHasOff) {
      legendParts.push(`<span><i class="makeup-cal-dot dot-off"></i>${escapeHtml(t('stu_makeup_cal_legend_off'))}</span>`);
    }

    calBoxEl.innerHTML = `
      <div class="makeup-cal-head">
        <div class="makeup-cal-nav">
          <button type="button" class="makeup-cal-nav-btn" aria-label="${escapeHtml(t('stu_makeup_cal_prev'))}" onclick="changeMakeupCalendarMonth(-1)">‹</button>
          <span class="makeup-cal-month">${escapeHtml(monthLabel)}</span>
          <button type="button" class="makeup-cal-nav-btn" aria-label="${escapeHtml(t('stu_makeup_cal_next'))}" onclick="changeMakeupCalendarMonth(1)">›</button>
        </div>
        ${showTodayBtn ? `<button type="button" class="makeup-cal-today-btn" onclick="jumpMakeupCalendarToday()">${escapeHtml(t('stu_makeup_cal_today'))}</button>` : ''}
      </div>
      <div class="makeup-cal-weekdays">${weekdays.map(w => `<span>${escapeHtml(w)}</span>`).join('')}</div>
      <div class="makeup-cal-grid">${cellsHtml.join('')}</div>
      ${legendParts.length > 0 ? `<div class="makeup-cal-legend">${legendParts.join('')}</div>` : ''}
    `;
  }

  const dayList = (byDate[selDate] || []).slice().sort(sortDayItems);
  const wd = getWeekdayShortLabel_(selDate);
  const dispSel = formatDisplayDateFromKey(selDate);
  const dayTitle = wd ? `${wd}, ${dispSel}` : dispSel;
  const countTxt = dayList.length === 1
    ? t('stu_makeup_cal_day_count_one')
    : (dayList.length > 1 ? t('stu_makeup_cal_day_count', { count: dayList.length }) : '');

  agendaEl.innerHTML = `
    <div class="makeup-cal-agenda-head">
      <span class="makeup-cal-agenda-date">${escapeHtml(dayTitle)}</span>
      ${countTxt ? `<span class="makeup-cal-agenda-count">${escapeHtml(countTxt)}</span>` : ''}
    </div>
    ${dayList.length > 0
      ? `<div class="makeup-cal-agenda-list">${dayList.map(it => buildMakeupCalendarAgendaRowHtml_(it, ownClassIds)).join('')}</div>`
      : `<div class="makeup-cal-agenda-empty">${escapeHtml(t('stu_makeup_cal_day_empty'))}</div>`
    }
  `;
}

function collectStudentAbsentDatesMap_(data, ctx) {
  const out = {};
  if (data && data.studentAbsentDates && typeof data.studentAbsentDates === 'object') {
    Object.keys(data.studentAbsentDates).forEach(cid => {
      out[cid] = (data.studentAbsentDates[cid] || []).slice();
    });
  }
  if (ctx.profile && Array.isArray(ctx.profile.enrolledClasses)) {
    ctx.profile.enrolledClasses.forEach(c => {
      if (!c || !c.classId) return;
      const st = getMergedStudentClassStats(ctx.profile.studentId, c.classId, c.attendanceStats || null);
      const hist = st && Array.isArray(st.history) ? st.history : [];
      hist.forEach(h => {
        if (!h || (h.status !== '-' && h.status !== 'A')) return;
        const dk = normalizeSessionDayKey(h.dayKey || h.date);
        if (!dk) return;
        if (!out[c.classId]) out[c.classId] = [];
        if (out[c.classId].indexOf(dk) === -1) out[c.classId].push(dk);
      });
    });
  }
  return out;
}

function renderStudentMakeupScheduleUI() {
  const updatedEl = document.getElementById('stu-makeup-updated');
  const noticeEl = document.getElementById('stu-makeup-notice');
  const matchesEl = document.getElementById('stu-makeup-matches');
  const selClass = document.getElementById('sel-makeup-class');
  const calBoxEl = document.getElementById('stu-makeup-calendar');
  const allListEl = document.getElementById('stu-makeup-all-list');
  if (!matchesEl || !allListEl) return;

  const data = getEffectiveMakeupScheduleData_();
  if (stuMakeupState.loading && !data) {
    if (noticeEl) { noticeEl.classList.add('hidden'); noticeEl.textContent = ''; }
    if (calBoxEl) calBoxEl.innerHTML = '';
    matchesEl.innerHTML = `<div class="makeup-empty">${escapeHtml(t('stu_makeup_loading'))}</div>`;
    allListEl.innerHTML = `<div class="makeup-empty">${escapeHtml(t('stu_makeup_loading'))}</div>`;
    return;
  }
  if (!data || !Array.isArray(data.items) || data.items.length === 0) {
    const msg = stuMakeupState.error ? t('stu_makeup_err') : t('stu_makeup_empty');
    if (updatedEl) { updatedEl.textContent = ''; updatedEl.removeAttribute('title'); }
    if (noticeEl) { noticeEl.classList.add('hidden'); noticeEl.textContent = ''; }
    if (calBoxEl) calBoxEl.innerHTML = '';
    matchesEl.innerHTML = `<div class="makeup-empty">${escapeHtml(msg)}</div>`;
    allListEl.innerHTML = `<div class="makeup-empty">${escapeHtml(msg)}</div>`;
    return;
  }

  if (noticeEl) {
    if (stuMakeupState.error) {
      noticeEl.textContent = t('stu_makeup_offline_cached');
      noticeEl.classList.remove('hidden');
    } else if (data.roomSourceError) {
      noticeEl.textContent = t('stu_makeup_room_src_err');
      noticeEl.classList.remove('hidden');
    } else {
      noticeEl.classList.add('hidden');
      noticeEl.textContent = '';
    }
  }

  const todayKey = data.todayKey || getTodayDateKey();
  if (updatedEl) {
    if (data.roomUpdatedAt) {
      const dt = new Date(data.roomUpdatedAt);
      const shortTime = isNaN(dt.getTime())
        ? String(data.roomUpdatedAt).slice(11, 16)
        : `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
      const fullTime = isNaN(dt.getTime())
        ? String(data.roomUpdatedAt).slice(0, 16)
        : `${shortTime} ${String(dt.getDate()).padStart(2, '0')}/${String(dt.getMonth() + 1).padStart(2, '0')}`;
      updatedEl.textContent = shortTime;
      updatedEl.setAttribute('title', t('stu_makeup_updated_at', { time: fullTime }));
    } else {
      updatedEl.textContent = '';
      updatedEl.removeAttribute('title');
    }
  }

  const ctx = getActiveStudentMakeupContext_();
  const allScheduleClassIds = Array.from(new Set(data.items.map(it => it && it.classId).filter(Boolean))).sort();
  const authedOwnClassIds = Array.from(new Set(
    (ctx.enrolledClassIds || []).concat(Array.isArray(data.enrolledClassIds) ? data.enrolledClassIds : [])
  )).filter(cid => allScheduleClassIds.indexOf(cid) >= 0);

  const isSingleAuthedOwn = authedOwnClassIds.length === 1;
  const stepOwnChoices = authedOwnClassIds.length > 0 ? authedOwnClassIds : allScheduleClassIds;

  let activeOwnClassId = '';
  if (isSingleAuthedOwn) {
    activeOwnClassId = authedOwnClassIds[0];
  } else if (stuMakeupState.selectedOwnClassId && stepOwnChoices.indexOf(stuMakeupState.selectedOwnClassId) >= 0) {
    activeOwnClassId = stuMakeupState.selectedOwnClassId;
  } else if (ctx.selectedClassId && stepOwnChoices.indexOf(ctx.selectedClassId) >= 0) {
    activeOwnClassId = ctx.selectedClassId;
  } else {
    const guestChoice = String(safeGetLocal('cc_makeup_guest_class', '') || '').trim();
    if (guestChoice && stepOwnChoices.indexOf(guestChoice) >= 0) {
      activeOwnClassId = guestChoice;
    } else {
      try {
        const lastKnown = JSON.parse(safeGetLocal('cc_last_known_own_classes', '[]') || '[]');
        const hit = Array.isArray(lastKnown) ? lastKnown.find(cid => stepOwnChoices.indexOf(cid) >= 0) : '';
        activeOwnClassId = hit || stepOwnChoices[0] || '';
      } catch (e) {
        activeOwnClassId = stepOwnChoices[0] || '';
      }
    }
  }
  stuMakeupState.selectedOwnClassId = activeOwnClassId;

  const ownClassIds = authedOwnClassIds.length > 0
    ? authedOwnClassIds
    : (activeOwnClassId ? [activeOwnClassId] : []);

  const activeGroupItem = activeOwnClassId
    ? data.items.find(it => it && it.classId === activeOwnClassId && it.courseGroup)
    : null;
  const ownCourseGroups = activeGroupItem
    ? [activeGroupItem.courseGroup]
    : Array.from(new Set(data.items.filter(it => ownClassIds.indexOf(it.classId) >= 0 && it.courseGroup).map(it => it.courseGroup)));
  const scopedItems = ownCourseGroups.length > 0
    ? data.items.filter(it => !it.courseGroup || ownCourseGroups.indexOf(it.courseGroup) >= 0)
    : data.items;

  // 1. Collect absent lesson codes for active own class
  const absentMap = collectStudentAbsentDatesMap_(data, ctx);
  const absentCodes = new Set();
  const absentDateByCode = {};
  const absentClassScope = activeOwnClassId ? [activeOwnClassId] : Object.keys(absentMap);
  absentClassScope.forEach(cid => {
    (absentMap[cid] || []).forEach(dk => {
      const match = data.items.find(it => it.classId === cid && it.date === dk && it.lessonCode);
      if (match) {
        absentCodes.add(match.lessonCode);
        if (!absentDateByCode[match.lessonCode] || dk > absentDateByCode[match.lessonCode]) {
          absentDateByCode[match.lessonCode] = dk;
        }
      }
    });
  });

  // 2. Build Step-by-Step 1 -> 2 -> 3 lessons (14-day cutoff; shows only actionable/missed sessions)
  const recentCutoffKey = addDaysToKey_(todayKey, -14);
  const lessonMap = {};
  scopedItems.forEach(it => {
    if (!it.lessonCode || it.status === 'OFF') return;
    if (!lessonMap[it.lessonCode]) {
      const disp = formatMakeupLessonDisplay_(it.lessonCode, it.lessonTitle);
      lessonMap[it.lessonCode] = {
        code: it.lessonCode,
        title: disp.title,
        sub: disp.sub,
        allSessions: [],
        upcomingAll: [],
        makeupOptions: [],
        ownItem: null,
        earliestDate: it.date,
        latestDate: it.date,
        displayDate: it.date,
        isAbsent: absentCodes.has(it.lessonCode)
      };
    }
    const en = lessonMap[it.lessonCode];
    en.allSessions.push(it);
    if (it.date < en.earliestDate) en.earliestDate = it.date;
    if (it.date > en.latestDate) en.latestDate = it.date;
    if (it.date >= todayKey) en.upcomingAll.push(it);
    if (activeOwnClassId && it.classId === activeOwnClassId) {
      if (!en.ownItem || it.date > en.ownItem.date) en.ownItem = it;
    } else if (it.date >= todayKey) {
      en.makeupOptions.push(it);
    }
  });

  const sortSess = (a, b) => a.date.localeCompare(b.date) || String(a.slot || '').localeCompare(String(b.slot || '')) || a.classId.localeCompare(b.classId);
  const allEntries = Object.values(lessonMap).map(en => {
    en.allSessions.sort(sortSess);
    en.upcomingAll.sort(sortSess);
    en.makeupOptions.sort(sortSess);
    en.displayDate = absentDateByCode[en.code] || (en.ownItem ? en.ownItem.date : en.earliestDate);
    en.hasAnyUpcoming = en.upcomingAll.length > 0;
    return en;
  });

  const requestedCode = String(stuMakeupState.selectedLessonCode || '').trim();
  const primaryLessons = allEntries.filter(en =>
    en.makeupOptions.length > 0 ||
    (en.ownItem && en.ownItem.date >= todayKey) ||
    (en.isAbsent && en.latestDate >= recentCutoffKey) ||
    (requestedCode && en.code === requestedCode)
  ).sort((a, b) => a.displayDate.localeCompare(b.displayDate) || a.code.localeCompare(b.code));

  if (!stuMakeupState.selectedLessonCode || !primaryLessons.some(en => en.code === stuMakeupState.selectedLessonCode)) {
    const firstAbsentWithMakeup = primaryLessons.find(en => en.isAbsent && en.makeupOptions.length > 0);
    const firstWithMakeup = primaryLessons.find(en => en.makeupOptions.length > 0);
    stuMakeupState.selectedLessonCode = firstAbsentWithMakeup
      ? firstAbsentWithMakeup.code
      : (firstWithMakeup ? firstWithMakeup.code : (primaryLessons[0] ? primaryLessons[0].code : ''));
  }

  const selectedEntry = primaryLessons.find(en => en.code === stuMakeupState.selectedLessonCode) || primaryLessons[0] || null;
  if (primaryLessons.length === 0) {
    matchesEl.innerHTML = `<div class="makeup-empty">${escapeHtml(t('stu_makeup_acc_no_upcoming'))}</div>`;
  } else {
    matchesEl.innerHTML = buildMakeupStepFinderHtml_(
      stepOwnChoices,
      activeOwnClassId,
      isSingleAuthedOwn,
      primaryLessons,
      selectedEntry,
      todayKey
    );
  }

  // 3. All Classes tab — Monthly Calendar + Selected-Day Agenda
  const prevClassVal = selClass ? selClass.value : '';
  const uniqueClasses = Array.from(new Set(scopedItems.map(it => it.classId))).sort();
  if (selClass) {
    selClass.innerHTML = [
      `<option value="">${escapeHtml(t('stu_makeup_class_all'))}</option>`
    ].concat(uniqueClasses.map(cid => {
      const isOwn = ownClassIds.indexOf(cid) >= 0;
      const lbl = isOwn ? `${cid} (${t('stu_makeup_badge_own')})` : cid;
      return `<option value="${escapeHtml(cid)}" ${cid === prevClassVal ? 'selected' : ''}>${escapeHtml(lbl)}</option>`;
    })).join('');
    selClass.value = uniqueClasses.indexOf(prevClassVal) >= 0 ? prevClassVal : '';
  }

  const classFilter = selClass ? selClass.value : '';
  const calItems = classFilter
    ? scopedItems.filter(it => it.classId === classFilter)
    : scopedItems;
  renderStudentMakeupCalendar_(calBoxEl, allListEl, calItems, todayKey, ownClassIds);
}

// ============================================================================
// PHASE 2: CROSS-CLASS MAKE-UP CHECK-IN UI HELPERS
// ============================================================================

function inferClientCourseGroup_(classId) {
  const cid = String(classId || '').trim();
  if (!cid) return '';
  const data = getEffectiveMakeupScheduleData_();
  if (data && Array.isArray(data.items)) {
    const hit = data.items.find(it => it && it.classId === cid && it.courseGroup);
    if (hit) return String(hit.courseGroup).trim().toUpperCase();
  }
  const pubHit = stuLivePublicClasses.find(c => c && c.classId === cid && c.courseGroup);
  if (pubHit) return String(pubHit.courseGroup).trim().toUpperCase();
  return cid.replace(/[._\-\s]?(?:G|N)?\d{1,3}$/i, '').trim().toUpperCase();
}

function getOpenSiblingMakeupClasses_() {
  const ctx = getActiveStudentMakeupContext_();
  if (!ctx.profile || !ctx.profile.studentId || ctx.enrolledClassIds.length === 0) return [];
  const ownSet = new Set(ctx.enrolledClassIds);
  const homeClassId = ctx.selectedClassId && ownSet.has(ctx.selectedClassId)
    ? ctx.selectedClassId
    : ctx.enrolledClassIds[0];
  const homeGroup = inferClientCourseGroup_(homeClassId);
  return stuLivePublicClasses.filter(c => {
    if (!c || !c.classId || !c.sessionOpenNow) return false;
    if (ownSet.has(c.classId)) return false;
    const cg = String(c.courseGroup || inferClientCourseGroup_(c.classId)).trim().toUpperCase();
    return !homeGroup || !cg || cg === homeGroup;
  });
}

function getActiveMakeupHostClassObj_() {
  const openSiblings = getOpenSiblingMakeupClasses_();
  if (openSiblings.length === 0) return null;
  if (stuMakeupHostClassId) {
    const hit = openSiblings.find(c => c.classId === stuMakeupHostClassId);
    if (hit) return hit;
  }
  return openSiblings[0];
}

function upsertLocalTodayMakeupReceipt_(rec) {
  if (!rec || !rec.hostClassId) return;
  const idx = stuTodayMakeupReceipts.findIndex(r => r && r.hostClassId === rec.hostClassId);
  const entry = {
    makeupId: rec.makeupId || '',
    homeClassId: rec.homeClassId || rec.classId || '',
    homeDate: rec.homeDate || '',
    hostClassId: rec.hostClassId,
    lessonCode: rec.lessonCode || '',
    p1Status: rec.round === 1 ? rec.status : (idx >= 0 ? stuTodayMakeupReceipts[idx].p1Status : ''),
    p2Status: rec.round === 2 ? 'P' : (idx >= 0 ? stuTodayMakeupReceipts[idx].p2Status : ''),
    finalStatus: rec.status || '',
    status: rec.status || '',
    state: rec.state || ''
  };
  if (idx >= 0) stuTodayMakeupReceipts[idx] = entry;
  else stuTodayMakeupReceipts.push(entry);
  if (entry.state === 'PENDING_FUTURE' && entry.homeClassId && entry.homeDate) {
    const pIdx = stuPendingMakeupReceipts.findIndex(r => r && r.homeClassId === entry.homeClassId && r.homeDate === entry.homeDate);
    if (pIdx >= 0) stuPendingMakeupReceipts[pIdx] = entry;
    else stuPendingMakeupReceipts.push(entry);
  }
}

function findLocalTodayMakeupReceipt_(hostClassId) {
  if (!hostClassId) return null;
  return stuTodayMakeupReceipts.find(r => r && r.hostClassId === hostClassId) || null;
}

function resolveClientMakeupCreditPreview_(homeClassId, hostObj) {
  const todayKey = getTodayDateKey();
  const data = getEffectiveMakeupScheduleData_();
  const items = (data && Array.isArray(data.items)) ? data.items : [];
  let lessonCode = hostObj && hostObj.todayLessonCode ? String(hostObj.todayLessonCode).trim() : '';
  let lessonTitle = hostObj && hostObj.todayLessonTitle ? String(hostObj.todayLessonTitle).trim() : '';
  if (!lessonCode && hostObj) {
    const todayHostItem = items.find(it => it && it.classId === hostObj.classId && it.date === todayKey && it.status !== 'OFF' && it.lessonCode);
    if (todayHostItem) {
      lessonCode = todayHostItem.lessonCode;
      lessonTitle = todayHostItem.lessonTitle || lessonCode;
    }
  }
  if (!lessonCode || !homeClassId) return null;
  const homeMatches = items.filter(it => it && it.classId === homeClassId && it.lessonCode === lessonCode && it.status !== 'OFF');
  if (homeMatches.length === 0) return null;
  const ctx = getActiveStudentMakeupContext_();
  const absMap = collectStudentAbsentDatesMap_(data, ctx);
  const absDates = absMap[homeClassId] || [];
  const picked = homeMatches.find(m => absDates.indexOf(m.date) >= 0) || homeMatches[0];
  return {
    lessonCode: lessonCode,
    lessonTitle: formatMakeupLessonDisplay_(lessonCode, lessonTitle || picked.lessonTitle || lessonCode).title,
    homeDate: picked.date,
    isFuture: picked.date > todayKey
  };
}

function onStudentMakeupModeToggle(checked) {
  stuMakeupCheckInActive = Boolean(checked);
  renderStudentMakeupCheckInPanel_();
  const selClassEl = document.getElementById('sel-student-class');
  syncStudentCheckInButtonState(selClassEl ? selClassEl.value : '', false);
}

function onStudentMakeupHostChange(hostClassId) {
  stuMakeupHostClassId = String(hostClassId || '').trim();
  renderStudentMakeupCheckInPanel_();
  const selClassEl = document.getElementById('sel-student-class');
  syncStudentCheckInButtonState(selClassEl ? selClassEl.value : '', false);
}

function onStudentMakeupTargetDateChange(dayKey) {
  stuMakeupTargetDate = String(dayKey || '').trim();
}

function renderStudentMakeupCheckInPanel_(forceShowTargetDate = false) {
  const banner = document.getElementById('stu-makeup-checkin-banner');
  const chk = document.getElementById('chk-stu-makeup-mode');
  const lbl = document.getElementById('lbl-stu-makeup-mode');
  const fields = document.getElementById('stu-makeup-checkin-fields');
  const hostWrap = document.getElementById('stu-makeup-host-wrap');
  const selHost = document.getElementById('sel-makeup-host-class');
  const creditHint = document.getElementById('stu-makeup-credit-hint');
  const targetWrap = document.getElementById('stu-makeup-target-date-wrap');
  const lblTarget = document.getElementById('lbl-makeup-target-date');
  const selTarget = document.getElementById('sel-makeup-target-date');
  if (!banner) return;

  const openSiblings = getOpenSiblingMakeupClasses_();
  if (openSiblings.length === 0) {
    stuMakeupCheckInActive = false;
    stuMakeupHostClassId = '';
    if (chk) chk.checked = false;
    banner.classList.add('hidden');
    return;
  }

  const ctx = getActiveStudentMakeupContext_();
  const homeClassId = (ctx.selectedClassId && ctx.enrolledClassIds.indexOf(ctx.selectedClassId) >= 0)
    ? ctx.selectedClassId
    : (ctx.enrolledClassIds[0] || '');
  const ownOpenNow = Boolean(ctx.profile && Array.isArray(ctx.profile.enrolledClasses) &&
    ctx.profile.enrolledClasses.some(c => c && c.classId === homeClassId && c.sessionOpenNow));

  if (!stuMakeupHostClassId || !openSiblings.some(c => c.classId === stuMakeupHostClassId)) {
    const existingRecHost = stuTodayMakeupReceipts.find(r => openSiblings.some(c => c.classId === r.hostClassId));
    stuMakeupHostClassId = existingRecHost ? existingRecHost.hostClassId : openSiblings[0].classId;
  }
  // If student already checked into Host P1 today and Host P2 just opened, keep make-up toggle enabled seamlessly
  if (!ownOpenNow && findLocalTodayMakeupReceipt_(stuMakeupHostClassId)) {
    const hostObjAuto = openSiblings.find(c => c.classId === stuMakeupHostClassId);
    if (hostObjAuto && Number(hostObjAuto.activeRound || 1) === 2) {
      stuMakeupCheckInActive = true;
    }
  }

  const activeHost = openSiblings.find(c => c.classId === stuMakeupHostClassId) || openSiblings[0];
  banner.classList.remove('hidden');
  if (chk) chk.checked = stuMakeupCheckInActive;
  if (lbl) {
    lbl.textContent = openSiblings.length === 1
      ? t('stu_makeup_mode_toggle', { hostClassId: activeHost.classId })
      : t('stu_makeup_mode_toggle_multi');
  }
  if (fields) fields.classList.toggle('hidden', !stuMakeupCheckInActive);
  if (!stuMakeupCheckInActive) return;

  if (hostWrap && selHost) {
    hostWrap.classList.toggle('hidden', openSiblings.length <= 1);
    selHost.innerHTML = openSiblings.map(c => {
      const rTag = Number(c.activeRound || 1) === 2 ? ' (P2)' : '';
      return `<option value="${escapeHtml(c.classId)}" ${c.classId === activeHost.classId ? 'selected' : ''}>${escapeHtml(c.classId + rTag)}</option>`;
    }).join('');
    selHost.value = activeHost.classId;
  }

  const preview = resolveClientMakeupCreditPreview_(homeClassId, activeHost);
  if (preview && preview.homeDate && !forceShowTargetDate) {
    if (creditHint) {
      const key = preview.isFuture ? 'stu_makeup_credit_future' : 'stu_makeup_credit_auto';
      creditHint.textContent = t(key, {
        lesson: preview.lessonTitle,
        homeClassId: homeClassId,
        homeDate: formatDisplayDateFromKey(preview.homeDate)
      });
      creditHint.classList.remove('hidden');
    }
    if (targetWrap) targetWrap.classList.add('hidden');
  } else {
    if (creditHint) creditHint.classList.add('hidden');
    if (targetWrap && selTarget) {
      const data = getEffectiveMakeupScheduleData_();
      const absMap = collectStudentAbsentDatesMap_(data, ctx);
      const absDates = Array.from(new Set((absMap[homeClassId] || []).concat(stuMakeupFallbackDates || []))).sort().reverse();
      const todayKey = getTodayDateKey();
      const futureSchedDates = (data && Array.isArray(data.items))
        ? data.items.filter(it => it && it.classId === homeClassId && it.date >= todayKey && it.status !== 'OFF').map(it => it.date)
        : [];
      const allCandidateDates = Array.from(new Set(absDates.concat(futureSchedDates)));
      if (lblTarget) lblTarget.textContent = t('stu_makeup_target_date_label', { homeClassId });
      selTarget.innerHTML = [`<option value="">${escapeHtml(t('stu_makeup_target_date_empty'))}</option>`]
        .concat(allCandidateDates.map(dk => {
          const schedIt = findCachedMakeupItemByClassDate_(homeClassId, dk);
          const extra = schedIt && (schedIt.lessonTitle || schedIt.lessonCode)
            ? (' · ' + formatMakeupLessonDisplay_(schedIt.lessonCode, schedIt.lessonTitle).title)
            : '';
          return `<option value="${escapeHtml(dk)}" ${dk === stuMakeupTargetDate ? 'selected' : ''}>${escapeHtml(formatDisplayDateFromKey(dk) + extra)}</option>`;
        })).join('');
      if (allCandidateDates.indexOf(stuMakeupTargetDate) === -1) stuMakeupTargetDate = '';
      selTarget.value = stuMakeupTargetDate;
      targetWrap.classList.remove('hidden');
    }
  }
}
