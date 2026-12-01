import 'package:flutter/material.dart';
import 'package:flutter_svg/flutter_svg.dart';
import 'package:provider/provider.dart';

import '../state/app_controller.dart';
import '../theme/fundhub_theme.dart';

class SignInScreen extends StatelessWidget {
  const SignInScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final ctrl = context.watch<AppController>();
    final isVi = ctrl.lang == 'vi';

    return Scaffold(
      backgroundColor: FundHubColors.canvas,
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(24),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 440),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Row(
                    children: [
                      SvgPicture.asset(
                        'assets/images/logo_fundhub.svg',
                        width: 44,
                        height: 44,
                      ),
                      const SizedBox(width: 12),
                      Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            'FundHub',
                            style: Theme.of(context)
                                .textTheme
                                .titleLarge
                                ?.copyWith(fontWeight: FontWeight.w800),
                          ),
                          const Text(
                            'Your Funds, One Place',
                            style: TextStyle(
                              fontSize: 12,
                              color: FundHubColors.inkMuted,
                              fontWeight: FontWeight.w500,
                            ),
                          ),
                        ],
                      ),
                      const Spacer(),
                      OutlinedButton(
                        onPressed: ctrl.toggleLang,
                        style: OutlinedButton.styleFrom(
                          minimumSize: const Size(52, 38),
                          padding: const EdgeInsets.symmetric(horizontal: 12),
                        ),
                        child: Text(
                          ctrl.lang.toUpperCase(),
                          style: FundHubTheme.mono(fontSize: 12),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 28),
                  Text(
                    isVi
                        ? 'Quản lý quỹ rõ ràng cho Cá nhân, Nhóm và Tổ chức'
                        : 'Clear fund management for Personal, Group & Organization',
                    style: Theme.of(context)
                        .textTheme
                        .headlineSmall
                        ?.copyWith(height: 1.25),
                  ),
                  const SizedBox(height: 10),
                  Text(
                    isVi
                        ? 'Ghi thu chi một chạm, chia tiền số nguyên không lệch đồng lẻ, VietQR ngoại tuyến và đồng bộ tức thời với bản Web.'
                        : 'One-tap ledger entries, exact integer splits, offline VietQR, and real-time sync with FundHub Web.',
                    style: const TextStyle(
                      fontSize: 14,
                      height: 1.5,
                      color: FundHubColors.inkSecondary,
                    ),
                  ),
                  const SizedBox(height: 24),
                  Card(
                    child: Padding(
                      padding: const EdgeInsets.all(20),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          _tierRow(
                            Icons.person_outline_rounded,
                            FundHubColors.brand,
                            isVi ? 'Cá nhân' : 'Personal',
                            isVi
                                ? 'Quỹ sinh hoạt & kiểm soát ngân sách hàng tháng.'
                                : 'Personal budgets & monthly cashflow.',
                          ),
                          const Divider(height: 22),
                          _tierRow(
                            Icons.groups_2_outlined,
                            FundHubColors.brandGreen,
                            isVi ? 'Quỹ Nhóm' : 'Group Fund',
                            isVi
                                ? 'Chia tiền theo trọng số, VietQR & quyết toán P2P tối giản.'
                                : 'Weighted splits, VietQR & minimal P2P settlement.',
                          ),
                          const Divider(height: 22),
                          _tierRow(
                            Icons.apartment_rounded,
                            FundHubColors.brandCyan,
                            isVi ? 'Tổ chức' : 'Organization',
                            isVi
                                ? 'Sổ cái bất biến, duyệt chi, tạm ứng & kiểm toán minh bạch.'
                                : 'Immutable ledger, approvals, advances & audit trail.',
                          ),
                          const SizedBox(height: 24),
                          FilledButton.icon(
                            onPressed: ctrl.signingIn
                                ? null
                                : () async {
                                    try {
                                      await ctrl.signInWithGoogle();
                                    } catch (e) {
                                      if (context.mounted) {
                                        ScaffoldMessenger.of(context)
                                            .showSnackBar(
                                          SnackBar(content: Text('$e')),
                                        );
                                      }
                                    }
                                  },
                            icon: ctrl.signingIn
                                ? const SizedBox(
                                    width: 18,
                                    height: 18,
                                    child: CircularProgressIndicator(
                                      strokeWidth: 2,
                                      color: Colors.white,
                                    ),
                                  )
                                : const Icon(Icons.login_rounded, size: 18),
                            label: Text(
                              ctrl.signingIn
                                  ? (isVi ? 'Đang xác thực...' : 'Signing in...')
                                  : (isVi
                                      ? 'Đăng nhập bằng Google'
                                      : 'Sign in with Google'),
                            ),
                          ),
                          const SizedBox(height: 10),
                          OutlinedButton.icon(
                            onPressed: ctrl.enterDemoMode,
                            icon: const Icon(Icons.visibility_outlined, size: 18),
                            label: Text(
                              isVi
                                  ? 'Xem thử giao diện (Không cần đăng nhập)'
                                  : 'Preview UI (Demo Mode)',
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _tierRow(IconData icon, Color color, String title, String subtitle) {
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Container(
          width: 38,
          height: 38,
          decoration: BoxDecoration(
            color: color.withValues(alpha: 0.12),
            borderRadius: BorderRadius.circular(12),
          ),
          child: Icon(icon, color: color, size: 20),
        ),
        const SizedBox(width: 12),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                title,
                style: const TextStyle(
                  fontSize: 14,
                  fontWeight: FontWeight.w700,
                  color: FundHubColors.inkPrimary,
                ),
              ),
              const SizedBox(height: 2),
              Text(
                subtitle,
                style: const TextStyle(
                  fontSize: 12,
                  color: FundHubColors.inkSecondary,
                ),
              ),
            ],
          ),
        ),
      ],
    );
  }
}
