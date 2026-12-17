import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  computeCycleMetrics,
  computeUnpaidContributionSummary,
} from '../../src/core/ledgerMath.ts';
import {
  buildPersonalMemberMessage,
  buildReminderMessage,
  ShareMemberItem,
} from '../../src/core/shareTemplates.ts';
import {
  ContributionRequest,
  Cycle,
  LedgerTransaction,
  SYSTEM_POOL_ID,
} from '../../src/types/ledger.ts';
import { postLedgerTransaction } from '../../src/services/ledger/transactionService.ts';
import {
  issueContributionCall,
  markContributionRequestStatus,
} from '../../src/services/ledger/recurringAndCollectionService.ts';
import { executeInterCycleRollover } from '../../src/services/ledger/cycleAndSettlementService.ts';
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

describe('Matrix Chain 3: Cycle 1 Unpaid Rounds & Pool -> Rollover -> Cycle 2 Reminders & Locks', () => {
  it('carries pool balance & unpaid contribution requests into Cycle 2, locks Cycle 1, and prioritizes prior debt in reminders', async () => {
    const scenario = seedWorkspaceScenario({
      workspaceId: 'ws_chain_3',
      mode: 'GROUP',
      settlementMode: 'POOL_ONLY',
      rolloverMode: 'FULL_ROLLOVER',
      cycleStatus: 'OPEN',
    });
    const { workspace, cycle: cycle1, fund, account, owner, member } = scenario;
    const activeMembers = [owner, member];

    // Step 1: Cycle 1 has 500k contribution from An, 200k expense -> Pool = 300k
    await postLedgerTransaction({
      workspace,
      cycle: cycle1,
      fundId: fund.id,
      paymentAccountId: account.id,
      actorMember: owner,
      txType: 'CONTRIBUTION',
      title: 'An đóng quỹ T12',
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
      cycle: cycle1,
      fundId: fund.id,
      paymentAccountId: account.id,
      actorMember: owner,
      txType: 'EXPENSE',
      title: 'Chi nước uống',
      payerMemberId: SYSTEM_POOL_ID,
      originalAmount: 200_000,
      originalCurrency: 'VND',
      exchangeRate: 1,
      baseAmount: 200_000,
      splitMode: 'EQUAL',
      splits: [
        { member_id: owner.id, weight: 1, amount: 100_000 },
        { member_id: member.id, weight: 1, amount: 100_000 },
      ],
    });

    // Issue Round 1 (300k) -> An pays, Dũng does NOT pay (still owes 300k)
    await issueContributionCall({
      workspace,
      cycle: cycle1,
      fundId: fund.id,
      kind: 'FIXED_QUOTA',
      title: 'Quỹ tháng 12',
      baseQuotaAmount: 300_000,
      multiplyByWeight: false,
      dueDate: '2026-12-15',
      members: activeMembers,
      actor: owner,
    });
    const reqs1 = listCollectionDocs<ContributionRequest>(
      `workspaces/${workspace.id}/contribution_requests`,
    );
    const anReq = reqs1.find((r) => r.member_id === owner.id)!;
    await markContributionRequestStatus({
      workspace,
      cycle: cycle1,
      req: anReq,
      newStatus: 'PAID',
      paymentAccountId: account.id,
      actor: owner,
    });

    // Total pool at end of Cycle 1: 500k + 300k - 200k = 600k
    const txsC1 = listCollectionDocs<LedgerTransaction>(`workspaces/${workspace.id}/transactions`);
    const metricsC1 = computeCycleMetrics(cycle1, activeMembers, txsC1);
    expect(metricsC1.pool_balance).toBe(600_000);

    // Step 2: Execute Rollover to Cycle 2
    const cycle2 = await executeInterCycleRollover({
      workspace,
      sourceCycle: cycle1,
      nextCycleName: 'Kỳ Tháng 01/2027',
      nextCycleCode: 'CK202701',
      rolloverMode: 'FULL_ROLLOVER',
      exitingMemberIds: [],
      members: activeMembers,
      transactions: txsC1,
      settlementItems: [],
      defaultFundId: fund.id,
      defaultAccountId: account.id,
      actor: owner,
      contributionRequests: listCollectionDocs<ContributionRequest>(
        `workspaces/${workspace.id}/contribution_requests`,
      ),
    });

    // Cycle 1 is now CLOSED and blocks any new ledger transactions
    const closedCycle1 = getStoredDoc<Cycle>(`workspaces/${workspace.id}/cycles/${cycle1.id}`)!;
    expect(closedCycle1.status).toBe('CLOSED');
    await expect(
      postLedgerTransaction({
        workspace,
        cycle: closedCycle1,
        fundId: fund.id,
        paymentAccountId: account.id,
        actorMember: owner,
        txType: 'CONTRIBUTION',
        title: 'Ghi chui vào kỳ đã đóng',
        payerMemberId: owner.id,
        originalAmount: 50_000,
        originalCurrency: 'VND',
        exchangeRate: 1,
        baseAmount: 50_000,
        splitMode: 'NONE',
        splits: [],
      }),
    ).rejects.toThrow();

    // Cycle 2 has opening_pool_balance = 600k and Dũng's unpaid request carried with carried_from_cycle_id
    expect(cycle2.status).toBe('OPEN');
    expect(cycle2.opening_pool_balance).toBe(600_000);
    const allTxs = listCollectionDocs<LedgerTransaction>(`workspaces/${workspace.id}/transactions`);
    const c2Txs = allTxs.filter((tx) => tx.cycle_id === cycle2.id);
    const metricsC2 = computeCycleMetrics(cycle2, activeMembers, c2Txs);
    expect(metricsC2.pool_balance).toBe(600_000);

    // Step 3: Issue new contribution round in Cycle 2 (200k) -> Dũng now has carried round (300k) + new round (200k)
    const reqsBeforeC2Call = listCollectionDocs<ContributionRequest>(
      `workspaces/${workspace.id}/contribution_requests`,
    );
    await issueContributionCall({
      workspace,
      cycle: cycle2,
      fundId: fund.id,
      kind: 'FIXED_QUOTA',
      title: 'Quỹ tháng 01',
      baseQuotaAmount: 200_000,
      multiplyByWeight: false,
      dueDate: '2027-01-10',
      members: activeMembers,
      existingRequests: reqsBeforeC2Call,
      actor: owner,
    });

    const reqsAll = listCollectionDocs<ContributionRequest>(
      `workspaces/${workspace.id}/contribution_requests`,
    );
    const unpaidC2 = computeUnpaidContributionSummary({
      cycle: cycle2,
      members: activeMembers,
      contributionRequests: reqsAll,
    });
    const dungSummary = unpaidC2.get(member.id)!;

    expect(dungSummary.unpaidAmount).toBe(500_000);
    expect(dungSummary.items).toHaveLength(2);
    // Carried request from Cycle 1 MUST come first
    expect(dungSummary.items[0].carriedFromCycleId).toBe(cycle1.id);
    expect(dungSummary.items[0].title).toBe('Quỹ tháng 12');
    expect(dungSummary.items[1].carriedFromCycleId).toBeUndefined();
    expect(dungSummary.items[1].title).toBe('Quỹ tháng 01');

    // Step 4: Reminder messages in Cycle 2 clearly name Cycle 1 on the carried debt
    const cycleNameMap = new Map([
      [cycle1.id, cycle1.name],
      [cycle2.id, cycle2.name],
    ]);
    const shareMember: ShareMemberItem = {
      member_id: member.id,
      display_name: member.display_name,
      contributions_paid: 0,
      p2p_paid: 0,
      expense_shares: 0,
      net_position: metricsC2.member_positions.find((p) => p.member_id === member.id)?.net_position ?? 0,
      unpaid_contribution_due: dungSummary.unpaidAmount,
      unpaid_contribution_items: dungSummary.items.map((it) => ({
        title: it.title,
        remaining_amount: it.remainingAmount,
        reference_code: it.referenceCode,
        carried_from_cycle_name: it.carriedFromCycleId
          ? cycleNameMap.get(it.carriedFromCycleId)
          : undefined,
      })),
      reference_code: dungSummary.referenceCode,
    };

    const groupMsgVi = buildReminderMessage({
      workspaceName: workspace.name,
      cycleName: cycle2.name,
      cycleStatus: cycle2.status,
      currency: workspace.base_currency,
      members: [shareMember],
      publicUrl: `https://fundhub.cc/p/${cycle2.public_token}`,
      lang: 'vi',
    });
    expect(groupMsgVi).toContain('Quỹ tháng 12 (nợ từ Kỳ Tháng 12/2026): 300.000');
    expect(groupMsgVi).toContain('Quỹ tháng 01: 200.000');

    const personalMsgEn = buildPersonalMemberMessage({
      workspaceName: workspace.name,
      cycleName: cycle2.name,
      cycleStatus: cycle2.status,
      currency: workspace.base_currency,
      member: shareMember,
      personalUrl: `https://fundhub.cc/p/${cycle2.public_token}`,
      lang: 'en',
    });
    expect(personalMsgEn).toContain('Quỹ tháng 12 (carried from Kỳ Tháng 12/2026): 300.000');
    expect(personalMsgEn).toContain('Quỹ tháng 01: 200.000');
  });
});
