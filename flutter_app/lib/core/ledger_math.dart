import 'dart:math';
import 'package:intl/intl.dart';
import '../models/ledger_models.dart';

class SplitBeneficiaryInput {
  final String memberId;
  final double weight;
  final int exactAmount;
  final double percentage;

  const SplitBeneficiaryInput({
    required this.memberId,
    this.weight = 1.0,
    this.exactAmount = 0,
    this.percentage = 0.0,
  });
}

class SplitCalculationResult {
  final List<TransactionSplit> splits;
  final String? remainderAssignedTo;
  final int remainderAmount;
  final String? error;

  const SplitCalculationResult({
    required this.splits,
    this.remainderAssignedTo,
    this.remainderAmount = 0,
    this.error,
  });
}

class MemberNetPosition {
  final String memberId;
  final String displayName;
  final String memberKind;
  final double defaultWeight;
  final String sponsoredByMemberId;
  int contributionsPaid;
  int p2pExpensesPaid;
  int expenseShares;
  int unsettledAdvances;
  int netPosition;

  MemberNetPosition({
    required this.memberId,
    required this.displayName,
    required this.memberKind,
    required this.defaultWeight,
    required this.sponsoredByMemberId,
    this.contributionsPaid = 0,
    this.p2pExpensesPaid = 0,
    this.expenseShares = 0,
    this.unsettledAdvances = 0,
    this.netPosition = 0,
  });
}

class CycleLedgerMetrics {
  final int poolBalance;
  final int openingPoolBalance;
  final int totalContributions;
  final int totalExpenses;
  final int totalAdvancesOutstanding;
  final List<MemberNetPosition> memberPositions;
  final int sumNetPositions;
  final int invariantDiff;
  final List<LedgerTransaction> unsettledAdvanceTxs;
  final List<LedgerTransaction> pendingTxs;

  const CycleLedgerMetrics({
    required this.poolBalance,
    required this.openingPoolBalance,
    required this.totalContributions,
    required this.totalExpenses,
    required this.totalAdvancesOutstanding,
    required this.memberPositions,
    required this.sumNetPositions,
    required this.invariantDiff,
    required this.unsettledAdvanceTxs,
    required this.pendingTxs,
  });
}

class ComputedTransfer {
  final String fromMemberId;
  final String toMemberId;
  final int amount;
  final String billingMode;
  final String algorithm;
  final String note;

  const ComputedTransfer({
    required this.fromMemberId,
    required this.toMemberId,
    required this.amount,
    required this.billingMode,
    required this.algorithm,
    required this.note,
  });
}

class FundBalance {
  int inflow;
  int outflow;
  int balance;

  FundBalance({this.inflow = 0, this.outflow = 0, this.balance = 0});
}

class LedgerMath {
  static final _vnNumber = NumberFormat('#,##0', 'vi_VN');
  static final _rng = Random.secure();
  static const _alphabet =
      'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';

  static String generateToken([int length = 16]) {
    final buf = StringBuffer();
    for (var i = 0; i < length; i++) {
      buf.write(_alphabet[_rng.nextInt(_alphabet.length)]);
    }
    return buf.toString();
  }

  static String generateId(String prefix) => '${prefix}_${generateToken(10)}';

  static String formatCurrency(
    int amount, {
    String currency = 'VND',
    bool showSign = false,
    bool privacyMask = false,
  }) {
    if (privacyMask) {
      return currency == 'VND' ? '•••••• ₫' : '•••••• $currency';
    }
    final absVal = amount.abs();
    final sign = amount < 0
        ? '-'
        : (showSign && amount > 0 ? '+' : '');
    final formatted = _vnNumber.format(absVal);
    return currency == 'VND' ? '$sign$formatted ₫' : '$sign$formatted $currency';
  }

  static String maskBankAccount(String accountNo, {required bool privacyMask}) {
    if (accountNo.isEmpty) return '';
    if (!privacyMask) return accountNo;
    final clean = accountNo.trim();
    if (clean.length <= 4) return '••••••';
    return '•••• ${clean.substring(clean.length - 4)}';
  }

  static String maskEmail(String email, {required bool privacyMask}) {
    if (email.isEmpty) return '';
    if (!privacyMask) return email;
    final parts = email.split('@');
    if (parts.length != 2) return '••••••';
    final prefix = parts[0].substring(0, min(2, parts[0].length));
    return '$prefix•••@${parts[1]}';
  }

  static String maskDisplayName(
    String name, {
    required bool privacyMask,
    required bool maskNames,
  }) {
    if (!privacyMask || !maskNames) return name;
    final trimmed = name.trim();
    if (trimmed.isEmpty ||
        trimmed == 'Quỹ chung' ||
        trimmed == 'Shared Pool' ||
        trimmed.startsWith('Cựu thành viên') ||
        trimmed.startsWith('Former Member')) {
      return trimmed;
    }
    final parts = trimmed.split(RegExp(r'\s+'));
    if (parts.length == 1) {
      return '${parts[0].substring(0, 1)}•••';
    }
    return '${parts.first.substring(0, 1)}••• ${parts.last.substring(0, 1)}••';
  }

  static String resolveMemberId(
    String memberId,
    List<WorkspaceMember> members,
  ) {
    if (memberId.isEmpty || memberId == kSystemPoolId) return memberId;
    final map = {for (final m in members) m.id: m};
    var current = memberId;
    var hops = 0;
    while (hops < 8) {
      final rec = map[current];
      if (rec == null ||
          rec.status != 'MERGED' ||
          rec.mergedIntoMemberId.isEmpty) {
        break;
      }
      current = rec.mergedIntoMemberId;
      hops++;
    }
    return current;
  }

  /// Exact integer split calculation with deterministic remainder allocation.
  /// Guarantees SUM(splits.amount) == baseAmount with zero floating-point drift.
  static SplitCalculationResult calculateSplits({
    required int baseAmount,
    required String mode,
    required String payerMemberId,
    required List<SplitBeneficiaryInput> beneficiaries,
  }) {
    final total = max(0, baseAmount);
    if (mode == 'NONE' || beneficiaries.isEmpty) {
      return const SplitCalculationResult(splits: []);
    }

    final sorted = [...beneficiaries]
      ..sort((a, b) => a.memberId.compareTo(b.memberId));

    if (mode == 'EXACT_AMOUNT') {
      final splits = sorted
          .map(
            (b) => TransactionSplit(
              memberId: b.memberId,
              weight: 1.0,
              amount: max(0, b.exactAmount),
            ),
          )
          .toList();
      final sum = splits.fold<int>(0, (acc, s) => acc + s.amount);
      if (sum != total) {
        return SplitCalculationResult(
          splits: splits,
          remainderAmount: total - sum,
          error:
              'Tổng chia tiền (${formatCurrency(sum)}) khác số tiền giao dịch (${formatCurrency(total)})',
        );
      }
      return SplitCalculationResult(splits: splits);
    }

    late final List<double> weights;
    if (mode == 'EQUAL') {
      weights = List<double>.filled(sorted.length, 1.0);
    } else if (mode == 'WEIGHTED') {
      weights = sorted.map((b) => max(0.0, b.weight)).toList();
    } else if (mode == 'PERCENTAGE') {
      weights = sorted.map((b) => max(0.0, b.percentage)).toList();
      final pctSum =
          (weights.fold<double>(0.0, (a, b) => a + b) * 100).round() / 100;
      if ((pctSum - 100.0).abs() > 0.01) {
        return SplitCalculationResult(
          splits: [
            for (var i = 0; i < sorted.length; i++)
              TransactionSplit(
                memberId: sorted[i].memberId,
                weight: weights[i],
                amount: 0,
              ),
          ],
          error: 'Tổng tỷ lệ phần trăm phải bằng 100% (hiện tại: $pctSum%)',
        );
      }
    } else {
      weights = List<double>.filled(sorted.length, 1.0);
    }

    final totalWeight = weights.fold<double>(0.0, (a, b) => a + b);
    if (totalWeight <= 0) {
      return const SplitCalculationResult(
        splits: [],
        error: 'Tổng trọng số phải lớn hơn 0',
      );
    }

    final rawSplits = <TransactionSplit>[
      for (var i = 0; i < sorted.length; i++)
        TransactionSplit(
          memberId: sorted[i].memberId,
          weight: weights[i],
          amount: ((total * weights[i]) / totalWeight).floor(),
        ),
    ];

    final allocated = rawSplits.fold<int>(0, (acc, s) => acc + s.amount);
    final remainder = total - allocated;
    String? remainderRecipient;

    if (remainder != 0 && rawSplits.isNotEmpty) {
      final payerIdx =
          rawSplits.indexWhere((s) => s.memberId == payerMemberId);
      final targetIdx = payerIdx >= 0 ? payerIdx : 0;
      rawSplits[targetIdx] = rawSplits[targetIdx]
          .copyWith(amount: rawSplits[targetIdx].amount + remainder);
      remainderRecipient = rawSplits[targetIdx].memberId;
    }

    return SplitCalculationResult(
      splits: rawSplits,
      remainderAssignedTo: remainderRecipient,
      remainderAmount: remainder,
    );
  }

  static CycleLedgerMetrics computeCycleMetrics({
    required Cycle? cycle,
    required List<WorkspaceMember> members,
    required List<LedgerTransaction> transactions,
  }) {
    final activeMembers = members.where((m) => m.status != 'MERGED').toList();
    final posMap = <String, MemberNetPosition>{
      for (final m in activeMembers)
        m.id: MemberNetPosition(
          memberId: m.id,
          displayName: m.displayName,
          memberKind: m.memberKind,
          defaultWeight: m.defaultWeight,
          sponsoredByMemberId: m.sponsoredByMemberId,
        ),
    };

    final cycleTxs = cycle != null
        ? transactions.where((t) => t.cycleId == cycle.id).toList()
        : transactions;

    final pendingTxs = cycleTxs.where((t) => t.status == 'PENDING').toList();
    final approvedTxs = cycleTxs.where((t) => t.status == 'APPROVED').toList();

    final openingPool = cycle?.openingPoolBalance ?? 0;
    var poolBalance = openingPool;
    var totalContributions = 0;
    var totalExpenses = 0;
    var carryOverInMemberNet = 0;

    final settledByAdvanceId = <String, int>{};
    for (final tx in approvedTxs) {
      if (tx.txType == 'SETTLE_ADVANCE' && tx.parentTransactionId.isNotEmpty) {
        settledByAdvanceId[tx.parentTransactionId] =
            (settledByAdvanceId[tx.parentTransactionId] ?? 0) + tx.baseAmount;
      }
    }

    final approvedById = {for (final t in approvedTxs) t.id: t};
    final unsettledAdvanceTxs = <LedgerTransaction>[];

    for (final tx in approvedTxs) {
      final payerId = resolveMemberId(tx.payerMemberId, members);

      if (tx.txType == 'CONTRIBUTION') {
        poolBalance += tx.baseAmount;
        totalContributions += tx.baseAmount;
        posMap[payerId]?.contributionsPaid += tx.baseAmount;
      } else if (tx.txType == 'EXPENSE') {
        totalExpenses += tx.baseAmount;
        if (payerId == kSystemPoolId) {
          poolBalance -= tx.baseAmount;
        } else {
          posMap[payerId]?.p2pExpensesPaid += tx.baseAmount;
        }
        for (final sp in tx.splits) {
          final sid = resolveMemberId(sp.memberId, members);
          posMap[sid]?.expenseShares += sp.amount;
        }
      } else if (tx.txType == 'ADVANCE') {
        poolBalance -= tx.baseAmount;
        final cleared = settledByAdvanceId[tx.id] ?? 0;
        if (max(0, tx.baseAmount - cleared) > 0) {
          unsettledAdvanceTxs.add(tx);
        }
        final beneficiaryId = tx.splits.isNotEmpty
            ? resolveMemberId(tx.splits.first.memberId, members)
            : payerId;
        posMap[beneficiaryId]?.unsettledAdvances += tx.baseAmount;
      } else if (tx.txType == 'SETTLE_ADVANCE') {
        totalExpenses += tx.baseAmount;
        posMap[payerId]?.unsettledAdvances -= tx.baseAmount;
        for (final sp in tx.splits) {
          final sid = resolveMemberId(sp.memberId, members);
          posMap[sid]?.expenseShares += sp.amount;
        }
      } else if (tx.txType == 'REFUND') {
        final parentTx = tx.parentTransactionId.isNotEmpty
            ? approvedById[tx.parentTransactionId]
            : null;
        if (parentTx?.txType == 'CONTRIBUTION') {
          poolBalance -= tx.baseAmount;
          totalContributions -= tx.baseAmount;
          posMap[payerId]?.contributionsPaid -= tx.baseAmount;
        } else {
          totalExpenses -= tx.baseAmount;
          if (payerId == kSystemPoolId) {
            poolBalance += tx.baseAmount;
          } else {
            posMap[payerId]?.p2pExpensesPaid -= tx.baseAmount;
          }
          for (final sp in tx.splits) {
            final sid = resolveMemberId(sp.memberId, members);
            posMap[sid]?.expenseShares -= sp.amount;
          }
        }
      } else if (tx.txType == 'TRANSFER') {
        if (tx.transferTag == 'CARRY_OVER_OUT') {
          if (cycle != null) poolBalance -= tx.baseAmount;
        } else if (tx.transferTag == 'CARRY_OVER_IN') {
          final isInterCycleRollover =
              tx.title.startsWith('Kết chuyển số dư thành viên') ||
                  tx.title.startsWith('Nhận kết chuyển đầu kỳ');
          if (cycle != null || !isInterCycleRollover) {
            for (final sp in tx.splits) {
              final sid = resolveMemberId(sp.memberId, members);
              final rec = posMap[sid];
              if (rec != null) {
                carryOverInMemberNet += sp.amount;
                if (sp.amount >= 0) {
                  rec.contributionsPaid += sp.amount;
                } else {
                  rec.expenseShares += sp.amount.abs();
                }
              }
            }
          }
        }
      }
    }

    var sumNet = 0;
    var totalAdvancesOutstanding = 0;
    final memberPositions = <MemberNetPosition>[];

    for (final pos in posMap.values) {
      pos.netPosition = pos.contributionsPaid +
          pos.p2pExpensesPaid -
          (pos.expenseShares + pos.unsettledAdvances);
      sumNet += pos.netPosition;
      if (pos.unsettledAdvances > 0) {
        totalAdvancesOutstanding += pos.unsettledAdvances;
      }
      memberPositions.add(pos);
    }

    final poolOperationalDelta = poolBalance - openingPool;
    final invariantDiff =
        (sumNet - carryOverInMemberNet) - poolOperationalDelta;

    return CycleLedgerMetrics(
      poolBalance: poolBalance,
      openingPoolBalance: openingPool,
      totalContributions: totalContributions,
      totalExpenses: totalExpenses,
      totalAdvancesOutstanding: totalAdvancesOutstanding,
      memberPositions: memberPositions,
      sumNetPositions: sumNet,
      invariantDiff: invariantDiff,
      unsettledAdvanceTxs: unsettledAdvanceTxs,
      pendingTxs: pendingTxs,
    );
  }

  static ({
    Map<String, FundBalance> fundBalances,
    Map<String, int> accountBalances,
  }) computeFundAndAccountBalances({
    required List<Fund> funds,
    required List<PaymentAccount> accounts,
    required List<LedgerTransaction> transactions,
  }) {
    final totalOpening =
        accounts.fold<int>(0, (sum, a) => sum + a.openingBalance);
    final fundBalances = <String, FundBalance>{};
    for (var i = 0; i < funds.length; i++) {
      final f = funds[i];
      fundBalances[f.id] = FundBalance(
        balance: funds.length == 1 && i == 0 ? totalOpening : 0,
      );
    }
    final accountBalances = <String, int>{
      for (final a in accounts) a.id: a.openingBalance,
    };

    final approvedById = {
      for (final t in transactions.where((t) => t.status == 'APPROVED'))
        t.id: t,
    };

    for (final tx in transactions) {
      if (tx.status != 'APPROVED') continue;
      final f = fundBalances[tx.fundId];

      if (tx.txType == 'CONTRIBUTION') {
        if (f != null) {
          f.inflow += tx.baseAmount;
          f.balance += tx.baseAmount;
        }
        if (accountBalances.containsKey(tx.paymentAccountId)) {
          accountBalances[tx.paymentAccountId] =
              accountBalances[tx.paymentAccountId]! + tx.baseAmount;
        }
      } else if (tx.txType == 'EXPENSE') {
        if (f != null) {
          f.outflow += tx.baseAmount;
          if (tx.payerMemberId == kSystemPoolId) {
            f.balance -= tx.baseAmount;
          }
        }
        if (tx.payerMemberId == kSystemPoolId &&
            accountBalances.containsKey(tx.paymentAccountId)) {
          accountBalances[tx.paymentAccountId] =
              accountBalances[tx.paymentAccountId]! - tx.baseAmount;
        }
      } else if (tx.txType == 'ADVANCE') {
        if (accountBalances.containsKey(tx.paymentAccountId)) {
          accountBalances[tx.paymentAccountId] =
              accountBalances[tx.paymentAccountId]! - tx.baseAmount;
        }
      } else if (tx.txType == 'SETTLE_ADVANCE') {
        if (f != null) {
          f.outflow += tx.baseAmount;
          f.balance -= tx.baseAmount;
        }
      } else if (tx.txType == 'REFUND') {
        final parentTx = tx.parentTransactionId.isNotEmpty
            ? approvedById[tx.parentTransactionId]
            : null;
        if (parentTx?.txType == 'CONTRIBUTION') {
          if (f != null) {
            f.inflow -= tx.baseAmount;
            f.balance -= tx.baseAmount;
          }
          if (accountBalances.containsKey(tx.paymentAccountId)) {
            accountBalances[tx.paymentAccountId] =
                accountBalances[tx.paymentAccountId]! - tx.baseAmount;
          }
        } else {
          if (f != null) {
            f.inflow += tx.baseAmount;
            if (tx.payerMemberId == kSystemPoolId) {
              f.balance += tx.baseAmount;
            }
          }
          if (tx.payerMemberId == kSystemPoolId &&
              accountBalances.containsKey(tx.paymentAccountId)) {
            accountBalances[tx.paymentAccountId] =
                accountBalances[tx.paymentAccountId]! + tx.baseAmount;
          }
        }
      } else if (tx.txType == 'TRANSFER') {
        if (tx.fundId.isNotEmpty &&
            tx.toFundId.isNotEmpty &&
            tx.fundId != tx.toFundId) {
          final fromF = fundBalances[tx.fundId];
          final toF = fundBalances[tx.toFundId];
          if (fromF != null) {
            fromF.outflow += tx.baseAmount;
            fromF.balance -= tx.baseAmount;
          }
          if (toF != null) {
            toF.inflow += tx.baseAmount;
            toF.balance += tx.baseAmount;
          }
        }
        if (tx.paymentAccountId.isNotEmpty &&
            tx.toPaymentAccountId.isNotEmpty &&
            tx.paymentAccountId != tx.toPaymentAccountId) {
          if (accountBalances.containsKey(tx.paymentAccountId)) {
            accountBalances[tx.paymentAccountId] =
                accountBalances[tx.paymentAccountId]! - tx.baseAmount;
          }
          if (accountBalances.containsKey(tx.toPaymentAccountId)) {
            accountBalances[tx.toPaymentAccountId] =
                accountBalances[tx.toPaymentAccountId]! + tx.baseAmount;
          }
        }
      }
    }

    return (fundBalances: fundBalances, accountBalances: accountBalances);
  }

  static List<ComputedTransfer> computeSettlementPlan({
    required List<MemberNetPosition> positions,
    required int poolBalance,
    required String algorithm, // POOL_SETTLEMENT | P2P_MIN_TRANSFERS
    required String billingMode, // SEPARATE | ROLLUP
  }) {
    final effectiveMap = <String, int>{};
    for (final p in positions) {
      var targetId = p.memberId;
      if (billingMode == 'ROLLUP' &&
          p.memberKind != 'REAL' &&
          p.sponsoredByMemberId.isNotEmpty) {
        targetId = p.sponsoredByMemberId;
      }
      effectiveMap[targetId] = (effectiveMap[targetId] ?? 0) + p.netPosition;
    }

    final transfers = <ComputedTransfer>[];

    if (algorithm == 'POOL_SETTLEMENT') {
      for (final entry in effectiveMap.entries) {
        if (entry.value < 0) {
          transfers.add(ComputedTransfer(
            fromMemberId: entry.key,
            toMemberId: kSystemPoolId,
            amount: entry.value.abs(),
            billingMode: billingMode,
            algorithm: algorithm,
            note: 'Nộp bổ sung bù thâm hụt vào Quỹ chung',
          ));
        } else if (entry.value > 0) {
          transfers.add(ComputedTransfer(
            fromMemberId: kSystemPoolId,
            toMemberId: entry.key,
            amount: entry.value,
            billingMode: billingMode,
            algorithm: algorithm,
            note: 'Hoàn trả số dư từ Quỹ chung',
          ));
        }
      }
      return transfers;
    }

    final debtors = <({String id, int amount})>[];
    final creditors = <({String id, int amount})>[];

    for (final entry in effectiveMap.entries) {
      if (entry.value < 0) {
        debtors.add((id: entry.key, amount: entry.value.abs()));
      } else if (entry.value > 0) {
        creditors.add((id: entry.key, amount: entry.value));
      }
    }

    if (poolBalance > 0) {
      debtors.add((id: kSystemPoolId, amount: poolBalance));
    } else if (poolBalance < 0) {
      creditors.add((id: kSystemPoolId, amount: poolBalance.abs()));
    }

    debtors.sort((a, b) {
      final c = b.amount.compareTo(a.amount);
      return c != 0 ? c : a.id.compareTo(b.id);
    });
    creditors.sort((a, b) {
      final c = b.amount.compareTo(a.amount);
      return c != 0 ? c : a.id.compareTo(b.id);
    });

    final dAmt = debtors.map((e) => e.amount).toList();
    final cAmt = creditors.map((e) => e.amount).toList();
    var i = 0;
    var j = 0;
    while (i < debtors.length && j < creditors.length) {
      final transferAmt = min(dAmt[i], cAmt[j]);
      if (transferAmt > 0) {
        transfers.add(ComputedTransfer(
          fromMemberId: debtors[i].id,
          toMemberId: creditors[j].id,
          amount: transferAmt,
          billingMode: billingMode,
          algorithm: 'P2P_MIN_TRANSFERS',
          note: debtors[i].id == kSystemPoolId
              ? 'Chi trả từ Quỹ chung'
              : 'Thanh toán trực tiếp P2P tối giản',
        ));
      }
      dAmt[i] -= transferAmt;
      cAmt[j] -= transferAmt;
      if (dAmt[i] == 0) i++;
      if (cAmt[j] == 0) j++;
    }
    return transfers;
  }
}
