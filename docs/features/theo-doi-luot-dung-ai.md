# Theo dõi lượt dùng AI (quản trị, tính năng C)

Duyệt ngày 11/12/2026. Bản đầy đủ của đặc tả nằm trong tài liệu "fundhub.cc: tính năng nên bổ sung", phần "Đặc tả quản trị".

## Mục tiêu
Biết mỗi ngày trợ lý AI được hỏi bao nhiêu lần và ai hỏi nhiều, để chỉnh giới hạn trước khi Groq chặn hoặc bắt đầu thu phí.

## Bản này có
- Khung "Lượt dùng hôm nay" trong mục AI & Thông báo của /ghost, ngay dưới phần cấu hình: tổng lượt hỏi, số người đã hỏi, số người chạm giới hạn ngày.
- 10 người hỏi nhiều nhất: mã người dùng rút gọn, số lượt, có nằm trong danh sách không giới hạn hay không.
- Nút Làm mới.
- Người không giới hạn giờ cũng được đếm (trần 100.000 lượt) để thấy họ trong danh sách; họ không bao giờ bị chặn.

## Chưa có
Số liệu các ngày trước (tính năng B), email người dùng (tính năng E), nội dung câu hỏi (không bao giờ lưu).

## Quy tắc
- Chỉ quản trị viên đọc được `/ai_usage`. Không ai sửa hay xoá bộ đếm thay người dùng.
- Ngày tính theo giờ quốc tế, nên bắt đầu lúc 7 giờ sáng giờ Việt Nam. Màn hình ghi rõ.
- "Chạm giới hạn" không tính người không giới hạn.
- Dùng phép đếm và cộng của Firestore, cần chỉ mục `ai_usage (day_index tăng, day_count giảm)` trong `firestore.indexes.json`.

## Tiêu chí hoàn thành
- Hỏi trợ lý 3 lần bằng tài khoản thường, bấm Làm mới: tổng lượt tăng đúng 3.
- Người hỏi nhiều nhất đứng đầu.
- Tài khoản thường không đọc được danh sách bộ đếm (test luật).
- Chữ có đủ tiếng Việt và tiếng Anh, không viết cứng trong code.
