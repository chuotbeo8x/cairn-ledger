import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { computeCycleMetrics } from '../../src/core/ledgerMath.ts';
import { enqueueOfflineTx, listOfflineQueue } from '../../src/core/offlineDb.ts';
import {
  Cycle,
  LedgerTransaction,
  SyncQuarantine,
  SYSTEM_POOL_ID,
} from '../../src/types/ledger.ts';
import {
  flushOfflineQueueToServer,
  resolveQuarantinedItem,
} from '../../src/services/ledger/offlineAndSharingService.ts';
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

describe('Matrix Chain 9: Offline Queue -> Closed Cycle Quarantine -> Resolve into Open Cycle', () => {
  it('quarantines offline tx targeting a CLOSED cycle, moves it cleanly to Cycle 2, guards replay, and supports DISCARD', async () => {
    const { workspace, cycle: cycle1, fund, account, owner, member } = seedWorkspaceScenario({
      workspaceId: 'ws_chain_9',
      mode: 'GROUP',
      settlementMode: 'POOL_ONLY',
      cycleStatus: 'OPEN',
    });
    const pair = [owner, member];

    // Step 1: Enqueue 1 offline expense while local device thought Cycle 1 was OPEN
    await enqueueOfflineTx({
      client_tx_id: 'off_c9_1',
      owner_uid: 'uid_owner',
      workspace_id: workspace.id,
      cycle_id: cycle1.id,
      tx_type: 'EXPENSE',
      title: 'Chi ngoại tuyến trước khi chốt kỳ',
      notes: 'Ghi lúc mất mạng',
      payer_member_id: SYSTEM_POOL_ID,
      fund_id: fund.id,
      payment_account_id: account.id,
      original_amount: 400_000,
      original_currency: 'VND',
      exchange_rate: 1,
      base_amount: 400_000,
      split_mode: 'EQUAL',
      splits: [
        { member_id: owner.id, weight: 1, amount: 200_000 },
        { member_id: member.id, weight: 1, amount: 200_000 },
      ],
      e_invoice_tax_code: '',
      e_invoice_number: '',
      receipt_filename: '',
      occurred_at: '2026-12-10',
      queued_at: '2026-12-10T10:00:00.000Z',
    });

    // Server closes Cycle 1 and opens Cycle 2 before client comes back online
    const closedCycle1: Cycle = {
      ...cycle1,
      status: 'CLOSED',
      closed_at: '2026-12-11T00:00:00.000Z',
    };
    const openCycle2: Cycle = {
      ...cycle1,
      id: 'cyc_2',
      name: 'Kỳ Tháng 01/2027',
      code: 'CK202701',
      status: 'OPEN',
      source_cycle_id: cycle1.id,
      closed_at: '',
    };
    putStoredDoc(`workspaces/${workspace.id}/cycles/${closedCycle1.id}`, closedCycle1);
    putStoredDoc(`workspaces/${workspace.id}/cycles/${openCycle2.id}`, openCycle2);

    // Step 2: Flush offline queue -> quarantined instead of leaking into CLOSED Cycle 1
    const queue = await listOfflineQueue(workspace.id, 'uid_owner');
    expect(queue).toHaveLength(1);

    const flushRes = await flushOfflineQueueToServer({
      workspace,
      cycles: [closedCycle1, openCycle2],
      queue,
      actor: owner,
    });
    expect(flushRes).toEqual({ synced: 0, quarantined: 1, failed: [] });
    expect(await listOfflineQueue(workspace.id, 'uid_owner')).toHaveLength(0);

    const txsAfterFlush = listCollectionDocs<LedgerTransaction>(
      `workspaces/${workspace.id}/transactions`,
    );
    expect(txsAfterFlush.filter((t) => t.cycle_id === cycle1.id)).toHaveLength(0);

    const quarantineDocs = listCollectionDocs<SyncQuarantine>(
      `workspaces/${workspace.id}/sync_quarantine`,
    );
    expect(quarantineDocs).toHaveLength(1);
    const qItem = quarantineDocs[0];
    expect(qItem.status).toBe('QUARANTINED');
    expect(qItem.target_cycle_id).toBe(cycle1.id);

    // Step 3: Resolve quarantined item into Cycle 2 (MOVE_TO_CYCLE)
    await resolveQuarantinedItem({
      workspace,
      quarantined: qItem,
      action: 'MOVE_TO_CYCLE',
      targetOpenCycle: openCycle2,
      members: pair,
      actor: owner,
    });

    const movedDoc = getStoredDoc<SyncQuarantine>(
      `workspaces/${workspace.id}/sync_quarantine/${qItem.id}`,
    )!;
    expect(movedDoc.status).toBe('MOVED');

    const c2Txs = listCollectionDocs<LedgerTransaction>(
      `workspaces/${workspace.id}/transactions`,
    ).filter((t) => t.cycle_id === openCycle2.id);
    expect(c2Txs).toHaveLength(1);
    expect(c2Txs[0].base_amount).toBe(400_000);
    expect(c2Txs[0].splits).toEqual([
      { member_id: owner.id, weight: 1, amount: 200_000 },
      { member_id: member.id, weight: 1, amount: 200_000 },
    ]);

    const c2Metrics = computeCycleMetrics(openCycle2, pair, c2Txs);
    expect(c2Metrics.pool_balance).toBe(-400_000);
    expect(c2Metrics.member_positions.map((p) => p.net_position)).toEqual([-200_000, -200_000]);

    // Step 4: Replay resolveQuarantinedItem (even with stale QUARANTINED snapshot) -> must NOT duplicate tx
    await resolveQuarantinedItem({
      workspace,
      quarantined: qItem,
      action: 'MOVE_TO_CYCLE',
      targetOpenCycle: openCycle2,
      members: pair,
      actor: owner,
    });
    const c2TxsAfterReplay = listCollectionDocs<LedgerTransaction>(
      `workspaces/${workspace.id}/transactions`,
    ).filter((t) => t.cycle_id === openCycle2.id);
    expect(c2TxsAfterReplay).toHaveLength(1);

    // Step 5: Discard a second quarantined item without posting to ledger
    const secondQ: SyncQuarantine = {
      ...qItem,
      id: 'q_discard_2',
      client_tx_id: 'off_c9_discard',
      title: 'Khoản hủy bỏ',
      status: 'QUARANTINED',
    };
    putStoredDoc(`workspaces/${workspace.id}/sync_quarantine/${secondQ.id}`, secondQ);
    await resolveQuarantinedItem({
      workspace,
      quarantined: secondQ,
      action: 'DISCARD',
      members: pair,
      actor: owner,
    });
    expect(
      getStoredDoc<SyncQuarantine>(`workspaces/${workspace.id}/sync_quarantine/${secondQ.id}`)
        ?.status,
    ).toBe('DISCARDED');
    expect(
      listCollectionDocs<LedgerTransaction>(`workspaces/${workspace.id}/transactions`),
    ).toHaveLength(1);
  });
});
