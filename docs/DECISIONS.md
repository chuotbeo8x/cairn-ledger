# Quyết định

Ghi lại các quyết định về sản phẩm và kỹ thuật, mới nhất ở trên.

## 2026-12-16 · Thông báo qua Webhook theo Quỹ (bắn thủ công) qua cổng duy nhất `api/webhook.ts`
- **Quyết định:** Xây dựng kênh thông báo Webhook cho quỹ Nhóm (`GROUP`) và Tổ chức (`ORGANIZATION`), chỉ bắn thủ công từ `ShareSheetModal` (kịch bản Tổng kết quỹ & Nhắc đóng quỹ) và nút Gửi thử trong `WorkspaceSettingsTab`, hỗ trợ 5 kênh: Telegram Bot, Discord, Slack, Google Chat, Generic HTTPS (JSON + HMAC-SHA256). Toàn bộ CRUD và gửi đi qua 1 hàm Vercel duy nhất `api/webhook.ts`; cấu hình đích và khóa ký mã hóa AES-256-GCM bằng `WEBHOOK_ENCRYPTION_KEY`, lưu trong các subcollection đóng hoàn toàn với client SDK (`webhook_configs`, `webhook_deliveries`, `webhook_quota`).
- **Lý do:** Giữ chi phí \$0 (không cần Firebase Blaze / Cloud Functions), giữ gọn dưới trần 12 hàm Vercel Hobby (3/12), không tăng độ phức tạp biểu thức luật `workspaces`/`transactions`, tránh spam khi chốt kỳ hoặc nhập sao kê, và bảo vệ tuyệt đối URL/Bot Token/Google Chat key&token khỏi lộ trên trình duyệt hoặc file backup JSON.
- **Không chọn:** Auto-trigger nền trên mọi thao tác ghi sổ quỹ; gọi thẳng URL webhook từ trình duyệt (vi phạm CSP, vướng CORS, lộ bí mật); gửi kèm ảnh PNG trong V1 (vượt trần 256 KB body của API).
- **Đặc tả:** [features/thong-bao-webhook-quy.md](features/thong-bao-webhook-quy.md)

## 2026-12-15 · Bật TypeScript nghiêm ngặt, lint thư mục `api/`, nâng cấp GitHub Actions Node 24 & tách 2 màn hình cài đặt/quyết toán
- **Quyết định:** Bật `strict`, `noImplicitOverride`, `noUnusedLocals`, `noUnusedParameters`, `noImplicitReturns` và `noFallthroughCasesInSwitch` trong `tsconfig.json`; đưa `api/` vào lệnh `npm run lint` (`oxlint src api tests`); nâng cấp toàn bộ action trong CI và build APK Android lên phiên bản chạy trên Node 24 (`checkout@v7`, `setup-node@v7`, `setup-java@v6`, `cache@v6`, `upload-artifact@v7`); đồng thời tách `SettingsProfileView.tsx` (theo mẫu `src/views/settings/`) và `SettlementRolloverView.tsx` (theo `src/views/settlement/`).
- **Lý do:** Trước đây `tsconfig.json` chưa bật `strict`, `api/` nằm ngoài phạm vi kiểm tra của `oxlint`, các workflow GitHub Actions vẫn trỏ vào action Node 20 sắp ngừng hỗ trợ, và hai view chính vượt quá 2.000 dòng gây khó bảo trì và dễ phát sinh lỗi ngầm khi sửa đổi.
- **Hướng đi tiếp theo:** Các view lớn khác (như `MembersSubGroupsView`, `QuickTransactionSheet`) có thể tách dần theo từng phân hệ khi phát sinh tính năng mới; chưa bật `noUncheckedIndexedAccess` và `exactOptionalPropertyTypes` trong đợt này vì hiện có hơn 700 lỗi kiểu rải rác cần xử lý thành một chuyên đề riêng.

## 2026-12-13 · Giữ nguyên kiểm tra giới hạn 50 người vào bằng QR trong luật Firestore
- **Quyết định:** giữ nguyên kiểm tra `member_uids.size() <= 50` sẵn có trong `isValidWorkspace` của `firestore.rules` và kiểm tra `invite.member_count >= 50` ở ứng dụng; chưa thêm biểu thức kiểm tra mới cho luồng vào bằng QR.
- **Lý do:** máy làm việc hiện tại chưa cài JDK và Firestore Emulator (`node scripts/runFirestoreRulesTests.mjs` báo thiếu `cloud-firestore-emulator-*.jar`), nên chưa đo được `ruleCoverage` để kiểm chứng khoảng trống dưới trần 1000 biểu thức trên luật giao dịch nặng nhất.
- **Hướng đi khi chạy CI / môi trường có emulator:** chạy `npm run test:rules` trên CI, kiểm tra `ruleCoverage`, và chỉ bổ sung ràng buộc nếu còn đủ hạn mức biểu thức.

## 2026-12-13 · Nguồn chi theo cơ chế quyết toán của quỹ
- **Quyết định:** khi ghi khoản chi ở quỹ Nhóm, nguồn chi hiện ra và nguồn mặc định đi theo cơ chế quyết toán của kỳ. Qua Quỹ chung: mặc định Quỹ chung, thành viên trả thì ghi là chi hộ, quỹ hoàn lại. P2P: mặc định người đang ghi, Quỹ chung chỉ hiện khi quỹ còn tiền. Kết hợp: hiện cả hai, mặc định Quỹ chung nếu quỹ còn tiền, không thì người đang ghi. Chi cố định định kỳ ở quỹ P2P do người tạo quy tắc trả. Một hàm dùng chung `src/core/expenseSource.ts` cho form đầy đủ, Ghi nhanh, chi định kỳ và bản nháp trợ lý.
- **Lý do:** form cũ luôn mặc định Quỹ chung. Ở quỹ P2P thường không ai đóng tiền vào quỹ, nên một khoản chi để nguyên mặc định làm quỹ âm, kẹt lúc kết chuyển và bảng chuyển khoản bắt thành viên trả cho "Quỹ chung".
- **Dữ liệu cũ:** không đổi. Sửa khoản cũ vẫn giữ nguồn chi đang có. Đổi kỳ sang P2P khi quỹ đang âm thì Cài đặt hiện câu nhắc đổi nguồn chi các khoản đó.
- **Không chọn:** kiểm tra nguồn chi trong luật Firestore (phải đọc thêm tài liệu kỳ, luật giao dịch thành viên đã sát giới hạn 1000 biểu thức; đây là chỗ giúp ghi đúng, không phải chỗ bảo mật); ẩn hẳn Quỹ chung ở P2P (quỹ có thể còn tiền từ trước khi đổi cơ chế).

## 2026-12-13 · Chia đều cộng tiền lẻ cho một người, tổng khớp từng đồng
- **Quyết định:** chia đều, theo trọng số hay theo phần trăm thì mỗi người nhận phần làm tròn xuống, rồi phần lẻ còn lại cộng từng đồng cho người có phần lẻ lớn nhất (người trả tiền được ưu tiên khi bằng nhau). Tổng các phần chia luôn đúng bằng số tiền.
- **Lý do:** cách cũ làm tròn lên cho mọi người, nên tổng chia lớn hơn số tiền vài đồng và phần dư "nằm" trong Quỹ chung, khó giải thích khi đối chiếu. Giao dịch cũ không sửa lại; khi tính số dư vẫn chấp nhận tổng vượt tối đa một đồng mỗi dòng.
- **Không chọn:** giữ làm tròn lên; cộng phần lẻ cho Quỹ chung.

## 2026-12-13 · Giao dịch có dòng chia tiền sai bị bỏ khỏi số dư, không chặn bằng luật
- **Quyết định:** khi tính số dư (`computeCycleMetrics`, `computeFundAndAccountBalances`), giao dịch có dòng chia âm, sai dạng, quá 50 dòng hoặc tổng chia vượt số tiền bị bỏ qua; chủ quỹ thấy khung cảnh báo ở Tổng quan. Lúc ghi trong app vẫn chặn như cũ, dùng chung một hàm kiểm tra.
- **Lý do:** luật Firestore chỉ kiểm được dòng đầu, dòng thứ hai và dòng cuối, và luật của giao dịch nặng nhất đã sát giới hạn 1000 biểu thức, nên không thêm kiểm tra từng dòng vào luật được. Giao dịch sai chỉ có thể đến từ việc ghi thẳng lên ngoài app.
- **Không chọn:** kiểm tra từng dòng trong luật (vượt giới hạn); chuyển việc ghi giao dịch sang máy chủ (thay đổi lớn).

## 2026-12-13 · Giới hạn nhật ký lỗi và góp ý bằng mã tài liệu theo ngày
- **Quyết định:** mã tài liệu nhật ký lỗi và góp ý phải là `err_` / `fb_` + mã người dùng + ngày + số ô. Mỗi người 20 ô lỗi và 5 ô góp ý mỗi ngày; luật cấm sửa nên một ô chỉ ghi được một lần.
- **Lý do:** chặn được người cố ghi thật nhiều từ ngoài app mà không cần thêm bộ đếm hay máy chủ.
- **Không chọn:** bộ đếm theo ngày giống `/ai_usage` (phải ghi hai tài liệu mỗi lần); không giới hạn.

## 2026-12-11 · File index Firestore khớp với database Enterprise
- **Quyết định:** database `fundhubdb` là bản Enterprise, nên bỏ phần cấu hình index cho từng trường (`transactions.created_at`) khỏi `firestore.indexes.json`. Ghi lại 7 index cũ và chính sách tự xoá (TTL) của `notifications.expiresAt` đang có trên dự án, để lệnh deploy không đòi xoá chúng nữa. Deploy index bằng `--non-interactive` để không bao giờ tự xoá.
- **Lý do:** bản Enterprise từ chối cập nhật cấu hình index của trường (lỗi 400), và truy vấn ở bản này không bắt buộc có index. Lần deploy ngày 11/12 đã lỡ xoá 7 index không có trong file.
- **Không chọn:** để trống 7 index cũ (code hiện tại không dùng các bộ sưu tập đó, nhưng chưa chắc không có gì khác dùng).

## 2026-12-11 · Thông báo đẩy trên web dùng chung service worker của app
- **Quyết định:** lấy mã Firebase Cloud Messaging với service worker do vite-plugin-pwa tạo, nạp thêm `public/push-sw.js` bằng `importScripts`. Máy chủ gửi phần `data` cho web (service worker tự hiện thông báo) và phần `notification` cho Android.
- **Lý do:** một trang chỉ nên có một service worker; tạo thêm `firebase-messaging-sw.js` sẽ tranh quyền điều khiển với service worker lưu trang ngoại tuyến. Tự hiện thông báo trên web giúp tránh hiện hai lần.
- **Không chọn:** service worker riêng của Firebase; cài `firebase-admin` để gửi (dùng REST FCM v1 với khóa dịch vụ sẵn có).

## 2026-12-11 · Lưu khóa chia sẻ tách khỏi lý do khóa
- **Quyết định:** dấu khóa chia sẻ là `workspace_share_locks/{quỹ}` chỉ có mã quỹ và giờ khóa; lý do và ghi chú nằm trong `moderation_locks`, chỉ quản trị viên đọc.
- **Lý do:** luật Firestore cần đọc dấu khóa khi chủ quỹ tạo link, và chủ quỹ cần đọc nó để thấy câu báo. Đặc tả coi lý do là nhạy cảm, nên không để chung chỗ chủ quỹ đọc được. Không đặt dấu trong chính tài liệu quỹ vì chủ quỹ sửa được tài liệu đó.
- **Không chọn:** trường `sharing_locked` trên `workspaces/{id}` (chủ quỹ tự gỡ được); để lý do cạnh dấu khóa (chủ quỹ đọc được lý do).

## 2026-12-11 · Cổng quản trị một cửa trên Vercel cho /ghost

- **Quyết định:** Các việc quản trị cần quyền cao (đếm số liệu, tra cứu người dùng, khoá tài khoản, gửi thông báo) đi qua một hàm Vercel duy nhất `api/admin.ts`, dùng khoá dịch vụ Firebase đặt trong biến môi trường `FIREBASE_SERVICE_ACCOUNT` trên Vercel. Ký mã bằng WebCrypto và gọi REST của Firestore / Firebase Auth, không cài `firebase-admin`. Phần dùng chung nằm trong `api/_lib/` (thư mục bắt đầu bằng `_` nên Vercel không tính là hàm).
- **Lý do:** Gói Hobby của Vercel chỉ cho 12 hàm; Cloud Functions cần gói Blaze. Khoá dịch vụ không bao giờ nằm trong app hay repo.
- **Kiểm tra quyền:** Cổng kiểm tra mã đăng nhập Firebase rồi kiểm tra quản trị viên giống luật `isAppAdmin()` (quyền `admin` trên tài khoản hoặc `/system_admins/{uid}.active == true`).
- **Không chọn:** Cloud Functions (phải lên Blaze), mỗi việc một hàm Vercel (vượt giới hạn 12 hàm).

## 2026-12-10 · Bút toán hệ thống đánh dấu bằng trường dữ liệu, không bằng chữ

- **Quyết định:** Mỗi giao dịch có thêm `system_kind` (loại bút toán hệ thống: kết chuyển kỳ, quyết toán, thu nợ quá hạn…; rỗng = giao dịch thường) và `parent_tx_type` (loại của giao dịch gốc). Mọi phép tính sổ quỹ đọc hai trường này. Chỉ Chủ quỹ / Quản trị viên được ghi giao dịch có `system_kind` hoặc nhãn kết chuyển; luật Firestore chặn thành viên.
- **Dữ liệu cũ:** Giao dịch thiếu trường vẫn được đọc theo chữ như trước, qua đúng một hàm `inferLegacySystemKind`. Script `scripts/backfillSystemKind.mjs` bổ sung trường cho dữ liệu cũ (mặc định chạy thử).
- **Thu nợ quá hạn:** Ghi hai bút toán trong cùng một lần: khoản góp vào quỹ và một bút toán `OVERDUE_DEBT_CLEAR` xoá nợ của người đó, để quỹ tăng mà người nợ không bị tính là đã góp thêm. Bắt buộc có kỳ đang mở.
- **Kết chuyển kỳ:** Một lần ghi duy nhất (kỳ mới, hai bút toán, nợ quá hạn, đóng kỳ cũ) với mã cố định theo kỳ nguồn, nên bấm lại hay mất mạng giữa chừng không tạo kỳ trùng.
- **Không chọn:** Chuyển logic sang Cloud Functions (phải lên gói Blaze). Luật Firestore vẫn chưa kiểm tra hết từng dòng chia tiền; nếu cần chặn tuyệt đối thì phải có hàm phía máy chủ.

## 2026-12-09 · Tự động sao lưu dữ liệu sổ quỹ (JSON) lên Google Drive

- **Quyết định:** Chạy trên bản web khi mở app: còn quyền Drive thì tự sao lưu, hết quyền thì hiện lời nhắc bấm một lần. Dùng lại kết nối Drive của sao lưu hóa đơn (`drive.file`) và gói xuất toàn bộ JSON sẵn có.
- **Không chọn:** Máy chủ sao lưu mỗi đêm (phải giữ khóa Drive lâu dài trên máy chủ, không dùng được cho chế độ Lưu trên máy, công sức Lớn). Để ở mục Về sau.
- **Đặc tả:** [features/tu-dong-sao-luu-du-lieu-drive.md](features/tu-dong-sao-luu-du-lieu-drive.md)

## 2026-12-09 · Tự động sao lưu hóa đơn lên Google Drive

- **Quyết định:** Làm bản nhỏ để thử, theo phương án A: app tải hóa đơn thẳng từ trình duyệt lên Google Drive của chính người tải lên, chỉ xin quyền `drive.file`, không qua máy chủ, không lưu khóa Drive ở đâu.
- **Nền tảng:** Bản web trước. Bản APK Android để sau.
- **Hóa đơn của nhóm:** Nằm ở Drive của người tải lên, không gom về Drive của thủ quỹ.
- **Lý do:** Chi phí gần 0, rủi ro bảo mật thấp, dữ liệu nằm trong Drive của người dùng. Gom về Drive thủ quỹ cần máy chủ giữ khóa dài hạn, để sau nếu thật sự cần.
- **Không chọn:** Lưu Firebase Storage rồi chép sang Drive (phải lên gói Blaze, thêm nơi giữ dữ liệu nhạy cảm).
- **Nghiên cứu:** https://claude.ai/artifact/Kjgr9FkRdJ5xsURjTRRFdB
- **Đặc tả:** [features/sao-luu-hoa-don-drive.md](features/sao-luu-hoa-don-drive.md)
- **Cách lưu thông tin sao lưu:** mỗi hóa đơn đã cất có một bản ghi `workspaces/{quỹ}/receipt_backups/{mã giao dịch}` (chỉ mã tệp và đường dẫn Drive, không có nội dung tệp). Không ghi vào chính giao dịch vì giao dịch đã duyệt không được sửa, và luật giao dịch đã sát giới hạn 1000 biểu thức của Firestore.
- **Hàng chờ trên máy:** dùng một IndexedDB riêng (`cairn_receipt_backup_v1`) để không đụng vào hàng chờ giao dịch ngoại tuyến sẵn có.
