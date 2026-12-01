import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../core/ledger_math.dart';
import '../models/ledger_models.dart';
import '../state/app_controller.dart';
import '../theme/fundhub_theme.dart';

class CyclesHistoryScreen extends StatelessWidget {
  const CyclesHistoryScreen({super.key});

  Future<void> _showCreateCycleDialog(BuildContext context) async {
    final ctrl = context.read<AppController>();
    final ws = ctrl.activeWorkspace;
    final user = ctrl.user;
    final actor = ctrl.actorMember;
    if (ws == null || user == null || actor == null) return;
    final isVi = ctrl.lang == 'vi';
    final now = DateTime.now();
    final nameCtrl = TextEditingController(
      text: isVi ? 'Kỳ tháng ${now.month}/${now.year}' : 'Cycle ${now.month}/${now.year}',
    );
    final codeCtrl = TextEditingController(text: 'T${now.month}-${now.year}');
    var saving = false;

    await showDialog<void>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDlg) => AlertDialog(
          title: Text(isVi ? 'Mở kỳ mới' : 'Create New Cycle'),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              TextField(
                controller: nameCtrl,
                decoration: InputDecoration(
                  labelText: isVi ? 'Tên kỳ' : 'Cycle Name',
                ),
              ),
              const SizedBox(height: 12),
              TextField(
                controller: codeCtrl,
                decoration: InputDecoration(
                  labelText: isVi ? 'Mã kỳ (VD: T12-2026)' : 'Cycle Code',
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
                      if (nameCtrl.text.trim().isEmpty || codeCtrl.text.trim().isEmpty) return;
                      setDlg(() => saving = true);
                      try {
                        final id = await ctrl.service.createCycle(
                          workspace: ws,
                          user: user,
                          actorMember: actor,
                          name: nameCtrl.text,
                          code: codeCtrl.text,
                        );
                        ctrl.selectCycle(id);
                        if (ctx.mounted) Navigator.pop(ctx);
                      } finally {
                        if (ctx.mounted) setDlg(() => saving = false);
                      }
                    },
              child: Text(isVi ? 'Tạo kỳ' : 'Create'),
            ),
          ],
        ),
      ),
    );
  }

  Future<void> _showCloseRolloverDialog(BuildContext context, Cycle cycle) async {
    final ctrl = context.read<AppController>();
    final ws = ctrl.activeWorkspace;
    final user = ctrl.user;
    final actor = ctrl.actorMember;
    if (ws == null || user == null || actor == null) return;
    final isVi = ctrl.lang == 'vi';
    final metrics = LedgerMath.computeCycleMetrics(
      cycle: cycle,
      members: ctrl.members,
      transactions: ctrl.transactions,
    );
    var openNext = true;
    var closing = false;

    await showDialog<void>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDlg) => AlertDialog(
          title: Text(isVi ? 'Chốt sổ & Kết chuyển kỳ' : 'Close & Rollover Cycle'),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                isVi
                    ? 'Đóng kỳ "${cycle.name}" sẽ lưu bản chụp tài chính bất biến (closed_summary) và khóa thêm giao dịch vào kỳ này.'
                    : 'Closing "${cycle.name}" writes an immutable financial snapshot and locks new transactions.',
                style: const TextStyle(fontSize: 13, color: FundHubColors.inkSecondary),
              ),
              const SizedBox(height: 12),
              _SnapshotRow(
                label: isVi ? 'Tổng thu' : 'Contributions',
                value: ctrl.fmtMoney(metrics.totalContributions),
                color: FundHubColors.emerald,
              ),
              _SnapshotRow(
                label: isVi ? 'Tổng chi' : 'Expenses',
                value: ctrl.fmtMoney(metrics.totalExpenses),
                color: FundHubColors.crimson,
              ),
              _SnapshotRow(
                label: isVi ? 'Số dư quỹ chốt' : 'Closing Pool',
                value: ctrl.fmtMoney(metrics.poolBalance),
                color: FundHubColors.brand,
              ),
              const SizedBox(height: 8),
              CheckboxListTile(
                contentPadding: EdgeInsets.zero,
                value: openNext,
                onChanged: (v) => setDlg(() => openNext = v ?? true),
                title: Text(
                  isVi ? 'Tự động mở kỳ tiếp theo (kết chuyển số dư)' : 'Auto-open next cycle with opening balance',
                  style: const TextStyle(fontSize: 13),
                ),
              ),
            ],
          ),
          actions: [
            TextButton(
              onPressed: closing ? null : () => Navigator.pop(ctx),
              child: Text(isVi ? 'Hủy' : 'Cancel'),
            ),
            FilledButton(
              onPressed: closing
                  ? null
                  : () async {
                      setDlg(() => closing = true);
                      try {
                        final approvedCount = ctrl.transactions
                            .where((t) => t.cycleId == cycle.id && t.status == 'APPROVED')
                            .length;
                        final nextId = await ctrl.service.closeCycleWithSnapshot(
                          workspace: ws,
                          cycle: cycle,
                          metrics: metrics,
                          approvedTxCount: approvedCount,
                          user: user,
                          actorMember: actor,
                          openNextCycle: openNext,
                        );
                        if (nextId != null) ctrl.selectCycle(nextId);
                        if (ctx.mounted) Navigator.pop(ctx);
                      } catch (e) {
                        if (ctx.mounted) {
                          ScaffoldMessenger.of(ctx).showSnackBar(
                            SnackBar(content: Text(e.toString())),
                          );
                        }
                      } finally {
                        if (ctx.mounted) setDlg(() => closing = false);
                      }
                    },
              child: Text(isVi ? 'Chốt sổ' : 'Close Cycle'),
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
    final cycles = ctrl.cycles;

    return Scaffold(
      appBar: AppBar(
        title: Text(isVi ? 'Kỳ quỹ & Lịch sử chốt sổ' : 'Cycles & History'),
        actions: [
          if (ctrl.isAdmin)
            IconButton(
              onPressed: () => _showCreateCycleDialog(context),
              tooltip: isVi ? 'Mở kỳ mới' : 'New Cycle',
              icon: const Icon(Icons.add_circle_outline_rounded),
            ),
        ],
      ),
      body: cycles.isEmpty
          ? Center(
              child: Text(
                isVi ? 'Chưa có kỳ nào.' : 'No cycles yet.',
                style: const TextStyle(color: FundHubColors.inkMuted),
              ),
            )
          : ListView.separated(
              padding: const EdgeInsets.fromLTRB(16, 16, 16, 32),
              itemCount: cycles.length,
              separatorBuilder: (_, __) => const SizedBox(height: 12),
              itemBuilder: (ctx, i) {
                final c = cycles[i];
                final isSelected = c.id == ctrl.activeCycleId;
                final snap = c.closedSummary;
                final live = snap == null
                    ? LedgerMath.computeCycleMetrics(
                        cycle: c,
                        members: ctrl.members,
                        transactions: ctrl.transactions,
                      )
                    : null;
                final totalIn = snap?.totalContributions ?? live!.totalContributions;
                final totalOut = snap?.totalExpenses ?? live!.totalExpenses;
                final pool = snap?.poolBalance ?? live!.poolBalance;
                final txCount = snap?.approvedTxCount ??
                    ctrl.transactions
                        .where((t) => t.cycleId == c.id && t.status == 'APPROVED')
                        .length;

                final statusColor = c.status == 'OPEN'
                    ? FundHubColors.emerald
                    : c.status == 'SETTLING'
                        ? FundHubColors.amber
                        : FundHubColors.inkMuted;

                return Container(
                  padding: const EdgeInsets.all(16),
                  decoration: BoxDecoration(
                    color: Colors.white,
                    borderRadius: BorderRadius.circular(20),
                    border: Border.all(
                      color: isSelected ? FundHubColors.brand : FundHubColors.border,
                      width: isSelected ? 1.5 : 1,
                    ),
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
                                  c.name,
                                  style: const TextStyle(
                                    fontSize: 16,
                                    fontWeight: FontWeight.w700,
                                  ),
                                ),
                                const SizedBox(height: 2),
                                Text(
                                  '${c.code} · ${c.startDate}${c.endDate.isNotEmpty ? ' → ${c.endDate}' : ''}',
                                  style: FundHubTheme.mono(
                                    fontSize: 12,
                                    color: FundHubColors.inkMuted,
                                  ),
                                ),
                              ],
                            ),
                          ),
                          Container(
                            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                            decoration: BoxDecoration(
                              color: statusColor.withValues(alpha: 0.12),
                              borderRadius: BorderRadius.circular(10),
                            ),
                            child: Text(
                              c.status == 'OPEN'
                                  ? (isVi ? 'Đang mở' : 'OPEN')
                                  : c.status == 'SETTLING'
                                      ? (isVi ? 'Đang chốt' : 'SETTLING')
                                      : (isVi ? 'Đã khóa' : 'CLOSED'),
                              style: TextStyle(
                                fontSize: 11,
                                fontWeight: FontWeight.w700,
                                color: statusColor,
                              ),
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 12),
                      Row(
                        children: [
                          Expanded(
                            child: _MetricTile(
                              label: isVi ? 'Tổng thu' : 'In',
                              value: ctrl.fmtMoney(totalIn),
                              color: FundHubColors.emerald,
                            ),
                          ),
                          const SizedBox(width: 8),
                          Expanded(
                            child: _MetricTile(
                              label: isVi ? 'Tổng chi' : 'Out',
                              value: ctrl.fmtMoney(totalOut),
                              color: FundHubColors.crimson,
                            ),
                          ),
                          const SizedBox(width: 8),
                          Expanded(
                            child: _MetricTile(
                              label: isVi ? 'Số dư quỹ' : 'Pool',
                              value: ctrl.fmtMoney(pool),
                              color: FundHubColors.brand,
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 10),
                      Row(
                        children: [
                          Icon(
                            snap != null ? Icons.verified_rounded : Icons.sync_rounded,
                            size: 14,
                            color: snap != null ? FundHubColors.emerald : FundHubColors.inkMuted,
                          ),
                          const SizedBox(width: 6),
                          Expanded(
                            child: Text(
                              snap != null
                                  ? (isVi
                                      ? 'Bản chụp bất biến · $txCount giao dịch'
                                      : 'Immutable snapshot · $txCount txs')
                                  : (isVi
                                      ? 'Tính trực tiếp · $txCount giao dịch'
                                      : 'Live metrics · $txCount txs'),
                              style: const TextStyle(
                                fontSize: 12,
                                color: FundHubColors.inkMuted,
                              ),
                            ),
                          ),
                          if (!isSelected)
                            TextButton(
                              onPressed: () {
                                ctrl.selectCycle(c.id);
                                Navigator.pop(context);
                              },
                              child: Text(isVi ? 'Xem kỳ này' : 'Switch'),
                            ),
                          if (c.status == 'OPEN' && ctrl.isAdmin)
                            FilledButton.tonal(
                              onPressed: () => _showCloseRolloverDialog(context, c),
                              child: Text(isVi ? 'Chốt sổ' : 'Close'),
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

class _SnapshotRow extends StatelessWidget {
  final String label;
  final String value;
  final Color color;

  const _SnapshotRow({
    required this.label,
    required this.value,
    required this.color,
  });

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 3),
      child: Row(
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        children: [
          Text(label, style: const TextStyle(fontSize: 13, color: FundHubColors.inkMuted)),
          Text(value, style: FundHubTheme.mono(fontSize: 13, fontWeight: FontWeight.w700, color: color)),
        ],
      ),
    );
  }
}

class _MetricTile extends StatelessWidget {
  final String label;
  final String value;
  final Color color;

  const _MetricTile({
    required this.label,
    required this.value,
    required this.color,
  });

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
      decoration: BoxDecoration(
        color: FundHubColors.canvas,
        borderRadius: BorderRadius.circular(12),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(label, style: const TextStyle(fontSize: 11, color: FundHubColors.inkMuted)),
          const SizedBox(height: 2),
          Text(
            value,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: FundHubTheme.mono(fontSize: 12, fontWeight: FontWeight.w700, color: color),
          ),
        ],
      ),
    );
  }
}
