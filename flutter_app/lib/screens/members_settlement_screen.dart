import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../core/ledger_math.dart';
import '../core/vietqr.dart';
import '../models/ledger_models.dart';
import '../state/app_controller.dart';
import '../theme/fundhub_theme.dart';
import '../widgets/vietqr_sheet.dart';

class MembersSettlementScreen extends StatefulWidget {
  const MembersSettlementScreen({super.key});

  @override
  State<MembersSettlementScreen> createState() =>
      _MembersSettlementScreenState();
}

class _MembersSettlementScreenState extends State<MembersSettlementScreen> {
  String _algorithm = 'P2P_MIN_TRANSFERS';
  String _billingMode = 'ROLLUP';

  @override
  Widget build(BuildContext context) {
    final ctrl = context.watch<AppController>();
    final isVi = ctrl.lang == 'vi';
    final metrics = ctrl.cycleMetrics;

    final transfers = LedgerMath.computeSettlementPlan(
      positions: metrics.memberPositions,
      poolBalance: metrics.poolBalance,
      algorithm: _algorithm,
      billingMode: _billingMode,
    );

    final memberMap = {for (final m in ctrl.members) m.id: m};
    final bankAcc = ctrl.accounts
        .where((a) => a.bankBin.isNotEmpty && a.accountNumber.isNotEmpty)
        .firstOrNull;

    String resolveLabel(String id) {
      if (id == kSystemPoolId) return isVi ? 'Quỹ chung' : 'Shared Pool';
      final m = memberMap[id];
      return ctrl.fmtName(m?.displayName ?? id);
    }

    return ListView(
      padding: const EdgeInsets.fromLTRB(16, 12, 16, 100),
      children: [
        // Settlement Calculator Section
        Card(
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  isVi ? 'Phương án Quyết toán kỳ' : 'Cycle Settlement Plan',
                  style: Theme.of(context).textTheme.titleMedium,
                ),
                const SizedBox(height: 10),
                Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: [
                    ChoiceChip(
                      label: Text(
                        isVi ? 'P2P Tối giản (≤ N-1)' : 'P2P Min Transfers',
                        style: const TextStyle(fontSize: 12),
                      ),
                      selected: _algorithm == 'P2P_MIN_TRANSFERS',
                      selectedColor: FundHubColors.brand,
                      labelStyle: TextStyle(
                        color: _algorithm == 'P2P_MIN_TRANSFERS'
                            ? Colors.white
                            : FundHubColors.inkPrimary,
                      ),
                      onSelected: (_) =>
                          setState(() => _algorithm = 'P2P_MIN_TRANSFERS'),
                    ),
                    ChoiceChip(
                      label: Text(
                        isVi ? 'Qua Quỹ chung' : 'Via Shared Pool',
                        style: const TextStyle(fontSize: 12),
                      ),
                      selected: _algorithm == 'POOL_SETTLEMENT',
                      selectedColor: FundHubColors.brand,
                      labelStyle: TextStyle(
                        color: _algorithm == 'POOL_SETTLEMENT'
                            ? Colors.white
                            : FundHubColors.inkPrimary,
                      ),
                      onSelected: (_) =>
                          setState(() => _algorithm = 'POOL_SETTLEMENT'),
                    ),
                    ChoiceChip(
                      label: Text(
                        _billingMode == 'ROLLUP'
                            ? (isVi ? 'Gộp người bảo lãnh' : 'Roll-up Sponsor')
                            : (isVi ? 'Tách riêng' : 'Separate'),
                        style: const TextStyle(fontSize: 12),
                      ),
                      selected: _billingMode == 'ROLLUP',
                      selectedColor: FundHubColors.brandCyan,
                      labelStyle: TextStyle(
                        color: _billingMode == 'ROLLUP'
                            ? Colors.white
                            : FundHubColors.inkPrimary,
                      ),
                      onSelected: (_) => setState(() {
                        _billingMode =
                            _billingMode == 'ROLLUP' ? 'SEPARATE' : 'ROLLUP';
                      }),
                    ),
                  ],
                ),
                const SizedBox(height: 14),
                if (transfers.isEmpty)
                  Text(
                    isVi
                        ? 'Tất cả thành viên đã cân bằng, không cần chuyển thêm.'
                        : 'All members are settled — no transfers required.',
                    style: const TextStyle(
                      fontSize: 13,
                      color: FundHubColors.emerald,
                      fontWeight: FontWeight.w600,
                    ),
                  )
                else
                  ...transfers.map((tr) {
                    final targetMember = memberMap[tr.toMemberId];
                    final canShowMemberQr = targetMember != null &&
                        targetMember.paymentBankBin.isNotEmpty &&
                        targetMember.paymentAccountNo.isNotEmpty;
                    final canShowPoolQr =
                        tr.toMemberId == kSystemPoolId && bankAcc != null;

                    return Container(
                      margin: const EdgeInsets.only(bottom: 8),
                      padding: const EdgeInsets.all(12),
                      decoration: BoxDecoration(
                        color: FundHubColors.canvas,
                        borderRadius: BorderRadius.circular(14),
                        border: Border.all(color: FundHubColors.border),
                      ),
                      child: Row(
                        children: [
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  '${resolveLabel(tr.fromMemberId)} → ${resolveLabel(tr.toMemberId)}',
                                  style: const TextStyle(
                                    fontSize: 13,
                                    fontWeight: FontWeight.w700,
                                  ),
                                ),
                                const SizedBox(height: 2),
                                Text(
                                  tr.note,
                                  style: const TextStyle(
                                    fontSize: 11,
                                    color: FundHubColors.inkMuted,
                                  ),
                                ),
                              ],
                            ),
                          ),
                          Text(
                            ctrl.fmtMoney(tr.amount),
                            style: FundHubTheme.mono(
                              fontSize: 13,
                              fontWeight: FontWeight.w700,
                              color: FundHubColors.brand,
                            ),
                          ),
                          if (canShowMemberQr || canShowPoolQr) ...[
                            const SizedBox(width: 6),
                            IconButton(
                              onPressed: () {
                                if (canShowMemberQr) {
                                  final bank = VietQr.findBankByBin(
                                      targetMember.paymentBankBin);
                                  showVietQrSheet(
                                    context: context,
                                    bankBin: targetMember.paymentBankBin,
                                    bankName: bank?.name ??
                                        targetMember.paymentBankBin,
                                    accountNumber:
                                        targetMember.paymentAccountNo,
                                    accountHolder:
                                        targetMember.paymentAccountName.isNotEmpty
                                            ? targetMember.paymentAccountName
                                            : targetMember.displayName,
                                    amount: tr.amount,
                                    purpose:
                                        '${ctrl.activeCycle?.code ?? 'FH'} QUYET TOAN',
                                  );
                                } else if (bankAcc != null) {
                                  showVietQrSheet(
                                    context: context,
                                    bankBin: bankAcc.bankBin,
                                    bankName: bankAcc.bankName,
                                    accountNumber: bankAcc.accountNumber,
                                    accountHolder: bankAcc.accountHolder,
                                    amount: tr.amount,
                                    purpose:
                                        '${ctrl.activeCycle?.code ?? 'FH'} NOP QUY',
                                  );
                                }
                              },
                              icon: const Icon(
                                Icons.qr_code_2_rounded,
                                color: FundHubColors.brand,
                              ),
                            ),
                          ],
                        ],
                      ),
                    );
                  }),
              ],
            ),
          ),
        ),
        const SizedBox(height: 16),

        // Member Directory
        Text(
          isVi
              ? 'Danh bạ thành viên (${ctrl.members.length})'
              : 'Members (${ctrl.members.length})',
          style: Theme.of(context).textTheme.titleMedium,
        ),
        const SizedBox(height: 10),
        ...ctrl.members.map((m) {
          final pos = metrics.memberPositions
              .where((p) => p.memberId == m.id)
              .firstOrNull;
          final display = ctrl.fmtName(m.displayName);
          final isFormer = m.status == 'EXITED' || m.status == 'ANONYMIZED';
          return Card(
            margin: const EdgeInsets.only(bottom: 10),
            child: ListTile(
              leading: CircleAvatar(
                backgroundColor: isFormer
                    ? FundHubColors.subtle
                    : FundHubColors.brand.withValues(alpha: 0.12),
                child: Text(
                  display.isNotEmpty ? display[0].toUpperCase() : '?',
                  style: TextStyle(
                    fontWeight: FontWeight.w700,
                    color:
                        isFormer ? FundHubColors.inkMuted : FundHubColors.brand,
                  ),
                ),
              ),
              title: Text(
                display,
                style: const TextStyle(
                  fontSize: 14,
                  fontWeight: FontWeight.w700,
                ),
              ),
              subtitle: Text(
                '${m.baseRole} · ${m.status} · ${isVi ? 'Trọng số' : 'Weight'} ${m.defaultWeight}x',
                style: const TextStyle(
                  fontSize: 11.5,
                  color: FundHubColors.inkMuted,
                ),
              ),
              trailing: pos != null
                  ? Text(
                      ctrl.fmtMoney(pos.netPosition, showSign: true),
                      style: FundHubTheme.mono(
                        fontSize: 13,
                        color: pos.netPosition >= 0
                            ? FundHubColors.emerald
                            : FundHubColors.crimson,
                      ),
                    )
                  : null,
            ),
          );
        }),
      ],
    );
  }
}
