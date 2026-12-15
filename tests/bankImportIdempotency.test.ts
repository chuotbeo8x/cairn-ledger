import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ContributionRequest, Cycle, Workspace, WorkspaceMember } from '../src/types/ledger';

const { store, eventOrder, markerWriteFailure, failWritePath } = vi.hoisted(() => ({
  store: new Map<string, Record<string, unknown>>(),
  eventOrder: [] as string[],
  markerWriteFailure: { fail: false },
  failWritePath: { prefix: '' },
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

vi.mock('../src/services/ledger/shared.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/services/ledger/shared.ts')>();
  return {
    ...actual,
    appendAuditLog: vi.fn(async () => {}),
  };
});

// Track transaction serialization cleanly like real Firestore optimistic concurrency retry
let txQueue = Promise.resolve();

vi.mock('../src/lib/dataStore.ts', () => ({
  doc: (_ref: unknown, ...segments: string[]) => ({
    __type: 'doc',
    id: segments[segments.length - 1],
    path: segments.join('/'),
  }),
  getDoc: async (ref: { path: string; id: string }) => {
    const val = store.get(ref.path);
    return {
      id: ref.id,
      ref,
      exists: () => Boolean(val),
      data: () => (val ? cloneVal(val) : undefined),
    };
  },
  setDoc: async (ref: { path: string }, data: Record<string, unknown>) => {
    eventOrder.push(`setDoc:${ref.path}`);
    store.set(ref.path, cloneVal(data));
  },
  updateDoc: async (ref: { path: string }, patch: Record<string, unknown>) => {
    eventOrder.push(`updateDoc:${ref.path}`);
    const cur = store.get(ref.path);
    if (!cur) throw new Error(`Missing doc: ${ref.path}`);
    store.set(ref.path, { ...cur, ...cloneVal(patch) });
  },
  deleteDoc: async (ref: { path: string }) => {
    store.delete(ref.path);
  },
  writeBatch: () => {
    const ops: Array<{ type: 'set' | 'update' | 'delete'; path: string; data?: Record<string, unknown> }> = [];
    return {
      set: (ref: { path: string }, data: Record<string, unknown>) => ops.push({ type: 'set', path: ref.path, data }),
      update: (ref: { path: string }, data: Record<string, unknown>) => ops.push({ type: 'update', path: ref.path, data }),
      delete: (ref: { path: string }) => ops.push({ type: 'delete', path: ref.path }),
      commit: async () => {
        for (const op of ops) {
          eventOrder.push(`batch.${op.type}:${op.path}`);
          if (op.type === 'set') store.set(op.path, cloneVal(op.data!));
          else if (op.type === 'update') {
            const cur = store.get(op.path);
            if (!cur) throw new Error(`Missing doc: ${op.path}`);
            store.set(op.path, { ...cur, ...cloneVal(op.data!) });
          } else {
            store.delete(op.path);
          }
        }
      },
    };
  },
  runTransaction: async (_db: unknown, fn: (tx: unknown) => Promise<unknown>) => {
    const run = txQueue.then(async () => {
      const pending: Array<{ type: 'set' | 'update' | 'delete'; path: string; data?: Record<string, unknown> }> = [];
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
          pending.push({ type: 'set', path: ref.path, data });
        },
        update: (ref: { path: string }, data: Record<string, unknown>) => {
          pending.push({ type: 'update', path: ref.path, data });
        },
        delete: (ref: { path: string }) => {
          pending.push({ type: 'delete', path: ref.path });
        },
      };
      const out = await fn(txApi);
      if (pending.length > 0 && markerWriteFailure.fail) {
        throw new Error('Permission denied writing processed_bank_txs');
      }
      const failOp = failWritePath.prefix
        ? pending.find((w) => w.path.includes(failWritePath.prefix))
        : undefined;
      if (failOp) {
        throw new Error(`Simulated write failure on ${failOp.path}`);
      }
      for (const w of pending) {
        eventOrder.push(`tx.${w.type}:${w.path}`);
        if (w.type === 'set') store.set(w.path, cloneVal(w.data!));
        else if (w.type === 'update') {
          const cur = store.get(w.path) || {};
          store.set(w.path, { ...cur, ...cloneVal(w.data!) });
        } else {
          store.delete(w.path);
        }
      }
      return out;
    });
    txQueue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  },
}));

import {
  buildDeterministicBankRowId,
  ingestBankWebhook,
  resolveCsvRowExternalId,
} from '../src/services/ledger/recurringAndCollectionService';

const ws: Workspace = {
  id: 'ws_bank_1',
  name: 'Quỹ Lớp',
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

const cyc: Cycle = {
  id: 'cyc_1',
  workspace_id: 'ws_bank_1',
  name: 'Kỳ 12',
  code: 'T12',
  status: 'OPEN',
  settlement_mode: 'POOL_ONLY',
  rollover_mode: 'FULL_ROLLOVER',
  public_token: 'pub_1',
  privacy_masked: false,
  opening_pool_balance: 0,
  source_cycle_id: '',
  start_date: '2026-12-01',
  end_date: '',
  closed_at: '',
  created_at: '2026-12-01T00:00:00Z',
};

const owner: WorkspaceMember = {
  id: 'mem_1',
  workspace_id: 'ws_bank_1',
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

describe('Bank CSV import idempotency & marker-first ordering', () => {
  beforeEach(() => {
    store.clear();
    eventOrder.length = 0;
    markerWriteFailure.fail = false;
    store.set(`workspaces/${ws.id}`, ws as unknown as Record<string, unknown>);
    store.set(`workspaces/${ws.id}/cycles/${cyc.id}`, cyc as unknown as Record<string, unknown>);
    store.set(`workspaces/${ws.id}/members/${owner.id}`, owner as unknown as Record<string, unknown>);
  });

  it('derives identical deterministic IDs for rows without bank ref ID and distinguishes duplicate rows inside the same file', () => {
    const idA = buildDeterministicBankRowId({
      date: '2026-12-05',
      amount: 200000,
      content: 'T12 M01 NOP QUY',
      sender: 'Nguyen Van A',
    });
    const idB = buildDeterministicBankRowId({
      date: '  2026-12-05 ',
      amount: 200000,
      content: 't12  m01 nop quy',
      sender: 'NGUYEN VAN A',
    });
    expect(idA).toBe(idB);
    expect(idA).toMatch(/^CSV_DET_/);

    const fileRun1Occ = new Map<string, number>();
    const r1First = resolveCsvRowExternalId({
      date: '2026-12-05',
      amount: 200000,
      content: 'NOP QUY',
      sender: 'An',
      occurrenceMap: fileRun1Occ,
    });
    const r1Second = resolveCsvRowExternalId({
      date: '2026-12-05',
      amount: 200000,
      content: 'NOP QUY',
      sender: 'An',
      occurrenceMap: fileRun1Occ,
    });
    expect(r1First).not.toBe(r1Second);

    // Re-importing same file produces identical deterministic sequence
    const fileRun2Occ = new Map<string, number>();
    expect(
      resolveCsvRowExternalId({
        date: '2026-12-05',
        amount: 200000,
        content: 'NOP QUY',
        sender: 'An',
        occurrenceMap: fileRun2Occ,
      }),
    ).toBe(r1First);
    expect(
      resolveCsvRowExternalId({
        date: '2026-12-05',
        amount: 200000,
        content: 'NOP QUY',
        sender: 'An',
        occurrenceMap: fileRun2Occ,
      }),
    ).toBe(r1Second);
  });

  it('writes processed_bank_txs marker BEFORE posting contribution and aborts if marker fails', async () => {
    const req: ContributionRequest = {
      id: 'req_1',
      workspace_id: ws.id,
      cycle_id: cyc.id,
      member_id: owner.id,
      fund_id: 'f_1',
      kind: 'FIXED_QUOTA',
      title: 'Đóng quỹ T12',
      reference_code: 'T12 M01',
      expected_amount: 200000,
      paid_amount: 0,
      prepaid_credit_applied: 0,
      opening_debt_added: 0,
      status: 'UNPAID',
      due_date: '2026-12-10',
      created_at: '2026-12-01T00:00:00Z',
    };
    store.set(`workspaces/${ws.id}/contribution_requests/${req.id}`, req as unknown as Record<string, unknown>);

    const detExtId = buildDeterministicBankRowId({
      date: '2026-12-05',
      amount: 200000,
      content: 'T12 M01',
      sender: 'Nguyen A',
    });

    // 1. Marker write failure MUST throw and leave contribution_request untouched & ZERO txs
    markerWriteFailure.fail = true;
    await expect(
      ingestBankWebhook({
        workspace: ws,
        cycle: cyc,
        provider: 'CSV',
        externalTxId: detExtId,
        amount: 200000,
        transferContent: 'T12 M01',
        senderName: 'Nguyen A',
        paymentAccountId: 'acc_1',
        contributionRequests: [req],
        existingUnmatched: [],
        actor: owner,
      }),
    ).rejects.toThrow(/processed_bank_txs/);

    const txsAfterFail = Array.from(store.keys()).filter((k) => k.includes('/transactions/'));
    expect(txsAfterFail).toHaveLength(0);
    expect(store.get(`workspaces/${ws.id}/contribution_requests/${req.id}`)?.paid_amount).toBe(0);

    // 2. Normal run writes processed_bank_txs marker FIRST, then updates contribution_request & creates tx
    markerWriteFailure.fail = false;
    const ok = await ingestBankWebhook({
      workspace: ws,
      cycle: cyc,
      provider: 'CSV',
      externalTxId: detExtId,
      amount: 200000,
      transferContent: 'T12 M01',
      senderName: 'Nguyen A',
      paymentAccountId: 'acc_1',
      contributionRequests: [req],
      existingUnmatched: [],
      actor: owner,
    });
    expect(ok.matched).toBe(true);
    expect(eventOrder[0]).toMatch(/^tx\.set:workspaces\/ws_bank_1\/processed_bank_txs\/ext_/);
    expect(eventOrder.some((e) => e.includes('/contribution_requests/'))).toBe(true);
  });

  it('prevents duplicates when two devices import identical rows concurrently', async () => {
    const detExtId = buildDeterministicBankRowId({
      date: '2026-12-06',
      amount: 350000,
      content: 'Chuyen khoan chung',
      sender: 'Tran B',
    });

    const [resA, resB] = await Promise.all([
      ingestBankWebhook({
        workspace: ws,
        cycle: cyc,
        provider: 'CSV',
        externalTxId: detExtId,
        amount: 350000,
        transferContent: 'Chuyen khoan chung',
        senderName: 'Tran B',
        paymentAccountId: 'acc_1',
        contributionRequests: [],
        existingUnmatched: [],
        actor: owner,
      }),
      ingestBankWebhook({
        workspace: ws,
        cycle: cyc,
        provider: 'CSV',
        externalTxId: detExtId,
        amount: 350000,
        transferContent: 'Chuyen khoan chung',
        senderName: 'Tran B',
        paymentAccountId: 'acc_1',
        contributionRequests: [],
        existingUnmatched: [],
        actor: owner,
      }),
    ]);

    const dupCount = [resA, resB].filter((r) => r.duplicate).length;
    const createdCount = [resA, resB].filter((r) => !r.duplicate).length;
    expect(dupCount).toBe(1);
    expect(createdCount).toBe(1);

    const unmatchedDocs = Array.from(store.keys()).filter((k) =>
      k.startsWith(`workspaces/${ws.id}/unmatched_incoming/`),
    );
    expect(unmatchedDocs).toHaveLength(1);
    expect(eventOrder.some((e) => e.includes('/audit_logs/'))).toBe(true);
  });

  it('rolls back processed_bank_txs and transaction atomically if contribution_requests update fails, allowing clean retry', async () => {
    const req: ContributionRequest = {
      id: 'req_atomic_1',
      workspace_id: ws.id,
      cycle_id: cyc.id,
      member_id: owner.id,
      fund_id: 'f_1',
      kind: 'FIXED_QUOTA',
      title: 'Đóng quỹ T12',
      reference_code: 'T12 ATM',
      expected_amount: 300000,
      paid_amount: 0,
      prepaid_credit_applied: 0,
      opening_debt_added: 0,
      status: 'UNPAID',
      due_date: '2026-12-10',
      created_at: '2026-12-01T00:00:00Z',
    };
    store.set(`workspaces/${ws.id}/contribution_requests/${req.id}`, req as unknown as Record<string, unknown>);

    failWritePath.prefix = `/contribution_requests/${req.id}`;
    try {
      await expect(
        ingestBankWebhook({
          workspace: ws,
          cycle: cyc,
          provider: 'SEPAY',
          externalTxId: 'SEPAY_FAIL_RETRY_1',
          amount: 300000,
          transferContent: 'T12 ATM',
          senderName: 'Nguyen C',
          paymentAccountId: 'acc_1',
          contributionRequests: [req],
          existingUnmatched: [],
          actor: owner,
        }),
      ).rejects.toThrow(/Simulated write failure/);
    } finally {
      failWritePath.prefix = '';
    }

    // ZERO partial writes left behind: no marker, no transaction, request still UNPAID
    expect(Array.from(store.keys()).filter((k) => k.includes('/processed_bank_txs/'))).toHaveLength(0);
    expect(Array.from(store.keys()).filter((k) => k.includes('/transactions/'))).toHaveLength(0);
    expect(store.get(`workspaces/${ws.id}/contribution_requests/${req.id}`)?.paid_amount).toBe(0);

    // Retry succeeds cleanly and writes marker + transaction + request update atomically
    const retryRes = await ingestBankWebhook({
      workspace: ws,
      cycle: cyc,
      provider: 'SEPAY',
      externalTxId: 'SEPAY_FAIL_RETRY_1',
      amount: 300000,
      transferContent: 'T12 ATM',
      senderName: 'Nguyen C',
      paymentAccountId: 'acc_1',
      contributionRequests: [req],
      existingUnmatched: [],
      actor: owner,
    });
    expect(retryRes.matched).toBe(true);
    expect(retryRes.updatedRequest?.status).toBe('PAID');
    expect(retryRes.updatedRequest?.paid_amount).toBe(300000);
    expect(Array.from(store.keys()).filter((k) => k.includes('/processed_bank_txs/'))).toHaveLength(1);
    expect(Array.from(store.keys()).filter((k) => k.includes('/transactions/'))).toHaveLength(1);
    expect(store.get(`workspaces/${ws.id}/contribution_requests/${req.id}`)?.status).toBe('PAID');
  });
});
