# Quyết định

Ghi lại các quyết định về sản phẩm và kỹ thuật, mới nhất ở trên.

## 2026-12-10 · Bút toán hệ thống đánh dấu bằng trường dữ liệu, không bằng chữ

- **Quyết định:** Mỗi giao dịch có thêm `system_kind` (loại bút toán hệ thống: kết chuyển kỳ, quyết toán, thu nợ quá hạn…; rỗng = giao dịch thường) và `parent_tx_type` (loại của giao dịch gốc). Mọi phép tính sổ quỹ đọc hai trường này. Chỉ Chủ quỹ / Quản trị viên được ghi giao dịch có `system_kind` hoặc nhãn kết chuyển; luật Firestore chặn thành viên.
- **Dữ liệu cũ:** Giao dịch thiếu trường vẫn được đọc theo chữ như trước, qua đúng một hàm `inferLegacySystemKind`. Script `scripts/backfillSystemKind.mjs` bổ sung trường cho dữ liệu cũ (mặc định chạy thử).
- **Thu nợ quá hạn:** Ghi hai bút toán trong cùng một lần: khoản góp vào quỹ và một bút toán `OVERDUE_DEBT_CLEAR` xoá nợ của người đó, để quỹ tăng mà người nợ không bị tính là đã góp thêm. Bắt buộc có kỳ đang mở.
- **Kết chuyển kỳ:** Một lần ghi duy nhất (kỳ mới, hai bút toán, nợ quá hạn, đóng kỳ cũ) với mã cố định theo kỳ nguồn, nên bấm lại hay mất mạng giữa chừng không tạo kỳ trùng.
- **Không chọn:** Chuyển logic sang Cloud Functions (phải lên gói Blaze). Luật Firestore vẫn chưa kiểm tra hết từng dòng chia tiền; nếu cần chặn tuyệt đối thì phải có hàm phía máy chủ.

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
