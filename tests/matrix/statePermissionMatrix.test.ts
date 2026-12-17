import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getEffectiveSettlementMode,
  getExpenseSourcePolicy,
} from '../../src/core/expenseSource.ts';
import { getEffectiveWorkspaceRole } from '../../src/core/ledgerMath.ts';
import {
  BaseRole,
  CycleStatus,
  SettlementMode,
  SYSTEM_POOL_ID,
  TxType,
  WorkspaceMode,
} from '../../src/types/ledger.ts';
import {
  canActorReviewPendingTransaction,
  doesTransactionRequireApproval,
  postLedgerTransaction,
} from '../../src/services/ledger/transactionService.ts';
import { addWorkspaceMember } from '../../src/services/ledger/memberAndSubGroupService.ts';
import {
  issueContributionCall,
  markContributionRequestStatus,
} from '../../src/services/ledger/recurringAndCollectionService.ts';
import { updateFundProfile } from '../../src/services/ledger/fundAndAccountService.ts';
import { transitionCycleState } from '../../src/services/ledger/cycleAndSettlementService.ts';
import {
  makeMatrixMember,
  putStoredDoc,
  resetMatrixStore,
  seedTypedDocs,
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

describe('Matrix 1A: Mode x SettlementMode x PoolBalance -> expense source policy', () => {
  const cases: Array<{
    mode: WorkspaceMode;
    defaultSettlement: SettlementMode;
    poolBalance: number;
    keepPayerId?: string;
    expectedMode: SettlementMode;
    expectedShowPool: boolean;
    expectedDefaultPayer: string;
    expectedReimbursed: boolean;
  }> = [
    {
      mode: 'PERSONAL',
      defaultSettlement: 'P2P_ONLY',
      poolBalance: 0,
      expectedMode: 'POOL_ONLY',
      expectedShowPool: true,
      expectedDefaultPayer: SYSTEM_POOL_ID,
      expectedReimbursed: true,
    },
    {
      mode: 'ORGANIZATION',
      defaultSettlement: 'P2P_ONLY',
      poolBalance: 0,
      expectedMode: 'POOL_ONLY',
      expectedShowPool: true,
      expectedDefaultPayer: SYSTEM_POOL_ID,
      expectedReimbursed: true,
    },
    {
      mode: 'GROUP',
      defaultSettlement: 'POOL_ONLY',
      poolBalance: 0,
      expectedMode: 'POOL_ONLY',
      expectedShowPool: true,
      expectedDefaultPayer: SYSTEM_POOL_ID,
      expectedReimbursed: true,
    },
    {
      mode: 'GROUP',
      defaultSettlement: 'P2P_ONLY',
      poolBalance: 0,
      expectedMode: 'P2P_ONLY',
      expectedShowPool: false,
      expectedDefaultPayer: 'mem_recorder',
      expectedReimbursed: false,
    },
    {
      mode: 'GROUP',
      defaultSettlement: 'P2P_ONLY',
      poolBalance: 500_000,
      expectedMode: 'P2P_ONLY',
      expectedShowPool: true,
      expectedDefaultPayer: 'mem_recorder',
      expectedReimbursed: false,
    },
    {
      mode: 'GROUP',
      defaultSettlement: 'P2P_ONLY',
      poolBalance: 0,
      keepPayerId: SYSTEM_POOL_ID,
      expectedMode: 'P2P_ONLY',
      expectedShowPool: true,
      expectedDefaultPayer: 'mem_recorder',
      expectedReimbursed: false,
    },
    {
      mode: 'GROUP',
      defaultSettlement: 'HYBRID',
      poolBalance: 0,
      expectedMode: 'HYBRID',
      expectedShowPool: true,
      expectedDefaultPayer: 'mem_recorder',
      expectedReimbursed: false,
    },
    {
      mode: 'GROUP',
      defaultSettlement: 'HYBRID',
      poolBalance: 250_000,
      expectedMode: 'HYBRID',
      expectedShowPool: true,
      expectedDefaultPayer: SYSTEM_POOL_ID,
      expectedReimbursed: false,
    },
  ];

  it.each(cases)(
    '$mode + $defaultSettlement (pool=$poolBalance, keep=$keepPayerId) resolves source policy consistently',
    ({
      mode,
      defaultSettlement,
      poolBalance,
      keepPayerId,
      expectedMode,
      expectedShowPool,
      expectedDefaultPayer,
      expectedReimbursed,
    }) => {
      const effectiveMode = getEffectiveSettlementMode(
        { mode, default_settlement_mode: defaultSettlement },
        { settlement_mode: defaultSettlement },
      );
      expect(effectiveMode).toBe(expectedMode);

      const policy = getExpenseSourcePolicy({
        settlementMode: effectiveMode,
        poolBalance,
        recorderId: 'mem_recorder',
        keepPayerId,
      });
      expect(policy.showPool).toBe(expectedShowPool);
      expect(policy.defaultPayerId).toBe(expectedDefaultPayer);
      expect(policy.memberIsReimbursed).toBe(expectedReimbursed);
    },
  );
});

describe('Matrix 1B: Mode x ApprovalRequired x Role x TxType & Maker-Checker', () => {
  const approvalCases: Array<{
    mode: WorkspaceMode;
    approvalRequired: boolean;
    role: BaseRole;
    txType: TxType;
    expectPending: boolean;
  }> = [
    { mode: 'PERSONAL', approvalRequired: true, role: 'OWNER', txType: 'EXPENSE', expectPending: false },
    { mode: 'GROUP', approvalRequired: false, role: 'MEMBER', txType: 'EXPENSE', expectPending: false },
    { mode: 'GROUP', approvalRequired: true, role: 'OWNER', txType: 'EXPENSE', expectPending: false },
    { mode: 'GROUP', approvalRequired: true, role: 'ADMIN', txType: 'EXPENSE', expectPending: false },
    { mode: 'GROUP', approvalRequired: true, role: 'MEMBER', txType: 'EXPENSE', expectPending: true },
    { mode: 'GROUP', approvalRequired: true, role: 'MEMBER', txType: 'CONTRIBUTION', expectPending: true },
    { mode: 'ORGANIZATION', approvalRequired: true, role: 'OWNER', txType: 'EXPENSE', expectPending: true },
    { mode: 'ORGANIZATION', approvalRequired: true, role: 'OWNER', txType: 'CONTRIBUTION', expectPending: false },
    { mode: 'ORGANIZATION', approvalRequired: true, role: 'ADMIN', txType: 'EXPENSE', expectPending: true },
    { mode: 'ORGANIZATION', approvalRequired: true, role: 'APPROVER', txType: 'EXPENSE', expectPending: true },
    { mode: 'ORGANIZATION', approvalRequired: true, role: 'MEMBER', txType: 'EXPENSE', expectPending: true },
    { mode: 'ORGANIZATION', approvalRequired: true, role: 'MEMBER', txType: 'CONTRIBUTION', expectPending: true },
  ];

  it.each(approvalCases)(
    '$mode (approval=$approvalRequired) $role posting $txType -> pending=$expectPending',
    ({ mode, approvalRequired, role, txType, expectPending }) => {
      const { workspace, allMembers } = seedWorkspaceScenario({ mode, approvalRequired });
      const actor = allMembers.find((m) => m.base_role === role) ?? allMembers[0];
      expect(
        doesTransactionRequireApproval({
          workspace,
          actorMember: actor,
          txType,
        }),
      ).toBe(expectPending);
    },
  );

  it('enforces live workspace.member_roles over stale base_role and blocks self-approval in multi-user ORG', async () => {
    const { workspace, cycle, fund, account, member, approver } = seedWorkspaceScenario({
      mode: 'ORGANIZATION',
      approvalRequired: true,
    });

    // Stale member doc still says ADMIN, while workspace.member_roles says MEMBER
    const staleDemotedMember = { ...member, base_role: 'ADMIN' as const };
    expect(getEffectiveWorkspaceRole(workspace, staleDemotedMember)).toBe('MEMBER');
    expect(
      doesTransactionRequireApproval({
        workspace,
        actorMember: staleDemotedMember,
        txType: 'CONTRIBUTION',
      }),
    ).toBe(true);

    // Owner/creator cannot review own pending expense in ORGANIZATION with >1 user; APPROVER can
    const createdByApprover = await postLedgerTransaction({
      workspace,
      cycle,
      fundId: fund.id,
      paymentAccountId: account.id,
      actorMember: approver,
      txType: 'EXPENSE',
      title: 'Chi thiết bị phòng họp',
      payerMemberId: SYSTEM_POOL_ID,
      originalAmount: 200_000,
      originalCurrency: 'VND',
      exchangeRate: 1,
      baseAmount: 200_000,
      splitMode: 'EQUAL',
      splits: [{ member_id: member.id, weight: 1, amount: 200_000 }],
    });
    expect(createdByApprover.status).toBe('PENDING');

    expect(
      canActorReviewPendingTransaction({
        workspace,
        actorMember: approver,
        tx: createdByApprover,
        cycleStatus: cycle.status,
      }),
    ).toBe(false);

    const secondApprover = makeMatrixMember(workspace.id, 'approver2', 'Hà (Approver 2)', 'APPROVER', 'REAL');
    const updatedWs = {
      ...workspace,
      member_uids: [...workspace.member_uids, secondApprover.user_id],
      member_roles: { ...workspace.member_roles, [secondApprover.user_id]: 'APPROVER' as const },
    };
    putStoredDoc(`workspaces/${workspace.id}`, updatedWs);
    putStoredDoc(`workspaces/${workspace.id}/members/${secondApprover.id}`, secondApprover);

    expect(
      canActorReviewPendingTransaction({
        workspace: updatedWs,
        actorMember: secondApprover,
        tx: createdByApprover,
        cycleStatus: cycle.status,
      }),
    ).toBe(true);

    expect(
      canActorReviewPendingTransaction({
        workspace: { ...updatedWs, archived: true },
        actorMember: secondApprover,
        tx: createdByApprover,
        cycleStatus: cycle.status,
      }),
    ).toBe(false);
  });
});

describe('Matrix 1C: CycleStatus x WorkspaceArchived write guards across services', () => {
  const writeGuards: Array<{
    label: string;
    cycleStatus: CycleStatus;
    archived: boolean;
    expectBlockedLedger: boolean;
    expectBlockedCall: boolean;
    expectBlockedCatalogOrMember: boolean;
  }> = [
    {
      label: 'OPEN + ACTIVE',
      cycleStatus: 'OPEN',
      archived: false,
      expectBlockedLedger: false,
      expectBlockedCall: false,
      expectBlockedCatalogOrMember: false,
    },
    {
      label: 'SETTLING + ACTIVE',
      cycleStatus: 'SETTLING',
      archived: false,
      expectBlockedLedger: true,
      expectBlockedCall: true,
      expectBlockedCatalogOrMember: false,
    },
    {
      label: 'CLOSED + ACTIVE',
      cycleStatus: 'CLOSED',
      archived: false,
      expectBlockedLedger: true,
      expectBlockedCall: true,
      expectBlockedCatalogOrMember: false,
    },
    {
      label: 'OPEN + ARCHIVED',
      cycleStatus: 'OPEN',
      archived: true,
      expectBlockedLedger: true,
      expectBlockedCall: true,
      expectBlockedCatalogOrMember: true,
    },
  ];

  it.each(writeGuards)(
    '$label enforces service-level write guards consistently',
    async ({
      cycleStatus,
      archived,
      expectBlockedLedger,
      expectBlockedCall,
      expectBlockedCatalogOrMember,
    }) => {
      const scenario = seedWorkspaceScenario({
        mode: 'GROUP',
        cycleStatus,
        archived,
      });
      const { workspace, cycle, fund, account, owner, allMembers } = scenario;

      // 1. Ledger posting guard
      const postPromise = postLedgerTransaction({
        workspace,
        cycle,
        fundId: fund.id,
        paymentAccountId: account.id,
        actorMember: owner,
        txType: 'CONTRIBUTION',
        title: 'Đóng quỹ tháng',
        payerMemberId: owner.id,
        originalAmount: 100_000,
        originalCurrency: 'VND',
        exchangeRate: 1,
        baseAmount: 100_000,
        splitMode: 'NONE',
        splits: [],
      });
      if (expectBlockedLedger) {
        await expect(postPromise).rejects.toThrow();
      } else {
        await expect(postPromise).resolves.toMatchObject({ status: 'APPROVED', base_amount: 100_000 });
      }

      // 2. Contribution call guard
      const callPromise = issueContributionCall({
        workspace,
        cycle,
        fundId: fund.id,
        kind: 'FIXED_QUOTA',
        title: 'Thu quỹ kỳ',
        baseQuotaAmount: 100_000,
        multiplyByWeight: false,
        dueDate: '2026-12-20',
        members: allMembers,
        actor: owner,
      });
      if (expectBlockedCall) {
        await expect(callPromise).rejects.toThrow();
      } else {
        await expect(callPromise).resolves.toBe(allMembers.length);
      }

      // 3. Member, Fund, Cycle mutation guards when workspace is archived
      const addMemPromise = addWorkspaceMember({
        workspaceId: workspace.id,
        workspace,
        displayName: 'Khách mới',
        memberKind: 'VIRTUAL_INDIVIDUAL',
        baseRole: 'MEMBER',
        defaultWeight: 1,
        sponsoredByMemberId: '',
        actor: owner,
      });
      const fundPromise = updateFundProfile({
        workspaceId: workspace.id,
        workspace,
        fund,
        name: 'Quỹ Đổi Tên',
        code: 'MAIN',
        budgetCap: 0,
        isActive: true,
        actor: owner,
      });

      if (expectBlockedCatalogOrMember) {
        await expect(addMemPromise).rejects.toThrow(/lưu trữ/);
        await expect(fundPromise).rejects.toThrow(/lưu trữ/);
        await expect(
          transitionCycleState({
            workspace,
            cycle,
            targetStatus: 'OPEN',
            actor: owner,
          }),
        ).rejects.toThrow(/lưu trữ/);
      } else {
        await expect(addMemPromise).resolves.toMatchObject({ display_name: 'Khách mới' });
        await expect(fundPromise).resolves.toBeUndefined();
      }

      // 4. markContributionRequestStatus must respect CLOSED/SETTLING/ARCHIVED
      seedTypedDocs(workspace.id, {
        contributionRequests: [
          {
            id: 'creq_guard_1',
            workspace_id: workspace.id,
            cycle_id: cycle.id,
            member_id: owner.id,
            fund_id: fund.id,
            kind: 'FIXED_QUOTA',
            title: 'Phiếu test guard',
            expected_amount: 100_000,
            paid_amount: 0,
            prepaid_credit_applied: 0,
            opening_debt_added: 0,
            due_date: '2026-12-20',
            reference_code: 'CK202612 M01',
            status: 'UNPAID',
            created_at: '2026-12-01T00:00:00.000Z',
          },
        ],
      });
      const verifyPromise = markContributionRequestStatus({
        workspace,
        cycle,
        req: {
          id: 'creq_guard_1',
          workspace_id: workspace.id,
          cycle_id: cycle.id,
          member_id: owner.id,
          fund_id: fund.id,
          kind: 'FIXED_QUOTA',
          title: 'Phiếu test guard',
          expected_amount: 100_000,
          paid_amount: 0,
          prepaid_credit_applied: 0,
          opening_debt_added: 0,
          due_date: '2026-12-20',
          reference_code: 'CK202612 M01',
          status: 'UNPAID',
          created_at: '2026-12-01T00:00:00.000Z',
        },
        newStatus: 'VERIFYING',
        paymentAccountId: account.id,
        actor: owner,
      });
      if (expectBlockedCall) {
        await expect(verifyPromise).rejects.toThrow();
      } else {
        await expect(verifyPromise).resolves.toMatchObject({ status: 'VERIFYING' });
      }
    },
  );
});
