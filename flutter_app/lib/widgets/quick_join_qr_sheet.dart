import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:provider/provider.dart';
import 'package:qr_flutter/qr_flutter.dart';

import '../state/app_controller.dart';
import '../theme/fundhub_theme.dart';

Future<void> showQuickJoinQrSheet(BuildContext context) async {
  await showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    backgroundColor: Colors.white,
    shape: const RoundedRectangleBorder(
      borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
    ),
    builder: (_) => const _QuickJoinQrSheet(),
  );
}

class _QuickJoinQrSheet extends StatefulWidget {
  const _QuickJoinQrSheet();

  @override
  State<_QuickJoinQrSheet> createState() => _QuickJoinQrSheetState();
}

class _QuickJoinQrSheetState extends State<_QuickJoinQrSheet> {
  bool _loading = false;
  String? _token;

  @override
  void initState() {
    super.initState();
    final ws = context.read<AppController>().activeWorkspace;
    _token = ws?.joinToken.isNotEmpty == true ? ws!.joinToken : null;
  }

  Future<void> _generateToken() async {
    final ctrl = context.read<AppController>();
    final ws = ctrl.activeWorkspace;
    final actor = ctrl.actorMember;
    if (ws == null || actor == null) return;
    setState(() => _loading = true);
    try {
      final inv = await ctrl.service.createOrRotateWorkspaceInvite(
        workspace: ws,
        actorMember: actor,
        memberCount: ctrl.members.length,
      );
      if (mounted) setState(() => _token = inv.joinToken);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final ctrl = context.watch<AppController>();
    final isVi = ctrl.lang == 'vi';
    final ws = ctrl.activeWorkspace;
    final token = _token ?? (ws?.joinToken.isNotEmpty == true ? ws!.joinToken : null);
    final shareUrl = token != null ? 'https://cairn-ledger.vercel.app/join/$token' : null;

    return Padding(
      padding: EdgeInsets.fromLTRB(
        20,
        16,
        20,
        MediaQuery.of(context).padding.bottom + 24,
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Container(
            width: 40,
            height: 4,
            decoration: BoxDecoration(
              color: FundHubColors.border,
              borderRadius: BorderRadius.circular(2),
            ),
          ),
          const SizedBox(height: 16),
          Text(
            isVi ? 'QR mời tham gia quỹ' : 'Quick Join Invite QR',
            style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800),
          ),
          const SizedBox(height: 4),
          Text(
            ws?.name ?? '',
            style: const TextStyle(fontSize: 13, color: FundHubColors.inkMuted),
          ),
          const SizedBox(height: 18),
          if (token != null && shareUrl != null) ...[
            Container(
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(
                color: Colors.white,
                borderRadius: BorderRadius.circular(20),
                border: Border.all(color: FundHubColors.border),
              ),
              child: QrImageView(
                data: shareUrl,
                size: 210,
                backgroundColor: Colors.white,
              ),
            ),
            const SizedBox(height: 12),
            SelectableText(
              token,
              style: FundHubTheme.mono(
                fontSize: 14,
                fontWeight: FontWeight.w700,
                color: FundHubColors.brand,
              ),
            ),
            const SizedBox(height: 14),
            Row(
              children: [
                Expanded(
                  child: FilledButton.icon(
                    onPressed: () {
                      Clipboard.setData(ClipboardData(text: shareUrl));
                      ScaffoldMessenger.of(context).showSnackBar(
                        SnackBar(
                          content: Text(isVi ? 'Đã sao chép link mời!' : 'Invite link copied!'),
                        ),
                      );
                    },
                    icon: const Icon(Icons.copy_rounded, size: 18),
                    label: Text(isVi ? 'Sao chép link' : 'Copy Link'),
                  ),
                ),
                if (ctrl.isAdmin) ...[
                  const SizedBox(width: 10),
                  OutlinedButton.icon(
                    onPressed: _loading ? null : _generateToken,
                    icon: const Icon(Icons.refresh_rounded, size: 18),
                    label: Text(isVi ? 'Đổi mã' : 'Rotate'),
                  ),
                ],
              ],
            ),
          ] else ...[
            Text(
              isVi
                  ? 'Quỹ này chưa có mã mời nhanh. Bấm nút bên dưới để tạo mã QR mời thành viên.'
                  : 'No invite token yet. Generate one to let members join quickly.',
              textAlign: TextAlign.center,
              style: const TextStyle(fontSize: 13, color: FundHubColors.inkMuted),
            ),
            const SizedBox(height: 16),
            if (ctrl.isAdmin)
              FilledButton.icon(
                onPressed: _loading ? null : _generateToken,
                icon: const Icon(Icons.qr_code_2_rounded),
                label: Text(isVi ? 'Tạo mã mời QR' : 'Generate Invite QR'),
              ),
          ],
        ],
      ),
    );
  }
}
