# Bảng số liệu sử dụng (quản trị, tính năng B)

Duyệt ngày 11/12/2026. Bản đầy đủ của đặc tả nằm trong tài liệu "fundhub.cc: tính năng nên bổ sung", phần "Đặc tả quản trị".

## Mục tiêu
Mở /ghost là thấy app đang được dùng nhiều hay ít, tăng hay giảm, để biết nên tập trung vào đâu.

## Bản này có
- Tác vụ chạy mỗi ngày trên Vercel lúc 0 giờ quốc tế (7 giờ sáng giờ Việt Nam, có thể lệch tới 1 tiếng), đếm số của ngày hôm trước và lưu vào `system_stats/{YYYY-MM-DD}`.
- Các con số: tổng người dùng, người dùng mới, người hoạt động trong ngày và trong 7 ngày (theo lần dùng gần nhất), tổng quỹ, quỹ mới, giao dịch mới, lỗi mới, góp ý mới, lượt hỏi AI (gần đúng).
- Mục Tổng quan của /ghost: 4 ô số (Người dùng, Hoạt động 7 ngày, Quỹ, Giao dịch hôm qua), mỗi ô so với đúng 7 ngày trước. Chạm một ô để biểu đồ 30 ngày hiện số đó; chạm một cột để xem đủ số của ngày đó.
- Nút Đếm lại bây giờ (đếm lại ngày hôm qua), tối đa một lần mỗi 10 phút.

## Chưa có
Số theo từng quỹ, số tiền, thiết bị hay nơi ở của người dùng, xuất file.

## Cách làm
- Cổng quản trị `api/admin.ts` (một hàm Vercel cho mọi việc quản trị) dùng khoá dịch vụ Firebase trong biến môi trường `FIREBASE_SERVICE_ACCOUNT`. Tác vụ hằng ngày gọi `GET /api/admin?task=daily-stats` kèm `CRON_SECRET`; thiếu `CRON_SECRET` thì cổng từ chối.
- Đếm bằng phép đếm của Firestore. Giao dịch nằm trong từng quỹ nên cần chỉ mục `created_at` cho nhóm `transactions` (khai báo trong `firestore.indexes.json`, mục `fieldOverrides`).
- Người dùng đọc từ danh sách tài khoản đăng nhập Firebase; chỉ giữ ngày tạo và lần dùng gần nhất để đếm, không lưu gì về người dùng.
- Lượt hỏi AI là tổng bộ đếm của ngày quốc tế cùng tên, nên thiếu những ai đã hỏi tiếp sau 7 giờ sáng hôm sau.

## Quy tắc
- Chỉ quản trị viên đọc được `system_stats` và bấm Đếm lại được. Không ai ghi từ app, chỉ máy chủ ghi.
- Giữ tối đa 400 ngày; ngày cũ hơn tự xoá khi đếm.
- Mỗi bản ghi chỉ có ngày và con số: không tên, email, tên quỹ hay số tiền.
- Ngày nào thiếu số thì cột trống, không đoán. Tác vụ đêm qua lỡ thì hiện "Số mới nhất là của ngày …".

## Tiêu chí hoàn thành
- Bấm Đếm lại bây giờ: số người dùng và số quỹ khớp với số đếm trong Firebase Console.
- Sáng hôm sau có bản ghi mới mà không cần bấm gì.
- Bấm Đếm lại hai lần liền, lần thứ hai hiện câu chờ.
- Tài khoản thường không đọc được bản ghi số liệu (test luật).
- Mở một bản ghi trong Console: chỉ có ngày và con số.
