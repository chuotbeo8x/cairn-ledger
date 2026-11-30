import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../state/app_controller.dart';
import '../theme/fundhub_theme.dart';
import '../widgets/vietqr_sheet.dart';

class FundsAccountsScreen extends StatelessWidget {
  const FundsAccountsScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final ctrl = context.watch<AppController>();
    final isVi = ctrl.lang == 'vi';
    final balances = ctrl.fundAndAccountBalances;

    return ListView(
      padding: const EdgeInsets.fromLTRB(16, 12, 16, 100),
      children: [
        Text(
          isVi ? 'Quỹ mục đích (Logical Funds)' : 'Purpose Funds',
          style: Theme.of(context).textTheme.titleMedium,
        ),
        const SizedBox(height: 10),
        if (ctrl.funds.isEmpty)
          Card(
            child: Padding(
              padding: const EdgeInsets.all(18),
              child: Text(
                isVi ? 'Chưa có quỹ mục đích.' : 'No funds yet.',
                style: const TextStyle(color: FundHubColors.inkMuted),
              ),
            ),
          )
        else
          ...ctrl.funds.map((f) {
            final fb = balances.fundBalances[f.id];
            final bal = fb?.balance ?? 0;
            final spent = fb?.outflow ?? 0;
            final pct =
                f.budgetCap > 0 ? (spent / f.budgetCap).clamp(0.0, 1.0) : 0.0;
            return Card(
              margin: const EdgeInsets.only(bottom: 10),
              child: Padding(
                padding: const EdgeInsets.all(16),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Container(
                          width: 36,
                          height: 36,
                          decoration: BoxDecoration(
                            color: FundHubColors.brand.withValues(alpha: 0.12),
                            borderRadius: BorderRadius.circular(10),
                          ),
                          child: const Icon(
                            Icons.account_balance_wallet_rounded,
                            size: 18,
                            color: FundHubColors.brand,
                          ),
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                f.name,
                                style: const TextStyle(
                                  fontSize: 14,
                                  fontWeight: FontWeight.w700,
                                ),
                              ),
                              Text(
                                f.code,
                                style: FundHubTheme.mono(
                                  fontSize: 11,
                                  color: FundHubColors.inkMuted,
                                ),
                              ),
                            ],
                          ),
                        ),
                        Text(
                          ctrl.fmtMoney(bal),
                          style: FundHubTheme.mono(
                            fontSize: 15,
                            fontWeight: FontWeight.w700,
                            color: bal >= 0
                                ? FundHubColors.inkPrimary
                                : FundHubColors.crimson,
                          ),
                        ),
                      ],
                    ),
                    if (f.budgetCap > 0) ...[
                      const SizedBox(height: 10),
                      ClipRRect(
                        borderRadius: BorderRadius.circular(99),
                        child: LinearProgressIndicator(
                          value: pct,
                          minHeight: 6,
                          backgroundColor: FundHubColors.subtle,
                          valueColor: AlwaysStoppedAnimation<Color>(
                            pct >= 0.9
                                ? FundHubColors.crimson
                                : FundHubColors.brand,
                          ),
                        ),
                      ),
                      const SizedBox(height: 4),
                      Text(
                        '${isVi ? 'Đã chi' : 'Spent'}: ${ctrl.fmtMoney(spent)} / ${ctrl.fmtMoney(f.budgetCap)}',
                        style: FundHubTheme.mono(
                          fontSize: 11,
                          color: FundHubColors.inkMuted,
                        ),
                      ),
                    ],
                  ],
                ),
              ),
            );
          }),
        const SizedBox(height: 16),
        Text(
          isVi ? 'Tài khoản thực tế & VietQR' : 'Payment Accounts & VietQR',
          style: Theme.of(context).textTheme.titleMedium,
        ),
        const SizedBox(height: 10),
        ...ctrl.accounts.map((a) {
          final bal = balances.accountBalances[a.id] ?? a.openingBalance;
          final isBank = a.accountType == 'BANK';
          final isWallet = a.accountType == 'EWALLET';
          final icon = isBank
              ? Icons.account_balance_rounded
              : isWallet
                  ? Icons.smartphone_rounded
                  : Icons.payments_rounded;
          final iconColor = isBank
              ? FundHubColors.brand
              : isWallet
                  ? FundHubColors.brandCyan
                  : FundHubColors.brandGreen;

          return Card(
            margin: const EdgeInsets.only(bottom: 10),
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Row(
                children: [
                  Container(
                    width: 40,
                    height: 40,
                    decoration: BoxDecoration(
                      color: iconColor.withValues(alpha: 0.12),
                      borderRadius: BorderRadius.circular(12),
                    ),
                    child: Icon(icon, size: 20, color: iconColor),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          a.name,
                          style: const TextStyle(
                            fontSize: 14,
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                        if (a.accountNumber.isNotEmpty)
                          Text(
                            '${a.bankName} · ${ctrl.fmtAccountNo(a.accountNumber)}',
                            style: FundHubTheme.mono(
                              fontSize: 11.5,
                              color: FundHubColors.inkMuted,
                            ),
                          ),
                        const SizedBox(height: 4),
                        Text(
                          ctrl.fmtMoney(bal),
                          style: FundHubTheme.mono(
                            fontSize: 15,
                            fontWeight: FontWeight.w700,
                            color: FundHubColors.inkPrimary,
                          ),
                        ),
                      ],
                    ),
                  ),
                  if (a.bankBin.isNotEmpty && a.accountNumber.isNotEmpty)
                    IconButton.filledTonal(
                      onPressed: () => showVietQrSheet(
                        context: context,
                        bankBin: a.bankBin,
                        bankName: a.bankName,
                        accountNumber: a.accountNumber,
                        accountHolder: a.accountHolder,
                        purpose: '${ctrl.activeCycle?.code ?? 'FUNDHUB'} NOP QUY',
                      ),
                      style: IconButton.styleFrom(
                        backgroundColor:
                            FundHubColors.brand.withValues(alpha: 0.12),
                        foregroundColor: FundHubColors.brand,
                      ),
                      icon: const Icon(Icons.qr_code_2_rounded),
                      tooltip: 'VietQR',
                    ),
                ],
              ),
            ),
          );
        }),
      ],
    );
  }
}
