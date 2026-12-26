# QUY TẮC HỆ THỐNG CCS (CLASSCHECK SYSTEM RULES)

> **Phiên bản đối chiếu hiện tại:** `v3.16.0` (Frontend UI, Backend Apps Script & Roster/Sheet Sync). Toàn bộ các mục §1.1–§9 đã được đối chiếu đầy đủ với mã nguồn thực tế (`code3.16.0.text`, `sync.txt`, `js/*.js`, `index.html`, `css/styles.css`, `presets.json`) ở mốc `v3.16.0`.  
> **Các tệp nguồn đối chiếu:**
> - Backend Apps Script: [`code3.16.0.text`](code3.16.0.text) (tên file luôn khớp `SYSTEM_VERSION`; tham chiếu theo tên hàm, không theo số dòng vì số dòng đổi theo từng bản)
> - Script Đồng bộ Sổ Điểm danh & Master Sheet: [`sync.txt`](sync.txt)
> - Frontend: [`index.html`](index.html), [`css/styles.css`](css/styles.css), [`js/attendance-rules.js`](js/attendance-rules.js), [`js/schedule-config.js`](js/schedule-config.js), [`js/student.js`](js/student.js), [`js/teacher.js`](js/teacher.js), [`presets.json`](presets.json)
> - Quy tắc Quản lý Phiên bản & Kiểm định: [`.agent/rules/changelog-and-versioning.md`](.agent/rules/changelog-and-versioning.md), [`.agent/rules/ui-demo-preview.md`](.agent/rules/ui-demo-preview.md), [`.agent/rules/shareable-universal-design.md`](.agent/rules/shareable-universal-design.md)

---

## 1. Quy tắc Thời gian & Trạng thái Điểm danh (`P` / `L` / `E` / `-`)

### 1.1. Trạng thái gốc trên Master Sheet & Cơ chế Tùy biến Ký hiệu xuất ra File Lớp (`sync.txt`)
Trên **Master Sheet**, hệ thống lưu trữ thống nhất bằng 4 mã trạng thái chuẩn (`P`, `L`, `E`, `-`). Khi đồng bộ sang File Điểm danh riêng của từng Giảng viên (Google Sheet hoặc `.XLSX`), hệ thống đọc cấu hình từ mục **`5. Attendance Mark Settings`** (`DEFAULT_ATTENDANCE_STYLE`, `openAttendanceStyleDialog`, `saveAttendanceStyleSettings` trong [`sync.txt`](sync.txt)) để mỗi giảng viên tùy chỉnh ký hiệu & màu nền theo quy ước riêng. `saveAttendanceStyleSettings` lưu nguyên văn ký hiệu `CUSTOM` (bảo toàn tương thích ngược với dữ liệu cũ thông qua `normStyleMarkText_` / `classifyMarkFromStyle_`) và lọc mọi ô xuất ra Sheet bằng `safeSheetCell_` chống Formula Injection:

| Mã gốc trên Master Sheet | Ý nghĩa & Quy đổi chuyên cần | Preset `CENTER` (Mặc định hệ thống) | Preset `PLA` (Chuẩn chữ) | Chế độ `CUSTOM` | Màu chấm tròn Web UI (`7px`, `.att-dot`) |
| :---: | :--- | :--- | :--- | :--- | :---: |
| **`P`** | Có mặt đúng giờ (*Present*) — `0đ`, `0x` | Chữ: *(trống)*, Nền: *(trống)* | Chữ: `P`, Nền: *(trống)* | Tự chọn chữ & mã màu Hex | Xanh lá (`#16a34a`) |
| **`L`** | Đi học trễ (*Late*) — Trừ **`0.5đ`**, `0x` | Chữ: *(trống)*, Nền: Vàng (`#ffff00`) | Chữ: `L`, Nền: Vàng (`#ffff00`) | Tự chọn chữ & mã màu Hex | Vàng (`#eab308`) |
| **`E`** | Vắng có phép (*Excused*) — Trừ **`0.5đ`**, tính **`0.5x`** | Chữ: *(trống)*, Nền: Cam (`#ff9900`) | Chữ: `E`, Nền: Cam (`#ff9900`) | Tự chọn chữ & mã màu Hex | Cam (`#f97316`) |
| **`-`** | Vắng không phép (*Absent*) — Trừ **`1.0đ`**, tính **`1.0x`** | Chữ: `x`, Nền: *(trống)* | Chữ: `A`, Nền: *(trống)* | Tự chọn chữ & mã màu Hex | Đỏ (`#dc2626`) |

### 1.2. Mức thiết lập cửa sổ thời gian (`Present_Mins` & `Late_Mins`)
Được cấu hình trực tiếp theo từng lớp trong tab **`Classes_Config`** của Master Sheet (cột `Present_Mins`, `Late_Mins`; nếu ô trống thì dùng `3` và `15`) và áp dụng tại `handleTeacherStartSession` & `handleStudentCheckIn`:

1. **Mốc Có mặt (`Present_Mins`)**:
   - Mặc định: **`3 phút`** đầu kể từ lúc Giảng viên bấm mở phiên (`presentUntilMs = now + Present_Mins * 60000`).
   - Sinh viên bấm điểm danh khi `nowMs <= presentUntilMs` $\rightarrow$ **`P`** (Có mặt). Ở Phiên 2 (`P2`) luôn ghi **`P`** nếu còn trong giờ mở.
2. **Mốc Đi trễ (`Late_Mins`)**:
   - Mặc định **`15 phút`**, tính **sau** mốc Có mặt: `closesAtMs = presentUntilMs + Late_Mins * 60000` (mặc định tổng 18 phút kể từ lúc mở).
   - Sinh viên bấm điểm danh khi `presentUntilMs < nowMs <= closesAtMs` $\rightarrow$ **`L`** (Đi trễ). Sinh viên đã `L` vẫn được nâng lên `P` nếu còn trong mốc Có mặt (`canUpgradeLate` cập nhật **tại chỗ** dòng `L` hiện có trong `Attendance_Log` thành `P` thay vì chèn thêm dòng trùng), trừ khi bản ghi do Giảng viên chấm tay (`TEACHER_MANUAL`).
3. **Sau khi hết giờ (`nowMs > closesAtMs`)**: khóa cổng điểm danh (`ERR_SESSION_CLOSED`). Từ `v3.7.x` không còn hàm quét tự động `sweepAndCloseSession` / `AUTO_SWEEP`; sinh viên không có bản ghi hợp lệ được tính **`-`** khi dựng sổ (`mergeAttendance`, `buildGroupedClassDayRecords_`).

### 1.3. Điều khiển phiên trực tiếp của Giảng viên (`handleTeacherControlSession`)
- **Khóa & chống trùng lặp thao tác Giảng viên (`LockService` + `TEA_REQ_`)**: toàn bộ nhóm thao tác ghi của giảng viên (`handleTeacherControlSession`, `handleTeacherManualMark`, `handleTeacherResetDevice`, `TEACHER_TOGGLE_REG`) chạy bên trong `LockService.getScriptLock()` và khử trùng lặp `requestId` qua `teacherReqCacheKey_` (`TEA_REQ_<rid>`) phân tầng theo `(action|subAction|target)` để gửi lặp không bị ghi đè hay cộng đôi.
- **Gia hạn +2p (`EXTEND_2M`, 4 nhánh)**:
  - Phiên đã đóng: mở lại `2 phút`, tất cả tính **`P`**.
  - Phiên 2 đang mở: cộng `2 phút` vào `closesAtMs`.
  - Phiên 1, còn trong mốc Có mặt: kéo dài mốc Có mặt thêm `2 phút`, giữ nguyên độ dài đuôi Đi trễ.
  - Phiên 1, đã qua mốc Có mặt: `presentUntil = now + 2p` và `closesAt = max(closesAt cũ, presentUntil)`.
- **Đóng ngay (`CLOSE_NOW`)**: kẹp `presentUntilMs`, `closesAtMs` về hiện tại và ghi mốc đóng thủ công (`Closed_Manually_At`). Nếu Phiên 1 chưa có ai `P/L/E` thì gỡ ngày đó khỏi lịch bù (`removeMakeUpDateFromScheduleMeta_`).
- **Mở Điểm danh lần 2 (`OPEN_ROUND_2`)**: chỉ khi Phiên 1 hôm nay đã mở **và đã đóng**; tối đa **1 lần/buổi**; thời lượng `1–30 phút` (mặc định `5`); kế thừa tâm phòng học và bán kính của Phiên 1; chỉ còn 2 chế độ **`STATIC`** hoặc **`PIN_10S`** (nhánh QR xoay vòng `ROTATING` cũ và lệnh `REOPEN_5M` đã bị loại bỏ hoàn toàn từ `v3.14.3`).
- **`CANCEL_MISTAKEN_SESSION` (Huỷ phiên mở nhầm)**: huỷ Phiên 2 chỉ xoá đúng Phiên 2 đó (`_R2`), còn huỷ Phiên 1 xoá cả ngày (kèm `_Sync_Base` của ngày đó). Lệnh đồng thời xoá sạch mọi cache liên quan: `DEV_OK_`, `SES_ATT_`, `PIN_GUARD_`, `REQ_REC_`, `SES_VP_TRK_`, và `VERIFIED_PLACES_V1_<classId>` trong `ScriptProperties` (gọi `SpreadsheetApp.flush()` trước `invalidateClassCache`), bảo đảm dữ liệu phiên huỷ không còn sót ở bất kỳ tầng cache nào.
- **`SET_QR_MODE`**: đổi chế độ `STATIC / PIN_10S` của phiên đang mở (`PIN_10S` chỉ dành cho Phiên 2).

---

## 2. Quy tắc Xử lý Nhiều Phiên Trong Cùng 1 Ngày & Đồng bộ Sheet (`code3.15.1.text`, `sync.txt`)

1. **Lọc phiên rỗng (Ghost/Test Sessions)**: Ngày nào mà tất cả các phiên mở ra đã đóng và có **`0` sinh viên có mặt/đi trễ/có phép/chấm tay** (`P = 0, L = 0, E = 0, TEACHER_MANUAL = 0`) thì coi là phiên mở nhầm/test $\rightarrow$ **Không tính là 1 buổi học đã diễn ra** và không tính vắng cho sinh viên.
2. **Gộp phiên trùng ngày (`1 ngày = 1 buổi học = 1 cột trên Sheet`)**:
   - Trên cả Sổ Điểm danh Lớp ([`sync.txt`](sync.txt)) và Tab Lớp của Master Sheet ([`code3.15.1.text` — `buildGroupedClassDayRecords_`](code3.15.1.text)), các phiên mở cùng ngày của cùng 1 lớp được gộp thành **1 buổi duy nhất trong ngày**.
   - Giữa các phiên trong cùng ngày:
     - Trong cùng một vòng phiên (`getSessionAttendanceMap`), thứ tự ưu tiên chuẩn là **`TEACHER_MANUAL > P > E > L`** (bản ghi `TEACHER_MANUAL` luôn thắng theo lần chấm cuối cùng của Giảng viên, hỗ trợ cả duyệt phép `E` cho buổi cũ; trạng thái `-` không đè `P / E / L` trong cùng vòng phiên hoặc khi Phiên 2 chưa mở).
     - Khi Phiên 2 (`P2`) **đã mở** trong ngày, kết quả chốt ngày giữa Phiên 1 và Phiên 2 tuân theo bảng sự thật **`mergeAttendance(p1, p2, p2Opened)`** tại §2.3: có `E` ở Phiên 1 hoặc Phiên 2 $\rightarrow$ `E`; vắng mặt ở Phiên 2 (không phải `P/L` và không có `E`) $\rightarrow$ **`-`** (kể cả khi Phiên 1 đã `P` hoặc `L`); có mặt ở Phiên 2 và Phiên 1 là `P` $\rightarrow$ `P`; có mặt ở Phiên 2 nhưng Phiên 1 là `L` hoặc `-` $\rightarrow$ `L`.
   - **Quét `Sessions_Log` theo đuôi O(tail) (`getTodayClassSessionsBundle_`)**: đọc ngược từ cuối `Sessions_Log` theo từng khối `100` dòng (cửa sổ `dayStartMs - 24h` hỗ trợ phiên qua đêm), dừng ngay khi tìm đủ `p1Session && p2Session` hoặc vượt ngưỡng `25 + pad` dòng live cũ (bỏ qua dòng `/_HIST$/i` và `openedAtMs <= 0`). `QR_SES_RESTORE_TAIL_PAD` lưu dạng JSON `{ pad, expiresAtMs }` với TTL 48 giờ để bảo toàn nhận diện phiên mở ngay sau khi khôi phục lớp (`restoreDeletedClassBackup_`).
   - **Lấy dữ liệu từ Sheet & Lịch sử điểm danh đã gộp theo ngày**: Thống kê hiển thị cho Sinh viên kết hợp dữ liệu từ Sheet và lịch sử thiết bị đã gộp theo `dayKey` (`yyyy-MM-dd`) để khớp 100% với số liệu Giảng viên. Server thắng theo ngày: ngày nào Sheet đã có bản ghi (trừ `OPEN`) thì dùng số server; lịch sử local chỉ bù các ngày server chưa có.
   - **Đồng bộ hai chiều Web $\rightleftarrows$ File lớp (Google Sheet / `.XLSX`, `sync.txt`)**:
     - Trigger chạy mỗi **5 phút** qua cổng **`SYNC2W` Run Gate** (`SYNC2W_GATE_*`: chỉ kích hoạt trong khoảng **`[-45 phút, +180 phút]`** quanh khung ca học, nghỉ khi rỗi quá `30 phút`, và fail-open trong khung **`06:00–23:00`** nếu không suy luận được lịch), chỉ đọc lại file khi `modifiedTime` trên Drive đổi. Trạng thái nền của từng ô `(lớp, ngày, MSSV)` lưu ở tab ẩn `_Sync_Base`.
     - Gộp 3 chiều từng ô so với `_Sync_Base`: Web đổi, Sheet không đổi $\rightarrow$ chỉ ghi ô đó sang Sheet (không đè cả cột); Sheet đổi $\rightarrow$ ghi vào Web bằng dòng `TEACHER_MANUAL` cho mọi phiên của ngày (P1 và P2); cả hai cùng đổi một ô $\rightarrow$ **Sheet thắng**. Không để `afterModifiedMs` che mất chỉnh sửa thủ công đồng thời trên Sheet (`B2`); chế độ fallback `updateMasterClassSheet_` cập nhật đủ mọi ngày thay đổi (`B3`).
     - Chỉ kéo từ Sheet các ngày đã có trạng thái nền. Ô trống = **`P`** chỉ với MSSV đã có trong `_Sync_Base`; khi đọc ô trên Sheet, kiểm tra **`RED_SKIP`** (nền đỏ / chữ đỏ cấm thi) **trước** ký hiệu chữ (`B10`) để không nhận nhầm thông tin hay đè nền đỏ; chữ không nhận ra bị bỏ qua (ghi Audit); ký hiệu đọc theo `Attendance Mark Settings`.
     - Ngày bị gắn cờ `SYNC_SKIP_DAY` (hoặc tạm dừng sau Undo) có thể được cứu đồng bộ lại qua **Button 2** (Sync tay trong menu `Roster & Sheet Sync`, `B4`).
     - Ngày lịch sử chưa có phiên nào mà cột Sheet có ít nhất một dấu thật: tạo phiên giả và ghi marks, ô trống còn lại tính `P`.
     - `Undo Last Attendance Sync` (`executeAttendanceSyncUndo_`, lưu đệm theo giới hạn byte UTF-8 `persistUndoBatch_`) khôi phục các ô đã chạm (giữ đúng cả số `0`) và tạm dừng đồng bộ ngày đó (`SYNC_PAUSE_UNDO = 1`) tới khi bấm Sync tay. Đổi `Attendance Mark Settings` dừng đồng bộ lớp đó (`SYNC_PAUSE_STYLE`, không kích hoạt nhầm với ngày quá khứ `B5`). Xoá lớp (`deleteSelectedClasses`) dọn sạch các dòng `_Sync_Base` của lớp đó (`B8`).
     - Chấm tay (`TEACHER_MANUAL_MARK`) chỉ nhận `P / L / E / -`, ghi dòng cho mọi phiên của ngày để `P` không bị gộp thành `L`.
   - **Khởi tạo Học kỳ mới (`startNewSemesterWizard`) & Báo cáo Tuần (`Weekly Report`)**:
     - `startNewSemesterWizard` sao lưu toàn bộ Master Sheet sang Google Drive trước (nếu sao lưu lỗi thì **huỷ thao tác, không xoá bất kỳ dữ liệu nào**), sau đó mới xoá các tab lớp, `_Sync_Base`, `_Undo_Backup_Cache`, `Classes_Config`, `Device_Registry`, `Sessions_Log`, `Attendance_Log`, `Pin_Check_Log`, `VERIFIED_PLACES_V1_*`, `QR_SES_RESTORE_TAIL_PAD`, giữ nguyên cấu hình hệ thống (`TEACHER_MASTER_KEY`, `INSTALLATION_ID`, `QR_TIMEZONE`) và `Audit_Log`.
     - `6. Weekly Report` (tắt mặc định; chỉ chủ Sheet mới đổi được cài đặt thông qua `assertReportAdmin_` fail-closed) gửi email tổng hợp định kỳ theo quy chế từng lớp trong khung 7 ngày bất biến qua DST (`buildWeeklyReportData_`).
3. **Điểm danh lần 2 (Phiên 2 / `P2`) và bảng sự thật `mergeAttendance(p1, p2, p2Opened)`**:
   - Nhận diện Phiên 2 qua `sessionId` kết thúc `_R2` hoặc nhãn kết thúc `_P2` (`isRound2Session_` dùng chung cho cả `Code.gs` và `Sync.gs`).
   - Nếu Phiên 2 chưa mở trong ngày: kết quả = trạng thái Phiên 1.
   - Nếu Phiên 2 đã mở: `E` ở Phiên 1 hoặc Phiên 2 $\rightarrow$ **`E`**; không có mặt ở Phiên 2 (không phải `P/L`) $\rightarrow$ **`-`**; có mặt ở Phiên 2 và Phiên 1 là `P` $\rightarrow$ **`P`**; có mặt ở Phiên 2 nhưng Phiên 1 là `L` hoặc `-` $\rightarrow$ **`L`**.
   - Master Sheet xuất 3 cột mỗi buổi (`P1 / P2 / Chốt`); tab `Kết quả cuối` chỉ đọc.

---

## 3. Quy tắc Tính Điểm Chuyên Cần & Xét Cấm Thi (Chuẩn Chính Thức)

### 3.1. Điểm gốc & Cách trừ điểm (`classifySheetCellColor_` / `js/attendance-rules.js`)
- **Điểm ban đầu**: **`10.0 điểm`** (Tổng thời lượng tiêu chuẩn: `30 buổi`, tối đa được phép vắng `6.0x`).
- **Dấu `'x'` / `'X'` (Vắng không phép — `-` trên Master Sheet)**:
  - Trừ **`1.0 điểm / buổi`**
  - Tính **`1.0 dấu x`**
- **Ô màu vàng (`#FFFF00`, `#FFF2CC`, `#FFE599`, `#FFD966`, `#F1C232`... — Đi học trễ — `L` trên Master Sheet)**:
  - Nhận diện thông minh mọi sắc thái màu vàng trong Google Sheets và Excel theo dải màu **Hue $47^\circ\text{–}69^\circ$** (`sat >= 0.14 && val >= 0.25`) hoặc danh sách mã Hex chuẩn (`classifySheetCellColor_`).
  - Trừ **`0.5 điểm / buổi`**
  - **Không** tính vào số dấu `x` vắng (`0x`)
- **Ô màu cam (`#FF9900`, `#F6B26B`, `#F9CB9C`, `#FCE5CD`, `#E69138`, `#FFA500`, `#FFC000`... — Vắng có phép — `E` trên Master Sheet)**:
  - Nhận diện thông minh mọi sắc thái màu cam trong Google Sheets và Excel theo dải màu **Hue $17^\circ\text{–}46^\circ$** (`sat >= 0.14 && val >= 0.25`; còn màu Đỏ là **Hue $\le 16^\circ$ hoặc $\ge 342^\circ$**) hoặc danh sách mã Hex chuẩn.
  - Trừ **`0.5 điểm / buổi`**
  - Tính **`0.5 dấu x quy đổi`** *(2 buổi vắng có phép = 1 dấu `x`)*

### 3.2. Công thức tính
$$\text{Tổng\_x\_quy\_đổi} = \text{Số\_dấu\_x} + (\text{Số\_ô\_cam} \times 0.5)$$

$$\text{Điểm\_còn\_lại} = \text{round}_2\Big(10.0 - (\text{Số\_dấu\_x} \times 1.0) - (\text{Số\_ô\_vàng} \times 0.5) - (\text{Số\_ô\_cam} \times 0.5)\Big)$$

*(Cả Backend `evaluateAttendanceRules_` và Frontend `evaluateAttendanceRules` làm tròn `Math.round(val * 100) / 100` để triệt tiêu sai số dấu phẩy động IEEE-754 như `0.5 + 0.5 - 0.1`.)*

### 3.3. Tiêu chí phân loại & Xét Cấm Thi (Hiển thị trên Giao diện Sinh viên)

> [!IMPORTANT]
> **Lưu ý ranh giới xét duyệt:** Với bộ biên cảnh báo mặc định (`warnAbsMargin = 0.5`, `warnScoreMargin = 1`), nếu $\text{Tổng\_x\_quy\_đổi} \le 6.0$ **VÀ** $\text{Điểm\_còn\_lại} \ge 0.0$ (kể cả `0.0đ` hay `0.5đ`) thì sinh viên **VẪN ĐƯỢC THI** (chỉ nằm ở diện Cảnh báo sát nút). Sinh viên chỉ bị cấm thi khi vượt quá `6.0x` (từ `6.5x` trở lên) hoặc điểm tụt xuống mức âm (`< 0.0`, tức từ `-0.5đ` trở xuống với bước `0.5`), hoặc bị Giảng viên tô đỏ thủ công trên file.

| Mức phân loại | Điều kiện kích hoạt chính xác (và giá trị bước `0.5` tương ứng) | Hiển thị trên Giao diện Sinh viên |
| :--- | :--- | :--- |
| **1. CẤM THI NGAY** | - $\text{Tổng\_x\_quy\_đổi} > 6.0$ *(bước `0.5`: từ `6.5x` trở lên)*<br>- **HOẶC** $\text{Điểm\_còn\_lại} < 0.0$ *(bước `0.5`: từ `-0.5đ` trở xuống)*<br>- **HOẶC** Thông tin sinh viên (`STT`, `MSSV`, `Họ tên`) trên Sheet có nền đỏ / chữ đỏ (`Hue <= 16°` hoặc `>= 342°`, `manualExamBan`) | **Giao diện Đỏ đậm (`#dc2626`)** + Hiện chữ lớn **`CẤM THI`** |
| **2. CẢNH BÁO SÁT NÚT**<br>*(Nguy cơ cấm thi)* | *(Khi chưa bị Cấm thi)*:<br>- $\text{Tổng\_x\_quy\_đổi} \ge 5.5$ và $\le 6.0$ *(từ `6.0 - warnAbsMargin`)*<br>- **HOẶC** $\text{Điểm\_còn\_lại} \ge 0.0$ và $\le 1.0$ *(từ `0.0 + warnScoreMargin`)* | **Giao diện Đỏ nhạt** (nền `#fef2f2`, viền `#fecaca`, chữ `#b91c1c`) + Hiện thông báo cảnh báo nguy cơ cấm thi |
| **3. BÌNH THƯỜNG (`OK`)** | - $\text{Tổng\_x\_quy\_đổi} < 5.5$ *(bước `0.5`: `<= 5.0x`)* **VÀ** $\text{Điểm\_còn\_lại} > 1.0$ *(bước `0.5`: `>= 1.5đ`)* | Thẻ thống kê trung tính (`#f8fafc`), hiển thị rõ Điểm chuyên cần còn lại, số buổi Có mặt / Đi trễ / Có phép / Vắng (`Tổng x quy đổi`) |

### 3.4. Quy chế tùy chỉnh theo lớp (`CLASS_RULES_V1`, `js/attendance-rules.js`)

> Mục 3.1–3.3 là **giá trị mặc định** (`DEFAULT_ATTENDANCE_RULES`). Lớp chưa cấu hình dùng đúng công thức IUH ở trên.

- **Nơi lưu & kiểm định khớp**: Script Property `CLASS_RULES_V1` (JSON theo `Class_ID` $\rightarrow$ bộ `rules`). Backend đọc qua `getClassRules_` / `normalizeAttendanceRules_` / `evaluateAttendanceRules_`; frontend dùng [`js/attendance-rules.js`](js/attendance-rules.js) (`test-attendance-rules.js` kiểm tra đối khớp tuyệt đối giữa Frontend và Backend).
- **Nội dung bộ `rules` của một lớp & ngưỡng hợp lệ (`ATTENDANCE_RULE_RANGES`)**:
  - `baseScore` (mặc định `10`, hợp lệ `[1, 1000]`).
  - `deductA` (`1.0`, `[0, 100]`), `deductL` (`0.5`, `[0, 100]`), `deductE` (`0.5`, `[0, 100]`).
  - `eToAbsence` (`0.5`, `[0, 5]`: 2 buổi E = 1 vắng).
  - `banMode`: `BOTH`, `ABSENCES`, `SCORE`, hoặc `OFF`.
  - `banAbsences` (`6`, `[0, 1000]`) theo đơn vị `banAbsUnit`: `COUNT` (buổi) hoặc `PERCENT` (% trên `totalSessions`).
  - `totalSessions` (`30`, `[1, 200]`).
  - `banScoreBelow` (`0`, `[-1000, 1000]`).
  - Biên cảnh báo mặc định: **`warnAbsMargin: 0.5`** (`[0, 100]`), **`warnScoreMargin: 1`** (`[0, 1000]`).
- **Chỉnh tại mục `#tea-rules-box` ("Quy chế chuyên cần") nằm trong Panel 3 ("3. Quản trị và Đồng bộ dữ liệu")** (`index.html`, `js/teacher.js`):
  - Chọn preset bằng dropdown (preset IUH; "Chỉ điểm danh, không cấm thi" = `banMode: OFF`; preset cộng đồng đọc từ [`presets.json`](presets.json)).
  - "Chỉnh chi tiết" để sửa từng trường; trước khi lưu có **xem trước** số sinh viên đổi trạng thái (`examStatus`).
  - Khi lưu quy chế, `validateAttendanceRules` kiểm tra toàn bộ giá trị phải nằm trong `ATTENDANCE_RULE_RANGES`, nếu sai trả về `ERR_INVALID_RULES` (không tự kẹp về giá trị gần nhất).
  - **Xuất / nhập** file JSON của quy chế (`ccsRules: 1`) để chia sẻ giữa các giảng viên.
- **Chấm tay cấm thi** của giảng viên (`manualExamBan`) luôn có hiệu lực, kể cả khi `banMode = OFF`.

---

## 4. Quy tắc Định vị GPS & Tâm Phòng Học (`Location_Mode`, `code3.15.1.text`)

Được quy định tại `handleStudentCheckIn`, `handleTeacherStartSession` và `getVerifiedPlaces_` trong [`code3.15.1.text`](code3.15.1.text) cùng `acquireLiveHighAccuracyGps` / `inspectGpsForSpoofing` trong [`js/schedule-config.js`](js/schedule-config.js):

1. **Bán kính phòng học chuẩn (`Radius_Meters`)**: Mặc định **`100m`** (cấu hình trong `Classes_Config`). Haversine clamp tích vô hướng về `[-1, 1]` để tránh `NaN` ở điểm đối cực (`C5-06`).
2. **Bù trừ sai số GPS trong nhà (`accuracyAllowance`) & Chặn GPS không hợp lệ**:
   - Từ chối ngay mọi toạ độ `lat === 0`, `lng === 0`, ngoài biên `[-90..90]`/`[-180..180]`, hoặc **`accuracy <= 0`** (`ERR_GPS_UNAVAILABLE`, `C5-07`).
   - Bù trừ tối đa **`50m`**: `accuracyAllowance = Math.min(accuracy, 50)`.
   - Khoảng cách thực tế tính xét duyệt: `effectiveDist = Math.max(0, rawDist - accuracyAllowance)`, hợp lệ khi `effectiveDist <= Radius_Meters`.
3. **Không lưu đệm tọa độ cũ (`Fresh GPS Only` + Warm-Up 2 bước)**:
   - Trên thiết bị Sinh viên ([`js/schedule-config.js`](js/schedule-config.js) `acquireLiveHighAccuracyGps` & [`js/student.js`](js/student.js)): `window.cachedGPS = null`. Gọi đồng bộ `navigator.geolocation.getCurrentPosition` ngay trên luồng click để bật hộp thoại xin quyền, và nếu kết quả đầu còn thô (`accuracy > targetAccuracyMeters`, mặc định >65m/100m tuỳ ngữ cảnh) sẽ tự chạy `watchPosition` (`enableHighAccuracy: true, maximumAge: 0`) tối đa vài giây để chốt vệ tinh chính xác hơn.
   - Cửa sổ dùng lại tọa độ vừa xác minh: `15s`, dùng một lần. Tọa độ đã khóa trước khi nhập PIN của Phiên 2 chỉ được nhận nếu không quá `60s`, nếu cũ hơn sẽ lấy GPS mới.
4. **Tâm lớp, Địa điểm xác thực (`VERIFIED_PLACES_V1_`) & chế độ lấy tâm (`Location_Mode`)**:
   - **Tâm lớp do giảng viên đặt** trên bản đồ (Leaflet / OpenStreetMap), bằng GPS, hoặc dán tọa độ / link Google Maps. Lớp chưa có tâm **bắt buộc** đặt tâm trước phiên đầu tiên. Script Property tùy chọn `QR_DEFAULT_CAMPUS_LATLNG` đặt giá trị mặc định.
   - **Địa điểm xác thực bền vững (`VERIFIED_PLACES_V1_<classId>` trong `ScriptProperties`)**: mỗi lớp lưu tối đa `5` địa điểm (các điểm trong `200m` gộp thành một) từng có **≥3 sinh viên điểm danh thật** (`STUDENT_APP`, `P/L`). Chỉ đọc `ScriptProperties` O(1) (tối đa `<= 8000B`, không quét lại `Attendance_Log` mỗi lần hết cache 10 phút; có backfill lười 1 lần cho dữ liệu cũ). Khi phiên `LOCKED` đạt `>= 3` sinh viên sạch, `SES_VP_TRK_<sessionId>` tự nâng hạng/gộp địa điểm và đồng bộ danh sách `sessionIds` để chống đếm trùng hoặc bỏ sót thu hồi khi phát hiện `dupWith` (`P3-12`).
   - **Phân loại GPS giảng viên** (`TEACHER_GPS`). GPS sai số `> 100m` hoặc thiếu sai số thì **không bao giờ** ghi vào tâm lớp:
     - GPS tốt, cách tâm hoặc một địa điểm xác thực `≤ 200m`: khóa theo GPS và cập nhật tâm.
     - GPS tốt, cách `200m – 850m` (`QR_CAMPUS_MAX_M`): khóa theo GPS nhưng chỉ lưu tâm mới sau khi **≥3 sinh viên xác nhận** ở nơi mới (Audit `CLASS_CENTER_SET`, nguồn `AUTO_CONFIRMED`).
     - GPS tốt, cách `> 850m`: chế độ **DUAL**. Nhận sinh viên gần GPS giảng viên hoặc gần tâm/địa điểm đã xác thực. Khi một phía đủ 3 sinh viên thì khóa phía đó, sinh viên ở phía còn lại bị trả về vắng (không đè điểm chấm tay / Sheet). Hiển thị nhẹ `NEW_PLACE_PENDING` / `DUAL_PENDING` kèm `(x/3)`.
     - GPS kém hoặc không có: dùng chế độ dự phòng bên dưới, không ghi tâm.
   - **Dự phòng (`STUDENT_AVG_3`)**: khi không có GPS giảng viên tốt, khóa theo cụm **từ 3 sinh viên trở lên** trong `QR_FALLBACK_MAX_M` (mặc định `200m`) quanh tâm lớp hoặc một địa điểm xác thực. Sinh viên ngoài cụm bị trả về vắng và ghi Audit `ANCHOR_OUTLIER_REVERTED` (không đè điểm chấm tay / Sheet). Tâm theo cụm **chỉ dùng cho buổi đó**.
   - **Tâm sai/cũ tự lành**: khi GPS giảng viên tốt ở gần một địa điểm xác thực, tâm lớp tự đổi về địa điểm đó.
   - **Đặt tâm lớp bằng tay**: lớp chưa có tâm thì lưu ngay (thiết lập lần đầu); lớp đã có tâm thì chỉ áp cho phiên đang mở, lưu lâu dài khi đủ 3 sinh viên xác nhận. Ghim cách tâm cũ `> 850m` phải bấm Xác nhận hai lần.
   - **Hủy phiên mở nhầm (`CANCEL_MISTAKEN_SESSION`)**: không đổi tâm lớp và xoá `VERIFIED_PLACES_V1_<classId>` để tính lại sạch nếu phiên vừa huỷ từng góp điểm.
   - Sinh viên bị gắn cờ chống giả GPS (`FROZEN_GPS`, `DUPLICATE_COORDS`, `mockGpsSuspect`) không được dùng làm mẫu tâm (`FROZEN_GPS` kiểm tra tại `analyzeGpsReadingTrail` / `inspectGpsForSpoofing` phía client; `STALE_GPS_TIMESTAMP` đối chiếu theo đồng hồ bù độ lệch giờ máy chủ `ccsServerClockOffsetMs`).
   - **Múi giờ** đọc từ Script Property `QR_TIMEZONE` (mặc định múi giờ script, rồi `Asia/Ho_Chi_Minh`); chỉ tự lưu múi giờ giảng viên khi hệ thống chưa có phiên nào.

---

## 5. Quy tắc Khóa Thiết Bị 1-1 & Chống Gian Lận (`Anti-Cheat`, `code3.15.1.text`)

Được quy định tại `handlePing`, `handleStudentCheckIn`, `handleTeacherResetDevice`, `planDevicePending_`, `evaluateRound2Pin10s_` và `sanitizeSheetCell_` trong [`code3.15.1.text`](code3.15.1.text). Phía thiết bị lưu thêm Device Vault 3 lớp (`localStorage` + Cookie 365 ngày + `IndexedDB` `CCS_Security_Vault_v1`) và chặn tab ẩn danh/Private:

1. **Khóa Thiết bị 1-1 (`Device_Registry` sheet) & Chờ mở khóa đúng máy (`DEV_PEND_` / `DEVICE_REBOUND`)**:
   - Mỗi `Student_ID` chỉ được gắn với **1 `Device_ID` (`ACTIVE`)** và mỗi `Device_ID` chỉ được gắn với **1 `Student_ID`**.
   - Sau khi liên kết thành công, ô nhập MSSV trên điện thoại sinh viên bị khóa cố định (`readonly`).
   - Khi sinh viên bị từ chối vì `[DEVICE MISMATCH]` sau khi đã qua bước PIN/QR & GPS (chưa từng nghi gian lận, không dùng máy trùng người vừa điểm danh, và máy cũ chưa điểm danh hôm nay ở lớp đó), `planDevicePending_` (commit **bên trong `LockService`**) lưu tạm `DEV_PEND_` trong 30 phút.
   - Khi Giảng viên bấm **Mở khóa** (`handleTeacherResetDevice`), nếu có `DEV_PEND_` hợp lệ, nút chuyển sang trạng thái chờ gắn đúng thiết bị đó (`DEVICE_REBOUND` giữ nguyên giờ đến lần thử đầu nếu mở khóa trong 10 phút và trong bán kính 50m); nếu không có `DEV_PEND_` hoặc nghi gian lận, trạng thái chuyển `REVOKED` và chỉ gắn lại qua điểm danh trong phiên đang mở trong 15 phút.
   - **Cô lập dấu thiết bị đã dùng theo từng lớp (`DEV_OK_<studentId>_<classId>`)**: khoá cache `DEV_OK_` (`43200s` TTL) tách riêng theo cặp `(studentId, classId)` trong cả `handleStudentCheckIn` và `usedTodayInClass_` để sinh viên học nhiều lớp trong cùng 1 ngày không bị báo nhầm `OLD_DEVICE_USED` khi sang lớp thứ hai.
2. **Bảo vệ luồng `PING` (`handlePing`) & chống Formula Injection (`sanitizeSheetCell_`)**:
   - `handlePing` chỉ trả `enrolledClassIds`, `studentStats` (giới hạn trong `enrolledClassIds`), `anchorNotices`, và `activeGroupSplit` khi **`studentAuth === true`** (trình duyệt gửi đúng `deviceCred` khớp `Device_Registry`). Khi chưa xác thực, mọi trường dữ liệu cá nhân đều bị ẩn hoàn toàn.
   - Mọi hàm ghi Sheet (`Attendance_Log`, `Pin_Check_Log`, `Device_Registry`, `Audit_Log`, `Classes_Config`, và các tab lớp) đều lọc dữ liệu chuỗi người dùng qua **`sanitizeSheetCell_`** (chặn tiền tố `=`, `+`, `-` khi dài > 1, `@`, `\t`, `\r`, giữ nguyên dấu `'-'` vắng chuẩn, và gộp ký tự xuống dòng).
3. **Bảo vệ mã `PIN_10S` (`evaluateRound2Pin10s_`)**:
   - Từ chối ngay nếu `checkMs <= 0` (`PIN_WRONG`), khóa 25 giây sau 4 lần nhập sai (`PIN_LOCKED`).
   - Ở giữa khung 10s (`10000 - offsetIntoBucketMs > futureGraceMs`), dò các bucket quá khứ **`-2..-6` trước bucket tương lai `+1`** (`[0, -1, -2, -3, -4, -5, -6, 1, 2]`) để phân biệt chính xác `PIN_EXPIRED` với `PIN_WRONG`.
4. **Gắn cờ nghi vấn mềm (`Soft-Flag` — Vẫn cho điểm danh nhưng báo cảnh báo cho Giảng viên)**:
   - `SUSPECT_WITH_DEVTOOLS`: Phát hiện can thiệp định vị (giả lập GPS, DevTools) từ phía trình duyệt (`FROZEN_GPS`, `MOCK_ACCURACY_PATTERN`, `STALE_GPS_TIMESTAMP`, `F12_GEO_OVERRIDE`).
   - `SUSPECT_PIN_RELAY`: Phiên `PIN_10S`, nghi vấn nhận mã PIN qua tin nhắn (nhập quá sát thời điểm xoay mã so với thời gian chờ hợp lý).
   - `SUSPECT_WITH_<MSSV>` (Trùng tọa độ tuyệt đối): 2 thiết bị có `Lat` và `Lng` trùng khớp tuyệt đối tới **6 chữ số thập phân** (`0.000000`) trong vòng **`45 giây`** (đồng thời thu hồi đóng góp của phiên khỏi `VERIFIED_PLACES_V1_`).
   - `SUSPECT_WITH_<MSSV>` (Trùng vân tay phần cứng `deviceFp`): 2 trình duyệt trên cùng 1 điện thoại (ví dụ Safari + Chrome hoặc Ẩn danh) có cùng `Canvas + WebGL + Screen + Cores + Memory hash` điểm danh cách nhau **`<= 20 giây`** và khoảng cách **`<= 5m`**.
5. **Giới hạn Thiết kế & Khuyến nghị Vận hành Bảo mật (`H10`, `H11`)**:
   - **Định danh dựa trên MSSV & gắn thiết bị lần đầu (`H10` — Trust-on-First-Use)**: Hệ thống không yêu cầu tài khoản SSO trường mà định danh bằng `MSSV` kết hợp khóa thiết bị đầu tiên (`Trust-on-First-Use` trong `Device_Registry`). Khi cổng `Registration_Open` đang mở (`MỞ`), người biết một `MSSV` chưa đăng ký có thể gắn thiết bị trước cho mã đó. **Khuyến nghị vận hành**: Giảng viên nên khóa cổng đăng ký thiết bị mới (`ĐK thiết bị: KHÓA` / `Registration_Open = NO`) ngay sau tuần học đầu tiên, và chỉ mở khóa từng sinh viên tại lớp qua nút `Mở khóa`.
   - **Tọa độ GPS phía trình duyệt ở chế độ 1-Chạm so với `PIN_10S` (`H11` — `STATIC` vs `PIN_10S`)**: Ở chế độ `STATIC` (1-Chạm, `BUTTON_GPS_CHECKIN`), tọa độ GPS do trình duyệt phía client gửi lên nên chỉ kiểm chứng được ở mức trình duyệt kèm các cờ nghi vấn mềm (`Soft-Flag`). Khi cần bằng chứng hiện diện vật lý mạnh tại phòng học, Giảng viên bật Phiên 2 ở chế độ **`PIN_10S`** (mã PIN 4 số đổi mỗi 10 giây chiếu trực tiếp tại lớp).

---

## 6. Quy tắc Nhận Diện Lịch Học Tự Động (`js/schedule-config.js`, `js/student.js`)

Được quy định tại [`js/schedule-config.js`](js/schedule-config.js), [`js/student.js`](js/student.js) và `parseClassScheduleInfoBackend` trong [`code3.15.1.text`](code3.15.1.text):

1. **Khung giờ tiết học chuẩn IUH (`PERIOD_SLOTS`)**:
   - **Tiết 1–3**: `06:30 – 09:00`
   - **Tiết 4–6**: `09:00 – 11:30`
   - **Tiết 7–9**: `12:30 – 15:00`
   - **Tiết 10–12**: `15:00 – 17:30`
   - **Tiết 13–15**: `17:30 – 20:00`
   - **Tiết 16–18**: `20:00 – 22:30`
   - *Độ trễ nhận diện sớm (`EARLY_BUFFER_MINS`)*: **`15 phút`** trước giờ bắt đầu ca học.
2. **Thứ tự ưu tiên, Multi-Open & Đồng bộ lịch động (`resolveActiveClassBySchedule`, `cc_cached_schedules`)**:
   - **Không cài cứng lịch cá nhân (`CLASS_SCHEDULE = []`)**: toàn bộ lịch học động của giảng viên (`calendarEvents` + `classSchedules`) được lưu tự động xuống `localStorage` dưới khóa **`cc_cached_schedules`** (`loadCachedSchedules_`, `saveCachedSchedules_`, `getEffectiveScheduleEntries_`).
   - **Phân giải phiên đang mở (`OPEN_SESSION` vs `MULTIPLE_OPEN`)**:
     - Có đúng **1 lớp** đang mở phiên (`sessionOpenNow === true`) $\rightarrow$ chọn ngay lớp đó (`source: 'OPEN_SESSION'`).
     - Có **$\ge 2$ lớp** cùng mở phiên đồng thời $\rightarrow$ `resolveActiveClassBySchedule` thu hẹp phạm vi đối chiếu **Google Calendar / Thứ-Tiết Sheet / `cc_cached_schedules`** vào đúng nhóm `openClasses`; nếu vẫn không khớp ca học hiện tại thì trả về `matchedClassId: ''`, `source: 'MULTIPLE_OPEN'`, `isOffHours: false` (trên giao diện Sinh viên không fallback bừa vào lớp mở đầu tiên mà hiển thị gợi ý `stu_hint_multiple_open` yêu cầu chọn lớp).
     - Không có lớp mở $\rightarrow$ đối chiếu lần lượt **Google Calendar** $\rightarrow$ **Thứ + Tiết học trên Sheet / `Class_Name`** $\rightarrow$ **`cc_cached_schedules`**.
   - **Giữ lựa chọn tay của Sinh viên qua nhịp `PING` 5 giây**: biến `lastAutoFocusedOpenSessionId` kết hợp `studentHasManuallySelectedClass` bảo đảm phiên đơn mới mở chỉ tự động nhảy vào ô chọn lớp **đúng 1 lần đầu** khi xuất hiện `activeSessionId` mới; nếu sinh viên đổi tay sang lớp khác trong cùng phiên, các nhịp `PING` kế tiếp tôn trọng lựa chọn tay.
   - **Đồng bộ đa lớp động & Vault 3 tầng**: `syncStudentLiveScheduleFromServer()` luôn `await ensureDeviceVaultReady()` trước khi đọc hồ sơ, sau đó mới gọi `PING`, đọc tươi lại `getStudentProfiles()[activeInst]` sau `await callBackend`, dựng lại `enrolledClasses` theo `enrolledClassIds` + `studentStats`, và lưu đồng bộ cả 3 tầng (`localStorage`, Cookie `cc_stu_min_profile`, `IndexedDB` `CCS_Security_Vault_v1`). Khi nhận `ERR_PIN_REQUIRED` (kèm `classId`/`className` từ smart-fallback của Backend) hoặc biên lai, `ensureClassInStudentProfile_` nạp đầy đủ metadata phiên và render `<option>` trước khi gán `selClassEl.value` để khung `PIN_10S` không bị đóng sập.
   - **Tách ngày khỏi tên lớp khi đọc Thứ-Tiết (`B19`)**: `parseClassScheduleInfoBackend` (và `sync.txt`) loại bỏ chuỗi ngày `dd/MM/yyyy` khỏi `className` trước khi khớp regex tiết/thứ, tránh nhận nhầm ngày học bù thành tiết học.

---

## 7. Quy tắc Đồng Bộ File Điểm Danh, Định Dạng MSSV & Hợp Nhất Backend (`sync.txt`, `code3.15.1.text`)

Được quy định tại `openAttendanceStyleDialog`, `updateTargetAttendanceFile_`, `normalizeStudentId_`, `pickStudentIdCellSync_`, `parseDateCell_`, `parseDateString_`, `scanSheetDateColumns_`, `detectSheetLayout_`, `safeSheetCell_` trong [`sync.txt`](sync.txt) và các hàm tương ứng trong [`code3.15.1.text`](code3.15.1.text):

1. **Tùy biến Ký hiệu & Màu nền Điểm danh (`5. Attendance Mark Settings`)**:
   - `openAttendanceStyleDialog` hỗ trợ 3 chế độ: **`CENTER`** (`P` trống, `L` vàng `#ffff00`, `E` cam `#ff9900`, `-` chữ `'x'`), **`PLA`** (`P`, `L`, `E`, `A`), và **`CUSTOM`** (nhập chữ & màu Hex riêng cho `P`, `L`, `E`, `-`).
   - `updateTargetAttendanceFile_` ghi nhận đủ cả 4 trạng thái (gồm nhánh `E` với `excusedText`/`excusedBg`) theo cột ngày khớp `(targetDay, targetMonth, targetYear)`.
2. **Đồng bộ từ Master Sheet sang File Điểm danh Lớp (Google Sheet / `.XLSX`)**:
   - Gom tất cả các phiên mở trong cùng 1 ngày (`dd/MM/yyyy`) và điền vào đúng cột ngày trên File Lớp theo cấu hình đã chọn.
   - Lưu bản chụp ô cũ (`previousCells` trong `_Undo_Backup_Cache`, định dạng cột A `@` trước khi ghi chunk 35k, `B17`) để hỗ trợ hoàn tác 1 chạm (`3. Undo Last Action`).
   - Chặn XSS hội thoại dialog qua `escapeHtml_` thoát cả `[[` và `]]` (`B18`), và lọc mọi ô ghi Sheet qua `safeSheetCell_` / `sanitizeSheetCell_` (`B16`).
3. **Chuẩn hóa & bảo toàn MSSV số 0 đầu (`B11`, `B12`, `B23`, `B24`)**:
   - `sync.txt` (`normalizeStudentId_`, `getStudentIdRule_`) đọc `STUDENT_ID_RULE_V1` (mặc định `{"minLen":3,"maxLen":20,"minDigits":2}`). Khi có tên sinh viên hợp lệ đi kèm (`optionalNameVal`), cho phép nới `minLen`/`minDigits` và tránh từ chối nhầm mã dạng ngày (`B12`).
   - Cả `normalizeId` (`Code.gs`) và `normalizeStudentId_` (`Sync.gs`) cùng loại bỏ ký tự Unicode tàng hình (`\u200B-\u200D\uFEFF`), dấu nháy đơn đầu (`^'+`), và hậu tố `.0` (`B23`).
   - Cả `pickStudentIdCell_` (`Code.gs`) và `pickStudentIdCellSync_` (`Sync.gs`) đều đọc `getDisplayValues()`, trim khoảng trắng trước khi kiểm tra `/^0\d+$/` (`B24`), ép định dạng text `@` cho cột B MSSV trên tab mới lẫn tab cũ (`B11`).
4. **Phân tích Ngày & Bố cục Sheet (`B13`, `B14`, `B15`)**:
   - `parseDateCell_` xử lý chuẩn xác Date cross-TZ và cross-realm (`vm` / GAS); `parseDateString_` kiểm tra ngày hợp lệ theo lịch thực & năm nhuận; `scanSheetDateColumns_` nhận diện vắt năm đầu học kỳ (`B14`).
   - `detectSheetLayout_` ưu tiên tiêu đề `MSSV` hơn `ID` và tránh nhận nhầm ghi chú 1 cột thành tên 2 cột (`B15`).
5. **Đọc ngược ô điểm danh (`Sync -> Master Sheet`) & Hợp nhất 5 cụm hàm `Code.gs`/`Sync.gs`**:
   - `classifyMarkFromStyle_` ưu tiên đối chiếu bộ ký hiệu & màu `CUSTOM` (bao gồm cả `presentBg`) trước khi rơi về nhận diện màu `RED_SKIP` $\rightarrow$ vàng/cam (`47°–69°` / `17°–46°`) $\rightarrow$ ký hiệu mặc định `X / A / P / L / E`.
   - 5 cụm hàm trùng lặp giữa `Code.gs` và `Sync.gs` (`isRound2Session_`, `pickStudentIdCell_`, `normalizeId`, `classifySheetCellColor_`, `parseClassScheduleInfoBackend`, `sanitizeSheetCell_`) đã được hợp nhất dùng hàm chung trong `Code.gs`, đồng thời giữ nguyên nhánh fallback cục bộ (`typeof fn === 'function' ? fn(...) : localFallback(...)`) trong `sync.txt` để chạy kiểm thử độc lập 100%.

---

## 8. Quy tắc Giao Diện (`Utilitarian UI`), Trình Duyệt & Quản Lý Phiên Bản

1. **Giao diện Học thuật Tinh gọn (`No AI Icons`) & Chuẩn Hóa I18N (`t(key, params)`)**:
   - **Tuyệt đối không sử dụng Emoji / AI Icons** trên toàn bộ giao diện Web (`index.html`, `css/styles.css`, `js/*.js`).
   - Dùng Typography rõ ràng (`Be Vietnam Pro` + `JetBrains Mono`) và chấm tròn `7px` (`.att-dot`) cho `P / L / E / A`.
   - Toàn bộ chuỗi giao diện dùng chung từ điển song ngữ `I18N` (**566 key đối xứng 100% VI/EN**) qua `t(key, params)` (`applyLanguage()` dịch cả `[data-i18n-aria]` và `document.title`), không để logic `currentLang === 'en'` hay `getUiLang_() === 'en'` rải rác trong `student.js` hay `teacher.js`.
   - **Modal Focus Trap & Ngăn xếp `Esc`**: toàn bộ 3 modal (`#app-modal`, `#center-modal`, `#confirm-modal`) có `role="dialog"` / `role="alertdialog"`, vòng lặp focus `Tab`/`Shift+Tab`, khôi phục focus về phần tử mở khi đóng, và thứ tự `Esc` theo tầng (`#confirm-modal` > `#center-modal` > `#app-modal` > PIN spotlight) nhờ `e.stopImmediatePropagation()`.
   - **Quản lý Timer & Phiên bản Web (`CLIENT_APP_VERSION`)**: chuyển chế độ `TEACHER <-> STUDENT` dọn sạch toàn bộ interval/timeout (`stopAllTeacherTimers()`, `stopStudentLiveSessionPolling()`, `hideUndoToast()`) kèm biến epoch chống race `await`; `maybeScheduleSilentVersionReload_` tự reload êm tối đa 1 lần khi `compareSemver_(serverVersion, CLIENT_APP_VERSION) > 0` (dùng khóa `sessionStorage` `cc_ver_reloaded_<ver>` kèm dự phòng `window.name` khi `sessionStorage` bị chặn, và hoãn sang `_pendingReloadVersion` nếu đang nộp bài, đo GPS, thao tác giảng viên, nhập `#stu-p2-pin-box`, hoặc đang mở modal).
2. **Quy tắc Đánh số Phiên bản & Đồng bộ (`changelog-and-versioning.md`)**:
   - Mỗi lần cập nhật tính năng hoặc sửa lỗi: tăng `SYSTEM_VERSION` (`X.Y.Z`), đổi tên file [`code<X.Y.Z>.text`](code3.16.0.text) ở cả thư mục máy và trên Google Drive (`14mEoxJJ1_USzlYorIvnZBHJwzzK1KDOj`) khi có thay đổi backend, cập nhật [`sync.txt`](sync.txt) (`1TA3scTqHwz8btQYJbzDSPiP6K3QCsxyA`), [`changelog.md`](changelog.md) (`18y2_402KSn4KfRZ0LExDlnCmB6UsqGPz`) song ngữ Anh–Việt, `CLIENT_APP_VERSION` (`js/schedule-config.js`), tiêu đề các file JS và query string `?v=<X.Y.Z>` ở `index.html`.
3. **Quy tắc Sửa Code Tối Thiểu & Kiểm Thử Thực Tế (`ui-demo-preview.md`)**:
   - **Chỉ sửa đúng chỗ cần sửa**: can thiệp đúng dòng/hàm cần thay đổi, không tự ý thêm comment giới thiệu hay văn bản UI ngoài yêu cầu.
   - **Kiểm thử trên Windows & Linux**:
     - Thay đổi **Giao diện / Layout**: trên Linux dựng bản nháp `/tmp/ccs-demo`; trên Windows kiểm định qua Headless Chromium CDP (`test-p4-chromium-audit.js` ở 5 kích thước `320px`, `390px`, `412px`, `768px`, `1920px`) hoặc preview tĩnh.
     - Thay đổi **Code / Logic / Backend**: chạy bộ test thực tế `node ".agent/skills/appscript-deploy/scripts/run-all-tests.js"` (**25 bộ test**) và `node ".agent/skills/appscript-deploy/scripts/deploy-appscript.js" --stage-only` để đóng gói `.clasp/` kiểm chứng trước khi deploy.

---

## 9. Quy tắc Lịch Phòng/Bài Học, Chống Mất Phiên MSSV & Điểm Danh Học Bù Chéo Lớp (`v3.16.0`)

1. **Lịch Bài học & Nạp Phòng học bên ngoài (`Lesson_Schedule`, `GET_MAKEUP_SCHEDULE`)**:
   - Tab `Lesson_Schedule` lưu chuẩn chung theo cấu trúc 9 cột (`Date | Class_ID | Course_Group | Slot | Room | Lesson_Code | Lesson_Title | Status | Note`). Ghép buổi bù luôn theo `Lesson_Code` (không theo số thứ tự buổi) để chính xác ngay cả khi các lớp lệch buổi do ngày nghỉ.
   - Script Property tùy chọn `ROOM_SOURCE_SHEET_ID` / `ROOM_SOURCE_TAB` (mặc định `Lịch theo ngày`) chỉ-đọc, kiểm tra `lastUpdated` trước khi đọc, cache 15 phút và trả cờ `roomSourceError` nếu nguồn lỗi. `GET_MAKEUP_SCHEDULE` trả lịch công khai không PII; `enrolledClassIds` và `studentAbsentDates` chỉ trả khi qua `isStudentCredentialVerified_`.
2. **Chống Mất Liên Kết MSSV (`resolveActiveStudentByCredential_`, `navigator.storage.persist`)**:
   - Khi trình duyệt mất `cc_student_profiles` nhưng còn `credential` `ACTIVE` trong Cookie/IndexedDB, `PING` tự khôi phục `studentId`, `fullName`, `enrolledClasses` từ `Device_Registry` (tuyệt đối không khôi phục dòng `REVOKED`; xóa cache `CRED_SID_` ngay khi `TEACHER_RESET_DEVICE` hoặc `startNewSemesterWizard`).
   - Toàn bộ hàm đọc credential (`syncStudentLiveScheduleFromServer`, `loadStudentMakeupSchedule`, `executeStudentCheckIn`) phải `await ensureDeviceVaultReady()` trước khi đọc; giao diện chỉ cảnh báo nhẹ sau 2 lần `studentAuth === false` liên tiếp và không tự xóa profile cục bộ.
3. **Điểm Danh Học Bù Chéo Lớp (`Makeup_Log`, `handleStudentMakeupCheckIn_`, `TEACHER_REVOKE_MAKEUP`)**:
   - **Điều kiện & Bảo mật**: SV thuộc roster lớp gốc (`homeClassId`), không thuộc roster lớp dạy bù (`hostClassId`), cùng `Course_Group`, lớp Host đang mở phiên, qua đủ Khóa Thiết bị 1-1 + GPS phòng lớp Host (chỉ-đọc, không thay đổi tâm/anchor lớp Host) + `PIN_10S` Phiên 2 lớp Host.
   - **Cô lập 100% lớp Host**: Mọi lượt học bù chỉ ghi vào `Makeup_Log` (và `Attendance_Log` của lớp gốc khi áp dụng), tuyệt đối không ghi vào `Attendance_Log` của lớp Host nên không làm sai sĩ số hay đồng bộ nhầm sang file lớp Host.
   - **Quy đổi Bù sau & Bù trước + Ưu tiên `TEACHER_MANUAL`**:
     - Bù sau (`Home_Date <= today`): ghi `MAKEUP_APP_<hostClassId>` vào `Attendance_Log` của lớp gốc (`State = APPLIED`) để `Sync.gs` tự đẩy lên Drive; chặn trùng (`ERR_MAKEUP_DUPLICATE`) và đã có mặt (`ERR_MAKEUP_ALREADY_PRESENT`).
     - Bù trước (`Home_Date > today`): lưu `State = PENDING_FUTURE`, trả về qua `pendingMakeupReceipts` trong `PING` (hiển thị dải & dòng "Đã học bù sớm" trên giao diện SV) và tự động ghi vào lớp gốc khi lớp gốc đến `Home_Date` (`applyPendingMakeupsForClassDate_`), đồng thời nhân bản sang danh sách sống cả Phiên 1 lẫn Phiên 2 (`OPEN_ROUND_2`) của lớp gốc.
     - Mọi thao tác quy đổi/thu hồi tuyệt đối không ghi đè `TEACHER_MANUAL` và không hạ `P` xuống `L`.
   - **Đồng bộ Phiên 2 lớp Host, Ghi nhận thủ công & Hủy 1 chạm**: Nếu lớp Host mở Phiên 2 và đóng mà SV học bù không điểm danh Phiên 2, hệ thống tự chuyển `State = REVERTED_P2` và thu hồi dòng `MAKEUP_APP_` ở lớp gốc (`reconcileExpiredMakeupP2_`, chạy đồng bộ cả trong `Sync.gs` và Nút 2 `syncTodayAttendance`). Giảng viên lớp Host theo dõi danh sách khách tại `#tea-makeup-guests-box`, có thể hủy 1 chạm qua `TEACHER_REVOKE_MAKEUP`, hoặc ghi nhận SV học bù thủ công qua nút `+ Học bù` (`TEACHER_LOOKUP_MAKEUP_STUDENT` + `TEACHER_MANUAL_MAKEUP`).
