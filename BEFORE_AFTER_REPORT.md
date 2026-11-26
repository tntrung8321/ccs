# Quantitative Before / After Report (`v3.14.0` `4e1a22e` $\rightarrow$ `v3.15.0`)

**Repository / Worktree:** `D:\Projects\CCS-lean-v315` (branch `feat/lean-v3.15`)  
**Baseline Commit:** `4e1a22e` (`v3.14.0`, `code3.14.0.text`)  
**Target Release:** `v3.15.0` (`code3.15.0.text`, consolidating Phase 1 `18f8546` $\rightarrow$ Phase 2 `68caeb5` $\rightarrow$ Phase 3 `8238561` $\rightarrow$ Phase 4 `ae82a01` $\rightarrow$ Phase 5)  

---

## 1. Core File Line Counts & Byte Sizes (`4e1a22e` vs. `v3.15.0`)

*(Measured with LF-normalized UTF-8 bytes and `\n` line counts matching `git` / `wc -l`, eliminating Windows CRLF checkout inflation for an apples-to-apples comparison against `git show 4e1a22e:...`.)*

| File (`4e1a22e` $\rightarrow$ `v3.15.0`) | Lines Before | Lines After | $\Delta$ Lines | Size Before (Bytes / KB) | Size After (Bytes / KB) | $\Delta$ KB |
|---|---:|---:|---:|---:|---:|---:|
| `index.html` | 574 | 528 | -46 | 34,717 B (33.90 KB) | 33,780 B (32.99 KB) | -0.92 KB |
| `css/styles.css` | 2,625 | 2,434 | -191 | 52,453 B (51.22 KB) | 49,192 B (48.04 KB) | -3.18 KB |
| `js/attendance-rules.js` | 165 | 168 | +3 | 7,286 B (7.12 KB) | 7,547 B (7.37 KB) | +0.25 KB |
| `js/schedule-config.js` | 2,476 | 3,231 | +755 | 99,488 B (97.16 KB) | 150,816 B (147.28 KB) | +50.13 KB |
| `js/student.js` | 1,839 | 1,887 | +48 | 75,610 B (73.84 KB) | 75,529 B (73.76 KB) | -0.08 KB |
| `js/teacher.js` | 3,871 | 3,707 | -164 | 159,999 B (156.25 KB) | 145,579 B (142.17 KB) | -14.08 KB |
| **Frontend Subtotal** | **11,550** | **11,955** | **+405** | **429,553 B (419.49 KB)** | **462,443 B (451.60 KB)** | **+32.12 KB** |
| `code3.14.0.text` $\rightarrow$ `code3.15.0.text` | 5,355 | 5,924 | +569 | 215,627 B (210.57 KB) | 239,412 B (233.80 KB) | +23.23 KB |
| `sync.txt` | 4,618 | 5,088 | +470 | 199,264 B (194.59 KB) | 218,965 B (213.83 KB) | +19.24 KB |
| **Backend Subtotal** | **9,973** | **11,012** | **+1,039** | **414,891 B (405.17 KB)** | **458,377 B (447.63 KB)** | **+42.47 KB** |
| **Grand Total (Core System)** | **21,523** | **22,967** | **+1,444** | **844,444 B (824.65 KB)** | **920,820 B (899.24 KB)** | **+74.59 KB** |

*(Notes: On Windows CRLF working-tree checkout, raw disk totals are 943,787 B / 921.67 KB. Phase progression of backend `Code.gs`: `4e1a22e` `3.14.0` = 5,355 lines / 210.57 KB $\rightarrow$ `18f8546` `3.14.1` = 5,360 lines / 210.75 KB $\rightarrow$ `68caeb5` `3.14.2` = 5,710 lines / 226.77 KB $\rightarrow$ `8238561` `3.14.3` = 5,924 lines / 233.76 KB $\rightarrow$ `3.15.0` = 5,924 lines / 233.80 KB. Growth reflects 55 Phase 2 concurrency/security/parsing fixes, O(1)/O(tail) persistence, and +312 net symmetric `I18N` entries, while `index.html`, `css/styles.css`, and `js/teacher.js` shrank by -401 lines / -18.18 KB.)*

---

## 2. Dead-Code, `I18N` & Test Suite Comparison (`4e1a22e` vs. `v3.15.0`)

| Metric | Before (`4e1a22e`) | After (`v3.15.0`) | Notes |
|---|---:|---:|---|
| `I18N` dictionary keys (`vi` / `en`) | 121 / 121 | **433 / 433** | 17 dead keys removed; 329 bilingual keys added; 100% VI/EN parity; 0 UI emojis |
| `currentLang === 'en'` (`schedule` / `student` / `teacher` / `rules`) | 14 / 47 / 62 / 0 (**123**) | **2 / 0 / 0 / 0 (2)** | Remaining 2 (`schedule-config.js:1538, 2944`) are `getUiLang_()` and `toggleLanguage()` mechanics |
| `isEn` identifier (`schedule` / `student` / `teacher` / `rules`) | 20 / 33 / 269 / 6 (**328**) | **0 / 0 / 5 / 6 (11)** | Remaining 5 (`teacher.js:935-948`) preserve `anchorPendingLine(..., isEn)` test-VM compatibility (`test-gps-ui.js:204-212`); 6 in `attendance-rules.js:157-164` |
| Dead CSS selector blocks + `@keyframes` | 24 + 1 | **0** | All dynamic classes (`.st-*`, `.alert-err`, `.chip-dot`, `.dot-*`) preserved |
| Dead DOM blocks (`#student-shield-box`, `#student-today-receipt`) | 2 | **0** | Removed cleanly |
| Unused SVG `<symbol>` definitions | 6 of 12 | **0 of 6** | 6 active monoline SVG symbols kept |
| Dead backend branches (`REOPEN_5M`, `ROTATING`, `CLASSES_MAP_V32_*`, `QR_SHEET_PAST_HISTORY_*` loop) | 4 | **0** | Standalone `sync.txt` test hooks (`updateSyncedSessionsMap_`, `isDayEligibleForPull_`) preserved |
| Automated test suites in `run-all-tests.js` | 14 | **22 (+8 new suites)** | Added `test-multi-class-student.js`, `test-p2-fuzz-backend.js`, `test-p2-fuzz-sync.js`, `test-p3-scale-dedup.js`, `test-p4-frontend-i18n.js`, `test-p4-chromium-audit.js`, `test-p5-digital-twin.js`, `test-p5-redteam.js` |

---

## 3. 10,800-Row Scale Benchmark (`4e1a22e` vs. `v3.15.0`)

Two complementary measurements in Node `v26.13.0` `vm` (`performance.now()`) confirm the Phase 3 O(1) / O(tail) and Phase 1 `enrolledClassIds` optimizations on **6 classes × 60 students × 30 sessions = 10,800 `Attendance_Log` rows**:

### A. 15-Iteration Median/Average CPU + Exact Sheet RPC / `rowsRead` Profile
*(Profiled in `teamwork_explorer_p5_2/handoff.md` on the identical backend logic carried unchanged into `code3.15.0.text`; `Sessions_Log` tested at 181 rows and 1,081 rows, + 360 `Device_Registry` rows, + 1 today open session on `C1`.)*

| Function & Scenario (10,800 `Attendance_Log` rows) | Before (`4e1a22e`) CPU ms / Sheet I/O | After (`v3.15.0`) CPU ms / Sheet I/O | Impact |
|---|---|---|---|
| **1. `getVerifiedPlaces_(ss, "C1")`** (post-10m `CacheService` eviction) | `3.317 ms` med (`3.599 ms` avg) \| `2` `getRange`, `10,981` rows | **`0.026 ms` med (`0.026 ms` avg) \| `0` `getRange`, `0` rows** | **127.6x faster CPU; 100% Sheet reads eliminated (`O(N) -> O(1)`)** |
| **2A. `getTodayClassSessionsBundle_(ss, "C1", today)`** (`181` `Sessions_Log` rows) | `3.946 ms` med (`3.949 ms` avg) \| `1` `getRange`, `181` rows | **`0.807 ms` med (`0.812 ms` avg) \| `1` `getRange`, `100` rows** | **4.9x faster CPU; `-44.8%` rows read** |
| **2B. `getTodayClassSessionsBundle_(ss, "C1", today)`** (`1,081` `Sessions_Log` rows) | `22.403 ms` med (`23.587 ms` avg) \| `1` `getRange`, `1,081` rows | **`0.777 ms` med (`0.802 ms` avg) \| `1` `getRange`, `100` rows** | **28.8x faster CPU; `-90.7%` rows read (`O(N) -> O(tail)` capped at 1 chunk)** |
| **3A. `handlePing(ss, body)`** (COLD cache, authed student in 1 of 6 classes) | `102.069 ms` med (`104.504 ms` avg) \| `40` `getRange`, `67,520` rows | **`19.214 ms` med (`22.368 ms` avg) \| `21` `getRange`, `12,370` rows** | **5.3x faster CPU; `-47.5%` RPC calls, `-81.7%` rows read** (`enrolledClassIds` scoping) |
| **3B. `handlePing(ss, body)`** (WARM cache, steady 5s polling) | `6.635 ms` med (`7.109 ms` avg) \| `0` `getRange`, `0` rows | **`1.922 ms` med (`1.842 ms` avg) \| `0` `getRange`, `0` rows** | **3.5x faster CPU** (`0` Sheet reads) |
| **4A. `handleStudentCheckIn(ss, body)`** (COLD cache, first request) | `6.294 ms` med (`6.302 ms` avg) \| `7` `getRange`, `11,468` rows | `35.396 ms` med (`34.433 ms` avg) \| `12` `getRange`, `22,571` rows | Intentional trade-off: `C1-08` authoritative `bypassCache=true` `findExistingAttendance` re-read inside lock + lazy `VERIFIED_PLACES_V1_` backfill prevents duplicate check-ins on stale cache |
| **4B. `handleStudentCheckIn(ss, body)`** (WARM cache, steady check-in) | `8.170 ms` med (`11.459 ms` avg) \| `2` `getRange`, `10,801` rows | **`8.306 ms` med (`7.691 ms` avg) \| `2` `getRange`, `10,801` rows** | Parity (~`7.7–8.3 ms`), while preventing stale-cache duplicate rows (`C1-08`) |
| **5A. `handleTeacherGetState(ss, {classId:"C1"})`** (post-eviction, `181` ses) | `47.943 ms` med (`49.922 ms` avg) \| `12` `getRange`, `33,311` rows | **`37.864 ms` med (`34.547 ms` avg) \| `11` `getRange`, `22,309` rows** | **1.27x faster CPU (`-30.8%` avg); `-10,800` `Attendance_Log` scan eliminated** |
| **5B. `handleTeacherGetState(ss, {classId:"C1"})`** (post-eviction, `1,081` ses) | `134.437 ms` med (`161.603 ms` avg) \| `12` `getRange`, `36,911` rows | **`98.110 ms` med (`99.643 ms` avg) \| `11` `getRange`, `24,109` rows** | **1.37x faster CPU (`-38.3%` avg); `-12,802` rows read** |
| **5C. `handleTeacherGetState(ss, {classId:"C1"})`** (WARM cache, 2.5s polling) | `9.708 ms` med (`9.300 ms` avg) \| `1` `getRange`, `181` rows | **`5.524 ms` med (`5.976 ms` avg) \| `1` `getRange`, `100` rows** | **1.76x faster CPU; `-44.8%` `Sessions_Log` rows read** |

### B. Live `test-p5-digital-twin.js` (`DT-08`) Measurements on `code3.15.0.text`
*(Measured directly on `code3.15.0.text` vs `git show 4e1a22e:code3.14.0.text` with 10,796 `Sessions_Log` rows and 10,800 `Attendance_Log` rows; `test-p5-digital-twin.js` `DT-08` run after `v3.15.0` bump):*
- `getVerifiedPlaces_` (cache miss): **`4e1a22e` = `14.09 ms` (`21,596` rows read)** $\rightarrow$ **`code3.15.0.text` = `0.01 ms` (`0` rows read)** (**1,409x faster**, 100% Sheet reads eliminated)
- `getTodayClassSessionsBundle_`: **`4e1a22e` = `408.20 ms` (`10,796` rows read)** $\rightarrow$ **`code3.15.0.text` = `8.73 ms` (`100` rows read)** (**46.8x faster**, `-99.1%` rows read)
- `handlePing` (authed 10.8k): `cold = 3,374.99 ms`, **`warm = 1.64 ms`**
- `handleStudentCheckIn` (10.8k): **`6.59 ms`**
- `handleTeacherGetState` (10.8k): **`14.31 ms`**

*(In production Google Apps Script, avoiding 10k–21k row Sheet reads saves ~50–300 ms per Google Sheets RPC, compounding the V8 CPU speedups above.)*

---

## 4. Complete Catalog of Bugs & Hardening Items Fixed Across Phases 1–5

### Phase 1 (`18f8546`, `v3.14.1`) — Multi-Class Student Sync & 6 Edge Patches
1. **Cross-class `OLD_DEVICE_USED` collision**: Changed cache key to `'DEV_OK_' + studentId + '_' + classId` (`code3.15.0.text:1382`, `usedTodayInClass_` `:3655`).
2. **`MULTIPLE_OPEN` wrong-class fallback & hint**: `resolveActiveClassBySchedule` (`js/schedule-config.js:443-657`) returns `MULTIPLE_OPEN` when `>= 2` classes are open and none matches timetable; `js/student.js:411, 461-463` dropped `openSesClass` fallback and shows `t('stu_hint_multiple_open')`.
3. **Manual class selection clobbered by 5s `PING`**: Added `lastAutoFocusedOpenSessionId` + `studentHasManuallySelectedClass` (`js/student.js:167, 404-409`) to auto-focus a new open session once while keeping manual picks.
4. **Fast tap before first `PING` closing `#stu-p2-pin-box`**: `ERR_PIN_REQUIRED` (`code3.15.0.text:1238-1244`) returns `classId`/`className`; `ensureClassInStudentProfile_` & `handleOneTapGpsCheckIn` (`js/student.js:1307, 1659`) populate full session metadata and render `<option>` before setting `selClassEl.value`.
5. **Cold-start Vault race & stale post-`await` profile overwrite**: `syncStudentLiveScheduleFromServer` (`js/student.js:173-260`) awaits `ensureDeviceVaultReady()` and re-reads `getStudentProfiles()[activeInst]` after `await callBackend` before merging `enrolledClassIds`.
6. **Version drift across files**: Synchronized `sync.txt:6` (`Companion : Code.gs (code<X.Y.Z>.text)`) and `changelog.md` cache-busters.

### Phase 2 (`68caeb5`, `v3.14.2`) — 55 Backend/Sync Bug & Security Fixes (`C1-01`..`C5-09` + `B1`..`B24`)
- **Backend `Code.gs` (`code3.15.0.text`, 31 fixes `C1-01`..`C5-09`)**:
  - **Concurrency & Idempotency (`C1-01`..`C1-11`)**: `teacherReqCacheKey_` + `teacherReqScopeField_` scoped by `(action|subAction|target)` (`code3.15.0.text:2660-2720`); `LockService` + `requestId` deduplication on `handleTeacherManualMark` (`:2735`), `handleTeacherResetDevice` (`:3111`), `TEACHER_TOGGLE_REG`, `TEACHER_ROTATE_STATIC_QR`; internal `LockService` guard in `rebuildSingleClassGrid` (`:4071`) preserving deferred lock release; excluded `HIST` rows from shadowing open sessions in `getAllLatestSessionsMap`; `bypassCache=true` on `findExistingAttendance` inside check-in lock (`C1-08`); in-place update for `canUpgradeLate` (`:1608-1680`, `C1-09`); moved `plan.commit()` for `DEV_PEND_` inside `LockService` (`:1372`, `C1-10`); `CANCEL_MISTAKEN_SESSION` clears `DEV_OK_`, `SES_ATT_`, `PIN_GUARD_`, `REQ_REC_` (`:2485-2521`, `C1-11`).
  - **Timezone, Midnight & `PIN_10S` (`C2-01`..`C2-05`)**: `formatIso` explicit offset (`:5520-5526`) + `wallTimeToMsInZone_` / `parseSheetTimeMs` TZ round-trip (`C2-01`); `handleCheckReceipt` Sheet `Date` formatting (`C2-02`); `evaluateRound2Pin10s_` (`:3308, 3385-3387`) prioritizes `-2..-6` before `+1` mid-bucket & guards `checkMs <= 0` (`C2-03`); overnight rollover in `getTodayClassSessionsBundle_` (`:766-768`, `C2-04`); `isSessionRowStillOpen_` (`:4460`) & `handleTeacherControlSessionLocked_` (`:2387`) require `closesMs > 0` and handle non-date col G (`C2-05`).
  - **Leading-Zero Student IDs (`C3-01`..`C3-03`)**: `normalizeId` (`:5505-5514`) strips invisible Unicode (`\u200B-\u200D\uFEFF`) and leading apostrophes (`^'+`) while preserving leading zeros (`C3-01`); `getClassAttendanceStatsMap_` uses `getDisplayValues()` + `pickStudentIdCell_` (`:4130`, `C3-02`); `pickStudentIdCell_("0000")`, `@` format on `Pin_Check_Log`, normalized ID in `handleCheckReceipt` (`C3-03`).
  - **Formula Injection (`C4-01`..`C4-04`)**: `sanitizeSheetCell_` (`:5469-5478`) applied across `Attendance_Log` (`body.requestId` `:1108`), `Pin_Check_Log` (`body.qrPayload`), `Classes_Config` (`showAddClassWizard` `:342`, preserving `A9 =IMAGE`), `Device_Registry` (`canonicalName` `:1085`), `rebuildSingleClassGrid`, `logAudit` (`:5492`), and `auditOnboardReject_` (`:5480`).
  - **System Protection, Precedence & Math (`C5-01`..`C5-09`)**: `handleTeacherRebuildReport` (`:3196`, incl. `classId === ''` rebuild-all) and `rebuildSingleClassGrid` (`:4071`) reject `SYSTEM_TABS` & `_Sync_Base` (`ERR_INVALID_CLASS`, `C5-01`, `C5-09`); `updateStudentClassAttendanceStatsCacheInPlace_` cold-cache real fallback (`C5-02`); `getSessionAttendanceMap` enforces `TEACHER_MANUAL > P > E > L` (`C5-03`); `handleTeacherGetState` keeps closed 0-check-in P1 session visible (`C5-04`); IEEE-754 rounding (`Math.round(* 100) / 100`) in `evaluateAttendanceRules_` (`:4213-4240`, `C5-05`); Haversine clamping against antipodal `NaN` (`C5-06`); reject `accuracy <= 0` (`:1272`, `C5-07`); `startNewSemesterWizard` (`:432-529`) clears `Pin_Check_Log`, `_Undo_Backup_Cache`, `SES_ANCHOR_`, `publishGroups` validates `classId`, `flagDuplicateCoordsRow_` evicts `REQ_REC_` (`C5-08`).
- **Sync `sync.txt` (24 fixes, `B1`..`B24`)**:
  - **2-Way Sync & Undo (`B1`..`B10`)**: `B1` broke infinite `skippedSids` loop when Sheet held literal `'P'` in `CENTER` mode; `B2` prevented `afterModifiedMs` from masking concurrent non-`toSheet` Sheet edits; `B3` fallback `updateMasterClassSheet_` updates all modified days; `B4` Button 2 rescues `SYNC_SKIP_DAY`; `B5` prevents false `SYNC_PAUSE_STYLE` on past days; `B6` partial-failure Undo (`executeAttendanceSyncUndo_`, `:968`) pauses succeeded items & preserves numeric `0`; `B7` UTF-8 byte cap in `persistUndoBatch_` & `try/catch` in `undoLastAction`; `B8` deletes `_Sync_Base` rows in `deleteSelectedClasses` (`:1175`); `B9` zero-pads `normSyncDayKey_`; `B10` checks `RED_SKIP` before text marks (`classifyMarkFromStyle_`, `:3492`).
  - **ID, Date & Layout Parsing (`B11`..`B15`, `B23`–`B24`)**: `B11` `getDisplayValues()` + `pickStudentIdCellSync_` (`:83`) + `@` Col B format on pre-existing tabs; `B12` aligns `normalizeStudentId_` (`:3012`) with `normalizeId` for short/date-like IDs with valid names; `B13` cross-TZ & cross-realm `parseDateCell_` (`:3067`); `B14` validates calendar/leap dates in `parseDateString_` (`:2935`), prior-year rollover in `scanSheetDateColumns_` (`:3714`), and `year` match in `updateTargetAttendanceFile_` (`:3823`); `B15` `detectSheetLayout_` (`:3111`) prefers `MSSV` over `ID` and avoids false 2-col name on single note cell; `B23` strips invisible Unicode & leading apostrophes across standalone/extract/collect/merge paths; `B24` trims display string before `/^0\d+$/` in `pickStudentIdCellSync_` (`:83-90`).
  - **Security, Calendar & Locking (`B16`..`B22`)**: `B16` `safeSheetCell_` (`:71`) across all Sheet writes; `B17` `@` format on `_Undo_Backup_Cache` col A before 35k chunks; `B18` escapes `[[` / `]]` in `escapeHtml_` neutralizing dialog XSS; `B19` `getClassEndTimeOnCalendarMs_` strips dates from `className`, prevents lowering period end time, and token-bounds `classId`; `B20` `assertReportAdmin_` (`:4703`) fails closed on Shared Drives / empty user; `B21` DST-safe 7-day window & ISO guard in `buildWeeklyReportData_` (`:4840`); `B22` `syncSingleClassRosterFromDrive_` (`:493`) runs `rebuildSingleClassGrid` inside `withMasterWriteLock_`.

### Phase 3 (`8238561`, `v3.14.3`) — Scale Optimization, Deduplication & Challenger Fixes
1. **O(1) Verified Places persistence (`code3.15.0.text:5089-5182`)**: Persisted `VERIFIED_PLACES_V1_<classId>` in `ScriptProperties` (`<= 8000B`, 0 `getKeys()` calls) + incremental `SES_VP_TRK_<sessionId>` promotion (`:1752-1794`).
2. **Consecutive restore tail pad + 48h TTL (`P3-11`, `code3.15.0.text:708-730`)**: Fixed `RS-04`/`EX-04` consecutive `restoreDeletedClassBackup_` accumulation and `RESET-A`/`RESET-B` premature deletion of `QR_SES_RESTORE_TAIL_PAD` using JSON `{ pad, expiresAtMs }` 48h TTL.
3. **Durable `SES_VP_TRK_` promotion & `dupWith` revocation (`P3-12`, `code3.15.0.text:1757-1790, 5014-5182`)**: Fixed `PROBE-5B` (cache eviction causing session double-count) and `PROBE-5D` (cache eviction skipping `dupWith` revocation) by storing bounded `sessionIds` inside `VERIFIED_PLACES_V1_<classId>` and seeding `trk.recorded` via `isSessionRecordedInVerifiedPlaces_`.
4. **O(tail) `Sessions_Log` reverse scan (`code3.15.0.text:688-822`)**: Bottom-up `100`-row chunks stopping at `p1 && p2` or `25 + restorePad` old live rows (skipping `/_HIST$/i` & `openedAtMs <= 0`).
5. **5-Cluster Backend Deduplication + `''` vs `'0000'` fix (`P3-05`..`P3-09`)**: Unified `isRound2Session_` (`:651`), `pickStudentIdCell_` (`:4130`), `normalizeId` (`:5505`), `classifySheetCellColor_`, `parseClassScheduleInfoBackend` (`:5602`, backporting `B19`), and `sanitizeSheetCell_` (`:5469`) while preserving standalone `sync.txt` fallbacks.
6. **Verified Dead-Code Cleanup (`P3-10`)**: Removed `CLASSES_MAP_V32_*` loop, `REOPEN_5M` (plus added `SpreadsheetApp.flush()` before `invalidateClassCache`), `ROTATING` QR, `QR_SHEET_PAST_HISTORY_*` read loop, and dead menu aliases.

### Phase 4 (`ae82a01`, `v3.14.4`) — Frontend Cleanup, I18N, Schedule Cache & 5 Chrome CDP Fixes
1. **Verified Dead-Code Cleanup**: Removed 24 dead CSS rules + `@keyframes ccsCheckDraw` (`css/styles.css`), `#student-shield-box`, `#student-today-receipt`, 6 unused `<symbol>`s (`index.html`), and 17 dead `I18N` keys (`js/schedule-config.js`).
2. **Symmetric `t(key, params)` I18N (`js/schedule-config.js:1541`)**: Consolidated `123` scattered `currentLang === 'en'` UI branches into `433` symmetric VI/EN keys, translated `[data-i18n-aria]` and `document.title`.
3. **Dynamic `cc_cached_schedules` & Silent Reload (`js/schedule-config.js:119-206, 2179`)**: Replaced hardcoded `CLASS_SCHEDULE` with `[]` + `cc_cached_schedules`; added `CLIENT_APP_VERSION` one-time reload with `_pendingReloadVersion` deferral.
4. **Empty `sessionMeta.activeSessionId` clobber (`js/student.js:1307-1340`)**: Guarded `ensureClassInStudentProfile_` so `PIN_WRONG`/`PIN_EXPIRED`/`PIN_LOCKED` preserve existing `entry.activeSessionId`.
5. **Esc dual-close on stacked modals + spotlight (CDP Defect 1)**: Added `e.stopImmediatePropagation()` (`js/schedule-config.js:2474`) and `if (e.defaultPrevented) return;` (`js/teacher.js:101`).
6. **`320px` `PIN_10S` projector overflow (CDP Defect 2, `css/styles.css:626-638, 2402-2417`)**: Changed `.projector-grid` to `minmax(0, 1fr)` and scaled `.p2-pin-digit` (`44×52px`) under `<= 380px`.
7. **Async `TEACHER <-> STUDENT` timer leaks (CDP Defect 3, `js/teacher.js:37+`, `js/student.js:71+`)**: Added `teacherModeEpoch`/`studentModeEpoch` post-`await` guards, `stopStudentLiveSessionPolling()` on `switchMode`, `teacherCountdownExpiryRefreshTimer` tracking, and `document` `visibilitychange`.
8. **`.pin-spotlight-active` `320px`/`390px` digit clipping & `320px`-height centering (CDP Iter 3/4, `css/styles.css:1932-2024`)**: Responsive `clamp()` digit sizing + `justify-content: safe center;`, verified across `320/390/412/768/1920px` (`vi` & `en`) in `test-p4-chromium-audit.js` (`18/18` x 3 consecutive runs).

### Phase 5 (`v3.15.0`) — Digital Twin, Red-Team Anti-Cheat & Documentation Sync
- **`test-p5-digital-twin.js` (`DT-01..DT-09`, 9/9 PASS)**: 6 classes × 60 students × 30 sessions = 10,800 attendance slots (12,264 `Attendance_Log` rows, 987 live check-ins, shared multi-class leading-zero IDs, make-up cancellation, class delete/restore 48h TTL, two-way sync conflicts & Undo, `Start New Semester` archive & reset).
- **`test-p5-redteam.js` (`RT-01..RT-10` + `FP-01..FP-09`, 19/19 PASS)**: 10 adversarial attack vectors blocked/flagged + 9 legitimate student personas with **0 false positives**.
- **Phase 5 Verification Hardening**:
  1. **IEEE-754 `warnAbsThreshold` / `warnScoreThreshold` FE/BE parity (`js/attendance-rules.js:97-117`)**: Added `toFiniteNonNeg` and `Math.round(... * 100) / 100` for `warnAbsThreshold` and `warnScoreThreshold` matching `evaluateAttendanceRules_` (`code3.15.0.text:4213-4233`), verified in `test-attendance-rules.js` (e.g., `banAbs=0.8, warnAbsMargin=0.1, equiv=0.7` and `banScoreBelow=0.7, warnScoreMargin=0.2, score=0.9` both return `WARN`).
  2. **`Device_Registry` Formula Injection protection (`code3.15.0.text:1085, 3747`)**: Applied `sanitizeSheetCell_(studentId)` to `Device_Registry` column 1 writes in `handleStudentOnboard` (`:1085`) and `verifyStudentCredential` auto-bind (`:3747`) while preserving `normalizeId` lookups, verified in `test-p5-redteam.js` (`RT-10`).
- **Version & Doc Alignment (`v3.15.0`)**: Renamed `code3.14.4.text` $\rightarrow$ `code3.15.0.text`, reconciled `RULES.md` (§0–§8), updated `CLAUDE.md`, updated bilingual `changelog.md`, and produced `BEFORE_AFTER_REPORT.md` + `TEAMWORK_RUN_NOTES.md`.
