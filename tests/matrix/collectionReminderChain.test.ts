import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  computeCycleMetrics,
  computeUnpaidContributionSummary,
  getMemberAmountDue,
} from '../../src/core/ledgerMath.ts';
import {
  buildPersonalMemberMessage,
  buildReminderMessage,
  ShareMemberItem,
} from '../../src/core/shareTemplates.ts';
import {
  ContributionRequest,
  LedgerTransaction,
  WorkspaceMember,
} from '../../src/types/ledger.ts';
import { addWorkspaceMember } from '../../src/services/ledger/memberAndSubGroupService.ts';
import {
  issueContributionCall,
  markContributionRequestStatus,
} from '../../src/services/ledger/recurringAndCollectionService.ts';
import {
  fetchPublicCycle,
  publishPublicCycleProjection,
} from '../../src/services/ledger/offlineAndSharingService.ts';
import {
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

describe('Matrix Chain 1: Member -> Multi-Round Collection -> Partial Payment -> Reminder & Public Cycle', () => {
  it('propagates partial payments, weights, unpaid round breakdown, reminders, and public projection cleanly', async () => {
    const { workspace, cycle, fund, account, owner } = seedWorkspaceScenario({
      workspaceId: 'ws_chain_1',
      mode: 'GROUP',
      settlementMode: 'POOL_ONLY',
      cycleStatus: 'OPEN',
    });

    // Step 1: Add Bình (weight 1) and Cường (weight 1.5)
    const binh = await addWorkspaceMember({
      workspaceId: workspace.id,
      workspace,
      displayName: 'Bình',
      memberKind: 'VIRTUAL_INDIVIDUAL',
      baseRole: 'MEMBER',
      defaultWeight: 1,
      sponsoredByMemberId: '',
      subGroupIds: ['sg_a', 'sg_b'],
      actor: owner,
    });
    const cuong = await addWorkspaceMember({
      workspaceId: workspace.id,
      workspace,
      displayName: 'Cường',
      memberKind: 'VIRTUAL_INDIVIDUAL',
      baseRole: 'MEMBER',
      defaultWeight: 1.5,
      sponsoredByMemberId: '',
      actor: owner,
    });
    const allMembers = listCollectionDocs<WorkspaceMember>(`workspaces/${workspace.id}/members`);
    const activeSubset = [owner, binh, cuong];

    // Step 2: Issue Round A (300k fixed) & Round B (200k weighted -> Cường 300k, Bình 200k)
    await issueContributionCall({
      workspace,
      cycle,
      fundId: fund.id,
      kind: 'FIXED_QUOTA',
      title: 'Quỹ tháng 12 - Đợt 1',
      baseQuotaAmount: 300_000,
      multiplyByWeight: false,
      dueDate: '2026-12-10',
      members: activeSubset,
      actor: owner,
    });

    const roundAReqs = listCollectionDocs<ContributionRequest>(
      `workspaces/${workspace.id}/contribution_requests`,
    );
    await issueContributionCall({
      workspace,
      cycle,
      fundId: fund.id,
      kind: 'FIXED_QUOTA',
      title: 'Quỹ liên hoan cuối năm',
      baseQuotaAmount: 200_000,
      multiplyByWeight: true,
      dueDate: '2026-12-20',
      members: activeSubset,
      existingRequests: roundAReqs,
      actor: owner,
    });

    const allReqs = listCollectionDocs<ContributionRequest>(
      `workspaces/${workspace.id}/contribution_requests`,
    );
    expect(allReqs).toHaveLength(6);

    // Step 3: Bình pays 100k partially on Round 1; Cường pays both rounds in full; An pays both
    const reqFor = (memberId: string, title: string) =>
      allReqs.find((r) => r.member_id === memberId && r.title === title)!;

    await markContributionRequestStatus({
      workspace,
      cycle,
      req: reqFor(binh.id, 'Quỹ tháng 12 - Đợt 1'),
      newStatus: 'PAID',
      paidDelta: 100_000,
      paymentAccountId: account.id,
      actor: owner,
    });

    for (const m of [owner, cuong]) {
      await markContributionRequestStatus({
        workspace,
        cycle,
        req: reqFor(m.id, 'Quỹ tháng 12 - Đợt 1'),
        newStatus: 'PAID',
        paymentAccountId: account.id,
        actor: owner,
      });
      await markContributionRequestStatus({
        workspace,
        cycle,
        req: reqFor(m.id, 'Quỹ liên hoan cuối năm'),
        newStatus: 'PAID',
        paymentAccountId: account.id,
        actor: owner,
      });
    }

    const updatedReqs = listCollectionDocs<ContributionRequest>(
      `workspaces/${workspace.id}/contribution_requests`,
    );
    const txs = listCollectionDocs<LedgerTransaction>(`workspaces/${workspace.id}/transactions`);
    const metrics = computeCycleMetrics(cycle, allMembers, txs);
    const unpaidMap = computeUnpaidContributionSummary({
      cycle,
      members: activeSubset,
      contributionRequests: updatedReqs,
    });

    // Bình owes 200k (Round 1 remaining) + 200k (Round 2) = 400k; An & Cường owe 0
    const binhUnpaid = unpaidMap.get(binh.id);
    expect(binhUnpaid?.unpaidAmount).toBe(400_000);
    expect(binhUnpaid?.unpaidCount).toBe(2);
    expect(binhUnpaid?.items.map((i) => i.remainingAmount)).toEqual([200_000, 200_000]);
    expect(unpaidMap.get(cuong.id)?.unpaidAmount ?? 0).toBe(0);
    expect(metrics.total_contributions).toBe(100_000 + 500_000 + 600_000);

    // Step 4: Group & Personal reminders list Bình's 2 unpaid rounds cleanly in vi & en
    const shareMembers: ShareMemberItem[] = metrics.member_positions
      .filter((p) => activeSubset.some((a) => a.id === p.member_id))
      .map((pos) => {
        const contrib = unpaidMap.get(pos.member_id);
        return {
          member_id: pos.member_id,
          display_name: pos.display_name,
          contributions_paid: pos.contributions_paid,
          p2p_paid: pos.p2p_expenses_paid,
          expense_shares: pos.expense_shares,
          net_position: pos.net_position,
          unpaid_contribution_due: contrib?.unpaidAmount || 0,
          unpaid_contribution_items: (contrib?.items ?? []).map((it) => ({
            title: it.title,
            remaining_amount: it.remainingAmount,
            reference_code: it.referenceCode,
          })),
          reference_code: contrib?.referenceCode || `${cycle.code} M01`,
        };
      });

    const groupVi = buildReminderMessage({
      workspaceName: workspace.name,
      cycleName: cycle.name,
      cycleStatus: cycle.status,
      currency: workspace.base_currency,
      members: shareMembers,
      publicUrl: `https://fundhub.cc/p/${cycle.public_token}`,
      lang: 'vi',
    });
    expect(groupVi).toContain('Bình — 400.000');
    expect(groupVi).toContain('Quỹ tháng 12 - Đợt 1');
    expect(groupVi).toContain('Quỹ liên hoan cuối năm');
    expect(groupVi).not.toContain('Cường');

    const binhShare = shareMembers.find((s) => s.member_id === binh.id)!;
    const personalEn = buildPersonalMemberMessage({
      workspaceName: workspace.name,
      cycleName: cycle.name,
      cycleStatus: cycle.status,
      currency: workspace.base_currency,
      member: binhShare,
      personalUrl: `https://fundhub.cc/p/${cycle.public_token}`,
      lang: 'en',
    });
    expect(personalEn).toContain('Quỹ tháng 12 - Đợt 1: 200.000');
    expect(personalEn).toContain('Quỹ liên hoan cuối năm: 200.000');

    // Step 5: Publish public projection & verify Bình's amount_due matches 400k
    const cycleForPublish = { ...cycle, public_token: 'pub_chain1_token_12345' };
    await publishPublicCycleProjection({
      workspace,
      cycle: cycleForPublish,
      members: activeSubset,
      accounts: [account],
      transactions: txs,
      contributionRequests: updatedReqs,
    });
    const pub = await fetchPublicCycle(cycleForPublish.public_token);
    expect(pub?.total_contributions).toBe(1_200_000);
    const binhPub = pub!.members_summary.find((s) => s.display_name === 'Bình')!;
    expect(binhPub.unpaid_contribution_due).toBe(400_000);
    expect(getMemberAmountDue(binhPub.net_position, binhPub.unpaid_contribution_due)).toBe(400_000);
  });
});
