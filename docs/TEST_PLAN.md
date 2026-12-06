# Kế Hoạch Kiểm Thử Toàn Diện Cairn Ledger (FundHub)

Tài liệu này mô tả chiến lược kiểm thử đa tầng, danh mục các bộ test tự động, bảng đối chiếu 1:1 toàn bộ yêu cầu bảo mật từ [security_spec.md](../security_spec.md), danh sách kiểm thử thủ công (Manual UAT Checklist), quy trình vận hành (Runbook) trên máy local và CI/CD, cùng tiêu chí nghiệm thu phát hành cho Cairn Ledger (FundHub).

---

## 1. Tổng quan & Ma trận kiểm thử (Test Matrix)

| Tầng | Mức độ | Công cụ / Môi trường | Phạm vi chính | Ngưỡng chặn (Gate) |
| :--- | :--- | :--- | :--- | :--- |
| **Tầng 0: Static & Rules Lint** | P0 | `tsc --noEmit`, `oxlint`, `eslint` (`@firebase/eslint-plugin-security-rules`) | Kiểu TypeScript toàn bộ `src/` + `tests/`, quy tắc React Hooks & unused vars, cú pháp & bảo mật `firestore.rules` | 0 lỗi, 0 cảnh báo |
| **Tầng 1: Unit Tests** | P0 | Vitest (`jsdom` + `fake-indexeddb`) | Toán học kế toán (`ledgerMath`), VietQR/CRC-16, IndexedDB offline cache/queue, mẫu chia sẻ Zalo/Messenger, Audit ZIP/SHA-256/Backup/Parser, bộ lọc quick-entry & regressions Wave 1–3 | 100% Pass |
| **Tầng 2: Firestore Security Rules** | P0 | `@firebase/rules-unit-testing` + Firestore Emulator (`cloud-firestore-emulator-v1.22.0.jar`, cổng `8089`) | 8 invariants cốt lõi & 18 attack vectors trong `security_spec.md`, `fund_permissions`, `contribution_requests`, `settlement_items`, `einvoice_index`, `processed_bank_txs`, `sync_quarantine`, Actions 1c/2/3/4 | 100% Pass (14/14 test suites) |
| **Tầng 3: Service Integration & Critical UI** | P1 | Vitest + React Testing Library + Stateful in-memory Firestore mock | Luồng nghiệp vụ đa bước (khóa hóa đơn điện tử, webhook ngân hàng, rollover liên kỳ, offline flush & quarantine, backup round-trip) và component trọng yếu (`ReverseTransactionModal`, `QuickJoinPage`, `OfflineSyncView`, `OverviewView`, `ShareSheetModal`, `QuickTransactionSheet`) | 100% Pass |
| **Tầng 4: Build & E2E Browser Smoke** | P2 | `vite build` + Playwright (`vite preview` cổng `4173`, Desktop `1440x900` & Mobile `390x844` / `360x800`) | Render public routes (`/`, `/privacy`, `/terms`, `/import`, `/p/:token#m=...`, `/join/:token`), chuyển ngữ `vi`/`en`, không tràn ngang mobile, lazy-load Firestore chunk, `noindex, nofollow` & XÓA `#m=` trên URL, PWA `manifest.webmanifest` & `sw.js` | 100% Pass (Desktop & Mobile) |
| **Tầng 5: Manual UAT** | Release | Trình duyệt thực + iOS Safari / Android Chrome PWA + Firebase Project | Google OAuth popup/redirect, quét camera QR thật, chia sẻ Zalo/Messenger thực tế, tải file `.xlsx`/`.zip` mở trên Excel, cài đặt PWA & ngắt mạng thật | Đạt 100% checklist P0/P1 |

---

## 2. Danh mục bộ test tự động (Automated Test Inventory)

> Lưu ý cấu hình: [`package.json`](../package.json) cấu hình `npm test` chạy Vitest với `--exclude tests/rules/** --exclude tests/e2e/**` để tách biệt các suite cần Emulator hoặc trình duyệt thật khỏi unit/integration test thông thường.

### 2.1. Vitest Unit, Integration & Component UI (`npm test` — 18 files, 84 tests)

#### Nhóm Unit & Regression Tests (11 files, 59 tests)

| STT | File test | Số test | Trạng thái | Nội dung kiểm thử chính |
| :---: | :--- | :---: | :--- | :--- |
| 1 | `tests/ledgerMath.test.ts` | 19 | Có sẵn | Làm tròn `EQUAL` (giữ phần dư vào Quỹ chung), `WEIGHTED`, `EXACT_AMOUNT`, `PERCENTAGE`, zero-sum invariant, `CARRY_OVER_OUT`/reversal, `CARRY_OVER_IN` âm, `ROLLUP` thành viên ảo & `P2P_MIN_TRANSFERS`, pre-flight guards trước khi `SETTLING`, mã kỳ chuẩn ngân hàng & ASCII sort, `ACC-01..ACC-09`, `BIZ-02`, `SEC-03`. |
| 2 | `tests/vietqr.test.ts` | 5 | **Mới** | Tính checksum CRC-16/CCITT-FALSE, khử dấu tiếng Việt & giới hạn 50 ký tự ASCII cho nội dung chuyển khoản, tra cứu BIN ngân hàng Việt Nam (`findBankByBin`), build/decode vòng khép kín VietQR tĩnh (`11`) & động (`12`) + phát hiện sửa sai 1 ký tự CRC, render QR SVG/PNG offline. |
| 3 | `tests/offlineDb.test.ts` | 3 | **Mới** | Chạy trên `fake-indexeddb`: hàng đợi FIFO sắp theo `queued_at`, cô lập dữ liệu giữa nhiều `workspaceId` & `ownerUid`, xóa item đơn lẻ; lưu/tải snapshot có guard chống field mảng bị hỏng & gộp lịch `scheduleOfflineSnapshot`; `clearAllOfflineData` xóa sạch cả queue và snapshot store. |
| 4 | `tests/shareTemplates.test.ts` | 4 | **Mới** | Tạo URL chia sẻ kèm `#m=` (claim token) và `#u=` (member ID); format nhãn trạng thái kỳ song ngữ `vi`/`en`; mẫu báo cáo nhóm Zalo/Messenger sắp xếp người nợ giảm dần, gom nhóm khi > 15 thành viên và ẩn thông tin ngân hàng khi `CLOSED`; mẫu tin nhắn cá nhân hóa theo trạng thái nợ/nhận hoàn/đã cân bằng/link claim. |
| 5 | `tests/exportEngine.test.ts` | 4 | **Mới** | Hash SHA-256 thực (`computeSha256Hex`) & phát hiện sai lệch 1 byte; tạo Audit ZIP (`buildAuditZipBundle`) chứa Excel workbook, `audit_trail.csv` (UTF-8 BOM + chống CSV Formula Injection), thư mục `receipts/`, và `MANIFEST_SHA256.txt` chứa dòng kiểm tra invariant = 0; xuất JSON backup workspace/hệ thống có che `join_token`/`claim_token` cho non-admin & CSV UTF-8 BOM (`0xEF 0xBB 0xBF`); parse sao kê ngân hàng CSV RFC-4180 và `.xlsx` ExcelJS + từ chối `.xls` & file > 10MB. |
| 6 | `tests/wave1P0.test.ts` | 3 | Có sẵn | `SEC-01` (`fund_permissions`: chặn `VIEWER`, giới hạn `CONTRIBUTOR` vào `CONTRIBUTION`/`EXPENSE`/`REFUND`, tôn trọng `APPROVER` ở cấp quỹ); `ACC-08` (`buildLedgerWorkbook` Sheet 1 dùng `SUMIFS` lọc `APPROVED` và cột nhóm kế toán `N`). |
| 7 | `tests/wave2P1.test.ts` | 6 | Có sẵn | `LOG-09` tính ngày chạy định kỳ tháng 2/tháng thiếu không lệch UTC; `SEC-10` chặn công thức Excel sau whitespace/newline; `SEC-09` XML parser hóa đơn điện tử từ chối `DOCTYPE`/`ENTITY` (XXE); `SEC-11` `reportClientError` che `/p/:token` & `#m=`; `BIZ-03` phân giải quyền hiệu lực từ `workspace.owner_uid`/`member_roles`; `LOG-08`, `SEC-04`, `SEC-05`. |
| 8 | `tests/wave3P2.test.ts` | 5 | Có sẵn | `ACC-13`/`ACC-16` giữ chính xác phần cent ngoại tệ & làm tròn số tiền lớn; `BIZ-05` parse từ ghép số tiền tiếng Việt & tránh nhầm năm; `BIZ-07` loại trừ `PENDING` khỏi dòng tiền ngày; `ACC-15` `ROLLUP` giải quyết sponsor bị merge; `ACC-11`/`ACC-14` hoàn tiền `ADVANCE` & đảo bút toán ngoài quyết toán. |
| 9 | `tests/quickEntryParser.test.ts` | 2 | Có sẵn | Parse số tiền nói/viết tắt tiếng Việt (`k`, `tr`, `củ`, `triệu`) và tiêu đề không có số tiền. |
| 10 | `tests/importAndSync.test.ts` | 5 | Có sẵn | Tracking đồng bộ quyết toán & phát hiện mục đã đảo; `doesTransactionRequireApproval`; inspect database quỹ cũ & native FundHub backup; làm sạch PII/token trong `errorTelemetry`. |
| 11 | `tests/firestorePerformance.test.ts` | 3 | Có sẵn | Phân biệt lỗi thiếu composite index và `permission-denied`; fast path `hasMatchingSubDoc` (`limit(1)`) + fallback; `subscribeCycleTransactions` không gắn live `onSnapshot` lên kỳ `CLOSED` và cache bất biến giữa các lần mount. |

#### Nhóm Service Integration Tests (1 file, 5 tests)

| STT | File test | Số test | Trạng thái | Nội dung kiểm thử chính |
| :---: | :--- | :---: | :--- | :--- |
| 12 | `tests/serviceWorkflows.test.ts` | 5 | **Mới** | **(1)** `einvoice_index` khóa duy nhất + rollback nếu ghi transaction lỗi, giới hạn hoàn tiền không vượt số dư còn lại (`refund cap`), chỉnh sửa nháp `PENDING` đổi khóa hóa đơn & giải phóng khóa khi `REJECTED`; **(2)** Webhook ngân hàng khớp mã tham chiếu theo độ dài giảm dần (longest-prefix) & bỏ dấu gạch, idempotency 3 lớp (`processed_bank_txs` key `ext_*`), đẩy giao dịch lạ vào `unmatched_incoming` và phân bổ 1-nhiều; **(3)** Rollover liên kỳ across `FULL_ROLLOVER`, `POOL_ONLY_ROLLOVER`, `PARTIAL_ROLLOVER` kèm `overdue_debts` & zero-sum invariant; **(4)** Flush hàng đợi offline lên kỳ `OPEN`, đưa item trỏ vào kỳ đã khóa vào `sync_quarantine` kèm `payload_json`, xử lý `MOVE_TO_CYCLE`/`REOPEN_CYCLE_AND_COMMIT`/`DISCARD`; **(5)** Round-trip `parseFundHubBackup` + `importNativeWorkspaceBundle` bảo toàn toàn vẹn số dư và quan hệ thực thể. |

#### Nhóm Critical UI & Modal Component Tests (6 files, 20 tests)

| STT | File test | Số test | Trạng thái | Nội dung kiểm thử chính |
| :---: | :--- | :---: | :--- | :--- |
| 13 | `tests/criticalViews.test.tsx` | 3 | **Mới** | **(1)** `ReverseTransactionModal`: tính đúng số dư hoàn còn lại sau các lần hoàn trước, chặn hoàn tiền khi offline, submit `REFUND` hợp lệ; **(2)** `QuickJoinPage`: tiêm & dọn dẹp `<meta name="robots" content="noindex, nofollow">`, hiển thị lỗi khi invite thiếu/ngưng hoạt động, hiển thị nút đăng nhập Google khi chưa auth, cảnh báo khi đã là thành viên, submit tham gia thành công; **(3)** `OfflineSyncView`: vô hiệu hóa nút Đồng bộ khi bật chế độ offline giả lập, flush toàn bộ item khi online, ẩn/mở nút khôi phục kỳ `SETTLING` theo phân quyền Admin. |
| 14 | `tests/overviewHero.test.tsx` | 3 | Có sẵn | Hiển thị nút Fund QR ở `GROUP`, `PERSONAL`, `ORGANIZATION` khi có tài khoản ngân hàng, ẩn ở tài khoản tiền mặt hoặc kỳ `CLOSED`; hàng nút hành động không xuống dòng và tự gom vào menu overflow theo số người còn nợ. |
| 15 | `tests/sharingFlow.test.tsx` | 5 | Có sẵn | `ShareSheetModal` (`MEMBER` không ghi `public_cycles`, che thông tin ngân hàng khi bật `privacyMasked`), `OWNER` xuất bản projection + `settlementItems`; `PublicCyclePage` retry khi lỗi mạng & picker tìm kiếm khi > 8 thành viên; `VietQrCard` format đúng tiền tệ & nút Copy Amount. |
| 16 | `tests/quickTransactionSheet.test.tsx` | 5 | Có sẵn | Parse câu nhập nhanh, bật/tắt options, xếp hàng offline khi `simulatedOffline = true`, nhấn `Escape` đóng sheet, bố cục 3 cột (`GROUP`) vs 2 cột (`PERSONAL`), hành vi khi `hideDockedBar = true`. |
| 17 | `tests/memberSplitGrid.test.tsx` | 1 | Có sẵn | Chuyển đổi nút gộp Chọn tất cả / Bỏ chọn tất cả và các chế độ chia tiền. |
| 18 | `tests/uxPolish.test.tsx` | 3 | Có sẵn | `useEscapeKey` stack LIFO & bỏ qua IME composition, `useServiceWorkerUpdate` bỏ qua takeover lần đầu, `getSavedSessionWorkspaceHint`. |

### 2.2. Firestore Security Rules Suite (`npm run test:rules` — 1 file, 14 tests)

- **File**: `tests/rules/firestoreRules.spec.ts` (chạy trên Firestore Emulator cổng `8089` qua `scripts/runFirestoreRulesTests.mjs`).
- **Phạm vi**: Bao phủ toàn bộ 18 attack payloads trong `security_spec.md` cùng các collection mới (`contribution_requests`, `settlement_items`, `einvoice_index`, `processed_bank_txs`, `sync_quarantine`, `fund_permissions`, `workspace_invites`, `public_bundle_hashes`) và các luồng nâng cao (Action 1c email auto-link, Action 2 sửa nháp `PENDING`, Action 3 self-claim xóa `member_secrets`, Action 4 Quick Join).

### 2.3. Playwright E2E Browser Smoke (`npm run test:e2e` — 1 file, 5 tests × 2 projects = 10 lượt chạy)

- **Cấu hình**: `playwright.config.ts` chạy với `vite preview` trên `http://127.0.0.1:4173` cho hai project `desktop` (`1440x900`) và `mobile` (`390x844` + kiểm tra thêm `360x800`).
- **File**: `tests/e2e/smoke.spec.ts` (5 test cases):
  1. Landing Page (`/`): render tiếng Việt chuẩn, không tràn ngang ở `1440x900`, `390x844`, và `360x800`, chuyển ngữ `vi` ↔ `en`, đảm bảo `vendor-firebase-firestore` **không** được tải trước khi người dùng đăng nhập, 0 `pageerror`.
  2. Trang pháp lý (`/privacy`, `/terms`): render đúng heading song ngữ và chuyển ngữ hoạt động bình thường.
  3. Route khôi phục chưa đăng nhập (`/import`): hiển thị thẻ `"Khôi phục Quỹ Cũ"`, nút đăng nhập Google và nút `"← Về trang chủ"` quay về Landing Page an toàn.
  4. Liên kết công khai & mời QR (`/p/:token#m=...`, `/join/:token`): tiêm `<meta name="robots" content="noindex, nofollow">`, xóa `#m=...` khỏi thanh địa chỉ trên `/p/:token`, degrade an toàn khi offline/không có token thật (0 `pageerror`).
  5. Tài nguyên PWA: `GET /manifest.webmanifest` và `GET /sw.js` trả về HTTP 200 với JSON manifest và service worker hợp lệ.

---

## 3. Đối chiếu 1:1 Security Invariants (`security_spec.md` → `firestoreRules.spec.ts`)

### 3.1. Bảng ánh xạ 18 Attack Payloads (`security_spec.md` §2)

| ID | Tên Attack Vector (`security_spec.md`) | Test Case trong `tests/rules/firestoreRules.spec.ts` | Kết quả kỳ vọng |
| :---: | :--- | :--- | :--- |
| **#1** | Audit Log Tamper (`UPDATE`) | `enforces append-only audit_logs & export_bundles and default-deny catch-all` (Dòng ~527) | `PERMISSION_DENIED` kể cả `OWNER` |
| **#2** | Audit Log Deletion (`DELETE`) | `enforces append-only audit_logs & export_bundles and default-deny catch-all` (Dòng ~527) | `PERMISSION_DENIED` kể cả `OWNER` |
| **#3** | Approved Transaction Amount Tamper | `enforces transaction immutability and blocks writes into CLOSED cycles` (Dòng ~289) | `PERMISSION_DENIED` khi `status == 'APPROVED'` |
| **#4** | Approved Transaction Hard Delete | `enforces transaction immutability and blocks writes into CLOSED cycles` (Dòng ~295) | `PERMISSION_DENIED` |
| **#5** | Shadow Field Injection | `blocks shadow field injection, ID poisoning, member overflow (>50), and owner spoofing` (Dòng ~601) | `PERMISSION_DENIED` bởi `hasOnly()` |
| **#6** | ID Poisoning (>128 chars / invalid chars) | `blocks shadow field injection, ID poisoning, member overflow (>50), and owner spoofing` (Dòng ~609) | `PERMISSION_DENIED` bởi `isValidId()` |
| **#7** | Unverified Email Spoof (`email_verified: false`) | `blocks unauthenticated and unverified-email users from workspace access` (Dòng ~168) | `PERMISSION_DENIED` |
| **#8** | Cross-Workspace Read | `enforces /users PII isolation and cross-workspace read isolation` (Dòng ~581) | `PERMISSION_DENIED` cho user ngoài `member_uids` |
| **#9** | PII Blanket Read (`/users/{uid}`) | `enforces /users PII isolation and cross-workspace read isolation` (Dòng ~567) | `PERMISSION_DENIED` cho user B đọc/list/ghi `/users/userA` |
| **#10** | Public Token Scraping (`allow list: if false`) | `enforces anti-enumeration (no list) on public_cycles, public_bundle_hashes, and workspace_invites` (Dòng ~707) & `allows OWNER/ADMIN to create and update public_cycles...` | `PERMISSION_DENIED` khi list 3 public collections |
| **#11** | Member Array Overflow (>50 UIDs) | `blocks shadow field injection, ID poisoning, member overflow (>50), and owner spoofing` (Dòng ~624) | `PERMISSION_DENIED` |
| **#12** | Owner Spoofing | `blocks shadow field injection, ID poisoning, member overflow (>50), and owner spoofing` (Dòng ~638) | `PERMISSION_DENIED` khi `owner_uid != request.auth.uid` |
| **#13** | Viewer Privilege Escalation / Write | `enforces VIEWER read-only restrictions and keeps member_secrets admin-only` (Dòng ~211) | `PERMISSION_DENIED` cho `VIEWER` ghi tx, settings, `public_cycles` |
| **#14** | Self-Claim Without Secret Token (Action 3) | `enforces single-use secret self-claim (Action 3) with atomic member_secrets deletion` (Dòng ~749, #14a/#14b/#14c) | `PERMISSION_DENIED` khi thiếu token, quên xóa `member_secrets`, hoặc tự nâng lên `ADMIN` |
| **#15** | Closed-Cycle Backdating | `enforces transaction immutability and blocks writes into CLOSED cycles` (Dòng ~297) | `PERMISSION_DENIED` tạo giao dịch trong kỳ `CLOSED` |
| **#16** | Maker-Checker Bypass (`ORGANIZATION`) | `enforces transaction immutability and blocks writes into CLOSED cycles` (Dòng ~305) | `PERMISSION_DENIED` tự duyệt giao dịch của chính mình |
| **#17** | Email Auto-Link Privilege Escalation (Action 1c) | `prevents email auto-link privilege escalation (Action 1c) while allowing valid self-link` (Dòng ~841, #17a/#17b/#17c) | `PERMISSION_DENIED` sửa role người khác, nhét UID lạ, hoặc bật `migrated_pending_claim` |
| **#18** | Member Self-Confirm Payment | `enforces contribution_requests and settlement_items RBAC (VERIFYING vs PAID)` (Dòng ~928) | `PERMISSION_DENIED` cho `MEMBER` tự đổi sang `PAID`; cho phép `VERIFYING` & `OWNER` xác nhận `PAID` |

### 3.2. Kiểm thử Rules bổ sung (Subcollections & Quy tắc mở rộng)

- `export_bundles`: append-only (`create` chỉ `OWNER`/`ADMIN`, cấm `update`/`delete`) & Global Catch-All Default-Deny.
- `SEC-02`, `SEC-04`, `SEC-13`, `BIZ-04`: không thể tắt `approval_required` ở chế độ `ORGANIZATION`; kiểm tra `splits[1..N].amount >= 0`; workspace `archived: true` khóa ghi mới; `ADMIN` được bật/tắt `privacy_masked` ở kỳ `CLOSED` nhưng không thể mở lại kỳ `CLOSED`.
- `einvoice_index`: create-once (cấm `update`), chỉ cho phép `MEMBER` xóa khóa nếu giao dịch nguồn đang ở trạng thái `PENDING`.
- `processed_bank_txs`: create-once, cấm hoàn toàn `update` và `delete`.
- `sync_quarantine`: `MEMBER` tạo bản ghi `QUARANTINED`, chỉ `OWNER`/`ADMIN` được cập nhật trạng thái xử lý (`MOVED`/`DISCARDED`), cấm `delete`.
- Action 4 Quick Join: chặn tham gia nhanh vào workspace `PERSONAL`, cho phép batch atomic vào `GROUP` khi `workspace_invites` đang active.
- `fund_permissions` & Action 2: `VIEWER` quỹ không được tạo giao dịch, `CONTRIBUTOR` chỉ tạo `EXPENSE`/`CONTRIBUTION`/`REFUND` (bị chặn `ADVANCE`), `APPROVER` quỹ được duyệt trên quỹ đó dù `base_role` là `MEMBER`, người tạo sửa nháp `PENDING` không được sửa `server_seq`.

### 3.3. Ghi chú tối ưu kỹ thuật Rules & Emulator Runner

1. **Tối ưu giới hạn 1.000 biểu thức trong `firestore.rules`**:
   - Firestore Security Rules giới hạn tối đa **1.000 biểu thức đánh giá trên mỗi request** (kể cả khi một rule nhiều nhánh dùng toán tử `||` phải duyệt tuần tự khi các nhánh trước trả về `false`).
   - Để ngăn lỗi tràn biểu thức khi kiểm tra tạo/sửa giao dịch và cập nhật workspace:
     - Tách rule `allow update` trên `workspaces` thành 3 nhánh độc lập kèm điều kiện lọc rẻ trước (`hasWorkspaceEmail(existing())`, `existing().archived == false && !(request.auth.uid in existing().member_uids)`) và đẩy `isValidWorkspaceBaseUpdate` xuống cuối (`canUpdateWorkspaceAdminOrSeq`, `canUpdateWorkspaceEmailAutoLink`, `canUpdateWorkspaceSelfClaimOrQuickJoin`).
     - Tách `isValidEditableTxFields` khỏi `isValidTransaction`, tách `allow update` trên `transactions` thành `canReviewPendingTransaction` và `canEditPendingTransaction` kèm guard trạng thái (`existing().status == 'PENDING'`, `incoming().status ...`) trước khi nạp tài liệu liên quan.
     - Truyền tham số `role` đã tính sẵn vào `isAllowedCreateTxStatus`, `canWriteFundByPermission`, `canApproveFundByPermission` và hoist kiểm tra phần tử `splits` trong `isValidEditableTxFields`.
     - Lưu ý: Khi cố tình gửi payload sai để kiểm tra nhánh từ chối (`assertFails`), emulator vẫn có thể in cảnh báo evaluation log ra `stderr` ở nhánh cuối cùng bị deny — điều kiện đạt chuẩn là `assertFails` trả về `PERMISSION_DENIED` và toàn bộ 14 ca kiểm thử dương/âm trong `firestoreRules.spec.ts` đều pass 100%.
2. **Sửa lỗi Pipe Deadlock trong `scripts/runFirestoreRulesTests.mjs`**:
   - Bản gốc dùng `spawnSync(...)` để gọi Vitest sau khi bật `java -jar cloud-firestore-emulator` với `stdio: ['ignore', 'pipe', 'pipe']`. `spawnSync` chặn event loop của Node.js khiến listener rút dữ liệu `stdout`/`stderr` không chạy; khi log emulator vượt quá buffer 64 KB của pipe Linux (từ Test 11 trở đi), tiến trình Java bị nghẽn và timeout.
   - Đã chuyển sang `spawn(...)` bất đồng bộ kèm cơ chế giới hạn buffer giữ 64 KB cuối của `logs`, giúp toàn bộ 14 tests hoàn tất nhanh và ổn định.

---

## 4. Checklist Manual UAT (Kiểm thử nghiệm thu thực tế)

### 4.1. Xác thực Google & Điều hướng công khai
- [ ] Truy cập `/` khi chưa đăng nhập: tải nhanh dưới 2 giây, không xuất hiện lỗi console, không tải bundle `vendor-firebase-firestore`.
- [ ] Chuyển đổi ngôn ngữ `Tiếng Việt` ↔ `English` trên header và footer cập nhật đồng bộ toàn bộ nội dung Landing Page, `/privacy`, `/terms`.
- [ ] Thử `/import` khi chưa đăng nhập: hiện màn hình `"Khôi phục Quỹ Cũ"`, nút `"← Về trang chủ"` điều hướng về `/` mượt mà.
- [ ] Đăng nhập Google trên desktop (Popup) và trên Mobile / PWA standalone (kiểm tra fallback Redirect nếu trình duyệt chặn popup); đăng xuất xóa sạch IndexedDB offline cache và state phiên.

### 4.2. Quản trị Workspace đa chế độ (PERSONAL / GROUP / ORGANIZATION)
- [ ] Tạo workspace mới ở cả 3 chế độ `PERSONAL`, `GROUP`, `ORGANIZATION`; kiểm tra `ORGANIZATION` luôn bật `approval_required = true` và không cho `ADMIN` tắt.
- [ ] Tạo thành viên ảo (`VIRTUAL_INDIVIDUAL` / `VIRTUAL_GROUP`), gán email mời (Action 1c) và link Claim bí mật (Action 3); kiểm tra người mới claim xong liên kết đúng `user_id` và token cũ không thể dùng lại.
- [ ] Tạo QR Quick Join (`/join/:token`): quét bằng camera điện thoại, đăng nhập Google và tham gia vào workspace `GROUP`; thử vô hiệu hóa invite và xác nhận người mới không thể tham gia.
- [ ] Phân quyền chi tiết theo Quỹ (`fund_permissions`: `VIEWER`, `CONTRIBUTOR`, `APPROVER`) và kiểm tra Maker-Checker trong `ORGANIZATION` nhiều thành viên (người tạo không tự duyệt được).

### 4.3. Chu trình Giao dịch, Hóa đơn điện tử & Hoàn tiền
- [ ] Tạo nhanh giao dịch bằng Quick Entry (`"cafe 45k"`, `"lẩu 1tr2 chia đều"`, `"chi phí 2.500.000"`) trong chế độ `GROUP` (3 cột Quỹ/Ngày/Danh mục) và `PERSONAL` (2 cột).
- [ ] Chỉnh sửa giao dịch ở trạng thái `PENDING` (kể cả thay đổi mã hóa đơn điện tử) và kiểm tra giao dịch `APPROVED` không cho sửa trực tiếp mà phải dùng luồng Hoàn tiền / Đảo bút toán (`ReverseTransactionModal`).
- [ ] Quét QR hóa đơn điện tử hợp lệ & thử nhập trùng `(tax_code, invoice_number)` → hệ thống cảnh báo và chặn trùng lặp; thử XML chứa `<!DOCTYPE` bị từ chối.
- [ ] Thực hiện hoàn tiền từng phần nhiều lần trên một giao dịch `EXPENSE` / `ADVANCE`: số tiền tối đa được hoàn trừ dần đúng theo phần đã hoàn.

### 4.4. VietQR, Đối soát ngân hàng & Báo cáo công khai
- [ ] Tạo yêu cầu thu quỹ (`contribution_requests`), mở thẻ VietQR và quét thử bằng ứng dụng ngân hàng thật (Techcombank/VCB/MB/ACB): đúng số tài khoản, số tiền và mã tham chiếu `reference_code`.
- [ ] Nhập file sao kê `.csv` / `.xlsx` (và chặn `.xls` hoặc file > 10MB): kiểm tra tự khớp theo mã tham chiếu, giao dịch trùng `external_tx_id` bị bỏ qua an toàn, giao dịch lạ vào `Unmatched Incoming` và phân bổ 1-nhiều chính xác.
- [ ] Mở `ShareSheetModal`: kiểm tra bật `privacyMasked` che tên chủ tài khoản ngân hàng trên mẫu tin nhắn Zalo và trang công khai; khi kỳ `CLOSED` ẩn khối thông tin chuyển khoản.
- [ ] Mở link `/p/:publicToken#m=<claimToken>`: kiểm tra `<meta name="robots" content="noindex, nofollow">` tồn tại, token `#m=` bị xóa khỏi thanh địa chỉ ngay khi mount, chọn thành viên từ dropdown tìm kiếm (khi > 8 người) và xuất ảnh tổng kết PNG (`renderSettlementCardPng`).

### 4.5. Chốt kỳ, Rollover & Sao lưu/Kiểm toán
- [ ] Chuyển kỳ `OPEN` → `SETTLING`: kiểm tra hệ thống chặn nếu còn giao dịch `PENDING` hoặc `ADVANCE` chưa đối trừ.
- [ ] Chốt kỳ sang kỳ mới theo đủ 3 chế độ `FULL_ROLLOVER`, `POOL_ONLY_ROLLOVER`, `PARTIAL_ROLLOVER`; đối chiếu `Tổng Net thành viên - Biến động Quỹ = 0` trên Overview.
- [ ] Xuất `Audit ZIP Bundle`: giải nén, mở file `.xlsx` trên Microsoft Excel / LibreOffice kiểm tra công thức `SUMIFS` ở Sheet 1, kiểm tra `audit_trail.csv` không thực thi công thức `=CMD`, và đối chiếu SHA-256 trong `MANIFEST_SHA256.txt`.
- [ ] Xuất bản sao lưu JSON (workspace & toàn hệ thống), xóa dữ liệu test và khôi phục lại qua `/import`: toàn bộ số dư, thành viên, chu kỳ, giao dịch khớp 100%.

### 4.6. PWA Offline, Hàng đợi & Mobile Responsive
- [ ] Cài đặt PWA lên màn hình chính (Android/Desktop/iOS), bật chế độ Offline (hoặc DevTools Offline), tạo giao dịch mới → lưu vào IndexedDB & hiện đúng badge chờ đồng bộ.
- [ ] Trong khi offline, giả lập chốt kỳ trên máy khác; khi online trở lại bấm Đồng bộ → giao dịch vào `sync_quarantine`; kiểm tra `ADMIN` có đủ 3 lựa chọn (`Chuyển sang kỳ mở`, `Mở lại kỳ SETTLING & Lưu`, `Hủy bỏ`).
- [ ] Kiểm tra giao diện trên màn hình nhỏ `360x800` và `390x844`: không xuất hiện thanh cuộn ngang (`scrollWidth <= innerWidth`), các modal/drawer vuốt chạm mượt, phím `Escape` đóng đúng lớp trên cùng.

---

## 5. Runbook chạy test Local & CI

### 5.1. Yêu cầu môi trường Local
- **Node.js**: v22 trở lên (`npm ci`)
- **Java JDK**: OpenJDK 21 trở lên (`java -version`) — bắt buộc để chạy Firestore Emulator JAR (`~/.cache/firebase/emulators/cloud-firestore-emulator-*.jar`)
- **Trình duyệt E2E**: Google Chrome (`/usr/bin/google-chrome`, hoặc đặt biến `PLAYWRIGHT_CHROME_PATH`) hoặc Chromium do Playwright cài (`npx playwright install --with-deps chromium`)

### 5.2. Các lệnh kiểm thử tiêu chuẩn

```bash
# 1. Cài dependencies & tải Firestore Emulator (lần đầu)
npm ci
npx --yes firebase-tools setup:emulators:firestore

# 2. Kiểm tra TypeScript, oxlint & ESLint firestore.rules
npm run lint

# 3. Chạy toàn bộ Unit, Service Integration & Component UI Tests (Vitest)
npm test

# 4. Chạy Firestore Security Rules trên Emulator cục bộ (cổng 8089)
npm run test:rules

# 5. Build production PWA bundle
npm run build

# 6. Chạy Playwright E2E Smoke trên Vite preview (Desktop & Mobile)
npm run test:e2e

# Hoặc chạy trọn gói toàn bộ 5 bước trên:
npm run test:all
```

### 5.3. Pipeline CI/CD (`.github/workflows/ci.yml`)
- Tự động kích hoạt trên `push` vào `main` và mọi `pull_request` với 3 job song song/tuần tự:
  1. **`lint-unit-build`**: chạy `npm run lint`, `npm test`, `npm run build` trên Node 22.
  2. **`firestore-rules`**: cài Java 21 + cache `~/.cache/firebase/emulators`, chạy `npm run test:rules`.
  3. **`e2e-smoke`**: phụ thuộc `lint-unit-build`, cài Playwright Chromium, build `dist/` và chạy `npm run test:e2e`.

---

## 6. Tiêu chí nghiệm thu phát hành (Release Exit Criteria)

Một bản phát hành chỉ được phép deploy lên Production khi thỏa mãn **tất cả** điều kiện sau:
1. **`npm run lint`**: 0 warnings, 0 errors across `tsc --noEmit`, `oxlint src tests`, và `eslint --config eslint.config.js firestore.rules`.
2. **`npm test`**: 100% test files (18/18) và 100% test cases (84/84) PASS, không có `.skip` hoặc `.only`.
3. **`npm run test:rules`**: 100% test cases (14/14) trong `tests/rules/firestoreRules.spec.ts` PASS trên Firestore Emulator (xác nhận toàn bộ 18 attack vectors trong `security_spec.md` bị `PERMISSION_DENIED`).
4. **`npm run build`**: tạo bản build sạch gồm `dist/sw.js` và `dist/manifest.webmanifest` không lỗi.
5. **`npm run test:e2e`**: 100% E2E smoke tests PASS trên cả hai cấu hình viewport `desktop` và `mobile` (tổng 10/10 lượt chạy).
6. **Manual UAT**: Hoàn tất toàn bộ checklist mục 4 cho các tính năng có thay đổi trong đợt phát hành.
