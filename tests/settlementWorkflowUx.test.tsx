// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type DocMap = Map<string, Record<string, unknown>>;

const store: DocMap = new Map();

function clone<T>(val: T): T {
  return JSON.parse(JSON.stringify(val)) as T;
}

function putDoc(path: string, value: object): void {
  store.set(path, clone(value) as Record<string, unknown>);
}

function applyPatch(
  target: Record<string, unknown>,
  patch: Record<string, unknown>,
): Record<string, unknown> {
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

vi.mock('firebase/firestore', () => ({
  arrayUnion: (...items: unknown[]) => ({ __arrayUnion: items }),
  collection: (_db: unknown, ...segments: string[]) => ({ path: segments.join('/') }),
  doc: (_db: unknown, ...segments: string[]) => makeDocRef(segments),
  where: (field: string, op: string, value: unknown) => ({ type: 'where', field, op, value }),
  orderBy: (field: string, dir: string) => ({ type: 'orderBy', field, dir }),
  limit: (n: number) => ({ type: 'limit', n }),
  query: (ref: { path: string }, ...constraints: unknown[]) => ({ ref, constraints }),
  getDoc: async (ref: { path: string; id: string }) => makeSnap(ref.path, ref.id),
  getDocs: async (q: {
    ref?: { path: string };
    path?: string;
    constraints?: Array<{ type: string; field?: string; op?: string; value?: unknown; n?: number }>;
  }) => {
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
      } else if (c.type === 'where' && c.field && c.op === 'in' && Array.isArray(c.value)) {
        const allowed = new Set(c.value);
        docs = docs.filter((d) => allowed.has(d.data()[c.field!]));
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
      set: (ref: { path: string }, data: Record<string, unknown>) =>
        ops.push({ type: 'set', path: ref.path, data }),
      update: (ref: { path: string }, patch: Record<string, unknown>) =>
        ops.push({ type: 'update', path: ref.path, patch }),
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
    const snapshot = new Map(Array.from(store.entries()).map(([k, v]) => [k, clone(v)]));
    const pendingWrites: Array<() => void> = [];
    const txApi = {
      get: async (ref: { path: string; id: string }) => makeSnap(ref.path, ref.id),
      set: (ref: { path: string }, data: Record<string, unknown>) => {
        pendingWrites.push(() => {
          store.set(ref.path, clone(data));
        });
      },
      update: (ref: { path: string }, patch: Record<string, unknown>) => {
        pendingWrites.push(() => {
          const cur = store.get(ref.path);
          if (!cur) throw new Error(`Missing doc in tx.update: ${ref.path}`);
          store.set(ref.path, applyPatch(cur, patch));
        });
      },
      delete: (ref: { path: string }) => {
        pendingWrites.push(() => {
          store.delete(ref.path);
        });
      },
    };
    try {
      const result = await fn(txApi);
      for (const apply of pendingWrites) apply();
      return result;
    } catch (err) {
      store.clear();
      for (const [k, v] of snapshot.entries()) store.set(k, v);
      throw err;
    }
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

import {
  computeCarriedCredits,
  computeSettlementPlan,
  MemberNetPosition,
} from '../src/core/ledgerMath.ts';
import {
  createNewCycle,
  createSingleRefundSettlementItem,
  transitionCycleState,
} from '../src/services/ledger/cycleAndSettlementService.ts';
import {
  Cycle,
  Fund,
  LedgerTransaction,
  PaymentAccount,
  SettlementItem,
  SYSTEM_POOL_ID,
  Workspace,
  WorkspaceMember,
} from '../src/types/ledger.ts';
import { SettlementRolloverView } from '../src/views/SettlementRolloverView.tsx';
import { CycleHistoryView } from '../src/views/CycleHistoryView.tsx';

const NOW = '2026-12-01T00:00:00.000Z';

function makeWorkspace(overrides: Partial<Workspace> = {}): Workspace {
  return {
    id: 'ws_1',
    name: 'Nhóm Cầu Lông',
    mode: 'GROUP',
    base_currency: 'VND',
    approval_required: false,
    default_settlement_mode: 'POOL_ONLY',
    default_rollover_mode: 'FULL_ROLLOVER',
    owner_uid: 'uid_owner',
    member_uids: ['uid_owner', 'uid_debtor', 'uid_creditor'],
    member_roles: {
      uid_owner: 'OWNER',
      uid_debtor: 'MEMBER',
      uid_creditor: 'MEMBER',
    },
    next_server_seq: 1,
    last_claimed_member_id: '',
    archived: false,
    created_at: NOW,
    updated_at: NOW,
    ...overrides,
  };
}

function makeMember(
  id: string,
  name: string,
  overrides: Partial<WorkspaceMember> = {},
): WorkspaceMember {
  return {
    id,
    workspace_id: 'ws_1',
    user_id: id === 'm_owner' ? 'uid_owner' : `uid_${id}`,
    display_name: name,
    member_kind: 'REAL',
    base_role: id === 'm_owner' ? 'OWNER' : 'MEMBER',
    default_weight: 1,
    sponsored_by_member_id: '',
    sub_group_id: '',
    claim_token: '',
    status: 'ACTIVE',
    merged_into_member_id: '',
    payment_bank_bin: '',
    payment_account_no: '',
    payment_account_name: '',
    email: `${id}@example.com`,
    created_at: NOW,
    ...overrides,
  };
}

function makeCycle(id: string, status: Cycle['status'], overrides: Partial<Cycle> = {}): Cycle {
  return {
    id,
    workspace_id: 'ws_1',
    name: `Chu kỳ ${id}`,
    code: id.toUpperCase(),
    status,
    settlement_mode: 'POOL_ONLY',
    rollover_mode: 'FULL_ROLLOVER',
    public_token: `pub_${id}`,
    privacy_masked: false,
    opening_pool_balance: 0,
    source_cycle_id: '',
    start_date: '2026-12-01',
    end_date: status === 'CLOSED' ? '2026-12-31' : '',
    closed_at: '',
    created_at: NOW,
    ...overrides,
  };
}

function makeTx(
  id: string,
  cycleId: string,
  overrides: Partial<LedgerTransaction> = {},
): LedgerTransaction {
  return {
    id,
    workspace_id: 'ws_1',
    cycle_id: cycleId,
    server_seq: 1,
    tx_type: 'EXPENSE',
    status: 'APPROVED',
    title: 'Tiền sân',
    notes: '',
    payer_member_id: 'm_creditor',
    fund_id: 'fund_1',
    to_fund_id: '',
    payment_account_id: 'acc_1',
    to_payment_account_id: '',
    original_amount: 100_000,
    original_currency: 'VND',
    exchange_rate: 1,
    base_amount: 100_000,
    split_mode: 'EQUAL',
    splits: [
      { member_id: 'm_debtor', weight: 1, amount: 50_000 },
      { member_id: 'm_creditor', weight: 1, amount: 50_000 },
    ],
    parent_transaction_id: '',
    transfer_tag: '',
    e_invoice_tax_code: '',
    e_invoice_number: '',
    receipt_filename: '',
    created_by_uid: 'uid_owner',
    created_by_member_id: 'm_owner',
    approved_by_member_id: 'm_owner',
    occurred_at: NOW,
    created_at: NOW,
    updated_at: NOW,
    ...overrides,
  };
}

const defaultFunds: Fund[] = [
  {
    id: 'fund_1',
    workspace_id: 'ws_1',
    name: 'Quỹ chung',
    code: 'QUY-CHUNG',
    budget_cap: 0,
    sub_group_id: '',
    is_active: true,
    created_at: NOW,
  },
];

const defaultAccounts: PaymentAccount[] = [
  {
    id: 'acc_1',
    workspace_id: 'ws_1',
    name: 'Ví quỹ',
    account_type: 'CASH',
    bank_bin: '',
    bank_name: '',
    account_number: '',
    account_holder: '',
    opening_balance: 0,
    currency: 'VND',
    created_at: NOW,
  },
];

beforeEach(() => {
  store.clear();
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('ledgerMath: collectDebtsOnly & computeCarriedCredits', () => {
  const positions: MemberNetPosition[] = [
    {
      member_id: 'm_debt',
      display_name: 'An',
      member_kind: 'REAL',
      default_weight: 1,
      sponsored_by_member_id: '',
      contributions_paid: 0,
      p2p_expenses_paid: 0,
      expense_shares: 100_000,
      unsettled_advances: 0,
      net_position: -100_000,
    },
    {
      member_id: 'm_cred',
      display_name: 'Bình',
      member_kind: 'REAL',
      default_weight: 1,
      sponsored_by_member_id: '',
      contributions_paid: 0,
      p2p_expenses_paid: 180_000,
      expense_shares: 100_000,
      unsettled_advances: 0,
      net_position: 80_000,
    },
  ];

  it('collectDebtsOnly=false emits both collection and pool refund; collectDebtsOnly=true emits only debt collection', () => {
    const fullPlan = computeSettlementPlan({
      positions,
      poolBalance: 100_000,
      algorithm: 'POOL_SETTLEMENT',
      billingMode: 'SEPARATE',
      collectDebtsOnly: false,
    });
    expect(fullPlan).toHaveLength(2);
    expect(fullPlan).toMatchObject([
      {
        from_member_id: 'm_debt',
        to_member_id: SYSTEM_POOL_ID,
        amount: 100_000,
        billing_mode: 'SEPARATE',
        algorithm: 'POOL_SETTLEMENT',
      },
      {
        from_member_id: SYSTEM_POOL_ID,
        to_member_id: 'm_cred',
        amount: 80_000,
        billing_mode: 'SEPARATE',
        algorithm: 'POOL_SETTLEMENT',
      },
    ]);

    const debtOnlyPlan = computeSettlementPlan({
      positions,
      poolBalance: 100_000,
      algorithm: 'POOL_SETTLEMENT',
      billingMode: 'SEPARATE',
      collectDebtsOnly: true,
    });
    expect(debtOnlyPlan).toHaveLength(1);
    expect(debtOnlyPlan).toMatchObject([
      {
        from_member_id: 'm_debt',
        to_member_id: SYSTEM_POOL_ID,
        amount: 100_000,
        billing_mode: 'SEPARATE',
        algorithm: 'POOL_SETTLEMENT',
      },
    ]);
  });

  it('computeCarriedCredits rolls up sponsored credits in ROLLUP billing mode and separates otherwise', () => {
    const owner = makeMember('m_owner', 'Chủ nhóm');
    const child = makeMember('m_child', 'Bé Na', {
      member_kind: 'VIRTUAL_INDIVIDUAL',
      sponsored_by_member_id: 'm_owner',
    });
    const other = makeMember('m_other', 'Cường');

    const rollupPositions: MemberNetPosition[] = [
      {
        member_id: 'm_owner',
        display_name: 'Chủ nhóm',
        member_kind: 'REAL',
        default_weight: 1,
        sponsored_by_member_id: '',
        contributions_paid: 50_000,
        p2p_expenses_paid: 0,
        expense_shares: 0,
        unsettled_advances: 0,
        net_position: 50_000,
      },
      {
        member_id: 'm_child',
        display_name: 'Bé Na',
        member_kind: 'VIRTUAL_INDIVIDUAL',
        default_weight: 1,
        sponsored_by_member_id: 'm_owner',
        contributions_paid: 30_000,
        p2p_expenses_paid: 0,
        expense_shares: 0,
        unsettled_advances: 0,
        net_position: 30_000,
      },
      {
        member_id: 'm_other',
        display_name: 'Cường',
        member_kind: 'REAL',
        default_weight: 1,
        sponsored_by_member_id: '',
        contributions_paid: 0,
        p2p_expenses_paid: 0,
        expense_shares: 20_000,
        unsettled_advances: 0,
        net_position: -20_000,
      },
    ];

    const separate = computeCarriedCredits({
      positions: rollupPositions,
      billingMode: 'SEPARATE',
      members: [owner, child, other],
    });
    expect(separate.map((c) => [c.member_id, c.amount])).toEqual([
      ['m_owner', 50_000],
      ['m_child', 30_000],
    ]);

    const rollup = computeCarriedCredits({
      positions: rollupPositions,
      billingMode: 'ROLLUP',
      members: [owner, child, other],
    });
    expect(rollup.map((c) => [c.member_id, c.amount])).toEqual([['m_owner', 80_000]]);
  });
});

describe('cycleAndSettlementService: single-active-cycle rule & single refund', () => {
  it('createNewCycle blocks when an OPEN or SETTLING cycle exists', async () => {
    const ws = makeWorkspace();
    const owner = makeMember('m_owner', 'Chủ nhóm');
    putDoc(`workspaces/${ws.id}`, ws);

    const openCycle = makeCycle('c1', 'OPEN');
    putDoc(`workspaces/${ws.id}/cycles/c1`, openCycle);

    await expect(
      createNewCycle({
        workspace: ws,
        name: 'Kỳ mới',
        code: 'KY-MOI',
        settlementMode: 'POOL_ONLY',
        rolloverMode: 'FULL_ROLLOVER',
        actor: owner,
      }),
    ).rejects.toThrow();

    putDoc(`workspaces/${ws.id}/cycles/c1`, makeCycle('c1', 'SETTLING'));
    await expect(
      createNewCycle({
        workspace: ws,
        name: 'Kỳ mới',
        code: 'KY-MOI',
        settlementMode: 'POOL_ONLY',
        rolloverMode: 'FULL_ROLLOVER',
        actor: owner,
      }),
    ).rejects.toThrow();

    // Closing c1 allows manual createNewCycle
    putDoc(`workspaces/${ws.id}/cycles/c1`, makeCycle('c1', 'CLOSED'));
    const created = await createNewCycle({
      workspace: ws,
      name: 'Kỳ mới',
      code: 'KY-MOI',
      settlementMode: 'POOL_ONLY',
      rolloverMode: 'FULL_ROLLOVER',
      openingPoolBalance: 250_000,
      actor: owner,
    });
    expect(created.opening_pool_balance).toBe(250_000);
    expect(created.status).toBe('OPEN');
  });

  it('transitionCycleState with collectDebtsOnly=true generates only TO_POOL debt items and createSingleRefundSettlementItem is idempotent', async () => {
    const ws = makeWorkspace();
    const owner = makeMember('m_owner', 'Chủ nhóm');
    const debtor = makeMember('m_debtor', 'An');
    const creditor = makeMember('m_creditor', 'Bình');
    const cycle = makeCycle('c1', 'OPEN');
    const tx = makeTx('t1', 'c1');

    putDoc(`workspaces/${ws.id}`, ws);
    putDoc(`workspaces/${ws.id}/cycles/c1`, cycle);

    await transitionCycleState({
      workspace: ws,
      cycle,
      targetStatus: 'SETTLING',
      algorithm: 'POOL_SETTLEMENT',
      collectDebtsOnly: true,
      members: [owner, debtor, creditor],
      transactions: [tx],
      actor: owner,
    });

    const items = Array.from(store.entries())
      .filter(([k]) => k.startsWith(`workspaces/${ws.id}/settlement_items/`))
      .map(([, v]) => v as unknown as SettlementItem);

    expect(items).toHaveLength(1);
    expect(items[0].from_member_id).toBe('m_debtor');
    expect(items[0].to_member_id).toBe(SYSTEM_POOL_ID);
    expect(items[0].amount).toBe(50_000);
    expect(items[0].algorithm).toBe('POOL_SETTLEMENT');

    // Create on-demand refund item for m_creditor
    const refund = await createSingleRefundSettlementItem({
      workspace: ws,
      cycle: { ...cycle, status: 'SETTLING' },
      memberId: 'm_creditor',
      amount: 50_000,
      existingItems: items,
      actor: owner,
    });
    expect(refund).not.toBeNull();
    expect(refund!.from_member_id).toBe(SYSTEM_POOL_ID);
    expect(refund!.to_member_id).toBe('m_creditor');
    expect(refund!.amount).toBe(50_000);
    expect(refund!.algorithm).toBe('POOL_SETTLEMENT');

    // Idempotent when a PENDING refund already exists for m_creditor
    const duplicate = await createSingleRefundSettlementItem({
      workspace: ws,
      cycle: { ...cycle, status: 'SETTLING' },
      memberId: 'm_creditor',
      amount: 50_000,
      existingItems: [...items, refund!],
      actor: owner,
    });
    expect(duplicate?.id).toBe(refund!.id);

    const allStoredItems = Array.from(store.entries()).filter(([k]) =>
      k.startsWith(`workspaces/${ws.id}/settlement_items/`),
    );
    expect(allStoredItems).toHaveLength(2);

    // Rejects when cycle is CLOSED
    await expect(
      createSingleRefundSettlementItem({
        workspace: ws,
        cycle: { ...cycle, status: 'CLOSED' },
        memberId: 'm_creditor',
        amount: 50_000,
        existingItems: items,
        actor: owner,
      }),
    ).rejects.toThrow();
  });

  it('transitionCycleState to OPEN deletes PENDING settlement items of target cycle while preserving PAID items and other cycles', async () => {
    const ws = makeWorkspace();
    const owner = makeMember('m_owner', 'Chủ nhóm');
    const debtor = makeMember('m_debtor', 'An');
    const creditor = makeMember('m_creditor', 'Bình');
    const cycle = makeCycle('c1', 'OPEN');
    const otherCycle = makeCycle('c_other', 'SETTLING');
    const tx = makeTx('t1', 'c1');

    putDoc(`workspaces/${ws.id}`, ws);
    putDoc(`workspaces/${ws.id}/cycles/c1`, cycle);
    putDoc(`workspaces/${ws.id}/cycles/c_other`, otherCycle);

    // Move c1 to SETTLING -> creates PENDING item(s) for c1
    await transitionCycleState({
      workspace: ws,
      cycle,
      targetStatus: 'SETTLING',
      algorithm: 'POOL_SETTLEMENT',
      collectDebtsOnly: true,
      members: [owner, debtor, creditor],
      transactions: [tx],
      actor: owner,
    });

    // Seed an already-PAID item in c1 and a PENDING item in another cycle
    const paidItem: SettlementItem = {
      id: 'st_paid_c1',
      workspace_id: ws.id,
      cycle_id: 'c1',
      from_member_id: 'm_debtor',
      to_member_id: SYSTEM_POOL_ID,
      amount: 10_000,
      billing_mode: 'SEPARATE',
      algorithm: 'POOL_SETTLEMENT',
      status: 'PAID',
      reference_code: 'C1 PAID',
      paid_at: NOW,
      created_at: NOW,
    };
    const otherPendingItem: SettlementItem = {
      id: 'st_pending_other',
      workspace_id: ws.id,
      cycle_id: 'c_other',
      from_member_id: 'm_debtor',
      to_member_id: SYSTEM_POOL_ID,
      amount: 20_000,
      billing_mode: 'SEPARATE',
      algorithm: 'POOL_SETTLEMENT',
      status: 'PENDING',
      reference_code: 'OTHER PENDING',
      paid_at: '',
      created_at: NOW,
    };
    putDoc(`workspaces/${ws.id}/settlement_items/${paidItem.id}`, paidItem);
    putDoc(`workspaces/${ws.id}/settlement_items/${otherPendingItem.id}`, otherPendingItem);

    // Verify PENDING item exists in c1 before reopen
    const beforeItems = Array.from(store.entries())
      .filter(([k]) => k.startsWith(`workspaces/${ws.id}/settlement_items/`))
      .map(([, v]) => v as unknown as SettlementItem);
    expect(beforeItems.some((s) => s.cycle_id === 'c1' && s.status === 'PENDING')).toBe(true);

    // Reopen c1 -> OPEN
    await transitionCycleState({
      workspace: ws,
      cycle: { ...cycle, status: 'SETTLING' },
      targetStatus: 'OPEN',
      actor: owner,
    });

    const updatedCycle = store.get(`workspaces/${ws.id}/cycles/c1`) as Cycle | undefined;
    expect(updatedCycle?.status).toBe('OPEN');

    const afterItems = Array.from(store.entries())
      .filter(([k]) => k.startsWith(`workspaces/${ws.id}/settlement_items/`))
      .map(([, v]) => v as unknown as SettlementItem);
    expect(afterItems.some((s) => s.cycle_id === 'c1' && s.status === 'PENDING')).toBe(false);
    expect(afterItems.some((s) => s.id === 'st_paid_c1' && s.status === 'PAID')).toBe(true);
    expect(afterItems.some((s) => s.id === 'st_pending_other' && s.status === 'PENDING')).toBe(true);
  });
});

describe('SettlementRolloverView 3-step progressive stepper', () => {
  it('shows only Step 1 CTA initially in OPEN, updates CTA per preset, and reveals Step 3 when skipping Step 2', async () => {
    const ws = makeWorkspace({ default_rollover_mode: 'POOL_ONLY_ROLLOVER' });
    const owner = makeMember('m_owner', 'Chủ nhóm');
    const debtor = makeMember('m_debtor', 'An');
    const creditor = makeMember('m_creditor', 'Bình');
    const cycle = makeCycle('c1', 'OPEN', { rollover_mode: 'POOL_ONLY_ROLLOVER' });
    const tx = makeTx('t1', 'c1');

    putDoc(`workspaces/${ws.id}`, ws);
    putDoc(`workspaces/${ws.id}/cycles/c1`, cycle);

    render(
      <SettlementRolloverView
        workspace={ws}
        cycle={cycle}
        cycles={[cycle]}
        members={[owner, debtor, creditor]}
        funds={defaultFunds}
        accounts={defaultAccounts}
        transactions={[tx]}
        unmatchedIncoming={[]}
        settlementItems={[]}
        overdueDebts={[]}
        actorMember={owner}
        lang="vi"
        onNavigate={vi.fn()}
        onSelectCycle={vi.fn()}
        onToast={vi.fn()}
      />,
    );

    // Top card shows 3-step stepper; only Step 1 CTA active initially (no competing Step 3 form)
    const stepper = screen.getByRole('list', { name: 'Tiến trình quyết toán' });
    const step1Title = within(stepper).getByText('1. Phương án');
    const step2Title = within(stepper).getByText('2. Thu & xác nhận');
    const step3Title = within(stepper).getByText('3. Chốt kỳ');
    expect(step1Title).toBeTruthy();
    expect(step2Title).toBeTruthy();
    expect(step3Title).toBeTruthy();
    // On mobile, only active Step 1 shows full text while Steps 2 & 3 collapse to step numbers
    expect(step1Title.parentElement?.className).not.toContain('hidden sm:block');
    expect(step2Title.parentElement?.className).toContain('hidden sm:block');
    expect(step3Title.parentElement?.className).toContain('hidden sm:block');

    expect(screen.getByText('Bước 1')).toBeTruthy();
    expect(screen.getByText('Chỉ thu người còn thiếu')).toBeTruthy();
    expect(screen.getByText('Thu & hoàn hết qua Quỹ')).toBeTruthy();
    expect(screen.getByText('Chuyển trực tiếp')).toBeTruthy();
    expect(screen.getByText(/tự động giữ lại chuyển sang kỳ sau/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Bắt đầu thu tiền \(1 lệnh\)/i })).toBeTruthy();
    expect(screen.queryByRole('tab', { name: /Chỉ khóa sổ/i })).toBeNull();

    // Switch preset to POOL_FULL -> carried credit callout disappears & count becomes 2
    fireEvent.click(screen.getByRole('button', { name: /Thu & hoàn hết qua Quỹ/i }));
    expect(screen.queryByText(/tự động giữ lại chuyển sang kỳ sau/i)).toBeNull();
    expect(screen.getByRole('button', { name: /Bắt đầu thu tiền \(2 lệnh\)/i })).toBeTruthy();

    // Switch back to POOL_DEBT_ONLY then skip Step 2 -> collapses stepper cleanly to 2 steps
    fireEvent.click(screen.getByRole('button', { name: /Chỉ thu người còn thiếu/i }));
    fireEvent.click(screen.getByRole('button', { name: /Bỏ qua thu tiền, chốt kỳ luôn/i }));

    // Collection step hides dynamically; Finish renumbers to Step 2 and gets mobile focus
    expect(within(stepper).queryByText(/Thu & xác nhận/)).toBeNull();
    expect(within(stepper).getByText('1. Phương án').parentElement?.className).toContain('hidden sm:block');
    expect(within(stepper).getByText('2. Chốt kỳ').parentElement?.className).not.toContain('hidden sm:block');
    expect(screen.getByRole('button', { name: /Quay lại Bước 1/i })).toBeTruthy();
    expect(screen.getByText('Bước 2')).toBeTruthy();
    expect(screen.getByText(/Chuyển 2 số dư sang kỳ sau:/i)).toBeTruthy();

    // Back to Step 1 restores 3-step stepper, then skip again
    fireEvent.click(screen.getByRole('button', { name: /Quay lại Bước 1/i }));
    expect(screen.getByText('Chỉ thu người còn thiếu')).toBeTruthy();
    expect(within(stepper).getByText('2. Thu & xác nhận')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Bỏ qua thu tiền, chốt kỳ luôn/i }));

    // Finish step: Advanced options collapsed by default, toggle opens Cách chuyển số dư
    expect(screen.queryByText('Cách chuyển số dư')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Tùy chọn nâng cao/i }));
    expect(screen.getByText('Cách chuyển số dư')).toBeTruthy();

    // Finish step: Switch tab to "Chỉ khóa sổ" -> confirmation bar closes cycle directly
    fireEvent.click(screen.getByRole('tab', { name: /Chỉ khóa sổ/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Khóa sổ kỳ này' }));
    expect(screen.getByText(/Xác nhận khóa sổ vĩnh viễn kỳ/i)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận khóa sổ' }));
    await waitFor(() => {
      const updated = store.get(`workspaces/${ws.id}/cycles/c1`) as Cycle | undefined;
      expect(updated?.status).toBe('CLOSED');
    });
  });

  it('hides Step 2 and offers Continue to Step 2 directly in OPEN when there are no debtors under POOL_DEBT_ONLY', () => {
    const ws = makeWorkspace();
    const owner = makeMember('m_owner', 'Chủ nhóm');
    const creditor = makeMember('m_creditor', 'Bình');
    const cycle = makeCycle('c1', 'OPEN');
    const contributionOnly = makeTx('t_contrib', 'c1', {
      tx_type: 'CONTRIBUTION',
      payer_member_id: 'm_creditor',
      split_mode: 'NONE',
      splits: [],
      original_amount: 100_000,
      base_amount: 100_000,
    });

    render(
      <SettlementRolloverView
        workspace={ws}
        cycle={cycle}
        cycles={[cycle]}
        members={[owner, creditor]}
        funds={defaultFunds}
        accounts={defaultAccounts}
        transactions={[contributionOnly]}
        unmatchedIncoming={[]}
        settlementItems={[]}
        overdueDebts={[]}
        actorMember={owner}
        lang="vi"
        onNavigate={vi.fn()}
        onSelectCycle={vi.fn()}
        onToast={vi.fn()}
      />,
    );

    const stepper = screen.getByRole('list', { name: 'Tiến trình quyết toán' });
    expect(within(stepper).getByText('1. Phương án')).toBeTruthy();
    expect(within(stepper).queryByText(/Thu & xác nhận/)).toBeNull();
    expect(within(stepper).getByText('2. Chốt kỳ')).toBeTruthy();

    const continueBtn = screen.getByRole('button', { name: /Tiếp tục sang Bước 2/i });
    expect(screen.queryByRole('tab', { name: /Chốt kỳ & Mở kỳ mới/i })).toBeNull();
    fireEvent.click(continueBtn);
    expect(screen.getByRole('tab', { name: /Chốt kỳ & Mở kỳ mới/i })).toBeTruthy();
  });

  it('shows progress & collapsed waiting Step 3 during SETTLING with pending items, allows Hoàn tiền ngay & Chốt kỳ sớm', async () => {
    const ws = makeWorkspace();
    const owner = makeMember('m_owner', 'Chủ nhóm');
    const debtor = makeMember('m_debtor', 'An');
    const creditor = makeMember('m_creditor', 'Bình');
    const cycle = makeCycle('c1', 'SETTLING');
    const tx = makeTx('t1', 'c1');
    const existingDebtItem: SettlementItem = {
      id: 'st_debt',
      workspace_id: ws.id,
      cycle_id: 'c1',
      from_member_id: 'm_debtor',
      to_member_id: SYSTEM_POOL_ID,
      amount: 50_000,
      billing_mode: 'SEPARATE',
      algorithm: 'POOL_SETTLEMENT',
      status: 'PENDING',
      reference_code: 'STL-1',
      paid_at: '',
      created_at: NOW,
    };

    putDoc(`workspaces/${ws.id}`, ws);
    putDoc(`workspaces/${ws.id}/cycles/c1`, cycle);

    const onToast = vi.fn();
    render(
      <SettlementRolloverView
        workspace={ws}
        cycle={cycle}
        cycles={[cycle]}
        members={[owner, debtor, creditor]}
        funds={defaultFunds}
        accounts={defaultAccounts}
        transactions={[tx]}
        unmatchedIncoming={[]}
        settlementItems={[existingDebtItem]}
        overdueDebts={[]}
        actorMember={owner}
        lang="vi"
        onNavigate={vi.fn()}
        onSelectCycle={vi.fn()}
        onToast={onToast}
      />,
    );

    expect(screen.getByText('0/1 đã trả')).toBeTruthy();
    expect(screen.getByText(/Đang chờ xác nhận xong 1 lệnh còn lại ở Bước 2/i)).toBeTruthy();
    expect(screen.queryByRole('tab', { name: /Chốt kỳ & Mở kỳ mới/i })).toBeNull();

    // Expanding Step 3 via Chốt kỳ sớm works and can collapse again
    fireEvent.click(screen.getByRole('button', { name: 'Chốt kỳ sớm' }));
    expect(screen.getByRole('tab', { name: /Chốt kỳ & Mở kỳ mới/i })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Thu gọn' }));
    expect(screen.queryByRole('tab', { name: /Chốt kỳ & Mở kỳ mới/i })).toBeNull();

    expect(screen.getByText(/Tiền dư \/ công hoàn giữ lại cho kỳ sau/i)).toBeTruthy();
    const refundBtn = screen.getByRole('button', { name: 'Hoàn tiền ngay' });
    fireEvent.click(refundBtn);

    await waitFor(() => {
      const createdRefunds = Array.from(store.entries())
        .filter(([k]) => k.startsWith(`workspaces/${ws.id}/settlement_items/`))
        .map(([, v]) => v as unknown as SettlementItem);
      expect(createdRefunds).toHaveLength(1);
      expect(createdRefunds[0].from_member_id).toBe(SYSTEM_POOL_ID);
      expect(createdRefunds[0].to_member_id).toBe('m_creditor');
      expect(createdRefunds[0].amount).toBe(50_000);
    });
  });

  it('auto-expands Step 3 in SETTLING once all settlement items are PAID', () => {
    const ws = makeWorkspace();
    const owner = makeMember('m_owner', 'Chủ nhóm');
    const debtor = makeMember('m_debtor', 'An');
    const creditor = makeMember('m_creditor', 'Bình');
    const cycle = makeCycle('c1', 'SETTLING');
    const tx = makeTx('t1', 'c1');
    const paidDebtItem: SettlementItem = {
      id: 'st_debt',
      workspace_id: ws.id,
      cycle_id: 'c1',
      from_member_id: 'm_debtor',
      to_member_id: SYSTEM_POOL_ID,
      amount: 50_000,
      billing_mode: 'SEPARATE',
      algorithm: 'POOL_SETTLEMENT',
      status: 'PAID',
      reference_code: 'STL-1',
      paid_at: NOW,
      created_at: NOW,
    };

    render(
      <SettlementRolloverView
        workspace={ws}
        cycle={cycle}
        cycles={[cycle]}
        members={[owner, debtor, creditor]}
        funds={defaultFunds}
        accounts={defaultAccounts}
        transactions={[tx]}
        unmatchedIncoming={[]}
        settlementItems={[paidDebtItem]}
        overdueDebts={[]}
        actorMember={owner}
        lang="vi"
        onNavigate={vi.fn()}
        onSelectCycle={vi.fn()}
        onToast={vi.fn()}
      />,
    );

    expect(screen.getByText('1/1 đã trả')).toBeTruthy();
    expect(screen.getByText(/Đã hoàn tất Bước 2 — sẵn sàng chốt kỳ và mở kỳ mới/i)).toBeTruthy();
    expect(screen.getByRole('tab', { name: /Chốt kỳ & Mở kỳ mới/i })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Chốt kỳ sớm' })).toBeNull();
  });

  it('keeps Step 1 presets, live preview, and CTAs interactive in OPEN even when stale PENDING or prior PAID items exist', () => {
    const ws = makeWorkspace();
    const owner = makeMember('m_owner', 'Chủ nhóm');
    const debtor = makeMember('m_debtor', 'An');
    const creditor = makeMember('m_creditor', 'Bình');
    const cycle = makeCycle('c1', 'OPEN');
    const tx = makeTx('t1', 'c1');
    const stalePendingItem: SettlementItem = {
      id: 'st_stale_pending',
      workspace_id: ws.id,
      cycle_id: 'c1',
      from_member_id: SYSTEM_POOL_ID,
      to_member_id: 'm_creditor',
      amount: 50_000,
      billing_mode: 'SEPARATE',
      algorithm: 'P2P_MIN_TRANSFERS',
      status: 'PENDING',
      reference_code: 'STALE-PENDING',
      paid_at: '',
      created_at: NOW,
    };
    const priorPaidItem: SettlementItem = {
      id: 'st_prior_paid',
      workspace_id: ws.id,
      cycle_id: 'c1',
      from_member_id: 'm_owner',
      to_member_id: SYSTEM_POOL_ID,
      amount: 30_000,
      billing_mode: 'SEPARATE',
      algorithm: 'POOL_SETTLEMENT',
      status: 'PAID',
      reference_code: 'PRIOR-PAID',
      paid_at: NOW,
      created_at: NOW,
    };

    render(
      <SettlementRolloverView
        workspace={ws}
        cycle={cycle}
        cycles={[cycle]}
        members={[owner, debtor, creditor]}
        funds={defaultFunds}
        accounts={defaultAccounts}
        transactions={[tx]}
        unmatchedIncoming={[]}
        settlementItems={[stalePendingItem, priorPaidItem]}
        overdueDebts={[]}
        actorMember={owner}
        lang="vi"
        onNavigate={vi.fn()}
        onSelectCycle={vi.fn()}
        onToast={vi.fn()}
      />,
    );

    // Step 1 controls and live preview are visible despite existing settlement items
    expect(screen.getByText('Bước 1')).toBeTruthy();
    expect(screen.getByText('Chỉ thu người còn thiếu')).toBeTruthy();
    expect(screen.getByText('Thu & hoàn hết qua Quỹ')).toBeTruthy();
    expect(screen.getByText('Chuyển trực tiếp')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Bắt đầu thu tiền \(1 lệnh\)/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Bỏ qua thu tiền, chốt kỳ luôn/i })).toBeTruthy();

    // Switching preset updates live preview & CTA count
    fireEvent.click(screen.getByRole('button', { name: /Thu & hoàn hết qua Quỹ/i }));
    expect(screen.getByRole('button', { name: /Bắt đầu thu tiền \(2 lệnh\)/i })).toBeTruthy();

    // Stale PENDING item does not appear as active Step 2 collection; prior PAID item sits in secondary block
    expect(screen.queryByText('STALE-PENDING')).toBeNull();
    expect(screen.getByText(/Lệnh đã xác nhận trước đó trong kỳ này \(1\)/i)).toBeTruthy();
    expect(screen.getByText('PRIOR-PAID')).toBeTruthy();
  });

  it('reopening from SETTLING via Mở lại kỳ sets cycle back to OPEN and deletes PENDING settlement items', async () => {
    const ws = makeWorkspace();
    const owner = makeMember('m_owner', 'Chủ nhóm');
    const debtor = makeMember('m_debtor', 'An');
    const creditor = makeMember('m_creditor', 'Bình');
    const cycle = makeCycle('c1', 'SETTLING');
    const tx = makeTx('t1', 'c1');
    const pendingItem: SettlementItem = {
      id: 'st_pending_1',
      workspace_id: ws.id,
      cycle_id: 'c1',
      from_member_id: 'm_debtor',
      to_member_id: SYSTEM_POOL_ID,
      amount: 50_000,
      billing_mode: 'SEPARATE',
      algorithm: 'POOL_SETTLEMENT',
      status: 'PENDING',
      reference_code: 'C1 QT01',
      paid_at: '',
      created_at: NOW,
    };

    putDoc(`workspaces/${ws.id}`, ws);
    putDoc(`workspaces/${ws.id}/cycles/c1`, cycle);
    putDoc(`workspaces/${ws.id}/settlement_items/${pendingItem.id}`, pendingItem);

    render(
      <SettlementRolloverView
        workspace={ws}
        cycle={cycle}
        cycles={[cycle]}
        members={[owner, debtor, creditor]}
        funds={defaultFunds}
        accounts={defaultAccounts}
        transactions={[tx]}
        unmatchedIncoming={[]}
        settlementItems={[pendingItem]}
        overdueDebts={[]}
        actorMember={owner}
        lang="vi"
        onNavigate={vi.fn()}
        onSelectCycle={vi.fn()}
        onToast={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Mở lại kỳ' }));

    await waitFor(() => {
      const updatedCycle = store.get(`workspaces/${ws.id}/cycles/c1`) as Cycle | undefined;
      expect(updatedCycle?.status).toBe('OPEN');
      expect(store.get(`workspaces/${ws.id}/settlement_items/${pendingItem.id}`)).toBeUndefined();
    });
  });
});

describe('CycleHistoryView smart CTA & Personal modal', () => {
  it('shows Chốt kỳ & Mở kỳ mới for GROUP with OPEN or SETTLING cycle and navigates to settlement tab', () => {
    const ws = makeWorkspace({ mode: 'GROUP' });
    const owner = makeMember('m_owner', 'Chủ nhóm');
    const settlingCycle = makeCycle('c1', 'SETTLING');
    const onSelectCycle = vi.fn();

    render(
      <CycleHistoryView
        workspace={ws}
        cycles={[settlingCycle]}
        activeCycle={settlingCycle}
        members={[owner]}
        funds={defaultFunds}
        accounts={defaultAccounts}
        transactions={[]}
        actorMember={owner}
        lang="vi"
        onSelectCycle={onSelectCycle}
        onToast={vi.fn()}
      />,
    );

    const cta = screen.getByRole('button', { name: 'Chốt kỳ & Mở kỳ mới' });
    expect(screen.queryByRole('button', { name: 'Tạo kỳ mới' })).toBeNull();
    fireEvent.click(cta);
    expect(onSelectCycle).toHaveBeenCalledWith('c1', 'settlement');
  });

  it('opens Personal Close/Rollover modal when PERSONAL workspace has an OPEN cycle and rolls over with balance', async () => {
    const ws = makeWorkspace({
      mode: 'PERSONAL',
      member_uids: ['uid_owner'],
      member_roles: { uid_owner: 'OWNER' },
    });
    const owner = makeMember('m_owner', 'Cá nhân');
    const openCycle = makeCycle('c1', 'OPEN', {
      name: 'Tháng 11/2026',
      code: '2026-11',
      opening_pool_balance: 300_000,
    });

    putDoc(`workspaces/${ws.id}`, ws);
    putDoc(`workspaces/${ws.id}/cycles/c1`, openCycle);

    const onSelectCycle = vi.fn();
    const onToast = vi.fn();
    render(
      <CycleHistoryView
        workspace={ws}
        cycles={[openCycle]}
        activeCycle={openCycle}
        members={[owner]}
        funds={defaultFunds}
        accounts={defaultAccounts}
        transactions={[]}
        actorMember={owner}
        lang="vi"
        onSelectCycle={onSelectCycle}
        onToast={onToast}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Chốt kỳ & Mở kỳ mới' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Kết thúc kỳ hiện tại')).toBeTruthy();

    const checkbox = within(dialog).getByRole('checkbox') as HTMLInputElement;
    expect(checkbox.checked).toBe(true);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Xác nhận chuyển kỳ' }));

    await waitFor(() => {
      const cycleDocs = Array.from(store.entries())
        .filter(([k]) => k.startsWith(`workspaces/${ws.id}/cycles/`))
        .map(([, v]) => v as unknown as Cycle);
      expect(cycleDocs).toHaveLength(2);
      const closedSource = cycleDocs.find((c) => c.id === 'c1');
      const createdNext = cycleDocs.find((c) => c.id !== 'c1');
      expect(closedSource?.status).toBe('CLOSED');
      expect(createdNext?.status).toBe('OPEN');
      expect(createdNext?.opening_pool_balance).toBe(300_000);
    });
    expect(onSelectCycle).toHaveBeenCalled();
  });

  it('shows + Tạo kỳ mới when all cycles are CLOSED and pre-fills carry-over opening balance', async () => {
    const ws = makeWorkspace({ mode: 'GROUP' });
    const owner = makeMember('m_owner', 'Chủ nhóm');
    const closedCycle = makeCycle('c_closed', 'CLOSED', {
      name: 'Kỳ Tháng 11',
      code: '2026-11',
      closed_at: '2026-11-30T23:59:59.000Z',
      closed_summary: {
        total_contributions: 500_000,
        total_expenses: 80_000,
        pool_balance: 420_000,
        approved_tx_count: 2,
        pending_tx_count: 0,
        computed_at: '2026-11-30T23:59:59.000Z',
      },
    });

    putDoc(`workspaces/${ws.id}`, ws);
    putDoc(`workspaces/${ws.id}/cycles/c_closed`, closedCycle);

    render(
      <CycleHistoryView
        workspace={ws}
        cycles={[closedCycle]}
        activeCycle={closedCycle}
        members={[owner]}
        funds={defaultFunds}
        accounts={defaultAccounts}
        transactions={[]}
        actorMember={owner}
        lang="vi"
        onSelectCycle={vi.fn()}
        onToast={vi.fn()}
      />,
    );

    const createBtn = screen.getByRole('button', { name: 'Tạo kỳ mới' });
    fireEvent.click(createBtn);

    const dialog = await screen.findByRole('dialog');
    const checkbox = within(dialog).getByRole('checkbox') as HTMLInputElement;
    expect(checkbox.checked).toBe(true);
    const numInput = within(dialog).getByRole('spinbutton') as HTMLInputElement;
    expect(numInput.value).toBe('420000');

    // Unchecking resets opening balance to 0; checking restores 420000
    fireEvent.click(checkbox);
    expect(checkbox.checked).toBe(false);
    expect(numInput.value).toBe('');

    fireEvent.click(checkbox);
    expect(checkbox.checked).toBe(true);
    expect(numInput.value).toBe('420000');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Tạo kỳ mới' }));
    await waitFor(() => {
      const cycleDocs = Array.from(store.entries())
        .filter(([k]) => k.startsWith(`workspaces/${ws.id}/cycles/`))
        .map(([, v]) => v as unknown as Cycle);
      expect(cycleDocs).toHaveLength(2);
      const next = cycleDocs.find((c) => c.id !== 'c_closed');
      expect(next?.status).toBe('OPEN');
      expect(next?.opening_pool_balance).toBe(420_000);
    });
  });
});
