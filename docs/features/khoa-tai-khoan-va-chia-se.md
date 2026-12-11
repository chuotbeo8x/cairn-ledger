# Khóa tài khoản, tắt trợ lý AI, khóa chia sẻ của quỹ (quản trị, tính năng G)

Duyệt ngày 11/12/2026. Bản đầy đủ của đặc tả nằm trong tài liệu "fundhub.cc: tính năng nên bổ sung", phần "Đặc tả quản trị".

## Mục tiêu
Khi ai đó dùng app để làm phiền hay lừa người khác (spam lời mời, link công khai giả mạo, hỏi AI quá mức), quản trị viên chặn được ngay, ghi lý do, và mở lại được nếu nhầm.

## Bản này có
- /ghost > Hỗ trợ người dùng, sau khi tra một người: nút **Khóa tài khoản** / **Mở khóa**, **Tắt trợ lý AI cho người này** / **Bật lại trợ lý AI**, và **Khóa chia sẻ** / **Mở khóa chia sẻ** cạnh từng quỹ.
- Nút **Khóa chia sẻ** cũng có ở mục Link công khai & Mời (trên từng link và từng lời mời).
- Khóa: chọn lý do (Spam lời mời, Link công khai giả mạo, Dùng AI quá mức, Khác), ghi chú tùy chọn tối đa 300 ký tự. Mở lại: ghi lý do bằng lời (3 đến 300 ký tự).
- Danh sách **Đang khóa** dưới ô tra cứu: tài khoản, quỹ bị khóa chia sẻ, người bị tắt AI; mỗi dòng có nút mở.
- Mỗi lần khóa hoặc mở có một dòng trong Nhật ký quản trị: `LOCK_ACCOUNT`, `UNLOCK_ACCOUNT`, `BLOCK_AI`, `UNBLOCK_AI`, `LOCK_SHARING`, `UNLOCK_SHARING`.
- /ghost > AI & Thông báo: ô **Email liên hệ khi bị khóa** (mặc định fundhubapp@gmail.com).

## Chưa có
Khóa cả quỹ thành chỉ đọc (cần thêm điều kiện vào luật giao dịch đang sát giới hạn), xóa dữ liệu của người vi phạm, tự phát hiện lạm dụng.

## Tình huống khác
- Người bị khóa đăng nhập: thấy màn hình "Tài khoản của bạn đang tạm khóa. Nếu bạn nghĩ có nhầm lẫn, hãy liên hệ …" kèm email lấy từ cấu hình chung. Ở trang tham gia nhanh và trang kỳ công khai, câu này hiện thay cho lỗi đăng nhập.
- Phiên đang mở của người bị khóa hết hạn trong vòng khoảng 1 giờ (Firebase làm mới mã đăng nhập mỗi giờ).
- Người bị khóa là chủ quỹ còn hoạt động: hộp xác nhận cảnh báo số quỹ họ đang làm chủ, các khoản chờ họ duyệt sẽ nằm chờ. Thành viên khác vẫn dùng quỹ.
- Chính mình hoặc quản trị viên khác: không hiện nút khóa, chỉ hiện một dòng giải thích. Máy chủ cũng từ chối.
- Người bị tắt AI hỏi trợ lý: "Trợ lý AI đã tạm tắt với tài khoản của bạn. …" kèm email liên hệ. Không tốn lượt Groq.
- Chủ quỹ bị khóa chia sẻ bấm tạo link hoặc bật lời mời: "Chia sẻ của quỹ này đang tạm khóa." Vẫn tắt hoặc sửa được lời mời đang tắt.

## Cách làm
- Khóa tài khoản: cổng quản trị gọi Identity Toolkit `accounts:update` với `disableUser`. Trạng thái khóa nằm ở Firebase Authentication.
- Bản ghi mỗi lần khóa: `moderation_locks/{id}` (loại, đối tượng, lý do, ghi chú, ai khóa, lúc khóa, đang khóa không, lúc mở, ai mở, lý do mở). Luật: chỉ quản trị viên đọc, không ai ghi từ app.
- Khóa chia sẻ: `workspace_share_locks/{workspaceId}` chỉ có `workspace_id` và `locked_at`, **không có lý do**, để chủ quỹ đọc được dấu khóa mà không thấy lý do. Lý do nằm trong `moderation_locks`. Luật `public_cycles` (tạo, sửa) và `workspace_invites` (tạo, bật lại) đòi quỹ không có dấu khóa. Khi khóa, máy chủ ghi dấu trước rồi mới xóa link và tắt lời mời.
- Tắt AI: `system_config/global.ai_blocked_uids` (tối đa 500), chỉ máy chủ ghi. `/api/chat` đọc danh sách này cùng cấu hình chung.
- Email liên hệ: `system_config/global.support_email`. Người bị khóa không đọc được Firestore, nên app hỏi `GET /api/admin?task=contact` (không cần đăng nhập, lưu đệm 1 giờ).
- Không thêm hàm Vercel mới: mọi việc đi qua `api/admin.ts` (actions `account.lock`, `account.unlock`, `ai.block`, `ai.unblock`, `sharing.lock`, `sharing.unlock`, `locks.list`).

## Lưu ý khi triển khai
- Phải deploy luật Firestore mới (cấu hình chung nhận thêm `ai_blocked_uids`, `support_email`; hai bộ sưu tập mới; điều kiện khóa chia sẻ). Nếu máy chủ đã ghi `ai_blocked_uids` mà luật cũ còn chạy, nút Lưu cấu hình trên /ghost sẽ bị từ chối cho tới khi deploy luật.
- Người dùng tự nhập khóa Groq riêng (BYOK) gọi Groq thẳng từ máy họ, nên tắt AI không chặn được trường hợp đó.
