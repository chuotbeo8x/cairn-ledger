# Tiến độ

## Đang dở
- Sao lưu hóa đơn lên Google Drive: code xong, chờ tạo Google Cloud OAuth client và đặt `VITE_GOOGLE_DRIVE_CLIENT_ID` trên Vercel để thử với Drive thật.
- Tự động sao lưu dữ liệu (JSON) lên Google Drive: code xong (PR #21), cùng chờ `VITE_GOOGLE_DRIVE_CLIENT_ID` để nghiệm thu với Drive thật.

## Việc tiếp theo
- Sau khi gộp PR sửa 4 lỗi tiền: triển khai luật Firestore mới, rồi chạy `scripts/backfillSystemKind.mjs` (chạy thử trước, sao lưu rồi mới `--apply`).
- Bản APK Android cho sao lưu hóa đơn và tự động sao lưu dữ liệu (đăng nhập Google gốc trên Android).
- Gửi Google xác minh thương hiệu trước khi mở sao lưu Drive cho mọi người.

## Đã xong
- 2026-12-13 · Sửa 5 mục từ đợt kiểm tra 1: giao dịch có dòng chia tiền sai (ghi từ ngoài app) bị bỏ khỏi số dư và hiện khung cảnh báo cho chủ quỹ; chia đều không còn làm tròn lên mà tổng khớp từng đồng; hỏi lại khi khoản chi hoặc tạm ứng làm Quỹ chung âm; luật chỉ cho chính người có phiếu thu báo "Đã CK"; giới hạn mỗi người 20 nhật ký lỗi và 5 góp ý mỗi ngày; nguồn chi khi ghi khoản chi đi theo cơ chế quyết toán của quỹ (P2P mặc định người đang ghi, Quỹ chung chỉ hiện khi quỹ còn tiền), tên 3 cơ chế thống nhất ở mọi màn hình. Cần deploy luật Firestore trước khi web mới lên.
- 2026-12-11 · Bỏ hộp hỏi của trình duyệt: câu hỏi "Hiện tên thật trên trang công khai?" (ở Tổng quan và khung Chia sẻ) giờ hiện trong hộp của app, bấm Hủy thì giữ nguyên. Thêm `askConfirm` + `ConfirmHost` dùng chung và luật lint `no-alert` để hộp của trình duyệt không quay lại.
- 2026-12-11 · Thông báo chung: người dùng bật thông báo trong app (Android và trình duyệt), tắt tin chung trong Cài đặt; /ghost gửi tối đa một tin mỗi ngày, hai thứ tiếng, xem trước, lịch sử gửi, tùy chọn hiện trên dải thông báo. Cần `VITE_FIREBASE_VAPID_KEY` trên Vercel, `google-services.json` cho APK mới và deploy luật Firestore. Đặc tả: `docs/features/thong-bao-chung.md`.
- 2026-12-11 · /ghost: khóa tài khoản, tắt trợ lý AI cho một người, khóa chia sẻ của quỹ, kèm lý do bắt buộc và danh sách Đang khóa. Người bị khóa thấy email liên hệ (đổi được trên /ghost). Cần deploy luật Firestore. Đặc tả: `docs/features/khoa-tai-khoan-va-chia-se.md`.
- 2026-12-11 · /ghost: mục "Hỗ trợ người dùng" tra một tài khoản bằng mã hỗ trợ (người dùng lấy mã trong Cài đặt), từ nút Xem người gửi trên góp ý, hoặc bằng email kèm lý do. Thấy tài khoản, quỹ, lỗi, góp ý, lượt hỏi AI hôm nay; không có số tiền. Mỗi lần tra ghi Nhật ký quản trị. Đặc tả: `docs/features/tra-cuu-ho-tro-nguoi-dung.md`.
- 2026-12-11 · /ghost: "Tình hình sử dụng" ở mục Tổng quan (4 ô số so với tuần trước, biểu đồ 30 ngày, nút Đếm lại bây giờ). Tác vụ hằng ngày trên Vercel đếm vào `system_stats`. Dựng cổng quản trị `api/admin.ts` dùng chung cho các tính năng quản trị sau. Cần đặt `FIREBASE_SERVICE_ACCOUNT` và `CRON_SECRET` trên Vercel. Đặc tả: `docs/features/bang-so-lieu-su-dung.md`.
- 2026-12-11 · /ghost: khung "Lượt dùng hôm nay" của trợ lý AI (tổng lượt, số người hỏi, chạm giới hạn, 10 người hỏi nhiều nhất). Quản trị viên được đọc bộ đếm `/ai_usage`, không sửa được. Đặc tả: `docs/features/theo-doi-luot-dung-ai.md`.
- 2026-12-10 · Sửa 4 lỗi tiền mức cao: thu nợ quá hạn không còn bị ghi thành đóng góp (người nợ không bị trả lại tiền); kết chuyển kỳ ghi trong một lần, thử lại không tạo kỳ trùng; thành viên không ghi được bút toán kết chuyển / quyết toán khi tắt duyệt (luật Firestore + kiểm tra trong code); phân loại kế toán theo trường `system_kind` / `parent_tx_type` thay vì đọc chữ trong tiêu đề, kèm script bổ sung cho dữ liệu cũ.
- 2026-12-09 · Viết lại Chính sách bảo mật (/privacy/) cho Google Drive: quyền `drive.file`, dữ liệu dùng vào đâu, lưu ở đâu, cách thu hồi quyền, cam kết Limited Use; thêm mục Drive vào Điều khoản; thêm dòng nhắc + link chính sách cạnh nút Kết nối Google Drive. Email liên hệ: fundhubapp@gmail.com.
- 2026-12-09 · Tự động sao lưu dữ liệu sổ quỹ (JSON, mọi quỹ) lên Google Drive, bản web: tự chạy khi mở app nếu quyền Drive còn hạn, nếu không thì dải nhắc một chạm; mỗi ngày hoặc mỗi tuần; chỉ tải khi dữ liệu đổi; giữ 7 bản theo ngày + 12 bản theo tháng; khôi phục từ Drive thành quỹ mới. Đặc tả: `docs/features/tu-dong-sao-luu-du-lieu-drive.md`.
- 2026-12-09 · Sao lưu hóa đơn lên Google Drive của người tải lên (bản web): giữ tệp, hàng chờ trên máy, tự thử lại, nhãn trạng thái trên giao dịch, mục Cài đặt, nút tải tất cả hóa đơn (ZIP). Đặc tả: `docs/features/sao-luu-hoa-don-drive.md`.
