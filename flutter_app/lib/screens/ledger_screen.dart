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
  String _filter = 'ALL'; // ALL | EXPENSE | CONTRIBUTION | PENDING
  String _query = '';

  void _showTxDetailSheet(BuildContext context, LedgerTransaction tx) {
    final ctrl = context.read<AppController>();
    final isVi = ctrl.lang == 'vi';
    final isIn = tx.txType == 'CONTRIBUTION' || tx.txType == 'REFUND';

    String memberName(String id) {
      if (id == kSystemPoolId) return isVi ? 'Quỹ chung' : 'Shared Pool';
      for (final m in ctrl.members) {
        if (m.id == id) return ctrl.fmtName(m.displayName);
      }
      return id;
    }

    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.white,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
      ),
      builder: (ctx) => SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(20, 12, 20, 24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Center(
                child: Container(
                  width: 40,
                  height: 4,
                  decoration: BoxDecoration(
                    color: FundHubColors.border,
                    borderRadius: BorderRadius.circular(2),
                  ),
                ),
              ),
              const SizedBox(height: 16),
              Row(
                children: [
                  Expanded(
                    child: Text(
                      tx.title,
                      style: const TextStyle(
                        fontSize: 18,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                  ),
                  Text(
                    '${isIn ? '+' : '−'}${ctrl.fmtMoney(tx.baseAmount)}',
                    style: FundHubTheme.mono(
                      fontSize: 18,
                      fontWeight: FontWeight.w800,
                      color: isIn ? FundHubColors.emerald : FundHubColors.crimson,
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 6),
              Text(
                '#${tx.serverSeq} · ${tx.txType} · ${tx.status} · ${tx.occurredAt.length >= 10 ? tx.occurredAt.substring(0, 10) : tx.occurredAt}',
                style: FundHubTheme.mono(fontSize: 12, color: FundHubColors.inkMuted),
              ),
              const SizedBox(height: 12),
              Text(
                '${isVi ? 'Người chi / nộp' : 'Payer'}: ${memberName(tx.payerMemberId)}',
                style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w600),
              ),
              if (tx.notes.isNotEmpty) ...[
                const SizedBox(height: 4),
                Text(
                  tx.notes,
                  style: const TextStyle(fontSize: 13, color: FundHubColors.inkSecondary),
                ),
              ],
              if (tx.splits.isNotEmpty) ...[
                const SizedBox(height: 14),
                Text(
                  isVi ? 'Chi tiết chia tiền (${tx.splits.length} người)' : 'Split breakdown',
                  style: const TextStyle(
                    fontSize: 13,
                    fontWeight: FontWeight.w700,
                    color: FundHubColors.inkSecondary,
                  ),
                ),
                const SizedBox(height: 6),
                ...tx.splits.map(
                  (s) => Padding(
                    padding: const EdgeInsets.symmetric(vertical: 3),
                    child: Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        Text(memberName(s.memberId), style: const TextStyle(fontSize: 13)),
                        Text(
                          ctrl.fmtMoney(s.amount),
                          style: FundHubTheme.mono(fontSize: 13, fontWeight: FontWeight.w600),
                        ),
                      ],
                    ),
                  ),
                ),
              ],
              const SizedBox(height: 18),
              if (tx.status == 'PENDING' && ctrl.isApprover)
                Row(
                  children: [
                    Expanded(
                      child: OutlinedButton(
                        onPressed: () async {
                          await ctrl.reviewTransactionAction(tx, 'REJECTED');
                          if (ctx.mounted) Navigator.pop(ctx);
                        },
                        child: Text(isVi ? 'Từ chối' : 'Reject'),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: FilledButton(
                        onPressed: () async {
                          await ctrl.reviewTransactionAction(tx, 'APPROVED');
                          if (ctx.mounted) Navigator.pop(ctx);
                        },
                        child: Text(isVi ? 'Phê duyệt' : 'Approve'),
                      ),
                    ),
                  ],
                )
              else if (tx.status == 'APPROVED' && tx.txType != 'REFUND')
                SizedBox(
                  width: double.infinity,
                  child: OutlinedButton.icon(
                    onPressed: () async {
                      await ctrl.reverseTransactionAction(tx);
                      if (ctx.mounted) Navigator.pop(ctx);
                    },
                    icon: const Icon(Icons.undo_rounded, size: 18),
                    label: Text(isVi ? 'Hoàn tác giao dịch (Bút toán đảo)' : 'Reverse (Refund)'),
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final ctrl = context.watch<AppController>();
    final isVi = ctrl.lang == 'vi';
    final cycleId = ctrl.activeCycleId;

    final filtered = ctrl.transactions.where((t) {
      if (cycleId != null && t.cycleId != cycleId) return false;
      if (_filter == 'EXPENSE' && t.txType != 'EXPENSE') return false;
      if (_filter == 'CONTRIBUTION' && t.txType != 'CONTRIBUTION') return false;
      if (_filter == 'PENDING' && t.status != 'PENDING') return false;
      if (_query.isNotEmpty &&
          !t.title.toLowerCase().contains(_query.toLowerCase()) &&
          !t.notes.toLowerCase().contains(_query.toLowerCase())) {
        return false;
      }
      return true;
    }).toList();

    // Group by YYYY-MM-DD
    final grouped = <String, List<LedgerTransaction>>{};
    for (final tx in filtered) {
      final key = tx.occurredAt.length >= 10 ? tx.occurredAt.substring(0, 10) : 'Khác';
      grouped.putIfAbsent(key, () => []).add(tx);
    }
    final dateKeys = grouped.keys.toList()..sort((a, b) => b.compareTo(a));

    return Column(
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 10, 16, 8),
          child: TextField(
            onChanged: (v) => setState(() => _query = v.trim()),
            decoration: InputDecoration(
              isDense: true,
              prefixIcon: const Icon(Icons.search_rounded, size: 20),
              hintText: isVi ? 'Tìm giao dịch...' : 'Search ledger...',
              filled: true,
              fillColor: Colors.white,
            ),
          ),
        ),
        SizedBox(
          height: 38,
          child: ListView(
            scrollDirection: Axis.horizontal,
            padding: const EdgeInsets.symmetric(horizontal: 16),
            children: [
              _FilterPill(
                label: isVi ? 'Tất cả' : 'All',
                active: _filter == 'ALL',
                onTap: () => setState(() => _filter = 'ALL'),
              ),
              const SizedBox(width: 8),
              _FilterPill(
                label: isVi ? 'Chi tiêu' : 'Expenses',
                active: _filter == 'EXPENSE',
                onTap: () => setState(() => _filter = 'EXPENSE'),
              ),
              const SizedBox(width: 8),
              _FilterPill(
                label: isVi ? 'Thu quỹ' : 'Contributions',
                active: _filter == 'CONTRIBUTION',
                onTap: () => setState(() => _filter = 'CONTRIBUTION'),
              ),
              const SizedBox(width: 8),
              _FilterPill(
                label: isVi ? 'Chờ duyệt' : 'Pending',
                active: _filter == 'PENDING',
                onTap: () => setState(() => _filter = 'PENDING'),
              ),
            ],
          ),
        ),
        const SizedBox(height: 8),
        Expanded(
          child: filtered.isEmpty
              ? Center(
                  child: Text(
                    isVi ? 'Không có giao dịch nào.' : 'No matching transactions.',
                    style: const TextStyle(color: FundHubColors.inkMuted),
                  ),
                )
              : ListView.builder(
                  padding: const EdgeInsets.fromLTRB(16, 4, 16, 24),
                  itemCount: dateKeys.length,
                  itemBuilder: (ctx, idx) {
                    final dateKey = dateKeys[idx];
                    final items = grouped[dateKey]!;
                    return Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Padding(
                          padding: const EdgeInsets.fromLTRB(4, 10, 4, 6),
                          child: Text(
                            dateKey,
                            style: FundHubTheme.mono(
                              fontSize: 11.5,
                              fontWeight: FontWeight.w700,
                              color: FundHubColors.inkMuted,
                            ),
                          ),
                        ),
                        Container(
                          decoration: BoxDecoration(
                            color: Colors.white,
                            borderRadius: BorderRadius.circular(20),
                            border: Border.all(color: FundHubColors.border),
                          ),
                          child: Column(
                            children: [
                              for (int i = 0; i < items.length; i++) ...[
                                _TxRow(
                                  tx: items[i],
                                  ctrl: ctrl,
                                  isVi: isVi,
                                  onTap: () => _showTxDetailSheet(context, items[i]),
                                ),
                                if (i < items.length - 1)
                                  const Divider(height: 1, indent: 68, color: Color(0xFFF1F5F9)),
                              ],
                            ],
                          ),
                        ),
                      ],
                    );
                  },
                ),
        ),
      ],
    );
  }
}

class _FilterPill extends StatelessWidget {
  final String label;
  final bool active;
  final VoidCallback onTap;

  const _FilterPill({
    required this.label,
    required this.active,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    return GestureDetector(
      onTap: onTap,
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 140),
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
        decoration: BoxDecoration(
          color: active ? FundHubColors.brand : Colors.white,
          borderRadius: BorderRadius.circular(20),
          border: Border.all(
            color: active ? FundHubColors.brand : FundHubColors.border,
          ),
        ),
        child: Text(
          label,
          style: TextStyle(
            fontSize: 12.5,
            fontWeight: FontWeight.w700,
            color: active ? Colors.white : FundHubColors.inkSecondary,
          ),
        ),
      ),
    );
  }
}

class _TxRow extends StatelessWidget {
  final LedgerTransaction tx;
  final AppController ctrl;
  final bool isVi;
  final VoidCallback onTap;

  const _TxRow({
    required this.tx,
    required this.ctrl,
    required this.isVi,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    final isIn = tx.txType == 'CONTRIBUTION' || tx.txType == 'REFUND';
    final isPending = tx.status == 'PENDING';
    final isRejected = tx.status == 'REJECTED';

    return ListTile(
      onTap: onTap,
      contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 4),
      leading: Container(
        width: 40,
        height: 40,
        decoration: BoxDecoration(
          color: (isIn ? FundHubColors.emerald : FundHubColors.crimson)
              .withValues(alpha: 0.1),
          borderRadius: BorderRadius.circular(13),
        ),
        child: Icon(
          isIn ? Icons.arrow_downward_rounded : Icons.arrow_upward_rounded,
          size: 19,
          color: isIn ? FundHubColors.emerald : FundHubColors.crimson,
        ),
      ),
      title: Text(
        tx.title,
        maxLines: 1,
        overflow: TextOverflow.ellipsis,
        style: TextStyle(
          fontSize: 14.5,
          fontWeight: FontWeight.w600,
          decoration: isRejected ? TextDecoration.lineThrough : null,
          color: isRejected ? FundHubColors.inkMuted : FundHubColors.inkPrimary,
        ),
      ),
      subtitle: Text(
        isPending
            ? (isVi ? '⏳ Chờ duyệt · #${tx.serverSeq}' : '⏳ Pending · #${tx.serverSeq}')
            : isRejected
                ? (isVi ? 'Đã từ chối · #${tx.serverSeq}' : 'Rejected · #${tx.serverSeq}')
                : '#${tx.serverSeq}${tx.splits.isNotEmpty ? ' · ${tx.splits.length} TV' : ''}',
        style: TextStyle(
          fontSize: 12,
          color: isPending ? FundHubColors.amber : FundHubColors.inkMuted,
        ),
      ),
      trailing: Text(
        '${isIn ? '+' : '−'}${ctrl.fmtMoney(tx.baseAmount)}',
        style: FundHubTheme.mono(
          fontSize: 14,
          fontWeight: FontWeight.w700,
          color: isRejected
              ? FundHubColors.inkMuted
              : isIn
                  ? FundHubColors.emerald
                  : FundHubColors.inkPrimary,
        ),
      ),
    );
  }
}
