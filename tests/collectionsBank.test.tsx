// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

type StoreMap = Map<string, Record<string, unknown>>;

const store: StoreMap = new Map();
let beforeTxReadHook: ((path: string, currentStore: StoreMap) => void) | null = null;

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
    if (k.includes('.')) {
      const [head, ...tail] = k.split('.');
      const cur =
        next[head] && typeof next[head] === 'object' ? { ...(next[head] as Record<string, unknown>) } : {};
      cur[tail.join('.')] = v;
      next[head] = cur;
    } else {
      next[k] = cloneVal(v);
    }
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
    setDoc: vi.fn(async (ref: { path: string }, data: Record<string, unknown>, opts?: { merge?: boolean }) => {
      if (opts?.merge && store.has(ref.path)) {
        store.set(ref.path, applyPatch(store.get(ref.path)!, data));
      } else {
        store.set(ref.path, cloneVal(data));
      }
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
        set: (ref: { path: string }, data: Record<string, unknown>, opts?: { merge?: boolean }) => {
          ops.push(() => {
            if (opts?.merge && store.has(ref.path)) {
              store.set(ref.path, applyPatch(store.get(ref.path)!, data));
            } else {
              store.set(ref.path, cloneVal(data));
            }
          });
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
        get: async (ref: { path: string; id: string }) => {
          beforeTxReadHook?.(ref.path, store);
          return makeSnap(ref.path, ref.id, store.get(ref.path));
        },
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

import {
  allocateUnmatchedIncoming,
  ingestBankWebhook,
  markContributionRequestStatus,
  resolveHistoricalContributionRequests,
} from '../src/services/ledger/recurringAndCollectionService.ts';
import {
  extractContributionRequestIdFromNotes,
  LedgerGuardError,
  postLedgerTransaction,
  reviewPendingTransaction,
} from '../src/services/ledger/transactionService.ts';
import { CollectionsBankView } from '../src/views/CollectionsBankView.tsx';
import {
  ContributionRequest,
  Cycle,
  Fund,
  LedgerTransaction,
  PaymentAccount,
  UnmatchedIncoming,
  Workspace,
  WorkspaceMember,
} from '../src/types/ledger.ts';

function makeWorkspace(overrides: Partial<Workspace> = {}): Workspace {
  return {
    id: 'ws_1',
    name: 'Tennis Club',
    mode: 'GROUP',
    base_currency: 'VND',
    approval_required: false,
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
    opening_pool_balance: 0,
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

function makeFund(id = 'f_1', overrides: Partial<Fund> = {}): Fund {
  return {
    id,
    workspace_id: 'ws_1',
    name: 'Quỹ chính',
    code: 'MAIN',
    budget_cap: 0,
    sub_group_id: '',
    is_active: true,
    created_at: '2026-12-01T00:00:00Z',
    ...overrides,
  };
}

function makeAccount(id = 'a_1', overrides: Partial<PaymentAccount> = {}): PaymentAccount {
  return {
    id,
    workspace_id: 'ws_1',
    name: 'VCB Pool',
    account_type: 'BANK',
    bank_bin: '970436',
    bank_name: 'Vietcombank',
    account_number: '1234567890',
    account_holder: 'NGUYEN VAN AN',
    opening_balance: 0,
    currency: 'VND',
    created_at: '2026-12-01T00:00:00Z',
    ...overrides,
  };
}

function makeReq(overrides: Partial<ContributionRequest> = {}): ContributionRequest {
  return {
    id: 'req_1',
    workspace_id: 'ws_1',
    cycle_id: 'cyc_1',
    member_id: 'm_2',
    fund_id: 'f_1',
    kind: 'FIXED_QUOTA',
    reference_code: 'T12 M02',
    title: 'Thu quỹ tháng 12',
    expected_amount: 500000,
    paid_amount: 0,
    prepaid_credit_applied: 0,
    opening_debt_added: 0,
    status: 'UNPAID',
    due_date: '2026-12-15',
    created_at: '2026-12-05T00:00:00Z',
    ...overrides,
  };
}

function makeUnmatched(overrides: Partial<UnmatchedIncoming> = {}): UnmatchedIncoming {
  return {
    id: 'unm_1',
    workspace_id: 'ws_1',
    external_tx_id: 'FT998877',
    provider: 'SEPAY',
    amount: 500000,
    transfer_content: 'CHUYEN KHOAN QUY',
    sender_name: 'NGUYEN VAN B',
    payment_account_id: 'a_1',
    status: 'UNMATCHED',
    allocated_at: '',
    created_at: '2026-12-10T00:00:00Z',
    ...overrides,
  };
}

beforeEach(() => {
  store.clear();
  beforeTxReadHook = null;
});

afterEach(() => {
  cleanup();
  store.clear();
  beforeTxReadHook = null;
});

describe('Collections & Bank reconciliation service hardening (Đợt 1)', () => {
  it('guards markContributionRequestStatus against concurrent PAID confirmation, VERIFYING overwrite, and archived workspace', async () => {
    const ws = makeWorkspace();
    const cyc = makeCycle();
    const owner = makeMember('m_owner');
    const req = makeReq();

    store.set('workspaces/ws_1', ws as unknown as Record<string, unknown>);
    store.set('workspaces/ws_1/contribution_requests/req_1', req as unknown as Record<string, unknown>);

    // Simulate another admin marking the request PAID right before our transaction reads it
    let simulatedRace = false;
    beforeTxReadHook = (path, currentStore) => {
      if (!simulatedRace && path === 'workspaces/ws_1/contribution_requests/req_1') {
        simulatedRace = true;
        currentStore.set(path, {
          ...currentStore.get(path),
          paid_amount: 500000,
          status: 'PAID',
        });
      }
    };

    await expect(
      markContributionRequestStatus({
        workspace: ws,
        cycle: cyc,
        req,
        newStatus: 'PAID',
        paymentAccountId: 'a_1',
        actor: owner,
      }),
    ).rejects.toThrow(LedgerGuardError);

    expect(getCollectionDocs('workspaces/ws_1/transactions')).toHaveLength(0);
    expect(store.get('workspaces/ws_1/contribution_requests/req_1')?.paid_amount).toBe(500000);

    // Member clicking "Đã CK" (VERIFYING) must not overwrite an already-PAID request
    beforeTxReadHook = null;
    await expect(
      markContributionRequestStatus({
        workspace: ws,
        cycle: cyc,
        req,
        newStatus: 'VERIFYING',
        paymentAccountId: 'a_1',
        actor: makeMember('m_2'),
      }),
    ).rejects.toThrow(LedgerGuardError);
    expect(store.get('workspaces/ws_1/contribution_requests/req_1')?.status).toBe('PAID');

    // Archived workspace blocks status updates and historical closures
    const archivedWs = makeWorkspace({ archived: true });
    await expect(
      markContributionRequestStatus({
        workspace: archivedWs,
        cycle: cyc,
        req: makeReq({ id: 'req_2', status: 'UNPAID', paid_amount: 0 }),
        newStatus: 'PAID',
        paymentAccountId: 'a_1',
        actor: owner,
      }),
    ).rejects.toThrow(/lưu trữ/);

    await expect(resolveHistoricalContributionRequests('ws_1', ['req_1'], archivedWs)).rejects.toThrow(/lưu trữ/);
  });

  it('reverse-syncs contribution_requests paid_amount and status on full, partial, and approved pending CONTRIBUTION refunds', async () => {
    const ws = makeWorkspace();
    const cyc = makeCycle();
    const owner = makeMember('m_owner');
    const req = makeReq();

    store.set('workspaces/ws_1', ws as unknown as Record<string, unknown>);
    store.set('workspaces/ws_1/contribution_requests/req_1', req as unknown as Record<string, unknown>);

    await markContributionRequestStatus({
      workspace: ws,
      cycle: cyc,
      req,
      newStatus: 'PAID',
      paymentAccountId: 'a_1',
      actor: owner,
    });

    const contribTx = getCollectionDocs('workspaces/ws_1/transactions')[0].data as unknown as LedgerTransaction;
    expect(extractContributionRequestIdFromNotes(contribTx.notes)).toBe('req_1');
    expect(store.get('workspaces/ws_1/contribution_requests/req_1')).toMatchObject({
      paid_amount: 500000,
      status: 'PAID',
    });

    // Partial refund (200k) -> PARTIAL (300k)
    await postLedgerTransaction({
      workspace: ws,
      cycle: cyc,
      actorMember: owner,
      txType: 'REFUND',
      title: 'Hoàn một phần thu quỹ',
      notes: 'Nhập nhầm',
      payerMemberId: 'm_2',
      fundId: 'f_1',
      paymentAccountId: 'a_1',
      originalAmount: 200000,
      originalCurrency: 'VND',
      exchangeRate: 1,
      baseAmount: 200000,
      splitMode: 'NONE',
      splits: [],
      parentTransactionId: contribTx.id,
    });

    expect(store.get('workspaces/ws_1/contribution_requests/req_1')).toMatchObject({
      paid_amount: 300000,
      status: 'PARTIAL',
    });

    // Remaining refund (300k) in ORGANIZATION approval_required mode -> stays PENDING until approved by another approver
    const orgWs = makeWorkspace({
      mode: 'ORGANIZATION',
      approval_required: true,
      member_roles: { u_owner: 'OWNER', u_m2: 'ADMIN' },
    });
    const admin2 = makeMember('m_2', { base_role: 'ADMIN' });
    store.set('workspaces/ws_1', orgWs as unknown as Record<string, unknown>);

    const pendingRefund = await postLedgerTransaction({
      workspace: orgWs,
      cycle: cyc,
      actorMember: owner,
      txType: 'REFUND',
      title: 'Hoàn phần còn lại',
      notes: 'Chờ duyệt',
      payerMemberId: 'm_2',
      fundId: 'f_1',
      paymentAccountId: 'a_1',
      originalAmount: 300000,
      originalCurrency: 'VND',
      exchangeRate: 1,
      baseAmount: 300000,
      splitMode: 'NONE',
      splits: [],
      parentTransactionId: contribTx.id,
    });
    expect(pendingRefund.status).toBe('PENDING');
    expect(store.get('workspaces/ws_1/contribution_requests/req_1')).toMatchObject({
      paid_amount: 300000,
      status: 'PARTIAL',
    });

    await reviewPendingTransaction({
      workspaceId: 'ws_1',
      workspace: orgWs,
      tx: pendingRefund,
      decision: 'APPROVED',
      approver: admin2,
    });
    expect(store.get('workspaces/ws_1/contribution_requests/req_1')).toMatchObject({
      paid_amount: 0,
      status: 'UNPAID',
    });
  });

  it('commits allocateUnmatchedIncoming atomically with concurrency guard and handles multi-round webhook matching', async () => {
    const ws = makeWorkspace();
    const cyc = makeCycle();
    const owner = makeMember('m_owner');
    const reqRound1 = makeReq({ id: 'req_1', reference_code: 'T12 M02', expected_amount: 300000 });
    const reqRound2 = makeReq({
      id: 'req_2',
      reference_code: 'T12 D2 M02',
      title: 'Thu bổ sung đợt 2',
      expected_amount: 200000,
    });
    const unmatched = makeUnmatched({ amount: 500000 });

    store.set('workspaces/ws_1', ws as unknown as Record<string, unknown>);
    store.set('workspaces/ws_1/contribution_requests/req_1', reqRound1 as unknown as Record<string, unknown>);
    store.set('workspaces/ws_1/contribution_requests/req_2', reqRound2 as unknown as Record<string, unknown>);
    store.set('workspaces/ws_1/unmatched_incoming/unm_1', unmatched as unknown as Record<string, unknown>);

    await allocateUnmatchedIncoming({
      workspace: ws,
      cycle: cyc,
      item: unmatched,
      fundId: 'f_1',
      allocations: [
        { member_id: 'm_2', amount: 300000, request_id: 'req_1' },
        { member_id: 'm_2', amount: 200000, request_id: 'req_2' },
      ],
      contributionRequests: [reqRound1, reqRound2],
      actor: owner,
    });

    expect(store.get('workspaces/ws_1/unmatched_incoming/unm_1')?.status).toBe('ALLOCATED');
    expect(store.get('workspaces/ws_1/contribution_requests/req_1')).toMatchObject({
      paid_amount: 300000,
      status: 'PAID',
    });
    expect(store.get('workspaces/ws_1/contribution_requests/req_2')).toMatchObject({
      paid_amount: 200000,
      status: 'PAID',
    });
    const allocTxs = getCollectionDocs('workspaces/ws_1/transactions');
    expect(allocTxs).toHaveLength(2);
    expect(extractContributionRequestIdFromNotes(String(allocTxs[0].data.notes || ''))).toBe('req_1');

    // Second allocation attempt on already-ALLOCATED item is rejected
    await expect(
      allocateUnmatchedIncoming({
        workspace: ws,
        cycle: cyc,
        item: unmatched,
        fundId: 'f_1',
        allocations: [{ member_id: 'm_2', amount: 500000 }],
        contributionRequests: [],
        actor: owner,
      }),
    ).rejects.toThrow(LedgerGuardError);

    // Archived workspace blocks both ingestBankWebhook and allocateUnmatchedIncoming
    const archivedWs = makeWorkspace({ archived: true });
    await expect(
      ingestBankWebhook({
        workspace: archivedWs,
        cycle: cyc,
        provider: 'SEPAY',
        externalTxId: 'FT_ARCH',
        amount: 200000,
        transferContent: 'T12 D2 M02',
        senderName: 'Binh',
        paymentAccountId: 'a_1',
        contributionRequests: [reqRound2],
        existingUnmatched: [],
        actor: owner,
      }),
    ).rejects.toThrow(/lưu trữ/);
    await expect(
      allocateUnmatchedIncoming({
        workspace: archivedWs,
        cycle: cyc,
        item: unmatched,
        fundId: 'f_1',
        allocations: [{ member_id: 'm_2', amount: 500000 }],
        contributionRequests: [],
        actor: owner,
      }),
    ).rejects.toThrow(/lưu trữ/);

    // Multi-round webhook matching distinguishes T12 D2 M02 from T12 M02 and handles partial + completion
    const req3 = makeReq({ id: 'req_3', reference_code: 'T12 M03', expected_amount: 400000 });
    const req4 = makeReq({ id: 'req_4', reference_code: 'T12 D2 M03', expected_amount: 400000 });
    store.set('workspaces/ws_1/contribution_requests/req_3', req3 as unknown as Record<string, unknown>);
    store.set('workspaces/ws_1/contribution_requests/req_4', req4 as unknown as Record<string, unknown>);

    const partialRes = await ingestBankWebhook({
      workspace: ws,
      cycle: cyc,
      provider: 'SEPAY',
      externalTxId: 'FT_P1',
      amount: 150000,
      transferContent: 'DONG QUY T12 D2 M03',
      senderName: 'Chi',
      paymentAccountId: 'a_1',
      contributionRequests: [req3, req4],
      existingUnmatched: [],
      actor: owner,
    });
    expect(partialRes.matched).toBe(true);
    expect(partialRes.updatedRequest?.id).toBe('req_4');
    expect(partialRes.updatedRequest?.status).toBe('PARTIAL');
    expect(store.get('workspaces/ws_1/contribution_requests/req_3')?.paid_amount).toBe(0);

    // Duplicate externalTxId is ignored via processed_bank_txs
    const dupRes = await ingestBankWebhook({
      workspace: ws,
      cycle: cyc,
      provider: 'SEPAY',
      externalTxId: 'FT_P1',
      amount: 150000,
      transferContent: 'DONG QUY T12 D2 M03',
      senderName: 'Chi',
      paymentAccountId: 'a_1',
      contributionRequests: [partialRes.updatedRequest!],
      existingUnmatched: [],
      actor: owner,
    });
    expect(dupRes.duplicate).toBe(true);
  });
});

describe('CollectionsBankView archived guard & workspace state reset', () => {
  it('locks all write actions and renders read-only banner when workspace.archived is true', () => {
    const archivedWs = makeWorkspace({ archived: true });
    const cyc = makeCycle();
    const closedCyc = makeCycle({ id: 'cyc_closed', name: 'Tháng 11', status: 'CLOSED' });
    const owner = makeMember('m_owner');
    const reqOpen = makeReq({ id: 'req_open', status: 'UNPAID' });
    const reqLegacy = makeReq({ id: 'req_legacy', cycle_id: 'cyc_closed', status: 'UNPAID' });
    const unmatched = makeUnmatched();

    render(
      <CollectionsBankView
        workspace={archivedWs}
        cycle={cyc}
        cycles={[closedCyc, cyc]}
        members={[owner, makeMember('m_2')]}
        funds={[makeFund()]}
        accounts={[makeAccount()]}
        transactions={[]}
        contributionRequests={[reqOpen, reqLegacy]}
        unmatchedIncoming={[unmatched]}
        actorMember={owner}
        lang="vi"
        advancedMode={true}
        onToast={() => {}}
      />,
    );

    expect(screen.getByRole('status').textContent).toContain('Quỹ này đã được lưu trữ');
    expect(screen.queryByRole('button', { name: /Tạo đợt thu/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Thu đủ/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Đóng tất cả kỳ cũ/ })).toBeNull();

    // Switch to Bank Reconcile tab: Phân bổ & Upload CSV are hidden when archived
    fireEvent.click(screen.getByRole('button', { name: /Đối soát ngân hàng/ }));
    expect(screen.queryByRole('button', { name: /Phân bổ/ })).toBeNull();
    expect(screen.queryByText(/Chọn file/)).toBeNull();

    // Switch to Test Webhook tab: submit button is disabled when archived
    fireEvent.click(screen.getByRole('button', { name: /Test Webhook/ }));
    const submitBtn = screen.getByRole('button', { name: /Gửi thử giao dịch/ }) as HTMLButtonElement;
    expect(submitBtn.disabled).toBe(true);
  });

  it('resets callFundId, allocFundId, and whAccountId when switching workspaces', async () => {
    const ws1 = makeWorkspace({ id: 'ws_1', name: 'Quỹ A' });
    const ws2 = makeWorkspace({ id: 'ws_2', name: 'Quỹ B' });
    const cyc1 = makeCycle({ id: 'cyc_1', workspace_id: 'ws_1' });
    const cyc2 = makeCycle({ id: 'cyc_2', workspace_id: 'ws_2' });
    const owner1 = makeMember('m_owner', { workspace_id: 'ws_1' });
    const owner2 = makeMember('m_owner', { workspace_id: 'ws_2' });
    const fund1 = makeFund('f_ws1', { workspace_id: 'ws_1', name: 'Quỹ A1' });
    const fund2 = makeFund('f_ws2', { workspace_id: 'ws_2', name: 'Quỹ B1' });
    const acc1 = makeAccount('a_ws1', { workspace_id: 'ws_1', name: 'Bank A' });
    const acc2 = makeAccount('a_ws2', { workspace_id: 'ws_2', name: 'Bank B' });
    const unmatched2 = makeUnmatched({ id: 'unm_2', workspace_id: 'ws_2', payment_account_id: 'a_ws2' });

    const { rerender } = render(
      <CollectionsBankView
        workspace={ws1}
        cycle={cyc1}
        cycles={[cyc1]}
        members={[owner1]}
        funds={[fund1]}
        accounts={[acc1]}
        transactions={[]}
        contributionRequests={[]}
        unmatchedIncoming={[]}
        actorMember={owner1}
        lang="vi"
        advancedMode={true}
        onToast={() => {}}
      />,
    );

    // Open New Call form on ws_1 so callFundId is bound to f_ws1
    fireEvent.click(screen.getByRole('button', { name: /Tạo đợt thu/ }));
    expect(screen.getByText('Quỹ A1')).toBeTruthy();

    // Switch to ws_2 with completely different fund/account IDs
    rerender(
      <CollectionsBankView
        workspace={ws2}
        cycle={cyc2}
        cycles={[cyc2]}
        members={[owner2]}
        funds={[fund2]}
        accounts={[acc2]}
        transactions={[]}
        contributionRequests={[]}
        unmatchedIncoming={[unmatched2]}
        actorMember={owner2}
        lang="vi"
        advancedMode={true}
        onToast={() => {}}
      />,
    );

    // Issue form closes on workspace switch, and reopening shows ws_2's fund
    expect(screen.queryByPlaceholderText(/VD: Thu quỹ tháng 12/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Tạo đợt thu/ }));
    await waitFor(() => {
      expect(screen.getByText('Quỹ B1')).toBeTruthy();
    });

    // Allocator modal and Webhook simulator also show ws_2's fund and account
    fireEvent.click(screen.getByRole('button', { name: /Đối soát ngân hàng/ }));
    fireEvent.click(screen.getByRole('button', { name: /Phân bổ/ }));
    await waitFor(() => {
      expect(screen.getByText('Quỹ B1')).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Hủy' }));

    fireEvent.click(screen.getByRole('button', { name: /Test Webhook/ }));
    await waitFor(() => {
      expect(screen.getByText('Bank B')).toBeTruthy();
    });
  });
});
