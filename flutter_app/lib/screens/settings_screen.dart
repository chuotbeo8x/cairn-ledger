import 'dart:io';
import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:provider/provider.dart';

import '../core/ledger_math.dart';
import '../core/vietqr.dart';
import '../state/app_controller.dart';
import '../theme/fundhub_theme.dart';

class SettingsScreen extends StatelessWidget {
  const SettingsScreen({super.key});

  Future<void> _importBackupFile(BuildContext context) async {
    final ctrl = context.read<AppController>();
    final isVi = ctrl.lang == 'vi';
    try {
      final files = await FilePicker.pickFiles(
        type: FileType.custom,
        allowedExtensions: ['json'],
      );
      if (files.isEmpty) return;
      final file = files.first;
      if (file.path == null || file.path!.isEmpty) return;
      final raw = await File(file.path!).readAsString();
      if (raw.isEmpty) return;
      final ws = await ctrl.importBackupJsonAction(raw);
      if (context.mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              isVi
                  ? 'Đã nhập quỹ "${ws.name}" vào máy thành công!'
                  : 'Imported "${ws.name}" to local DB!',
            ),
          ),
        );
      }
    } catch (e) {
      if (context.mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              isVi ? 'Lỗi nhập file JSON: $e' : 'Import error: $e',
            ),
          ),
        );
      }
    }
  }

  Future<void> _exportBackupClipboard(BuildContext context) async {
    final ctrl = context.read<AppController>();
    final isVi = ctrl.lang == 'vi';
    final jsonStr = ctrl.exportActiveWorkspaceJson();
    if (jsonStr == null) return;
    await Clipboard.setData(ClipboardData(text: jsonStr));
    if (context.mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            isVi
                ? 'Đã sao chép JSON sao lưu quỹ hiện tại vào bộ nhớ tạm!'
                : 'Copied workspace backup JSON to clipboard!',
          ),
        ),
      );
    }
  }

  Future<void> _showPaymentProfileDialog(BuildContext context) async {
    final ctrl = context.read<AppController>();
    final prof = ctrl.userProfile;
    if (prof == null) return;
    final isVi = ctrl.lang == 'vi';

    final nameCtrl = TextEditingController(text: prof.displayName);
    final accNoCtrl = TextEditingController(text: prof.paymentAccountNo);
    final accNameCtrl = TextEditingController(text: prof.paymentAccountName);
    var bankBin = prof.paymentBankBin;
    var saving = false;

    await showDialog<void>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDlg) => AlertDialog(
          title: Text(isVi ? 'Hồ sơ & Tài khoản nhận tiền' : 'Profile & Payout Bank'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                TextField(
                  controller: nameCtrl,
                  decoration: InputDecoration(
                    labelText: isVi ? 'Tên hiển thị' : 'Display Name',
                  ),
                ),
                const SizedBox(height: 12),
                DropdownButtonFormField<String>(
                  initialValue: bankBin.isEmpty ? null : bankBin,
                  isExpanded: true,
                  decoration: InputDecoration(
                    labelText: isVi ? 'Ngân hàng nhận tiền' : 'Bank',
                  ),
                  items: [
                    DropdownMenuItem(
                      value: '',
                      child: Text(isVi ? '-- Chưa chọn --' : '-- None --'),
                    ),
                    ...kVietnamBanks.map(
                      (b) => DropdownMenuItem(
                        value: b.bin,
                        child: Text('${b.shortName} (${b.bin})',
                            overflow: TextOverflow.ellipsis),
                      ),
                    ),
                  ],
                  onChanged: (v) => setDlg(() => bankBin = v ?? ''),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: accNoCtrl,
                  decoration: InputDecoration(
                    labelText: isVi ? 'Số tài khoản' : 'Account Number',
                  ),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: accNameCtrl,
                  decoration: InputDecoration(
                    labelText: isVi ? 'Tên chủ tài khoản' : 'Account Holder',
                  ),
                ),
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: saving ? null : () => Navigator.pop(ctx),
              child: Text(isVi ? 'Hủy' : 'Cancel'),
            ),
            FilledButton(
              onPressed: saving
                  ? null
                  : () async {
                      setDlg(() => saving = true);
                      try {
                        await ctrl.saveUserProfilePayment(
                          displayName: nameCtrl.text,
                          bankBin: bankBin,
                          accountNo: accNoCtrl.text,
                          accountName: accNameCtrl.text,
                        );
                        if (ctx.mounted) Navigator.pop(ctx);
                      } finally {
                        if (ctx.mounted) setDlg(() => saving = false);
                      }
                    },
              child: Text(isVi ? 'Lưu' : 'Save'),
            ),
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final ctrl = context.watch<AppController>();
    final isVi = ctrl.lang == 'vi';
    final prof = ctrl.userProfile;
    final email = LedgerMath.maskEmail(
      ctrl.user?.email ?? prof?.email ?? '',
      privacyMask: ctrl.privacyMode,
    );

    return ListView(
      padding: const EdgeInsets.fromLTRB(16, 12, 16, 48),
      children: [
        // 1. Storage & Backup Card (Local-First + Optional Firebase Cloud)
        Container(
          padding: const EdgeInsets.all(16),
          decoration: BoxDecoration(
            color: Colors.white,
            borderRadius: BorderRadius.circular(22),
            border: Border.all(color: FundHubColors.border),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Container(
                    width: 40,
                    height: 40,
                    decoration: BoxDecoration(
                      color: (ctrl.localMode ? FundHubColors.emerald : FundHubColors.brand)
                          .withValues(alpha: 0.12),
                      borderRadius: BorderRadius.circular(13),
                    ),
                    child: Icon(
                      ctrl.localMode ? Icons.smartphone_rounded : Icons.cloud_done_rounded,
                      color: ctrl.localMode ? FundHubColors.emerald : FundHubColors.brand,
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          ctrl.localMode
                              ? (isVi ? 'Lưu nội bộ (Local-first)' : 'Local-first Storage')
                              : (isVi ? 'Đang đồng bộ Firebase Cloud' : 'Firebase Cloud Sync'),
                          style: const TextStyle(
                            fontSize: 15,
                            fontWeight: FontWeight.w800,
                          ),
                        ),
                        Text(
                          ctrl.localMode
                              ? (isVi
                                  ? 'Dữ liệu lưu ngay trên máy, chạy offline 0ms'
                                  : 'Stored on device, works 100% offline')
                              : email,
                          style: const TextStyle(
                            fontSize: 12,
                            color: FundHubColors.inkMuted,
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 14),
              Row(
                children: [
                  Expanded(
                    child: FilledButton.icon(
                      onPressed: () => _importBackupFile(context),
                      icon: const Icon(Icons.file_upload_outlined, size: 18),
                      label: Text(isVi ? 'Nhập Backup JSON' : 'Import JSON'),
                    ),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: OutlinedButton.icon(
                      onPressed: () => _exportBackupClipboard(context),
                      icon: const Icon(Icons.copy_all_rounded, size: 18),
                      label: Text(isVi ? 'Sao chép JSON' : 'Export JSON'),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 10),
              SizedBox(
                width: double.infinity,
                child: OutlinedButton.icon(
                  onPressed: ctrl.localMode
                      ? () async {
                          try {
                            await ctrl.signInWithGoogle();
                          } catch (e) {
                            if (context.mounted) {
                              ScaffoldMessenger.of(context).showSnackBar(
                                SnackBar(content: Text('$e')),
                              );
                            }
                          }
                        }
                      : ctrl.signOut,
                  icon: Icon(
                    ctrl.localMode ? Icons.cloud_upload_outlined : Icons.logout_rounded,
                    size: 18,
                  ),
                  label: Text(
                    ctrl.localMode
                        ? (isVi ? 'Kết nối Firebase Cloud (Google)' : 'Connect Firebase Cloud')
                        : (isVi ? 'Ngắt kết nối Cloud (Về Local)' : 'Disconnect Cloud'),
                  ),
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 14),

        // 2. Profile & Bank Card
        Container(
          padding: const EdgeInsets.all(16),
          decoration: BoxDecoration(
            color: Colors.white,
            borderRadius: BorderRadius.circular(22),
            border: Border.all(color: FundHubColors.border),
          ),
          child: Row(
            children: [
              CircleAvatar(
                radius: 24,
                backgroundColor: FundHubColors.brand,
                child: Text(
                  (prof?.displayName.isNotEmpty == true ? prof!.displayName : 'U')
                      .substring(0, 1)
                      .toUpperCase(),
                  style: const TextStyle(
                    color: Colors.white,
                    fontSize: 17,
                    fontWeight: FontWeight.w800,
                  ),
                ),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      prof?.displayName ?? 'FundHub Member',
                      style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w700),
                    ),
                    if (prof != null && prof.paymentAccountNo.isNotEmpty)
                      Text(
                        '${VietQr.findBankByBin(prof.paymentBankBin)?.shortName ?? prof.paymentBankBin} · ${ctrl.fmtAccountNo(prof.paymentAccountNo)}',
                        style: FundHubTheme.mono(
                          fontSize: 11.5,
                          color: FundHubColors.brand,
                        ),
                      )
                    else
                      Text(
                        isVi ? 'Chưa thiết lập TK nhận tiền' : 'No payout bank set',
                        style: const TextStyle(fontSize: 12, color: FundHubColors.inkMuted),
                      ),
                  ],
                ),
              ),
              IconButton(
                onPressed: () => _showPaymentProfileDialog(context),
                icon: const Icon(Icons.edit_outlined, color: FundHubColors.brand),
              ),
            ],
          ),
        ),
        const SizedBox(height: 14),

        // 3. Privacy & Preferences Card
        Container(
          decoration: BoxDecoration(
            color: Colors.white,
            borderRadius: BorderRadius.circular(22),
            border: Border.all(color: FundHubColors.border),
          ),
          child: Column(
            children: [
              SwitchListTile(
                value: ctrl.privacyMode,
                activeThumbColor: FundHubColors.brand,
                title: Text(
                  isVi ? 'Ẩn số tiền, STK & làm mờ QR' : 'Privacy Mode',
                  style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w600),
                ),
                onChanged: (_) => ctrl.togglePrivacyMode(),
              ),
              const Divider(height: 1),
              SwitchListTile(
                value: ctrl.privacyMaskNames,
                activeThumbColor: FundHubColors.brand,
                title: Text(
                  isVi ? 'Che tên thành viên' : 'Mask member names',
                  style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w600),
                ),
                onChanged: ctrl.setPrivacyMaskNames,
              ),
              const Divider(height: 1),
              SwitchListTile(
                value: ctrl.rememberLastWorkspace,
                activeThumbColor: FundHubColors.brand,
                title: Text(
                  isVi ? 'Mở lại quỹ xem lần cuối' : 'Reopen Last Viewed Fund',
                  style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w600),
                ),
                onChanged: ctrl.setRememberLastWorkspace,
              ),
              const Divider(height: 1),
              ListTile(
                title: Text(
                  isVi ? 'Ngôn ngữ hiển thị' : 'Display Language',
                  style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w600),
                ),
                trailing: OutlinedButton(
                  onPressed: ctrl.toggleLang,
                  style: OutlinedButton.styleFrom(minimumSize: const Size(64, 34)),
                  child: Text(ctrl.lang == 'vi' ? 'Tiếng Việt' : 'English'),
                ),
              ),
              if (ctrl.localMode) ...[
                const Divider(height: 1),
                ListTile(
                  leading: const Icon(Icons.restore_rounded, color: FundHubColors.inkMuted),
                  title: Text(
                    isVi ? 'Đặt lại dữ liệu mẫu ban đầu' : 'Reset starter sample data',
                    style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w600),
                  ),
                  onTap: () async {
                    await ctrl.resetLocalData();
                    if (context.mounted) {
                      ScaffoldMessenger.of(context).showSnackBar(
                        SnackBar(
                          content: Text(isVi ? 'Đã khôi phục dữ liệu mẫu!' : 'Sample data restored!'),
                        ),
                      );
                    }
                  },
                ),
              ],
            ],
          ),
        ),
      ],
    );
  }
}
