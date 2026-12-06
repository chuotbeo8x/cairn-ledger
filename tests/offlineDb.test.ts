import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearAllOfflineData,
  clearWorkspaceSnapshotCache,
  countCachedWorkspaces,
  deleteWorkspaceSnapshotCache,
  enqueueOfflineTx,
  flushWorkspaceSnapshotCache,
  listOfflineQueue,
  loadWorkspaceSnapshotCache,
  removeOfflineTx,
  saveWorkspaceSnapshotCache,
  scheduleWorkspaceSnapshotCache,
} from '../src/core/offlineDb.ts';
import { OfflineQueuedTx } from '../src/types/ledger.ts';

function makeQueuedTx(
  id: string,
  overrides: Partial<OfflineQueuedTx> = {},
): OfflineQueuedTx {
  return {
    client_tx_id: id,
    owner_uid: 'uid_1',
    workspace_id: 'ws_1',
    cycle_id: 'cyc_1',
    tx_type: 'EXPENSE',
    title: `Offline tx ${id}`,
    notes: '',
    payer_member_id: 'SYSTEM_POOL',
    fund_id: 'f1',
    payment_account_id: 'a1',
    original_amount: 100_000,
    original_currency: 'VND',
    exchange_rate: 1,
    base_amount: 100_000,
    split_mode: 'EQUAL',
    splits: [{ member_id: 'm1', weight: 1, amount: 100_000 }],
    e_invoice_tax_code: '',
    e_invoice_number: '',
    receipt_filename: '',
    occurred_at: '2026-12-01',
    queued_at: '2026-12-01T10:00:00.000Z',
    ...overrides,
  };
}

describe('offlineDb IndexedDB queue & snapshot cache', () => {
  beforeEach(async () => {
    vi.useRealTimers();
    await clearAllOfflineData();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('enqueues, sorts by queued_at, isolates by workspaceId and ownerUid, and removes items', async () => {
    await enqueueOfflineTx(
      makeQueuedTx('cli_2', {
        workspace_id: 'ws_1',
        owner_uid: 'uid_a',
        queued_at: '2026-12-01T12:00:00.000Z',
      }),
    );
    await enqueueOfflineTx(
      makeQueuedTx('cli_1', {
        workspace_id: 'ws_1',
        owner_uid: 'uid_a',
        queued_at: '2026-12-01T08:00:00.000Z',
      }),
    );
    await enqueueOfflineTx(
      makeQueuedTx('cli_other_user', {
        workspace_id: 'ws_1',
        owner_uid: 'uid_b',
        queued_at: '2026-12-01T09:00:00.000Z',
      }),
    );
    await enqueueOfflineTx(
      makeQueuedTx('cli_other_ws', {
        workspace_id: 'ws_2',
        owner_uid: 'uid_a',
        queued_at: '2026-12-01T07:00:00.000Z',
      }),
    );

    const ws1UserA = await listOfflineQueue('ws_1', 'uid_a');
    expect(ws1UserA.map((x) => x.client_tx_id)).toEqual(['cli_1', 'cli_2']);

    const ws1UserB = await listOfflineQueue('ws_1', 'uid_b');
    expect(ws1UserB.map((x) => x.client_tx_id)).toEqual(['cli_other_user']);

    const allUserA = await listOfflineQueue(undefined, 'uid_a');
    expect(allUserA.map((x) => x.client_tx_id)).toEqual(['cli_other_ws', 'cli_1', 'cli_2']);

    await removeOfflineTx('cli_1');
    const afterRemove = await listOfflineQueue('ws_1', 'uid_a');
    expect(afterRemove.map((x) => x.client_tx_id)).toEqual(['cli_2']);
  });

  it('stores/loads snapshots, guards against corrupted array fields, and coalesces scheduled writes', async () => {
    await saveWorkspaceSnapshotCache('ws_1_uid_a', {
      cycles: [{ id: 'cyc_1' }],
      members: [{ id: 'm1' }],
      transactions: [{ id: 'tx_1' }],
    });
    const loaded = await loadWorkspaceSnapshotCache<{ cycles: unknown[] }>('ws_1_uid_a');
    expect(loaded).not.toBeNull();
    expect(loaded?.payload.cycles).toHaveLength(1);
    expect(typeof loaded?.saved_at).toBe('string');

    // Corrupted snapshot where `cycles` is not an array -> returns null
    await saveWorkspaceSnapshotCache('ws_corrupt', {
      cycles: 'broken',
      members: [],
      transactions: [],
    });
    expect(await loadWorkspaceSnapshotCache('ws_corrupt')).toBeNull();

    expect(await countCachedWorkspaces()).toBe(2);
    await deleteWorkspaceSnapshotCache('ws_corrupt');
    expect(await countCachedWorkspaces()).toBe(1);

    // Debounced coalescing + immediate flush
    vi.useFakeTimers();
    scheduleWorkspaceSnapshotCache('ws_debounced', { value: 1 }, 450);
    scheduleWorkspaceSnapshotCache('ws_debounced', { value: 2 }, 450);
    expect(await loadWorkspaceSnapshotCache('ws_debounced')).toBeNull();

    await vi.advanceTimersByTimeAsync(500);
    vi.useRealTimers();
    const afterDebounce = await loadWorkspaceSnapshotCache<{ value: number }>('ws_debounced');
    expect(afterDebounce?.payload.value).toBe(2);

    scheduleWorkspaceSnapshotCache('ws_flushed', { value: 99 }, 5000);
    flushWorkspaceSnapshotCache('ws_flushed');
    // Allow microtask/IDB transaction to settle
    await new Promise((r) => setTimeout(r, 30));
    const afterFlush = await loadWorkspaceSnapshotCache<{ value: number }>('ws_flushed');
    expect(afterFlush?.payload.value).toBe(99);

    await clearWorkspaceSnapshotCache();
    expect(await countCachedWorkspaces()).toBe(0);
  });

  it('wipes both queue and cache stores cleanly on clearAllOfflineData', async () => {
    await enqueueOfflineTx(makeQueuedTx('cli_wipe'));
    await saveWorkspaceSnapshotCache('ws_wipe', { cycles: [], members: [], transactions: [] });
    expect(await listOfflineQueue()).toHaveLength(1);
    expect(await countCachedWorkspaces()).toBe(1);

    await clearAllOfflineData();
    expect(await listOfflineQueue()).toHaveLength(0);
    expect(await countCachedWorkspaces()).toBe(0);
  });
});
