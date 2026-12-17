import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  computeCycleMetrics,
  computeUnpaidContributionSummary,
} from '../../src/core/ledgerMath.ts';
import {
  ContributionRequest,
  LedgerTransaction,
  SYSTEM_POOL_ID,
  WorkspaceMember,
} from '../../src/types/ledger.ts';
import {
  addWorkspaceMember,
  deleteWorkspaceMember,
  mergeVirtualMemberIntoReal,
  setMemberLifecycleStatus,
} from '../../src/services/ledger/memberAndSubGroupService.ts';
import { postLedgerTransaction } from '../../src/services/ledger/transactionService.ts';
import { issueContributionCall } from '../../src/services/ledger/recurringAndCollectionService.ts';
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

describe('Matrix Chain 4: Member Lifecycle (Merge Virtual -> Real & EXITED Guard)', () => {
  it('preserves pool balance, splits, and unpaid contribution requests when merging a virtual guest into a real account', async () => {
    const { workspace, cycle, fund, account, owner, member: realTarget } = seedWorkspaceScenario({
      workspaceId: 'ws_lifecycle_merge',
      mode: 'GROUP',
      settlementMode: 'POOL_ONLY',
      cycleStatus: 'OPEN',
    });

    const guest = await addWorkspaceMember({
      workspaceId: workspace.id,
      workspace,
      displayName: 'Khách Sơn',
      memberKind: 'VIRTUAL_INDIVIDUAL',
      baseRole: 'MEMBER',
      defaultWeight: 1,
      sponsoredByMemberId: owner.id,
      actor: owner,
    });

    // Guest contributes 200k and shares 300k of a 600k expense -> net -100k; RealTarget shares 300k -> net -300k
    await postLedgerTransaction({
      workspace,
      cycle,
      fundId: fund.id,
      paymentAccountId: account.id,
      actorMember: owner,
      txType: 'CONTRIBUTION',
      title: 'Sơn đóng tạm',
      payerMemberId: guest.id,
      originalAmount: 200_000,
      originalCurrency: 'VND',
      exchangeRate: 1,
      baseAmount: 200_000,
      splitMode: 'NONE',
      splits: [],
    });
    await postLedgerTransaction({
      workspace,
      cycle,
      fundId: fund.id,
      paymentAccountId: account.id,
      actorMember: owner,
      txType: 'EXPENSE',
      title: 'Ăn trưa nhóm',
      payerMemberId: SYSTEM_POOL_ID,
      originalAmount: 600_000,
      originalCurrency: 'VND',
      exchangeRate: 1,
      baseAmount: 600_000,
      splitMode: 'EQUAL',
      splits: [
        { member_id: guest.id, weight: 1, amount: 300_000 },
        { member_id: realTarget.id, weight: 1, amount: 300_000 },
      ],
    });

    await issueContributionCall({
      workspace,
      cycle,
      fundId: fund.id,
      kind: 'FIXED_QUOTA',
      title: 'Thu bổ sung',
      baseQuotaAmount: 150_000,
      multiplyByWeight: false,
      dueDate: '2026-12-22',
      members: [guest, realTarget],
      actor: owner,
    });

    const txsBefore = listCollectionDocs<LedgerTransaction>(
      `workspaces/${workspace.id}/transactions`,
    );
    const reqsBefore = listCollectionDocs<ContributionRequest>(
      `workspaces/${workspace.id}/contribution_requests`,
    );
    const metricsBefore = computeCycleMetrics(cycle, [owner, realTarget, guest], txsBefore);
    expect(metricsBefore.pool_balance).toBe(-400_000);

    // Merge guest into realTarget
    await mergeVirtualMemberIntoReal({
      workspaceId: workspace.id,
      workspace,
      sourceMember: guest,
      targetMember: realTarget,
      contributionRequests: reqsBefore,
      settlementItems: [],
      actor: owner,
    });

    const updatedMembers = listCollectionDocs<WorkspaceMember>(
      `workspaces/${workspace.id}/members`,
    );
    const updatedReqs = listCollectionDocs<ContributionRequest>(
      `workspaces/${workspace.id}/contribution_requests`,
    );
    const mergedGuest = getStoredDoc<WorkspaceMember>(
      `workspaces/${workspace.id}/members/${guest.id}`,
    )!;
    expect(mergedGuest.status).toBe('MERGED');
    expect(mergedGuest.merged_into_member_id).toBe(realTarget.id);

    // Pool invariant is untouched, and realTarget absorbs guest's 200k contribution + 300k share = net -400k
    const metricsAfter = computeCycleMetrics(cycle, updatedMembers, txsBefore);
    expect(metricsAfter.pool_balance).toBe(metricsBefore.pool_balance);
    const targetPos = metricsAfter.member_positions.find((p) => p.member_id === realTarget.id)!;
    expect(targetPos.contributions_paid).toBe(200_000);
    expect(targetPos.expense_shares).toBe(600_000);
    expect(targetPos.net_position).toBe(-400_000);
    expect(metricsAfter.member_positions.some((p) => p.member_id === guest.id)).toBe(false);

    // Unpaid contribution requests from guest now roll up under realTarget (150k + 150k = 300k)
    const unpaidAfter = computeUnpaidContributionSummary({
      cycle,
      members: updatedMembers,
      contributionRequests: updatedReqs,
    });
    expect(unpaidAfter.get(realTarget.id)?.unpaidAmount).toBe(300_000);
  });

  it('blocks hard-delete once ledger history exists, marks EXITED cleanly, and excludes EXITED from future calls', async () => {
    const { workspace, cycle, fund, account, owner, member } = seedWorkspaceScenario({
      workspaceId: 'ws_lifecycle_exit',
      mode: 'GROUP',
      settlementMode: 'POOL_ONLY',
      cycleStatus: 'OPEN',
    });

    await postLedgerTransaction({
      workspace,
      cycle,
      fundId: fund.id,
      paymentAccountId: account.id,
      actorMember: owner,
      txType: 'CONTRIBUTION',
      title: 'Dũng đóng quỹ trước khi rời',
      payerMemberId: member.id,
      originalAmount: 250_000,
      originalCurrency: 'VND',
      exchangeRate: 1,
      baseAmount: 250_000,
      splitMode: 'NONE',
      splits: [],
    });

    // Hard delete MUST be blocked because member has ledger history
    await expect(
      deleteWorkspaceMember({
        workspaceId: workspace.id,
        workspace,
        member,
        actor: owner,
      }),
    ).rejects.toThrow(/rời nhóm|Ẩn danh/);

    // Mark member EXITED
    await setMemberLifecycleStatus({
      workspaceId: workspace.id,
      workspace,
      member,
      status: 'EXITED',
      actor: owner,
    });

    const exitedDoc = getStoredDoc<WorkspaceMember>(
      `workspaces/${workspace.id}/members/${member.id}`,
    )!;
    expect(exitedDoc.status).toBe('EXITED');

    // Issuing new contribution call skips EXITED members while historical metrics retain their past contribution
    const currentMembers = listCollectionDocs<WorkspaceMember>(
      `workspaces/${workspace.id}/members`,
    );
    const createdCount = await issueContributionCall({
      workspace,
      cycle,
      fundId: fund.id,
      kind: 'FIXED_QUOTA',
      title: 'Thu đợt mới sau khi rời',
      baseQuotaAmount: 100_000,
      multiplyByWeight: false,
      dueDate: '2026-12-28',
      members: currentMembers,
      actor: owner,
    });

    const issuedReqs = listCollectionDocs<ContributionRequest>(
      `workspaces/${workspace.id}/contribution_requests`,
    );
    expect(createdCount).toBe(currentMembers.filter((m) => m.status === 'ACTIVE').length);
    expect(issuedReqs.some((r) => r.member_id === member.id)).toBe(false);

    const txs = listCollectionDocs<LedgerTransaction>(`workspaces/${workspace.id}/transactions`);
    const metrics = computeCycleMetrics(cycle, currentMembers, txs);
    expect(metrics.total_contributions).toBe(250_000);
    expect(metrics.pool_balance).toBe(250_000);
  });
});
