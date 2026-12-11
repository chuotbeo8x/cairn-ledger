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
| Ngày hiển thị | `formatDate`, `formatShortDate` (DD/MM/YYYY) | `src/core/ledgerMath.ts` |
| Test hàm máy chủ có mã đăng nhập | `makeSignedFirebaseToken`, `makeServiceAccountJson` | `tests/helpers/firebaseTestTokens.ts` |
