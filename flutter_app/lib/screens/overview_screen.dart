import 'dart:math';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../models/ledger_models.dart';
import '../state/app_controller.dart';
import '../theme/fundhub_theme.dart';
import '../widgets/transaction_composer_sheet.dart';

class OverviewScreen extends StatefulWidget {
  final VoidCallback onNavigateLedger;

  const OverviewScreen({super.key, required this.onNavigateLedger});

  @override
  State<OverviewScreen> createState() => _OverviewScreenState();
}

class _OverviewScreenState extends State<OverviewScreen> {
  String? _selectedDay;

  @override
  Widget build(BuildContext context) {
    final ctrl = context.watch<AppController>();
    final ws = ctrl.activeWorkspace;
    final cycle = ctrl.activeCycle;
    final isVi = ctrl.lang == 'vi';

    if (ws == null) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Text(
            isVi
                ? 'Chưa có không gian quỹ. Hãy nhấn nút + ở góc trên để tạo mới.'
                : 'No workspace yet. Tap + above to create one.',
            textAlign: TextAlign.center,
            style: const TextStyle(color: FundHubColors.inkSecondary),
          ),
        ),
      );
    }

    final metrics = ctrl.cycleMetrics;
    final balances = ctrl.fundAndAccountBalances;
    final invariantOk = metrics.invariantDiff == 0;
    final totalFlow = metrics.totalContributions + metrics.totalExpenses;
    final inflowPct = totalFlow > 0
        ? (metrics.totalContributions / totalFlow).clamp(0.0, 1.0)
        : 0.5;

    // Build daily cashflow bars (up to 7 recent dates)
    final cycleTxs = cycle != null
        ? ctrl.transactions
            .where((t) => t.cycleId == cycle.id && t.status == 'APPROVED')
            .toList()
        : ctrl.transactions.where((t) => t.status == 'APPROVED').toList();

    final dayMap = <String, ({int inflow, int outflow})>{};
    for (final tx in cycleTxs) {
      final day =
          tx.occurredAt.length >= 10 ? tx.occurredAt.substring(0, 10) : 'N/A';
      final cur = dayMap[day] ?? (inflow: 0, outflow: 0);
      if (tx.txType == 'CONTRIBUTION') {
        dayMap[day] = (inflow: cur.inflow + tx.baseAmount, outflow: cur.outflow);
      } else if (tx.txType == 'EXPENSE' || tx.txType == 'SETTLE_ADVANCE') {
        dayMap[day] = (inflow: cur.inflow, outflow: cur.outflow + tx.baseAmount);
      }
    }
    final sortedDays = dayMap.keys.toList()..sort();
    final recentDays = sortedDays.length > 7
        ? sortedDays.sublist(sortedDays.length - 7)
        : sortedDays;
    var maxBarVal = 1;
    for (final d in recentDays) {
      maxBarVal = max(maxBarVal, max(dayMap[d]!.inflow, dayMap[d]!.outflow));
    }
    final inspectedDay = recentDays.contains(_selectedDay)
        ? _selectedDay
        : (recentDays.isNotEmpty ? recentDays.last : null);

    final activeFunds = ctrl.funds.where((f) => f.isActive).take(3).toList();
    final maxAbsNet = metrics.memberPositions.fold<int>(
      1,
      (m, p) => max(m, p.netPosition.abs()),
    );

    return ListView(
      padding: const EdgeInsets.fromLTRB(16, 12, 16, 100),
      children: [
        // Signature FundHub Brand Blue Hero Balance Card
        Container(
          decoration: BoxDecoration(
            gradient: FundHubTheme.heroGradient,
            borderRadius: BorderRadius.circular(24),
            boxShadow: [
              BoxShadow(
                color: FundHubColors.brand.withValues(alpha: 0.30),
                blurRadius: 24,
                offset: const Offset(0, 10),
              ),
            ],
          ),
          padding: const EdgeInsets.all(20),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Expanded(
                    child: Text(
                      '${ws.mode} · ${ws.baseCurrency}${cycle != null ? ' · ${cycle.code}' : ''}',
                      style: const TextStyle(
                        fontSize: 12,
                        color: Color(0xFFE0F2FE),
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ),
                  Icon(
                    invariantOk
                        ? Icons.verified_user_rounded
                        : Icons.warning_amber_rounded,
                    size: 16,
                    color: invariantOk
                        ? const Color(0xFFA7F3D0)
                        : const Color(0xFFFDE68A),
                  ),
                  const SizedBox(width: 4),
                  Text(
                    invariantOk
                        ? (isVi ? 'Đối khớp 100%' : 'Balanced')
                        : (isVi ? 'Cần rà soát' : 'Check'),
                    style: TextStyle(
                      fontSize: 11,
                      fontWeight: FontWeight.w700,
                      color: invariantOk
                          ? const Color(0xFFD1FAE5)
                          : const Color(0xFFFEF3C7),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 14),
              Text(
                '${cycle?.name ?? ws.name} — ${isVi ? 'Số dư Quỹ chung' : 'Pool Balance'}',
                style: TextStyle(
                  fontSize: 12,
                  color: Colors.white.withValues(alpha: 0.85),
                ),
              ),
              const SizedBox(height: 4),
              Text(
                ctrl.fmtMoney(metrics.poolBalance),
                style: FundHubTheme.mono(
                  fontSize: 30,
                  fontWeight: FontWeight.w800,
                  color: Colors.white,
                ),
              ),
              const SizedBox(height: 6),
              Text(
                '${isVi ? 'Đầu kỳ' : 'Opening'}: ${ctrl.fmtMoney(metrics.openingPoolBalance)} · '
                '${isVi ? 'Tổng chênh lệch' : 'Net'}: ${ctrl.fmtMoney(metrics.sumNetPositions)}',
                style: FundHubTheme.mono(
                  fontSize: 11,
                  fontWeight: FontWeight.w500,
                  color: const Color(0xFFE0F2FE),
                ),
              ),
              const SizedBox(height: 16),
              // Inflow vs Outflow proportion bar
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  Text(
                    isVi ? 'Tỷ trọng Thu / Chi kỳ này' : 'Inflow / Outflow Ratio',
                    style: const TextStyle(
                      fontSize: 11,
                      color: Color(0xFFE0F2FE),
                    ),
                  ),
                  Text(
                    '${(inflowPct * 100).round()}% / ${100 - (inflowPct * 100).round()}%',
                    style: FundHubTheme.mono(
                      fontSize: 11,
                      color: Colors.white,
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 6),
              ClipRRect(
                borderRadius: BorderRadius.circular(99),
                child: SizedBox(
                  height: 7,
                  child: Row(
                    children: [
                      Flexible(
                        flex: max(1, (inflowPct * 100).round()),
                        child: Container(color: FundHubColors.brandGreenLight),
                      ),
                      Flexible(
                        flex: max(1, 100 - (inflowPct * 100).round()),
                        child: Container(
                          color: Colors.white.withValues(alpha: 0.25),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
              const SizedBox(height: 16),
              Row(
                children: [
                  ElevatedButton.icon(
                    onPressed: () => showTransactionComposerSheet(context),
                    style: ElevatedButton.styleFrom(
                      backgroundColor: Colors.white,
                      foregroundColor: FundHubColors.brandHover,
                      elevation: 0,
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(12),
                      ),
                    ),
                    icon: const Icon(Icons.add_rounded, size: 18),
                    label: Text(
                      isVi ? 'Ghi Thu / Chi' : 'Record Entry',
                      style: const TextStyle(fontWeight: FontWeight.w700),
                    ),
                  ),
                  const SizedBox(width: 10),
                  OutlinedButton(
                    onPressed: widget.onNavigateLedger,
                    style: OutlinedButton.styleFrom(
                      foregroundColor: Colors.white,
                      side: BorderSide(
                          color: Colors.white.withValues(alpha: 0.35)),
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(12),
                      ),
                    ),
                    child: Text(isVi ? 'Xem sổ cái' : 'Open Ledger'),
                  ),
                ],
              ),
            ],
          ),
        ),
        const SizedBox(height: 14),

        // Secondary KPI strip (Inflow / Outflow / Pending)
        Row(
          children: [
            Expanded(
              child: _kpiTile(
                icon: Icons.south_west_rounded,
                iconBg: FundHubColors.emeraldBg,
                iconColor: FundHubColors.emerald,
                label: isVi ? 'Tổng thu' : 'Inflow',
                value: ctrl.fmtMoney(metrics.totalContributions),
                valueColor: FundHubColors.emerald,
              ),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: _kpiTile(
                icon: Icons.north_east_rounded,
                iconBg: FundHubColors.subtle,
                iconColor: FundHubColors.brand,
                label: isVi ? 'Tổng chi' : 'Outflow',
                value: ctrl.fmtMoney(metrics.totalExpenses),
                valueColor: FundHubColors.inkPrimary,
              ),
            ),
          ],
        ),
        const SizedBox(height: 14),

        // Interactive Cashflow Pulse & Purpose Funds
        Card(
          child: Padding(
            padding: const EdgeInsets.all(16),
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
                            isVi ? 'Nhịp dòng tiền trong kỳ' : 'Cycle Cashflow Pulse',
                            style: const TextStyle(
                              fontSize: 14,
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                          const SizedBox(height: 2),
                          Text(
                            inspectedDay != null
                                ? '${inspectedDay.substring(5)} · +${ctrl.fmtMoney(dayMap[inspectedDay]!.inflow)} / -${ctrl.fmtMoney(dayMap[inspectedDay]!.outflow)}'
                                : (isVi
                                    ? 'Chưa có biến động trong kỳ'
                                    : 'No entries yet'),
                            style: FundHubTheme.mono(
                              fontSize: 11,
                              color: FundHubColors.inkSecondary,
                            ),
                          ),
                        ],
                      ),
                    ),
                    _legendDot(FundHubColors.brandGreen, isVi ? 'Thu' : 'In'),
                    const SizedBox(width: 10),
                    _legendDot(FundHubColors.brand, isVi ? 'Chi' : 'Out'),
                  ],
                ),
                const SizedBox(height: 14),
                if (recentDays.isNotEmpty)
                  SizedBox(
                    height: 112,
                    child: Row(
                      crossAxisAlignment: CrossAxisAlignment.end,
                      children: recentDays.map((day) {
                        final item = dayMap[day]!;
                        final inH = max(
                          4.0,
                          (item.inflow / maxBarVal) * 76.0,
                        );
                        final outH = max(
                          4.0,
                          (item.outflow / maxBarVal) * 76.0,
                        );
                        final selected = inspectedDay == day;
                        return Expanded(
                          child: InkWell(
                            borderRadius: BorderRadius.circular(10),
                            onTap: () => setState(() => _selectedDay = day),
                            child: Container(
                              padding: const EdgeInsets.symmetric(vertical: 4),
                              decoration: BoxDecoration(
                                color: selected
                                    ? FundHubColors.subtle
                                    : Colors.transparent,
                                borderRadius: BorderRadius.circular(10),
                              ),
                              child: Column(
                                mainAxisAlignment: MainAxisAlignment.end,
                                children: [
                                  Row(
                                    mainAxisAlignment: MainAxisAlignment.center,
                                    crossAxisAlignment: CrossAxisAlignment.end,
                                    children: [
                                      AnimatedContainer(
                                        duration:
                                            const Duration(milliseconds: 280),
                                        width: 8,
                                        height: item.inflow > 0 ? inH : 4,
                                        decoration: BoxDecoration(
                                          color: item.inflow > 0
                                              ? FundHubColors.brandGreen
                                              : FundHubColors.border,
                                          borderRadius:
                                              const BorderRadius.vertical(
                                            top: Radius.circular(4),
                                          ),
                                        ),
                                      ),
                                      const SizedBox(width: 3),
                                      AnimatedContainer(
                                        duration:
                                            const Duration(milliseconds: 280),
                                        width: 8,
                                        height: item.outflow > 0 ? outH : 4,
                                        decoration: BoxDecoration(
                                          color: item.outflow > 0
                                              ? FundHubColors.brand
                                              : FundHubColors.border,
                                          borderRadius:
                                              const BorderRadius.vertical(
                                            top: Radius.circular(4),
                                          ),
                                        ),
                                      ),
                                    ],
                                  ),
                                  const SizedBox(height: 6),
                                  Text(
                                    day.length >= 10
                                        ? '${day.substring(8, 10)}/${day.substring(5, 7)}'
                                        : day,
                                    style: FundHubTheme.mono(
                                      fontSize: 10,
                                      color: FundHubColors.inkMuted,
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          ),
                        );
                      }).toList(),
                    ),
                  ),
                if (activeFunds.isNotEmpty) ...[
                  const Divider(height: 24),
                  Text(
                    isVi ? 'Tiến độ Quỹ mục đích' : 'Purpose Fund Health',
                    style: const TextStyle(
                      fontSize: 12,
                      fontWeight: FontWeight.w700,
                      color: FundHubColors.inkSecondary,
                    ),
                  ),
                  const SizedBox(height: 10),
                  ...activeFunds.map((f) {
                    final fb = balances.fundBalances[f.id];
                    final spent = fb?.outflow ?? 0;
                    final bal = fb?.balance ?? 0;
                    final pct = f.budgetCap > 0
                        ? (spent / f.budgetCap).clamp(0.0, 1.0)
                        : 0.0;
                    return Padding(
                      padding: const EdgeInsets.only(bottom: 10),
                      child: Column(
                        children: [
                          Row(
                            children: [
                              Expanded(
                                child: Text(
                                  f.name,
                                  style: const TextStyle(
                                    fontSize: 12,
                                    fontWeight: FontWeight.w600,
                                  ),
                                ),
                              ),
                              Text(
                                ctrl.fmtMoney(bal),
                                style: FundHubTheme.mono(
                                  fontSize: 12,
                                  color: bal >= 0
                                      ? FundHubColors.inkPrimary
                                      : FundHubColors.crimson,
                                ),
                              ),
                            ],
                          ),
                          if (f.budgetCap > 0) ...[
                            const SizedBox(height: 4),
                            ClipRRect(
                              borderRadius: BorderRadius.circular(99),
                              child: LinearProgressIndicator(
                                value: pct,
                                minHeight: 5,
                                backgroundColor: FundHubColors.subtle,
                                valueColor: AlwaysStoppedAnimation<Color>(
                                  pct >= 0.9
                                      ? FundHubColors.crimson
                                      : FundHubColors.brand,
                                ),
                              ),
                            ),
                          ],
                        ],
                      ),
                    );
                  }),
                ],
              ],
            ),
          ),
        ),
        const SizedBox(height: 14),

        // Member Net Positions
        if (metrics.memberPositions.isNotEmpty)
          Card(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    isVi ? 'Vị thế ròng thành viên' : 'Member Net Positions',
                    style: const TextStyle(
                      fontSize: 14,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                  const SizedBox(height: 12),
                  ...metrics.memberPositions.map((p) {
                    final ratio =
                        (p.netPosition.abs() / maxAbsNet).clamp(0.0, 1.0);
                    final positive = p.netPosition >= 0;
                    final display = ctrl.fmtName(p.displayName);
                    final initials = display.isNotEmpty
                        ? display.substring(0, 1).toUpperCase()
                        : '?';
                    return Padding(
                      padding: const EdgeInsets.only(bottom: 12),
                      child: Row(
                        children: [
                          CircleAvatar(
                            radius: 17,
                            backgroundColor: positive
                                ? FundHubColors.brand.withValues(alpha: 0.12)
                                : FundHubColors.crimsonBg,
                            child: Text(
                              initials,
                              style: TextStyle(
                                fontSize: 13,
                                fontWeight: FontWeight.w700,
                                color: positive
                                    ? FundHubColors.brand
                                    : FundHubColors.crimson,
                              ),
                            ),
                          ),
                          const SizedBox(width: 10),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Row(
                                  children: [
                                    Expanded(
                                      child: Text(
                                        display,
                                        style: const TextStyle(
                                          fontSize: 13,
                                          fontWeight: FontWeight.w600,
                                        ),
                                        overflow: TextOverflow.ellipsis,
                                      ),
                                    ),
                                    Text(
                                      ctrl.fmtMoney(
                                        p.netPosition,
                                        showSign: true,
                                      ),
                                      style: FundHubTheme.mono(
                                        fontSize: 13,
                                        color: positive
                                            ? FundHubColors.emerald
                                            : FundHubColors.crimson,
                                      ),
                                    ),
                                  ],
                                ),
                                const SizedBox(height: 5),
                                ClipRRect(
                                  borderRadius: BorderRadius.circular(99),
                                  child: LinearProgressIndicator(
                                    value: ratio,
                                    minHeight: 4,
                                    backgroundColor: FundHubColors.subtle,
                                    valueColor: AlwaysStoppedAnimation<Color>(
                                      positive
                                          ? FundHubColors.brandGreen
                                          : FundHubColors.crimson,
                                    ),
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ],
                      ),
                    );
                  }),
                ],
              ),
            ),
          ),
      ],
    );
  }

  Widget _kpiTile({
    required IconData icon,
    required Color iconBg,
    required Color iconColor,
    required String label,
    required String value,
    required Color valueColor,
  }) {
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Container(
              width: 34,
              height: 34,
              decoration: BoxDecoration(
                color: iconBg,
                borderRadius: BorderRadius.circular(10),
              ),
              child: Icon(icon, size: 18, color: iconColor),
            ),
            const SizedBox(height: 10),
            Text(
              label,
              style: const TextStyle(
                fontSize: 11,
                color: FundHubColors.inkMuted,
                fontWeight: FontWeight.w600,
              ),
            ),
            const SizedBox(height: 2),
            Text(
              value,
              style: FundHubTheme.mono(
                fontSize: 15,
                fontWeight: FontWeight.w700,
                color: valueColor,
              ),
              overflow: TextOverflow.ellipsis,
            ),
          ],
        ),
      ),
    );
  }

  Widget _legendDot(Color color, String label) {
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Container(
          width: 8,
          height: 8,
          decoration: BoxDecoration(
            color: color,
            borderRadius: BorderRadius.circular(2),
          ),
        ),
        const SizedBox(width: 4),
        Text(
          label,
          style: const TextStyle(fontSize: 11, color: FundHubColors.inkMuted),
        ),
      ],
    );
  }
}
