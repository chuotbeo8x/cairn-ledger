# FundHub — Flutter Native App (Your Funds, One Place)

Ứng dụng di động gốc viết hoàn toàn bằng **Flutter / Dart** (không dùng Capacitor), đồng bộ thời gian thực chung cơ sở dữ liệu **Firebase Firestore** (`battrace` / `ai-studio-2f8a6eaa-5551-42d9-b63d-59c8fe30c218`) với phiên bản Web của FundHub.

## Tính năng đã tích hợp
- **Đồng bộ Firestore 100% tương thích `firestore.rules`**:
  - Đọc/ghi trực tiếp `workspaces`, `members`, `funds`, `payment_accounts`, `cycles`, `transactions`, `audit_logs` cùng thứ tự tăng đơn điệu `next_server_seq`.
  - Hỗ trợ giao dịch bất biến (`PENDING` -> `APPROVED` / `REJECTED`), hoàn tác chuẩn kế toán (`REFUND`) và tự động ghi nhật ký kiểm toán (`audit_logs`).
- **Động cơ tính toán sổ cái số nguyên (`lib/core/ledger_math.dart`)**:
  - Chia tiền không sai số (`EQUAL`, `WEIGHTED`, `PERCENTAGE`, `EXACT_AMOUNT`, `NONE`) tự động cộng phần dư về người chi/người thụ hưởng đầu tiên.
  - Tính vị thế ròng `Net_i`, số dư quỹ chung, số dư quỹ mục đích & tài khoản thực tế, kiểm chứng bất biến `invariantDiff == 0`.
  - Quyết toán kỳ theo 2 thuật toán (`POOL_SETTLEMENT` & `P2P_MIN_TRANSFERS` tối giản số lệnh chuyển) và 2 chế độ gộp bảo lãnh (`SEPARATE` / `ROLLUP`).
- **VietQR nội sinh ngoại tuyến (`lib/core/vietqr.dart`)**:
  - Tự sinh chuỗi EMVCo / NAPAS 247 chuẩn CRC-16/CCITT-FALSE và hiển thị mã QR ngoại tuyến bằng `qr_flutter`.
- **Chế độ riêng tư gốc (`Privacy Mode`)**:
  - Bật/tắt 1 chạm trên thanh tiêu đề để ẩn toàn bộ số tiền, che STK ngân hàng, làm mờ mã QR (chạm để xem tạm), tùy chọn che tên thành viên, và **tự động bật che số khi thoát nền ứng dụng** (`AppLifecycleState.paused`).
- **Nhận diện FundHub**: Logo SVG gốc, bảng màu xanh dương chủ đạo (`#0080EE` / `#008FFC`) & xanh lá (`#1CC560`), hỗ trợ song ngữ **Tiếng Việt / English**.

## Hướng dẫn chạy trên máy cá nhân

1. **Khởi tạo thư mục nền tảng Android / iOS (lần đầu tiên)**:
   ```bash
   cd flutter_app
   flutter create . --platforms=android,ios --org=com.fundhub
   ```
   *(Lệnh này chỉ sinh thư mục `android/` và `ios/`, giữ nguyên toàn bộ `lib/`, `assets/` và `pubspec.yaml`.)*

2. **Cấu hình Firebase Native cho Android / iOS (Google Sign-In & App ID)**:
   ```bash
   dart pub global activate flutterfire_cli
   flutterfire configure --project=battrace
   ```
   > **Quan trọng**: Sau khi `flutterfire configure` sinh lại `lib/firebase_options.dart`, đảm bảo giữ lại hằng số:
   > ```dart
   > static const String firestoreDatabaseId = 'ai-studio-2f8a6eaa-5551-42d9-b63d-59c8fe30c218';
   > ```
   > hoặc truyền trực tiếp ID này trong `FirestoreLedgerService`.
   > Đối với Android Google Sign-In, thêm SHA-1 debug/release vào Firebase Console -> Project Settings -> Android App.

3. **Cài đặt gói & chạy ứng dụng**:
   ```bash
   flutter pub get
   flutter run
   ```

## Cấu trúc thư mục
- `lib/main.dart` — Khởi tạo Firebase, Theme FundHub & `ChangeNotifierProvider<AppController>`
- `lib/theme/fundhub_theme.dart` — Bảng màu thương hiệu FundHub & Material 3 Light Theme
- `lib/models/ledger_models.dart` — Toàn bộ thực thể dữ liệu khớp 100% với Firestore schema
- `lib/core/ledger_math.dart` — Chia tiền số nguyên, tính vị thế ròng, quyết toán & Privacy Masking
- `lib/core/vietqr.dart` — Bộ sinh & giải mã EMVCo VietQR + danh mục BIN ngân hàng Việt Nam
- `lib/services/firestore_ledger_service.dart` — Đọc/ghi Firestore thời gian thực & Google Auth
- `lib/state/app_controller.dart` — Quản lý trạng thái toàn cục, tùy chọn cá nhân & vòng đời ẩn số tự động
- `lib/screens/` — Màn hình Đăng nhập, Shell điều hướng, Tổng quan, Sổ thu chi, Quỹ & Tài khoản, Thành viên & Quyết toán, Cài đặt
- `lib/widgets/` — Thẻ VietQR có làm mờ riêng tư & Ngăn kéo Ghi Thu/Chi (`TransactionComposerSheet`)
