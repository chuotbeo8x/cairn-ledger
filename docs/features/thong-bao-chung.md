# Gửi thông báo chung tới điện thoại và trình duyệt (quản trị, tính năng F)

Duyệt ngày 11/12/2026. Bản đầy đủ của đặc tả nằm trong tài liệu "fundhub.cc: tính năng nên bổ sung", phần "Đặc tả quản trị".

## Mục tiêu
Báo cho mọi người tin quan trọng (bảo trì, bản mới, thay đổi điều khoản) kể cả khi họ không mở app.

## Bản này có
- Trong app: lần đầu mở sau khi đăng nhập, một thẻ nhỏ hỏi **Cho phép fundhub gửi thông báo?** với nút **Bật thông báo** và **Để sau** (14 ngày sau mới hỏi lại).
- Cài đặt > Hệ thống: mục **Thông báo**. Chưa bật thì có nút Bật thông báo; đã bật thì có ô **Nhận tin chung từ fundhub** để tắt hoặc bật lại.
- /ghost > AI & Thông báo: khung **Gửi thông báo** với tiêu đề và nội dung hai thứ tiếng (đếm ký tự), **Người nhận** (Tất cả, Chỉ app Android, Chỉ trình duyệt), ô **Hiện cả trên dải thông báo**, nút **Xem trước** (hai bản và số thiết bị sẽ nhận), nút **Gửi** với hộp xác nhận, và **Lịch sử gửi** (20 lần gần nhất).
- Mỗi lần gửi có một dòng `SEND_PUSH` trong Nhật ký quản trị.

## Chưa có
Hẹn giờ gửi, gửi cho một quỹ hay một người, nhắc tự động, app iPhone. Web trên iPhone chỉ nhận được khi đã thêm fundhub vào màn hình chính.

## Quy tắc
- Chỉ quản trị viên gửi được. Tối đa một lần gửi mỗi ngày (tính theo giờ Việt Nam).
- Tiêu đề tối đa 50 ký tự, nội dung tối đa 200. Thiếu tiếng Anh thì mọi người nhận bản tiếng Việt.
- Mỗi người nhận theo ngôn ngữ đang chọn trong app.
- Tối đa 2000 thiết bị mỗi lần gửi (đủ cho hiện tại; tăng `MAX_PUSH_DEVICES` khi cần).

## Tình huống khác
- Thiết bị đã gỡ app hoặc mã hết hạn: tính vào số không nhận được và tự bỏ khỏi danh sách.
- Không tới được thiết bị nào và không chọn hiện trên dải thông báo: báo lỗi, không tính vào giới hạn trong ngày.
- Chưa ai bật thông báo: nút Gửi chỉ dùng được khi chọn hiện trên dải thông báo.
- Đăng xuất: máy đó thôi nhận thông báo của tài khoản vừa đăng xuất.
- Hai người dùng chung một máy: mỗi người một bản ghi, nhưng mỗi lần gửi máy đó chỉ nhận một thông báo.
- App Android đang mở: Android không tự hiện thông báo khi app ở trên màn hình (dải thông báo vẫn hiện nếu đã chọn).

## Cách làm
- Gửi qua Firebase Cloud Messaging (miễn phí), từ cổng quản trị `api/admin.ts` (`push.preview`, `push.send`, `push.history`), dùng khóa dịch vụ sẵn có. Mã trong `api/_lib/pushNotify.ts`, hàm dùng chung app và máy chủ trong `src/core/pushMessages.ts`.
- Thiết bị: `push_devices/{uid}_{40 ký tự đầu của SHA-256 mã thiết bị}` gồm `uid`, `token`, `platform` (web, android), `lang`, `general_opt_in`, `updated_at`. Luật: chỉ chủ tài khoản đọc, ghi, xóa; quản trị viên không đọc từ app.
- Lần gửi: `push_sends/{id}` (nội dung, người nhận, ai gửi, lúc gửi, số nhận được, không nhận được, đã bỏ). Luật: quản trị viên đọc, không ai ghi từ app.
- Giới hạn trong ngày: `push_daily/{YYYY-MM-DD}` tạo bằng điều kiện "chưa có" trước khi gửi, nên hai lần bấm cùng lúc không gửi hai lần. Luật: đóng hẳn với app.
- Trình duyệt: `firebase/messaging` (tải khi cần) lấy mã với service worker sẵn có của app; `public/push-sw.js` được nạp vào service worker đó để hiện thông báo và mở app khi bấm.
- Android: plugin `@capacitor/push-notifications`.

## Việc bạn cần làm để bật tính năng
1. Firebase Console > Project settings > Cloud Messaging > Web Push certificates: bấm **Generate key pair**, chép khóa công khai.
2. Vercel > cairn-ledger > Settings > Environment Variables: thêm `VITE_FIREBASE_VAPID_KEY` = khóa vừa chép (Production và Preview), rồi deploy lại. Thiếu biến này thì trình duyệt không hỏi quyền thông báo.
3. Android: Firebase Console > Project settings > Your apps > thêm app Android `vn.fundhub.cairnledger` nếu chưa có, tải `google-services.json` vào `android/app/`, rồi `npm run android:sync` và build APK mới. APK cũ không nhận được thông báo.
4. Deploy luật Firestore (cùng lệnh với các tính năng quản trị khác).

## Kiểm tra
- Android: bật thông báo, đóng app, gửi từ /ghost: thông báo hiện trên màn hình khóa.
- Chrome trên máy tính: bật thông báo, nhận được cùng thông báo.
- Tài khoản chọn tiếng Anh nhận bản tiếng Anh.
- Tắt Nhận tin chung: lần gửi sau không nhận.
- Gửi lần thứ hai trong ngày: thấy câu "Hôm nay bạn đã gửi một thông báo. Bạn gửi tiếp vào ngày mai nhé."
- Lịch sử gửi có đúng số thiết bị nhận được.
