import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../models/ledger_models.dart';
import '../state/app_controller.dart';
import '../theme/fundhub_theme.dart';

class WorkspaceDirectoryScreen extends StatelessWidget {
  final VoidCallback onCreateWorkspace;

  const WorkspaceDirectoryScreen({
    super.key,
    required this.onCreateWorkspace,
  });

  Future<void> _showJoinByTokenDialog(BuildContext context) async {
    final ctrl = context.read<AppController>();
    final isVi = ctrl.lang == 'vi';
    final tokenCtrl = TextEditingController();
    var joining = false;
    String? errMsg;

    await showDialog<void>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDlg) => AlertDialog(
          title: Text(isVi ? 'Tham gia quỹ bằng mã mời' : 'Join Fund by Invite Code'),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                isVi
                    ? 'Dán mã mời (join_token) hoặc đường link mời từ chủ quỹ.'
                    : 'Paste the invite token or invite link shared by the fund owner.',
                style: const TextStyle(fontSize: 13, color: FundHubColors.inkMuted),
              ),
              const SizedBox(height: 12),
              TextField(
                controller: tokenCtrl,
                decoration: InputDecoration(
                  labelText: isVi ? 'Mã mời / Link mời' : 'Invite Token / Link',
                  hintText: 'e.g. aBcDeFgH12345678',
                ),
              ),
              if (errMsg != null) ...[
                const SizedBox(height: 8),
                Text(
                  errMsg!,
                  style: const TextStyle(fontSize: 12, color: FundHubColors.crimson),
                ),
              ],
            ],
          ),
          actions: [
            TextButton(
              onPressed: joining ? null : () => Navigator.pop(ctx),
              child: Text(isVi ? 'Hủy' : 'Cancel'),
            ),
            FilledButton(
              onPressed: joining
                  ? null
                  : () async {
                      final user = ctrl.user;
                      if (user == null) return;
                      var raw = tokenCtrl.text.trim();
                      // Extract token if full URL was pasted (e.g. .../join/<token>)
                      final match = RegExp(r'join/([a-zA-Z0-9_\-]+)').firstMatch(raw);
                      if (match != null) raw = match.group(1)!;
                      if (raw.length < 12) {
                        setDlg(() => errMsg = isVi
                            ? 'Mã mời phải dài ít nhất 12 ký tự.'
                            : 'Token must be at least 12 characters.');
                        return;
                      }
                      setDlg(() {
                        joining = true;
                        errMsg = null;
                      });
                      try {
                        final wsId = await ctrl.service.quickJoinWorkspaceByToken(
                          joinToken: raw,
                          user: user,
                          userProfile: ctrl.userProfile,
                        );
                        ctrl.selectWorkspace(wsId);
                        if (ctx.mounted) Navigator.pop(ctx);
                      } catch (e) {
                        setDlg(() {
                          joining = false;
                          errMsg = e.toString().replaceFirst('Exception: ', '');
                        });
                      }
                    },
              child: joining
                  ? const SizedBox(
                      width: 18,
                      height: 18,
                      child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                    )
                  : Text(isVi ? 'Tham gia' : 'Join'),
            ),
          ],
        ),
      ),
    );
  }

  String _modeLabel(String mode, bool isVi) {
    switch (mode) {
      case 'PERSONAL':
        return isVi ? 'Cá nhân' : 'Personal';
      case 'ORGANIZATION':
        return isVi ? 'Tổ chức' : 'Organization';
      default:
        return isVi ? 'Quỹ Nhóm' : 'Group Fund';
    }
  }

  IconData _modeIcon(String mode) {
    switch (mode) {
      case 'PERSONAL':
        return Icons.person_outline_rounded;
      case 'ORGANIZATION':
        return Icons.apartment_rounded;
      default:
        return Icons.groups_rounded;
    }
  }

  @override
  Widget build(BuildContext context) {
    final ctrl = context.watch<AppController>();
    final isVi = ctrl.lang == 'vi';
    final list = ctrl.workspaces;

    return ListView(
      padding: const EdgeInsets.fromLTRB(16, 16, 16, 96),
      children: [
        // Hero banner
        Container(
          padding: const EdgeInsets.all(20),
          decoration: BoxDecoration(
            gradient: const LinearGradient(
              colors: [Color(0xFF0058B8), Color(0xFF007CE8), Color(0xFF0094F2)],
              begin: Alignment.topLeft,
              end: Alignment.bottomRight,
            ),
            borderRadius: BorderRadius.circular(24),
            boxShadow: const [
              BoxShadow(
                color: Color(0x33007CE8),
                blurRadius: 20,
                offset: Offset(0, 8),
              ),
            ],
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                isVi ? 'Tất cả các quỹ' : 'All Workspaces',
                style: const TextStyle(
                  fontSize: 20,
                  fontWeight: FontWeight.w800,
                  color: Colors.white,
                ),
              ),
              const SizedBox(height: 6),
              Text(
                isVi
                    ? 'Chọn một quỹ để xem sổ sách, hoặc tạo quỹ mới / tham gia bằng mã mời.'
                    : 'Pick a fund to open its ledger, create a new one, or join via invite token.',
                style: TextStyle(
                  fontSize: 13,
                  color: Colors.white.withValues(alpha: 0.9),
                ),
              ),
              const SizedBox(height: 16),
              Row(
                children: [
                  Expanded(
                    child: FilledButton.icon(
                      onPressed: onCreateWorkspace,
                      style: FilledButton.styleFrom(
                        backgroundColor: Colors.white,
                        foregroundColor: FundHubColors.brand,
                      ),
                      icon: const Icon(Icons.add_rounded, size: 18),
                      label: Text(isVi ? 'Tạo quỹ mới' : 'New Fund'),
                    ),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: OutlinedButton.icon(
                      onPressed: () => _showJoinByTokenDialog(context),
                      style: OutlinedButton.styleFrom(
                        foregroundColor: Colors.white,
                        side: BorderSide(color: Colors.white.withValues(alpha: 0.65)),
                      ),
                      icon: const Icon(Icons.qr_code_2_rounded, size: 18),
                      label: Text(isVi ? 'Nhập mã mời' : 'Join Code'),
                    ),
                  ),
                ],
              ),
            ],
          ),
        ),
        const SizedBox(height: 18),
        if (list.isEmpty)
          Container(
            padding: const EdgeInsets.all(28),
            decoration: BoxDecoration(
              color: Colors.white,
              borderRadius: BorderRadius.circular(20),
              border: Border.all(color: FundHubColors.border),
            ),
            child: Column(
              children: [
                const Icon(Icons.account_balance_wallet_outlined,
                    size: 44, color: FundHubColors.inkMuted),
                const SizedBox(height: 12),
                Text(
                  isVi ? 'Chưa có quỹ nào' : 'No workspaces yet',
                  style: const TextStyle(
                    fontSize: 16,
                    fontWeight: FontWeight.w700,
                  ),
                ),
                const SizedBox(height: 4),
                Text(
                  isVi
                      ? 'Tạo quỹ đầu tiên hoặc nhập mã mời từ bạn bè.'
                      : 'Create your first fund or join with an invite token.',
                  textAlign: TextAlign.center,
                  style: const TextStyle(fontSize: 13, color: FundHubColors.inkMuted),
                ),
              ],
            ),
          )
        else
          ...list.map((Workspace w) {
            final uid = ctrl.user?.uid ?? '';
            final role = w.roleForUid(uid);
            return Padding(
              padding: const EdgeInsets.only(bottom: 12),
              child: Material(
                color: Colors.white,
                borderRadius: BorderRadius.circular(20),
                child: InkWell(
                  onTap: () => ctrl.selectWorkspace(w.id),
                  borderRadius: BorderRadius.circular(20),
                  child: Container(
                    padding: const EdgeInsets.all(16),
                    decoration: BoxDecoration(
                      borderRadius: BorderRadius.circular(20),
                      border: Border.all(color: FundHubColors.border),
                    ),
                    child: Row(
                      children: [
                        Container(
                          width: 46,
                          height: 46,
                          decoration: BoxDecoration(
                            color: FundHubColors.subtle,
                            borderRadius: BorderRadius.circular(14),
                          ),
                          child: Icon(_modeIcon(w.mode),
                              color: FundHubColors.brand, size: 22),
                        ),
                        const SizedBox(width: 14),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                w.name,
                                style: const TextStyle(
                                  fontSize: 16,
                                  fontWeight: FontWeight.w700,
                                  color: FundHubColors.inkPrimary,
                                ),
                              ),
                              const SizedBox(height: 4),
                              Wrap(
                                spacing: 8,
                                runSpacing: 4,
                                children: [
                                  _Pill(
                                    label: '${_modeLabel(w.mode, isVi)} · ${w.baseCurrency}',
                                    color: FundHubColors.brand,
                                  ),
                                  _Pill(
                                    label: role,
                                    color: role == 'OWNER' || role == 'ADMIN'
                                        ? FundHubColors.emerald
                                        : FundHubColors.inkMuted,
                                  ),
                                  _Pill(
                                    label: '${w.memberUids.length} ${isVi ? 'TV' : 'members'}',
                                    color: FundHubColors.inkSecondary,
                                  ),
                                ],
                              ),
                            ],
                          ),
                        ),
                        const Icon(Icons.chevron_right_rounded,
                            color: FundHubColors.inkMuted),
                      ],
                    ),
                  ),
                ),
              ),
            );
          }),
      ],
    );
  }
}

class _Pill extends StatelessWidget {
  final String label;
  final Color color;

  const _Pill({required this.label, required this.color});

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.1),
        borderRadius: BorderRadius.circular(8),
      ),
      child: Text(
        label,
        style: TextStyle(
          fontSize: 11,
          fontWeight: FontWeight.w600,
          color: color,
        ),
      ),
    );
  }
}
