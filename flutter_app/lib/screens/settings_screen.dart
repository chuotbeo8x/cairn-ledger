import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../core/ledger_math.dart';
import '../core/vietqr.dart';
import '../state/app_controller.dart';
import '../theme/fundhub_theme.dart';

class SettingsScreen extends StatelessWidget {
  const SettingsScreen({super.key});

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
          title: Text(isVi ? 'Hồ sơ & Tài khoản nhận hoàn tiền' : 'Profile & Payout Bank'),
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
                        if (ctx.mounted) {
                          Navigator.pop(ctx);
                          ScaffoldMessenger.of(context).showSnackBar(
                            SnackBar(
                              content: Text(
                                isVi ? 'Đã lưu thông tin hồ sơ!' : 'Profile saved!',
                              ),
                            ),
                          );
                        }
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
    final email = LedgerMath.maskEmail(
      ctrl.user?.email ?? '',
      privacyMask: ctrl.privacyMode,
    );
    final prof = ctrl.userProfile;

    return ListView(
      padding: const EdgeInsets.fromLTRB(16, 12, 16, 100),
      children: [
        // User Profile & Payout Bank Card
        Card(
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              children: [
                Row(
                  children: [
                    CircleAvatar(
                      radius: 26,
                      backgroundColor: FundHubColors.brand,
                      child: Text(
                        (prof?.displayName.isNotEmpty == true
                                ? prof!.displayName
                                : 'U')
                            .substring(0, 1)
                            .toUpperCase(),
                        style: const TextStyle(
                          color: Colors.white,
                          fontSize: 18,
                          fontWeight: FontWeight.w800,
                        ),
                      ),
                    ),
                    const SizedBox(width: 14),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            prof?.displayName ??
                                ctrl.user?.displayName ??
                                'FundHub Member',
                            style: const TextStyle(
                              fontSize: 15,
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                          const SizedBox(height: 2),
                          Text(
                            email,
                            style: const TextStyle(
                              fontSize: 12,
                              color: FundHubColors.inkMuted,
                            ),
                          ),
                          if (prof != null && prof.paymentAccountNo.isNotEmpty) ...[
                            const SizedBox(height: 4),
                            Text(
                              '${VietQr.findBankByBin(prof.paymentBankBin)?.shortName ?? prof.paymentBankBin} · ${ctrl.fmtAccountNo(prof.paymentAccountNo)}',
                              style: FundHubTheme.mono(
                                fontSize: 11,
                                color: FundHubColors.brand,
                              ),
                            ),
                          ],
                        ],
                      ),
                    ),
                    IconButton(
                      onPressed: () => _showPaymentProfileDialog(context),
                      tooltip: isVi ? 'Sửa hồ sơ & TK nhận tiền' : 'Edit Profile',
                      icon: const Icon(Icons.edit_outlined, color: FundHubColors.brand),
                    ),
                  ],
                ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 14),

        // Privacy Mode Controls
        Card(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 16, 16, 4),
                child: Text(
                  isVi
                      ? 'Chế độ riêng tư (Privacy Mode)'
                      : 'Privacy Mode',
                  style: Theme.of(context).textTheme.titleMedium,
                ),
              ),
              SwitchListTile(
                value: ctrl.privacyMode,
                activeThumbColor: FundHubColors.brand,
                title: Text(
                  isVi ? 'Ẩn số tiền, STK & làm mờ QR' : 'Mask amounts, STK & QR',
                  style: const TextStyle(
                    fontSize: 14,
                    fontWeight: FontWeight.w600,
                  ),
                ),
                subtitle: Text(
                  isVi
                      ? 'Bảo vệ dữ liệu khi mở ứng dụng nơi đông người'
                      : 'Hide sensitive figures in public places',
                  style: const TextStyle(fontSize: 12),
                ),
                onChanged: (_) => ctrl.togglePrivacyMode(),
              ),
              const Divider(height: 1),
              SwitchListTile(
                value: ctrl.privacyMaskNames,
                activeThumbColor: FundHubColors.brand,
                title: Text(
                  isVi ? 'Che tên thành viên' : 'Mask member names',
                  style: const TextStyle(
                    fontSize: 14,
                    fontWeight: FontWeight.w600,
                  ),
                ),
                onChanged: ctrl.setPrivacyMaskNames,
              ),
              const Divider(height: 1),
              SwitchListTile(
                value: ctrl.privacyAutoHideOnBackground,
                activeThumbColor: FundHubColors.brand,
                title: Text(
                  isVi
                      ? 'Tự ẩn số khi thoát nền ứng dụng'
                      : 'Auto-hide when app goes to background',
                  style: const TextStyle(
                    fontSize: 14,
                    fontWeight: FontWeight.w600,
                  ),
                ),
                onChanged: ctrl.setPrivacyAutoHide,
              ),
            ],
          ),
        ),
        const SizedBox(height: 14),

        // App Preferences
        Card(
          child: Column(
            children: [
              ListTile(
                leading: const Icon(Icons.language_rounded,
                    color: FundHubColors.brand),
                title: Text(
                  isVi ? 'Ngôn ngữ hiển thị' : 'Display Language',
                  style: const TextStyle(
                    fontSize: 14,
                    fontWeight: FontWeight.w600,
                  ),
                ),
                trailing: OutlinedButton(
                  onPressed: ctrl.toggleLang,
                  style: OutlinedButton.styleFrom(
                    minimumSize: const Size(64, 36),
                  ),
                  child: Text(
                    ctrl.lang == 'vi' ? 'Tiếng Việt' : 'English',
                    style: const TextStyle(fontSize: 12),
                  ),
                ),
              ),
              const Divider(height: 1),
              SwitchListTile(
                value: ctrl.rememberLastWorkspace,
                activeThumbColor: FundHubColors.brand,
                secondary: const Icon(Icons.history_rounded,
                    color: FundHubColors.brand),
                title: Text(
                  isVi ? 'Mở lại quỹ xem lần cuối' : 'Reopen Last Viewed Fund',
                  style: const TextStyle(
                    fontSize: 14,
                    fontWeight: FontWeight.w600,
                  ),
                ),
                subtitle: Text(
                  isVi
                      ? 'Lần sau mở app sẽ vào thẳng quỹ đang xem lần trước'
                      : 'Jump straight back into the last viewed fund',
                  style: const TextStyle(fontSize: 12),
                ),
                onChanged: ctrl.setRememberLastWorkspace,
              ),
              const Divider(height: 1),
              SwitchListTile(
                value: ctrl.hapticFeedback,
                activeThumbColor: FundHubColors.brand,
                secondary: const Icon(Icons.vibration_rounded,
                    color: FundHubColors.brand),
                title: Text(
                  isVi ? 'Phản hồi rung xúc giác' : 'Haptic feedback',
                  style: const TextStyle(
                    fontSize: 14,
                    fontWeight: FontWeight.w600,
                  ),
                ),
                onChanged: ctrl.setHapticFeedback,
              ),
            ],
          ),
        ),
        const SizedBox(height: 18),
        OutlinedButton.icon(
          onPressed: ctrl.signOut,
          style: OutlinedButton.styleFrom(
            foregroundColor: ctrl.demoMode ? FundHubColors.brand : FundHubColors.crimson,
            side: BorderSide(
              color: ctrl.demoMode ? FundHubColors.brand : const Color(0xFFFECACA),
            ),
          ),
          icon: Icon(
            ctrl.demoMode ? Icons.login_rounded : Icons.logout_rounded,
            size: 18,
          ),
          label: Text(
            ctrl.demoMode
                ? (isVi ? 'Đăng nhập Google (Thoát chế độ Demo)' : 'Sign in with Google (Exit Demo)')
                : (isVi ? 'Đăng xuất tài khoản' : 'Sign out'),
          ),
        ),
      ],
    );
  }
}
