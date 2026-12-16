# Cách giải chuẩn

| Vấn đề | Cách giải | File |
|---|---|---|
| Việc quản trị cần quyền cao (bỏ qua luật Firestore) | Thêm một `action` vào cổng quản trị, app gọi bằng `callAdminGateway(action, payload)` | `api/admin.ts`, `api/_lib/adminGate.ts`, `src/services/systemAdmin/adminGateway.ts` |
| Hàm máy chủ đọc/ghi Firestore bằng khoá dịch vụ | `FirestoreRestClient` (get, set, xoá, đếm, cộng, truy vấn) | `api/_lib/firestoreRest.ts` |
| Kiểm tra mã đăng nhập Firebase trên máy chủ | `verifyFirebaseIdToken` | `api/_lib/firebaseIdToken.ts` |
| Ghi Nhật ký quản trị từ cổng quản trị | `appendAdminLog(ctx, { action, targetType, targetId, summary })` | `api/_lib/adminGate.ts` |
| Tìm tài khoản Firebase theo mã người dùng hoặc email (máy chủ) | `lookupAuthUser` | `api/_lib/identityToolkit.ts` |
| Mã ngắn người dùng đọc cho người khác | `generateSupportCode`, `normalizeSupportCode` (bỏ 0, O, 1, I) | `src/core/supportCode.ts` |
| Dự án/cơ sở dữ liệu Firebase cho hàm máy chủ | `resolveFirebaseTarget(env)` | `api/_lib/firebaseEnv.ts` |
| Nhận yêu cầu, CORS trong hàm Vercel | `applyCorsHeaders`, `readNodeRequestBody` | `api/_lib/http.ts` |
| Chữ hiển thị | `useDict(lang)` và `formatText(mẫu, { biến })` | `src/i18n/translations.ts` |
| Báo nhanh một câu | `emitToast(câu)`; gắn `<ToastHost />` ở gốc màn hình | `src/components/ToastHost.tsx` |
| Hỏi lại trước một việc (thay `window.confirm`) | `await askConfirm({ message, lang })` trả true/false; gắn `<ConfirmHost />` cạnh `ToastHost`. Không dùng `alert`/`confirm`/`prompt` của trình duyệt (lint chặn bằng `no-alert`) | `src/components/ConfirmHost.tsx` |
| Ngày hiển thị | `formatDate`, `formatShortDate` (DD/MM/YYYY) | `src/core/ledgerMath.ts` |
| Test hàm máy chủ có mã đăng nhập | `makeSignedFirebaseToken`, `makeServiceAccountJson` | `tests/helpers/firebaseTestTokens.ts` |
| Test cổng quản trị với Firestore và tài khoản giả | `makeFakeServer(projectId, jwk, accounts)` | `tests/helpers/fakeAdminServer.ts` |
| Khóa hoặc mở một đối tượng từ /ghost (lý do, ghi chú, Nhật ký) | `ModerationDialog` (chế độ khóa / mở), bản ghi `moderation_locks` | `src/components/ghost/ModerationDialog.tsx`, `api/_lib/moderation.ts` |
| Báo lỗi chia sẻ bị khóa bằng lời dễ hiểu | `throwIfSharingLocked` (dịch vụ), `sharingErrorText` (màn hình) | `src/services/ledger/sharingLock.ts`, `src/services/ledger/sharingLockError.ts` |
| Đăng nhập Google bị từ chối vì tài khoản bị khóa | `signInWithGoogle` ném `AccountLockedError`; màn hình `AccountLockedScreen` | `src/lib/firebaseAuth.ts`, `src/components/AccountLockedScreen.tsx` |
| Nhận thông báo đẩy trên máy (xin quyền, ghi thiết bị, bỏ khi đăng xuất) | `registerPushDevice`, `forgetPushDevice`, `setGeneralOptIn` | `src/services/push/pushService.ts` |
| Gửi thông báo chung từ máy chủ | `sendPush` (giữ chỗ `push_daily` bằng `createDocument`, gửi FCM, bỏ thiết bị hết hạn) | `api/_lib/pushNotify.ts` |
| Tạo tài liệu chỉ khi chưa có (chặn bấm hai lần) | `FirestoreRestClient.createDocument` trả `false` nếu đã có | `api/_lib/firestoreRest.ts` |
| Người đã rời quỹ trong bảng số dư, hỏi lại khi cho rời nhóm, chọn sẵn khi đóng kỳ | `splitPositionsByStanding`, `departedWithBalanceIds`, `confirmMemberExit` | `src/core/departedMembers.ts` |
| Kiểm tra dòng chia tiền của giao dịch (lúc ghi và lúc tính số dư) | `findSplitShapeProblem`, `isCountableTransaction`, `partitionCountableTransactions`; `computeCycleMetrics` trả `excluded_txs` cho khung `ExcludedTransactionsNotice` | `src/core/splitIntegrity.ts`, `src/components/ExcludedTransactionsNotice.tsx` |
| Nguồn chi được hiện và mặc định theo cơ chế quyết toán (form chi, Ghi nhanh, chi định kỳ) | `getEffectiveSettlementMode`, `getExpenseSourcePolicy`, `coerceExpensePayer`, `getRecurringExpensePayerId`; tên cơ chế cho ô chọn: `getSettlementModeOptions(t.settlementModes)` | `src/core/expenseSource.ts` |
| Hỏi lại khi khoản chi làm Quỹ chung âm | `await confirmPoolOverdraft({ ... })` trước khi ghi; `poolShortfallAfter` để tính | `src/core/poolOverdraft.ts` |
| Giới hạn số bản ghi mỗi người gửi lên mỗi ngày (nhật ký lỗi, góp ý) | Mã tài liệu `tiềnTố_uid_ngày_ô`: `nextDailySlot`, `markDailySlotUsed`, `makeDailySlotId`; luật `isDailySlotId` | `src/services/dailySlotIds.ts`, `firestore.rules` |
| Chuẩn hóa mã thành viên đã gộp nhiều tầng khi tính toán lặp | Tạo hàm tra cứu O(1) 1 lần với `createMemberIdResolver(members)` (có chặn vòng lặp vô hạn) | `src/core/ledgerMath.ts`, `src/components/MemberProfilePanel.tsx` |
| Giới hạn bộ nhớ đệm giao dịch các kỳ đã đóng trên RAM | Ghi cache qua helper LRU/FIFO giới hạn `MAX_CACHED_CYCLES = 25` | `src/services/ledger/subscriptionService.ts` |
| Chặn giả mạo đường dẫn & payload quá khổ trên API Vercel | Kiểm tra mã tài liệu bằng `isSafeDocId`; đọc body tối đa `MAX_REQUEST_BODY_BYTES` (ném `PayloadTooLargeError` -> HTTP 413); CORS allowlist kèm `Vary: Origin` | `api/_lib/adminGate.ts`, `api/_lib/http.ts`, `api/admin.ts`, `api/chat.ts` |
| Ghi hàng loạt qua Firestore REST vượt ngưỡng 500 lệnh mỗi batch | Tự động chia lô qua `FirestoreRestClient.commit()` theo kích thước `MAX_COMMIT_WRITES = 450` | `api/_lib/firestoreRest.ts` |
| Xóa sạch dữ liệu cục bộ trên thiết bị khi người dùng đăng xuất | Gọi `clearLocalSessionCaches` và `clearReceiptBackupLocalState` (cache quỹ, IndexedDB hàng chờ, gợi ý phiên) | `src/lib/localDocumentDb.ts`, `src/services/receiptBackup/receiptBackupService.ts`, `src/App.tsx` |
| Quản lý & gửi thông báo Webhook thủ công theo Quỹ (5 kênh, chống SSRF/DNS rebinding, mã hóa AES-256-GCM) | Gọi cổng `/api/webhook` qua `src/services/webhookService.ts`; cấu hình `webhook_configs` đóng hẳn với client | `api/webhook.ts`, `api/_lib/workspaceWebhooks.ts`, `api/_lib/webhookSafety.ts`, `api/_lib/webhookCrypto.ts`, `api/_lib/webhookFormatters.ts`, `src/components/settings/WorkspaceWebhooksCard.tsx` |
