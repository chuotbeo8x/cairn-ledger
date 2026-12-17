import { beforeEach, describe, expect, it, vi } from 'vitest';
import { computeCycleMetrics } from '../../src/core/ledgerMath.ts';
import {
  ContributionRequest,
  LedgerTransaction,
  UnmatchedIncoming,
} from '../../src/types/ledger.ts';
import {
  allocateUnmatchedIncoming,
  ingestBankWebhook,
  issueContributionCall,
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

describe('Matrix Chain 7: Bank Webhook / CSV -> Carried Debt Match -> Unmatched Allocate -> Idempotency', () => {
  it('matches carried cycle requests by reference_code, enforces external_tx_id idempotency, and allocates unmatched transfers', async () => {
    const { workspace, cycle: cycle1, fund, account, owner, member } = seedWorkspaceScenario({
      workspaceId: 'ws_chain_7',
      mode: 'GROUP',
      settlementMode: 'POOL_ONLY',
      rolloverMode: 'FULL_ROLLOVER',
      cycleStatus: 'OPEN',
    });
    const pair = [owner, member];

    // Step 1: Cycle 1 issues 300k contribution call for A (owner) & B (member), neither pays -> Rollover to Cycle 2
    await issueContributionCall({
      workspace,
      cycle: cycle1,
      fundId: fund.id,
      kind: 'FIXED_QUOTA',
      title: 'Quỹ T12 chuyển kỳ',
      baseQuotaAmount: 300_000,
      multiplyByWeight: false,
      dueDate: '2026-12-15',
      members: pair,
      actor: owner,
    });

    const reqsC1 = listCollectionDocs<ContributionRequest>(
      `workspaces/${workspace.id}/contribution_requests`,
    );
    const reqAC1 = reqsC1.find((r) => r.member_id === owner.id)!;
    const reqBC1 = reqsC1.find((r) => r.member_id === member.id)!;

    const cycle2 = await executeInterCycleRollover({
      workspace,
      sourceCycle: cycle1,
      nextCycleName: 'Kỳ Tháng 01/2027',
      nextCycleCode: 'CK202701',
      rolloverMode: 'FULL_ROLLOVER',
      exitingMemberIds: [],
      members: pair,
      transactions: [],
      settlementItems: [],
      defaultFundId: fund.id,
      defaultAccountId: account.id,
      actor: owner,
      contributionRequests: reqsC1,
    });

    const reqsAfterRollover = listCollectionDocs<ContributionRequest>(
      `workspaces/${workspace.id}/contribution_requests`,
    );
    const carriedA = reqsAfterRollover.find(
      (r) => r.cycle_id === cycle2.id && r.member_id === owner.id,
    )!;
    const carriedB = reqsAfterRollover.find(
      (r) => r.cycle_id === cycle2.id && r.member_id === member.id,
    )!;
    expect(carriedA.carried_from_cycle_id).toBe(cycle1.id);
    expect(carriedA.reference_code).toBe(reqAC1.reference_code);
    expect(carriedB.carried_from_cycle_id).toBe(cycle1.id);
    expect(carriedB.reference_code).toBe(reqBC1.reference_code);

    // Step 2: Bank webhook matches A's carried reference_code in Cycle 2
    const matchRes = await ingestBankWebhook({
      workspace,
      cycle: cycle2,
      provider: 'SEPAY',
      externalTxId: 'SEPAY-C7-001',
      amount: 300_000,
      transferContent: `AN CHUYEN KHOAN ${carriedA.reference_code} DONG QUY`,
      senderName: 'Nguyen Van An',
      paymentAccountId: account.id,
      contributionRequests: reqsAfterRollover,
      existingUnmatched: [],
      actor: owner,
    });

    expect(matchRes.matched).toBe(true);
    expect(matchRes.updatedRequest?.status).toBe('PAID');
    expect(matchRes.updatedRequest?.paid_amount).toBe(300_000);

    const liveReqA = getStoredDoc<ContributionRequest>(
      `workspaces/${workspace.id}/contribution_requests/${carriedA.id}`,
    )!;
    expect(liveReqA.status).toBe('PAID');
    expect(liveReqA.paid_amount).toBe(300_000);

    let c2Txs = listCollectionDocs<LedgerTransaction>(
      `workspaces/${workspace.id}/transactions`,
    ).filter((t) => t.cycle_id === cycle2.id && t.tx_type === 'CONTRIBUTION');
    expect(c2Txs).toHaveLength(1);
    expect(c2Txs[0].payer_member_id).toBe(owner.id);
    expect(computeCycleMetrics(cycle2, pair, c2Txs).pool_balance).toBe(300_000);

    // Step 3: Replay same externalTxId (without passing existingTransactions) -> hits Firestore processed_bank_txs idempotency
    const replayRes = await ingestBankWebhook({
      workspace,
      cycle: cycle2,
      provider: 'SEPAY',
      externalTxId: 'SEPAY-C7-001',
      amount: 300_000,
      transferContent: `AN CHUYEN KHOAN ${carriedA.reference_code} DONG QUY`,
      senderName: 'Nguyen Van An',
      paymentAccountId: account.id,
      contributionRequests: listCollectionDocs<ContributionRequest>(
        `workspaces/${workspace.id}/contribution_requests`,
      ),
      existingUnmatched: [],
      actor: owner,
    });
    expect(replayRes.matched).toBe(false);
    expect(replayRes.duplicate).toBe(true);

    const liveReqAAfterReplay = getStoredDoc<ContributionRequest>(
      `workspaces/${workspace.id}/contribution_requests/${carriedA.id}`,
    )!;
    expect(liveReqAAfterReplay.paid_amount).toBe(300_000);

    // Step 4: Unrecognized transfer -> UNMATCHED_INCOMING -> Manual allocation to B's carried request
    const unmatchedRes = await ingestBankWebhook({
      workspace,
      cycle: cycle2,
      provider: 'CSV',
      externalTxId: 'CSV-C7-002',
      amount: 300_000,
      transferContent: 'CK khong ghi ma noi dung',
      senderName: 'Tai Khoan La',
      paymentAccountId: account.id,
      contributionRequests: listCollectionDocs<ContributionRequest>(
        `workspaces/${workspace.id}/contribution_requests`,
      ),
      existingUnmatched: [],
      actor: owner,
    });
    expect(unmatchedRes.matched).toBe(false);
    expect(unmatchedRes.createdUnmatched?.status).toBe('UNMATCHED');

    const unmatchedDoc = unmatchedRes.createdUnmatched!;
    await allocateUnmatchedIncoming({
      workspace,
      cycle: cycle2,
      item: unmatchedDoc,
      fundId: fund.id,
      allocations: [{ member_id: member.id, amount: 300_000, request_id: carriedB.id }],
      contributionRequests: listCollectionDocs<ContributionRequest>(
        `workspaces/${workspace.id}/contribution_requests`,
      ),
      actor: owner,
    });

    const updatedUnmatched = getStoredDoc<UnmatchedIncoming>(
      `workspaces/${workspace.id}/unmatched_incoming/${unmatchedDoc.id}`,
    )!;
    expect(updatedUnmatched.status).toBe('ALLOCATED');

    const liveReqB = getStoredDoc<ContributionRequest>(
      `workspaces/${workspace.id}/contribution_requests/${carriedB.id}`,
    )!;
    expect(liveReqB.status).toBe('PAID');
    expect(liveReqB.paid_amount).toBe(300_000);

    c2Txs = listCollectionDocs<LedgerTransaction>(
      `workspaces/${workspace.id}/transactions`,
    ).filter((t) => t.cycle_id === cycle2.id && t.tx_type === 'CONTRIBUTION');
    expect(c2Txs).toHaveLength(2);
    expect(computeCycleMetrics(cycle2, pair, c2Txs).pool_balance).toBe(600_000);
  });
});
