// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import fs from 'node:fs';
import path from 'node:path';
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
    if (v && typeof v === 'object' && '__arrayRemove' in (v as Record<string, unknown>)) {
      const removals = new Set((v as { __arrayRemove: unknown[] }).__arrayRemove);
      const prev = Array.isArray(next[k]) ? (next[k] as unknown[]) : [];
      next[k] = prev.filter((item) => !removals.has(item));
      continue;
    }
    if (v && typeof v === 'object' && '__deleteField' in (v as Record<string, unknown>)) {
      if (k.includes('.')) {
        const parts = k.split('.');
        let cursor: Record<string, unknown> | undefined = next;
        for (let i = 0; i < parts.length - 1; i++) {
          const child = cursor[parts[i]];
          if (!child || typeof child !== 'object') {
            cursor = undefined;
            break;
          }
          cursor = child as Record<string, unknown>;
        }
        if (cursor) delete cursor[parts[parts.length - 1]];
      } else {
        delete next[k];
      }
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
  arrayRemove: (...items: unknown[]) => ({ __arrayRemove: items }),
  deleteField: () => ({ __deleteField: true }),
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
  runTransaction: async (_db: unknown, fn: (tx: unknown) => Promise<unknown>) => fn({}),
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
  getMemberSubGroupIds,
  MAX_MEMBER_SUB_GROUPS,
  normalizeSubGroupIds,
} from '../src/core/ledgerMath.ts';
import {
  addSubGroup,
  addWorkspaceMember,
  assignSubGroupMembers,
  deleteSubGroup,
  updateWorkspaceMember,
} from '../src/services/ledger/memberAndSubGroupService.ts';
import { doesTransactionRequireApproval } from '../src/services/ledger/transactionService.ts';
import { MemberSplitGrid } from '../src/components/composer/MemberSplitGrid.tsx';
import {
  SubGroup,
  SYSTEM_POOL_ID,
  Workspace,
  WorkspaceMember,
} from '../src/types/ledger.ts';
import { MembersSubGroupsView } from '../src/views/MembersSubGroupsView.tsx';

const NOW = '2026-12-01T00:00:00.000Z';

function makeWorkspace(overrides: Partial<Workspace> = {}): Workspace {
  return {
    id: 'ws_1',
    name: 'CLB Thể Thao',
    mode: 'GROUP',
    base_currency: 'VND',
    approval_required: false,
    default_settlement_mode: 'POOL_ONLY',
    default_rollover_mode: 'FULL_ROLLOVER',
    owner_uid: 'uid_owner',
    member_uids: ['uid_owner'],
    member_roles: { uid_owner: 'OWNER' },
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
    user_id: id === 'm_owner' ? 'uid_owner' : '',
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
    created_at: NOW,
    ...overrides,
  };
}

function makeSubGroup(id: string, name: string): SubGroup {
  return {
    id,
    workspace_id: 'ws_1',
    name,
    kind: 'GROUP',
    leader_member_id: '',
    budget_cap: 0,
    created_at: NOW,
  };
}

beforeEach(() => {
  store.clear();
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('ledgerMath sub-group helpers', () => {
  it('handles legacy fallback, sub_group_ids precedence, deduplication, and cap', () => {
    expect(getMemberSubGroupIds(null)).toEqual([]);
    expect(getMemberSubGroupIds({ sub_group_id: 'sg1' })).toEqual(['sg1']);
    expect(
      getMemberSubGroupIds({ sub_group_id: 'sg1', sub_group_ids: ['sg2', 'sg1', 'sg2'] }),
    ).toEqual(['sg2', 'sg1']);
    expect(getMemberSubGroupIds({ sub_group_id: 'sg1', sub_group_ids: [] })).toEqual([]);

    const oversized = Array.from({ length: 30 }, (_, i) => ` sg_${i} `);
    const normalized = normalizeSubGroupIds(oversized);
    expect(normalized).toHaveLength(MAX_MEMBER_SUB_GROUPS);
    expect(normalized[0]).toBe('sg_0');
  });
});

describe('memberAndSubGroupService multi-group operations', () => {
  it('preserves existing tags across addSubGroup, assignSubGroupMembers, deleteSubGroup, and updateWorkspaceMember', async () => {
    const owner = makeMember('m_owner', 'Chủ nhóm');
    putDoc(`workspaces/ws_1/members/m_owner`, owner);

    const added = await addWorkspaceMember({
      workspaceId: 'ws_1',
      displayName: 'An',
      memberKind: 'VIRTUAL_INDIVIDUAL',
      baseRole: 'MEMBER',
      defaultWeight: 1,
      sponsoredByMemberId: '',
      subGroupIds: ['sg_a', 'sg_b'],
      actor: owner,
    });
    expect(added.sub_group_id).toBe('sg_a');
    expect(added.sub_group_ids).toEqual(['sg_a', 'sg_b']);

    // Adding An into a new Group C preserves sg_a and sg_b
    const sgC = await addSubGroup({
      workspaceId: 'ws_1',
      name: 'Nhóm C',
      kind: 'GROUP',
      leaderMemberId: '',
      budgetCap: 0,
      memberIds: [added.id],
      allMembers: [owner, added],
      actor: owner,
    });

    const afterAddSg = store.get(`workspaces/ws_1/members/${added.id}`) as unknown as WorkspaceMember;
    expect(afterAddSg.sub_group_ids).toEqual(['sg_a', 'sg_b', sgC.id]);
    expect(afterAddSg.sub_group_id).toBe('sg_a');

    // Assigning sg_d keeps sg_a, sg_b, sgC.id
    const sgD = makeSubGroup('sg_d', 'Nhóm D');
    await assignSubGroupMembers({
      workspaceId: 'ws_1',
      subGroup: sgD,
      memberIds: [added.id],
      allMembers: [owner, afterAddSg],
      actor: owner,
    });
    const afterAssignD = store.get(`workspaces/ws_1/members/${added.id}`) as unknown as WorkspaceMember;
    expect(afterAssignD.sub_group_ids).toEqual(['sg_a', 'sg_b', sgC.id, 'sg_d']);

    // Unassigning sg_a only removes sg_a and updates sub_group_id to sg_b
    await assignSubGroupMembers({
      workspaceId: 'ws_1',
      subGroup: makeSubGroup('sg_a', 'Nhóm A'),
      memberIds: [],
      allMembers: [owner, afterAssignD],
      actor: owner,
    });
    const afterUnassignA = store.get(`workspaces/ws_1/members/${added.id}`) as unknown as WorkspaceMember;
    expect(afterUnassignA.sub_group_ids).toEqual(['sg_b', sgC.id, 'sg_d']);
    expect(afterUnassignA.sub_group_id).toBe('sg_b');

    // Deleting Group B removes only sg_b, leaving [sgC.id, sg_d]
    await deleteSubGroup({
      workspaceId: 'ws_1',
      subGroup: makeSubGroup('sg_b', 'Nhóm B'),
      actor: owner,
    });
    const afterDeleteB = store.get(`workspaces/ws_1/members/${added.id}`) as unknown as WorkspaceMember;
    expect(afterDeleteB.sub_group_ids).toEqual([sgC.id, 'sg_d']);
    expect(afterDeleteB.sub_group_id).toBe(sgC.id);

    // updateWorkspaceMember directly replaces tag array
    await updateWorkspaceMember({
      workspaceId: 'ws_1',
      member: afterDeleteB,
      displayName: 'An Updated',
      baseRole: 'MEMBER',
      defaultWeight: 1,
      sponsoredByMemberId: '',
      subGroupIds: ['sg_final'],
      actor: owner,
    });
    const afterUpdate = store.get(`workspaces/ws_1/members/${added.id}`) as unknown as WorkspaceMember;
    expect(afterUpdate.sub_group_id).toBe('sg_final');
    expect(afterUpdate.sub_group_ids).toEqual(['sg_final']);
  });
});

describe('MembersSubGroupsView & MemberSplitGrid multi-group UI', () => {
  it('filters members by tag pills, shows overlapping counts on sub-group cards, and saves multi-select tags inline', async () => {
    const ws = makeWorkspace();
    const owner = makeMember('m_owner', 'An', {
      sub_group_id: 'sg_a',
      sub_group_ids: ['sg_a', 'sg_b'],
    });
    const binh = makeMember('m_binh', 'Bình', {
      sub_group_id: 'sg_b',
    });
    const cuong = makeMember('m_cuong', 'Cường');
    const sgA = makeSubGroup('sg_a', 'Team Sáng');
    const sgB = makeSubGroup('sg_b', 'Team Tối');

    putDoc(`workspaces/${ws.id}/members/m_owner`, owner);
    putDoc(`workspaces/${ws.id}/members/m_binh`, binh);
    putDoc(`workspaces/${ws.id}/members/m_cuong`, cuong);

    render(
      <MembersSubGroupsView
        workspace={ws}
        cycle={undefined}
        members={[owner, binh, cuong]}
        subGroups={[sgA, sgB]}
        transactions={[]}
        contributionRequests={[]}
        settlementItems={[]}
        actorMember={owner}
        lang="vi"
        onOpenPublicRoute={vi.fn()}
        onToast={vi.fn()}
      />,
    );

    const filterButton = screen.getByRole('button', { name: 'Lọc theo nhóm' });
    const memberSection = filterButton.closest('section')!;

    // Open group filter dropdown and inspect counts
    fireEvent.click(filterButton);
    const filterListbox = screen.getByRole('listbox');
    expect(within(filterListbox).getByRole('option', { name: /Team Sáng.*\(1\)/i })).toBeTruthy();
    expect(within(filterListbox).getByRole('option', { name: /Team Tối.*\(2\)/i })).toBeTruthy();
    expect(within(filterListbox).getByRole('option', { name: /Chưa gắn nhóm.*\(1\)/i })).toBeTruthy();

    // Filter by Team Sáng -> only An
    fireEvent.click(within(filterListbox).getByRole('option', { name: /Team Sáng/i }));
    expect(within(memberSection).getByText('An')).toBeTruthy();
    expect(within(memberSection).queryByText('Bình')).toBeNull();
    expect(within(memberSection).queryByText('Cường')).toBeNull();

    // Filter by Team Tối -> An and Bình
    fireEvent.click(filterButton);
    fireEvent.click(within(screen.getByRole('listbox')).getByRole('option', { name: /Team Tối/i }));
    expect(within(memberSection).getByText('An')).toBeTruthy();
    expect(within(memberSection).getByText('Bình')).toBeTruthy();
    expect(within(memberSection).queryByText('Cường')).toBeNull();

    // Reset filter to Tất cả nhóm
    fireEvent.click(filterButton);
    fireEvent.click(within(screen.getByRole('listbox')).getByRole('option', { name: 'Tất cả nhóm' }));
    expect(within(memberSection).getByText('Cường')).toBeTruthy();

    // Sub-Groups section counts overlapping member An in both Team Sáng (1) and Team Tối (2)
    expect(screen.getByText('1 người')).toBeTruthy();
    expect(screen.getByText('2 người')).toBeTruthy();

    // Open inline edit for Cường and assign both Team Sáng + Team Tối via SubGroupMultiSelect
    fireEvent.click(within(memberSection).getByRole('button', { name: 'Thao tác khác cho Cường' }));
    fireEvent.click(await screen.findByText('Sửa thông tin thành viên'));

    const chipLabel = within(memberSection).getByText('Nhóm tham gia');
    const chipContainer = chipLabel.parentElement!;
    fireEvent.click(within(chipContainer).getByRole('button', { name: 'Chưa gắn nhóm' }));
    const multiListbox = screen.getByRole('listbox');
    fireEvent.click(within(multiListbox).getByRole('option', { name: 'Team Sáng' }));
    fireEvent.click(within(multiListbox).getByRole('option', { name: 'Team Tối' }));

    fireEvent.click(within(memberSection).getByRole('button', { name: 'Lưu' }));

    await waitFor(() => {
      const updated = store.get(`workspaces/${ws.id}/members/m_cuong`) as unknown as WorkspaceMember;
      expect(updated.sub_group_id).toBe('sg_a');
      expect(updated.sub_group_ids).toEqual(['sg_a', 'sg_b']);
    });
  });

  it('shows compact +N multi-group badge with full tooltip in MemberSplitGrid', () => {
    const owner = makeMember('m_owner', 'An', {
      sub_group_id: 'sg_a',
      sub_group_ids: ['sg_a', 'sg_b'],
    });
    const subGroupNameById = new Map([
      ['sg_a', 'Team Sáng'],
      ['sg_b', 'Team Tối'],
    ]);

    render(
      <MemberSplitGrid
        txType="EXPENSE"
        lang="vi"
        baseCurrency="VND"
        activeMembers={[owner]}
        splitMode="EQUAL"
        onChangeSplitMode={vi.fn()}
        selectedBeneficiaries={['m_owner']}
        onChangeSelectedBeneficiaries={vi.fn()}
        onToggleBeneficiary={vi.fn()}
        onQuickSelectGroup={vi.fn()}
        subGroupBuckets={[
          { id: 'sg_a', name: 'Team Sáng', memberIds: ['m_owner'] },
          { id: 'sg_b', name: 'Team Tối', memberIds: ['m_owner'] },
        ]}
        subGroupNameById={subGroupNameById}
        weightMap={{ m_owner: '1' }}
        onChangeWeightMap={vi.fn()}
        exactMap={{}}
        onChangeExactMap={vi.fn()}
        pctMap={{}}
        onChangePctMap={vi.fn()}
        splitPreview={{
          splits: [{ member_id: 'm_owner', weight: 1, amount: 100_000 }],
          remainderAssignedTo: null,
          remainderAmount: 0,
          error: null,
        }}
        memberName={(id) => (id === SYSTEM_POOL_ID ? 'Quỹ chung' : id)}
      />,
    );

    const badge = screen.getByText('Team Sáng +1');
    expect(badge.getAttribute('title')).toBe('Team Sáng, Team Tối');
  });

  it('keeps every firestore.rules function within Firebase 10-let limit and includes sub_group_ids', () => {
    const rulesText = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
    const lines = rulesText.split('\n');
    const fnBodies = new Map<string, { lets: number; body: string }>();

    let curName: string | null = null;
    let curLets = 0;
    let curDepth = 0;
    let curLines: string[] = [];

    for (const line of lines) {
      if (!curName) {
        const fnMatch = line.match(/^\s*function\s+([a-zA-Z0-9_]+)/);
        if (fnMatch) {
          const fnName = fnMatch[1];
          curName = fnName;
          curLets = 0;
          curDepth = (line.match(/\{/g) || []).length - (line.match(/\}/g) || []).length;
          curLines = [line];
          if (/\blet\s+/.test(line)) curLets += 1;
          if (curDepth <= 0 && line.includes('}')) {
            fnBodies.set(fnName, { lets: curLets, body: curLines.join('\n') });
            curName = null;
          }
        }
        continue;
      }
      curLines.push(line);
      if (/^\s*let\s+/.test(line)) curLets += 1;
      curDepth += (line.match(/\{/g) || []).length - (line.match(/\}/g) || []).length;
      if (curDepth <= 0) {
        fnBodies.set(curName, { lets: curLets, body: curLines.join('\n') });
        curName = null;
      }
    }

    expect(fnBodies.size).toBeGreaterThan(20);
    for (const [name, info] of fnBodies.entries()) {
      expect(info.lets, `${name} has ${info.lets} let bindings (> 10 limit)`).toBeLessThanOrEqual(10);
    }
    expect(fnBodies.get('isValidMember')?.body).toContain('sub_group_ids');
    expect(fnBodies.get('canAdminUpdateMember')?.body).toContain('sub_group_ids');
  });

  it('aligns doesTransactionRequireApproval with workspace.member_roles via getEffectiveWorkspaceRole', () => {
    const ws = makeWorkspace({
      approval_required: true,
      owner_uid: 'uid_owner',
      member_uids: ['uid_owner', 'uid_stale_admin'],
      member_roles: {
        uid_owner: 'OWNER',
        uid_stale_admin: 'MEMBER',
      },
    });
    const staleAdminMember = makeMember('m_stale', 'Huy', {
      user_id: 'uid_stale_admin',
      base_role: 'ADMIN',
    });

    expect(
      doesTransactionRequireApproval({
        workspace: ws,
        actorMember: staleAdminMember,
        txType: 'EXPENSE',
      }),
    ).toBe(true);

    const ownerByUidOnly = makeMember('m_owner_demoted_cache', 'An', {
      user_id: 'uid_owner',
      base_role: 'MEMBER',
    });
    expect(
      doesTransactionRequireApproval({
        workspace: ws,
        actorMember: ownerByUidOnly,
        txType: 'EXPENSE',
      }),
    ).toBe(false);
  });

  it('resets sgLeaderId and forms on workspace switch and enforces archived guards on MembersSubGroupsView & service', async () => {
    const ws1 = makeWorkspace({ id: 'ws_1', name: 'Quỹ 1' });
    const ws2 = makeWorkspace({ id: 'ws_2', name: 'Quỹ 2', archived: false });
    const owner1 = makeMember('m_ws1', 'Trưởng Nhóm 1', { workspace_id: 'ws_1', base_role: 'OWNER' });
    const owner2 = makeMember('m_ws2', 'Trưởng Nhóm 2', { workspace_id: 'ws_2', base_role: 'OWNER' });

    const { rerender } = render(
      <MembersSubGroupsView
        workspace={ws1}
        cycle={undefined}
        members={[owner1]}
        subGroups={[]}
        transactions={[]}
        contributionRequests={[]}
        settlementItems={[]}
        actorMember={owner1}
        lang="vi"
        onOpenPublicRoute={() => {}}
        onToast={() => {}}
      />,
    );

    // Switch to ws_2 -> sgLeaderId resets to owner2, creating subgroup saves leader_member_id='m_ws2'
    rerender(
      <MembersSubGroupsView
        workspace={ws2}
        cycle={undefined}
        members={[owner2]}
        subGroups={[]}
        transactions={[]}
        contributionRequests={[]}
        settlementItems={[]}
        actorMember={owner2}
        lang="vi"
        onOpenPublicRoute={() => {}}
        onToast={() => {}}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Tạo nhóm' }));
    fireEvent.change(screen.getByPlaceholderText(/Tên phòng ban/), { target: { value: 'Tổ Hậu Cần' } });
    fireEvent.click(screen.getByRole('button', { name: /Lưu nhóm/ }));

    await waitFor(() => {
      const created = Array.from(store.entries()).find(([k]) => k.startsWith('workspaces/ws_2/sub_groups/'));
      expect(created?.[1]).toMatchObject({
        name: 'Tổ Hậu Cần',
        leader_member_id: 'm_ws2',
      });
    });

    // Archived workspace renders banner, hides mutating CTAs, and service blocks writes
    const archivedWs = makeWorkspace({ id: 'ws_2', archived: true });
    rerender(
      <MembersSubGroupsView
        workspace={archivedWs}
        cycle={undefined}
        members={[owner2]}
        subGroups={[]}
        transactions={[]}
        contributionRequests={[]}
        settlementItems={[]}
        actorMember={owner2}
        lang="vi"
        onOpenPublicRoute={() => {}}
        onToast={() => {}}
      />,
    );

    expect(screen.getByRole('status').textContent).toContain('Quỹ này đã được lưu trữ');
    expect(screen.queryByRole('button', { name: /Thêm thành viên/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Tạo nhóm' })).toBeNull();

    await expect(
      addWorkspaceMember({
        workspaceId: 'ws_2',
        workspace: archivedWs,
        displayName: 'New Member',
        memberKind: 'VIRTUAL_INDIVIDUAL',
        baseRole: 'MEMBER',
        defaultWeight: 1,
        sponsoredByMemberId: '',
        actor: owner2,
      }),
    ).rejects.toThrow(/lưu trữ/);
  });

  it('opens AddMemberSheet bottom-sheet, supports Save & Add Another with presets and Save', async () => {
    const ws = makeWorkspace({ id: 'ws_sheet', name: 'Quỹ Du Lịch' });
    const owner = makeMember('m_owner', 'An', { workspace_id: 'ws_sheet', base_role: 'OWNER' });
    const sgA = makeSubGroup('sg_a', 'Team Sáng');
    const sgB = makeSubGroup('sg_b', 'Team Tối');
    const toasts: string[] = [];

    render(
      <MembersSubGroupsView
        workspace={ws}
        cycle={undefined}
        members={[owner]}
        subGroups={[sgA, sgB]}
        transactions={[]}
        contributionRequests={[]}
        settlementItems={[]}
        actorMember={owner}
        lang="vi"
        onOpenPublicRoute={() => {}}
        onToast={(msg) => toasts.push(msg)}
      />,
    );

    const addBtns = screen.getAllByRole('button', { name: 'Thêm' });
    fireEvent.click(addBtns[0]);

    const dialog = await screen.findByRole('dialog', { name: 'Thêm thành viên' });
    const modal = within(dialog);

    // Quick-tap sub-group pill & Save & Add Another
    fireEvent.click(modal.getByRole('button', { name: 'Team Sáng' }));
    const nameInput = modal.getByLabelText('Tên hiển thị') as HTMLInputElement;
    fireEvent.change(nameInput, { target: { value: 'Dũng' } });
    fireEvent.click(modal.getByRole('button', { name: 'Lưu & thêm tiếp' }));

    await waitFor(() => {
      expect(modal.getByText('Đã thêm (1)')).toBeTruthy();
    });
    expect(modal.getByText('Dũng')).toBeTruthy();
    expect(nameInput.value).toBe('');
    expect(screen.getByRole('dialog', { name: 'Thêm thành viên' })).toBeTruthy();

    const dungEntry = Array.from(store.entries()).find(
      ([k, v]) => k.startsWith('workspaces/ws_sheet/members/') && v.display_name === 'Dũng',
    );
    expect(dungEntry?.[1]).toMatchObject({
      display_name: 'Dũng',
      sub_group_id: 'sg_a',
      default_weight: 1,
    });

    // Open Advanced options, pick 1.5 share preset, add second group pill + Hà and Save (closes dialog)
    fireEvent.click(modal.getByRole('button', { name: 'Tùy chọn nâng cao' }));
    fireEvent.click(modal.getByRole('button', { name: '1.5' }));
    fireEvent.click(modal.getByRole('button', { name: 'Team Tối' }));
    fireEvent.change(nameInput, { target: { value: 'Hà' } });
    fireEvent.click(modal.getByRole('button', { name: 'Lưu' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Thêm thành viên' })).toBeNull();
    });

    const haEntry = Array.from(store.entries()).find(
      ([k, v]) => k.startsWith('workspaces/ws_sheet/members/') && v.display_name === 'Hà',
    );
    expect(haEntry?.[1]).toMatchObject({
      display_name: 'Hà',
      default_weight: 1.5,
      sub_group_id: 'sg_a',
      sub_group_ids: ['sg_a', 'sg_b'],
    });
    expect(toasts).toHaveLength(2);
  });

  it('supports bulk adding deduplicated member names with shared sub-group pills', async () => {
    const ws = makeWorkspace({ id: 'ws_bulk', name: 'Quỹ Team' });
    const owner = makeMember('m_owner', 'An', { workspace_id: 'ws_bulk', base_role: 'OWNER' });
    const sgB = makeSubGroup('sg_b', 'Team Tối');
    const toasts: string[] = [];

    render(
      <MembersSubGroupsView
        workspace={ws}
        cycle={undefined}
        members={[owner]}
        subGroups={[sgB]}
        transactions={[]}
        contributionRequests={[]}
        settlementItems={[]}
        actorMember={owner}
        lang="vi"
        onOpenPublicRoute={() => {}}
        onToast={(msg) => toasts.push(msg)}
      />,
    );

    fireEvent.click(screen.getAllByRole('button', { name: 'Thêm' })[0]);
    const dialog = await screen.findByRole('dialog', { name: 'Thêm thành viên' });
    const modal = within(dialog);

    fireEvent.click(modal.getByRole('tab', { name: 'Thêm nhiều người' }));
    fireEvent.click(modal.getByRole('button', { name: 'Team Tối' }));

    const textarea = modal.getByLabelText(/Danh sách tên/);
    fireEvent.change(textarea, { target: { value: 'Minh, Lan\nHùng\nminh' } });

    const submitBtn = modal.getByRole('button', { name: 'Thêm 3 thành viên' });
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Thêm thành viên' })).toBeNull();
    });

    const createdMembers = Array.from(store.entries())
      .filter(([k]) => k.startsWith('workspaces/ws_bulk/members/'))
      .map(([, v]) => v);
    expect(createdMembers.map((m) => m.display_name)).toEqual(['Minh', 'Lan', 'Hùng']);
    for (const member of createdMembers) {
      expect(member.sub_group_id).toBe('sg_b');
      expect(member.member_kind).toBe('VIRTUAL_INDIVIDUAL');
    }
    expect(toasts).toContain('Đã thêm 3 thành viên vào sổ quỹ.');
  });
});
