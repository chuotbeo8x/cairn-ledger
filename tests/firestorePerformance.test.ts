import { beforeEach, describe, expect, it, vi } from 'vitest';

const getDocsMock = vi.fn();
const onSnapshotMock = vi.fn();
const limitMock = vi.fn((n: number) => ({ type: 'limit', n }));
const whereMock = vi.fn((field: string, op: string, value: unknown) => ({
  type: 'where',
  field,
  op,
  value,
}));

vi.mock('firebase/firestore', () => ({
  collection: (_db: unknown, ...segments: string[]) => ({ path: segments.join('/') }),
  doc: (_db: unknown, ...segments: string[]) => ({ path: segments.join('/') }),
  getDocs: (...args: unknown[]) => getDocsMock(...args),
  limit: (n: number) => limitMock(n),
  onSnapshot: (...args: unknown[]) => onSnapshotMock(...args),
  orderBy: (field: string, dir: string) => ({ type: 'orderBy', field, dir }),
  query: (ref: unknown, ...constraints: unknown[]) => ({ ref, constraints }),
  setDoc: vi.fn(),
  updateDoc: vi.fn(),
  where: (field: string, op: string, value: unknown) => whereMock(field, op, value),
  writeBatch: vi.fn(),
}));

vi.mock('../src/lib/firebase.ts', () => ({
  auth: { currentUser: { uid: 'uid_test' } },
  db: {},
  OperationType: {
    CREATE: 'create',
    UPDATE: 'update',
    DELETE: 'delete',
    LIST: 'list',
    GET: 'get',
    WRITE: 'write',
  },
  handleFirestoreError: (err: unknown) => {
    throw err instanceof Error ? err : new Error(String(err));
  },
}));

import {
  hasMatchingSubDoc,
  isFirestoreIndexPrecondition,
} from '../src/services/ledger/shared.ts';
import {
  clearCycleTransactionsCache,
  fetchCycleTransactionsOnce,
  MAX_CACHED_CYCLES,
  subscribeCycleTransactions,
  subscribeWorkspaceData,
} from '../src/services/ledger/subscriptionService.ts';
import { subscribeUserWorkspaces } from '../src/services/ledger/userAndWorkspaceService.ts';

describe('Firestore read-cost & performance optimizations', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearCycleTransactionsCache();
  });

  it('detects missing composite index errors reliably without catching permission-denied', () => {
    expect(isFirestoreIndexPrecondition({ code: 'failed-precondition', message: 'err' })).toBe(true);
    expect(
      isFirestoreIndexPrecondition(new Error('The query requires an index. You can create it here.')),
    ).toBe(true);
    expect(isFirestoreIndexPrecondition({ code: 'permission-denied', message: 'Denied' })).toBe(
      false,
    );
  });

  it('hasMatchingSubDoc checks limit(1) fast path and falls back seamlessly on missing index', async () => {
    getDocsMock.mockResolvedValueOnce({ empty: false, docs: [{ data: () => ({ fund_id: 'f1' }) }] });

    const matched = await hasMatchingSubDoc('ws_1', 'transactions', 'fund_id', 'f1');
    expect(matched).toBe(true);
    expect(limitMock).toHaveBeenCalledWith(1);
    expect(getDocsMock).toHaveBeenCalledTimes(1);

    // Simulate missing index on first call, then fallback workspace scan finds matching doc
    getDocsMock
      .mockRejectedValueOnce({ code: 'failed-precondition', message: 'requires an index' })
      .mockResolvedValueOnce({
        empty: false,
        docs: [
          { data: () => ({ fund_id: 'f_other' }) },
          { data: () => ({ fund_id: 'f2' }) },
        ],
      });

    const fallbackMatched = await hasMatchingSubDoc('ws_1', 'transactions', 'fund_id', 'f2');
    expect(fallbackMatched).toBe(true);
    expect(getDocsMock).toHaveBeenCalledTimes(3);
  });

  it('subscribeCycleTransactions avoids live onSnapshot on CLOSED cycles and caches immutably across re-mounts', async () => {
    getDocsMock.mockResolvedValueOnce({
      empty: false,
      docs: [
        {
          data: () => ({
            id: 'tx_1',
            workspace_id: 'ws_perf',
            cycle_id: 'cyc_closed',
            server_seq: 1,
          }),
        },
      ],
    });

    const received: unknown[] = [];
    const unsub1 = subscribeCycleTransactions(
      'ws_perf',
      'cyc_closed',
      (txs) => received.push(txs),
      () => {},
      { isClosed: true },
    );

    await vi.waitFor(() => {
      expect(received).toHaveLength(1);
    });
    expect(onSnapshotMock).not.toHaveBeenCalled();
    expect(getDocsMock).toHaveBeenCalledTimes(1);
    unsub1();

    // Second subscription to the same closed cycle serves straight from immutable cache (0 reads)
    const cachedReceived: unknown[] = [];
    const unsub2 = subscribeCycleTransactions(
      'ws_perf',
      'cyc_closed',
      (txs) => cachedReceived.push(txs),
      () => {},
      { isClosed: true },
    );
    expect(cachedReceived).toHaveLength(1);
    expect(onSnapshotMock).not.toHaveBeenCalled();
    expect(getDocsMock).toHaveBeenCalledTimes(1);
    unsub2();
  });

  it('subscribeWorkspaceData flushes cycles immediately before remaining core collections resolve', () => {
    const callbacks = new Map<string, (snap: { docs: Array<{ data: () => unknown }> }) => void>();
    onSnapshotMock.mockImplementation((q: { ref?: { path?: string } }, cb: (snap: { docs: Array<{ data: () => unknown }> }) => void) => {
      const path = q?.ref?.path ?? '';
      callbacks.set(path, cb);
      return vi.fn();
    });

    const partials: Array<Record<string, unknown>> = [];
    const onCoreReady = vi.fn();
    const unsub = subscribeWorkspaceData(
      'ws_fast',
      (partial) => partials.push(partial),
      () => {},
      { onCoreReady },
    );

    const cyclesCb = callbacks.get('workspaces/ws_fast/cycles');
    expect(cyclesCb).toBeDefined();
    cyclesCb?.({
      docs: [{ data: () => ({ id: 'cyc_1', workspace_id: 'ws_fast', status: 'OPEN', created_at: '2026-12-01T00:00:00Z' }) }],
    });

    // Flushed synchronously on the very first cycles snapshot without waiting for members/funds/accounts
    expect(partials).toHaveLength(1);
    expect(partials[0]).toHaveProperty('cycles');
    expect(onCoreReady).not.toHaveBeenCalled();

    callbacks.get('workspaces/ws_fast/members')?.({ docs: [] });
    callbacks.get('workspaces/ws_fast/funds')?.({ docs: [] });
    callbacks.get('workspaces/ws_fast/payment_accounts')?.({ docs: [] });
    expect(onCoreReady).toHaveBeenCalledTimes(1);
    unsub();
  });

  it('subscribeUserWorkspaces emits immediately on the first UID snapshot without timer delay', () => {
    let uidCb: ((snap: { docs: Array<{ data: () => unknown }> }) => void) | undefined;
    onSnapshotMock.mockImplementation((_q: unknown, cb: (snap: { docs: Array<{ data: () => unknown }> }) => void) => {
      uidCb = cb;
      return vi.fn();
    });

    const received: unknown[][] = [];
    const unsub = subscribeUserWorkspaces(
      'uid_test',
      (list) => received.push(list),
      () => {},
    );

    expect(uidCb).toBeDefined();
    uidCb?.({
      docs: [{ data: () => ({ id: 'ws_1', name: 'Quỹ A', created_at: '2026-12-01T00:00:00Z' }) }],
    });

    // Synchronous emission on first snapshot (0ms delay)
    expect(received).toHaveLength(1);
    expect(received[0]).toHaveLength(1);
    unsub();
  });

  it('evicts the oldest closed cycle once cache exceeds MAX_CACHED_CYCLES', async () => {
    clearCycleTransactionsCache();
    getDocsMock.mockClear();
    getDocsMock.mockResolvedValue({ docs: [] });

    for (let i = 1; i <= MAX_CACHED_CYCLES + 1; i += 1) {
      await fetchCycleTransactionsOnce('ws_evict', `cyc_${i}`, true);
    }
    expect(getDocsMock).toHaveBeenCalledTimes(MAX_CACHED_CYCLES + 1);

    // Cycle 2..MAX_CACHED_CYCLES+1 are still cached in immutable cache (0 additional reads)
    await fetchCycleTransactionsOnce('ws_evict', 'cyc_2', true);
    await fetchCycleTransactionsOnce('ws_evict', `cyc_${MAX_CACHED_CYCLES + 1}`, true);
    expect(getDocsMock).toHaveBeenCalledTimes(MAX_CACHED_CYCLES + 1);

    // Cycle 1 was evicted, so re-fetching it performs a fresh Firestore read
    await fetchCycleTransactionsOnce('ws_evict', 'cyc_1', true);
    expect(getDocsMock).toHaveBeenCalledTimes(MAX_CACHED_CYCLES + 2);
  });
});
