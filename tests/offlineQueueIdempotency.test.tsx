// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Cycle, OfflineQueuedTx, Workspace, WorkspaceMember } from '../src/types/ledger';

const {
  store,
  queuedItems,
  removeOfflineSpy,
  relinkReceiptSpy,
} = vi.hoisted(() => ({
  store: new Map<string, Record<string, unknown>>(),
  queuedItems: new Map<string, OfflineQueuedTx>(),
  removeOfflineSpy: vi.fn(async (clientTxId: string) => {
    queuedItems.delete(clientTxId);
  }),
  relinkReceiptSpy: vi.fn(async (_clientId: string, _serverId: string) => {}),
}));

function cloneVal<T>(v: T): T {
  return JSON.parse(JSON.stringify(v));
}

vi.mock('../src/lib/firebase.ts', () => ({
  db: { __mockDb: true },
  auth: { currentUser: { uid: 'uid_owner_1' } },
  OperationType: { CREATE: 'CREATE', UPDATE: 'UPDATE', DELETE: 'DELETE', GET: 'GET', LIST: 'LIST' },
  handleFirestoreError: (err: unknown) => {
    throw err instanceof Error ? err : new Error(String(err));
  },
}));

vi.mock('../src/core/offlineDb.ts', () => ({
  removeOfflineTx: (id: string) => removeOfflineSpy(id),
}));

vi.mock('../src/services/receiptBackup/receiptBackupService.ts', () => ({
  relinkQueuedReceipt: (cId: string, sId: string) => relinkReceiptSpy(cId, sId),
}));

vi.mock('../src/services/ledger/shared.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/services/ledger/shared.ts')>();
  return {
    ...actual,
    appendAuditLog: vi.fn(async () => {}),
  };
});

vi.mock('../src/lib/dataStore.ts', () => ({
  doc: (_ref: unknown, ...segments: string[]) => ({
    __type: 'doc',
    id: segments[segments.length - 1],
    path: segments.join('/'),
  }),
  collection: (_ref: unknown, ...segments: string[]) => ({
    __type: 'collection',
    path: segments.join('/'),
  }),
  query: (col: { path: string }) => ({ __type: 'query', path: col.path }),
  where: () => ({ __type: 'where' }),
  getDoc: async (ref: { path: string; id: string }) => {
    const val = store.get(ref.path);
    return {
      id: ref.id,
      ref,
      exists: () => Boolean(val),
      data: () => (val ? cloneVal(val) : undefined),
    };
  },
  getDocs: async (col: { path: string }) => {
    const prefix = `${col.path}/`;
    const docs = Array.from(store.entries())
      .filter(([k]) => k.startsWith(prefix) && !k.slice(prefix.length).includes('/'))
      .map(([k, val]) => ({
        id: k.slice(prefix.length),
        ref: { __type: 'doc', id: k.slice(prefix.length), path: k },
        data: () => cloneVal(val),
      }));
    return { empty: docs.length === 0, size: docs.length, docs };
  },
  setDoc: async (ref: { path: string }, data: Record<string, unknown>) => {
    store.set(ref.path, cloneVal(data));
  },
  updateDoc: async (ref: { path: string }, patch: Record<string, unknown>) => {
    const cur = store.get(ref.path);
    if (!cur) throw new Error(`Missing doc: ${ref.path}`);
    store.set(ref.path, { ...cur, ...cloneVal(patch) });
  },
  runTransaction: async (_db: unknown, fn: (tx: unknown) => Promise<unknown>) => {
    const ops: Array<{ type: 'set' | 'update' | 'delete'; path: string; data?: Record<string, unknown> }> = [];
    const txApi = {
      get: async (ref: { path: string; id: string }) => {
        const val = store.get(ref.path);
        return {
          id: ref.id,
          ref,
          exists: () => Boolean(val),
          data: () => (val ? cloneVal(val) : undefined),
        };
      },
      set: (ref: { path: string }, data: Record<string, unknown>) => {
        ops.push({ type: 'set', path: ref.path, data });
      },
      update: (ref: { path: string }, data: Record<string, unknown>) => {
        ops.push({ type: 'update', path: ref.path, data });
      },
      delete: (ref: { path: string }) => {
        ops.push({ type: 'delete', path: ref.path });
      },
    };
    const out = await fn(txApi);
    for (const op of ops) {
      if (op.type === 'set') store.set(op.path, cloneVal(op.data!));
      else if (op.type === 'update') {
        const cur = store.get(op.path) || {};
        store.set(op.path, { ...cur, ...cloneVal(op.data!) });
      } else {
        store.delete(op.path);
      }
    }
    return out;
  },
}));

import {
  flushOfflineQueueToServer,
  resolveQuarantinedItem,
} from '../src/services/ledger/offlineAndSharingService';
import { OfflineSyncView } from '../src/views/OfflineSyncView';

const ws: Workspace = {
  id: 'ws_off_1',
  name: 'Quỹ Nhóm',
  mode: 'GROUP',
  base_currency: 'VND',
  approval_required: false,
  default_settlement_mode: 'POOL_ONLY',
  default_rollover_mode: 'FULL_ROLLOVER',
  owner_uid: 'uid_owner_1',
  member_uids: ['uid_owner_1'],
  next_server_seq: 1,
  last_claimed_member_id: '',
  archived: false,
  created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-01T00:00:00Z',
};

const openCycle: Cycle = {
  id: 'cyc_open',
  workspace_id: ws.id,
  name: 'Kỳ 12',
  code: 'T12',
  status: 'OPEN',
  settlement_mode: 'POOL_ONLY',
  rollover_mode: 'FULL_ROLLOVER',
  public_token: 'pub_off_1',
  privacy_masked: false,
  opening_pool_balance: 0,
  source_cycle_id: '',
  start_date: '2026-12-01',
  end_date: '',
  closed_at: '',
  created_at: '2026-12-01T00:00:00Z',
};

const owner: WorkspaceMember = {
  id: 'mem_owner',
  workspace_id: ws.id,
  user_id: 'uid_owner_1',
  display_name: 'Chủ quỹ',
  member_kind: 'REAL',
  base_role: 'OWNER',
  default_weight: 1,
  sponsored_by_member_id: '',
  sub_group_id: '',
  claim_token: '',
  status: 'ACTIVE',
  merged_into_member_id: '',
  payment_bank_bin: '',
  payment_account_no: '',
  payment_account_name: '',
  created_at: '2026-12-01T00:00:00Z',
};

function makeQueuedTx(overrides: Partial<OfflineQueuedTx>): OfflineQueuedTx {
  return {
    client_tx_id: 'off_default',
    workspace_id: ws.id,
    cycle_id: openCycle.id,
    tx_type: 'EXPENSE',
    title: 'Chi mua nước',
    notes: '',
    payer_member_id: 'SYSTEM_POOL',
    fund_id: 'f_1',
    to_fund_id: '',
    payment_account_id: 'acc_1',
    to_payment_account_id: '',
    original_amount: 100000,
    original_currency: 'VND',
    exchange_rate: 1,
    base_amount: 100000,
    split_mode: 'EQUAL',
    splits: [{ member_id: owner.id, weight: 1, amount: 100000 }],
    e_invoice_tax_code: '',
    e_invoice_number: '',
    receipt_filename: '',
    occurred_at: '2026-12-10',
    queued_at: '2026-12-10T10:00:00Z',
    ...overrides,
  };
}

describe('Offline queue idempotent client_tx_id sync & partial rejection reporting', () => {
  beforeEach(() => {
    cleanup();
    store.clear();
    queuedItems.clear();
    removeOfflineSpy.mockClear();
    relinkReceiptSpy.mockClear();
    store.set(`workspaces/${ws.id}`, ws as unknown as Record<string, unknown>);
    store.set(`workspaces/${ws.id}/cycles/${openCycle.id}`, openCycle as unknown as Record<string, unknown>);
    store.set(`workspaces/${ws.id}/members/${owner.id}`, owner as unknown as Record<string, unknown>);
  });

  it('uses client_tx_id as Firestore document ID and avoids duplicates when re-synced', async () => {
    const item = makeQueuedTx({ client_tx_id: 'off_tx_idempotent_1', title: 'Mua cà phê' });
    queuedItems.set(item.client_tx_id, item);

    const first = await flushOfflineQueueToServer({
      workspace: ws,
      cycles: [openCycle],
      queue: [item],
      actor: owner,
    });
    expect(first).toEqual({ synced: 1, quarantined: 0, failed: [] });
    expect(store.has(`workspaces/${ws.id}/transactions/off_tx_idempotent_1`)).toBe(true);
    expect(store.get(`workspaces/${ws.id}`)?.next_server_seq).toBe(2);
    expect(relinkReceiptSpy).toHaveBeenCalledWith('off_tx_idempotent_1', 'off_tx_idempotent_1');

    // Simulate queue item not removed cleanly before replay -> retrying must be a no-op
    queuedItems.set(item.client_tx_id, item);
    const second = await flushOfflineQueueToServer({
      workspace: ws,
      cycles: [openCycle],
      queue: [item],
      actor: owner,
    });
    expect(second).toEqual({ synced: 1, quarantined: 0, failed: [] });
    const txDocs = Array.from(store.keys()).filter((k) => k.startsWith(`workspaces/${ws.id}/transactions/`));
    expect(txDocs).toHaveLength(1);
    expect(store.get(`workspaces/${ws.id}`)?.next_server_seq).toBe(2);
  });

  it('skips rejected entries, continues syncing remaining items, and reports failed entries in OfflineSyncView', async () => {
    const q1 = makeQueuedTx({ client_tx_id: 'off_good_1', title: 'Khoản hợp lệ 1', base_amount: 50000, original_amount: 50000, splits: [{ member_id: owner.id, weight: 1, amount: 50000 }] });
    // qBad has mismatched split sum (0 vs 100000) -> rejected by validateTransactionSplitSum
    const qBad = makeQueuedTx({ client_tx_id: 'off_bad_2', title: 'Khoản lỗi cần giữ lại', base_amount: 100000, original_amount: 100000, splits: [{ member_id: owner.id, weight: 1, amount: 10 }] });
    const q3 = makeQueuedTx({ client_tx_id: 'off_good_3', title: 'Khoản hợp lệ 3', base_amount: 80000, original_amount: 80000, splits: [{ member_id: owner.id, weight: 1, amount: 80000 }] });

    queuedItems.set(q1.client_tx_id, q1);
    queuedItems.set(qBad.client_tx_id, qBad);
    queuedItems.set(q3.client_tx_id, q3);

    const toastSpy = vi.fn();
    const refreshSpy = vi.fn();

    render(
      <OfflineSyncView
        workspace={ws}
        cycles={[openCycle]}
        members={[owner]}
        offlineQueue={[q1, qBad, q3]}
        syncQuarantine={[]}
        actorMember={owner}
        simulatedOffline={false}
        onToggleSimulatedOffline={vi.fn()}
        onRefreshQueue={refreshSpy}
        onOpenComposer={vi.fn()}
        lang="vi"
        onToast={toastSpy}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Đồng bộ ngay \(3\)/i }));

    const failureBox = await screen.findByTestId('offline-sync-failures');
    expect(failureBox.textContent).toContain('Khoản lỗi cần giữ lại');

    await waitFor(() => {
      expect(toastSpy).toHaveBeenCalledWith(expect.stringContaining('2 đã lưu'));
      expect(toastSpy).toHaveBeenCalledWith(expect.stringContaining('1 bị từ chối'));
    });

    // Good items committed under their client_tx_ids & removed from queue; bad item stayed in queue
    expect(store.has(`workspaces/${ws.id}/transactions/off_good_1`)).toBe(true);
    expect(store.has(`workspaces/${ws.id}/transactions/off_good_3`)).toBe(true);
    expect(store.has(`workspaces/${ws.id}/transactions/off_bad_2`)).toBe(false);
    expect(queuedItems.has('off_bad_2')).toBe(true);
    expect(queuedItems.has('off_good_1')).toBe(false);
    expect(queuedItems.has('off_good_3')).toBe(false);
  });

  it('blocks flushOfflineQueueToServer, resolveQuarantinedItem, and OfflineSyncView actions when workspace is archived', async () => {
    const archivedWs: Workspace = { ...ws, archived: true };
    const queued = makeQueuedTx({ client_tx_id: 'off_arch_1' });
    const quarantined = {
      id: 'q_1',
      workspace_id: ws.id,
      target_cycle_id: 'cyc_closed',
      client_tx_id: 'off_q_1',
      title: 'Chi bị lệch kỳ',
      tx_type: 'EXPENSE',
      base_amount: 50000,
      payer_member_id: 'SYSTEM_POOL',
      fund_id: 'f_1',
      payment_account_id: 'acc_1',
      reason: 'Kỳ đã khóa',
      status: 'QUARANTINED' as const,
      created_at: '2026-12-10T10:00:00Z',
    };

    await expect(
      flushOfflineQueueToServer({
        workspace: archivedWs,
        cycles: [openCycle],
        queue: [queued],
        actor: owner,
      }),
    ).rejects.toThrow(/lưu trữ/);

    await expect(
      resolveQuarantinedItem({
        workspace: archivedWs,
        quarantined,
        action: 'DISCARD',
        members: [owner],
        actor: owner,
      }),
    ).rejects.toThrow(/lưu trữ/);

    render(
      <OfflineSyncView
        workspace={archivedWs}
        cycles={[openCycle]}
        members={[owner]}
        offlineQueue={[queued]}
        syncQuarantine={[quarantined]}
        actorMember={owner}
        simulatedOffline={false}
        onToggleSimulatedOffline={vi.fn()}
        onRefreshQueue={vi.fn()}
        onOpenComposer={vi.fn()}
        lang="vi"
        onToast={vi.fn()}
      />,
    );

    expect(screen.getByRole('status').textContent).toContain('Quỹ này đã được lưu trữ');
    expect(screen.queryByRole('button', { name: /\+ Ghi giao dịch/ })).toBeNull();
    expect((screen.getByRole('button', { name: /Đồng bộ ngay/ }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: /Chuyển sang/ }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: /Hủy bỏ/ }) as HTMLButtonElement).disabled).toBe(true);
  });
});
