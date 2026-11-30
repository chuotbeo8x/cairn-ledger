import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../models/ledger_models.dart';
import '../state/app_controller.dart';
import '../theme/fundhub_theme.dart';

class LedgerScreen extends StatefulWidget {
  const LedgerScreen({super.key});

  @override
  State<LedgerScreen> createState() => _LedgerScreenState();
}

class _LedgerScreenState extends State<LedgerScreen> {
  String _search = '';
  String _typeFilter = 'ALL';

  @override
  Widget build(BuildContext context) {
    final ctrl = context.watch<AppController>();
    final isVi = ctrl.lang == 'vi';
    final cycle = ctrl.activeCycle;
    final memberMap = {for (final m in ctrl.members) m.id: m.displayName};

    final filtered = ctrl.transactions.where((tx) {
      if (cycle != null && tx.cycleId != cycle.id) return false;
      if (_typeFilter == 'PENDING' && tx.status != 'PENDING') return false;
      if (_typeFilter != 'ALL' &&
          _typeFilter != 'PENDING' &&
          tx.txType != _typeFilter) {
        return false;
      }
      if (_search.isNotEmpty) {
        final q = _search.toLowerCase();
        final payer = tx.payerMemberId == kSystemPoolId
            ? 'quỹ chung'
            : (memberMap[tx.payerMemberId] ?? '').toLowerCase();
        if (!tx.title.toLowerCase().contains(q) && !payer.contains(q)) {
          return false;
        }
      }
      return true;
    }).toList();

    return Column(
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 8),
          child: TextField(
            decoration: InputDecoration(
              prefixIcon: const Icon(Icons.search_rounded, size: 20),
              hintText: isVi
                  ? 'Tìm theo nội dung, người chi...'
                  : 'Search title or payer...',
              isDense: true,
            ),
            onChanged: (v) => setState(() => _search = v.trim()),
          ),
        ),
        SizedBox(
          height: 40,
          child: ListView(
            scrollDirection: Axis.horizontal,
            padding: const EdgeInsets.symmetric(horizontal: 16),
            children: [
              ('ALL', isVi ? 'Tất cả' : 'All'),
              ('PENDING', isVi ? 'Chờ duyệt' : 'Pending'),
              ('CONTRIBUTION', isVi ? 'Đóng quỹ' : 'Inflow'),
              ('EXPENSE', isVi ? 'Chi tiêu' : 'Expense'),
              ('ADVANCE', isVi ? 'Tạm ứng' : 'Advance'),
              ('REFUND', isVi ? 'Hoàn tác' : 'Refund'),
            ].map((item) {
              final active = _typeFilter == item.$1;
              return Padding(
                padding: const EdgeInsets.only(right: 8),
                child: ChoiceChip(
                  label: Text(item.$2, style: const TextStyle(fontSize: 12)),
                  selected: active,
                  selectedColor: FundHubColors.brand,
                  labelStyle: TextStyle(
                    color: active ? Colors.white : FundHubColors.inkPrimary,
                    fontWeight: FontWeight.w600,
                  ),
                  onSelected: (_) => setState(() => _typeFilter = item.$1),
                ),
              );
            }).toList(),
          ),
        ),
        const SizedBox(height: 8),
        Expanded(
          child: filtered.isEmpty
              ? Center(
                  child: Text(
                    isVi
                        ? 'Chưa có giao dịch phù hợp.'
                        : 'No matching ledger entries.',
                    style: const TextStyle(color: FundHubColors.inkMuted),
                  ),
                )
              : ListView.builder(
                  padding: const EdgeInsets.fromLTRB(16, 4, 16, 100),
                  itemCount: filtered.length,
                  itemBuilder: (context, index) {
                    final tx = filtered[index];
                    final payerRaw = tx.payerMemberId == kSystemPoolId
                        ? (isVi ? 'Quỹ chung' : 'Shared Pool')
                        : (memberMap[tx.payerMemberId] ?? tx.payerMemberId);
                    final payer = ctrl.fmtName(payerRaw);
                    final isIn = tx.txType == 'CONTRIBUTION';
                    final isRefund = tx.txType == 'REFUND';

                    return Card(
                      margin: const EdgeInsets.only(bottom: 10),
                      child: InkWell(
                        borderRadius: BorderRadius.circular(20),
                        onTap: () => _showTxDetail(context, tx, payer),
                        child: Padding(
                          padding: const EdgeInsets.all(14),
                          child: Row(
                            children: [
                              Container(
                                width: 40,
                                height: 40,
                                decoration: BoxDecoration(
                                  color: isIn
                                      ? FundHubColors.emeraldBg
                                      : isRefund
                                          ? FundHubColors.amberBg
                                          : FundHubColors.subtle,
                                  borderRadius: BorderRadius.circular(12),
                                ),
                                child: Icon(
                                  isIn
                                      ? Icons.south_west_rounded
                                      : isRefund
                                          ? Icons.undo_rounded
                                          : Icons.north_east_rounded,
                                  size: 20,
                                  color: isIn
                                      ? FundHubColors.emerald
                                      : isRefund
                                          ? FundHubColors.amber
                                          : FundHubColors.brand,
                                ),
                              ),
                              const SizedBox(width: 12),
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text(
                                      tx.title,
                                      style: const TextStyle(
                                        fontSize: 13.5,
                                        fontWeight: FontWeight.w700,
                                      ),
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                    ),
                                    const SizedBox(height: 3),
                                    Text(
                                      '#${tx.serverSeq} · $payer · ${tx.occurredAt.length >= 10 ? tx.occurredAt.substring(0, 10) : ''}',
                                      style: const TextStyle(
                                        fontSize: 11.5,
                                        color: FundHubColors.inkMuted,
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                              const SizedBox(width: 8),
                              Column(
                                crossAxisAlignment: CrossAxisAlignment.end,
                                children: [
                                  Text(
                                    '${isIn ? '+' : '-'}${ctrl.fmtMoney(tx.baseAmount)}',
                                    style: FundHubTheme.mono(
                                      fontSize: 13.5,
                                      fontWeight: FontWeight.w700,
                                      color: isIn
                                          ? FundHubColors.emerald
                                          : FundHubColors.inkPrimary,
                                    ),
                                  ),
                                  const SizedBox(height: 3),
                                  Text(
                                    tx.status,
                                    style: TextStyle(
                                      fontSize: 10,
                                      fontWeight: FontWeight.w700,
                                      color: tx.status == 'APPROVED'
                                          ? FundHubColors.emerald
                                          : tx.status == 'PENDING'
                                              ? FundHubColors.amber
                                              : FundHubColors.crimson,
                                    ),
                                  ),
                                ],
                              ),
                            ],
                          ),
                        ),
                      ),
                    );
                  },
                ),
        ),
      ],
    );
  }

  void _showTxDetail(BuildContext context, LedgerTransaction tx, String payer) {
    final ctrl = context.read<AppController>();
    final isVi = ctrl.lang == 'vi';
    final ws = ctrl.activeWorkspace;
    final cycle = ctrl.activeCycle;
    final user = ctrl.user;
    final actor = ctrl.actorMember;
    if (ws == null || cycle == null || user == null || actor == null) return;

    showModalBottomSheet<void>(
      context: context,
      backgroundColor: Colors.white,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
      ),
      builder: (_) => SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(20),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(
                '#${tx.serverSeq} · ${tx.title}',
                style: Theme.of(context).textTheme.titleMedium,
              ),
              const SizedBox(height: 6),
              Text(
                '${tx.txType} · ${tx.status} · $payer',
                style: const TextStyle(
                  fontSize: 12,
                  color: FundHubColors.inkSecondary,
                ),
              ),
              const SizedBox(height: 12),
              Text(
                ctrl.fmtMoney(tx.baseAmount),
                style: FundHubTheme.mono(
                  fontSize: 24,
                  fontWeight: FontWeight.w800,
                  color: FundHubColors.brand,
                ),
              ),
              if (tx.notes.isNotEmpty) ...[
                const SizedBox(height: 8),
                Text(
                  tx.notes,
                  style: const TextStyle(
                    fontSize: 13,
                    color: FundHubColors.inkSecondary,
                  ),
                ),
              ],
              const SizedBox(height: 20),
              if (tx.status == 'PENDING')
                Row(
                  children: [
                    Expanded(
                      child: OutlinedButton(
                        onPressed: () async {
                          await ctrl.service.reviewPendingTransaction(
                            workspaceId: ws.id,
                            tx: tx,
                            newStatus: 'REJECTED',
                            user: user,
                            actorMember: actor,
                          );
                          if (context.mounted) Navigator.pop(context);
                        },
                        child: Text(isVi ? 'Từ chối' : 'Reject'),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: FilledButton(
                        onPressed: () async {
                          await ctrl.service.reviewPendingTransaction(
                            workspaceId: ws.id,
                            tx: tx,
                            newStatus: 'APPROVED',
                            user: user,
                            actorMember: actor,
                          );
                          if (context.mounted) Navigator.pop(context);
                        },
                        child: Text(isVi ? 'Duyệt giao dịch' : 'Approve'),
                      ),
                    ),
                  ],
                ),
              if (tx.status == 'APPROVED' && tx.txType != 'REFUND')
                OutlinedButton.icon(
                  onPressed: () async {
                    await ctrl.service.createReversalRefund(
                      workspace: ws,
                      cycle: cycle,
                      originalTx: tx,
                      user: user,
                      actorMember: actor,
                    );
                    if (context.mounted) {
                      Navigator.pop(context);
                      ScaffoldMessenger.of(context).showSnackBar(
                        SnackBar(
                          content: Text(
                            isVi
                                ? 'Đã tạo bút toán đảo hoàn tác chuẩn kế toán.'
                                : 'Created accounting reversal refund.',
                          ),
                        ),
                      );
                    }
                  },
                  icon: const Icon(Icons.undo_rounded, size: 18),
                  label: Text(
                    isVi
                        ? 'Tạo bút toán hoàn tác (Không xóa lịch sử)'
                        : 'Create Reversal Refund',
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}
