# Student Attendance Data Integrity & Zero Data-Loss Rule (`CCS - ClassCheck System`)

**Student attendance data and grades are mission-critical.** Every agent working on this repository **MUST ALWAYS** follow these non-negotiable rules:

1. **NEVER Delete, Overwrite, Merge, or Silently Drop Live Student Data**:
   - Never delete, clear, merge, or rewrite rows/cells in live production Sheets (`Master Sheet`, `Sessions_Log`, `Attendance_Log`, `Device_Registry`, class tabs, `_Sync_Base`) or Drive `.xlsx` attendance sheets without **explicit, item-by-item user confirmation**.
   - Never delete a `Sessions_Log` row while leaving orphaned `Attendance_Log` rows, and never silently drop/ignore existing attendance records during rebuilds, syncs, or migrations.

2. **Ask Before ANY Data Mutation or Merge — Especially Edge Cases**:
   - Even when fixing anomalies, duplicates, or merging sessions (such as the `2026-11-02` `2610AVCB003` orphaned-session incident or Drive vs. Master discrepancies), **always**:
     1. Inspect and verify in **read-only** mode first (cross-checking `Attendance_Log`, `Sessions_Log`, Master class tabs, and Drive `.xlsx` files/revisions).
     2. Present the exact affected students, rows, and proposed change to the user.
     3. **Wait for explicit user approval** before mutating or merging a single cell or row.

3. **Code-Level Zero Data-Loss Priority**:
   - Any backend (`code*.text`, `sync.txt`) or frontend change must prioritize **preserving student attendance records** above convenience or performance: backup before delete, write new values before clearing tail rows, keep `TEACHER_MANUAL` / verified check-ins intact, and fail closed rather than overwriting valid attendance with `-` (Absent).
