# Kế hoạch rà soát & gia cố các luồng cốt lõi

- **Ngày lập:** 2026-12-16
- **Commit mốc (`main`):** `9404d42`
- **Mục tiêu:** Rà soát có hệ thống các luồng còn lại theo mức độ rủi ro (sai lệch số dư/tiền, xung đột đồng thời, lỗ hổng quyền/quỹ lưu trữ `archived`, state UI khi chuyển quỹ, và thiếu test tự động), chia thành từng đợt độc lập để xử lý gọn trong từng phiên làm việc.

---

## Đợt 0 — Thu / Chi định kỳ & Nhắc đóng quỹ (Đã xong)

- [x] **Commit `9404d42`:** Sửa toàn diện `RecurringRulesView`, `recurringAndCollectionService`, nối thông khoản thu định kỳ (`contribution_requests`) với `OverviewView`, `ShareSheetModal`, `shareTemplates`, `PublicCyclePage`, `SettlementRolloverView` và nav badges; sửa gộp thành viên, backup/seed, rule `recurring_rules` + khóa `archived`; bổ sung 12 test trong `tests/recurringRules.test.tsx` và test rules trong `tests/rules/firestoreRules.spec.ts`.
- [x] **Commit `a7ac3af` + cập nhật nhắc đóng quỹ chi tiết:** Chuyển tiếp `contribution_requests` chưa đóng sang kỳ sau (`carried_from_cycle_id`), chặn chạy trước/trùng lịch định kỳ, mở rộng `UnpaidContributionSummary.items` + `ShareSheetModal` / `shareTemplates` liệt kê rõ từng đợt thu quỹ và kỳ gốc trong tin nhắn nhắc đóng quỹ (`vi`/`en`), và dọn lỗi `react(purity)` tại `OverviewView.tsx`.
- [ ] **Thao tác triển khai còn lại:** Chạy `npm run deploy:firestore` (và chạy `npm run test:rules` ở máy có Firestore emulator jar) để kích hoạt `firestore.rules` mới trên production.

---

## Ưu tiên 1 — Rủi ro cao về tiền, phân quyền & đã lộ điểm hở

### Đợt 1: Thu quỹ & Đối soát sao kê ngân hàng (Đã xong)
**Phạm vi:** `src/views/CollectionsBankView.tsx`, `src/services/ledger/recurringAndCollectionService.ts` (từ `issueContributionCall` trở xuống), `src/services/ledger/transactionService.ts`, `firestore.rules` (`contribution_requests`, `unmatched_incoming`, `processed_bank_txs`).

- [x] **Chống trùng bút toán khi xác nhận thu đồng thời (`markContributionRequestStatus`):** Đã thêm guard `workspace.archived`, `runTransaction` kiểm tra `status === 'PAID'` cho nhánh `VERIFYING` & `delta <= 0`, và transaction guard đọc `liveReq` từ Firestore trong `commitLedgerEntries` chặn xác nhận lặp / lệch số dư còn lại.
- [x] **Đồng bộ ngược khi hoàn tác/hoàn tiền `CONTRIBUTION`:** Đã bổ sung `extractContributionRequestIdFromNotes` và đồng bộ `contribution_requests.paid_amount` + `status` nguyên tử ngay trong `commitLedgerEntries` và `reviewPendingTransaction` (`APPROVED`) khi hoàn tiền `REFUND` từ giao dịch thu gắn phiếu thu quỹ.
- [x] **Khóa giao diện khi quỹ đã lưu trữ (`workspace.archived`):** Đã thêm banner chỉ đọc và khóa/ẩn toàn bộ thao tác phát hành đợt thu, xác nhận đã đóng, báo đã CK, đóng kỳ cũ, phân bổ sao kê, nhập CSV và test webhook trong `CollectionsBankView.tsx`.
- [x] **Reset state khi chuyển không gian quỹ:** Đã thêm `useEffect` reset form/modal và đồng bộ `callFundId`, `allocFundId`, `whAccountId` theo `workspace.id`, `funds`, `accounts` trong `CollectionsBankView.tsx`.
- [x] **Đối soát webhook/CSV & tiền chưa khớp (`ingestBankWebhook`, `allocateUnmatchedIncoming`):** Đã thêm guard `workspace.archived`, chuyển `allocateUnmatchedIncoming` sang ghi nguyên tử qua `commitLedgerEntries` kèm transaction guard `status === 'UNMATCHED'`, và siết `firestore.rules` (`unmatched_incoming` & `processed_bank_txs` dùng `isActiveWorkspaceWriter` / `isActiveWorkspaceAdmin`).
- [x] **Kiểm thử tự động:** Đã bổ sung [tests/collectionsBank.test.tsx](tests/collectionsBank.test.tsx) và mở rộng test rules trong `tests/rules/firestoreRules.spec.ts`.

### Đợt 2: Phê duyệt (`PENDING`), Tạm ứng (`ADVANCE`) & Phân quyền theo Quỹ (Đã xong)
**Phạm vi:** `src/views/GovernanceAdvancesView.tsx`, `src/views/FundsAccountsView.tsx`, `src/services/ledger/fundAndAccountService.ts`, `src/services/ledger/transactionService.ts`, `src/core/vietqr.ts`, `firestore.rules`.

- [x] **Đối chiếu luồng phê duyệt `PENDING`:** Đã bổ sung `canActorReviewPendingTransaction` và `canActorEditPendingTransaction` trong `transactionService.ts` khớp `firestore.rules`; siết `reviewPendingTransaction` & `updatePendingTransaction` (chặn `archived`, Maker-Checker ở `ORGANIZATION` > 1 thành viên, quyền sở hữu khi sửa `PENDING`), và nối thẳng vào `GovernanceAdvancesView.tsx` (tính cả 4 vai trò `fund_permissions`, `member_roles`, khóa kỳ `CLOSED`).
- [x] **Vòng đời Tạm ứng & Hoàn ứng:** Đã kiểm chứng `ADVANCE -> SETTLE_ADVANCE` nhiều lần -> `REFUND` + `reversal_locks`, hỗ trợ tất toán cho nhân sự đã `EXITED`, và khóa nút hoàn ứng trong `GovernanceAdvancesView.tsx` khi quỹ `archived`, kỳ không `OPEN` hoặc vai trò `VIEWER`.
- [x] **Quản lý Quỹ & Tài khoản liên kết:** Đã thêm guard `workspace.archived` ở cả `fundAndAccountService.ts`, `FundsAccountsView.tsx` và `firestore.rules` (`funds`, `fund_permissions`, `payment_accounts`), chặn tạm ngưng quỹ con cuối cùng đang hoạt động, và reset toàn bộ form/modal + `permFundId`/`permMemberId` khi đổi workspace.
- [x] **Kiểm tra Ví VNPAY VietQR (PR #52):** Đã xác minh tạo/sửa `EWALLET` mặc định BIN `971015` (Ví VNPAY), hỗ trợ "Ví khác" không QR, hiển thị `<VietQrCard />` trong `FundsAccountsView.tsx` và fallback `pickQrAccount`.
- [x] **Kiểm thử tự động:** Đã bổ sung [tests/governanceAdvances.test.tsx](tests/governanceAdvances.test.tsx) và [tests/fundsAccounts.test.tsx](tests/fundsAccounts.test.tsx), cùng test `firestoreRules.spec.ts` cho `funds`, `fund_permissions`, `payment_accounts` khi `archived`.

---

## Ưu tiên 2 — Các luồng lõi lớn, nhiều nhánh biên

### Đợt 3: Sổ giao dịch, Đa tiền tệ, Chia tiền & Chứng từ (Đã xong)
**Phạm vi:** `src/views/LedgerView.tsx`, `src/components/LedgerCardView.tsx`, `src/components/TransactionComposer.tsx`, `src/components/QuickTransactionSheet.tsx`, `src/services/ledger/transactionService.ts`, `src/services/receiptBackup/receiptBackupService.ts`.

- [x] **Bảo vệ `workspace.archived` & chỉnh sửa `PENDING`:** Đã thêm guard `workspace.archived` trong `commitLedgerEntries`, `LedgerView.tsx` (dùng chung `canActorReviewPendingTransaction` / `canActorEditPendingTransaction` + reset filter theo `workspace.id` + banner chỉ đọc), `LedgerCardView.tsx`, `QuickTransactionSheet.tsx`, và `TransactionComposer.tsx`.
- [x] **Đa tiền tệ & làm tròn số nguyên:** Đã kiểm chứng `computeBaseAmount` và bất biến tổng chia tiền nguyên của `calculateSplits` cho cả 4 chế độ (`EQUAL`, `WEIGHTED`, `PERCENTAGE`, `EXACT_AMOUNT`), kể cả số lẻ và các case báo lỗi tổng sai.
- [x] **Chống trùng hóa đơn điện tử & sao lưu Drive:** Đã kiểm chứng vòng đời khóa `einvoice_index` (tạo -> chặn trùng -> hoán đổi khóa khi sửa `PENDING` -> giải phóng khi `REJECTED`) cùng 19 test hàng chờ sao lưu Drive trong `tests/receiptBackup.test.ts`.
- [x] **Kiểm thử tự động:** Đã tạo mới [tests/ledgerView.test.tsx](tests/ledgerView.test.tsx) phủ lọc sổ (`500k`, `PENDING`), khóa `archived`, đa tiền tệ, chia tiền 4 chế độ và vòng đời `einvoice_index`.

### Đợt 4: Chốt kỳ, Quyết toán, Nợ quá hạn & Kết chuyển kỳ (Đã xong)
**Phạm vi:** `src/views/SettlementRolloverView.tsx`, `src/views/CycleHistoryView.tsx`, `src/services/ledger/cycleAndSettlementService.ts`.

- [x] **Ràng buộc đóng kỳ (`OPEN -> SETTLING -> CLOSED`):** Đã thêm guard `workspace.archived` cho `createNewCycle`, `updateCycleDetails`, `transitionCycleState`, `confirmSettlementItemPaid`, `undoPaidSettlementSync`, `deleteSettlementItem`, `createSingleRefundSettlementItem`, `syncCycleOpeningBalance`, `executeInterCycleRollover`, `settleOverdueDebt`; kiểm chứng điều kiện chặn/cảnh báo qua `tests/settlementWorkflowUx.test.tsx` và `tests/rolloverGuards.test.ts`.
- [x] **3 chế độ kết chuyển & nợ quá hạn:** Đã kiểm chứng `FULL_ROLLOVER`, `POOL_ONLY_ROLLOVER`, `PARTIAL_ROLLOVER` kết hợp `OverdueDebt`, thành viên bảo lãnh, người `EXITED`, chuyển phiếu thu nợ sang kỳ mới (`carried_from_cycle_id`) và hoàn tác quyết toán qua `tests/serviceWorkflows.test.ts` & `tests/recurringRules.test.tsx`.
- [x] **Lịch sử kỳ & số dư đầu kỳ:** Đã cập nhật `CycleHistoryView.tsx` dùng `getEffectiveWorkspaceRole`, thêm banner `archived` chỉ đọc, reset `query`/`statusFilter`/`yearFilter`/modals khi đổi `workspace.id`, và tạo mới [tests/cycleHistoryView.test.tsx](tests/cycleHistoryView.test.tsx).

### Đợt 5: Offline Queue, Cách ly xung đột (`sync_quarantine`), Local -> Cloud & Import/Backup (Đã xong)
**Phạm vi:** `src/views/OfflineSyncView.tsx`, `src/services/ledger/offlineAndSharingService.ts`, `src/services/localSyncService.ts`, `src/services/import/legacyImportService.ts`, `src/services/import/nativeBackupService.ts`, `src/services/dataBackup/dataBackupService.ts`.

- [x] **Xử lý hàng chờ Offline & Quarantine:** Đã thêm guard `workspace.archived` cho `flushOfflineQueueToServer` và `resolveQuarantinedItem`; thêm banner chỉ đọc và khóa/ẩn các nút ghi, đồng bộ, chuyển/mở lại kỳ/hủy trên `OfflineSyncView.tsx` khi `archived`, kèm test trong `tests/offlineQueueIdempotency.test.tsx`.
- [x] **Di trú Local -> Cloud & Sao lưu/Khôi phục JSON:** Đã kiểm chứng bảo toàn dữ liệu và idempotency qua `tests/localModeAndSync.test.ts`, `tests/dataBackup.test.ts`, `tests/importAndSync.test.ts` và `tests/backupRestoreAtomic.test.tsx`.

---

## Ưu tiên 3 — Gia cố rule toàn cục, Thành viên & Nghiệm thu PR mới

### Đợt 6: Đồng bộ khóa ghi quỹ lưu trữ (`archived`) toàn bộ `firestore.rules` (Đã xong phần rule & spec)
**Phạm vi:** `firestore.rules`, `tests/rules/firestoreRules.spec.ts`.

- [x] **Rà soát tất cả subcollection còn lại:** Đã nâng cấp toàn bộ `sub_groups`, `members`, `member_secrets`, `funds`, `fund_permissions`, `payment_accounts`, `cycles`, `unmatched_incoming`, `settlement_items`, `overdue_debts`, `sync_quarantine`, `einvoice_index`, `reversal_locks`, `processed_bank_txs` sang `isActiveWorkspaceAdmin` / `isActiveWorkspaceWriter` để chặn ghi khi `workspace.archived == true` (giữ `audit_logs`, `export_bundles`, `receipt_backups` hoạt động cho thao tác lưu trữ/xuất dữ liệu/sao lưu đang chạy).
- [x] **Bổ sung test emulator:** Đã thêm đầy đủ assertion chặn ghi trên quỹ `archived` vào [tests/rules/firestoreRules.spec.ts](tests/rules/firestoreRules.spec.ts) (chờ chạy `npm run test:rules` trên máy có Firestore emulator jar).

### Đợt 7: Thành viên, Nhóm con & Luồng tham gia (Đã xong)
**Phạm vi:** `src/views/MembersSubGroupsView.tsx`, `src/services/ledger/memberAndSubGroupService.ts`, `src/views/QuickJoinPage.tsx`.

- [x] **Gộp & claim tài khoản:** Đã thêm guard `workspace.archived` cho `mergeVirtualMemberIntoReal`, `addWorkspaceMember`, `setMemberLifecycleStatus`, `anonymizeMemberAccount`, `updateWorkspaceMember`, `deleteWorkspaceMember`; kiểm chứng Quick Join / claim / `member_roles` qua `tests/criticalViews.test.tsx` và `tests/multiSubGroupTags.test.tsx`.
- [x] **Nhóm con & vòng đời thành viên:** Đã thêm guard `workspace.archived` cho `addSubGroup`, `assignSubGroupMembers`, `updateSubGroup`, `deleteSubGroup`; cập nhật `MembersSubGroupsView.tsx` hiển thị banner chỉ đọc khi `archived` và reset form/modal + `sgLeaderId` khi đổi `workspace.id`, kèm test mới trong [tests/multiSubGroupTags.test.tsx](tests/multiSubGroupTags.test.tsx).

### Đợt 8: Nghiệm thu các PR mới merge trên `main` (PR #49–#53)
**Phạm vi:** Cấu hình Auth proxy `/__/auth`, `api/_lib/workspaceWebhooks.ts`, `src/services/webhookService.ts`, `src/components/ShareSheetModal.tsx`, `src/views/PublicCyclePage.tsx`.

- [ ] **Auth domain `fundhub.cc` (PR #53 — kiểm tra thực tế trên thiết bị):** Kiểm tra luồng đăng nhập Google và quay lại link claim trên mobile Safari, Zalo và Messenger in-app browser ở môi trường production.
- [x] **Webhook thủ công (PR #49–#51) & Ví VNPAY (PR #52):** Đã kiểm chứng nội dung nhắc đóng quỹ chi tiết từng đợt + tích hợp webhook qua `ShareSheetModal` (`tests/webhookSafetyAndFormat.test.ts`, `tests/webhookApi.test.ts`, `tests/webhookUi.test.tsx`) và hiển thị QR Ví VNPAY (`tests/fundsAccounts.test.tsx`, `tests/vietqr.test.ts`, `tests/qrAccount.test.ts`).

---

## Checklist nghiệm thu chuẩn cho mỗi đợt

- [x] `npm run lint` (`tsc --noEmit && oxlint src api tests && eslint --config eslint.config.js firestore.rules`) -> **0 lỗi, 0 cảnh báo**
- [x] `npm test` -> **100% test pass** (kèm test mới cho từng đợt)
- [x] `npm run build` -> **build production thành công**
- [ ] `npm run test:rules` (chạy trên máy có Firestore emulator jar cho các thay đổi `firestore.rules` ở Đợt 0, 1, 2, 6)
- [ ] `npm run deploy:firestore` khi đưa thay đổi `firestore.rules` lên production, đồng thời cập nhật `docs/PROGRESS.md`
