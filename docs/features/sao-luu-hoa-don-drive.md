# Đặc tả: Tự động sao lưu hóa đơn lên Google Drive

Trạng thái: **Đã duyệt (2026-12-09)** · Ngày viết: 2026-12-09 · Nghiên cứu: https://claude.ai/artifact/Kjgr9FkRdJ5xsURjTRRFdB

## 1. Mục tiêu

Thành viên của quỹ (thủ quỹ, người chi tiền) muốn **mỗi khi ghi một khoản chi có hóa đơn**, hóa đơn đó **tự được cất vào Google Drive của chính mình**, để **không bao giờ mất chứng từ** và có sẵn bộ hóa đơn khi chốt kỳ.

## 2. Phạm vi

### Bản này có
- Giữ lại tệp hóa đơn khi chọn (hiện app chỉ giữ tên tệp).
- Kết nối / ngắt kết nối Google Drive trong Cài đặt, trên bản web.
- Tự tải hóa đơn lên Drive khi bấm Lưu giao dịch.
- Hàng chờ trên máy: mất mạng hoặc cần kết nối lại thì tệp nằm chờ, không mất.
- Thư mục gọn gàng theo quỹ và tháng, tên tệp đọc là hiểu.
- Dấu "Đã sao lưu / Chưa sao lưu" trên từng giao dịch, nút mở hóa đơn trên Drive.
- Nút "Tải tất cả hóa đơn (ZIP)" dự phòng cho ai không muốn kết nối Drive.
- Áp dụng cho quỹ kiểu Tổ chức (nơi đã có nút đính kèm hóa đơn).

### Bản này chưa có
- Bản APK Android (cần đăng nhập Google gốc trên Android).
- Gom hóa đơn cả nhóm về Drive của thủ quỹ.
- Tự chia sẻ hóa đơn cho thành viên khác trong quỹ.
- Khôi phục dữ liệu từ Drive.
- Chụp ảnh và nén ảnh trong app, đọc chữ từ ảnh hóa đơn.
- Nút đính kèm cho quỹ Cá nhân và Nhóm.
- Sao lưu hóa đơn của các giao dịch cũ (trước đây chỉ có tên tệp, không còn tệp để tải).

## 3. Cách dùng từng bước

**Kết nối Drive (một lần)**
1. Mở Cài đặt → mục "Sao lưu hóa đơn" → bấm **Kết nối Google Drive**.
2. Cửa sổ Google hiện ra → chọn tài khoản → bấm Cho phép.
3. Thấy "Đã kết nối với lan@gmail.com". Hóa đơn sẽ nằm trong thư mục **FundHub** trên Drive của bạn.

**Ghi khoản chi có hóa đơn**
1. Mở Thêm giao dịch → mục Thông tin hóa đơn → bấm **Tải .XML / .PDF** → chọn tệp.
2. Bấm **Lưu**.
3. Thấy toast "Đã lưu". Trên dòng giao dịch có biểu tượng Drive và chữ "Đã sao lưu" sau vài giây.
4. Bấm vào biểu tượng → mở hóa đơn trên Google Drive ở thẻ mới.

**Khi kết nối đã hết hạn (sau khoảng 1 giờ)**
1. Bấm Lưu giao dịch → cửa sổ Google hiện lại để cho phép tiếp (thường chỉ cần bấm một lần) → hóa đơn được tải lên.
2. Nếu mở app mà còn hóa đơn chờ: thấy dải nhắc "Còn 3 hóa đơn chưa sao lưu" + nút **Sao lưu ngay**.

**Không muốn dùng Drive**
1. Mở Xuất dữ liệu → bấm **Tải tất cả hóa đơn (ZIP)** → nhận tệp ZIP chứa các hóa đơn còn trên máy và đã sao lưu bởi chính bạn.

## 4. Các tình huống khác

| Tình huống | Người dùng thấy |
|---|---|
| Chưa kết nối Drive, đính kèm hóa đơn | Vẫn lưu được. Giao dịch ghi "Chưa sao lưu" + gợi ý "Kết nối Google Drive để cất hóa đơn an toàn". |
| Mất mạng khi lưu | "Đã lưu". Giao dịch ghi "Đang chờ mạng". Có mạng lại thì tự tải. |
| Drive đầy | "Google Drive của bạn đã đầy. Dọn bớt rồi bấm Thử lại." |
| Thư mục FundHub bị xóa trên Drive | App tự tạo lại, người dùng không thấy gì. |
| Người dùng gỡ quyền trong tài khoản Google | Cài đặt chuyển về "Chưa kết nối". Hóa đơn mới nằm chờ. |
| Tải lỗi nhiều lần | Giao dịch ghi "Chưa sao lưu được" + nút **Thử lại**. |
| Thành viên khác bấm vào hóa đơn của Lan | "Hóa đơn nằm trong Drive của Lan." Nút mở vẫn có; Drive sẽ hỏi xin quyền nếu Lan chưa chia sẻ. |
| Đóng trình duyệt khi còn hóa đơn chờ | Tệp vẫn nằm trên máy. Mở lại app thì tiếp tục. |
| Xóa dữ liệu trình duyệt khi còn hóa đơn chờ | Hóa đơn chưa sao lưu bị mất. Trước đó, Cài đặt luôn hiện số hóa đơn đang chờ để người dùng biết. |
| Dùng chế độ lưu trên máy (không đăng nhập) | Vẫn kết nối Drive và sao lưu được như bình thường. |

## 5. Quy tắc

- Mỗi người chỉ kết nối Drive của chính mình. Hóa đơn ai đính kèm thì nằm ở Drive người đó.
- App chỉ xin quyền với các tệp do FundHub tạo (`drive.file`); không xem được tệp khác trên Drive.
- Tệp trên Drive mặc định riêng tư, app không tự chia sẻ.
- Tệp tối đa 5 MB, loại .xml .pdf .png .jpg (giữ như hiện tại).
- Mỗi giao dịch có thể có một tệp hóa đơn (giữ như hiện tại).
- Thử lại tự động tối đa 6 lần, chờ tăng dần đến tối đa 64 giây; quá số lần thì chờ người dùng bấm Thử lại.
- Không tải trùng: cùng một tệp cho cùng giao dịch chỉ có một bản trên Drive.
- Sửa giao dịch và đổi tệp hóa đơn: tải tệp mới, tệp cũ trên Drive giữ nguyên (không tự xóa).
- Xóa giao dịch: tệp trên Drive giữ nguyên.

## 6. Thông tin cần lưu

**Gắn với giao dịch** (lưu ở một bản ghi riêng `receipt_backups/{mã giao dịch}` trong quỹ, vì giao dịch đã duyệt không được sửa nữa):
- Tên tệp hóa đơn (đã có).
- Mã tệp trên Drive.
- Đường dẫn mở tệp trên Drive.
- Tên người đã sao lưu (để hiện "Drive của Lan").
- Ngày giờ sao lưu.

**Chỉ trên máy của người dùng:**
- Tệp hóa đơn đang chờ tải (xóa sau khi tải xong). ⚠️ Nhạy cảm: có MST, tên người bán, số tiền.
- Trạng thái hàng chờ của từng tệp.
- Email Google đã kết nối, mã thư mục FundHub đã tạo.

**Không lưu ở đâu cả:**
- Khóa truy cập Google Drive. ⚠️ Chỉ nằm trong bộ nhớ khi app đang mở.

## 7. Chữ chính trên màn hình

| Chỗ | Chữ |
|---|---|
| Tiêu đề mục trong Cài đặt | Sao lưu hóa đơn |
| Mô tả | Hóa đơn bạn đính kèm sẽ tự cất vào Google Drive của bạn. |
| Nút chính (chưa kết nối) | Kết nối Google Drive |
| Trạng thái (đã kết nối) | Đã kết nối với {email} |
| Nút phụ | Ngắt kết nối |
| Hỏi khi ngắt | Ngắt kết nối Google Drive? Hóa đơn đã cất vẫn nằm trên Drive của bạn. · Nút: Ngắt kết nối |
| Số hóa đơn chờ | Còn {n} hóa đơn chưa sao lưu |
| Nút trên dải nhắc | Sao lưu ngay |
| Nhãn trên giao dịch | Đã sao lưu · Đang chờ mạng · Chưa sao lưu · Chưa sao lưu được |
| Nhãn hóa đơn của người khác | Hóa đơn nằm trong Drive của {tên} |
| Gợi ý khi chưa kết nối | Kết nối Google Drive để cất hóa đơn an toàn. |
| Lỗi Drive đầy | Google Drive của bạn đã đầy. Dọn bớt rồi bấm Thử lại. |
| Lỗi chung | Chưa cất được hóa đơn. Kiểm tra mạng rồi thử lại. |
| Bị gỡ quyền | Kết nối Google Drive đã bị ngắt. Bấm để kết nối lại. |
| Nút xuất | Tải tất cả hóa đơn (ZIP) |
| Thành công | Đã kết nối Google Drive · Đã sao lưu hóa đơn |

Tất cả chữ đưa vào `src/i18n/translations.ts`, có bản tiếng Anh.

**Thư mục trên Drive:** `FundHub / {Tên quỹ} / {Năm} / {Tháng-Năm} /`
**Tên tệp:** `{ngày}_{số tiền}_{tiêu đề hoặc HĐ-số_MST-mã}_{6 ký tự mã giao dịch}.{đuôi}`
Ví dụ: `2026-12-09_1250000_HD-0001234_MST-0101234567_d4e5f6.xml`

## 8. Tiêu chí hoàn thành

- [ ] Vào Cài đặt, bấm Kết nối Google Drive, cho phép, thấy "Đã kết nối với {email}".
- [ ] Thêm khoản chi kèm tệp PDF, bấm Lưu, trong vài giây thấy "Đã sao lưu".
- [ ] Mở Google Drive thấy tệp trong `FundHub / {Tên quỹ} / 2026 / 12-2026 /` với tên đúng mẫu.
- [ ] Bấm biểu tượng Drive trên giao dịch, mở đúng tệp.
- [ ] Tắt mạng, thêm khoản chi kèm hóa đơn: thấy "Đang chờ mạng". Bật mạng: tự chuyển "Đã sao lưu".
- [ ] Đợi hơn 1 giờ, thêm khoản chi kèm hóa đơn: cửa sổ Google hiện lại, cho phép xong thì tải lên.
- [ ] Đóng trình duyệt khi còn hóa đơn chờ, mở lại thấy "Còn n hóa đơn chưa sao lưu", bấm Sao lưu ngay thì xong.
- [ ] Bấm Lưu hai lần hoặc thử lại nhiều lần: trên Drive chỉ có một bản.
- [ ] Xóa thư mục FundHub trên Drive, thêm hóa đơn mới: thư mục được tạo lại.
- [ ] Ngắt kết nối: hóa đơn cũ trên Drive còn nguyên, hóa đơn mới ghi "Chưa sao lưu".
- [ ] Thành viên khác mở giao dịch thấy "Hóa đơn nằm trong Drive của {tên}".
- [ ] Chế độ lưu trên máy (không đăng nhập) vẫn kết nối và sao lưu được.
- [ ] Tải tất cả hóa đơn (ZIP) cho ra tệp ZIP mở được.
- [ ] Màn hình Cài đặt và nhãn trên giao dịch ổn ở sáng/tối, điện thoại/máy tính.

## 9. Công sức ước tính

**Vừa.** Gồm:
- Giữ tệp và hàng chờ trên máy (IndexedDB).
- Kết nối Google (Google Identity Services, quyền `drive.file`) và gọi Drive API.
- Thêm 4 trường vào giao dịch, sửa `firestore.rules` và kiểm thử luật.
- Mục Cài đặt, nhãn trên giao dịch, nút xuất ZIP.
- Việc ngoài code: tạo Google Cloud project, bật Drive API, làm màn hình xin quyền (tên app, logo, chính sách riêng tư), tạo client ID cho web và đặt vào biến `VITE_GOOGLE_DRIVE_CLIENT_ID`.
- Ba chuyện khác nhau, đừng lẫn:
  - **Khi app còn ở trạng thái Thử nghiệm:** chỉ người có tên trong danh sách thử (tối đa 100) dùng được, và quyền họ cấp hết hạn sau 7 ngày.
  - **Khi mở cho mọi người:** chuyển sang Chính thức. `drive.file` là quyền không nhạy cảm nên chỉ cần xác minh thương hiệu (tên miền, tên app, logo, chính sách riêng tư), không cần đánh giá bảo mật.
  - **Trong lúc dùng hằng ngày:** app không có khóa dài hạn. Mỗi lần cấp quyền dùng được khoảng 1 giờ, hết thì Google hỏi lại (thường chỉ một bấm).
