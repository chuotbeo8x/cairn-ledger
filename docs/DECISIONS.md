# Quyết định

Ghi lại các quyết định về sản phẩm và kỹ thuật, mới nhất ở trên.

## 2026-12-09 · Tự động sao lưu dữ liệu sổ quỹ (JSON) lên Google Drive

- **Quyết định:** Chạy trên bản web khi mở app: còn quyền Drive thì tự sao lưu, hết quyền thì hiện lời nhắc bấm một lần. Dùng lại kết nối Drive của sao lưu hóa đơn (`drive.file`) và gói xuất toàn bộ JSON sẵn có.
- **Không chọn:** Máy chủ sao lưu mỗi đêm (phải giữ khóa Drive lâu dài trên máy chủ, không dùng được cho chế độ Lưu trên máy, công sức Lớn). Để ở mục Về sau.
- **Đặc tả:** [features/tu-dong-sao-luu-du-lieu-drive.md](features/tu-dong-sao-luu-du-lieu-drive.md)

## 2026-12-09 · Tự động sao lưu hóa đơn lên Google Drive

- **Quyết định:** Làm bản nhỏ để thử, theo phương án A: app tải hóa đơn thẳng từ trình duyệt lên Google Drive của chính người tải lên, chỉ xin quyền `drive.file`, không qua máy chủ, không lưu khóa Drive ở đâu.
- **Nền tảng:** Bản web trước. Bản APK Android để sau.
- **Hóa đơn của nhóm:** Nằm ở Drive của người tải lên, không gom về Drive của thủ quỹ.
- **Lý do:** Chi phí gần 0, rủi ro bảo mật thấp, dữ liệu nằm trong Drive của người dùng. Gom về Drive thủ quỹ cần máy chủ giữ khóa dài hạn, để sau nếu thật sự cần.
- **Không chọn:** Lưu Firebase Storage rồi chép sang Drive (phải lên gói Blaze, thêm nơi giữ dữ liệu nhạy cảm).
- **Nghiên cứu:** https://claude.ai/artifact/Kjgr9FkRdJ5xsURjTRRFdB
- **Đặc tả:** [features/sao-luu-hoa-don-drive.md](features/sao-luu-hoa-don-drive.md)
- **Cách lưu thông tin sao lưu:** mỗi hóa đơn đã cất có một bản ghi `workspaces/{quỹ}/receipt_backups/{mã giao dịch}` (chỉ mã tệp và đường dẫn Drive, không có nội dung tệp). Không ghi vào chính giao dịch vì giao dịch đã duyệt không được sửa, và luật giao dịch đã sát giới hạn 1000 biểu thức của Firestore.
- **Hàng chờ trên máy:** dùng một IndexedDB riêng (`cairn_receipt_backup_v1`) để không đụng vào hàng chờ giao dịch ngoại tuyến sẵn có.
