// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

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
      for (const c of q.constraints || []) {
        if (c._type === 'limit') rows = rows.slice(0, Number(c.count));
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
      store.set(ref.path, { ...cur, ...cloneVal(patch) });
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
            store.set(ref.path, { ...cur, ...cloneVal(patch) });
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
    runTransaction: vi.fn(),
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

vi.mock('../src/core/vietqr.ts', async () => {
  const actual = await vi.importActual<typeof import('../src/core/vietqr.ts')>('../src/core/vietqr.ts');
  return {
    ...actual,
    renderQrDataUrl: vi.fn().mockResolvedValue('data:image/png;base64,iVBORw0KGgo='),
  };
});

vi.mock('../src/components/QrScannerModal.tsx', () => ({
  QrScannerModal: () => null,
}));

import { pickQrAccount } from '../src/core/qrAccount.ts';
import {
  addFund,
  deleteFund,
  deletePaymentAccount,
} from '../src/services/ledger/fundAndAccountService.ts';
import { FundsAccountsView } from '../src/views/FundsAccountsView.tsx';
import {
  Cycle,
  Fund,
  PaymentAccount,
  Workspace,
  WorkspaceMember,
} from '../src/types/ledger.ts';

function makeWorkspace(overrides: Partial<Workspace> = {}): Workspace {
  return {
    id: 'ws_1',
    name: 'Quỹ Nhóm',
    mode: 'ORGANIZATION',
    base_currency: 'VND',
    approval_required: true,
    default_settlement_mode: 'POOL_ONLY',
    default_rollover_mode: 'POOL_ONLY_ROLLOVER',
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
    rollover_mode: 'POOL_ONLY_ROLLOVER',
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

beforeEach(() => {
  store.clear();
});

afterEach(() => {
  cleanup();
  store.clear();
});

describe('fundAndAccountService guards & Ví VNPAY QR (Đợt 2)', () => {
  it('blocks archived workspace writes and protects funds/accounts referenced by rules, requests, or unmatched', async () => {
    const owner = makeMember('m_owner');
    const fund = makeFund();
    const acc = makeAccount();
    const archivedWs = makeWorkspace({ archived: true });

    await expect(
      addFund({
        workspaceId: 'ws_1',
        workspace: archivedWs,
        name: 'Quỹ mới',
        code: 'NEW',
        budgetCap: 0,
        subGroupId: '',
        actor: owner,
      }),
    ).rejects.toThrow(/lưu trữ/);

    // Fund referenced by contribution_requests cannot be deleted
    store.set('workspaces/ws_1/funds/f_1', fund as unknown as Record<string, unknown>);
    store.set('workspaces/ws_1/contribution_requests/req_1', {
      id: 'req_1',
      workspace_id: 'ws_1',
      fund_id: 'f_1',
    });
    await expect(deleteFund({ workspaceId: 'ws_1', fund, actor: owner })).rejects.toThrow(/Không thể xóa quỹ/);

    // Account referenced by unmatched_incoming cannot be deleted
    store.set('workspaces/ws_1/payment_accounts/a_1', acc as unknown as Record<string, unknown>);
    store.set('workspaces/ws_1/unmatched_incoming/unm_1', {
      id: 'unm_1',
      workspace_id: 'ws_1',
      payment_account_id: 'a_1',
    });
    await expect(deletePaymentAccount({ workspaceId: 'ws_1', account: acc, actor: owner })).rejects.toThrow(
      /Không thể xóa tài khoản/,
    );
  });

  it('pickQrAccount prefers BANK with QR info, falls back to Ví VNPAY EWALLET when BANK lacks QR info', () => {
    const cash = makeAccount('a_cash', { account_type: 'CASH', bank_bin: '', account_number: '' });
    const vnpay = makeAccount('a_vnpay', {
      account_type: 'EWALLET',
      bank_bin: '971015',
      bank_name: 'Ví VNPAY',
      account_number: '0912345678',
    });
    const bankNoQr = makeAccount('a_bank_empty', { account_type: 'BANK', bank_bin: '', account_number: '' });

    expect(pickQrAccount([cash, bankNoQr, vnpay])?.id).toBe('a_vnpay');
  });
});

describe('FundsAccountsView UI guards, state reset & EWALLET VietQR (Đợt 2)', () => {
  it('blocks pausing the sole active fund and hides all write controls when archived', () => {
    const ws = makeWorkspace();
    const cyc = makeCycle();
    const owner = makeMember('m_owner');
    const fund = makeFund();
    const toast = vi.fn();

    const { rerender } = render(
      <FundsAccountsView
        workspace={ws}
        cycle={cyc}
        cycles={[cyc]}
        funds={[fund]}
        fundPermissions={[]}
        accounts={[makeAccount()]}
        subGroups={[]}
        members={[owner]}
        transactions={[]}
        actorMember={owner}
        lang="vi"
        onToast={toast}
      />,
    );

    // Edit sole active fund and try switching status to Tạm ngưng -> blocked with toast
    fireEvent.click(screen.getByTitle('Sửa quỹ'));
    fireEvent.click(screen.getByRole('button', { name: /Đang hoạt động/ }));
    fireEvent.click(screen.getByRole('option', { name: /Tạm ngưng/ }));
    fireEvent.click(screen.getByRole('button', { name: /Lưu/ }));
    expect(toast).toHaveBeenCalledWith(expect.stringContaining('ít nhất 1 quỹ con đang hoạt động'));

    // Archived workspace hides all write controls and renders banner
    rerender(
      <FundsAccountsView
        workspace={makeWorkspace({ archived: true })}
        cycle={cyc}
        cycles={[cyc]}
        funds={[fund]}
        fundPermissions={[]}
        accounts={[makeAccount()]}
        subGroups={[]}
        members={[owner]}
        transactions={[]}
        actorMember={owner}
        lang="vi"
        onToast={toast}
      />,
    );
    expect(screen.getByRole('status').textContent).toContain('Quỹ này đã được lưu trữ');
    expect(screen.queryByRole('button', { name: /Thêm quỹ con/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Thêm tài khoản/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Gán quyền quỹ/ })).toBeNull();
  });

  it('resets permFundId/permMemberId on workspace switch and supports creating & previewing Ví VNPAY QR', async () => {
    const ws1 = makeWorkspace({ id: 'ws_1', name: 'Org 1' });
    const ws2 = makeWorkspace({ id: 'ws_2', name: 'Org 2' });
    const cyc1 = makeCycle({ id: 'cyc_1', workspace_id: 'ws_1' });
    const cyc2 = makeCycle({ id: 'cyc_2', workspace_id: 'ws_2' });
    const owner1 = makeMember('m_1', {
      workspace_id: 'ws_1',
      user_id: 'u_owner',
      display_name: 'An',
      base_role: 'OWNER',
    });
    const owner2 = makeMember('m_2', {
      workspace_id: 'ws_2',
      user_id: 'u_owner',
      display_name: 'Bình',
      base_role: 'OWNER',
    });
    const fund1 = makeFund('f_1', { workspace_id: 'ws_1', name: 'Quỹ Một' });
    const fund2 = makeFund('f_2', { workspace_id: 'ws_2', name: 'Quỹ Hai' });
    const vnpayAcc = makeAccount('a_vnpay', {
      workspace_id: 'ws_2',
      name: 'Ví quỹ nhóm',
      account_type: 'EWALLET',
      bank_bin: '971015',
      bank_name: 'Ví VNPAY',
      account_number: '0912345678',
      account_holder: 'NGUYEN VAN BINH',
    });

    const toast = vi.fn();
    const { rerender } = render(
      <FundsAccountsView
        workspace={ws1}
        cycle={cyc1}
        cycles={[cyc1]}
        funds={[fund1]}
        fundPermissions={[]}
        accounts={[makeAccount('a_1', { workspace_id: 'ws_1' })]}
        subGroups={[]}
        members={[owner1]}
        transactions={[]}
        actorMember={owner1}
        lang="vi"
        onToast={toast}
      />,
    );

    // Open Add Fund form on ws_1, then switch to ws_2
    fireEvent.click(screen.getByRole('button', { name: /Thêm quỹ con/ }));
    expect(screen.getByPlaceholderText(/Tên quỹ con/)).toBeTruthy();

    rerender(
      <FundsAccountsView
        workspace={ws2}
        cycle={cyc2}
        cycles={[cyc2]}
        funds={[fund2]}
        fundPermissions={[]}
        accounts={[vnpayAcc]}
        subGroups={[]}
        members={[owner2]}
        transactions={[]}
        actorMember={owner2}
        lang="vi"
        onToast={toast}
      />,
    );

    // Form closed on switch, and assigning permission targets ws_2's fund & member
    expect(screen.queryByPlaceholderText(/Tên quỹ con/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Gán quyền quỹ/ }));
    await waitFor(() => {
      expect(store.get('workspaces/ws_2/fund_permissions/f_2_m_2')).toMatchObject({
        fund_id: 'f_2',
        member_id: 'm_2',
        role: 'TREASURER',
      });
    });

    // Ví VNPAY VietQR preview renders for EWALLET account
    fireEvent.click(screen.getByTitle('VietQR'));
    await waitFor(() => {
      expect(screen.getByAltText(/VietQR/)).toBeTruthy();
    });

    // Creating a new EWALLET account defaults to Ví VNPAY (BIN 971015)
    fireEvent.click(screen.getByRole('button', { name: /Thêm tài khoản/ }));
    fireEvent.change(screen.getByPlaceholderText(/Tên tài khoản/), { target: { value: 'Ví VNPAY 2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Ngân hàng' }));
    fireEvent.click(screen.getByRole('option', { name: 'Ví điện tử' }));
    fireEvent.change(screen.getByPlaceholderText(/Số điện thoại ví/), { target: { value: '0988777666' } });
    fireEvent.click(screen.getByRole('button', { name: /Lưu tài khoản/ }));

    await waitFor(() => {
      const savedAccounts = getCollectionDocs('workspaces/ws_2/payment_accounts');
      expect(savedAccounts).toHaveLength(1);
      expect(savedAccounts[0].data).toMatchObject({
        name: 'Ví VNPAY 2',
        account_type: 'EWALLET',
        bank_bin: '971015',
        bank_name: 'Ví VNPAY',
        account_number: '0988777666',
      });
    });
  });
});
