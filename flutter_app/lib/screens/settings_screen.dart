import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../core/ledger_math.dart';
import '../state/app_controller.dart';
import '../theme/fundhub_theme.dart';

class SettingsScreen extends StatelessWidget {
  const SettingsScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final ctrl = context.watch<AppController>();
    final isVi = ctrl.lang == 'vi';
    final email = LedgerMath.maskEmail(
      ctrl.user?.email ?? '',
      privacyMask: ctrl.privacyMode,
    );

    return ListView(
      padding: const EdgeInsets.fromLTRB(16, 12, 16, 100),
      children: [
        // User Profile Card
        Card(
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Row(
              children: [
                CircleAvatar(
                  radius: 26,
                  backgroundColor: FundHubColors.brand,
                  child: Text(
                    (ctrl.userProfile?.displayName ?? 'U')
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
                        ctrl.userProfile?.displayName ??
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
                    ],
                  ),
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
                activeColor: FundHubColors.brand,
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
                activeColor: FundHubColors.brand,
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
                activeColor: FundHubColors.brand,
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
                value: ctrl.hapticFeedback,
                activeColor: FundHubColors.brand,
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
            foregroundColor: FundHubColors.crimson,
            side: const BorderSide(color: Color(0xFFFECACA)),
          ),
          icon: const Icon(Icons.logout_rounded, size: 18),
          label: Text(isVi ? 'Đăng xuất tài khoản' : 'Sign out'),
        ),
      ],
    );
  }
}
