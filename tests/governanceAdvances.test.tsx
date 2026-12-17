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

import { computeCycleMetrics } from '../src/core/ledgerMath.ts';
import {
  canActorEditPendingTransaction,
  canActorReviewPendingTransaction,
  postLedgerTransaction,
  reviewPendingTransaction,
  updatePendingTransaction,
} from '../src/services/ledger/transactionService.ts';
import { GovernanceAdvancesView } from '../src/views/GovernanceAdvancesView.tsx';
import {
  Cycle,
  FundPermission,
  LedgerTransaction,
  SYSTEM_POOL_ID,
  Workspace,
  WorkspaceMember,
} from '../src/types/ledger.ts';

function makeWorkspace(overrides: Partial<Workspace> = {}): Workspace {
  return {
    id: 'ws_1',
    name: 'Công ty ABC',
    mode: 'ORGANIZATION',
    base_currency: 'VND',
    approval_required: true,
    default_settlement_mode: 'POOL_ONLY',
    default_rollover_mode: 'POOL_ONLY_ROLLOVER',
    owner_uid: 'u_owner',
    member_uids: ['u_owner', 'u_approver', 'u_member'],
    member_roles: { u_owner: 'OWNER', u_approver: 'APPROVER', u_member: 'MEMBER' },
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
    rollover_mode: 'POOL_ONLY_ROLLOVER',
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

function makeMember(
  id: string,
  baseRole: WorkspaceMember['base_role'],
  overrides: Partial<WorkspaceMember> = {},
): WorkspaceMember {
  return {
    id,
    workspace_id: 'ws_1',
    user_id: `u_${id}`,
    display_name: id.toUpperCase(),
    member_kind: 'REAL',
    base_role: baseRole,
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

function makePendingTx(overrides: Partial<LedgerTransaction> = {}): LedgerTransaction {
  return {
    id: 'tx_pend_1',
    workspace_id: 'ws_1',
    cycle_id: 'cyc_1',
    server_seq: 1,
    tx_type: 'EXPENSE',
    status: 'PENDING',
    title: 'Mua văn phòng phẩm',
    notes: '',
    payer_member_id: SYSTEM_POOL_ID,
    fund_id: 'f_1',
    to_fund_id: '',
    payment_account_id: 'a_1',
    to_payment_account_id: '',
    original_amount: 300_000,
    original_currency: 'VND',
    exchange_rate: 1,
    base_amount: 300_000,
    split_mode: 'NONE',
    splits: [],
    parent_transaction_id: '',
    transfer_tag: '',
    system_kind: '',
    parent_tx_type: '',
    e_invoice_tax_code: '',
    e_invoice_number: '',
    receipt_filename: '',
    created_by_uid: 'u_m_staff',
    created_by_member_id: 'm_staff',
    approved_by_member_id: '',
    occurred_at: '2026-12-10',
    created_at: '2026-12-10T00:00:00Z',
    updated_at: '2026-12-10T00:00:00Z',
    ...overrides,
  };
}

beforeEach(() => {
  store.clear();
});

afterEach(() => {
  cleanup();
  store.clear();
});

describe('Pending approval, Fund RBAC & Maker-Checker (Đợt 2)', () => {
  it('enforces fund_permissions and Maker-Checker consistently across helpers, service, and UI', async () => {
    const ws = makeWorkspace({
      member_roles: {
        u_m_owner: 'OWNER',
        u_m_approver: 'APPROVER',
        u_m_member_app: 'MEMBER',
        u_m_staff: 'MEMBER',
        u_m_viewer: 'VIEWER',
      },
      member_uids: ['u_m_owner', 'u_m_approver', 'u_m_member_app', 'u_m_staff', 'u_m_viewer'],
    });
    const cyc = makeCycle();
    const owner = makeMember('m_owner', 'OWNER');
    const wsApprover = makeMember('m_approver', 'APPROVER');
    const fundApproverMember = makeMember('m_member_app', 'MEMBER');
    const staffCreator = makeMember('m_staff', 'MEMBER');
    const viewer = makeMember('m_viewer', 'VIEWER');
    const members = [owner, wsApprover, fundApproverMember, staffCreator, viewer];

    // Downgrade wsApprover to VIEWER on f_1, elevate fundApproverMember to APPROVER on f_1
    const perms: FundPermission[] = [
      { id: 'f_1_m_approver', workspace_id: 'ws_1', fund_id: 'f_1', member_id: 'm_approver', role: 'VIEWER', created_at: '' },
      { id: 'f_1_m_member_app', workspace_id: 'ws_1', fund_id: 'f_1', member_id: 'm_member_app', role: 'APPROVER', created_at: '' },
    ];
    const pendingTx = makePendingTx();
    store.set('workspaces/ws_1', ws as unknown as Record<string, unknown>);
    store.set('workspaces/ws_1/transactions/tx_pend_1', pendingTx as unknown as Record<string, unknown>);

    // Permission checks
    expect(canActorReviewPendingTransaction({ workspace: ws, actorMember: fundApproverMember, tx: pendingTx, fundPermissions: perms, cycleStatus: 'OPEN' })).toBe(true);
    expect(canActorReviewPendingTransaction({ workspace: ws, actorMember: wsApprover, tx: pendingTx, fundPermissions: perms, cycleStatus: 'OPEN' })).toBe(false);
    expect(canActorReviewPendingTransaction({ workspace: ws, actorMember: staffCreator, tx: pendingTx, fundPermissions: perms, cycleStatus: 'OPEN' })).toBe(false);
    expect(canActorReviewPendingTransaction({ workspace: ws, actorMember: viewer, tx: pendingTx, fundPermissions: perms, cycleStatus: 'OPEN' })).toBe(false);

    // Maker-Checker blocks creator from approving their own tx in multi-user ORGANIZATION
    const creatorApproverTx = makePendingTx({
      id: 'tx_self',
      created_by_uid: 'u_m_owner',
      created_by_member_id: 'm_owner',
    });
    expect(canActorReviewPendingTransaction({ workspace: ws, actorMember: owner, tx: creatorApproverTx, fundPermissions: perms, cycleStatus: 'OPEN' })).toBe(false);
    await expect(
      reviewPendingTransaction({
        workspaceId: 'ws_1',
        workspace: ws,
        tx: creatorApproverTx,
        decision: 'APPROVED',
        approver: owner,
        fundPermissions: perms,
      }),
    ).rejects.toThrow(/người duyệt khác/);

    // Edit permission: creator (staffCreator) and OWNER can edit; non-creator MEMBER cannot
    expect(canActorEditPendingTransaction({ workspace: ws, actorMember: staffCreator, tx: pendingTx, fundPermissions: perms, cycleStatus: 'OPEN' })).toBe(true);
    expect(canActorEditPendingTransaction({ workspace: ws, actorMember: fundApproverMember, tx: pendingTx, fundPermissions: perms, cycleStatus: 'OPEN' })).toBe(false);

    await expect(
      updatePendingTransaction({
        workspace: ws,
        tx: pendingTx,
        actorMember: fundApproverMember,
        title: 'Sửa trái phép',
        payerMemberId: SYSTEM_POOL_ID,
        fundId: 'f_1',
        paymentAccountId: 'a_1',
        originalAmount: 300_000,
        originalCurrency: 'VND',
        exchangeRate: 1,
        baseAmount: 300_000,
        splitMode: 'NONE',
        splits: [],
        fundPermissions: perms,
      }),
    ).rejects.toThrow(/Chỉ người tạo hoặc Quản trị viên/);

    // UI check: GovernanceAdvancesView enables Approve/Reject for MEMBER with fund APPROVER role, hides Edit
    const { rerender } = render(
      <GovernanceAdvancesView
        workspace={ws}
        cycle={cyc}
        members={members}
        transactions={[pendingTx]}
        fundPermissions={perms}
        actorMember={fundApproverMember}
        lang="vi"
        onSettleAdvance={() => {}}
        onEditPendingTx={() => {}}
        onToast={() => {}}
      />,
    );
    expect((screen.getByRole('button', { name: /Phê duyệt/ }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByRole('button', { name: /Sửa/ })).toBeNull();

    // UI check: downgraded workspace APPROVER sees disabled Approve/Reject
    rerender(
      <GovernanceAdvancesView
        workspace={ws}
        cycle={cyc}
        members={members}
        transactions={[pendingTx]}
        fundPermissions={perms}
        actorMember={wsApprover}
        lang="vi"
        onSettleAdvance={() => {}}
        onEditPendingTx={() => {}}
        onToast={() => {}}
      />,
    );
    expect((screen.getByRole('button', { name: /Phê duyệt/ }) as HTMLButtonElement).disabled).toBe(true);

    // UI check: creator sees Edit button, and Approve is disabled by Maker-Checker
    rerender(
      <GovernanceAdvancesView
        workspace={ws}
        cycle={cyc}
        members={members}
        transactions={[creatorApproverTx]}
        fundPermissions={perms}
        actorMember={owner}
        lang="vi"
        onSettleAdvance={() => {}}
        onEditPendingTx={() => {}}
        onToast={() => {}}
      />,
    );
    expect(screen.getByRole('button', { name: /Sửa/ })).toBeTruthy();
    expect((screen.getByRole('button', { name: /Phê duyệt/ }) as HTMLButtonElement).disabled).toBe(true);

    // Service approves pendingTx when called by fundApproverMember
    await reviewPendingTransaction({
      workspaceId: 'ws_1',
      workspace: ws,
      tx: pendingTx,
      decision: 'APPROVED',
      approver: fundApproverMember,
      fundPermissions: perms,
    });
    expect(store.get('workspaces/ws_1/transactions/tx_pend_1')?.status).toBe('APPROVED');

    // Archived workspace blocks review, edit, and UI controls
    const archivedWs = makeWorkspace({ archived: true });
    rerender(
      <GovernanceAdvancesView
        workspace={archivedWs}
        cycle={cyc}
        members={members}
        transactions={[creatorApproverTx]}
        fundPermissions={perms}
        actorMember={owner}
        lang="vi"
        onSettleAdvance={() => {}}
        onEditPendingTx={() => {}}
        onToast={() => {}}
      />,
    );
    expect(screen.getByRole('status').textContent).toContain('Quỹ này đã được lưu trữ');
    expect(screen.queryByRole('button', { name: /Sửa/ })).toBeNull();
    expect((screen.getByRole('button', { name: /Phê duyệt/ }) as HTMLButtonElement).disabled).toBe(true);
    await expect(
      reviewPendingTransaction({
        workspaceId: 'ws_1',
        workspace: archivedWs,
        tx: creatorApproverTx,
        decision: 'APPROVED',
        approver: fundApproverMember,
        fundPermissions: perms,
      }),
    ).rejects.toThrow(/lưu trữ/);
  });

  it('tracks ADVANCE -> partial SETTLE_ADVANCE -> REFUND even after employee becomes EXITED, and enforces reversal_locks', async () => {
    const ws = makeWorkspace({ mode: 'GROUP', approval_required: false });
    const cyc = makeCycle();
    const owner = makeMember('m_owner', 'OWNER');
    const empExited = makeMember('m_emp', 'MEMBER', { status: 'EXITED' });
    const members = [owner, empExited];

    store.set('workspaces/ws_1', ws as unknown as Record<string, unknown>);

    const advTx = await postLedgerTransaction({
      workspace: ws,
      cycle: cyc,
      actorMember: owner,
      txType: 'ADVANCE',
      title: 'Tạm ứng công tác',
      payerMemberId: SYSTEM_POOL_ID,
      fundId: 'f_1',
      paymentAccountId: 'a_1',
      originalAmount: 1_000_000,
      originalCurrency: 'VND',
      exchangeRate: 1,
      baseAmount: 1_000_000,
      splitMode: 'EXACT_AMOUNT',
      splits: [{ member_id: 'm_emp', weight: 1, amount: 1_000_000 }],
    });

    // Partial settlement: 400k
    await postLedgerTransaction({
      workspace: ws,
      cycle: cyc,
      actorMember: owner,
      txType: 'SETTLE_ADVANCE',
      title: 'Hoàn ứng hóa đơn khách sạn',
      payerMemberId: 'm_emp',
      fundId: 'f_1',
      paymentAccountId: 'a_1',
      originalAmount: 400_000,
      originalCurrency: 'VND',
      exchangeRate: 1,
      baseAmount: 400_000,
      splitMode: 'EQUAL',
      splits: [
        { member_id: 'm_owner', weight: 1, amount: 200_000 },
        { member_id: 'm_emp', weight: 1, amount: 200_000 },
      ],
      parentTransactionId: advTx.id,
    });

    const midTxs = getCollectionDocs('workspaces/ws_1/transactions').map(
      (d) => d.data as unknown as LedgerTransaction,
    );
    const midMetrics = computeCycleMetrics(cyc, members, midTxs);
    expect(midMetrics.unsettled_advance_txs).toHaveLength(1);
    expect(midMetrics.invariant_diff).toBe(0);

    // UI shows remaining 600.000 ₫ and keeps Settle button enabled even though employee is EXITED
    const onSettle = vi.fn();
    const { rerender } = render(
      <GovernanceAdvancesView
        workspace={ws}
        cycle={cyc}
        members={members}
        transactions={midTxs}
        actorMember={owner}
        lang="vi"
        onSettleAdvance={onSettle}
        onToast={() => {}}
      />,
    );
    expect(screen.getByText(/600\.000 ₫/)).toBeTruthy();
    const settleBtn = screen.getByRole('button', { name: /Hoàn ứng ngay/ }) as HTMLButtonElement;
    expect(settleBtn.disabled).toBe(false);
    fireEvent.click(settleBtn);
    expect(onSettle).toHaveBeenCalledWith(expect.objectContaining({ id: advTx.id }));

    // VIEWER and archived workspace disable Settle button
    rerender(
      <GovernanceAdvancesView
        workspace={ws}
        cycle={cyc}
        members={members}
        transactions={midTxs}
        actorMember={makeMember('m_v', 'VIEWER')}
        lang="vi"
        onSettleAdvance={onSettle}
        onToast={() => {}}
      />,
    );
    expect((screen.getByRole('button', { name: /Hoàn ứng ngay/ }) as HTMLButtonElement).disabled).toBe(true);

    // Attempting to refund more than remaining 600k is blocked by reversal_locks
    await expect(
      postLedgerTransaction({
        workspace: ws,
        cycle: cyc,
        actorMember: owner,
        txType: 'REFUND',
        title: 'Trả thừa tiền',
        payerMemberId: 'm_emp',
        fundId: 'f_1',
        paymentAccountId: 'a_1',
        originalAmount: 700_000,
        originalCurrency: 'VND',
        exchangeRate: 1,
        baseAmount: 700_000,
        splitMode: 'NONE',
        splits: [],
        parentTransactionId: advTx.id,
      }),
    ).rejects.toThrow(/vượt quá/);

    // Refund exact remaining 600k -> clears unsettled_advance_txs
    await postLedgerTransaction({
      workspace: ws,
      cycle: cyc,
      actorMember: owner,
      txType: 'REFUND',
      title: 'Hoàn tiền mặt còn dư',
      payerMemberId: 'm_emp',
      fundId: 'f_1',
      paymentAccountId: 'a_1',
      originalAmount: 600_000,
      originalCurrency: 'VND',
      exchangeRate: 1,
      baseAmount: 600_000,
      splitMode: 'NONE',
      splits: [],
      parentTransactionId: advTx.id,
    });

    const finalTxs = getCollectionDocs('workspaces/ws_1/transactions').map(
      (d) => d.data as unknown as LedgerTransaction,
    );
    const finalMetrics = computeCycleMetrics(cyc, members, finalTxs);
    expect(finalMetrics.unsettled_advance_txs).toHaveLength(0);
    expect(finalMetrics.invariant_diff).toBe(0);
  });
});
