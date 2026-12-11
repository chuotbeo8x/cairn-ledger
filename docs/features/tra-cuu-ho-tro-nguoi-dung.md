# Tra cứu hỗ trợ một người dùng (quản trị, tính năng E)

Duyệt ngày 11/12/2026. Bản đầy đủ của đặc tả nằm trong tài liệu "fundhub.cc: tính năng nên bổ sung", phần "Đặc tả quản trị".

## Mục tiêu
Khi một người báo lỗi, xem nhanh tài khoản đó đang ở quỹ nào, gặp lỗi gì, đã góp ý gì, để giúp họ mà không phải xin ảnh chụp màn hình. Không xem được tiền hay giao dịch của họ.

## Bản này có
- Cài đặt > Lấy mã hỗ trợ: app tạo mã 6 ký tự (bỏ 0, O, 1, I), hết hạn sau 24 giờ. Người dùng tự chép mã gửi đi và hủy được bất cứ lúc nào. Mỗi người chỉ có một mã; lấy mã mới thì mã cũ hết hiệu lực.
- /ghost > Hỗ trợ người dùng: nhập mã, bấm Tra cứu. Thấy tên hiển thị, email, mã người dùng, ngày tạo tài khoản, lần đăng nhập gần nhất, có đang bị khóa không, lượt hỏi AI hôm nay.
- Danh sách quỹ đang tham gia (tối đa 30): tên, vai trò, số thành viên, ngày tạo, đã lưu trữ chưa, có đang bật link công khai hay lời mời không.
- 20 lỗi gần nhất và 20 góp ý gần nhất của người đó.
- Nút Xem người gửi trên mỗi góp ý: tra luôn, không cần mã.
- Tra khi chưa có mã: nhập email hoặc mã người dùng kèm lý do (3 đến 300 ký tự). Lý do được ghi vào Nhật ký quản trị.
- Mỗi lần tra thành công có một dòng `SUPPORT_LOOKUP` trong Nhật ký quản trị (ai tra ai, lúc nào, bằng cách nào, lý do nếu có).

## Chưa có
Xem số tiền, giao dịch hay sổ quỹ; đăng nhập thay người dùng; sửa dữ liệu của họ.

## Tình huống khác
- Mã sai hoặc hết hạn: "Mã không đúng hoặc đã hết hạn." Không nói mã có tồn tại hay không.
- Nhập sai 5 lần trong 10 phút: khóa ô nhập 10 phút ("Bạn nhập sai nhiều lần. Bạn thử lại sau 10 phút nhé."). Đếm trên máy chủ theo từng quản trị viên.
- Chưa có quỹ, lỗi hay góp ý: mỗi khung có câu trống riêng.
- Tài khoản đã bị xóa: "Không tìm thấy tài khoản này."

## Cách làm
- Mã lưu ở `support_codes/{uid}`: `code`, `uid`, `created_at` (giờ máy chủ), `expires_at`. Luật Firestore: chỉ chủ mã đọc, tạo, thay, xóa; mã phải đúng dạng; hạn tối đa 25 giờ; không ai liệt kê được.
- Tra cứu chạy trên cổng quản trị (`api/admin.ts`, action `support.lookup`, file `api/_lib/supportLookup.ts`) bằng khoá dịch vụ, vì luật Firestore không cho tìm mã. Máy chủ chỉ tin hạn tối đa 24 giờ sau lúc tạo, dù `expires_at` ghi xa hơn.
- Đếm lần nhập sai ở `support_lookup_guards/{adminUid}` (app không đọc hay ghi được).
- Kết quả tra cứu không được lưu.
- Cần 2 chỉ mục mới: `system_error_logs` và `system_feedback` theo `uid` rồi `created_at` giảm dần.
