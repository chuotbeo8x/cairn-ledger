import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type DocMap = Map<string, Record<string, unknown>>;

const store: DocMap = new Map();

function clone<T>(val: T): T {
  return JSON.parse(JSON.stringify(val)) as T;
}

function applyPatch(target: Record<string, unknown>, patch: Record<string, unknown>): Record<string, unknown> {
  const next = clone(target);
  for (const [k, v] of Object.entries(patch)) {
    if (v && typeof v === 'object' && '__arrayUnion' in (v as Record<string, unknown>)) {
      const additions = (v as { __arrayUnion: unknown[] }).__arrayUnion;
      const prev = Array.isArray(next[k]) ? [...(next[k] as unknown[])] : [];
      for (const item of additions) {
        if (!prev.includes(item)) prev.push(item);
      }
      next[k] = prev;
      continue;
    }
    if (k.includes('.')) {
      const parts = k.split('.');
      let cursor: Record<string, unknown> = next;
      for (let i = 0; i < parts.length - 1; i++) {
        const part = parts[i];
        if (!cursor[part] || typeof cursor[part] !== 'object') {
          cursor[part] = {};
        }
        cursor = cursor[part] as Record<string, unknown>;
      }
      cursor[parts[parts.length - 1]] = clone(v);
    } else {
      next[k] = clone(v);
    }
  }
  return next;
}

function makeDocRef(segments: string[]) {
  const path = segments.join('/');
  return {
    path,
    id: segments[segments.length - 1] || '',
  };
}

function makeSnap(path: string, id: string) {
  const data = store.get(path);
  return {
    id,
    ref: makeDocRef(path.split('/')),
    exists: () => data !== undefined,
    data: () => (data ? clone(data) : undefined),
  };
}

let txQueue = Promise.resolve();
const txControl = { retriesRemaining: 0, failWritePathPrefix: '' };

vi.mock('firebase/firestore', () => ({
  arrayUnion: (...items: unknown[]) => ({ __arrayUnion: items }),
  collection: (_db: unknown, ...segments: string[]) => ({ path: segments.join('/') }),
  doc: (_db: unknown, ...segments: string[]) => makeDocRef(segments),
  where: (field: string, op: string, value: unknown) => ({ type: 'where', field, op, value }),
  orderBy: (field: string, dir: string) => ({ type: 'orderBy', field, dir }),
  limit: (n: number) => ({ type: 'limit', n }),
  query: (ref: { path: string }, ...constraints: unknown[]) => ({ ref, constraints }),
  getDoc: async (ref: { path: string; id: string }) => makeSnap(ref.path, ref.id),
  getDocs: async (q: { ref?: { path: string }; path?: string; constraints?: Array<{ type: string; field?: string; op?: string; value?: unknown; n?: number }> }) => {
    const colPath = q.ref?.path ?? q.path ?? '';
    const prefix = `${colPath}/`;
    let docs = Array.from(store.entries())
      .filter(([k]) => k.startsWith(prefix) && !k.slice(prefix.length).includes('/'))
      .map(([k, v]) => {
        const parts = k.split('/');
        return {
          id: parts[parts.length - 1],
          ref: makeDocRef(parts),
          data: () => clone(v),
        };
      });
    for (const c of q.constraints ?? []) {
      if (c.type === 'where' && c.field && c.op === '==') {
        docs = docs.filter((d) => d.data()[c.field!] === c.value);
      }
      if (c.type === 'limit' && typeof c.n === 'number') {
        docs = docs.slice(0, c.n);
      }
    }
    return { empty: docs.length === 0, size: docs.length, docs };
  },
  setDoc: async (ref: { path: string }, data: Record<string, unknown>) => {
    store.set(ref.path, clone(data));
  },
  updateDoc: async (ref: { path: string }, patch: Record<string, unknown>) => {
    const cur = store.get(ref.path);
    if (!cur) throw new Error(`Missing doc for update: ${ref.path}`);
    store.set(ref.path, applyPatch(cur, patch));
  },
  deleteDoc: async (ref: { path: string }) => {
    store.delete(ref.path);
  },
  writeBatch: () => {
    const ops: Array<
      | { type: 'set'; path: string; data: Record<string, unknown> }
      | { type: 'update'; path: string; patch: Record<string, unknown> }
      | { type: 'delete'; path: string }
    > = [];
    return {
      set: (ref: { path: string }, data: Record<string, unknown>) => ops.push({ type: 'set', path: ref.path, data }),
      update: (ref: { path: string }, patch: Record<string, unknown>) => ops.push({ type: 'update', path: ref.path, patch }),
      delete: (ref: { path: string }) => ops.push({ type: 'delete', path: ref.path }),
      commit: async () => {
        const backup = new Map(Array.from(store.entries()).map(([k, v]) => [k, clone(v)]));
        try {
          for (const op of ops) {
            if (op.type === 'set') store.set(op.path, clone(op.data));
            else if (op.type === 'update') {
              const cur = store.get(op.path);
              if (!cur) throw new Error(`Missing doc in batch.update: ${op.path}`);
              store.set(op.path, applyPatch(cur, op.patch));
            } else {
              store.delete(op.path);
            }
          }
        } catch (err) {
          store.clear();
          for (const [k, v] of backup.entries()) store.set(k, v);
          throw err;
        }
      },
    };
  },
  runTransaction: async (_db: unknown, fn: (tx: unknown) => Promise<unknown>) => {
    const run = txQueue.then(async () => {
      const executeAttempt = async () => {
        const snapshot = new Map(Array.from(store.entries()).map(([k, v]) => [k, clone(v)]));
        const pendingWrites: Array<{ path: string; apply: () => void }> = [];
        const txApi = {
          get: async (ref: { path: string; id: string }) => makeSnap(ref.path, ref.id),
          set: (ref: { path: string }, data: Record<string, unknown>) => {
            pendingWrites.push({
              path: ref.path,
              apply: () => {
                store.set(ref.path, clone(data));
              },
            });
          },
          update: (ref: { path: string }, patch: Record<string, unknown>) => {
            pendingWrites.push({
              path: ref.path,
              apply: () => {
                const cur = store.get(ref.path);
                if (!cur) throw new Error(`Missing doc in tx.update: ${ref.path}`);
                store.set(ref.path, applyPatch(cur, patch));
              },
            });
          },
          delete: (ref: { path: string }) => {
            pendingWrites.push({
              path: ref.path,
              apply: () => {
                store.delete(ref.path);
              },
            });
          },
        };
        try {
          const result = await fn(txApi);
          if (txControl.failWritePathPrefix) {
            const hit = pendingWrites.find((w) => w.path.includes(txControl.failWritePathPrefix));
            if (hit) {
              throw new Error(`Simulated transaction write failure: ${hit.path}`);
            }
          }
          if (txControl.retriesRemaining > 0) {
            txControl.retriesRemaining -= 1;
            return { retry: true as const, result };
          }
          for (const w of pendingWrites) w.apply();
          return { retry: false as const, result };
        } catch (err) {
          store.clear();
          for (const [k, v] of snapshot.entries()) store.set(k, v);
          throw err;
        }
      };
      while (true) {
        const outcome = await executeAttempt();
        if (!outcome.retry) return outcome.result;
      }
    });
    txQueue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  },
}));

vi.mock('../src/lib/firebase.ts', () => ({
  auth: { currentUser: { uid: 'uid_owner', email: 'owner@example.com' } },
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

import { buildWorkspaceJsonExport } from '../src/core/exportEngine.ts';
import { computeCycleMetrics } from '../src/core/ledgerMath.ts';
import { clearAllOfflineData, enqueueOfflineTx, listOfflineQueue } from '../src/core/offlineDb.ts';
import {
  importNativeWorkspaceBundle,
  parseFundHubBackup,
} from '../src/services/import/nativeBackupService.ts';
import {
  confirmSettlementItemPaid,
  executeInterCycleRollover,
  getRolloverDocIds,
  settleOverdueDebt,
  syncCycleOpeningBalance,
  settlementItemHasLedgerEntry,
  undoPaidSettlementSync,
} from '../src/services/ledger/cycleAndSettlementService.ts';
import {
  flushOfflineQueueToServer,
  resolveQuarantinedItem,
} from '../src/services/ledger/offlineAndSharingService.ts';
import {
  buildCycleSummarySnapshot,
  reconcileClosedCycleSummaries,
} from '../src/services/ledger/subscriptionService.ts';
import {
  allocateUnmatchedIncoming,
  ingestBankWebhook,
} from '../src/services/ledger/recurringAndCollectionService.ts';
import {
  postLedgerTransaction,
  reviewPendingTransaction,
  updatePendingTransaction,
} from '../src/services/ledger/transactionService.ts';
import {
  ContributionRequest,
  Cycle,
  OverdueDebt,
  Fund,
  LedgerTransaction,
  PaymentAccount,
  SettlementItem,
  SyncQuarantine,
  SYSTEM_POOL_ID,
  UnmatchedIncoming,
  Workspace,
  WorkspaceMember,
} from '../src/types/ledger.ts';

const NOW = '2026-12-01T00:00:00.000Z';

function makeWorkspace(overrides: Partial<Workspace> = {}): Workspace {
  return {
    id: 'ws_1',
    name: 'Nhóm Du Lịch',
    mode: 'GROUP',
    base_currency: 'VND',
    approval_required: false,
    default_settlement_mode: 'POOL_ONLY',
    default_rollover_mode: 'FULL_ROLLOVER',
    owner_uid: 'uid_owner',
    member_uids: ['uid_owner', 'uid_member'],
    member_roles: { uid_owner: 'OWNER', uid_member: 'MEMBER' },
    next_server_seq: 1,
    last_claimed_member_id: '',
    archived: false,
    created_at: NOW,
    updated_at: NOW,
    ...overrides,
  };
}

function makeCycle(id = 'cyc_1', status: Cycle['status'] = 'OPEN'): Cycle {
  return {
    id,
    workspace_id: 'ws_1',
    name: `Kỳ ${id}`,
    code: 'CK202612',
    status,
    settlement_mode: 'POOL_ONLY',
    rollover_mode: 'FULL_ROLLOVER',
    public_token: `pub_${id}_12345678`,
    privacy_masked: false,
    opening_pool_balance: 0,
    source_cycle_id: '',
    start_date: '2026-12-01',
    end_date: '',
    closed_at: status === 'CLOSED' ? NOW : '',
    created_at: NOW,
  };
}

function makeMember(
  id: string,
  role: WorkspaceMember['base_role'],
  kind: WorkspaceMember['member_kind'] = 'REAL',
): WorkspaceMember {
  return {
    id,
    workspace_id: 'ws_1',
    user_id: kind === 'REAL' ? `uid_${id}` : '',
    display_name: `Member ${id}`,
    member_kind: kind,
    base_role: role,
    default_weight: 1,
    sponsored_by_member_id: '',
    sub_group_id: '',
    claim_token: '',
    status: 'ACTIVE',
    merged_into_member_id: '',
    payment_bank_bin: '',
    payment_account_no: '',
    payment_account_name: '',
    created_at: NOW,
  };
}

function listDocsIn(colPath: string): Record<string, unknown>[] {
  const prefix = `${colPath}/`;
  return Array.from(store.entries())
    .filter(([k]) => k.startsWith(prefix) && !k.slice(prefix.length).includes('/'))
    .map(([, v]) => clone(v));
}

describe('Service workflows integration tests', () => {
  beforeEach(async () => {
    store.clear();
    await clearAllOfflineData();
  });

  it('enforces e-invoice locking/rollback, refund cap, pending draft edit lock swap, and release on REJECTED', async () => {
    const ws = makeWorkspace({ mode: 'ORGANIZATION', approval_required: true });
    const cyc = makeCycle('cyc_1', 'OPEN');
    const owner = makeMember('owner', 'OWNER');
    const member = makeMember('member', 'MEMBER');
    store.set(`workspaces/${ws.id}`, ws as unknown as Record<string, unknown>);
    store.set(`workspaces/${ws.id}/cycles/${cyc.id}`, cyc as unknown as Record<string, unknown>);

    const tx1 = await postLedgerTransaction({
      workspace: ws,
      cycle: cyc,
      actorMember: member,
      txType: 'EXPENSE',
      title: 'Mua thiết bị',
      payerMemberId: SYSTEM_POOL_ID,
      fundId: 'f1',
      paymentAccountId: 'a1',
      originalAmount: 200_000,
      originalCurrency: 'VND',
      exchangeRate: 1,
      baseAmount: 200_000,
      splitMode: 'EQUAL',
      splits: [
        { member_id: 'owner', weight: 1, amount: 100_000 },
        { member_id: 'member', weight: 1, amount: 100_000 },
      ],
      eInvoiceTaxCode: '0101-234-567',
      eInvoiceNumber: 'HD/001',
    });

    expect(tx1.status).toBe('PENDING');
    expect(tx1.server_seq).toBe(1);
    expect(store.get(`workspaces/${ws.id}`)?.next_server_seq).toBe(2);
    expect(store.has(`workspaces/${ws.id}/einvoice_index/0101234567_HD001`)).toBe(true);

    // Duplicate e-invoice triggers transaction rollback (seq stays 2, tx count stays 1)
    await expect(
      postLedgerTransaction({
        workspace: ws,
        cycle: cyc,
        actorMember: member,
        txType: 'EXPENSE',
        title: 'Nộp trùng HĐ',
        payerMemberId: SYSTEM_POOL_ID,
        fundId: 'f1',
        paymentAccountId: 'a1',
        originalAmount: 50_000,
        originalCurrency: 'VND',
        exchangeRate: 1,
        baseAmount: 50_000,
        splitMode: 'NONE',
        splits: [],
        eInvoiceTaxCode: '0101234567',
        eInvoiceNumber: 'HD001',
      }),
    ).rejects.toThrow(/Hóa đơn điện tử trùng lặp/);
    expect(store.get(`workspaces/${ws.id}`)?.next_server_seq).toBe(2);
    expect(listDocsIn(`workspaces/${ws.id}/transactions`)).toHaveLength(1);

    // Edit PENDING transaction swaps e-invoice lock atomically
    await updatePendingTransaction({
      workspace: ws,
      tx: tx1,
      actorMember: member,
      title: 'Mua thiết bị (sửa HĐ)',
      payerMemberId: SYSTEM_POOL_ID,
      fundId: 'f1',
      paymentAccountId: 'a1',
      originalAmount: 200_000,
      originalCurrency: 'VND',
      exchangeRate: 1,
      baseAmount: 200_000,
      splitMode: 'EQUAL',
      splits: tx1.splits,
      eInvoiceTaxCode: '0101234567',
      eInvoiceNumber: 'HD002',
    });
    expect(store.has(`workspaces/${ws.id}/einvoice_index/0101234567_HD001`)).toBe(false);
    expect(store.has(`workspaces/${ws.id}/einvoice_index/0101234567_HD002`)).toBe(true);

    // Rejecting PENDING releases the new e-invoice lock so it can be reused
    const updatedTx1 = store.get(`workspaces/${ws.id}/transactions/${tx1.id}`) as unknown as LedgerTransaction;
    await reviewPendingTransaction({
      workspaceId: ws.id,
      workspace: ws,
      tx: updatedTx1,
      decision: 'REJECTED',
      approver: owner,
    });
    expect(store.get(`workspaces/${ws.id}/transactions/${tx1.id}`)?.status).toBe('REJECTED');
    expect(store.has(`workspaces/${ws.id}/einvoice_index/0101234567_HD002`)).toBe(false);

    // Reusing HD002 now succeeds and gets approved; REFUND over remaining cap is blocked
    const tx2 = await postLedgerTransaction({
      workspace: ws,
      cycle: cyc,
      actorMember: owner,
      txType: 'EXPENSE',
      title: 'Nộp lại HĐ002',
      payerMemberId: SYSTEM_POOL_ID,
      fundId: 'f1',
      paymentAccountId: 'a1',
      originalAmount: 100_000,
      originalCurrency: 'VND',
      exchangeRate: 1,
      baseAmount: 100_000,
      splitMode: 'NONE',
      splits: [],
      eInvoiceTaxCode: '0101234567',
      eInvoiceNumber: 'HD002',
      forceApproved: true,
    });
    await expect(
      postLedgerTransaction({
        workspace: ws,
        cycle: cyc,
        actorMember: owner,
        txType: 'REFUND',
        title: 'Hoàn tiền vượt mức',
        payerMemberId: SYSTEM_POOL_ID,
        fundId: 'f1',
        paymentAccountId: 'a1',
        originalAmount: 150_000,
        originalCurrency: 'VND',
        exchangeRate: 1,
        baseAmount: 150_000,
        splitMode: 'NONE',
        splits: [],
        parentTransactionId: tx2.id,
        existingTransactions: [tx2],
        forceApproved: true,
      }),
    ).rejects.toThrow(/vượt quá/);
  });

  it('handles bank webhook longest-prefix matching, idempotency, unmatched fallback, and 1-to-many allocation', async () => {
    const ws = makeWorkspace();
    const cyc = makeCycle('cyc_1', 'OPEN');
    const owner = makeMember('owner', 'OWNER');
    const member = makeMember('member', 'MEMBER');
    store.set(`workspaces/${ws.id}`, ws as unknown as Record<string, unknown>);
    store.set(`workspaces/${ws.id}/cycles/${cyc.id}`, cyc as unknown as Record<string, unknown>);

    const reqShort: ContributionRequest = {
      id: 'req_1',
      workspace_id: ws.id,
      cycle_id: cyc.id,
      member_id: 'owner',
      fund_id: 'f1',
      kind: 'FIXED_QUOTA',
      title: 'Đóng quỹ Owner',
      reference_code: 'CK202612 M1',
      expected_amount: 300_000,
      paid_amount: 0,
      prepaid_credit_applied: 0,
      opening_debt_added: 0,
      status: 'UNPAID',
      due_date: '2026-12-15',
      created_at: NOW,
    };
    const reqLong: ContributionRequest = {
      ...reqShort,
      id: 'req_10',
      member_id: 'member',
      title: 'Đóng quỹ Member 10',
      reference_code: 'CK202612 M10',
    };
    store.set(`workspaces/${ws.id}/contribution_requests/${reqShort.id}`, reqShort as unknown as Record<string, unknown>);
    store.set(`workspaces/${ws.id}/contribution_requests/${reqLong.id}`, reqLong as unknown as Record<string, unknown>);

    // Longest-prefix + gateway stripped hyphens/punctuation match
    const matchRes = await ingestBankWebhook({
      workspace: ws,
      cycle: cyc,
      provider: 'SEPAY',
      externalTxId: 'FT-1001',
      amount: 150_000,
      transferContent: 'MBVCB.99123 CK202612-M10 dong quy T12',
      senderName: 'NGUYEN VAN B',
      paymentAccountId: 'a1',
      contributionRequests: [reqShort, reqLong],
      existingUnmatched: [],
      actor: owner,
    });
    expect(matchRes.matched).toBe(true);
    expect(matchRes.updatedRequest?.id).toBe('req_10');
    expect(matchRes.updatedRequest?.status).toBe('PARTIAL');
    expect(store.has(`workspaces/${ws.id}/processed_bank_txs/ext_FT-1001`)).toBe(true);

    // Duplicate webhook externalTxId is idempotently rejected
    const dupRes = await ingestBankWebhook({
      workspace: ws,
      cycle: cyc,
      provider: 'SEPAY',
      externalTxId: 'FT-1001',
      amount: 150_000,
      transferContent: 'MBVCB.99123 CK202612-M10',
      senderName: 'NGUYEN VAN B',
      paymentAccountId: 'a1',
      contributionRequests: [reqShort, reqLong],
      existingUnmatched: [],
      actor: owner,
    });
    expect(dupRes.duplicate).toBe(true);

    // Unrecognized content queues into unmatched_incoming
    const unmRes = await ingestBankWebhook({
      workspace: ws,
      cycle: cyc,
      provider: 'CASSO',
      externalTxId: 'CASSO-2002',
      amount: 450_000,
      transferContent: 'Chuyen khoan gop 2 nguoi',
      senderName: 'TRAN THI C',
      paymentAccountId: 'a1',
      contributionRequests: [reqShort, matchRes.updatedRequest!],
      existingUnmatched: [],
      actor: owner,
    });
    expect(unmRes.matched).toBe(false);
    expect(unmRes.createdUnmatched?.status).toBe('UNMATCHED');

    const unmatchedItem = unmRes.createdUnmatched as UnmatchedIncoming;

    // Non-admin MEMBER is blocked from 1-to-many allocation
    await expect(
      allocateUnmatchedIncoming({
        workspace: ws,
        cycle: cyc,
        item: unmatchedItem,
        fundId: 'f1',
        allocations: [{ member_id: 'owner', amount: 450_000, request_id: 'req_1' }],
        contributionRequests: [reqShort, matchRes.updatedRequest!],
        actor: member,
      }),
    ).rejects.toThrow(/Chủ quỹ/);

    // Sum mismatch is rejected
    await expect(
      allocateUnmatchedIncoming({
        workspace: ws,
        cycle: cyc,
        item: unmatchedItem,
        fundId: 'f1',
        allocations: [{ member_id: 'owner', amount: 400_000, request_id: 'req_1' }],
        contributionRequests: [reqShort, matchRes.updatedRequest!],
        actor: owner,
      }),
    ).rejects.toThrow(/bằng đúng/);

    // Valid 1-to-many allocation settles both requests and marks unmatched item ALLOCATED
    await allocateUnmatchedIncoming({
      workspace: ws,
      cycle: cyc,
      item: unmatchedItem,
      fundId: 'f1',
      allocations: [
        { member_id: 'owner', amount: 300_000, request_id: 'req_1' },
        { member_id: 'member', amount: 150_000, request_id: 'req_10' },
      ],
      contributionRequests: [reqShort, matchRes.updatedRequest!],
      actor: owner,
    });
    expect(store.get(`workspaces/${ws.id}/unmatched_incoming/${unmatchedItem.id}`)?.status).toBe('ALLOCATED');
    expect(store.get(`workspaces/${ws.id}/contribution_requests/req_1`)?.status).toBe('PAID');
    expect(store.get(`workspaces/${ws.id}/contribution_requests/req_10`)?.status).toBe('PAID');
  });

  it('executes inter-cycle rollover across FULL, POOL_ONLY, and PARTIAL modes with overdue debts and zero-sum invariant', async () => {
    const ws = makeWorkspace();
    const owner = makeMember('owner', 'OWNER', 'REAL');
    const virtualGuest = makeMember('vguest', 'MEMBER', 'VIRTUAL_INDIVIDUAL');
    const leaver = makeMember('leaver', 'MEMBER', 'REAL');
    const members = [owner, virtualGuest, leaver];

    const runScenario = async (mode: 'FULL_ROLLOVER' | 'POOL_ONLY_ROLLOVER' | 'PARTIAL_ROLLOVER') => {
      store.clear();
      const srcCycle = makeCycle(`cyc_src_${mode}`, 'SETTLING');
      store.set(`workspaces/${ws.id}`, ws as unknown as Record<string, unknown>);
      store.set(`workspaces/${ws.id}/cycles/${srcCycle.id}`, srcCycle as unknown as Record<string, unknown>);

      const stlPending: SettlementItem = {
        id: 'stl_1',
        workspace_id: ws.id,
        cycle_id: srcCycle.id,
        from_member_id: 'leaver',
        to_member_id: SYSTEM_POOL_ID,
        amount: 100_000,
        billing_mode: 'SEPARATE',
        algorithm: 'POOL_SETTLEMENT',
        status: 'PENDING',
        reference_code: 'STL-1',
        paid_at: '',
        created_at: NOW,
      };
      store.set(`workspaces/${ws.id}/settlement_items/${stlPending.id}`, stlPending as unknown as Record<string, unknown>);

      const txs: LedgerTransaction[] = [
        {
          id: 'tx_c1',
          workspace_id: ws.id,
          cycle_id: srcCycle.id,
          server_seq: 1,
          tx_type: 'CONTRIBUTION',
          status: 'APPROVED',
          title: 'Owner góp quỹ',
          notes: '',
          payer_member_id: 'owner',
          fund_id: 'f1',
          to_fund_id: '',
          payment_account_id: 'a1',
          to_payment_account_id: '',
          original_amount: 600_000,
          original_currency: 'VND',
          exchange_rate: 1,
          base_amount: 600_000,
          split_mode: 'NONE',
          splits: [],
          parent_transaction_id: '',
          transfer_tag: '',
          e_invoice_tax_code: '',
          e_invoice_number: '',
          receipt_filename: '',
          created_by_uid: 'uid_owner',
          created_by_member_id: 'owner',
          approved_by_member_id: 'owner',
          occurred_at: '2026-12-01',
          created_at: NOW,
          updated_at: NOW,
        },
        {
          id: 'tx_e1',
          workspace_id: ws.id,
          cycle_id: srcCycle.id,
          server_seq: 2,
          tx_type: 'EXPENSE',
          status: 'APPROVED',
          title: 'Ăn tối chung',
          notes: '',
          payer_member_id: SYSTEM_POOL_ID,
          fund_id: 'f1',
          to_fund_id: '',
          payment_account_id: 'a1',
          to_payment_account_id: '',
          original_amount: 300_000,
          original_currency: 'VND',
          exchange_rate: 1,
          base_amount: 300_000,
          split_mode: 'EQUAL',
          splits: [
            { member_id: 'owner', weight: 1, amount: 100_000 },
            { member_id: 'vguest', weight: 1, amount: 100_000 },
            { member_id: 'leaver', weight: 1, amount: 100_000 },
          ],
          parent_transaction_id: '',
          transfer_tag: '',
          e_invoice_tax_code: '',
          e_invoice_number: '',
          receipt_filename: '',
          created_by_uid: 'uid_owner',
          created_by_member_id: 'owner',
          approved_by_member_id: 'owner',
          occurred_at: '2026-12-02',
          created_at: NOW,
          updated_at: NOW,
        },
      ];
      txs.forEach((t) => store.set(`workspaces/${ws.id}/transactions/${t.id}`, t as unknown as Record<string, unknown>));

      const nextCycle = await executeInterCycleRollover({
        workspace: { ...ws, next_server_seq: 3 },
        sourceCycle: srcCycle,
        nextCycleName: 'Tháng 01/2027',
        nextCycleCode: 'CK202701',
        rolloverMode: mode,
        exitingMemberIds: ['leaver'],
        members,
        transactions: txs,
        settlementItems: [stlPending],
        defaultFundId: 'f1',
        defaultAccountId: 'a1',
        actor: owner,
      });

      const allTxs = listDocsIn(`workspaces/${ws.id}/transactions`) as unknown as LedgerTransaction[];
      const srcFinalTxs = allTxs.filter((t) => t.cycle_id === srcCycle.id);
      const nextTxs = allTxs.filter((t) => t.cycle_id === nextCycle.id);

      const srcMetrics = computeCycleMetrics(srcCycle, members, srcFinalTxs);
      const nextMetrics = computeCycleMetrics(nextCycle, members, nextTxs);
      expect(srcMetrics.invariant_diff).toBe(0);
      expect(nextMetrics.invariant_diff).toBe(0);

      expect(nextCycle.opening_pool_balance).toBe(300_000);
      expect(store.get(`workspaces/${ws.id}/cycles/${srcCycle.id}`)?.status).toBe('CLOSED');
      expect(store.get(`workspaces/${ws.id}/settlement_items/${stlPending.id}`)?.status).toBe('ROLLED_OVER');

      const debts = listDocsIn(`workspaces/${ws.id}/overdue_debts`);
      expect(debts).toHaveLength(1);
      expect(debts[0].member_id).toBe('leaver');
      expect(debts[0].amount).toBe(100_000);

      const carryInTx = nextTxs.find((t) => t.transfer_tag === 'CARRY_OVER_IN');
      expect(carryInTx).toBeDefined();
      return { carryInTx: carryInTx!, closedCycle: store.get(`workspaces/${ws.id}/cycles/${srcCycle.id}`) as unknown as Cycle };
    };

    const full = await runScenario('FULL_ROLLOVER');
    expect(full.carryInTx.splits.map((s) => s.member_id).sort()).toEqual(['owner', 'vguest']);

    // POOL_ONLY và PARTIAL sẽ bỏ số dư của người ở lại nên bị chặn, kỳ nguồn giữ nguyên.
    await expect(runScenario('POOL_ONLY_ROLLOVER')).rejects.toThrow(
      /bỏ số dư của: Member owner \(\+500\.000 ₫\), Member vguest \(-100\.000 ₫\)/,
    );
    expect(store.get(`workspaces/${ws.id}/cycles/cyc_src_POOL_ONLY_ROLLOVER`)?.status).toBe('SETTLING');
    expect(listDocsIn(`workspaces/${ws.id}/overdue_debts`)).toHaveLength(0);

    await expect(runScenario('PARTIAL_ROLLOVER')).rejects.toThrow(/bỏ số dư của: Member vguest \(-100\.000 ₫\)\./);
    expect(store.get(`workspaces/${ws.id}/cycles/cyc_src_PARTIAL_ROLLOVER`)?.status).toBe('SETTLING');

    const partial = full;

    // Re-running rollover on an already CLOSED cycle throws
    await expect(
      executeInterCycleRollover({
        workspace: ws,
        sourceCycle: partial.closedCycle,
        nextCycleName: 'Dup',
        nextCycleCode: 'CKDUP',
        rolloverMode: 'FULL_ROLLOVER',
        exitingMemberIds: [],
        members,
        transactions: [],
        settlementItems: [],
        defaultFundId: 'f1',
        defaultAccountId: 'a1',
        actor: owner,
      }),
    ).rejects.toThrow(/đã khóa sổ/);
  });

  it('flushes offline queue to OPEN cycles, quarantines locked-cycle items with full payload_json, and resolves quarantine', async () => {
    const ws = makeWorkspace();
    const openCyc = makeCycle('cyc_open', 'OPEN');
    const closedCyc = makeCycle('cyc_closed', 'CLOSED');
    const owner = makeMember('owner', 'OWNER');
    store.set(`workspaces/${ws.id}`, ws as unknown as Record<string, unknown>);
    store.set(`workspaces/${ws.id}/cycles/${openCyc.id}`, openCyc as unknown as Record<string, unknown>);
    store.set(`workspaces/${ws.id}/cycles/${closedCyc.id}`, closedCyc as unknown as Record<string, unknown>);

    await enqueueOfflineTx({
      client_tx_id: 'cli_open',
      owner_uid: 'uid_owner',
      workspace_id: ws.id,
      cycle_id: openCyc.id,
      tx_type: 'EXPENSE',
      title: 'Mua nước offline',
      notes: '',
      payer_member_id: SYSTEM_POOL_ID,
      fund_id: 'f1',
      payment_account_id: 'a1',
      original_amount: 40_000,
      original_currency: 'VND',
      exchange_rate: 1,
      base_amount: 40_000,
      split_mode: 'NONE',
      splits: [],
      e_invoice_tax_code: '',
      e_invoice_number: '',
      receipt_filename: '',
      occurred_at: '2026-12-01',
      queued_at: '2026-12-01T08:00:00.000Z',
    });

    await enqueueOfflineTx({
      client_tx_id: 'cli_closed',
      owner_uid: 'uid_owner',
      workspace_id: ws.id,
      cycle_id: closedCyc.id,
      tx_type: 'EXPENSE',
      title: 'Khách sạn USD khi mất mạng',
      notes: 'Preserve splits & FX',
      payer_member_id: SYSTEM_POOL_ID,
      fund_id: 'f1',
      payment_account_id: 'a1',
      original_amount: 100,
      original_currency: 'USD',
      exchange_rate: 25_000,
      base_amount: 2_500_000,
      split_mode: 'EXACT_AMOUNT',
      splits: [{ member_id: 'owner', weight: 1, amount: 2_500_000 }],
      e_invoice_tax_code: '0300111222',
      e_invoice_number: 'HOTEL-99',
      receipt_filename: 'hotel.pdf',
      occurred_at: '2026-12-02',
      queued_at: '2026-12-01T09:00:00.000Z',
    });

    const queue = await listOfflineQueue(ws.id, 'uid_owner');
    const flushRes = await flushOfflineQueueToServer({
      workspace: ws,
      cycles: [openCyc, closedCyc],
      queue,
      actor: owner,
    });
    expect(flushRes).toEqual({ synced: 1, quarantined: 1, failed: [] });
    expect(await listOfflineQueue(ws.id, 'uid_owner')).toHaveLength(0);

    const quarantineList = listDocsIn(`workspaces/${ws.id}/sync_quarantine`) as unknown as SyncQuarantine[];
    expect(quarantineList).toHaveLength(1);
    const qItem = quarantineList[0];
    expect(qItem.status).toBe('QUARANTINED');
    expect(qItem.payload_json).toContain('USD');

    // Move quarantined item into open cycle and verify preserved metadata
    await resolveQuarantinedItem({
      workspace: ws,
      quarantined: qItem,
      action: 'MOVE_TO_CYCLE',
      targetOpenCycle: openCyc,
      members: [owner],
      actor: owner,
    });
    expect(store.get(`workspaces/${ws.id}/sync_quarantine/${qItem.id}`)?.status).toBe('MOVED');

    const txs = listDocsIn(`workspaces/${ws.id}/transactions`) as unknown as LedgerTransaction[];
    const movedTx = txs.find((t) => t.title === 'Khách sạn USD khi mất mạng');
    expect(movedTx?.cycle_id).toBe(openCyc.id);
    expect(movedTx?.original_currency).toBe('USD');
    expect(movedTx?.exchange_rate).toBe(25_000);
    expect(movedTx?.splits).toEqual([{ member_id: 'owner', weight: 1, amount: 2_500_000 }]);
    expect(movedTx?.e_invoice_number).toBe('HOTEL-99');

    // Discard path
    store.set(`workspaces/${ws.id}/sync_quarantine/q_discard`, {
      ...qItem,
      id: 'q_discard',
      status: 'QUARANTINED',
    });
    await resolveQuarantinedItem({
      workspace: ws,
      quarantined: { ...qItem, id: 'q_discard', status: 'QUARANTINED' },
      action: 'DISCARD',
      members: [owner],
      actor: owner,
    });
    expect(store.get(`workspaces/${ws.id}/sync_quarantine/q_discard`)?.status).toBe('DISCARDED');
  });

  it('round-trips native JSON backup through parseFundHubBackup and importNativeWorkspaceBundle with exact balances', async () => {
    const ws = makeWorkspace({ next_server_seq: 3 });
    const cyc = makeCycle('cyc_orig', 'OPEN');
    const owner = makeMember('owner', 'OWNER');
    const m2 = makeMember('m2', 'MEMBER');
    const fund: Fund = {
      id: 'f1',
      workspace_id: ws.id,
      name: 'Quỹ chính',
      code: 'MAIN',
      budget_cap: 0,
      sub_group_id: '',
      is_active: true,
      created_at: NOW,
    };
    const acc: PaymentAccount = {
      id: 'a1',
      workspace_id: ws.id,
      name: 'VCB',
      account_type: 'BANK',
      bank_bin: '970436',
      bank_name: 'Vietcombank',
      account_number: '123456',
      account_holder: 'OWNER',
      opening_balance: 0,
      currency: 'VND',
      created_at: NOW,
    };
    const txs: LedgerTransaction[] = [
      {
        id: 'tx_1',
        workspace_id: ws.id,
        cycle_id: cyc.id,
        server_seq: 1,
        tx_type: 'CONTRIBUTION',
        status: 'APPROVED',
        title: 'Đóng quỹ',
        notes: '',
        payer_member_id: 'owner',
        fund_id: 'f1',
        to_fund_id: '',
        payment_account_id: 'a1',
        to_payment_account_id: '',
        original_amount: 500_000,
        original_currency: 'VND',
        exchange_rate: 1,
        base_amount: 500_000,
        split_mode: 'NONE',
        splits: [],
        parent_transaction_id: '',
        transfer_tag: '',
        e_invoice_tax_code: '',
        e_invoice_number: '',
        receipt_filename: '',
        created_by_uid: 'uid_owner',
        created_by_member_id: 'owner',
        approved_by_member_id: 'owner',
        occurred_at: '2026-12-01',
        created_at: NOW,
        updated_at: NOW,
      },
      {
        id: 'tx_2',
        workspace_id: ws.id,
        cycle_id: cyc.id,
        server_seq: 2,
        tx_type: 'EXPENSE',
        status: 'APPROVED',
        title: 'Ăn trưa',
        notes: '',
        payer_member_id: SYSTEM_POOL_ID,
        fund_id: 'f1',
        to_fund_id: '',
        payment_account_id: 'a1',
        to_payment_account_id: '',
        original_amount: 200_000,
        original_currency: 'VND',
        exchange_rate: 1,
        base_amount: 200_000,
        split_mode: 'EQUAL',
        splits: [
          { member_id: 'owner', weight: 1, amount: 100_000 },
          { member_id: 'm2', weight: 1, amount: 100_000 },
        ],
        parent_transaction_id: '',
        transfer_tag: '',
        e_invoice_tax_code: '',
        e_invoice_number: '',
        receipt_filename: '',
        created_by_uid: 'uid_owner',
        created_by_member_id: 'owner',
        approved_by_member_id: 'owner',
        occurred_at: '2026-12-02',
        created_at: NOW,
        updated_at: NOW,
      },
    ];

    const origMetrics = computeCycleMetrics(cyc, [owner, m2], txs);

    const exported = buildWorkspaceJsonExport({
      workspace: ws,
      data: {
        subGroups: [],
        members: [owner, m2],
        funds: [fund],
        fundPermissions: [],
        accounts: [acc],
        cycles: [cyc],
        transactions: txs,
        recurringRules: [],
        contributionRequests: [],
        unmatchedIncoming: [],
        settlementItems: [],
        overdueDebts: [],
        syncQuarantine: [],
        auditLogs: [],
        exportBundles: [],
      },
    });
    const parsedJson = JSON.parse(await exported.blob.text()) as unknown;
    const inspected = parseFundHubBackup(parsedJson);
    expect(inspected.totalWorkspaces).toBe(1);

    const imported = await importNativeWorkspaceBundle({
      entry: inspected.workspaces[0],
      ownerUid: 'uid_owner',
      ownerEmail: 'owner@example.com',
      ownerDisplayName: 'Owner',
    });

    expect(imported.workspaceId).not.toBe(ws.id);
    expect(imported.transactionsImported).toBe(2);

    const newMembers = listDocsIn(`workspaces/${imported.workspaceId}/members`) as unknown as WorkspaceMember[];
    const newCycles = listDocsIn(`workspaces/${imported.workspaceId}/cycles`) as unknown as Cycle[];
    const newTxs = listDocsIn(`workspaces/${imported.workspaceId}/transactions`) as unknown as LedgerTransaction[];
    const newFunds = listDocsIn(`workspaces/${imported.workspaceId}/funds`) as unknown as Fund[];
    const newAccs = listDocsIn(`workspaces/${imported.workspaceId}/payment_accounts`) as unknown as PaymentAccount[];

    expect(newMembers.every((m) => m.id !== owner.id && m.id !== m2.id)).toBe(true);
    expect(newCycles[0].id).not.toBe(cyc.id);
    expect(newTxs.every((t) => t.cycle_id === newCycles[0].id)).toBe(true);
    expect(newTxs.every((t) => t.fund_id === newFunds[0].id && t.payment_account_id === newAccs[0].id)).toBe(true);

    const restoredMetrics = computeCycleMetrics(newCycles[0], newMembers, newTxs);
    expect(restoredMetrics.pool_balance).toBe(origMetrics.pool_balance);
    expect(restoredMetrics.total_contributions).toBe(origMetrics.total_contributions);
    expect(restoredMetrics.total_expenses).toBe(origMetrics.total_expenses);
    expect(restoredMetrics.invariant_diff).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Sửa 4 lỗi tiền mức cao (12/2026)
// ---------------------------------------------------------------------------

function baseTx(overrides: Partial<LedgerTransaction>): LedgerTransaction {
  return {
    id: 'tx_x',
    workspace_id: 'ws_1',
    cycle_id: 'cyc_src',
    server_seq: 1,
    tx_type: 'CONTRIBUTION',
    status: 'APPROVED',
    title: '',
    notes: '',
    payer_member_id: 'owner',
    fund_id: 'f1',
    to_fund_id: '',
    payment_account_id: 'a1',
    to_payment_account_id: '',
    original_amount: 0,
    original_currency: 'VND',
    exchange_rate: 1,
    base_amount: 0,
    split_mode: 'NONE',
    splits: [],
    parent_transaction_id: '',
    transfer_tag: '',
    system_kind: '',
    parent_tx_type: '',
    e_invoice_tax_code: '',
    e_invoice_number: '',
    receipt_filename: '',
    created_by_uid: 'uid_owner',
    created_by_member_id: 'owner',
    approved_by_member_id: 'owner',
    occurred_at: '2026-12-01',
    created_at: NOW,
    updated_at: NOW,
    ...overrides,
  };
}

describe('money bug fixes (12/2026)', () => {
  const ws = makeWorkspace({ next_server_seq: 3 });
  const owner = makeMember('owner', 'OWNER');
  const leaver = makeMember('leaver', 'MEMBER');
  const memberActor = makeMember('member', 'MEMBER');
  const members = [owner, leaver, memberActor];

  /** Kỳ nguồn: owner góp 600k, quỹ chi 300k chia đều owner / leaver / member → leaver nợ 100k. */
  function seedSourceCycle() {
    const src = makeCycle('cyc_src', 'SETTLING');
    store.set(`workspaces/${ws.id}`, clone(ws) as unknown as Record<string, unknown>);
    store.set(`workspaces/${ws.id}/cycles/${src.id}`, src as unknown as Record<string, unknown>);
    const txs = [
      baseTx({ id: 'tx_c1', title: 'Owner góp quỹ', original_amount: 600_000, base_amount: 600_000 }),
      baseTx({
        id: 'tx_e1',
        server_seq: 2,
        tx_type: 'EXPENSE',
        title: 'Ăn tối chung',
        payer_member_id: SYSTEM_POOL_ID,
        original_amount: 300_000,
        base_amount: 300_000,
        split_mode: 'EQUAL',
        splits: [
          { member_id: 'owner', weight: 1, amount: 100_000 },
          { member_id: 'leaver', weight: 1, amount: 100_000 },
          { member_id: 'member', weight: 1, amount: 100_000 },
        ],
      }),
    ];
    txs.forEach((t) => store.set(`workspaces/${ws.id}/transactions/${t.id}`, t as unknown as Record<string, unknown>));
    return { src, txs };
  }

  function rolloverParams(src: Cycle, txs: LedgerTransaction[], settlementItems: SettlementItem[] = []) {
    return {
      workspace: ws,
      sourceCycle: src,
      nextCycleName: 'Tháng 01/2027',
      nextCycleCode: 'CK202701',
      rolloverMode: 'FULL_ROLLOVER' as const,
      exitingMemberIds: ['leaver'],
      members,
      transactions: txs,
      settlementItems,
      defaultFundId: 'f1',
      defaultAccountId: 'a1',
      actor: owner,
    };
  }

  beforeEach(async () => {
    store.clear();
    await clearAllOfflineData();
  });

  it('bug 1: collecting an overdue debt clears it instead of counting as a new contribution', async () => {
    const { src, txs } = seedSourceCycle();
    const nextCycle = await executeInterCycleRollover(rolloverParams(src, txs));
    const debt = listDocsIn(`workspaces/${ws.id}/overdue_debts`)[0] as unknown as OverdueDebt;
    expect(debt.amount).toBe(100_000);

    const ctx = { workspace: ws, activeCycle: nextCycle, fundId: 'f1', paymentAccountId: 'a1' };
    await settleOverdueDebt(ws.id, debt, owner, ctx);

    const nextTxs = (listDocsIn(`workspaces/${ws.id}/transactions`) as unknown as LedgerTransaction[]).filter(
      (t) => t.cycle_id === nextCycle.id,
    );
    const metrics = computeCycleMetrics(nextCycle, members, nextTxs);
    const leaverPos = metrics.member_positions.find((p) => p.member_id === 'leaver');
    // Trước bản sửa: leaver được ghi +100k như vừa góp quỹ và sẽ được trả lại ở lần quyết toán sau.
    expect(leaverPos?.net_position ?? 0).toBe(0);
    expect(metrics.invariant_diff).toBe(0);
    expect(metrics.pool_balance - metrics.opening_pool_balance).toBe(100_000);
    expect(store.get(`workspaces/${ws.id}/overdue_debts/${debt.id}`)?.status).toBe('SETTLED');

    // Bấm lại bằng dữ liệu cũ trên màn hình: bị chặn, không ghi thêm.
    const countBefore = listDocsIn(`workspaces/${ws.id}/transactions`).length;
    await expect(settleOverdueDebt(ws.id, debt, owner, ctx)).rejects.toThrow(/đã được tất toán/);
    expect(listDocsIn(`workspaces/${ws.id}/transactions`)).toHaveLength(countBefore);
  });

  it('bug 1: an overdue debt cannot be collected without an open cycle', async () => {
    const debt: OverdueDebt = {
      id: 'dbt_1',
      workspace_id: ws.id,
      source_cycle_id: 'cyc_src',
      member_id: 'leaver',
      member_name: 'Member leaver',
      amount: 50_000,
      status: 'OPEN',
      settled_at: '',
      created_at: NOW,
    };
    store.set(`workspaces/${ws.id}/overdue_debts/${debt.id}`, debt as unknown as Record<string, unknown>);
    await expect(settleOverdueDebt(ws.id, debt, owner, { workspace: ws })).rejects.toThrow(/kỳ quỹ đang mở/);
    expect(store.get(`workspaces/${ws.id}/overdue_debts/${debt.id}`)?.status).toBe('OPEN');
  });

  it('bug 2: rollover is all-or-nothing and a retry never creates a second cycle', async () => {
    const { src, txs } = seedSourceCycle();
    // Mục quyết toán đang chờ nhưng không có trên máy chủ → bước cuối của lần ghi bị lỗi.
    const ghostItem: SettlementItem = {
      id: 'stl_ghost',
      workspace_id: ws.id,
      cycle_id: src.id,
      from_member_id: 'leaver',
      to_member_id: SYSTEM_POOL_ID,
      amount: 100_000,
      billing_mode: 'SEPARATE',
      algorithm: 'POOL_SETTLEMENT',
      status: 'PENDING',
      reference_code: 'STL-G',
      paid_at: '',
      created_at: NOW,
    };
    const txCountBefore = listDocsIn(`workspaces/${ws.id}/transactions`).length;
    await expect(executeInterCycleRollover(rolloverParams(src, txs, [ghostItem]))).rejects.toThrow();

    // Không có gì được ghi một nửa.
    expect(listDocsIn(`workspaces/${ws.id}/cycles`)).toHaveLength(1);
    expect(store.get(`workspaces/${ws.id}/cycles/${src.id}`)?.status).toBe('SETTLING');
    expect(listDocsIn(`workspaces/${ws.id}/transactions`)).toHaveLength(txCountBefore);
    expect(listDocsIn(`workspaces/${ws.id}/overdue_debts`)).toHaveLength(0);
    expect(store.get(`workspaces/${ws.id}`)?.next_server_seq).toBe(3);

    // Thử lại: thành công đúng một lần.
    store.set(`workspaces/${ws.id}/settlement_items/${ghostItem.id}`, ghostItem as unknown as Record<string, unknown>);
    await executeInterCycleRollover(rolloverParams(src, txs, [ghostItem]));
    expect(listDocsIn(`workspaces/${ws.id}/cycles`)).toHaveLength(2);
    const afterFirst = listDocsIn(`workspaces/${ws.id}/transactions`).length;
    expect(afterFirst).toBe(txCountBefore + 2);

    // Bấm lại với kỳ nguồn cũ trên màn hình (vẫn SETTLING): bị chặn, không tạo kỳ hay bút toán trùng.
    await expect(executeInterCycleRollover(rolloverParams(src, txs, [ghostItem]))).rejects.toThrow(/đã khóa sổ/);
    expect(listDocsIn(`workspaces/${ws.id}/cycles`)).toHaveLength(2);
    expect(listDocsIn(`workspaces/${ws.id}/transactions`)).toHaveLength(afterFirst);
    expect(listDocsIn(`workspaces/${ws.id}/overdue_debts`)).toHaveLength(1);
  });

  it('bug 3: a member cannot post carry-over or system entries from the app', async () => {
    store.set(`workspaces/${ws.id}`, clone(ws) as unknown as Record<string, unknown>);
    const cycle = makeCycle('cyc_1', 'OPEN');
    store.set(`workspaces/${ws.id}/cycles/${cycle.id}`, cycle as unknown as Record<string, unknown>);
    const common = {
      workspace: ws,
      cycle,
      actorMember: memberActor,
      title: 'x',
      payerMemberId: 'member',
      fundId: 'f1',
      paymentAccountId: 'a1',
      originalAmount: 50_000,
      originalCurrency: 'VND',
      exchangeRate: 1,
      baseAmount: 50_000,
      splitMode: 'NONE' as const,
      splits: [],
    };
    await expect(
      postLedgerTransaction({
        ...common,
        txType: 'TRANSFER',
        transferTag: 'CARRY_OVER_IN',
        payerMemberId: SYSTEM_POOL_ID,
        splitMode: 'EXACT_AMOUNT',
        splits: [{ member_id: 'member', weight: 1, amount: -50_000 }],
      }),
    ).rejects.toThrow(/Chỉ Chủ quỹ hoặc Quản trị viên/);
    await expect(postLedgerTransaction({ ...common, txType: 'CONTRIBUTION', systemKind: 'SETTLEMENT_COLLECT' })).rejects.toThrow(
      /Chỉ Chủ quỹ hoặc Quản trị viên/,
    );
    expect(listDocsIn(`workspaces/${ws.id}/transactions`)).toHaveLength(0);

    await postLedgerTransaction({ ...common, txType: 'CONTRIBUTION' });
    const saved = listDocsIn(`workspaces/${ws.id}/transactions`) as unknown as LedgerTransaction[];
    expect(saved).toHaveLength(1);
    expect(saved[0].system_kind).toBe('');
  });

  it('bug 4: refunds store the parent type as data and typed markers do not count as system entries', async () => {
    store.set(`workspaces/${ws.id}`, clone(ws) as unknown as Record<string, unknown>);
    const cycle = makeCycle('cyc_1', 'OPEN');
    store.set(`workspaces/${ws.id}/cycles/${cycle.id}`, cycle as unknown as Record<string, unknown>);
    const parent = baseTx({ id: 'tx_parent', cycle_id: cycle.id, original_amount: 200_000, base_amount: 200_000 });
    store.set(`workspaces/${ws.id}/transactions/${parent.id}`, parent as unknown as Record<string, unknown>);

    await postLedgerTransaction({
      workspace: ws,
      cycle,
      actorMember: owner,
      txType: 'REFUND',
      title: 'Hoàn tiền góp',
      payerMemberId: 'owner',
      fundId: 'f1',
      paymentAccountId: 'a1',
      originalAmount: 50_000,
      originalCurrency: 'VND',
      exchangeRate: 1,
      baseAmount: 50_000,
      splitMode: 'NONE',
      splits: [],
      parentTransactionId: parent.id,
    });
    const refund = (listDocsIn(`workspaces/${ws.id}/transactions`) as unknown as LedgerTransaction[]).find(
      (t) => t.tx_type === 'REFUND',
    );
    expect(refund?.parent_tx_type).toBe('CONTRIBUTION');
    expect(refund?.notes ?? '').not.toContain('[PARENT_TYPE:');

    const item: SettlementItem = {
      id: 'stl_9',
      workspace_id: ws.id,
      cycle_id: cycle.id,
      from_member_id: 'member',
      to_member_id: SYSTEM_POOL_ID,
      amount: 10_000,
      billing_mode: 'SEPARATE',
      algorithm: 'POOL_SETTLEMENT',
      status: 'PENDING',
      reference_code: '',
      paid_at: '',
      created_at: NOW,
    };
    const typed = baseTx({ id: 'tx_typed', cycle_id: cycle.id, payer_member_id: 'member', notes: '[STL:stl_9]' });
    expect(settlementItemHasLedgerEntry(item, [typed])).toBe(false);
  });
});

describe('medium fixes (12/2026)', () => {
  const ws = makeWorkspace({ next_server_seq: 5, approval_required: true });
  const owner = makeMember('owner', 'OWNER');
  const memberActor = makeMember('member', 'MEMBER');
  const members = [owner, memberActor];

  function seedWorkspaceAndCycle(cycleId = 'cyc_1') {
    store.set(`workspaces/${ws.id}`, clone(ws) as unknown as Record<string, unknown>);
    const cycle = makeCycle(cycleId, 'OPEN');
    store.set(`workspaces/${ws.id}/cycles/${cycle.id}`, cycle as unknown as Record<string, unknown>);
    return cycle;
  }

  function putTx(tx: LedgerTransaction) {
    store.set(`workspaces/${ws.id}/transactions/${tx.id}`, tx as unknown as Record<string, unknown>);
  }

  beforeEach(async () => {
    store.clear();
    await clearAllOfflineData();
  });

  it('items 6 & 7: rollover is blocked while the shared pool is negative, and nothing is written', async () => {
    const cycle = seedWorkspaceAndCycle();
    const expense = baseTx({
      id: 'tx_over',
      cycle_id: cycle.id,
      tx_type: 'EXPENSE',
      payer_member_id: SYSTEM_POOL_ID,
      original_amount: 300_000,
      base_amount: 300_000,
      split_mode: 'EQUAL',
      splits: [
        { member_id: 'owner', weight: 1, amount: 150_000 },
        { member_id: 'member', weight: 1, amount: 150_000 },
      ],
    });
    putTx(expense);
    await expect(
      executeInterCycleRollover({
        workspace: ws,
        sourceCycle: cycle,
        nextCycleName: 'Kỳ 2',
        nextCycleCode: 'CK2',
        rolloverMode: 'FULL_ROLLOVER',
        exitingMemberIds: [],
        members,
        transactions: [expense],
        settlementItems: [],
        defaultFundId: 'f1',
        defaultAccountId: 'a1',
        actor: owner,
      }),
    ).rejects.toThrow(/Quỹ chung đang âm 300\.000 ₫/);
    expect(store.get(`workspaces/${ws.id}/cycles/${cycle.id}`)?.status).toBe('OPEN');
    expect(listDocsIn(`workspaces/${ws.id}/transactions`)).toHaveLength(1);
  });

  it('item 6: rollover is blocked when a leaving member is still owed money', async () => {
    const cycle = seedWorkspaceAndCycle();
    const contribution = baseTx({
      id: 'tx_c',
      cycle_id: cycle.id,
      tx_type: 'CONTRIBUTION',
      payer_member_id: 'member',
      original_amount: 200_000,
      base_amount: 200_000,
    });
    putTx(contribution);
    await expect(
      executeInterCycleRollover({
        workspace: ws,
        sourceCycle: cycle,
        nextCycleName: 'Kỳ 2',
        nextCycleCode: 'CK2',
        rolloverMode: 'FULL_ROLLOVER',
        exitingMemberIds: ['member'],
        members,
        transactions: [contribution],
        settlementItems: [],
        defaultFundId: 'f1',
        defaultAccountId: 'a1',
        actor: owner,
      }),
    ).rejects.toThrow(/Người rời quỹ vẫn còn được nhận lại tiền: Member member \(\+200\.000 ₫\)/);
    expect(store.get(`workspaces/${ws.id}/cycles/${cycle.id}`)?.status).toBe('OPEN');
  });

  it('item 13: the audit log is written in the same commit as the transaction and its review', async () => {
    const cycle = seedWorkspaceAndCycle();
    const tx = await postLedgerTransaction({
      workspace: ws,
      cycle,
      actorMember: memberActor,
      txType: 'EXPENSE',
      title: 'Mua nước',
      payerMemberId: SYSTEM_POOL_ID,
      fundId: 'f1',
      paymentAccountId: 'a1',
      originalAmount: 50_000,
      originalCurrency: 'VND',
      exchangeRate: 1,
      baseAmount: 50_000,
      splitMode: 'EQUAL',
      splits: [
        { member_id: 'owner', weight: 1, amount: 25_000 },
        { member_id: 'member', weight: 1, amount: 25_000 },
      ],
    });
    const postLog = store.get(`workspaces/${ws.id}/audit_logs/aud_${tx.id}_post`);
    expect(postLog?.action).toBe('POST_EXPENSE');
    expect(postLog?.entity_id).toBe(tx.id);

    await reviewPendingTransaction({ workspaceId: ws.id, workspace: ws, tx, decision: 'APPROVED', approver: owner });
    expect(store.get(`workspaces/${ws.id}/audit_logs/aud_${tx.id}_approve`)?.action).toBe('APPROVE_TRANSACTION');
    expect(store.get(`workspaces/${ws.id}/transactions/${tx.id}`)?.status).toBe('APPROVED');
  });

  it('item 14: reconciling closed cycles flags a stored summary that no longer matches its transactions', async () => {
    seedWorkspaceAndCycle();
    const goodCycle: Cycle = { ...makeCycle('cyc_good', 'CLOSED') };
    const badCycle: Cycle = { ...makeCycle('cyc_bad', 'CLOSED') };
    putTx(baseTx({ id: 'tx_g', cycle_id: 'cyc_good', payer_member_id: 'owner', original_amount: 100_000, base_amount: 100_000 }));
    putTx(baseTx({ id: 'tx_b', cycle_id: 'cyc_bad', payer_member_id: 'owner', original_amount: 100_000, base_amount: 100_000 }));
    const goodTxs = listDocsIn(`workspaces/${ws.id}/transactions`).filter((t) => t.cycle_id === 'cyc_good') as unknown as LedgerTransaction[];
    goodCycle.closed_summary = buildCycleSummarySnapshot(goodCycle, members, goodTxs);
    badCycle.closed_summary = { ...goodCycle.closed_summary, pool_balance: 999_000 };

    const result = await reconcileClosedCycleSummaries({ workspaceId: ws.id, cycles: [goodCycle, badCycle], members });
    expect(result.checked).toBe(2);
    expect(result.mismatches.map((m) => m.cycle.id)).toEqual(['cyc_bad']);
    expect(result.mismatches[0].diffs[0]).toMatchObject({ field: 'pool_balance', stored: 999_000, actual: 100_000 });
  });

  it('item 8: approving refunds re-checks the total against the original, read from the server', async () => {
    const cycle = seedWorkspaceAndCycle();
    putTx(baseTx({ id: 'tx_exp', cycle_id: cycle.id, tx_type: 'EXPENSE', original_amount: 100_000, base_amount: 100_000 }));
    const pending = (id: string) =>
      baseTx({
        id,
        cycle_id: cycle.id,
        tx_type: 'REFUND',
        status: 'PENDING',
        payer_member_id: 'member',
        parent_transaction_id: 'tx_exp',
        parent_tx_type: 'EXPENSE',
        original_amount: 60_000,
        base_amount: 60_000,
        created_by_uid: 'uid_member',
        created_by_member_id: 'member',
        approved_by_member_id: '',
      });
    putTx(pending('tx_ref_a'));
    putTx(pending('tx_ref_b'));

    await reviewPendingTransaction({ workspaceId: ws.id, workspace: ws, tx: pending('tx_ref_a'), decision: 'APPROVED', approver: owner });
    // Trước bản sửa: khoản thứ hai cũng được duyệt, tổng hoàn 120.000 cho khoản chi 100.000.
    await expect(
      reviewPendingTransaction({ workspaceId: ws.id, workspace: ws, tx: pending('tx_ref_b'), decision: 'APPROVED', approver: owner }),
    ).rejects.toThrow(/Tổng số tiền hoàn \(120000\) vượt quá/);
    expect(store.get(`workspaces/${ws.id}/transactions/tx_ref_b`)?.status).toBe('PENDING');
    // Từ chối vẫn được.
    await reviewPendingTransaction({ workspaceId: ws.id, workspace: ws, tx: pending('tx_ref_b'), decision: 'REJECTED', approver: owner });
    expect(store.get(`workspaces/${ws.id}/transactions/tx_ref_b`)?.status).toBe('REJECTED');
  });

  it('item 8: new refunds count earlier refunds even when the screen has no list loaded', async () => {
    const cycle = seedWorkspaceAndCycle();
    putTx(baseTx({ id: 'tx_exp', cycle_id: 'cyc_old', tx_type: 'EXPENSE', original_amount: 100_000, base_amount: 100_000 }));
    putTx(
      baseTx({
        id: 'tx_ref_old',
        cycle_id: 'cyc_old',
        tx_type: 'REFUND',
        parent_transaction_id: 'tx_exp',
        parent_tx_type: 'EXPENSE',
        original_amount: 70_000,
        base_amount: 70_000,
      }),
    );
    const refund = (amount: number, txType: 'REFUND' | 'SETTLE_ADVANCE' = 'REFUND', parent = 'tx_exp') =>
      postLedgerTransaction({
        workspace: ws,
        cycle,
        actorMember: owner,
        txType,
        title: 'Hoàn',
        payerMemberId: 'owner',
        fundId: 'f1',
        paymentAccountId: 'a1',
        originalAmount: amount,
        originalCurrency: 'VND',
        exchangeRate: 1,
        baseAmount: amount,
        splitMode: 'NONE',
        splits: [],
        parentTransactionId: parent,
      });
    await expect(refund(40_000)).rejects.toThrow(/Phần còn có thể hoàn: 30000/);
    await refund(30_000);

    // Hoàn ứng cũng có giới hạn tổng theo khoản tạm ứng.
    putTx(baseTx({ id: 'tx_adv', cycle_id: cycle.id, tx_type: 'ADVANCE', original_amount: 100_000, base_amount: 100_000 }));
    await refund(70_000, 'SETTLE_ADVANCE', 'tx_adv');
    await expect(refund(40_000, 'SETTLE_ADVANCE', 'tx_adv')).rejects.toThrow(/Tổng số tiền hoàn ứng/);
  });

  it('item 9: confirming a settlement twice (two admins, stale screen) writes the ledger only once', async () => {
    const cycle = seedWorkspaceAndCycle();
    const item: SettlementItem = {
      id: 'stl_1',
      workspace_id: ws.id,
      cycle_id: cycle.id,
      from_member_id: 'member',
      to_member_id: SYSTEM_POOL_ID,
      amount: 50_000,
      billing_mode: 'SEPARATE',
      algorithm: 'POOL_SETTLEMENT',
      status: 'PENDING',
      reference_code: 'STL-1',
      paid_at: '',
      created_at: NOW,
    };
    store.set(`workspaces/${ws.id}/settlement_items/${item.id}`, item as unknown as Record<string, unknown>);
    const ctx = { workspace: ws, cycle, members, transactions: [], defaultFundId: 'f1', defaultAccountId: 'a1' };

    await confirmSettlementItemPaid(ws.id, item, owner, ctx);
    expect(store.get(`workspaces/${ws.id}/settlement_items/${item.id}`)?.status).toBe('PAID');
    expect(listDocsIn(`workspaces/${ws.id}/transactions`)).toHaveLength(1);

    // Trước bản sửa: lần bấm thứ hai ghi thêm một khoản thu 50.000 nữa.
    await expect(confirmSettlementItemPaid(ws.id, item, owner, ctx)).rejects.toThrow(/đã được xác nhận/);
    expect(listDocsIn(`workspaces/${ws.id}/transactions`)).toHaveLength(1);
  });

  it('item 10: syncing the opening balance reads the previous cycle from the server, not the screen list', async () => {
    const cycle = seedWorkspaceAndCycle('cyc_new');
    const prev: Cycle = {
      ...makeCycle('cyc_prev', 'CLOSED'),
      closed_summary: {
        total_contributions: 300_000,
        total_expenses: 0,
        pool_balance: 300_000,
        approved_tx_count: 1,
        pending_tx_count: 0,
        computed_at: NOW,
      },
    };
    store.set(`workspaces/${ws.id}/cycles/${prev.id}`, prev as unknown as Record<string, unknown>);
    putTx(baseTx({ id: 'tx_prev', cycle_id: prev.id, original_amount: 300_000, base_amount: 300_000 }));

    // Màn hình chỉ có giao dịch của kỳ mới (chưa có gì).
    await syncCycleOpeningBalance({
      workspace: ws,
      cycle,
      sourceCycle: prev,
      members,
      transactions: [],
      defaultFundId: 'f1',
      defaultAccountId: 'a1',
      actor: owner,
    });
    // Trước bản sửa: đầu kỳ bị ghi đè thành 0 và không có dòng kết chuyển số dư thành viên.
    expect(store.get(`workspaces/${ws.id}/cycles/${cycle.id}`)?.opening_pool_balance).toBe(300_000);
    const carry = (listDocsIn(`workspaces/${ws.id}/transactions`) as unknown as LedgerTransaction[]).find(
      (t) => t.cycle_id === cycle.id && t.system_kind === 'MEMBER_CARRY_IN',
    );
    expect(carry?.splits).toEqual([{ member_id: 'owner', weight: 1, amount: 300_000 }]);
  });

  it('chains 35 consecutive rollovers without 128-char ID collisions and keeps retry IDs deterministic', async () => {
    let currentCycle = seedWorkspaceAndCycle('cyc_chain_0');
    const leaver = makeMember('leaver', 'MEMBER');
    const chainMembers = [...members, leaver];
    putTx(
      baseTx({
        id: 'tx_chain_c1',
        cycle_id: currentCycle.id,
        tx_type: 'CONTRIBUTION',
        payer_member_id: 'owner',
        original_amount: 600_000,
        base_amount: 600_000,
      }),
    );
    putTx(
      baseTx({
        id: 'tx_chain_e1',
        cycle_id: currentCycle.id,
        server_seq: 2,
        tx_type: 'EXPENSE',
        payer_member_id: SYSTEM_POOL_ID,
        original_amount: 300_000,
        base_amount: 300_000,
        split_mode: 'EQUAL',
        splits: [
          { member_id: 'owner', weight: 1, amount: 100_000 },
          { member_id: 'member', weight: 1, amount: 100_000 },
          { member_id: 'leaver', weight: 1, amount: 100_000 },
        ],
      }),
    );

    const seenCycleIds = new Set<string>([currentCycle.id]);
    const seenCarryOutIds = new Set<string>();
    const seenCarryInIds = new Set<string>();
    const seenDebtIds = new Set<string>();

    for (let i = 0; i < 35; i += 1) {
      const ids = getRolloverDocIds(currentCycle.id);
      const idsRetry = getRolloverDocIds(currentCycle.id);
      expect(idsRetry.nextCycleId).toBe(ids.nextCycleId);
      expect(idsRetry.carryOutTxId).toBe(ids.carryOutTxId);
      expect(idsRetry.carryInTxId).toBe(ids.carryInTxId);
      expect(idsRetry.debtId('leaver')).toBe(ids.debtId('leaver'));

      for (const idVal of [
        ids.nextCycleId,
        ids.carryOutTxId,
        ids.carryInTxId,
        ids.debtId('leaver'),
      ]) {
        expect(idVal.length).toBeLessThanOrEqual(128);
      }
      expect(seenCycleIds.has(ids.nextCycleId)).toBe(false);
      expect(seenCarryOutIds.has(ids.carryOutTxId)).toBe(false);
      expect(seenCarryInIds.has(ids.carryInTxId)).toBe(false);
      expect(seenDebtIds.has(ids.debtId('leaver'))).toBe(false);
      seenCycleIds.add(ids.nextCycleId);
      seenCarryOutIds.add(ids.carryOutTxId);
      seenCarryInIds.add(ids.carryInTxId);
      seenDebtIds.add(ids.debtId('leaver'));

      const currentWs = store.get(`workspaces/${ws.id}`) as unknown as Workspace;
      const cycleTxs = (listDocsIn(`workspaces/${ws.id}/transactions`) as unknown as LedgerTransaction[]).filter(
        (t) => t.cycle_id === currentCycle.id,
      );
      currentCycle = await executeInterCycleRollover({
        workspace: currentWs,
        sourceCycle: currentCycle,
        nextCycleName: `Kỳ ${i + 2}`,
        nextCycleCode: `CK${String(i + 2).padStart(2, '0')}`,
        rolloverMode: 'FULL_ROLLOVER',
        exitingMemberIds: i === 0 ? ['leaver'] : [],
        members: chainMembers,
        transactions: cycleTxs,
        settlementItems: [],
        defaultFundId: 'f1',
        defaultAccountId: 'a1',
        actor: owner,
      });
      expect(currentCycle.id).toBe(ids.nextCycleId);
    }

    expect(seenCycleIds.size).toBe(36);
    expect(seenCarryOutIds.size).toBe(35);
    expect(seenCarryInIds.size).toBe(35);
    expect(seenDebtIds.size).toBe(35);
    expect(listDocsIn(`workspaces/${ws.id}/cycles`)).toHaveLength(36);
  });

  it('excludes invalid-split APPROVED and PENDING transactions from buildCycleSummarySnapshot', () => {
    const cycle = makeCycle('cyc_sum', 'OPEN');
    const validContrib = baseTx({
      id: 'tx_valid_contrib',
      cycle_id: cycle.id,
      tx_type: 'CONTRIBUTION',
      original_amount: 500_000,
      base_amount: 500_000,
    });
    const invalidApproved = baseTx({
      id: 'tx_bad_approved',
      cycle_id: cycle.id,
      server_seq: 2,
      tx_type: 'EXPENSE',
      payer_member_id: SYSTEM_POOL_ID,
      original_amount: 120_000,
      base_amount: 120_000,
      split_mode: 'EXACT_AMOUNT',
      splits: [{ member_id: 'owner', weight: 1, amount: 500_000 }],
    });
    const invalidPending = baseTx({
      id: 'tx_bad_pending',
      cycle_id: cycle.id,
      server_seq: 3,
      tx_type: 'EXPENSE',
      status: 'PENDING',
      payer_member_id: SYSTEM_POOL_ID,
      original_amount: 80_000,
      base_amount: 80_000,
      split_mode: 'EXACT_AMOUNT',
      splits: [{ member_id: 'owner', weight: 1, amount: 200_000 }],
    });

    const summary = buildCycleSummarySnapshot(cycle, members, [
      validContrib,
      invalidApproved,
      invalidPending,
    ]);
    expect(summary.total_contributions).toBe(500_000);
    expect(summary.total_expenses).toBe(0);
    expect(summary.pool_balance).toBe(500_000);
    expect(summary.approved_tx_count).toBe(1);
    expect(summary.pending_tx_count).toBe(0);
    expect(summary.fund_deltas).toEqual({ f1: { inflow: 500_000, outflow: 0, balance: 500_000 } });
    expect(summary.account_deltas).toEqual({ a1: 500_000 });
  });

  it('enforces cross-type cap across SETTLE_ADVANCE + REFUND on the same ADVANCE parent', async () => {
    const ws = makeWorkspace({ mode: 'GROUP', approval_required: false });
    const cyc = makeCycle('cyc_adv', 'OPEN');
    const owner = makeMember('owner', 'OWNER');
    store.set(`workspaces/${ws.id}`, ws as unknown as Record<string, unknown>);
    store.set(`workspaces/${ws.id}/cycles/${cyc.id}`, cyc as unknown as Record<string, unknown>);

    const adv = await postLedgerTransaction({
      workspace: ws,
      cycle: cyc,
      actorMember: owner,
      txType: 'ADVANCE',
      title: 'Tạm ứng đi chợ',
      payerMemberId: SYSTEM_POOL_ID,
      fundId: 'f1',
      paymentAccountId: 'a1',
      originalAmount: 100_000,
      originalCurrency: 'VND',
      exchangeRate: 1,
      baseAmount: 100_000,
      splitMode: 'NONE',
      splits: [],
    });

    await postLedgerTransaction({
      workspace: ws,
      cycle: cyc,
      actorMember: owner,
      txType: 'SETTLE_ADVANCE',
      title: 'Hoàn ứng 70k',
      payerMemberId: owner.id,
      fundId: 'f1',
      paymentAccountId: 'a1',
      originalAmount: 70_000,
      originalCurrency: 'VND',
      exchangeRate: 1,
      baseAmount: 70_000,
      splitMode: 'NONE',
      splits: [],
      parentTransactionId: adv.id,
    });

    await expect(
      postLedgerTransaction({
        workspace: ws,
        cycle: cyc,
        actorMember: owner,
        txType: 'REFUND',
        title: 'Hoàn thêm 40k',
        payerMemberId: owner.id,
        fundId: 'f1',
        paymentAccountId: 'a1',
        originalAmount: 40_000,
        originalCurrency: 'VND',
        exchangeRate: 1,
        baseAmount: 40_000,
        splitMode: 'NONE',
        splits: [],
        parentTransactionId: adv.id,
      }),
    ).rejects.toThrow(/Tổng số tiền hoàn \(110000\) vượt quá giao dịch gốc \(100000\)/);

    const exact = await postLedgerTransaction({
      workspace: ws,
      cycle: cyc,
      actorMember: owner,
      txType: 'REFUND',
      title: 'Hoàn đúng 30k còn lại',
      payerMemberId: owner.id,
      fundId: 'f1',
      paymentAccountId: 'a1',
      originalAmount: 30_000,
      originalCurrency: 'VND',
      exchangeRate: 1,
      baseAmount: 30_000,
      splitMode: 'NONE',
      splits: [],
      parentTransactionId: adv.id,
    });
    expect(exact.status).toBe('APPROVED');
    expect(store.get(`workspaces/${ws.id}/reversal_locks/${adv.id}`)).toEqual(
      expect.objectContaining({ total_amount: 100_000, approved_amount: 100_000 }),
    );
  });

  it('serializes concurrent partial refunds via reversal_locks and stays retry-safe on transaction retry', async () => {
    const ws = makeWorkspace({ mode: 'ORGANIZATION', approval_required: true });
    const cyc = makeCycle('cyc_conc', 'OPEN');
    const member = makeMember('member', 'MEMBER');
    store.set(`workspaces/${ws.id}`, ws as unknown as Record<string, unknown>);
    store.set(`workspaces/${ws.id}/cycles/${cyc.id}`, cyc as unknown as Record<string, unknown>);

    const makeParent = (id: string): LedgerTransaction => ({
      id,
      workspace_id: ws.id,
      cycle_id: cyc.id,
      server_seq: 1,
      tx_type: 'EXPENSE',
      status: 'APPROVED',
      title: 'Chi gốc',
      notes: '',
      payer_member_id: SYSTEM_POOL_ID,
      fund_id: 'f1',
      to_fund_id: '',
      payment_account_id: 'a1',
      to_payment_account_id: '',
      original_amount: 100_000,
      original_currency: 'VND',
      exchange_rate: 1,
      base_amount: 100_000,
      split_mode: 'NONE',
      splits: [],
      parent_transaction_id: '',
      transfer_tag: '',
      system_kind: '',
      parent_tx_type: '',
      e_invoice_tax_code: '',
      e_invoice_number: '',
      receipt_filename: '',
      created_by_uid: 'uid_owner',
      created_by_member_id: 'owner',
      approved_by_member_id: 'owner',
      occurred_at: '2026-12-01',
      created_at: NOW,
      updated_at: NOW,
    });
    store.set(`workspaces/${ws.id}/transactions/tx_par_conc`, makeParent('tx_par_conc') as unknown as Record<string, unknown>);

    const [resA, resB] = await Promise.allSettled([
      postLedgerTransaction({
        workspace: ws,
        cycle: cyc,
        actorMember: member,
        txType: 'REFUND',
        title: 'Hoàn lần A',
        payerMemberId: SYSTEM_POOL_ID,
        fundId: 'f1',
        paymentAccountId: 'a1',
        originalAmount: 60_000,
        originalCurrency: 'VND',
        exchangeRate: 1,
        baseAmount: 60_000,
        splitMode: 'NONE',
        splits: [],
        parentTransactionId: 'tx_par_conc',
      }),
      postLedgerTransaction({
        workspace: ws,
        cycle: cyc,
        actorMember: member,
        txType: 'REFUND',
        title: 'Hoàn lần B',
        payerMemberId: SYSTEM_POOL_ID,
        fundId: 'f1',
        paymentAccountId: 'a1',
        originalAmount: 60_000,
        originalCurrency: 'VND',
        exchangeRate: 1,
        baseAmount: 60_000,
        splitMode: 'NONE',
        splits: [],
        parentTransactionId: 'tx_par_conc',
      }),
    ]);

    const fulfilled = [resA, resB].filter((r) => r.status === 'fulfilled');
    const rejected = [resA, resB].filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(String(rejected[0].reason)).toMatch(/vượt quá giao dịch gốc/);
    expect(store.get(`workspaces/${ws.id}/reversal_locks/tx_par_conc`)).toEqual(
      expect.objectContaining({ total_amount: 60_000, approved_amount: 0 }),
    );

    // Retry-safe check: forcing one retry does NOT double-count 60k into 120k
    store.set(`workspaces/${ws.id}/transactions/tx_par_retry`, makeParent('tx_par_retry') as unknown as Record<string, unknown>);
    txControl.retriesRemaining = 1;
    try {
      const retryRefund = await postLedgerTransaction({
        workspace: ws,
        cycle: cyc,
        actorMember: member,
        txType: 'REFUND',
        title: 'Hoàn tự thử lại',
        payerMemberId: SYSTEM_POOL_ID,
        fundId: 'f1',
        paymentAccountId: 'a1',
        originalAmount: 60_000,
        originalCurrency: 'VND',
        exchangeRate: 1,
        baseAmount: 60_000,
        splitMode: 'NONE',
        splits: [],
        parentTransactionId: 'tx_par_retry',
      });
      expect(retryRefund.base_amount).toBe(60_000);
      expect(store.get(`workspaces/${ws.id}/reversal_locks/tx_par_retry`)).toEqual(
        expect.objectContaining({ total_amount: 60_000, approved_amount: 0 }),
      );
    } finally {
      txControl.retriesRemaining = 0;
    }
  });

  it('serializes concurrent reviewPendingTransaction approvals and tracks updatePendingTransaction lock bounds', async () => {
    const ws = makeWorkspace({ mode: 'ORGANIZATION', approval_required: true });
    const cyc = makeCycle('cyc_rev', 'OPEN');
    const owner = makeMember('owner', 'OWNER');
    const member = makeMember('member', 'MEMBER');
    store.set(`workspaces/${ws.id}`, ws as unknown as Record<string, unknown>);
    store.set(`workspaces/${ws.id}/cycles/${cyc.id}`, cyc as unknown as Record<string, unknown>);

    const makeTx = (overrides: Partial<LedgerTransaction>): LedgerTransaction => ({
      id: 'tx_def',
      workspace_id: ws.id,
      cycle_id: cyc.id,
      server_seq: 1,
      tx_type: 'EXPENSE',
      status: 'APPROVED',
      title: 'Gốc',
      notes: '',
      payer_member_id: SYSTEM_POOL_ID,
      fund_id: 'f1',
      to_fund_id: '',
      payment_account_id: 'a1',
      to_payment_account_id: '',
      original_amount: 100_000,
      original_currency: 'VND',
      exchange_rate: 1,
      base_amount: 100_000,
      split_mode: 'NONE',
      splits: [],
      parent_transaction_id: '',
      transfer_tag: '',
      system_kind: '',
      parent_tx_type: '',
      e_invoice_tax_code: '',
      e_invoice_number: '',
      receipt_filename: '',
      created_by_uid: 'uid_owner',
      created_by_member_id: 'owner',
      approved_by_member_id: 'owner',
      occurred_at: '2026-12-01',
      created_at: NOW,
      updated_at: NOW,
      ...overrides,
    });

    store.set(`workspaces/${ws.id}/transactions/tx_par_rev`, makeTx({ id: 'tx_par_rev' }) as unknown as Record<string, unknown>);
    const pendA = makeTx({
      id: 'tx_pend_a',
      tx_type: 'REFUND',
      status: 'PENDING',
      base_amount: 60_000,
      original_amount: 60_000,
      parent_transaction_id: 'tx_par_rev',
      parent_tx_type: 'EXPENSE',
      created_by_uid: 'uid_member',
      created_by_member_id: 'member',
      approved_by_member_id: '',
    });
    const pendB = makeTx({
      id: 'tx_pend_b',
      tx_type: 'REFUND',
      status: 'PENDING',
      base_amount: 60_000,
      original_amount: 60_000,
      parent_transaction_id: 'tx_par_rev',
      parent_tx_type: 'EXPENSE',
      created_by_uid: 'uid_member',
      created_by_member_id: 'member',
      approved_by_member_id: '',
    });
    store.set(`workspaces/${ws.id}/transactions/${pendA.id}`, pendA as unknown as Record<string, unknown>);
    store.set(`workspaces/${ws.id}/transactions/${pendB.id}`, pendB as unknown as Record<string, unknown>);

    const [revA, revB] = await Promise.allSettled([
      reviewPendingTransaction({
        workspaceId: ws.id,
        workspace: ws,
        tx: pendA,
        decision: 'APPROVED',
        approver: owner,
      }),
      reviewPendingTransaction({
        workspaceId: ws.id,
        workspace: ws,
        tx: pendB,
        decision: 'APPROVED',
        approver: owner,
      }),
    ]);
    expect([revA, revB].filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect([revA, revB].filter((r) => r.status === 'rejected')).toHaveLength(1);
    expect(store.get(`workspaces/${ws.id}/reversal_locks/tx_par_rev`)).toEqual(
      expect.objectContaining({ approved_amount: 60_000 }),
    );

    // updatePendingTransaction raises/lowers lock total_amount and blocks exceeding parent amount
    store.set(`workspaces/${ws.id}/transactions/tx_par_upd`, makeTx({ id: 'tx_par_upd' }) as unknown as Record<string, unknown>);
    const pendUpd = await postLedgerTransaction({
      workspace: ws,
      cycle: cyc,
      actorMember: member,
      txType: 'REFUND',
      title: 'Hoàn chờ sửa',
      payerMemberId: SYSTEM_POOL_ID,
      fundId: 'f1',
      paymentAccountId: 'a1',
      originalAmount: 40_000,
      originalCurrency: 'VND',
      exchangeRate: 1,
      baseAmount: 40_000,
      splitMode: 'NONE',
      splits: [],
      parentTransactionId: 'tx_par_upd',
    });
    expect(store.get(`workspaces/${ws.id}/reversal_locks/tx_par_upd`)).toEqual(
      expect.objectContaining({ total_amount: 40_000, approved_amount: 0 }),
    );

    await expect(
      updatePendingTransaction({
        workspace: ws,
        tx: pendUpd,
        actorMember: member,
        title: 'Quá hạn mức',
        payerMemberId: SYSTEM_POOL_ID,
        fundId: 'f1',
        paymentAccountId: 'a1',
        originalAmount: 110_000,
        originalCurrency: 'VND',
        exchangeRate: 1,
        baseAmount: 110_000,
        splitMode: 'NONE',
        splits: [],
      }),
    ).rejects.toThrow(/vượt quá giao dịch gốc/);

    await updatePendingTransaction({
      workspace: ws,
      tx: pendUpd,
      actorMember: member,
      title: 'Tăng lên 80k',
      payerMemberId: SYSTEM_POOL_ID,
      fundId: 'f1',
      paymentAccountId: 'a1',
      originalAmount: 80_000,
      originalCurrency: 'VND',
      exchangeRate: 1,
      baseAmount: 80_000,
      splitMode: 'NONE',
      splits: [],
    });
    expect(store.get(`workspaces/${ws.id}/reversal_locks/tx_par_upd`)).toEqual(
      expect.objectContaining({ total_amount: 80_000, approved_amount: 0 }),
    );

    const raisedTx = store.get(`workspaces/${ws.id}/transactions/${pendUpd.id}`) as unknown as LedgerTransaction;
    await updatePendingTransaction({
      workspace: ws,
      tx: raisedTx,
      actorMember: member,
      title: 'Giảm xuống 30k',
      payerMemberId: SYSTEM_POOL_ID,
      fundId: 'f1',
      paymentAccountId: 'a1',
      originalAmount: 30_000,
      originalCurrency: 'VND',
      exchangeRate: 1,
      baseAmount: 30_000,
      splitMode: 'NONE',
      splits: [],
    });
    expect(store.get(`workspaces/${ws.id}/reversal_locks/tx_par_upd`)).toEqual(
      expect.objectContaining({ total_amount: 30_000, approved_amount: 0 }),
    );
  });

  it('commits undoPaidSettlementSync atomically in SETTLING cycle without status toggling or partial writes', async () => {
    const ws = makeWorkspace({ mode: 'GROUP', approval_required: false });
    const cyc = makeCycle('cyc_set_undo', 'SETTLING');
    const owner = makeMember('owner', 'OWNER');
    store.set(`workspaces/${ws.id}`, ws as unknown as Record<string, unknown>);
    store.set(`workspaces/${ws.id}/cycles/${cyc.id}`, cyc as unknown as Record<string, unknown>);

    const stlItem: SettlementItem = {
      id: 'stl_undo_1',
      workspace_id: ws.id,
      cycle_id: cyc.id,
      from_member_id: 'member',
      to_member_id: SYSTEM_POOL_ID,
      amount: 100_000,
      billing_mode: 'SEPARATE',
      algorithm: 'POOL_SETTLEMENT',
      status: 'PAID',
      reference_code: 'STL-1',
      paid_at: NOW,
      created_at: NOW,
    };
    const makeSyncedTx = (overrides: Partial<LedgerTransaction>): LedgerTransaction => ({
      id: 'tx_s',
      workspace_id: ws.id,
      cycle_id: cyc.id,
      server_seq: 1,
      tx_type: 'CONTRIBUTION',
      status: 'APPROVED',
      title: 'Thu quyết toán',
      notes: `Xác nhận [STL:${stlItem.id}]`,
      payer_member_id: 'member',
      fund_id: 'f1',
      to_fund_id: '',
      payment_account_id: 'a1',
      to_payment_account_id: '',
      original_amount: 100_000,
      original_currency: 'VND',
      exchange_rate: 1,
      base_amount: 100_000,
      split_mode: 'NONE',
      splits: [],
      parent_transaction_id: '',
      transfer_tag: '',
      system_kind: 'SETTLEMENT_COLLECT',
      parent_tx_type: '',
      e_invoice_tax_code: '',
      e_invoice_number: '',
      receipt_filename: '',
      created_by_uid: 'uid_owner',
      created_by_member_id: 'owner',
      approved_by_member_id: 'owner',
      occurred_at: '2026-12-01',
      created_at: NOW,
      updated_at: NOW,
      ...overrides,
    });
    const txContrib = makeSyncedTx({ id: 'tx_stl_c' });
    const txPayout = makeSyncedTx({
      id: 'tx_stl_p',
      tx_type: 'TRANSFER',
      title: 'Chi quyết toán từ Quỹ ➔ Member B',
      payer_member_id: SYSTEM_POOL_ID,
      transfer_tag: 'CARRY_OVER_OUT',
      system_kind: 'SETTLEMENT_PAYOUT',
    });
    store.set(`workspaces/${ws.id}/transactions/${txContrib.id}`, txContrib as unknown as Record<string, unknown>);
    store.set(`workspaces/${ws.id}/transactions/${txPayout.id}`, txPayout as unknown as Record<string, unknown>);

    // Failure during the single transaction leaves zero reversals, zero audit logs, and SETTLING untouched
    txControl.failWritePathPrefix = '/audit_logs/';
    try {
      await expect(
        undoPaidSettlementSync({
          workspace: ws,
          cycle: cyc,
          item: stlItem,
          transactions: [txContrib, txPayout],
          actor: owner,
        }),
      ).rejects.toThrow(/Simulated transaction write failure/);
    } finally {
      txControl.failWritePathPrefix = '';
    }
    expect(store.get(`workspaces/${ws.id}/cycles/${cyc.id}`)?.status).toBe('SETTLING');
    expect(listDocsIn(`workspaces/${ws.id}/transactions`)).toHaveLength(2);
    expect(listDocsIn(`workspaces/${ws.id}/audit_logs`)).toHaveLength(0);

    // Clean run commits both reversals + UNDO_SETTLEMENT_SYNC audit log in one transaction
    const res = await undoPaidSettlementSync({
      workspace: ws,
      cycle: cyc,
      item: stlItem,
      transactions: [txContrib, txPayout],
      actor: owner,
    });
    expect(res).toEqual({ reversedCount: 2, pendingApproval: false });
    expect(store.get(`workspaces/${ws.id}/cycles/${cyc.id}`)?.status).toBe('SETTLING');
    expect(store.get(`workspaces/${ws.id}`)?.next_server_seq).toBe(2);

    const allTxs = listDocsIn(`workspaces/${ws.id}/transactions`) as unknown as LedgerTransaction[];
    expect(allTxs).toHaveLength(4);
    const undoTxs = allTxs.filter((t) => t.system_kind === 'SETTLEMENT_UNDO');
    expect(undoTxs).toHaveLength(2);
    expect(undoTxs.map((t) => t.tx_type).sort()).toEqual(['REFUND', 'TRANSFER']);
    const auditLogs = listDocsIn(`workspaces/${ws.id}/audit_logs`);
    expect(auditLogs.some((a) => a.action === 'UNDO_SETTLEMENT_SYNC')).toBe(true);
  });
});
