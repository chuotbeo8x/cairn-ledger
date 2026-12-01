import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../models/ledger_models.dart';
import '../state/app_controller.dart';
import '../theme/fundhub_theme.dart';
import '../widgets/vietqr_sheet.dart';

class CollectionsScreen extends StatelessWidget {
  const CollectionsScreen({super.key});

  Future<void> _showCreateBatchDialog(BuildContext context) async {
    final ctrl = context.read<AppController>();
    final ws = ctrl.activeWorkspace;
    final cycle = ctrl.activeCycle;
    final user = ctrl.user;
    final actor = ctrl.actorMember;
    if (ws == null || cycle == null || user == null || actor == null) return;
    final isVi = ctrl.lang == 'vi';
    final titleCtrl = TextEditingController(
      text: isVi ? 'Đóng quỹ ${cycle.code}' : 'Fund Call ${cycle.code}',
    );
    final amountCtrl = TextEditingController(text: '200000');
    var saving = false;

    await showDialog<void>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDlg) => AlertDialog(
          title: Text(isVi ? 'Tạo đợt thu quỹ mới' : 'Create Contribution Call'),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              TextField(
                controller: titleCtrl,
                decoration: InputDecoration(
                  labelText: isVi ? 'Tên đợt thu' : 'Title',
                ),
              ),
              const SizedBox(height: 12),
              TextField(
                controller: amountCtrl,
                keyboardType: TextInputType.number,
                decoration: InputDecoration(
                  labelText: isVi ? 'Số tiền mỗi thành viên (${ws.baseCurrency})' : 'Amount per member',
                ),
              ),
            ],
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
                      final amount = int.tryParse(amountCtrl.text.replaceAll(RegExp(r'[^0-9]'), '')) ?? 0;
                      if (amount <= 0 || titleCtrl.text.trim().isEmpty) return;
                      final activeMembers = ctrl.members.where((m) => m.status == 'ACTIVE').toList();
                      final fundId = ctrl.funds.isNotEmpty ? ctrl.funds.first.id : '';
                      if (activeMembers.isEmpty || fundId.isEmpty) return;
                      setDlg(() => saving = true);
                      try {
                        await ctrl.service.createContributionRequestsBatch(
                          workspace: ws,
                          cycle: cycle,
                          targetMembers: activeMembers,
                          fundId: fundId,
                          title: titleCtrl.text,
                          amountPerMember: amount,
                          dueDate: DateTime.now().add(const Duration(days: 7)).toIso8601String().substring(0, 10),
                          user: user,
                          actorMember: actor,
                        );
                        if (ctx.mounted) Navigator.pop(ctx);
                      } finally {
                        if (ctx.mounted) setDlg(() => saving = false);
                      }
                    },
              child: Text(isVi ? 'Phát hành' : 'Issue'),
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
    final cycleId = ctrl.activeCycleId;
    final reqs = ctrl.contributionRequests
        .where((r) => cycleId == null || r.cycleId == cycleId)
        .toList();

    final bankAcc = ctrl.accounts.where((a) => a.bankBin.isNotEmpty && a.accountNumber.isNotEmpty).toList();
    final defaultAccId = ctrl.accounts.isNotEmpty ? ctrl.accounts.first.id : '';

    String memberName(String memberId) {
      for (final m in ctrl.members) {
        if (m.id == memberId) return ctrl.fmtName(m.displayName);
      }
      return memberId;
    }

    return Scaffold(
      appBar: AppBar(
        title: Text(isVi ? 'Thu quỹ & Công nợ đợt thu' : 'Collections'),
        actions: [
          if (ctrl.isAdmin)
            IconButton(
              onPressed: () => _showCreateBatchDialog(context),
              tooltip: isVi ? 'Tạo đợt thu' : 'New Call',
              icon: const Icon(Icons.add_circle_outline_rounded),
            ),
        ],
      ),
      body: reqs.isEmpty
          ? Center(
              child: Padding(
                padding: const EdgeInsets.all(24),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    const Icon(Icons.request_quote_outlined,
                        size: 48, color: FundHubColors.inkMuted),
                    const SizedBox(height: 10),
                    Text(
                      isVi ? 'Chưa có yêu cầu thu quỹ trong kỳ này.' : 'No contribution requests in this cycle.',
                      style: const TextStyle(color: FundHubColors.inkMuted),
                    ),
                    if (ctrl.isAdmin) ...[
                      const SizedBox(height: 14),
                      FilledButton.icon(
                        onPressed: () => _showCreateBatchDialog(context),
                        icon: const Icon(Icons.add_rounded, size: 18),
                        label: Text(isVi ? 'Tạo đợt thu quỹ' : 'Create Collection Batch'),
                      ),
                    ],
                  ],
                ),
              ),
            )
          : ListView.separated(
              padding: const EdgeInsets.fromLTRB(16, 16, 16, 32),
              itemCount: reqs.length,
              separatorBuilder: (_, __) => const SizedBox(height: 10),
              itemBuilder: (ctx, i) {
                final ContributionRequest r = reqs[i];
                final isPaid = r.status == 'PAID';
                final statusColor = isPaid ? FundHubColors.emerald : FundHubColors.amber;

                return Container(
                  padding: const EdgeInsets.all(14),
                  decoration: BoxDecoration(
                    color: Colors.white,
                    borderRadius: BorderRadius.circular(18),
                    border: Border.all(color: FundHubColors.border),
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  memberName(r.memberId),
                                  style: const TextStyle(
                                    fontSize: 15,
                                    fontWeight: FontWeight.w700,
                                  ),
                                ),
                                Text(
                                  '${r.title} · ${r.referenceCode}',
                                  style: const TextStyle(
                                    fontSize: 12,
                                    color: FundHubColors.inkMuted,
                                  ),
                                ),
                              ],
                            ),
                          ),
                          Column(
                            crossAxisAlignment: CrossAxisAlignment.end,
                            children: [
                              Text(
                                ctrl.fmtMoney(isPaid ? r.expectedAmount : r.remainingAmount),
                                style: FundHubTheme.mono(
                                  fontSize: 14,
                                  fontWeight: FontWeight.w700,
                                  color: statusColor,
                                ),
                              ),
                              Text(
                                isPaid ? (isVi ? 'Đã đóng' : 'PAID') : (isVi ? 'Chưa đóng' : r.status),
                                style: TextStyle(
                                  fontSize: 11,
                                  fontWeight: FontWeight.w600,
                                  color: statusColor,
                                ),
                              ),
                            ],
                          ),
                        ],
                      ),
                      if (!isPaid) ...[
                        const SizedBox(height: 10),
                        Row(
                          mainAxisAlignment: MainAxisAlignment.end,
                          children: [
                            if (bankAcc.isNotEmpty)
                              OutlinedButton.icon(
                                onPressed: () => showVietQrSheet(
                                  context: context,
                                  bankBin: bankAcc.first.bankBin,
                                  bankName: bankAcc.first.bankName,
                                  accountNumber: bankAcc.first.accountNumber,
                                  accountHolder: bankAcc.first.accountHolder,
                                  amount: r.remainingAmount,
                                  purpose: r.referenceCode,
                                ),
                                icon: const Icon(Icons.qr_code_2_rounded, size: 16),
                                label: const Text('VietQR'),
                              ),
                            if (ctrl.isAdmin && defaultAccId.isNotEmpty) ...[
                              const SizedBox(width: 8),
                              FilledButton.tonalIcon(
                                onPressed: () async {
                                  final ws = ctrl.activeWorkspace;
                                  final cyc = ctrl.activeCycle;
                                  final user = ctrl.user;
                                  final actor = ctrl.actorMember;
                                  if (ws == null || cyc == null || user == null || actor == null) return;
                                  await ctrl.service.markContributionPaid(
                                    workspace: ws,
                                    cycle: cyc,
                                    req: r,
                                    paymentAccountId: defaultAccId,
                                    user: user,
                                    actorMember: actor,
                                  );
                                },
                                icon: const Icon(Icons.check_circle_outline_rounded, size: 16),
                                label: Text(isVi ? 'Xác nhận đã đóng' : 'Mark Paid'),
                              ),
                            ],
                          ],
                        ),
                      ],
                    ],
                  ),
                );
              },
            ),
    );
  }
}
