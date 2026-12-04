import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/firebase.ts', () => ({
  auth: { currentUser: null },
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
  doesTransactionRequireApproval,
  findActiveSettlementSyncTransactions,
  hasReversedSettlementSync,
  settlementItemHasLedgerEntry,
} from '../src/services/ledgerService.ts';
import {
  isFundHubNativeBackup,
  parseFundHubBackup,
  parseOldDatabase,
} from '../src/services/importService.ts';
import { getRecentClientErrors, reportClientError } from '../src/core/errorTelemetry.ts';
import {
  LedgerTransaction,
  SettlementItem,
  SYSTEM_POOL_ID,
  Workspace,
  WorkspaceMember,
} from '../src/types/ledger.ts';

function makeSettlement(id = 'stl_1'): SettlementItem {
  return {
    id,
    workspace_id: 'ws_1',
    cycle_id: 'cyc_1',
    from_member_id: 'm1',
    to_member_id: SYSTEM_POOL_ID,
    amount: 100_000,
    billing_mode: 'SEPARATE',
    algorithm: 'POOL_SETTLEMENT',
    status: 'PAID',
    reference_code: 'REF-1',
    paid_at: '2026-12-01T00:00:00.000Z',
    created_at: '2026-12-01T00:00:00.000Z',
  };
}

function makeTx(id: string, overrides: Partial<LedgerTransaction>): LedgerTransaction {
  return {
    id,
    workspace_id: 'ws_1',
    cycle_id: 'cyc_1',
    server_seq: 1,
    tx_type: 'CONTRIBUTION',
    status: 'APPROVED',
    title: 'Tx',
    notes: '',
    payer_member_id: 'm1',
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
    e_invoice_tax_code: '',
    e_invoice_number: '',
    receipt_filename: '',
    created_by_uid: 'u1',
    created_by_member_id: 'm1',
    approved_by_member_id: 'm1',
    occurred_at: '2026-12-01',
    created_at: '2026-12-01T00:00:00.000Z',
    updated_at: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('settlement sync tracking helpers', () => {
  it('detects active synced ledger transactions and marks reversed items cleanly', () => {
    const item = makeSettlement('stl_abc');
    const syncTx = makeTx('tx_sync', {
      notes: 'Xác nhận lệnh quyết toán (REF-1) [STL:stl_abc]',
    });

    expect(settlementItemHasLedgerEntry(item, [syncTx])).toBe(true);
    expect(findActiveSettlementSyncTransactions(item, [syncTx])).toHaveLength(1);
    expect(hasReversedSettlementSync(item, [syncTx])).toBe(false);

    const reversalTx = makeTx('tx_rev', {
      tx_type: 'REFUND',
      parent_transaction_id: 'tx_sync',
      notes: 'REVERSAL [UNDO_STL:stl_abc]',
    });

    expect(findActiveSettlementSyncTransactions(item, [syncTx, reversalTx])).toHaveLength(0);
    expect(hasReversedSettlementSync(item, [syncTx, reversalTx])).toBe(true);
  });
});

describe('doesTransactionRequireApproval', () => {
  const baseWs: Workspace = {
    id: 'ws_1',
    name: 'Group Fund',
    mode: 'GROUP',
    base_currency: 'VND',
    approval_required: true,
    default_settlement_mode: 'POOL_ONLY',
    default_rollover_mode: 'FULL_ROLLOVER',
    owner_uid: 'u_owner',
    member_uids: ['u_owner', 'u_mem'],
    next_server_seq: 1,
    last_claimed_member_id: '',
    archived: false,
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
  };

  const memberActor: WorkspaceMember = {
    id: 'm_mem',
    workspace_id: 'ws_1',
    user_id: 'u_mem',
    display_name: 'Member',
    member_kind: 'REAL',
    base_role: 'MEMBER',
    default_weight: 1,
    sponsored_by_member_id: '',
    sub_group_id: '',
    claim_token: '',
    status: 'ACTIVE',
    merged_into_member_id: '',
    payment_bank_bin: '',
    payment_account_no: '',
    payment_account_name: '',
    created_at: '2026-01-01T00:00:00.000Z',
  };

  const adminActor: WorkspaceMember = { ...memberActor, id: 'm_admin', base_role: 'ADMIN' };

  it('requires approval for non-admin writers in governed workspaces and auto-approves ADMIN in GROUP mode', () => {
    expect(
      doesTransactionRequireApproval({
        workspace: baseWs,
        actorMember: memberActor,
        txType: 'EXPENSE',
      }),
    ).toBe(true);

    expect(
      doesTransactionRequireApproval({
        workspace: baseWs,
        actorMember: adminActor,
        txType: 'EXPENSE',
      }),
    ).toBe(false);

    expect(
      doesTransactionRequireApproval({
        workspace: { ...baseWs, mode: 'ORGANIZATION' },
        actorMember: adminActor,
        txType: 'EXPENSE',
      }),
    ).toBe(true);
  });
});

describe('importService database inspection', () => {
  it('parses legacy fund database summaries accurately', () => {
    const legacy = {
      funds: {
        f_team: {
          name: 'Quỹ Team',
          currency: 'VND',
          _subcollections: {
            members: { m1: { name: 'An', role: 'admin', isGuest: false } },
            expenses: { e1: { amount: 120_000, date: '2026-10-01' } },
            transactions: { t1: { type: 'expense', amount: 120_000, date: '2026-10-02' } },
            settlements: {},
            contributions: { c1: { amount: 300_000, date: '2026-10-02' } },
          },
        },
      },
    };
    const parsed = parseOldDatabase(legacy);
    expect(parsed.funds).toHaveLength(1);
    expect(parsed.funds[0]).toMatchObject({
      id: 'f_team',
      name: 'Quỹ Team',
      memberCount: 1,
      expenseCount: 1,
      transactionCount: 1,
      totalExpenseAmount: 120_000,
      totalContributionAmount: 300_000,
    });
  });

  it('recognizes and inspects FundHub native backup payloads', () => {
    const backup = {
      schema: 'fundhub.system.backup.v1',
      exported_at: '2026-12-01T00:00:00.000Z',
      workspaces: [
        {
          workspace: {
            id: 'ws_1',
            name: 'Đồng Khởi',
            mode: 'GROUP',
            base_currency: 'VND',
            archived: false,
          },
          data: {
            members: [{ id: 'm1', display_name: 'Giáp' }],
            cycles: [{ id: 'c1', name: 'Tháng 11', status: 'OPEN' }],
            transactions: [{ id: 'tx1', tx_type: 'EXPENSE', status: 'APPROVED', base_amount: 50_000 }],
            funds: [{ id: 'f1', name: 'Quỹ chung' }],
            accounts: [{ id: 'a1', name: 'Tiền mặt' }],
          },
        },
      ],
    };
    expect(isFundHubNativeBackup(backup)).toBe(true);
    const inspected = parseFundHubBackup(backup);
    expect(inspected.workspaces).toHaveLength(1);
    expect(inspected.workspaces[0]).toMatchObject({
      id: 'ws_1',
      name: 'Đồng Khởi',
      memberCount: 1,
      cycleCount: 1,
      transactionCount: 1,
      totalExpenseAmount: 50_000,
    });
  });
});

describe('errorTelemetry sanitization', () => {
  it('redacts emails and long secret tokens before storing records', () => {
    const rec = reportClientError(
      'Firestore',
      new Error('Failed for alice@example.com with token abcdefghijklmnopqrstuvwxyz123456'),
      { operationType: 'update', code: 'permission-denied' },
    );
    expect(rec.message).not.toContain('alice@example.com');
    expect(rec.message).not.toContain('abcdefghijklmnopqrstuvwxyz123456');
    expect(rec.message).toContain('[redacted-email]');
    expect(rec.message).toContain('[redacted-token]');
    expect(getRecentClientErrors().some((item) => item.id === rec.id)).toBe(true);
  });
});
