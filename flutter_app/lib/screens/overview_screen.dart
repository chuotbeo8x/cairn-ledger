import 'dart:math';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../core/ledger_math.dart';
import '../state/app_controller.dart';
import '../theme/fundhub_theme.dart';
import '../widgets/transaction_composer_sheet.dart';
import '../widgets/vietqr_sheet.dart';
import 'collections_screen.dart';
import 'cycles_history_screen.dart';

class OverviewScreen extends StatelessWidget {
  final VoidCallback onNavigateLedger;

  const OverviewScreen({super.key, required this.onNavigateLedger});

  String _initials(String name) {
    final parts = name.trim().split(RegExp(r'\s+')).where((e) => e.isNotEmpty).toList();
    if (parts.isEmpty) return 'F';
    if (parts.length == 1) return parts.first.substring(0, min(2, parts.first.length)).toUpperCase();
    return '${parts.first[0]}${parts.last[0]}'.toUpperCase();
  }

  Color _avatarBg(String id) {
    const palette = [
      Color(0xFFE0F2FE),
      Color(0xFFDCFCE7),
      Color(0xFFFEF3C7),
      Color(0xFFF3E8FF),
      Color(0xFFFFE4E6),
      Color(0xFFE0E7FF),
    ];
    final idx = id.codeUnits.fold<int>(0, (a, b) => a + b) % palette.length;
    return palette[idx];
  }

  Color _avatarFg(String id) {
    const palette = [
      Color(0xFF0369A1),
      Color(0xFF15803D),
      Color(0xFFB45309),
      Color(0xFF7E22CE),
      Color(0xFFBE123C),
      Color(0xFF4338CA),
    ];
    final idx = id.codeUnits.fold<int>(0, (a, b) => a + b) % palette.length;
    return palette[idx];
  }

  @override
  Widget build(BuildContext context) {
    final ctrl = context.watch<AppController>();
    final isVi = ctrl.lang == 'vi';
    final ws = ctrl.activeWorkspace;
    final cycle = ctrl.activeCycle;
    final metrics = ctrl.cycleMetrics;

    if (ws == null) {
      return const SizedBox.shrink();
    }

    final bankAcc = ctrl.accounts
        .where((a) => a.bankBin.isNotEmpty && a.accountNumber.isNotEmpty)
        .firstOrNull;

    final maxAbsNet = metrics.memberPositions.fold<int>(
      1,
      (prev, p) => max(prev, p.netPosition.abs()),
    );

    final recentTxs = ctrl.transactions
        .where((t) => cycle == null || t.cycleId == cycle.id)
        .take(5)
        .toList();

    return ListView(
      padding: const EdgeInsets.fromLTRB(16, 12, 16, 24),
      children: [
        // 1. Sleek Fintech Hero Balance Card
        Container(
          padding: const EdgeInsets.all(20),
          decoration: BoxDecoration(
            gradient: const LinearGradient(
              colors: [Color(0xFF0A4DA2), Color(0xFF0075EB), Color(0xFF0095F6)],
              begin: Alignment.topLeft,
              end: Alignment.bottomRight,
            ),
            borderRadius: BorderRadius.circular(26),
            boxShadow: const [
              BoxShadow(
                color: Color(0x360075EB),
                blurRadius: 24,
                offset: Offset(0, 10),
              ),
            ],
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                    decoration: BoxDecoration(
                      color: Colors.white.withValues(alpha: 0.18),
                      borderRadius: BorderRadius.circular(20),
                    ),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Container(
                          width: 7,
                          height: 7,
                          decoration: BoxDecoration(
                            color: cycle?.status == 'CLOSED'
                                ? Colors.amberAccent
                                : const Color(0xFF4ADE80),
                            shape: BoxShape.circle,
                          ),
                        ),
                        const SizedBox(width: 6),
                        Text(
                          cycle?.code ?? 'OPEN',
                          style: FundHubTheme.mono(
                            fontSize: 11,
                            fontWeight: FontWeight.w700,
                            color: Colors.white,
                          ),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(width: 8),
                  if (ctrl.localMode)
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                      decoration: BoxDecoration(
                        color: Colors.white.withValues(alpha: 0.14),
                        borderRadius: BorderRadius.circular(20),
                      ),
                      child: Text(
                        isVi ? 'Lưu trên máy' : 'Local DB',
                        style: const TextStyle(
                          fontSize: 10.5,
                          fontWeight: FontWeight.w600,
                          color: Colors.white,
                        ),
                      ),
                    ),
                  const Spacer(),
                  Text(
                    ws.baseCurrency,
                    style: FundHubTheme.mono(
                      fontSize: 11,
                      fontWeight: FontWeight.w700,
                      color: Colors.white.withValues(alpha: 0.8),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 16),
              Text(
                isVi ? 'Số dư quỹ hiện tại' : 'Shared Pool Balance',
                style: TextStyle(
                  fontSize: 12.5,
                  fontWeight: FontWeight.w500,
                  color: Colors.white.withValues(alpha: 0.82),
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
              const SizedBox(height: 16),
              Row(
                children: [
                  Expanded(
                    child: Container(
                      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                      decoration: BoxDecoration(
                        color: Colors.white.withValues(alpha: 0.14),
                        borderRadius: BorderRadius.circular(16),
                      ),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            isVi ? 'Tổng thu kỳ này' : 'Total In',
                            style: TextStyle(
                              fontSize: 11,
                              color: Colors.white.withValues(alpha: 0.78),
                            ),
                          ),
                          const SizedBox(height: 2),
                          Text(
                            ctrl.fmtMoney(metrics.totalContributions),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: FundHubTheme.mono(
                              fontSize: 14,
                              fontWeight: FontWeight.w700,
                              color: const Color(0xFF86EFAC),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Container(
                      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                      decoration: BoxDecoration(
                        color: Colors.white.withValues(alpha: 0.14),
                        borderRadius: BorderRadius.circular(16),
                      ),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            isVi ? 'Tổng chi kỳ này' : 'Total Out',
                            style: TextStyle(
                              fontSize: 11,
                              color: Colors.white.withValues(alpha: 0.78),
                            ),
                          ),
                          const SizedBox(height: 2),
                          Text(
                            ctrl.fmtMoney(metrics.totalExpenses),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: FundHubTheme.mono(
                              fontSize: 14,
                              fontWeight: FontWeight.w700,
                              color: Colors.white,
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                ],
              ),
            ],
          ),
        ),
        const SizedBox(height: 16),

        // 2. 4 Fintech Quick Actions Row
        Row(
          children: [
            Expanded(
              child: _QuickActionBtn(
                icon: Icons.arrow_upward_rounded,
                color: FundHubColors.crimson,
                label: isVi ? 'Ghi chi' : 'Expense',
                onTap: () => showTransactionComposerSheet(context, initialType: 'EXPENSE'),
              ),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: _QuickActionBtn(
                icon: Icons.arrow_downward_rounded,
                color: FundHubColors.emerald,
                label: isVi ? 'Đóng quỹ' : 'Contribute',
                onTap: () => showTransactionComposerSheet(context, initialType: 'CONTRIBUTION'),
              ),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: _QuickActionBtn(
                icon: Icons.qr_code_2_rounded,
                color: FundHubColors.brand,
                label: 'VietQR',
                onTap: () {
                  if (bankAcc != null) {
                    showVietQrSheet(
                      context: context,
                      bankBin: bankAcc.bankBin,
                      bankName: bankAcc.bankName,
                      accountNumber: bankAcc.accountNumber,
                      accountHolder: bankAcc.accountHolder,
                      purpose: '${cycle?.code ?? 'FUNDHUB'} DONG QUY',
                    );
                  } else {
                    Navigator.push(
                      context,
                      MaterialPageRoute(builder: (_) => const CollectionsScreen()),
                    );
                  }
                },
              ),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: _QuickActionBtn(
                icon: Icons.history_toggle_off_rounded,
                color: FundHubColors.amber,
                label: isVi ? 'Kỳ quỹ' : 'Cycles',
                onTap: () => Navigator.push(
                  context,
                  MaterialPageRoute(builder: (_) => const CyclesHistoryScreen()),
                ),
              ),
            ),
          ],
        ),
        const SizedBox(height: 20),

        // 3. Member Balances Section (Clean Fintech Cards)
        Row(
          children: [
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    isVi ? 'Công nợ & Chênh lệch' : 'Member Balances',
                    style: const TextStyle(
                      fontSize: 16,
                      fontWeight: FontWeight.w800,
                      color: FundHubColors.inkPrimary,
                    ),
                  ),
                  const SizedBox(height: 2),
                  Text(
                    isVi
                        ? 'Xanh (+) được hoàn · Đỏ (−) cần đóng thêm'
                        : 'Green (+) owed back · Red (−) owes fund',
                    style: const TextStyle(
                      fontSize: 12,
                      color: FundHubColors.inkMuted,
                    ),
                  ),
                ],
              ),
            ),
            Text(
              '${metrics.memberPositions.length} ${isVi ? 'TV' : 'members'}',
              style: const TextStyle(
                fontSize: 12,
                fontWeight: FontWeight.w600,
                color: FundHubColors.inkMuted,
              ),
            ),
          ],
        ),
        const SizedBox(height: 10),
        Container(
          decoration: BoxDecoration(
            color: Colors.white,
            borderRadius: BorderRadius.circular(22),
            border: Border.all(color: FundHubColors.border),
          ),
          child: Column(
            children: [
              for (int i = 0; i < metrics.memberPositions.length; i++) ...[
                _MemberBalanceTile(
                  pos: metrics.memberPositions[i],
                  maxAbsNet: maxAbsNet,
                  ctrl: ctrl,
                  isVi: isVi,
                  initials: _initials(ctrl.fmtName(metrics.memberPositions[i].displayName)),
                  avatarBg: _avatarBg(metrics.memberPositions[i].memberId),
                  avatarFg: _avatarFg(metrics.memberPositions[i].memberId),
                  bankAcc: bankAcc,
                ),
                if (i < metrics.memberPositions.length - 1)
                  const Divider(height: 1, indent: 68, color: Color(0xFFF1F5F9)),
              ],
            ],
          ),
        ),
        const SizedBox(height: 20),

        // 4. Recent Activity Section
        Row(
          children: [
            Text(
              isVi ? 'Giao dịch gần đây' : 'Recent Activity',
              style: const TextStyle(
                fontSize: 16,
                fontWeight: FontWeight.w800,
                color: FundHubColors.inkPrimary,
              ),
            ),
            const Spacer(),
            TextButton(
              onPressed: onNavigateLedger,
              child: Text(isVi ? 'Xem tất cả →' : 'See all →'),
            ),
          ],
        ),
        const SizedBox(height: 6),
        if (recentTxs.isEmpty)
          Container(
            padding: const EdgeInsets.all(24),
            decoration: BoxDecoration(
              color: Colors.white,
              borderRadius: BorderRadius.circular(20),
              border: Border.all(color: FundHubColors.border),
            ),
            child: Center(
              child: Text(
                isVi ? 'Chưa có giao dịch nào trong kỳ này.' : 'No transactions yet.',
                style: const TextStyle(color: FundHubColors.inkMuted, fontSize: 13),
              ),
            ),
          )
        else
          Container(
            decoration: BoxDecoration(
              color: Colors.white,
              borderRadius: BorderRadius.circular(22),
              border: Border.all(color: FundHubColors.border),
            ),
            child: Column(
              children: [
                for (int i = 0; i < recentTxs.length; i++) ...[
                  Builder(builder: (context) {
                    final tx = recentTxs[i];
                    final isIn = tx.txType == 'CONTRIBUTION' || tx.txType == 'REFUND';
                    final isPending = tx.status == 'PENDING';
                    return ListTile(
                      onTap: onNavigateLedger,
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
                        style: const TextStyle(
                          fontSize: 14,
                          fontWeight: FontWeight.w600,
                          color: FundHubColors.inkPrimary,
                        ),
                      ),
                      subtitle: Text(
                        isPending
                            ? (isVi ? 'Chờ duyệt · #${tx.serverSeq}' : 'Pending · #${tx.serverSeq}')
                            : '#${tx.serverSeq} · ${tx.occurredAt.length >= 10 ? tx.occurredAt.substring(0, 10) : tx.occurredAt}',
                        style: TextStyle(
                          fontSize: 12,
                          color: isPending ? FundHubColors.amber : FundHubColors.inkMuted,
                        ),
                      ),
                      trailing: Text(
                        '${isIn ? '+' : '−'}${ctrl.fmtMoney(tx.baseAmount)}',
                        style: FundHubTheme.mono(
                          fontSize: 13.5,
                          fontWeight: FontWeight.w700,
                          color: isIn ? FundHubColors.emerald : FundHubColors.inkPrimary,
                        ),
                      ),
                    );
                  }),
                  if (i < recentTxs.length - 1)
                    const Divider(height: 1, indent: 68, color: Color(0xFFF1F5F9)),
                ],
              ],
            ),
          ),
      ],
    );
  }
}

class _QuickActionBtn extends StatelessWidget {
  final IconData icon;
  final Color color;
  final String label;
  final VoidCallback onTap;

  const _QuickActionBtn({
    required this.icon,
    required this.color,
    required this.label,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    return Material(
      color: Colors.white,
      borderRadius: BorderRadius.circular(18),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(18),
        child: Container(
          padding: const EdgeInsets.symmetric(vertical: 12, horizontal: 6),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(18),
            border: Border.all(color: FundHubColors.border),
          ),
          child: Column(
            children: [
              Container(
                width: 36,
                height: 36,
                decoration: BoxDecoration(
                  color: color.withValues(alpha: 0.12),
                  borderRadius: BorderRadius.circular(12),
                ),
                child: Icon(icon, color: color, size: 19),
              ),
              const SizedBox(height: 6),
              Text(
                label,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(
                  fontSize: 11.5,
                  fontWeight: FontWeight.w700,
                  color: FundHubColors.inkPrimary,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _MemberBalanceTile extends StatelessWidget {
  final MemberNetPosition pos;
  final int maxAbsNet;
  final AppController ctrl;
  final bool isVi;
  final String initials;
  final Color avatarBg;
  final Color avatarFg;
  final dynamic bankAcc;

  const _MemberBalanceTile({
    required this.pos,
    required this.maxAbsNet,
    required this.ctrl,
    required this.isVi,
    required this.initials,
    required this.avatarBg,
    required this.avatarFg,
    required this.bankAcc,
  });

  @override
  Widget build(BuildContext context) {
    final isPos = pos.netPosition > 0;
    final isNeg = pos.netPosition < 0;
    final accent = isPos
        ? FundHubColors.emerald
        : isNeg
            ? FundHubColors.crimson
            : FundHubColors.inkMuted;
    final paid = pos.contributionsPaid + pos.p2pExpensesPaid;
    final share = pos.expenseShares + pos.unsettledAdvances;
    final ratio = (pos.netPosition.abs() / maxAbsNet).clamp(0.08, 1.0);

    return InkWell(
      onTap: () {
        if (isNeg && bankAcc != null) {
          showVietQrSheet(
            context: context,
            bankBin: bankAcc.bankBin as String,
            bankName: bankAcc.bankName as String,
            accountNumber: bankAcc.accountNumber as String,
            accountHolder: bankAcc.accountHolder as String,
            amount: pos.netPosition.abs(),
            purpose: '${ctrl.activeCycle?.code ?? 'FUNDHUB'} ${pos.displayName}',
          );
        }
      },
      child: Padding(
        padding: const EdgeInsets.fromLTRB(14, 13, 14, 13),
        child: Column(
          children: [
            Row(
              children: [
                Container(
                  width: 42,
                  height: 42,
                  decoration: BoxDecoration(
                    color: avatarBg,
                    borderRadius: BorderRadius.circular(14),
                  ),
                  alignment: Alignment.center,
                  child: Text(
                    initials,
                    style: TextStyle(
                      fontSize: 13,
                      fontWeight: FontWeight.w800,
                      color: avatarFg,
                    ),
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        ctrl.fmtName(pos.displayName),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                          fontSize: 15,
                          fontWeight: FontWeight.w700,
                          color: FundHubColors.inkPrimary,
                        ),
                      ),
                      const SizedBox(height: 2),
                      Text(
                        '${isVi ? 'Đóng' : 'Paid'}: ${ctrl.fmtMoney(paid)} · ${isVi ? 'Chi' : 'Share'}: ${ctrl.fmtMoney(share)}',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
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
                      ctrl.fmtMoney(pos.netPosition, showSign: true),
                      style: FundHubTheme.mono(
                        fontSize: 15,
                        fontWeight: FontWeight.w800,
                        color: accent,
                      ),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      isPos
                          ? (isVi ? 'Được hoàn' : 'Owed back')
                          : isNeg
                              ? (isVi ? 'Cần đóng thêm' : 'Owes')
                              : (isVi ? 'Cân bằng' : 'Settled'),
                      style: TextStyle(
                        fontSize: 11,
                        fontWeight: FontWeight.w600,
                        color: accent,
                      ),
                    ),
                  ],
                ),
              ],
            ),
            if (pos.netPosition != 0) ...[
              const SizedBox(height: 8),
              Padding(
                padding: const EdgeInsets.only(left: 54),
                child: ClipRRect(
                  borderRadius: BorderRadius.circular(4),
                  child: LinearProgressIndicator(
                    value: ratio,
                    minHeight: 4,
                    backgroundColor: const Color(0xFFF1F5F9),
                    valueColor: AlwaysStoppedAnimation<Color>(accent),
                  ),
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }
}
