# Đặc tả: Tự động sao lưu dữ liệu sổ quỹ (JSON) lên Google Drive

Trạng thái: **Đã duyệt (2026-12-09)** · Ngày viết: 2026-12-09 · Liên quan: [sao-luu-hoa-don-drive.md](sao-luu-hoa-don-drive.md)

## 0. Nghiên cứu ngắn

### App đã có gì
- **Xuất JSON bằng tay:** Cài đặt → "Xuất toàn bộ (N quỹ · .json)" (gom mọi quỹ, mẫu `fundhub.system.backup.v1`), và trong màn Báo cáo/Xuất → "Sao lưu toàn bộ quỹ (.json)" cho một quỹ. Người không phải chủ/quản trị thì mã mời và mã nhận thành viên được xóa khỏi tệp.
- **Nhập / Khôi phục JSON:** Cài đặt → "Nhập / Khôi phục (.json)". Đọc được cả tệp nhiều quỹ lẫn tệp một quỹ. Khôi phục luôn **tạo quỹ mới**, không ghi đè quỹ đang có.
- **Kết nối Google Drive:** vừa làm cho hóa đơn (quyền `drive.file`, chỉ thấy tệp do app tạo, thư mục gốc `FundHub`).

=> Phần lớn đã có sẵn. Việc mới chỉ là: tự chạy xuất JSON, đẩy lên Drive, dọn bản cũ, và chọn bản trên Drive để khôi phục.

### Giới hạn quan trọng của bản web
Quyền Drive trên web chỉ sống khoảng 1 giờ. Muốn xin lại, Google bắt người dùng phải bấm một nút (trình duyệt chặn cửa sổ Google nếu app tự mở). Bản web cũng không chạy được khi đã đóng tab. Vì vậy trên web **không thể sao lưu hoàn toàn không cần chạm** nếu không có máy chủ giữ khóa Drive lâu dài, mà dự án đã chọn không làm điều đó (xem DECISIONS.md, 2026-12-09).

### App khác làm thế nào
| App | Cách sao lưu | Giữ bao nhiêu bản | Khôi phục |
|---|---|---|---|
| Cashew | Tự sao lưu lên Drive khi đăng nhập/mở app, bật sẵn | 20 bản mới nhất, tự xóa bản cũ | Ghi đè toàn bộ dữ liệu máy đang dùng; bản web không có khôi phục |
| Bluecoins | Sao lưu tay hoặc tự động lên Drive/Dropbox/OneDrive | Không nói rõ | Có, từ đám mây |
| Money Lover | Bỏ hẳn tệp sao lưu, chỉ còn đồng bộ máy chủ của họ | — | Qua tài khoản |
| SmartSpends | Chỉ sao lưu tay lên Drive | Không nói rõ | Thay toàn bộ dữ liệu máy |
| ZeroSum (người dùng đề xuất) | Muốn tự sao lưu hằng tuần, giữ 4 bản, khôi phục một chạm | 4 | Một chạm |

Lời phàn nàn thật:
- Sao lưu tự động hằng ngày lên Drive "đang chạy tốt thì tự dưng hỏng", người dùng không biết đến khi cần (Standard Notes, nhiều người cùng báo).
- Cashew cảnh báo khôi phục sẽ **ghi đè hết** dữ liệu hiện có; người dùng phải tự nhớ sao lưu thêm trước khi khôi phục.
- Người dùng ZeroSum muốn có bản cũ vài tuần để sửa lỗi phát hiện muộn, không chỉ bản hôm qua.

### Cách làm khác biệt
1. **Báo rõ khi sao lưu bị trễ** (đáp lại lời phàn nàn "hỏng mà không biết"): luôn hiện "Sao lưu lần cuối: hôm qua 21:05". Quá hạn thì hiện dải nhắc một chạm.
2. **Khôi phục không ghi đè**: tận dụng cách nhập sẵn có, khôi phục thành quỹ mới để so sánh, quỹ cũ vẫn nguyên.
3. **Giữ bản theo ngày và theo tháng**: lỗi phát hiện muộn vài tháng vẫn còn bản cũ để lấy lại.

### Đề xuất
**Nên làm.** Công sức Vừa, gần như không tốn chi phí (dùng Drive của người dùng), dùng lại kết nối Drive và bộ xuất/nhập JSON có sẵn.

## 1. Mục tiêu

Người dùng FundHub (chủ quỹ, thủ quỹ, người dùng cá nhân) muốn **dữ liệu sổ quỹ tự được sao lưu ra Google Drive của mình đều đặn**, để **lỡ mất máy, xóa nhầm hay app lỗi vẫn lấy lại được**, mà không phải nhớ tự bấm xuất tệp.

## 2. Phạm vi

### Bản này có
- Bật / tắt "Tự động sao lưu dữ liệu" trong Cài đặt, dùng chung kết nối Google Drive đã có.
- Chọn tần suất: **Mỗi ngày** (mặc định) hoặc **Mỗi tuần**.
- Mỗi lần sao lưu là **một tệp JSON chứa tất cả quỹ** bạn đang thấy, giống hệt nút "Xuất toàn bộ" hiện nay.
- Tự chạy khi mở app (xem mục 3). Chỉ tải lên khi dữ liệu có thay đổi so với bản trước.
- Nút **Sao lưu ngay**.
- Dòng "Sao lưu lần cuối: …" và dải nhắc khi quá hạn.
- Tự dọn bản cũ: giữ **7 bản gần nhất theo ngày + 1 bản mỗi tháng trong 12 tháng**.
- **Khôi phục từ Drive**: xem danh sách bản sao lưu → chọn → chọn quỹ → khôi phục thành quỹ mới.
- Chạy được ở cả chế độ đăng nhập Google và chế độ Lưu trên máy (không đăng nhập), trên bản web.

### Bản này chưa có
- Sao lưu khi đã đóng app, hoặc tự chạy không cần chạm khi quyền Drive hết hạn (cần máy chủ giữ khóa, xem Về sau).
- Bản APK Android.
- Đặt mật khẩu cho tệp sao lưu.
- Khôi phục ghi đè vào quỹ đang có, hoặc gộp dữ liệu.
- Chọn chỉ sao lưu một vài quỹ.
- Gộp hóa đơn vào cùng tệp JSON (hóa đơn đã có sao lưu riêng).

## 3. Cách dùng từng bước

**Bật tự động sao lưu (một lần)**
1. Mở Cài đặt → mục **Sao lưu lên Google Drive** (cùng chỗ với sao lưu hóa đơn).
2. Nếu chưa kết nối Drive: bấm **Kết nối Google Drive** → chọn tài khoản → Cho phép.
3. Bật **Tự động sao lưu dữ liệu**. App sao lưu ngay lần đầu.
4. Thấy "Sao lưu lần cuối: vừa xong · 3 quỹ · 1.240 giao dịch". Tệp nằm trong `FundHub / Sao lưu dữ liệu` trên Drive.

**Mỗi ngày sau đó (tự chạy)**
1. Mở app. Nếu đã quá hạn (quá 1 ngày, hoặc 7 ngày nếu chọn Mỗi tuần) và dữ liệu có thay đổi:
   - Nếu quyền Drive còn hạn (ví dụ vừa lưu hóa đơn trong giờ qua): app tự sao lưu, không hỏi gì. Thấy toast nhỏ "Đã sao lưu dữ liệu lên Drive".
   - Nếu quyền Drive đã hết hạn: hiện dải nhắc "Đã 2 ngày chưa sao lưu dữ liệu. **Sao lưu ngay**". Bấm → cửa sổ Google hiện, thường chỉ cần bấm một lần → sao lưu xong, dải nhắc biến mất.
2. Bỏ qua dải nhắc thì app nhắc lại lần mở sau, không làm phiền giữa chừng.

**Sao lưu ngay bằng tay**
1. Cài đặt → Sao lưu lên Google Drive → **Sao lưu ngay** → thấy "Đang sao lưu…" rồi "Sao lưu lần cuối: vừa xong".

**Khôi phục từ Drive**
1. Cài đặt → Sao lưu lên Google Drive → **Khôi phục từ Drive**.
2. Thấy danh sách bản sao lưu: ngày giờ, số quỹ, số giao dịch, dung lượng. Bản mới nhất ở trên.
3. Chọn một bản → app mở màn khôi phục quen thuộc → chọn quỹ cần lấy lại → **Khôi phục**.
4. Quỹ được tạo thành quỹ mới tên "<tên cũ> (khôi phục 09/12)". Quỹ đang có không bị đổi.

Ngoài ra, người dùng vẫn có thể tải tệp từ Drive về và dùng nút "Nhập / Khôi phục (.json)" như cũ.

## 4. Các tình huống khác

| Tình huống | Người dùng thấy gì |
|---|---|
| Chưa kết nối Drive | Công tắc tự sao lưu bị khóa, kèm câu "Kết nối Google Drive để bật tự sao lưu." |
| Chưa có quỹ nào | Không sao lưu, dòng trạng thái ghi "Chưa có dữ liệu để sao lưu." |
| Dữ liệu không đổi từ bản trước | Không tạo bản mới, chỉ cập nhật "Đã kiểm tra lúc …, không có gì mới". |
| Mất mạng | Bỏ qua lần này, giữ dải nhắc. Có mạng lại và còn quyền thì tự thử lại. |
| Drive đầy | Dải đỏ "Google Drive đã đầy, chưa sao lưu được. Hãy dọn bớt Drive rồi bấm Sao lưu ngay." |
| Người dùng gỡ quyền FundHub trong tài khoản Google | Báo "Mất kết nối Google Drive. Kết nối lại để tiếp tục sao lưu." |
| Đóng tab giữa lúc đang tải lên | Bản đó không hoàn tất, lần mở sau làm lại. Không để lại tệp dở dang. |
| Trong cùng một ngày sao lưu nhiều lần | Chỉ giữ bản cuối cùng của ngày đó. |
| Danh sách khôi phục trống | "Chưa có bản sao lưu nào trên Drive này." |
| Tệp trên Drive bị hỏng / không đọc được | "Tệp này không đọc được. Hãy chọn bản khác." |
| Bản APK Android | Mục này hiện câu "Tự động sao lưu hiện chỉ có trên bản web. Bạn vẫn có thể Xuất toàn bộ (.json) bằng tay." |
| Hai máy cùng tài khoản cùng bật | Mỗi máy tự kiểm tra bản mới nhất trên Drive trước khi tải, nên không tạo trùng trong cùng ngày. |

## 5. Quy tắc

- Ai cũng bật được cho riêng mình; tệp nằm ở Drive của người bật.
- Tệp chứa mọi quỹ người đó đang thấy, giống "Xuất toàn bộ" hiện nay: với quỹ mà người đó không phải chủ hoặc quản trị, mã mời và mã nhận thành viên bị xóa khỏi tệp.
- App chỉ thấy và chỉ xóa tệp do chính app tạo (quyền `drive.file`). Không bao giờ đụng tệp khác trên Drive.
- Giữ tối đa: 7 bản theo ngày gần nhất + bản cuối cùng của mỗi tháng trong 12 tháng gần nhất (khoảng 19 tệp). Bản cũ hơn tự xóa sau khi bản mới tải lên thành công.
- Không bao giờ xóa bản cũ khi bản mới chưa tải lên xong.
- Khôi phục luôn tạo quỹ mới, không ghi đè.

## 6. Thông tin cần lưu

Trên máy (không gửi đi đâu):
- Đã bật tự sao lưu hay chưa, tần suất.
- Thời điểm sao lưu thành công lần cuối, và dấu vân tay ngắn của dữ liệu lần đó (để biết dữ liệu có đổi không).

Trên Google Drive của người dùng:
- Tệp `FundHub-sao-luu-2026-12-09.json` trong thư mục `FundHub / Sao lưu dữ liệu`. Kèm nhãn ẩn của app: ngày sao lưu, số quỹ, số giao dịch (để hiện danh sách khôi phục mà không phải tải cả tệp).
- **Nhạy cảm:** tệp chứa toàn bộ thu chi, tên thành viên, số tài khoản ngân hàng nhận tiền. Chỉ nằm trên Drive riêng của người dùng, không chia sẻ cho ai.

Không lưu gì mới lên Firestore, không đổi luật Firestore.

## 7. Chữ chính trên màn hình

- Tiêu đề mục: **Sao lưu lên Google Drive**
- Công tắc: **Tự động sao lưu dữ liệu** · mô tả: "Mỗi ngày lưu một bản toàn bộ sổ quỹ vào Drive của bạn."
- Tần suất: **Mỗi ngày** / **Mỗi tuần**
- Trạng thái: "Sao lưu lần cuối: hôm qua 21:05 · 3 quỹ · 1.240 giao dịch"
- Nút: **Sao lưu ngay** · **Khôi phục từ Drive** · **Mở thư mục trên Drive**
- Dải nhắc: "Đã 2 ngày chưa sao lưu dữ liệu." + nút **Sao lưu ngay**
- Toast: "Đã sao lưu dữ liệu lên Drive."
- Danh sách khôi phục: tiêu đề **Chọn bản sao lưu** · trống: "Chưa có bản sao lưu nào trên Drive này."
- Lỗi: "Google Drive đã đầy, chưa sao lưu được." · "Mất kết nối Google Drive. Kết nối lại để tiếp tục sao lưu." · "Tệp này không đọc được. Hãy chọn bản khác."

## 8. Tiêu chí hoàn thành

- [ ] Bật tự sao lưu trong Cài đặt: thấy tệp JSON mới trong `FundHub / Sao lưu dữ liệu` trên Drive ngay sau đó.
- [ ] Tải tệp đó về, nhập bằng "Nhập / Khôi phục (.json)" cũ: đọc được đủ các quỹ.
- [ ] Thêm một giao dịch, hôm sau mở app (trong lúc quyền Drive còn hạn): có bản mới, không cần bấm gì.
- [ ] Hôm sau mở app khi quyền Drive đã hết hạn: thấy dải nhắc, bấm một lần là sao lưu xong.
- [ ] Không thay đổi gì, hôm sau mở app: không tạo tệp mới.
- [ ] Bấm "Sao lưu ngay" hai lần trong một ngày: trên Drive chỉ còn một tệp của ngày đó.
- [ ] Sau hơn 7 ngày có sao lưu: chỉ còn 7 bản theo ngày, cộng bản cuối của các tháng trước.
- [ ] "Khôi phục từ Drive" → chọn bản → chọn quỹ: quỹ mới xuất hiện với đủ giao dịch, quỹ cũ không đổi.
- [ ] Ở chế độ Lưu trên máy (không đăng nhập) cũng bật và sao lưu được.
- [ ] Tắt mạng rồi mở app: không báo lỗi đáng sợ, có mạng lại thì sao lưu được.
- [ ] Là thành viên thường của một quỹ: trong tệp không có mã mời của quỹ đó.

## 9. Công sức ước tính

**Vừa.** Dùng lại: kết nối Drive, gói xuất toàn bộ JSON, màn nhập/khôi phục. Phần mới: lịch kiểm tra khi mở app, tải lên và dọn bản cũ, dải nhắc, danh sách khôi phục từ Drive.

## Lộ trình

- **Bản này (Vừa):** như trên, bản web.
- **Bản tiếp theo (Vừa):** bản APK Android, khi app Android đã có đăng nhập Google gốc. Trên Android có thể chạy nền thật sự.
- **Về sau (Lớn):** sao lưu hằng đêm từ máy chủ không cần mở app (máy chủ giữ khóa Drive lâu dài, chỉ dùng cho chế độ đăng nhập); đặt mật khẩu cho tệp sao lưu; khôi phục ghi đè/gộp vào quỹ đang có.

## Nguồn
- Cashew, câu hỏi thường gặp về sao lưu: https://cashewapp.web.app/faq.html
- Bluecoins, sao lưu và đồng bộ: https://www.bluecoinsapp.com/?p=22
- Money Lover bỏ tệp sao lưu: https://note.moneylover.me/cloud-backup-android/amp/
- SmartSpends, thông tin sao lưu: https://sites.google.com/view/smartspends/backup-information
- ZeroSum, đề xuất tự sao lưu hằng tuần + khôi phục một chạm: https://zerosum.userjot.com/board/p/automatic-budget-backups-one-click-restore
- Standard Notes, sao lưu Drive hằng ngày bị hỏng: https://github.com/standardnotes/forum/discussions/2465
- Google, quyền truy cập trên web cần người dùng bấm để xin lại: https://developers.google.cn/identity/oauth2/web/guides/use-token-model?hl=en
