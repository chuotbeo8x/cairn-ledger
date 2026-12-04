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

import { buildLedgerWorkbook } from '../src/core/exportEngine.ts';
import { computeCycleMetrics, computeSettlementPlan } from '../src/core/ledgerMath.ts';
import { assertFundPermissionForAction } from '../src/services/ledgerService.ts';
import {
  Cycle,
  Fund,
  FundPermission,
  LedgerTransaction,
  PaymentAccount,
  SYSTEM_POOL_ID,
  Workspace,
  WorkspaceMember,
} from '../src/types/ledger.ts';

const baseWs: Workspace = {
  id: 'ws_1',
  name: 'Công ty ABC',
  mode: 'ORGANIZATION',
  base_currency: 'VND',
  approval_required: true,
  default_settlement_mode: 'POOL_ONLY',
  default_rollover_mode: 'FULL_ROLLOVER',
  owner_uid: 'u_owner',
  member_uids: ['u_owner', 'u_mem', 'u_app'],
  member_roles: {
    u_owner: 'OWNER',
    u_mem: 'MEMBER',
    u_app: 'APPROVER',
  },
  next_server_seq: 1,
  last_claimed_member_id: '',
  archived: false,
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:00.000Z',
};

const cycle: Cycle = {
  id: 'cyc_1',
  workspace_id: 'ws_1',
  name: 'Tháng 12/2026',
  code: 'CK-202612',
  status: 'OPEN',
  settlement_mode: 'POOL_ONLY',
  rollover_mode: 'FULL_ROLLOVER',
  public_token: 'pub_tok_123456',
  privacy_masked: true,
  opening_pool_balance: 0,
  source_cycle_id: '',
  start_date: '2026-12-01',
  end_date: '2026-12-31',
  closed_at: '',
  created_at: '2026-12-01T00:00:00.000Z',
};

function makeMember(id: string, uid: string, role: WorkspaceMember['base_role']): WorkspaceMember {
  return {
    id,
    workspace_id: 'ws_1',
    user_id: uid,
    display_name: id,
    member_kind: 'REAL',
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
    created_at: '2026-01-01T00:00:00.000Z',
  };
}

function makeTx(id: string, overrides: Partial<LedgerTransaction>): LedgerTransaction {
  return {
    id,
    workspace_id: 'ws_1',
    cycle_id: 'cyc_1',
    server_seq: 1,
    tx_type: 'EXPENSE',
    status: 'APPROVED',
    title: 'Tx',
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
    e_invoice_tax_code: '',
    e_invoice_number: '',
    receipt_filename: '',
    created_by_uid: 'u_owner',
    created_by_member_id: 'm_owner',
    approved_by_member_id: 'm_owner',
    occurred_at: '2026-12-01',
    created_at: '2026-12-01T00:00:00.000Z',
    updated_at: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('SEC-01 fund_permissions enforcement', () => {
  const owner = makeMember('m_owner', 'u_owner', 'OWNER');
  const member = makeMember('m_mem', 'u_mem', 'MEMBER');
  const approver = makeMember('m_app', 'u_app', 'APPROVER');

  const perms: FundPermission[] = [
    { id: 'f_view_m_mem', workspace_id: 'ws_1', fund_id: 'f_view', member_id: 'm_mem', role: 'VIEWER', created_at: '' },
    { id: 'f_contrib_m_mem', workspace_id: 'ws_1', fund_id: 'f_contrib', member_id: 'm_mem', role: 'CONTRIBUTOR', created_at: '' },
    { id: 'f_app_m_mem', workspace_id: 'ws_1', fund_id: 'f_app', member_id: 'm_mem', role: 'APPROVER', created_at: '' },
    { id: 'f_view_m_app', workspace_id: 'ws_1', fund_id: 'f_view', member_id: 'm_app', role: 'VIEWER', created_at: '' },
  ];

  it('blocks VIEWER fund members from creating or approving while letting OWNER/ADMIN through', () => {
    expect(() =>
      assertFundPermissionForAction({
        workspace: baseWs,
        actorMember: owner,
        fundId: 'f_view',
        txType: 'EXPENSE',
        fundPermissions: perms,
        action: 'CREATE',
      }),
    ).not.toThrow();

    expect(() =>
      assertFundPermissionForAction({
        workspace: baseWs,
        actorMember: member,
        fundId: 'f_view',
        txType: 'EXPENSE',
        fundPermissions: perms,
        action: 'CREATE',
      }),
    ).toThrow(/VIEWER/);
  });

  it('restricts CONTRIBUTOR to CONTRIBUTION/EXPENSE/REFUND and honors fund APPROVER overrides', () => {
    expect(() =>
      assertFundPermissionForAction({
        workspace: baseWs,
        actorMember: member,
        fundId: 'f_contrib',
        txType: 'ADVANCE',
        fundPermissions: perms,
        action: 'CREATE',
      }),
    ).toThrow(/Người đóng góp/);

    expect(() =>
      assertFundPermissionForAction({
        workspace: baseWs,
        actorMember: member,
        fundId: 'f_app',
        txType: 'EXPENSE',
        fundPermissions: perms,
        action: 'APPROVE',
      }),
    ).not.toThrow();

    expect(() =>
      assertFundPermissionForAction({
        workspace: baseWs,
        actorMember: approver,
        fundId: 'f_view',
        txType: 'EXPENSE',
        fundPermissions: perms,
        action: 'APPROVE',
      }),
    ).toThrow(/không có quyền phê duyệt/);
  });
});

describe('ACC-08 buildLedgerWorkbook Sheet 1 SUMIFS & Sheet 2 classification', () => {
  it('uses SUMIFS filtering APPROVED status and accounting group column N', async () => {
    const { default: ExcelJS } = await import('exceljs');
    const members = [makeMember('m_owner', 'u_owner', 'OWNER')];
    const funds: Fund[] = [
      { id: 'f1', workspace_id: 'ws_1', name: 'Quỹ chính', code: 'MAIN', budget_cap: 0, sub_group_id: '', is_active: true, created_at: '' },
    ];
    const accounts: PaymentAccount[] = [
      { id: 'a1', workspace_id: 'ws_1', name: 'Bank', account_type: 'BANK', bank_bin: '970436', bank_name: 'VCB', account_number: '1234', account_holder: 'AN', opening_balance: 0, currency: 'VND', created_at: '' },
    ];
    const txs: LedgerTransaction[] = [
      makeTx('tx_in', { server_seq: 1, tx_type: 'CONTRIBUTION', payer_member_id: 'm_owner', base_amount: 500_000 }),
      makeTx('tx_in_ref', { server_seq: 2, tx_type: 'REFUND', payer_member_id: 'm_owner', parent_transaction_id: 'tx_in', base_amount: 100_000 }),
      makeTx('tx_exp', { server_seq: 3, tx_type: 'EXPENSE', base_amount: 200_000 }),
      makeTx('tx_settle_adv', { server_seq: 4, tx_type: 'SETTLE_ADVANCE', payer_member_id: 'm_owner', base_amount: 50_000 }),
      makeTx('tx_exp_ref', { server_seq: 5, tx_type: 'REFUND', parent_transaction_id: 'tx_exp', base_amount: 30_000 }),
      makeTx('tx_pending', { server_seq: 6, status: 'PENDING', tx_type: 'CONTRIBUTION', base_amount: 999_000 }),
      makeTx('tx_rejected', { server_seq: 7, status: 'REJECTED', tx_type: 'EXPENSE', base_amount: 888_000 }),
    ];

    const metrics = computeCycleMetrics(cycle, members, txs);
    const transfers = computeSettlementPlan({
      positions: metrics.member_positions,
      poolBalance: metrics.pool_balance,
      algorithm: 'POOL_SETTLEMENT',
      billingMode: 'SEPARATE',
    });

    const result = await buildLedgerWorkbook({
      workspace: baseWs,
      cycle,
      members,
      funds,
      accounts,
      transactions: txs,
      metrics,
      transfers,
      lang: 'vi',
    });

    const loaded = new ExcelJS.Workbook();
    await loaded.xlsx.load(result.uint8.buffer as ArrayBuffer);

    const ws1 = loaded.getWorksheet('1_TongQuan')!;
    const contribFormulaCell = ws1.getCell('B8').value as { formula?: string };
    const expenseFormulaCell = ws1.getCell('B9').value as { formula?: string };

    expect(contribFormulaCell.formula).toContain('SUMIFS(');
    expect(contribFormulaCell.formula).toContain('"APPROVED"');
    expect(contribFormulaCell.formula).toContain('"CONTRIBUTION_REFUND"');

    expect(expenseFormulaCell.formula).toContain('SUMIFS(');
    expect(expenseFormulaCell.formula).toContain('"SETTLE_ADVANCE"');
    expect(expenseFormulaCell.formula).toContain('"EXPENSE_REFUND"');

    const ws2 = loaded.getWorksheet('2_SoCaiGiaoDich')!;
    expect(ws2.getCell('N1').value).toBe('Nhóm hạch toán');
    expect(ws2.getCell('N3').value).toBe('CONTRIBUTION_REFUND');
    expect(ws2.getCell('N6').value).toBe('EXPENSE_REFUND');
  }, 30_000);
});
