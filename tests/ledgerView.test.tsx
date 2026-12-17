// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

type StoreMap = Map<string, Record<string, unknown>>;

const store: StoreMap = new Map();

function cloneVal<T>(v: T): T {
  return v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T);
}

function getCollectionDocs(colPath: string): Array<{ id: string; data: Record<string, unknown> }> {
  const prefix = `${colPath}/`;
  const results: Array<{ id: string; data: Record<string, unknown> }> = [];
  for (const [k, v] of store.entries()) {
    if (!k.startsWith(prefix)) continue;
    const rest = k.slice(prefix.length);
    if (!rest.includes('/')) {
      results.push({ id: rest, data: cloneVal(v) });
    }
  }
  return results;
}

function applyPatch(target: Record<string, unknown>, patch: Record<string, unknown>): Record<string, unknown> {
  const next = { ...target };
  for (const [k, v] of Object.entries(patch)) {
    next[k] = cloneVal(v);
  }
  return next;
}

vi.mock('firebase/firestore', () => {
  const makeSnap = (path: string, id: string, raw?: Record<string, unknown>) => ({
    id,
    ref: { _type: 'doc', path, id },
    exists: () => raw !== undefined,
    data: () => (raw !== undefined ? cloneVal(raw) : undefined),
  });

  return {
    doc: (parent: unknown, ...segments: string[]) => {
      if (
        parent &&
        typeof parent === 'object' &&
        '_type' in parent &&
        (parent as { _type: string })._type === 'collection'
      ) {
        const base = (parent as unknown as { path: string }).path;
        const id = segments[0] || `auto_${Math.random().toString(36).slice(2, 10)}`;
        return { _type: 'doc', path: `${base}/${id}`, id };
      }
      const path = segments.filter(Boolean).join('/');
      const parts = path.split('/');
      return { _type: 'doc', path, id: parts[parts.length - 1] || '' };
    },
    collection: (_db: unknown, ...segments: string[]) => ({
      _type: 'collection',
      path: segments.filter(Boolean).join('/'),
    }),
    where: (field: string, op: string, value: unknown) => ({ _type: 'where', field, op, value }),
    orderBy: (field: string, dir: 'asc' | 'desc' = 'asc') => ({ _type: 'orderBy', field, dir }),
    limit: (count: number) => ({ _type: 'limit', count }),
    query: (target: { path: string }, ...constraints: Array<Record<string, unknown>>) => ({
      _type: 'query',
      path: target.path,
      constraints,
    }),
    getDoc: vi.fn(async (ref: { path: string; id: string }) => makeSnap(ref.path, ref.id, store.get(ref.path))),
    getDocs: vi.fn(async (q: { path: string; constraints?: Array<Record<string, unknown>> }) => {
      let rows = getCollectionDocs(q.path);
      for (const c of q.constraints || []) {
        if (c._type === 'where') {
          const f = String(c.field);
          if (c.op === '==') rows = rows.filter((r) => r.data[f] === c.value);
        }
      }
      const docs = rows.map((r) => makeSnap(`${q.path}/${r.id}`, r.id, r.data));
      return { empty: docs.length === 0, size: docs.length, docs };
    }),
    setDoc: vi.fn(async (ref: { path: string }, data: Record<string, unknown>) => {
      store.set(ref.path, cloneVal(data));
    }),
    updateDoc: vi.fn(async (ref: { path: string }, patch: Record<string, unknown>) => {
      const cur = store.get(ref.path);
      if (!cur) throw new Error(`Missing doc ${ref.path}`);
      store.set(ref.path, applyPatch(cur, patch));
    }),
    deleteDoc: vi.fn(async (ref: { path: string }) => {
      store.delete(ref.path);
    }),
    writeBatch: vi.fn(() => {
      const ops: Array<() => void> = [];
      return {
        set: (ref: { path: string }, data: Record<string, unknown>) => {
          ops.push(() => store.set(ref.path, cloneVal(data)));
        },
        update: (ref: { path: string }, patch: Record<string, unknown>) => {
          ops.push(() => {
            const cur = store.get(ref.path);
            if (!cur) throw new Error(`Missing doc ${ref.path}`);
            store.set(ref.path, applyPatch(cur, patch));
          });
        },
        delete: (ref: { path: string }) => {
          ops.push(() => store.delete(ref.path));
        },
        commit: async () => {
          for (const fn of ops) fn();
        },
      };
    }),
    runTransaction: vi.fn(async (_db: unknown, fn: (tx: unknown) => Promise<unknown>) => {
      const staged: Array<() => void> = [];
      const tx = {
        get: async (ref: { path: string; id: string }) => makeSnap(ref.path, ref.id, store.get(ref.path)),
        set: (ref: { path: string }, data: Record<string, unknown>) => {
          staged.push(() => store.set(ref.path, cloneVal(data)));
        },
        update: (ref: { path: string }, patch: Record<string, unknown>) => {
          staged.push(() => {
            const cur = store.get(ref.path);
            if (!cur) throw new Error(`Missing doc ${ref.path}`);
            store.set(ref.path, applyPatch(cur, patch));
          });
        },
        delete: (ref: { path: string }) => {
          staged.push(() => store.delete(ref.path));
        },
      };
      const result = await fn(tx);
      for (const op of staged) op();
      return result;
    }),
    onSnapshot: vi.fn(() => () => {}),
  };
});

vi.mock('../src/lib/firebase.ts', () => ({
  auth: { currentUser: { uid: 'u_owner' } },
  db: { __mockDb: true },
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

import { calculateSplits, computeBaseAmount } from '../src/core/ledgerMath.ts';
import {
  postLedgerTransaction,
  reviewPendingTransaction,
  updatePendingTransaction,
} from '../src/services/ledger/transactionService.ts';
import { LedgerView } from '../src/views/LedgerView.tsx';
import { QuickTransactionSheet } from '../src/components/QuickTransactionSheet.tsx';
import {
  Cycle,
  Fund,
  LedgerTransaction,
  PaymentAccount,
  SYSTEM_POOL_ID,
  Workspace,
  WorkspaceMember,
} from '../src/types/ledger.ts';

function makeWorkspace(overrides: Partial<Workspace> = {}): Workspace {
  return {
    id: 'ws_1',
    name: 'Nhóm Du Lịch',
    mode: 'GROUP',
    base_currency: 'VND',
    approval_required: true,
    default_settlement_mode: 'POOL_ONLY',
    default_rollover_mode: 'FULL_ROLLOVER',
    owner_uid: 'u_owner',
    member_uids: ['u_owner', 'u_m2'],
    member_roles: { u_owner: 'OWNER', u_m2: 'MEMBER' },
    next_server_seq: 1,
    last_claimed_member_id: '',
    archived: false,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

function makeCycle(overrides: Partial<Cycle> = {}): Cycle {
  return {
    id: 'cyc_1',
    workspace_id: 'ws_1',
    name: 'Tháng 12/2026',
    code: 'T12',
    status: 'OPEN',
    settlement_mode: 'POOL_ONLY',
    rollover_mode: 'FULL_ROLLOVER',
    public_token: 'pub_tok_1234567890',
    privacy_masked: false,
    opening_pool_balance: 5_000_000,
    source_cycle_id: '',
    start_date: '2026-12-01',
    end_date: '2026-12-31',
    closed_at: '',
    created_at: '2026-12-01T00:00:00Z',
    ...overrides,
  };
}

function makeMember(id: string, overrides: Partial<WorkspaceMember> = {}): WorkspaceMember {
  return {
    id,
    workspace_id: 'ws_1',
    user_id: id === 'm_owner' ? 'u_owner' : 'u_m2',
    display_name: id === 'm_owner' ? 'An' : 'Bình',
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
    created_at: '2026-12-01T00:00:00Z',
    ...overrides,
  };
}

function makeFund(id = 'f_1'): Fund {
  return {
    id,
    workspace_id: 'ws_1',
    name: 'Quỹ chính',
    code: 'MAIN',
    budget_cap: 0,
    sub_group_id: '',
    is_active: true,
    created_at: '2026-12-01T00:00:00Z',
  };
}

function makeAccount(id = 'a_1'): PaymentAccount {
  return {
    id,
    workspace_id: 'ws_1',
    name: 'VCB Pool',
    account_type: 'BANK',
    bank_bin: '970436',
    bank_name: 'Vietcombank',
    account_number: '1234567890',
    account_holder: 'AN',
    opening_balance: 0,
    currency: 'VND',
    created_at: '2026-12-01T00:00:00Z',
  };
}

function makeTx(id: string, overrides: Partial<LedgerTransaction> = {}): LedgerTransaction {
  return {
    id,
    workspace_id: 'ws_1',
    cycle_id: 'cyc_1',
    server_seq: 1,
    tx_type: 'EXPENSE',
    status: 'APPROVED',
    title: 'Ăn trưa',
    notes: '',
    payer_member_id: SYSTEM_POOL_ID,
    fund_id: 'f_1',
    to_fund_id: '',
    payment_account_id: 'a_1',
    to_payment_account_id: '',
    original_amount: 500_000,
    original_currency: 'VND',
    exchange_rate: 1,
    base_amount: 500_000,
    split_mode: 'EQUAL',
    splits: [
      { member_id: 'm_owner', weight: 1, amount: 250_000 },
      { member_id: 'm_2', weight: 1, amount: 250_000 },
    ],
    parent_transaction_id: '',
    transfer_tag: '',
    system_kind: '',
    parent_tx_type: '',
    e_invoice_tax_code: '',
    e_invoice_number: '',
    receipt_filename: '',
    created_by_uid: 'u_owner',
    created_by_member_id: 'm_owner',
    approved_by_member_id: 'm_owner',
    occurred_at: '2026-12-10',
    created_at: '2026-12-10T00:00:00Z',
    updated_at: '2026-12-10T00:00:00Z',
    ...overrides,
  };
}

beforeEach(() => {
  store.clear();
  Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 1280 });
});

afterEach(() => {
  cleanup();
  store.clear();
});

describe('Ledger multi-currency, integer splits & e-invoice lock lifecycle (Đợt 3)', () => {
  it('preserves integer sum invariant across multi-currency conversion and all 4 split modes', () => {
    const baseAmt = computeBaseAmount(100, 25450.33); // 2,545,033 VND (odd prime-like remainder)
    expect(baseAmt).toBe(2_545_033);

    const equalRes = calculateSplits({
      baseAmount: baseAmt,
      mode: 'EQUAL',
      payerMemberId: 'm_2',
      beneficiaries: [{ member_id: 'm_1' }, { member_id: 'm_2' }, { member_id: 'm_3' }],
    });
    expect(equalRes.error).toBeNull();
    expect(equalRes.splits.reduce((s, x) => s + x.amount, 0)).toBe(baseAmt);
    expect(equalRes.remainderAssignedTo).toBe('m_2'); // payer wins 1-unit tie

    const weightedRes = calculateSplits({
      baseAmount: 100_001,
      mode: 'WEIGHTED',
      payerMemberId: 'm_1',
      beneficiaries: [
        { member_id: 'm_1', weight: 1 },
        { member_id: 'm_2', weight: 2 },
        { member_id: 'm_3', weight: 1 },
      ],
    });
    expect(weightedRes.error).toBeNull();
    expect(weightedRes.splits.reduce((s, x) => s + x.amount, 0)).toBe(100_001);

    const pctRes = calculateSplits({
      baseAmount: 999_999,
      mode: 'PERCENTAGE',
      payerMemberId: 'm_1',
      beneficiaries: [
        { member_id: 'm_1', percentage: 33.33 },
        { member_id: 'm_2', percentage: 33.33 },
        { member_id: 'm_3', percentage: 33.34 },
      ],
    });
    expect(pctRes.error).toBeNull();
    expect(pctRes.splits.reduce((s, x) => s + x.amount, 0)).toBe(999_999);

    const badPct = calculateSplits({
      baseAmount: 100_000,
      mode: 'PERCENTAGE',
      payerMemberId: 'm_1',
      beneficiaries: [
        { member_id: 'm_1', percentage: 50 },
        { member_id: 'm_2', percentage: 40 },
      ],
    });
    expect(badPct.error).toContain('100%');

    const badExact = calculateSplits({
      baseAmount: 100_000,
      mode: 'EXACT_AMOUNT',
      payerMemberId: 'm_1',
      beneficiaries: [
        { member_id: 'm_1', exact_amount: 60_000 },
        { member_id: 'm_2', exact_amount: 30_000 },
      ],
    });
    expect(badExact.error).toContain('khác số tiền');
  });

  it('manages einvoice_index lock across create, duplicate block, pending edit swap, and reject release', async () => {
    const ws = makeWorkspace({ mode: 'GROUP', approval_required: true });
    const cyc = makeCycle();
    const owner = makeMember('m_owner');
    const member = makeMember('m_2');

    store.set('workspaces/ws_1', ws as unknown as Record<string, unknown>);

    const pendingTx = await postLedgerTransaction({
      workspace: ws,
      cycle: cyc,
      actorMember: member,
      txType: 'EXPENSE',
      title: 'Khách sạn',
      payerMemberId: SYSTEM_POOL_ID,
      fundId: 'f_1',
      paymentAccountId: 'a_1',
      originalAmount: 400_000,
      originalCurrency: 'VND',
      exchangeRate: 1,
      baseAmount: 400_000,
      splitMode: 'EQUAL',
      splits: [
        { member_id: 'm_owner', weight: 1, amount: 200_000 },
        { member_id: 'm_2', weight: 1, amount: 200_000 },
      ],
      eInvoiceTaxCode: '0301234567',
      eInvoiceNumber: 'HD001',
    });

    expect(store.get('workspaces/ws_1/einvoice_index/0301234567_HD001')?.transaction_id).toBe(pendingTx.id);

    // Duplicate e-invoice is blocked
    await expect(
      postLedgerTransaction({
        workspace: ws,
        cycle: cyc,
        actorMember: owner,
        txType: 'EXPENSE',
        title: 'Trùng HĐ',
        payerMemberId: SYSTEM_POOL_ID,
        fundId: 'f_1',
        paymentAccountId: 'a_1',
        originalAmount: 400_000,
        originalCurrency: 'VND',
        exchangeRate: 1,
        baseAmount: 400_000,
        splitMode: 'NONE',
        splits: [],
        eInvoiceTaxCode: '0301234567',
        eInvoiceNumber: 'HD001',
      }),
    ).rejects.toThrow(/Hóa đơn điện tử trùng lặp/);

    // Updating pending tx swaps the e-invoice lock to the new invoice number
    await updatePendingTransaction({
      workspace: ws,
      tx: pendingTx,
      actorMember: member,
      title: 'Khách sạn (đổi số HĐ)',
      payerMemberId: SYSTEM_POOL_ID,
      fundId: 'f_1',
      paymentAccountId: 'a_1',
      originalAmount: 400_000,
      originalCurrency: 'VND',
      exchangeRate: 1,
      baseAmount: 400_000,
      splitMode: 'EQUAL',
      splits: [
        { member_id: 'm_owner', weight: 1, amount: 200_000 },
        { member_id: 'm_2', weight: 1, amount: 200_000 },
      ],
      eInvoiceTaxCode: '0301234567',
      eInvoiceNumber: 'HD002',
    });
    expect(store.has('workspaces/ws_1/einvoice_index/0301234567_HD001')).toBe(false);
    expect(store.get('workspaces/ws_1/einvoice_index/0301234567_HD002')?.transaction_id).toBe(pendingTx.id);

    // Rejecting pending tx releases the new lock so HD002 can be reused
    const updatedTx = store.get(`workspaces/ws_1/transactions/${pendingTx.id}`) as unknown as LedgerTransaction;
    await reviewPendingTransaction({
      workspaceId: 'ws_1',
      workspace: ws,
      tx: updatedTx,
      decision: 'REJECTED',
      approver: owner,
    });
    expect(store.has('workspaces/ws_1/einvoice_index/0301234567_HD002')).toBe(false);
  });

  it('blocks postLedgerTransaction when workspace is archived', async () => {
    const archivedWs = makeWorkspace({ archived: true });
    await expect(
      postLedgerTransaction({
        workspace: archivedWs,
        cycle: makeCycle(),
        actorMember: makeMember('m_owner'),
        txType: 'EXPENSE',
        title: 'Chi khi đã lưu trữ',
        payerMemberId: SYSTEM_POOL_ID,
        fundId: 'f_1',
        paymentAccountId: 'a_1',
        originalAmount: 100_000,
        originalCurrency: 'VND',
        exchangeRate: 1,
        baseAmount: 100_000,
        splitMode: 'NONE',
        splits: [],
      }),
    ).rejects.toThrow(/lưu trữ/);
  });
});

describe('LedgerView & QuickTransactionSheet UI filtering and archived guards (Đợt 3)', () => {
  it('filters by shorthand amount (500k) and PENDING pill, and hides all mutating controls when archived', () => {
    const ws = makeWorkspace();
    const cyc = makeCycle();
    const owner = makeMember('m_owner');
    const member = makeMember('m_2');
    const approvedTx = makeTx('tx_app', {
      title: 'Cơm trưa 500k',
      base_amount: 500_000,
      original_amount: 500_000,
    });
    const pendingTx = makeTx('tx_pend', {
      server_seq: 2,
      status: 'PENDING',
      title: 'Tiền sân',
      base_amount: 200_000,
      original_amount: 200_000,
      created_by_uid: 'u_m2',
      created_by_member_id: 'm_2',
      approved_by_member_id: '',
    });

    const { rerender } = render(
      <LedgerView
        workspace={ws}
        cycle={cyc}
        members={[owner, member]}
        funds={[makeFund()]}
        accounts={[makeAccount()]}
        transactions={[approvedTx, pendingTx]}
        actorMember={owner}
        lang="vi"
        onCreateCounterTx={() => {}}
        onEditPendingTx={() => {}}
        onOpenComposer={() => {}}
      />,
    );

    // Search "500k" matches approvedTx and excludes pendingTx
    const searchInput = screen.getByPlaceholderText(/Tìm theo mô tả/);
    fireEvent.change(searchInput, { target: { value: '500k' } });
    expect(screen.getByText(/Cơm trưa 500k/)).toBeTruthy();
    expect(screen.queryByText(/Tiền sân/)).toBeNull();

    // Clear search and click "Chờ duyệt (1)" pill
    fireEvent.change(searchInput, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: /Chờ duyệt \(1\)/ }));
    expect(screen.getByText(/Tiền sân/)).toBeTruthy();
    expect(screen.queryByText(/Cơm trưa 500k/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Sửa phiếu chờ duyệt' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Duyệt giao dịch' })).toBeTruthy();

    // Archived workspace hides all edit/approve/reverse/log-first-entry controls and shows banner
    rerender(
      <LedgerView
        workspace={makeWorkspace({ archived: true })}
        cycle={cyc}
        members={[owner, member]}
        funds={[makeFund()]}
        accounts={[makeAccount()]}
        transactions={[approvedTx, pendingTx]}
        actorMember={owner}
        lang="vi"
        onCreateCounterTx={() => {}}
        onEditPendingTx={() => {}}
        onOpenComposer={() => {}}
      />,
    );
    expect(screen.getByRole('status').textContent).toContain('Quỹ này đã được lưu trữ');
    expect(screen.queryByRole('button', { name: 'Sửa phiếu chờ duyệt' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Duyệt giao dịch' })).toBeNull();

    // Empty archived ledger does not show logFirstEntry CTA
    rerender(
      <LedgerView
        workspace={makeWorkspace({ archived: true })}
        cycle={cyc}
        members={[owner, member]}
        funds={[makeFund()]}
        accounts={[makeAccount()]}
        transactions={[]}
        actorMember={owner}
        lang="vi"
        onCreateCounterTx={() => {}}
        onEditPendingTx={() => {}}
        onOpenComposer={() => {}}
      />,
    );
    expect(screen.queryByRole('button', { name: /Ghi giao dịch đầu tiên/ })).toBeNull();

    // QuickTransactionSheet renders nothing when workspace is archived
    const { container } = render(
      <QuickTransactionSheet
        open={true}
        onOpenChange={() => {}}
        onExpandToFull={() => {}}
        workspace={makeWorkspace({ archived: true })}
        cycle={cyc}
        actorMember={owner}
        members={[owner, member]}
        funds={[makeFund()]}
        accounts={[makeAccount()]}
        lang="vi"
        simulatedOffline={false}
        onSuccess={() => {}}
        onOfflineQueued={() => {}}
      />,
    );
    expect(container.innerHTML).toBe('');
  });
});
