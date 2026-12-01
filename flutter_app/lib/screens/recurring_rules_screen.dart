import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../models/ledger_models.dart';
import '../state/app_controller.dart';
import '../theme/fundhub_theme.dart';

class RecurringRulesScreen extends StatelessWidget {
  const RecurringRulesScreen({super.key});

  Future<void> _showCreateRuleDialog(BuildContext context) async {
    final ctrl = context.read<AppController>();
    final ws = ctrl.activeWorkspace;
    final user = ctrl.user;
    final actor = ctrl.actorMember;
    if (ws == null || user == null || actor == null) return;
    final isVi = ctrl.lang == 'vi';
    final titleCtrl = TextEditingController();
    final amountCtrl = TextEditingController();
    var txType = 'EXPENSE';
    var cadence = 'MONTHLY';
    var saving = false;

    await showDialog<void>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDlg) => AlertDialog(
          title: Text(isVi ? 'Thêm quy tắc định kỳ' : 'New Recurring Rule'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                TextField(
                  controller: titleCtrl,
                  decoration: InputDecoration(
                    labelText: isVi ? 'Tên khoản thu/chi' : 'Rule Title',
                  ),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: amountCtrl,
                  keyboardType: TextInputType.number,
                  decoration: InputDecoration(
                    labelText: isVi ? 'Số tiền (${ws.baseCurrency})' : 'Amount',
                  ),
                ),
                const SizedBox(height: 12),
                DropdownButtonFormField<String>(
                  initialValue: txType,
                  decoration: InputDecoration(labelText: isVi ? 'Loại' : 'Type'),
                  items: [
                    DropdownMenuItem(value: 'EXPENSE', child: Text(isVi ? 'Chi cố định' : 'Fixed Expense')),
                    DropdownMenuItem(value: 'CONTRIBUTION', child: Text(isVi ? 'Thu quỹ định kỳ' : 'Contribution')),
                  ],
                  onChanged: (v) => setDlg(() => txType = v ?? 'EXPENSE'),
                ),
                const SizedBox(height: 12),
                DropdownButtonFormField<String>(
                  initialValue: cadence,
                  decoration: InputDecoration(labelText: isVi ? 'Chu kỳ' : 'Cadence'),
                  items: [
                    DropdownMenuItem(value: 'WEEKLY', child: Text(isVi ? 'Hàng tuần' : 'Weekly')),
                    DropdownMenuItem(value: 'MONTHLY', child: Text(isVi ? 'Hàng tháng' : 'Monthly')),
                    DropdownMenuItem(value: 'QUARTERLY', child: Text(isVi ? 'Hàng quý' : 'Quarterly')),
                    DropdownMenuItem(value: 'PER_CYCLE', child: Text(isVi ? 'Mỗi kỳ' : 'Per Cycle')),
                  ],
                  onChanged: (v) => setDlg(() => cadence = v ?? 'MONTHLY'),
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
                      final amount = int.tryParse(amountCtrl.text.replaceAll(RegExp(r'[^0-9]'), '')) ?? 0;
                      if (amount <= 0 || titleCtrl.text.trim().isEmpty) return;
                      final fundId = ctrl.funds.isNotEmpty ? ctrl.funds.first.id : '';
                      final accId = ctrl.accounts.isNotEmpty ? ctrl.accounts.first.id : '';
                      if (fundId.isEmpty || accId.isEmpty) return;
                      setDlg(() => saving = true);
                      try {
                        await ctrl.service.createRecurringRule(
                          workspace: ws,
                          user: user,
                          actorMember: actor,
                          title: titleCtrl.text,
                          txType: txType,
                          amount: amount,
                          fundId: fundId,
                          paymentAccountId: accId,
                          payerMemberId: txType == 'EXPENSE' ? kSystemPoolId : actor.id,
                          cadence: cadence,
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
    final rules = ctrl.recurringRules;

    return Scaffold(
      appBar: AppBar(
        title: Text(isVi ? 'Quy tắc định kỳ' : 'Recurring Rules'),
        actions: [
          if (ctrl.isAdmin)
            IconButton(
              onPressed: () => _showCreateRuleDialog(context),
              icon: const Icon(Icons.add_circle_outline_rounded),
            ),
        ],
      ),
      body: rules.isEmpty
          ? Center(
              child: Padding(
                padding: const EdgeInsets.all(24),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    const Icon(Icons.repeat_rounded,
                        size: 48, color: FundHubColors.inkMuted),
                    const SizedBox(height: 10),
                    Text(
                      isVi ? 'Chưa có quy tắc định kỳ nào.' : 'No recurring rules yet.',
                      style: const TextStyle(color: FundHubColors.inkMuted),
                    ),
                    if (ctrl.isAdmin) ...[
                      const SizedBox(height: 14),
                      FilledButton.icon(
                        onPressed: () => _showCreateRuleDialog(context),
                        icon: const Icon(Icons.add_rounded, size: 18),
                        label: Text(isVi ? 'Thêm quy tắc' : 'Add Rule'),
                      ),
                    ],
                  ],
                ),
              ),
            )
          : ListView.separated(
              padding: const EdgeInsets.fromLTRB(16, 16, 16, 32),
              itemCount: rules.length,
              separatorBuilder: (_, __) => const SizedBox(height: 10),
              itemBuilder: (ctx, i) {
                final RecurringRule r = rules[i];
                final isExp = r.txType == 'EXPENSE';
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
                                  r.title,
                                  style: const TextStyle(
                                    fontSize: 15,
                                    fontWeight: FontWeight.w700,
                                  ),
                                ),
                                const SizedBox(height: 2),
                                Text(
                                  '${isExp ? (isVi ? 'Chi cố định' : 'Expense') : (isVi ? 'Thu quỹ' : 'Contribution')} · ${r.cadence}',
                                  style: const TextStyle(
                                    fontSize: 12,
                                    color: FundHubColors.inkMuted,
                                  ),
                                ),
                              ],
                            ),
                          ),
                          Text(
                            ctrl.fmtMoney(r.amount),
                            style: FundHubTheme.mono(
                              fontSize: 14,
                              fontWeight: FontWeight.w700,
                              color: isExp ? FundHubColors.crimson : FundHubColors.emerald,
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 10),
                      Row(
                        children: [
                          if (ctrl.isAdmin)
                            Switch(
                              value: r.isActive,
                              activeThumbColor: FundHubColors.brand,
                              onChanged: (_) => ctrl.service.toggleRecurringRule(
                                ctrl.activeWorkspaceId!,
                                r,
                              ),
                            ),
                          const Spacer(),
                          if (ctrl.isAdmin && ctrl.activeCycle != null && ctrl.activeCycle!.status == 'OPEN')
                            FilledButton.tonalIcon(
                              onPressed: () async {
                                final ws = ctrl.activeWorkspace;
                                final cyc = ctrl.activeCycle;
                                final user = ctrl.user;
                                final actor = ctrl.actorMember;
                                if (ws == null || cyc == null || user == null || actor == null) return;
                                await ctrl.service.runRecurringRuleNow(
                                  workspace: ws,
                                  cycle: cyc,
                                  rule: r,
                                  activeMembers: ctrl.members.where((m) => m.status == 'ACTIVE').toList(),
                                  user: user,
                                  actorMember: actor,
                                );
                                if (ctx.mounted) {
                                  ScaffoldMessenger.of(ctx).showSnackBar(
                                    SnackBar(
                                      content: Text(
                                        isVi ? 'Đã ghi giao dịch từ quy tắc "${r.title}".' : 'Recorded transaction.',
                                      ),
                                    ),
                                  );
                                }
                              },
                              icon: const Icon(Icons.play_arrow_rounded, size: 16),
                              label: Text(isVi ? 'Chạy ngay' : 'Run Now'),
                            ),
                        ],
                      ),
                    ],
                  ),
                );
              },
            ),
    );
  }
}
