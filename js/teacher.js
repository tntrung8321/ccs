/**
 * ============================================================================
 * LECTURER CONTROLLER (js/teacher.js — v3.16.4)
 *  - Sheet-Based Rotating 6-Digit Session Code & Master Key Authentication
 *  - Zero-Flicker Session & Class Restoration on Browser Refresh (F5)
 *  - Real-Time Class Auto-Selection (Google Calendar + Period Slots 123/456/789/10-12/13-15)
 *  - Instant 0.01s Optimistic UI for Manual Attendance Marks (P / L / E / -) & Past-Session Excuse Approval
 *  - Shuffle-Bag Random Student Caller (Projector ID Privacy) & Instant Classroom Group Maker
 *  - Centered Floating Confirmation Popup with 0ms Anti-Double-Click Lock
 *  - Live Roster Quick Filters (All / Present / Absent / Suspect) & Projector Privacy Mode
 * ============================================================================
 */

let teacherState = null;
let teacherPollTimer = null;
let teacherCountdownTimer = null;
let isPollingTeacher = false;
let teacherControlInFlightCount = 0;
let showRosterNames = true;
let activeRosterFilter = 'ALL'; // 'ALL' | 'PRESENT' | 'ABSENT' | 'SUSPECT'
let teacherHasManuallySelectedClass = false;
let selectedTeacherClassId = '';
let pendingManualMarks = {}; // Optimistic UI locks keyed by studentId so rapid clicks never wait or flicker
let manualMarkSeqByStudent = {}; // Monotonic request sequence per studentId to discard stale out-of-order responses
let lastPulsedManualMark = null; // { studentId, status, dayKey, expiresAt } for P/L/E/- button pulse across re-renders
let currentDraftGroups = [];
let currentDraftGroupSize = 4;
let currentAppliedGroupSize = 4;
let activeRosterRoundView = 'FINAL'; // 'P1' | 'P2' | 'FINAL'
let expandedP2DetailStudentIds = {}; // studentId -> boolean
let teacherClockOffsetMs = 0; // serverNowMs - Date.now() (RTT/2 compensated)
let teacherLastClockSyncAtMs = 0;
let teacherClockSyncTimer = null;
let teacherPin10sTicker = null;
let teacherPin10sClockSyncedForSesId = '';
let teacherCountdownExpiryRefreshTimer = null;
let teacherModeEpoch = 0;

function updateTeacherClockOffsetFromServer(serverNowMs, rttMs = 0) {
  const srv = Number(serverNowMs || 0);
  if (!srv || isNaN(srv) || srv <= 0) return;
  const halfRtt = Math.round(Math.max(0, Number(rttMs || 0)) / 2);
  teacherClockOffsetMs = (srv + halfRtt) - Date.now();
  teacherLastClockSyncAtMs = Date.now();
}

function getTeacherSyncedNowMs() {
  return Date.now() + Number(teacherClockOffsetMs || 0);
}

async function syncTeacherServerClockOffset() {
  if (typeof currentMode !== 'undefined' && currentMode !== 'TEACHER') return;
  const epoch = teacherModeEpoch;
  const auth = getTeacherAuth();
  const apiUrl = auth && auth.apiUrl ? auth.apiUrl : DEFAULT_LECTURER_API;
  const t0 = Date.now();
  try {
    const res = await callBackend(apiUrl, { action: 'PING', clockOnly: true }, 1);
    if (epoch !== teacherModeEpoch || (typeof currentMode !== 'undefined' && currentMode !== 'TEACHER')) return;
    const t1 = Date.now();
    const srvMs = res ? Number(res.serverNowMs || res.serverTimeMs || (res.serverTime ? new Date(res.serverTime).getTime() : 0)) : 0;
    if (res && res.ok && srvMs > 0) {
      updateTeacherClockOffsetFromServer(srvMs, t1 - t0);
      updateProjectorPin10sUI();
    }
  } catch (e) {}
}

function exitPinSpotlightMode() {
  const box = document.getElementById('tea-p2-pin-projector-box');
  if (!box || !box.classList.contains('pin-spotlight-active')) return;
  box.classList.remove('pin-spotlight-active');
  if (document.fullscreenElement && document.exitFullscreen) {
    document.exitFullscreen().catch(() => {});
  }
}

function togglePinSpotlightMode(e, forceState) {
  if (e && e.target && e.target.closest && e.target.closest('button')) return;
  const box = document.getElementById('tea-p2-pin-projector-box');
  if (!box || box.classList.contains('hidden')) return;
  const nextState = typeof forceState === 'boolean'
    ? forceState
    : !box.classList.contains('pin-spotlight-active');
  box.classList.toggle('pin-spotlight-active', nextState);
  const hintEl = document.getElementById('tea-pin-spotlight-hint');
  if (hintEl) {
    hintEl.textContent = t(nextState ? 'tea_pin_spot_hint_active' : 'tea_pin_spot_hint');
  }
  if (nextState) {
    if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
      document.documentElement.requestFullscreen().catch(() => {});
    }
  } else if (document.fullscreenElement && document.exitFullscreen) {
    document.exitFullscreen().catch(() => {});
  }
}

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (e.defaultPrevented) return;
    if (typeof getTopmostOpenModal_ === 'function' && getTopmostOpenModal_()) return;
    const box = document.getElementById('tea-p2-pin-projector-box');
    if (box && box.classList.contains('pin-spotlight-active')) {
      exitPinSpotlightMode();
    }
  }
});

document.addEventListener('fullscreenchange', () => {
  if (!document.fullscreenElement) exitPinSpotlightMode();
});

function newTeacherRequestId() {
  try {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  } catch (e) {}
  return 'rq-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

function stopAllTeacherTimers() {
  teacherModeEpoch++;
  if (typeof stopTeacherPolling === 'function') stopTeacherPolling();
  if (teacherCountdownTimer) {
    clearInterval(teacherCountdownTimer);
    teacherCountdownTimer = null;
  }
  if (teacherCountdownExpiryRefreshTimer) {
    clearTimeout(teacherCountdownExpiryRefreshTimer);
    teacherCountdownExpiryRefreshTimer = null;
  }
  stopTeacherPin10sProjectorLoop();
  teacherPin10sClockSyncedForSesId = '';
  teaManualMakeupLookupState = null;
  pendingManualMarks = {};
  expandedP2DetailStudentIds = {};
  if (centerModalState) closeCenterModal(true);
}

function stopTeacherPin10sProjectorLoop() {
  exitPinSpotlightMode();
  if (teacherPin10sTicker) {
    clearInterval(teacherPin10sTicker);
    teacherPin10sTicker = null;
  }
  if (teacherClockSyncTimer) {
    clearInterval(teacherClockSyncTimer);
    teacherClockSyncTimer = null;
  }
}

function updateProjectorPin10sUI() {
  const box = document.getElementById('tea-p2-pin-projector-box');
  if (!box) return;
  const ses = teacherState && teacherState.activeSession;
  const isPin10sOpen = Boolean(
    ses &&
    ses.isOpen &&
    Number(ses.round || 1) === 2 &&
    String(ses.qrMode || '').toUpperCase() === 'PIN_10S'
  );
  if (!isPin10sOpen) {
    exitPinSpotlightMode();
    box.classList.add('hidden');
    stopTeacherPin10sProjectorLoop();
    return;
  }

  box.classList.remove('hidden');
  const mainTimerEl = document.getElementById('tea-countdown');
  const spotTimerEl = document.getElementById('tea-pin-spot-timer');
  if (mainTimerEl && spotTimerEl) {
    spotTimerEl.textContent = mainTimerEl.textContent;
  }
  const mainCountEl = document.getElementById('tea-live-count');
  const spotCountEl = document.getElementById('tea-pin-spot-count');
  if (mainCountEl && spotCountEl) {
    spotCountEl.textContent = mainCountEl.textContent;
  }
  const seed = String((ses && ses.pinSeed) || '');
  const PROJECTOR_PIN_LEAD_MS = 600;
  const syncedNowMs = getTeacherSyncedNowMs() + PROJECTOR_PIN_LEAD_MS;
  const bucket10s = Math.floor(syncedNowMs / 10000);
  const pin4 = !seed
    ? '----'
    : (typeof computePin4FromSeed === 'function'
      ? computePin4FromSeed(seed, bucket10s)
      : '0000');

  for (let i = 0; i < 4; i++) {
    const dEl = document.getElementById('tea-pin10s-d' + i);
    if (dEl) dEl.textContent = pin4.charAt(i) || (seed ? '0' : '-');
  }

  const elapsedInBucketMs = ((syncedNowMs % 10000) + 10000) % 10000;
  const remMs = 10000 - elapsedInBucketMs;
  const pct = Math.max(0, Math.min(100, (remMs / 10000) * 100));
  const barFill = document.getElementById('tea-pin10s-bar-fill');
  if (barFill) {
    barFill.style.width = pct.toFixed(1) + '%';
  }
  const subEl = document.getElementById('tea-pin10s-sub');
  if (subEl) {
    const remSec = Math.ceil(remMs / 1000);
    subEl.textContent = t('tea_pin_next_in', { sec: remSec });
  }
}

function syncProjectorPin10sLifecycle(ses) {
  if (typeof currentMode !== 'undefined' && currentMode !== 'TEACHER') {
    stopTeacherPin10sProjectorLoop();
    return;
  }
  const isPin10sOpen = Boolean(
    ses &&
    ses.isOpen &&
    Number(ses.round || 1) === 2 &&
    String(ses.qrMode || '').toUpperCase() === 'PIN_10S'
  );
  const box = document.getElementById('tea-p2-pin-projector-box');
  if (!isPin10sOpen) {
    if (box) box.classList.add('hidden');
    stopTeacherPin10sProjectorLoop();
    teacherPin10sClockSyncedForSesId = '';
    return;
  }

  if (teacherPin10sClockSyncedForSesId !== String(ses.sessionId || '')) {
    teacherPin10sClockSyncedForSesId = String(ses.sessionId || '');
    syncTeacherServerClockOffset();
  }
  updateProjectorPin10sUI();
  if (!teacherPin10sTicker) {
    teacherPin10sTicker = setInterval(updateProjectorPin10sUI, 100);
  }
  if (!teacherClockSyncTimer) {
    teacherClockSyncTimer = setInterval(syncTeacherServerClockOffset, 25000);
  }
}

let lastTeacherWakeSyncMs = 0;

function handleExpiredTeacherAuthIfDashboardVisible_() {
  const dash = document.getElementById('box-teacher-dashboard');
  if (dash && !dash.classList.contains('hidden')) {
    logoutTeacher();
    showStatus(t('tea_login_expired'), 'warn');
    return true;
  }
  return false;
}

function formatTeacherApiError_(res, fallbackKey = 'ERR_NETWORK') {
  if (typeof translateApiError === 'function') return translateApiError(res);
  if (res && (res.code || res.message)) {
    return formatServerMessage(res.code || fallbackKey, res.params || {}, res.message || '');
  }
  return t(fallbackKey);
}

function getActiveTeacherClassSelection_() {
  const selEl = document.getElementById('sel-tea-class');
  if (selEl) {
    if (selEl.value) return String(selEl.value);
    if (selEl.options && selEl.options.length > 0) return String(selEl.value || '');
  }
  return String(selectedTeacherClassId || '');
}

function onTeacherWakeEvent_() {
  if (!document.hidden && currentMode === 'TEACHER') {
    if (!getTeacherAuth()) {
      handleExpiredTeacherAuthIfDashboardVisible_();
      return;
    }
    const now = Date.now();
    if (now - lastTeacherWakeSyncMs > 800) {
      lastTeacherWakeSyncMs = now;
      refreshTeacherState(true);
    }
  }
}
document.addEventListener('visibilitychange', onTeacherWakeEvent_);
window.addEventListener('pageshow', onTeacherWakeEvent_);
window.addEventListener('focus', onTeacherWakeEvent_);

function toggleTeacherApiBox() {
  document.getElementById('box-tea-api-advanced').classList.toggle('hidden');
}

function resetToDefaultLecturerApi() {
  document.getElementById('inp-tea-api').value = DEFAULT_LECTURER_API;
  safeRemoveLocal('cc_teacher_auth');
  safeRemoveSession('cc_teacher_auth');
  safeRemoveSession('cc_tea_state_cache');
  showStatus(t('tea_reset_url_ok'), 'success');
}

async function restoreTeacherSessionOnLoad(auth) {
  if (!auth || (typeof currentMode !== 'undefined' && currentMode !== 'TEACHER')) return;
  const epoch = ++teacherModeEpoch;
  const apiInput = document.getElementById('inp-tea-api');
  const tokenInput = document.getElementById('inp-tea-token');
  if (apiInput) apiInput.value = normalizeApiUrl(auth.apiUrl);

  document.getElementById('card-teacher-login').classList.add('hidden');
  document.getElementById('box-teacher-dashboard').classList.remove('hidden');
  hideStatus();

  safeRemoveLocal('cc_tea_selected_class');
  if (!teacherHasManuallySelectedClass || !selectedTeacherClassId) {
    safeRemoveSession('cc_tea_selected_class');
    selectedTeacherClassId = '';
    teacherHasManuallySelectedClass = false;
  }

  const cachedRaw = safeGetSession('cc_tea_state_cache', null);
  if (cachedRaw) {
    try {
      const cachedState = JSON.parse(cachedRaw);
      if (cachedState && cachedState.ok) {
        await applyTeacherState(cachedState, true);
      }
    } catch (e) {}
  }

  if (epoch !== teacherModeEpoch || (typeof currentMode !== 'undefined' && currentMode !== 'TEACHER')) return;
  startTeacherPolling();
  await refreshTeacherState(true);
}

async function loginTeacher() {
  const loginBtn = document.getElementById('btn-tea-login');
  if (loginBtn && loginBtn.disabled) return;
  const apiUrl = normalizeApiUrl(document.getElementById('inp-tea-api').value);
  const token = document.getElementById('inp-tea-token').value.trim();
  const persistence = /^\d{6}$/.test(token) ? 'SESSION' : 'LOCAL';

  document.getElementById('inp-tea-api').value = apiUrl;

  if (!apiUrl || !token) {
    showStatus(t('tea_login_missing_token'), 'err', 'tea-login-inline-status');
    return;
  }

  if (loginBtn) loginBtn.disabled = true;
  showStatus(t('tea_login_verifying'), 'warn', 'tea-login-inline-status');
  let res = null;
  try {
    res = await callBackend(apiUrl, {
      action: 'TEACHER_AUTH',
      teacherToken: token,
      credential: getOrCreateDeviceCredential(),
      deviceFp: getHardwareFingerprint()
    });
  } finally {
    if (loginBtn) loginBtn.disabled = false;
  }

  if (!res || !res.ok) {
    showStatus(
      formatServerMessage(res ? res.code : 'ERR_UNAUTHORIZED', res && res.params, res && res.message),
      'err',
      'tea-login-inline-status'
    );
    return;
  }

  saveTeacherAuth(apiUrl, token, persistence);
  document.getElementById('inp-tea-token').value = '';
  teacherHasManuallySelectedClass = false;
  selectedTeacherClassId = '';
  safeSetSession('cc_tea_selected_class', '');
  safeSetLocal('cc_tea_selected_class', '');

  if (typeof pulseButtonConfirm === 'function') {
    await pulseButtonConfirm('btn-tea-login', t('tea_login_verified_btn'), 'success', 420);
  }
  if (typeof currentMode !== 'undefined' && currentMode !== 'TEACHER') return;

  document.getElementById('card-teacher-login').classList.add('hidden');
  document.getElementById('box-teacher-dashboard').classList.remove('hidden');
  hideStatus();
  await applyTeacherState(res);
  if (typeof currentMode !== 'undefined' && currentMode !== 'TEACHER') return;
  startTeacherPolling();
}

function logoutTeacher() {
  const prevAuth = getTeacherAuth();
  teacherState = null;
  pendingManualMarks = {};
  safeRemoveLocal('cc_teacher_auth');
  safeRemoveSession('cc_teacher_auth');
  safeRemoveSession('cc_tea_state_cache');
  safeRemoveSession('cc_tea_selected_class');
  safeRemoveLocal('cc_tea_selected_class');
  safeRemoveLocal('cc_tea_last_preview_mark');
  safeSetLocal('cc_active_mode', 'STUDENT');
  if (prevAuth && prevAuth.apiUrl && /^\d{6}$/.test(String(prevAuth.token || '').trim())) {
    callBackend(prevAuth.apiUrl, { action: 'TEACHER_LOGOUT', teacherToken: prevAuth.token }, 0).catch(() => {});
  }
  document.getElementById('inp-tea-token').value = '';
  teacherHasManuallySelectedClass = false;
  selectedTeacherClassId = '';
  cancelOpenSessionConfirm();
  stopAllTeacherTimers();
  document.getElementById('box-teacher-dashboard').classList.add('hidden');
  document.getElementById('card-teacher-login').classList.remove('hidden');
}

async function refreshTeacherState(force = false) {
  const auth = getTeacherAuth();
  if (!auth) {
    handleExpiredTeacherAuthIfDashboardVisible_();
    return;
  }
  if (typeof currentMode !== 'undefined' && currentMode !== 'TEACHER') return;
  if (document.hidden) return;
  if ((isPollingTeacher || teacherControlInFlightCount > 0) && !force) return;

  const epoch = teacherModeEpoch;
  const reqClassId = getActiveTeacherClassSelection_();

  try {
    isPollingTeacher = true;
    const res = await callBackend(auth.apiUrl, {
      action: 'TEACHER_GET_STATE',
      teacherToken: auth.token,
      classId: reqClassId
    }, 1);

    if (epoch !== teacherModeEpoch || (typeof currentMode !== 'undefined' && currentMode !== 'TEACHER')) return;
    if (teacherControlInFlightCount > 0 && !force) return;
    if (getActiveTeacherClassSelection_() !== reqClassId) return;

    if (res && res.ok) {
      await applyTeacherState(res);
    } else if (res && res.code === 'ERR_UNAUTHORIZED') {
      logoutTeacher();
      showStatus(t('tea_login_expired'), 'warn');
    } else if (res && res.code === 'ERR_AUTH_LOCKED') {
      showStatus(formatTeacherApiError_(res), 'err');
    }
  } finally {
    isPollingTeacher = false;
  }
}

function extractSessionDayKey(ses) {
  if (!ses) return '';
  const pad2 = n => String(n).padStart(2, '0');
  if (ses.openedAtMs && Number(ses.openedAtMs) > 0) {
    const d = new Date(Number(ses.openedAtMs));
    if (!isNaN(d.getTime())) {
      return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
    }
  }
  if (ses.sessionId) {
    const mSes = String(ses.sessionId).match(/_(\d{4})(\d{2})(\d{2})_/);
    if (mSes) return `${mSes[1]}-${mSes[2]}-${mSes[3]}`;
  }
  return '';
}

function splitVietnameseNameParts(fullName) {
  const clean = String(fullName || '').trim().replace(/\s+/g, ' ');
  if (!clean) return { givenName: '', familyMiddle: '' };
  const parts = clean.split(' ');
  const givenName = parts[parts.length - 1] || '';
  const familyMiddle = parts.slice(0, -1).join(' ');
  return { givenName, familyMiddle };
}

function compareStudentsVietnameseAZ(a, b) {
  const na = splitVietnameseNameParts(a && a.fullName);
  const nb = splitVietnameseNameParts(b && b.fullName);
  const cmpGiven = na.givenName.localeCompare(nb.givenName, 'vi', { sensitivity: 'base' });
  if (cmpGiven !== 0) return cmpGiven;
  const cmpAccent = na.givenName.localeCompare(nb.givenName, 'vi');
  if (cmpAccent !== 0) return cmpAccent;
  const cmpFam = na.familyMiddle.localeCompare(nb.familyMiddle, 'vi', { sensitivity: 'base' });
  if (cmpFam !== 0) return cmpFam;
  return String((a && a.studentId) || '').localeCompare(String((b && b.studentId) || ''), 'vi');
}

async function applyTeacherState(state, isFromCache = false, legacyIsFromCache = undefined) {
  if (typeof legacyIsFromCache === 'boolean') isFromCache = legacyIsFromCache;
  if (!state) return;
  if (typeof currentMode !== 'undefined' && currentMode !== 'TEACHER') return;
  const epoch = teacherModeEpoch;
  if (!isFromCache && (state.serverNowMs || state.serverTimeMs)) {
    if (!teacherLastClockSyncAtMs) {
      updateTeacherClockOffsetFromServer(state.serverNowMs || state.serverTimeMs, 500);
      syncTeacherServerClockOffset();
    }
  }
  ingestServerScheduleData(state);

  // Filter out removed test sample class ENG101_G1 while keeping 100% of real classes
  const isStaleCache = isFromCache && state.serverTimeMs && (Date.now() - Number(state.serverTimeMs) > 15 * 60 * 1000);
  const cleanClasses = (state.classes || []).filter(
    c => c && c.classId && !REMOVED_SAMPLE_CLASSES.includes(String(c.classId).trim().toUpperCase())
  ).map(c => isStaleCache ? Object.assign({}, c, { sessionOpenNow: false }) : c);
  state.classes = cleanClasses;

  // Reset live dashboard UI if the returned session is a closed session from a previous day (e.g. Monday's session viewed on Friday)
  if (state.activeSession && !state.activeSession.isOpen) {
    const sesDayKey = extractSessionDayKey(state.activeSession);
    const todayKey = getTodayDateKey();
    if (sesDayKey && sesDayKey !== todayKey) {
      state.activeSession = null;
      state.round2OpenedToday = false;
      if (Array.isArray(state.roster)) {
        state.roster.forEach(st => {
          if (!st) return;
          st.status = '-';
          st.p1Status = '-';
          st.p2Status = '';
          st.finalStatus = '-';
          st.time = '';
          st.p1Time = '';
          st.p2Time = '';
          st.distance = '';
          st.p1Distance = '';
          st.p2Distance = '';
          st.accuracy = '';
          st.source = '';
          st.p1Source = '';
          st.p2Source = '';
        });
      }
    }
  }

  if (Array.isArray(state.roster)) {
    state.roster.sort(compareStudentsVietnameseAZ);
    overlayPendingManualMarksOnRoster(state.roster);
  }
  if (state.activeSession && (state.activeSession.round2OpenedToday || Number(state.activeSession.round) === 2)) {
    state.round2OpenedToday = true;
  }
  teacherState = state;
  safeSetSession('cc_tea_state_cache', JSON.stringify(state));

  // Resolve real-time class from Google Calendar / Period Slots (123, 456, 789, 10-12, 13-15) / Open Session
  const scheduleMatch = resolveActiveClassBySchedule(cleanClasses, new Date());
  const openSesClass = cleanClasses.find(c => c.sessionOpenNow);
  const todaySesClassId = (state.activeSession && state.activeSession.sessionId && state.selectedClassId) ? state.selectedClassId : '';
  const autoClassId = scheduleMatch.matchedClassId || (openSesClass ? openSesClass.classId : todaySesClassId);

  if (!teacherHasManuallySelectedClass) {
    // Auto-select the class matching the current period/calendar or active open session, or "" if outside teaching hours
    selectedTeacherClassId = autoClassId;
    if (selectedTeacherClassId && selectedTeacherClassId !== state.selectedClassId && !isFromCache) {
      const auth = getTeacherAuth();
      if (auth) {
        const reqAutoClassId = selectedTeacherClassId;
        const prevDomClassId = getActiveTeacherClassSelection_();
        const switchedRes = await callBackend(auth.apiUrl, {
          action: 'TEACHER_GET_STATE',
          teacherToken: auth.token,
          classId: reqAutoClassId
        }, 1);
        if (epoch !== teacherModeEpoch || (typeof currentMode !== 'undefined' && currentMode !== 'TEACHER')) return;
        const curDomClassId = getActiveTeacherClassSelection_();
        if (
          teacherHasManuallySelectedClass ||
          selectedTeacherClassId !== reqAutoClassId ||
          (curDomClassId !== prevDomClassId && curDomClassId !== reqAutoClassId)
        ) {
          return;
        }
        if (switchedRes && switchedRes.ok) {
          await applyTeacherState(switchedRes);
          return;
        }
      }
    }
  }
  if (epoch !== teacherModeEpoch || (typeof currentMode !== 'undefined' && currentMode !== 'TEACHER')) return;

  const sel = document.getElementById('sel-tea-class');
  const unselectedLabel = t('tea_unselected_class_opt');

  const optionsHtml = [
    `<option value="" ${selectedTeacherClassId === '' ? 'selected' : ''}>${escapeHtml(unselectedLabel)}</option>`
  ].concat(
    cleanClasses.map(c => {
      const isSelected = c.classId === selectedTeacherClassId;
      const openTag = c.sessionOpenNow ? t('tea_opt_open_tag') : '';
      return `<option value="${escapeHtml(c.classId)}" ${isSelected ? 'selected' : ''}>${escapeHtml(formatClassOptionLabel(c) + openTag)}</option>`;
    })
  );
  sel.innerHTML = optionsHtml.join('');
  sel.value = selectedTeacherClassId;
  sel.classList.toggle('unselected-warning', !selectedTeacherClassId);

  const activeCfg = cleanClasses.find(c => c.classId === selectedTeacherClassId) || null;
  const ses = activeCfg ? state.activeSession : null;

  // Update Real-Time Schedule & Class Overview Banner
  updateTeacherClassOverviewUI(activeCfg, ses, scheduleMatch);
  renderTeacherRulesPanel(activeCfg);

  if (activeCfg) {
    document.getElementById('btn-reg-gate-toggle').textContent = t('tea_reg_gate_status', {
      state: t(activeCfg.regOpen ? 'tea_reg_state_open' : 'tea_reg_state_locked')
    });
  } else {
    document.getElementById('btn-reg-gate-toggle').textContent = t('tea_reg_gate_status', { state: '--' });
  }

  updateTeacherRoundSegmentedControlUI();
  updateTeacherLiveCountersFromRoster();
  const roster = activeCfg ? (state.roster || []) : [];

  const linkedProfile = typeof getPrimaryStudentProfile === 'function' ? getPrimaryStudentProfile() : null;
  const linkedStuId = linkedProfile && linkedProfile.studentId ? String(linkedProfile.studentId).trim() : '';
  if (linkedStuId && selectedTeacherClassId && ses && typeof recordLocalStudentSessionMark === 'function') {
    const sesKey = ses.sessionId || getTodayDateKey();
    const r = roster.find(item => item && String(item.studentId).trim() === linkedStuId);
    if (r) {
      if (r.status === 'P' || r.status === 'L' || r.status === 'E') {
        recordLocalStudentSessionMark(r.studentId, selectedTeacherClassId, sesKey, r.status, r.time || '');
      } else if (r.status === '-' && (!ses.isOpen || r.source === 'TEACHER_MANUAL')) {
        recordLocalStudentSessionMark(r.studentId, selectedTeacherClassId, sesKey, 'A', r.time || '');
      }
    }
  }

  setupTeacherCountdown(ses, Boolean(activeCfg));
  syncRosterVisibilityButtonUI();
  renderTeacherRoster();
  renderTeacherMakeupGuests();
  renderAnchorAlert();
  updateCenterBtnPlacement();
  renderTeacherCourseProgressStrip(activeCfg, ses);
  if (document.getElementById('hist-modal-rows')) {
    refreshHistoryModalDateOptionsIfNeeded();
    renderHistoryCalendarWidget();
    renderHistoryModalList();
  }
}

function updateTeacherClassOverviewUI(activeCfg, ses, scheduleMatch) {
  const hintBar = document.getElementById('tea-schedule-hint');

  if (hintBar) {
    if (scheduleMatch && !scheduleMatch.isOffHours && scheduleMatch.matchedClassId) {
      hintBar.className = 'schedule-hint-bar matched';
      hintBar.textContent = t('tea_hint_scheduled', { label: scheduleMatch.label });
    } else if (!activeCfg) {
      hintBar.className = 'schedule-hint-bar off-hours';
      hintBar.textContent = t('tea_hint_off_hours');
    } else {
      hintBar.className = 'schedule-hint-bar';
      hintBar.textContent = t('tea_hint_selected', { classId: activeCfg.classId });
    }
  }
}

function promptOpenSessionConfirm() {
  const activeSes = teacherState && teacherState.activeSession;
  if (
    activeSes &&
    activeSes.isOpen &&
    Number(activeSes.round || 1) === 2 &&
    String(activeSes.qrMode || '').toUpperCase() !== 'PIN_10S'
  ) {
    switchRound2QrMode('PIN_10S');
    return;
  }

  const triggerBtn = document.getElementById('btn-tea-open-trigger');
  if (triggerBtn && triggerBtn.disabled) return;

  const targetClassId = getActiveTeacherClassSelection_();
  if (!targetClassId) {
    showStatus(t('tea_open_select_class_first'), 'warn');
    document.getElementById('sel-tea-class').focus();
    return;
  }

  const activeCfg = (teacherState && Array.isArray(teacherState.classes))
    ? teacherState.classes.find(c => c && c.classId === targetClassId)
    : null;
  const courseDates = typeof getClassCourseSessionDates === 'function'
    ? getClassCourseSessionDates(targetClassId, activeCfg ? activeCfg.scheduleInfo : null)
    : [];
  const todayKey = getTodayDateKey();
  const isTodayOnSheet = courseDates.length === 0 || courseDates.some(cd => cd.dayKey === todayKey);

  if (!isTodayOnSheet) {
    const todayShort = `${todayKey.slice(8, 10)}/${todayKey.slice(5, 7)}`;
    const safeCid = escapeHtml(targetClassId);
    const safeShort = escapeHtml(todayShort);
    const makeUpBodyHtml = `
      <div class="makeup-warn-lead">
        ${escapeHtml(t('tea_makeup_warn_text', { date: safeShort, classId: safeCid }))}
      </div>
      <label class="checkbox-row makeup-chk-box" for="chk-modal-makeup-session">
        <input type="checkbox" id="chk-modal-makeup-session" />
        <span>${escapeHtml(t('tea_makeup_chk_label', { classId: safeCid, date: safeShort }))}</span>
      </label>
    `;
    openConfirmModal(
      t('tea_makeup_confirm_title'),
      '',
      t('tea_makeup_confirm_btn'),
      async () => {
        if (triggerBtn) triggerBtn.disabled = true;
        try {
          await teacherStartSession(true, targetClassId);
        } finally {
          const curSes = teacherState ? teacherState.activeSession : null;
          syncSessionControlButtonsState(curSes, Boolean(getActiveTeacherClassSelection_() || targetClassId));
        }
      },
      {
        htmlBody: makeUpBodyHtml,
        confirmClass: 'btn btn-accent',
        initialConfirmDisabled: true,
        busyLabel: t('tea_open_busy'),
        onMount: (confirmBtnEl) => {
          const chk = document.getElementById('chk-modal-makeup-session');
          if (chk) {
            chk.onchange = () => {
              confirmBtnEl.disabled = !chk.checked;
            };
          }
        }
      }
    );
    return;
  }

  openConfirmModal(
    t('tea_open_confirm_title'),
    t('tea_open_confirm_body', { classId: targetClassId }),
    t('tea_open_confirm_btn'),
    async () => {
      if (triggerBtn) triggerBtn.disabled = true;
      try {
        await teacherStartSession(false, targetClassId);
      } finally {
        const curSes = teacherState ? teacherState.activeSession : null;
        syncSessionControlButtonsState(curSes, Boolean(getActiveTeacherClassSelection_() || targetClassId));
      }
    },
    {
      confirmClass: 'btn btn-accent',
      busyLabel: t('tea_open_busy')
    }
  );
}

function cancelOpenSessionConfirm() {
  if (typeof closeConfirmModal === 'function') {
    closeConfirmModal();
  }
}

async function onTeacherClassChange() {
  const sel = document.getElementById('sel-tea-class');
  selectedTeacherClassId = sel ? sel.value : '';
  teacherHasManuallySelectedClass = true;
  cancelOpenSessionConfirm();

  if (!selectedTeacherClassId) {
    if (teacherState) {
      await applyTeacherState(teacherState);
    }
    return;
  }
  await refreshTeacherState(true);
}

function syncSessionControlButtonsState(ses, hasSelectedClass = true) {
  const btnOpenTrigger = document.getElementById('btn-tea-open-trigger');
  const p2LaunchStrip = document.getElementById('tea-p2-launch-strip');
  const btnExtend = document.getElementById('btn-tea-extend');
  const btnCancelMistaken = document.getElementById('btn-tea-cancel-mistaken');
  const btnClose = document.getElementById('btn-tea-close');

  const hasTodaySession = Boolean(hasSelectedClass && ses && ses.sessionId);
  const isOpenNow = Boolean(hasTodaySession && ses.isOpen);
  const p2Opened = Boolean(teacherState && teacherState.round2OpenedToday);
  const isP1ClosedReadyForP2 = Boolean(
    hasTodaySession &&
    !isOpenNow &&
    !p2Opened &&
    Number(ses.round || 1) === 1
  );

  if (p2LaunchStrip && btnOpenTrigger) {
    if (typeof clearButtonPulseState === 'function') clearButtonPulseState(btnOpenTrigger);
    const isRound2Open = Boolean(isOpenNow && Number(ses.round || 1) === 2);
    const isPinProjectorActive = Boolean(isRound2Open && String(ses.qrMode || '').toUpperCase() === 'PIN_10S');
    if (isP1ClosedReadyForP2) {
      btnOpenTrigger.classList.add('hidden');
      p2LaunchStrip.classList.remove('hidden');
    } else if (isPinProjectorActive) {
      p2LaunchStrip.classList.add('hidden');
      btnOpenTrigger.classList.add('hidden');
    } else if (isRound2Open) {
      p2LaunchStrip.classList.add('hidden');
      btnOpenTrigger.classList.remove('hidden', 'btn-pulse-success', 'btn-pulse-warn', 'btn-pulse-danger');
      btnOpenTrigger.disabled = false;
      btnOpenTrigger.innerHTML = '<svg class="icon"><use href="#ic-check"></use></svg><span>' + escapeHtml(t('tea_r2_1tap_btn')) + '</span>';
    } else {
      p2LaunchStrip.classList.add('hidden');
      btnOpenTrigger.classList.remove('hidden');
      btnOpenTrigger.disabled = Boolean(isOpenNow || (hasTodaySession && p2Opened));
      if (hasTodaySession && !isOpenNow && p2Opened) {
        btnOpenTrigger.classList.remove('btn-pulse-success', 'btn-pulse-warn', 'btn-pulse-danger');
        btnOpenTrigger.innerHTML = '<svg class="icon"><use href="#ic-check"></use></svg><span>' + escapeHtml(t('tea_completed_r1_r2')) + '</span>';
      } else {
        btnOpenTrigger.innerHTML = '<svg class="icon"><use href="#ic-check"></use></svg><span data-i18n="tea_open_trigger_btn">' + escapeHtml(t('tea_open_trigger_btn')) + '</span>';
      }
    }
  }

  if (btnExtend) {
    btnExtend.disabled = !hasTodaySession || (!isOpenNow && p2Opened);
    btnExtend.textContent = isP1ClosedReadyForP2 ? t('tea_reopen_p1_short') : t('tea_extend_btn');
  }
  if (btnCancelMistaken) btnCancelMistaken.disabled = !hasTodaySession;
  if (btnClose) btnClose.disabled = !isOpenNow;

  syncProjectorPin10sLifecycle(hasSelectedClass ? ses : null);
}

function setupTeacherCountdown(ses, hasSelectedClass = true) {
  if (teacherCountdownTimer) {
    clearInterval(teacherCountdownTimer);
    teacherCountdownTimer = null;
  }
  if (teacherCountdownExpiryRefreshTimer) {
    clearTimeout(teacherCountdownExpiryRefreshTimer);
    teacherCountdownExpiryRefreshTimer = null;
  }
  if (typeof currentMode !== 'undefined' && currentMode !== 'TEACHER') return;
  const badge = document.getElementById('tea-session-badge');
  const timerEl = document.getElementById('tea-countdown');

  syncSessionControlButtonsState(ses, hasSelectedClass);

  if (!hasSelectedClass) {
    badge.className = 'badge-neutral';
    badge.textContent = t('tea_badge_no_class');
    timerEl.textContent = '--:--';
    return;
  }

  if (!ses) {
    badge.className = 'badge-neutral';
    badge.textContent = t('tea_badge_no_session');
    timerEl.textContent = '00:00';
    return;
  }

  const isRound2Ses = Number(ses.round || 1) === 2 || Boolean(teacherState && teacherState.round2OpenedToday);
  if (!ses.isOpen) {
    badge.className = 'badge-err';
    badge.textContent = t(isRound2Ses ? 'tea_badge_r2_closed' : 'tea_badge_r1_closed');
    timerEl.textContent = '00:00';
    return;
  }

  const updateTick = () => {
    const now = getTeacherSyncedNowMs();
    const isR2 = Number(ses.round || 1) === 2;
    if (now > ses.closesAtMs) {
      ses.isOpen = false;
      badge.className = 'badge-err';
      badge.textContent = t(isR2 ? 'tea_badge_r2_closed' : 'tea_badge_r1_closed');
      timerEl.textContent = '00:00';
      syncSessionControlButtonsState(ses, hasSelectedClass);
      if (teacherCountdownTimer) {
        clearInterval(teacherCountdownTimer);
        teacherCountdownTimer = null;
      }
      if (teacherCountdownExpiryRefreshTimer) {
        clearTimeout(teacherCountdownExpiryRefreshTimer);
      }
      teacherCountdownExpiryRefreshTimer = setTimeout(() => {
        teacherCountdownExpiryRefreshTimer = null;
        if (currentMode === 'TEACHER') {
          refreshTeacherState(true);
        }
      }, 1200);
      return;
    }
    if (isR2) {
      const remSec = Math.max(0, Math.floor((ses.closesAtMs - now) / 1000));
      badge.className = 'badge-ok';
      badge.textContent = t('tea_badge_r2_open');
      timerEl.textContent = formatMmSs(remSec);
    } else if (now <= ses.presentUntilMs) {
      const remSec = Math.max(0, Math.floor((ses.presentUntilMs - now) / 1000));
      badge.className = 'badge-ok';
      badge.textContent = t('tea_badge_p1_present');
      timerEl.textContent = formatMmSs(remSec);
    } else {
      const remSec = Math.max(0, Math.floor((ses.closesAtMs - now) / 1000));
      badge.className = 'badge-warn';
      badge.textContent = t('tea_badge_p1_late');
      timerEl.textContent = formatMmSs(remSec);
    }
  };
  updateTick();
  teacherCountdownTimer = setInterval(updateTick, 1000);
}

function toggleTeacherAdvGpsBox() {
  const box = document.getElementById('box-adv-gps-mode');
  if (box) box.classList.toggle('hidden');
}

function onAdvStudentGpsToggle() {
  const chk = document.getElementById('chk-use-student-avg3');
  const hint = document.getElementById('tea-gps-anchor-hint');
  if (!hint) return;
  hint.textContent = t((chk && chk.checked) ? 'tea_adv_gps_hint_on' : 'tea_adv_gps_hint_default');
}

function probeLecturerDeviceGpsFast() {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve(pos),
      () => navigator.geolocation.getCurrentPosition(
        (pos2) => resolve(pos2),
        () => resolve(null),
        { enableHighAccuracy: false, timeout: 2500, maximumAge: 60000 }
      ),
      { enableHighAccuracy: true, timeout: 3500, maximumAge: 15000 }
    );
  });
}

function parseCoordinateInput(text) {
  let raw = String(text || '').trim();
  if (!raw) return null;
  try { raw = decodeURIComponent(raw); } catch (e) {}
  const NUM = '(-?\\d{1,3}(?:\\.\\d+)?)';
  const patterns = [
    new RegExp('!3d(-?\\d+(?:\\.\\d+)?)!4d(-?\\d+(?:\\.\\d+)?)', 'i'),
    new RegExp('@' + NUM + ',\\s*' + NUM),
    new RegExp('[?&](?:q|ll|query|center)=\\s*' + NUM + '\\s*[,+ ]\\s*' + NUM, 'i'),
    new RegExp('^\\s*' + NUM + '\\s*[,;\\s]\\s*' + NUM + '\\s*$')
  ];
  for (let i = 0; i < patterns.length; i++) {
    const m = raw.match(patterns[i]);
    if (!m) continue;
    const lat = parseFloat(m[1]);
    const lng = parseFloat(m[2]);
    if (!isFinite(lat) || !isFinite(lng)) continue;
    if (Math.abs(lat) > 90 || Math.abs(lng) > 180) continue;
    if (lat === 0 && lng === 0) continue;
    return { lat: lat, lng: lng };
  }
  return null;
}

function haversineMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = (d) => d * Math.PI / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function formatMetersLabel(m) {
  const v = Number(m);
  if (!isFinite(v)) return '';
  return v < 1000 ? `${Math.round(v)} m` : `${(v / 1000).toFixed(1)} km`;
}

function getTeacherAnchorInfo() {
  if (!teacherState) return null;
  const ses = teacherState.activeSession;
  const ai = teacherState.anchorInfo || (ses && ses.anchorInfo) || null;
  return ai && typeof ai === 'object' ? ai : null;
}

function anchorPendingLine(code, confirmedCount, forceEn) {
  const n = Number(confirmedCount);
  const prog = confirmedCount !== null && confirmedCount !== undefined && confirmedCount !== '' && isFinite(n) ? ` (${n}/3)` : '';
  const useEn = typeof forceEn === 'boolean' ? forceEn : (typeof getUiLang_ === 'function' && getUiLang_() === 'en');
  if (code === 'NEW_PLACE_PENDING') {
    const msg = (typeof t === 'function' && typeof forceEn !== 'boolean')
      ? t('tea_anchor_new_place')
      : (typeof I18N === 'object' && I18N
          ? (useEn ? I18N.en.tea_anchor_new_place : I18N.vi.tea_anchor_new_place)
          : (useEn ? 'New location - waiting for 3 students to confirm' : 'Vị trí mới — chờ 3 sinh viên xác nhận'));
    return msg + prog;
  }
  if (code === 'DUAL_PENDING') {
    const msg = (typeof t === 'function' && typeof forceEn !== 'boolean')
      ? t('tea_anchor_dual_pending')
      : (typeof I18N === 'object' && I18N
          ? (useEn ? I18N.en.tea_anchor_dual_pending : I18N.vi.tea_anchor_dual_pending)
          : (useEn ? 'Locating the class - waiting for 3 students to check in' : 'Đang xác định vị trí lớp — chờ 3 sinh viên điểm danh'));
    return msg + prog;
  }
  return '';
}

function centerBtnPlacement(classCenter, classPlacesCount) {
  const places = Number(classPlacesCount);
  if (isFinite(places) && places >= 1) return 'adv';
  const lat = classCenter ? Number(classCenter.lat) : NaN;
  const lng = classCenter ? Number(classCenter.lng) : NaN;
  const has = isFinite(lat) && isFinite(lng) && !(lat === 0 && lng === 0);
  return has ? 'adv' : 'main';
}

function updateCenterBtnPlacement() {
  const btn = document.getElementById('btn-open-center-modal');
  if (!btn) return;
  const where = centerBtnPlacement(teacherState && teacherState.classCenter, teacherState && teacherState.classPlacesCount);
  const slot = document.getElementById(where === 'main' ? 'slot-center-btn-main' : 'slot-center-btn-adv');
  if (slot && btn.parentNode !== slot) slot.appendChild(btn);
}

function centerPinFarMeters(savedCenter, lat, lng) {
  if (!savedCenter) return null;
  const sl = Number(savedCenter.lat), sg = Number(savedCenter.lng);
  if (!isFinite(sl) || !isFinite(sg) || (sl === 0 && sg === 0)) return null;
  const d = haversineMeters(sl, sg, lat, lng);
  return d > 850 ? d : null;
}

function renderAnchorAlert() {
  const box = document.getElementById('tea-anchor-alert');
  if (!box) return;
  const ai = getTeacherAnchorInfo();
  const ses = teacherState && teacherState.activeSession;
  box.textContent = '';
  if (!ai || !ses || !selectedTeacherClassId) { box.classList.add('hidden'); return; }
  const w = ai.warning && ai.warning.code ? ai.warning : null;
  const lines = [];
  const actions = [];
  const rosterList = (teacherState && teacherState.roster) || [];
  const pendingLine = w ? anchorPendingLine(w.code, ai.confirmedCount) : '';
  if (pendingLine) {
    lines.push(pendingLine);
  } else if (w && w.code === 'TEACHER_GPS_SUSPECT') {
    const d = w.distM !== undefined && w.distM !== null ? formatMetersLabel(w.distM) : '';
    lines.push(t('tea_anchor_gps_suspect', { distPart: d ? ' (~' + d + ')' : '' }));
    actions.push({ label: t('tea_anchor_switch_fallback'), fn: () => switchToFallbackFromAlert() });
  } else if (w && w.code === 'ANCHOR_NO_CLUSTER') {
    lines.push(t('tea_anchor_no_cluster'));
    actions.push({ label: t('tea_set_center_btn'), fn: () => openCenterModalForSelectedClass() });
  }
  const prov = Number(ai.provisionalCount);
  if (isFinite(prov) && prov > 0) {
    lines.push(t('tea_anchor_provisional', { count: prov }));
  }
  let reverted = Number(ai.revertedCount);
  if (!isFinite(reverted)) {
    reverted = rosterList.filter(s => s && (s.code === 'ANCHOR_OUTLIER_REVERTED' ||
      (Array.isArray(s.suspectReasons) && s.suspectReasons.indexOf('ANCHOR_OUTLIER_REVERTED') >= 0))).length;
  }
  if (reverted > 0) {
    lines.push(t('tea_anchor_reverted', { count: reverted }));
  }
  if (lines.length === 0) { box.classList.add('hidden'); return; }
  const span = document.createElement('span');
  span.textContent = stripRemainingEmojis(lines.join(' '));
  box.appendChild(span);
  actions.forEach(a => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn btn-outline btn-sm';
    b.textContent = a.label;
    b.onclick = a.fn;
    box.appendChild(b);
  });
  box.classList.remove('hidden');
}

function switchToFallbackFromAlert() {
  const box = document.getElementById('box-adv-gps-mode');
  if (box) box.classList.remove('hidden');
  const chk = document.getElementById('chk-use-student-avg3');
  if (chk) {
    chk.checked = true;
    onAdvStudentGpsToggle();
    chk.focus();
  }
}

let leafletLoadPromise_ = null;
let centerModalState = null;

function loadLeafletLazy() {
  if (window.L && window.L.map) return Promise.resolve(window.L);
  if (leafletLoadPromise_) return leafletLoadPromise_;
  leafletLoadPromise_ = new Promise((resolve, reject) => {
    const base = 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/';
    if (!document.getElementById('leaflet-css')) {
      const link = document.createElement('link');
      link.id = 'leaflet-css';
      link.rel = 'stylesheet';
      link.href = base + 'leaflet.css';
      document.head.appendChild(link);
    }
    const s = document.createElement('script');
    s.src = base + 'leaflet.js';
    s.onload = () => (window.L && window.L.map) ? resolve(window.L) : (leafletLoadPromise_ = null, reject(new Error('leaflet')));
    s.onerror = () => { leafletLoadPromise_ = null; s.remove(); reject(new Error('leaflet')); };
    document.head.appendChild(s);
  });
  return leafletLoadPromise_;
}

function showCenterMsg(text) {
  const el = document.getElementById('center-modal-msg');
  if (!el) return;
  el.textContent = stripRemainingEmojis(text || '');
  el.classList.toggle('hidden', !text);
}

function updateCenterModalUi() {
  const st = centerModalState;
  if (!st) return;
  const coordsEl = document.getElementById('center-modal-coords');
  const distEl = document.getElementById('center-modal-dist');
  const okBtn = document.getElementById('btn-center-confirm');
  const has = st.lat !== null && st.lng !== null;
  if (coordsEl) coordsEl.textContent = has ? `${st.lat.toFixed(5)}, ${st.lng.toFixed(5)}` : '--';
  if (distEl) {
    if (has && st.gps) {
      distEl.textContent = t('tea_center_dist_gps') + formatMetersLabel(haversineMeters(st.lat, st.lng, st.gps.lat, st.gps.lng));
      distEl.classList.remove('hidden');
    } else {
      distEl.textContent = '';
      distEl.classList.add('hidden');
    }
  }
  if (okBtn) okBtn.disabled = !has || st.busy;
}

function placeCenterPin(lat, lng, source, zoom) {
  const st = centerModalState;
  if (!st) return;
  st.lat = lat;
  st.lng = lng;
  st.source = source;
  const L = window.L;
  if (st.map && L) {
    if (!st.marker) {
      st.marker = L.marker([lat, lng], { draggable: true }).addTo(st.map);
      st.marker.on('dragend', () => {
        const p = st.marker.getLatLng();
        st.lat = p.lat;
        st.lng = p.lng;
        st.source = 'MAP';
        updateCenterModalUi();
      });
    } else {
      st.marker.setLatLng([lat, lng]);
    }
    if (zoom) st.map.setView([lat, lng], zoom);
  }
  updateCenterModalUi();
}

function initCenterMap(L) {
  const st = centerModalState;
  const mapEl = document.getElementById('center-map');
  if (!st || !mapEl || st.map) return;
  const hasPin = st.lat !== null && st.lng !== null;
  st.map = L.map(mapEl, { zoomControl: true }).setView(hasPin ? [st.lat, st.lng] : [20, 0], hasPin ? 17 : 2);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
  }).addTo(st.map);
  st.map.on('click', (e) => placeCenterPin(e.latlng.lat, e.latlng.lng, 'MAP'));
  if (hasPin) placeCenterPin(st.lat, st.lng, st.source);
  setTimeout(() => { if (centerModalState && centerModalState.map) centerModalState.map.invalidateSize(); }, 60);
}

function openCenterModalForSelectedClass() {
  const classId = (document.getElementById('sel-tea-class') || {}).value;
  if (!classId) {
    showStatus(t('tea_select_class_first'), 'warn', 'tea-session-inline-status');
    return;
  }
  openCenterModal({ classId: classId, first: false, onDone: null });
}

function openCenterModal(opts) {
  const modal = document.getElementById('center-modal');
  if (!modal) return;
  if (centerModalState && centerModalState.map) {
    try { centerModalState.map.remove(); } catch (e) {}
  }
  centerModalState = {
    classId: opts.classId, first: Boolean(opts.first), onDone: opts.onDone || null,
    lat: null, lng: null, source: '', gps: null, map: null, marker: null, busy: false
  };
  document.getElementById('center-modal-title').textContent = t('tea_set_center_btn');
  document.getElementById('btn-center-mylocation').textContent = t('tea_center_my_location');
  document.getElementById('btn-center-cancel').textContent = t('tea_cancel_open_btn');
  document.getElementById('btn-center-confirm').textContent = t('modal_confirm_btn_short');
  const inp = document.getElementById('inp-center-coords');
  inp.value = '';
  const savedCenter = (teacherState && teacherState.classCenter && String(teacherState.selectedClassId) === String(opts.classId)) ? teacherState.classCenter : null;
  if (savedCenter && Number.isFinite(Number(savedCenter.lat)) && Number.isFinite(Number(savedCenter.lng))) {
    centerModalState.lat = Number(savedCenter.lat);
    centerModalState.lng = Number(savedCenter.lng);
    centerModalState.source = 'MAP';
    inp.value = `${centerModalState.lat.toFixed(6)}, ${centerModalState.lng.toFixed(6)}`;
  }
  inp.placeholder = t('tea_center_input_placeholder');
  const tzEl = document.getElementById('center-modal-tz');
  let tz = '';
  try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) {}
  document.getElementById('lbl-center-tz').textContent = t('tea_center_tz_label', { tz });
  document.getElementById('chk-center-tz').checked = false;
  tzEl.classList.toggle('hidden', !(centerModalState.first && tz));
  showCenterMsg('');
  updateCenterModalUi();
  if (typeof centerModalReturnFocusEl !== 'undefined') {
    centerModalReturnFocusEl = document.activeElement;
  }
  modal.classList.remove('hidden');
  if (typeof syncModalBackgroundInert_ === 'function') syncModalBackgroundInert_();
  const centerCardEl = modal.querySelector('.modal-card');
  if (centerCardEl && typeof centerCardEl.focus === 'function') centerCardEl.focus();
  loadLeafletLazy().then(L => initCenterMap(L)).catch(() => {
    const mapEl = document.getElementById('center-map');
    if (mapEl) mapEl.classList.add('hidden');
    showCenterMsg(t('tea_center_map_err'));
  });
  const mapElShow = document.getElementById('center-map');
  if (mapElShow) mapElShow.classList.remove('hidden');
  applyCenterModalGps(false);
}

async function applyCenterModalGps(forcePin) {
  const st = centerModalState;
  if (!st) return;
  const pos = await probeLecturerDeviceGpsFast();
  if (centerModalState !== st) return;
  const c = pos && pos.coords;
  if (!c || typeof c.latitude !== 'number' || typeof c.longitude !== 'number' || !isFinite(c.latitude) || !isFinite(c.longitude) || (c.latitude === 0 && c.longitude === 0)) {
    if (forcePin) showCenterMsg(t('tea_center_no_gps'));
    return;
  }
  const acc = Number(c.accuracy);
  const accOkForAutoPin = Number.isFinite(acc) && acc > 0 && acc <= 100;
  st.gps = { lat: c.latitude, lng: c.longitude, accuracy: acc };
  if (forcePin || (st.lat === null && accOkForAutoPin)) placeCenterPin(c.latitude, c.longitude, 'TEACHER_GPS', 17);
  else updateCenterModalUi();
}

function onCenterMyLocationClick() {
  showCenterMsg('');
  applyCenterModalGps(true);
}

function onCenterCoordsInput(value, report) {
  const p = parseCoordinateInput(value);
  if (p) {
    showCenterMsg('');
    placeCenterPin(p.lat, p.lng, 'MANUAL', 16);
  } else if (report && String(value || '').trim()) {
    showCenterMsg(formatServerMessage('ERR_INVALID_COORDS'));
  }
}

function closeCenterModal(force = false) {
  const st = centerModalState;
  if (st && st.busy && !force) return;
  const modal = document.getElementById('center-modal');
  if (modal) modal.classList.add('hidden');
  if (typeof syncModalBackgroundInert_ === 'function') syncModalBackgroundInert_();
  centerModalState = null;
  if (st && st.map) { try { st.map.remove(); } catch (e) {} }
  if (typeof restoreModalFocus_ === 'function' && typeof centerModalReturnFocusEl !== 'undefined') {
    restoreModalFocus_(centerModalReturnFocusEl);
    centerModalReturnFocusEl = null;
  }
  if (typeof window !== 'undefined' && window._pendingReloadVersion && typeof maybeScheduleSilentVersionReload_ === 'function') {
    maybeScheduleSilentVersionReload_(window._pendingReloadVersion);
  }
}

async function confirmCenterModal() {
  const st = centerModalState;
  if (!st || st.lat === null || st.busy) return;
  const auth = getTeacherAuth();
  if (!auth) {
    closeCenterModal(true);
    handleExpiredTeacherAuthIfDashboardVisible_();
    return;
  }
  const savedCenter = (teacherState && teacherState.classCenter && String(teacherState.selectedClassId) === String(st.classId)) ? teacherState.classCenter : null;
  const farM = centerPinFarMeters(savedCenter, st.lat, st.lng);
  const farKey = st.lat.toFixed(5) + ',' + st.lng.toFixed(5);
  if (farM !== null && st.farAck !== farKey) {
    st.farAck = farKey;
    const d = formatMetersLabel(farM);
    showCenterMsg(
      typeof t === 'function'
        ? t('tea_center_far_ack', { dist: d })
        : `${d} from the old center / Cách tâm cũ ${d} — bấm Xác nhận lần nữa để dùng`
    );
    return;
  }
  st.busy = true;
  updateCenterModalUi();
  const payload = {
    action: 'TEACHER_START_SESSION',
    requestId: newTeacherRequestId(),
    teacherToken: auth.token,
    classId: st.classId,
    calibrateOnly: true,
    lat: st.lat,
    lng: st.lng,
    source: st.source || 'MAP'
  };
  const tzChk = document.getElementById('chk-center-tz');
  if (st.first && tzChk && tzChk.checked) {
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (tz) { payload.timeZone = tz; payload.confirmTimeZone = true; }
    } catch (e) {}
  }
  const res = await callBackend(auth.apiUrl, payload);
  if (centerModalState !== st) return;
  st.busy = false;
  if (res && res.ok) {
    const done = st.onDone;
    closeCenterModal(true);
    const msg = typeof t === 'function'
      ? t(savedCenter ? 'tea_center_applied_session' : 'tea_center_saved')
      : (savedCenter ? 'Đã áp dụng cho phiên này. / Applied to this session.' : 'Đã lưu tâm lớp. / Class center saved.');
    showStatus(msg, 'success', 'tea-session-inline-status');
    if (done) await done();
    else if (typeof refreshTeacherState === 'function') refreshTeacherState(true);
  } else if (res && res.code === 'ERR_NO_SESSION') {
    showCenterMsg(
      typeof t === 'function'
        ? t('tea_center_err_no_session')
        : 'Hãy mở phiên trước / Open a session first'
    );
    updateCenterModalUi();
  } else {
    showCenterMsg(formatServerMessage(res && res.code ? res.code : 'ERR_NETWORK', res && res.params, res && res.message));
    updateCenterModalUi();
  }
}

async function teacherStartSession(isMakeUpConfirmed = false, explicitClassId = '') {
  const auth = getTeacherAuth();
  if (!auth) {
    handleExpiredTeacherAuthIfDashboardVisible_();
    return;
  }
  const classId = explicitClassId || getActiveTeacherClassSelection_();
  if (!classId) {
    showStatus(t('tea_start_need_class'), 'warn', 'tea-session-inline-status');
    return;
  }

  const advChk = document.getElementById('chk-use-student-avg3');
  const forceStudentAvg3 = Boolean(advChk && advChk.checked);

  showStatus(t('tea_start_locating'), 'warn', 'tea-session-inline-status');
  const pos = forceStudentAvg3 ? null : await probeLecturerDeviceGpsFast();
  const hasTeacherGps = Boolean(
    !forceStudentAvg3 &&
    pos &&
    pos.coords &&
    typeof pos.coords.latitude === 'number' &&
    typeof pos.coords.longitude === 'number' &&
    pos.coords.latitude !== 0 &&
    pos.coords.longitude !== 0 &&
    Number(pos.coords.accuracy || 9999) <= 150
  );

  const lat = hasTeacherGps ? pos.coords.latitude : 0;
  const lng = hasTeacherGps ? pos.coords.longitude : 0;
  const acc = hasTeacherGps ? Math.round(pos.coords.accuracy) : 0;
  const anchorMode = hasTeacherGps ? 'TEACHER_GPS' : 'STUDENT_AVG_3';

  const anchorHintEl = document.getElementById('tea-gps-anchor-hint');
  if (anchorHintEl) {
    anchorHintEl.textContent = hasTeacherGps
      ? t('tea_start_hint_gps', { acc })
      : t('tea_start_hint_fallback');
  }

  await executeStartSessionRequest(auth, classId, hasTeacherGps, lat, lng, acc, anchorMode, isMakeUpConfirmed);
}

async function executeStartSessionRequest(auth, classId, useGps, lat, lng, gpsAccuracy = 0, anchorMode = 'TEACHER_GPS', isMakeUpConfirmed = false) {
  showStatus(t('tea_start_opening', { classId }), 'warn', 'tea-session-inline-status');

  if (isMakeUpConfirmed) {
    const todayKey = getTodayDateKey();
    if (window.liveServerSchedule && window.liveServerSchedule.classSchedules) {
      if (!window.liveServerSchedule.classSchedules[classId]) {
        window.liveServerSchedule.classSchedules[classId] = { sessionDates: [todayKey] };
      } else if (Array.isArray(window.liveServerSchedule.classSchedules[classId].sessionDates)) {
        const arr = window.liveServerSchedule.classSchedules[classId].sessionDates;
        if (!arr.includes(todayKey)) {
          arr.push(todayKey);
          arr.sort((a, b) => String(a).localeCompare(String(b)));
        }
      }
    }
  }

  const res = await callBackend(auth.apiUrl, {
    action: 'TEACHER_START_SESSION',
    requestId: newTeacherRequestId(),
    teacherToken: auth.token,
    classId: classId,
    usePhoneGps: useGps,
    lat: lat,
    lng: lng,
    gpsAccuracy: gpsAccuracy,
    anchorMode: anchorMode,
    qrMode: 'STATIC',
    isMakeUpSession: Boolean(isMakeUpConfirmed)
  });

  if (res && res.ok) {
    const curSelClass = getActiveTeacherClassSelection_();
    if (curSelClass && curSelClass !== classId) return;
    selectedTeacherClassId = classId;
    teacherHasManuallySelectedClass = true;
    safeSetSession('cc_tea_selected_class', selectedTeacherClassId);
    safeSetLocal('cc_tea_selected_class', selectedTeacherClassId);
    await applyTeacherState(res);
    if (typeof pulseButtonConfirm === 'function') {
      pulseButtonConfirm(
        'btn-tea-open-trigger',
        t('tea_start_opened_btn'),
        'success',
        1400,
        { skipRestoreHtml: true }
      );
    }
    showStatus(
      (useGps && !(res.anchorInfo && res.anchorInfo.source === 'STUDENT_CLUSTER'))
        ? t('tea_start_opened_gps', { classId, acc: gpsAccuracy })
        : t('tea_start_opened_fallback', { classId }),
      'success',
      'tea-session-inline-status'
    );
  } else if (res && res.code === 'ERR_CENTER_REQUIRED') {
    hideStatus('tea-session-inline-status');
    openCenterModal({
      classId: classId,
      first: true,
      onDone: () => executeStartSessionRequest(auth, classId, useGps, lat, lng, gpsAccuracy, anchorMode, isMakeUpConfirmed)
    });
  } else {
    showStatus(
      res && (res.code || res.message) ? formatServerMessage(res.code, res.params, res.message) : t('tea_start_err'),
      'err',
      'tea-session-inline-status'
    );
  }
}

function promptOpenRound2Confirm() {
  const btnR2 = document.getElementById('btn-tea-open-round2');
  if (btnR2 && btnR2.disabled) return;
  const targetClassId = getActiveTeacherClassSelection_();
  if (!targetClassId) {
    showStatus(t('tea_select_class_first'), 'warn');
    return;
  }
  const minsInput = document.getElementById('inp-tea-p2-mins');
  const pinChk = document.getElementById('chk-tea-p2-pin10s');
  const rawMins = minsInput ? parseInt(minsInput.value, 10) : 5;
  const durationMinutes = Math.min(30, Math.max(1, isNaN(rawMins) ? 5 : rawMins));
  if (minsInput) minsInput.value = String(durationMinutes);
  const isPin10s = Boolean(pinChk && pinChk.checked);
  const modeDesc = t(isPin10s ? 'tea_r2_mode_pin10' : 'tea_r2_mode_1tap');

  openConfirmModal(
    t('tea_r2_confirm_title'),
    t('tea_r2_confirm_body', { classId: targetClassId, mins: durationMinutes, mode: modeDesc }),
    t('tea_r2_confirm_btn'),
    async () => {
      await openRound2Session(targetClassId);
    },
    {
      confirmClass: 'btn btn-accent',
      busyLabel: t('tea_r2_confirm_busy')
    }
  );
}

async function openRound2Session(explicitClassId = '') {
  const btnR2 = document.getElementById('btn-tea-open-round2');
  if (btnR2 && btnR2.disabled) return;
  const minsInput = document.getElementById('inp-tea-p2-mins');
  const pinChk = document.getElementById('chk-tea-p2-pin10s');
  const rawMins = minsInput ? parseInt(minsInput.value, 10) : 5;
  const durationMinutes = Math.min(30, Math.max(1, isNaN(rawMins) ? 5 : rawMins));
  const qrMode = (pinChk && pinChk.checked) ? 'PIN_10S' : 'STATIC';
  if (minsInput) minsInput.value = String(durationMinutes);

  if (qrMode === 'PIN_10S') {
    syncTeacherServerClockOffset();
  }
  if (btnR2) btnR2.disabled = true;
  try {
    await teacherControlSession('OPEN_ROUND_2', {
      durationMinutes: durationMinutes,
      round2Mins: durationMinutes,
      qrMode: qrMode
    }, explicitClassId);
  } finally {
    if (btnR2) btnR2.disabled = false;
  }
}

async function switchRound2QrMode(newMode) {
  const mode = String(newMode || 'STATIC').trim().toUpperCase();
  const targetClassId = getActiveTeacherClassSelection_();
  const btnSwitch1Tap = document.getElementById('btn-tea-switch-1tap');
  if (mode !== 'PIN_10S' && btnSwitch1Tap && btnSwitch1Tap.disabled) {
    return;
  }
  if (btnSwitch1Tap && mode !== 'PIN_10S') {
    btnSwitch1Tap.disabled = true;
  }
  if (mode !== 'PIN_10S') {
    exitPinSpotlightMode();
  } else {
    syncTeacherServerClockOffset();
  }
  if (teacherState && teacherState.activeSession) {
    teacherState.activeSession.qrMode = mode;
    const hasCls = Boolean(targetClassId);
    syncSessionControlButtonsState(teacherState.activeSession, hasCls);
  }
  try {
    await teacherControlSession('SET_QR_MODE', { qrMode: mode }, targetClassId);
  } finally {
    if (btnSwitch1Tap) btnSwitch1Tap.disabled = false;
  }
}

function promptCloseSessionConfirm() {
  const btnClose = document.getElementById('btn-tea-close');
  if (btnClose && btnClose.disabled) return;
  const targetClassId = getActiveTeacherClassSelection_();
  const ses = teacherState && teacherState.activeSession;
  if (!targetClassId || !ses || !ses.isOpen) return;
  const roundNum = Number(ses.round || 1);
  openConfirmModal(
    t('tea_close_confirm_title'),
    t('tea_close_confirm_body', { round: roundNum, classId: targetClassId }),
    t('tea_close_confirm_btn'),
    async () => {
      if (btnClose) btnClose.disabled = true;
      await teacherControlSession('CLOSE_NOW', {}, targetClassId);
    },
    {
      confirmClass: 'btn btn-danger',
      busyLabel: t('tea_close_confirm_busy')
    }
  );
}

async function teacherControlSession(subAction, extra = {}, explicitClassId = '') {
  const auth = getTeacherAuth();
  if (!auth) {
    handleExpiredTeacherAuthIfDashboardVisible_();
    return;
  }
  const classId = explicitClassId || getActiveTeacherClassSelection_();
  if (!classId) {
    showStatus(t('tea_select_class_first'), 'warn');
    return;
  }
  const btnExtend = document.getElementById('btn-tea-extend');
  const btnClose = document.getElementById('btn-tea-close');
  const btnCancelMistaken = document.getElementById('btn-tea-cancel-mistaken');
  if (subAction === 'EXTEND_2M' && btnExtend && btnExtend.disabled) {
    return;
  }
  if (subAction === 'EXTEND_2M') {
    if (btnExtend) btnExtend.disabled = true;
    showStatus(t('tea_ctrl_extending'), 'warn', 'tea-session-inline-status');
  } else if (subAction === 'CLOSE_NOW') {
    if (btnClose) btnClose.disabled = true;
    showStatus(t('tea_ctrl_closing'), 'warn', 'tea-session-inline-status');
  } else if (subAction === 'CANCEL_MISTAKEN_SESSION') {
    if (btnCancelMistaken) btnCancelMistaken.disabled = true;
    showStatus(t('tea_ctrl_deleting'), 'warn', 'tea-session-inline-status');
  }
  teacherControlInFlightCount++;
  try {
    const res = await callBackend(auth.apiUrl, Object.assign({
      action: 'TEACHER_CONTROL_SESSION',
      teacherToken: auth.token,
      classId: classId,
      subAction: subAction,
      requestId: newTeacherRequestId()
    }, extra));
    if (res && res.ok) {
      const curSelClass = getActiveTeacherClassSelection_();
      if (!curSelClass || curSelClass === classId) {
        await applyTeacherState(res);
      }
      if (typeof pulseButtonConfirm === 'function') {
        if (subAction === 'EXTEND_2M') {
          pulseButtonConfirm('btn-tea-extend', t('tea_ctrl_extended_btn'), 'success', 1200, { skipRestoreHtml: true });
          showStatus(t('tea_ctrl_extended_msg'), 'success', 'tea-session-inline-status');
        } else if (subAction === 'OPEN_ROUND_2') {
          showStatus(
            t('tea_ctrl_r2_opened_msg', { mode: t(extra.qrMode === 'PIN_10S' ? 'tea_r2_mode_pin10' : 'tea_r2_mode_1tap') }),
            'success',
            'tea-session-inline-status'
          );
        } else if (subAction === 'SET_QR_MODE') {
          const isPinMode = String(extra.qrMode || '').toUpperCase() === 'PIN_10S';
          showStatus(
            t(isPinMode ? 'tea_ctrl_mode_pin10_msg' : 'tea_ctrl_mode_1tap_msg'),
            'success',
            'tea-session-inline-status'
          );
        } else if (subAction === 'CLOSE_NOW') {
          pulseButtonConfirm('btn-tea-close', t('tea_ctrl_closed_btn'), 'danger', 1200);
          showStatus(t('tea_ctrl_closed_msg', { classId }), 'success', 'tea-session-inline-status');
        } else if (subAction === 'CANCEL_MISTAKEN_SESSION') {
          pulseButtonConfirm('btn-tea-cancel-mistaken', t('tea_ctrl_deleted_btn'), 'danger', 1300);
        }
      }
      if (subAction === 'CANCEL_MISTAKEN_SESSION') {
        showStatus(t('tea_ctrl_deleted_msg', { classId }), 'success', 'tea-session-inline-status');
      }
    } else if (res && res.code) {
      showStatus(
        formatTeacherApiError_(res),
        'err',
        'tea-session-inline-status'
      );
    }
  } finally {
    teacherControlInFlightCount = Math.max(0, teacherControlInFlightCount - 1);
    const curSes = teacherState ? teacherState.activeSession : null;
    syncSessionControlButtonsState(curSes, Boolean(getActiveTeacherClassSelection_() || classId));
    if (typeof window !== 'undefined' && window._pendingReloadVersion && typeof maybeScheduleSilentVersionReload_ === 'function') {
      maybeScheduleSilentVersionReload_(window._pendingReloadVersion);
    }
  }
}

function promptCancelMistakenSession() {
  const btnCancelMistaken = document.getElementById('btn-tea-cancel-mistaken');
  if (btnCancelMistaken && btnCancelMistaken.disabled) return;
  const targetClassId = getActiveTeacherClassSelection_();
  if (!targetClassId) {
    showStatus(t('tea_select_class_first'), 'warn');
    return;
  }
  const ses = teacherState && teacherState.activeSession;
  if (!ses || !ses.sessionId) {
    showStatus(t('tea_cancel_no_session'), 'warn', 'tea-session-inline-status');
    return;
  }
  openConfirmModal(
    t('tea_cancel_confirm_title'),
    t('tea_cancel_confirm_body', { label: ses.sessionLabel || ses.sessionId, classId: targetClassId }),
    t('tea_cancel_confirm_btn'),
    async () => {
      await teacherControlSession('CANCEL_MISTAKEN_SESSION', {}, targetClassId);
    },
    {
      confirmClass: 'btn btn-danger',
      busyLabel: t('tea_cancel_confirm_busy')
    }
  );
}

function detectCoCheckInSuspects(roster) {
  const suspectMap = {};
  (roster || []).forEach(s => {
    const rawSources = [s.source, s.p2Source, s.p1Source];
    for (let i = 0; i < rawSources.length; i++) {
      const srcStr = String(rawSources[i] || '');
      if (srcStr.startsWith('SUSPECT_WITH_') || srcStr.startsWith('SUSPECT_PIN_RELAY')) {
        const parts = srcStr.split('|');
        const isCoCheck = parts[0].startsWith('SUSPECT_WITH_');
        const partnerId = isCoCheck ? parts[0].replace('SUSPECT_WITH_', '') : '';
        const defaultReason = t('tea_suspect_dup_reason', { id: partnerId });
        suspectMap[s.studentId] = parts[1] || defaultReason;
        if (isCoCheck && partnerId && partnerId !== 'DEVTOOLS' && partnerId !== 'PIN_RELAY' && !suspectMap[partnerId]) {
          suspectMap[partnerId] = t('tea_suspect_dup_reason', { id: s.studentId });
        }
        break;
      }
    }
  });
  return suspectMap;
}

function updateTeacherRoundSegmentedControlUI() {
  const segWrap = document.getElementById('tea-round-segmented');
  if (!segWrap) return;
  const p2Opened = Boolean(teacherState && teacherState.round2OpenedToday);
  if (!p2Opened) {
    segWrap.classList.add('hidden');
    return;
  }
  segWrap.classList.remove('hidden');
  const btnP1 = document.getElementById('seg-round-p1');
  const btnP2 = document.getElementById('seg-round-p2');
  const btnFinal = document.getElementById('seg-round-final');
  if (btnP1) {
    btnP1.textContent = t('tea_round_p1');
    btnP1.classList.toggle('active', activeRosterRoundView === 'P1');
  }
  if (btnP2) {
    btnP2.textContent = t('tea_round_p2');
    btnP2.classList.toggle('active', activeRosterRoundView === 'P2');
  }
  if (btnFinal) {
    btnFinal.textContent = t('tea_round_final');
    btnFinal.classList.toggle('active', activeRosterRoundView === 'FINAL');
  }
}

function setTeacherRosterRoundView(roundView) {
  if (roundView === 'P1' || roundView === 'P2' || roundView === 'FINAL') {
    activeRosterRoundView = roundView;
  } else {
    activeRosterRoundView = 'FINAL';
  }
  updateTeacherRoundSegmentedControlUI();
  updateTeacherLiveCountersFromRoster();
  renderTeacherRoster();
}

function handleRosterRowKeydown(event, studentId) {
  if (!event) return;
  if (event.key === 'Enter' || event.key === ' ' || event.key === 'Spacebar') {
    event.preventDefault();
    toggleStudentRowP2Detail(studentId, true);
  }
}

function toggleStudentRowP2Detail(studentId, restoreFocus = false) {
  const sid = String(studentId || '').trim();
  if (!sid) return;
  if (!(teacherState && teacherState.round2OpenedToday)) return;
  expandedP2DetailStudentIds[sid] = !expandedP2DetailStudentIds[sid];
  renderTeacherRoster();
  if (restoreFocus && typeof document !== 'undefined' && document && typeof document.querySelectorAll === 'function') {
    const rows = document.querySelectorAll('.roster-info-clickable[data-roster-sid]');
    for (let i = 0; i < rows.length; i++) {
      if (rows[i].getAttribute('data-roster-sid') === sid && typeof rows[i].focus === 'function') {
        rows[i].focus();
        break;
      }
    }
  }
}

function getStudentStatusForRoundView(st, viewMode, p2Opened) {
  if (!st) return '-';
  if (!p2Opened || viewMode === 'P1') {
    const rawP1 = st.p1Status !== undefined ? st.p1Status : st.status;
    return normalizeAttendanceStatusCode(rawP1);
  }
  if (viewMode === 'P2') {
    return normalizeAttendanceStatusCode(st.p2Status !== undefined ? st.p2Status : '-');
  }
  return mergeAttendance(
    st.p1Status !== undefined ? st.p1Status : st.status,
    st.p2Status !== undefined ? st.p2Status : '-',
    true
  );
}

function isMakeupAppSource_(rawSource) {
  return String(rawSource || '').trim().toUpperCase().startsWith('MAKEUP_APP_');
}

function parseMakeupAppHostClass_(rawSource) {
  const src = String(rawSource || '').trim();
  if (!src.toUpperCase().startsWith('MAKEUP_APP_')) return '';
  return src.slice('MAKEUP_APP_'.length).trim();
}

function getStudentMakeupCreditInfo_(st, viewMode, p2Opened) {
  if (!st) return { isMakeup: false, hostClassId: '' };
  const stCode = getStudentStatusForRoundView(st, viewMode, p2Opened);
  if (stCode !== 'P' && stCode !== 'L') return { isMakeup: false, hostClassId: '' };
  if (!p2Opened || viewMode === 'P1') {
    const p1Src = st.p1Source !== undefined ? st.p1Source : st.source;
    return isMakeupAppSource_(p1Src)
      ? { isMakeup: true, hostClassId: parseMakeupAppHostClass_(p1Src) }
      : { isMakeup: false, hostClassId: '' };
  }
  if (viewMode === 'P2') {
    return isMakeupAppSource_(st.p2Source)
      ? { isMakeup: true, hostClassId: parseMakeupAppHostClass_(st.p2Source) }
      : { isMakeup: false, hostClassId: '' };
  }
  if (st.p1Source === undefined && st.p2Source === undefined) {
    return isMakeupAppSource_(st.source)
      ? { isMakeup: true, hostClassId: parseMakeupAppHostClass_(st.source) }
      : { isMakeup: false, hostClassId: '' };
  }
  const p1Src = st.p1Source !== undefined ? st.p1Source : st.source;
  const p2Src = st.p2Source;
  if (isMakeupAppSource_(p1Src) && isMakeupAppSource_(p2Src)) {
    return {
      isMakeup: true,
      hostClassId: parseMakeupAppHostClass_(p1Src) || parseMakeupAppHostClass_(p2Src)
    };
  }
  return { isMakeup: false, hostClassId: '' };
}

function countActiveMakeupGuestsForView_(state, viewMode, p2Opened) {
  const guests = (state && Array.isArray(state.makeupGuests)) ? state.makeupGuests : [];
  const seen = new Set();
  guests.forEach(g => {
    if (!g || !g.studentId) return;
    if (g.state === 'REVOKED_TEACHER' || g.state === 'REVERTED_P2') return;
    const sid = String(g.studentId).trim().toUpperCase();
    if (!sid || seen.has(sid)) return;
    let st = '';
    if (!p2Opened || viewMode === 'P1') {
      st = String(g.p1Status || g.finalStatus || '').trim().toUpperCase();
    } else if (viewMode === 'P2') {
      st = String(g.p2Status || '').trim().toUpperCase();
    } else {
      if (g.p2Pending) return;
      st = String(g.finalStatus || g.p1Status || '').trim().toUpperCase();
    }
    if (st === 'P' || st === 'L') {
      seen.add(sid);
    }
  });
  return seen.size;
}

function setRosterFilter(filterMode) {
  activeRosterFilter = filterMode || 'ALL';
  document.querySelectorAll('[data-roster-filter]').forEach(btn => {
    btn.classList.toggle('active', btn.getAttribute('data-roster-filter') === activeRosterFilter);
  });
  renderTeacherRoster();
}

function renderTeacherRoster() {
  const container = document.getElementById('tea-roster-container');
  const suspectBanner = document.getElementById('tea-suspect-banner');
  if (!container) return;

  if (!selectedTeacherClassId) {
    if (suspectBanner) suspectBanner.classList.add('hidden');
    container.innerHTML = `<div class="empty-state-msg">${escapeHtml(t('tea_roster_select_class'))}</div>`;
    return;
  }

  const searchInput = document.getElementById('inp-roster-search');
  const query = searchInput ? foldSearchText(searchInput.value) : '';

  const list = (teacherState && teacherState.roster) || [];
  const p2Opened = Boolean(teacherState && teacherState.round2OpenedToday);
  const viewMode = p2Opened ? activeRosterRoundView : 'P1';
  updateTeacherRoundSegmentedControlUI();

  const suspectMap = detectCoCheckInSuspects(list);
  const suspectIds = Object.keys(suspectMap);

  // Update quick filter tab counters based on the active view (P1, P2, or Final)
  const countAll = list.length;
  const countPresent = list.filter(s => {
    const stCode = getStudentStatusForRoundView(s, viewMode, p2Opened);
    return stCode === 'P' || stCode === 'L';
  }).length;
  const countAbsent = list.filter(s => {
    const stCode = getStudentStatusForRoundView(s, viewMode, p2Opened);
    return !stCode || stCode === '-';
  }).length;
  const countSuspect = suspectIds.length;

  const tabAll = document.getElementById('tab-filter-all');
  const tabPresent = document.getElementById('tab-filter-present');
  const tabAbsent = document.getElementById('tab-filter-absent');
  const tabSuspect = document.getElementById('tab-filter-suspect');
  if (tabAll) tabAll.textContent = t('tea_tab_all_fmt', { count: countAll });
  if (tabPresent) tabPresent.textContent = t('tea_tab_present_fmt', { count: countPresent });
  if (tabAbsent) tabAbsent.textContent = t('tea_tab_absent_fmt', { count: countAbsent });
  if (tabSuspect) tabSuspect.textContent = t('tea_tab_suspect_fmt', { count: countSuspect });

  if (!showRosterNames && !query) {
    if (suspectBanner) suspectBanner.classList.add('hidden');
    container.innerHTML = `<div class="empty-state-msg">${escapeHtml(t('tea_roster_hidden_msg'))}</div>`;
    return;
  }

  if (suspectIds.length > 0) {
    suspectBanner.classList.remove('hidden');
    suspectBanner.textContent = t('tea_suspect_banner', { count: suspectIds.length });
  } else {
    suspectBanner.classList.add('hidden');
  }

  const filtered = list.filter(s => {
    const matchesSearch = foldSearchText(s.studentId).includes(query) || foldSearchText(s.fullName).includes(query);
    if (!matchesSearch) return false;
    const stCode = getStudentStatusForRoundView(s, viewMode, p2Opened);
    if (activeRosterFilter === 'PRESENT') return stCode === 'P' || stCode === 'L';
    if (activeRosterFilter === 'ABSENT') return !stCode || stCode === '-';
    if (activeRosterFilter === 'SUSPECT') return Boolean(suspectMap[s.studentId]);
    return true;
  });

  if (filtered.length === 0) {
    container.innerHTML = `<div class="empty-state-msg">${escapeHtml(t('tea_roster_no_match'))}</div>`;
    return;
  }

  const nameCounts = {};
  list.forEach(s => {
    const key = String(s.fullName || '').trim().toLowerCase();
    nameCounts[key] = (nameCounts[key] || 0) + 1;
  });

  function cleanRosterTimeStr(rawTime) {
    const s = String(rawTime || '').trim();
    if (!s) return '';
    const m = s.match(/\b(\d{1,2}):(\d{2})(?::\d{2})?\b/);
    if (m) {
      return `${m[1].padStart(2, '0')}:${m[2]}`;
    }
    const mLegacy = s.match(/^\d{4}\s+(\d{1,2}):$/);
    if (mLegacy) {
      const hh = mLegacy[1].padStart(2, '0');
      const ses = teacherState && teacherState.activeSession;
      if (ses) {
        if (ses.sessionLabel) {
          const mLbl = String(ses.sessionLabel).match(/_(\d{2})(\d{2})$/);
          if (mLbl && mLbl[1] === hh) return `${hh}:${mLbl[2]}`;
        }
        if (ses.openedAtMs) {
          const d = new Date(Number(ses.openedAtMs));
          if (!isNaN(d.getTime()) && String(d.getHours()).padStart(2, '0') === hh) {
            return `${hh}:${String(d.getMinutes()).padStart(2, '0')}`;
          }
        }
      }
      return `${hh}:00`;
    }
    return '';
  }

  const nowPulseTs = Date.now();
  const activePulse = (lastPulsedManualMark && !lastPulsedManualMark.dayKey && nowPulseTs < lastPulsedManualMark.expiresAt)
    ? lastPulsedManualMark
    : null;

  function formatRoundTimeAndSourceBadge(statusVal, rawTime, rawDist, rawSource) {
    if (!statusVal || statusVal === '-') return { cleanTime: '', badgeText: '', isMakeup: false, makeupHostClassId: '' };
    const cleanTime = cleanRosterTimeStr(rawTime);
    const srcUpper = String(rawSource || '').trim().toUpperCase();
    if (srcUpper === 'TEACHER_MANUAL') {
      return { cleanTime: cleanTime, badgeText: '(m)', isMakeup: false, makeupHostClassId: '' };
    }
    if (isMakeupAppSource_(rawSource)) {
      const hostClassId = parseMakeupAppHostClass_(rawSource);
      const badgeText = hostClassId
        ? t('tea_roster_makeup_badge', { classId: hostClassId })
        : t('tea_roster_makeup_badge_short');
      return { cleanTime: '', badgeText: badgeText, isMakeup: true, makeupHostClassId: hostClassId };
    }
    const hasDist =
      (statusVal === 'P' || statusVal === 'L') &&
      rawDist !== '' &&
      rawDist !== null &&
      rawDist !== undefined &&
      String(rawDist).trim() !== '' &&
      !isNaN(Number(rawDist));
    const badgeText = hasDist ? `(${Math.round(Number(rawDist))}m)` : '';
    return { cleanTime: cleanTime, badgeText: badgeText, isMakeup: false, makeupHostClassId: '' };
  }

  function formatCompactRoundDetailPart(roundLabel, statusVal, rawTime, rawDist, rawSource) {
    const stNorm = normalizeAttendanceStatusCode(statusVal);
    if (stNorm === '-') return `${roundLabel}: -`;
    const meta = formatRoundTimeAndSourceBadge(stNorm, rawTime, rawDist, rawSource);
    const timePart = meta.cleanTime ? ` ${meta.cleanTime}` : '';
    const srcPart = meta.badgeText ? ` ${meta.badgeText}` : '';
    return `${roundLabel}: ${stNorm}${timePart}${srcPart}`;
  }

  const isFinalReadOnly = Boolean(p2Opened && viewMode === 'FINAL');
  const noOpenSession = Boolean(teacherState && !teacherState.activeSession);
  const readOnlyTitle = t('tea_roster_readonly_title');
  const suspectTagLbl = t('tea_suspect_tag');
  const titleP = isFinalReadOnly ? escapeHtml(readOnlyTitle) : escapeHtml(t('tea_mark_p_title'));
  const titleL = isFinalReadOnly ? escapeHtml(readOnlyTitle) : escapeHtml(t('tea_mark_l_title'));
  const titleE = isFinalReadOnly ? escapeHtml(readOnlyTitle) : escapeHtml(t('tea_mark_e_title'));
  const titleDash = isFinalReadOnly ? escapeHtml(readOnlyTitle) : escapeHtml(t('tea_mark_dash_title'));
  const unlockTitle = escapeHtml(t('tea_unlock_title'));
  const unlockUnboundTitle = escapeHtml(t('tea_unlock_unbound_title'));
  const unlockLbl = escapeHtml(t('tea_unlock_btn'));
  const leftEarlySet = loadClassLeftEarlySet_(selectedTeacherClassId || 'DEFAULT');
  const leftTagText = escapeHtml(t('tea_left_tag'));
  const leftMarkTitle = escapeHtml(t('tea_left_mark_title'));
  const leftUnmarkTitle = escapeHtml(t('tea_left_unmark_title'));

  container.innerHTML = filtered.map(st => {
    const suspectNote = suspectMap[st.studentId];
    const isDuplicateName = (nameCounts[String(st.fullName || '').trim().toLowerCase()] || 0) > 1;
    const maskedTail = isDuplicateName && st.studentId ? ` (***${String(st.studentId).slice(-3)})` : '';

    const rowSt = getStudentStatusForRoundView(st, viewMode, p2Opened);
    const effectiveFinalSt = typeof getStudentEffectiveFinalStatus === 'function'
      ? getStudentEffectiveFinalStatus(st, p2Opened)
      : rowSt;
    const isPresentNow = effectiveFinalSt === 'P' || effectiveFinalSt === 'L';
    const isMakeupElsewhere = isPresentNow && getStudentMakeupCreditInfo_(st, p2Opened ? 'FINAL' : 'P1', p2Opened).isMakeup;
    const normSid = String(st.studentId || '').trim().toUpperCase();
    const isLeftEarly = isPresentNow && !isMakeupElsewhere && leftEarlySet.has(normSid);
    let cleanTime = '';
    let badgeText = '';
    let badgeIsMakeup = false;
    let badgeTitle = '';
    let inlineP2DetailHtml = '';

    if (!p2Opened || viewMode === 'P1') {
      const p1Time = st.p1Time !== undefined ? st.p1Time : st.time;
      const p1Dist = st.p1Distance !== undefined ? st.p1Distance : st.distance;
      const p1Src = st.p1Source !== undefined ? st.p1Source : st.source;
      const meta = formatRoundTimeAndSourceBadge(rowSt, p1Time, p1Dist, p1Src);
      cleanTime = meta.cleanTime;
      badgeText = meta.badgeText;
      badgeIsMakeup = meta.isMakeup;
      if (meta.isMakeup && meta.makeupHostClassId) {
        badgeTitle = t('tea_roster_makeup_badge_title', { classId: meta.makeupHostClassId });
      }
    } else if (viewMode === 'P2') {
      const meta = formatRoundTimeAndSourceBadge(rowSt, st.p2Time, st.p2Distance, st.p2Source);
      cleanTime = meta.cleanTime;
      badgeText = meta.badgeText;
      badgeIsMakeup = meta.isMakeup;
      if (meta.isMakeup && meta.makeupHostClassId) {
        badgeTitle = t('tea_roster_makeup_badge_title', { classId: meta.makeupHostClassId });
      }
    } else {
      // FINAL view: clean row by default; clicking student info toggles P1 | P2 breakdown
      if (expandedP2DetailStudentIds[st.studentId]) {
        const p1Part = formatCompactRoundDetailPart(
          'P1',
          st.p1Status !== undefined ? st.p1Status : st.status,
          st.p1Time !== undefined ? st.p1Time : st.time,
          st.p1Distance !== undefined ? st.p1Distance : st.distance,
          st.p1Source !== undefined ? st.p1Source : st.source
        );
        const p2Part = formatCompactRoundDetailPart(
          'P2',
          st.p2Status !== undefined ? st.p2Status : '-',
          st.p2Time,
          st.p2Distance,
          st.p2Source
        );
        inlineP2DetailHtml = `<span class="roster-p2-detail-inline">${escapeHtml(p1Part)} | ${escapeHtml(p2Part)}</span>`;
      } else {
        const mkInfo = getStudentMakeupCreditInfo_(st, 'FINAL', p2Opened);
        if (mkInfo.isMakeup) {
          badgeIsMakeup = true;
          badgeText = mkInfo.hostClassId
            ? t('tea_roster_makeup_badge', { classId: mkInfo.hostClassId })
            : t('tea_roster_makeup_badge_short');
          if (mkInfo.hostClassId) {
            badgeTitle = t('tea_roster_makeup_badge_title', { classId: mkInfo.hostClassId });
          }
        }
      }
    }

    const isRowPulsing = Boolean(activePulse && activePulse.studentId === st.studentId);
    const pulseP = isRowPulsing && activePulse.status === 'P' ? 'mark-pulse-P' : '';
    const pulseL = isRowPulsing && activePulse.status === 'L' ? 'mark-pulse-L' : '';
    const pulseE = isRowPulsing && activePulse.status === 'E' ? 'mark-pulse-E' : '';
    const pulseDash = isRowPulsing && activePulse.status === '-' ? 'mark-pulse-dash' : '';
    const safeSid = escapeHtml(st.studentId);
    const targetRoundArg = escapeJsArg(!p2Opened ? 'P1' : viewMode);
    const jsSid = escapeJsArg(st.studentId);
    const disabledAttr = isFinalReadOnly ? 'disabled' : '';
    const readOnlyClass = isFinalReadOnly ? 'btn-mark-readonly' : (noOpenSession ? 'btn-mark-idle' : '');

    const isDeviceUnbound = st.deviceBound === false;
    const hasPendingUnlock = !isDeviceUnbound && Boolean(teacherState && teacherState.pendingDevices && teacherState.pendingDevices[st.studentId]);
    const unlockBtnClass = isDeviceUnbound ? ' btn-unlock-disabled' : (hasPendingUnlock ? ' btn-unlock-alert' : '');
    const unlockBtnDisabled = isDeviceUnbound ? 'disabled' : '';
    const unlockBtnTitle = isDeviceUnbound ? unlockUnboundTitle : unlockTitle;
    const leftBtnHtml = (isPresentNow && !isMakeupElsewhere)
      ? `<button type="button" class="btn btn-outline btn-sm btn-left-early${isLeftEarly ? ' is-active' : ''}" aria-pressed="${isLeftEarly ? 'true' : 'false'}" aria-label="${isLeftEarly ? leftUnmarkTitle : leftMarkTitle}" title="${isLeftEarly ? leftUnmarkTitle : leftMarkTitle}" onclick="toggleStudentLeftEarlyToday('${jsSid}')"><svg class="icon icon-sm" aria-hidden="true"><use href="#ic-leave"></use></svg></button>`
      : '';

    return `
      <div class="roster-item ${suspectNote ? 'suspect-row' : ''}">
        <div class="roster-student-info ${p2Opened ? 'roster-info-clickable' : ''}" ${p2Opened ? `role="button" tabindex="0" aria-expanded="${expandedP2DetailStudentIds[st.studentId] ? 'true' : 'false'}" data-roster-sid="${safeSid}" onclick="toggleStudentRowP2Detail('${jsSid}')" onkeydown="handleRosterRowKeydown(event, '${jsSid}')"` : ''}>
          <strong title="MSSV: ${safeSid}">${escapeHtml(st.fullName)}${escapeHtml(maskedTail)}</strong>
          ${isLeftEarly ? `<span class="roster-left-tag">${leftTagText}</span>` : ''}
          ${cleanTime ? `<span class="roster-meta-time">${escapeHtml(cleanTime)}</span>` : ''}
          ${badgeText ? `<span class="roster-meta-badge${badgeIsMakeup ? ' roster-meta-badge-makeup' : ''}"${badgeTitle ? ` title="${escapeHtml(badgeTitle)}"` : ''}>${escapeHtml(badgeText)}</span>` : ''}
          ${inlineP2DetailHtml}
          ${suspectNote ? `<span class="suspect-tag">[${escapeHtml(suspectTagLbl)}] ${escapeHtml(suspectNote)}</span>` : ''}
        </div>
        <div class="roster-actions">
          <button type="button" class="btn btn-outline btn-sm ${rowSt === 'P' ? 'btn-mark-active-P' : ''} ${readOnlyClass} ${pulseP}" ${disabledAttr} title="${titleP}" onclick="teacherManualMark('${jsSid}','P','${targetRoundArg}')">P</button>
          <button type="button" class="btn btn-outline btn-sm ${rowSt === 'L' ? 'btn-mark-active-L' : ''} ${readOnlyClass} ${pulseL}" ${disabledAttr} title="${titleL}" onclick="teacherManualMark('${jsSid}','L','${targetRoundArg}')">L</button>
          <button type="button" class="btn btn-outline btn-sm ${rowSt === 'E' ? 'btn-mark-active-E' : ''} ${readOnlyClass} ${pulseE}" ${disabledAttr} title="${titleE}" onclick="teacherManualMark('${jsSid}','E','${targetRoundArg}')">E</button>
          <button type="button" class="btn btn-outline btn-sm ${rowSt === '-' && isFinalReadOnly ? 'btn-mark-active--' : ''} ${readOnlyClass} ${pulseDash}" ${disabledAttr} title="${titleDash}" onclick="teacherManualMark('${jsSid}','-','${targetRoundArg}')">-</button>
          ${leftBtnHtml}
          <button type="button" id="btn-unlock-${safeSid}" class="btn btn-outline btn-sm${unlockBtnClass}" ${unlockBtnDisabled} title="${unlockBtnTitle}" onclick="teacherResetStudentDevice('${jsSid}', this)">${unlockLbl}</button>
        </div>
      </div>
    `;
  }).join('');
}

async function handleRosterSearchKeydown(event) {
  if (!event || event.key !== 'Enter') return;
  event.preventDefault();
  const searchInput = document.getElementById('inp-roster-search');
  const query = searchInput ? foldSearchText(searchInput.value) : '';
  if (!query) return;

  const list = (teacherState && teacherState.roster) || [];
  const matches = list.filter(s =>
    foldSearchText(s.studentId).includes(query) || foldSearchText(s.fullName).includes(query)
  );
  if (matches.length === 1) {
    const target = matches[0];
    const p2Opened = Boolean(teacherState && teacherState.round2OpenedToday);
    if (p2Opened && activeRosterRoundView === 'FINAL') {
      showStatus(formatServerMessage('ERR_FINAL_READ_ONLY'), 'warn', 'tea-session-inline-status');
      return;
    }
    searchInput.value = '';
    await teacherManualMark(target.studentId, 'P', p2Opened ? activeRosterRoundView : 'P1');
    showStatus(
      t('tea_quick_marked_p', { name: target.fullName, id: target.studentId }),
      'success',
      'tea-session-inline-status'
    );
  }
}

function formatProjectorDisplayName(studentObj, fullRoster) {
  if (!studentObj) return '';
  const list = Array.isArray(fullRoster) ? fullRoster : [];
  const targetNameKey = String(studentObj.fullName || '').trim().toLowerCase();
  const dupCount = list.filter(s => String(s.fullName || '').trim().toLowerCase() === targetNameKey).length;
  const suffix = (dupCount > 1 && studentObj.studentId) ? ` (***${String(studentObj.studentId).slice(-3)})` : '';
  return `${studentObj.fullName}${suffix}`;
}

async function copyPresentStudentsList() {
  const p2Opened = Boolean(teacherState && teacherState.round2OpenedToday);
  const presentPool = getTeacherPresentParticipantsPool_({
    includeGuests: true,
    excludeLeftEarly: false,
    excludeMakeupElsewhere: false
  });

  if (presentPool.length === 0) {
    showStatus(t('tea_copy_none'), 'warn', 'tea-session-inline-status');
    return '';
  }

  const guestBadge = t('tea_grp_guest_badge');
  const lines = presentPool.map((st, idx) => {
    const finalSt = st.isMakeupGuest
      ? (st.status || 'P')
      : (typeof getStudentEffectiveFinalStatus === 'function'
          ? getStudentEffectiveFinalStatus(st, p2Opened)
          : (st.status || 'P'));
    const guestNote = st.isMakeupGuest
      ? ` [${guestBadge}${st.homeClassId ? ' · ' + st.homeClassId : ''}]`
      : (() => {
          const mkInfo = getStudentMakeupCreditInfo_(st, p2Opened ? 'FINAL' : 'P1', p2Opened);
          if (!mkInfo.isMakeup) return '';
          return ' ' + (mkInfo.hostClassId
            ? t('tea_roster_makeup_badge', { classId: mkInfo.hostClassId })
            : t('tea_roster_makeup_badge_short'));
        })();
    return `${idx + 1}. ${st.studentId} - ${st.fullName} (${finalSt})${guestNote}`;
  });
  const textOut = lines.join('\n');

  let copiedOk = false;
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(textOut);
      copiedOk = true;
    } catch (e) {
      copiedOk = false;
    }
  }
  if (!copiedOk) {
    try {
      if (document && document.body && typeof document.createElement === 'function' && typeof document.execCommand === 'function') {
        const ta = document.createElement('textarea');
        ta.value = textOut;
        ta.setAttribute('readonly', '');
        ta.setAttribute('aria-hidden', 'true');
        ta.className = 'visually-hidden stu-pin-hidden-input';
        document.body.appendChild(ta);
        if (typeof ta.focus === 'function') ta.focus();
        if (typeof ta.select === 'function') ta.select();
        copiedOk = Boolean(document.execCommand('copy'));
        if (typeof document.body.removeChild === 'function') {
          document.body.removeChild(ta);
        } else if (typeof ta.remove === 'function') {
          ta.remove();
        }
      }
    } catch (e) {
      copiedOk = false;
    }
  }

  if (!copiedOk) {
    showStatus(t('tea_copy_err'), 'err', 'tea-session-inline-status');
    return '';
  }

  if (typeof pulseButtonConfirm === 'function') {
    pulseButtonConfirm(
      'btn-copy-present-list',
      t('tea_copy_done_btn', { count: presentPool.length }),
      'success',
      1200
    );
  }
  showStatus(
    t('tea_copy_done_msg', { count: presentPool.length }),
    'success',
    'tea-session-inline-status'
  );
  return textOut;
}

function copyPresentStudentsToClipboard() {
  return copyPresentStudentsList();
}

function renderTeacherMakeupGuests() {
  const box = document.getElementById('tea-makeup-guests-box');
  if (!box) return;
  const guests = (teacherState && Array.isArray(teacherState.makeupGuests)) ? teacherState.makeupGuests : [];
  if (!selectedTeacherClassId || guests.length === 0) {
    box.classList.add('hidden');
    box.innerHTML = '';
    return;
  }

  const leftEarlySet = loadClassLeftEarlySet_(selectedTeacherClassId || 'DEFAULT');
  const leftTagText = escapeHtml(t('tea_left_tag'));
  const leftMarkTitle = escapeHtml(t('tea_left_mark_title'));
  const leftUnmarkTitle = escapeHtml(t('tea_left_unmark_title'));

  const rowsHtml = guests.map(g => {
    const isRevoked = g.state === 'REVOKED_TEACHER';
    const isRevertedP2 = g.state === 'REVERTED_P2';
    const isFuture = g.state === 'PENDING_FUTURE';
    let pillCls = 'pill-p';
    let pillText = g.finalStatus || 'P';
    if (isRevoked) {
      pillCls = 'pill-off';
      pillText = t('tea_makeup_guest_revoked');
    } else if (isRevertedP2) {
      pillCls = 'pill-off';
      pillText = t('tea_makeup_guest_reverted');
    } else if (g.p2Pending) {
      pillCls = 'pill-wait';
      pillText = t('tea_makeup_guest_p2_wait');
    } else if (g.finalStatus === 'L') {
      pillCls = 'pill-l';
      pillText = 'L';
    }
    const futureBadge = (!isRevoked && !isRevertedP2 && isFuture)
      ? `<span class="tea-makeup-pill pill-wait">${escapeHtml(t('tea_makeup_guest_future'))}</span>`
      : '';
    const lessonTag = g.lessonCode ? ` · ${escapeHtml(g.lessonCode)}` : '';
    const dispHomeDate = typeof formatDisplayDateFromKey === 'function'
      ? formatDisplayDateFromKey(g.homeDate || '')
      : (g.homeDate || '');
    const fromText = t('tea_makeup_guest_from', { homeClassId: g.homeClassId, homeDate: dispHomeDate });
    const displayName = showRosterNames ? g.fullName : `***${String(g.studentId || '').slice(-3)}`;
    const liveStatus = String(g.finalStatus || g.p1Status || '').trim().toUpperCase();
    const isPresentGuest = !isRevoked && !isRevertedP2 && (liveStatus === 'P' || liveStatus === 'L');
    const normSid = String(g.studentId || '').trim().toUpperCase();
    const isLeftEarly = isPresentGuest && leftEarlySet.has(normSid);
    const jsSid = escapeJsArg(g.studentId);
    const leftBtnHtml = isPresentGuest
      ? `<button type="button" class="btn btn-outline btn-sm btn-left-early${isLeftEarly ? ' is-active' : ''}" aria-pressed="${isLeftEarly ? 'true' : 'false'}" aria-label="${isLeftEarly ? leftUnmarkTitle : leftMarkTitle}" title="${isLeftEarly ? leftUnmarkTitle : leftMarkTitle}" onclick="toggleStudentLeftEarlyToday('${jsSid}')"><svg class="icon icon-sm" aria-hidden="true"><use href="#ic-leave"></use></svg></button>`
      : '';
    const revokeBtnHtml = isRevoked
      ? ''
      : `<button type="button" class="btn btn-outline-danger btn-sm" onclick="promptTeacherRevokeMakeup('${escapeHtml(g.makeupId)}')">${escapeHtml(t('tea_makeup_revoke_btn'))}</button>`;

    return `
      <div class="tea-makeup-guest-row${isRevoked ? ' is-revoked' : ''}">
        <div class="tea-makeup-guest-info">
          <div class="tea-makeup-guest-name">${escapeHtml(displayName)} <span class="tea-makeup-guest-meta">(${escapeHtml(g.studentId)})</span>${isLeftEarly ? ` <span class="roster-left-tag">${leftTagText}</span>` : ''}</div>
          <div class="tea-makeup-guest-meta">${escapeHtml(fromText)}${lessonTag}</div>
        </div>
        <div class="tea-makeup-guest-actions">
          ${futureBadge}
          <span class="tea-makeup-pill ${pillCls}">${escapeHtml(pillText)}</span>
          ${leftBtnHtml}
          ${revokeBtnHtml}
        </div>
      </div>
    `;
  }).join('');

  box.innerHTML = `
    <div class="tea-makeup-guests-header">${escapeHtml(t('tea_makeup_guests_title', { count: guests.length }))}</div>
    <div class="tea-makeup-guests-list">${rowsHtml}</div>
  `;
  box.classList.remove('hidden');
}

function promptTeacherRevokeMakeup(makeupId) {
  const guests = (teacherState && Array.isArray(teacherState.makeupGuests)) ? teacherState.makeupGuests : [];
  const g = guests.find(item => item && item.makeupId === makeupId);
  if (!g) return;
  const dispHomeDate = typeof formatDisplayDateFromKey === 'function'
    ? formatDisplayDateFromKey(g.homeDate || '')
    : (g.homeDate || '');
  openConfirmModal(
    t('tea_makeup_revoke_confirm_title'),
    t('tea_makeup_revoke_confirm_body', {
      name: g.fullName,
      id: g.studentId,
      homeClassId: g.homeClassId,
      homeDate: dispHomeDate
    }),
    t('tea_makeup_revoke_confirm_btn'),
    async () => { await teacherRevokeMakeupGuest(makeupId, g.studentId); }
  );
}

async function teacherRevokeMakeupGuest(makeupId, studentId) {
  const auth = getTeacherAuth();
  if (!auth || !selectedTeacherClassId || !makeupId) return false;
  const res = await callBackend(auth.apiUrl, {
    action: 'TEACHER_REVOKE_MAKEUP',
    teacherToken: auth.token,
    classId: selectedTeacherClassId,
    makeupId: makeupId,
    requestId: 'MKP_REV_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7)
  }, 1);
  if (res && res.ok) {
    teacherState = res;
    updateTeacherLiveCountersFromRoster();
    renderTeacherMakeupGuests();
    showStatus(t('tea_makeup_revoke_done', { id: studentId || makeupId }), 'warn', 'tea-session-inline-status');
    return true;
  } else {
    showStatus(formatServerMessage(res ? res.code : 'ERR_NETWORK', res ? res.params : {}, res ? res.message : ''), 'err', 'tea-session-inline-status');
    return false;
  }
}

let teaManualMakeupLookupState = null;

function openTeacherManualMakeupModal() {
  if (!selectedTeacherClassId) {
    showStatus(t('tea_select_class_first'), 'warn', 'tea-session-inline-status');
    return;
  }
  teaManualMakeupLookupState = null;
  const htmlBody = `
    <form id="form-tea-manual-makeup" class="manual-makeup-form" method="post" onsubmit="event.preventDefault();submitTeacherManualMakeupModal();">
      <div class="manual-makeup-field">
        <label for="inp-tea-makeup-sid">${escapeHtml(t('tea_manual_makeup_sid_label'))}</label>
        <div class="manual-makeup-lookup-row">
          <input type="text" id="inp-tea-makeup-sid" name="studentId" inputmode="numeric" autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck="false" enterkeyhint="search" placeholder="${escapeHtml(t('tea_manual_makeup_sid_placeholder'))}" oninput="onTeaManualMakeupSidInput()" onkeydown="onTeaManualMakeupSidKeydown(event)" />
          <button type="button" id="btn-tea-makeup-lookup" class="btn btn-outline btn-sm" onclick="lookupTeacherManualMakeupStudent()">${escapeHtml(t('tea_manual_makeup_lookup_btn'))}</button>
        </div>
        <div id="tea-makeup-lookup-result" class="manual-makeup-found hidden" role="status" aria-live="polite"></div>
      </div>

      <div id="tea-makeup-details-fields" class="manual-makeup-details hidden">
        <div class="manual-makeup-field">
          <label for="sel-tea-makeup-home">${escapeHtml(t('tea_manual_makeup_home_label'))}</label>
          <select id="sel-tea-makeup-home" name="homeClassId" onchange="onTeaManualMakeupHomeChange()"></select>
        </div>

        <div class="manual-makeup-field">
          <label for="sel-tea-makeup-date">${escapeHtml(t('tea_manual_makeup_date_label'))}</label>
          <select id="sel-tea-makeup-date" name="homeDate" onchange="onTeaManualMakeupDateChange()"></select>
        </div>

        <div id="tea-makeup-custom-date-wrap" class="manual-makeup-field hidden">
          <label for="inp-tea-makeup-custom-date">${escapeHtml(t('tea_manual_makeup_custom_date_label'))}</label>
          <input type="date" id="inp-tea-makeup-custom-date" name="customHomeDate" />
        </div>

        <fieldset class="manual-makeup-status-fieldset">
          <legend>${escapeHtml(t('tea_manual_makeup_status_legend'))}</legend>
          <div class="manual-makeup-radio-row">
            <label class="manual-makeup-radio-opt" for="rad-tea-makeup-p">
              <input type="radio" id="rad-tea-makeup-p" name="teaManualMakeupStatus" value="P" checked />
              <span>${escapeHtml(t('tea_manual_makeup_status_p'))}</span>
            </label>
            <label class="manual-makeup-radio-opt" for="rad-tea-makeup-l">
              <input type="radio" id="rad-tea-makeup-l" name="teaManualMakeupStatus" value="L" />
              <span>${escapeHtml(t('tea_manual_makeup_status_l'))}</span>
            </label>
          </div>
        </fieldset>

        <div class="manual-makeup-field">
          <label for="inp-tea-makeup-note">${escapeHtml(t('tea_manual_makeup_note_label'))}</label>
          <input type="text" id="inp-tea-makeup-note" name="note" maxlength="80" placeholder="${escapeHtml(t('tea_manual_makeup_note_placeholder'))}" />
        </div>
      </div>
    </form>
  `;

  openAppModal(
    t('tea_manual_makeup_title'),
    '',
    t('tea_manual_makeup_save_btn'),
    submitTeacherManualMakeupModal,
    { htmlBody, keepOpenOnConfirm: true }
  );
  const sidEl = document.getElementById('inp-tea-makeup-sid');
  if (sidEl && typeof sidEl.focus === 'function') {
    setTimeout(() => { try { sidEl.focus(); } catch (e) {} }, 20);
  }
}

function onTeaManualMakeupSidInput() {
  const sidEl = document.getElementById('inp-tea-makeup-sid');
  if (sidEl) sidEl.removeAttribute('aria-invalid');
  const modalStatus = document.getElementById('app-modal-inline-status');
  if (modalStatus) modalStatus.classList.add('hidden');
  if (teaManualMakeupLookupState && sidEl && sidEl.value.trim().toUpperCase() !== teaManualMakeupLookupState.studentId) {
    teaManualMakeupLookupState = null;
    const det = document.getElementById('tea-makeup-details-fields');
    const foundEl = document.getElementById('tea-makeup-lookup-result');
    if (det) det.classList.add('hidden');
    if (foundEl) foundEl.classList.add('hidden');
  }
}

function onTeaManualMakeupSidKeydown(event) {
  if (!event || event.key !== 'Enter') return;
  event.preventDefault();
  if (event.isComposing || event.keyCode === 229) return;
  lookupTeacherManualMakeupStudent();
}

async function lookupTeacherManualMakeupStudent() {
  const auth = getTeacherAuth();
  const sidEl = document.getElementById('inp-tea-makeup-sid');
  const btnLookup = document.getElementById('btn-tea-makeup-lookup');
  const foundEl = document.getElementById('tea-makeup-lookup-result');
  const detEl = document.getElementById('tea-makeup-details-fields');
  if (!auth || !selectedTeacherClassId || !sidEl) return;

  const sid = sidEl.value.trim().toUpperCase();
  if (!sid) {
    sidEl.setAttribute('aria-invalid', 'true');
    sidEl.focus();
    showStatus(t('tea_manual_makeup_need_lookup'), 'warn', 'app-modal-inline-status');
    return;
  }

  if (btnLookup) btnLookup.disabled = true;
  showStatus(t('tea_manual_makeup_searching'), 'warn', 'app-modal-inline-status');

  try {
    const res = await callBackend(auth.apiUrl, {
      action: 'TEACHER_LOOKUP_MAKEUP_STUDENT',
      teacherToken: auth.token,
      hostClassId: selectedTeacherClassId,
      studentId: sid
    }, 1);

    if (!res || !res.ok || !Array.isArray(res.homeClasses) || res.homeClasses.length === 0) {
      teaManualMakeupLookupState = null;
      sidEl.setAttribute('aria-invalid', 'true');
      if (detEl) detEl.classList.add('hidden');
      if (foundEl) foundEl.classList.add('hidden');
      showStatus(formatServerMessage(res ? res.code : 'ERR_NETWORK', res ? res.params : {}, res ? res.message : ''), 'err', 'app-modal-inline-status');
      return;
    }

    teaManualMakeupLookupState = res;
    sidEl.removeAttribute('aria-invalid');
    const modalStatus = document.getElementById('app-modal-inline-status');
    if (modalStatus) modalStatus.classList.add('hidden');

    if (foundEl) {
      foundEl.textContent = t('tea_manual_makeup_found', { name: res.fullName, id: res.studentId });
      foundEl.classList.remove('hidden');
    }

    const selHome = document.getElementById('sel-tea-makeup-home');
    if (selHome) {
      selHome.innerHTML = res.homeClasses.map(hc => {
        const diffTag = hc.sameGroup ? '' : ` (${t('tea_manual_makeup_diff_group_tag')})`;
        return `<option value="${escapeHtml(hc.classId)}">${escapeHtml(hc.classId + diffTag)}</option>`;
      }).join('');
    }
    if (detEl) detEl.classList.remove('hidden');
    onTeaManualMakeupHomeChange();
  } finally {
    if (btnLookup) btnLookup.disabled = false;
  }
}

function onTeaManualMakeupHomeChange() {
  if (!teaManualMakeupLookupState) return;
  const selHome = document.getElementById('sel-tea-makeup-home');
  const selDate = document.getElementById('sel-tea-makeup-date');
  if (!selHome || !selDate) return;

  const hc = (teaManualMakeupLookupState.homeClasses || []).find(c => c.classId === selHome.value) || teaManualMakeupLookupState.homeClasses[0];
  if (!hc) return;

  const opts = Array.isArray(hc.dateOptions) ? hc.dateOptions : [];
  const kindLabel = (k) => {
    if (k === 'AUTO' || k === 'AUTO_ABSENT') return t('tea_manual_makeup_date_auto');
    if (k === 'ABSENT') return t('tea_manual_makeup_date_absent');
    return t('tea_manual_makeup_date_upcoming');
  };

  selDate.innerHTML = opts.map(o => {
    const dispD = typeof formatDisplayDateFromKey === 'function' ? formatDisplayDateFromKey(o.date) : o.date;
    const lessonPart = o.lessonCode ? ` · ${o.lessonCode}` : '';
    return `<option value="${escapeHtml(o.date)}">${escapeHtml(dispD + lessonPart + ' — ' + kindLabel(o.kind))}</option>`;
  }).concat([
    `<option value="__CUSTOM__">${escapeHtml(t('tea_manual_makeup_date_custom_opt'))}</option>`
  ]).join('');

  if (hc.suggestedDate && opts.some(o => o.date === hc.suggestedDate)) {
    selDate.value = hc.suggestedDate;
  } else if (opts.length > 0) {
    selDate.value = opts[0].date;
  } else {
    selDate.value = '__CUSTOM__';
  }
  onTeaManualMakeupDateChange();
}

function onTeaManualMakeupDateChange() {
  const selDate = document.getElementById('sel-tea-makeup-date');
  const customWrap = document.getElementById('tea-makeup-custom-date-wrap');
  const customInp = document.getElementById('inp-tea-makeup-custom-date');
  if (!selDate || !customWrap) return;
  const isCustom = selDate.value === '__CUSTOM__';
  customWrap.classList.toggle('hidden', !isCustom);
  if (isCustom && customInp && !customInp.value) {
    customInp.value = (teaManualMakeupLookupState && teaManualMakeupLookupState.hostDate) || getTeacherClassroomToolDayKey_();
  }
}

async function submitTeacherManualMakeupModal() {
  const auth = getTeacherAuth();
  if (!auth || !selectedTeacherClassId) return;

  const sidEl = document.getElementById('inp-tea-makeup-sid');
  if (!teaManualMakeupLookupState) {
    if (sidEl && sidEl.value.trim()) {
      await lookupTeacherManualMakeupStudent();
    }
    if (!teaManualMakeupLookupState) {
      if (sidEl) {
        sidEl.setAttribute('aria-invalid', 'true');
        sidEl.focus();
      }
      showStatus(t('tea_manual_makeup_need_lookup'), 'warn', 'app-modal-inline-status');
      return;
    }
  }

  const selHome = document.getElementById('sel-tea-makeup-home');
  const selDate = document.getElementById('sel-tea-makeup-date');
  const customInp = document.getElementById('inp-tea-makeup-custom-date');
  const noteInp = document.getElementById('inp-tea-makeup-note');
  const statusRad = document.querySelector('input[name="teaManualMakeupStatus"]:checked');

  const homeClassId = selHome ? selHome.value : '';
  const homeDate = (selDate && selDate.value === '__CUSTOM__')
    ? (customInp ? customInp.value.trim() : '')
    : (selDate ? selDate.value.trim() : '');
  const statusVal = statusRad ? statusRad.value : 'P';
  const noteVal = noteInp ? noteInp.value.trim() : '';

  if (!homeClassId || !/^\d{4}-\d{2}-\d{2}$/.test(homeDate)) {
    showStatus(t('tea_manual_makeup_need_date'), 'warn', 'app-modal-inline-status');
    if (selDate) selDate.focus();
    return;
  }

  const studentId = teaManualMakeupLookupState.studentId;
  const fullName = teaManualMakeupLookupState.fullName || studentId;
  const res = await callBackend(auth.apiUrl, {
    action: 'TEACHER_MANUAL_MAKEUP',
    teacherToken: auth.token,
    classId: selectedTeacherClassId,
    studentId: studentId,
    homeClassId: homeClassId,
    homeDate: homeDate,
    status: statusVal,
    note: noteVal,
    requestId: 'MKP_MAN_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7)
  }, 1);

  if (res && res.ok) {
    teacherState = res;
    updateTeacherLiveCountersFromRoster();
    renderTeacherMakeupGuests();
    closeAppModal(true);
    const dispD = typeof formatDisplayDateFromKey === 'function' ? formatDisplayDateFromKey(homeDate) : homeDate;
    showStatus(t('tea_manual_makeup_saved', {
      status: statusVal,
      name: fullName,
      id: studentId,
      homeClassId: homeClassId,
      homeDate: dispD
    }), 'success', 'tea-session-inline-status');
  } else {
    showStatus(formatServerMessage(res ? res.code : 'ERR_NETWORK', res ? res.params : {}, res ? res.message : ''), 'err', 'app-modal-inline-status');
  }
}

function getTeacherClassroomToolDayKey_() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function shuffleIdsFisherYates_(ids) {
  const arr = ids.slice();
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

function loadClassSpotState_(classKey) {
  const key = 'cc_tea_spot_' + String(classKey || 'DEFAULT');
  const today = getTeacherClassroomToolDayKey_();
  try {
    const raw = safeGetLocal(key, '');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.dayKey === today) {
        return {
          currentId: String(parsed.currentId || ''),
          queueIds: Array.isArray(parsed.queueIds) ? parsed.queueIds.map(String) : [],
          cursor: typeof parsed.cursor === 'number' ? parsed.cursor : -1
        };
      }
    }
  } catch (e) {}
  return { currentId: '', queueIds: [], cursor: -1 };
}

function saveClassSpotState_(classKey, currentId, queueIds, cursor) {
  const key = 'cc_tea_spot_' + String(classKey || 'DEFAULT');
  safeSetLocal(key, JSON.stringify({
    dayKey: getTeacherClassroomToolDayKey_(),
    currentId: String(currentId || ''),
    queueIds: Array.isArray(queueIds) ? queueIds.map(String) : [],
    cursor: typeof cursor === 'number' ? cursor : 0
  }));
}

function loadClassGroupDraft_(classKey) {
  const key = 'cc_tea_grp_' + String(classKey || 'DEFAULT');
  const today = getTeacherClassroomToolDayKey_();
  try {
    const raw = safeGetLocal(key, '');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.dayKey === today && Array.isArray(parsed.groups)) {
        return {
          groups: parsed.groups,
          groupSize: Math.max(2, Number(parsed.groupSize || 4)),
          appliedGroupSize: Math.max(2, Number(parsed.appliedGroupSize || parsed.groupSize || 4))
        };
      }
    }
  } catch (e) {}
  return null;
}

function saveClassGroupDraft_(classKey, groups, groupSize, appliedGroupSize) {
  const key = 'cc_tea_grp_' + String(classKey || 'DEFAULT');
  safeSetLocal(key, JSON.stringify({
    dayKey: getTeacherClassroomToolDayKey_(),
    groups: Array.isArray(groups) ? groups : [],
    groupSize: Math.max(2, Number(groupSize || 4)),
    appliedGroupSize: Math.max(2, Number(appliedGroupSize || groupSize || 4))
  }));
}

function clearClassGroupDraft_(classKey) {
  safeRemoveLocal('cc_tea_grp_' + String(classKey || 'DEFAULT'));
}

function loadClassLeftEarlySet_(classKey) {
  const key = 'cc_tea_left_' + String(classKey || 'DEFAULT');
  const today = getTeacherClassroomToolDayKey_();
  try {
    const raw = safeGetLocal(key, '');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.dayKey === today && Array.isArray(parsed.ids)) {
        return new Set(parsed.ids.map(id => String(id || '').trim().toUpperCase()).filter(Boolean));
      }
    }
  } catch (e) {}
  return new Set();
}

function saveClassLeftEarlySet_(classKey, idSet) {
  const key = 'cc_tea_left_' + String(classKey || 'DEFAULT');
  const arr = Array.from(idSet || []).map(id => String(id || '').trim().toUpperCase()).filter(Boolean);
  if (arr.length === 0) {
    safeRemoveLocal(key);
    return;
  }
  safeSetLocal(key, JSON.stringify({
    dayKey: getTeacherClassroomToolDayKey_(),
    ids: arr
  }));
}

function toggleStudentLeftEarlyToday(studentId) {
  const sid = String(studentId || '').trim().toUpperCase();
  if (!sid) return false;
  const classKey = selectedTeacherClassId || 'DEFAULT';
  const set = loadClassLeftEarlySet_(classKey);
  let nowLeft = false;
  if (set.has(sid)) {
    set.delete(sid);
    nowLeft = false;
  } else {
    set.add(sid);
    nowLeft = true;
  }
  saveClassLeftEarlySet_(classKey, set);
  renderTeacherRoster();
  renderTeacherMakeupGuests();
  return nowLeft;
}

function cleanMakeupTimeStr_(rawVal) {
  const s = String(rawVal || '').trim();
  if (!s) return '';
  const m = s.match(/(?:T|\s|^)(\d{1,2}):(\d{2})(?::\d{2})?/);
  if (m) return `${m[1].padStart(2, '0')}:${m[2]}`;
  return '';
}

function getActivePresentMakeupGuests_(state) {
  const guests = (state && Array.isArray(state.makeupGuests)) ? state.makeupGuests : [];
  const out = [];
  const seen = new Set();
  guests.forEach(g => {
    if (!g || !g.studentId) return;
    if (g.state === 'REVOKED_TEACHER' || g.state === 'REVERTED_P2') return;
    const st = String(g.finalStatus || g.p1Status || '').trim().toUpperCase();
    if (st !== 'P' && st !== 'L') return;
    const sid = String(g.studentId).trim();
    const norm = sid.toUpperCase();
    if (!norm || seen.has(norm)) return;
    seen.add(norm);
    out.push({
      studentId: sid,
      fullName: String(g.fullName || sid).trim(),
      status: st,
      p1Status: g.p1Status || st,
      p2Status: g.p2Status || '',
      time: cleanMakeupTimeStr_(g.recordedAt),
      isMakeupGuest: true,
      makeupId: String(g.makeupId || ''),
      homeClassId: String(g.homeClassId || ''),
      homeDate: String(g.homeDate || ''),
      lessonCode: String(g.lessonCode || '')
    });
  });
  return out;
}

function getTeacherPresentParticipantsPool_(opts = {}) {
  const includeGuests = opts.includeGuests !== false;
  const excludeLeftEarly = opts.excludeLeftEarly !== false;
  const excludeMakeupElsewhere = opts.excludeMakeupElsewhere !== false;
  const list = (teacherState && teacherState.roster) || [];
  const p2Opened = Boolean(teacherState && teacherState.round2OpenedToday);
  const basePresent = typeof getFinalPresentStudentsPool === 'function'
    ? getFinalPresentStudentsPool(list, p2Opened)
    : list.filter(s => s.status === 'P' || s.status === 'L');
  const filteredBase = excludeMakeupElsewhere
    ? basePresent.filter(s => !getStudentMakeupCreditInfo_(s, p2Opened ? 'FINAL' : 'P1', p2Opened).isMakeup)
    : basePresent;
  const combined = filteredBase.slice();
  const seen = new Set(combined.map(s => String(s.studentId || '').trim().toUpperCase()));
  if (includeGuests) {
    getActivePresentMakeupGuests_(teacherState).forEach(g => {
      const norm = String(g.studentId || '').trim().toUpperCase();
      if (norm && !seen.has(norm)) {
        seen.add(norm);
        combined.push(g);
      }
    });
  }
  if (!excludeLeftEarly) return combined;
  const leftSet = loadClassLeftEarlySet_(selectedTeacherClassId || 'DEFAULT');
  if (leftSet.size === 0) return combined;
  return combined.filter(s => !leftSet.has(String(s.studentId || '').trim().toUpperCase()));
}

function resetRandomSpotCheck() {
  triggerRandomSpotCheck('RESET');
}

function markCurrentSpotStudentLeftEarly() {
  const classKey = selectedTeacherClassId || 'DEFAULT';
  const saved = loadClassSpotState_(classKey);
  if (!saved || !saved.currentId) return;
  const leftId = String(saved.currentId);
  const normLeftId = leftId.trim().toUpperCase();
  const list = (teacherState && teacherState.roster) || [];
  const guests = getActivePresentMakeupGuests_(teacherState);
  const allKnown = list.concat(guests);
  const st = allKnown.find(s => String(s.studentId || '').trim().toUpperCase() === normLeftId);
  const displayName = st ? formatProjectorDisplayName(st, allKnown) : leftId;

  const leftSet = loadClassLeftEarlySet_(classKey);
  leftSet.add(normLeftId);
  saveClassLeftEarlySet_(classKey, leftSet);
  renderTeacherRoster();
  renderTeacherMakeupGuests();

  const updatedPresent = getTeacherPresentParticipantsPool_({ includeGuests: true, excludeLeftEarly: true });
  const presentSet = new Set(updatedPresent.map(s => String(s.studentId)));
  const oldIdx = saved.queueIds.indexOf(leftId);
  const nextQueue = saved.queueIds.filter(id => String(id).trim().toUpperCase() !== normLeftId && presentSet.has(String(id)));
  if (updatedPresent.length === 0) {
    saveClassSpotState_(classKey, '', [], -1);
    closeAppModal(true);
  } else {
    const baseIdx = oldIdx >= 0 ? oldIdx : Math.max(0, saved.cursor);
    const finalQueue = nextQueue.length > 0
      ? nextQueue
      : shuffleIdsFisherYates_(updatedPresent.map(s => String(s.studentId)));
    const nextCursor = baseIdx < finalQueue.length ? baseIdx : 0;
    const nextId = finalQueue[nextCursor];
    saveClassSpotState_(classKey, nextId, finalQueue, nextCursor);
    triggerRandomSpotCheck('VIEW');
  }
  showStatus(t('tea_spot_left_msg', { name: displayName }), 'warn');
}

async function revokeCurrentSpotStudent() {
  const classKey = selectedTeacherClassId || 'DEFAULT';
  const saved = loadClassSpotState_(classKey);
  if (!saved || !saved.currentId) return;
  const revokedId = String(saved.currentId);
  const normRevokedId = revokedId.trim().toUpperCase();
  const list = (teacherState && teacherState.roster) || [];
  const guests = getActivePresentMakeupGuests_(teacherState);
  const allKnown = list.concat(guests);
  const p2Opened = Boolean(teacherState && teacherState.round2OpenedToday);
  const guestMatch = guests.find(g => String(g.studentId || '').trim().toUpperCase() === normRevokedId);
  const st = guestMatch || list.find(s => String(s.studentId || '').trim().toUpperCase() === normRevokedId);
  const displayName = st ? formatProjectorDisplayName(st, allKnown) : revokedId;
  const revBtn = document.getElementById('btn-spot-revoke');
  if (revBtn) {
    revBtn.disabled = true;
    revBtn.textContent = stripRemainingEmojis(t('tea_spot_revoke_busy'));
  }
  try {
    if (guestMatch && guestMatch.makeupId) {
      const ok = await teacherRevokeMakeupGuest(guestMatch.makeupId, guestMatch.studentId);
      if (!ok) {
        if (revBtn) revBtn.textContent = stripRemainingEmojis(t('tea_spot_revoke_btn'));
        return;
      }
    } else {
      await teacherManualMark(revokedId, '-', p2Opened ? 'P2' : 'P1');
    }
    const updatedPresent = getTeacherPresentParticipantsPool_({ includeGuests: true, excludeLeftEarly: true });
    const presentSet = new Set(updatedPresent.map(s => String(s.studentId)));
    if (presentSet.has(revokedId)) {
      if (revBtn) revBtn.textContent = stripRemainingEmojis(t('tea_spot_revoke_btn'));
      return;
    }
    const oldIdx = saved.queueIds.indexOf(revokedId);
    const nextQueue = saved.queueIds.filter(id => String(id) !== revokedId && presentSet.has(String(id)));
    if (updatedPresent.length === 0) {
      saveClassSpotState_(classKey, '', [], -1);
      closeAppModal(true);
    } else {
      const baseIdx = oldIdx >= 0 ? oldIdx : Math.max(0, saved.cursor);
      const finalQueue = nextQueue.length > 0
        ? nextQueue
        : shuffleIdsFisherYates_(updatedPresent.map(s => String(s.studentId)));
      const nextCursor = baseIdx < finalQueue.length ? baseIdx : 0;
      const nextId = finalQueue[nextCursor];
      saveClassSpotState_(classKey, nextId, finalQueue, nextCursor);
      triggerRandomSpotCheck('VIEW');
    }
    if (!guestMatch) {
      showStatus(t('tea_spot_revoked_msg', { name: displayName }), 'warn');
    }
  } finally {
    if (revBtn) revBtn.disabled = false;
  }
}

function triggerRandomSpotCheck(actionMode = 'VIEW') {
  const list = (teacherState && teacherState.roster) || [];
  const guests = getActivePresentMakeupGuests_(teacherState);
  const allKnown = list.concat(guests);
  const p2Opened = Boolean(teacherState && teacherState.round2OpenedToday);
  const checkedIn = getTeacherPresentParticipantsPool_({ includeGuests: true, excludeLeftEarly: true });
  if (checkedIn.length === 0) {
    const anyPresentBeforeLeft = getTeacherPresentParticipantsPool_({ includeGuests: true, excludeLeftEarly: false });
    showStatus(t(anyPresentBeforeLeft.length > 0 ? 'tea_grp_none_remaining' : 'tea_spot_none'), 'warn');
    return;
  }

  const classKey = selectedTeacherClassId || 'DEFAULT';
  const presentMap = {};
  const presentIds = [];
  checkedIn.forEach(s => {
    const sid = String(s.studentId);
    presentMap[sid] = s;
    presentIds.push(sid);
  });

  const saved = loadClassSpotState_(classKey);
  let queueIds = saved.queueIds.filter(id => Boolean(presentMap[id]));
  let cursor = saved.cursor;

  const missingIds = presentIds.filter(id => queueIds.indexOf(id) === -1);
  if (missingIds.length > 0) {
    queueIds = queueIds.concat(shuffleIdsFisherYates_(missingIds));
  }

  if (actionMode === 'RESET' || queueIds.length === 0) {
    queueIds = shuffleIdsFisherYates_(presentIds);
    cursor = 0;
  } else if (actionMode === 'NEXT' || actionMode === true) {
    const curIdx = saved.currentId ? queueIds.indexOf(saved.currentId) : cursor;
    const nextIdx = curIdx + 1;
    if (nextIdx >= queueIds.length) {
      queueIds = shuffleIdsFisherYates_(presentIds);
      cursor = 0;
    } else {
      cursor = nextIdx;
    }
  } else {
    const existingIdx = saved.currentId ? queueIds.indexOf(saved.currentId) : -1;
    if (existingIdx !== -1) {
      cursor = existingIdx;
    } else {
      cursor = (cursor >= 0 && cursor < queueIds.length) ? cursor : 0;
    }
  }

  const pickedId = queueIds[cursor] || presentIds[0];
  const pick = presentMap[pickedId] || checkedIn[0];
  saveClassSpotState_(classKey, String(pick.studentId), queueIds, cursor);

  const displayName = formatProjectorDisplayName(pick, allKnown);
  const totalPresent = presentIds.length;
  const calledCount = Math.min(totalPresent, Math.max(1, cursor + 1));
  const effectiveStatus = pick.isMakeupGuest
    ? (pick.status || 'P')
    : (typeof getStudentEffectiveFinalStatus === 'function'
        ? getStudentEffectiveFinalStatus(pick, p2Opened)
        : pick.status);
  const displayTime = pick.isMakeupGuest
    ? (pick.time || 'N/A')
    : (p2Opened ? (pick.p2Time || pick.p1Time || pick.time || 'N/A') : (pick.time || 'N/A'));
  const guestTagHtml = pick.isMakeupGuest
    ? `<div class="spot-call-guest-tag">${escapeHtml(t('tea_spot_guest_tag', { homeClassId: pick.homeClassId || '' }))}</div>`
    : '';

  const htmlBody = `
    <div class="spot-call-card">
      <div class="spot-call-top">
        <span class="spot-call-counter">${escapeHtml(t('tea_spot_called_hdr', { called: calledCount, total: totalPresent }))}</span>
        <span class="status-pill st-${escapeHtml(effectiveStatus)}">${escapeHtml(effectiveStatus)}</span>
      </div>
      <div class="spot-call-name">${escapeHtml(displayName)}</div>
      ${guestTagHtml}
      <div class="spot-call-meta">${escapeHtml(t('tea_spot_meta', { status: effectiveStatus, time: displayTime }))}</div>
      <div class="spot-call-revoke-row">
        <button type="button" id="btn-spot-left" class="btn btn-outline btn-sm" onclick="markCurrentSpotStudentLeftEarly()">
          ${escapeHtml(t('tea_spot_left_btn'))}
        </button>
        <button type="button" id="btn-spot-revoke" class="btn btn-outline-danger btn-sm" onclick="revokeCurrentSpotStudent()">
          ${escapeHtml(t('tea_spot_revoke_btn'))}
        </button>
      </div>
    </div>
  `;

  openAppModal(
    t('tea_spot_modal_title'),
    '',
    t('tea_spot_next_btn'),
    () => {
      triggerRandomSpotCheck('NEXT');
    },
    {
      htmlBody: htmlBody,
      confirmClass: 'btn btn-primary',
      instantConfirm: true,
      keepOpenOnConfirm: true,
      extraLabel: t('tea_spot_reset_btn'),
      extraClass: 'btn btn-outline',
      keepOpenOnExtra: true,
      onExtra: () => {
        resetRandomSpotCheck();
        if (typeof pulseButtonConfirm === 'function') {
          pulseButtonConfirm('app-modal-extra', '', 'neutral', 320);
        }
      }
    }
  );
}

function deriveActiveSessionDayMeta() {
  const ses = teacherState && teacherState.activeSession;
  if (!ses || !ses.sessionId) return null;
  if (selectedTeacherClassId && ses.classId && ses.classId !== selectedTeacherClassId) return null;

  let dayKey = '';
  let dateStr = '';
  const pad2 = n => String(n).padStart(2, '0');

  if (ses.openedAtMs && Number(ses.openedAtMs) > 0) {
    const d = new Date(Number(ses.openedAtMs));
    if (!isNaN(d.getTime())) {
      const yyyy = d.getFullYear();
      const mm = pad2(d.getMonth() + 1);
      const dd = pad2(d.getDate());
      dayKey = `${yyyy}-${mm}-${dd}`;
      dateStr = `${dd}/${mm}/${yyyy}`;
    }
  }

  if (!dayKey) {
    const mSes = String(ses.sessionId).match(/_(\d{4})(\d{2})(\d{2})_/);
    if (mSes) {
      dayKey = `${mSes[1]}-${mSes[2]}-${mSes[3]}`;
      dateStr = `${mSes[3]}/${mSes[2]}/${mSes[1]}`;
    }
  }

  if (!dayKey) {
    dayKey = ses.sessionLabel || ses.sessionId;
    dateStr = dayKey;
  }

  return {
    dayKey: dayKey,
    date: dateStr || dayKey,
    label: ses.sessionLabel || '',
    sessionId: ses.sessionId || ''
  };
}

function getEffectiveStudentHistory(st) {
  const rawHist = (st && st.attendanceStats && Array.isArray(st.attendanceStats.history))
    ? st.attendanceStats.history.slice()
    : [];

  const activeCfg = (teacherState && Array.isArray(teacherState.classes))
    ? teacherState.classes.find(c => c && c.classId === selectedTeacherClassId)
    : null;
  const courseDates = (selectedTeacherClassId && typeof getClassCourseSessionDates === 'function')
    ? getClassCourseSessionDates(selectedTeacherClassId, activeCfg ? activeCfg.scheduleInfo : null)
    : [];
  const allowedSheetSet = new Set(courseDates.map(cd => cd.dayKey));
  const hasSheetSchedule = allowedSheetSet.size > 0;

  const ses = teacherState && teacherState.activeSession;
  const isSesOpen = Boolean(ses && ses.isOpen);
  const activeMeta = deriveActiveSessionDayMeta();
  const openDayKey = (isSesOpen && activeMeta) ? activeMeta.dayKey : '';

  const hist = hasSheetSchedule
    ? rawHist.filter(h => h && h.dayKey && (allowedSheetSet.has(h.dayKey) || h.dayKey === openDayKey))
    : rawHist;

  if (activeMeta && activeMeta.dayKey) {
    const isAllowed = isSesOpen || !hasSheetSchedule || allowedSheetSet.has(activeMeta.dayKey);
    if (isAllowed) {
      const exists = hist.some(h => h && h.dayKey === activeMeta.dayKey);
      if (!exists) {
        hist.push({
          dayKey: activeMeta.dayKey,
          date: activeMeta.date,
          label: activeMeta.label,
          sessionId: activeMeta.sessionId,
          status: (st && st.status) ? st.status : '-'
        });
      }
    }
  }
  return hist;
}

let historyModalCalendarYear = new Date().getFullYear();
let historyModalCalendarMonth = new Date().getMonth() + 1;
let historyModalSelectedDayKey = '';

function collectClassSessionDaysFromRoster() {
  const list = (teacherState && teacherState.roster) || [];
  const dayMap = {};
  list.forEach(st => {
    const hist = getEffectiveStudentHistory(st);
    hist.forEach(h => {
      if (!h || !h.dayKey) return;
      if (!dayMap[h.dayKey]) {
        const mIso = String(h.dayKey).match(/^(\d{4})-(\d{2})-(\d{2})$/);
        const shortDate = mIso ? `${mIso[3]}/${mIso[2]}` : (h.date || h.dayKey).slice(0, 5);
        dayMap[h.dayKey] = {
          dayKey: h.dayKey,
          date: h.date || h.dayKey,
          shortDate: shortDate,
          label: h.label || '',
          sessionId: h.sessionId || '',
          P: 0,
          L: 0,
          E: 0,
          A: 0,
          total: 0
        };
      }
      const dObj = dayMap[h.dayKey];
      const curSt = h.status === 'OPEN' ? '-' : (h.status || '-');
      dObj.total++;
      if (curSt === 'P') dObj.P++;
      else if (curSt === 'L') dObj.L++;
      else if (curSt === 'E') dObj.E++;
      else dObj.A++;
    });
  });
  return Object.values(dayMap).sort((a, b) => b.dayKey.localeCompare(a.dayKey));
}

function renderTeacherCourseProgressStrip(activeCfg, ses) {
  const stripEl = document.getElementById('tea-course-progress-strip');
  if (!stripEl) return;

  if (!activeCfg || !activeCfg.classId) {
    stripEl.classList.add('hidden');
    stripEl.innerHTML = '';
    return;
  }

  const recordedDays = collectClassSessionDaysFromRoster();
  const recordedMap = {};
  recordedDays.forEach(d => {
    recordedMap[d.dayKey] = d;
  });

  const activeMeta = (ses && ses.isOpen) ? deriveActiveSessionDayMeta() : null;
  const openDayKey = activeMeta ? activeMeta.dayKey : '';

  const courseSchedule = typeof getClassCourseSessionDates === 'function'
    ? getClassCourseSessionDates(activeCfg.classId, activeCfg.scheduleInfo)
    : [];

  const mergedByKey = {};
  courseSchedule.forEach(item => {
    mergedByKey[item.dayKey] = {
      dayKey: item.dayKey,
      displayDate: item.displayDate,
      shortDate: item.shortDate,
      isScheduled: true,
      recorded: recordedMap[item.dayKey] || null
    };
  });

  // Only merge non-sheet dates if the class has no Sheet schedule OR if the session is currently open right now
  recordedDays.forEach(rec => {
    if (!mergedByKey[rec.dayKey] && (courseSchedule.length === 0 || rec.dayKey === openDayKey)) {
      mergedByKey[rec.dayKey] = {
        dayKey: rec.dayKey,
        displayDate: rec.date,
        shortDate: rec.shortDate,
        isScheduled: false,
        recorded: rec
      };
    }
  });

  const allSessionItems = Object.values(mergedByKey).sort((a, b) => a.dayKey.localeCompare(b.dayKey));
  if (allSessionItems.length === 0) {
    stripEl.classList.add('hidden');
    stripEl.innerHTML = '';
    return;
  }

  const todayKey = getTodayDateKey();
  let completedCount = 0;
  let activeOrUpcomingCount = 0;

  allSessionItems.forEach((item) => {
    item.isOpenNow = (item.dayKey === openDayKey);
    item.isDone = Boolean(item.recorded) && !item.isOpenNow;
    item.isSkippedPast = !item.isDone && !item.isOpenNow && item.dayKey < todayKey;
    item.isMakeUp = Boolean(item.recorded) && !item.isScheduled && courseSchedule.length > 0;

    if (item.isSkippedPast) {
      item.sessionNumber = null;
    } else {
      activeOrUpcomingCount++;
      item.sessionNumber = activeOrUpcomingCount;
    }

    if (item.isDone || item.isOpenNow) {
      completedCount++;
    }
  });

  const totalSessions = Math.max(completedCount, activeOrUpcomingCount);
  const pct = totalSessions > 0 ? Math.min(100, Math.round((completedCount / totalSessions) * 100)) : 0;

  stripEl.innerHTML = `
    <div class="course-progress-header">
      <div class="course-progress-title">
        <span>${escapeHtml(t('tea_progress_title'))} <strong>${completedCount} / ${totalSessions}</strong> ${escapeHtml(t('tea_progress_unit'))}</span>
        <div class="course-progress-bar-track">
          <div class="course-progress-bar-fill"></div>
        </div>
      </div>
    </div>
  `;
  const fillEl = stripEl.querySelector && stripEl.querySelector('.course-progress-bar-fill');
  if (fillEl && fillEl.style) fillEl.style.width = pct + '%';
  stripEl.classList.remove('hidden');
}

function refreshHistoryModalDateOptionsIfNeeded() {
  const days = collectClassSessionDaysFromRoster();
  if (days.length === 0) return;

  const hasCurrent = Boolean(historyModalSelectedDayKey) && days.some(d => d.dayKey === historyModalSelectedDayKey);
  if (!hasCurrent) {
    historyModalSelectedDayKey = days[0].dayKey;
  }
}

function openAttendanceHistoryManagerModal(initialDayKey) {
  const list = (teacherState && teacherState.roster) || [];
  if (!selectedTeacherClassId || list.length === 0) {
    showStatus(t('tea_select_class_first'), 'warn');
    return;
  }

  const days = collectClassSessionDaysFromRoster();
  const hasInitial = initialDayKey && days.some(d => d.dayKey === initialDayKey);
  const defaultDayKey = hasInitial ? initialDayKey : (days.length > 0 ? days[0].dayKey : 'ALL');
  historyModalSelectedDayKey = defaultDayKey;

  const refKey = defaultDayKey !== 'ALL' ? defaultDayKey : (days.length > 0 ? days[0].dayKey : getTodayDateKey());
  const mRef = String(refKey).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (mRef) {
    historyModalCalendarYear = parseInt(mRef[1], 10);
    historyModalCalendarMonth = parseInt(mRef[2], 10);
  } else {
    const now = new Date();
    historyModalCalendarYear = now.getFullYear();
    historyModalCalendarMonth = now.getMonth() + 1;
  }

  const htmlBody = `
    <div id="hist-calendar-box" class="hist-calendar-card"></div>
    <div class="hist-controls-stack">
      <div class="hist-search-row">
        <input type="text" id="inp-hist-search" class="hist-search-input" aria-label="${escapeHtml(t('aria_roster_search'))}" oninput="renderHistoryModalList()" placeholder="${escapeHtml(t('tea_hist_search_placeholder'))}" />
      </div>
      <div id="hist-selected-day-summary" class="hist-day-summary-bar"></div>
    </div>
    <div id="hist-modal-rows" class="past-ses-list"></div>
  `;

  openAppModal(
    t('tea_hist_modal_title', { classId: selectedTeacherClassId }),
    '',
    '',
    null,
    {
      wide: true,
      htmlBody: htmlBody,
      hideConfirm: true
    }
  );

  renderHistoryCalendarWidget();
  renderHistoryModalList();

  // If full attendanceStats history was not yet loaded in cache, trigger a fresh sync in the background
  if (!list[0] || !list[0].attendanceStats || !Array.isArray(list[0].attendanceStats.history)) {
    const rowsEl = document.getElementById('hist-modal-rows');
    if (rowsEl) {
      rowsEl.innerHTML = `<div class="history-loading">${escapeHtml(t('tea_hist_loading'))}</div>`;
    }
    refreshTeacherState(true);
  }
}

function changeHistoryCalendarMonth(delta) {
  let m = historyModalCalendarMonth + Number(delta || 0);
  let y = historyModalCalendarYear;
  if (m < 1) {
    m = 12;
    y--;
  } else if (m > 12) {
    m = 1;
    y++;
  }
  historyModalCalendarYear = y;
  historyModalCalendarMonth = m;
  renderHistoryCalendarWidget();
}

function selectHistoryCalendarDay(dayKey) {
  historyModalSelectedDayKey = dayKey || 'ALL';
  if (dayKey && dayKey !== 'ALL') {
    const m = String(dayKey).match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (m) {
      historyModalCalendarYear = parseInt(m[1], 10);
      historyModalCalendarMonth = parseInt(m[2], 10);
    }
  }
  renderHistoryCalendarWidget();
  renderHistoryModalList();
}

function renderHistoryCalendarWidget() {
  const calBox = document.getElementById('hist-calendar-box');
  if (!calBox) return;

  const selectedDayKey = historyModalSelectedDayKey || 'ALL';

  const days = collectClassSessionDaysFromRoster();
  const recordedMap = {};
  days.forEach(d => {
    recordedMap[d.dayKey] = d;
  });

  const activeCfg = (teacherState && Array.isArray(teacherState.classes))
    ? teacherState.classes.find(c => c && c.classId === selectedTeacherClassId)
    : null;
  const courseDates = typeof getClassCourseSessionDates === 'function'
    ? getClassCourseSessionDates(selectedTeacherClassId, activeCfg ? activeCfg.scheduleInfo : null)
    : [];
  const scheduledMap = {};
  courseDates.forEach(cd => {
    scheduledMap[cd.dayKey] = cd;
  });

  const activeMeta = (teacherState && teacherState.activeSession && teacherState.activeSession.isOpen)
    ? deriveActiveSessionDayMeta()
    : null;
  const openDayKey = activeMeta ? activeMeta.dayKey : '';
  const todayKey = getTodayDateKey();

  // Compute dynamic session numbers across both scheduled and make-up sessions
  const allKeysMap = {};
  courseDates.forEach(cd => { allKeysMap[cd.dayKey] = true; });
  days.forEach(d => { allKeysMap[d.dayKey] = true; });
  const sortedAllKeys = Object.keys(allKeysMap).sort((a, b) => a.localeCompare(b));
  const dynamicSesNumByDay = {};
  let runningSesNum = 0;
  sortedAllKeys.forEach(k => {
    const hasRec = Boolean(recordedMap[k]) || (k === openDayKey);
    const isSkippedPast = !hasRec && k < todayKey;
    if (!isSkippedPast) {
      runningSesNum++;
      dynamicSesNumByDay[k] = runningSesNum;
    }
  });

  const yr = historyModalCalendarYear;
  const mo = historyModalCalendarMonth;
  const monthNames = t('tea_hist_months').split('|');
  const monthTitle = t('tea_hist_month_title_fmt', { month: monthNames[mo - 1] || '', year: yr });

  const weekdays = t('tea_hist_weekdays').split('|');
  const weekdayHeaderHtml = weekdays.map(w => `<div class="hist-cal-weekday">${escapeHtml(w)}</div>`).join('');

  const firstDate = new Date(yr, mo - 1, 1);
  const daysInMonth = new Date(yr, mo, 0).getDate();
  // Convert Sunday (0) .. Saturday (6) to Monday-first (0..6)
  const startOffset = (firstDate.getDay() + 6) % 7;

  const cells = [];
  for (let i = 0; i < startOffset; i++) {
    cells.push(`<div class="hist-cal-cell cal-empty"></div>`);
  }

  for (let d = 1; d <= daysInMonth; d++) {
    const dd = String(d).padStart(2, '0');
    const mm = String(mo).padStart(2, '0');
    const dayKey = `${yr}-${mm}-${dd}`;
    const rec = recordedMap[dayKey] || null;
    const sched = scheduledMap[dayKey] || null;
    const isSelected = (selectedDayKey === dayKey);
    const isOpenNow = (dayKey === openDayKey);
    const sesNum = dynamicSesNumByDay[dayKey] || (sched ? sched.sessionNumber : null);

    if (rec || isOpenNow) {
      const pPlusL = rec ? (rec.P + rec.L) : 0;
      const tot = rec ? rec.total : 0;
      const dotClass = isOpenNow ? 'chip-dot dot-open' : 'chip-dot dot-done';
      const cellClass = [
        'hist-cal-cell',
        isOpenNow ? 'cal-day-open' : 'cal-day-done',
        isSelected ? 'cal-day-selected' : ''
      ].filter(Boolean).join(' ');
      const doneTitle = t('tea_hist_cell_done_title', {
        num: sesNum || '',
        date: getUiLang_() === 'en' ? dayKey : `${dd}/${mm}/${yr}`,
        present: pPlusL,
        total: tot
      });
      cells.push(`
        <button type="button" class="${cellClass}" onclick="selectHistoryCalendarDay('${escapeJsArg(dayKey)}')" title="${escapeHtml(doneTitle)}">
          <div class="cal-day-top">
            <span class="cal-day-num">${d}</span>
            <span class="${dotClass}"></span>
          </div>
          <div class="cal-day-meta">${pPlusL}/${tot}</div>
        </button>
      `);
    } else if (sched) {
      const isPastOff = dayKey < todayKey;
      if (isPastOff) {
        cells.push(`
          <div class="hist-cal-cell cal-day-skipped" title="${escapeHtml(t('tea_hist_cell_off_title', { date: sched.displayDate }))}">
            <div class="cal-day-top">
              <span class="cal-day-num">${d}</span>
              <span class="chip-dot dot-skipped"></span>
            </div>
            <div class="cal-day-meta">${escapeHtml(t('tea_hist_off'))}</div>
          </div>
        `);
      } else {
        cells.push(`
          <div class="hist-cal-cell cal-day-scheduled" title="${escapeHtml(t('tea_hist_cell_sched_title', { num: sesNum, date: sched.displayDate }))}">
            <div class="cal-day-top">
              <span class="cal-day-num">${d}</span>
              <span class="chip-dot dot-upcoming"></span>
            </div>
            <div class="cal-day-meta">B${sesNum}</div>
          </div>
        `);
      }
    } else {
      cells.push(`
        <div class="hist-cal-cell">
          <div class="cal-day-top"><span class="cal-day-num">${d}</span></div>
        </div>
      `);
    }
  }

  calBox.innerHTML = `
    <div class="hist-cal-toolbar">
      <div class="hist-cal-nav">
        <button type="button" class="btn btn-outline btn-sm hist-cal-nav-btn" onclick="changeHistoryCalendarMonth(-1)">&lsaquo;</button>
        <span class="hist-cal-month-title">${escapeHtml(monthTitle)}</span>
        <button type="button" class="btn btn-outline btn-sm hist-cal-nav-btn" onclick="changeHistoryCalendarMonth(1)">&rsaquo;</button>
      </div>
      <div class="hist-cal-legend">
        <span><span class="chip-dot dot-done"></span>${escapeHtml(t('tea_hist_legend_done'))}</span>
        <span><span class="chip-dot dot-upcoming"></span>${escapeHtml(t('tea_hist_legend_sched'))}</span>
      </div>
    </div>
    <div class="hist-cal-grid">
      ${weekdayHeaderHtml}
      ${cells.join('')}
    </div>
  `;
}

function renderHistoryModalList() {
  const container = document.getElementById('hist-modal-rows');
  if (!container) return;
  const searchEl = document.getElementById('inp-hist-search');
  const summaryBar = document.getElementById('hist-selected-day-summary');
  const selectedDayKey = historyModalSelectedDayKey || 'ALL';
  const query = searchEl ? foldSearchText(searchEl.value) : '';

  const list = (teacherState && teacherState.roster) || [];
  const days = collectClassSessionDaysFromRoster();
  if (days.length === 0) {
    if (summaryBar) summaryBar.innerHTML = '';
    container.innerHTML = `<div class="empty-state-msg empty-state-compact">${escapeHtml(t('tea_hist_empty'))}</div>`;
    return;
  }

  if (summaryBar) {
    if (selectedDayKey !== 'ALL') {
      const dObj = days.find(d => d.dayKey === selectedDayKey);
      if (dObj) {
        summaryBar.innerHTML = `
          <span><strong>${escapeHtml(dObj.date)}</strong></span>
          <span>${escapeHtml(t('stu_att_p'))} (P): <strong class="stat-val-p">${dObj.P}</strong></span>
          <span>${escapeHtml(t('stu_att_l'))} (L): <strong class="stat-val-l">${dObj.L}</strong></span>
          <span>${escapeHtml(t('stu_att_e'))} (E): <strong class="stat-val-e">${dObj.E}</strong></span>
          <span>${escapeHtml(t('stu_att_a'))} (-): <strong class="stat-val-a">${dObj.A}</strong></span>
        `;
        summaryBar.classList.remove('hidden');
      } else {
        summaryBar.classList.add('hidden');
      }
    } else {
      summaryBar.innerHTML = `
        <span><strong>${escapeHtml(t('tea_hist_showing_all', { count: days.length }))}</strong></span>
      `;
      summaryBar.classList.remove('hidden');
    }
  }

  const matchedStudents = list.filter(st =>
    !query || foldSearchText(st.fullName).includes(query) || foldSearchText(st.studentId).includes(query)
  );

  const items = [];
  matchedStudents.forEach(st => {
    const hist = getEffectiveStudentHistory(st).slice().reverse();
    hist.forEach(h => {
      if (!h || !h.dayKey) return;
      if (selectedDayKey !== 'ALL' && h.dayKey !== selectedDayKey) return;
      const curSt = h.status === 'OPEN' ? '-' : (h.status || '-');
      items.push({
        studentId: st.studentId,
        fullName: formatProjectorDisplayName(st, list),
        dayKey: h.dayKey,
        date: h.date || h.dayKey,
        label: h.label || '',
        sessionId: h.sessionId || '',
        status: curSt
      });
    });
  });

  if (selectedDayKey === 'ALL' && !query) {
    const rank = { '-': 0, 'E': 1, 'L': 2, 'P': 3 };
    items.sort((a, b) => {
      const ra = rank[a.status] !== undefined ? rank[a.status] : 4;
      const rb = rank[b.status] !== undefined ? rank[b.status] : 4;
      if (ra !== rb) return ra - rb;
      return b.dayKey.localeCompare(a.dayKey);
    });
  }

  if (items.length === 0) {
    container.innerHTML = `<div class="empty-state-msg empty-state-compact">${escapeHtml(t('tea_hist_no_match'))}</div>`;
    return;
  }

  const nowHistPulseTs = Date.now();
  const activeHistPulse = (lastPulsedManualMark && lastPulsedManualMark.dayKey && nowHistPulseTs < lastPulsedManualMark.expiresAt)
    ? lastPulsedManualMark
    : null;

  container.innerHTML = items.map(item => {
    const rowDomId = `${escapeHtml(item.studentId)}_${escapeHtml(item.dayKey)}`;
    const safeSid = escapeJsArg(item.studentId);
    const safeName = escapeJsArg(item.fullName);
    const safeDayKey = escapeJsArg(item.dayKey);
    const safeDate = escapeJsArg(item.date);
    const safeSesId = escapeJsArg(item.sessionId);
    const curSt = escapeJsArg(item.status);
    const isHistRowPulsing = Boolean(
      activeHistPulse &&
      activeHistPulse.studentId === item.studentId &&
      activeHistPulse.dayKey === item.dayKey
    );
    const hPulseP = isHistRowPulsing && activeHistPulse.status === 'P' ? 'mark-pulse-P' : '';
    const hPulseL = isHistRowPulsing && activeHistPulse.status === 'L' ? 'mark-pulse-L' : '';
    const hPulseE = isHistRowPulsing && activeHistPulse.status === 'E' ? 'mark-pulse-E' : '';
    const hPulseDash = isHistRowPulsing && activeHistPulse.status === '-' ? 'mark-pulse-dash' : '';

    return `
      <div class="past-ses-row" id="past-row-${rowDomId}">
        <div class="past-ses-row-main">
          <div class="past-ses-info">
            <strong>${escapeHtml(item.fullName)}</strong>
            <span class="past-ses-date">${escapeHtml(item.date)}</span>
            <span id="past-pill-${rowDomId}" class="status-pill st-${curSt}">${escapeHtml(curSt)}</span>
          </div>
          <div class="past-ses-actions">
            <button type="button" class="btn btn-outline btn-sm ${curSt === 'P' ? 'btn-mark-active-P' : ''} ${hPulseP}" onclick="promptPastSessionConfirm('${safeSid}','${safeName}','${safeDayKey}','${safeDate}','${safeSesId}','${curSt}','P')">P</button>
            <button type="button" class="btn btn-outline btn-sm ${curSt === 'L' ? 'btn-mark-active-L' : ''} ${hPulseL}" onclick="promptPastSessionConfirm('${safeSid}','${safeName}','${safeDayKey}','${safeDate}','${safeSesId}','${curSt}','L')">L</button>
            <button type="button" class="btn btn-outline btn-sm ${curSt === 'E' ? 'btn-mark-active-E' : ''} ${hPulseE}" onclick="promptPastSessionConfirm('${safeSid}','${safeName}','${safeDayKey}','${safeDate}','${safeSesId}','${curSt}','E')">E</button>
            <button type="button" class="btn btn-outline btn-sm ${curSt === '-' ? 'btn-mark-active--' : ''} ${hPulseDash}" onclick="promptPastSessionConfirm('${safeSid}','${safeName}','${safeDayKey}','${safeDate}','${safeSesId}','${curSt}','-')">-</button>
          </div>
        </div>
      </div>
    `;
  }).join('');
}

function promptPastSessionConfirm(studentId, fullName, dayKey, dateLabel, sessionId, oldStatus, newStatus) {
  if (oldStatus === newStatus) return;
  const targetClassId = getActiveTeacherClassSelection_();
  openConfirmModal(
    t('tea_past_confirm_title'),
    t('tea_past_confirm_body', { date: dateLabel, name: fullName, oldSt: oldStatus, newSt: newStatus }),
    t('tea_past_confirm_btn'),
    async () => {
      await teacherMarkPastSession(studentId, dayKey, sessionId, newStatus, targetClassId);
    },
    {
      busyLabel: t('tea_past_confirm_busy')
    }
  );
}

async function teacherMarkPastSession(studentId, dayKey, sessionId, newStatus, explicitClassId = '') {
  const auth = getTeacherAuth();
  if (!auth) {
    closeAppModal(true);
    handleExpiredTeacherAuthIfDashboardVisible_();
    return;
  }
  const classId = explicitClassId || getActiveTeacherClassSelection_();
  if (!classId || !studentId) return;

  const rowDomId = `${studentId}_${dayKey}`;
  const sidUpper = String(studentId || '').trim().toUpperCase();
  const localMarksKey = `cc_stu_att_marks_${sidUpper}_${classId}`;
  const prevLocalMarksRaw = safeGetLocal(localMarksKey, null);

  let targetRosterRow = null;
  let prevRosterStatus = undefined;
  let targetHistItem = null;
  let prevHistStatus = undefined;
  if (teacherState && Array.isArray(teacherState.roster)) {
    targetRosterRow = teacherState.roster.find(r => r && r.studentId === studentId) || null;
    if (targetRosterRow) {
      prevRosterStatus = targetRosterRow.status;
      if (targetRosterRow.attendanceStats && Array.isArray(targetRosterRow.attendanceStats.history)) {
        targetHistItem = targetRosterRow.attendanceStats.history.find(h => h && h.dayKey === dayKey) || null;
        if (targetHistItem) prevHistStatus = targetHistItem.status;
      }
    }
  }

  lastPulsedManualMark = {
    studentId: studentId,
    status: newStatus,
    dayKey: dayKey,
    expiresAt: Date.now() + 680
  };
  if (navigator.vibrate) {
    try {
      navigator.vibrate(newStatus === 'L' ? [35, 45, 35] : 25);
    } catch (e) {}
  }

  // Instant 0.01s visual update inside the modal & local teacherState
  const pillEl = document.getElementById(`past-pill-${rowDomId}`);
  if (pillEl) {
    pillEl.className = `status-pill st-${newStatus}`;
    pillEl.textContent = newStatus;
  }

  if (teacherState && Array.isArray(teacherState.roster)) {
    if (targetRosterRow) {
      const activeMeta = deriveActiveSessionDayMeta();
      if (activeMeta && activeMeta.dayKey === dayKey) {
        targetRosterRow.status = newStatus;
      }
      if (targetHistItem) {
        targetHistItem.status = newStatus;
      }
    }
    renderTeacherRoster();
  }
  renderHistoryCalendarWidget();
  renderHistoryModalList();

  if (typeof recordLocalStudentSessionMark === 'function') {
    recordLocalStudentSessionMark(studentId, classId, dayKey, newStatus === '-' ? 'A' : newStatus, '');
  }

  const reqId = typeof generateUUID === 'function' ? generateUUID() : newTeacherRequestId();
  let res = null;
  try {
    res = await callBackend(auth.apiUrl, {
      action: 'TEACHER_MANUAL_MARK',
      requestId: reqId,
      teacherToken: auth.token,
      classId: classId,
      studentId: studentId,
      status: newStatus,
      targetDayKey: dayKey,
      targetSessionId: sessionId
    });
  } catch (err) {
    res = { ok: false, code: 'ERR_NETWORK', message: err && err.message };
  }

  if (res && res.ok) {
    const curSelClass = getActiveTeacherClassSelection_();
    if (!curSelClass || curSelClass === classId) {
      await applyTeacherState(res);
      renderHistoryCalendarWidget();
      renderHistoryModalList();
    }
    showStatus(
      t('tea_past_updated', { dayKey, status: newStatus, id: studentId }),
      'success',
      'tea-session-inline-status'
    );
  } else {
    lastPulsedManualMark = null;
    if (targetRosterRow && prevRosterStatus !== undefined) {
      targetRosterRow.status = prevRosterStatus;
    }
    if (targetHistItem && prevHistStatus !== undefined) {
      targetHistItem.status = prevHistStatus;
    }
    if (prevLocalMarksRaw === null) {
      safeRemoveLocal(localMarksKey);
    } else {
      safeSetLocal(localMarksKey, prevLocalMarksRaw);
    }
    const curSelClass = getActiveTeacherClassSelection_();
    if (!curSelClass || curSelClass === classId) {
      renderTeacherRoster();
      renderHistoryCalendarWidget();
      renderHistoryModalList();
    }
    showStatus(formatTeacherApiError_(res, 'tea_mark_update_err'), 'err');
  }
}

function buildShuffledGroups(pool, groupSize) {
  const arr = pool.slice();
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  const size = Math.max(2, Number(groupSize || 4));
  const groups = [];
  for (let i = 0; i < arr.length; i += size) {
    groups.push({
      groupNumber: groups.length + 1,
      members: arr.slice(i, i + size)
    });
  }
  // If the last group has only 1 student and there are other groups, merge that student into the previous group
  if (groups.length > 1 && groups[groups.length - 1].members.length === 1) {
    const lone = groups.pop().members[0];
    groups[groups.length - 1].members.push(lone);
  }
  return groups;
}

function renderGroupMakerModalContent(groupSize, reshuffle = false) {
  const list = (teacherState && teacherState.roster) || [];
  const activeGuests = getActivePresentMakeupGuests_(teacherState);
  const allKnown = list.concat(activeGuests);
  const presentStudents = getTeacherPresentParticipantsPool_({ includeGuests: true, excludeLeftEarly: true });
  const anyPresentBeforeLeft = getTeacherPresentParticipantsPool_({ includeGuests: true, excludeLeftEarly: false });
  const allCheckedInLeft = anyPresentBeforeLeft.length > 0 && presentStudents.length === 0;
  const usingFullRoster = anyPresentBeforeLeft.length === 0;
  const pool = usingFullRoster ? list : presentStudents;
  const classKey = selectedTeacherClassId || 'DEFAULT';

  if (groupSize) currentDraftGroupSize = Number(groupSize);
  if (reshuffle) {
    currentDraftGroups = pool.length > 0 ? buildShuffledGroups(pool, currentDraftGroupSize) : [];
    currentAppliedGroupSize = currentDraftGroupSize;
    saveClassGroupDraft_(classKey, currentDraftGroups, currentDraftGroupSize, currentAppliedGroupSize);
  }

  const sizeOptionsHtml = [2, 3, 4, 5].map(sz => `
    <button type="button" class="btn ${currentDraftGroupSize === sz ? 'btn-primary' : 'btn-outline'} btn-sm" onclick="changeGroupMakerSize(${sz})">
      ${sz} ${escapeHtml(t('tea_grp_per_group'))}
    </button>
  `).join('');

  const hasPublishedGroups = Boolean(
    teacherState &&
    teacherState.activeGroupSplit &&
    Array.isArray(teacherState.activeGroupSplit.groups) &&
    teacherState.activeGroupSplit.groups.length > 0
  );
  const clearGroupsBtnHtml = hasPublishedGroups
    ? `<button type="button" class="btn btn-outline-danger btn-sm" onclick="unpublishClassroomGroupsFromModal()">${escapeHtml(t('tea_grp_clear_btn'))}</button>`
    : '';

  if (currentDraftGroups.length === 0) {
    const idleMsg = allCheckedInLeft
      ? t('tea_grp_none_remaining')
      : t('tea_grp_idle_hint', { count: pool.length });
    return `
      <div class="group-maker-toolbar">
        <div class="${allCheckedInLeft ? 'group-maker-note-warn' : 'group-maker-note'}">${escapeHtml(idleMsg)}</div>
        <div class="group-maker-actions">${sizeOptionsHtml}${clearGroupsBtnHtml}</div>
      </div>
    `;
  }

  const guestBadge = t('tea_grp_guest_badge');
  const groupsGridHtml = currentDraftGroups.map(g => {
    const members = Array.isArray(g.members) ? g.members : [];
    const membersHtml = members.map((m, idx) => {
      const guestTag = m && m.isMakeupGuest
        ? ` <span class="group-member-guest">(${escapeHtml(guestBadge)})</span>`
        : '';
      return `<div class="group-box-member">${idx + 1}. ${escapeHtml(formatProjectorDisplayName(m, allKnown))}${guestTag}</div>`;
    }).join('');
    return `
      <div class="group-box">
        <div class="group-box-title">${escapeHtml(t('tea_grp_box_title', { num: g.groupNumber }))} (${members.length})</div>
        ${membersHtml}
      </div>
    `;
  }).join('');

  const memberTotal = currentDraftGroups.reduce((sum, g) => sum + ((g && Array.isArray(g.members)) ? g.members.length : 0), 0);
  const baseNote = usingFullRoster
    ? t('tea_grp_note_full', { count: memberTotal })
    : t('tea_grp_note_present', { count: memberTotal, groups: currentDraftGroups.length });
  const pendingSizeNote = currentDraftGroupSize !== currentAppliedGroupSize
    ? ' • ' + t('tea_grp_size_pending_note', { size: currentDraftGroupSize })
    : '';
  const poolNote = baseNote + pendingSizeNote;

  return `
    <div class="group-maker-toolbar">
      <div class="${usingFullRoster ? 'group-maker-note-warn' : 'group-maker-note'}">${escapeHtml(poolNote)}</div>
      <div class="group-maker-actions">${sizeOptionsHtml}${clearGroupsBtnHtml}</div>
    </div>
    <div class="group-maker-grid">${groupsGridHtml}</div>
  `;
}

function unpublishClassroomGroupsFromModal() {
  const targetClassId = getActiveTeacherClassSelection_();
  openConfirmModal(
    t('tea_grp_clear_title'),
    t('tea_grp_clear_body'),
    t('tea_grp_clear_confirm'),
    async () => {
      const ok = await publishClassroomGroupsToStudents(true, targetClassId);
      if (ok) {
        closeAppModal(true);
      }
    },
    {
      confirmClass: 'btn btn-danger',
      busyLabel: t('tea_grp_clear_busy')
    }
  );
}

async function clearGroupSplit(explicitClassId = '') {
  return publishClassroomGroupsToStudents(true, explicitClassId);
}

function changeGroupMakerSize(newSize) {
  const classKey = selectedTeacherClassId || 'DEFAULT';
  currentDraftGroupSize = Number(newSize || 4);
  if (currentDraftGroups.length > 0) {
    saveClassGroupDraft_(classKey, currentDraftGroups, currentDraftGroupSize, currentAppliedGroupSize);
  }
  const bodyEl = document.getElementById('app-modal-body');
  if (bodyEl) {
    bodyEl.innerHTML = renderGroupMakerModalContent(currentDraftGroupSize, false);
  }
}

function openGroupMakerModal(forceShuffle = false) {
  const list = (teacherState && teacherState.roster) || [];
  const targetClassId = getActiveTeacherClassSelection_();
  if (!targetClassId || list.length === 0) {
    showStatus(t('tea_grp_need_roster'), 'warn');
    return;
  }

  const classKey = targetClassId || 'DEFAULT';
  if (!forceShuffle) {
    const savedDraft = loadClassGroupDraft_(classKey);
    const existingPublished = teacherState && teacherState.activeGroupSplit && Array.isArray(teacherState.activeGroupSplit.groups)
      ? teacherState.activeGroupSplit
      : null;
    if (savedDraft && savedDraft.groups.length > 0) {
      currentDraftGroups = savedDraft.groups;
      currentDraftGroupSize = savedDraft.groupSize;
      currentAppliedGroupSize = savedDraft.appliedGroupSize;
    } else if (existingPublished && existingPublished.groups.length > 0) {
      currentDraftGroups = existingPublished.groups;
      currentDraftGroupSize = Number(existingPublished.groupSize || 4);
      currentAppliedGroupSize = currentDraftGroupSize;
      saveClassGroupDraft_(classKey, currentDraftGroups, currentDraftGroupSize, currentAppliedGroupSize);
    } else {
      currentDraftGroups = [];
    }
  }

  const htmlBody = renderGroupMakerModalContent(currentDraftGroupSize, Boolean(forceShuffle));
  const hasGroups = currentDraftGroups.length > 0;

  openAppModal(
    t('tea_grp_modal_title'),
    '',
    t('tea_grp_send_btn'),
    async () => {
      await publishClassroomGroupsToStudents(false, targetClassId);
    },
    {
      wide: true,
      htmlBody: htmlBody,
      hideConfirm: !hasGroups,
      busyLabel: t('tea_grp_send_busy'),
      extraLabel: hasGroups ? t('tea_grp_reshuffle_btn') : t('tea_grp_start_btn'),
      extraClass: hasGroups ? 'btn btn-outline' : 'btn btn-primary',
      keepOpenOnConfirm: false,
      keepOpenOnExtra: true,
      onExtra: () => {
        openGroupMakerModal(true);
        if (typeof pulseButtonConfirm === 'function') {
          pulseButtonConfirm('app-modal-extra', '', 'neutral', 380);
        }
      }
    }
  );
}

async function publishClassroomGroupsToStudents(clearGroups = false, explicitClassId = '') {
  const auth = getTeacherAuth();
  if (!auth) {
    closeAppModal(true);
    handleExpiredTeacherAuthIfDashboardVisible_();
    return false;
  }
  const classId = explicitClassId || getActiveTeacherClassSelection_();
  if (!classId) return false;

  let res = null;
  try {
    res = await callBackend(auth.apiUrl, {
      action: 'TEACHER_PUBLISH_GROUPS',
      teacherToken: auth.token,
      classId: classId,
      clear: Boolean(clearGroups),
      groupSize: currentDraftGroupSize,
      groups: clearGroups ? [] : currentDraftGroups.map(g => ({
        groupNumber: g.groupNumber,
        members: (g.members || []).map(m => {
          const outM = {
            studentId: m.studentId,
            fullName: m.fullName
          };
          if (m && m.isMakeupGuest) {
            outM.isMakeupGuest = true;
            if (m.homeClassId) outM.homeClassId = m.homeClassId;
          }
          return outM;
        })
      }))
    });
  } catch (err) {
    res = { ok: false, code: 'ERR_NETWORK', message: err && err.message };
  }

  if (res && res.ok) {
    const sentCount = currentDraftGroups.length;
    if (clearGroups) {
      currentDraftGroups = [];
      clearClassGroupDraft_(classId || 'DEFAULT');
    }
    const curSelClass = getActiveTeacherClassSelection_();
    if (teacherState && (!curSelClass || curSelClass === classId)) {
      teacherState.activeGroupSplit = res.activeGroupSplit || null;
    }
    showStatus(
      clearGroups ? t('tea_grp_cleared_msg') : t('tea_grp_sent_msg', { count: sentCount }),
      'success',
      'tea-session-inline-status'
    );
    return true;
  } else {
    showStatus(
      res && res.code
        ? formatTeacherApiError_(res, 'tea_grp_send_err')
        : t('tea_grp_send_err'),
      'err',
      'tea-session-inline-status'
    );
    return false;
  }
}

function overlayPendingManualMarksOnRoster(rosterList) {
  if (!Array.isArray(rosterList)) return;
  const now = Date.now();
  const p2Opened = Boolean(teacherState && teacherState.round2OpenedToday);
  Object.keys(pendingManualMarks).forEach(sid => {
    if (!pendingManualMarks[sid] || now >= pendingManualMarks[sid].expiresAt) {
      delete pendingManualMarks[sid];
    }
  });
  rosterList.forEach(st => {
    const pending = st && pendingManualMarks[st.studentId];
    if (pending && now < pending.expiresAt) {
      const tRound = pending.targetRound || 'P1';
      if (tRound === 'P2') {
        const effP2St = pending.status === 'L' ? 'P' : pending.status;
        st.p2Status = effP2St;
        st.p2Time = pending.time;
        st.p2Distance = pending.distance;
        st.p2Source = 'TEACHER_MANUAL';
      } else {
        st.p1Status = pending.status;
        st.p1Time = pending.time;
        st.p1Distance = pending.distance;
        st.p1Source = 'TEACHER_MANUAL';
      }
      if (p2Opened) {
        st.finalStatus = mergeAttendance(
          st.p1Status !== undefined ? st.p1Status : st.status,
          st.p2Status !== undefined ? st.p2Status : '-',
          true
        );
        st.status = st.finalStatus;
      } else {
        st.status = st.p1Status;
        st.finalStatus = st.p1Status;
        st.time = pending.time;
        st.distance = pending.distance;
        st.source = 'TEACHER_MANUAL';
      }
    }
  });
}

function updateTeacherLiveCountersFromRoster() {
  if (!teacherState || !Array.isArray(teacherState.roster)) return;
  const roster = selectedTeacherClassId ? teacherState.roster : [];
  const p2Opened = Boolean(teacherState && teacherState.round2OpenedToday);
  const viewMode = p2Opened ? activeRosterRoundView : 'P1';

  const pCount = roster.filter(r => getStudentStatusForRoundView(r, viewMode, p2Opened) === 'P').length;
  const lCount = roster.filter(r => getStudentStatusForRoundView(r, viewMode, p2Opened) === 'L').length;
  const eCount = roster.filter(r => getStudentStatusForRoundView(r, viewMode, p2Opened) === 'E').length;
  const aCount = roster.filter(r => {
    const st = getStudentStatusForRoundView(r, viewMode, p2Opened);
    return !st || st === '-';
  }).length;
  const homePresentTotal = pCount + lCount;
  const makeupOutCount = roster.filter(r => getStudentMakeupCreditInfo_(r, viewMode, p2Opened).isMakeup).length;
  const homeInClassCount = Math.max(0, homePresentTotal - makeupOutCount);
  const makeupInCount = selectedTeacherClassId
    ? countActiveMakeupGuestsForView_(teacherState, viewMode, p2Opened)
    : 0;
  const totalInClass = homeInClassCount + makeupInCount;

  const countEl = document.getElementById('tea-live-count');
  const breakEl = document.getElementById('tea-live-breakdown');
  const makeupMetaEl = document.getElementById('tea-live-makeup-meta');
  if (countEl) {
    countEl.textContent = makeupInCount > 0
      ? t('tea_live_count_with_guests_fmt', { present: homePresentTotal, total: roster.length, guests: makeupInCount })
      : t('tea_live_count_fmt', { present: homePresentTotal, total: roster.length });
    const spotCountEl = document.getElementById('tea-pin-spot-count');
    if (spotCountEl) {
      spotCountEl.textContent = countEl.textContent;
    }
  }
  if (breakEl) {
    breakEl.textContent = `P: ${pCount} | L: ${lCount} | A: ${aCount} | E: ${eCount}`;
  }
  if (makeupMetaEl) {
    if (selectedTeacherClassId && (makeupInCount > 0 || makeupOutCount > 0)) {
      if (makeupInCount > 0 && makeupOutCount > 0) {
        makeupMetaEl.textContent = t('tea_live_inclass_both_fmt', {
          inClass: totalInClass,
          home: homeInClassCount,
          guests: makeupInCount,
          makeupOut: makeupOutCount
        });
      } else if (makeupInCount > 0) {
        makeupMetaEl.textContent = t('tea_live_inclass_guests_fmt', {
          inClass: totalInClass,
          home: homeInClassCount,
          guests: makeupInCount
        });
      } else {
        makeupMetaEl.textContent = t('tea_live_inclass_out_fmt', {
          home: homeInClassCount,
          makeupOut: makeupOutCount
        });
      }
      makeupMetaEl.classList.remove('hidden');
    } else {
      makeupMetaEl.textContent = '';
      makeupMetaEl.classList.add('hidden');
    }
  }
}

async function teacherManualMark(studentId, status, explicitTargetRound = '', silent = false) {
  const auth = getTeacherAuth();
  if (!auth) {
    handleExpiredTeacherAuthIfDashboardVisible_();
    return;
  }
  const classId = getActiveTeacherClassSelection_();
  if (!classId) return;
  if (teacherState && !teacherState.activeSession) {
    showStatus(t('tea_mark_no_session_today'), 'warn', 'tea-session-inline-status');
    return;
  }

  const p2Opened = Boolean(teacherState && teacherState.round2OpenedToday);
  const targetRound = String(explicitTargetRound || (p2Opened ? activeRosterRoundView : 'P1')).trim().toUpperCase();

  // Requirement 1: Tab "Kết quả cuối" is strictly READ-ONLY
  if (p2Opened && targetRound === 'FINAL') {
    showStatus(
      formatServerMessage('ERR_FINAL_READ_ONLY'),
      'warn',
      'tea-session-inline-status'
    );
    return;
  }

  const existingPending = pendingManualMarks[studentId];
  if (
    existingPending &&
    Date.now() < existingPending.expiresAt &&
    existingPending.targetRound === targetRound &&
    existingPending.status === status
  ) {
    return;
  }
  if (!existingPending && teacherState && Array.isArray(teacherState.roster)) {
    const curRow = teacherState.roster.find(r => r && r.studentId === studentId);
    if (curRow) {
      const curRoundSt = getStudentStatusForRoundView(curRow, targetRound === 'P2' ? 'P2' : 'P1', p2Opened);
      const curRoundSrc = targetRound === 'P2'
        ? String(curRow.p2Source || '')
        : String(p2Opened ? (curRow.p1Source || '') : (curRow.source || ''));
      const normalizedRequested = (targetRound === 'P2' && status === 'L') ? 'P' : status;
      if (normalizedRequested !== '-' && curRoundSt === normalizedRequested) {
        return;
      }
      if (normalizedRequested === '-' && curRoundSt === '-' && curRoundSrc === 'TEACHER_MANUAL') {
        return;
      }
    }
  }

  const reqSeq = (manualMarkSeqByStudent[studentId] || 0) + 1;
  manualMarkSeqByStudent[studentId] = reqSeq;

  // 1. Instant 0.01s Optimistic UI Update (updates only the targeted round P1 or P2, then computes Final via mergeAttendance)
  const nowD = new Date();
  const pad2 = n => String(n).padStart(2, '0');
  const nowTimeStr = `${pad2(nowD.getHours())}:${pad2(nowD.getMinutes())}`;
  let prevSnapshot = null;

  let undoPrevStatus = '-';
  let undoLabelName = studentId;
  if (teacherState && Array.isArray(teacherState.roster)) {
    const targetRow = teacherState.roster.find(r => r && r.studentId === studentId);
    if (targetRow) {
      prevSnapshot = Object.assign({}, targetRow);
      const prevSt = String(getStudentStatusForRoundView(targetRow, targetRound === 'P2' ? 'P2' : 'P1', p2Opened) || '');
      undoPrevStatus = (prevSt === 'P' || prevSt === 'L' || prevSt === 'E') ? prevSt : '-';
      if (showRosterNames && targetRow.fullName) undoLabelName = targetRow.fullName;
    }
  }

  pendingManualMarks[studentId] = {
    targetRound: targetRound,
    status: status,
    time: status === '-' ? '' : nowTimeStr,
    distance: status === '-' ? '' : 0,
    expiresAt: Date.now() + 10000
  };
  lastPulsedManualMark = {
    studentId: studentId,
    status: status,
    dayKey: '',
    expiresAt: Date.now() + 680
  };
  if (navigator.vibrate) {
    try {
      navigator.vibrate(status === 'L' ? [35, 45, 35] : 25);
    } catch (e) {}
  }

  if (!showRosterNames) {
    const searchInput = document.getElementById('inp-roster-search');
    if (searchInput) searchInput.value = '';
  }

  if (teacherState && Array.isArray(teacherState.roster)) {
    overlayPendingManualMarksOnRoster(teacherState.roster);
    updateTeacherLiveCountersFromRoster();
    safeSetSession('cc_tea_state_cache', JSON.stringify(teacherState));
    renderTeacherRoster();
  }

  const updatedRow = (teacherState && Array.isArray(teacherState.roster))
    ? teacherState.roster.find(r => r && r.studentId === studentId)
    : null;
  const effectiveFinalStatus = updatedRow
    ? getStudentEffectiveFinalStatus(updatedRow, p2Opened)
    : status;

  const sesKey = (teacherState && teacherState.activeSession && teacherState.activeSession.sessionId)
    ? teacherState.activeSession.sessionId
    : getTodayDateKey();
  if (typeof recordLocalStudentSessionMark === 'function') {
    recordLocalStudentSessionMark(studentId, classId, sesKey, effectiveFinalStatus === '-' ? 'A' : effectiveFinalStatus, effectiveFinalStatus === '-' ? '' : nowTimeStr);
  }
  safeSetLocal('cc_tea_last_preview_mark', JSON.stringify({
    studentId: String(studentId || '').trim().toUpperCase(),
    classId: classId,
    status: effectiveFinalStatus
  }));
  if (typeof renderStudentAttendanceSummary === 'function') {
    renderStudentAttendanceSummary('', classId);
  }

  if (!silent && typeof showUndoToast === 'function') {
    const stLabel = status === '-' ? t('tea_undo_absent_label') : status;
    showUndoToast(
      t('tea_undo_marked', { name: undoLabelName, label: stLabel }),
      t('tea_undo_btn'),
      () => teacherManualMark(studentId, undoPrevStatus, targetRound, true)
    );
  }

  // 2. Background Server Sync
  const res = await callBackend(auth.apiUrl, {
    action: 'TEACHER_MANUAL_MARK',
    teacherToken: auth.token,
    classId: classId,
    studentId: studentId,
    status: status,
    targetRound: targetRound
  });
  if (manualMarkSeqByStudent[studentId] !== reqSeq) {
    return;
  }
  delete pendingManualMarks[studentId];

  if (res && res.ok) {
    const curSelClass = getActiveTeacherClassSelection_();
    if (!curSelClass || curSelClass === classId) {
      await applyTeacherState(res);
    }
  } else {
    if (!silent && typeof hideUndoToast === 'function') hideUndoToast();
    if (prevSnapshot && teacherState && Array.isArray(teacherState.roster)) {
      const targetRow = teacherState.roster.find(r => r && r.studentId === studentId);
      if (targetRow) Object.assign(targetRow, prevSnapshot);
      const curSelClass = getActiveTeacherClassSelection_();
      if (!curSelClass || curSelClass === classId) {
        updateTeacherLiveCountersFromRoster();
        renderTeacherRoster();
      }
    }
    showStatus(
      res && res.code ? formatTeacherApiError_(res, 'tea_mark_update_err') : t('tea_mark_update_err'),
      'err',
      'tea-session-inline-status'
    );
  }
  if (typeof window !== 'undefined' && window._pendingReloadVersion && typeof maybeScheduleSilentVersionReload_ === 'function') {
    maybeScheduleSilentVersionReload_(window._pendingReloadVersion);
  }
}

function teacherResetStudentDevice(studentId, btnEl = null) {
  const auth = getTeacherAuth();
  if (!auth) {
    handleExpiredTeacherAuthIfDashboardVisible_();
    return;
  }
  if (!studentId) return;
  const targetBtn = btnEl || document.getElementById(`btn-unlock-${studentId}`);
  if (targetBtn && targetBtn.disabled) return;
  const roster = (teacherState && Array.isArray(teacherState.roster)) ? teacherState.roster : [];
  const st = roster.find(r => r && r.studentId === studentId);
  const stLabel = st && st.fullName ? `${st.fullName} (${studentId})` : studentId;

  const pend = teacherState && teacherState.pendingDevices ? teacherState.pendingDevices[studentId] : null;
  const suspectLine = pend && pend.suspect ? t('tea_unlock_suspect_line') : '';
  openConfirmModal(
    t('tea_unlock_confirm_title'),
    t('tea_unlock_confirm_body', { label: stLabel }) + suspectLine,
    t('tea_unlock_confirm_btn'),
    async () => {
      await executeTeacherResetStudentDevice(studentId, btnEl);
    },
    {
      busyLabel: t('tea_unlock_confirm_busy')
    }
  );
}

async function executeTeacherResetStudentDevice(studentId, btnEl = null) {
  const auth = getTeacherAuth();
  if (!auth) {
    handleExpiredTeacherAuthIfDashboardVisible_();
    return;
  }
  if (!studentId) return;
  const targetBtn = btnEl || document.getElementById(`btn-unlock-${studentId}`);
  if (targetBtn) targetBtn.disabled = true;
  let keepDisabled = false;
  try {
    if (!showRosterNames) {
      const searchInput = document.getElementById('inp-roster-search');
      if (searchInput) searchInput.value = '';
      renderTeacherRoster();
    }
    const res = await callBackend(auth.apiUrl, {
      action: 'TEACHER_RESET_DEVICE',
      teacherToken: auth.token,
      studentId: studentId
    });
    if (res && res.ok) {
      if (res.boundPending !== true) keepDisabled = true;
      if (targetBtn && typeof pulseButtonConfirm === 'function') {
        pulseButtonConfirm(targetBtn, t('tea_unlocked_btn'), 'success', 1100);
      }
      let resetMsg = formatServerMessage('DEVICE_RESET_OK', { id: studentId });
      if (res.boundPending === true) {
        resetMsg += t('tea_unlock_bound_pending');
      } else if (res.boundPending === false && res.reason) {
        const reasonKey = 'tea_unlock_reason_' + String(res.reason);
        const reasonText = (typeof I18N === 'object' && I18N.vi && I18N.vi[reasonKey]) ? t(reasonKey) : res.reason;
        resetMsg += t('tea_unlock_not_auto') + reasonText + '.';
      }
      showStatus(resetMsg, 'success', 'tea-session-inline-status');
      refreshTeacherState(true);
    } else {
      showStatus(
        res && (res.code || res.message) ? formatTeacherApiError_(res, 'tea_unlock_err') : t('tea_unlock_err'),
        'warn',
        'tea-session-inline-status'
      );
    }
  } finally {
    if (targetBtn && !keepDisabled) targetBtn.disabled = false;
  }
}

async function teacherToggleRegGate() {
  const regBtn = document.getElementById('btn-reg-gate-toggle');
  if (regBtn && regBtn.disabled) return;
  const auth = getTeacherAuth();
  if (!auth) {
    handleExpiredTeacherAuthIfDashboardVisible_();
    return;
  }
  const classId = getActiveTeacherClassSelection_();
  if (!classId) {
    showStatus(t('tea_select_class_first'), 'warn', 'tea-admin-inline-status');
    return;
  }
  if (regBtn) regBtn.disabled = true;
  showStatus(t('tea_reg_updating'), 'warn', 'tea-admin-inline-status');
  try {
    const res = await callBackend(auth.apiUrl, {
      action: 'TEACHER_TOGGLE_REG',
      teacherToken: auth.token,
      classId: classId
    });
    if (res && res.ok) {
      const curSelClass = getActiveTeacherClassSelection_();
      if (!curSelClass || curSelClass === classId) {
        await applyTeacherState(res);
      }
      const updatedCfg = (res.classes || []).find(c => c && c.classId === classId);
      const isRegOpen = Boolean(updatedCfg && updatedCfg.regOpen);
      if (typeof pulseButtonConfirm === 'function') {
        pulseButtonConfirm(
          'btn-reg-gate-toggle',
          t('tea_reg_gate_status', { state: t(isRegOpen ? 'tea_reg_state_open' : 'tea_reg_state_locked') }),
          isRegOpen ? 'success' : 'warn',
          1100,
          { skipRestoreHtml: true }
        );
      }
      showStatus(t('tea_reg_updated'), 'success', 'tea-admin-inline-status');
    } else {
      showStatus(formatTeacherApiError_(res), 'err', 'tea-admin-inline-status');
    }
  } catch (err) {
    showStatus(formatTeacherApiError_({ ok: false, code: 'ERR_NETWORK', message: err && err.message }), 'err', 'tea-admin-inline-status');
  } finally {
    if (regBtn) regBtn.disabled = false;
  }
}

async function teacherRebuildSheet() {
  const syncBtn = document.getElementById('btn-tea-rebuild-sheet');
  if (syncBtn && syncBtn.disabled) return;
  const auth = getTeacherAuth();
  if (!auth) {
    handleExpiredTeacherAuthIfDashboardVisible_();
    return;
  }
  const classId = getActiveTeacherClassSelection_();
  if (syncBtn) {
    clearButtonPulseState(syncBtn);
    syncBtn.disabled = true;
    syncBtn.textContent = t('tea_sync_syncing_btn');
  }
  showStatus(t('tea_sync_progress'), 'warn', 'tea-admin-inline-status');
  let res = null;
  try {
    res = await callBackend(auth.apiUrl, {
      action: 'TEACHER_REBUILD_REPORT',
      teacherToken: auth.token,
      classId: classId
    });
  } finally {
    if (syncBtn) {
      syncBtn.disabled = false;
      syncBtn.textContent = t('tea_rebuild_sheet_btn');
    }
  }
  if (!res || !res.ok) {
    showStatus(
      formatServerMessage(res ? res.code : 'ERR_NETWORK', res && res.params, res && res.message),
      'err',
      'tea-admin-inline-status'
    );
    return;
  }
  if (res && res.ok) {
    if (typeof pulseButtonConfirm === 'function') {
      pulseButtonConfirm('btn-tea-rebuild-sheet', t('tea_sync_done_btn'), 'success', 1300);
    }
    if (res.newStudentsAdded && res.newStudentsAdded > 0) {
      await refreshTeacherState();
      const namesStr = Array.isArray(res.newStudentNames) && res.newStudentNames.length > 0
        ? ` (${res.newStudentNames.join(', ')})`
        : '';
      showStatus(
        t('tea_sync_added_msg', { count: res.newStudentsAdded, names: namesStr }),
        'success',
        'tea-admin-inline-status'
      );
    } else {
      showStatus(t('tea_sync_done_msg'), 'success', 'tea-admin-inline-status');
    }
  }
}

function syncRosterVisibilityButtonUI() {
  const btn = document.getElementById('btn-toggle-names');
  const lbl = document.getElementById('lbl-toggle-names');
  if (btn) btn.classList.toggle('btn-toggle-active', !showRosterNames);
  if (lbl) {
    lbl.textContent = t(showRosterNames ? 'tea_hide_names' : 'tea_show_names');
  }
}

function toggleRosterVisibility() {
  showRosterNames = !showRosterNames;
  syncRosterVisibilityButtonUI();
  renderTeacherRoster();
  renderTeacherMakeupGuests();
}

function startTeacherPolling() {
  stopTeacherPolling();
  if (typeof currentMode !== 'undefined' && currentMode !== 'TEACHER') return;
  teacherPollTimer = setInterval(() => refreshTeacherState(false), 2500);
}

function stopTeacherPolling() {
  if (teacherPollTimer) {
    clearInterval(teacherPollTimer);
    teacherPollTimer = null;
  }
}

// ---------------------------------------------------------------- Attendance rules panel (per class)
let teacherRulesPresets = mergeRulePresetList([]);
let teacherRulesPresetsLoaded = false;
let rulesPanelKey = '';
let rulesPanelSaved = null;
let rulesBasedOn = 'default';

const RULE_NUM_FIELDS = [
  { k: 'baseScore', labelKey: 'tea_rules_field_baseScore', step: '0.5' },
  { k: 'deductA', labelKey: 'tea_rules_field_deductA', step: '0.25' },
  { k: 'deductL', labelKey: 'tea_rules_field_deductL', step: '0.25' },
  { k: 'deductE', labelKey: 'tea_rules_field_deductE', step: '0.25' },
  { k: 'eToAbsence', labelKey: 'tea_rules_field_eToAbsence', step: '0.25' },
  { k: 'totalSessions', labelKey: 'tea_rules_field_totalSessions', step: '1' },
  { k: 'banScoreBelow', labelKey: 'tea_rules_field_banScoreBelow', step: '0.5' },
  { k: 'warnAbsMargin', labelKey: 'tea_rules_field_warnAbsMargin', step: '0.25' },
  { k: 'warnScoreMargin', labelKey: 'tea_rules_field_warnScoreMargin', step: '0.25' }
];

function loadTeacherRulePresets_() {
  teacherRulesPresetsLoaded = true;
  fetch('presets.json', { cache: 'no-cache' })
    .then(r => (r && r.ok ? r.json() : null))
    .then(j => {
      if (j && Array.isArray(j.presets) && j.presets.length) {
        teacherRulesPresets = mergeRulePresetList(j.presets);
        rulesPanelKey = '';
        const cfg = (teacherState && teacherState.classes || []).find(c => c.classId === selectedTeacherClassId);
        if (cfg) renderTeacherRulesPanel(cfg);
      }
    })
    .catch(() => {});
}

function rulePresetLabel_(p) {
  const lang = getUiLang_();
  return (p.label && (p.label[lang] || p.label.vi)) || p.id;
}

function rulePresetRules_(p) {
  return normalizeAttendanceRules(Object.assign({}, DEFAULT_ATTENDANCE_RULES, p.rules || {}, { presetId: p.id }));
}

function findMatchingRulePreset_(rules) {
  const strip = r => JSON.stringify(Object.assign({}, normalizeAttendanceRules(r), { presetId: '' }));
  const target = strip(rules);
  const wanted = String((rules && rules.presetId) || '');
  return teacherRulesPresets.find(p => p.id === wanted && strip(rulePresetRules_(p)) === target) || null;
}

function rulePresetShort_(p) {
  const lang = getUiLang_();
  return (p.short && (p.short[lang] || p.short.vi)) || rulePresetLabel_(p);
}

function rulesFieldHtml_(keys) {
  return keys.map(k => {
    const f = RULE_NUM_FIELDS.find(x => x.k === k);
    return `<div class="rules-field"><label for="rf-${f.k}">${escapeHtml(t(f.labelKey))}</label><input type="number" id="rf-${f.k}" step="${f.step}" min="${ATTENDANCE_RULE_RANGES[f.k][0]}" max="${ATTENDANCE_RULE_RANGES[f.k][1]}" required oninput="onRulesFieldInput()" /></div>`;
  }).join('');
}

function ruleSummaryName_(saved) {
  const match = findMatchingRulePreset_(saved);
  if (match) return rulePresetShort_(match);
  return t('tea_rules_custom');
}

function renderTeacherRulesPanel(activeCfg) {
  const box = document.getElementById('tea-rules-box');
  if (!box || typeof normalizeAttendanceRules !== 'function') return;
  if (!teacherRulesPresetsLoaded) loadTeacherRulePresets_();
  if (!activeCfg) { box.classList.add('hidden'); return; }
  box.classList.remove('hidden');
  const saved = normalizeAttendanceRules(activeCfg.rules);
  rulesPanelSaved = saved;
  const key = activeCfg.classId + '|' + JSON.stringify(saved) + '|' + getUiLang_() + '|' + teacherRulesPresets.length;
  if (key !== rulesPanelKey) {
    rulesPanelKey = key;
    buildRulesForm_(saved);
  }
  const sum = document.getElementById('tea-rules-summary');
  if (sum) {
    sum.innerHTML = `<span class="rules-summary-label">${escapeHtml(t('tea_rules_summary_prefix'))}</span><span class="rules-summary-pill">${escapeHtml(ruleSummaryName_(saved))}</span>`;
  }
}

function buildRulesForm_(saved) {
  const body = document.getElementById('tea-rules-body');
  if (!body) return;
  const match = findMatchingRulePreset_(saved);
  rulesBasedOn = saved.presetId || 'default';
  const presetOpts = teacherRulesPresets.map(p =>
    `<option value="${escapeHtml(p.id)}">${escapeHtml(rulePresetLabel_(p))}</option>`).join('');
  const modeOpts = [
    ['BOTH', t('tea_rules_mode_BOTH')],
    ['ABSENCES', t('tea_rules_mode_ABSENCES')],
    ['SCORE', t('tea_rules_mode_SCORE')],
    ['OFF', t('tea_rules_mode_OFF')]
  ].map(o => `<option value="${o[0]}">${escapeHtml(o[1])}</option>`).join('');
  body.innerHTML = `
    <div class="rules-field"><label for="sel-rules-preset">${escapeHtml(t('tea_rules_policy'))}</label>
      <select id="sel-rules-preset" onchange="onRulesPresetChange()"><option value="custom">${escapeHtml(t('tea_rules_custom'))}</option>${presetOpts}</select></div>
    <div id="rules-preset-note" class="rules-note"></div>
    <details class="rules-sub"><summary>${escapeHtml(t('tea_rules_edit_details'))}</summary>
      <div class="rules-fields">
        <div class="rules-field"><label for="rf-banMode">${escapeHtml(t('tea_rules_ban_mode'))}</label>
          <select id="rf-banMode" onchange="onRulesFieldInput()">${modeOpts}</select></div>
        <div class="rules-field"><label for="rf-banAbsences">${escapeHtml(t('tea_rules_ban_abs'))}</label>
          <div class="rules-inline"><input type="number" id="rf-banAbsences" step="0.5" min="0" max="1000" required oninput="onRulesFieldInput()" />
          <select id="rf-banAbsUnit" onchange="onRulesFieldInput()"><option value="COUNT">${escapeHtml(t('tea_rules_unit_count'))}</option><option value="PERCENT">${escapeHtml(t('tea_rules_unit_pct'))}</option></select></div></div>
        ${rulesFieldHtml_(['banScoreBelow', 'baseScore'])}
        <div class="rules-trio">${rulesFieldHtml_(['deductA', 'deductL', 'deductE'])}</div>
        <details class="rules-adv"><summary>${escapeHtml(t('tea_rules_advanced'))}</summary>
          <div class="rules-fields-inner">${rulesFieldHtml_(['eToAbsence', 'totalSessions', 'warnAbsMargin', 'warnScoreMargin'])}</div>
        </details>
      </div>
    </details>
    <div id="rules-preview" class="rules-preview hidden"></div>
    <div class="btn-row">
      <button type="button" id="btn-rules-save" class="btn btn-primary btn-sm" onclick="saveTeacherRules()">${escapeHtml(t('tea_rules_save_btn'))}</button>
    </div>
    <div id="tea-rules-inline-status" class="inline-feedback hidden" role="status" aria-live="polite"></div>
    <details class="rules-sub"><summary>${escapeHtml(t('tea_rules_share_title'))}</summary>
      <div class="rules-fields">
        <button type="button" class="btn btn-outline btn-sm" onclick="exportTeacherRules()">${escapeHtml(t('tea_rules_export_btn'))}</button>
        <button type="button" class="btn btn-outline btn-sm" onclick="document.getElementById('inp-rules-import').click()">${escapeHtml(t('tea_rules_import_btn'))}</button>
        <input type="file" id="inp-rules-import" accept="application/json,.json" class="hidden" onchange="importTeacherRules(this)" />
      </div>
    </details>`;
  fillRulesFields_(saved);
  const sel = document.getElementById('sel-rules-preset');
  sel.value = match ? match.id : 'custom';
  updateRulesCustomLabel_();
  updateRulesNote_();
}

function fillRulesFields_(r) {
  const set = (id, v) => { const el = document.getElementById(id); if (el) el.value = String(v); };
  RULE_NUM_FIELDS.forEach(f => set('rf-' + f.k, r[f.k]));
  set('rf-banMode', r.banMode);
  set('rf-banAbsences', r.banAbsences);
  set('rf-banAbsUnit', r.banAbsUnit);
}

function readRulesFormRaw_() {
  const raw = { presetId: rulesBasedOn };
  RULE_NUM_FIELDS.forEach(f => { const el = document.getElementById('rf-' + f.k); if (el) raw[f.k] = el.value; });
  ['banMode', 'banAbsences', 'banAbsUnit'].forEach(k => { const el = document.getElementById('rf-' + k); if (el) raw[k] = el.value; });
  return raw;
}

function readRulesForm_() {
  return normalizeAttendanceRules(readRulesFormRaw_());
}

function rulesFieldLabel_(key) {
  const f = RULE_NUM_FIELDS.find(x => x.k === key);
  if (f) return t(f.labelKey);
  if (key === 'banAbsences') return t('tea_rules_ban_abs');
  return key;
}

function updateRulesCustomLabel_() {
  const sel = document.getElementById('sel-rules-preset');
  if (!sel) return;
  const opt = Array.from(sel.options).find(o => o.value === 'custom');
  if (!opt) return;
  opt.textContent = t('tea_rules_custom');
}

function updateRulesNote_() {
  const noteEl = document.getElementById('rules-preset-note');
  const sel = document.getElementById('sel-rules-preset');
  if (!noteEl || !sel) return;
  const p = teacherRulesPresets.find(x => x.id === sel.value);
  const form = readRulesForm_();
  const lang = getUiLang_();
  const extra = p && p.note ? (p.note[lang] || p.note.vi || '') : '';
  noteEl.textContent = describeAttendanceRules(form, lang === 'en') + (extra ? ' · ' + extra : '');
}

function onRulesPresetChange() {
  const sel = document.getElementById('sel-rules-preset');
  if (!sel || sel.value === 'custom') { updateRulesNote_(); refreshRulesPreview_(); return; }
  const p = teacherRulesPresets.find(x => x.id === sel.value);
  if (!p) return;
  rulesBasedOn = p.id;
  fillRulesFields_(rulePresetRules_(p));
  updateRulesCustomLabel_();
  updateRulesNote_();
  refreshRulesPreview_();
}

function onRulesFieldInput() {
  const sel = document.getElementById('sel-rules-preset');
  const form = readRulesForm_();
  const match = findMatchingRulePreset_(form);
  if (sel) sel.value = match ? match.id : 'custom';
  if (match) rulesBasedOn = match.id;
  updateRulesCustomLabel_();
  updateRulesNote_();
  refreshRulesPreview_();
}

function refreshRulesPreview_() {
  const el = document.getElementById('rules-preview');
  if (!el || !rulesPanelSaved) return;
  const form = readRulesForm_();
  const same = JSON.stringify(Object.assign({}, form, { presetId: '' })) === JSON.stringify(Object.assign({}, rulesPanelSaved, { presetId: '' }));
  if (same) { el.classList.add('hidden'); return; }
  const changes = previewAttendanceRuleChange((teacherState && teacherState.roster) || [], rulesPanelSaved, form);
  const lbl = s => (s === 'BAN' ? t('stu_att_ban_badge') : (s === 'WARN' ? t('stu_att_warn_badge') : 'OK'));
  el.classList.remove('hidden');
  if (!changes.length) {
    el.textContent = t('tea_rules_no_change');
    return;
  }
  el.innerHTML = `<details><summary>${escapeHtml(t('tea_rules_changes_count', { count: changes.length }))}</summary><ul>` +
    changes.map(c => `<li>${escapeHtml(c.fullName)} (${escapeHtml(c.studentId)}): ${lbl(c.from)} → ${lbl(c.to)}</li>`).join('') + '</ul></details>';
}

async function saveTeacherRules() {
  const btn = document.getElementById('btn-rules-save');
  if (btn && btn.disabled) return;
  const auth = getTeacherAuth();
  if (!auth) {
    handleExpiredTeacherAuthIfDashboardVisible_();
    return;
  }
  const classId = getActiveTeacherClassSelection_();
  if (!classId) {
    showStatus(t('tea_select_class_first'), 'warn', 'tea-rules-inline-status');
    return;
  }
  const badField = validateAttendanceRules(readRulesFormRaw_());
  if (badField) {
    const rg = ATTENDANCE_RULE_RANGES[badField];
    const hint = rg ? t('tea_rules_range_hint', { min: rg[0], max: rg[1] }) : '';
    showStatus(t('tea_rules_invalid_prefix') + rulesFieldLabel_(badField) + hint + t('tea_rules_not_saved'), 'err', 'tea-rules-inline-status');
    const badEl = document.getElementById('rf-' + badField);
    if (badEl) badEl.focus();
    return;
  }
  if (btn) btn.disabled = true;
  try {
    const res = await callBackend(auth.apiUrl, {
      action: 'TEACHER_SET_RULES',
      teacherToken: auth.token,
      classId: classId,
      rules: readRulesForm_()
    });
    if (res && res.ok) {
      rulesPanelKey = '';
      const changedCount = previewAttendanceRuleChange((teacherState && teacherState.roster) || [], rulesPanelSaved, readRulesForm_()).length;
      const curSelClass = getActiveTeacherClassSelection_();
      if (!curSelClass || curSelClass === classId) {
        await applyTeacherState(res);
      }
      const tail = changedCount > 0 ? t('tea_rules_saved_tail', { count: changedCount }) : '';
      showStatus(t('tea_rules_saved') + tail, 'success', 'tea-rules-inline-status');
    } else {
      showStatus(formatTeacherApiError_(res), 'err', 'tea-rules-inline-status');
    }
  } catch (e) {
    showStatus(t('tea_rules_save_err'), 'err', 'tea-rules-inline-status');
  } finally {
    if (btn) btn.disabled = false;
  }
}

function exportTeacherRules() {
  const classId = document.getElementById('sel-tea-class').value || 'class';
  const json = exportAttendanceRulesJson(readRulesForm_(), classId);
  try {
    const blob = new Blob([json], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'ccs-quy-che-' + classId.replace(/[^A-Za-z0-9_-]/g, '') + '.json';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  } catch (e) {
    showStatus(t('tea_rules_export_err'), 'err', 'tea-rules-inline-status');
  }
}

function importTeacherRules(input) {
  const file = input && input.files && input.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    const parsed = parseAttendanceRulesJson(reader.result);
    input.value = '';
    if (!parsed) {
      showStatus(t('tea_rules_import_invalid'), 'err', 'tea-rules-inline-status');
      return;
    }
    rulesBasedOn = parsed.rules.presetId || 'default';
    fillRulesFields_(parsed.rules);
    onRulesFieldInput();
    showStatus(t('tea_rules_import_ok'), 'success', 'tea-rules-inline-status');
  };
  reader.onerror = () => showStatus(t('tea_rules_import_err'), 'err', 'tea-rules-inline-status');
  reader.readAsText(file);
}
