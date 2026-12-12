// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { parseVietnameseEInvoiceXml } from '../src/core/exportEngine.ts';
import { groupTransactionsByDate } from '../src/core/ledgerDateGroups.ts';
import {
  calculateSplits,
  classifyCashBookEntry,
  computeBaseAmount,
  computeCycleMetrics,
  computeFundAndAccountBalances,
  computeSettlementPlan,
  evaluateCyclePreFlightGuards,
} from '../src/core/ledgerMath.ts';
import { parseQuickEntry } from '../src/core/quickEntryParser.ts';
import {
  Cycle,
  Fund,
  LedgerTransaction,
  PaymentAccount,
  SYSTEM_POOL_ID,
  WorkspaceMember,
} from '../src/types/ledger.ts';

function makeMember(id: string, name: string, overrides: Partial<WorkspaceMember> = {}): WorkspaceMember {
  return {
    id,
    workspace_id: 'ws_wave3',
    user_id: `uid_${id}`,
    display_name: name,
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
    created_at: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeTx(overrides: Partial<LedgerTransaction>): LedgerTransaction {
  return {
    id: 'tx_1',
    workspace_id: 'ws_wave3',
    cycle_id: 'cyc_1',
    server_seq: 1,
    tx_type: 'EXPENSE',
    status: 'APPROVED',
    title: 'Sample Tx',
    notes: '',
    payer_member_id: SYSTEM_POOL_ID,
    fund_id: 'fnd_1',
    to_fund_id: '',
    payment_account_id: 'acc_1',
    to_payment_account_id: '',
    original_amount: 100_000,
    original_currency: 'VND',
    exchange_rate: 1,
    base_amount: 100_000,
    split_mode: 'EQUAL',
    splits: [],
    parent_transaction_id: '',
    transfer_tag: '',
    e_invoice_tax_code: '',
    e_invoice_number: '',
    receipt_filename: '',
    created_by_uid: 'uid_m1',
    created_by_member_id: 'm1',
    approved_by_member_id: 'm1',
    occurred_at: '2026-12-01',
    created_at: '2026-12-01T08:00:00.000Z',
    updated_at: '2026-12-01T08:00:00.000Z',
    ...overrides,
  };
}

const baseCycle: Cycle = {
  id: 'cyc_1',
  workspace_id: 'ws_wave3',
  name: 'Tháng 12',
  code: 'T12',
  status: 'OPEN',
  settlement_mode: 'POOL_ONLY',
  rollover_mode: 'FULL_ROLLOVER',
  public_token: 'pub_wave3_token',
  privacy_masked: false,
  opening_pool_balance: 0,
  source_cycle_id: '',
  start_date: '2026-12-01',
  end_date: '',
  closed_at: '',
  created_at: '2026-12-01T00:00:00.000Z',
};

describe('Wave 3 (P2) accounting, parser, and pre-flight regressions', () => {
  it('ACC-13 & ACC-16: preserves foreign-currency cents in computeBaseAmount and large-amount split rounding', () => {
    expect(computeBaseAmount(12.5, 25_000)).toBe(312_500);

    const large = calculateSplits({
      baseAmount: 10_000_000_000,
      mode: 'WEIGHTED',
      payerMemberId: SYSTEM_POOL_ID,
      beneficiaries: [
        { member_id: 'm1', weight: 0.3 },
        { member_id: 'm2', weight: 0.7 },
      ],
    });
    expect(large.error).toBeNull();
    expect(large.splits.map((s) => s.amount)).toEqual([3_000_000_000, 7_000_000_000]);
  });

  it('BIZ-05: parses compound Vietnamese words and avoids year tokens when explicit amount exists', () => {
    expect(parseQuickEntry('hai triệu năm mươi nghìn tiền phòng')).toEqual({
      amount: 2_050_000,
      title: 'tiền phòng',
      detectedType: undefined,
    });

    expect(parseQuickEntry('2026 trà sữa 50k')).toEqual({
      amount: 50_000,
      title: '2026 trà sữa',
      detectedType: undefined,
    });
  });

  it('ACC-13 & BIZ-07: parses dot-grouped e-invoice totals and excludes PENDING from daily inflow/outflow', () => {
    const xml = `<HDon><DLHDon><NDHDon><NBan><MST>0312345678</MST><Ten>Cty ABC</Ten></NBan><TTChung><SHDon>0000123</SHDon><NLap>2026-12-01</NLap></TTChung><TToan><TgTTTBSo>1.500.000</TgTTTBSo></TToan></NDHDon></DLHDon></HDon>`;
    const parsed = parseVietnameseEInvoiceXml(xml);
    expect(parsed.totalAmount).toBe(1_500_000);

    const groups = groupTransactionsByDate(
      [
        makeTx({ id: 'a', tx_type: 'EXPENSE', status: 'APPROVED', base_amount: 100_000, occurred_at: '2026-12-01' }),
        makeTx({ id: 'p', tx_type: 'EXPENSE', status: 'PENDING', base_amount: 900_000, occurred_at: '2026-12-01' }),
      ],
      (tx) => tx.tx_type === 'CONTRIBUTION',
      'vi',
    );
    expect(groups).toHaveLength(1);
    expect(groups[0].outflow).toBe(100_000);
    expect(groups[0].pendingCount).toBe(1);
  });

  it('ACC-15: ROLLUP resolves merged sponsor via resolveMemberId and guards catch offline/quarantine/invariant', () => {
    const members: WorkspaceMember[] = [
      makeMember('m_old', 'Sponsor Cũ', { status: 'MERGED', merged_into_member_id: 'm_new' }),
      makeMember('m_new', 'Sponsor Mới'),
      makeMember('m_child', 'Khách', { member_kind: 'VIRTUAL_INDIVIDUAL', sponsored_by_member_id: 'm_old' }),
    ];

    const plan = computeSettlementPlan({
      positions: [
        {
          member_id: 'm_new',
          display_name: 'Sponsor Mới',
          member_kind: 'REAL',
          default_weight: 1,
          sponsored_by_member_id: '',
          contributions_paid: 200_000,
          p2p_expenses_paid: 0,
          expense_shares: 0,
          unsettled_advances: 0,
          net_position: 200_000,
        },
        {
          member_id: 'm_child',
          display_name: 'Khách',
          member_kind: 'VIRTUAL_INDIVIDUAL',
          default_weight: 1,
          sponsored_by_member_id: 'm_old',
          contributions_paid: 0,
          p2p_expenses_paid: 0,
          expense_shares: 50_000,
          unsettled_advances: 0,
          net_position: -50_000,
        },
      ],
      poolBalance: 150_000,
      algorithm: 'POOL_SETTLEMENT',
      billingMode: 'ROLLUP',
      members,
    });
    expect(plan).toHaveLength(1);
    expect(plan[0].to_member_id).toBe('m_new');
    expect(plan[0].amount).toBe(150_000);

    const guards = evaluateCyclePreFlightGuards(
      {
        pool_balance: 0,
        opening_pool_balance: 0,
        total_contributions: 0,
        total_expenses: 0,
        total_advances_outstanding: 0,
        unallocated_inflow: 0,
        unallocated_outflow: 0,
        member_positions: [],
        sum_net_positions: 100,
        invariant_diff: 100,
        unsettled_advance_txs: [],
        pending_txs: [],
        excluded_txs: [],
      },
      [],
      { offlineQueueCount: 2, quarantineCount: 1 },
    );
    expect(guards.canTransitionToSettling).toBe(false);
    expect(guards.blockers.map((b) => b.code)).toEqual([
      'OFFLINE_QUEUE',
      'SYNC_QUARANTINE',
      'INVARIANT_MISMATCH',
    ]);
  });

  it('ACC-11 & ACC-14: ADVANCE refunds restore pool/account without negative expenses, and non-settlement CARRY_OVER_OUT reversals do not inflate balances', () => {
    const members = [makeMember('m1', 'An')];
    const funds: Fund[] = [
      {
        id: 'fnd_1',
        workspace_id: 'ws_wave3',
        name: 'Quỹ chính',
        code: 'MAIN',
        budget_cap: 0,
        sub_group_id: '',
        is_active: true,
        created_at: '2026-12-01T00:00:00.000Z',
      },
    ];
    const accounts: PaymentAccount[] = [
      {
        id: 'acc_1',
        workspace_id: 'ws_wave3',
        name: 'Vietcombank',
        account_type: 'BANK',
        bank_bin: '970436',
        bank_name: 'VCB',
        account_number: '123456',
        account_holder: 'AN',
        opening_balance: 0,
        currency: 'VND',
        created_at: '2026-12-01T00:00:00.000Z',
      },
    ];

    const txs: LedgerTransaction[] = [
      makeTx({
        id: 'tx_contrib',
        tx_type: 'CONTRIBUTION',
        payer_member_id: 'm1',
        base_amount: 1_000_000,
        splits: [],
      }),
      makeTx({
        id: 'tx_adv',
        tx_type: 'ADVANCE',
        server_seq: 2,
        payer_member_id: SYSTEM_POOL_ID,
        base_amount: 400_000,
        splits: [{ member_id: 'm1', weight: 1, amount: 400_000 }],
      }),
      makeTx({
        id: 'tx_adv_refund',
        tx_type: 'REFUND',
        server_seq: 3,
        parent_transaction_id: 'tx_adv',
        notes: '[PARENT_TYPE:ADVANCE]',
        payer_member_id: SYSTEM_POOL_ID,
        base_amount: 400_000,
        splits: [{ member_id: 'm1', weight: 1, amount: 400_000 }],
      }),
      makeTx({
        id: 'tx_rollover_out',
        tx_type: 'TRANSFER',
        transfer_tag: 'CARRY_OVER_OUT',
        title: 'Chuyển số dư quỹ sang Kỳ 2',
        server_seq: 4,
        base_amount: 500_000,
      }),
      makeTx({
        id: 'tx_rollover_out_rev',
        tx_type: 'TRANSFER',
        transfer_tag: 'CARRY_OVER_OUT',
        parent_transaction_id: 'tx_rollover_out',
        title: 'Hoàn tác chuyển quỹ: Chuyển số dư quỹ sang Kỳ 2',
        server_seq: 5,
        base_amount: 500_000,
      }),
    ];

    const metrics = computeCycleMetrics(baseCycle, members, txs);
    expect(metrics.total_expenses).toBe(0);
    expect(metrics.total_advances_outstanding).toBe(0);
    expect(metrics.unsettled_advance_txs).toHaveLength(0);
    expect(metrics.pool_balance).toBe(1_000_000);
    expect(metrics.invariant_diff).toBe(0);

    const { fundBalances, accountBalances } = computeFundAndAccountBalances(funds, accounts, txs);
    expect(fundBalances.get('fnd_1')?.balance).toBe(1_000_000);
    expect(accountBalances.get('acc_1')).toBe(1_000_000);

    const byId = new Map(txs.map((t) => [t.id, t]));
    expect(classifyCashBookEntry(txs[2], byId)).toBe('IN');
    expect(classifyCashBookEntry(txs[4], byId)).toBeNull();
  });
});
