import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  computeCycleMetrics,
  computeSettlementPlan,
} from '../../src/core/ledgerMath.ts';
import {
  LedgerTransaction,
  OverdueDebt,
  SYSTEM_POOL_ID,
} from '../../src/types/ledger.ts';
import {
  postLedgerTransaction,
  reviewPendingTransaction,
} from '../../src/services/ledger/transactionService.ts';
import {
  executeInterCycleRollover,
  settleOverdueDebt,
} from '../../src/services/ledger/cycleAndSettlementService.ts';
import {
  getStoredDoc,
  listCollectionDocs,
  resetMatrixStore,
  seedWorkspaceScenario,
} from './matrixHarness.ts';

vi.mock('firebase/firestore', async () => {
  const harness = await import('./matrixHarness.ts');
  return harness.createFirestoreMockExports();
});

vi.mock('../../src/lib/firebase.ts', async () => {
  const harness = await import('./matrixHarness.ts');
  return harness.createFirebaseLibMockExports();
});

beforeEach(() => {
  resetMatrixStore();
});

describe('Matrix Chain 8: Exiting Debtor Overdue Recovery & Multi-Currency / Advance Maker-Checker', () => {
  it('Case A: records exiting debtor as OPEN overdue_debt without duplicate carrySplits, then recovers & clears cleanly in Cycle 2', async () => {
    const { workspace, cycle: cycle1, fund, account, owner, member } = seedWorkspaceScenario({
      workspaceId: 'ws_chain_8a',
      mode: 'GROUP',
      settlementMode: 'POOL_ONLY',
      rolloverMode: 'FULL_ROLLOVER',
      cycleStatus: 'OPEN',
    });
    const pair = [owner, member];

    // An pays 600k; expense 600k split equally 300k/300k -> Pool = 0, An = +300k, B (member) = -300k
    await postLedgerTransaction({
      workspace,
      cycle: cycle1,
      fundId: fund.id,
      paymentAccountId: account.id,
      actorMember: owner,
      txType: 'CONTRIBUTION',
      title: 'An ứng quỹ',
      payerMemberId: owner.id,
      originalAmount: 600_000,
      originalCurrency: 'VND',
      exchangeRate: 1,
      baseAmount: 600_000,
      splitMode: 'NONE',
      splits: [],
    });
    await postLedgerTransaction({
      workspace,
      cycle: cycle1,
      fundId: fund.id,
      paymentAccountId: account.id,
      actorMember: owner,
      txType: 'EXPENSE',
      title: 'Chi nhóm kỳ 1',
      payerMemberId: SYSTEM_POOL_ID,
      originalAmount: 600_000,
      originalCurrency: 'VND',
      exchangeRate: 1,
      baseAmount: 600_000,
      splitMode: 'EQUAL',
      splits: [
        { member_id: owner.id, weight: 1, amount: 300_000 },
        { member_id: member.id, weight: 1, amount: 300_000 },
      ],
    });

    const txsC1 = listCollectionDocs<LedgerTransaction>(
      `workspaces/${workspace.id}/transactions`,
    );
    const metricsC1 = computeCycleMetrics(cycle1, pair, txsC1);
    expect(metricsC1.pool_balance).toBe(0);
    expect(metricsC1.member_positions.find((p) => p.member_id === member.id)?.net_position).toBe(
      -300_000,
    );

    // Rollover to Cycle 2 with member exiting -> creates OPEN overdue_debt and excludes member from CARRY_OVER_IN splits
    const cycle2 = await executeInterCycleRollover({
      workspace,
      sourceCycle: cycle1,
      nextCycleName: 'Kỳ Tháng 01/2027',
      nextCycleCode: 'CK202701',
      rolloverMode: 'FULL_ROLLOVER',
      exitingMemberIds: [member.id],
      members: pair,
      transactions: txsC1,
      settlementItems: [],
      defaultFundId: fund.id,
      defaultAccountId: account.id,
      actor: owner,
      contributionRequests: [],
    });

    const debts = listCollectionDocs<OverdueDebt>(`workspaces/${workspace.id}/overdue_debts`);
    expect(debts).toHaveLength(1);
    const debtB = debts[0];
    expect(debtB.member_id).toBe(member.id);
    expect(debtB.amount).toBe(300_000);
    expect(debtB.status).toBe('OPEN');

    const c2TxsBefore = listCollectionDocs<LedgerTransaction>(
      `workspaces/${workspace.id}/transactions`,
    ).filter((t) => t.cycle_id === cycle2.id);
    const carryInTx = c2TxsBefore.find((t) => t.system_kind === 'ROLLOVER_IN')!;
    expect(carryInTx).toBeDefined();
    expect(carryInTx.splits.some((s) => s.member_id === member.id)).toBe(false);
    expect(carryInTx.splits.some((s) => s.member_id === owner.id)).toBe(true);

    // Settle overdue debt in Cycle 2 -> writes OVERDUE_DEBT_COLLECT + OVERDUE_DEBT_CLEAR, pool +300k, B net = 0
    await settleOverdueDebt(workspace.id, debtB, owner, {
      workspace,
      activeCycle: cycle2,
      fundId: fund.id,
      paymentAccountId: account.id,
    });

    const settledDebt = getStoredDoc<OverdueDebt>(
      `workspaces/${workspace.id}/overdue_debts/${debtB.id}`,
    )!;
    expect(settledDebt.status).toBe('SETTLED');

    const c2TxsAfter = listCollectionDocs<LedgerTransaction>(
      `workspaces/${workspace.id}/transactions`,
    ).filter((t) => t.cycle_id === cycle2.id);
    expect(c2TxsAfter.some((t) => t.system_kind === 'OVERDUE_DEBT_COLLECT')).toBe(true);
    expect(c2TxsAfter.some((t) => t.system_kind === 'OVERDUE_DEBT_CLEAR')).toBe(true);

    const metricsC2 = computeCycleMetrics(cycle2, pair, c2TxsAfter);
    expect(metricsC2.pool_balance).toBe(300_000);
    expect(metricsC2.member_positions.find((p) => p.member_id === member.id)?.net_position).toBe(0);
    expect(metricsC2.member_positions.find((p) => p.member_id === owner.id)?.net_position).toBe(
      300_000,
    );

    // Re-calling settleOverdueDebt is a clean no-op when passed SETTLED doc, and rejects stale OPEN doc
    await settleOverdueDebt(workspace.id, settledDebt, owner, {
      workspace,
      activeCycle: cycle2,
      fundId: fund.id,
      paymentAccountId: account.id,
    });
    await expect(
      settleOverdueDebt(workspace.id, debtB, owner, {
        workspace,
        activeCycle: cycle2,
        fundId: fund.id,
        paymentAccountId: account.id,
      }),
    ).rejects.toThrow(/tất toán trước đó/);

    const txCountAfterReplay = listCollectionDocs<LedgerTransaction>(
      `workspaces/${workspace.id}/transactions`,
    ).filter((t) => t.cycle_id === cycle2.id).length;
    expect(txCountAfterReplay).toBe(c2TxsAfter.length);
  });

  it('Case B: handles USD multi-currency expense & ADVANCE through Maker-Checker into balanced settlement plan', async () => {
    const { workspace, cycle, fund, account, owner, approver, member } = seedWorkspaceScenario({
      workspaceId: 'ws_chain_8b',
      mode: 'ORGANIZATION',
      settlementMode: 'POOL_ONLY',
      approvalRequired: true,
      cycleStatus: 'OPEN',
    });
    const pair = [owner, member];

    // Owner contributes 5,000,000 VND (auto-approved since CONTRIBUTION by OWNER in ORG)
    await postLedgerTransaction({
      workspace,
      cycle,
      fundId: fund.id,
      paymentAccountId: account.id,
      actorMember: owner,
      txType: 'CONTRIBUTION',
      title: 'Nạp ngân sách ban đầu',
      payerMemberId: owner.id,
      originalAmount: 5_000_000,
      originalCurrency: 'VND',
      exchangeRate: 1,
      baseAmount: 5_000_000,
      splitMode: 'NONE',
      splits: [],
    });

    // Member posts 100 USD expense (rate 25,000 -> 2,500,000 VND split equally) + 500,000 VND ADVANCE -> both PENDING
    const fxExpense = await postLedgerTransaction({
      workspace,
      cycle,
      fundId: fund.id,
      paymentAccountId: account.id,
      actorMember: member,
      txType: 'EXPENSE',
      title: 'Mua SaaS 100 USD',
      payerMemberId: SYSTEM_POOL_ID,
      originalAmount: 100,
      originalCurrency: 'USD',
      exchangeRate: 25_000,
      baseAmount: 2_500_000,
      splitMode: 'EQUAL',
      splits: [
        { member_id: owner.id, weight: 1, amount: 1_250_000 },
        { member_id: member.id, weight: 1, amount: 1_250_000 },
      ],
    });
    const advanceTx = await postLedgerTransaction({
      workspace,
      cycle,
      fundId: fund.id,
      paymentAccountId: account.id,
      actorMember: member,
      txType: 'ADVANCE',
      title: 'Tạm ứng công tác',
      payerMemberId: member.id,
      originalAmount: 500_000,
      originalCurrency: 'VND',
      exchangeRate: 1,
      baseAmount: 500_000,
      splitMode: 'EXACT_AMOUNT',
      splits: [{ member_id: member.id, weight: 1, amount: 500_000 }],
    });
    expect(fxExpense.status).toBe('PENDING');
    expect(advanceTx.status).toBe('PENDING');

    // Maker-Checker blocks self-approval
    await expect(
      reviewPendingTransaction({
        workspaceId: workspace.id,
        workspace,
        tx: fxExpense,
        decision: 'APPROVED',
        approver: member,
      }),
    ).rejects.toThrow();

    // Approver reviews both
    await reviewPendingTransaction({
      workspaceId: workspace.id,
      workspace,
      tx: fxExpense,
      decision: 'APPROVED',
      approver,
    });
    await reviewPendingTransaction({
      workspaceId: workspace.id,
      workspace,
      tx: advanceTx,
      decision: 'APPROVED',
      approver,
    });

    const allTxs = listCollectionDocs<LedgerTransaction>(
      `workspaces/${workspace.id}/transactions`,
    );
    const metrics = computeCycleMetrics(cycle, pair, allTxs);

    // 5,000,000 inflow - 2,500,000 USD->VND expense - 500,000 ADVANCE = 2,000,000 pool balance
    expect(metrics.total_expenses).toBe(2_500_000);
    expect(metrics.pool_balance).toBe(2_000_000);

    const ownerPos = metrics.member_positions.find((p) => p.member_id === owner.id)!;
    const memberPos = metrics.member_positions.find((p) => p.member_id === member.id)!;
    expect(ownerPos.net_position).toBe(3_750_000); // +5,000,000 - 1,250,000
    expect(memberPos.net_position).toBe(-1_750_000); // -(1,250,000 expense share + 500,000 unsettled advance)
    expect(memberPos.unsettled_advances).toBe(500_000);

    // Sum of net_position across members balances pool_balance cleanly
    const totalPositions = metrics.member_positions.reduce((sum, p) => sum + p.net_position, 0);
    expect(totalPositions).toBe(metrics.pool_balance);

    // Verify settlement plan captures member's full obligation without arithmetic drift
    const plan = computeSettlementPlan({
      positions: metrics.member_positions,
      poolBalance: metrics.pool_balance,
      algorithm: 'POOL_SETTLEMENT',
      billingMode: 'SEPARATE',
      members: pair,
    });
    expect(plan.some((item) => item.from_member_id === member.id && item.amount === 1_750_000)).toBe(
      true,
    );
  });
});
