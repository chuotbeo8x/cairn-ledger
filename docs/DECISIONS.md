# Quyết định

Ghi lại các quyết định về sản phẩm và kỹ thuật, mới nhất ở trên.

## 2026-12-09 · Tự động sao lưu hóa đơn lên Google Drive

- **Quyết định:** Làm bản nhỏ để thử, theo phương án A: app tải hóa đơn thẳng từ trình duyệt lên Google Drive của chính người tải lên, chỉ xin quyền `drive.file`, không qua máy chủ, không lưu khóa Drive ở đâu.
- **Nền tảng:** Bản web trước. Bản APK Android để sau.
- **Hóa đơn của nhóm:** Nằm ở Drive của người tải lên, không gom về Drive của thủ quỹ.
- **Lý do:** Chi phí gần 0, rủi ro bảo mật thấp, dữ liệu nằm trong Drive của người dùng. Gom về Drive thủ quỹ cần máy chủ giữ khóa dài hạn, để sau nếu thật sự cần.
- **Không chọn:** Lưu Firebase Storage rồi chép sang Drive (phải lên gói Blaze, thêm nơi giữ dữ liệu nhạy cảm).
- **Nghiên cứu:** https://claude.ai/artifact/Kjgr9FkRdJ5xsURjTRRFdB
- **Đặc tả:** [features/sao-luu-hoa-don-drive.md](features/sao-luu-hoa-don-drive.md)
