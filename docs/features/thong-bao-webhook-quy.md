# Thông báo qua Webhook theo Quỹ (bắn thủ công)

Duyệt ngày 16/12/2026.

## Mục tiêu
Cho phép Chủ quỹ / Quản trị (`OWNER`, `ADMIN`) của quỹ **Nhóm (`GROUP`)** và **Tổ chức (`ORGANIZATION`)** gửi nhanh **Báo cáo tổng kết quỹ** hoặc **Nhắc đóng quỹ** từ Hộp Chia sẻ thẳng tới nhóm chat (**Telegram, Discord, Slack, Google Chat, SocChat**) hoặc **Generic HTTPS Webhook (JSON + HMAC-SHA256)** chỉ bằng một chạm, không cần chép dán thủ công.

## Bản này có
- **Cài đặt > Quỹ (`WorkspaceSettingsTab`)**: thẻ **Kênh thông báo Webhook** (chỉ hiện cho `OWNER` / `ADMIN` ở quỹ Nhóm & Tổ chức; chế độ Lưu trên máy hiện ghi chú cần đồng bộ đám mây).
  - Tối đa **3 kênh / quỹ**.
  - 6 loại kênh: **Telegram Bot**, **Discord**, **Slack**, **Google Chat**, **SocChat (VNPAY)** — tự gửi `{ clientMessageId: <UUID>, text, content }`, **Generic HTTPS (JSON + HMAC-SHA256)**.
  - Thao tác: Thêm, Sửa, Bật/Tắt (`ACTIVE`/`PAUSED`), Xóa (xác nhận qua `askConfirm`), **Gửi thử (Test)**, và xem **20 lần gửi gần nhất**.
- **Hộp Chia sẻ (`ShareSheetModal`)**: ở tab **Tin nhắn**, khi chọn kịch bản **Tổng kết quỹ (`summary`)** hoặc **Nhắc đóng quỹ (`reminder`)**, Chủ quỹ / Quản trị có thể tích chọn các kênh đang bật và bấm **Gửi Webhook** (có hộp xác nhận trước khi gửi).
  - Kịch bản **Gửi riêng 1-1 (`member`)** không hiện nút gửi webhook nhóm để tránh vô tình làm lộ link `#m=claim_token` của một thành viên vào nhóm chung.
- **Nhật ký quỹ (`audit_logs`)**: ghi nhận khi thêm/sửa/xóa kênh hoặc gửi thông báo (chỉ ghi tên kênh và kịch bản, không lưu URL/token/secret).

## Chưa có
- Gửi tự động khi có giao dịch mới, duyệt giao dịch hay chốt kỳ.
- Gửi kèm ảnh báo cáo PNG (`renderSettlementCardPng`).
- Áp dụng cho quỹ Cá nhân (`PERSONAL`) hoặc chế độ Lưu trên máy (`localMode`).
- Kênh Lark/Feishu, Microsoft Teams.

## Quy tắc & Bảo mật
- Chỉ `OWNER` / `ADMIN` của quỹ Nhóm hoặc Tổ chức được cấu hình và gửi; kiểm tra quyền trên máy chủ `api/webhook.ts` bằng Firebase ID Token và tài liệu `workspaces/{id}` trên Firestore.
- Từ chối gửi khi tài khoản đang bị khóa (`moderation_locks`), quỹ bị khóa chia sẻ (`workspace_share_locks`), hoặc quỹ đang `archived == true` / `restoring == true`.
- Nội dung tin nhắn tối đa **3.500 ký tự**, và máy chủ chặn gửi nếu phát hiện đường dẫn chứa `#m=` (`claim_token`).
- **Giới hạn tần suất**:
  - Gửi thử (`webhook.test`): tối đa 1 lần / 15 giây / kênh.
  - Gửi thông báo (`webhook.send`): tối đa **10 lần / 10 phút** và **30 lần / ngày** mỗi quỹ.
- **Tự ngắt (Circuit Breaker)**: sau 10 lần gửi lỗi liên tiếp, kênh tự chuyển sang `PAUSED` để chủ quỹ kiểm tra; bật lại hoặc cập nhật địa chỉ mới sẽ đặt lại bộ đếm lỗi về 0.
- **Chống SSRF & bảo vệ bí mật**:
  - Whitelist host/path chặt cho Telegram (`api.telegram.org`), Discord (`discord.com`/`discordapp.com`), Slack (`hooks.slack.com`), Google Chat (`chat.googleapis.com/v1/spaces/.../messages` bắt buộc có `key` & `token`).
  - Generic URL bắt buộc `https://`, cấm credentials trong URL, cấm cổng lạ, kiểm tra `dns.lookup({ all: true })` chặn mọi IP loopback/private/link-local/CGNAT/ULA/IPv4-mapped IPv6, cấm redirect (`redirect: 'manual'`), timeout 4.5 giây.
  - Mã hóa địa chỉ đích, Bot Token và Signing Secret bằng **AES-256-GCM** (`WEBHOOK_ENCRYPTION_KEY`) trước khi lưu Firestore. Client chỉ nhận chuỗi đã che (`target_preview`, với Google Chat xóa sạch query string `key`/`token`).
  - Generic Webhook được ký **HMAC-SHA256** (`X-FundHub-Timestamp`, `X-FundHub-Signature-256`, `X-FundHub-Delivery`, `X-FundHub-Event`).

## Cách làm
- Cổng duy nhất: `api/webhook.ts` (`webhook.list`, `webhook.create`, `webhook.update`, `webhook.delete`, `webhook.test`, `webhook.send`, `webhook.deliveries`), dùng chung helper trong `api/_lib/`:
  - `api/_lib/webhookSafety.ts`
  - `api/_lib/webhookCrypto.ts`
  - `api/_lib/webhookFormatters.ts`
  - `api/_lib/workspaceWebhooks.ts`
- Dữ liệu Firestore dưới `workspaces/{wsId}/`:
  - `webhook_configs/{hookId}`: cấu hình kênh đã mã hóa. Luật: `allow read, write: if false;` (đóng hẳn với client SDK).
  - `webhook_deliveries/{deliveryId}`: lịch sử gửi gần đây. Luật: `allow read, write: if false;`.
  - `webhook_quota/{YYYY-MM-DD}`: bộ đếm giới hạn theo ngày và cửa sổ 10 phút. Luật: `allow read, write: if false;`.
- Kiểu và hằng số dùng chung: `src/core/webhookTypes.ts`, dịch vụ gọi API phía app: `src/services/webhookService.ts`.
- Giao diện: `src/components/settings/WorkspaceWebhooksCard.tsx` và tích hợp trong `src/components/ShareSheetModal.tsx`.

## Việc bạn cần làm để bật tính năng
1. Sinh khóa mã hóa 32 byte: `openssl rand -base64 32`.
2. Vercel > cairn-ledger > Settings > Environment Variables: thêm `WEBHOOK_ENCRYPTION_KEY` (Production và Preview), rồi deploy lại.
3. Deploy luật Firestore (`npm run deploy:firestore`).
