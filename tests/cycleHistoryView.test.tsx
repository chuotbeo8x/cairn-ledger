// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

vi.mock('firebase/firestore', () => ({
  doc: (_db: unknown, ...segments: string[]) => ({ _type: 'doc', path: segments.join('/') }),
  collection: (_db: unknown, ...segments: string[]) => ({ _type: 'collection', path: segments.join('/') }),
  where: () => ({}),
  orderBy: () => ({}),
  limit: () => ({}),
  query: () => ({}),
  getDoc: vi.fn(),
  getDocs: vi.fn(async () => ({ empty: true, size: 0, docs: [] })),
  setDoc: vi.fn(),
  updateDoc: vi.fn(),
  deleteDoc: vi.fn(),
  writeBatch: vi.fn(),
  runTransaction: vi.fn(),
  onSnapshot: vi.fn(() => () => {}),
}));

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
  createNewCycle,
  executeInterCycleRollover,
  transitionCycleState,
} from '../src/services/ledger/cycleAndSettlementService.ts';
import { CycleHistoryView } from '../src/views/CycleHistoryView.tsx';
import { Cycle, Workspace, WorkspaceMember } from '../src/types/ledger.ts';

function makeWorkspace(overrides: Partial<Workspace> = {}): Workspace {
  return {
    id: 'ws_1',
    name: 'Quỹ Nhóm',
    mode: 'GROUP',
    base_currency: 'VND',
    approval_required: false,
    default_settlement_mode: 'POOL_ONLY',
    default_rollover_mode: 'FULL_ROLLOVER',
    owner_uid: 'u_owner',
    member_uids: ['u_owner', 'u_admin2'],
    member_roles: { u_owner: 'OWNER', u_admin2: 'ADMIN' },
    next_server_seq: 1,
    last_claimed_member_id: '',
    archived: false,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

function makeCycle(id: string, overrides: Partial<Cycle> = {}): Cycle {
  return {
    id,
    workspace_id: 'ws_1',
    name: `Kỳ ${id}`,
    code: id.toUpperCase(),
    status: 'OPEN',
    settlement_mode: 'POOL_ONLY',
    rollover_mode: 'FULL_ROLLOVER',
    public_token: `pub_${id}_1234567890`,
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
    user_id: 'u_admin2',
    display_name: 'Admin 2',
    member_kind: 'REAL',
    base_role: 'MEMBER', // authoritative role comes from workspace.member_roles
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

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
});

describe('CycleHistoryView & cycleAndSettlementService guards (Đợt 4)', () => {
  it('blocks cycle creation, transition, and rollover when workspace is archived', async () => {
    const archivedWs = makeWorkspace({ archived: true });
    const cyc = makeCycle('cyc_1');
    const actor = makeMember('m_admin2');

    await expect(
      createNewCycle({
        workspace: archivedWs,
        name: 'Kỳ mới',
        code: 'T01',
        settlementMode: 'POOL_ONLY',
        rolloverMode: 'FULL_ROLLOVER',
        openingPoolBalance: 0,
        actor,
      }),
    ).rejects.toThrow(/lưu trữ/);

    await expect(
      transitionCycleState({
        workspace: archivedWs,
        cycle: cyc,
        targetStatus: 'SETTLING',
        actor,
      }),
    ).rejects.toThrow(/lưu trữ/);

    await expect(
      executeInterCycleRollover({
        workspace: archivedWs,
        sourceCycle: cyc,
        nextCycleName: 'Kỳ sau',
        nextCycleCode: 'T01',
        rolloverMode: 'FULL_ROLLOVER',
        exitingMemberIds: [],
        members: [actor],
        transactions: [],
        settlementItems: [],
        defaultFundId: 'f_1',
        defaultAccountId: 'a_1',
        actor,
      }),
    ).rejects.toThrow(/lưu trữ/);
  });

  it('uses effective workspace role, resets search/filters on workspace switch, and hides write CTAs when archived', () => {
    const ws1 = makeWorkspace({ id: 'ws_1' });
    const ws2 = makeWorkspace({ id: 'ws_2', archived: true });
    const openCyc = makeCycle('cyc_open', { name: 'Tháng 12/2026', code: 'T12', status: 'OPEN' });
    const closedCyc = makeCycle('cyc_closed', {
      name: 'Tháng 11/2026',
      code: 'T11',
      status: 'CLOSED',
      closed_summary: {
        total_contributions: 1_000_000,
        total_expenses: 400_000,
        pool_balance: 600_000,
        approved_tx_count: 2,
        pending_tx_count: 0,
        computed_at: '2026-11-30T00:00:00Z',
      },
    });
    const adminViaRoleMap = makeMember('m_admin2');
    const onSelectCycle = vi.fn();

    const { rerender } = render(
      <CycleHistoryView
        workspace={ws1}
        cycles={[openCyc, closedCyc]}
        activeCycle={openCyc}
        members={[adminViaRoleMap]}
        transactions={[]}
        actorMember={adminViaRoleMap}
        lang="vi"
        onSelectCycle={onSelectCycle}
        onToast={() => {}}
      />,
    );

    // Authoritative ADMIN via workspace.member_roles sees Close & Rollover CTA
    expect(screen.getByRole('button', { name: /Chốt kỳ & Mở kỳ mới/ })).toBeTruthy();

    // Filter by search query: summary strip still shows activeCycle (1 match), filtered table+card list drops T12 and shows T11
    const searchInput = screen.getByPlaceholderText(/Tìm theo tên kỳ/) as HTMLInputElement;
    fireEvent.change(searchInput, { target: { value: 'Tháng 11' } });
    expect(searchInput.value).toBe('Tháng 11');
    expect(screen.getAllByText('Tháng 11/2026').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Tháng 12/2026')).toHaveLength(1);

    // Switching workspace resets search filter and hides write CTA when archived
    const ws2Cyc = makeCycle('cyc_ws2', { workspace_id: 'ws_2', name: 'Kỳ Quỹ 2', status: 'CLOSED' });
    rerender(
      <CycleHistoryView
        workspace={ws2}
        cycles={[ws2Cyc]}
        activeCycle={ws2Cyc}
        members={[adminViaRoleMap]}
        transactions={[]}
        actorMember={adminViaRoleMap}
        lang="vi"
        onSelectCycle={onSelectCycle}
        onToast={() => {}}
      />,
    );

    expect((screen.getByPlaceholderText(/Tìm theo tên kỳ/) as HTMLInputElement).value).toBe('');
    expect(screen.getByRole('status').textContent).toContain('Quỹ này đã được lưu trữ');
    expect(screen.queryByRole('button', { name: /Chốt kỳ & Mở kỳ mới/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Tạo kỳ mới/ })).toBeNull();
  });
});
