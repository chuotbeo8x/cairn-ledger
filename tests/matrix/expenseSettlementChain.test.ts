import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  calculateSplits,
  computeCycleFundAndAccountDeltas,
  computeCycleMetrics,
  computeSettlementPlan,
} from '../../src/core/ledgerMath.ts';
import { LedgerTransaction, SettlementItem, SYSTEM_POOL_ID } from '../../src/types/ledger.ts';
import {
  postLedgerTransaction,
  reviewPendingTransaction,
} from '../../src/services/ledger/transactionService.ts';
import {
  confirmSettlementItemPaid,
  transitionCycleState,
} from '../../src/services/ledger/cycleAndSettlementService.ts';
import {
  getStoredDoc,
  listCollectionDocs,
  putStoredDoc,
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

describe('Matrix Chain 2: Weighted Expense -> Approval (Maker-Checker) -> Reversal -> Settlement', () => {
  it('maintains balance invariants from pending expense through approval, reversal, and paid settlement', async () => {
    const scenario = seedWorkspaceScenario({
      workspaceId: 'ws_chain_2',
      mode: 'ORGANIZATION',
      settlementMode: 'POOL_ONLY',
      approvalRequired: true,
      cycleStatus: 'OPEN',
    });
    const { workspace, cycle, fund, account, owner, approver, member } = scenario;

    // Give Bình/Chi/Dũng weights: owner=1, approver=1, member=2 -> total 4
    const weightedOwner = { ...owner, default_weight: 1 };
    const weightedApprover = { ...approver, default_weight: 1 };
    const weightedMember = { ...member, default_weight: 2 };
    const activeSet = [weightedOwner, weightedApprover, weightedMember];
    for (const m of activeSet) {
      putStoredDoc(`workspaces/${workspace.id}/members/${m.id}`, m);
    }

    // Seed initial contributions: Owner 500k, Approver 500k -> Pool = 1,000,000
    await postLedgerTransaction({
      workspace,
      cycle,
      fundId: fund.id,
      paymentAccountId: account.id,
      actorMember: owner,
      txType: 'CONTRIBUTION',
      title: 'An đóng quỹ',
      payerMemberId: owner.id,
      originalAmount: 500_000,
      originalCurrency: 'VND',
      exchangeRate: 1,
      baseAmount: 500_000,
      splitMode: 'NONE',
      splits: [],
    });
    await postLedgerTransaction({
      workspace,
      cycle,
      fundId: fund.id,
      paymentAccountId: account.id,
      actorMember: owner,
      txType: 'CONTRIBUTION',
      title: 'Chi đóng quỹ',
      payerMemberId: approver.id,
      originalAmount: 500_000,
      originalCurrency: 'VND',
      exchangeRate: 1,
      baseAmount: 500_000,
      splitMode: 'NONE',
      splits: [],
    });

    // Step 1: Member posts weighted EXPENSE of 400k -> splits [100k, 100k, 200k], status = PENDING
    const { splits: splits400 } = calculateSplits({
      baseAmount: 400_000,
      mode: 'WEIGHTED',
      payerMemberId: SYSTEM_POOL_ID,
      beneficiaries: activeSet.map((m) => ({ member_id: m.id, weight: m.default_weight })),
    });
    const pendingExpense = await postLedgerTransaction({
      workspace,
      cycle,
      fundId: fund.id,
      paymentAccountId: account.id,
      actorMember: weightedMember,
      txType: 'EXPENSE',
      title: 'Mua văn phòng phẩm',
      payerMemberId: SYSTEM_POOL_ID,
      originalAmount: 400_000,
      originalCurrency: 'VND',
      exchangeRate: 1,
      baseAmount: 400_000,
      splitMode: 'WEIGHTED',
      splits: splits400,
    });
    expect(pendingExpense.status).toBe('PENDING');

    // While PENDING, pool remains 1,000,000 and cannot transition to SETTLING
    let txs = listCollectionDocs<LedgerTransaction>(`workspaces/${workspace.id}/transactions`);
    let metrics = computeCycleMetrics(cycle, activeSet, txs);
    expect(metrics.pool_balance).toBe(1_000_000);
    expect(metrics.total_expenses).toBe(0);

    // Step 2: Member cannot self-approve; Approver approves
    await expect(
      reviewPendingTransaction({
        workspaceId: workspace.id,
        workspace,
        tx: pendingExpense,
        decision: 'APPROVED',
        approver: weightedMember,
      }),
    ).rejects.toThrow();

    await reviewPendingTransaction({
      workspaceId: workspace.id,
      workspace,
      tx: pendingExpense,
      decision: 'APPROVED',
      approver: weightedApprover,
    });

    txs = listCollectionDocs<LedgerTransaction>(`workspaces/${workspace.id}/transactions`);
    metrics = computeCycleMetrics(cycle, activeSet, txs);
    // Pool = 1,000,000 - 400,000 = 600,000
    expect(metrics.pool_balance).toBe(600_000);
    expect(metrics.total_expenses).toBe(400_000);
    // Member Dũng: paid 0, share 200k -> net_position = -200,000
    expect(metrics.member_positions.find((p) => p.member_id === member.id)?.net_position).toBe(-200_000);

    // Step 3: Post 200k over-recorded expense, approve, then reverse via parent-capped REFUND
    const { splits: splits200 } = calculateSplits({
      baseAmount: 200_000,
      mode: 'EQUAL',
      payerMemberId: SYSTEM_POOL_ID,
      beneficiaries: activeSet.map((m) => ({ member_id: m.id, weight: m.default_weight })),
    });
    const duplicateExpense = await postLedgerTransaction({
      workspace,
      cycle,
      fundId: fund.id,
      paymentAccountId: account.id,
      actorMember: owner,
      txType: 'EXPENSE',
      title: 'Chi nhầm cần hoàn tác',
      payerMemberId: SYSTEM_POOL_ID,
      originalAmount: 200_000,
      originalCurrency: 'VND',
      exchangeRate: 1,
      baseAmount: 200_000,
      splitMode: 'EQUAL',
      splits: splits200,
    });
    await reviewPendingTransaction({
      workspaceId: workspace.id,
      workspace,
      tx: duplicateExpense,
      decision: 'APPROVED',
      approver: weightedApprover,
    });

    const reversalTx = await postLedgerTransaction({
      workspace,
      cycle,
      fundId: fund.id,
      paymentAccountId: account.id,
      actorMember: owner,
      txType: 'REFUND',
      title: 'Hoàn tác chi nhầm',
      parentTransactionId: duplicateExpense.id,
      payerMemberId: SYSTEM_POOL_ID,
      originalAmount: 200_000,
      originalCurrency: 'VND',
      exchangeRate: 1,
      baseAmount: 200_000,
      splitMode: 'EQUAL',
      splits: duplicateExpense.splits,
      forceApproved: true,
    });
    expect(reversalTx.status).toBe('APPROVED');

    // Second reversal on the same parent exceeds 100% cap and must throw
    const { splits: splits100 } = calculateSplits({
      baseAmount: 100_000,
      mode: 'EQUAL',
      payerMemberId: SYSTEM_POOL_ID,
      beneficiaries: activeSet.map((m) => ({ member_id: m.id, weight: m.default_weight })),
    });
    await expect(
      postLedgerTransaction({
        workspace,
        cycle,
        fundId: fund.id,
        paymentAccountId: account.id,
        actorMember: owner,
        txType: 'REFUND',
        title: 'Hoàn tác lần 2 (lỗi)',
        parentTransactionId: duplicateExpense.id,
        payerMemberId: SYSTEM_POOL_ID,
        originalAmount: 100_000,
        originalCurrency: 'VND',
        exchangeRate: 1,
        baseAmount: 100_000,
        splitMode: 'EQUAL',
        splits: splits100,
        forceApproved: true,
      }),
    ).rejects.toThrow();

    // After full reversal, net fund & pool balance restore to 600,000
    txs = listCollectionDocs<LedgerTransaction>(`workspaces/${workspace.id}/transactions`);
    metrics = computeCycleMetrics(cycle, activeSet, txs);
    expect(metrics.pool_balance).toBe(600_000);
    const deltas = computeCycleFundAndAccountDeltas(txs);
    expect(deltas.fundDeltas[fund.id]?.balance).toBe(600_000);
    expect(deltas.accountDeltas[account.id]).toBe(600_000);

    // Step 4: Transition to SETTLING -> generate settlement items -> confirm Dũng pays 200k to pool
    const plan = computeSettlementPlan({
      positions: metrics.member_positions,
      poolBalance: metrics.pool_balance,
      algorithm: 'POOL_SETTLEMENT',
      billingMode: 'SEPARATE',
      members: activeSet,
    });
    expect(plan.some((p) => p.from_member_id === member.id && p.amount === 200_000)).toBe(true);

    await transitionCycleState({
      workspace,
      cycle,
      targetStatus: 'SETTLING',
      members: activeSet,
      transactions: txs,
      actor: owner,
    });
    const settlingCycle = getStoredDoc<typeof cycle>(`workspaces/${workspace.id}/cycles/${cycle.id}`)!;
    expect(settlingCycle.status).toBe('SETTLING');

    const stlItems = listCollectionDocs<SettlementItem>(`workspaces/${workspace.id}/settlement_items`);
    const dungDebtItem = stlItems.find((s) => s.from_member_id === member.id)!;
    expect(dungDebtItem.amount).toBe(200_000);

    await confirmSettlementItemPaid(workspace.id, dungDebtItem, owner, {
      workspace,
      cycle: settlingCycle,
      members: activeSet,
      transactions: txs,
      defaultFundId: fund.id,
      defaultAccountId: account.id,
    });

    const txsAfterPay = listCollectionDocs<LedgerTransaction>(`workspaces/${workspace.id}/transactions`);
    const metricsAfterPay = computeCycleMetrics(settlingCycle, activeSet, txsAfterPay);
    // Dũng's net_position moves from -200k to 0; Pool becomes 600k + 200k = 800k
    expect(metricsAfterPay.member_positions.find((p) => p.member_id === member.id)?.net_position).toBe(0);
    expect(metricsAfterPay.pool_balance).toBe(800_000);
  });
});
