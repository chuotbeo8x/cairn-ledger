import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildWorkspaceJsonExport } from '../../src/core/exportEngine.ts';
import {
  computeCycleMetrics,
  computeUnpaidContributionSummary,
  getMemberSubGroupIds,
} from '../../src/core/ledgerMath.ts';
import {
  ContributionRequest,
  Cycle,
  Fund,
  LedgerTransaction,
  PaymentAccount,
  SubGroup,
  SYSTEM_POOL_ID,
  Workspace,
  WorkspaceMember,
} from '../../src/types/ledger.ts';
import {
  addSubGroup,
  addWorkspaceMember,
} from '../../src/services/ledger/memberAndSubGroupService.ts';
import { postLedgerTransaction } from '../../src/services/ledger/transactionService.ts';
import {
  issueContributionCall,
  markContributionRequestStatus,
} from '../../src/services/ledger/recurringAndCollectionService.ts';
import { executeInterCycleRollover } from '../../src/services/ledger/cycleAndSettlementService.ts';
import {
  importNativeWorkspaceBundle,
  parseFundHubBackup,
} from '../../src/services/import/nativeBackupService.ts';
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

describe('Matrix Chain 5: Multi-Cycle + Multi-Group + Carried Debt Backup -> Atomic Restore Parity', () => {
  it('preserves sub_group_ids, carried_from_cycle_id, balances, and positions across export & restore', async () => {
    const { workspace, cycle: cycle1, fund, account, owner } = seedWorkspaceScenario({
      workspaceId: 'ws_src_parity',
      mode: 'GROUP',
      settlementMode: 'POOL_ONLY',
      rolloverMode: 'FULL_ROLLOVER',
      cycleStatus: 'OPEN',
    });

    // Add 2 sub-groups and member Lan belonging to BOTH sub-groups
    const sgS = await addSubGroup({
      workspaceId: workspace.id,
      workspace,
      name: 'Nhóm Sáng',
      kind: 'GROUP',
      leaderMemberId: owner.id,
      budgetCap: 0,
      memberIds: [],
      allMembers: [owner],
      actor: owner,
    });
    const sgT = await addSubGroup({
      workspaceId: workspace.id,
      workspace,
      name: 'Nhóm Tối',
      kind: 'GROUP',
      leaderMemberId: owner.id,
      budgetCap: 0,
      memberIds: [],
      allMembers: [owner],
      actor: owner,
    });
    const lan = await addWorkspaceMember({
      workspaceId: workspace.id,
      workspace,
      displayName: 'Lan Đa Nhóm',
      memberKind: 'VIRTUAL_INDIVIDUAL',
      baseRole: 'MEMBER',
      defaultWeight: 1.5,
      sponsoredByMemberId: owner.id,
      subGroupIds: [sgS.id, sgT.id],
      actor: owner,
    });

    const activePair = [owner, lan];

    await postLedgerTransaction({
      workspace,
      cycle: cycle1,
      fundId: fund.id,
      paymentAccountId: account.id,
      actorMember: owner,
      txType: 'CONTRIBUTION',
      title: 'An đóng trước',
      payerMemberId: owner.id,
      originalAmount: 900_000,
      originalCurrency: 'VND',
      exchangeRate: 1,
      baseAmount: 900_000,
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
      title: 'Chi hoạt động kỳ 1',
      payerMemberId: SYSTEM_POOL_ID,
      originalAmount: 300_000,
      originalCurrency: 'VND',
      exchangeRate: 1,
      baseAmount: 300_000,
      splitMode: 'WEIGHTED',
      splits: [
        { member_id: owner.id, weight: 1, amount: 120_000 },
        { member_id: lan.id, weight: 1.5, amount: 180_000 },
      ],
    });

    // Issue contribution call -> owner pays, lan stays unpaid -> rollover to Cycle 2
    await issueContributionCall({
      workspace,
      cycle: cycle1,
      fundId: fund.id,
      kind: 'FIXED_QUOTA',
      title: 'Đợt thu chuyển kỳ',
      baseQuotaAmount: 200_000,
      multiplyByWeight: false,
      dueDate: '2026-12-18',
      members: activePair,
      actor: owner,
    });
    const c1Reqs = listCollectionDocs<ContributionRequest>(
      `workspaces/${workspace.id}/contribution_requests`,
    );
    await markContributionRequestStatus({
      workspace,
      cycle: cycle1,
      req: c1Reqs.find((r) => r.member_id === owner.id)!,
      newStatus: 'PAID',
      paymentAccountId: account.id,
      actor: owner,
    });

    const cycle2 = await executeInterCycleRollover({
      workspace,
      sourceCycle: cycle1,
      nextCycleName: 'Kỳ 2 Sau Chốt',
      nextCycleCode: 'CK202701',
      rolloverMode: 'FULL_ROLLOVER',
      exitingMemberIds: [],
      members: activePair,
      transactions: listCollectionDocs<LedgerTransaction>(`workspaces/${workspace.id}/transactions`),
      settlementItems: [],
      defaultFundId: fund.id,
      defaultAccountId: account.id,
      actor: owner,
      contributionRequests: listCollectionDocs<ContributionRequest>(
        `workspaces/${workspace.id}/contribution_requests`,
      ),
    });

    const srcCycles = listCollectionDocs<Cycle>(`workspaces/${workspace.id}/cycles`);
    const srcMembers = listCollectionDocs<WorkspaceMember>(`workspaces/${workspace.id}/members`);
    const srcSubGroups = listCollectionDocs<SubGroup>(`workspaces/${workspace.id}/sub_groups`);
    const srcFunds = listCollectionDocs<Fund>(`workspaces/${workspace.id}/funds`);
    const srcAccounts = listCollectionDocs<PaymentAccount>(
      `workspaces/${workspace.id}/payment_accounts`,
    );
    const srcTxs = listCollectionDocs<LedgerTransaction>(`workspaces/${workspace.id}/transactions`);
    const srcReqs = listCollectionDocs<ContributionRequest>(
      `workspaces/${workspace.id}/contribution_requests`,
    );

    const srcMetricsC2 = computeCycleMetrics(
      cycle2,
      srcMembers,
      srcTxs.filter((t) => t.cycle_id === cycle2.id),
    );
    const srcUnpaidC2 = computeUnpaidContributionSummary({
      cycle: cycle2,
      members: srcMembers,
      contributionRequests: srcReqs,
    });

    // Step 1: Export JSON backup
    const { blob } = buildWorkspaceJsonExport({
      workspace: getStoredDoc<Workspace>(`workspaces/${workspace.id}`)!,
      data: {
        cycles: srcCycles,
        members: srcMembers,
        subGroups: srcSubGroups,
        funds: srcFunds,
        fundPermissions: [],
        accounts: srcAccounts,
        transactions: srcTxs,
        recurringRules: [],
        contributionRequests: srcReqs,
        unmatchedIncoming: [],
        settlementItems: [],
        overdueDebts: [],
        syncQuarantine: [],
        auditLogs: [],
        exportBundles: [],
      },
    });
    const parsedJson = JSON.parse(await blob.text()) as unknown;
    const inspected = parseFundHubBackup(parsedJson);
    expect(inspected.workspaces).toHaveLength(1);

    // Step 2: Wipe store cleanly and restore atomically into a new workspace ID
    resetMatrixStore();
    const restoreRes = await importNativeWorkspaceBundle({
      entry: inspected.workspaces[0],
      ownerUid: 'uid_owner',
      ownerEmail: 'owner@fundhub.cc',
      ownerDisplayName: owner.display_name,
    });

    const restoredWsId = restoreRes.workspaceId;
    const restoredCycles = listCollectionDocs<Cycle>(`workspaces/${restoredWsId}/cycles`);
    const restoredMembers = listCollectionDocs<WorkspaceMember>(
      `workspaces/${restoredWsId}/members`,
    );
    const restoredSubGroups = listCollectionDocs<SubGroup>(
      `workspaces/${restoredWsId}/sub_groups`,
    );
    const restoredTxs = listCollectionDocs<LedgerTransaction>(
      `workspaces/${restoredWsId}/transactions`,
    );
    const restoredReqs = listCollectionDocs<ContributionRequest>(
      `workspaces/${restoredWsId}/contribution_requests`,
    );

    expect(restoredCycles).toHaveLength(srcCycles.length);
    expect(restoredSubGroups).toHaveLength(2);

    const restoredLan = restoredMembers.find((m) => m.display_name === 'Lan Đa Nhóm')!;
    expect(getMemberSubGroupIds(restoredLan)).toHaveLength(2);
    expect(restoredLan.default_weight).toBe(1.5);

    const restoredCycle1 = restoredCycles.find((c) => c.code === cycle1.code)!;
    const restoredCycle2 = restoredCycles.find((c) => c.code === cycle2.code)!;
    expect(restoredCycle1.status).toBe('CLOSED');
    expect(restoredCycle2.status).toBe('OPEN');
    expect(restoredCycle2.opening_pool_balance).toBe(cycle2.opening_pool_balance);

    // Verify Cycle 2 pool balance & carried unpaid debt parity
    const restoredMetricsC2 = computeCycleMetrics(
      restoredCycle2,
      restoredMembers,
      restoredTxs.filter((t) => t.cycle_id === restoredCycle2.id),
    );
    expect(restoredMetricsC2.pool_balance).toBe(srcMetricsC2.pool_balance);

    const restoredUnpaidC2 = computeUnpaidContributionSummary({
      cycle: restoredCycle2,
      members: restoredMembers,
      contributionRequests: restoredReqs,
    });
    const lanUnpaid = restoredUnpaidC2.get(restoredLan.id)!;
    expect(lanUnpaid.unpaidAmount).toBe(srcUnpaidC2.get(lan.id)?.unpaidAmount);
    expect(lanUnpaid.items[0].carriedFromCycleId).toBe(restoredCycle1.id);
  });
});
