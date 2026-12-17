// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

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
    if (v && typeof v === 'object' && '__op' in (v as Record<string, unknown>)) {
      const op = (v as { __op: string; values?: unknown[] }).__op;
      const existingArr = Array.isArray(next[k]) ? [...(next[k] as unknown[])] : [];
      if (op === 'arrayUnion') {
        for (const item of (v as { values: unknown[] }).values) {
          if (!existingArr.includes(item)) existingArr.push(item);
        }
        next[k] = existingArr;
      } else if (op === 'arrayRemove') {
        const drop = new Set((v as { values: unknown[] }).values);
        next[k] = existingArr.filter((x) => !drop.has(x));
      } else if (op === 'deleteField') {
        delete next[k];
      }
    } else if (k.includes('.')) {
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
    arrayUnion: (...values: unknown[]) => ({ __op: 'arrayUnion', values }),
    arrayRemove: (...values: unknown[]) => ({ __op: 'arrayRemove', values }),
    deleteField: () => ({ __op: 'deleteField' }),
    getDoc: vi.fn(async (ref: { path: string; id: string }) => makeSnap(ref.path, ref.id, store.get(ref.path))),
    getDocs: vi.fn(async (q: { path: string; constraints?: Array<Record<string, unknown>> }) => {
      let rows = getCollectionDocs(q.path);
      for (const c of q.constraints || []) {
        if (c._type === 'where') {
          const f = String(c.field);
          if (c.op === '==') rows = rows.filter((r) => r.data[f] === c.value);
          else if (c.op === 'array-contains') {
            rows = rows.filter((r) => Array.isArray(r.data[f]) && (r.data[f] as unknown[]).includes(c.value));
          }
        }
      }
      for (const c of q.constraints || []) {
        if (c._type === 'orderBy') {
          const f = String(c.field);
          const dir = c.dir === 'desc' ? -1 : 1;
          rows.sort((a, b) => String(a.data[f] ?? '').localeCompare(String(b.data[f] ?? '')) * dir);
        }
      }
      for (const c of q.constraints || []) {
        if (c._type === 'limit') rows = rows.slice(0, Number(c.count));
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
          ops.push(() => {
            store.delete(ref.path);
          });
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
          staged.push(() => {
            store.delete(ref.path);
          });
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

vi.mock('../src/services/webhookService.ts', () => ({
  listWorkspaceWebhooks: vi.fn(async () => []),
  sendWorkspaceWebhook: vi.fn(async () => ({ ok: true })),
  webhookErrorMessage: vi.fn(() => 'err'),
}));

import {
  advanceRecurringNextRunDate,
  computeContributionRequestDueDate,
  computeUnpaidContributionSummary,
  getLocalTodayIso,
  getMemberAmountDue,
  isRecurringRuleDue,
  isRecurringRuleRunAhead,
  selectCarryableContributionRequests,
} from '../src/core/ledgerMath.ts';
import {
  buildGroupReportMessage,
  buildPersonalMemberMessage,
  buildReminderMessage,
  ShareMemberItem,
} from '../src/core/shareTemplates.ts';
import {
  createRecurringRule,
  executeRecurringRule,
  updateRecurringRule,
} from '../src/services/ledger/recurringAndCollectionService.ts';
import {
  createNewCycle,
  executeInterCycleRollover,
} from '../src/services/ledger/cycleAndSettlementService.ts';
import { mergeVirtualMemberIntoReal } from '../src/services/ledger/memberAndSubGroupService.ts';
import { publishPublicCycleProjection } from '../src/services/ledger/offlineAndSharingService.ts';
import { ConfirmHost } from '../src/components/ConfirmHost.tsx';
import { ShareSheetModal } from '../src/components/ShareSheetModal.tsx';
import { PublicCyclePage } from '../src/views/PublicCyclePage.tsx';
import { RecurringRulesView } from '../src/views/RecurringRulesView.tsx';
import {
  ContributionRequest,
  Cycle,
  Fund,
  PaymentAccount,
  PublicCycleProjection,
  RecurringRule,
  SYSTEM_POOL_ID,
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
    user_id: id === 'm_owner' ? 'u_owner' : '',
    display_name: id === 'm_owner' ? 'An' : 'Bình',
    member_kind: id === 'm_owner' ? 'REAL' : 'VIRTUAL_INDIVIDUAL',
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

function makeRule(overrides: Partial<RecurringRule> = {}): RecurringRule {
  return {
    id: 'rul_1',
    workspace_id: 'ws_1',
    rule_kind: 'CONTRIBUTION_CALL',
    title: 'Thu quỹ tháng 12',
    tx_type: overrides.rule_kind === 'FIXED_EXPENSE' ? 'EXPENSE' : 'CONTRIBUTION',
    amount: 500000,
    currency: 'VND',
    fund_id: 'f_1',
    payment_account_id: 'a_1',
    payer_member_id: SYSTEM_POOL_ID,
    split_mode: 'WEIGHTED',
    cadence: 'MONTHLY',
    day_of_period: 5,
    next_run_at: getLocalTodayIso(),
    last_run_at: '',
    last_run_cycle_id: '',
    is_active: true,
    created_by_member_id: 'm_owner',
    created_at: '2026-12-01T00:00:00Z',
    ...overrides,
  };
}

function makeReq(overrides: Partial<ContributionRequest> = {}): ContributionRequest {
  return {
    id: 'req_1',
    workspace_id: 'ws_1',
    cycle_id: 'cyc_1',
    member_id: 'm_owner',
    fund_id: 'f_1',
    kind: 'FIXED_QUOTA',
    reference_code: 'M01',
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

beforeEach(() => {
  store.clear();
  beforeTxReadHook = null;
});

afterEach(() => {
  cleanup();
  store.clear();
  beforeTxReadHook = null;
});

describe('Recurring math helpers & overdue advancement', () => {
  it('advanceRecurringNextRunDate preserves dayOfPeriod=31 across Feb and advances past todayIso', () => {
    expect(
      advanceRecurringNextRunDate({
        currentNextRunAt: '2026-01-31',
        todayIso: '2026-03-10',
        cadence: 'MONTHLY',
        dayOfPeriod: 31,
      }),
    ).toBe('2026-03-31');

    expect(
      advanceRecurringNextRunDate({
        currentNextRunAt: '2026-01-31',
        todayIso: '2026-05-01',
        cadence: 'QUARTERLY',
        dayOfPeriod: 31,
      }),
    ).toBe('2026-07-31');

    expect(
      advanceRecurringNextRunDate({
        currentNextRunAt: '2026-12-01',
        todayIso: '2026-12-16',
        cadence: 'WEEKLY',
        dayOfPeriod: 1,
      }),
    ).toBe('2026-12-22');

    expect(
      advanceRecurringNextRunDate({
        currentNextRunAt: '2026-11-01',
        todayIso: '2026-12-16',
        cadence: 'PER_CYCLE',
        dayOfPeriod: 1,
      }),
    ).toBe('2027-01-16');
  });

  it('isRecurringRuleDue handles paused, calendar, and PER_CYCLE rules accurately', () => {
    const cycle = makeCycle({ id: 'cyc_1', status: 'OPEN' });
    expect(
      isRecurringRuleDue({ is_active: false, cadence: 'MONTHLY', next_run_at: '2026-12-01', last_run_at: '' }, '2026-12-16', cycle),
    ).toBe(false);
    expect(
      isRecurringRuleDue({ is_active: true, cadence: 'MONTHLY', next_run_at: '2026-12-16', last_run_at: '' }, '2026-12-16', cycle),
    ).toBe(true);
    expect(
      isRecurringRuleDue({ is_active: true, cadence: 'MONTHLY', next_run_at: '2026-12-20', last_run_at: '' }, '2026-12-16', cycle),
    ).toBe(false);

    expect(
      isRecurringRuleDue(
        { is_active: true, cadence: 'PER_CYCLE', next_run_at: '2099-01-01', last_run_at: '', last_run_cycle_id: '' },
        '2026-12-16',
        cycle,
      ),
    ).toBe(true);
    expect(
      isRecurringRuleDue(
        { is_active: true, cadence: 'PER_CYCLE', next_run_at: '2026-12-01', last_run_at: '2026-12-01', last_run_cycle_id: 'cyc_1' },
        '2026-12-16',
        cycle,
      ),
    ).toBe(false);
    expect(
      isRecurringRuleDue(
        { is_active: true, cadence: 'PER_CYCLE', next_run_at: '2026-12-01', last_run_at: '', last_run_cycle_id: '' },
        '2026-12-16',
        makeCycle({ status: 'CLOSED' }),
      ),
    ).toBe(false);
  });

  it('computeContributionRequestDueDate, computeUnpaidContributionSummary, and getMemberAmountDue avoid double counting', () => {
    expect(computeContributionRequestDueDate('2026-12-16', 'MONTHLY', '2026-12-25')).toBe('2026-12-25');
    expect(computeContributionRequestDueDate('2026-12-16', 'MONTHLY', '2027-01-16')).toBe('2026-12-30');
    expect(computeContributionRequestDueDate('2026-12-16', 'PER_CYCLE', '2026-12-16')).toBe('2026-12-30');

    const m1 = makeMember('m_owner');
    const m2 = makeMember('m_2', { display_name: 'Bình' });
    const reqs: ContributionRequest[] = [
      makeReq({ id: 'r1', member_id: 'm_2', reference_code: 'D2 M02', expected_amount: 500000, paid_amount: 200000, status: 'PARTIAL', created_at: '2026-12-06T00:00:00Z' }),
      makeReq({ id: 'r2', member_id: 'm_2', reference_code: 'M02', expected_amount: 400000, paid_amount: 0, status: 'UNPAID', created_at: '2026-12-01T00:00:00Z' }),
      makeReq({ id: 'r3', member_id: 'm_owner', reference_code: 'M01', expected_amount: 500000, paid_amount: 500000, status: 'PAID' }),
      makeReq({ id: 'r4', cycle_id: 'cyc_other', member_id: 'm_owner', reference_code: 'M01', expected_amount: 900000, paid_amount: 0, status: 'UNPAID' }),
    ];

    const summary = computeUnpaidContributionSummary({
      cycle: makeCycle(),
      members: [m1, m2],
      contributionRequests: reqs,
    });
    expect(summary.get('m_owner')).toEqual({
      unpaidAmount: 0,
      unpaidCount: 0,
      referenceCode: 'M01',
      items: [],
    });
    expect(summary.get('m_2')).toEqual({
      unpaidAmount: 700000,
      unpaidCount: 2,
      referenceCode: 'D2 M02',
      items: [
        {
          id: 'r2',
          title: 'Thu quỹ tháng 12',
          remainingAmount: 400000,
          referenceCode: 'M02',
          dueDate: '2026-12-15',
        },
        {
          id: 'r1',
          title: 'Thu quỹ tháng 12',
          remainingAmount: 300000,
          referenceCode: 'D2 M02',
          dueDate: '2026-12-15',
        },
      ],
    });

    expect(getMemberAmountDue(0, 500000)).toBe(500000);
    expect(getMemberAmountDue(-800000, 500000)).toBe(800000);
    expect(getMemberAmountDue(-200000, 500000)).toBe(500000);
    expect(getMemberAmountDue(300000, 500000)).toBe(500000);
  });

  it('computeUnpaidContributionSummary sorts carried-over items first, then due_date, then created_at', () => {
    const m2 = makeMember('m_2', { display_name: 'Bình' });
    const reqs: ContributionRequest[] = [
      makeReq({
        id: 'curr_later',
        member_id: 'm_2',
        title: 'Quỹ tháng 12 đợt 2',
        reference_code: 'T12 D2 M02',
        expected_amount: 200000,
        due_date: '2026-12-20',
        created_at: '2026-12-01T00:00:00Z',
      }),
      makeReq({
        id: 'curr_sooner',
        member_id: 'm_2',
        title: 'Quỹ tháng 12 đợt 1',
        reference_code: 'T12 D1 M02',
        expected_amount: 300000,
        due_date: '2026-12-10',
        created_at: '2026-12-05T00:00:00Z',
        carried_from_cycle_id: 'cyc_1', // same as cycle_id, should not be treated as carried
      }),
      makeReq({
        id: 'carried_old',
        member_id: 'm_2',
        title: 'Quỹ tháng 11',
        reference_code: 'T11 D1 M02',
        expected_amount: 500000,
        paid_amount: 200000,
        status: 'PARTIAL',
        due_date: '2026-12-25',
        created_at: '2026-11-05T00:00:00Z',
        carried_from_cycle_id: 'cyc_0',
      }),
      makeReq({
        id: 'zero_rem',
        member_id: 'm_2',
        title: 'Zero remaining',
        expected_amount: 100000,
        paid_amount: 100000,
        status: 'VERIFYING',
      }),
    ];

    const summary = computeUnpaidContributionSummary({
      cycle: makeCycle({ id: 'cyc_1' }),
      members: [m2],
      contributionRequests: reqs,
    });
    const entry = summary.get('m_2');
    expect(entry?.unpaidAmount).toBe(800000);
    expect(entry?.unpaidCount).toBe(3);
    expect(entry?.items).toEqual([
      {
        id: 'carried_old',
        title: 'Quỹ tháng 11',
        remainingAmount: 300000,
        referenceCode: 'T11 D1 M02',
        carriedFromCycleId: 'cyc_0',
        dueDate: '2026-12-25',
      },
      {
        id: 'curr_sooner',
        title: 'Quỹ tháng 12 đợt 1',
        remainingAmount: 300000,
        referenceCode: 'T12 D1 M02',
        dueDate: '2026-12-10',
      },
      {
        id: 'curr_later',
        title: 'Quỹ tháng 12 đợt 2',
        remainingAmount: 200000,
        referenceCode: 'T12 D2 M02',
        dueDate: '2026-12-20',
      },
    ]);
  });
});

describe('End-to-end reminders & sharing with recurring contribution calls', () => {
  it('shareTemplates includes members with unpaid contribution calls even when net_position === 0', () => {
    const shareMembers: ShareMemberItem[] = [
      {
        member_id: 'm_owner',
        display_name: 'An',
        contributions_paid: 0,
        p2p_paid: 0,
        expense_shares: 0,
        net_position: 0,
        unpaid_contribution_due: 500000,
        reference_code: 'M01',
      },
      {
        member_id: 'm_2',
        display_name: 'Bình',
        contributions_paid: 0,
        p2p_paid: 0,
        expense_shares: 0,
        net_position: 0,
        unpaid_contribution_due: 1000000,
        reference_code: 'M02',
      },
    ];

    const report = buildGroupReportMessage({
      workspaceName: 'Tennis Club',
      cycleName: 'Tháng 12/2026',
      cycleCode: 'T12',
      cycleStatus: 'OPEN',
      currency: 'VND',
      poolBalance: 0,
      totalContributions: 0,
      totalExpenses: 0,
      members: shareMembers,
      transfers: [],
      publicUrl: 'https://example.com/p/pub_tok',
      lang: 'vi',
    });
    expect(report).toContain('An');
    expect(report).toContain('500');
    expect(report).toContain('Bình');

    const reminder = buildReminderMessage({
      workspaceName: 'Tennis Club',
      cycleName: 'Tháng 12/2026',
      cycleStatus: 'OPEN',
      currency: 'VND',
      members: shareMembers,
      publicUrl: 'https://example.com/p/pub_tok',
      lang: 'vi',
    });
    expect(reminder).not.toContain('Tất cả thành viên đã đóng đủ');
    expect(reminder).toContain('An');
    expect(reminder).toContain('M01');
    expect(reminder).toContain('Bình');
    expect(reminder).toContain('M02');

    const personal = buildPersonalMemberMessage({
      workspaceName: 'Tennis Club',
      cycleName: 'Tháng 12/2026',
      cycleStatus: 'OPEN',
      currency: 'VND',
      member: shareMembers[0],
      bank: { bankName: 'Vietcombank', accountNumber: '1234567890', accountHolder: 'NGUYEN VAN AN' },
      personalUrl: 'https://example.com/p/pub_tok#u=m_owner',
      lang: 'vi',
    });
    expect(personal).toContain('Cần đóng (đợt thu quỹ)');
    expect(personal).toContain('500');
    expect(personal).toContain('M01');
  });

  it('ShareSheetModal shows 2 unpaid members instead of settled after recurring CONTRIBUTION_CALL', () => {
    const ws = makeWorkspace();
    const cyc = makeCycle();
    const m1 = makeMember('m_owner', { display_name: 'An', default_weight: 1 });
    const m2 = makeMember('m_2', { display_name: 'Bình', default_weight: 2 });
    const reqs = [
      makeReq({ id: 'req_1', member_id: 'm_owner', reference_code: 'M01', expected_amount: 500000 }),
      makeReq({ id: 'req_2', member_id: 'm_2', reference_code: 'M02', expected_amount: 1000000 }),
    ];

    render(
      <ShareSheetModal
        open={true}
        onClose={() => {}}
        workspace={ws}
        cycle={cyc}
        actorMember={m1}
        members={[m1, m2]}
        accounts={[makeAccount()]}
        transactions={[]}
        contributionRequests={reqs}
        settlementItems={[]}
        lang="vi"
        initialScenario="reminder"
        onOpenPublicRoute={() => {}}
        onToast={() => {}}
      />,
    );

    expect(screen.getByText(/2 người chưa xong/)).toBeTruthy();
    const textarea = screen.getByRole('textbox') as HTMLTextAreaElement;
    expect(textarea.value).not.toContain('Tất cả thành viên đã đóng đủ');
    expect(textarea.value).toContain('An');
    expect(textarea.value).toContain('Bình');
  });

  it('ShareSheetModal renders itemized carried-over and current rounds using cycles lookup and fallback', () => {
    const ws = makeWorkspace();
    const prevCycle = makeCycle({ id: 'cyc_prev', name: 'Tháng 11', code: 'T11', status: 'CLOSED' });
    const currCycle = makeCycle({ id: 'cyc_curr', name: 'Tháng 12', code: 'T12', status: 'OPEN' });
    const m1 = makeMember('m_owner', { display_name: 'An' });
    const m2 = makeMember('m_2', { display_name: 'Bình' });
    const reqs = [
      makeReq({
        id: 'req_prev',
        cycle_id: 'cyc_curr',
        carried_from_cycle_id: 'cyc_prev',
        member_id: 'm_2',
        title: 'Quỹ tháng 11',
        reference_code: 'T11 D1 M02',
        expected_amount: 300000,
        due_date: '2026-12-20',
      }),
      makeReq({
        id: 'req_curr',
        cycle_id: 'cyc_curr',
        member_id: 'm_2',
        title: 'Quỹ tháng 12',
        reference_code: 'T12 D1 M02',
        expected_amount: 300000,
        due_date: '2026-12-10',
      }),
    ];

    const { rerender } = render(
      <ShareSheetModal
        open={true}
        onClose={() => {}}
        workspace={ws}
        cycle={currCycle}
        cycles={[prevCycle, currCycle]}
        actorMember={m1}
        members={[m1, m2]}
        accounts={[makeAccount()]}
        transactions={[]}
        contributionRequests={reqs}
        settlementItems={[]}
        lang="vi"
        initialScenario="reminder"
        onOpenPublicRoute={() => {}}
        onToast={() => {}}
      />,
    );

    const reminderArea = screen.getByRole('textbox') as HTMLTextAreaElement;
    expect(reminderArea.value).toContain('1. Bình — 600.000 ₫ (ND: T11 D1 M02)');
    expect(reminderArea.value).toContain('   - Quỹ tháng 11 (T11): 300.000 ₫');
    expect(reminderArea.value).toContain('   - Quỹ tháng 12: 300.000 ₫');

    rerender(
      <ShareSheetModal
        open={true}
        onClose={() => {}}
        workspace={ws}
        cycle={currCycle}
        cycles={[prevCycle, currCycle]}
        actorMember={m1}
        members={[m1, m2]}
        accounts={[makeAccount()]}
        transactions={[]}
        contributionRequests={reqs}
        settlementItems={[]}
        lang="vi"
        initialScenario="member"
        initialMemberId="m_2"
        onOpenPublicRoute={() => {}}
        onToast={() => {}}
      />,
    );

    const memberArea = screen.getByRole('textbox') as HTMLTextAreaElement;
    expect(memberArea.value).toContain('  - Quỹ tháng 11 (T11): 300.000 ₫ (ND: T11 D1 M02)');
    expect(memberArea.value).toContain('  - Quỹ tháng 12: 300.000 ₫ (ND: T12 D1 M02)');

    // Fallback when `cycles` prop is omitted
    rerender(
      <ShareSheetModal
        open={true}
        onClose={() => {}}
        workspace={ws}
        cycle={currCycle}
        actorMember={m1}
        members={[m1, m2]}
        accounts={[makeAccount()]}
        transactions={[]}
        contributionRequests={reqs}
        settlementItems={[]}
        lang="vi"
        initialScenario="reminder"
        onOpenPublicRoute={() => {}}
        onToast={() => {}}
      />,
    );

    const fallbackArea = screen.getByRole('textbox') as HTMLTextAreaElement;
    expect(fallbackArea.value).toContain('1. Bình — 600.000 ₫ (ND: T11 D1 M02)');
    expect(fallbackArea.value).toContain('   - Quỹ tháng 11 (nợ kỳ trước): 300.000 ₫');
    expect(fallbackArea.value).toContain('   - Quỹ tháng 12: 300.000 ₫');
  });

  it('publishPublicCycleProjection & PublicCyclePage reflect unpaid recurring contribution dues', async () => {
    const ws = makeWorkspace();
    const cyc = makeCycle();
    const m1 = makeMember('m_owner', { display_name: 'An' });
    const m2 = makeMember('m_2', { display_name: 'Bình' });
    store.set('workspaces/ws_1', ws as unknown as Record<string, unknown>);
    store.set('workspaces/ws_1/cycles/cyc_1', cyc as unknown as Record<string, unknown>);

    const projection = await publishPublicCycleProjection({
      workspace: ws,
      cycle: cyc,
      members: [m1, m2],
      transactions: [],
      contributionRequests: [
        makeReq({ id: 'req_1', member_id: 'm_2', reference_code: 'D2 M02', expected_amount: 600000 }),
      ],
      accounts: [makeAccount()],
      settlementItems: [],
    });

    const m2Summary = projection.members_summary.find((s) => s.member_id === 'm_2');
    expect(m2Summary?.unpaid_contribution_due).toBe(600000);
    expect(m2Summary?.reference_code).toBe('D2 M02');

    const storedProj = store.get(`public_cycles/${projection.public_token}`) as unknown as PublicCycleProjection | undefined;
    expect(storedProj?.members_summary.some((m) => m.unpaid_contribution_due === 600000)).toBe(true);

    render(
      <PublicCyclePage
        publicToken={projection.public_token}
        lang="vi"
        onExitToApp={() => {}}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText(/Cần đóng \(1\)/)).toBeTruthy();
    });
  });
});

describe('recurringAndCollectionService & member merge', () => {
  it('createRecurringRule & updateRecurringRule enforce archived guard and write audit logs', async () => {
    const owner = makeMember('m_owner');
    const ws = makeWorkspace();
    const archivedWs = makeWorkspace({ archived: true });

    await expect(
      createRecurringRule({
        workspace: archivedWs,
        workspaceId: archivedWs.id,
        ruleKind: 'CONTRIBUTION_CALL',
        title: 'Thu quỹ',
        amount: 200000,
        currency: 'VND',
        fundId: 'f_1',
        paymentAccountId: 'a_1',
        payerMemberId: SYSTEM_POOL_ID,
        splitMode: 'WEIGHTED',
        cadence: 'MONTHLY',
        dayOfPeriod: 5,
        nextRunAt: '2026-12-05',
        actor: owner,
      }),
    ).rejects.toThrow(/lưu trữ|archived/i);

    const created = await createRecurringRule({
      workspace: ws,
      workspaceId: ws.id,
      ruleKind: 'FIXED_EXPENSE',
      title: 'Tiền sân',
      amount: 300000,
      currency: 'VND',
      fundId: 'f_1',
      paymentAccountId: 'a_1',
      payerMemberId: 'm_owner',
      splitMode: 'EQUAL',
      cadence: 'MONTHLY',
      dayOfPeriod: 10,
      nextRunAt: '2026-12-10',
      actor: owner,
    });
    expect(store.get(`workspaces/ws_1/recurring_rules/${created.id}`)).toBeTruthy();

    await updateRecurringRule({
      workspace: ws,
      workspaceId: ws.id,
      rule: created,
      title: 'Tiền sân mới',
      amount: 450000,
      cadence: 'MONTHLY',
      dayOfPeriod: 10,
      nextRunAt: '2026-12-10',
      fundId: 'f_2',
      paymentAccountId: 'a_2',
      payerMemberId: SYSTEM_POOL_ID,
      splitMode: 'WEIGHTED',
      actor: owner,
    });

    const updated = store.get(`workspaces/ws_1/recurring_rules/${created.id}`) as unknown as RecurringRule;
    expect(updated.title).toBe('Tiền sân mới');
    expect(updated.fund_id).toBe('f_2');
    expect(updated.payment_account_id).toBe('a_2');
    expect(updated.payer_member_id).toBe(SYSTEM_POOL_ID);
    expect(updated.split_mode).toBe('WEIGHTED');

    const auditDocs = getCollectionDocs('workspaces/ws_1/audit_logs');
    expect(auditDocs.some((d) => d.data.action === 'CREATE_RECURRING_RULE')).toBe(true);
    expect(auditDocs.some((d) => d.data.action === 'UPDATE_RECURRING_RULE')).toBe(true);
  });

  it('executeRecurringRule creates unique refCodes D2 M01, truncates long titles <= 160, and rejects concurrent run', async () => {
    const ws = makeWorkspace();
    const cyc = makeCycle();
    const owner = makeMember('m_owner');
    const m2 = makeMember('m_2', { display_name: 'Bình', default_weight: 2 });
    const longTitle = 'T'.repeat(158);
    const rule = makeRule({
      id: 'rul_call',
      title: longTitle,
      amount: 500000,
      day_of_period: 31,
      next_run_at: '2026-01-31',
      last_run_at: '',
    });
    store.set('workspaces/ws_1/recurring_rules/rul_call', rule as unknown as Record<string, unknown>);

    const res1 = await executeRecurringRule({
      workspace: ws,
      cycle: cyc,
      rule,
      members: [owner, m2],
      actor: owner,
    });
    expect(res1.createdCount).toBe(2);

    const reqs1 = getCollectionDocs('workspaces/ws_1/contribution_requests').map((d) => d.data as unknown as ContributionRequest);
    expect(reqs1).toHaveLength(2);
    for (const r of reqs1) {
      expect(r.title.length).toBeLessThanOrEqual(160);
    }
    expect(reqs1.map((r) => r.reference_code).sort()).toEqual(['T12 M01', 'T12 M02']);

    const afterFirst = store.get('workspaces/ws_1/recurring_rules/rul_call') as unknown as RecurringRule;
    expect(afterFirst.last_run_cycle_id).toBe('cyc_1');

    const res2 = await executeRecurringRule({
      workspace: ws,
      cycle: cyc,
      rule: afterFirst,
      members: [owner, m2],
      existingContributionRequests: reqs1,
      actor: owner,
    });
    expect(res2.createdCount).toBe(2);
    const allReqs = getCollectionDocs('workspaces/ws_1/contribution_requests').map((d) => d.data as unknown as ContributionRequest);
    expect(allReqs.map((r) => r.reference_code)).toContain('T12 D2 M01');
    expect(allReqs.map((r) => r.reference_code)).toContain('T12 D2 M02');

    beforeTxReadHook = (path, s) => {
      if (path === 'workspaces/ws_1/recurring_rules/rul_call') {
        const cur = s.get(path) as Record<string, unknown>;
        s.set(path, { ...cur, last_run_at: '2026-12-99' });
      }
    };
    await expect(
      executeRecurringRule({
        workspace: ws,
        cycle: cyc,
        rule: afterFirst,
        members: [owner, m2],
        existingContributionRequests: reqs1,
        actor: owner,
      }),
    ).rejects.toThrow(/đồng thời|vừa được chạy/i);
  });

  it('executeRecurringRule enforces >50 members guard, exited payer fallback, and ORG PENDING summary', async () => {
    const ws = makeWorkspace();
    const cyc = makeCycle();
    const owner = makeMember('m_owner');
    const exitedPayer = makeMember('m_exited', { display_name: 'Old', status: 'EXITED' });
    const manyMembers = Array.from({ length: 51 }, (_, i) =>
      makeMember(`m_${i + 1}`, { display_name: `User ${i + 1}`, user_id: i === 0 ? 'u_owner' : '' }),
    );
    const expManyRule = makeRule({
      id: 'rul_many',
      rule_kind: 'FIXED_EXPENSE',
      tx_type: 'EXPENSE',
      split_mode: 'EQUAL',
    });
    store.set('workspaces/ws_1/recurring_rules/rul_many', expManyRule as unknown as Record<string, unknown>);

    await expect(
      executeRecurringRule({
        workspace: ws,
        cycle: cyc,
        rule: expManyRule,
        members: manyMembers,
        actor: owner,
      }),
    ).rejects.toThrow(/50/);

    // Exited payer_member_id falls back to SYSTEM_POOL_ID
    const expRule = makeRule({
      id: 'rul_exp',
      rule_kind: 'FIXED_EXPENSE',
      tx_type: 'EXPENSE',
      title: 'Điện nước',
      payer_member_id: 'm_exited',
      split_mode: 'EQUAL',
    });
    store.set('workspaces/ws_1/recurring_rules/rul_exp', expRule as unknown as Record<string, unknown>);
    store.set('workspaces/ws_1', ws as unknown as Record<string, unknown>);

    await executeRecurringRule({
      workspace: ws,
      cycle: cyc,
      rule: expRule,
      members: [owner, exitedPayer],
      actor: owner,
    });
    const txs = getCollectionDocs('workspaces/ws_1/transactions');
    expect(txs).toHaveLength(1);
    expect(txs[0].data.payer_member_id).toBe(SYSTEM_POOL_ID);

    // ORG approval_required + OWNER FIXED_EXPENSE creates PENDING transaction with clear summary
    const orgWs = makeWorkspace({
      mode: 'ORGANIZATION',
      approval_required: true,
    });
    store.set('workspaces/ws_1', orgWs as unknown as Record<string, unknown>);
    const orgRule = makeRule({
      id: 'rul_org',
      rule_kind: 'FIXED_EXPENSE',
      tx_type: 'EXPENSE',
      title: 'Văn phòng phẩm',
      split_mode: 'NONE',
    });
    store.set('workspaces/ws_1/recurring_rules/rul_org', orgRule as unknown as Record<string, unknown>);

    const orgRes = await executeRecurringRule({
      workspace: orgWs,
      cycle: cyc,
      rule: orgRule,
      members: [owner],
      actor: owner,
    });
    expect(orgRes.txStatus).toBe('PENDING');
    expect(orgRes.summary).toMatch(/chờ phê duyệt|pending approval/i);
  });

  it('mergeVirtualMemberIntoReal reassigns recurring_rules.payer_member_id to the real member', async () => {
    const ws = makeWorkspace();
    const owner = makeMember('m_owner');
    const virtualM = makeMember('m_virtual', { display_name: 'Bình (ảo)', member_kind: 'VIRTUAL_INDIVIDUAL', user_id: '' });
    const realM = makeMember('m_real', { display_name: 'Bình', member_kind: 'REAL', user_id: 'u_m2' });
    const rule = makeRule({ id: 'rul_p', rule_kind: 'FIXED_EXPENSE', tx_type: 'EXPENSE', payer_member_id: 'm_virtual' });

    store.set('workspaces/ws_1', ws as unknown as Record<string, unknown>);
    store.set('workspaces/ws_1/members/m_virtual', virtualM as unknown as Record<string, unknown>);
    store.set('workspaces/ws_1/members/m_real', realM as unknown as Record<string, unknown>);
    store.set('workspaces/ws_1/recurring_rules/rul_p', rule as unknown as Record<string, unknown>);

    await mergeVirtualMemberIntoReal({
      workspaceId: ws.id,
      sourceMember: virtualM,
      targetMember: realM,
      contributionRequests: [],
      settlementItems: [],
      recurringRules: [rule],
      actor: owner,
    });

    const updatedRule = store.get('workspaces/ws_1/recurring_rules/rul_p') as unknown as RecurringRule;
    expect(updatedRule.payer_member_id).toBe('m_real');
  });
});

describe('RecurringRulesView UI behaviors', () => {
  it('preserves day_of_period=31 on Feb-28 inline edit and resets create state cleanly across workspace switch', async () => {
    const ws1 = makeWorkspace({ id: 'ws_1', name: 'Club 1' });
    const ws2 = makeWorkspace({ id: 'ws_2', name: 'Club 2' });
    const cyc = makeCycle();
    const owner = makeMember('m_owner');
    const day31Rule = makeRule({
      id: 'rul_31',
      title: 'Thu cuối tháng',
      day_of_period: 31,
      next_run_at: '2026-02-28',
    });
    store.set('workspaces/ws_1/recurring_rules/rul_31', day31Rule as unknown as Record<string, unknown>);

    const onToast = vi.fn();
    const { rerender } = render(
      <>
        <ConfirmHost />
        <RecurringRulesView
          workspace={ws1}
          cycle={cyc}
          rules={[day31Rule]}
          members={[owner]}
          funds={[makeFund()]}
          accounts={[makeAccount()]}
          actorMember={owner}
          lang="vi"
          onToast={onToast}
        />
      </>,
    );

    fireEvent.click(screen.getByRole('button', { name: /Tạo lịch/ }));
    expect(screen.getByPlaceholderText(/Thu quỹ tháng/)).toBeTruthy();

    rerender(
      <>
        <ConfirmHost />
        <RecurringRulesView
          workspace={ws2}
          cycle={makeCycle({ workspace_id: 'ws_2' })}
          rules={[]}
          members={[owner]}
          funds={[makeFund()]}
          accounts={[makeAccount()]}
          actorMember={owner}
          lang="vi"
          onToast={onToast}
        />
      </>,
    );
    expect(screen.queryByPlaceholderText(/Thu quỹ tháng/)).toBeNull();

    rerender(
      <>
        <ConfirmHost />
        <RecurringRulesView
          workspace={ws1}
          cycle={cyc}
          rules={[day31Rule]}
          members={[owner]}
          funds={[makeFund()]}
          accounts={[makeAccount()]}
          actorMember={owner}
          lang="vi"
          onToast={onToast}
        />
      </>,
    );

    fireEvent.click(screen.getByTitle('Sửa lịch'));
    const titleInput = screen.getByDisplayValue('Thu cuối tháng');
    fireEvent.change(titleInput, { target: { value: 'Thu cuối tháng mới' } });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu' }));

    await waitFor(() => {
      const saved = store.get('workspaces/ws_1/recurring_rules/rul_31') as unknown as RecurringRule;
      expect(saved.title).toBe('Thu cuối tháng mới');
      expect(saved.day_of_period).toBe(31);
    });
  });

  it('disables Run on paused rules, confirms early/delete actions, and shows post-run callout CTAs', async () => {
    const ws = makeWorkspace();
    const cyc = makeCycle();
    const owner = makeMember('m_owner');
    const m2 = makeMember('m_2', { display_name: 'Bình' });
    const pausedRule = makeRule({ id: 'rul_paused', title: 'Lịch tạm dừng', is_active: false });
    const todayIso = getLocalTodayIso();
    const soonDt = new Date(`${todayIso}T00:00:00`);
    soonDt.setDate(soonDt.getDate() + 10);
    const soonIso = `${soonDt.getFullYear()}-${String(soonDt.getMonth() + 1).padStart(2, '0')}-${String(soonDt.getDate()).padStart(2, '0')}`;
    const futureRule = makeRule({
      id: 'rul_future',
      title: 'Thu quỹ kỳ tới',
      is_active: true,
      cadence: 'MONTHLY',
      day_of_period: soonDt.getDate(),
      next_run_at: soonIso,
      last_run_at: '',
    });
    const runAheadRule = makeRule({
      id: 'rul_ahead',
      title: 'Đã chạy trước',
      is_active: true,
      cadence: 'MONTHLY',
      day_of_period: 5,
      next_run_at: '2099-01-05',
      last_run_at: todayIso,
    });
    store.set('workspaces/ws_1/recurring_rules/rul_paused', pausedRule as unknown as Record<string, unknown>);
    store.set('workspaces/ws_1/recurring_rules/rul_future', futureRule as unknown as Record<string, unknown>);
    store.set('workspaces/ws_1/recurring_rules/rul_ahead', runAheadRule as unknown as Record<string, unknown>);

    const onToast = vi.fn();
    const onNavigate = vi.fn();
    const onOpenShareSheet = vi.fn();

    render(
      <>
        <ConfirmHost />
        <RecurringRulesView
          workspace={ws}
          cycle={cyc}
          rules={[pausedRule, futureRule, runAheadRule]}
          members={[owner, m2]}
          funds={[makeFund()]}
          accounts={[makeAccount()]}
          actorMember={owner}
          lang="vi"
          onToast={onToast}
          onNavigate={onNavigate}
          onOpenShareSheet={onOpenShareSheet}
        />
      </>,
    );

    const runButtons = screen.getAllByRole('button', { name: /Chạy|Đã chạy/ });
    expect((runButtons[0] as HTMLButtonElement).disabled).toBe(true);
    expect((runButtons[1] as HTMLButtonElement).disabled).toBe(false);
    expect(runButtons[1].textContent).toContain('Chạy sớm');
    expect((runButtons[2] as HTMLButtonElement).disabled).toBe(true);
    expect(runButtons[2].textContent).toContain('Đã chạy');

    fireEvent.click(runButtons[1]);
    const earlyDialog = await screen.findByRole('alertdialog');
    expect(within(earlyDialog).getByText(/chưa đến hạn/i)).toBeTruthy();
    fireEvent.click(within(earlyDialog).getByRole('button', { name: 'Chạy sớm' }));

    await waitFor(() => {
      expect(screen.getByText(/Đã phát hành 2 phiếu thu/)).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: /Mở Thu quỹ & Sao kê/ }));
    expect(onNavigate).toHaveBeenCalledWith('collections');

    fireEvent.click(screen.getByRole('button', { name: /Nhắc đóng quỹ/ }));
    expect(onOpenShareSheet).toHaveBeenCalledWith({ scenario: 'reminder' });

    const deleteButtons = screen.getAllByTitle('Xóa');
    fireEvent.click(deleteButtons[0]);
    const delDialog = await screen.findByRole('alertdialog');
    fireEvent.click(within(delDialog).getByRole('button', { name: 'Xóa' }));

    await waitFor(() => {
      expect(store.has('workspaces/ws_1/recurring_rules/rul_paused')).toBe(false);
    });
  });
});

describe('Run-ahead limit, dedupe, and unpaid contribution carry-over', () => {
  it('blocks running more than 1 period ahead, blocks PER_CYCLE repeat, and dedupes requests by period', async () => {
    const ws = makeWorkspace();
    const cyc = makeCycle();
    const owner = makeMember('m_owner');
    const m2 = makeMember('m_2', { display_name: 'Bình' });
    const todayIso = getLocalTodayIso();

    const aheadRule = makeRule({
      id: 'rul_ahead_1',
      title: 'Quỹ tháng',
      cadence: 'MONTHLY',
      day_of_period: 5,
      next_run_at: '2099-01-05',
    });
    expect(isRecurringRuleRunAhead(aheadRule, todayIso, cyc)).toBe(true);
    await expect(
      executeRecurringRule({
        workspace: ws,
        cycle: cyc,
        rule: aheadRule,
        members: [owner, m2],
        actor: owner,
      }),
    ).rejects.toThrow(/tối đa 1 kỳ/);

    const perCycleRule = makeRule({
      id: 'rul_pc',
      title: 'Phí đầu kỳ',
      cadence: 'PER_CYCLE',
      last_run_cycle_id: cyc.id,
      next_run_at: todayIso,
    });
    expect(isRecurringRuleRunAhead(perCycleRule, todayIso, cyc)).toBe(true);
    await expect(
      executeRecurringRule({
        workspace: ws,
        cycle: cyc,
        rule: perCycleRule,
        members: [owner, m2],
        actor: owner,
      }),
    ).rejects.toThrow(/đã chạy trong kỳ quỹ này/);

    // Dedupe: owner already has a request for this rule & period, only m2 gets a new one
    const dueRule = makeRule({
      id: 'rul_dedupe',
      title: 'Quỹ định kỳ',
      cadence: 'MONTHLY',
      day_of_period: 5,
      next_run_at: todayIso,
    });
    store.set('workspaces/ws_1/recurring_rules/rul_dedupe', dueRule as unknown as Record<string, unknown>);
    const existingOwnerReq = makeReq({
      id: 'req_existing',
      member_id: 'm_owner',
      recurring_rule_id: 'rul_dedupe',
      recurring_period_key: todayIso,
    });

    const res = await executeRecurringRule({
      workspace: ws,
      cycle: cyc,
      rule: dueRule,
      members: [owner, m2],
      funds: [makeFund()],
      accounts: [makeAccount()],
      existingContributionRequests: [existingOwnerReq],
      actor: owner,
    });
    expect(res.createdCount).toBe(1);
    const createdReqs = Array.from(store.entries())
      .filter(([k]) => k.startsWith('workspaces/ws_1/contribution_requests/'))
      .map(([, v]) => v as unknown as ContributionRequest);
    expect(createdReqs).toHaveLength(1);
    expect(createdReqs[0].member_id).toBe('m_2');
    expect(createdReqs[0].recurring_rule_id).toBe('rul_dedupe');
    expect(createdReqs[0].recurring_period_key).toBe(todayIso);
  });

  it('carries unpaid and partial contribution requests to the next cycle on rollover and createNewCycle', async () => {
    const ws = makeWorkspace();
    const cyc1 = makeCycle({ id: 'cyc_1', name: 'Tháng 11', code: 'T11', status: 'OPEN' });
    const owner = makeMember('m_owner');
    const m2 = makeMember('m_2', { display_name: 'Bình' });

    const unpaidReq = makeReq({
      id: 'req_unpaid',
      cycle_id: 'cyc_1',
      member_id: 'm_2',
      reference_code: 'T11 D1 M02',
      expected_amount: 300000,
      paid_amount: 0,
      status: 'UNPAID',
    });
    const partialReq = makeReq({
      id: 'req_partial',
      cycle_id: 'cyc_1',
      member_id: 'm_owner',
      reference_code: 'T11 D1 M01',
      expected_amount: 300000,
      paid_amount: 100000,
      status: 'PARTIAL',
    });
    const paidReq = makeReq({
      id: 'req_paid',
      cycle_id: 'cyc_1',
      member_id: 'm_owner',
      reference_code: 'T11 D2 M01',
      expected_amount: 200000,
      paid_amount: 200000,
      status: 'PAID',
    });

    expect(selectCarryableContributionRequests([unpaidReq, partialReq, paidReq], 'cyc_2').map((r) => r.id)).toEqual([
      'req_unpaid',
      'req_partial',
    ]);

    store.set('workspaces/ws_1/cycles/cyc_1', cyc1 as unknown as Record<string, unknown>);
    store.set('workspaces/ws_1/contribution_requests/req_unpaid', unpaidReq as unknown as Record<string, unknown>);
    store.set('workspaces/ws_1/contribution_requests/req_partial', partialReq as unknown as Record<string, unknown>);
    store.set('workspaces/ws_1/contribution_requests/req_paid', paidReq as unknown as Record<string, unknown>);

    const cyc2 = await executeInterCycleRollover({
      workspace: ws,
      sourceCycle: cyc1,
      nextCycleName: 'Tháng 12',
      nextCycleCode: 'T12',
      rolloverMode: 'FULL_ROLLOVER',
      exitingMemberIds: [],
      members: [owner, m2],
      transactions: [],
      settlementItems: [],
      defaultFundId: 'f_1',
      defaultAccountId: 'a_1',
      actor: owner,
      contributionRequests: [unpaidReq, partialReq, paidReq],
    });

    const carriedUnpaid = store.get('workspaces/ws_1/contribution_requests/req_unpaid') as unknown as ContributionRequest;
    const carriedPartial = store.get('workspaces/ws_1/contribution_requests/req_partial') as unknown as ContributionRequest;
    const stayedPaid = store.get('workspaces/ws_1/contribution_requests/req_paid') as unknown as ContributionRequest;

    expect(carriedUnpaid.cycle_id).toBe(cyc2.id);
    expect(carriedUnpaid.carried_from_cycle_id).toBe('cyc_1');
    expect(carriedUnpaid.reference_code).toBe('T11 D1 M02');
    expect(carriedPartial.cycle_id).toBe(cyc2.id);
    expect(carriedPartial.carried_from_cycle_id).toBe('cyc_1');
    expect(stayedPaid.cycle_id).toBe('cyc_1');

    // Also test createNewCycle carrying orphan unpaid requests from closed cycles
    store.set('workspaces/ws_1/cycles/' + cyc2.id, { ...cyc2, status: 'CLOSED' } as unknown as Record<string, unknown>);
    const cyc3 = await createNewCycle({
      workspace: ws,
      name: 'Tháng 01',
      code: 'T01',
      settlementMode: 'POOL_ONLY',
      rolloverMode: 'FULL_ROLLOVER',
      openingPoolBalance: 0,
      sourceCycleId: cyc2.id,
      actor: owner,
    });
    const carriedToCyc3 = store.get('workspaces/ws_1/contribution_requests/req_unpaid') as unknown as ContributionRequest;
    expect(carriedToCyc3.cycle_id).toBe(cyc3.id);
    // Preserves original origin cycle id
    expect(carriedToCyc3.carried_from_cycle_id).toBe('cyc_1');
  });
});

