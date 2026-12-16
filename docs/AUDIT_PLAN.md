# Kế hoạch rà soát & gia cố các luồng cốt lõi

- **Ngày lập:** 2026-12-16
- **Commit mốc (`main`):** `9404d42`
- **Mục tiêu:** Rà soát có hệ thống các luồng còn lại theo mức độ rủi ro (sai lệch số dư/tiền, xung đột đồng thời, lỗ hổng quyền/quỹ lưu trữ `archived`, state UI khi chuyển quỹ, và thiếu test tự động), chia thành từng đợt độc lập để xử lý gọn trong từng phiên làm việc.

---

## Đợt 0 — Thu / Chi định kỳ & Nhắc đóng quỹ (Đã xong)

- [x] **Commit `9404d42`:** Sửa toàn diện `RecurringRulesView`, `recurringAndCollectionService`, nối thông khoản thu định kỳ (`contribution_requests`) với `OverviewView`, `ShareSheetModal`, `shareTemplates`, `PublicCyclePage`, `SettlementRolloverView` và nav badges; sửa gộp thành viên, backup/seed, rule `recurring_rules` + khóa `archived`; bổ sung 12 test trong `tests/recurringRules.test.tsx` và test rules trong `tests/rules/firestoreRules.spec.ts`.
- [ ] **Thao tác triển khai còn lại:** Chạy `npm run deploy:firestore` (và chạy `npm run test:rules` ở máy có Firestore emulator jar) để kích hoạt `firestore.rules` mới trên production.

---

## Ưu tiên 1 — Rủi ro cao về tiền, phân quyền & đã lộ điểm hở

### Đợt 1: Thu quỹ & Đối soát sao kê ngân hàng
**Phạm vi:** `src/views/CollectionsBankView.tsx`, `src/services/ledger/recurringAndCollectionService.ts` (từ `issueContributionCall` trở xuống), `firestore.rules` (`contribution_requests`, `unmatched_incoming`, `processed_bank_txs`).

- [ ] **Chống trùng bút toán khi xác nhận thu đồng thời (`markContributionRequestStatus`):** Bổ sung transaction guard kiểm tra trạng thái thực tế trong Firestore trước khi cộng `paid_amount` để tránh 2 admin bấm **Xác nhận đã đóng** cùng lúc sinh 2 giao dịch `CONTRIBUTION` cho cùng 1 phiếu thu; chặn trạng thái `VERIFYING` ghi đè lên phiếu đã `PAID`.
- [ ] **Đồng bộ ngược khi hoàn tác/hoàn tiền `CONTRIBUTION`:** Khi hoàn tiền (`REFUND`) hoặc hoàn tác giao dịch thu phát sinh từ yêu cầu đóng quỹ bên `LedgerView`, rà soát cơ chế cập nhật/cảnh báo lại `contribution_requests.paid_amount` và `status` để tránh lệch giữa sổ quỹ và danh sách phiếu thu.
- [ ] **Khóa giao diện khi quỹ đã lưu trữ (`workspace.archived`):** Ẩn/khóa toàn bộ thao tác phát hành đợt thu, xác nhận đã đóng, nhập CSV/webhook và phân bổ khoản tiền chưa khớp trong `CollectionsBankView.tsx` (hiện đang bỏ sót guard UI trong khi `firestore.rules` đã chặn ghi `contribution_requests`).
- [ ] **Reset state khi chuyển không gian quỹ:** Các state `callFundId`, `whAccountId`, `allocFundId` đang khởi tạo theo phần tử đầu tiên `funds[0]`/`accounts[0]` có thể giữ lại ID của workspace cũ khi chuyển quỹ — cần `key={workspace.id}` hoặc `useEffect` đồng bộ.
- [ ] **Đối soát webhook/CSV & tiền chưa khớp (`ingestBankWebhook`, `allocateUnmatchedIncoming`):** Kiểm tra guard `workspace.archived`, xử lý trường hợp nhiều đợt thu trong cùng kỳ (`T12 M01`, `T12 D2 M01`), nộp thiếu/nộp dư nhiều lần, và idempotency qua `processed_bank_txs`.
- [ ] **Kiểm thử tự động:** Bổ sung file test mới `tests/collectionsBank.test.tsx` (hiện `CollectionsBankView` chưa có test UI riêng).

### Đợt 2: Phê duyệt (`PENDING`), Tạm ứng (`ADVANCE`) & Phân quyền theo Quỹ
**Phạm vi:** `src/views/GovernanceAdvancesView.tsx`, `src/views/FundsAccountsView.tsx`, `src/services/ledger/fundAndAccountService.ts`, `src/services/ledger/transactionService.ts`, `src/core/vietqr.ts`, `firestore.rules`.

- [ ] **Đối chiếu luồng phê duyệt `PENDING`:** Kiểm tra chế độ `ORGANIZATION` và `GROUP` có `approval_required: true`; xác minh tính nhất quán giữa UI, `doesTransactionRequireApproval` / `assertFundPermissionForAction` và `firestore.rules` cho cả 4 vai trò theo quỹ (`TREASURER`, `APPROVER`, `CONTRIBUTOR`, `VIEWER`) khi tạo, sửa, duyệt và từ chối giao dịch `PENDING`.
- [ ] **Vòng đời Tạm ứng & Hoàn ứng:** Rà kỹ `ADVANCE -> SETTLE_ADVANCE` (hoàn một phần / nhiều lần) -> `REFUND` / `reversal_locks`, kể cả khi người tạm ứng đã `EXITED` hoặc sau khi kết chuyển kỳ.
- [ ] **Quản lý Quỹ & Tài khoản liên kết:** Xử lý an toàn khi tạm ngừng (`is_active: false`) hoặc xóa quỹ con / tài khoản ngân hàng đang được gắn bởi `recurring_rules`, `contribution_requests` hoặc QR mặc định; sửa đồng bộ state `permFundId` và `permMemberId` trong `FundsAccountsView.tsx` khi đổi workspace.
- [ ] **Kiểm tra Ví VNPAY VietQR (PR #52):** Xác minh tạo/sửa tài khoản ví điện tử, nhận diện `EWALLET` và hiển thị QR ở cả `FundsAccountsView` lẫn trang chia sẻ.
- [ ] **Kiểm thử tự động:** Bổ sung test UI/service cho `GovernanceAdvancesView` và `FundsAccountsView` (hiện đều chưa có test UI riêng).

---

## Ưu tiên 2 — Các luồng lõi lớn, nhiều nhánh biên

### Đợt 3: Sổ giao dịch, Đa tiền tệ, Chia tiền & Chứng từ
**Phạm vi:** `src/views/LedgerView.tsx`, `src/components/TransactionComposer.tsx`, `src/components/QuickTransactionSheet.tsx`, `src/services/ledger/transactionService.ts`, `src/services/receiptBackup/receiptBackupService.ts`.

- [ ] **Bảo vệ `workspace.archived` & chỉnh sửa `PENDING`:** Kiểm tra mọi nút tạo, sửa, duyệt nhanh, hoàn tác trên `LedgerView` và `QuickTransactionSheet` khi quỹ đã lưu trữ.
- [ ] **Đa tiền tệ & làm tròn số nguyên:** Kiểm tra `original_amount * exchange_rate -> base_amount` và bất biến tổng chia tiền nguyên cho cả 4 chế độ (`EQUAL`, `WEIGHTED`, `PERCENTAGE`, `EXACT_AMOUNT`), kể cả khi có thành viên ngoại lệ hoặc số tiền lẻ.
- [ ] **Chống trùng hóa đơn điện tử & sao lưu Drive:** Kiểm tra vòng đời khóa `einvoice_index` (khi pending/reject/sửa) và hàng chờ tải/gắn link hóa đơn lên Google Drive (`receiptBackupService`).
- [ ] **Kiểm thử tự động:** Tạo `tests/ledgerView.test.tsx` phủ các luồng lọc, sửa `PENDING`, đa tiền tệ và cảnh báo chia tiền.

### Đợt 4: Chốt kỳ, Quyết toán, Nợ quá hạn & Kết chuyển kỳ
**Phạm vi:** `src/views/SettlementRolloverView.tsx`, `src/views/CycleHistoryView.tsx`, `src/services/ledger/cycleAndSettlementService.ts`.

- [ ] **Ràng buộc đóng kỳ (`OPEN -> SETTLING -> CLOSED`):** Kiểm tra điều kiện chặn/cảnh báo khi vẫn còn `contribution_requests` chưa thu, giao dịch `PENDING`, hoặc tạm ứng (`ADVANCE`) chưa tất toán; đồng bộ trang công khai và danh sách tổng quan sau khi chuyển trạng thái.
- [ ] **3 chế độ kết chuyển & nợ quá hạn:** Kiểm tra kỹ `FULL_ROLLOVER`, `POOL_ONLY_ROLLOVER`, `PARTIAL_ROLLOVER` kết hợp `OverdueDebt`, thành viên được bảo lãnh (`sponsored_by_member_id`), người đã `EXITED`, và hoàn tác quyết toán (`undoPaidSettlementSync`).
- [ ] **Lịch sử kỳ & số dư đầu kỳ:** Kiểm tra `updateCycleDetails`, `syncCycleOpeningBalance`, khóa chống kết chuyển trùng kỳ và bổ sung test cho `CycleHistoryView` (hiện chưa có test UI).

### Đợt 5: Offline Queue, Cách ly xung đột (`sync_quarantine`), Local -> Cloud & Import/Backup
**Phạm vi:** `src/views/OfflineSyncView.tsx`, `src/services/localSyncService.ts`, `src/services/import/legacyImportService.ts`, `src/services/import/nativeBackupService.ts`, `src/services/dataBackup/dataBackupService.ts`.

- [ ] **Xử lý hàng chờ Offline & Quarantine:** Kiểm tra đẩy giao dịch offline vào kỳ đã `SETTLING`/`CLOSED` -> chuyển vào `sync_quarantine` -> dời sang kỳ mở mới hoặc hủy bỏ; kiểm tra chặn thao tác khi `workspace.archived`.
- [ ] **Di trú Local -> Cloud & Sao lưu/Khôi phục JSON:** Xác minh toàn bộ trường mới (`last_run_cycle_id`, `sub_group_ids`, `system_kind`, `parent_tx_type`, ví VNPAY, `contribution_requests` chưa đóng) được bảo toàn đầy đủ qua cả `localSyncService`, `nativeBackupService` và `legacyImportService`.

---

## Ưu tiên 3 — Gia cố rule toàn cục, Thành viên & Nghiệm thu PR mới

### Đợt 6: Đồng bộ khóa ghi quỹ lưu trữ (`archived`) toàn bộ `firestore.rules`
**Phạm vi:** `firestore.rules`, `tests/rules/firestoreRules.spec.ts`.

- [ ] **Rà soát tất cả subcollection còn lại:** Đảm bảo không chỉ `recurring_rules` và `contribution_requests` mà toàn bộ `funds`, `fund_permissions`, `payment_accounts`, `cycles`, `unmatched_incoming`, `settlement_items`, `overdue_debts`, `sync_quarantine`, `processed_bank_txs`… đều sử dụng helper `isActiveWorkspaceAdmin` / `isActiveWorkspaceWriter` để chặn mọi thao tác ghi khi `workspace.archived == true` (trừ trường hợp khôi phục dữ liệu hợp lệ của `isRestoringWorkspaceOwner` nếu cần).
- [ ] **Bổ sung test emulator:** Thêm test khẳng định OWNER/ADMIN/MEMBER đều bị từ chối ghi ở các collection trên khi workspace đã lưu trữ.

### Đợt 7: Thành viên, Nhóm con & Luồng tham gia
**Phạm vi:** `src/views/MembersSubGroupsView.tsx`, `src/services/ledger/memberAndSubGroupService.ts`, `src/views/QuickJoinPage.tsx`.

- [ ] **Gộp & claim tài khoản:** Rà soát `mergeVirtualMemberIntoReal`, claim qua Magic Link, auto-link theo email, Quick Join QR và đồng bộ `member_roles` / `member_uids`.
- [ ] **Nhóm con & vòng đời thành viên:** Kiểm tra đa nhóm `sub_group_ids`, bảo lãnh (`sponsored_by_member_id`), reset state `sgLeaderId` trong `MembersSubGroupsView` khi đổi workspace, và chuyển trạng thái `ACTIVE -> EXITED / ANONYMIZED`.

### Đợt 8: Nghiệm thu các PR mới merge trên `main` (PR #49–#53)
**Phạm vi:** Cấu hình Auth proxy `/__/auth`, `api/_lib/workspaceWebhooks.ts`, `src/services/webhookService.ts`, `src/components/ShareSheetModal.tsx`, `src/views/PublicCyclePage.tsx`.

- [ ] **Auth domain `fundhub.cc` (PR #53):** Kiểm tra thực tế luồng đăng nhập Google và quay lại link claim trên mobile Safari, Zalo và Messenger in-app browser.
- [ ] **Webhook thủ công (PR #49–#51) & Ví VNPAY (PR #52):** Kiểm tra nội dung gửi nhắc đóng quỹ sang Telegram, Discord, Slack, Google Chat, SocChat và Generic JSON (cả custom JSON template) sau khi đã tích hợp `unpaid_contribution_due`; kiểm tra hiển thị QR ví điện tử trong app và trang công khai.

---

## Checklist nghiệm thu chuẩn cho mỗi đợt

- [ ] `npm run lint` (`tsc --noEmit && oxlint src api tests && eslint --config eslint.config.js firestore.rules`) -> **0 lỗi, 0 cảnh báo**
- [ ] `npm test` -> **100% test pass** (kèm test mới cho màn hình/service vừa rà)
- [ ] `npm run build` -> **build production thành công**
- [ ] `npm run test:rules` (chạy trên máy có Firestore emulator jar nếu đợt đó sửa `firestore.rules`)
- [ ] `npm run deploy:firestore` khi đưa thay đổi `firestore.rules` lên production, đồng thời cập nhật `docs/PROGRESS.md`
