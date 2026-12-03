# CCS — ClassCheck System — Release Notes & Changelog (EN / VI)

## ENGLISH VERSION

### Version `v3.15.2` — *Expired `REVOKED` Device Unlock Deadlock & Exam-Ban History Contrast Fix*
* **Student Exam-Ban & Warning UI Contrast (`css/styles.css`)**:
  * **Fixed Invisible History Rows in `.att-ban-solid`**: Removed the `.att-ban-solid .att-history-time / .att-history-status { color: #ffffff }` override that rendered white text onto white `#ffffff` `.att-history-row` cards, keeping dark WCAG AA text inside history cards while retaining `#ffffff` only for `.att-history-empty`.
  * **High-Contrast Status Dots & Summary Row**: Added a crisp white ring (`box-shadow: 0 0 0 1.5px`) and `#7f1d1d` fill on `.att-ban-solid .stu-att-chips .att-dot.dot-a` so the Absent dot never blends into the `#dc2626` background, harmonized `.att-history-row-summary` colors across `OK` / `.att-warn-light` / `.att-ban-solid`, and prevented orphaned `/ 10` score wrapping on narrow viewports.
* **Device Lock & Unlock Reliability (`code3.15.2.text`)**:
  * **Resolved Expired `REVOKED` Unlock Deadlock**: Updated `getActiveBoundDeviceSet_` to read `Last_Reset_At` (col 7 of `Device_Registry`) and report `deviceBound = true` for `REVOKED` rows whose 15-minute re-bind window (`REVOKED_REBIND_WINDOW_MS_`) has expired, while keeping freshly unlocked (`<= 15m`) and never-registered students at `deviceBound = false`. Previously, once a `REVOKED` unlock expired without a re-bind, students were rejected with `ERR_CREDENTIAL_MISMATCH` while lecturers saw a disabled Unlock button.
  * **Instant Cache Invalidation on Device Mismatch**: Called `invalidateBoundDeviceSetCache_()` inside `planDevicePending_.commit` and `markDeviceSeen_` so any cached `DEV_BOUND_SET_V1` immediately refreshes when an expired-`REVOKED` student hits `DEVICE_MISMATCH`, surfacing `.btn-unlock-alert` on the next lecturer poll.
  * **Regression Tests (`test-v3151-audit.js`)**: Added end-to-end assertions covering fresh `REVOKED` (`deviceBound: false`), expired `REVOKED` + cached `DEV_BOUND_SET_V1` invalidation on `STUDENT_CHECKIN` mismatch (`deviceBound: true` + `pendingDevices`), and instant pending-device binding on `TEACHER_RESET_DEVICE`.
* **Version Bump (`index.html`, `sync.txt`, `js/schedule-config.js`, `js/student.js`, `js/teacher.js`, `code3.15.2.text`)**:
  * Synchronized version to `3.15.2` (`?v=3.15.2`, `SYSTEM_VERSION = '3.15.2'`, `CLIENT_APP_VERSION = '3.15.2'`) and renamed `code3.15.1.text` -> `code3.15.2.text`.

### Version `v3.15.1` — *Zero-Trust Full-Codebase Audit Remediation (C1, H1–H9, Medium Hardening & Shared GAS Test Harness)*
* **Critical Scale & Concurrency Fixes (`code3.15.1.text`)**:
  * **`[C1]` Sub-95KB Class Attendance Stats Cache**: Stripped per-day `history` out of shared `CLASS_ATT_STATS_V36_<classId>` into versioned per-student `CLASS_ATT_HIST_<classId>_<studentId>` entries (`CLASS_ATT_VER_<classId>`), added a strict `<= 95,000` UTF-8 byte guard with one-time `STATS_CACHE_OVERFLOW` audit logging, and isolated `cache.put` inside `updateStudentClassAttendanceStatsCacheInPlace_` so cache write errors never revert computed stats to a `10.0 / OK` fallback.
  * **`[H5]` Zero Full-Sheet Scans Inside Check-In Lock**: Warmed `SES_ATT_MAP_V36_<sessionId>` on session start, switched in-lock `findExistingAttendance` to cache-first lookup with 250-row reverse tail scanning (`scanSessionAttendanceRowsTail_`) on cache miss, and updated `revertProvisionalCheckins_` / `flagDuplicateCoordsRow_` to avoid full `Attendance_Log` scans.
  * **`[H6]` Arrival-Timestamp `P`/`L` Fairness**: Computed `P` vs `L` and `canUpgradeLate` from `Math.min(arrivalMs, Date.now())` captured at HTTP entry (`doPost`) so students tapping before `presentUntil` are never penalized by `LockService` queue wait times, while preserving `DEVICE_REBOUND`.
* **High-Severity Security, Auth & Safe Deletion Fixes (`code3.15.1.text`, `sync.txt`, `js/schedule-config.js`, `js/teacher.js`, `js/student.js`)**:
  * **`[H1]` Credential-Gated Cached Receipts**: Required `isStudentCredentialVerified_` before returning `REQ_REC_` or `SES_ATT_` cached receipts / `ERR_REVOKED_BY_TEACHER`, blocking student name, status, and attendance score disclosure to foreign devices.
  * **`[H2]` Hardened Lecturer `TEMP_PC_CODE` Verification & Brute-Force Ceiling**: Enforced per-device 5-fail lockout ahead of 6-digit checks (`callBackend` attaching persistent `credential`/`deviceFp` on all `TEACHER_*` requests), allowed authenticated lecturer polling (`AUTH_PASS_<clientKey>`) and legitimate lecturer logins through the 30-fail global threshold while imposing a hard `>=150` global flood ceiling against rotating-identity brute-force, and checked `TEMP_PC_PREV` / expired codes before lockouts so expired sessions return `ERR_UNAUTHORIZED` without incrementing failure counters.
  * **`[H3]` 2-Hour Client Session Alignment & Expiry Logout**: Aligned client `SESSION` auth TTL to 2 hours (`saveTeacherAuth` cross-clearing the opposite store and `getTeacherAuth` isolating corrupt `localStorage` JSON), automatically logging out with `tea_login_expired` (and surfacing `ERR_AUTH_LOCKED`) if auth expires while `#box-teacher-dashboard` is open.
  * **`[H4]` Deep-Link `?onboard=` & `?pair=` Endpoint Isolation**: Prevented `?onboard=` links from overwriting `apiUrl` on already-bound `cc_student_profiles`, and required explicit modal confirmation when onboarding a fresh student device or pairing a lecturer browser (`?pair=`) against a non-default API endpoint.
  * **`[H7]` Backup-First Safe Class Deletion**: Persisted `_Undo_Backup_Cache` snapshots before any sheet deletion or row rewrite in `deleteSelectedClasses`, and refactored `rewriteSheetRows_` to write `setValues` prior to clearing trailing rows so mid-flight RPC errors never wipe logs.
  * **`[H8]` & `[H9]` Locale-Safe Date Cells & iPhone GPS Trail Accuracy**: Prioritized native `Date` objects over `en-US` `m/d/yyyy` display strings in `parseDateCell_`, removed false-positive iPhone `ROUND_ACCURACY` flags when coordinates move (retaining `FROZEN_GPS`), and evaluated `STALE_GPS_TIMESTAMP` against both client and server-offset clocks (`ccsServerClockOffsetMs`) to avoid false flags on clock-skewed phones.
* **Medium Reliability, Accessibility, Documentation & Shared Test Harness (`code3.15.1.text`, `sync.txt`, `js/*.js`, `index.html`, `css/styles.css`, `RULES.md`, `scripts/harness/`)**:
  * Hardened `evaluateRound2Pin10s_` under `LockService` with per-`credHash` guard (`PIN_CGUARD_` isolating unregistered students from cross-device DoS) + 8-char `Pin_Check_Log` truncation after device verification, blocked in-flight duplicate `RL_CHK_` spam, added `ERR_SESSION_TODAY_EXISTS` duplicate R1 guard (exempting `_HIST` rows), batched contiguous `deleteRows` on cancel, added 300ms-timeout `REBUILD_DIRTY_<classId>` + 60s `REBUILD_BACKOFF_<classId>` retry guards, added `SES_ATT_MUT_` / `CLASS_ATT_MUT_` unlocked-reader race stamps, wired `bumpSyncWebMutation_()` (`QR_SYNC_WEB_MUTATION_MARKER`) on in-place `L -> P` / session / manual mutations, cached/tail-scanned `handleCheckReceipt` with credential-scoped `RL_CREC_`, whitelisted `qrMode`/`subAction`, and returned `ERR_RULES_STORAGE` on `CLASS_RULES_V1` 9KB quota errors.
  * Narrowed Weekly Report lock scope (`REPORT_LAST_EMPTY_KEY` on `NO_SESSIONS`), split `importPastDaysFromSheet_` locks per day (clearing `ROSTER_SYNC_META` on mid-loop busy so remaining days retry), probed single-candidate rosters & penalized `"Copy of"`/`"Bản sao"` in `resolveClassTargetFile_`, verified MSSV on Undo + flagged `oversized` Undo batches, hydrated ISO dates + invalidated surviving class session maps on class delete/restore, skipped unchanged `FIRST`-mode missing-today scans, preserved raw `CUSTOM` symbols, and used `inspectDriveFileById_` in fast no-op auto-sync checks.
  * Lowered `isSubmitting` prior to `renderTodayStudentReceipt` so successful check-ins immediately display `btn-checkin-done-P`/`L`, added `ERR_TIMEOUT` receipt recovery with `credential` + `sessionId`, kept `#stu-p2-pin-box` + locked GPS open on `BUSY`/`TIMEOUT`, rendered dynamic `/ ${baseVal}` base scores, purged stale/canceled `todayRec` across R1/R2, added `PING` in-flight/sequence/backoff guards, guarded stale class responses & confirm-modal `targetClassId` in `teacher.js`, surfaced `#app-modal-inline-status` inside open modals on past-session / group errors, prevented false Spot-Check revocation messages on network failure, routed clipboard fallback errors through `tea_copy_err`, enforced `<=100m` initial center auto-pin & `!3d!4d` Maps priority, raised Round 2 max duration to 30 mins, guarded 1500ms IndexedDB timeouts against overwriting `cc_device_cred` + `db.close()`, added `compareSemver_` + `window.name` reload guard, added 3-state device Unlock button (`deviceBound` cached via `DEV_BOUND_SET_V1`, greyed `disabled` `.btn-unlock-disabled` when unbound/revoked, clickable when bound, highlighted `.btn-unlock-alert` on pending switch), added `aria-expanded` + focus preservation on summary/roster keyboard toggles & `#15803d` WCAG contrast, expanded symmetric `I18N` to **457 keys**, documented `H10`/`H11` design boundaries in `RULES.md`, removed dead `TEACHER_ROTATE_STATIC_QR` / legacy cancel fallback, and built `scripts/harness/` + `test-v3151-audit.js` (23 total automated suites).
* **Version Bump (`index.html`, `sync.txt`, `js/schedule-config.js`, `js/student.js`, `js/teacher.js`, `code3.15.1.text`)**:
  * Synchronized version to `3.15.1` (`?v=3.15.1`, `SYSTEM_VERSION = '3.15.1'`, `CLIENT_APP_VERSION = '3.15.1'`) and renamed `code3.15.0.text` -> `code3.15.1.text`.

### Version `v3.15.0` — *Full 5-Phase System Overhaul, 10,800-Row Digital Twin, Red-Team Anti-Cheat Audit & Complete Documentation Sync*
* **5-Phase Lean Overhaul Consolidation (`v3.14.1` -> `v3.15.0`)**:
  * Consolidated all Phase 1–4 improvements: dynamic multi-class `PING` sync & `MULTIPLE_OPEN` resolution (`v3.14.1`), 55 backend/sync concurrency, TZ, leading-zero ID & Formula Injection fixes (`v3.14.2`), O(1) `VERIFIED_PLACES_V1_` persistence, O(tail) `Sessions_Log` reverse scan, 5-cluster `Code.gs`/`Sync.gs` deduplication & verified dead-code cleanup (`v3.14.3`), plus frontend dead-code removal, 433-key symmetric `t()` I18N, dynamic `cc_cached_schedules`, `CLIENT_APP_VERSION` silent reload, modal focus-trap/`Esc` stack & Chrome CDP 5-viewport audit (`v3.14.4`).
* **Digital Twin 30-Session Semester Simulation (`test-p5-digital-twin.js`, `DT-01..DT-09`)**:
  * Simulated **6 classes × 60 students × 30 sessions = 10,800 student-session outcomes** (12,264 `Attendance_Log` rows, 987 live `handleStudentCheckIn` calls, shared multi-class leading-zero IDs, make-up session cancellation, class delete/restore with 48h `QR_SES_RESTORE_TAIL_PAD`, two-way Sheet/`_Sync_Base` conflict resolution & Undo, `Start New Semester` Drive backup & reset, and 10,800-row O(1)/O(tail) latency benchmarks).
* **Red-Team Anti-Cheat & 0-False-Positive Audit (`test-p5-redteam.js`, `RT-01..RT-10`, `FP-01..FP-09`)**:
  * Verified 10 adversarial attack vectors (unauthenticated `PING` leaks, teacher brute-force lockouts, `PIN_10S` expiry/lock/relay, GPS spoof/mock/frozen/round-accuracy, duplicate-coord & `deviceFp` collusion rings, outlier hijack, `OLD_DEVICE_USED` bypass, onboarding/check-in rate-limit floods, cross-student `requestId` replay, Formula Injection) alongside 9 legitimate student personas with **0 false positives**.
* **Phase 5 Verification Hardening (`js/attendance-rules.js`, `code3.15.0.text`)**:
  * Aligned `evaluateAttendanceRules` (`js/attendance-rules.js`) with backend `evaluateAttendanceRules_` (`code3.15.0.text`) using `toFiniteNonNeg` and `Math.round(... * 100) / 100` on `warnAbsThreshold` / `warnScoreThreshold` to eliminate IEEE-754 boundary divergence.
  * Applied `sanitizeSheetCell_(studentId)` to `Device_Registry` column 1 writes in `handleStudentOnboard` and `verifyStudentCredential` auto-bind (`code3.15.0.text`), neutralizing Formula Injection payloads without breaking `normalizeId` lookups.
  * Guarded `handleStudentCheckIn` smart fallback (`code3.15.0.text`, `js/student.js`) via `manualClassSelected` so explicitly selecting a closed enrolled class returns `ERR_SESSION_CLOSED` (with authenticated `openClassId` hint for `stu_wrong_class_hint`) instead of silently redirecting to another open class, while preserving fast 1-tap auto-fallback when no class was manually chosen; added `@` text formatting on `Audit_Log` column `D` (`Target`) so leading-zero student IDs are preserved.
  * Made Lecturer **Split Groups** and **Random Check** sticky across modal close/reopen and browser tab reloads (`js/teacher.js`, `js/schedule-config.js`): reopening either dialog preserves the current groups (`Split Groups` / `Split Again`) and the currently called student without auto-advancing, with a clean `[Close] [Reset] [Call Next]` navigation bar and separated `Revoke & Lock (-)` control inside **Random Check** (`cc_tea_spot_<classId>`, `cc_tea_grp_<classId>`).
  * Modern Web UI & Accessibility Refinement (`index.html`, `css/styles.css`, `js/schedule-config.js`, `js/student.js`, `js/teacher.js`): preserved intentional leading/trailing whitespace & newlines across all 10 prefix/suffix `I18N` keys in `t()` (fixing `Attendance policy:Custom` -> `Attendance policy: Custom` with a dedicated policy pill badge), eliminated all inline `style="..."` attributes across HTML/JS, reorganized Lecturer Panel 2 into a dedicated classroom action strip (`flex-wrap: balance`), unlocked 2-column responsive layout on Attendance Policy fields (`>=640px`), added `inert` background locking + `overscroll-behavior: contain` + `scrollbar-gutter: stable` on modals/lists, added `viewport-fit=cover` safe-area insets + `scroll-padding`, pointer-adaptive `44px` touch targets (`@media (pointer: coarse)`), `accent-color` theming, semantic `<nav>`/`<h2>` headings + `aria-hidden` decorative SVGs, and `@starting-style` / `prefers-reduced-motion` animation guards.
* **Documentation & Quantitative Reporting (`RULES.md`, `CLAUDE.md`, `BEFORE_AFTER_REPORT.md`, `TEAMWORK_RUN_NOTES.md`)**:
  * Reconciled all sections (`§0–§8`, including `§1.1`, `§3`, `§6`, `§7`) of `RULES.md` against `code3.15.0.text`, `sync.txt`, `js/*.js`, `index.html`, `css/styles.css`, and `presets.json`.
  * Updated `CLAUDE.md` (22 test suites, `js/attendance-rules.js`, `presets.json`, `BEFORE_AFTER_REPORT.md`, `TEAMWORK_RUN_NOTES.md`) and published complete Before (`4e1a22e`, `v3.14.0`) vs After (`v3.15.0`) line/KB/10.8k-benchmark metrics and line-referenced bugfix catalog in `BEFORE_AFTER_REPORT.md` + execution ledger in `TEAMWORK_RUN_NOTES.md`.
* **Version Bump (`index.html`, `sync.txt`, `js/schedule-config.js`, `js/student.js`, `js/teacher.js`, `code3.15.0.text`)**:
  * Synchronized version to `3.15.0` (`?v=3.15.0`, `SYSTEM_VERSION = '3.15.0'`, `CLIENT_APP_VERSION = '3.15.0'`) and renamed `code3.14.4.text` -> `code3.15.0.text`.

### Version `v3.14.4` — *Phase 4 Frontend Cleanup, Full Bilingual `t()` I18N, Dynamic Schedule Cache & Modal/Timer Hardening*
* **Verified Dead-Code Removal (`css/styles.css`, `index.html`, `js/schedule-config.js`, `js/student.js`)**:
  * Removed 24 unused CSS rule blocks + `@keyframes ccsCheckDraw` (preserving all dynamic classes `.st-*`, `.alert-err`, `.chip-dot`, `.dot-*` and split-view/spotlight rules), removed dead `#student-shield-box`, `#student-today-receipt` (and `js/student.js` reference), 6 unused SVG `<symbol>` definitions, and 17 unused `I18N` keys (retaining all 14 backend-emitted dynamic keys incl. `ALREADY_RECORDED`).
* **Full Bilingual `t(key, params)` I18N (`index.html`, `js/schedule-config.js`, `js/student.js`, `js/teacher.js`)**:
  * Added symmetric `t(key, params)` helper with `{param}` interpolation and emoji stripping, extended `applyLanguage()` to translate `[data-i18n-aria]` and `document.title`, added missing `data-i18n*` attributes in `index.html`, and consolidated scattered inline `currentLang === 'en'` / `isEn` UI branches across frontend controllers into `I18N` with 100% VI/EN key parity.
* **Dynamic `cc_cached_schedules` & Clean `CLASS_SCHEDULE = []` (`js/schedule-config.js`)**:
  * Cleared hardcoded personal class schedules (`CLASS_SCHEDULE = []`) and persisted live server schedule metadata (`calendarEvents` + `classSchedules`) to `localStorage` under `cc_cached_schedules` via `loadCachedSchedules_()`, `saveCachedSchedules_()`, and `getEffectiveScheduleEntries_()`.
* **Silent Version Auto-Reload (`js/schedule-config.js`)**:
  * Added `CLIENT_APP_VERSION = '3.14.4'` and `maybeScheduleSilentVersionReload_(serverVersion)` wired into `callBackend` with a one-time `sessionStorage` guard (`cc_ver_reloaded_<ver>`) and deferral (`_pendingReloadVersion`) while submitting, checking GPS, running teacher controls/manual marks, typing in `#stu-p2-pin-box`, or inside any open modal.
* **Modal Focus Traps, `Esc` Stack, Timer/Listener Cleanup & Student Polish (`js/schedule-config.js`, `js/student.js`, `js/teacher.js`)**:
  * Added unified `Tab`/`Shift+Tab` focus trapping, topmost-modal `Esc` priority (`#confirm-modal` > `#center-modal` > `#app-modal`), `#center-modal` initial focus + focus restore + `busy` guard, `stopStudentLiveSessionPolling()` wired on `switchMode`, `hideUndoToast()` on `switchMode`, tracked expiry refresh timeout in `stopAllTeacherTimers()`, nulled cleared interval handles, moved `teacher.js` `visibilitychange` listener from `window` to `document`, and fixed `ensureClassInStudentProfile_` so empty `sessionMeta.activeSessionId` preserves existing `entry.activeSessionId`.
* **Version Bump (`index.html`, `sync.txt`, `js/schedule-config.js`, `js/student.js`, `js/teacher.js`, `code3.14.4.text`)**:
  * Synchronized version to `3.14.4` (`?v=3.14.4`) and renamed `code3.14.3.text` -> `code3.14.4.text`.

### Version `v3.14.3` — *Phase 3 O(1) End-of-Term Optimization, Backend Deduplication & Verified Dead-Code Cleanup*
* **O(1) Verified Places Persistence (`code3.14.3.text`, `sync.txt`)**:
  * Persisted per-class `VERIFIED_PLACES_V1_<classId>` in `PropertiesService.getScriptProperties()` (guarded via `getScriptPropSafe_` / `setScriptPropSafe_` / `delScriptPropSafe_`, zero `getKeys()`), serving `getVerifiedPlaces_(ss, classId)` in O(1) from `CacheService` -> `ScriptProperties` (0 Sheet reads after 10-minute cache expiry) with lazy one-time Sheet backfill, while keeping `bypassCache === true` recomputation.
  * Added incremental `SES_VP_TRK_<sessionId>` promotion in `handleStudentCheckIn` when a `LOCKED` session reaches `>= 3` distinct `STUDENT_APP` `P`/`L` students (with `dupWith` revocation), and cleared `VERIFIED_PLACES_V1_<classId>` in `CANCEL_MISTAKEN_SESSION`, `startNewSemesterWizard`, and `sync.txt` `invalidateCachesAfterClassMutation_`.
* **O(tail) Reverse-Scan `Sessions_Log` (`code3.14.3.text`, `sync.txt`)**:
  * Rewrote `getTodayClassSessionsBundle_` to scan `Sessions_Log` bottom-up in `100`-row chunks (`cutoffMs = dayStartMs - 24h`), breaking immediately once `p1Session && p2Session` or `consecutiveOldLiveRows >= 25 + QR_SES_RESTORE_TAIL_PAD` (safely skipping `/_HIST$/i` & `openedAtMs <= 0` rows while preserving `C1-07`, `C2-04` overnight rollover, and `restoreDeletedClassBackup_`).
* **5-Cluster Backend Deduplication (`code3.14.3.text`, `sync.txt`)**:
  * Unified `isRound2SessionSync_` -> `isRound2Session_`, `pickStudentIdCellSync_` -> `pickStudentIdCell_` (plus fixed standalone `''` vs `'0000'` quirk), `normalizeStudentId_` -> `normalizeId`, `classifySheetCellColorLocal_` -> `classifySheetCellColor_`, `parseScheduleInfoSync_` -> `parseClassScheduleInfoBackend` (backporting `B19` date-stripping & `[:.]?` and eliminating 2 duplicate regex parsers in `sync.txt`), and `safeSheetCell_` -> `sanitizeSheetCell_` (aligning `'-'` & `[\r\n\t]+` collapse), preserving 100% standalone `sync.txt` test compatibility.
* **Verified Dead-Code Cleanup (`code3.14.3.text`, `sync.txt`)**:
  * Removed 30-key `CLASSES_MAP_V32_*` loop in `buildBaseCacheKeysToClear_`, `REOPEN_5M` dead branch (adding `SpreadsheetApp.flush()` before `invalidateClassCache(classId)` at `calibrateOnly` and `existingOpen` updates), dead `ROTATING` QR logic in `OPEN_ROUND_2` & `verifyClassroomQr`, dead `QR_SHEET_PAST_HISTORY_*` read loop in `buildGroupedClassDayRecords_`, and dead menu aliases (`dongBoTatCaLop`, `undoLanVuaDongBo`, `undoLastAttendanceSync`) in `sync.txt`.
* **Tests & Version Bump (`index.html`, `sync.txt`, `js/schedule-config.js`, `js/student.js`, `js/teacher.js`, `code3.14.3.text`)**:
  * Added `test-p3-scale-dedup.js` to `run-all-tests.js`; bumped version to `3.14.3` (`?v=3.14.3`) and renamed `code3.14.2.text` -> `code3.14.3.text`.

### Version `v3.14.2` — *Phase 2 Deep Fuzzing, Concurrency/Sync Hardening & 55 Backend/Sync Security & Correctness Fixes*
* **Concurrency, Idempotency & Locking (`code3.14.2.text` — 31 fixes, `C1-01`..`C5-09`)**:
  * Scoped `teacherReqCacheKey_` by `(action, subAction, target)` inside `'TEA_REQ_' + rid`, added `LockService` + `requestId` deduplication across `TEACHER_MANUAL_MARK`, `TEACHER_RESET_DEVICE`, `TEACHER_TOGGLE_REG`, and `TEACHER_ROTATE_STATIC_QR`, and added internal `LockService` guards in `rebuildSingleClassGrid` without breaking deferred lock release.
  * Eliminated `HIST`-row shadowing of active sessions in `getAllLatestSessionsMap`, enforced `bypassCache = true` in `findExistingAttendance` inside check-in lock, updated `canUpgradeLate` rows in-place, moved `DEV_PEND_` commit inside `LockService`, and cleared `DEV_OK_` / `SES_ATT_` / `PIN_GUARD_` / `REQ_REC_` on `CANCEL_MISTAKEN_SESSION`.
* **Timezone, `PIN_10S`, Leading-Zero IDs & Formula Injection (`code3.14.2.text`)**:
  * Fixed `formatIso` explicit offset + `wallTimeToMsInZone_` / `parseSheetTimeMs` TZ round-trip, `evaluateRound2Pin10s_` mid-bucket `-2..-6` priority & `checkMs <= 0` guard, overnight session rollover in `getTodayClassSessionsBundle_`, and `isSessionRowStillOpen_` / `handleTeacherControlSessionLocked_` closed-row validation.
  * Normalized invisible Unicode & leading apostrophes in `normalizeId`, preserved leading-zero IDs via `getDisplayValues()` + `pickStudentIdCell_`, blocked Formula Injection (`sanitizeSheetCell_`) across all `Attendance_Log` / `Pin_Check_Log` / `Device_Registry` / `Audit_Log` / roster writes, guarded `handleTeacherRebuildReport` (incl. `classId === ''` rebuild-all) and `rebuildSingleClassGrid` against `SYSTEM_TABS` / `_Sync_Base` / `_Undo_Backup_Cache` overwrites (`ERR_INVALID_CLASS`, `C5-09`), enforced `TEACHER_MANUAL > P > E > L` precedence, clamped Haversine inputs, and rejected `accuracy: 0`.
* **Two-Way Sync, Sheet Parsing & Security (`sync.txt` — 24 fixes, `B1`..`B24`)**:
  * Fixed `skippedSids` infinite loop (`B1`), concurrent Drive Sheet edit masking (`B2`), multi-day fallback Master Sheet updates (`B3`), `SYNC_SKIP_DAY` Button 2 rescue (`B4`), `SYNC_PAUSE_STYLE` false trigger (`B5`), partial undo pause & numeric `0` restore (`B6`), UTF-8 `persistUndoBatch_` byte cap (`B7`), `_Sync_Base` cleanup on class delete (`B8`), zero-padded `normSyncDayKey_` (`B9`), and `RED_SKIP` priority (`B10`).
  * Preserved leading-zero IDs with `@` formatting + `pickStudentIdCellSync_` (`B11`), aligned short/date-like student IDs with names (`B12`), fixed cross-TZ/cross-realm `parseDateCell_` (`B13`), validated calendar/leap/year rollover dates (`B14`), improved `detectSheetLayout_` `MSSV` / 2-col name detection (`B15`), applied `safeSheetCell_` (`B16`) & `@` on 35k backup chunks (`B17`), escaped `[` / `]` / `=` against `[[...]]` XSS (`B18`), hardened `getClassEndTimeOnCalendarMs_` (`B19`), fail-closed `assertReportAdmin_` (`B20`), DST-safe `buildWeeklyReportData_` (`B21`), unified `syncSingleClassRosterFromDrive_` under `withMasterWriteLock_` (`B22`), stripped invisible Unicode & leading apostrophes in `normalizeStudentId_` (`B23`), and trimmed display values before `/^0\d+$/` in `pickStudentIdCellSync_` (`B24`).
* **Tests**: added `test-p2-fuzz-backend.js` (32 checks `C1-01`..`C5-09`, incl. 500–2000-trial property fuzzers) and `test-p2-fuzz-sync.js` (26 checks `B1`..`B24`, incl. 5000-trial merge & 1000-trial style fuzzers) to `run-all-tests.js`.
* **Version Bump (`index.html`, `sync.txt`, `js/schedule-config.js`, `js/student.js`, `js/teacher.js`, `code3.14.2.text`)**:
  * Version set to `3.14.2` (cache busters `?v=3.14.2`). Backend file renamed from `code3.14.1.text`.

### Version `v3.14.1` — *Dynamic Multi-Class Student Sync, Simultaneous Open-Session Resolution & 6 Edge Fixes*
* **Feature: Dynamic student class list via `PING`**: authenticated `handlePing` now collects `enrolledClassIds` inside its existing roster check (zero extra Sheet reads), scopes `studentStats` to `enrolledClassIds`, and hides `enrolledClassIds` when unauthenticated. On the frontend, `syncStudentLiveScheduleFromServer()` awaits `ensureDeviceVaultReady()`, dynamically rebuilds `activeProfile.enrolledClasses` (adding newly enrolled classes, removing dropped classes, updating metadata/stats), syncs all 3 storage layers (`localStorage`, Cookie `cc_stu_min_profile`, IndexedDB `CCS_Security_Vault_v1`), and refreshes the selector.
* **Feature: Simultaneous open-session schedule resolution**: `resolveActiveClassBySchedule()` returns `OPEN_SESSION` immediately when 1 class is open; when `>= 2` classes are open simultaneously, it narrows Google Calendar / Sheet Period / `CLASS_SCHEDULE` matching to those open classes and returns `MULTIPLE_OPEN` (`isOffHours: false`, empty `matchedClassId`) instead of silently picking the first open class.
* **Fix: Shared class resolution & `ERR_PIN_REQUIRED` class context**: `handleStudentCheckIn()` includes `classId` and `className` in `ERR_PIN_REQUIRED` after smart-fallback; frontend shares `resolveEffectiveStudentClassId_` between 1-tap GPS and `executeStudentCheckIn()` and uses `ensureClassInStudentProfile_` for `receipt.classId` (including `CHECK_RECEIPT`) and `ERR_PIN_REQUIRED`.
* **Edge Fixes (6 patches)**:
  1. Per-class device-used key `'DEV_OK_' + studentId + '_' + classId` in `handleStudentCheckIn` and `usedTodayInClass_` so same-day check-in in one class never blocks another class with `OLD_DEVICE_USED`.
  2. Removed `openSesClass` fallback on `MULTIPLE_OPEN` in `js/student.js` and updated `#stu-schedule-hint` to show a multiple-open-classes prompt instead of "Outside scheduled hours" (keeping `js/teacher.js` fallback intact).
  3. Added `lastAutoFocusedOpenSessionId` + `studentHasManuallySelectedClass` so a newly opened single session auto-focuses once while preserving manual class selection across 5-second `PING` ticks.
  4. `ensureClassInStudentProfile_` and `handleOneTapGpsCheckIn()` populate `{ sessionOpenNow: true, activeRound, activeSessionId, activeQrMode }` and render `<option>` via `onStudentInstChange(true)` before setting `selClassEl.value`, preventing 5-second `PING` from closing `#stu-p2-pin-box` when tapped before the first `PING`.
  5. Re-read fresh `getStudentProfiles()[activeInst]` after `await callBackend` in `syncStudentLiveScheduleFromServer()` before merging `enrolledClassIds` and saving.
  6. Synchronized version `3.14.1` across `code3.14.1.text`, `sync.txt`, `index.html`, `js/schedule-config.js`, `js/student.js`, `js/teacher.js`, and `changelog.md`.
* **Tests**: added `test-multi-class-student.js` (7 core scenarios + 6 edge cases) in `run-all-tests.js`.
* **Version Bump (`index.html`, `sync.txt`, `js/schedule-config.js`, `js/student.js`, `js/teacher.js`, `code3.14.1.text`)**:
  * Version set to `3.14.1` (cache busters `?v=3.14.1`). Backend file renamed from `code3.14.0.text`.
  * Backend change needs an Apps Script deploy (`New version`) to take effect.

### Version `v3.14.0` — *Device Unlock Binds the Right Phone, Students Get Back In Automatically & Headcount Box Removed*
* **Feature: Unlock binds the waiting device**: when a student's check-in is refused with `[DEVICE MISMATCH]` (after passing PIN/QR and GPS), the server remembers that device for 30 minutes (cache only, no new Sheet columns). The lecturer's `Unlock` button for that student turns blue (same as the sign-in button); pressing it binds exactly that device instead of "whichever device checks in first".
* **Feature: Automatic check-in after unlock**: the waiting student's screen shows "Waiting for the lecturer to unlock…". The existing 5-second PING notices the unlock and submits one check-in with a fresh GPS fix (no new requests). Students who lost all local data re-register and queue the same way while a session is open.
* **Fair arrival time**: if the lecturer unlocks within 10 minutes and the student is within 50 m of the first refused attempt, the arrival time is the first attempt (source `DEVICE_REBOUND`).
* **Anti-cheat**: no automatic binding when two different devices try the same Student ID, when the device matches another student who just checked in, when the old device already checked in today in that class, or on mock-GPS suspicion — the button then unlocks the old way and the confirm box warns "Suspected cheating". Registration screen refusals never bind a device. A REVOKED unlock only re-binds through a check-in in an open session within 15 minutes. Browser type is logged to `Audit_Log` (`DEVICE_MISMATCH`) as a fixed label only.
* **Hint**: pages opened inside Zalo, Messenger, Facebook or the Google app ask students to open in Chrome/Safari.
* **Change: Headcount box removed** from the lecturer roster (GPS fallback mode).
* **Note**: devices unlocked before this version more than 15 minutes ago need one more `Unlock`.
* **Tests**: new `test-device-pending.js`.
* **Version Bump (`index.html`, `sync.txt`, `js/schedule-config.js`, `js/student.js`, `js/teacher.js`, `RULES.md`, `code3.14.0.text`)**:
  * Version set to `3.14.0` (cache busters `?v=3.14.0`). Backend file renamed from `code3.13.0.text`.
  * Backend change needs an Apps Script deploy (`New version`) to take effect.

### Version `v3.13.0` — *Semester Reset With Full Backup, Weekly Attendance Report by Email & Cleaner Temporary Code*
* **Feature: Safer New Semester**: `Start New Semester` now backs up the whole Sheet first, then clears classes, class tabs, students, attendance, `_Sync_Base`, schedules and attendance rules. If the backup fails, nothing is deleted. System configuration and `Audit_Log` are kept, so the system does not need to be set up again.
* **Feature: Weekly Attendance Report by email**: new Sync menu item `6. Weekly Report`, off by default. Only the Sheet owner can change its settings (day/time). The report goes to the Sheet owner or to the chosen email. Warnings follow each class's attendance rules (exam ban, at risk of exam ban, needs monitoring), shown in the new `NEW` card. A `Send now` button in the dialog mails the report immediately (does not affect the weekly schedule). Mail permission is requested automatically on first send.
* **Change: Temporary code**: removed from cell `C9`; it can now be viewed only from menu `4`.
* **Change: Lecturer login**: removed the "Sign-in persistence" dropdown. A 6-digit code from menu `4` signs out automatically after 60 minutes (classroom computer); a Master Key keeps the sign-in.
* **Cleanup**: removed the unused `FAILED_AUTH_COUNT` and `AUTH_LOCKOUT_UNTIL` properties (replaced by per-device lockout).
* **Version Bump (`index.html`, `sync.txt`, `js/schedule-config.js`, `js/student.js`, `js/teacher.js`, `RULES.md`, `code3.13.0.text`)**:
  * Version set to `3.13.0` (cache busters `?v=3.13.0`). Backend file renamed from `code3.12.0.text`.
  * Backend change needs an Apps Script deploy (`New version`) to take effect.

### Version `v3.12.0` — *Self-Learned Class Places, DUAL Mode for New Places & Safer Manual Centre Setting*
* **Feature: Self-learned class places**: each class remembers up to `5` places where at least `3` real students were marked present (only student sources count; manual marks and Sheet sync do not). No new storage location is added.
* **Feature: DUAL mode for a new place**: when lecturer GPS is good (accuracy ≤ 100 m) but far from the centre (home, a new campus, wrong GPS), the session runs in DUAL mode. It accepts students near the lecturer GPS or near the centre/verified places. Once 3 students are on one side, that side is locked and students on the other side are returned absent (manual marks / Sheet values are not overwritten). The "20000 m away" case no longer occurs.
* **Feature: Stable long-term centre**: the saved centre changes only when good lecturer GPS is near the centre/a verified place, or after ≥3 students confirm a new place (Audit `CLASS_CENTER_SET`, source `AUTO_CONFIRMED`). GPS tests at home with 1-2 devices leave no trace.
* **Fix: Stale centre self-heals**: when good lecturer GPS is near a verified place, the centre moves to that place. Fallback mode uses both the centre and the verified places.
* **Feature: Manual "Set class centre"**: a class with no centre saves it immediately (first-time setup); a class that already has one applies it only to the open session (saved long-term once 3 students confirm). The control sits in the advanced block when a centre exists; pinning a point more than 850 m from the old centre requires two confirm clicks.
* Lecturer GPS with accuracy >100 m or missing accuracy never writes to the class centre.
* **UI**: the `TEACHER_GPS_FAR` warning is replaced by lighter `NEW_PLACE_PENDING` / `DUAL_PENDING` info with (x/3) progress.
* **Tests**: new test `test-gps-places.js`.
* **Operational note**: the verified-places list scans `Sessions_Log` and `Attendance_Log` when its 10-minute in-memory cache expires; measure timing on large data.
* **Version Bump (`index.html`, `sync.txt`, `js/schedule-config.js`, `js/student.js`, `js/teacher.js`, `RULES.md`, `code3.12.0.text`)**:
  * Version set to `3.12.0` (cache busters `?v=3.12.0`). Backend file renamed from `code3.11.1.text`.
  * Backend change needs an Apps Script deploy (`New version`) to take effect.

### Version `v3.11.1` — *Fixes: Abandoned Session No Longer Resets Class Centre & Centre Picker Opens at Saved Centre*
* **Fix: Abandoned session no longer resets the class centre**: closing a session opened by mistake no longer resets the class centre to the coordinates of the previous session, so the centre the lecturer just set is kept.
* **Fix: Centre picker opens at the saved centre**: the server now returns `classCenter` in the lecturer state, and the "Set class centre" box opens at the saved centre of the class instead of always at the device GPS.
* **Tests**: regression tests added in `test-gps-anchor.js` and `test-gps-ui.js`.
* **Version Bump (`index.html`, `sync.txt`, `js/schedule-config.js`, `js/student.js`, `js/teacher.js`, `RULES.md`, `code3.11.1.text`)**:
  * Version set to `3.11.1` (cache busters `?v=3.11.1`). Backend file renamed from `code3.11.0.text`.

### Version `v3.11.0` — *Classroom Centre Picker (Map / Coordinates), Fallback Cluster Anchor & GPS Anti-Spoof Flags*
* **Feature: Classroom Centre Picker**: the lecturer sets the classroom centre on a map (Leaflet / OpenStreetMap), from GPS, or by pasting coordinates or a Google Maps link. A class without a centre must have one set before its first session. The hard-coded IUH coordinates on class creation are removed; the optional Script Property `QR_DEFAULT_CAMPUS_LATLNG` sets a default.
* **Feature: Lecturer GPS Guard**: lecturer GPS more than `QR_CAMPUS_MAX_M` (default 850 m) from the saved centre no longer overwrites the centre. The system falls back automatically and raises a warning.
* **Feature: Fallback Cluster Anchor (no lecturer GPS)**: the centre is locked to a cluster of at least 3 nearby students within `QR_FALLBACK_MAX_M` (default 200 m) of the class centre. Students outside the cluster are returned absent and logged as `ANCHOR_OUTLIER_REVERTED` in `Audit_Log` (manual marks and Sheet values are not overwritten). The cluster centre applies to that session only.
* **Feature: Headcount on Lecturer Panel**: when the fallback runs, the lecturer panel shows marked students vs. students counted, with suspicious students listed first.
* **Anti-Spoof GPS Flags**: detects frozen GPS (`FROZEN_GPS`), round accuracy values (`ROUND_ACCURACY`) and identical 6-decimal coordinates across students (`DUPLICATE_COORDS`). Flagged students are never used as centre samples.
* **Timezone**: read from Script Property `QR_TIMEZONE` (default: script timezone, then Asia/Ho_Chi_Minh). The lecturer timezone is saved automatically only when the system has no session yet.
* **Audit / Tests**: new entries `CLASS_CENTER_SET` and `ANCHOR_OUTLIER_REVERTED`. New tests `test-gps-anchor.js` and `test-gps-ui.js`.
* **Version Bump (`index.html`, `sync.txt`, `js/schedule-config.js`, `js/student.js`, `js/teacher.js`, `RULES.md`, `code3.11.0.text`)**:
  * Version set to `3.11.0` (cache busters `?v=3.11.0`). Backend file renamed from `code3.10.1.text`.
  * Backend change needs an Apps Script deploy (`New version`) to take effect.

### Version `v3.10.1` — *Run Gate for the 5-Minute Two-Way Sync Trigger (Quota Protection)*
* **Fix / Performance: Run Gate for Sync Trigger**: the 5-minute two-way sync trigger now has a cheap run gate. It runs the full sync only when today has an attendance session (open until 3 hours after it closes), or when a class has a schedule today within [start time − 45 min, end time + 3 h]. Outside those windows it exits almost immediately without reading Drive, and runs the full sync only every 30 minutes. If there is no schedule data, it runs within 06:00–23:00.
* **Purpose**: keeps trigger usage within the ~90 min/day quota of a standard Google account. Manual runs are not affected.
* **Log**: `SYNC2W_RUN` entries in `Audit_Log` now include `gate=active|idle`.
* **Version Bump (`index.html`, `sync.txt`, `js/schedule-config.js`, `js/student.js`, `js/teacher.js`, `RULES.md`, `code3.10.1.text`)**:
  * Version set to `3.10.1` (cache busters `?v=3.10.1`). Backend file renamed from `code3.10.0.text`.
  * Backend change needs an Apps Script deploy (`New version`) to take effect.

### Version `v3.10.0` — *Two-Way Sync Within ~5 Minutes, Cell-Level Web-to-Sheet Push, Manual Mark Fixes & Audit Log for Rejected Onboarding*
* **Two-Way Sync (Sheet / XLSX to Web)**: edits made in the lecturer's Google Sheet or `.XLSX` reach the web and students within about 5 minutes.
* **Two-Way Sync (Web to Sheet)**: edits made on the web are pushed to the Sheet only for the cells that changed. The whole column is never overwritten.
* **Conflict Rule**: when both sides change the same cell, the Sheet wins.
* **Blank = Present**: a blank cell counts as present, but only for a session that exists and already has baseline data.
* **Sync Trigger**: the sync trigger runs every 5 minutes instead of 15. The 23:00-06:00 quiet window is removed.
* **Baseline Storage**: baseline data is kept in the hidden tab `_Sync_Base`.
* **Undo Sync**: pauses sync for that day until Sync is pressed manually.
* **Fix: Manual Present (P) on Old Sessions**: for past sessions that have both Session 1 and Session 2, a manual Present used to write only one session and left Late (L). Both sessions are now written.
* **Fix: Manual Marks Validation**: manual marks accept only `P / L / E / -`, so formula strings can no longer reach `Attendance_Log`.
* **Fix: Writes During Sync**: check-ins made during a sync are no longer overwritten by old Sheet values, and a cell the lecturer edits mid-sync is not overwritten. The Apps Script 6-minute limit is checked during writes.
* **Added: Audit Log**: `ONBOARD_REJECTED` (error code + MSSV, no device ID) is written to `Audit_Log` when an MSSV link is rejected.
* **Note for Deploy**: after deploying, open the Sheet once so the 15-minute trigger is replaced by the 5-minute one. Delete any old `QR_SHEET_PAST_HISTORY_*` Script Properties.
* **Version Bump (`index.html`, `sync.txt`, `js/schedule-config.js`, `js/student.js`, `js/teacher.js`, `RULES.md`, `code3.10.0.text`)**:
  * Version set to `3.10.0` (cache busters `?v=3.10.0`). Backend file renamed from `code3.9.2.text`.
  * Backend and Sync changes need an Apps Script deploy (`New version`) to take effect.

### Version `v3.9.2` — *Strict Attendance Rule Validation, Present-Colour Sync Fix & Safe XLSX Overwrite Guard*
* **Rules Validated Before Save**: a blank, out-of-range or non-numeric rule value is now rejected instead of silently clamped. Before, a threshold of `-1` became `0` (one absence banned a student from the exam) and a blank total of sessions became `1`. Invalid fields are marked in the form (`min`/`max`/`required`) and named in the message; nothing is saved. The backend returns `ERR_INVALID_RULES` (with `field`) for the same checks.
* **Sync Reads the Present Colour**: with `CUSTOM` marks, a cell filled with the configured `Present` background is read as `P`, so a column where the whole class is present still counts as one session.
* **Safe XLSX Overwrite**: if Sync cannot read the target `.XLSX` modified time, it stops and does not overwrite the file. Before, it still wrote.
* **New Tests**: rule validation (frontend and backend agree), `presentBg` classification and the XLSX overwrite guard, in `test-attendance-rules.js` and `test-sync-marks.js`.
* **RULES.md §3.4**: one new line; every rule value must be valid on save, or the save is rejected.
* **Version Bump (`index.html`, `sync.txt`, `js/schedule-config.js`, `js/student.js`, `js/teacher.js`, `css/styles.css`, `RULES.md`, `code3.9.2.text`)**:
  * Version set to `3.9.2` (cache busters `?v=3.9.2`). Backend file renamed from `code3.9.1.text`.
  * Backend and Sync changes need an Apps Script deploy (`New version`) to take effect.

### Version `v3.9.1` — *Sync Reads Custom Attendance Marks, Attendance Rules Panel Polish*
* **Sync Reads Back Custom Marks**: `Sync.gs` reads attendance cells by the symbols and colors set in `Attendance Mark Settings` (`CUSTOM` mode) first. Before, a custom absent symbol such as `KP` was read as present, and colors other than default yellow/orange were not recognized. The old detection (yellow/orange and default `X/A/P/L/E`) stays as fallback.
* **New Test**: `test-sync-marks.js` (18 cases, including free-text day and period detection), added to `run-all-tests.js`.
* **Attendance Rules Panel**: classes without a saved rule open with `Custom` selected and default numbers prefilled; repeated labels removed; compact form; the notice after saving says how many students changed status; students no longer switch to the default rule right after check-in.
* **Version Bump (`index.html`, `sync.txt`, `js/schedule-config.js`, `js/student.js`, `js/teacher.js`, `css/styles.css`, `RULES.md`, `code3.9.1.text`)**:
  * Version set to `3.9.1` (cache busters `?v=3.9.1`). Backend file renamed from `code3.9.0.text`.
  * Backend and Sync changes need an Apps Script deploy (`New version`) to take effect.

### Version `v3.9.0` — *Per-Class Attendance Rules (Presets, Detailed Editor, Preview & JSON Import/Export), Accent-Insensitive Search, Student ID Rule & Sync Hardening*
* **Per-Class Attendance Rules (`CLASS_RULES_V1`)**: each class can have its own scoring and exam-ban rules. Classes without a saved rule keep the IUH formula from `RULES.md` 3.1-3.3, so nothing changes for them.
  * **Preset dropdown**: `IUH` (default) and `Attendance only, no exam ban` (`banMode: OFF`). Community presets are loaded from `presets.json` in the repo.
  * **Edit details**: base score, deductions for A / L / E, E-to-absence ratio, ban mode (`BOTH` / `ABSENCES` / `SCORE` / `OFF`), absence threshold by count or percent, total sessions, score threshold and warning margins.
  * **Preview before saving**: shows how many students would change status (OK / WARN / BAN).
  * **Export / Import JSON** (`ccsRules: 1`) to share a policy with other lecturers.
  * A manual exam ban set by the lecturer always applies, even when the mode is `OFF`.
* **Accent-Insensitive Search**: typing `ba` finds `Bảo` in the roster and in the history search.
* **Round 2 Default**: a Round 2 spot-check now defaults to `5` minutes.
* **Private Browsing Message**: clearer instructions to reopen the link in regular Safari or Chrome. The block itself is unchanged.
* **Backend ID Normalization**: `normalizeId` in `code3.9.0.text` drops the `.0` suffix, the same as `sync.txt`.
* **Student ID Rule (`STUDENT_ID_RULE_V1`)**: roster sync reads the MSSV rule from this Script Property, default `{"minLen":3,"maxLen":20,"minDigits":2}`. Set `minDigits` to `0` for letter-only IDs.
* **Sync Safety (M11)**: sync no longer overwrites an `.XLSX` file that the lecturer edited while the sync was converting it.
* **Student Polling (M15)**: when no session is open, students send `PING` every `10` seconds instead of `5`.
* **Cleanup**: removed dead code.
* **Deploy Script**: `deploy-appscript.js` runs the full test suite before staging. Use `--skip-tests` to skip it.
* **Version Bump (`index.html`, `sync.txt`, `js/attendance-rules.js`, `js/schedule-config.js`, `js/student.js`, `js/teacher.js`, `css/styles.css`, `RULES.md`, `code3.9.0.text`)**:
  * Version set to `3.9.0` (cache busters `?v=3.9.0`). Backend file renamed from `code3.8.1.text`.
  * Backend changes need an Apps Script deploy (`New version`).
### Version `v3.8.1` — *Mobile Bar, Tap Targets, Notice & Grouping Feedback Patch (Frontend)*
* **Frontend-Only Release**: backend logic is unchanged. Only the `SYSTEM_VERSION` constant and the file name changed (`code3.8.1.text`). **No Apps Script deploy is needed.**
* **Mobile Blue Bar (`<= 480px`)**: the bar is `47px` tall (was `75px`) and is no longer pinned to the top of the page.
* **Tap Targets by Input Type**: on PC (mouse, `hover` + `pointer: fine`) the P/L/E/- buttons are `30px` and the blue-bar button is `32px`; touch devices keep `40px`.
* **Inactive Marks**: when no session is open, the P/L/E/- buttons are dimmed. Pressing them still reports that no session is open.
* **Auto-Dismiss Notices**: success notices close after `6` seconds; error and warning notices stay until dismissed.
* **Grouping (Chia nhóm)**:
  * If sending the group to phones fails, a red error is shown instead of failing silently.
  * A note "grouping by class list" with a yellow highlight appears when nobody has checked in yet.
* **Undo for Manual Marks**: the Undo bar appears immediately when a manual mark is pressed (no waiting for the server) and is hidden if the server rejects the mark.
* **Tests**: new 10-student class simulation test (`test-sim-class.js`).
* **Version Bump (`index.html`, `sync.txt`, `js/schedule-config.js`, `js/student.js`, `js/teacher.js`, `RULES.md`, `code3.8.1.text`)**:
  * Version set to `3.8.1` (cache busters `?v=3.8.1`).
### Version `v3.8.0` — *Accessibility, Mobile Layout & Undo Release (Frontend)*
* **Frontend-Only Release**: backend logic is unchanged. Only the `SYSTEM_VERSION` constant and the file name changed (`code3.8.0.text`). No Apps Script deploy is needed.
* **Undo for Manual Marks**: after the lecturer marks `P / L / E / -` by hand, a 5-second "Undo" bar appears (no confirmation box).
* **Accessibility**:
  * Pinch-zoom is allowed (`user-scalable=no` removed).
  * `aria-live` on the status box and inline feedback; `aria-label` on the search box and selects.
  * Modals use `role="dialog"`, move focus into the dialog on open and return focus on close.
  * Visible `:focus-visible` outlines.
  * Minimum tap targets: P/L/E/- buttons `40px`, pill and segmented buttons `36px`.
  * Contrast: `--muted` set to `#546178`; the Session 2 button uses `#0f766e`.
* **Mobile Layout**: at `<= 480px` the roster stacks the student name above the action buttons.
* **Connectivity & Loading**: an offline banner appears when the network drops; the history view shows a "Loading history" state.
* **Terminology & Symbols**: "Lần 2" is now "Phiên 2" throughout; calendar arrows changed from `◀ ▶` to `‹ ›`.
* **Version Bump (`index.html`, `sync.txt`, `js/schedule-config.js`, `js/student.js`, `js/teacher.js`, `RULES.md`, `code3.8.0.text`)**:
  * Version set to `3.8.0` (cache busters `?v=3.8.0`).
### Version `v3.7.11` — *Network Safety, Student Stats Consistency & Robustness Patch*
* **Network Timeouts & Safe Retries**:
  * Every request now has a timeout (15–90 seconds, depending on the action).
  * Teacher commands (open session, close, +2 min, Round 2, etc.) carry a `requestId`, so a retry after a network error is no longer applied twice (+2 min can no longer add +4).
  * Only safe actions are retried automatically; login is never retried.
* **Student Stats Match the Lecturer**:
  * For any day the server has a record, the server wins; the phone only fills days the server does not have.
* **Security & Robustness**:
  * Names with apostrophes no longer break buttons (JS-argument escaping).
  * The locked GPS fix for Round 2 expires after 60 seconds.
  * The 10-second PIN mode is Round 2 only; the server rejects it for Round 1 with `ERR_PIN_ROUND1`.
* **UI Fixes**:
  * The Sync Sheet button no longer shows "undefined" and reports failures.
  * Error codes are localized (VN/EN), including temporary locks with the remaining minutes.
  * Multi-line modal text keeps its line breaks.
  * The PIN spotlight exits cleanly when Esc leaves fullscreen.
  * Timers stop on logout and on mode switch.
  * The student poll no longer rewrites storage or closes an open class picker every 5 seconds.
  * Fixed a dead call to a non-existent rebuild action.
* **Google Sheet Menus**: menu labels are plain text (no emoji).
* **Tests (`.agent/skills/appscript-deploy/scripts/test-core.js`)**:
  * `test-core.js` now has 181 checks (EXTEND_2M branches, request dedup, callBackend retry/timeout, merged stats).
* **Version Bump (`index.html`, `sync.txt`, `js/schedule-config.js`, `js/student.js`, `js/teacher.js`, `RULES.md`, `code3.7.11.text`)**:
  * Version set to `3.7.11` (cache busters `?v=3.7.11`).
### Version `v3.7.10` — *Bug Fix: Cancelling a Mistaken Round 2 Session Deletes Only That Session*
* **Cancel Mistaken Session Scope (`code3.7.10.text`, `CANCEL_MISTAKEN_SESSION`)**:
  * Fix: cancelling a mistaken Round 2 (Phiên 2) session now deletes only that Round 2 session and its check-ins; Phiên 1 and its marks are kept. Cancelling a Phiên 1 session still removes the whole day.
* **Version Bump (`index.html`, `sync.txt`, `js/schedule-config.js`, `js/student.js`, `js/teacher.js`, `RULES.md`)**:
  * Version set to `3.7.10` (cache busters `?v=3.7.10`).
### Version `v3.7.9` — *Backend Stability Patch: Sync Writes Under Script Lock, Check-Ins No Longer Blocked by Heavy Work, Cache Fixes & Leading-Zero Student IDs*
* **Master Sheet Writes Under Script Lock (`code3.7.9.text`, `sync.txt`)**:
  * Class delete/restore, roster import, the 15-minute auto sync and the manual sync now take the script lock, so a check-in written at the same moment can no longer be lost.
  * If the lock is busy, the 15-minute sync skips that class and retries on the next run (audit row `AUTO_SYNC_LOCK_BUSY`).
  * Caches are invalidated after deleting or restoring a class.
  * "Rebuild report" no longer reads Google Drive while holding the global script lock: the Drive roster import runs first without the lock, and only the Master sheet rebuild runs inside it (if the Master is busy during import, the import for that class is skipped silently and retried on the next rebuild).
  * The record of already-synced sessions (used by Undo and by the 15-minute auto sync) is now updated atomically inside the lock, so the manual sync button, the automatic trigger and Undo can no longer overwrite each other's entries; if the lock is busy at the final write the target file is already written but the record is not updated, and the next run simply syncs the same data again (harmless).
* **Check-Ins Not Blocked by Heavy Work (`code3.7.9.text`)**:
  * Grid rebuild and lecturer state refresh now run after the lock is released (start, close, cancel, Round 2, manual mark).
  * Student onboarding looks up Drive for unknown IDs before taking the lock, at most once per class every 5 minutes.
* **Cache Fixes (`code3.7.9.text`)**:
  * Removed row-count-keyed roster/class caches that were never invalidated.
  * New-semester reset clears device and session caches.
  * A failed session-row check now counts as closed.
  * Cancelling a mistaken session clears stale attendance-row caches.
  * Manual mark re-verifies the cached row before writing (it could overwrite another student's row within 2 minutes).
* **Student IDs and Attendance File (`code3.7.9.text`, `sync.txt`)**:
  * Student IDs with leading zeros are kept (text format and display values).
  * The 250-row cap when writing the class attendance file is raised to 2000.
  * Student ID normalisation in `sync.txt` now matches the backend (upper-case).
  * Undo of a deleted class restores the text format for the ID column.
* **Fixed (`code3.7.9.text`)**: onboarding `finally` referenced an undefined variable (ReferenceError was swallowed).
* **Tests (`.agent/skills/appscript-deploy/scripts/test-core.js`)**:
  * `test-core.js` grows to 136 checks.
* **Not in This Release (noted for the lecturer)**: cancelling a mistaken Round-2 session still deletes all sessions of that day. Decision pending.
### Version `v3.7.8` — *Security Patch: Lecturer Pairing QR No Longer Sent to a Third Party, PING Data Gated by Device Credential & Frontend Secret Removal*
* **Lecturer Pairing QR Kept Off Third-Party Services (`code3.7.8.text`, `index.html`, `js/teacher.js`)**:
  * The Master Key is no longer placed in any `quickchart.io` URL. Cell `B9` now holds a short instruction. Menu **View Teacher Pairing** opens a dialog that draws the QR inside the browser (built-in QR encoder, no external service) and shows the temporary 6-digit PC code and the Master Key behind a **Show** button. Master Key unchanged.
  * The student onboarding QR (`A9`) contains no secret and is unchanged.
* **PING No Longer Leaks Data to Anonymous Callers (`code3.7.8.text`)**:
  * Student attendance stats and group lists are returned only when the request carries the student's device credential (new field `studentAuth`). Old app versions that do not send it still work but see no updated stats until they reload.
  * Google Calendar events are reduced to class ID and times (no event titles).
  * `activeQrSecret` is no longer returned to students.
  * A cached receipt is never returned to a different student.
* **Frontend Hardening (`js/student.js`, `js/teacher.js`, `js/schedule-config.js`)**:
  * Class QR secrets removed from the public JS (`KNOWN_CLASS_SECRETS`). The projector shows `----` instead of computing a wrong PIN when the server seed is missing.
  * The lecturer token is no longer copied back into the password field, and `?pair=` is removed from the address bar right after pairing.
* **Manual Follow-Up for the Lecturer (action required)**:
  * Outside class hours, change the three class `Active_QR_Secret` values in `Classes_Config`.
  * Scan the pairing QR with a real phone to confirm it works.
* **Tests (`.agent/skills/appscript-deploy/scripts/test-core.js`)**:
  * `test-core.js` grows to 68 checks (QR encoder structure, PING gating, receipts, token hygiene).
### Version `v3.7.7` — *Backend Security Patch: Fail-Closed GPS Validation, Bounded `STUDENT_AVG_3` Room Center, Global Lecturer Code Lockout & PIN Credential-Mismatch Guard*
* **GPS Input Validation (`code3.7.7.text`, `handleStudentCheckIn`)**:
  * Check-in now rejects non-numeric, infinite or out-of-range `lat`, `lng` or `accuracy`. Previously a non-numeric accuracy such as `"abc"` made the distance `NaN` and skipped the radius check; distance validation is now fail-closed.
* **`STUDENT_AVG_3` Room-Center Bounds (`code3.7.7.text`)**:
  * Every room-center sample must lie within the campus radius (`maxCampusMeters`, 850 m) of the class's configured center, so a far-away first check-in can no longer become the room center.
  * The averaged center is saved to `Classes_Config` only when all samples lie within the room radius of that average.
* **Lecturer 6-Digit Code Hardening (`code3.7.7.text`)**:
  * Added a global lockout: 30 wrong attempts within 10 minutes across all devices (the Master Key still works), because the per-device lockout relied on client-supplied IDs.
  * A temporary code with no expiry is no longer valid, and free text in cell `C9` is no longer accepted as a password.
  * One audit row is written when the global lockout trips.
* **PIN_10S Credential Guard (`code3.7.7.text`)**:
  * A device bound to another student's account now receives `ERR_CREDENTIAL_MISMATCH` before any PIN guard or log entry, so nobody can lock a victim's PIN entry or flood `Pin_Check_Log`.
* **Tests (`.agent/skills/appscript-deploy/scripts/`)**:
  * New `test-core.js` runs the backend in a `vm` sandbox and covers the GPS gate, `STUDENT_AVG_3`, teacher auth, PIN, and `mergeAttendance` / PIN / score parity.
  * New `run-all-tests.js` runs all 4 suites.
### Version `v3.7.6` — *Stale Session-Cache Fix (Students No Longer Told "Session Not Open" After Opening, Check-In Rejected After Closing), Authoritative In-Lock Session Re-Check & Legacy Apps Script Endpoint Redirect*
* **Session State Consistency (`code3.7.6.text`)**:
  * `handleStudentCheckIn`: when the cached session map says "no open session", it re-reads `Sessions_Log` once (`getAllLatestSessionsMap(ss, true)`) before returning `ERR_SESSION_CLOSED`; inside `LockService` it re-checks the exact session row (`isSessionRowStillOpen_`: same `Session_ID`, no `Closed_Manually_At` earlier than request arrival, `Closes_At` not passed) so a stale cache can no longer accept check-ins after the lecturer closed the session.
  * `SpreadsheetApp.flush()` now runs before `invalidateClassCache()` in `Start`, `CLOSE_NOW`, `OPEN_ROUND_2`, `EXTEND_2M`, `REOPEN_5M`, `SET_QR_MODE` and `CANCEL_MISTAKEN_SESSION`, so concurrent pings cannot re-cache the pre-write state.
* **Legacy Endpoint Redirect (`js/schedule-config.js`)**: three old Apps Script deployments (`@1`, `@2`, `@HEAD`) added to `LEGACY_LECTURER_APIS`; `normalizeApiUrl()` now moves any device still paired to them onto the current endpoint, fixing wrong Course Progress (`0/22` instead of `8/30`) and sessions managed through outdated backend code.
### Version `v3.7.5` — *100% Centered Floating Confirmation Popups (`#confirm-modal`), Instant `0ms` Anti-Double-Click & Anti-Overwrite Locks (`isConfirmModalBusy` + `manualMarkSeqByStudent` + `LockService`), Clean Non-AI Button Typography, Per-Device Brute-Force Lockout Isolation & Classroom PC Session Preservation on `CLOSE_NOW`*
* **100% Centered Floating Confirmation Popups (`#confirm-modal`, `z-index: 350`) (`index.html`, `css/styles.css`, `js/schedule-config.js`, `js/teacher.js`, `js/student.js`)**:
  * Removed all inline confirmation bars (`#tea-open-confirm-bar` and `.past-ses-confirm-box`) so opening a confirmation never shifts page layout or hides inside a scrolled list.
  * Added a dedicated centered floating confirmation popup (`#confirm-modal` at `z-index: 350`, stacking cleanly even above `#app-modal` at `z-index: 200` for History Calendar and Group Maker dialogs) across **every** confirmation action: **Open Session** (both normal scheduled sessions and off-schedule **Make-up Session** checkbox gating), **Open Round 2**, **Close Session**, **Cancel Mistaken Session**, **Past-Session Status Edit (`P / L / E / -`)**, **Student Device Unlock (`Mở khóa`)**, **Clear Sent Classroom Groups (`Thu hồi nhóm`)**, and **Student First-Time Device Link (`Lưu và Liên kết thiết bị`)**.
* **Instant `0ms` Confirmation Feedback & Hard Anti-Double-Click / Anti-Overwrite Locks (`js/schedule-config.js`, `js/teacher.js`, `code3.7.5.text`)**:
  * **Modal `0ms` Lock (`isConfirmModalBusy` & `isAppModalBusy`)**: Clicking Confirm immediately (`0ms`) disables both Confirm and Cancel/Extra buttons, blocks backdrop and `Escape` dismissal while in-flight, and switches the button label to an immediate action-specific busy state (`"Đã xác nhận — Đang mở phiên..."`, `"Đã xác nhận — Đang lưu..."`, `"Đã xác nhận — Đang đóng phiên..."`, etc.) so duplicate clicks can never lag the browser or fire duplicate writes.
  * **Monotonic Live Manual-Mark Sequencing (`manualMarkSeqByStudent`) & Duplicate-Click Guard**: `teacherManualMark()` ignores redundant clicks on an already-active status or identical in-flight request, and tags each student's manual mark with a monotonic `reqSeq` so slow out-of-order network responses are discarded and can never overwrite a newer mark.
  * **In-Flight Locks on All Direct Action Buttons & Backend `LockService` Guards**: Added immediate `0ms` `disabled = true` locks + inline status feedback on `loginTeacher()`, `teacherControlSession()`, `teacherToggleRegGate()`, and `teacherRebuildSheet()`, and wrapped `handleTeacherControlSession`, `handleTeacherToggleReg`, and `handleTeacherRebuildReport` in `LockService.getScriptLock()` (`ERR_SERVER_BUSY` on contention).
* **Classroom PC `TEMP_PC_CODE` Preservation on `CLOSE_NOW`, `TEACHER_LOGOUT` Rotation & Per-Device Auth Lockout (`code3.7.5.text`, `js/teacher.js`)**:
  * Removed `refreshTempPcCode(ss, true)` from `CLOSE_NOW` so closing Round 1 no longer invalidates the Classroom PC's 6-digit login code mid-lecture (preventing lecturer lockout before Round 2 or Sheet sync), and added `TEACHER_LOGOUT` (with immediate `DASH_C9_CODE_V35` cache invalidation) to rotate `TEMP_PC_CODE` strictly when signing out of a `TEMP_PC` session.
  * Scoped the 5-strike brute-force lockout in `verifyTeacherToken()` per device (`AUTH_FAIL_<clientKey>` / `AUTH_LOCK_<clientKey>` in `CacheService`, `600s` TTL) instead of global `ScriptProperties`, preventing a student guessing codes on another phone from locking out the classroom PC.
* **Clean Non-AI Utilitarian Buttons, Cross-Role Storage Isolation & Mobile UX Polish (`index.html`, `css/styles.css`, `js/schedule-config.js`, `js/student.js`, `js/teacher.js`)**:
  * Removed decorative toolbar SVGs and stopped `pulseButtonConfirm()` from injecting animated circle/clock/cross SVGs into text-only buttons; unified button semantics (`.btn-outline-danger` for `Hủy phiên nhầm` and `Thu hồi nhóm`, `.btn-toggle-active` + dynamic `Ẩn tên` / `Hiện tên` on `#btn-toggle-names`, explicit `type="button"` on all 37 buttons, active `.past-ses-row` `P / L / E / -` highlights, and `var(--success-text)` in History summary).
  * Scoped `cc_tea_last_preview_mark` and `applyTeacherState` local session caching strictly to matching bound `studentId`, auto-hid `#onboard-compact-rules` once a student device is bound on a valid main browser, throttled wake-up syncs (`800ms` Lecturer / `1000ms` Student), and set `16px` mobile input font size (`< 768px`) to prevent iOS Safari focus auto-zoom.

### Version `v3.7.4` — *Fallback GPS Mode (`COLLECTING_AVG_3`) Stale-Coordinate Fix, Indoor Lecturer GPS Fallback (`enableHighAccuracy: false`), Mistaken-Session Coordinate Restoration, Discreet Projector GPS Wording & Past-History Cache Sync*
* **Fallback GPS Mode (`COLLECTING_AVG_3` / `STUDENT_AVG_3`) Stale-Coordinate Fix & Mistaken-Session Coordinate Restoration (`code3.7.4.text`)**:
  * Removed the `maxCampusRadius` (`850m`) pre-check against stale `Classes_Config` (`campusLat/Lng`) coordinates inside `COLLECTING_AVG_3` (`handleStudentCheckIn`), preventing false `ERR_LOCATION_OUT_OF_RANGE` rejections when a prior test session was opened off-campus or when a class moves buildings.
  * When `COLLECTING_AVG_3` locks the classroom center from the first 3 verified students (`accuracy <= 100m`, non-mock GPS, within `radiusMeters` of each other), it now persists the locked coordinates to `Classes_Config` (`Room_Lat, Room_Lng`) in addition to `Sessions_Log`.
  * Updated `CANCEL_MISTAKEN_SESSION` (`handleTeacherControlSession`) to automatically restore `Classes_Config` (`Room_Lat, Room_Lng`) from the latest remaining valid session of that class in `Sessions_Log`.
* **Indoor Lecturer GPS Fallback (`probeLecturerDeviceGpsFast`) & Instant iOS Wake-Up Sync (`js/teacher.js`)**:
  * Added an automatic indoor Wi-Fi/Cellular fallback (`enableHighAccuracy: false, timeout: 2500, maximumAge: 60000`) inside `probeLecturerDeviceGpsFast()` when high-accuracy satellite GNSS times out after `3500ms` indoors.
  * Bound `pageshow` and `focus` alongside `visibilitychange` to trigger `refreshTeacherState(true)` immediately when unlocking an iPhone or switching back to Safari.
* **Discreet "Fallback GPS Location Mode" UI Wording (`index.html`, `js/schedule-config.js`, `js/teacher.js`)**:
  * Renamed `"Chế độ định vị GPS nâng cao"` (`"Advanced GPS Location Mode"`) to **`"Chế độ định vị GPS dự phòng"` (`"Fallback GPS Location Mode"`)** and removed all references to `"averaging the first 3 students"` from the Lecturer UI and projector status messages so students cannot game the fallback anchor mechanism.
* **Past-History `.XLSX` Sync Guard & Manual Make-Up/Late Override Lock (`sync.txt`, `code3.7.4.text`)**:
  * Guarded the `onlyIfModified` fast path in `syncSingleClassRosterFromDrive_` with `props.getProperty('QR_SHEET_PAST_HISTORY_' + classId)` so classes missing past-session history are always scanned, and invalidated `CLASS_ATT_STATS_V36_<classId>` immediately inside `extractRosterFromTargetFile_`.
  * Set `grp.manualLocked[sid] = true` on `TEACHER_MANUAL` records in `buildGroupedClassDayRecords_` so past-session manual marks (make-up `P`, late `L`, excused `E`) are strictly preserved across cache refreshes and Sheet rebuilds.

### Version `v3.7.3` — *Unified `+2 Mins` (`EXTEND_2M`) 4-Branch Session Control & Removal of `Reopen 5 Mins`, Instant `0ms` Round 2 `1-Tap GPS` Mode Switch, Zero-Lag 45-Student `PIN_10S` Concurrency (`reqArrivalMs` + `+600ms` Lead + `2500ms` Grace + Zero-RPC Cache Hits) & 5-Layer Classroom Anti-Cheat*
* **Unified `+2 Mins` (`EXTEND_2M`) 4-Branch State Machine, `L -> P` Student Re-Check-In Upgrade & Removal of `Reopen 5 Mins` (`#btn-tea-reopen`) (`code3.7.3.text`, `index.html`, `js/teacher.js`)**:
  * Removed the redundant **`"Mở lại 5 phút"` (`#btn-tea-reopen` / `REOPEN_5M`)** button from `index.html` and consolidated all time extensions and session reopenings into the single **`+2 Phút` (`#btn-tea-extend` / `EXTEND_2M`)** button using a 4-branch state machine:
    1. **Closed Session (`!isTargetOpen` — P1 or P2)**: Reopens the session for an exact 2-minute Present (`P`) window (`newPresent = nowMs + 120000`, `newClose = newPresent`, clearing `Closed_Manually_At`) without adding a 55-minute Late tail.
    2. **Open Round 2 (`isTargetOpen && isR2`)**: Adds `+2 minutes` to `Closes_At` and synchronizes `Present_Until = newClose` so all Round 2 check-ins remain `P`.
    3. **Open Round 1 Within Present Window (`nowMs <= curPresent`)**: Extends `Present_Until` by `+2 minutes` while preserving the existing Late tail (`newClose = newPresent + Math.max(0, curClose - curPresent)`).
    4. **Open Round 1 in Late Window (`nowMs > curPresent`)**: Re-opens a 2-minute Present (`P`) grace window (`newPresent = nowMs + 120000`, `newClose = Math.max(curClose, newPresent)`).
  * **`CLOSE_NOW` Timestamp Clamping & `L -> P` Re-Check-In Upgrade**: `CLOSE_NOW` now clamps both `Present_Until` and `Closes_At` to `Math.min(..., nowMs)` so subsequent `+2 Phút` reopens always start cleanly from `nowMs`. When a lecturer clicks `+2 Phút` to reopen a Present window (`nowMs <= presentUntilMs`), students previously recorded as Late (`L`, non-manual) can check in again to upgrade their status from `L` $\rightarrow$ `P`.
  * **Honest Round 2 Duration Input**: `OPEN_ROUND_2` now reads `body.durationMinutes || body.round2Mins || 3` (clamped `1..30` mins), honoring the `#inp-tea-p2-mins` value selected by the lecturer.
* **Instant `0ms` Round 2 `"Chuyển về 1-Chạm (Không PIN)"` (`SET_QR_MODE`) & Student PIN Pad Auto-Completion (`js/teacher.js`, `js/student.js`)**:
  * **Optimistic `0ms` Lecturer Mode Switch & Reversible `PIN_10S` Toggle**: Clicking `#btn-tea-switch-1tap` immediately hides `#tea-p2-pin-projector-box` in `0ms`, guards against in-flight `refreshTeacherState()` polls via `teacherControlInFlightCount`, and converts `#btn-tea-open-trigger` into an active status/toggle button (`"Đang mở Phiên 2: 1-Chạm GPS (Bấm để bật lại Mã PIN 10s)"`) so the lecturer can switch back to `PIN_10S` at any time.
  * **Seamless Student Auto-Submit on Mode Switch**: Student background polling (`startStudentLiveSessionPolling`, every `4s`) continues running while `#stu-p2-pin-box` is open; as soon as the lecturer switches Round 2 to `STATIC` (`1-Chạm GPS`), the student's open PIN pad automatically closes and immediately submits 1-Tap GPS attendance using the pre-locked `window.lockedRound2GpsPos`.
* **Zero-Lag 45-Student Concurrent `PIN_10S` Architecture (`code3.7.3.text`, `js/teacher.js`, `js/student.js`)**:
  * **Top-of-`doPost` Arrival Timestamp (`reqArrivalMs`) & Zero-RPC Clock `PING`**: Captures `const reqArrivalMs = Date.now()` at Line 1 of `doPost(e)` before any Sheet/Lock work so `evaluateRound2Pin10s_` evaluates the exact moment the student's packet reached Google's server, and handles `{ action: 'PING', clockOnly: true }` before `SpreadsheetApp.getActiveSpreadsheet()` in `0ms` (with a `25s` lecturer recalibration loop and protection against stale `TEACHER_GET_STATE` clock overwrites).
  * **`+600ms` Projector Lead + `PIN_GRACE_MS = 2500` + `2000ms` Forward Tolerance**: Displays the rotating 4-digit PIN on the classroom projector `600ms` early (`PROJECTOR_PIN_LEAD_MS = 600`) and raises server `PIN_GRACE_MS` to `2500ms` (giving students `3.1s` of pure network transit margin after the projector visually rotates, while accepting `serverBucket + 1` within `2000ms` for fast front-row typists).
  * **Zero-RPC Pre-Lock Cache Hits & `O(1)` In-Lock Attendance Stats Update**: Checks `CacheService` (`CLASSES_MAP_V373`, `ROSTER_MAP_V373_`, `ALL_LATEST_SES_V373`, `DEV_HASH_` `6h`, `SES_ATT_MAP_V36_` `120s`) before calling `ss.getSheetByName()` or `getLastRow()`, defers `Pin_Check_Log` writes until after validation, removes `attSheet.getLastRow()` after `appendRow`, and updates `CLASS_ATT_STATS_V36_` in-place (`updateStudentClassAttendanceStatsCacheInPlace_`), cutting `ScriptLock` hold time from `~650ms` down to `~35ms` (`< 1.6s` total queue time for 45 simultaneous students).
  * **Fast-Path `PIN10:` Client Submission**: Pre-warms `ensureDeviceVaultReady()` during the initial GPS lock, skips redundant `IndexedDB` / storage quota checks on the 4th PIN digit, and sets `retries = 0` on `PIN10:` requests so a slow packet never sleeps `900ms` and expires the 10-second PIN.
* **5-Layer Balanced Classroom Anti-Cheat for `PIN_10S` (`code3.7.3.text`, `index.html`, `js/student.js`, `js/teacher.js`, `js/schedule-config.js`)**:
  1. **Server-Salted `pinSeed` (`TEACHER_MASTER_KEY`)**: Mixes `TEACHER_MASTER_KEY` (cached in `SRV_PIN_SALT_V373` for `6h`) into `getRound2PinSeed_(secret, sessionId)` so knowing `Class_Secret` or inspecting F12 cannot pre-compute Round 2 PINs without an active session.
  2. **Anti-Paste & Anti-Autofill on `#inp-stu-pin10`**: Enforces `onpaste="return false" ondrop="return false"` and blocks multi-digit input jumps (`clean.length - prevLen > 1`) in `onStudentPin10Input`, requiring students to type each digit directly from the projector.
  3. **Auto-Close PIN Pad on App Switch (`visibilitychange`)**: Automatically closes `#stu-p2-pin-box` and clears `window.lockedRound2GpsPos` if the student switches to Zalo/Messenger (`document.hidden && !isSubmitting`) while the PIN pad is open.
  4. **Brute-Force Random Guessing Lockout (`PIN_LOCKED` — 4 Wrong Strikes $\rightarrow$ `25s` Lock)**: Tracks consecutive `PIN_WRONG` attempts in `CacheService` (`PIN_GUARD_<sessionId>_<studentId>`) and locks PIN entry for `25s` after 4 wrong guesses, while **never** penalizing `PIN_EXPIRED` (legitimate slow network / end-of-window typing).
  5. **Soft Relay Telemetry Flag (`SUSPECT_PIN_RELAY`)**: Records `firstKeyIdleMs` and `pinTypedDurationMs`; if a check-in exhibits both `firstKeyIdleMs >= 5000ms` and `pinAgeMs >= 6500ms`, the student is still marked Present (`P`/`L` — zero false rejections) and softly badged (`Nghi vấn`) on the Lecturer roster.

### Version `v3.7.2` — *Round 2 Button Vietnamese Typography Fix, 3-Layer Cross-Healing Device Vault (`localStorage` + `Cookie 365d` + `IndexedDB`) & Private/Incognito Anti-Cheat Guard*
* **Vietnamese Diacritic Typography Fix on Round 2 & Form Controls (`css/styles.css`, `js/schedule-config.js`)**:
  * Explicitly declared `font-family: var(--font-sans)` on `button, input, select, textarea`, `.btn`, `.btn-open-p2-main`, `.p2-opt-pill input[type="number"]`, and `.round-segmented .seg-btn`.
  * Adjusted `.btn-open-p2-main` and `.p2-opt-pill input[type="number"]` font weight from `800` to `700` to prevent browser User-Agent control fonts from synthesizing mismatched fallback glyphs on stacked Vietnamese diacritics (`"Mở điểm danh Lần 2 (Đột xuất)"`).
* **3-Layer Cross-Healing Credential & Profile Vault (`localStorage` + `Cookie 365d` + `IndexedDB`) (`js/schedule-config.js`, `js/student.js`)**:
  * Synchronized `cc_device_cred`, `cc_student_profiles`, and `cc_active_inst` across `window.localStorage`, `document.cookie` (`max-age=31536000; path=/; SameSite=Lax`, including compact profile backup `cc_stu_min_profile`), and `IndexedDB` (`CCS_Security_Vault_v1`).
  * Automatically cross-heals `cc_device_cred` and `cc_student_profiles` if iOS Safari ITP evicts `localStorage` after 7 days of inactivity, keeping legitimate students logged into their registered browser while preventing proxy-attendance attempts that try to clear `localStorage` to obtain a fresh credential.
* **Private / Incognito Browsing Anti-Cheat Guard (`detectPrivateBrowsingMode` in `js/schedule-config.js`, `js/student.js`)**:
  * Detects Private/Incognito tabs (`localStorage` persistence check, WebKit `openDatabase` private check, and ephemeral RAM storage quota `< 120MB`) during both Student Onboarding and Check-In (`ERR_PRIVATE_BROWSING`), preventing accidental registration in ephemeral tabs and blocking Incognito proxy check-in attempts while preserving 100% strict `SHA-256(cc_device_cred)` verification on the backend.

### Version `v3.7.1` — *Desktop/Laptop 2-Column Split-View Lecturer UX (`>= 960px`), Double-Click Floating PIN Spotlight Mode (`Option A`), Legacy Camera QR Scanner Cleanup & Automated In-Place Apps Script Deployment (`appscript-deploy`)*
* **Desktop/Laptop 2-Column Split-View Lecturer Dashboard (`>= 960px`) & `Enter`-to-Login (`index.html`, `css/styles.css`)**:
  * Expanded `#main-container:has(#view-teacher:not(.hidden))` to `max-width: 1140px` on desktop/laptop screens (`@media (min-width: 960px)`) while keeping mobile (`< 960px`) and Student View (`540px`) 100% untouched.
  * Arranged `#box-teacher-dashboard:not(.hidden)` into a 2-column CSS Grid (`420px minmax(0, 1fr)`): Left column holds **Panel 1 (Session Control)** + **Panel 3 (Admin & Sync)**; Right column (`sticky`, `.roster-list` `max-height: calc(100dvh - 235px)`) displays **15–18 students simultaneously** without pushing the roster below the fold.
  * Added `Enter` keydown login support on `#inp-tea-token` for instant keyboard sign-in on classroom PCs and laptops.
* **Double-Click Floating PIN Spotlight Mode & Utilitarian Academic (`taste`) PIN Redesign (`Option A` in `index.html`, `js/teacher.js`, `css/styles.css`)**:
  * Redesigned `.p2-projector-pin-card`, `.p2-pin-digit`, and `.stu-p2-pin-box` to match the Utilitarian Academic (`taste`) Slate & Navy light palette (`var(--surface)`, `#ffffff` cards, `var(--primary)` `#1e3a8a` typography, zero neon glows/gradients, zero emojis).
  * Double-clicking `#tea-p2-pin-projector-box` toggles `.pin-spotlight-active`: a full-screen academic light canvas (`z-index: 9999`) that masks the underlying student roster, requests browser Fullscreen, displays a live status pill (`#tea-pin-spotlight-meta`: `MM:SS • X / Y Có mặt`), and scales the 4 rotating PIN digits to `clamp(3.4rem, 7vw, 5.4rem)` for back-row classroom visibility.
  * Exits cleanly via double-click, `Escape` key, or automatically whenever Round 2 closes or switches to `1-Chạm (Không PIN)`.
* **Legacy In-App Camera QR Scanner Removal & Student URL Hardening (`index.html`, `js/schedule-config.js`, `js/student.js`, `css/styles.css`)**:
  * Removed the unused in-app camera QR scanner (`html5-qrcode.min.js` ~350KB script, `<symbol id="ic-qr">`, `#camera-modal-box`, `#qr-reader`, `html5QrScanner`, `activeScanPurpose`, `startCameraScanner()`, `stopCameraScanner()`, `handleScannedQrText()`).
  * Removed the Student `Cài đặt kết nối nâng cao` box (`#box-advanced-api`, `#inp-onboard-api`, `toggleAdvancedApiBox()`) so students cannot accidentally overwrite the default Web App URL, while preserving `?onboard=` and `?pair=` URL deep-link support (`window.customOnboardApiUrl`) and keeping the Lecturer `Cấu hình đường dẫn kết nối` (`#box-tea-api-advanced`) intact.
* **Automated Google Apps Script In-Place Deployment Skill (`appscript-deploy`)**:
  * Added `@google/clasp` automation (`.agent/skills/appscript-deploy/scripts/deploy-appscript.js`) linked to Script ID `1KL0rnBXXhflTa1ErNuKt461lVxyX7gKx80qWq9V_VFrVGeN82jzuKKnF` and locked to Deployment ID `AKfycbyzXVAiaDpcvV4e8upgie6-yM_p7GOgjF5RhP3wmii6Hnx4s5xQZaPweZiPtbBYpO8q` so backend updates push `Code.gs` + `Sync.gs` and create a new version in-place without ever changing the `/exec` URL.

### Version `v3.7.0` — *Round 2 Spot-Check Attendance (`P2`), Strict Truth Table `mergeAttendance`, Read-Only `Kết quả cuối` Tab, 10-Second Rotating PIN (`PIN_10S` + `clockOffset` + `PIN_GRACE_MS` + `Pin_Check_Log`) & 3-Column Sheet Breakdown*
* **Strict Truth-Table Attendance Merging (`mergeAttendance(p1, p2, p2Opened)` in `code3.7.0.text`, `sync.txt`, `js/schedule-config.js`)**:
  * **No Round 2 (`p2Opened === false`)**: Preserves 100% of Round 1 status (`P -> P`, `L -> L`, `E -> E`, `- -> -`).
  * **Round 2 Opened (`p2Opened === true`)**:
    * `P1 = P` + `P2 = P` $\rightarrow$ **`P`**; `P1 = P` + `P2 = -` $\rightarrow$ **`-`** (left class early).
    * `P1 = L` + `P2 = P` $\rightarrow$ **`L`**; `P1 = L` + `P2 = -` $\rightarrow$ **`-`** (late & left early).
    * `P1 = -` + `P2 = P` $\rightarrow$ **`L`** (missed Round 1, verified in Round 2 $\rightarrow$ Late `L`); `P1 = -` + `P2 = -` $\rightarrow$ **`-`**.
    * `P1 = E` (or `P2 = E`) $\rightarrow$ **`E`** (Excused status preserved regardless of Round 2).
    * Round 2 checks presence only (scanning in Round 2 counts as `P2 = P`). Manual marks in Round 1 (`HH:mm (m)`) are strictly scoped to Round 1 (`p1Manual`) and never auto-counted as present in Round 2 (`p2Manual`).
* **3-View Roster Switcher (`Phiên 1` | `Phiên 2` | `Kết quả cuối (Chốt)`) & Read-Only `Kết quả cuối` Tab (`index.html`, `js/teacher.js`, `css/styles.css`)**:
  * In **`Kết quả cuối (Chốt)`**, the `[P][L][E][-]` buttons are locked (`disabled`, read-only display) and computed purely by `mergeAttendance`, with zero auto-backfill into `P1`/`P2`.
  * To mark or edit manually, the lecturer selects **`Phiên 1`** or **`Phiên 2`** (`roundNumber: 1 | 2`). Manual lecturer marks display `HH:mm (m)`.
  * **`REOPEN_5M` Conflict Guard**: Once Round 2 has been opened in that session day (`round2OpenedToday === true`), `REOPEN_5M` of Round 1 is blocked on both Backend (`ERR_REOPEN_BLOCKED_BY_P2`) and Frontend (`"Mở lại 5p (Khóa: Đã mở P2)"`). Before Round 2 opens, `REOPEN_5M` works as normal.
* **Contextual Outside Round 2 Action Bar & 10-Second Rotating PIN (`PIN_10S`) (`code3.7.0.text`, `js/teacher.js`, `js/student.js`)**:
  * Placed the contextual Round 2 launcher bar (`#tea-round2-action-bar`: `[ Mở Phiên 2 (1-Chạm GPS) ]` + `[ Mở Phiên 2 + Mã PIN 10s ]`) directly below the session status bar as soon as Round 1 closes today.
  * **Clock Offset Calibration (`clockOffset`)**: When the lecturer's PIN screen opens, fetches `serverNowMs` once (`clockOffset = serverNowMs - (t0 + rtt/2)`) and recalibrates every 60s so all `bucket10s` and countdown bars stay synchronized even if the laptop clock drifts by $\pm 3\text{s}$.
  * **Top-of-File `PIN_GRACE_MS = 1500` & Dedicated `Pin_Check_Log` Sheet**: Accepts `serverBucket - 1` within `PIN_GRACE_MS`, returns distinct `PIN_EXPIRED` vs. `PIN_WRONG` error codes (keeping pre-locked student GPS `window.lockedRound2GpsPos` without cooldown or penalty), logs every PIN check (`Server_Bucket`, `Student_Bucket`, `Delta_Ms`, `Grace_Ms`, `Result`) to `Pin_Check_Log`, and supports instant mid-session switching to `1-Chạm (Không PIN)` (`SET_QR_MODE -> STATIC`).
* **Unified `Kết quả cuối` Pool for Random Caller & Copy Present List (`js/schedule-config.js`, `js/teacher.js`)**:
  * Both `Gọi ngẫu nhiên` (`pickRandomStudent`) and `Sao chép DS` (`copyPresentStudentsList`) read from a single shared helper `getFinalPresentStudentsPool(roster, round2Opened)` that includes students whose effective final status is `P` or `L` and excludes `-` (and `E`).
* **3-Column Sheet Breakdown When Round 2 Occurs (`code3.7.0.text`, `sync.txt`)**:
  * Days with only Round 1 write 1 column (`dd/MM/yyyy`); days with Round 2 write `dd/MM/yyyy (P1)`, `dd/MM/yyyy (P2)` (light gray info columns), and `dd/MM/yyyy (Chốt)` (official grading column read by `sync.txt`).

### Version `v3.6.6` — *Vietnamese Given-Name `A -> Z` Student Roster Sorting & Exact 5-Minute `Reopen 5 Mins` (`REOPEN_5M`) Without `55-Minute` Late Tail*
* **Vietnamese Given-Name `A -> Z` Roster Sorting (`js/teacher.js`, `code3.6.6.text`)**:
  * Fixed the issue where `Object.values(rosterMap)` in V8 / Apps Script automatically re-ordered numeric 8-digit Student ID keys (`MSSV`) in ascending numeric order.
  * Added `compareStudentsVietnameseAZ` (Frontend `applyTeacherState`) and `compareStudentsVietnameseAZ_` (Backend `handleTeacherGetState`) to sort all class rosters and history modals alphabetically `A -> Z` by **Vietnamese given name (`Tên chính` $\rightarrow$ `Họ và tên đệm` $\rightarrow$ `MSSV`)** using `localeCompare(..., 'vi')`.
* **Exact 5-Minute Window for `"Mở lại 5 phút"` (`REOPEN_5M`) Without `55m` Late Tail (`code3.6.6.text`, `js/teacher.js`)**:
  * Updated `REOPEN_5M` in `handleTeacherControlSession` (`code3.6.6.text`) so `newPresent = nowMs + 5 * 60 * 1000` and `newClose = newPresent`, removing the extra `+ cfg.lateMins` (`55m–60m`) tail.
  * Added client-side `reopen5mCapBySession` enforcement in `js/teacher.js` (`applyTeacherState`, `setupTeacherCountdown`, `teacherControlSession`) so even if a Google Sheet is still running an older `Code.gs` deployment, clicking `"Mở lại 5 phút"` counts down strictly from `05:00` to `00:00` and automatically fires `CLOSE_NOW` when the 5 minutes expire.

### Version `v3.6.5` — *iOS Safari Indoor GPS Check-In Fix: 15-Second Live Handshake Between `Check GPS` & `Check In Now`, Indoor Wi-Fi/Cellular Fallback (`enableHighAccuracy: false`), Single-Stream Onboarding GPS & iOS Dual-Switch Guide*
* **Indoor Wi-Fi/Cellular Live Fallback & Immediate `<= 100m` Resolution (`js/schedule-config.js`)**:
  * Updated `acquireLiveHighAccuracyGps(4500, 2500, 100)` so any live GPS fix with `accuracy <= 100m` resolves immediately in `0ms` without opening `watchPosition` and stalling iOS Safari for an extra `3.5s`.
  * Fixed the indoor fallback inside `getAccuratePosition()` (`line 1358`) from `{ enableHighAccuracy: true, timeout: 6000, maximumAge: 0 }` to **`{ enableHighAccuracy: false, timeout: 4500, maximumAge: 0 }`**: when concrete ceilings block GNSS satellites, iOS CoreLocation immediately switches to live Wi-Fi / cellular positioning (`maximumAge: 0`, zero stale coordinate cache) instead of hanging for 14 seconds and failing.
* **15-Second Live Handshake (`window.lastVerifiedLiveGps`) & Single-Stream Onboarding GPS (`js/schedule-config.js`, `js/student.js`)**:
  * Added a strict `15,000ms` one-time handshake (`window.lastVerifiedLiveGps`) between **`"Kiểm tra GPS"` (`#btn-check-gps`) / first-time MSSV onboarding (`submitStudentOnboarding`)** and **`"ĐIỂM DANH NGAY"` (`#btn-start-checkin`)**. When a student verifies GPS (`<= 100m`) and taps `"ĐIỂM DANH NGAY"` within 15 seconds, check-in reuses that verified live coordinate in `0.01s` without firing a second overlapping `getCurrentPosition` call that stalls iOS WebKit, while preserving 100% anti-cheat security (auto-expires after 15s and keeps backend `100m` radius + `50m` allowance untouched).
* **Separated Permission (`code = 1`) vs. Indoor Signal Loss (`code = 2, 3`) & iOS Dual-Switch Guide (`js/schedule-config.js`, `js/student.js`)**:
  * Separated `code === 1` (browser/OS permission blocked — including iPhone's second switch at `Settings -> Privacy & Security -> Location Services -> Safari Websites -> While Using the App + Precise Location`) from `code === 2, 3` (indoor GPS signal loss — prompting students to turn on the Wi-Fi icon and Location Services).
  * Fixed out-of-range error code comparison (`ERR_LOCATION_OUT_OF_RANGE`) on `#btn-start-checkin` so red button pulses display `"NGOÀI BÁN KÍNH PHÒNG HỌC"`.

### Version `v3.6.4` — *Automatic Calendar-Day Session UI Reset (Past-Day Isolation vs. Same-Day Closed Retention), Permanent Today Check-In Button Lock (`P` Emerald / `L` Amber) & Cohesive Semantic `Pulse to Confirm` System (`code3.6.4.text`)*
* **Automatic Calendar-Day Session UI Reset & Past-Day Protection (`code3.6.4.text`, `js/teacher.js`)**:
  * **New-Day Dashboard Reset**: When a lecturer opens a class on a **new calendar day** where no session has been opened yet today (e.g., opening Class `002` on Friday `06/11` when the previous session was on Monday `02/11`), both `handleTeacherGetState` and `applyTeacherState` automatically isolate the past-day closed session from the live dashboard:
    * Displays badge **`CHƯA MỞ PHIÊN HÔM NAY`** (`NO SESSION TODAY`), resets live counters to `0 / N Có mặt` (`P: 0 | L: 0 | A: N | E: 0`), and clears past-day `P / L / E` button states, timestamps, and distances from the live student roster so the lecturer starts with a clean slate for the new class day.
    * Disables the 4 session control buttons (`+2 Phút`, `Mở lại 5 phút`, `Hủy phiên nhầm`, `Đóng phiên`) and guards `handleTeacherControlSession` and `handleTeacherManualMark` on the backend so accidental clicks on a new day can **never** mutate or delete Monday's completed session.
    * Preserves **100%** of past-day attendance records inside the **Course Progress Strip (`Tiến độ học phần`)** and the **`"Lịch sử"` (History Month Calendar)** modal.
  * **Same-Day Closed Session Retention**: When **today's** session finishes or is closed (`!ses.isOpen && sesDayKey === getTodayDateKey()`), displays badge **`ĐÃ ĐÓNG PHIÊN HÔM NAY`** (`CLOSED TODAY'S SESSION`), disables only `#btn-tea-close` (`Đóng phiên`), and **retains today's `P / L / E` marks on screen** for the rest of the day so the lecturer can still use `Gọi ngẫu nhiên`, `Chia nhóm`, `Mở lại 5 phút`, or mark a late student `L`.
* **Permanent Today Check-In Button Lock on Student UI (`#btn-start-checkin` in `js/student.js`, `css/styles.css`)**:
  * Once a student checks in (**`P`** or **`L`**) for a class today (`cc_receipt_<classId>_<todayKey>` or today's `P`/`L` in local attendance history), `syncStudentCheckInButtonState(classId, animatePulse)` **permanently locks `#btn-start-checkin` (`disabled = true`) in its confirmed state for that class today** instead of reverting to `"ĐIỂM DANH NGAY"`:
    * **Present (`P`)**: Solid Emerald Green (`.btn-checkin-done-P`), checkmark SVG, and label **`ĐÃ ĐIỂM DANH CÓ MẶT (P) • HH:mm`** (`CHECKED IN PRESENT (P) • HH:mm`).
    * **Late (`L`)**: Solid Amber/Yellow (`.btn-checkin-done-L`), clock SVG, and label **`ĐÃ GHI NHẬN ĐI TRỄ (L) • HH:mm`** (`RECORDED LATE (L) • HH:mm`).
  * Switching the course dropdown (`#sel-student-class`) to another class that has not been checked in today automatically unlocks `#btn-start-checkin` back to `"ĐIỂM DANH NGAY"` for that class.
  * Removed the redundant standalone receipt box (`#student-today-receipt`) below the button since the locked hero button itself displays the full confirmed status and timestamp.
* **Cohesive Semantic `Pulse to Confirm` System Across Student & Lecturer Views (`css/styles.css`, `js/schedule-config.js`, `js/student.js`, `js/teacher.js`)**:
  * Extended `pulseButtonConfirm()` with **`'danger'` (`@keyframes ccsPulseRed`, `.btn-pulse-danger` + X-circle SVG)** and **`'neutral'` (`.btn-pulse-neutral` micro-pulse)** variants, fixed `:disabled` opacity dimming during active pulses (`opacity: 1 !important`), and replaced SVG `stroke-dashoffset` clipping with smooth `scale(0.85 -> 1)` transitions.
  * **Student Check-In Error Feedback**: Flashes Red (`'danger'` — `PHIÊN ĐÃ ĐÓNG`, `NGOÀI PHẠM VI PHÒNG HỌC`, `KHÔNG THỂ GỬI DỮ LIỆU`) for `1150ms` when check-in is rejected, then unlocks after a `3s` cooldown so the student can retry.
  * **Lecturer Semantic Action Pulses**: Changed `#btn-tea-close` (`Đóng phiên` $ightarrow$ `ĐÃ ĐÓNG PHIÊN`) and `#btn-tea-cancel-mistaken` (`Hủy phiên nhầm` $ightarrow$ `ĐÃ HỦY PHIÊN NHẦM`) from Green to **Red (`'danger'`)**; added Green `'success'` pulse (`ĐÃ MỞ KHÓA`) on each student row's `Mở khóa` button (`teacherResetStudentDevice`); added semantic Green/Amber pulse on `#btn-reg-gate-toggle` (`ĐK thiết bị: MỞ / KHÓA`); and added confirmation pulses inside the Random Caller (`Gọi tiếp` / `ĐÃ HỦY ĐIỂM DANH`) and Group Maker (`Trộn lại` / `ĐÃ GỬI NHÓM`) modals.

### Version `v3.6.3` — *Tactile `Pulse to Confirm` Feedback (Student `P` Green / `L` Yellow + Lecturer Open Session & Manual Marks `P/L/E/-`), Always-Visible Compact Mobile Browser Walkthrough (`Zalo` & iOS Code Scanner Guard) & Behavior-Preserving Backend Cleanup*
* **Tactile `Pulse to Confirm` Micro-Interactions Across Student & Lecturer Buttons (`css/styles.css`, `js/schedule-config.js`, `js/student.js`, `js/teacher.js`)**:
  * Added `pulseButtonConfirm(btnOrId, confirmLabel, variant, durationMs)` with a crisp single-ring border glow (`3px–5px` `@keyframes ccsPulseGreen`, `ccsPulseAmber`, `ccsPulseOrange`, `ccsPulseSlate`) and inline animated SVG icons (`@keyframes ccsCheckDraw`):
    * **Student Check-In (`#btn-start-checkin`)**: Flashes **Emerald Green (`#16a34a`, `.btn-pulse-success` + checkmark SVG)** when recorded **Present (`P` — `ĐÃ ĐIỂM DANH CÓ MẶT`)**, and **Amber/Yellow (`#eab308`, `.btn-pulse-warn` + clock SVG)** when recorded **Late (`L` — `ĐÃ GHI NHẬN ĐI TRỄ`)**.
    * **Student Pre-Check GPS (`#btn-check-gps`), Device Binding (`#btn-submit-onboard`), and Copy Browser Link (`#btn-copy-browser-url`)**: Instant green confirmation pulse (`GPS TỐT (±Xm)`, `ĐÃ LIÊN KẾT THIẾT BỊ`, `ĐÃ CHÉP LINK — DÁN VÀO SAFARI / CHROME`) or yellow warning pulse (`SAI SỐ (±Xm)`) when accuracy exceeds `100m`.
    * **Lecturer Open Session (`#btn-tea-confirm-open` & `#btn-tea-open-trigger`), Session Controls (`+2 Phút`, `Mở lại 5 phút`, `Đóng phiên`), Login (`#btn-tea-login`), and Rebuild Sheet (`#btn-tea-rebuild-sheet`)**: Green confirmation pulse on session launch (`ĐÃ MỞ PHIÊN ĐIỂM DANH`) and control actions.
    * **Lecturer Manual Attendance (`P / L / E / -` in Live Roster & Past-Session History Modal)**: Instant `0.01s` Optimistic UI ring pulse matching the semantic status color (`.mark-pulse-P` Green, `.mark-pulse-L` Yellow, `.mark-pulse-E` Orange, `.mark-pulse-dash` Slate) preserved across live DOM re-renders via `lastPulsedManualMark`.
* **Ultra-Compact Mobile Walkthrough & Detection for Zalo/Messenger & Apple iOS Code Scanner (`index.html`, `js/schedule-config.js`, `js/student.js`, `css/styles.css`)**:
  * Upgraded `evaluateStudentAntiCheat()` to distinguish **Zalo / Social In-App WebViews (`ZALO_SOCIAL`)** from **iPhone Control Center "Scan Code" (`APPLE_CODE_SCANNER` — ephemeral `SFSafariViewController` lacking `Version/... Safari/` that wipes `localStorage` on close)**.
  * Placed the ultra-compact 2-bullet reminder (`#onboard-compact-rules`) directly in the main Student Information card so both new and already-linked students see it immediately, and kept the blocked-browser banner (`#ios-install-banner` `.compact-webview-guard`) to 1 title + 2 short steps + `Copy Link` / `Open Safari/Chrome` buttons.
* **Behavior-Preserving Backend Cleanup (`code3.6.0.text` & `sync.txt`)**:
  * Deduplicated helper functions across `code3.6.0.text` (`invalidateSessionCaches_`, `ensureSheetWithHeaders_`, `normalizeDashboardBaseUrl_`, `resetFailedAuthCounterIfNeeded_`, `getEnrolledStudentsMap_`) and `sync.txt` (`collectMasterClassStudentIds_`, `partitionAndRewriteSheetByClassCol_`, `extractRowStudentIdAndName_`, `isStudentRowHighlightedRed_`, `buildAttendanceUndoEntry_`, `scanSheetDateColumns_`, `mergeAndSaveClassSessionDates_`), unified `CLASS_ATT_STATS_V36_` cache invalidation, and removed dead cache keys with 100% identical runtime behavior.

### Version `v3.6.2` — *Streamlined Lecturer Progress Strip, Calendar-Only Session Selection & Swapped Session Action Buttons*
* **Swapped `"Hủy phiên nhầm"` and `"Đóng phiên"` Button Positions (`index.html`)**:
  * Placed **`"Hủy phiên nhầm"`** (`Cancel Mistaken Session`, `#btn-tea-cancel-mistaken`) before **`"Đóng phiên"`** (`Close Session`) at the right edge of the session control row (`+2 Phút` $\rightarrow$ `Mở lại 5 phút` $\rightarrow$ `Hủy phiên nhầm` $\rightarrow$ `Đóng phiên`), keeping 100% of each button's handler (`promptCancelMistakenSession()` / `teacherControlSession('CLOSE_NOW')`), color styling, and confirmation dialog intact.
* **Streamlined Single-Row Course Progress Bar (`js/teacher.js` & `css/styles.css`)**:
  * Removed the redundant **`"Lịch tháng"`** (`Month Calendar`, `.btn-strip-cal`) button and the horizontal scrolling session chips (`.course-progress-chips`) from `#tea-course-progress-strip` in Panel 1, displaying a clean, single-row course progress bar (`Tiến độ học phần: X / Y buổi`).
* **Calendar-Only Session Selection in the `"Lịch sử"` Modal (`js/teacher.js`)**:
  * Removed the redundant session date dropdown (`#sel-hist-date`) and bottom horizontal session pill bar (`.hist-quick-pills-row`) inside `openAttendanceHistoryManagerModal()`, storing the active date in `historyModalSelectedDayKey` so lecturers select sessions directly on the interactive **Month Calendar** (`.hist-cal-grid`).
* **Visual Product Screenshot Demo Rule (`.agent/rules/ui-demo-preview.md` & `RULES.md`)**:
  * Standardized the isolated `/tmp/ccs-demo` + headless Chromium `2x` Retina screenshot preview workflow prior to applying UI modifications to production files.

### Version `v3.6.1` — *Interactive Attendance Month Calendar, Course Progress Strip, Make-Up Session Confirmation & Cancel Mistaken Session*
* **Interactive Month Calendar & Past Attendance Sync (`js/teacher.js`, `sync.txt`, `code3.6.0.text`)**:
  * Added an interactive Month Calendar widget (`renderHistoryCalendarWidget`) inside the Lecturer **`"Lịch sử"`** modal, course progress tracking (`#tea-course-progress-strip`), 2-step confirmation for out-of-schedule make-up sessions (`#chk-confirm-makeup-session`), and 1-click **`"Hủy phiên nhầm"`** (`CANCEL_MISTAKEN_SESSION`) to delete accidental same-day sessions without penalizing students.

### Version `v3.6.0` — *Official Attendance Score & Exam Ban (`CẤM THI`) on Student UI, Same-Day Session Merging & Ghost Filtering, Customizable `Excused (E)` + Smart Color-Family Detection (`sync.txt`), Past-Session Excuse Approval, Shuffle-Bag Random Caller & Instant Classroom Group Maker*
* **Official Attendance Score (`10.0` Base), Near-Limit Warning & `CẤM THI` Banner on Student UI (`code3.6.0.text`, `js/student.js`, `css/styles.css`)**:
  * Implemented the official attendance scoring and exam eligibility rules (displayed exclusively on the **Student UI** to keep the Lecturer UI clean):
    * **Base Score**: `10.0` points.
    * **Unexcused Absence (`-` / `x` / `A`)**: `-1.0` point/session, counts as `1.0x` absence.
    * **Late (`L` / Yellow cell)**: `-0.5` point/session, counts as `0x` absence.
    * **Excused Absence (`E` / Orange cell)**: `-0.5` point/session, counts as `0.5x` equivalent absence (`2` excused absences = `1.0x`).
    * **Formulas**: $\text{EquivAbsences} = A + (E \times 0.5)$ and $\text{AttendanceScore} = 10.0 - (A \times 1.0) - (L \times 0.5) - (E \times 0.5)$.
  * **3-Tier Student UI Visual Classification**:
    * **Immediate Exam Ban (`examStatus = 'BAN'` — Solid Red `#dc2626` + `CẤM THI` Badge)**: Triggered when $\text{EquivAbsences} > 6.0$ (from `6.5x` upward) **OR** $\text{AttendanceScore} < 0.0$ (from `-0.5` downward) **OR** when the student's information cells (`STT`, `MSSV`, `Họ tên`) are manually highlighted/colored Red on the official Google Sheet. *(Students with $\le 6.0\text{x}$ and $\ge 0.0\text{pt}$ remain eligible).*
    * **Near-Limit Warning (`examStatus = 'WARN'` — Light Red `#fef2f2` + Warning Banner)**: Triggered when not banned and ($5.5 \le \text{EquivAbsences} \le 6.0$ **OR** $0.0 \le \text{AttendanceScore} \le 1.0$).
* **Same-Day Session Merging & Ghost/Test Session Filtering (`code3.6.0.text` & `sync.txt`)**:
  * **1 Calendar Day = 1 Teaching Session = 1 Sheet Column**: Opening multiple QR sessions on the same day for the same class now merges into a single teaching day (`buildGroupedClassDayRecords_`), automatically clearing duplicate same-day columns in `rebuildSingleClassGrid` and deduplicating history by `dayKey` (`yyyy-MM-dd`) on both the backend and student devices.
  * **Ghost Session Filtering**: Closed test/accidental sessions where `0` students checked in (`P = 0, L = 0, E = 0, TEACHER_MANUAL = 0`) are automatically ignored so students are never penalized for empty test sessions.
  * **Chronological Manual Override & `AUTO_SWEEP` Protection**: `TEACHER_MANUAL` overrides always take chronological precedence, while `AUTO_SWEEP` `-` marks from a second session opened on the same day never overwrite a valid `P / E / L` recorded in the first session.
* **Customizable `Excused (E)` Marks & Smart Color-Family Detection (`sync.txt` & `code3.6.0.text`)**:
  * Added **`Excused (E)`** (`excusedText`, `excusedBg`) to **`⚙️ 5. Attendance Mark Settings` (`openAttendanceStyleDialog`)** in `sync.txt` across all presets (`CENTER`: blank text + orange `#ff9900` background; `PLA`: `'E'` + `#ff9900` background; `CUSTOM`: user-defined text and hex color).
  * Added `classifySheetCellColor_` (RGB + HSV hue-range classifier + Google Sheets/Excel palette lookup) to automatically recognize **any shade of Orange** (hue $17^\circ\text{–}46^\circ$, `#ff9900`, `#f6b26b`, `#f9cb9c`, `#fce5cd`, `#e69138`, `#ffa500`, `#ffc000`, etc.) as `Excused (E)`, **any shade of Yellow** (hue $47^\circ\text{–}69^\circ$, `#ffff00`, `#fff2cc`, `#ffe599`, `#ffd966`, `#f1c232`, etc.) as `Late (L)`, and **any shade of Red** (hue $\le 16^\circ$ or $\ge 342^\circ$, `#ff0000`, `#e06666`, `#ea9999`, `#f4cccc`, `#cc0000`, etc.) on `STT / MSSV / Họ tên` as manual Exam Ban (`QR_MANUAL_EXAM_BAN_MAP`).
* **Lecturer Past-Session History & Excuse (`E`) Approval (`js/teacher.js` & `code3.6.0.text`)**:
  * Added a dedicated **`"Lịch sử"`** (`History`) action button inside the `.roster-filter-bar` (styled distinctly alongside `All / Present / Absent / Suspect` while keeping student rows completely clean). Opens `openAttendanceHistoryManagerModal()` with a **Session Date selector** (`dd/MM/yyyy` or `All Sessions`), a **Student Name / ID search bar**, and a **2-step inline confirmation prompt** (`promptPastSessionConfirm`) before saving any past-session status change (`P / L / E / -`).
* **Shuffle-Bag Random Student Caller & Instant Classroom Group Maker (`js/teacher.js`, `js/student.js`, `index.html`)**:
  * **Upgraded Random Caller (`Gọi ngẫu nhiên`)**: Uses a per-session `Shuffle Bag` so already-called students are not repeated until every present student has been called, hides full Student IDs on the projector modal (showing `(***123)` only if two students share the exact same full name), and adds a **`"Gọi tiếp"`** (`Call Next`) button directly inside the modal alongside **`"Hủy & Khóa (-)"`**.
  * **Instant Classroom Group Maker (`Chia nhóm`)**: Splits present students (`P` + `L`, or full roster if no session is open) into groups of `2, 3, 4, 5` in `0ms` with instant reshuffling, and broadcasts the groups (`TEACHER_PUBLISH_GROUPS` via `CacheService`) to students' phones (`#stu-group-card`) so students immediately see their Group # and teammates.
* **Exported Complete System Rules (`RULES.md`)**: Documented all time windows, GPS radius/allowance rules, 1-1 device lock & anti-cheat rules, attendance score/exam-ban formulas, and customization settings in [`RULES.md`](RULES.md).
* **Tactile `Pulse to Confirm` Micro-Interactions Across Student & Lecturer Buttons (`css/styles.css`, `js/schedule-config.js`, `js/student.js`, `js/teacher.js`)**:
  * Added `pulseButtonConfirm(btnOrId, confirmLabel, variant, durationMs)` with hardware-accelerated double expanding ring animations (`@keyframes ccsPulseGreen`, `ccsPulseAmber`, `ccsPulseOrange`, `ccsPulseSlate`) and inline animated SVG icons (`@keyframes ccsCheckDraw`):
    * **Student Check-In (`#btn-start-checkin`)**: Flashes **Emerald Green (`#16a34a`, `.btn-pulse-success` + checkmark SVG)** when recorded **Present (`P` — `ĐÃ ĐIỂM DANH CÓ MẶT`)**, and **Amber/Yellow (`#eab308`, `.btn-pulse-warn` + clock SVG)** when recorded **Late (`L` — `ĐÃ GHI NHẬN ĐI TRỄ`)**.
    * **Student Device Binding (`#btn-submit-onboard`), Pre-Check GPS (`#btn-check-gps`), and Copy Browser Link (`#btn-copy-browser-url`)**: Instant green confirmation pulse (`ĐÃ LIÊN KẾT THIẾT BỊ`, `GPS TỐT (±Xm)`, `ĐÃ CHÉP LINK — DÁN VÀO SAFARI / CHROME`).
    * **Lecturer Open Session (`#btn-tea-confirm-open` & `#btn-tea-open-trigger`), Login (`#btn-tea-login`), and Rebuild Sheet (`#btn-tea-rebuild-sheet`)**: Green confirmation pulse on session launch (`ĐÃ MỞ PHIÊN ĐIỂM DANH`) and completion.
    * **Lecturer Manual Attendance (`P / L / E / -` in Live Roster & Past-Session History Modal)**: Instant `0.01s` Optimistic UI ring pulse matching the semantic status color (`.mark-pulse-P` Green, `.mark-pulse-L` Yellow, `.mark-pulse-E` Orange, `.mark-pulse-dash` Slate) preserved across live DOM re-renders via `lastPulsedManualMark`.
* **Ultra-Compact Mobile Walkthrough & Detection for Zalo/Messenger & Apple iOS Code Scanner (`index.html`, `js/schedule-config.js`, `js/student.js`, `css/styles.css`)**:
  * Upgraded `evaluateStudentAntiCheat()` to distinguish **Zalo / Social In-App WebViews (`ZALO_SOCIAL`)** from **iPhone Control Center "Scan Code" (`APPLE_CODE_SCANNER` — ephemeral `SFSafariViewController` lacking `Version/... Safari/` that wipes `localStorage` on close)**.
  * Replaced verbose warning paragraphs with an ultra-compact 2-step mobile card (`.compact-webview-guard` inside `#ios-install-banner` with `Copy Link` + `Open Safari/Chrome` buttons when blocked, and a 2-bullet `.onboard-compact-rules` reminder inside `#box-add-course` before linking `MSSV`).
* **Backend Key Upgrades Summary & Behavior-Preserving Cleanup (`code3.6.0.text`)**:
  * Unified Same-Day Session Merging & Ghost/Test Session Filtering (`0`-present closed sessions ignored).
  * Official Attendance Score (`Base 10.0`, `A=-1.0/1.0x`, `L=-0.5/0x`, `E=-0.5/0.5x`) & Exam Ban (`>6.0x` or `<0.0pt` or Red Row).
  * Past-Session Excuse (`E`) Approval by Lecturer (`targetSessionId` / `targetDayKey` override).
  * Instant Classroom Group Maker Broadcast via `CacheService` (`GROUP_SPLIT_<classId>`).
  * Unified GitHub Pages URL (`https://tntrung8321.github.io/ccs/`) + Auto-Migration in Cell `B5`.
  * Zero-Read RAM Cache Layer for `Sessions_Log` & `Attendance_Log` (`0.01s` manual mark & `2.5s` polling) + Piggybacked Student Attendance Summary.
  * Strict Live GPS Evaluation (`50m` max accuracy allowance, `100m` radius, zero coordinate caching) + Default `TEACHER_GPS` / Advanced `STUDENT_AVG_3` Anchor.
  * Auto-Rebind on Check-In after Lecturer Device Reset (`REVOKED` -> `ACTIVE` seamlessly) + Precision Anti-Cheat Soft-Flagging (`deviceFp`, 6-decimal coords, F12/Mock GPS).
  * Refactored and deduplicated helper functions (`invalidateSessionCaches_`, `ensureSheetWithHeaders_`, `normalizeDashboardBaseUrl_`, `resetFailedAuthCounterIfNeeded_`, `getEnrolledStudentsMap_`) and removed dead cache keys with 100% identical runtime behavior.

### Version `v3.5.1` — *Unified GitHub Repository & GitHub Pages URL (`tntrung8321/ccs` & `https://tntrung8321.github.io/ccs/`) + Seamless Legacy Redirect*
* **Unified GitHub Repository & GitHub Pages Endpoint (`tntrung8321/ccs`)**:
  * Renamed the official GitHub repository from `tntrung8321/ClassCheck-GPS` to **`tntrung8321/ccs`** (`https://github.com/tntrung8321/ccs`) and unified the GitHub Pages web application URL to **`https://tntrung8321.github.io/ccs/`**.
  * Because browser `localStorage` is scoped to the origin (`https://tntrung8321.github.io`), 100% of existing Student ID bindings, local attendance history, and Lecturer pairing profiles remain intact across the path transition.
* **Automatic Google Sheet Cell `B5` URL Migration (`code3.5.1.text`) & Legacy Redirect (`tntrung8321/ClassCheck-GPS`)**:
  * Updated `ensureDashboardTab()`, `syncDashboardVersionBadge_()`, and `updateDashboardQRs()` in `code3.5.1.text` so new and existing Google Sheets automatically set/migrate Cell `B5` (`Frontend Web App URL`) from `https://tntrung8321.github.io/ClassCheck-GPS/` to `https://tntrung8321.github.io/ccs/`.
  * Deployed a dedicated automatic redirect repository at `https://tntrung8321.github.io/ClassCheck-GPS/` (`index.html` + `404.html`) that immediately forwards visitors to `https://tntrung8321.github.io/ccs/` while preserving all URL query parameters (`?onboard=...`, `?pair=...`, `?s=...`) and hash fragments so existing QR codes and bookmarks never hit a 404 error.

### Version `v3.5.0` — *Utilitarian (`taste`) Student Attendance Summary (`P / L / E / A`), Phone-Local Expandable Attendance History Drawer, `0.01s` Optimistic Manual Marking & Zero-Extra-Cloud-Load RAM Caching*
* **Utilitarian Academic (`taste`) Student Attendance Summary & Expandable Phone-Local History Drawer (`#stu-attendance-summary` + `#stu-att-history-drawer`)**:
  * **Monochrome Slate Box + 7px Colored Status Dots (`.att-dot`)**: Replaced colorful pastel badge backgrounds with a clean, professional monochrome slate bar (`background: var(--surface)` `#f8fafc`, `border: 1px solid var(--border)` `#cbd5e1`, `border-radius: 8px`) matching `#gps-panel`. Displays `Chuyên cần: ● Có mặt: X  ● Đi trễ: Y  ● Có phép: Z  ● Vắng: W` using clean Slate typography, `tabular-nums` monospace numbers, and 7px semantic status dots:
    * **Có mặt (`P` / Present)**: Green (`#16a34a`)
    * **Đi trễ (`L` / Late)**: Yellow (`#eab308`)
    * **Có phép (`E` / Excused)**: **Orange (`#f97316` dot; `#fff7ed` bg / `#c2410c` text / `#fdba74` border on Lecturer `.st-E` and `.btn-mark-active-E`)**
    * **Vắng (`A` / `-` / Absent)**: Red (`#dc2626`)
  * **Expandable Phone-Local Attendance History (`#stu-att-history-drawer` — Zero Cloud Load)**:
    * Every time a student checks in (`saveTodayStudentReceipt`) or is marked by the Lecturer (`recordLocalStudentSessionMark`), the exact session record (`{ status, date: "dd/MM/yyyy", time: "HH:mm:ss", ts }`) is saved directly on the student's phone in `localStorage` (`cc_stu_att_marks_<studentId>_<classId>`).
    * Tapping anywhere on `#stu-attendance-summary` toggles `#stu-att-history-drawer` open/closed, showing a chronological list of attended sessions (`dd/MM/yyyy • HH:mm:ss` on the left + `[7px colored dot] Có mặt / Đi trễ / Có phép / Vắng` on the right) and unifying "Biên lai điểm danh hôm nay" inside the drawer so `#student-today-receipt` no longer clutters the bottom of the screen.
  * **Piggybacked Zero-Extra-Request Sync & Smart In-Progress Session Handling**: `attendanceStats` (`{ P, L, E, A, total }`) is piggybacked onto existing `PING`, `STUDENT_ONBOARD`, and `STUDENT_CHECKIN` responses (`0` extra network requests) and seamlessly merged with phone-local history (`getMergedStudentClassStats`) so it works 100% offline/locally even outside class hours. While today's session is still open (`isOpen === true`), it does not prematurely increment `Absent` (`Vắng`) before the session closes.
  * **Eliminated Duplicate Permission Guide Banner**: When `#gps-permission-guide-box` is displayed (`err.code === 1`), `#checkin-inline-status` is automatically hidden and the redundant `"Đã bật xong — Bấm kiểm tra lại GPS"` button inside the guide box is removed so the 2-step address-bar instructions appear cleanly in a single place without repeating below `"ĐIỂM DANH NGAY"`.
* **Instant `0.01s` Optimistic UI for Lecturer Manual Attendance (`P / L / E / -`)**:
  * Upgraded `teacherManualMark(studentId, status)` (`js/teacher.js`) to apply **Optimistic UI**: the moment the Lecturer clicks `P`, `L`, `E`, or `-`, the student's row badge (`CÓ MẶT` / `ĐI TRỄ` / `CÓ PHÉP` / `VẮNG`), active button highlight (`.btn-mark-active-P/L/E`), and the live header counters (`P: X | L: Y | A: Z | E: W`) update on screen in **`0.01s`** while the Google Apps Script write completes asynchronously in the background.
  * Added `pendingManualMarks` overlay protection (`overlayPendingManualMarksOnRoster`) so concurrent `2.5s` background polls (`refreshTeacherLiveState`) never cause a freshly clicked row to flicker back to its old state before the server write finishes. If a network error occurs, the row cleanly rolls back and displays an inline alert.
* **Backend `CacheService` Speedup & Eliminated Redundant Google Sheets Reads/Writes (`code3.5.0.text` & `sync.txt`)**:
  * **Eliminated Per-Poll `PropertiesService` Writes in `verifyTeacherToken`**: Previously, `verifyTeacherToken` called `props.setProperty('FAILED_AUTH_COUNT', '0')` and `props.deleteProperty('AUTH_LOCKOUT_UNTIL')` on every single `2.5s` poll and manual mark (~400–600ms write latency per request) and read cell `C9` of `Setup_&_Dashboard` before checking `TEMP_PC_CODE`. `v3.5.0` checks `TEMP_PC_CODE` in RAM first and only writes to `PropertiesService` if `FAILED_AUTH_COUNT !== '0'`.
  * **Single-Pass Cached `getAllLatestSessionsMap` & `getSessionAttendanceMap`**: Cached all classes' latest sessions under `ALL_LATEST_SES_V35` (eliminating 6–9 repeated `Sessions_Log` reads for classes without sessions) and cached active session check-ins with their exact `rowIndex` under `SES_ATT_MAP_V35_<sessionId>` (`updateSessionAttendanceMapCache_`). `handleTeacherManualMark` now updates existing student rows in `O(1)` via `existing.rowIndex` without scanning `Attendance_Log`, and `getClassAttendanceStatsMap_` caches per-class student stats under `CLASS_ATT_STATS_V35_<classId>`.
  * **Batched Master Sheet Sync (`sync.txt`)**: Upgraded `updateMasterClassSheet_` in `sync.txt` to write all student session marks and `Total_Present / Total_Late` counters in 2 batch `.setValues()` calls instead of `3 × N` per-row `.setValue()` calls.

### Version `v3.4.9` — *2-Tap Address Bar Website Location Unblock Guide (`•••` / Tune Icon), Synchronous User-Gesture Permission Prompt & Live Auto-Recovery*
* **Synchronous User-Gesture Native Location Prompt (`getCurrentPosition` Before `watchPosition`)**:
  * Updated `acquireLiveHighAccuracyGps()` (`js/schedule-config.js`) and `submitStudentOnboarding()` (`js/student.js`) to invoke `navigator.geolocation.getCurrentPosition()` **synchronously inside the user's button click gesture** (`userActivation.isActive`) before any `async/await` network calls (`PING` / `STUDENT_ONBOARD`) or `watchPosition` loops. This guarantees that iOS Safari and Android Chrome always display the native **"Allow Location / Cho phép vị trí"** popup on the very first tap instead of silently dropping it after an `await` delay.
* **Visual 2-Step Address Bar Website Permission Guide (`#gps-permission-guide-box`) — Zero Deep Settings Hunting**:
  * When a student has enabled Location Services for the browser app in Phone OS Settings (`Settings -> Privacy -> Location Services -> Safari/Chrome`) yet the specific ClassCheck website inside the browser is still blocked (`err.code === 1`), `#gps-permission-guide-box` automatically appears directly inside the check-in card with device-aware, 2-tap instructions right on the browser address bar (so students never have to dig through deep browser settings to search for the website URL):
    * **iPhone (`Safari` / iOS 18+ & legacy iOS)**: Tap the **`•••` (three dots)** or **Page Menu icon (rectangle with 2 lines)** on the address bar (or `AA` on older iOS) $\rightarrow$ **Website Settings (`Cài đặt trang web`)** $\rightarrow$ **Location (`Vị trí`)** $\rightarrow$ **Allow (`Cho phép`)**.
    * **Android (`Chrome` / `Cốc Cốc` / `Edge`)**: Tap the **Tune/Sliders icon (2 sliders) or Lock icon** directly to the left of the website address on the address bar $\rightarrow$ **Permissions (`Quyền`)** $\rightarrow$ Toggle **Location (`Vị trí`)** ON (or tap **Reset permissions**).
* **Live Permission Auto-Recovery (`watchBrowserLocationPermission`) & 1-Tap External Browser Escape (`openInExternalMainBrowser`)**:
  * Subscribes to `navigator.permissions.query({ name: 'geolocation' })` (`permStatus.onchange`) so the moment a student switches the website's address-bar permission to **"Allow / Cho phép"**, `#gps-permission-guide-box` automatically disappears and `handleStudentPreCheckGps()` runs immediately to turn `#gps-dot` green without requiring a page reload.
  * Added `#btn-open-external-browser` (`openInExternalMainBrowser()`) inside `#ios-install-banner` using `intent://...#Intent;scheme=https;package=com.android.chrome;end` on Android and `x-safari-https://` on iOS to jump out of Zalo/Messenger WebViews in 1 tap.

### Version `v3.4.8` — *Natural Page Scrolling, Permanent Student ID Lock & Live High-Accuracy GPS Warm-Up (Zero GPS Caching, Strict `100m` + `50m` Anti-Cheat)*
* **Restored Natural Vertical Page Scrolling on Student Devices**: Removed the restrictive `body.student-locked-scroll` (`height: 100dvh; overflow: hidden`) viewport lock in `css/styles.css` and `js/schedule-config.js`, enabling smooth native vertical scrolling (`overflow-y: auto; -webkit-overflow-scrolling: touch`) across all mobile browsers so content and inline status messages are never clipped.
* **Permanent Student ID (`MSSV`) Input Lock & Hidden Onboarding Box After First Registration**:
  * Removed the `"Đổi mã số sinh viên"` (`#btn-toggle-add-course`) button from the Student header (`index.html`).
  * Updated `renderStudentCourseSelectors()` (`js/student.js`) and `handleUrlDeepLinks()` (`js/schedule-config.js`) so that once a student links their Student ID (`MSSV`), the `#box-add-course` onboarding card, `#inp-student-id` input, and `#btn-submit-onboard` button are permanently hidden and disabled—even when opening an `?onboard=...` link again.
* **Fixed `"Kiểm tra GPS"` Working While `"ĐIỂM DANH NGAY"` Failed — Without Caching GPS or Loosening Anti-Cheat**:
  * **Strict Anti-Cheat Preserved (`window.cachedGPS = null`, `maximumAge: 0`, `100m` Radius, `50m` Max Allowance)**: Never caches or reuses old coordinates across check-ins (`window.cachedGPS = null`), and strictly preserves `accuracyAllowance = 50m` and `radiusMeters = 100m` on the backend so students can never pre-load GPS or check in from outside the classroom.
  * **Live Hardware GPS Warm-Up (`acquireLiveHighAccuracyGps` via `watchPosition`) & In-Flight Deduplication**: Previously, `getCurrentPosition({ enableHighAccuracy: true, maximumAge: 0 })` immediately resolved with the phone's initial coarse cell-tower seed fix (`accuracy = 150m–500m`), which showed green `"Đã bật GPS"` on pre-check but failed the strict `100m` server check-in, or collided when `"Kiểm tra GPS"` and `"ĐIỂM DANH NGAY"` were tapped back-to-back. `getAccuratePosition()` now uses live `watchPosition` (`enableHighAccuracy: true, maximumAge: 0`) to filter out initial coarse cell-tower fixes (`> 65m`) and let the GPS chip lock onto satellites (`10m–45m`), while deduplicating concurrent in-flight sensor calls (`window.activeGpsPromise`).
  * **Synchronized Pre-Check Diagnostics & Auto-Rebind After Unlock (`code3.4.8.text`)**: `"Kiểm tra GPS"` now checks for unsupported in-app browsers (`Zalo`/`Messenger`) and warns if `"Precise Location" (Vị trí chính xác)` is turned off (`accuracy > 100m`), provides step-by-step iOS Safari / Android Chrome location unblock instructions (`formatGpsErrorGuide`), auto-selects the student's active open-session class, and automatically rebinds `REVOKED` devices to `ACTIVE` on check-in after the Lecturer clicks `"Mở khóa"`.

### Version `v3.4.7` — *Hidden Student ID (`MSSV`) on Roster List & Cache-Busted (`?v=3.4.7`) Instant Script Reload*
* **Hidden Student IDs (`MSSV`) by Default on the Lecturer Roster List**: Hid raw Student IDs (`(25692791)`) from `.roster-item` rows in `renderTeacherRoster()` (`js/teacher.js`) so students sitting in class cannot copy classmates' Student IDs from the projector screen (displaying only masked last-3 digits `***791` if two students share the exact same full name, while preserving full Student ID search in `#inp-roster-search` and hover tooltips for the Lecturer).
* **Cache-Busted Script & Stylesheet Loading (`?v=3.4.7`)**: Added explicit `?v=3.4.7` cache-busting query strings and `no-cache` meta headers in `index.html`, plus automatic `ServiceWorker` / `CacheStorage` cleanup in `migrateStoredUrls()`, ensuring browsers immediately load the compact single-row `P | L | E | - | Mở khóa` buttons without serving stale cached JS files.

### Version `v3.4.6` — *Compact Single-Row Roster Action Codes (`P / L / E / -`) & Non-Wrapping Student Rows*
* **Restored Compact Single-Row Roster Action Buttons (`P`, `L`, `E`, `-`, `Mở khóa` / `Unlock`)**: Restored the standard single-letter attendance status buttons (`P`, `L`, `E`, `-`) alongside `Mở khóa` / `Unlock` (with descriptive tooltips on hover) and single-line flex layout (`flex-wrap: nowrap`) in `#tea-roster-container`, keeping every student row on a single horizontal line without wrapping onto two lines.
* **Preserved Compact `P: 0 | L: 0 | A: 0 | E: 0` Breakdown & `v3.4.5` UI Refinements**: Preserved the compact `P: 0 | L: 0 | A: 0 | E: 0` live breakdown counter, single-line GPS status in `#gps-panel`, subtle Advanced GPS link below `"Mở phiên điểm danh"`, removal of prose abbreviations (`SV`, `GV`, `TB 3 SV`), and 100% bilingual (`VI / EN`) switching.

### Version `v3.4.5` — *Single-Line GPS Readout, Subtle Advanced GPS Link, Zero Abbreviations & Complete Bilingual (`VI / EN`) UI*
* **Eliminated Triple-Repetition on the Student Check-In Card**: Removed redundant `#gps-live-pill`, `#gps-inline-status`, and `#stu-gps-telemetry` elements so GPS pre-check and live positioning feedback are consolidated into a single clean status line (`#gps-dot` + `#gps-readout`) inside `#gps-panel`.
* **Subtle Text Link for Advanced GPS Mode Below `"Mở phiên điểm danh"`**: Replaced the bulky `"GPS nâng cao"` button with a subtle text link (`#btn-toggle-adv-gps`: *"Chế độ định vị GPS nâng cao"* / *"Advanced GPS positioning mode"*) positioned directly below the `"Mở phiên điểm danh"` button, matching the *"Cài đặt kết nối nâng cao"* link on the Student view and toggling `#box-adv-gps-mode` open beneath it.
* **Zero Abbreviations Across All Student & Lecturer Views**: Replaced all shorthand and abbreviated labels (`SV`, `GV`, `TB 3 SV`, `60p`, `5p`, `+2 Phút`, `ĐK thiết bị`) with clear, unabbreviated terminology (`sinh viên`, `Giảng viên`, `trung bình vị trí 3 sinh viên đầu tiên`, `60 phút`, `5 phút`, `Thêm 2 phút`, `Đăng ký thiết bị mới: Đang mở`), while keeping the compact `P: 0 | L: 0 | A: 0 | E: 0` counter breakdown.
* **100% Bilingual (`VI / EN`) Synchronization**: Added complete `data-i18n` and `data-i18n-placeholder` bindings across `index.html` and full dynamic string localization in `js/schedule-config.js`, `js/student.js`, and `js/teacher.js`. Switching `VI / EN` (`toggleLanguage()`) immediately re-renders both Student and Lecturer dashboards without mixed-language text.

### Version `v3.4.4` — *Compact UI Copy, Fast 2.5s Live Roster Polling & Zero-Kickout Session Reload*
* **Compact Lecturer & Student UI**: Removed redundant `"Toàn màn hình"` (`#btn-projector-fs`) and `"Làm mới"` (`#btn-refresh-tea`) buttons, eliminated duplicate class/session headers, shortened all GPS and inline status readouts across Student and Lecturer modes, and tucked the 3-student centroid override inside the collapsible `"GPS nâng cao"` toggle.
* **Fast 2.5s Live Roster Polling & Instant Visibility Refresh**: Reduced the active Lecturer polling interval from `4.5s` to `2.5s` with an in-flight request lock (`isRefreshingTeaState`), added instant sync when returning to the browser tab (`visibilitychange` / `focus`), and enabled cached class/roster reads in `handleTeacherGetState(ss, body)` (`getClassesMap(ss, false)` and `getClassRosterMap(ss, selectedId, false)`) to cut Google Sheets read overhead on every 2.5s poll.
* **Zero-Kickout Page Refresh (`F5`) & Strict 6-Digit Code Expiration**: Persisted active Lecturer mode (`cc_active_mode`), selected class (`cc_tea_selected_class`), and state cache across browser reloads (`F5`) so refreshing the page stays on the Lecturer Dashboard instead of resetting to Student mode, while strictly enforcing 6-digit `TEMP_PC_CODE` expiration/rotation on session close (`CLOSE_NOW`) so shared classroom PCs automatically log out when the code changes or expires.

### Version `v3.4.3` — *Precision Anti-Cheat Soft-Flagging & Auto-Updated `B6` Version Badge*
* **Eliminated Co-Timing (`<= 2s`) False Positives on the `"Nghi vấn"` Tab**: Removed the raw `<= 2 seconds` simultaneous check-in rule from `detectCoCheckInSuspects` (`js/teacher.js`) and `handleStudentCheckIn` (`code3.3.0.text`) so students tapping check-in at the same moment in class are never falsely flagged. The `"Nghi vấn"` (`SUSPECT`) filter now flags **only verified technical anomalies**: identical hardware fingerprints across two browsers on the same phone (`Safari + Chrome`, `sameHardwareFp && diffSec <= 20 && pairDist <= 5`), exact 6-decimal coordinate duplication (`sameExactCoords`), or DevTools / Mock GPS spoofing (`F12_GEO_OVERRIDE`, `MOCK_ACCURACY_PATTERN`, `STALE_GPS_TIMESTAMP`).
* **Automatic `Setup_&_Dashboard` Cell `B6` Version Refresh**: Added `syncDashboardVersionBadge_(ss)` to `onOpen` and `handleTeacherAuth` so cell `B6` automatically updates to `✅ Verified & Ready (v3.4.3)` whenever the Sheet is opened or the Lecturer logs in.

### Version `v3.4.2` — *Lecturer UI Decluttering, 1-Tap Device Unlock & Projector Auto-Rehide*
* **Single-Column Lecturer Session Control & Removed Decorative Radar Box**: Removed the secondary `.gps-station-box` column (`.radar-circle` and `#poster-class-title`) from Panel 1 of the Lecturer Dashboard and integrated `#tea-gps-anchor-hint`, `#btn-toggle-adv-gps`, and `#box-adv-gps-mode` directly inside `#teacher-session-control-box` for a cleaner, faster single-column layout.
* **Removed Redundant `"Che MSSV"` Button & Unused QR Generator Library**: Removed `#btn-toggle-privacy` (`Che MSSV`) from the Panel 2 Roster header so only the 2 core actions (`Gọi ngẫu nhiên 1 SV` and `Ẩn/Hiện danh sách`) remain. Removed the unused `qrcode.min.js` library and legacy classroom QR poster nodes while preserving `html5-qrcode.min.js` for scanning Course Onboarding and Lecturer Pairing QR codes from the Google Sheet (`Setup_&_Dashboard`).
* **Projector Auto-Rehide on Search Action & 1-Tap Device Unlock**:
  * When the class roster is hidden on the projector (`showRosterNames === false`) and the Lecturer types into `#inp-roster-search` to find a student, clicking **`P`**, **`L`**, **`E`**, **`-`**, or **`Mở khóa`** now automatically clears `#inp-roster-search` and hides the roster again on the projector immediately.
  * Streamlined `teacherResetStudentDevice(studentId)` (`Mở khóa`) to execute in a single tap without a blocking confirmation modal (displaying feedback in `#tea-session-inline-status`), while keeping `P` and `L` buttons independent so late students (`L`) who cleared browser cache can be unlocked and marked accurately.

### Version `v3.4.1` — *Lecturer-Proximity Priority (`TEACHER_GPS`) & Advanced 3-Student Centroid Mode (`STUDENT_AVG_3`)*
* **Default Lecturer-Proximity Evaluation (`TEACHER_GPS`)**: Whenever the Lecturer's device returns valid GPS coordinates (with Advanced Mode off), the session room center is strictly locked to the Lecturer's live position (`TEACHER_GPS`). Every student is evaluated strictly by their distance to the Lecturer (`<= 100m`), immediately rejecting any student sitting in another building (`ERR_LOCATION_OUT_OF_RANGE`).
* **Advanced Mode Toggle & No-GPS Fallback (`STUDENT_AVG_3` — Average of First 3 Students)**:
  * Added a dedicated `"Chế độ GPS nâng cao"` button (`#btn-toggle-adv-gps`) and toggle (`#chk-use-student-avg3`: *"Sử dụng GPS Sinh viên — Lấy trung bình 3 bạn đầu tiên làm tâm phòng"*) on the Lecturer dashboard.
  * **Only** when the Lecturer's device has no GPS at all, **or** when the Lecturer explicitly enables this Advanced Mode toggle, the session activates **`STUDENT_AVG_3`** (`COLLECTING_AVG_3`): it collects the coordinates of the **first 3 verified, non-spoofed students** inside the campus (`<= 850m`) and within `100m` of the running classroom average, locking the final classroom center to their exact centroid $\left(\frac{\text{Lat}_1+\text{Lat}_2+\text{Lat}_3}{3}, \frac{\text{Lng}_1+\text{Lng}_2+\text{Lng}_3}{3}\right)$.

### Version `v3.4.0` — *Zero-Scroll Student UI, Contextual Inline Alerts & Dynamic Multi-Room Session Anchor*
* **Zero-Scroll (`100dvh`) Student Viewport & Contextual Inline Alerts**:
  * Locked the mobile Student check-in view (`body.student-locked-scroll`) to a compact, single-screen `100dvh` layout (`overflow: hidden`, `overscroll-behavior: none`), eliminating accidental vertical dragging while tapping check-in controls. Automatically unlocks scroll when opening the camera modal or advanced settings.
  * Replaced the detached bottom status banner with contextual inline notifications (`#gps-inline-status` inside `#gps-panel`, `#checkin-inline-status` directly below `"ĐIỂM DANH NGAY"`, `#onboard-inline-status` inside `#box-add-course`, plus `#tea-login-inline-status`, `#tea-session-inline-status`, and `#tea-admin-inline-status` for Lecturers) so errors and confirmations appear at the exact point of interaction.
* **Dynamic Session Anchor for Multi-Room Schedules (`TEACHER_GPS` vs. `CAMPUS_CLUSTER`)**:
  * Removed both confusing Lecturer GPS controls (`"Đặt vị trí thiết bị này làm Tâm"` button and `"Cập nhật Tâm phòng học theo GPS thiết bị này khi Mở phiên"` checkbox).
  * Automatically probes the Lecturer's device GPS when opening a session (`probeLecturerDeviceGpsFast`): if opened on a mobile phone/tablet with accurate hardware GPS (`accuracy <= 85m`), locks the session center to `TEACHER_GPS`. If opened on a classroom desktop PC without GPS (`accuracy > 85m` or unavailable), activates **`CAMPUS_CLUSTER`** (`PENDING_CLUSTER`), where the first verified, non-spoofed student checking in inside the university campus boundary (`<= 850m` from the baseline campus coordinates) dynamically anchors the exact classroom coordinates `(Room_Lat, Room_Lng)` for that session (`100m` radius), while off-campus students (`> 850m`) are immediately rejected.Supports lecturers teaching across 9+ different rooms/buildings per week without manual reconfiguration.
* **Hidden-Roster Instant Search & 1-Key (`Enter`) Attendance Mark**:
  * Upgraded `renderTeacherRoster()` so typing a student name or the last 3–4 digits of a Student ID (`#inp-roster-search`) immediately filters and reveals only the matching student(s) even while the full class roster remains hidden on the classroom projector (`showRosterNames === false`).
  * Added `handleRosterSearchKeydown(event)` so pressing `Enter` when a single student matches marks them `P` (`Present`) immediately and clears the search box.
* **Pre-Export Auto-Sync for Mid-Semester Roster Additions**: Updated `autoSyncTodayAttendanceAfterClass()` in `sync.txt` to invoke `syncSingleClassRosterFromDrive_` (`onlyIfModified: true`) prior to exporting attendance to `.XLSX` / Google Sheets, ensuring any newly added student in the Drive workbook is automatically imported before end-of-class grading.

### Version `v3.3.1` — *Universal Content-Aware Drive Roster Sync & Zero-Lag Mid-Semester Student Import*
* **Universal Content-Aware File & Tab Resolution (`Class_ID` + `MSSV` / `Full_Name`)**: Upgraded `resolveClassTargetFile_` and `findBestMatchingSheet_` to universally disambiguate multiple files sharing the same `Class_ID` (such as a Class Diary / Course Syllabus sheet vs. an Attendance Roster workbook) by verifying the presence of valid `MSSV` (`Student_ID`) and `Full_Name` student rows rather than relying on personal filename suffixes. Added native resolution for Google Drive Shortcuts (`application/vnd.google-apps.shortcut`).
* **Zero-Lag Modified-Time Delta Detection (`ROSTER_SYNC_META_PROP_KEY`)**: Tracks each class's Drive file `lastUpdated` timestamp and synced student count so unchanged `.XLSX` files are skipped in `0ms`, while any `.XLSX` / Sheet file edited mid-semester to add new students is automatically re-scanned, badged (`🔄 +N new`), and pre-selected in the Sync dialog. Removed the legacy restriction that ignored ticked synced classes when the secondary re-scan toggle was unchecked.
* **1-Click Web App & Student Lookup Rescue Sync**: Connected the Lecturer Web App's `"Đồng bộ vào Google Sheet"` button (`TEACHER_REBUILD_REPORT`) and Student ID onboarding (`STUDENT_LOOKUP_RESCUE`) to `syncSingleClassRosterFromDrive_` (`onlyIfModified: true`), automatically importing newly added students from modified Drive `.XLSX` files and clearing roster caches immediately.
* **Batch Attendance Export Optimization**: Replaced per-row `setValue` / `setBackground` loops in `updateTargetAttendanceFile_` with single-range batch array writes (`setValues` / `setBackgrounds`), accelerating attendance sync to Google Sheets and `.XLSX` files by 5x–8x.

### Version `v3.3.0` — *Modular Architecture, Utilitarian UI & Smart Schedule Engine*
* **Modular Frontend Architecture**: Refactored the single-file frontend into a clean, maintainable 5-module structure (`index.html`, `css/styles.css`, `js/schedule-config.js`, `js/student.js`, `js/teacher.js`) while preserving 100% of existing student and lecturer `localStorage` data (`cc_student_profiles`, `cc_active_inst`, `cc_device_cred`).
* **`taste` Utilitarian Academic UI & Technical Monoline SVGs**: Rebuilt the visual system with high-contrast Slate & Academic Navy tokens, tabular monospace telemetry readouts, and an embedded 12-icon technical monoline SVG sprite (`stroke-width="1.75"`, zero emoji clutter).
* **Pre-Check & Activate GPS Panel (`#gps-panel`)**: Added a dedicated pre-session GPS verification bar (`#gps-dot`, `#gps-readout`, `#btn-check-gps`) allowing students to test location permissions and accuracy before class. Enforces `window.cachedGPS = null` so `executeStudentCheckIn` always acquires a fresh live GPS reading (`maximumAge: 0`) at check-in time, paired with an immediate `isSubmitting` anti-spam lock (`"Đang gửi dữ liệu..."`).
* **Real-Time Schedule Auto-Selection (Google Calendar + Multi-Day Period Slots)**: Added multi-tier class auto-selection across Student and Lecturer modes using live Google Calendar events, automatic multi-day & period schedule extraction from `Class_Name` / attendance sheets (e.g., `(10-12 T2&6)`, `(13-15 T2&T6)`, `(10-12 T3&T5)`), and university period slots (`123`: 06:30–09:00, `456`: 09:00–11:30, `789`: 12:30–15:00, `10-12`: 15:00–17:30, `13-15`: 17:30–20:00). Features smart transition-boundary priority (`17:15–17:30`) when classes run back-to-back on the same day (keeping the ongoing `10-12` class active until `17:20` before switching to `13-15` at `17:21`), a 15-minute early buffer, and safe off-hours fallback (`"Chưa chọn lớp - Ngoài khung giờ"`). Removed obsolete sample class `ENG101_G1`.
* **Default Master Sheet Endpoint & Auto-Migration (`INST_KfweyxZcv4`)**: Updated the default Master Sheet API endpoint (`INST_KfweyxZcv4`) and added automatic silent `localStorage` migration from legacy/tester Web App URLs so existing student and lecturer devices seamlessly connect to the production deployment.
* **Isolated Session Control & 2-Step Inline Confirmation**: Isolated lecturer session controls inside `#teacher-session-control-box` and replaced 1-tap session start with a 2-step inline confirmation bar (`#tea-open-confirm-bar`) featuring separate `"Hủy"` and `"Xác nhận mở lớp [Mã Lớp]"` buttons, alongside live roster filter tabs (`Tất cả / Có mặt / Vắng / Nghi vấn`) and Projector ID Privacy masking.

### Version `v3.2.0` — *High-Concurrency Engine & Anti-Cheat Hardening*
* **High-Concurrency RAM Caching (`CacheService`)**: Added row-aware in-memory caching for class configurations, rosters, and active sessions, cutting `LockService` hold time by ~90% to support 60+ simultaneous check-ins and multiple concurrent classes without bottlenecks.
* **Pre-Lock Rate Limiting & Idempotency**: Filtered duplicate taps and blocked automated API spam loops (`F12` / script flooding) in RAM prior to spreadsheet lock acquisition.
* **Multi-Browser & DevTools Spoofing Detection**:
  * Server-side correlation of hardware fingerprints (`deviceFp`), exact GPS coordinates, and check-in timestamps to automatically flag dual-browser proxy attempts (`Safari + Chrome` on a single device) on the Lecturer dashboard.
  * Client-side detection of `navigator.geolocation` console overrides (`F12_GEO_OVERRIDE`).
* **Spot-Check Revocation Lock**: Prevented students whose attendance was manually revoked (`-`) during a live random spot-check from re-submitting attendance in the same session.
* **Multi-Lecturer & Modular Sync Compatibility**: Auto-revealed lecturer selection when a student links courses across multiple lecturers, and ensured zero-delay compatibility with external `.XLSX` Sync modules.

### Version `v3.1.1` — *Roster Full-Name Parsing & Sync Refinement*
* **Split-Column Full Name Merging**: Automatically detected and merged separate Last/Middle Name and First Name columns when importing `.XLSX` attendance workbooks.
* **Attendance Grid Mapping & Audit Logging**: Refined session-column mapping for two-way Drive synchronization and expanded `Audit_Log` traceability.

### Version `v3.1.0` — *Two-Way Google Drive `.XLSX` / Sheet Sync & Undo Backup*
* **Automated Two-Way Drive Sync & Backup**: Added one-click roster import from `.XLSX` / Google Sheets on Drive and automated attendance export/backup back to official attendance books.
* **Safe Class Deletion with Undo Cache (`_Undo_Backup_Cache`)**: Preserved full JSON snapshots of class configs, rosters, sessions, and logs prior to deletion for instant 1-click restoration.

### Version `v3.0.0` — *1-Tap GPS Attendance Architecture*
* **1-Tap GPS Check-In**: Transitioned daily student check-in from mandatory camera QR scanning to a single-tap GPS verification flow, keeping QR scanning as an optional fallback.
* **Dynamic Sheet Session Auth**: Enabled lecturer sign-in via rotating 6-digit session codes from Google Sheets (with 5-attempt brute-force lockout) alongside Master Key pairing.
* **Zero-Cache Web App**: Removed Service Worker (`sw.js`) caching to ensure mobile browsers (especially iOS Safari) always load the latest release immediately.

### Version `v2.1.0` — *Original Baseline (`ClassCheck QR`)*
* **Core QR & Device-Lock Foundation**: Static/Rotating (15s) QR attendance, accuracy-aware Haversine GPS radius check, `1 Phone = 1 Student ID` SHA-256 browser binding (`Device_Registry`), and automated `Setup_&_Dashboard` initialization.

## PHIÊN BẢN TIẾNG VIỆT

### Version `v3.15.2` — *Sửa Lỗi Deadlock Nút Mở Khóa Thiết Bị `REVOKED` & Lỗi Hiển Thị Chữ Trắng Giao Diện Cấm Thi*
* **Giao diện Cảnh báo & Cấm thi Sinh viên (`css/styles.css`)**:
  * **Sửa lỗi Mất chữ Lịch sử Điểm danh ở `.att-ban-solid`**: Gỡ quy tắc ép `color: #ffffff` lên `.att-history-time` và `.att-history-status` (vốn nằm trên nền thẻ trắng `#ffffff` của `.att-history-row` khiến chữ tàng hình), giữ độ tương phản chuẩn WCAG AA cho từng dòng lịch sử và chỉ giữ chữ trắng cho `.att-history-empty`.
  * **Tăng tương phản Chấm trạng thái & Dòng tóm tắt**: Bổ sung viền trắng `1.5px` cho các chấm trạng thái trên nền đỏ `.att-ban-solid` (đổi `.dot-a` sang đỏ sậm `#7f1d1d` để không chìm vào nền `#dc2626`), đồng bộ màu nền `.att-history-row-summary` theo từng mức `OK` / `.att-warn-light` / `.att-ban-solid`, và chống gãy dòng lẻ `/ 10` trên màn hình hẹp.
* **Sửa lỗi Mở khóa Thiết bị (`code3.15.2.text`)**:
  * **Gỡ Deadlock `REVOKED` Quá Hạn**: Cập nhật `getActiveBoundDeviceSet_` đọc thêm cột `Last_Reset_At` (cột 7 của `Device_Registry`) và trả về `deviceBound = true` cho các dòng `REVOKED` đã quá cửa sổ tự liên kết lại 15 phút (`REVOKED_REBIND_WINDOW_MS_`), đồng thời vẫn giữ `deviceBound = false` cho sinh viên vừa được mở khóa (`<= 15 phút`) hoặc chưa từng gắn thiết bị. Trước đây, khi cửa sổ 15 phút hết hạn, sinh viên bị chặn `ERR_CREDENTIAL_MISMATCH` nhưng nút Mở khóa trên giao diện giảng viên lại bị vô hiệu hóa (`disabled`).
  * **Xóa Cache `DEV_BOUND_SET_V1` Tức Thì Khi Lệch Thiết Bị**: Gọi `invalidateBoundDeviceSetCache_()` trong `planDevicePending_.commit` và `markDeviceSeen_` để cache `DEV_BOUND_SET_V1` làm mới ngay khi sinh viên `REVOKED` quá hạn gặp `DEVICE_MISMATCH`, giúp nút Mở khóa nổi đỏ `.btn-unlock-alert` ngay ở nhịp tải tiếp theo.
  * **Kiểm thử Hồi quy (`test-v3151-audit.js`)**: Bổ sung kịch bản kiểm thử tự động cho toàn bộ luồng `REVOKED` mới (`deviceBound: false`), `REVOKED` quá hạn + xóa cache `DEV_BOUND_SET_V1` khi `STUDENT_CHECKIN` bị lệch thiết bị (`deviceBound: true` + `pendingDevices`), và liên kết ngay thiết bị chờ khi gọi `TEACHER_RESET_DEVICE`.
* **Nâng phiên bản (`index.html`, `sync.txt`, `js/schedule-config.js`, `js/student.js`, `js/teacher.js`, `code3.15.2.text`)**:
  * Đồng bộ phiên bản `3.15.2` (`?v=3.15.2`, `SYSTEM_VERSION = '3.15.2'`, `CLIENT_APP_VERSION = '3.15.2'`) và đổi tên `code3.15.1.text` -> `code3.15.2.text`.

### Version `v3.15.1` — *Khắc Phục Toàn Diện Hậu Kiểm Toán Zero-Trust (C1, H1–H9, Gia Cố Medium & Bộ Harness Kiểm Thử GAS Dùng Chung)*
* **Xử lý Triệt để Giới hạn Chịu tải & Đồng thời (`code3.15.1.text`)**:
  * **`[C1]` Tách Cache Thống kê Lớp dưới ngưỡng 95KB**: Tách mảng `history` khỏi `CLASS_ATT_STATS_V36_<classId>` sang từng khóa `CLASS_ATT_HIST_<classId>_<studentId>` đồng bộ theo phiên bản `CLASS_ATT_VER_<classId>`, kiểm tra dung lượng UTF-8 `<= 95.000` byte trước khi ghi (ghi `Audit_Log` một lần nếu tràn), và bọc riêng `cache.put` trong `updateStudentClassAttendanceStatsCacheInPlace_` để luôn trả kết quả `st` thực tế thay vì rơi về `fallback` `10.0 / OK`.
  * **`[H5]` Xóa Quét Toàn Bảng `Attendance_Log` Trong Lock**: Khởi tạo sẵn `SES_ATT_MAP_V36_<sessionId>` ngay khi mở phiên, ưu tiên đọc cache trong khóa điểm danh và chỉ quét ngược phần đuôi 250 dòng (`scanSessionAttendanceRowsTail_`) khi hụt cache, đồng thời tối ưu `revertProvisionalCheckins_` / `flagDuplicateCoordsRow_`.
  * **`[H6]` Tính `P`/`L` Công bằng theo Giờ Request Tới**: Dùng `Math.min(arrivalMs, Date.now())` ghi nhận ngay đầu `doPost` cho cả xét `P`/`L` lẫn `canUpgradeLate`, giúp sinh viên bấm đúng hạn không bị tính trễ oan khi chờ `LockService`, vẫn giữ nguyên nhánh `DEVICE_REBOUND`.
* **Gia cố Bảo mật, Xác thực & An toàn Dữ liệu (`code3.15.1.text`, `sync.txt`, `js/schedule-config.js`, `js/teacher.js`, `js/student.js`)**:
  * **`[H1]` Xác thực Thiết bị Trước Khi Trả Biên Lai Cache**: Bắt buộc qua `isStudentCredentialVerified_` ở cả `REQ_REC_` và `SES_ATT_` (kể cả `ERR_REVOKED_BY_TEACHER`), chặn thiết bị lạ dò họ tên, trạng thái và điểm chuyên cần của MSSV đã điểm danh.
  * **`[H2]` Bảo vệ Kép Mã GV 6 Số (`TEMP_PC_CODE`) & Trần Chống Vét Cạn**: Giữ khóa 5 lần sai theo từng thiết bị trước khi đối chiếu mã 6 số (`callBackend` tự gắn `credential`/`deviceFp` cho mọi lệnh `TEACHER_*`), cho phép máy giảng viên đã xác thực (`AUTH_PASS_<clientKey>`) và đăng nhập giảng viên hợp lệ vượt ngưỡng 30 lần sai toàn cục nhưng chặn cứng ở trần lũ `>=150` lần đoán xoay danh tính, đồng thời kiểm tra `TEMP_PC_PREV` / mã hết hạn trước khóa để trả `ERR_UNAUTHORIZED` sạch mà không cộng dồn bộ đếm lỗi.
  * **`[H3]` Đồng bộ Thời hạn Phiên GV 2 Giờ & Tự Đăng Xuất Khi Hết Hạn**: Nâng TTL `SESSION` phía client lên 2 giờ (tự xóa kho đối diện khi lưu và cô lập lỗi JSON hỏng ở `localStorage`), tự gọi `logoutTeacher()` kèm thông báo `tea_login_expired` và hiển thị rõ `ERR_AUTH_LOCKED` thay vì đứng im giao diện.
  * **`[H4]` Khóa Ghi Đè `apiUrl` Qua Link `?onboard=` & `?pair=`**: Giữ nguyên `cc_student_profiles` khi máy đã liên kết sinh viên, và bắt buộc hộp thoại xác nhận rõ ràng nếu thiết bị mới (`?onboard=`) hoặc trình duyệt giảng viên (`?pair=`) mở link trỏ tới máy chủ khác mặc định.
  * **`[H7]` Sao Lưu Trước & Ghi Đè Không Phá Hủy Khi Xóa Lớp**: Ghi đầy đủ `_Undo_Backup_Cache` trước mọi lệnh xóa tab hoặc ghi lại bảng trong `deleteSelectedClasses`, đồng thời sửa `rewriteSheetRows_` ghi `setValues` trước rồi mới dọn phần đuôi thừa để lỗi giữa chừng không làm mất log gốc.
  * **`[H8]` & `[H9]` Chuẩn Hóa Đọc Ngày `Date` & Gỡ Cờ Nhầm GPS iPhone**: Ưu tiên đối tượng `Date` gốc trước chuỗi hiển thị `m/d/yyyy` (`en-US`) trong `parseDateCell_`, bỏ cờ báo nhầm `ROUND_ACCURACY` khi tọa độ trên iPhone có dịch chuyển (vẫn bắt `FROZEN_GPS`), và đối chiếu `STALE_GPS_TIMESTAMP` đồng thời theo giờ máy và độ lệch giờ server (`ccsServerClockOffsetMs`) để không gắn cờ nhầm trên điện thoại lệch đồng hồ.
* **Gia cố Medium Toàn hệ thống, Tiếp cận (a11y), Tài liệu & Bộ Harness Mới (`code3.15.1.text`, `sync.txt`, `js/*.js`, `index.html`, `css/styles.css`, `RULES.md`, `scripts/harness/`)**:
  * Đưa `evaluateRound2Pin10s_` vào khóa ngắn kèm trần sai theo `credHash` (`PIN_CGUARD_` chống khóa chéo MSSV chưa đăng ký), cắt `Pin_Check_Log` 8 ký tự sau bước xác thực máy, chặn spam trùng `requestId` đang xử lý ở `RL_CHK_`, chặn mở trùng phiên P1 cùng ngày (`ERR_SESSION_TODAY_EXISTS`, miễn trừ dòng `_HIST`), gom xóa dòng liên tiếp `deleteRows`, gắn cờ `REBUILD_DIRTY_<classId>` (chờ khóa 300ms + nghỉ `REBUILD_BACKOFF_` 60s nếu lỗi), đóng dấu `SES_ATT_MUT_` / `CLASS_ATT_MUT_` chống race đọc ngoài khóa, nối dây `bumpSyncWebMutation_()` (`QR_SYNC_WEB_MUTATION_MARKER`) cho mọi thao tác sửa tại chỗ (`L -> P`, điều khiển phiên, chấm tay), tối ưu `handleCheckReceipt` (tách `RL_CREC_` theo `credential`), whitelist `qrMode`/`subAction` và trả mã riêng `ERR_RULES_STORAGE` khi `CLASS_RULES_V1` vượt 9KB.
  * Thu hẹp phạm vi giữ khóa Báo cáo tuần (`REPORT_LAST_EMPTY_KEY` khi `NO_SESSIONS`), tách khóa theo từng ngày ở `importPastDaysFromSheet_` (xóa `ROSTER_SYNC_META` nếu bận khóa giữa chừng để tự chạy tiếp kỳ sau), kiểm tra khớp danh sách SV cả khi chỉ có 1 file ứng viên và trừ điểm `"Bản sao"`/`"Copy of"`, đối chiếu MSSV khi Undo + báo `oversized`, khôi phục kiểu `Date` + xóa cache map của mọi lớp dịch dòng khi xóa/khôi phục lớp, tránh đọc lại file `.XLSX` không đổi khi thiếu cột hôm nay, giữ nguyên ký hiệu `CUSTOM` thô khi so khớp, và dùng `inspectDriveFileById_` trong bước kiểm tra nhanh không đổi của trigger đồng bộ.
  * Hạ cờ `isSubmitting` ngay trước `renderTodayStudentReceipt` để nút chuyển sang `btn-checkin-done-P`/`L` tức thì, dò `CHECK_RECEIPT` kèm `credential` + `sessionId` khi `ERR_TIMEOUT`, giữ mở khung nhập PIN 10s + tọa độ GPS đã khóa khi `BUSY`/`TIMEOUT`, hiển thị thang điểm động `/ ${baseVal}`, dọn sạch biên lai local của phiên đã hủy ở cả Phiên 1/Phiên 2, thêm chống chồng lấp + giãn nhịp `PING` khi lỗi, chặn phản hồi trễ khác lớp và khóa `targetClassId` lúc mở xác nhận ở `teacher.js`, hiện lỗi ngay trong `#app-modal-inline-status` khi hộp thoại đang mở, giữ nguyên SV trong Gọi ngẫu nhiên nếu hủy điểm danh thất bại, báo lỗi sao chép qua khóa `tea_copy_err`, chặn tự ghim tâm lần đầu khi `accuracy > 100m` & ưu tiên `!3d!4d` trên link Google Maps, nâng thời lượng Phiên 2 tối đa lên 30 phút, chặn ghi đè `cc_device_cred` khi IndexedDB timeout 1500ms + `db.close()`, thêm `compareSemver_` + dự phòng `window.name` cho tự động reload, nâng cấp nút Mở khóa 3 trạng thái (`deviceBound` cache qua `DEV_BOUND_SET_V1`, xám `disabled` `.btn-unlock-disabled` khi SV chưa gắn máy/đã mở khóa, bấm được khi đã gắn máy, nổi bật `.btn-unlock-alert` khi có yêu cầu đổi máy), bổ sung `aria-expanded` + giữ focus bàn phím & độ tương phản `#15803d`, mở rộng từ điển đối xứng lên **457 khóa `I18N`**, ghi rõ giới hạn thiết kế `H10`/`H11` trong `RULES.md`, dọn sạch mã chết (`TEACHER_ROTATE_STATIC_QR`, nhánh hủy phiên cũ), và bổ sung `scripts/harness/` + `test-v3151-audit.js` (tổng cộng 23 bộ kiểm thử tự động).
* **Nâng phiên bản (`index.html`, `sync.txt`, `js/schedule-config.js`, `js/student.js`, `js/teacher.js`, `code3.15.1.text`)**:
  * Đồng bộ phiên bản `3.15.1` (`?v=3.15.1`, `SYSTEM_VERSION = '3.15.1'`, `CLIENT_APP_VERSION = '3.15.1'`) và đổi tên `code3.15.0.text` -> `code3.15.1.text`.

### Version `v3.15.0` — *Tổng Hợp Đại Tu 5 Pha, Digital Twin 10.800 Lượt, Red-Team 0-FP & Đồng Bộ Toàn Bộ Tài Liệu*
* **Hợp nhất kết quả đại tu 5 Pha (`v3.14.1` -> `v3.15.0`)**:
  * Hợp nhất trọn vẹn các nâng cấp Pha 1–4: đồng bộ đa lớp động qua `PING` & phân giải `MULTIPLE_OPEN` (`v3.14.1`), 55 bản vá đồng thời/múi giờ/MSSV số 0 đầu/Formula Injection trên Backend & Sync (`v3.14.2`), lưu bền O(1) `VERIFIED_PLACES_V1_`, quét ngược O(tail) `Sessions_Log`, gộp 5 cụm trùng lặp `Code.gs`/`Sync.gs` & dọn mã chết (`v3.14.3`), cùng tinh gọn Frontend, 433 key I18N `t()` đối xứng, lịch động `cc_cached_schedules`, reload êm `CLIENT_APP_VERSION`, focus-trap/`Esc` modal & kiểm định Chrome CDP 5 kích thước (`v3.14.4`).
* **Mô phỏng Học kỳ Digital Twin 30 buổi (`test-p5-digital-twin.js`, `DT-01..DT-09`)**:
  * Mô phỏng **6 lớp × 60 sinh viên × 30 buổi = 10.800 lượt điểm danh** (12.264 dòng `Attendance_Log`, 987 lượt `handleStudentCheckIn`, MSSV số 0 đầu học nhiều lớp, huỷ buổi học bù, xoá/khôi phục lớp kèm `QR_SES_RESTORE_TAIL_PAD` TTL 48h, đồng bộ hai chiều/`_Sync_Base`/Undo, `Start New Semester` sao lưu Drive & dọn sạch dữ liệu kỳ cũ, cùng benchmark quy mô 10.800 dòng).
* **Kiểm thử Red-Team Chống Gian Lận & 0 Báo Động Giả (`test-p5-redteam.js`, `RT-01..RT-10`, `FP-01..FP-09`)**:
  * Xác minh 10 nhóm tấn công (rò rỉ `PING`, brute-force khoá GV, `PIN_10S` hết hạn/khoá/tiếp sức, giả GPS/DevTools, thông đồng trùng toạ độ/vân tay, cướp tâm cụm ngoại lai, vượt rào `OLD_DEVICE_USED`, flood rate-limit, phát lại `requestId` khác SV, Formula Injection) cùng 9 kịch bản sinh viên thật đạt **0 false-positive**.
* **Gia cố Kiểm định Pha 5 (`js/attendance-rules.js`, `code3.15.0.text`)**:
  * Đồng bộ `evaluateAttendanceRules` (`js/attendance-rules.js`) khớp 100% với `evaluateAttendanceRules_` (`code3.15.0.text`) qua `toFiniteNonNeg` và làm tròn `Math.round(... * 100) / 100` cho `warnAbsThreshold` / `warnScoreThreshold`, loại bỏ sai số biên IEEE-754.
  * Bổ sung `sanitizeSheetCell_(studentId)` cho cột 1 bảng `Device_Registry` trong `handleStudentOnboard` và nhánh tự gắn thiết bị của `verifyStudentCredential` (`code3.15.0.text`), chặn Formula Injection mà không ảnh hưởng tra cứu `normalizeId`.
  * Khóa nhánh `Smart fallback` trong `handleStudentCheckIn` (`code3.15.0.text`, `js/student.js`) theo cờ `manualClassSelected`: khi sinh viên chủ động chọn tay một lớp đang đóng trong dropdown, hệ thống trả đúng `ERR_SESSION_CLOSED` (kèm gợi ý `openClassId` khi đã xác thực máy để hiển thị cảnh báo chọn nhầm lớp `stu_wrong_class_hint`) thay vì tự bẻ lái sang lớp khác đang mở, đồng thời vẫn giữ nguyên tự chuyển lớp khi bấm nhanh lúc chưa chọn tay; khóa thêm định dạng chữ `@` cho cột `D` (`Target`) của `Audit_Log` để giữ nguyên số `0` đầu MSSV.
  * Cố định trạng thái **Chia nhóm** và **Gọi ngẫu nhiên** khi đóng/mở lại hộp thoại hoặc tải lại tab (`js/teacher.js`, `js/schedule-config.js`): mở lại hộp thoại giữ nguyên danh sách nhóm đang chia (`Chia nhóm` / `Chia lại`) và sinh viên đang được gọi (không tự nhảy sang lượt kế tiếp), bố cục lại thanh điều hướng `[Đóng] [Reset] [Gọi tiếp]` cân đối và tách riêng nút phụ `Hủy & Khóa (-)` trong hộp **Gọi ngẫu nhiên** (`cc_tea_spot_<classId>`, `cc_tea_grp_<classId>`).
  * Tinh chỉnh toàn diện Giao diện & Khả năng tiếp cận theo chuẩn Web hiện đại (`index.html`, `css/styles.css`, `js/schedule-config.js`, `js/student.js`, `js/teacher.js`): giữ nguyên khoảng trắng biên và xuống dòng cho toàn bộ 10 khóa `I18N` tiền tố/hậu tố trong `t()` (sửa dứt điểm lỗi dính chữ `Attendance policy:Custom` kèm huy hiệu tên quy chế tách phải), dọn sạch toàn bộ `style="..."` inline trên HTML/JS, tách riêng thanh tác vụ lớp học ở Bảng 2 Giảng viên (`flex-wrap: balance`), mở lại lưới 2 cột cho cấu hình Quy chế chuyên cần (`>=640px`), bổ sung khóa nền `inert` + `overscroll-behavior: contain` + `scrollbar-gutter: stable` chống trôi trang dưới Modal, đệm `safe-area` (`viewport-fit=cover`) + `scroll-padding`, vùng chạm `44px` cho màn hình cảm ứng (`@media (pointer: coarse)`), đồng bộ `accent-color`, thẻ ngữ nghĩa `<nav>`/`<h2>` + `aria-hidden` cho icon SVG, và hiệu ứng `@starting-style` tôn trọng `prefers-reduced-motion`.
* **Đồng bộ Tài liệu & Báo cáo Định lượng (`RULES.md`, `CLAUDE.md`, `BEFORE_AFTER_REPORT.md`, `TEAMWORK_RUN_NOTES.md`)**:
  * Đối chiếu lại toàn bộ các mục `§0–§8` (bao gồm `§1.1`, `§3`, `§6`, `§7`) của `RULES.md` khớp 100% với `code3.15.0.text`, `sync.txt`, `js/*.js`, `index.html`, `css/styles.css` và `presets.json`.
  * Cập nhật `CLAUDE.md` (22 bộ test, `js/attendance-rules.js`, `presets.json`, `BEFORE_AFTER_REPORT.md`, `TEAMWORK_RUN_NOTES.md`), xuất báo cáo định lượng Trước (`4e1a22e`, `v3.14.0`) / Sau (`v3.15.0`) về số dòng, KB, benchmark 10.800 dòng và danh mục lỗi kèm số dòng trong `BEFORE_AFTER_REPORT.md` cùng nhật ký chạy `TEAMWORK_RUN_NOTES.md`.
* **Nâng phiên bản (`index.html`, `sync.txt`, `js/schedule-config.js`, `js/student.js`, `js/teacher.js`, `code3.15.0.text`)**:
  * Đồng bộ phiên bản `3.15.0` (`?v=3.15.0`, `SYSTEM_VERSION = '3.15.0'`, `CLIENT_APP_VERSION = '3.15.0'`) và đổi tên `code3.14.4.text` -> `code3.15.0.text`.

### Version `v3.14.4` — *Tinh Gọn Frontend Pha 4, Chuẩn Hóa I18N `t()` Song Ngữ, Cache Lịch Động & Gia Cố Modal/Timer*
* **Dọn mã chết đã kiểm chứng (`css/styles.css`, `index.html`, `js/schedule-config.js`, `js/student.js`)**:
  * Gỡ 24 khối selector CSS chết + `@keyframes ccsCheckDraw` (giữ nguyên toàn bộ class động `.st-*`, `.alert-err`, `.chip-dot`, `.dot-*` và CSS split-view/spotlight), gỡ khối DOM chết `#student-shield-box`, `#student-today-receipt` (kèm tham chiếu trong `js/student.js`), 6 `<symbol>` SVG không dùng và 17 key `I18N` chết (giữ nguyên 14 key động từ backend gồm `ALREADY_RECORDED`).
* **Chuẩn hóa song ngữ `t(key, params)` (`index.html`, `js/schedule-config.js`, `js/student.js`, `js/teacher.js`)**:
  * Bổ sung hàm `t(key, params)` thay thế tham số `{param}` và lọc emoji, mở rộng `applyLanguage()` dịch `[data-i18n-aria]` và `document.title`, bổ sung thuộc tính `data-i18n*` còn thiếu trong `index.html`, và gom toàn bộ nhánh UI `currentLang === 'en'` / `isEn` rải rác về từ điển `I18N` đối xứng 100% Việt-Anh.
* **Cache lịch động `cc_cached_schedules` & làm sạch `CLASS_SCHEDULE = []` (`js/schedule-config.js`)**:
  * Xóa lịch lớp cá nhân cài cứng (`CLASS_SCHEDULE = []`) và lưu tự động lịch máy chủ (`calendarEvents` + `classSchedules`) vào `localStorage` (`cc_cached_schedules`) qua `loadCachedSchedules_()`, `saveCachedSchedules_()` và `getEffectiveScheduleEntries_()`.
* **Tự reload êm khi lệch phiên bản (`js/schedule-config.js`)**:
  * Bổ sung `CLIENT_APP_VERSION = '3.14.4'` và `maybeScheduleSilentVersionReload_(serverVersion)` trong `callBackend` với chốt chống lặp `sessionStorage` (`cc_ver_reloaded_<ver>`) và hoãn (`_pendingReloadVersion`) khi đang nộp điểm danh, kiểm tra GPS, thao tác giảng viên, nhập `#stu-p2-pin-box` hoặc đang mở modal.
* **Khóa focus Modal, ưu tiên `Esc`, dọn rò rỉ Timer/Listener & vá biên SV (`js/schedule-config.js`, `js/student.js`, `js/teacher.js`)**:
  * Bổ sung vòng lặp `Tab`/`Shift+Tab` focus trap, thứ tự `Esc` theo tầng (`#confirm-modal` > `#center-modal` > `#app-modal`), focus & khôi phục focus + khóa `busy` cho `#center-modal`, thêm `stopStudentLiveSessionPolling()` khi đổi chế độ `switchMode`, ẩn `undo-toast` khi đổi chế độ, quản lý timeout làm mới hết giờ trong `stopAllTeacherTimers()`, đặt `null` biến interval sau khi xóa, chuyển `visibilitychange` trong `teacher.js` từ `window` sang `document`, và sửa `ensureClassInStudentProfile_` không ghi đè `entry.activeSessionId` khi `sessionMeta.activeSessionId` rỗng.
* **Nâng phiên bản (`index.html`, `sync.txt`, `js/schedule-config.js`, `js/student.js`, `js/teacher.js`, `code3.14.4.text`)**:
  * Đồng bộ phiên bản `3.14.4` (`?v=3.14.4`) và đổi tên `code3.14.3.text` -> `code3.14.4.text`.

### Version `v3.14.3` — *Tối Ưu O(1) Cuối Kỳ Pha 3, Hợp Nhất Trùng Lặp Backend & Dọn Mã Chết Đã Kiểm Chứng*
* **Lưu bền Verified Places O(1) (`code3.14.3.text`, `sync.txt`)**:
  * Lưu `VERIFIED_PLACES_V1_<classId>` theo từng lớp vào `PropertiesService.getScriptProperties()` (bọc an toàn `getScriptPropSafe_` / `setScriptPropSafe_` / `delScriptPropSafe_`, không dùng `getKeys()`), giúp `getVerifiedPlaces_(ss, classId)` phục vụ O(1) qua `CacheService` -> `ScriptProperties` (0 lượt đọc Sheet sau khi cache 10 phút hết hạn) kèm backfill lười 1 lần, vẫn giữ tính lại khi `bypassCache === true`.
  * Bổ sung cập nhật tăng dần `SES_VP_TRK_<sessionId>` trong `handleStudentCheckIn` khi phiên `LOCKED` đạt `>= 3` sinh viên `STUDENT_APP` `P`/`L` khác nhau (có hoàn tác khi bị gắn cờ `dupWith`), và xóa `VERIFIED_PLACES_V1_<classId>` trong `CANCEL_MISTAKEN_SESSION`, `startNewSemesterWizard` và `invalidateCachesAfterClassMutation_` (`sync.txt`).
* **Quét ngược `Sessions_Log` O(tail) (`code3.14.3.text`, `sync.txt`)**:
  * Viết lại `getTodayClassSessionsBundle_` quét ngược từ cuối `Sessions_Log` theo từng khối `100` dòng (`cutoffMs = dayStartMs - 24h`), dừng ngay khi đủ `p1Session && p2Session` hoặc `consecutiveOldLiveRows >= 25 + QR_SES_RESTORE_TAIL_PAD` (bỏ qua dòng `/_HIST$/i` & `openedAtMs <= 0` để giữ nguyên `C1-07`, phiên qua đêm `C2-04` và `restoreDeletedClassBackup_`).
* **Hợp nhất 5 cụm trùng lặp Backend (`code3.14.3.text`, `sync.txt`)**:
  * Hợp nhất `isRound2SessionSync_` -> `isRound2Session_`, `pickStudentIdCellSync_` -> `pickStudentIdCell_` (và sửa lỗi biên `''` vs `'0000'`), `normalizeStudentId_` -> `normalizeId`, `classifySheetCellColorLocal_` -> `classifySheetCellColor_`, `parseScheduleInfoSync_` -> `parseClassScheduleInfoBackend` (đưa bản vá `B19` lọc ngày & `[:.]?` về `Code.gs` và bỏ 2 bộ phân tích trùng trong `sync.txt`), và `safeSheetCell_` -> `sanitizeSheetCell_` (đồng bộ ngoại lệ `'-'` & gộp `[\r\n\t]+`), vẫn tương thích 100% khi chạy `sync.txt` độc lập.
* **Dọn mã chết đã kiểm chứng (`code3.14.3.text`, `sync.txt`)**:
  * Gỡ vòng lặp 30 khóa `CLASSES_MAP_V32_*` trong `buildBaseCacheKeysToClear_`, nhánh chết `REOPEN_5M` (bổ sung `SpreadsheetApp.flush()` trước `invalidateClassCache(classId)` tại `calibrateOnly` và `existingOpen`), nhánh `ROTATING` QR cũ trong `OPEN_ROUND_2` & `verifyClassroomQr`, khối đọc `QR_SHEET_PAST_HISTORY_*` trong `buildGroupedClassDayRecords_`, và 3 bí danh menu chết (`dongBoTatCaLop`, `undoLanVuaDongBo`, `undoLastAttendanceSync`) trong `sync.txt`.
* **Kiểm thử & Nâng phiên bản (`index.html`, `sync.txt`, `js/schedule-config.js`, `js/student.js`, `js/teacher.js`, `code3.14.3.text`)**:
  * Bổ sung `test-p3-scale-dedup.js` vào `run-all-tests.js`; nâng phiên bản lên `3.14.3` (`?v=3.14.3`) và đổi tên `code3.14.2.text` -> `code3.14.3.text`.

### Version `v3.14.2` — *Fuzzing Sâu Pha 2, Gia Cố Đồng Thời/Đồng Bộ & 55 Bản Vá Lỗi & Bảo Mật Backend/Sync*
* **Xử lý đồng thời, Idempotency & Khóa (`code3.14.2.text` — 31 bản vá, `C1-01`..`C5-09`)**:
  * Tách khóa `teacherReqCacheKey_` theo `(action, subAction, target)` bên trong `'TEA_REQ_' + rid`, bổ sung `LockService` + khử trùng `requestId` cho `TEACHER_MANUAL_MARK`, `TEACHER_RESET_DEVICE`, `TEACHER_TOGGLE_REG`, `TEACHER_ROTATE_STATIC_QR`, và thêm khóa nội bộ trong `rebuildSingleClassGrid` vẫn giữ nguyên cơ chế nhả khóa ngoài.
  * Loại bỏ lỗi dòng `HIST` che khuất phiên đang mở trong `getAllLatestSessionsMap`, bật `bypassCache = true` cho `findExistingAttendance` trong khóa điểm danh, cập nhật tại chỗ dòng `canUpgradeLate`, dời `DEV_PEND_` commit vào trong `LockService`, và xóa `DEV_OK_` / `SES_ATT_` / `PIN_GUARD_` / `REQ_REC_` khi `CANCEL_MISTAKEN_SESSION`.
* **Múi giờ, `PIN_10S`, MSSV có số 0 đầu & Chống Formula Injection (`code3.14.2.text`)**:
  * Sửa `formatIso` kèm offset tường minh + khứ hồi múi giờ `wallTimeToMsInZone_` / `parseSheetTimeMs`, ưu tiên `-2..-6` trước `+1` và kiểm tra `checkMs <= 0` trong `evaluateRound2Pin10s_`, hỗ trợ phiên qua nửa đêm ở `getTodayClassSessionsBundle_`, và siết kiểm tra đóng phiên trong `isSessionRowStillOpen_` / `handleTeacherControlSessionLocked_`.
  * Lọc ký tự Unicode ẩn và dấu nháy đơn đầu trong `normalizeId`, giữ số 0 đầu MSSV qua `getDisplayValues()` + `pickStudentIdCell_`, chặn Formula Injection (`sanitizeSheetCell_`) trên mọi bảng ghi `Attendance_Log` / `Pin_Check_Log` / `Device_Registry` / `Audit_Log` / danh sách lớp, chặn ghi đè `SYSTEM_TABS` / `_Sync_Base` / `_Undo_Backup_Cache` ở cả `handleTeacherRebuildReport` (`classId === ''` rebuild-all) lẫn `rebuildSingleClassGrid` (`ERR_INVALID_CLASS`, `C5-09`), áp dụng thứ tự ưu tiên `TEACHER_MANUAL > P > E > L`, kẹp biên Haversine, và từ chối `accuracy: 0`.
* **Đồng bộ 2 chiều, Phân tích Sheet & Bảo mật (`sync.txt` — 24 bản vá, `B1`..`B24`)**:
  * Sửa vòng lặp kẹt `skippedSids` (`B1`), lỗi che mất chỉnh sửa đồng thời trên Sheet (`B2`), cập nhật Master Sheet cho đủ mọi ngày thay đổi ở chế độ fallback (`B3`), cứu ngày `SYNC_SKIP_DAY` qua Nút 2 (`B4`), tránh khóa nhầm `SYNC_PAUSE_STYLE` (`B5`), tạm dừng đúng phần đã hoàn tác & giữ số `0` (`B6`), giới hạn byte UTF-8 ở `persistUndoBatch_` (`B7`), dọn `_Sync_Base` khi xóa lớp (`B8`), đệm số 0 `normSyncDayKey_` (`B9`), và ưu tiên `RED_SKIP` (`B10`).
  * Giữ số 0 đầu MSSV với định dạng `@` + `pickStudentIdCellSync_` (`B11`), hỗ trợ MSSV ngắn/dạng ngày khi có tên sinh viên (`B12`), sửa lệch múi giờ/cross-realm ở `parseDateCell_` (`B13`), kiểm tra ngày hợp lệ/năm nhuận/vắt năm ở `parseDateString_` & `scanSheetDateColumns_` (`B14`), nâng cấp nhận diện cột `MSSV`/tên 2 cột trong `detectSheetLayout_` (`B15`), áp dụng `safeSheetCell_` (`B16`) & định dạng `@` cho khối 35k (`B17`), mã hóa `[` / `]` / `=` chống XSS `[[...]]` (`B18`), siết `getClassEndTimeOnCalendarMs_` (`B19`), chặn mặc định `assertReportAdmin_` (`B20`), sửa cửa sổ 7 ngày qua DST trong `buildWeeklyReportData_` (`B21`), hợp nhất `syncSingleClassRosterFromDrive_` trong một khóa `withMasterWriteLock_` (`B22`), lọc Unicode ẩn & dấu nháy đơn đầu trong `normalizeStudentId_` (`B23`), và trim chuỗi hiển thị trước `/^0\d+$/` trong `pickStudentIdCellSync_` (`B24`).
* **Kiểm thử**: bổ sung `test-p2-fuzz-backend.js` (32 ca `C1-01`..`C5-09`, gồm fuzzer 500–2000 lượt) và `test-p2-fuzz-sync.js` (26 ca `B1`..`B24`, gồm fuzzer hợp nhất 5000 lượt & kiểu ký hiệu 1000 lượt) vào `run-all-tests.js`.
* **Nâng Phiên Bản (`index.html`, `sync.txt`, `js/schedule-config.js`, `js/student.js`, `js/teacher.js`, `code3.14.2.text`)**:
  * Phiên bản đặt thành `3.14.2` (cache buster `?v=3.14.2`). File backend đổi tên từ `code3.14.1.text`.

### Version `v3.14.1` — *Đồng Bộ Đa Lớp Động Cho Sinh Viên, Xử Lý Nhiều Lớp Mở Cùng Lúc & 6 Bản Vá Biên*
* **Tính năng: Đồng bộ danh sách lớp động qua `PING`**: `handlePing` khi đã xác thực (`studentAuth === true`) gom `enrolledClassIds` ngay trong nhánh kiểm tra danh sách lớp sẵn có (0 lượt đọc Sheet thừa), giới hạn `studentStats` theo `enrolledClassIds`, và ẩn hoàn toàn `enrolledClassIds` khi chưa xác thực. Phía frontend, `syncStudentLiveScheduleFromServer()` `await ensureDeviceVaultReady()`, dựng lại `activeProfile.enrolledClasses` (thêm lớp mới, gỡ lớp đã rút, cập nhật metadata/điểm), đồng bộ cả 3 tầng lưu trữ (`localStorage`, Cookie `cc_stu_min_profile`, IndexedDB `CCS_Security_Vault_v1`) và làm mới ô chọn lớp.
* **Tính năng: Phân giải lịch khi nhiều lớp mở cùng lúc**: `resolveActiveClassBySchedule()` trả `OPEN_SESSION` ngay khi có 1 lớp đang mở; khi có `>= 2` lớp mở đồng thời, thu hẹp đối chiếu Google Calendar / Thứ-Tiết Sheet / `CLASS_SCHEDULE` vào nhóm `openClasses` và trả `MULTIPLE_OPEN` (`isOffHours: false`, `matchedClassId` rỗng) thay vì tự chọn nhầm lớp đầu tiên.
* **Sửa lỗi: Chọn lớp dùng chung & ngữ cảnh lớp trong `ERR_PIN_REQUIRED`**: `handleStudentCheckIn()` trả kèm `classId` và `className` trong `ERR_PIN_REQUIRED` sau bước smart-fallback; frontend dùng chung `resolveEffectiveStudentClassId_` cho cả điểm danh GPS 1 chạm và `executeStudentCheckIn()`, đồng thời gọi `ensureClassInStudentProfile_` khi nhận `receipt.classId` (kể cả `CHECK_RECEIPT`) hoặc `ERR_PIN_REQUIRED`.
* **6 bản vá biên**:
  1. Tách khóa `'DEV_OK_' + studentId + '_' + classId` trong `handleStudentCheckIn` và `usedTodayInClass_` để điểm danh trong ngày ở lớp này không gây khóa nhầm `OLD_DEVICE_USED` ở lớp khác.
  2. Bỏ fallback `openSesClass` khi `MULTIPLE_OPEN` trong `js/student.js` và cập nhật `#stu-schedule-hint` thông báo có nhiều lớp đang mở điểm danh thay vì báo nhầm "Ngoài giờ lịch học" (giữ nguyên fallback của `js/teacher.js`).
  3. Bổ sung `lastAutoFocusedOpenSessionId` + `studentHasManuallySelectedClass` để tự nhảy 1 lần khi có phiên đơn mới mở, nhưng vẫn giữ lựa chọn tay của sinh viên qua các nhịp `PING` 5 giây tiếp theo.
  4. `ensureClassInStudentProfile_` và `handleOneTapGpsCheckIn()` nạp đủ `{ sessionOpenNow: true, activeRound, activeSessionId, activeQrMode }` và render `<option>` qua `onStudentInstChange(true)` trước khi gán `selClassEl.value`, tránh `PING` 5 giây đóng mất khung `#stu-p2-pin-box` khi bấm trước `PING` đầu tiên.
  5. Đọc tươi lại `getStudentProfiles()[activeInst]` sau `await callBackend` trong `syncStudentLiveScheduleFromServer()` trước khi merge `enrolledClassIds` và lưu.
  6. Đồng bộ phiên bản `3.14.1` trên `code3.14.1.text`, `sync.txt`, `index.html`, `js/schedule-config.js`, `js/student.js`, `js/teacher.js` và `changelog.md`.
* **Kiểm thử**: bổ sung `test-multi-class-student.js` (7 kịch bản chính + 6 ca biên) vào `run-all-tests.js`.
* **Nâng Phiên Bản (`index.html`, `sync.txt`, `js/schedule-config.js`, `js/student.js`, `js/teacher.js`, `code3.14.1.text`)**:
  * Phiên bản đặt thành `3.14.1` (cache buster `?v=3.14.1`). File backend đổi tên từ `code3.14.0.text`.
  * Thay đổi backend cần deploy Apps Script (`New version`) mới có hiệu lực.

### Version `v3.14.0` — *Mở Khóa Gắn Đúng Máy, Sinh Viên Tự Vào Lại & Bỏ Ô Đếm Đầu Người*
* **Tính năng: Mở khóa gắn đúng máy đang chờ**: khi sinh viên bị báo `[SAI THIẾT BỊ]` lúc điểm danh (đã qua PIN/QR và GPS), máy chủ nhớ máy đó trong 30 phút (chỉ bộ nhớ đệm, không thêm cột Sheet). Nút `Mở khóa` của sinh viên đó chuyển xanh dương (giống nút Đăng nhập); bấm là gắn đúng máy đó, không còn cảnh "máy nào điểm danh trước thì được gắn".
* **Tính năng: Tự điểm danh sau khi mở khóa**: màn hình sinh viên hiện "Chờ giảng viên mở khóa…". PING 5 giây sẵn có phát hiện đã mở khóa và tự gửi 1 lần điểm danh với GPS mới (không thêm request). Sinh viên mất hết dữ liệu trên máy đăng ký lại và vào hàng chờ theo cùng cách khi đang có phiên.
* **Giờ đến công bằng**: nếu giảng viên mở khóa trong 10 phút và sinh viên ở trong 50 m so với lần bị từ chối đầu tiên, giờ đến tính theo lần đầu (nguồn `DEVICE_REBOUND`).
* **Chống gian lận**: không tự gắn khi có 2 máy khác nhau cùng xin một MSSV, khi máy trùng cấu hình với sinh viên vừa điểm danh, khi máy cũ đã điểm danh trong ngày ở lớp đó, hoặc khi nghi giả GPS — khi đó nút mở khóa như cũ và hộp xác nhận báo "Nghi gian lận". Bị từ chối ở màn hình đăng ký thì không bao giờ gắn máy. Mở khóa kiểu cũ (REVOKED) chỉ gắn lại qua điểm danh trong phiên đang mở, trong 15 phút. Loại trình duyệt ghi vào `Audit_Log` (`DEVICE_MISMATCH`) dưới dạng nhãn cố định.
* **Nhắc**: trang mở trong Zalo, Messenger, Facebook hoặc ứng dụng Google sẽ nhắc mở bằng Chrome/Safari.
* **Thay đổi: Bỏ ô đếm đầu người** trên danh sách giảng viên (chế độ GPS dự phòng).
* **Lưu ý**: máy đã được mở khóa từ bản cũ quá 15 phút cần bấm `Mở khóa` thêm một lần.
* **Kiểm thử**: thêm `test-device-pending.js`.
* **Nâng Phiên Bản (`index.html`, `sync.txt`, `js/schedule-config.js`, `js/student.js`, `js/teacher.js`, `RULES.md`, `code3.14.0.text`)**:
  * Phiên bản đặt thành `3.14.0` (cache buster `?v=3.14.0`). File backend đổi tên từ `code3.13.0.text`.
  * Thay đổi backend cần deploy Apps Script (`New version`) mới có hiệu lực.

### Version `v3.13.0` — *Reset Học Kỳ Có Sao Lưu Đầy Đủ, Báo Cáo Chuyên Cần Hằng Tuần Qua Email & Xử Lý Mã Tạm Gọn Hơn*
* **Tính năng: Reset học kỳ an toàn hơn**: `Start New Semester` giờ sao lưu cả Sheet trước, rồi dọn sạch lớp, tab lớp, sinh viên, điểm danh, `_Sync_Base`, lịch và quy chế. Nếu sao lưu lỗi thì không xóa gì. Giữ nguyên cấu hình hệ thống và `Audit_Log` để không phải cài lại.
* **Tính năng: Báo cáo chuyên cần hằng tuần qua email**: mục menu Sync mới `6. Weekly Report`, mặc định tắt. Chỉ chủ Sheet mới đổi được cài đặt (ngày/giờ). Báo cáo gửi về chủ Sheet hoặc email đã chọn. Cảnh báo theo quy chế chuyên cần của từng lớp (cấm thi, nguy cơ cấm thi, cần theo dõi), hiển thị ở thẻ `MỚI`. Nút `Send now` trong hộp thoại gửi báo cáo ngay (không ảnh hưởng lịch hằng tuần). Quyền gửi mail được xin tự động ở lần gửi đầu.
* **Thay đổi: Mã tạm**: đã gỡ khỏi ô `C9`; chỉ xem được từ menu `4`.
* **Thay đổi: Đăng nhập giảng viên**: bỏ ô chọn "Chế độ lưu đăng nhập". Mã 6 số từ menu `4` tự đăng xuất sau 60 phút (máy phòng học); Master Key thì giữ đăng nhập.
* **Dọn dẹp**: bỏ các thuộc tính không dùng `FAILED_AUTH_COUNT` và `AUTH_LOCKOUT_UNTIL` (đã thay bằng khóa theo thiết bị).
* **Nâng Phiên Bản (`index.html`, `sync.txt`, `js/schedule-config.js`, `js/student.js`, `js/teacher.js`, `RULES.md`, `code3.13.0.text`)**:
  * Phiên bản đặt thành `3.13.0` (cache buster `?v=3.13.0`). File backend đổi tên từ `code3.12.0.text`.
  * Thay đổi Backend cần deploy Apps Script (`New version`) mới có hiệu lực.

### Version `v3.12.0` — *Địa Điểm Lớp Tự Học, Chế Độ DUAL Cho Nơi Mới & Đặt Tâm Thủ Công An Toàn Hơn*
* **Tính năng: Địa điểm lớp tự học**: mỗi lớp nhớ tối đa `5` nơi từng có ít nhất `3` sinh viên điểm danh thật (chỉ tính nguồn sinh viên; chấm tay và đồng bộ Sheet không tính). Không thêm chỗ lưu mới.
* **Tính năng: Chế độ DUAL cho nơi mới**: khi GPS giảng viên tốt (sai số ≤ 100 m) nhưng ở xa tâm (nhà, cơ sở mới, GPS sai), phiên chạy chế độ DUAL: nhận sinh viên gần GPS giảng viên hoặc gần tâm/địa điểm đã xác thực. Đủ 3 sinh viên ở phía nào thì khóa phía đó; sinh viên ở phía còn lại bị trả về vắng (không đè điểm chấm tay / Sheet). Ca "cách 20000m" không còn.
* **Tính năng: Tâm lớp lưu lâu dài ổn định**: tâm đã lưu chỉ đổi khi GPS giảng viên tốt ở gần tâm/địa điểm đã xác thực, hoặc sau khi ≥3 sinh viên xác nhận ở nơi mới (Audit `CLASS_CENTER_SET`, nguồn `AUTO_CONFIRMED`). Test GPS ở nhà với 1-2 máy không để lại dấu vết.
* **Sửa lỗi: Tâm sai/cũ tự lành**: GPS giảng viên tốt ở gần một địa điểm xác thực thì tâm tự đổi về đó; chế độ dự phòng dùng cả tâm và các địa điểm xác thực.
* **Tính năng: "Đặt tâm lớp" thủ công**: lớp chưa có tâm thì lưu ngay (thiết lập lần đầu); lớp đã có tâm thì chỉ áp cho phiên đang mở (lưu lâu dài khi đủ 3 sinh viên xác nhận). Nút ẩn vào khối nâng cao khi lớp đã có tâm; ghim cách tâm cũ >850m phải bấm Xác nhận hai lần.
* GPS giảng viên sai số >100m hoặc thiếu sai số không bao giờ ghi vào tâm lớp.
* **Giao diện**: cảnh báo `TEACHER_GPS_FAR` thay bằng thông tin nhẹ `NEW_PLACE_PENDING` / `DUAL_PENDING` kèm (x/3).
* **Kiểm thử**: thêm test `test-gps-places.js`.
* **Ghi chú vận hành**: danh sách địa điểm quét `Sessions_Log` và `Attendance_Log` khi bộ nhớ tạm (10 phút) hết hạn; nên đo thời gian trên dữ liệu lớn.
* **Nâng Phiên Bản (`index.html`, `sync.txt`, `js/schedule-config.js`, `js/student.js`, `js/teacher.js`, `RULES.md`, `code3.12.0.text`)**:
  * Phiên bản đặt thành `3.12.0` (cache buster `?v=3.12.0`). File backend đổi tên từ `code3.11.1.text`.
  * Thay đổi Backend cần deploy Apps Script (`New version`) mới có hiệu lực.

### Version `v3.11.1` — *Sửa Lỗi: Hủy Phiên Không Còn Đặt Lại Tâm Lớp & Hộp Đặt Tâm Mở Đúng Tâm Đã Lưu*
* **Sửa lỗi: Hủy phiên mở nhầm không còn đặt lại tâm lớp**: hủy phiên mở nhầm không còn tự trả tâm lớp về tọa độ của phiên trước, nên tâm giảng viên vừa đặt được giữ nguyên.
* **Sửa lỗi: Hộp đặt tâm mở đúng tâm đã lưu**: server trả thêm `classCenter` trong trạng thái giảng viên; hộp "Đặt tâm lớp" mở ngay tại tâm đã lưu của lớp thay vì luôn mở ở GPS máy.
* **Kiểm thử**: thêm test hồi quy trong `test-gps-anchor.js` và `test-gps-ui.js`.
* **Nâng Phiên Bản (`index.html`, `sync.txt`, `js/schedule-config.js`, `js/student.js`, `js/teacher.js`, `RULES.md`, `code3.11.1.text`)**:
  * Phiên bản đặt thành `3.11.1` (cache buster `?v=3.11.1`). File backend đổi tên từ `code3.11.0.text`.

### Version `v3.11.0` — *Chọn Tâm Lớp Trên Bản Đồ, Khóa Tâm Dự Phòng Theo Cụm & Cờ Chống Giả GPS*
* **Tính năng: Chọn Tâm Phòng Học**: giảng viên đặt tâm phòng học trên bản đồ (Leaflet / OpenStreetMap), bằng GPS, hoặc dán tọa độ / link Google Maps. Lớp chưa có tâm phải đặt tâm trước phiên đầu tiên. Đã bỏ tọa độ IUH cài cứng khi tạo lớp; Script Property tùy chọn `QR_DEFAULT_CAMPUS_LATLNG` đặt giá trị mặc định.
* **Tính năng: Chặn GPS Giảng Viên Sai**: GPS giảng viên cách tâm đã lưu quá `QR_CAMPUS_MAX_M` (mặc định 850 m) không còn ghi đè tâm lớp. Hệ thống tự chuyển sang dự phòng và hiện cảnh báo.
* **Tính năng: Khóa Tâm Dự Phòng Theo Cụm (không có GPS giảng viên)**: tâm được khóa theo cụm ít nhất 3 sinh viên gần nhau, trong `QR_FALLBACK_MAX_M` (mặc định 200 m) quanh tâm lớp. Sinh viên ngoài cụm bị trả về vắng và ghi `ANCHOR_OUTLIER_REVERTED` vào `Audit_Log` (không đè điểm chấm tay hay giá trị trên Sheet). Tâm theo cụm chỉ dùng cho buổi đó.
* **Tính năng: Đếm Đầu Người Trên Bảng Giảng Viên**: khi chạy dự phòng, bảng giảng viên hiển thị số đã điểm danh so với số đếm được, xếp sinh viên đáng ngờ lên đầu.
* **Cờ Chống Giả GPS**: phát hiện GPS đứng yên (`FROZEN_GPS`), sai số tròn lặp (`ROUND_ACCURACY`) và trùng tọa độ 6 số lẻ giữa các sinh viên (`DUPLICATE_COORDS`). Sinh viên bị gắn cờ không được dùng làm mẫu tâm.
* **Múi giờ**: đọc từ Script Property `QR_TIMEZONE` (mặc định múi giờ script, rồi Asia/Ho_Chi_Minh). Chỉ tự lưu múi giờ giảng viên khi hệ thống chưa có phiên nào.
* **Audit / Kiểm thử**: thêm mục `CLASS_CENTER_SET` và `ANCHOR_OUTLIER_REVERTED`. Thêm test `test-gps-anchor.js` và `test-gps-ui.js`.
* **Nâng Phiên Bản (`index.html`, `sync.txt`, `js/schedule-config.js`, `js/student.js`, `js/teacher.js`, `RULES.md`, `code3.11.0.text`)**:
  * Phiên bản đặt thành `3.11.0` (cache buster `?v=3.11.0`). File backend đổi tên từ `code3.10.1.text`.
  * Thay đổi Backend cần deploy Apps Script (`New version`) mới có hiệu lực.

### Version `v3.10.1` — *Cổng Chạy Nhanh Cho Trigger Đồng Bộ Hai Chiều 5 Phút (Giữ Hạn Mức)*
* **Sửa Lỗi / Hiệu Năng: Cổng Chạy Cho Trigger Đồng Bộ**: trigger đồng bộ hai chiều 5 phút nay có cổng chạy nhẹ. Chỉ chạy đầy đủ khi hôm nay có phiên điểm danh (mở đến 3 giờ sau khi phiên đóng), hoặc lớp có lịch hôm nay trong khoảng [giờ bắt đầu − 45 phút, giờ kết thúc + 3 giờ]. Ngoài các khoảng đó, trigger thoát gần như ngay mà không đọc Drive, và chỉ chạy đầy đủ mỗi 30 phút. Nếu không có dữ liệu lịch, trigger chạy trong khung 06:00–23:00.
* **Mục đích**: giữ mức dùng trigger trong hạn mức ~90 phút/ngày của tài khoản Google thường. Chạy tay không bị ảnh hưởng.
* **Nhật ký**: các dòng `SYNC2W_RUN` trong `Audit_Log` nay có thêm `gate=active|idle`.
* **Nâng Phiên Bản (`index.html`, `sync.txt`, `js/schedule-config.js`, `js/student.js`, `js/teacher.js`, `RULES.md`, `code3.10.1.text`)**:
  * Phiên bản đặt thành `3.10.1` (cache buster `?v=3.10.1`). File backend đổi tên từ `code3.10.0.text`.
  * Thay đổi Backend cần deploy Apps Script (`New version`) mới có hiệu lực.


### Version `v3.10.0` — *Đồng Bộ Hai Chiều Trong Khoảng 5 Phút, Đẩy Từng Ô Từ Web Sang Sheet, Sửa Điểm Danh Tay & Nhật Ký Khi Liên Kết MSSV Bị Từ Chối*
* **Đồng Bộ Hai Chiều (Sheet / XLSX sang Web)**: chỉnh sửa trong Google Sheet hoặc `.XLSX` của giảng viên được đưa lên web và cho sinh viên thấy trong khoảng 5 phút.
* **Đồng Bộ Hai Chiều (Web sang Sheet)**: chỉnh sửa trên web chỉ đẩy sang Sheet những ô đã đổi. Không ghi đè cả cột.
* **Quy Tắc Xung Đột**: khi cả hai bên cùng đổi một ô, Sheet thắng.
* **Ô Trống = Có Mặt**: ô trống được tính là có mặt, nhưng chỉ với buổi đã có phiên và đã có dữ liệu nền.
* **Trigger Đồng Bộ**: trigger chạy mỗi 5 phút thay vì 15 phút. Bỏ khung nghỉ 23h-6h.
* **Lưu Dữ Liệu Nền**: dữ liệu nền được lưu ở tab ẩn `_Sync_Base`.
* **Undo Sync**: tạm dừng đồng bộ ngày đó cho tới khi bấm Sync thủ công.
* **Sửa Lỗi: Chấm Tay Có Mặt (P) Buổi Cũ**: với buổi cũ có cả Phiên 1 và Phiên 2, việc chấm tay Có mặt trước đây chỉ ghi một phiên và để Đi trễ (L). Nay ghi cả hai phiên.
* **Sửa Lỗi: Kiểm Tra Điểm Danh Tay**: điểm danh tay chỉ nhận `P / L / E / -`, chặn chuỗi công thức đi vào `Attendance_Log`.
* **Sửa Lỗi: Ghi Dữ Liệu Lúc Đồng Bộ**: điểm danh của sinh viên xen giữa lúc đồng bộ không còn bị ghi đè bằng giá trị Sheet cũ. Ô giảng viên vừa sửa giữa lúc đồng bộ không bị ghi đè. Giới hạn 6 phút của Apps Script được kiểm trong lúc ghi.
* **Bổ Sung: Nhật Ký Kiểm Tra**: ghi `ONBOARD_REJECTED` (mã lỗi + MSSV, không ghi mã thiết bị) vào `Audit_Log` khi liên kết MSSV bị từ chối.
* **Lưu Ý Khi Deploy**: sau khi deploy, mở Sheet một lần để trigger 15 phút được thay bằng trigger 5 phút. Xóa các Script Property `QR_SHEET_PAST_HISTORY_*` cũ nếu còn.
* **Nâng Phiên Bản (`index.html`, `sync.txt`, `js/schedule-config.js`, `js/student.js`, `js/teacher.js`, `RULES.md`, `code3.10.0.text`)**:
  * Phiên bản đặt thành `3.10.0` (cache buster `?v=3.10.0`). File backend đổi tên từ `code3.9.2.text`.
  * Thay đổi Backend và Sync cần deploy Apps Script (`New version`) mới có hiệu lực.

### Version `v3.9.2` — *Kiểm Tra Chặt Quy Chế Chuyên Cần, Sửa Sync Nhận Màu Có Mặt & Chốt An Toàn Khi Ghi Đè XLSX*
* **Kiểm Tra Quy Chế Trước Khi Lưu**: giá trị để trống, ngoài khoảng cho phép hoặc không phải số giờ bị từ chối, không còn bị ép về giá trị gần nhất. Trước đây ngưỡng `-1` thành `0` (vắng 1 buổi là bị cấm thi) và tổng số buổi để trống thành `1`. Ô sai được đánh dấu trên form (`min`/`max`/`required`) và báo rõ tên ô; không lưu gì. Backend trả `ERR_INVALID_RULES` (kèm `field`) với cùng các kiểm tra.
* **Sync Nhận Màu Có Mặt**: khi dùng ký hiệu `CUSTOM`, ô có nền màu `Có mặt` đã cấu hình được đọc là `P`, nên cột mà cả lớp có mặt vẫn được tính là một buổi học.
* **Chốt An Toàn Khi Ghi Đè XLSX**: nếu Sync không đọc được thời gian sửa file `.XLSX` đích thì dừng và không ghi đè. Trước đây vẫn ghi.
* **Test Mới**: kiểm tra quy chế (frontend và backend khớp nhau), phân loại `presentBg` và chốt ghi đè XLSX, trong `test-attendance-rules.js` và `test-sync-marks.js`.
* **RULES.md §3.4**: thêm 1 dòng; mọi giá trị quy chế phải hợp lệ khi lưu, nếu không việc lưu bị từ chối.
* **Nâng Phiên Bản (`index.html`, `sync.txt`, `js/schedule-config.js`, `js/student.js`, `js/teacher.js`, `css/styles.css`, `RULES.md`, `code3.9.2.text`)**:
  * Đặt phiên bản `3.9.2` (cache `?v=3.9.2`). Tên file backend đổi từ `code3.9.1.text`.
  * Thay đổi backend và Sync cần deploy Apps Script (`New version`) để có hiệu lực.

### Version `v3.9.1` — *Sync Đọc Lại Ký Hiệu Điểm Danh Tùy Chỉnh, Tinh Chỉnh Bảng Quy Chế*
* **Sync Đọc Lại Ký Hiệu Tùy Chỉnh**: `Sync.gs` đọc ô điểm danh theo ký hiệu và màu đã đặt trong `Attendance Mark Settings` (chế độ `CUSTOM`) trước tiên. Trước đây ký hiệu tự đặt như `KP` cho vắng bị hiểu thành có mặt, và màu khác vàng/cam không được nhận ra. Cách nhận diện cũ (vàng/cam và `X/A/P/L/E` mặc định) vẫn giữ làm dự phòng.
* **Test Mới**: `test-sync-marks.js` (18 ca, gồm nhận diện Thứ/Tiết từ chữ tự do), thêm vào `run-all-tests.js`.
* **Bảng Quy Chế Chuyên Cần**: lớp chưa cấu hình mở ra với `Tùy chỉnh` và số mặc định điền sẵn; bỏ chữ lặp; form gọn; thông báo sau khi lưu nói bao nhiêu sinh viên đổi trạng thái; sinh viên không còn chuyển sang luật mặc định ngay sau khi điểm danh.
* **Nâng Phiên Bản (`index.html`, `sync.txt`, `js/schedule-config.js`, `js/student.js`, `js/teacher.js`, `css/styles.css`, `RULES.md`, `code3.9.1.text`)**:
  * Đặt phiên bản `3.9.1` (cache `?v=3.9.1`). Tên file backend đổi từ `code3.9.0.text`.
  * Thay đổi backend và Sync cần deploy Apps Script (`New version`) để có hiệu lực.

### Version `v3.9.0` — *Quy Chế Chuyên Cần Theo Từng Lớp (Preset, Chỉnh Chi Tiết, Xem Trước & Xuất/Nhập JSON), Tìm Kiếm Không Dấu, Quy Tắc MSSV & Gia Cố Đồng Bộ*
* **Quy Chế Chuyên Cần Theo Lớp (`CLASS_RULES_V1`)**: mỗi lớp có quy chế điểm và cấm thi riêng. Lớp chưa lưu quy chế vẫn dùng công thức IUH trong `RULES.md` mục 3.1-3.3, nên không đổi gì với các lớp đó.
  * **Dropdown preset**: `IUH` (mặc định) và `Chỉ điểm danh, không cấm thi` (`banMode: OFF`). Preset cộng đồng đọc từ `presets.json` trong repo.
  * **Chỉnh chi tiết**: điểm gốc, mức trừ A / L / E, hệ số quy đổi E sang vắng, kiểu cấm thi (`BOTH` / `ABSENCES` / `SCORE` / `OFF`), ngưỡng vắng theo buổi hoặc %, tổng số buổi, ngưỡng điểm và biên cảnh báo.
  * **Xem trước trước khi lưu**: cho biết bao nhiêu sinh viên đổi trạng thái (OK / CẢNH BÁO / CẤM THI).
  * **Xuất / nhập JSON** (`ccsRules: 1`) để chia sẻ quy chế với giảng viên khác.
  * Chấm tay cấm thi của giảng viên luôn có hiệu lực, kể cả khi kiểu là `OFF`.
* **Tìm Kiếm Không Dấu**: gõ `ba` ra `Bảo` ở danh sách sinh viên và ô tìm kiếm lịch sử.
* **Phiên 2 Mặc Định**: phiên 2 đột xuất mặc định `5` phút.
* **Thông Báo Ẩn Danh**: hướng dẫn rõ hơn là mở lại link bằng Safari hoặc Chrome thường. Việc chặn vẫn giữ nguyên.
* **Chuẩn Hóa MSSV Backend**: `normalizeId` trong `code3.9.0.text` bỏ hậu tố `.0` giống `sync.txt`.
* **Quy Tắc MSSV (`STUDENT_ID_RULE_V1`)**: đồng bộ roster đọc quy tắc MSSV từ Script Property này, mặc định `{"minLen":3,"maxLen":20,"minDigits":2}`. Đặt `minDigits` = `0` cho MSSV chỉ có chữ.
* **An Toàn Đồng Bộ (M11)**: đồng bộ không còn ghi đè file `.XLSX` nếu giảng viên vừa sửa file đó trong lúc đang chuyển đổi.
* **Sinh Viên PING (M15)**: khi chưa có phiên mở, sinh viên gửi `PING` mỗi `10` giây thay vì `5` giây.
* **Dọn Dẹp**: xóa mã không còn dùng.
* **Script Deploy**: `deploy-appscript.js` chạy toàn bộ test trước khi stage. Dùng `--skip-tests` để bỏ qua.
* **Nâng Phiên Bản (`index.html`, `sync.txt`, `js/attendance-rules.js`, `js/schedule-config.js`, `js/student.js`, `js/teacher.js`, `css/styles.css`, `RULES.md`, `code3.9.0.text`)**:
  * Đặt phiên bản `3.9.0` (cache `?v=3.9.0`). Tên file backend đổi từ `code3.8.1.text`.
  * Thay đổi backend cần deploy Apps Script (`New version`).
### Version `v3.8.1` — *Bản Vá Thanh Di Động, Vùng Chạm, Thông Báo & Phản Hồi Chia Nhóm (Frontend)*
* **Chỉ Frontend**: logic backend không đổi. Chỉ hằng số `SYSTEM_VERSION` và tên file đổi thành `code3.8.1.text`. **Không cần deploy Apps Script.**
* **Thanh Xanh Di Động (`<= 480px`)**: thanh cao `47px` (trước là `75px`) và không còn ghim ở đầu trang.
* **Vùng Chạm Theo Thiết Bị**: trên PC (chuột, `hover` + `pointer: fine`) nút P/L/E/- cao `30px` và nút thanh xanh `32px`; điện thoại cảm ứng giữ `40px`.
* **Nút Chấm Khi Chưa Mở Phiên**: khi chưa có phiên mở, nút P/L/E/- mờ đi. Bấm vẫn báo chưa mở phiên.
* **Tự Tắt Thông Báo**: thông báo thành công tự tắt sau `6` giây; thông báo lỗi/cảnh báo giữ nguyên cho đến khi đóng.
* **Chia Nhóm**:
  * Nếu gửi nhóm về điện thoại thất bại, hiện lỗi đỏ thay vì im lặng.
  * Khi chưa ai điểm danh, hiện dòng ghi chú "đang chia theo danh sách lớp" có nền vàng nổi bật.
* **Hoàn Tác Chấm Tay**: thanh Hoàn tác hiện ngay khi bấm chấm tay (không chờ server) và ẩn nếu server từ chối.
* **Kiểm Thử**: thêm test mô phỏng lớp 10 sinh viên (`test-sim-class.js`).
* **Nâng Phiên Bản (`index.html`, `sync.txt`, `js/schedule-config.js`, `js/student.js`, `js/teacher.js`, `RULES.md`, `code3.8.1.text`)**:
  * Đặt phiên bản `3.8.1` (cache `?v=3.8.1`).
### Version `v3.8.0` — *Bản Phát Hành Trợ Năng, Bố Cục Di Động & Hoàn Tác (Frontend)*
* **Chỉ Frontend**: logic backend không đổi. Chỉ hằng số `SYSTEM_VERSION` và tên file đổi thành `code3.8.0.text`. Không cần deploy lại Apps Script.
* **Hoàn Tác Chấm Tay**: sau khi giảng viên chấm tay `P / L / E / -`, hiện thanh "Hoàn tác" trong 5 giây (không có hộp xác nhận).
* **Trợ Năng**:
  * Cho phép thu phóng (đã bỏ `user-scalable=no`).
  * `aria-live` cho hộp trạng thái và thông báo nội tuyến; `aria-label` cho ô tìm kiếm và các select.
  * Modal có `role="dialog"`, đưa focus vào trong khi mở và trả focus khi đóng.
  * Viền `:focus-visible` hiển thị rõ.
  * Vùng chạm tối thiểu: nút P/L/E/- `40px`, nút pill và segmented `36px`.
  * Tương phản: `--muted` đặt thành `#546178`; nút Phiên 2 dùng `#0f766e`.
* **Bố Cục Di Động**: ở `<= 480px`, danh sách xếp tên sinh viên phía trên các nút thao tác.
* **Kết Nối & Tải Dữ Liệu**: hiện thanh báo khi mất mạng (offline); màn lịch sử hiển thị trạng thái "Đang tải lịch sử".
* **Thuật Ngữ & Ký Hiệu**: "Lần 2" đổi thành "Phiên 2" xuyên suốt; mũi tên lịch đổi từ `◀ ▶` sang `‹ ›`.
* **Nâng Phiên Bản (`index.html`, `sync.txt`, `js/schedule-config.js`, `js/student.js`, `js/teacher.js`, `RULES.md`, `code3.8.0.text`)**:
  * Đặt phiên bản `3.8.0` (cache `?v=3.8.0`).
### Version `v3.7.11` — *Bản Vá An Toàn Mạng, Thống Kê Sinh Viên Nhất Quán & Tăng Độ Bền*
* **Timeout Mạng & Gửi Lại An Toàn**:
  * Mọi yêu cầu nay có timeout (15–90 giây, tùy hành động).
  * Lệnh của giảng viên (mở phiên, đóng, +2 phút, Lần 2, v.v.) có `requestId`, nên gửi lại sau lỗi mạng không còn bị áp dụng hai lần (+2 phút không còn bị cộng thành +4).
  * Chỉ các hành động an toàn mới được tự gửi lại; đăng nhập không bao giờ tự gửi lại.
* **Thống Kê Sinh Viên Khớp Giảng Viên**:
  * Ngày nào server đã có bản ghi thì lấy theo server; điện thoại chỉ bù những ngày server chưa có.
* **Bảo Mật & Độ Bền**:
  * Tên có dấu nháy đơn không còn làm hỏng nút bấm (escape đối số JS).
  * Tọa độ GPS khóa của Phiên 2 hết hạn sau 60 giây.
  * Chế độ PIN 10 giây chỉ dành cho Phiên 2; server từ chối ở Phiên 1 với `ERR_PIN_ROUND1`.
* **Sửa Giao Diện**:
  * Nút Đồng bộ Sheet không còn hiện "undefined" và báo lỗi khi thất bại.
  * Mã lỗi có tiếng Việt/Anh, kể cả khóa tạm có số phút còn lại.
  * Nội dung modal nhiều dòng giữ đúng xuống dòng.
  * Thoát PIN spotlight sạch khi nhấn Esc thoát toàn màn hình.
  * Bộ đếm dừng khi đăng xuất và khi đổi chế độ.
  * Poll sinh viên không còn ghi lại bộ nhớ hay đóng hộp chọn lớp đang mở mỗi 5 giây.
  * Sửa lệnh gọi chết tới một action dựng lại không tồn tại.
* **Menu Google Sheet**: nhãn menu dùng chữ thường, bỏ emoji.
* **Kiểm Thử (`.agent/skills/appscript-deploy/scripts/test-core.js`)**:
  * `test-core.js` nay có 181 kiểm tra (nhánh EXTEND_2M, khử trùng requestId, retry/timeout của callBackend, thống kê hợp nhất).
* **Nâng Phiên Bản (`index.html`, `sync.txt`, `js/schedule-config.js`, `js/student.js`, `js/teacher.js`, `RULES.md`, `code3.7.11.text`)**:
  * Đặt phiên bản `3.7.11` (cache `?v=3.7.11`).
### Version `v3.7.10` — *Sửa Lỗi: Huỷ Phiên Lần 2 Nhầm Chỉ Xoá Đúng Phiên Đó*
* **Phạm Vi Huỷ Phiên Mở Nhầm (`code3.7.10.text`, `CANCEL_MISTAKEN_SESSION`)**:
  * Sửa: huỷ phiên mở nhầm khi đang ở Phiên 2 (Lần 2) chỉ xoá đúng Phiên 2 và các lượt điểm danh của nó; giữ nguyên Phiên 1 và điểm của Phiên 1. Huỷ Phiên 1 vẫn xoá cả ngày.
* **Nâng Phiên Bản (`index.html`, `sync.txt`, `js/schedule-config.js`, `js/student.js`, `js/teacher.js`, `RULES.md`)**:
  * Đặt phiên bản `3.7.10` (cache `?v=3.7.10`).
### Version `v3.7.9` — *Bản Vá Ổn Định Backend: Ghi Sổ Master Sheet Dưới Khóa Script, Điểm Danh Không Còn Bị Chặn Bởi Việc Nặng, Sửa Cache & Giữ Số 0 Đầu Mã Sinh Viên*
* **Ghi Master Sheet Dưới Khóa Script (`code3.7.9.text`, `sync.txt`)**:
  * Xóa/khôi phục lớp, nhập danh sách lớp, đồng bộ tự động 15 phút và đồng bộ thủ công nay đều giữ khóa script, nên lượt điểm danh ghi đúng lúc đó không còn bị mất.
  * Nếu khóa đang bận, đồng bộ 15 phút bỏ qua lớp đó và thử lại ở lần chạy sau (dòng audit `AUTO_SYNC_LOCK_BUSY`).
  * Cache được xóa sau khi xóa hoặc khôi phục lớp.
  * "Dựng lại báo cáo" không còn đọc Google Drive khi đang giữ khóa script toàn cục: phần nhập danh sách lớp từ Drive chạy trước, không có khóa; chỉ phần dựng lại Master sheet chạy trong khóa (nếu Master đang bận khi nhập, lớp đó bỏ qua im lặng và được thử lại ở lần dựng lại sau).
  * Bản ghi các phiên đã đồng bộ (dùng cho Hoàn tác và đồng bộ tự động 15 phút) nay được cập nhật nguyên tử trong khóa, nên nút đồng bộ thủ công, trigger tự động và Hoàn tác không còn ghi đè lên nhau; nếu khóa bận ở bước ghi cuối, file đích đã được ghi nhưng bản ghi chưa cập nhật, lần chạy sau chỉ đồng bộ lại cùng dữ liệu (vô hại).
* **Điểm Danh Không Bị Chặn Bởi Việc Nặng (`code3.7.9.text`)**:
  * Dựng lại lưới và làm mới trạng thái giảng viên nay chạy sau khi đã nhả khóa (mở, đóng, hủy, Lần 2, chấm tay).
  * Onboarding sinh viên tra cứu Drive cho ID chưa biết trước khi lấy khóa, tối đa một lần mỗi lớp mỗi 5 phút.
* **Sửa Cache (`code3.7.9.text`)**:
  * Gỡ cache danh sách/lớp theo số dòng không bao giờ được xóa.
  * Reset đầu học kỳ mới xóa cache thiết bị và phiên.
  * Lỗi kiểm tra dòng phiên nay được tính là đã đóng.
  * Hủy phiên nhầm xóa cache dòng điểm danh cũ.
  * Chấm tay kiểm tra lại dòng đã cache trước khi ghi (có thể ghi đè dòng của sinh viên khác trong vòng 2 phút).
* **Mã Sinh Viên & File Điểm Danh (`code3.7.9.text`, `sync.txt`)**:
  * Mã sinh viên có số 0 đứng đầu được giữ nguyên (định dạng text và giá trị hiển thị).
  * Giới hạn 250 dòng khi ghi file điểm danh lớp được nâng lên 2000.
  * Chuẩn hóa mã sinh viên trong `sync.txt` nay khớp backend (chữ hoa).
  * Hoàn tác xóa lớp khôi phục định dạng text cho cột ID.
* **Đã Sửa (`code3.7.9.text`)**: khối `finally` của onboarding tham chiếu một biến chưa định nghĩa (ReferenceError bị nuốt).
* **Kiểm Thử (`.agent/skills/appscript-deploy/scripts/test-core.js`)**:
  * `test-core.js` tăng lên 136 kiểm tra.
* **Chưa Có Trong Bản Này (ghi nhận cho giảng viên)**: hủy phiên Lần 2 nhầm vẫn xóa toàn bộ phiên của ngày đó. Đang chờ quyết định.
### Version `v3.7.8` — *Bản Vá Bảo Mật: Mã QR Ghép Nối Giảng Viên Không Còn Gửi Ra Bên Thứ Ba, Dữ Liệu PING Chỉ Trả Khi Có Thông Tin Xác Thực Thiết Bị & Gỡ Bí Mật Khỏi Frontend*
* **Mã QR Ghép Nối Giảng Viên Không Gửi Ra Dịch Vụ Ngoài (`code3.7.8.text`, `index.html`, `js/teacher.js`)**:
  * Master Key không còn nằm trong bất kỳ URL `quickchart.io` nào. Ô `B9` nay chỉ chứa hướng dẫn ngắn. Menu **View Teacher Pairing** mở hộp thoại vẽ QR ngay trong trình duyệt (bộ mã hóa QR tích hợp, không dùng dịch vụ ngoài), hiển thị mã PC 6 số tạm thời và Master Key sau nút **Hiện**. Master Key không đổi.
  * Mã QR đăng ký sinh viên (`A9`) không chứa bí mật nên không đổi.
* **PING Không Còn Lộ Dữ Liệu Cho Người Gọi Ẩn Danh (`code3.7.8.text`)**:
  * Thống kê điểm danh và danh sách nhóm của sinh viên chỉ được trả về khi yêu cầu kèm thông tin xác thực thiết bị của sinh viên (trường mới `studentAuth`). Bản ứng dụng cũ không gửi trường này vẫn hoạt động nhưng sẽ không thấy thống kê mới cho đến khi tải lại.
  * Sự kiện Google Calendar chỉ còn mã lớp và giờ học (không còn tiêu đề sự kiện).
  * `activeQrSecret` không còn được trả về cho sinh viên.
  * Biên nhận đã lưu không bao giờ được trả cho sinh viên khác.
* **Củng Cố Frontend (`js/student.js`, `js/teacher.js`, `js/schedule-config.js`)**:
  * Đã gỡ bí mật QR của lớp khỏi JS công khai (`KNOWN_CLASS_SECRETS`). Máy chiếu hiển thị `----` thay vì tính ra PIN sai khi thiếu seed phía máy chủ.
  * Token giảng viên không còn được chép lại vào ô mật khẩu, và `?pair=` bị xóa khỏi thanh địa chỉ ngay sau khi ghép nối.
* **Việc Thủ Công Cho Giảng Viên (cần làm)**:
  * Ngoài giờ học, đổi 3 giá trị `Active_QR_Secret` của các lớp trong `Classes_Config`.
  * Quét mã QR ghép nối bằng điện thoại thật để xác nhận hoạt động.
* **Kiểm Thử (`.agent/skills/appscript-deploy/scripts/test-core.js`)**:
  * `test-core.js` tăng lên 68 kiểm tra (cấu trúc bộ mã hóa QR, cổng PING, biên nhận, vệ sinh token).
### Version `v3.7.7` — *Bản Vá Bảo Mật Backend: Kiểm Tra GPS Chặn Mặc Định (Fail-Closed), Giới Hạn Tâm Phòng `STUDENT_AVG_3`, Khóa Mã 6 Số Giảng Viên Toàn Cục & Chặn Lệch Tài Khoản Khi Dùng PIN*
* **Kiểm Tra Dữ Liệu GPS (`code3.7.7.text`, `handleStudentCheckIn`)**:
  * Điểm danh nay từ chối `lat`, `lng` hoặc `accuracy` không phải số, vô cực hoặc ngoài phạm vi hợp lệ. Trước đây `accuracy` không phải số như `"abc"` làm khoảng cách thành `NaN` và bỏ qua kiểm tra bán kính; nay kiểm tra khoảng cách theo nguyên tắc chặn mặc định (fail-closed).
* **Giới Hạn Tâm Phòng `STUDENT_AVG_3` (`code3.7.7.text`)**:
  * Mọi mẫu tọa độ dùng làm tâm phòng phải nằm trong bán kính khuôn viên (`maxCampusMeters`, 850 m) so với tâm đã cấu hình của lớp, nên lần điểm danh đầu ở xa không còn trở thành tâm phòng.
  * Tâm trung bình chỉ được lưu vào `Classes_Config` khi mọi mẫu đều nằm trong bán kính phòng so với tâm trung bình đó.
* **Củng Cố Mã 6 Số Của Giảng Viên (`code3.7.7.text`)**:
  * Thêm khóa toàn cục: 30 lần nhập sai trong 10 phút trên mọi thiết bị (Master Key vẫn dùng được), vì khóa theo thiết bị trước đây dựa trên ID do client gửi lên.
  * Mã tạm không có thời hạn không còn hợp lệ; nội dung tự do trong ô `C9` không còn được chấp nhận làm mật khẩu.
  * Ghi 1 dòng audit khi khóa toàn cục được kích hoạt.
* **Chặn Thông Tin Xác Thực Khi Dùng PIN_10S (`code3.7.7.text`)**:
  * Thiết bị đã liên kết với tài khoản sinh viên khác nay nhận `ERR_CREDENTIAL_MISMATCH` trước mọi kiểm tra PIN hoặc ghi log, nên không ai có thể khóa lượt nhập PIN của người khác hay làm đầy `Pin_Check_Log`.
* **Kiểm Thử (`.agent/skills/appscript-deploy/scripts/`)**:
  * Thêm `test-core.js`: chạy backend trong sandbox `vm`, kiểm tra cổng GPS, `STUDENT_AVG_3`, xác thực giảng viên, PIN và tính nhất quán `mergeAttendance` / PIN / điểm.
  * Thêm `run-all-tests.js`: chạy đủ 4 bộ kiểm thử.
### Version `v3.7.6` — *Sửa Cache Phiên Cũ (Hết Báo "Chưa Mở Phiên" Sau Khi Đã Mở, Hết Nhận Điểm Danh Sau Khi Đã Đóng), Kiểm Tra Lại Phiên Trong Khóa & Chuyển Hướng Endpoint Apps Script Cũ*
* **Nhất Quán Trạng Thái Phiên (`code3.7.6.text`)**:
  * `handleStudentCheckIn`: khi cache báo "không có phiên mở", hệ thống đọc lại `Sessions_Log` một lần (`getAllLatestSessionsMap(ss, true)`) rồi mới trả `ERR_SESSION_CLOSED`; trong `LockService` kiểm tra lại đúng dòng phiên (`isSessionRowStillOpen_`: cùng `Session_ID`, không có `Closed_Manually_At` sớm hơn lúc yêu cầu đến, `Closes_At` chưa qua), nên cache cũ không còn nhận điểm danh sau khi giảng viên đã đóng phiên.
  * `SpreadsheetApp.flush()` chạy trước `invalidateClassCache()` ở `Start`, `CLOSE_NOW`, `OPEN_ROUND_2`, `EXTEND_2M`, `REOPEN_5M`, `SET_QR_MODE` và `CANCEL_MISTAKEN_SESSION`, tránh các lượt ping đồng thời nạp lại trạng thái trước khi ghi.
* **Chuyển Hướng Endpoint Cũ (`js/schedule-config.js`)**: thêm 3 deployment Apps Script cũ (`@1`, `@2`, `@HEAD`) vào `LEGACY_LECTURER_APIS`; `normalizeApiUrl()` tự đưa thiết bị còn ghép với chúng sang endpoint hiện tại, khắc phục Tiến độ học phần sai (`0/22` thay vì `8/30`) và phiên bị điều khiển bằng code backend cũ.
### Version `v3.7.5` — *Đồng Bộ 100% Hộp Thoại Xác Nhận Nổi Giữa Màn Hình (`#confirm-modal`), Khóa Chống Bấm Đúp & Chống Ghi Đè Tức Thì `0ms` (`isConfirmModalBusy` + `manualMarkSeqByStudent` + `LockService`), Tinh Gọn Nút Bấm Không Icon AI, Cô Lập Khóa Sai Mật Khẩu Theo Thiết Bị & Giữ Phiên PC Phòng Học Khi Đóng Phiên 1*
* **Đồng Bộ 100% Hộp Thoại Xác Nhận Nổi Giữa Màn Hình (`#confirm-modal`, `z-index: 350`) (`index.html`, `css/styles.css`, `js/schedule-config.js`, `js/teacher.js`, `js/student.js`)**:
  * Loại bỏ hoàn toàn các thanh xác nhận nội tuyến gây nhảy bố cục trang (`#tea-open-confirm-bar` và `.past-ses-confirm-box`).
  * Bổ sung hộp thoại xác nhận nổi chính giữa màn hình (`#confirm-modal` với `z-index: 350`, hiển thị nổi chồng mượt mà ngay cả trên hộp thoại Lịch sử và Chia nhóm `#app-modal` `z-index: 200`) cho **tất cả** thao tác cần xác nhận: **Mở phiên điểm danh** (cả buổi đúng lịch và **Mở phiên dạy bù** có hộp kiểm xác nhận), **Mở điểm danh Lần 2**, **Đóng phiên**, **Hủy phiên nhầm**, **Sửa điểm danh buổi cũ (`P / L / E / -`)**, **Mở khóa thiết bị sinh viên (`Mở khóa`)**, **Thu hồi danh sách chia nhóm (`Thu hồi nhóm`)**, và **Liên kết thiết bị lần đầu của Sinh viên (`Lưu và Liên kết thiết bị`)**.
* **Phản Hồi Đã Xác Nhận Tức Thì (`0ms`) & Khóa Cứng Chống Bấm 2 Lần / Chống Đè Dữ Liệu (`js/schedule-config.js`, `js/teacher.js`, `code3.7.5.text`)**:
  * **Khóa tức thì `0ms` trên mọi hộp thoại (`isConfirmModalBusy` & `isAppModalBusy`)**: Ngay khoảnh khắc bấm nút Xác nhận (`0ms`), hệ thống khóa cứng cả nút Xác nhận và nút Hủy (`disabled = true`), chặn đóng nhầm bằng phím `Escape` hoặc bấm nền mờ khi đang xử lý, đồng thời đổi nhãn nút ngay lập tức sang trạng thái đang thực thi (`"Đã xác nhận — Đang mở phiên..."`, `"Đã xác nhận — Đang lưu..."`, `"Đã xác nhận — Đang đóng phiên..."`, ...) giúp báo hiệu rõ ràng và triệt tiêu 100% tình trạng bấm 2 lần gây lag hoặc ghi đè dữ liệu.
  * **Đánh Số Thứ Tự Đơn Điệu Cho Chấm Tay Trực Tiếp (`manualMarkSeqByStudent`) & Chặn Gói Tin Trùng**: `teacherManualMark()` bỏ qua ngay thao tác bấm lặp vào đúng trạng thái đang chọn hoặc đang gửi dở, đồng thời gắn số thứ tự tăng dần `reqSeq` cho từng sinh viên để tự động hủy bỏ các phản hồi mạng đến trễ, không bao giờ để gói tin cũ ghi đè lên lựa chọn mới hơn của Giảng viên.
  * **Khóa Chống Bấm Lặp Các Nút Thao Tác Trực Tiếp & Khóa `LockService` Trên Backend**: Khóa `disabled = true` ở `0ms` kèm thông báo trạng thái cho `loginTeacher()`, `teacherControlSession()`, `teacherToggleRegGate()`, `teacherRebuildSheet()`, và bọc `LockService.getScriptLock()` cho cả `handleTeacherControlSession`, `handleTeacherToggleReg` và `handleTeacherRebuildReport` trên Google Apps Script.
* **Giữ Nguyên Phiên Đăng Nhập PC Phòng Học Khi Đóng Phiên 1 (`CLOSE_NOW`), Đổi Mã Khi Bấm `Đăng xuất` & Cô Lập Khóa Sai Mật Khẩu Theo Thiết Bị (`code3.7.5.text`, `js/teacher.js`)**:
  * Gỡ lệnh `refreshTempPcCode(ss, true)` khỏi nhánh `CLOSE_NOW` để việc đóng Phiên 1 không còn tự ý đổi mã 6 số làm văng đăng nhập PC phòng học ngay giữa tiết dạy (giúp mở tiếp Phiên 2 và đồng bộ Sheet cuối giờ liền mạch), chuyển sang chỉ xoay mã 6 số mới (kèm xóa ngay cache `DASH_C9_CODE_V35`) khi Giảng viên chủ động bấm **`Đăng xuất`** (`TEACHER_LOGOUT` ở chế độ `TEMP_PC`).
  * Cô lập bộ đếm khóa 10 phút khi nhập sai 5 lần trong `verifyTeacherToken()` theo từng thiết bị (`AUTH_FAIL_<clientKey>` / `AUTH_LOCK_<clientKey>` trên `CacheService` `600s`) thay vì khóa toàn cục, ngăn sinh viên thử bừa mật khẩu trên điện thoại làm khóa lây máy tính bục giảng.
* **Tinh Gọn Nút Bấm Thuần Chữ Không Icon AI, Tách Biệt Bộ Nhớ Đệm & Tối Ưu Di Động (`index.html`, `css/styles.css`, `js/schedule-config.js`, `js/student.js`, `js/teacher.js`)**:
  * Loại bỏ các icon trang trí nhỏ trên thanh công cụ Panel 2 và ngừng chèn các vòng tròn/đồng hồ SVG tự vẽ vào các nút chữ trong `pulseButtonConfirm()`; đồng bộ ngữ nghĩa nút (`.btn-outline-danger` cho `Hủy phiên nhầm` & `Thu hồi nhóm`, `.btn-toggle-active` + đổi nhãn động `Ẩn tên` / `Hiện tên` cho `#btn-toggle-names`, gắn đủ `type="button"` cho toàn bộ 37 nút, tô màu trạng thái đang chọn `P / L / E / -` trong lịch sử `.past-ses-row`, và sửa biến màu `var(--success-text)`).
  * Giới hạn `cc_tea_last_preview_mark` chỉ áp dụng đúng với `studentId` đang liên kết trên trình duyệt, tự ẩn hộp hướng dẫn `#onboard-compact-rules` sau khi sinh viên đã liên kết máy hợp lệ, tiết lưu đồng bộ khi mở khóa màn hình (`800ms` Giảng viên / `1000ms` Sinh viên), và đặt cỡ chữ `16px` cho ô nhập trên điện thoại (`< 768px`) chống iOS Safari tự phóng to lệch khung.

### Version `v3.7.4` — *Sửa Lỗi Chế Độ Định Vị GPS Dự Phòng (`COLLECTING_AVG_3`) Bị Chặn Bởi Tọa Độ Cũ, Fallback GPS Trong Phòng Kín Cho Giảng Viên, Tự Khôi Phục Tọa Độ Khi Hủy Phiên Nhầm, Ẩn Cơ Chế 3 Sinh Viên Trên Màn Chiếu & Đồng Bộ Đủ Tiến Độ Buổi Học*
* **Sửa Lỗi Chế Độ Định Vị Dự Phòng (`COLLECTING_AVG_3` / `STUDENT_AVG_3`) & Tự Khôi Phục Tọa Độ Khi Hủy Phiên Nhầm (`code3.7.4.text`)**:
  * Loại bỏ bước kiểm tra `maxCampusRadius` (`850m`) so với tọa độ cũ lưu trong `Classes_Config` (`campusLat/Lng`) khi phiên đang ở chế độ `COLLECTING_AVG_3` (`handleStudentCheckIn`), khắc phục triệt để lỗi từ chối toàn bộ sinh viên (`ERR_LOCATION_OUT_OF_RANGE`) nếu trước đó từng mở phiên thử ở ngoài trường hoặc lớp đổi cơ sở học.
  * Khi chế độ dự phòng chốt tâm từ 3 sinh viên hợp lệ đầu tiên (`accuracy <= 100m`, không giả lập GPS, đứng cùng phòng học `<= 100m`), hệ thống tự động lưu tọa độ chuẩn này vào cả `Classes_Config` (`Room_Lat, Room_Lng`) lẫn `Sessions_Log`.
  * Khi Giảng viên bấm **`Hủy phiên nhầm`** (`CANCEL_MISTAKEN_SESSION` trong `handleTeacherControlSession`), hệ thống tự động tìm phiên hợp lệ gần nhất trước đó của lớp trong `Sessions_Log` và khôi phục lại tọa độ `Room_Lat, Room_Lng` cho `Classes_Config`.
* **Fallback Định Vị Wi-Fi/4G Trong Phòng Kín Cho Giảng Viên (`probeLecturerDeviceGpsFast`) & Tự Làm Mới Khi Mở Khóa Màn Hình iPhone (`js/teacher.js`)**:
  * Bổ sung nhánh dự phòng `{ enableHighAccuracy: false, timeout: 2500, maximumAge: 60000 }` trong `probeLecturerDeviceGpsFast()` khi sóng vệ tinh (`enableHighAccuracy: true`) bị trần bê tông cản quá `3.5s`, giúp thiết bị giảng viên lấy được tọa độ phòng học ngay từ lần mở đầu tiên.
  * Bắt sự kiện `pageshow` và `focus` cùng với `visibilitychange` để gọi `refreshTeacherState(true)` ngay lập tức khi mở khóa màn hình iPhone hoặc quay lại tab Safari.
* **Đổi Tên Sang `"Chế Độ Định Vị GPS Dự Phòng"` & Ẩn Cơ Chế 3 Sinh Viên Trên Màn Chiếu (`index.html`, `js/schedule-config.js`, `js/teacher.js`)**:
  * Đổi tên mục `"Chế độ định vị GPS nâng cao"` thành **`"Chế độ định vị GPS dự phòng"`** và ẩn toàn bộ câu chữ tiết lộ việc *"lấy trung bình 3 sinh viên đầu tiên"* trên giao diện Web Giảng viên và màn chiếu để tránh sinh viên nhìn thấy và tìm cách gian lận.
* **Đảm Bảo Đồng Bộ Đủ Lịch Sử Buổi Học Quá Khứ (`.XLSX`) & Khóa Bảo Vệ Dữ Liệu Học Bù / Đi Trễ Đã Chấm Tay (`sync.txt`, `code3.7.4.text`)**:
  * Kiểm tra thuộc tính `QR_SHEET_PAST_HISTORY_<classId>` trước khi bỏ qua file không đổi ở nhánh `onlyIfModified` trong `syncSingleClassRosterFromDrive_`, đồng thời xóa ngay cache thống kê tạm `CLASS_ATT_STATS_V36_<classId>` trong `extractRosterFromTargetFile_` để điện thoại luôn hiển thị đúng tổng số buổi đã học (`7 / 30 buổi`).
  * Bổ sung `grp.manualLocked[sid] = true` cho các bản ghi `TEACHER_MANUAL` trong `buildGroupedClassDayRecords_`, khóa bảo vệ 100% các lượt chấm bù (`P`), đi trễ (`L`), có phép (`E`) của các buổi học trước khi làm mới cache hoặc đồng bộ lại Sheet.

### Version `v3.7.3` — *Hợp Nhất Nút `+2 Phút` (`EXTEND_2M` 4 Nhánh Trạng Thái) & Bỏ Nút `Mở lại 5 phút`, Chuyển Đổi `1-Chạm (Không PIN)` Tức Thì `0ms`, Kiến Trúc `PIN_10S` Chịu Tải 45 Sinh Viên Không Nghẽn (`reqArrivalMs` + Chiếu Sớm `+600ms` + Ân Hạn `2.5s` + Zero-RPC Cache) & 5 Lớp Chống Gian Lận Thông Minh*
* **Hợp Nhất Nút `+2 Phút` (`EXTEND_2M` 4 Nhánh Trạng Thái), Tự Động Nâng `L -> P` Khi Điểm Danh Lại & Loại Bỏ Nút `"Mở lại 5 phút"` (`#btn-tea-reopen`) (`code3.7.3.text`, `index.html`, `js/teacher.js`)**:
  * Xóa nút **`"Mở lại 5 phút"` (`#btn-tea-reopen` / `REOPEN_5M`)** khỏi giao diện Giảng viên và gom toàn bộ thao tác cộng giờ / mở lại phiên về duy nhất nút **`+2 Phút` (`#btn-tea-extend` / `EXTEND_2M`)** vận hành theo máy trạng thái 4 nhánh:
    1. **Khi phiên đang Đóng (`!isTargetOpen` — cả P1 hoặc P2)**: Mở lại phiên đúng **2 phút Có mặt (`P`)** (`newPresent = nowMs + 120000`, `newClose = newPresent`, xóa `Closed_Manually_At`), tuyệt đối không cộng đuôi 55 phút Đi trễ.
    2. **Khi Phiên 2 đang Mở (`isTargetOpen && isR2`)**: Cộng thêm `+2 phút` vào `Closes_At` và đồng bộ `Present_Until = newClose` để mọi lượt điểm danh Phiên 2 đều tính `P`.
    3. **Khi Phiên 1 đang Mở trong giờ Có mặt (`nowMs <= curPresent`)**: Cộng thêm `+2 phút` vào `Present_Until` và bảo toàn nguyên vẹn phần đuôi Đi trễ (`newClose = newPresent + Math.max(0, curClose - curPresent)`).
    4. **Khi Phiên 1 đang ở giai đoạn Đi trễ (`nowMs > curPresent`)**: Mở lại cửa sổ **2 phút Có mặt (`P`)** tính từ thời điểm bấm (`newPresent = nowMs + 120000`, `newClose = Math.max(curClose, newPresent)`).
  * **Chuẩn hóa mốc thời gian khi bấm `Đóng phiên` (`CLOSE_NOW`) & Cho phép nâng `L -> P`**: Khi bấm `Đóng phiên`, hệ thống cắt gọn cả `Present_Until` và `Closes_At` về `Math.min(..., nowMs)` để nếu sau đó bấm `+2 Phút` sẽ đếm chuẩn từ `nowMs`. Đặc biệt, sinh viên lỡ bị ghi nhận Đi trễ (`L` tự động) nếu bấm điểm danh lại trong lúc Giảng viên vừa bấm `+2 Phút` mở cửa sổ `P` sẽ được tự động nâng trạng thái từ **`L` $\rightarrow$ `P`**.
  * **Nhận đúng số phút mở Phiên 2**: `OPEN_ROUND_2` đọc chính xác `body.durationMinutes || body.round2Mins || 3` (`1..30` phút) từ ô `#inp-tea-p2-mins`.
* **Chuyển Đổi Phiên 2 `"Chuyển về 1-Chạm (Không PIN)"` Tức Thì (`0ms`) & Tự Động Hoàn Tất Bên Sinh Viên (`js/teacher.js`, `js/student.js`)**:
  * **Ẩn bảng PIN tức thì (`0ms`) & Nút bật lại `PIN_10S` hai chiều**: Bấm `#btn-tea-switch-1tap` lập tức ẩn khung `#tea-p2-pin-projector-box` trong `0ms` (không cần chờ mạng 2–3 giây), chặn bản tin poll cũ ghi đè thông qua biến đếm `teacherControlInFlightCount`, đồng thời chuyển nút `#btn-tea-open-trigger` thành nút trạng thái hoạt động **`"Đang mở Phiên 2: 1-Chạm GPS (Bấm để bật lại Mã PIN 10s)"`** giúp Giảng viên có thể bật lại Mã PIN 10s bất cứ lúc nào nếu bấm nhầm.
  * **Tự động gửi điểm danh ngay trên máy Sinh viên**: Luồng đồng bộ ngầm mỗi `4 giây` (`startStudentLiveSessionPolling`) vẫn hoạt động ngay cả khi sinh viên đang mở khung nhập 4 số PIN; ngay khoảnh khắc Giảng viên chuyển sang `1-Chạm (Không PIN)`, máy sinh viên tự động đóng khung PIN và gửi điểm danh 1-Chạm ngay lập tức bằng tọa độ GPS đã khóa sẵn (`window.lockedRound2GpsPos`).
* **Kiến Trúc `PIN_10S` Chịu Tải 45 Sinh Viên Bấm Cùng Lúc Không Nghẽn (`code3.7.3.text`, `js/teacher.js`, `js/student.js`)**:
  * **Chốt giờ đến ngay dòng đầu tiên của `doPost` (`reqArrivalMs`) & `PING` đồng hồ `0 RPC`**: Ghi nhận `const reqArrivalMs = Date.now()` ngay dòng 1 của `doPost(e)` trước khi mở Spreadsheet hay chờ khóa `ScriptLock` (đảm bảo sinh viên không bao giờ bị tính trễ giờ do xếp hàng chờ trên Server), đồng thời xử lý `{ action: 'PING', clockOnly: true }` ngay đầu `doPost` với `0` lệnh đọc Sheet (kèm chu kỳ đồng bộ đồng hồ máy chiếu mỗi `25 giây`).
  * **Chiếu sớm `+600ms` trên bảng chiếu + Ân hạn `PIN_GRACE_MS = 2500ms` + Dung sai đồng hồ sớm `2000ms`**: Bảng chiếu hiển thị mã PIN mới sớm hơn `600ms` (`PROJECTOR_PIN_LEAD_MS = 600`) kết hợp ân hạn `2.5 giây` trên Server (tạo vùng đệm truyền mạng `3.1 giây` cho sinh viên gõ ở giây cuối trên máy chiếu, đồng thời chấp nhận `serverBucket + 1` trong khoảng `2000ms` cho sinh viên bàn đầu gõ siêu nhanh).
  * **Zero-RPC Cache Hits trước khi mở Sheet & Cập nhật thống kê `O(1)` trong khóa `ScriptLock`**: Kiểm tra `CacheService` (`CLASSES_MAP_V373`, `ROSTER_MAP_V373_`, `ALL_LATEST_SES_V373`, `DEV_HASH_` `6h`, `SES_ATT_MAP_V36_` `120s`) trước khi gọi `ss.getSheetByName()` hoặc `getLastRow()`, dời việc ghi `Pin_Check_Log` ra sau bước kiểm tra, bỏ lệnh `attSheet.getLastRow()` sau `appendRow`, và cập nhật bộ nhớ đệm chuyên cần trực tiếp trên RAM (`updateStudentClassAttendanceStatsCacheInPlace_`), rút ngắn thời gian giữ `ScriptLock` từ `~650ms` xuống chỉ còn `~35ms/sinh viên` (45 sinh viên bấm cùng lúc xử lý xong toàn bộ trong `< 1.6 giây`).
  * **Tối ưu đường truyền `PIN10:` trên điện thoại**: Khởi chạy sẵn `ensureDeviceVaultReady()` trong lúc chờ khóa GPS ban đầu, bỏ qua bước kiểm tra lại `IndexedDB` khi gõ xong số thứ 4, và đặt `retries = 0` cho gói tin `PIN10:` để tránh tự nghỉ `900ms` làm trôi mất mã 10 giây.
* **5 Lớp Chống Gian Lận Phòng Học Cân Bằng Tuyệt Đối (`code3.7.3.text`, `index.html`, `js/student.js`, `js/teacher.js`, `js/schedule-config.js`)**:
  1. **Trộn khóa bí mật Server (`TEACHER_MASTER_KEY`) vào `pinSeed`**: Kết hợp `TEACHER_MASTER_KEY` (lưu cache `SRV_PIN_SALT_V373` `6 giờ`) vào `getRound2PinSeed_(secret, sessionId)`, chặn đứng 100% việc dùng F12 lấy `Class_Secret` để tự tính trước mã PIN bên ngoài.
  2. **Chặn Dán (`Paste`) & Tự điền (`Autofill`) vào ô `#inp-stu-pin10`**: Khóa sự kiện `onpaste`/`ondrop` và chặn hành vi nhảy nhiều chữ số cùng lúc (`clean.length - prevLen > 1`) trong `onStudentPin10Input`, bắt buộc gõ trực tiếp từng số từ bảng chiếu.
  3. **Tự động đóng khung PIN khi thoát sang ứng dụng khác (`visibilitychange`)**: Nếu sinh viên đang mở khung nhập PIN mà vuốt sang Zalo/Messenger để chép mã (`document.hidden && !isSubmitting`), hệ thống lập tức đóng khung PIN và hủy tọa độ GPS vừa khóa.
  4. **Khóa tạm 25 giây khi đoán mò sai 4 lần liên tiếp (`PIN_LOCKED`)**: Đếm số lần nhập sai mã (`PIN_WRONG`) trong `CacheService` (`PIN_GUARD_<sessionId>_<studentId>`) và khóa tạm `25 giây` nếu gõ bừa sai 4 lần liên tiếp; tuyệt đối **không** tính lỗi đối với `PIN_EXPIRED` (do mạng 4G chậm hoặc vừa đổi số).
  5. **Gắn cờ nghi vấn mềm khi ngâm khung PIN chờ tin nhắn (`SUSPECT_PIN_RELAY`)**: Ghi nhận thời gian chờ gõ phím đầu tiên (`firstKeyIdleMs`); nếu vừa mở khung PIN ngâm chờ `>= 5 giây` vừa nộp sát cuối chu kỳ mã (`pinAgeMs >= 6.5 giây`), hệ thống **vẫn cho điểm danh thành công (`P`/`L` — không bao giờ đánh trượt oan)** nhưng gắn cờ mềm `SUSPECT_PIN_RELAY` vào tab `Nghi vấn` để Giảng viên dễ dàng gọi kiểm tra.

### Version `v3.7.2` — *Sửa Lỗi Font Tiếng Việt Nút Mở Phiên 2, Lưu Trữ Đa Tầng Tự Phục Hồi Chéo (`localStorage` + `Cookie 365 Ngày` + `IndexedDB`) & Chặn Tab Ẩn Danh (`Anti-Cheat 100%`)*
* **Sửa Lỗi Font Chữ Tiếng Việt Ở Nút Mở Phiên 2 & Các Nút Điều Khiển (`css/styles.css`, `js/schedule-config.js`)**:
  * Khai báo tường minh `font-family: var(--font-sans)` cho toàn bộ `button, input, select, textarea`, `.btn`, `.btn-open-p2-main`, `.p2-opt-pill input[type="number"]` và `.round-segmented .seg-btn`.
  * Chuẩn hóa `font-weight` của `.btn-open-p2-main` từ `800` về `700`, khắc phục triệt để hiện tượng trình duyệt dùng font mặc định của `<button>` ghép glyph lỗi cho các chữ cái tiếng Việt có dấu chồng (`"Mở điểm danh Lần 2 (Đột xuất)"`).
* **Kho Lưu Trữ Đa Tầng Tự Phục Hồi Chéo (`localStorage` + `Cookie 365 Ngày` + `IndexedDB`) (`js/schedule-config.js`, `js/student.js`)**:
  * Đồng bộ song song mã định danh gốc `cc_device_cred`, hồ sơ lớp học `cc_student_profiles` và `cc_active_inst` vào cả 3 kho lưu trữ độc lập trên cùng trình duyệt: `window.localStorage`, `document.cookie` (`max-age=31536000; path=/; SameSite=Lax`, kèm bản sao rút gọn `cc_stu_min_profile`) và `IndexedDB` (`CCS_Security_Vault_v1`).
  * Tự động khôi phục chéo tức thì nếu iOS Safari (ITP) tự xóa `localStorage` sau 7 ngày nghỉ giữa các buổi học (giúp sinh viên thật mở lại trình duyệt cũ vào thẳng màn hình điểm danh mà không bị khóa máy), đồng thời chặn đứng hành vi cố tình xóa `localStorage` để lấy mã `CRED_...` mới điểm danh hộ bạn trên cùng trình duyệt.
* **Phát Hiện & Chặn Đăng Ký / Điểm Danh Trong Tab Ẩn Danh (`detectPrivateBrowsingMode` trong `js/schedule-config.js`, `js/student.js`)**:
  * Tự động phát hiện chế độ Duyệt web Riêng tư / Ẩn danh (kiểm tra ghi/đọc `localStorage`, `openDatabase` trên Safari và hạn mức bộ nhớ tạm RAM `< 120MB`) ngay khi bấm Liên kết thiết bị và Điểm danh (`ERR_PRIVATE_BROWSING`), vừa bảo vệ sinh viên thật không đăng ký nhầm trong Tab Ẩn danh, vừa khóa chặt kẽ hở mở Tab Ẩn danh để điểm danh hộ, giữ nguyên khóa mật mã 1–1 tuyệt đối `SHA-256(cc_device_cred)` trên Server.

### Version `v3.7.1` — *Giao Diện Giảng Viên 2 Cột (`Split-View`) Trên Laptop/PC (`>= 960px`), Chế Độ Nhấp Đúp Phóng To Mã PIN Toàn Màn Hình (`Floating PIN Spotlight`), Xóa Bỏ Cụm Camera QR Cũ & Tự Động Deploy Apps Script Tại Chỗ (`appscript-deploy`)*
* **Giao Diện Giảng Viên 2 Cột (`Split-View`) Trên Laptop/PC (`>= 960px`) & Nhấn `Enter` Đăng Nhập (`index.html`, `css/styles.css`)**:
  * Tự động mở rộng khung Giảng viên (`#main-container:has(#view-teacher:not(.hidden))`) lên `max-width: 1140px` trên màn hình máy tính (`@media (min-width: 960px)`), giữ nguyên 100% bố cục 1 cột trên điện thoại (`< 960px`) và màn hình Sinh viên (`540px`).
  * Chia `#box-teacher-dashboard:not(.hidden)` thành lưới 2 cột (`420px minmax(0, 1fr)`): **Cột trái (`420px`)** gom gọn *1. Điều khiển Phiên điểm danh* và *3. Quản trị và Đồng bộ dữ liệu*; **Cột phải (`1fr`, ghim `sticky`)** dành trọn cho *2. Danh sách Sinh viên* với chiều cao `calc(100dvh - 235px)`, hiển thị **15–18 sinh viên cùng lúc** mà không bị đẩy khuất xuống dưới.
  * Bổ sung sự kiện nhấn phím `Enter` tại ô `#inp-tea-token` giúp Giảng viên đăng nhập ngay từ bàn phím máy tính.
* **Chế Độ Double-Click Floating PIN Spotlight & Chuẩn Hóa Giao Diện PIN Học Thuật Tối Giản (`taste`) (`Phương án A` trong `index.html`, `js/teacher.js`, `css/styles.css`)**:
  * Thiết kế lại toàn bộ khung PIN (`.p2-projector-pin-card`, `.p2-pin-digit`, `.stu-p2-pin-box`) đồng bộ 100% với bảng màu Học thuật Tối giản (`taste` Slate & Academic Navy `#1e3a8a` trên nền sáng `#f1f5f9` / `#ffffff`, loại bỏ hoàn toàn nền tối neon/gradient và icon cảm xúc).
  * Nhấp đúp chuột (`Double-click`) vào khung Mã PIN 10 giây (`#tea-p2-pin-projector-box`) bật chế độ **Floating PIN Spotlight** (`.pin-spotlight-active`): phủ nền sáng học thuật toàn màn hình (`z-index: 9999`) che kín danh sách sinh viên phía sau, tự động gọi `Fullscreen`, hiển thị thanh trạng thái trực tiếp (`#tea-pin-spotlight-meta`: `MM:SS • X / Y Có mặt` nhảy số theo thời gian thực) và phóng đại 4 ô số PIN lên cỡ cực đại (`clamp(3.4rem, 7vw, 5.4rem)`) giúp sinh viên cuối giảng đường nhìn rõ tuyệt đối.
  * Thoát nhanh bằng **Double-click lần nữa**, nhấn phím **`Esc`**, hoặc tự động thoát ngay khi Phiên 2 kết thúc / chuyển về `1-Chạm (Không PIN)`.
* **Xóa Sạch Giao Diện & Mã Nguồn Quét Camera QR Cũ + Ẩn Ô URL Bên Sinh Viên (`index.html`, `js/schedule-config.js`, `js/student.js`, `css/styles.css`)**:
  * Xóa hoàn toàn thư viện `html5-qrcode.min.js` (~350KB), `<symbol id="ic-qr">`, `#camera-modal-box`, `#qr-reader`, biến `html5QrScanner`, `activeScanPurpose` và các hàm `startCameraScanner()`, `stopCameraScanner()`, `handleScannedQrText()`.
  * Xóa mục `Cài đặt kết nối nâng cao` bên Sinh viên (`#box-advanced-api`, `#inp-onboard-api`, `toggleAdvancedApiBox()`) để sinh viên không bấm nhầm làm lệch link máy chủ, đồng thời vẫn giữ nguyên xử lý link `?onboard=` / `?pair=` (`window.customOnboardApiUrl`) và giữ nguyên mục `Cấu hình đường dẫn kết nối` (`#box-tea-api-advanced`) cho Giảng viên.
* **Tự Động Đẩy Code & Deploy Google Apps Script Tại Chỗ (`appscript-deploy`)**:
  * Tích hợp công cụ tự động hóa `@google/clasp` (`.agent/skills/appscript-deploy/scripts/deploy-appscript.js`) kết nối trực tiếp với Script ID `1KL0rnBXXhflTa1ErNuKt461lVxyX7gKx80qWq9V_VFrVGeN82jzuKKnF` và khóa cứng Deployment ID `AKfycbyzXVAiaDpcvV4e8upgie6-yM_p7GOgjF5RhP3wmii6Hnx4s5xQZaPweZiPtbBYpO8q` để tự động cập nhật `Code.gs` + `Sync.gs` lên phiên bản mới (`New version`) mà không bao giờ làm thay đổi đường dẫn `/exec`.

### Version `v3.7.0` — *Điểm Danh Phiên 2 Kiểm Tra Giữa/Cuối Giờ (`P2`), Bảng Sự Thật `mergeAttendance`, Khóa Chỉ Xem Tab `Kết quả cuối`, Mã PIN Xoay Vòng 10 Giây (`PIN_10S` + `clockOffset` + `PIN_GRACE_MS` + `Pin_Check_Log`) & Xuất 3 Cột Sheet (`P1 / P2 / Chốt`)*
* **Hàm Hợp Nhất Điểm Danh 2 Phiên Chuẩn Bảng Sự Thật (`mergeAttendance(p1, p2, p2Opened)` trong `code3.7.0.text`, `sync.txt`, `js/schedule-config.js`)**:
  * **Không mở Phiên 2 (`p2Opened === false`)**: Giữ nguyên 100% kết quả Phiên 1 (`P -> P`, `L -> L`, `E -> E`, `- -> -`).
  * **Có mở Phiên 2 (`p2Opened === true`)**:
    * `P1 = P` + `P2 = P` $\rightarrow$ **`P`**; `P1 = P` + `P2 = -` $\rightarrow$ **`-`** (trốn tiết về sớm).
    * `P1 = L` + `P2 = P` $\rightarrow$ **`L`**; `P1 = L` + `P2 = -` $\rightarrow$ **`-`** (đi trễ & bỏ về sớm).
    * `P1 = -` + `P2 = P` $\rightarrow$ **`L`** (vắng P1 nhưng có mặt P2 $\rightarrow$ tính Đi trễ `L`); `P1 = -` + `P2 = -` $\rightarrow$ **`-`**.
    * `P1 = E` (hoặc `P2 = E`) $\rightarrow$ **`E`** (giữ nguyên Có phép bất kể P2).
    * Phiên 2 chỉ xét sự có mặt (quét/bấm ở P2 đều tính là có mặt P2). Điểm danh thủ công của Giảng viên ở P1 (hiện `HH:mm (m)`) tách biệt hoàn toàn theo phiên (`p1Manual` vs. `p2Manual`), không tự động tính là có mặt ở P2.
* **Thanh Gạt 3 Chế Độ (`Phiên 1` | `Phiên 2` | `Kết quả cuối (Chốt)`) & Khóa Chỉ Xem Ở Tab `Kết quả cuối` (`index.html`, `js/teacher.js`, `css/styles.css`)**:
  * Tại tab **`Kết quả cuối (Chốt)`**, các nút `[P][L][E][-]` bị khóa (`disabled`, chỉ hiển thị kết quả tính bởi `mergeAttendance`), bỏ hoàn toàn cơ chế tự điền ngược `P1/P2`.
  * Muốn chấm tay hoặc sửa, Giảng viên chuyển sang tab **`Phiên 1`** hoặc **`Phiên 2`** để bấm (`HH:mm (m)`).
  * **Chặn xung đột với `"Mở lại 5 phút"` (`REOPEN_5M`) của P1**: Khi P2 đã mở (đang mở hoặc đã đóng) trong buổi đó (`round2OpenedToday === true`), hệ thống khóa nút `REOPEN_5M` của P1 trên cả Backend (`ERR_REOPEN_BLOCKED_BY_P2`) và Giao diện (`"Mở lại 5p (Khóa: Đã mở P2)"`). Nếu P1 mở lại trước khi P2 mở lần đầu thì hoạt động bình thường.
* **Thanh Mở Phiên 2 Ngữ Cảnh Ở Ngoài & Mã PIN 10 Giây (`PIN_10S`) (`code3.7.0.text`, `js/teacher.js`, `js/student.js`)**:
  * Ngay khi Phiên 1 vừa đóng trong ngày, hiện thanh thao tác Phiên 2 (`#tea-round2-action-bar`: `[ Mở Phiên 2 (1-Chạm GPS) ]` + `[ Mở Phiên 2 + Mã PIN 10s ]`) ngay bên ngoài khung điều khiển chính.
  * **Đồng bộ giờ (`clockOffset`)**: Khi màn hình PIN trên máy giảng viên bật, gọi Server lấy `serverNowMs` 1 lần, tính `clockOffset = serverNowMs - Date.now()` (bù nửa RTT) và hiệu chỉnh lại mỗi 60 giây.
  * **Hằng số `PIN_GRACE_MS = 1500` & Sheet nhật ký `Pin_Check_Log`**: Khai báo `PIN_GRACE_MS = 1500` ở đầu file `code3.7.0.text`, trả mã lỗi riêng `PIN_EXPIRED` / `PIN_WRONG` (giữ nguyên tọa độ GPS đã khóa trên máy sinh viên để nhập lại ngay, không tính là điểm danh thất bại), ghi log từng lần kiểm PIN vào Sheet `Pin_Check_Log` (`Server_Bucket`, `Student_Bucket`, `Delta_Ms`, `Grace_Ms`, `Result`), và hỗ trợ nút `"Chuyển về 1-Chạm (Không PIN)"` ngay giữa phiên (`SET_QR_MODE -> STATIC`).
* **Danh Sách Gọi Ngẫu Nhiên & Nút Sao Chép Đọc Chung Từ `Kết quả cuối` (`js/schedule-config.js`, `js/teacher.js`)**:
  * Cả `Gọi ngẫu nhiên` và nút `Sao chép DS` đều đọc từ hàm dùng chung `getFinalPresentStudentsPool(roster, round2Opened)`: lấy sinh viên có `Kết quả cuối` là `P` hoặc `L`, loại trừ `"-"` (và `"E"`).
* **Xuất 3 Cột Trên Bảng Điểm Danh Khi Có Phiên 2 (`code3.7.0.text`, `sync.txt`)**:
  * Buổi chỉ mở P1 ghi 1 cột `dd/MM/yyyy`; buổi có mở P2 ghi 3 cột `dd/MM/yyyy (P1)`, `dd/MM/yyyy (P2)` (cột phụ nền xám nhạt) và `dd/MM/yyyy (Chốt)` (cột chính thức dùng để tính điểm chuyên cần và đồng bộ sang sổ điểm gốc).

### Version `v3.6.6` — *Sắp Xếp Danh Sách Sinh Viên Chuẩn Tiếng Việt `A -> Z` (Theo Tên Chính) & Sửa Nút `"Mở lại 5 phút"` (`REOPEN_5M`) Chỉ Mở Đúng 5 Phút Không Còn 55 Phút Đuôi `Late`*
* **Sắp Xếp Danh Sách Sinh Viên Chuẩn Tiếng Việt `A -> Z` (`js/teacher.js`, `code3.6.6.text`)**:
  * Khắc phục triệt để hiện tượng hàm `Object.values(rosterMap)` của JavaScript tự động xếp các key số nguyên 8 chữ số (`MSSV`) theo thứ tự số từ nhỏ đến lớn.
  * Bổ sung bộ so sánh tiếng Việt `compareStudentsVietnameseAZ` (trên cả Frontend `applyTeacherState` và Backend `handleTeacherGetState`) tự động tách từ cuối cùng làm **Tên chính** (`Tên chính` $\rightarrow$ `Họ và tên đệm` $\rightarrow$ `MSSV`, hỗ trợ đầy đủ bảng chữ cái và dấu tiếng Việt `localeCompare(..., 'vi')`).
* **Sửa Nút `"Mở lại 5 phút"` (`REOPEN_5M`) Chỉ Mở Đúng 5 Phút — Bỏ Hẳn 55 Phút Đuôi `Late` (`code3.6.6.text`, `js/teacher.js`)**:
  * Tại `handleTeacherControlSession` (`code3.6.6.text`), đặt `newPresent = nowMs + 5 * 60 * 1000` và `newClose = newPresent`, bỏ hoàn toàn phần cộng nối đuôi `+ cfg.lateMins` (`55–60 phút` Đi trễ).
  * Bổ sung cơ chế khóa trần `reopen5mCapBySession` ngay trên Frontend (`js/teacher.js`): khi bấm `"Mở lại 5 phút"`, đồng hồ chỉ đếm ngược đúng `05:00 -> 00:00` và tự động gửi lệnh đóng phiên (`CLOSE_NOW`) ngay khi hết 5 phút (đảm bảo hoạt động chuẩn ngay cả khi Google Sheet chưa kịp Deploy lại `Code.gs`).

### Version `v3.6.5` — *Khắc Phục Triệt Để Lỗi iOS Safari Đã Cấp Quyền Vị Trí Nhưng Không Điểm Danh Được Trong Phòng Kín: Đệm Nối 15 Giây Giữa Nút Kiểm Tra GPS & Điểm Danh, Fallback Wi-Fi/4G Trong Nhà (`enableHighAccuracy: false`), Gộp Luồng GPS Nhập MSSV & Chỉ Dẫn Công Tắc Kép iPhone*
* **Fallback Định vị Wi-Fi/4G Trong Phòng Kín & Nhận Ngay Tọa Độ `<= 100m` (`js/schedule-config.js`)**:
  * Tinh chỉnh `acquireLiveHighAccuracyGps(4500, 2500, 100)`: ngay khi lấy được tọa độ thực tế có sai số `<= 100m` (đủ chuẩn điểm danh), hệ thống trả kết quả ngay lập tức mà không mở thêm `watchPosition` giữ máy chờ thêm `3.5 giây`.
  * Sửa nhánh dự phòng `catch (err1)` trong `getAccuratePosition()` (`dòng 1358`) từ `{ enableHighAccuracy: true, timeout: 6000, maximumAge: 0 }` sang **`{ enableHighAccuracy: false, timeout: 4500, maximumAge: 0 }`**: khi trần bê tông cản sóng vệ tinh, iOS CoreLocation lập tức chuyển sang định vị hỗn hợp Wi-Fi / 4G thời gian thực (`maximumAge: 0`, không lưu tọa độ cũ) lấy tọa độ trong `~0.5 giây` thay vì treo 14 giây rồi báo lỗi.
* **Khớp Nối Thông Minh 15 Giây (`window.lastVerifiedLiveGps`) Giữa Nút `"Kiểm tra GPS"` / Nhập MSSV và Nút `"ĐIỂM DANH NGAY"` (`js/schedule-config.js`, `js/student.js`)**:
  * Khi sinh viên vừa bấm **`"Kiểm tra GPS"` (`#btn-check-gps`)** báo xanh (`<= 100m`) hoặc vừa nhập MSSV lần đầu (`submitStudentOnboarding`), tọa độ vừa lấy được giữ trong biến tạm có hạn dùng đúng **15 giây (`15,000ms`)**. Khi bấm **`"ĐIỂM DANH NGAY"`** trong vòng 15 giây đó, hệ thống gửi điểm danh ngay trong `0.01 giây` mà không gọi chồng lệnh GPS lần 2 làm kẹt cầu nối CoreLocation của Safari. Giữ nguyên 100% chuẩn chống gian lận trên Backend (bán kính `100m`, bù sai số tối đa `50m`, tự hủy hoàn toàn sau 15 giây).
* **Tách Bạch Lỗi Quyền Trình Duyệt (`code = 1`) Với Lỗi Mất Sóng Phòng Kín (`code = 2, 3`) & Chỉ Dẫn "Công Tắc Kép" iPhone (`js/schedule-config.js`, `js/student.js`)**:
  * Khi `code === 1` trên iOS: hướng dẫn rõ cả 2 tầng quyền (**Thanh địa chỉ Safari `••• / AA`** và **`Cài đặt iPhone -> Quyền riêng tư & Bảo mật -> Dịch vụ định vị -> Trang web Safari -> Khi dùng ứng dụng + Bật Vị trí chính xác`**).
  * Khi `code === 2, 3`: báo rõ điện thoại chưa bắt được sóng định vị trong phòng và nhắc bật biểu tượng **Wi-Fi + Dịch vụ định vị**.
  * Sửa điều kiện kiểm tra mã `ERR_LOCATION_OUT_OF_RANGE` tại `js/student.js` để xung Đỏ trên nút Điểm danh hiển thị đúng chữ `"NGOÀI BÁN KÍNH PHÒNG HỌC"`.

### Version `v3.6.4` — *Tự Động Reset Giao Diện Phiên Điểm Danh Sang Ngày Mới (Cô Lập Buổi Cũ & Giữ Kết Quả Buổi Đã Đóng Trong Ngày), Khóa Cố Định Nút Điểm Danh Sinh Viên Hôm Nay (`P` Xanh / `L` Vàng) & Đồng Bộ Hệ Thống `Pulse to Confirm` (`code3.6.4.text`)*
* **Tự Động Reset Giao Diện Phiên Điểm Danh Khi Sang Ngày Học Mới & Bảo Vệ Dữ Liệu Buổi Cũ (`code3.6.4.text`, `js/teacher.js`)**:
  * **Tự động làm mới khi mở lớp vào ngày mới**: Khi Giảng viên mở giao diện một lớp vào **ngày mới** mà hôm nay chưa mở phiên nào (ví dụ: thứ Sáu `06/11` mở lớp `002` có phiên gần nhất vào thứ Hai `02/11`), cả `handleTeacherGetState` (Backend) và `applyTeacherState` (Frontend) tự động cô lập phiên cũ khỏi bảng điều khiển trực tiếp:
    * Hiển thị nhãn **`CHƯA MỞ PHIÊN HÔM NAY`**, đưa bộ đếm trực tiếp về `0 / N Có mặt` (`P: 0 | L: 0 | A: N | E: 0`), và xóa sạch màu nút `P / L / E`, giờ chấm, khoảng cách của buổi cũ trên danh sách sinh viên để giao diện sẵn sàng cho buổi học mới.
    * Khóa mờ (`disabled`) 4 nút điều khiển phiên (`+2 Phút`, `Mở lại 5 phút`, `Hủy phiên nhầm`, `Đóng phiên`) và chặn bảo vệ ngay trong `handleTeacherControlSession` & `handleTeacherManualMark` trên Backend để Giảng viên **không bao giờ** bấm nhầm làm sửa/xóa dữ liệu của buổi thứ Hai.
    * Bảo toàn **100%** lịch sử và tiến độ của các buổi trước trên thanh **`Tiến độ học phần`** và trong hộp thoại **`"Lịch sử"` (Lịch tháng)**.
  * **Giữ nguyên kết quả trên màn hình khi phiên HÔM NAY vừa kết thúc**: Khi phiên điểm danh mở **trong ngày hôm nay** kết thúc hoặc được bấm đóng (`!ses.isOpen && sesDayKey === getTodayDateKey()`), hiển thị nhãn **`ĐÃ ĐÓNG PHIÊN HÔM NAY`**, chỉ khóa nút `#btn-tea-close` (`Đóng phiên`) và **giữ nguyên danh sách `P / L / E` của ca học hôm nay trên màn hình** để Giảng viên tiếp tục `Gọi ngẫu nhiên`, `Chia nhóm`, `Mở lại 5 phút` hoặc chấm trễ `L` bổ sung.
* **Khóa Cố Định Nút Điểm Danh Sinh Viên Sau Khi Đã Ghi Nhận Trong Ngày (`#btn-start-checkin` trong `js/student.js`, `css/styles.css`)**:
  * Ngay sau khi sinh viên điểm danh thành công (**`P`** hoặc **`L`**) cho một môn trong ngày hôm nay (`cc_receipt_<classId>_<todayKey>` hoặc có bản ghi `P`/`L` hôm nay trong lịch sử máy), hàm `syncStudentCheckInButtonState(classId, animatePulse)` **lưu giữ và khóa cố định nút `#btn-start-checkin` (`disabled = true`) suốt ngày hôm đó cho môn học này**, không trả về nút `"ĐIỂM DANH NGAY"` và không cho bấm lại:
    * **Có mặt (`P`)**: Nút giữ nguyên nền **Xanh lá (`.btn-checkin-done-P`)**, biểu tượng dấu tích SVG và dòng chữ **`ĐÃ ĐIỂM DANH CÓ MẶT (P) • HH:mm`**.
    * **Đi trễ (`L`)**: Nút giữ nguyên nền **Màu Vàng (`.btn-checkin-done-L`)**, biểu tượng đồng hồ SVG và dòng chữ **`ĐÃ GHI NHẬN ĐI TRỄ (L) • HH:mm`**.
  * Khi sinh viên đổi dropdown (`#sel-student-class`) sang môn học khác thuộc ca sau chưa điểm danh hôm nay, nút tự động mở khóa lại về `"ĐIỂM DANH NGAY"` cho môn mới.
  * Ẩn bỏ khung biên nhận phụ (`#student-today-receipt`) bên dưới để giao diện gọn gàng tuyệt đối vì chính nút lớn đã đóng vai trò là thẻ xác nhận trạng thái + giờ điểm danh.
* **Đồng Bộ Hệ Thống Xung Nhịp `Pulse to Confirm` Trên Cả Giao Diện Sinh Viên & Giảng Viên (`css/styles.css`, `js/schedule-config.js`, `js/student.js`, `js/teacher.js`)**:
  * Mở rộng `pulseButtonConfirm()` thêm biến thể **`'danger'` (`@keyframes ccsPulseRed`, `.btn-pulse-danger` + icon dấu X tròn)** và **`'neutral'` (`.btn-pulse-neutral` phản hồi xúc giác nhẹ)**, khắc phục triệt để lỗi mờ nút (`opacity: 1 !important`) và lỗi cắt nét icon SVG khi phát xung.
  * **Phản hồi Đỏ khi Sinh viên điểm danh thất bại**: Phát xung Đỏ (`'danger'` — `PHIÊN ĐÃ ĐÓNG`, `NGOÀI PHẠM VI PHÒNG HỌC`, `KHÔNG THỂ GỬI DỮ LIỆU`) trong `1150ms` khi bị từ chối, sau đó mở khóa lại sau `3 giây` để sinh viên bấm thử lại.
  * **Chuẩn hóa màu xung nhịp theo ngữ nghĩa bên Giảng viên**: Đổi xung của 2 nút `#btn-tea-close` (`Đóng phiên` $\rightarrow$ `ĐÃ ĐÓNG PHIÊN`) và `#btn-tea-cancel-mistaken` (`Hủy phiên nhầm` $\rightarrow$ `ĐÃ HỦY PHIÊN NHẦM`) từ Xanh lá sang **Đỏ (`'danger'`)**; bổ sung xung Xanh lá (`ĐÃ MỞ KHÓA`) cho nút `Mở khóa` thiết bị trên từng dòng sinh viên (`teacherResetStudentDevice`); bổ sung xung Xanh/Vàng cho nút `#btn-reg-gate-toggle` (`ĐK thiết bị: MỞ / KHÓA`); và bổ sung xung phản hồi cho các nút trong hộp thoại Gọi ngẫu nhiên (`Gọi tiếp` / `ĐÃ HỦY ĐIỂM DANH`) & Chia nhóm (`Trộn lại` / `ĐÃ GỬI NHÓM`).

### Version `v3.6.3` — *Hiệu Ứng `Pulse to Confirm` (Điểm Danh `P` Xanh / `L` Vàng + Mở Phiên & Điểm Danh Thủ Công `P/L/E/-` Của Giảng Viên), Walkthrough Cảnh Báo Gọn Chặn Zalo & Trình Quét Mã Apple + Dọn Dẹp Backend*
* **Hiệu Ứng Xung Nhịp Xác Nhận (`Pulse to Confirm`) Cho Các Nút Quan Trọng Của Sinh Viên & Giảng Viên (`css/styles.css`, `js/schedule-config.js`, `js/student.js`, `js/teacher.js`)**:
  * Bổ sung hàm `pulseButtonConfirm` với viền sáng mảnh sát nút (`3px–5px` `@keyframes ccsPulseGreen`, `ccsPulseAmber`, `ccsPulseOrange`, `ccsPulseSlate`) và nét vẽ SVG tự động (`@keyframes ccsCheckDraw`):
    * **Nút Điểm danh Sinh viên (`#btn-start-checkin`)**: Phát xung **Xanh lá (`#16a34a`, `.btn-pulse-success` + dấu tích SVG)** khi điểm danh **Có mặt đúng giờ (`P` — `ĐÃ ĐIỂM DANH CÓ MẶT`)**, và phát xung **Màu Vàng (`#eab308`, `.btn-pulse-warn` + đồng hồ SVG)** khi điểm danh **Đi trễ (`L` — `ĐÃ GHI NHẬN ĐI TRỄ`)**.
    * **Nút Kiểm tra GPS (`#btn-check-gps`), Liên kết MSSV (`#btn-submit-onboard`) & Sao chép link (`#btn-copy-browser-url`)**: Phát xung xanh xác nhận tức thì (`GPS TỐT (±Xm)`, `ĐÃ LIÊN KẾT THIẾT BỊ`, `ĐÃ CHÉP LINK — DÁN VÀO SAFARI / CHROME`) hoặc phát xung vàng (`SAI SỐ (±Xm)`) khi sai số lớn hơn `100m`.
    * **Nút Mở phiên điểm danh (`#btn-tea-confirm-open` & `#btn-tea-open-trigger`), Điều khiển phiên (`+2 Phút`, `Mở lại 5 phút`, `Đóng phiên`), Đăng nhập (`#btn-tea-login`) & Đồng bộ bảng điểm (`#btn-tea-rebuild-sheet`)**: Phát xung xanh xác nhận khi mở phiên thành công (`ĐÃ MỞ PHIÊN ĐIỂM DANH`).
    * **Các nút Điểm danh Thủ công của Giảng viên (`P / L / E / -` trên cả Danh sách lớp trực tiếp & Hộp thoại Lịch sử buổi cũ)**: Phát xung viền `0.01s` theo đúng màu trạng thái (`P` Xanh lá `.mark-pulse-P`, `L` Vàng `.mark-pulse-L`, `E` Cam `.mark-pulse-E`, `-` Xám `.mark-pulse-dash`) thông qua `lastPulsedManualMark`.
* **Walkthrough Cảnh Báo Siêu Gọn Cho Điện Thoại Chặn Zalo/Messenger & Trình Quét Mã Của Apple (`index.html`, `js/schedule-config.js`, `js/student.js`, `css/styles.css`)**:
  * Nâng cấp `evaluateStudentAntiCheat()` nhận diện riêng **Trình duyệt nhúng Zalo/Messenger (`ZALO_SOCIAL`)** và **Trình quét mã QR trong Control Center của iPhone (`APPLE_CODE_SCANNER` — tự xóa trắng `localStorage` ngay khi đóng làm sinh viên bị khóa thiết bị ở buổi học sau)**.
  * Đặt khung nhắc 2 dòng siêu gọn (`#onboard-compact-rules`) ngay trên thẻ Thông tin Sinh viên để cả sinh viên mới lẫn sinh viên đã liên kết máy đều nhìn thấy ngay, và tinh giản hộp cảnh báo `#ios-install-banner` xuống 1 dòng tiêu đề + 2 bước ngắn + nút `Chép link` / `Mở trình duyệt`.
* **Dọn Dẹp & Tối Ưu Mã Nguồn Backend Giữ Nguyên 100% Hành Vi (`code3.6.0.text` & `sync.txt`)**:
  * Rút gọn header, xóa các khóa cache dư thừa (`ROSTER_MAP_`, `SES_OPEN_`, biến `gpsAcc`), đồng bộ khóa cache `CLASS_ATT_STATS_V36_`, và gộp các đoạn code lặp thành hàm dùng chung trong `code3.6.0.text` (`invalidateSessionCaches_`, `ensureSheetWithHeaders_`, `normalizeDashboardBaseUrl_`, `resetFailedAuthCounterIfNeeded_`, `getEnrolledStudentsMap_`) và `sync.txt` (`collectMasterClassStudentIds_`, `partitionAndRewriteSheetByClassCol_`, `extractRowStudentIdAndName_`, `isStudentRowHighlightedRed_`, `buildAttendanceUndoEntry_`, `scanSheetDateColumns_`, `mergeAndSaveClassSessionDates_`).

### Version `v3.6.2` — *Tinh Gọn Thanh Tiến Độ Học Phần, Chọn Buổi Thuần Bằng Lịch Tháng & Đổi Vị Trí Nút Đóng Phiên / Hủy Phiên Nhầm*
* **Hoán Đổi Vị Trí 2 Nút `"Hủy phiên nhầm"` và `"Đóng phiên"` (`index.html`)**:
  * Đổi vị trí hiển thị để nút **`"Hủy phiên nhầm"`** (`#btn-tea-cancel-mistaken`) đứng trước và nút **`"Đóng phiên"`** nằm ở ngoài cùng bên phải (`+2 Phút` $\rightarrow$ `Mở lại 5 phút` $\rightarrow$ `Hủy phiên nhầm` $\rightarrow$ `Đóng phiên`). Giữ nguyên 100% chức năng, hàm xử lý (`promptCancelMistakenSession()` / `teacherControlSession('CLOSE_NOW')`), màu sắc và hộp thoại xác nhận của từng nút.
* **Tinh Gọn Thanh Tiến Độ Học Phần Phía Trên (`js/teacher.js` & `css/styles.css`)**:
  * Bỏ nút **`"Lịch tháng"`** (`.btn-strip-cal`, trùng chức năng với nút `"Lịch sử"` ở dưới) và bỏ thanh cuộn ngang các buổi (`.course-progress-chips`) ở Panel 1; chỉ hiển thị gọn duy nhất thanh tiến độ học phần (`Tiến độ học phần: X / Y buổi`) trên 1 dòng.
* **Chọn Buổi Học Trực Tiếp Bằng Lịch Tháng Trong Hộp Thoại `"Lịch sử"` (`js/teacher.js`)**:
  * Bỏ thanh dropdown chọn buổi (`#sel-hist-date`) và thanh ngang chọn buổi (`.hist-quick-pills-row`) trong hộp thoại `openAttendanceHistoryManagerModal()`; chuyển sang lưu trạng thái ngày đang chọn qua biến `historyModalSelectedDayKey` để Giảng viên chọn buổi trực tiếp bằng cách bấm vào các ô ngày trên **Lịch tháng** (`.hist-cal-grid`).
* **Bổ Sung Quy Tắc Demo Giao Diện Bằng Ảnh Sản Phẩm (`.agent/rules/ui-demo-preview.md` & `RULES.md`)**:
  * Chuẩn hóa quy trình chạy bản sao cô lập `/tmp/ccs-demo` và chụp ảnh sản phẩm độ phân giải cao (`2x Retina` qua Headless Chromium) gửi duyệt trực quan trước khi sửa mã nguồn chính.

### Version `v3.6.1` — *Lịch Điểm Danh Tháng Trực Quan, Thanh Tiến Độ Học Phần, Xác Nhận Mở Phiên Dạy Bù & Hủy Phiên Mở Nhầm*
* **Lịch Tháng Điểm Danh Trực Quan & Đồng Bộ Lịch Sử (`js/teacher.js`, `sync.txt`, `code3.6.0.text`)**:
  * Tích hợp lịch tháng trực quan (`renderHistoryCalendarWidget`) trong hộp thoại **`"Lịch sử"`**, thanh tiến độ học phần (`#tea-course-progress-strip`), hộp kiểm xác nhận mở phiên dạy bù ngoài lịch thường kỳ (`#chk-confirm-makeup-session`) và nút **`"Hủy phiên nhầm"`** (`CANCEL_MISTAKEN_SESSION`) giúp xóa phiên vừa mở nhầm trong ngày mà không tính vắng sinh viên.

### Version `v3.6.0` — *Tính Điểm Chuyên Cần Chuẩn & Cảnh Báo `CẤM THI` Trên Giao Diện Sinh Viên, Gộp Phiên Trùng Ngày & Lọc Phiên Nháp, Tùy Biến `Có Phép (E)` + Nhận Diện Mọi Sắc Cam/Vàng/Đỏ (`sync.txt`), Duyệt Phép Buổi Cũ, Gọi Ngẫu Nhiên Không Lặp & Chia Nhóm Thảo Luận Tức Thì*
* **Tính Điểm Chuyên Cần Chính Thức (Thang `10.0`), Cảnh Báo Sát Nút & Hiển Thị `CẤM THI` Trên Giao Diện Sinh Viên (`code3.6.0.text`, `js/student.js`, `css/styles.css`)**:
  * Áp dụng chính thức bộ quy tắc tính điểm chuyên cần và xét cấm thi (chỉ tô màu và hiển thị trên **Giao diện Sinh viên**, giữ nguyên sự gọn gàng cho giao diện Giảng viên):
    * **Điểm gốc ban đầu**: `10.0 điểm`.
    * **Vắng không phép (`-` / dấu `x` / `A`)**: Trừ `1.0 điểm/buổi`, tính `1.0 dấu x`.
    * **Đi học trễ (`L` / Ô màu vàng)**: Trừ `0.5 điểm/buổi`, không tính vào số dấu `x` vắng (`0x`).
    * **Vắng có phép (`E` / Ô màu cam)**: Trừ `0.5 điểm/buổi` và tính `0.5 dấu x quy đổi` (`2` buổi vắng có phép = `1` dấu `x`).
    * **Công thức**: $\text{Tổng\_x\_quy\_đổi} = \text{Số\_dấu\_x} + (\text{Số\_ô\_cam} \times 0.5)$ và $\text{Điểm\_còn\_lại} = 10.0 - (\text{Số\_dấu\_x} \times 1.0) - (\text{Số\_ô\_vàng} \times 0.5) - (\text{Số\_ô\_cam} \times 0.5)$.
  * **3 Mức Hiển Thị Trực Quan Trên Điện Thoại Sinh Viên**:
    * **Cấm thi ngay (`examStatus = 'BAN'` — Giao diện Đỏ đậm `#dc2626` + Nhãn `CẤM THI`)**: Khi $\text{Tổng\_x\_quy\_đổi} > 6.0$ (từ `6.5x` trở lên) **HOẶC** $\text{Điểm\_còn\_lại} < 0.0$ (từ `-0.5đ` trở xuống) **HOẶC** khi thông tin sinh viên (`STT`, `MSSV`, `Họ tên`) được Giảng viên tô nền đỏ/chữ đỏ thủ công trên Sheet. *(Lưu ý: Nếu $\le 6.0\text{x}$ và $\ge 0.0\text{đ}$ thì vẫn được thi).*
    * **Cảnh báo sát nút (`examStatus = 'WARN'` — Giao diện Đỏ nhạt `#fef2f2` + Dòng cảnh báo)**: Khi chưa bị cấm thi nhưng $\text{Tổng\_x\_quy\_đổi}$ từ `5.5` đến `6.0` **HOẶC** $\text{Điểm\_còn\_lại}$ từ `0.0` đến `1.0` điểm.
* **Gộp Các Phiên Điểm Danh Trùng Ngày & Tự Động Lọc Phiên Mở Nháp (`code3.6.0.text` & `sync.txt`)**:
  * **1 Ngày = 1 Buổi học = 1 Cột trên Sheet**: Khi Giảng viên mở 2+ phiên trong cùng 1 ngày cho cùng 1 lớp, hệ thống tự động gộp lại thành **1 buổi học duy nhất** (`buildGroupedClassDayRecords_`), tự động xóa các cột trùng dư thừa trên tab lớp của Master Sheet (`rebuildSingleClassGrid`) và gộp lịch sử theo ngày (`dayKey` `yyyy-MM-dd`) trên cả Sheet và điện thoại sinh viên.
  * **Lọc bỏ phiên mở thử (`0` sinh viên điểm danh)**: Các phiên đã đóng mà cả lớp có `0` lượt điểm danh (`P = 0, L = 0, E = 0, TEACHER_MANUAL = 0`) được tự động bỏ qua, không bao giờ tính vắng oan cho sinh viên.
  * **Bảo vệ trạng thái `P / E / L` khi mở phiên 2 trong ngày**: Thao tác chỉnh tay của Giảng viên (`TEACHER_MANUAL`) luôn có hiệu lực cao nhất theo thứ tự thời gian, trong khi lệnh tự động quét vắng (`AUTO_SWEEP` `-`) của phiên mở lần 2 trong ngày không bao giờ đè mất chữ `P / E / L` mà sinh viên đã điểm danh ở phiên 1.
* **Tùy Biến Ký Hiệu `Vắng Có Phép (E)` & Nhận Diện Thông Minh Mọi Sắc Thái Màu Cam / Vàng / Đỏ (`sync.txt` & `code3.6.0.text`)**:
  * Bổ sung dòng cấu hình **`Excused (E)`** (`excusedText`, `excusedBg`) vào bảng **`⚙️ 5. Attendance Mark Settings` (`openAttendanceStyleDialog`)** trong `sync.txt` để mọi giảng viên đều có thể tự customize theo quy ước riêng (Preset `CENTER`: chữ trống + nền cam `#ff9900`; Preset `PLA`: chữ `'E'` + nền cam `#ff9900`; hoặc `CUSTOM` tự chọn).
  * Bổ sung bộ phân tích dải màu `classifySheetCellColor_` nhận diện thông minh **tất cả các sắc thái màu Cam** (`#ff9900`, `#f6b26b`, `#f9cb9c`, `#fce5cd`, `#e69138`, `#ffa500`, `#ffc000`... hoặc dải Hue $17^\circ\text{–}46^\circ$) là `Vắng có phép (E)`, **mọi sắc thái màu Vàng** (`#ffff00`, `#fff2cc`, `#ffe599`, `#ffd966`, `#f1c232`... hoặc dải Hue $47^\circ\text{–}69^\circ$) là `Đi trễ (L)`, và **mọi sắc thái màu Đỏ** (`#ff0000`, `#e06666`, `#ea9999`, `#f4cccc`, `#cc0000`... hoặc dải Hue $\le 16^\circ$ / $\ge 342^\circ$ trên ô `STT / MSSV / Họ tên`) là `Cấm thi thủ công` (`QR_MANUAL_EXAM_BAN_MAP`).
* **Nút `"Lịch sử"` Chỉnh Sửa Điểm Danh & Duyệt Phép (`E`) Buổi Học Trước Có Xác Nhận (`js/teacher.js` & `code3.6.0.text`)**:
  * Giữ nguyên từng dòng sinh viên gọn gàng như cũ và bổ sung nút **`"Lịch sử"`** riêng (nền xanh nhạt nổi bật nằm chung hàng với `Tất cả / Có mặt / Vắng / Nghi vấn`). Khi bấm vào sẽ mở hộp thoại `openAttendanceHistoryManagerModal()` hỗ trợ **Chọn ngày điểm danh (`dd/MM/yyyy`)** kết hợp **Thanh tìm kiếm họ tên/MSSV sinh viên**, và luôn **hỏi xác nhận nội tuyến** (`Xác nhận đổi ngày ...: - -> E?`) trước khi ghi xuống Google Sheet.
* **Nâng Cấp Gọi Tên Ngẫu Nhiên (`Shuffle Bag`) & Chia Nhóm Thảo Luận Tức Thì (`js/teacher.js`, `js/student.js`, `index.html`)**:
  * **Gọi ngẫu nhiên không lặp & Bảo mật MSSV trên máy chiếu**: Tự động lưu danh sách sinh viên đã được gọi trong buổi (`Shuffle Bag`) để không gọi trùng lại cho đến khi gọi hết lớp; ẩn hoàn toàn MSSV trên bảng chiếu (chỉ kèm `(***123)` nếu trong lớp có 2 bạn trùng khít họ tên); bổ sung nút **`"Gọi tiếp"`** ngay bên trong hộp thoại cạnh nút **`"Hủy & Khóa (-)"`** (tuyệt đối không dùng icon AI/emoji).
  * **Chia nhóm thảo luận tức thì (`Chia nhóm`)**: Tự động lọc danh sách sinh viên đang có mặt (`P` + `L`, hoặc toàn bộ lớp nếu chưa mở phiên) để chia thành các nhóm `2, 3, 4, 5` người trong `0ms`, hỗ trợ bấm **`"Trộn lại"`** và nút **`"Gửi nhóm về ĐT Sinh viên"`** (`TEACHER_PUBLISH_GROUPS` lưu trên `CacheService`) để mỗi sinh viên nhìn thấy ngay số Nhóm và tên các thành viên cùng nhóm trên điện thoại (`#stu-group-card`).
* **Xuất File Quy Tắc Hệ Thống Độc Lập (`RULES.md`)**: Tổng hợp đầy đủ toàn bộ quy tắc thời gian, bán kính GPS, chống gian lận, công thức tính điểm chuyên cần & xét cấm thi ra file [`RULES.md`](RULES.md) để dễ dàng kiểm chứng.

### Version `v3.5.1` — *Đồng Bộ Tên Kho Lưu Trữ GitHub & Đường Dẫn Web Chính Thức (`tntrung8321/ccs` & `https://tntrung8321.github.io/ccs/`) Kèm Chuyển Hướng Tự Động Từ Link Cũ*
* **Đồng Bộ Tên Repository GitHub & Đường Dẫn GitHub Pages (`tntrung8321/ccs`)**:
  * Đổi tên kho mã nguồn GitHub chính thức từ `tntrung8321/ClassCheck-GPS` sang **`tntrung8321/ccs`** (`https://github.com/tntrung8321/ccs`) và đồng bộ địa chỉ web điểm danh GitHub Pages thành **`https://tntrung8321.github.io/ccs/`** ngắn gọn, đồng nhất với tên dự án **CCS — ClassCheck System**.
  * Do bộ nhớ `localStorage` của trình duyệt gắn theo tên miền gốc (`https://tntrung8321.github.io`), **100% dữ liệu khóa thiết bị MSSV, lịch sử điểm danh trên điện thoại sinh viên và cấu hình của Giảng viên được giữ nguyên hoàn toàn** khi chuyển sang đường dẫn `/ccs/`.
* **Tự Động Cập Nhật Ô `B5` Trên Google Sheet (`code3.5.1.text`) & Tự Động Chuyển Hướng Link Cũ (`ClassCheck-GPS` $\rightarrow$ `ccs`)**:
  * Nâng cấp `ensureDashboardTab()`, `syncDashboardVersionBadge_()` và `updateDashboardQRs()` trong `code3.5.1.text` để tự động cập nhật đường dẫn mặc định tại ô `B5` (`Frontend Web App URL`) từ `https://tntrung8321.github.io/ClassCheck-GPS/` sang `https://tntrung8321.github.io/ccs/`.
  * Thiết lập kho chuyển hướng chuyên dụng tại địa chỉ cũ `https://tntrung8321.github.io/ClassCheck-GPS/` (`index.html` & `404.html`) tự động chuyển hướng tức thì (`window.location.replace`) sang `https://tntrung8321.github.io/ccs/` và giữ nguyên toàn bộ tham số truy vấn (`?onboard=...`, `?pair=...`), đảm bảo mọi mã QR hoặc dấu trang cũ của sinh viên đều hoạt động trơn tru không bao giờ báo lỗi 404.

### Version `v3.5.0` — *Thanh Chuyên Cần Chuẩn `taste` Tối Giản (`Có mặt / Đi trễ / Có phép / Vắng`), Ngăn Kéo Xem Lịch Sử Điểm Danh Lưu Trực Tiếp Trên Điện Thoại, Điểm Danh Thủ Công Phản Hồi `0.01s` & Tối Ưu `CacheService` Không Tăng Tải Cloud*
* **Thanh Thống Kê Chuyên Cần Chuẩn `taste` Tối Giản & Ngăn Kéo Lịch Sử Điểm Danh Lưu Trên Điện Thoại (`#stu-attendance-summary` + `#stu-att-history-drawer`)**:
  * **Thiết kế `taste` Học thuật Tối giản + Chấm tròn màu `7px` (`.att-dot`)**: Loại bỏ các ô nền đủ màu sặc sỡ để đồng bộ hoàn toàn với khung `#gps-panel` (`background: var(--surface)` `#f8fafc`, `border: 1px solid var(--border)` `#cbd5e1`, `border-radius: 8px`). Hiển thị `Chuyên cần: ● Có mặt: X  ● Đi trễ: Y  ● Có phép: Z  ● Vắng: W` với chữ Slate trung tính, số `tabular-nums` sắc nét và 4 chấm tròn phân biệt trạng thái (đồng bộ cả trên danh sách lớp của Giảng viên):
    * **Có mặt (`P`)**: Chấm Xanh lá (`#16a34a`)
    * **Đi trễ (`L`)**: Chấm Vàng (`#eab308`)
    * **Có phép (`E`)**: **Chấm Màu Cam (`#f97316`; đồng bộ nhãn `.st-E` & nút `.btn-mark-active-E` màu cam `#fff7ed` / `#c2410c` trên bảng Giảng viên)**
    * **Vắng (`A` / `-`)**: Chấm Đỏ (`#dc2626`)
  * **Lưu Lịch Sử Điểm Danh Trên Điện Thoại Sinh Viên & Bấm Mở Xem Chi Tiết Ngày Giờ (`#stu-att-history-drawer` — `0%` Tải Cloud)**:
    * Mỗi lần sinh viên điểm danh xong (`saveTodayStudentReceipt`) hoặc được Giảng viên tích điểm danh (`recordLocalStudentSessionMark`), thông tin buổi học (`{ status, date: "dd/MM/yyyy", time: "HH:mm:ss", ts }`) được lưu thẳng vào bộ nhớ điện thoại sinh viên (`localStorage` `cc_stu_att_marks_<studentId>_<classId>`).
    * Sinh viên chỉ cần **chạm vào khung Chuyên cần (`#stu-attendance-summary`)** là ngăn kéo **Lịch sử điểm danh (`#stu-att-history-drawer`)** sẽ trượt mở ngay bên dưới, liệt kê chi tiết đi học ngày nào, mấy giờ (`dd/MM/yyyy • HH:mm:ss` bên trái + `[Chấm màu 7px] Có mặt / Đi trễ / Có phép / Vắng` bên phải), đồng thời gộp gọn "Biên lai điểm danh hôm nay" vào chung lịch sử này để không còn bị dư 1 hộp biên lai riêng ở cuối màn hình.
  * **Ký Sinh Dữ Liệu (`Piggyback` `0` Request Phụ) & Không Tính Vắng Sớm Khi Phiên Đang Mở**: Số liệu chuyên cần được đính kèm vào gói tin `PING`, `STUDENT_ONBOARD` và `STUDENT_CHECKIN` sẵn có rồi tự động gộp với lịch sử lưu trên máy (`getMergedStudentClassStats`), hiển thị tức thì (`0ms`) kể cả khi mở web ngoài khung giờ học. Khi phiên học hôm nay đang mở (`isOpen === true`), hệ thống chưa cộng buổi đó vào mục `Vắng` trước khi phiên kết thúc.
  * **Loại Bỏ Lặp Khung Hướng Dẫn Mở Quyền Vị Trí**: Khi hộp hướng dẫn `#gps-permission-guide-box` đang hiện (`err.code === 1`), hệ thống tự động ẩn hộp thông báo đỏ `#checkin-inline-status` bên dưới nút `"ĐIỂM DANH NGAY"`, rút gọn câu chữ 2 bước và bỏ nút `"Đã bật xong — Bấm kiểm tra lại GPS"` bị trùng với nút `"Kiểm tra GPS"` ngay phía trên.
* **Tăng Tốc Điểm Danh Thủ Công Của Giảng Viên Lên Tức Thì `0.01s` (`Optimistic UI` cho `P / L / E / -`)**:
  * Nâng cấp `teacherManualMark(studentId, status)` (`js/teacher.js`) áp dụng cơ chế **Phản hồi Tức thì (`Optimistic UI`)**: ngay khoảnh khắc Giảng viên bấm vào nút `P`, `L`, `E` hoặc `-`, nhãn trạng thái của sinh viên (`CÓ MẶT` / `ĐI TRỄ` / `CÓ PHÉP` / `VẮNG`), màu nút đang chọn và bộ đếm tổng trên tiêu đề (`P: X | L: Y | A: Z | E: W`) đổi màu ngay lập tức trong **`0.01 giây`** mà không bắt Giảng viên phải đợi 2–4 giây phản hồi từ Google Sheet; tiến trình lưu xuống Sheet chạy ngầm hoàn toàn ở hậu trường.
  * Bổ sung lớp khóa bảo vệ `pendingManualMarks` (`overlayPendingManualMarksOnRoster`) để trong lúc lệnh lưu đang chạy ngầm, các chu kỳ tự động làm mới `2.5s` không bao giờ ghi đè làm nháy lại trạng thái cũ; nếu rớt mạng thực sự mới hoàn tác và báo lỗi nội tuyến.
* **Tối Ưu Hóa Tốc Độ Backend & Loại Bỏ Đọc/Ghi Google Sheet Dư Thừa (`code3.5.0.text` & `sync.txt`)**:
  * **Loại bỏ lệnh ghi `PropertiesService` dư thừa trên mỗi `2.5s` trong `verifyTeacherToken`**: Ở bản cũ, mỗi lần Giảng viên bấm nút hoặc mỗi chu kỳ `2.5s` tự làm mới, hàm kiểm tra mật khẩu đều gọi `props.setProperty('FAILED_AUTH_COUNT', '0')` và đọc ô `C9` trên bảng `Setup_&_Dashboard` (gây trễ 400–600ms mỗi request). Bản `v3.5.0` đối chiếu mã 6 số trực tiếp trên RAM trước và chỉ ghi `PropertiesService` khi thực sự có số lần nhập sai trước đó cần xóa.
  * **Bộ nhớ đệm RAM `ALL_LATEST_SES_V35`, `SES_ATT_MAP_V35_` & `CLASS_ATT_STATS_V35_`**: Gom việc tra cứu phiên học của toàn bộ 9 lớp vào 1 bộ đệm RAM duy nhất `getAllLatestSessionsMap` (loại bỏ việc quét đi quét lại `Sessions_Log` cho các lớp chưa mở phiên), lưu đệm danh sách điểm danh của phiên đang mở kèm vị trí dòng `rowIndex` (`SES_ATT_MAP_V35_<sessionId>`) giúp thao tác sửa điểm danh thủ công của Giảng viên ghi thẳng vào dòng đích `O(1)` mà không cần đọc lại bảng `Attendance_Log`, và lưu đệm thống kê chuyên cần cả lớp vào `CLASS_ATT_STATS_V35_<classId>` trong 60 giây.
  * **Ghi Hàng Loạt (`Batch Write`) Trong `sync.txt`**: Nâng cấp `updateMasterClassSheet_` trong `sync.txt` gom toàn bộ cột điểm danh buổi học và cột tổng `Total_Present / Total_Late` thành 2 lệnh `.setValues()` thay vì gọi `.setValue()` từng dòng riêng lẻ.

### Version `v3.4.9` — *Hướng Dẫn Mở Quyền Vị Trí Web Ngay Trên Thanh Địa Chỉ (`•••` / `2 Thanh Trượt`) Trong 2 Chạm, Kích Hoạt Hộp Thoại Xin Quyền Tức Thì & Tự Động Nhận Lại GPS Không Cần Tải Lại Trang*
* **Gọi Xin Quyền Vị Trí Đồng Bộ Ngay Trong Cú Chạm Của Sinh Viên (`Synchronous User-Gesture Prompt`)**:
  * Nâng cấp `acquireLiveHighAccuracyGps()` (`js/schedule-config.js`) và `submitStudentOnboarding()` (`js/student.js`) để gọi `navigator.geolocation.getCurrentPosition()` **đồng bộ ngay lập tức tại thời điểm ngón tay sinh viên vừa chạm nút** (`userActivation.isActive`), trước khi chạy các lệnh `await` mạng (`PING` / `STUDENT_ONBOARD`) hoặc chuỗi làm nóng `watchPosition`. Nhờ đó, trình duyệt `Safari` (iPhone) và `Chrome` (Android) luôn bật ngay bảng hỏi hệ thống **"Cho phép trang web truy cập vị trí? (Allow)"** ngay từ lần bấm đầu tiên mà không bị trình duyệt chặn ngầm.
* **Hộp Hướng Dẫn Trực Quan 2 Bước Ngay Trên Thanh Địa Chỉ (`#gps-permission-guide-box`) — Không Cần Mò Vào Cài Đặt Sâu Tìm Tên Web**:
  * Giải quyết triệt để tình huống sinh viên đã bật Vị trí cho app trình duyệt trong Cài đặt máy, nhưng riêng trang web trong trình duyệt lại chưa được cấp quyền hoặc lỡ bấm Từ chối (`err.code === 1`). Thay vì phải mò vào `Cài đặt trình duyệt -> Cài đặt trang web -> Tất cả trang web -> tìm tên web`, hệ thống tự động hiện khung hướng dẫn `#gps-permission-guide-box` nhận diện đúng dòng máy để mở quyền ngay tại thanh địa chỉ chỉ với 2 chạm:
    * **iPhone (`Safari` iOS 18+ / iPhone 11 trở lên & iOS cũ)**: Chạm biểu tượng **`•••` (dấu 3 chấm)** hoặc **ô vuông 2 gạch** ở thanh địa chỉ trình duyệt (hoặc chữ `AA` trên iOS cũ) $\rightarrow$ chọn **Cài đặt trang web (`Website Settings`)** $\rightarrow$ **Vị trí (`Location`)** $\rightarrow$ chọn **Cho phép (`Allow`)**.
    * **Android (`Chrome` / `Cốc Cốc` / `Edge`)**: Chạm biểu tượng **2 thanh trượt (Tune)** hoặc **Ổ khóa** nằm ngay bên trái tên miền trên thanh địa chỉ $\rightarrow$ chọn **Quyền (`Permissions`)** $\rightarrow$ Gạt bật **Vị trí (`Location`)** sang **Cho phép** (hoặc bấm **Đặt lại quyền**).
* **Tự Động Nhận Tín Hiệu Ngay Khi Vừa Mở Quyền (`watchBrowserLocationPermission`) & Nút Thoát Nhanh Zalo/Messenger 1 Chạm (`openInExternalMainBrowser`)**:
  * Lắng nghe sự kiện thay đổi quyền trực tiếp từ trình duyệt (`permStatus.onchange`): ngay khoảnh khắc sinh viên vừa đổi quyền trên thanh địa chỉ sang **"Cho phép"**, hộp hướng dẫn tự động đóng lại và tự chạy kiểm tra GPS chuyển đèn xanh **mà không cần tải lại trang**.
  * Bổ sung nút `#btn-open-external-browser` (`"Mở ngay trong Safari / Chrome"`) bên trong thanh cảnh báo Zalo/Messenger, tự động gọi giao thức `intent://` (Android Chrome) hoặc `x-safari-https://` (iPhone Safari) để bung thẳng ra trình duyệt chính chỉ với 1 chạm.

### Version `v3.4.8` — *Mở Cuộn Trang Tự Nhiên, Khóa & Ẩn Vĩnh Viễn Ô Nhập MSSV Sau Lần Đầu, Làm Nóng Chip GPS Độ Chính Xác Cao Tức Thì (Không Lưu Cache GPS, Giữ Chặt Chống Gian Lận `100m` + `50m`)*
* **Mở Cuộn Trang Tự Nhiên Trên Điện Thoại Sinh Viên (`Enable Natural Scrolling`)**: Gỡ bỏ cơ chế khóa cứng màn hình `body.student-locked-scroll` (`height: 100dvh; overflow: hidden`) trong `css/styles.css` và `js/schedule-config.js`, bật lại cuộn dọc mượt mà (`overflow-y: auto; -webkit-overflow-scrolling: touch`) trên mọi trình duyệt di động để giao diện không bị cắt cụt hoặc trông như bị lỗi đơ màn hình.
* **Khóa & Ẩn Vĩnh Viễn Ô Nhập MSSV Cùng Nút Nhập Sau Khi Đã Liên Kết Lần Đầu**:
  * Xóa bỏ hoàn toàn nút `"Đổi mã số sinh viên"` trên thanh tiêu đề thẻ Sinh viên (`index.html`).
  * Nâng cấp `renderStudentCourseSelectors()` (`js/student.js`) và `handleUrlDeepLinks()` (`js/schedule-config.js`): ngay sau khi sinh viên nhập MSSV thành công lần đầu, toàn bộ khung `#box-add-course`, ô nhập `#inp-student-id` và nút `#btn-submit-onboard` sẽ bị khóa (`disabled`, `readOnly`) và ẩn đi vĩnh viễn (kể cả khi sinh viên bấm lại vào đường link `?onboard=...` trong nhóm lớp).
* **Khắc Phục Lỗi `"Bấm Kiểm Tra GPS Thì Được Mà Bấm Điểm Danh Thì Không Được"` Mà KHÔNG Lưu Cache GPS & KHÔNG Nới Lỏng Sai Số Chống Gian Lận**:
  * **Giữ chặt 100% quy tắc chống gian lận (`window.cachedGPS = null`, `maximumAge: 0`, bán kính `100m`, bù sai số tối đa `50m`)**: Tuyệt đối không lưu lại tọa độ GPS cũ (`window.cachedGPS = null`) và giữ nguyên giới hạn `accuracyAllowance = 50m`, `radiusMeters = 100m` trên Server để sinh viên không thể bấm lấy GPS trước rồi đi ra ngoài hoặc ngồi ở tòa nhà khác điểm danh.
  * **Làm nóng phần cứng GPS thời gian thực (`acquireLiveHighAccuracyGps` qua `watchPosition`) & Chống xung đột cảm biến**: Ở bản cũ, lệnh `getCurrentPosition({ enableHighAccuracy: true, maximumAge: 0 })` thường lấy ngay tọa độ thô đầu tiên từ cột sóng di động (`sai số 150m–500m`) trong 0.5 giây đầu khi chip GPS chưa kịp bắt vệ tinh — làm nút `"Kiểm tra GPS"` vẫn báo xanh `"Đã bật GPS"`, nhưng khi gửi lên Server (`bán kính 100m`) thì bị từ chối hoặc bị treo khi 2 nút bấm sát nhau. Bản `v3.4.8` sử dụng `watchPosition` (`enableHighAccuracy: true, maximumAge: 0`) giữ cảm biến thức thêm vài giây để lọc bỏ tọa độ thô ban đầu (`> 65m`) và thu lấy tọa độ vệ tinh chính xác nhất (`10m–45m`) ngay tại thời điểm bấm, đồng thời gộp luồng đang chạy (`window.activeGpsPromise`) để không bị nghẽn cảm biến.
  * **Đồng bộ kiểm tra tại nút `"Kiểm tra GPS"` & Tự động kích hoạt lại khi Giảng viên bấm `"Mở khóa"` (`code3.4.8.text`)**: Nút `"Kiểm tra GPS"` nay kiểm tra luôn lỗi mở trong `Zalo`/`Messenger` và cảnh báo vàng ngay nếu sinh viên tắt mục `"Vị trí chính xác" (Precise Location)` làm sai số `> 100m`; kèm hướng dẫn mở khóa quyền Vị trí cho iPhone (`Safari`) / Android (`Chrome`), tự động chọn lớp đang mở phiên điểm danh, và tự động chuyển thiết bị từ `REVOKED` sang `ACTIVE` ngay khi bấm `"ĐIỂM DANH NGAY"` sau khi được Giảng viên bấm `"Mở khóa"`.

### Version `v3.4.7` — *Mặc Định Ẩn Mã Số Sinh Viên (`MSSV`) Trên Danh Sách Lớp & Chống Kẹt Cache Trình Duyệt (`?v=3.4.7`)*
* **Mặc định Ẩn `MSSV` trên Danh sách Lớp (`renderTeacherRoster`)**: Ẩn hoàn toàn dãy số MSSV (`(25692791)`) trên từng dòng `.roster-item` để sinh viên ngồi dưới lớp không thể nhìn trộm MSSV của bạn trên màn hình chiếu để điểm danh hộ (chỉ hiện 3 số cuối dạng ẩn `***791` nếu trong lớp có 2 sinh viên trùng khít họ tên; Giảng viên vẫn gõ tìm theo MSSV bình thường ở ô tìm kiếm hoặc di chuột vào tên để xem).
* **Ép Trình Duyệt Tải Ngay File Mới (`?v=3.4.7` Cache-Buster)**: Gắn tham số phiên bản `?v=3.4.7` vào toàn bộ thẻ `<link rel="stylesheet" href="css/styles.css?v=3.4.7">` và `<script src="js/...?v=3.4.7">` trong `index.html` kèm lệnh tự động xóa bộ nhớ đệm cũ trong `migrateStoredUrls()`, khắc phục triệt để tình trạng trình duyệt lưu cache file `js/teacher.js` cũ làm chưa hiện bộ nút `P | L | E | - | Mở khóa`.

### Version `v3.4.6` — *Khôi Phục Cụm Nút Điểm Danh Ngắn Gọn (`P / L / E / -`) Trên Cùng 1 Hàng Ngang*
* **Khôi phục Bộ Nút Điểm danh Ngắn gọn trên Danh sách Lớp (`P`, `L`, `E`, `-`, `Mở khóa` / `Unlock`)**: Đưa các nút thao tác điểm danh thủ công về ký hiệu chuẩn ngắn gọn `P`, `L`, `E`, `-` đi kèm nút `Mở khóa` / `Unlock` (giữ chú thích đầy đủ khi di chuột) và khóa bố cục 1 dòng ngang (`flex-wrap: nowrap`) trong `#tea-roster-container`, giúp mỗi sinh viên luôn nằm gọn trên 1 hàng ngang duy nhất, không bị rớt thành 2 dòng.
* **Bảo toàn Dòng Thống kê `P: 0 | L: 0 | A: 0 | E: 0` & Toàn bộ Tinh chỉnh `v3.4.5`**: Giữ nguyên dòng thống kê `P: 0 | L: 0 | A: 0 | E: 0`, 1 dòng trạng thái GPS duy nhất trong `#gps-panel`, dòng liên kết chữ *"Chế độ định vị GPS nâng cao"* ngay dưới nút `"Mở phiên điểm danh"`, không viết tắt câu chữ (`SV`, `GV`, `TB 3 SV`), và đồng bộ song ngữ Anh – Việt (`VI / EN`) 100%.

### Version `v3.4.5` — *Gộp 1 Dòng Trạng Thái GPS, Dòng Chữ Mở Rộng GPS Nâng Cao, Không Viết Tắt & Đồng Bộ Song Ngữ (`VI / EN`) 100%*
* **Loại bỏ Lặp 3 Chỗ Trạng Thái GPS trên Thẻ Điểm Danh Sinh Viên**: Gỡ bỏ nhãn `#gps-live-pill` trên tiêu đề thẻ, hộp `#gps-inline-status` và dòng `#stu-gps-telemetry` bị trùng lặp; gộp toàn bộ phản hồi kiểm tra GPS về **1 dòng trạng thái duy nhất** (`#gps-dot` + `#gps-readout`) bên trong khung `#gps-panel`.
* **Chuyển Nút `"GPS nâng cao"` thành Dòng Chữ Mở Rộng Nằm Ngay Dưới Nút `"Mở phiên điểm danh"`**: Thay thế nút bấm `"GPS nâng cao"` thô cứng bằng dòng liên kết chữ tinh gọn (`#btn-toggle-adv-gps`: *"Chế độ định vị GPS nâng cao"*) đặt ngay bên dưới nút `"Mở phiên điểm danh"` (đồng bộ hoàn toàn với phong cách *"Cài đặt kết nối nâng cao"* ở giao diện Sinh viên), khi bấm vào mới mở khung tùy chọn `#box-adv-gps-mode` bên dưới.
* **Rà Soát & Loại Bỏ Hoàn Toàn Từ Viết Tắt**: Thay thế toàn bộ các từ viết tắt (`SV`, `GV`, `TB 3 SV`, `60p`, `5p`, `+2 Phút`, `ĐK thiết bị`) bằng câu chữ đầy đủ, rõ nghĩa (`sinh viên`, `Giảng viên`, `trung bình vị trí 3 sinh viên đầu tiên`, `60 phút`, `5 phút`, `Thêm 2 phút`, `Đăng ký thiết bị mới: Đang mở`), đồng thời giữ gọn dòng thống kê mã điểm danh `P: 0 | L: 0 | A: 0 | E: 0`.
* **Đồng Bộ Song Ngữ Anh – Việt (`VI / EN`) Tuyệt Đối Không Lẫn Ngôn Ngữ**: Bổ sung đầy đủ khóa dịch `data-i18n`, `data-i18n-placeholder` trong `index.html` và từ điển song ngữ cho toàn bộ chuỗi thông báo động trong `js/schedule-config.js`, `js/student.js`, `js/teacher.js`. Khi bấm chuyển đổi `VI / EN` (`toggleLanguage()`), cả giao diện Sinh viên và Giảng viên đều tự động cập nhật sang tiếng Anh hoặc tiếng Việt 100% ngay lập tức.

### Version `v3.4.4` — *Tinh Gọn Câu Chữ Giao Diện, Cập Nhật Sĩ Số Nhanh `2.5s` & Tải Lại Trang (`F5`) Không Văng Phiên*
* **Tinh gọn Giao diện Giảng viên & Sinh viên**: Gỡ bỏ nút `"Toàn màn hình"` (`#btn-projector-fs`) và `"Làm mới"` (`#btn-refresh-tea`) dư thừa, loại bỏ tiêu đề lớp/phiên bị lặp, rút gọn toàn bộ câu thông báo GPS/trạng thái ở cả 2 chế độ Sinh viên & Giảng viên, và ẩn gọn tùy chọn lấy trung bình 3 sinh viên đầu tiên vào trong nút `"GPS nâng cao"`.
* **Cập nhật Danh sách Điểm danh Nhanh `2.5s` & Đồng bộ Tức thì Khi Chuyển Tab**: Giảm chu kỳ tự động làm mới danh sách của Giảng viên từ `4.5s` xuống `2.5s` kèm khóa chống chồng chéo request (`isRefreshingTeaState`), tự động cập nhật ngay lập tức khi quay lại tab trình duyệt (`visibilitychange` / `focus`), đồng thời kích hoạt đọc bộ nhớ đệm `CacheService` trong `handleTeacherGetState` (`getClassesMap(ss, false)` và `getClassRosterMap(ss, selectedId, false)`) giúp phản hồi cực nhanh trên mỗi chu kỳ `2.5s`.
* **Tải lại Trang (`F5`) Giữ Nguyên Màn Hình Giảng Viên & Tự Đăng Xuất Khi Mã 6 Số Đổi/Hết Hạn**: Lưu chế độ Giảng viên đang mở (`cc_active_mode`), lớp đang chọn (`cc_tea_selected_class`) và bộ nhớ đệm trạng thái khi bấm tải lại trang (`F5`) để không bị nhảy về tab Sinh viên; đồng thời giữ nguyên cơ chế bảo mật: ngay khi mã 6 số hết hạn hoặc tự đổi sang số mới lúc đóng phiên (`CLOSE_NOW`), máy đang đăng nhập bằng mã 6 số cũ sẽ tự động đăng xuất ngay.

### Version `v3.4.3` — *Chuẩn Hóa Cảnh Báo Nghi Vấn Kỹ Thuật (Không Báo Nhầm Khi Cả Lớp Bấm Cùng Lúc) & Tự Động Cập Nhật Ô `B6`*
* **Loại bỏ Báo nhầm `"Bấm cùng lúc <= 2 giây"` trong Tab `"Nghi vấn"`**: Gỡ bỏ điều kiện trùng thời gian bấm $\le 2$ giây đơn thuần trong `detectCoCheckInSuspects` (`js/teacher.js`) và `handleStudentCheckIn` (`code3.3.0.text`) để khi cả lớp 50–60 sinh viên cùng bấm điểm danh một lúc không bị báo vàng nhầm. Tab **`Nghi vấn`** giờ chỉ báo khi có **bằng chứng kỹ thuật rõ ràng**: dùng 1 máy mở 2 trình duyệt (`Safari + Chrome` trùng cấu hình phần cứng `deviceFp` trong 20s và $\le 5\text{m}$), trùng tọa độ GPS tuyệt đối đến 6 chữ số thập phân (`sameExactCoords`), hoặc can thiệp định vị (`F12_GEO_OVERRIDE`, `Mock GPS`).
* **Tự động Cập nhật Phiên bản tại Ô `B6` (`Setup_&_Dashboard`)**: Bổ sung `syncDashboardVersionBadge_(ss)` vào `onOpen` và `handleTeacherAuth` để ô `B6` tự động cập nhật lên `✅ Verified & Ready (v3.4.3)` ngay khi mở Google Sheet hoặc khi Giảng viên đăng nhập.

### Version `v3.4.2` — *Tinh Gọn Giao Diện Giảng Viên, Mở Khóa Thiết Bị 1 Chạm & Tự Động Ẩn Lại Danh Sách Trên Máy Chiếu*
* **Gộp Cột Điều khiển Phiên 1 Cột & Loại bỏ Khung Radar Trang trí**: Gỡ bỏ cột phụ `.gps-station-box` (biểu tượng `.radar-circle` và tiêu đề lặp `#poster-class-title`) ở Mục 1 của Giảng viên; tích hợp gọn dòng trạng thái `#tea-gps-anchor-hint` và nút `#btn-toggle-adv-gps` (`"Chế độ GPS nâng cao"`) ngay bên trong khung `#teacher-session-control-box`.
* **Loại bỏ Nút `"Che MSSV"` Dư thừa & Thư viện Tạo QR Cũ (`qrcode.min.js`)**: Gỡ bỏ nút `#btn-toggle-privacy` (`Che MSSV`) trên thanh tiêu đề Mục 2 để chỉ giữ lại 2 nút cốt lõi (`Gọi ngẫu nhiên 1 SV` và `Ẩn/Hiện danh sách`). Loại bỏ thư viện `qrcode.min.js` không còn sử dụng nhưng giữ nguyên `html5-qrcode.min.js` để sinh viên và giảng viên quét mã QR Khóa học / QR Ghép nối có sẵn trong Google Sheet (`Setup_&_Dashboard`).
* **Tự động Xóa Ô Tìm kiếm để Ẩn lại Danh sách trên Máy chiếu & Mở khóa Thiết bị 1 Chạm**:
  * Khi Giảng viên đang bật chế độ Ẩn danh sách trên máy chiếu (`showRosterNames === false`) và gõ tìm kiếm sinh viên tại `#inp-roster-search`, ngay sau khi bấm **`P`**, **`L`**, **`E`**, **`-`** hoặc **`Mở khóa`**, hệ thống tự động xóa trắng ô tìm kiếm để màn hình máy chiếu quay về trạng thái ẩn danh sách ngay lập tức.
  * Tối ưu nút **`Mở khóa`** (`teacherResetStudentDevice`) thực thi ngay trong 1 cú chạm (báo kết quả tại `#tea-session-inline-status`, không bật hộp thoại hỏi lại), đồng thời giữ tách biệt với các nút `P` / `L` để Giảng viên linh hoạt bấm `L` nếu sinh viên đổi máy/xóa cache đi học trễ.

### Version `v3.4.1` — *Mặc Định Đánh Giá Theo Vị Trí Giảng Viên (`TEACHER_GPS`) & Nút Chế Độ Nâng Cao Lấy Trung Bình 3 Sinh Viên Đầu Tiên (`STUDENT_AVG_3`)*
* **Mặc định Đánh giá theo Khoảng cách Gần Giảng viên (`TEACHER_GPS`)**: Khi Giảng viên mở phiên (chế độ mặc định), chỉ cần thiết bị của Giảng viên có tín hiệu GPS hợp lệ, hệ thống luôn khóa cứng tâm phòng học theo **vị trí thực tế của Giảng viên (`TEACHER_GPS`)**. Mọi sinh viên đều được chấm khoảng cách trực tiếp so với Giảng viên (`<= 100m`); sinh viên ngồi ở tòa nhà khác (`320m`) sẽ bị từ chối ngay lập tức (`[NGOÀI PHẠM VI]`).
* **Nút Chế độ GPS Nâng cao & Dự phòng khi Máy bàn Không có GPS (`STUDENT_AVG_3` — Trung bình 3 Sinh viên đầu tiên)**:
  * Bổ sung nút **`"Chế độ GPS nâng cao"`** (`#btn-toggle-adv-gps`) kèm tùy chọn **`"Sử dụng GPS Sinh viên (Lấy trung bình 3 bạn đầu tiên làm tâm phòng)"`** (`#chk-use-student-avg3`) trên giao diện Giảng viên.
  * **CHỈ KHI** thiết bị của Giảng viên hoàn toàn không có GPS, **HOẶC** khi Giảng viên chủ động bật nút Chế độ nâng cao này, hệ thống mới kích hoạt chế độ **`STUDENT_AVG_3`** (`COLLECTING_AVG_3`): lấy tọa độ trung bình cộng của **3 sinh viên hợp lệ đầu tiên** trong phòng học $\left(\frac{\text{Lat}_1+\text{Lat}_2+\text{Lat}_3}{3}, \frac{\text{Lng}_1+\text{Lng}_2+\text{Lng}_3}{3}\right)$ (bắt buộc cả 3 bạn phải ở trong trường `<= 850m` và ngồi gần nhau `<= 100m`) để khóa làm tâm phòng học.

### Version `v3.4.0` — *Giao Diện Sinh Viên Không Cuộn Trang (`Zero-Scroll`), Thông Báo Nội Tuyến Đúng Vị Trí & Khóa Tâm Phòng Học Động Theo Ca*
* **Giao diện Sinh viên Không cuộn trang (`100dvh Zero-Scroll`) & Thông báo Nội tuyến Đúng vị trí**:
  * Khóa khung nhìn điểm danh của Sinh viên trên điện thoại (`body.student-locked-scroll`) vừa khít 1 màn hình `100dvh` (`overflow: hidden`, `overscroll-behavior: none`), loại bỏ hoàn toàn tình trạng trượt tay kéo trang khi bấm điểm danh. Tự động mở cuộn linh hoạt khi bật khung quét QR hoặc cài đặt nâng cao.
  * Thay thế thanh thông báo dưới đáy màn hình bằng các khung phản hồi nội tuyến ngay tại vị trí thao tác (`#gps-inline-status` nằm trong khung `#gps-panel`, `#checkin-inline-status` ngay dưới nút `"ĐIỂM DANH NGAY"`, `#onboard-inline-status` ngay trong khung `#box-add-course`, cùng `#tea-login-inline-status`, `#tea-session-inline-status`, `#tea-admin-inline-status` bên Giảng viên): lỗi hoặc thành công ở đâu thì xuất hiện thông báo ngay tại đó.
* **Khóa Tâm Phòng Học Động Theo Từng Ca Dạy (`TEACHER_GPS` vs. `CAMPUS_CLUSTER` cho 9+ Phòng Học Khác Nhau)**:
  * Gỡ bỏ hoàn toàn 2 nút/ô tích GPS gây rối trên giao diện Giảng viên (`"Đặt vị trí thiết bị này làm Tâm"` và `"Cập nhật Tâm phòng học theo GPS thiết bị này khi Mở phiên"`).
  * Tự động dò nhanh tín hiệu GPS của thiết bị Giảng viên khi bấm Mở phiên (`probeLecturerDeviceGpsFast`): nếu Giảng viên mở phiên bằng điện thoại/máy tính bảng có GPS chính xác (`accuracy <= 85m`), hệ thống khóa tâm phòng học theo `TEACHER_GPS`. Nếu Giảng viên mở phiên bằng máy tính bàn (PC) tại phòng học không có chip GPS (`accuracy > 85m`), hệ thống tự động kích hoạt chế độ **`CAMPUS_CLUSTER`** (`PENDING_CLUSTER`): sinh viên hợp lệ đầu tiên điểm danh bên trong khuôn viên trường (`<= 850m` so với tọa độ cơ sở và không bị gắn cờ can thiệp GPS) sẽ tự động ghim chính xác tọa độ phòng học mới `(Room_Lat, Room_Lng)` cho ca học đó (bán kính `100m`), trong khi sinh viên ở nhà/ngoài trường (`> 850m`) bị chặn ngay lập tức. Giải quyết triệt để bài toán Giảng viên dạy nhiều lớp đổi qua 9+ phòng/tòa nhà khác nhau mỗi tuần.
* **Tìm kiếm Nhanh & Điểm danh 1 Phím (`Enter`) Ngay Cả Khi Đang Ẩn Danh Sách Trên Máy Chiếu**:
  * Nâng cấp `renderTeacherRoster()` cho phép Giảng viên gõ tên hoặc 3–4 số cuối MSSV vào ô `#inp-roster-search` để hiện ngay đúng sinh viên cần tìm mà vẫn giữ nguyên chế độ ẩn toàn bộ danh sách còn lại trên máy chiếu (`showRosterNames === false`).
  * Bổ sung `handleRosterSearchKeydown(event)`: khi kết quả lọc khớp duy nhất 1 sinh viên, Giảng viên chỉ cần nhấn phím `Enter` để đánh dấu `P` (`Có mặt`) ngay lập tức và tự xóa ô tìm kiếm.
* **Tự động Nạp Sinh viên mới Trước Khi Xuất Điểm danh Cuối Ca**: Cập nhật `autoSyncTodayAttendanceAfterClass()` trong `sync.txt` tự động gọi `syncSingleClassRosterFromDrive_` (`onlyIfModified: true`) trước khi xuất dữ liệu điểm danh sang file `.XLSX` / Google Sheet, đảm bảo sinh viên mới thêm vào danh sách lớp giữa kỳ được cập nhật đầy đủ vào sổ điểm danh cuối buổi.

### Version `v3.3.1` — *Đồng Bộ Danh Sách Thông Minh Theo Cấu Trúc (`Mã Lớp` + `MSSV` / `Họ Tên`) & Bổ Sung Sinh Viên Giữa Kỳ Không Độ Trễ*
* **Nhận diện File & Tab Điểm danh theo Cấu trúc Chung (`Class_ID` + `MSSV` / `Họ tên`)**: Nâng cấp `resolveClassTargetFile_` và `findBestMatchingSheet_` để phân biệt chính xác file Bảng điểm danh (`.XLSX` / Google Sheet) với file Nhật ký giảng dạy / Đề cương (`CLASS FOLDER`) có cùng Mã lớp dựa trên cấu trúc dữ liệu sinh viên thực tế (`MSSV` + `Họ và tên`), hoàn toàn không phụ thuộc vào hậu tố tên riêng của từng giảng viên. Hỗ trợ giải mã trực tiếp cả lối tắt Google Drive (`Shortcut`).
* **Phát hiện Sinh viên mới Bổ sung Giữa kỳ Không gây Lag (`ROSTER_SYNC_META_PROP_KEY`)**: Đối chiếu thời gian chỉnh sửa `lastUpdated` của file trên Drive và sĩ số đã đồng bộ; tự động bỏ qua trong `0ms` nếu file `.XLSX` không đổi, và tự động quét lại kèm nhãn **`🔄 +N new`** (tích chọn sẵn) ngay khi giảng viên vừa thêm sinh viên mới vào file `.XLSX` trên Drive. Loại bỏ hoàn toàn lỗi khóa hộp kiểm của các lớp đã đồng bộ trước đó.
* **Đồng bộ Sinh viên mới Ngay trên Web Giảng viên & Tự động Cứu hộ Tra cứu MSSV**: Kết nối nút `"Đồng bộ vào Google Sheet"` trên Web Giảng viên (`TEACHER_REBUILD_REPORT`) và luồng tra cứu MSSV (`STUDENT_LOOKUP_RESCUE`) với `syncSingleClassRosterFromDrive_` (`onlyIfModified: true`), giúp tự động nạp sinh viên mới từ file `.XLSX` vừa sửa trên Drive vào Master Sheet mà không cần mở máy tính.
* **Tối ưu Tốc độ Ghi Điểm danh Hàng loạt (`Batch Write`)**: Gom toàn bộ thao tác ghi điểm danh và tô màu nền trong `updateTargetAttendanceFile_` thành 1 lệnh mảng (`setValues` / `setBackgrounds`), tăng tốc độ đồng bộ điểm danh sang file `.XLSX` / Sheet gấp 5–8 lần.

### Version `v3.3.0` — *Kiến Trúc Đa Module, Giao Diện Học Thuật Tinh Gọn & Nhận Diện Lịch Tự Động*
* **Kiến trúc Frontend Đa Module (`Modular Architecture`)**: Tách biệt mã nguồn thành 5 module chuẩn hóa (`index.html`, `css/styles.css`, `js/schedule-config.js`, `js/student.js`, `js/teacher.js`) giúp dễ bảo trì, đồng thời bảo toàn 100% dữ liệu `localStorage` hiện có của sinh viên và giảng viên (`cc_student_profiles`, `cc_active_inst`, `cc_device_cred`).
* **Giao diện Học thuật Tinh gọn (`taste` Utilitarian UI) & Icon Kỹ thuật Monoline SVG**: Chuẩn hóa bảng màu Slate & Academic Navy độ tương phản cao, hiển thị số liệu tọa độ/bộ đếm bằng font `tabular-nums`, thay thế toàn bộ emoji trang trí bằng bộ 12 icon vector nét đơn (`stroke-width="1.75"`).
* **Khung Kiểm tra & Kích hoạt GPS trước giờ học (`#gps-panel`)**: Bổ sung thanh kiểm tra phần cứng định vị (`#gps-dot`, `#gps-readout`, `#btn-check-gps`) giúp sinh viên thử quyền truy cập GPS bất cứ lúc nào. Luôn đặt `window.cachedGPS = null` để hàm `executeStudentCheckIn` bắt buộc lấy lại tọa độ GPS thực tế mới nhất (`maximumAge: 0`) ngay tại thời điểm bấm điểm danh, kết hợp khóa chống bấm lặp tức thì `isSubmitting` (`"Đang gửi dữ liệu..."`).
* **Tự động nhận diện Lớp học theo Thời gian thực (Google Calendar + Đa thứ/tiết học)**: Tự động chọn đúng lớp học phần cho cả Sinh viên và Giảng viên dựa trên sự kiện Google Calendar, tự động bóc tách lịch học đa ngày và khung tiết từ `Class_Name` / bảng điểm danh Sheet (ví dụ: `(10-12 T2&6)`, `(13-15 T2&T6)`, `(10-12 T3&T5)`) cùng các khung tiết tiêu chuẩn (`123`: 06:30–09:00, `456`: 09:00–11:30, `789`: 12:30–15:00, `10-12`: 15:00–17:30, `13-15`: 17:30–20:00). Tích hợp thuật toán ưu tiên vùng giao thoa (`17:15–17:30`) khi có 2 ca học liên tiếp trong cùng ngày (giữ nguyên ca `10-12` đến hết `17:20` trước khi chuyển sang ca `13-15` từ `17:21`), đệm nhận diện sớm 15 phút và trạng thái an toàn ngoài khung giờ (`"Chưa chọn lớp - Ngoài khung giờ"`). Loại bỏ hoàn toàn lớp mẫu thử nghiệm `ENG101_G1`.
* **Cập nhật Endpoint Master Sheet Mặc định & Tự động Di trú (`INST_KfweyxZcv4`)**: Cập nhật đường dẫn API Master Sheet chính thức (`INST_KfweyxZcv4`) và tự động chuyển đổi ngầm (`auto-migration`) từ các URL thử nghiệm cũ trên `localStorage`, giúp thiết bị của sinh viên và giảng viên kết nối thẳng vào hệ thống mới mà không cần cấu hình lại.
* **Cụm Điều khiển Phiên biệt lập & Xác nhận Mở lớp 2 bước**: Tách riêng khung điều khiển phiên (`#teacher-session-control-box`) và thay thế nút mở phiên 1 chạm bằng thanh xác nhận nội tuyến 2 bước (`#tea-open-confirm-bar`) gồm 2 nút độc lập `"Hủy"` và `"Xác nhận mở lớp [Mã Lớp]"`, bổ sung bộ lọc sĩ số nhanh (`Tất cả / Có mặt / Vắng / Nghi vấn`) và chế độ Che MSSV trên máy chiếu.

### Version `v3.2.0` — *Tối Ưu Chịu Tải Cao & Siết Chặt Chống Gian Lận*
* **Bộ nhớ đệm chịu tải cao (`CacheService` RAM Layer)**: Lưu đệm thông minh cấu hình lớp, danh sách sinh viên và phiên điểm danh theo số dòng thực tế, giảm ~90% thời gian giữ khóa `LockService`, giúp hơn 60 sinh viên bấm điểm danh cùng lúc hoặc nhiều lớp chạy song song không bị nghẽn mạng.
* **Chống Spam API & Chống bấm đúp trước khóa**: Chặn các vòng lặp spam request tự động và trả kết quả tức thì cho thao tác bấm đúp ngay trên RAM trước khi chạm tới Google Sheet.
* **Phát hiện mở nhiều trình duyệt (`Safari + Chrome`) & Can thiệp F12**:
  * Đối chiếu dấu vân tay phần cứng (`deviceFp`), tọa độ GPS và khoảng cách thời gian ở phía Server để tự động tô vàng cảnh báo (`⚠️ Trùng máy/giờ`) khi 1 điện thoại mở 2 trình duyệt điểm danh hộ.
  * Phát hiện hành vi ghi đè hàm định vị `navigator.geolocation` trong F12 Console (`F12_GEO_OVERRIDE`).
* **Khóa điểm danh lại sau khi bị hủy kiểm tra ngẫu nhiên (`Spot-Check Lock`)**: Ngăn sinh viên tự bấm điểm danh lại trong cùng buổi học sau khi đã bị giảng viên gọi kiểm tra ngẫu nhiên và đánh dấu vắng (`-`).
* **Tương thích Đa Giảng viên & Module Đồng bộ độc lập**: Tự động hiển thị ô chọn Giảng viên khi sinh viên học nhiều thầy cô cùng dùng hệ thống; đồng bộ tức thì với module quản lý sổ sách `.XLSX` riêng biệt.

### Version `v3.1.1` — *Chuẩn Hóa Họ Tên & Tinh Chỉnh Đồng Bộ*
* **Tự động ghép đầy đủ Họ đệm + Tên từ file `.XLSX`**: Xử lý triệt để lỗi mất tên chính khi nhập danh sách từ các bảng điểm danh Excel tách riêng cột Họ đệm và cột Tên.
* **Chuẩn hóa ánh xạ cột & Nhật ký (`Audit_Log`)**: Tinh chỉnh quy tắc ghi nhận buổi học khi đồng bộ ngược sang sổ gốc và ghi vết chi tiết vào `Audit_Log`.

### Version `v3.1.0` — *Đồng Bộ Hai Chiều Google Drive `.XLSX` / Sheet & Sao Lưu Hoàn Tác*
* **Cập nhật & Tự động sao lưu hai chiều lên Google Drive**: Hỗ trợ nhập danh sách lớp trực tiếp từ file `.XLSX` / Sheet trên Drive và tự động đẩy kết quả điểm danh sang file sổ điểm danh gốc.
* **Xóa lớp an toàn kèm bộ nhớ đệm Hoàn tác (`_Undo_Backup_Cache`)**: Tự động đóng gói toàn bộ dữ liệu lớp học vào sheet ẩn trước khi xóa, cho phép khôi phục nguyên trạng chỉ với 1 thao tác.

### Version `v3.0.0` — *Kiến Trúc Điểm Danh 1 Chạm (1-Tap GPS)*
* **Điểm danh 1 chạm bằng GPS**: Chuyển từ thao tác mở camera quét QR bắt buộc hàng ngày sang nút bấm 1 chạm bằng tọa độ GPS phòng học (giữ quét QR làm phương án dự phòng).
* **Mật khẩu phiên 6 số tự động xoay vòng trên Sheet**: Hỗ trợ giảng viên đăng nhập bằng mã 6 số hiển thị trên Sheet (kèm khóa 10 phút nếu nhập sai 5 lần) hoặc Master Key.
* **Loại bỏ lỗi kẹt bộ nhớ đệm (`No-Cache Web App`)**: Gỡ bỏ `sw.js` giúp trình duyệt di động (đặc biệt trên iOS Safari) luôn nhận bản cập nhật mới nhất ngay lập tức.

### Version `v2.1.0` — *Phiên Bản Nền Tảng Gốc (`ClassCheck QR`)*
* **Nền tảng Điểm danh QR & Khóa thiết bị**: Điểm danh bằng QR tĩnh/xoay vòng 15 giây kết hợp kiểm tra bán kính GPS, khóa cứng `1 Trình duyệt = 1 MSSV` bằng mã băm SHA-256 (`Device_Registry`) và bảng điều khiển tự động `Setup_&_Dashboard`.

## Quick Comparison / Bảng Đối Chiếu Nhanh (`v2.1.0` vs. `v3.15.2`)

| Feature / Tính năng | Baseline `v2.1.0` | Release `v3.15.2` |
| :--- | :--- | :--- |
| **Frontend Architecture / Kiến trúc** | Monolithic `index.html` / Gộp chung 1 file | **Modular Vanilla JS (`index.html`, `css/styles.css`, `js/attendance-rules.js`, `js/schedule-config.js`, `js/student.js`, `js/teacher.js` `?v=3.15.2` + `presets.json`) on `tntrung8321.github.io/ccs/` (Zero bundler, 457 symmetric `t()` I18N keys)** |
| **UI & Iconography / Giao diện** | Decorative emojis / Giao diện dùng emoji | **Desktop 2-Column Split-View (`>= 960px`), 100% Centered Floating Confirmation Popups (`#confirm-modal`), Zero UI Emojis, 5-Second Undo Bar (Immediate on Manual Marks), 6-Second Auto-Dismiss Success Notices, `role="dialog"` Focus-Trap & Topmost `Esc` Stack, Official Attendance Score & `CẤM THI`** |
| **Daily Check-In / Điểm danh** | Camera QR Scan / Quét QR bắt buộc | **Round 1 (`1-Tap GPS`) + Round 2 Spot-Check (`1-Tap GPS` or `10s Rotating PIN` with `+600ms` Lead, `PIN_GRACE_MS = 2500`, `reqArrivalMs`, Mid-Bucket `-2..-6` Priority & Instant `0ms` 1-Tap Switch) + In-Place `L -> P` Upgrade** |
| **Room Center / Tâm phòng học** | Static coordinates / Tọa độ phòng cố định | **Map / GPS / Coordinate Centre Picker + O(1) `ScriptProperties` `VERIFIED_PLACES_V1_<classId>` & `SES_VP_TRK_` Incremental Promotion + DUAL Anchor (`NEW_PLACE_PENDING`/`DUAL_PENDING`, x/3) + Fallback Cluster (`STUDENT_AVG_3`, `200m`)** |
| **Class Places / Địa điểm lớp** | No place history / Không có lịch sử địa điểm | **Self-learned verified places (up to 5 per class, `>= 3` real students, persisted in `ScriptProperties` with `dupWith` revocation) + Self-healing stale centre + Manual centre set** |
| **Class Selection / Chọn lớp học** | Manual selection / Chọn lớp thủ công | **Real-Time Auto-Select (`Class_Name` Multi-Day `(10-12 T2&6)`, `B19` date-stripped), `OPEN_SESSION` vs `MULTIPLE_OPEN` Resolution, `lastAutoFocusedOpenSessionId`, Dynamic `PING` Multi-Class Sync + Backend Open-Session Auto-Fallback** |
| **API Endpoint / Kết nối Máy chủ** | Manual URL setup / Dán link thủ công | **Default `INST_KfweyxZcv4` Endpoint + In-Place Automated `clasp` Deployment (`appscript-deploy`)** |
| **Lecturer Control / Mở phiên GV** | Direct 1-tap open / Mở phiên 1 chạm | **Authoritative In-Lock Session Re-Check (`C1-08`) + `LockService` & Scoped `TEA_REQ_` Idempotency Across All Mutators + `CANCEL_MISTAKEN_SESSION` Full Cache/Place/`_Sync_Base` Cleanup + `TEMP_PC_CODE` Preserved on `CLOSE_NOW` + Unified `+2 Phút` (`EXTEND_2M`)** |
| **Concurrency & Scale / Chịu tải** | Direct full-tab Sheet reads / Đọc toàn bảng | **O(1) `VERIFIED_PLACES_V1_` + O(tail) Reverse-Scan `Sessions_Log` (`25 + 48h TTL QR_SES_RESTORE_TAIL_PAD`) + 5-Cluster `Code.gs`/`Sync.gs` Dedup + `LockService` Guards (Validated on 10,800-Row Digital Twin)** |
| **Anti-Cheat / Chống gian lận** | Basic radius check / Kiểm tra bán kính cơ bản | **Global 30-Strike & Per-Device 5-Strike Auth Lockout + Fail-Closed GPS (`accuracy <= 0` Rejected, Haversine Clamped) + `PING` `studentAuth` Gate + Per-Class `DEV_OK_<sid>_<cid>` + `DEV_PEND_` / `DEVICE_REBOUND` + `sanitizeSheetCell_` Formula Injection Defense + `[[...]]` XSS Neutralization + 3-Layer Vault (`localStorage` + `Cookie` + `IndexedDB`) + 10-Vector Red-Team Verified (0 False Positives)** |
| **Roster & Backup / Sổ sách** | Manual copy-paste / Nhập xuất thủ công | **1-Col (`P1` only) or 3-Col (`P1 / P2 / Chốt`) Sheet Breakdown + `.XLSX` Past-History Sync + Two-Way Sync (`SYNC2W` Run Gate `[-45m,+180m]`, `_Sync_Base`, `TEACHER_MANUAL > P > E > L`, `RED_SKIP` Priority, `SYNC_SKIP_DAY` Rescue, Undo) + Leading-Zero `@` ID Parity + Full-Backup Semester Reset (`Start New Semester`)** |
| **Weekly Report / Báo cáo tuần** | None / Không có | **Optional email attendance report (`6. Weekly Report`, off by default, fail-closed `assertReportAdmin_`, DST-safe 7-day window) with class-rule warnings** |
| **Attendance Rules / Quy chế chuyên cần** | Fixed IUH formula / Công thức IUH cố định | **Per-class rules (`CLASS_RULES_V1`) with presets (`presets.json`), preview, JSON import/export, `OFF` mode, IEEE-754 `round2` & strict `ATTENDANCE_RULE_RANGES` validation (`ERR_INVALID_RULES`); Sync reads marks by configured custom symbols/colors incl. `CUSTOM` & Present bg** |
| **Client Cache & Verification / Bộ nhớ & Kiểm thử** | PWA Service Worker (`sw.js`) | **Instant live reload (`?v=3.15.2` + Semver-Guarded Silent `CLIENT_APP_VERSION` Auto-Reload) + Sub-95KB Split Stats Cache + Dynamic `cc_cached_schedules` (`CLASS_SCHEDULE = []`) + 23 Automated Test Suites (Shared Contended-Lock/100KB-Cache GAS Harness, 5,000-Trial Fuzzers, Chrome CDP 5-Viewport Audit, 10,800-Row Digital Twin + Red-Team)** |
