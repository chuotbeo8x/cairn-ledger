import { describe, expect, it } from 'vitest';
import {
  allocateProportionalExact,
  calculateSplits,
  classifyCashBookEntry,
  computeCycleMetrics,
  computeFundAndAccountBalances,
  computeSettlementPlan,
  createMemberIdResolver,
  evaluateCyclePreFlightGuards,
  generateCycleCodeFromName,
  maskAccountNumber,
  matchesReferenceCodeToken,
  parseLocalizedAmount,
  suggestNextCycleInfo,
} from '../src/core/ledgerMath.ts';
import {
  Cycle,
  Fund,
  LedgerTransaction,
  PaymentAccount,
  SYSTEM_POOL_ID,
  WorkspaceMember,
} from '../src/types/ledger.ts';
import { poolShortfallAfter } from '../src/core/poolOverdraft.ts';

function makeMember(id: string, name: string, overrides: Partial<WorkspaceMember> = {}): WorkspaceMember {
  return {
    id,
    workspace_id: 'ws_1',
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
    created_at: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeCycle(id = 'cyc_1', overrides: Partial<Cycle> = {}): Cycle {
  return {
    id,
    workspace_id: 'ws_1',
    name: 'Chu kỳ Tháng 11/2026',
    code: 'CK-202611',
    status: 'OPEN',
    settlement_mode: 'POOL_ONLY',
    rollover_mode: 'FULL_ROLLOVER',
    public_token: 'pub_1',
    privacy_masked: false,
    opening_pool_balance: 0,
    source_cycle_id: '',
    start_date: '2026-11-01',
    end_date: '2026-11-30',
    closed_at: '',
    created_at: '2026-11-01T00:00:00.000Z',
    ...overrides,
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
    title: 'Test Tx',
    notes: '',
    payer_member_id: SYSTEM_POOL_ID,
    fund_id: 'fund_1',
    to_fund_id: '',
    payment_account_id: 'acc_1',
    to_payment_account_id: '',
    original_amount: 0,
    original_currency: 'VND',
    exchange_rate: 1,
    base_amount: 0,
    split_mode: 'EQUAL',
    splits: [],
    parent_transaction_id: '',
    transfer_tag: '',
    e_invoice_tax_code: '',
    e_invoice_number: '',
    receipt_filename: '',
    created_by_uid: 'uid_1',
    created_by_member_id: 'm1',
    approved_by_member_id: 'm1',
    occurred_at: '2026-11-10',
    created_at: '2026-11-10T00:00:00.000Z',
    updated_at: '2026-11-10T00:00:00.000Z',
    ...overrides,
  };
}

describe('calculateSplits', () => {
  it('splits EQUAL amounts so the parts add up exactly, giving the leftover dong to one person', () => {
    const res = calculateSplits({
      baseAmount: 100,
      mode: 'EQUAL',
      payerMemberId: SYSTEM_POOL_ID,
      beneficiaries: [{ member_id: 'm1' }, { member_id: 'm2' }, { member_id: 'm3' }],
    });
    expect(res.error).toBeNull();
    expect(res.splits.map((s) => s.amount)).toEqual([34, 33, 33]);
    expect(res.splits.reduce((sum, s) => sum + s.amount, 0)).toBe(100);
    expect(res.remainderAssignedTo).toBe('m1');
    expect(res.remainderAmount).toBe(1);
  });

  it('gives the leftover to the payer first when the payer shares the bill', () => {
    const res = calculateSplits({
      baseAmount: 100_000,
      mode: 'EQUAL',
      payerMemberId: 'm3',
      beneficiaries: [{ member_id: 'm1' }, { member_id: 'm2' }, { member_id: 'm3' }],
    });
    expect(res.splits.map((s) => s.amount)).toEqual([33_333, 33_333, 33_334]);
    expect(res.remainderAssignedTo).toBe('m3');
    expect(res.remainderAmount).toBe(1);
  });

  it('spreads a larger leftover one dong at a time and reports no single receiver', () => {
    const res = calculateSplits({
      baseAmount: 10,
      mode: 'EQUAL',
      payerMemberId: SYSTEM_POOL_ID,
      beneficiaries: [{ member_id: 'm1' }, { member_id: 'm2' }, { member_id: 'm3' }, { member_id: 'm4' }],
    });
    expect(res.splits.map((s) => s.amount)).toEqual([3, 3, 2, 2]);
    expect(res.remainderAssignedTo).toBeNull();
    expect(res.remainderAmount).toBe(0);
  });

  it('keeps exact totals for many amounts and group sizes', () => {
    for (const total of [1, 7, 99, 100, 1_000, 99_999, 1_234_567, 10_000_000_001]) {
      for (let n = 1; n <= 13; n += 1) {
        const res = calculateSplits({
          baseAmount: total,
          mode: 'EQUAL',
          payerMemberId: SYSTEM_POOL_ID,
          beneficiaries: Array.from({ length: n }, (_, i) => ({ member_id: `m${i}` })),
        });
        const amounts = res.splits.map((s) => s.amount);
        expect(amounts.reduce((sum, a) => sum + a, 0)).toBe(total);
        expect(Math.max(...amounts) - Math.min(...amounts)).toBeLessThanOrEqual(1);
      }
    }
  });

  it('computes WEIGHTED splits and handles zero weight cleanly', () => {
    const res = calculateSplits({
      baseAmount: 300_000,
      mode: 'WEIGHTED',
      payerMemberId: SYSTEM_POOL_ID,
      beneficiaries: [
        { member_id: 'm1', weight: 2 },
        { member_id: 'm2', weight: 1 },
        { member_id: 'm3', weight: 0 },
      ],
    });
    expect(res.error).toBeNull();
    expect(res.splits).toEqual([
      { member_id: 'm1', weight: 2, amount: 200_000 },
      { member_id: 'm2', weight: 1, amount: 100_000 },
      { member_id: 'm3', weight: 0, amount: 0 },
    ]);
    expect(res.remainderAmount).toBe(0);
  });

  it('validates EXACT_AMOUNT and PERCENTAGE totals', () => {
    const exactBad = calculateSplits({
      baseAmount: 100_000,
      mode: 'EXACT_AMOUNT',
      payerMemberId: SYSTEM_POOL_ID,
      beneficiaries: [
        { member_id: 'm1', exact_amount: 60_000 },
        { member_id: 'm2', exact_amount: 30_000 },
      ],
    });
    expect(exactBad.error).toBeTruthy();

    const pctOk = calculateSplits({
      baseAmount: 200_000,
      mode: 'PERCENTAGE',
      payerMemberId: SYSTEM_POOL_ID,
      beneficiaries: [
        { member_id: 'm1', percentage: 25 },
        { member_id: 'm2', percentage: 75 },
      ],
    });
    expect(pctOk.error).toBeNull();
    expect(pctOk.splits.map((s) => s.amount)).toEqual([50_000, 150_000]);
  });
});

describe('computeCycleMetrics', () => {
  it('preserves zero-sum accounting invariant across contributions, pool expenses, and P2P expenses', () => {
    const members = [makeMember('m1', 'An'), makeMember('m2', 'Bình')];
    const cycle = makeCycle('cyc_1');
    const txs: LedgerTransaction[] = [
      makeTx('t1', {
        tx_type: 'CONTRIBUTION',
        payer_member_id: 'm1',
        base_amount: 500_000,
        original_amount: 500_000,
        split_mode: 'NONE',
      }),
      makeTx('t2', {
        tx_type: 'EXPENSE',
        payer_member_id: SYSTEM_POOL_ID,
        base_amount: 300_000,
        original_amount: 300_000,
        splits: [
          { member_id: 'm1', weight: 1, amount: 150_000 },
          { member_id: 'm2', weight: 1, amount: 150_000 },
        ],
      }),
      makeTx('t3', {
        tx_type: 'EXPENSE',
        payer_member_id: 'm2',
        base_amount: 100_000,
        original_amount: 100_000,
        splits: [
          { member_id: 'm1', weight: 1, amount: 50_000 },
          { member_id: 'm2', weight: 1, amount: 50_000 },
        ],
      }),
    ];

    const metrics = computeCycleMetrics(cycle, members, txs);
    expect(metrics.pool_balance).toBe(200_000);
    expect(metrics.total_contributions).toBe(500_000);
    expect(metrics.total_expenses).toBe(400_000);
    expect(metrics.invariant_diff).toBe(0);

    const an = metrics.member_positions.find((p) => p.member_id === 'm1')!;
    const binh = metrics.member_positions.find((p) => p.member_id === 'm2')!;
    expect(an.net_position).toBe(300_000);
    expect(binh.net_position).toBe(-100_000);
  });

  it('handles pooled settlement CARRY_OVER_OUT and its REVERSAL accurately', () => {
    const members = [makeMember('m1', 'An'), makeMember('m2', 'Bình')];
    const cycle = makeCycle('cyc_1', { opening_pool_balance: 200_000 });
    const txs: LedgerTransaction[] = [
      makeTx('t_settle', {
        tx_type: 'TRANSFER',
        payer_member_id: SYSTEM_POOL_ID,
        base_amount: 150_000,
        transfer_tag: 'CARRY_OVER_OUT',
        title: 'Chi quyết toán (P2P_MIN_TRANSFERS): Quỹ chung -> An',
        splits: [{ member_id: 'm1', weight: 1, amount: 150_000 }],
      }),
      makeTx('t_rev', {
        tx_type: 'TRANSFER',
        transfer_tag: 'CARRY_OVER_OUT',
        payer_member_id: 'm1',
        base_amount: 150_000,
        parent_transaction_id: 't_settle',
        notes: 'REVERSAL — Hoàn tác đồng bộ quyết toán',
        title: '[Hoàn tác tất toán] Chi quyết toán',
        splits: [{ member_id: 'm1', weight: 1, amount: 150_000 }],
      }),
    ];

    const metrics = computeCycleMetrics(cycle, members, txs);
    // Original payout (-150k) and its reversal (+150k) cancel cleanly back to opening balance
    expect(metrics.pool_balance).toBe(200_000);
  });

  it('handles negative CARRY_OVER_IN split amounts without double-counting when cycle is undefined', () => {
    const members = [makeMember('m1', 'An')];
    const cycle = makeCycle('cyc_2');
    const carryIn = makeTx('t_carry', {
      cycle_id: 'cyc_2',
      tx_type: 'TRANSFER',
      transfer_tag: 'CARRY_OVER_IN',
      title: 'Nhận kết chuyển đầu kỳ',
      splits: [{ member_id: 'm1', weight: 1, amount: -50_000 }],
    });

    const inCycle = computeCycleMetrics(cycle, members, [carryIn]);
    expect(inCycle.member_positions[0].net_position).toBe(-50_000);

    const allHistory = computeCycleMetrics(undefined, members, [carryIn]);
    expect(allHistory.member_positions[0].net_position).toBe(0);
  });
});

describe('computeSettlementPlan & pre-flight guards', () => {
  it('merges sponsored virtual members when billingMode is ROLLUP and uses minimal P2P transfers', () => {
    const plan = computeSettlementPlan({
      positions: [
        {
          member_id: 'm_real',
          display_name: 'An',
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
          member_id: 'm_guest',
          display_name: 'Khách của An',
          member_kind: 'VIRTUAL_INDIVIDUAL',
          default_weight: 1,
          sponsored_by_member_id: 'm_real',
          contributions_paid: 0,
          p2p_expenses_paid: 0,
          expense_shares: 50_000,
          unsettled_advances: 0,
          net_position: -50_000,
        },
      ],
      poolBalance: 150_000,
      algorithm: 'P2P_MIN_TRANSFERS',
      billingMode: 'ROLLUP',
    });

    expect(plan).toHaveLength(1);
    expect(plan[0]).toMatchObject({
      from_member_id: SYSTEM_POOL_ID,
      to_member_id: 'm_real',
      amount: 150_000,
    });
  });

  it('blocks transition to SETTLING when pending approvals or unsettled advances exist', () => {
    const metrics = computeCycleMetrics(
      makeCycle('cyc_1'),
      [makeMember('m1', 'An')],
      [
        makeTx('p1', { status: 'PENDING', base_amount: 10_000 }),
        makeTx('adv1', { tx_type: 'ADVANCE', base_amount: 50_000, splits: [{ member_id: 'm1', weight: 1, amount: 50_000 }] }),
      ],
    );
    const guard = evaluateCyclePreFlightGuards(metrics, []);
    expect(guard.canTransitionToSettling).toBe(false);
    expect(guard.blockers.map((b) => b.code)).toEqual(['PENDING_APPROVAL', 'UNSETTLED_ADVANCE']);
  });
});

describe('cycle code & next-cycle helpers', () => {
  it('generates standardized banking-safe accounting codes and deduplicates without hyphens', () => {
    const curYyyy = new Date().getFullYear();
    expect(generateCycleCodeFromName('Chu kỳ Tháng 12/2026')).toBe('2026M12');
    expect(generateCycleCodeFromName('Chu kỳ Tháng 12/2026', ['2026M12'])).toBe('2026M12B');
    expect(generateCycleCodeFromName('Chu kỳ Tháng 12/2026', ['2026-M12'])).toBe('2026M12B');
    expect(generateCycleCodeFromName('Quý 4/2026')).toBe('2026Q4');
    expect(generateCycleCodeFromName('Tuần 5/2026')).toBe('2026W05');
    expect(generateCycleCodeFromName('Năm 2026')).toBe('2026FY');
    expect(generateCycleCodeFromName('Kỳ 44')).toBe('K044');
    expect(generateCycleCodeFromName('Đợt 5')).toBe('D005');
    expect(generateCycleCodeFromName('Vòng 12')).toBe('V012');
    expect(generateCycleCodeFromName('Đà Lạt 2026')).toBe('2026DL');
    expect(generateCycleCodeFromName('Đà Lạt 2026', ['2026DL'])).toBe('2026DL2');
    expect(generateCycleCodeFromName('Teambuilding')).toBe(`${curYyyy}TEAM`);
  });

  it('produces chronologically sortable codes in ASCII order', () => {
    const quarters = [
      generateCycleCodeFromName('Quý 1/2027'),
      generateCycleCodeFromName('Quý 4/2026'),
      generateCycleCodeFromName('Quý 2/2026'),
    ].sort();
    expect(quarters).toEqual(['2026Q2', '2026Q4', '2027Q1']);

    const rolling = [
      generateCycleCodeFromName('Kỳ 44'),
      generateCycleCodeFromName('Kỳ 2'),
      generateCycleCodeFromName('Kỳ 10'),
    ].sort();
    expect(rolling).toEqual(['K002', 'K010', 'K044']);
  });

  it('advances December, quarters, rolling periods, and legacy codes cleanly', () => {
    const decLegacy = makeCycle('c1', { name: 'Chu kỳ Tháng 12/2026', code: 'CK-202612' });
    expect(suggestNextCycleInfo(decLegacy, [decLegacy], 'vi')).toEqual({
      name: 'Chu kỳ Tháng 01/2027',
      code: '2027M01',
    });

    const q4Legacy = makeCycle('c2', { name: 'Quý 4/2026', code: 'Q4-2026' });
    expect(suggestNextCycleInfo(q4Legacy, [q4Legacy], 'vi')).toEqual({
      name: 'Quý 1/2027',
      code: '2027Q1',
    });

    const k44Legacy = makeCycle('c3', { name: 'Kỳ 44', code: 'K44' });
    expect(suggestNextCycleInfo(k44Legacy, [k44Legacy], 'vi')).toEqual({
      name: 'Kỳ 45',
      code: 'K045',
    });

    const k12MonthLegacy = makeCycle('c4', { name: 'Kỳ 12/2026', code: 'K12' });
    expect(suggestNextCycleInfo(k12MonthLegacy, [k12MonthLegacy], 'vi')).toEqual({
      name: 'Kỳ 01/2027',
      code: '2027M01',
    });
  });

  it('matches bank transfer reference tokens robustly across gateway punctuation changes', () => {
    expect(matchesReferenceCodeToken('CK 2026M12 M01 NGUYEN VAN A', '2026M12 M01')).toBe(true);
    expect(matchesReferenceCodeToken('2026M12M01', '2026M12 M01')).toBe(true);
    expect(matchesReferenceCodeToken('CK 202612 M01 chuyen tien', 'CK-202612 M01')).toBe(true);
    expect(matchesReferenceCodeToken('CK202612M01', 'CK-202612 M01')).toBe(true);
    expect(matchesReferenceCodeToken('2026M12 M012', '2026M12 M01')).toBe(false);
    expect(matchesReferenceCodeToken('X2026M12 M01', '2026M12 M01')).toBe(false);
  });
});

describe('Wave 1 P0 accounting & helper regressions', () => {
  it('ACC-01: keeps invariant_diff === 0 in single-cycle view when inter-cycle CARRY_OVER_OUT rolls pool out', () => {
    const members = [makeMember('m1', 'An')];
    const cyc1 = makeCycle('cyc_1');
    const txs: LedgerTransaction[] = [
      makeTx('c1', {
        tx_type: 'CONTRIBUTION',
        payer_member_id: 'm1',
        base_amount: 500_000,
        original_amount: 500_000,
        split_mode: 'NONE',
      }),
      makeTx('roll_out', {
        tx_type: 'TRANSFER',
        transfer_tag: 'CARRY_OVER_OUT',
        title: 'Chuyển số dư quỹ sang Kỳ 2',
        payer_member_id: SYSTEM_POOL_ID,
        base_amount: 500_000,
        original_amount: 500_000,
        split_mode: 'NONE',
      }),
    ];

    const metrics = computeCycleMetrics(cyc1, members, txs);
    expect(metrics.pool_balance).toBe(0);
    expect(metrics.sum_net_positions).toBe(500_000);
    expect(metrics.invariant_diff).toBe(0);
  });

  it('ACC-02: classifies cross-cycle CONTRIBUTION refunds properly without turning total_expenses negative', () => {
    const members = [makeMember('m1', 'An')];
    const cyc2 = makeCycle('cyc_2');
    const contribInCyc1 = makeTx('c1_contrib', {
      cycle_id: 'cyc_1',
      tx_type: 'CONTRIBUTION',
      payer_member_id: 'm1',
      base_amount: 300_000,
      original_amount: 300_000,
      split_mode: 'NONE',
    });
    const refundInCyc2 = makeTx('c2_refund', {
      cycle_id: 'cyc_2',
      tx_type: 'REFUND',
      title: 'Hoàn tác thu quỹ: Đóng góp T1',
      payer_member_id: 'm1',
      parent_transaction_id: 'c1_contrib',
      base_amount: 300_000,
      original_amount: 300_000,
      split_mode: 'NONE',
      splits: [],
    });

    // Even when only Cycle 2 txs are available, fallback detects contribution reversal cleanly
    const mFallback = computeCycleMetrics(cyc2, members, [refundInCyc2]);
    expect(mFallback.total_expenses).toBe(0);
    expect(mFallback.total_contributions).toBe(-300_000);
    expect(mFallback.pool_balance).toBe(-300_000);

    // When all workspace txs are provided, approvedById resolves cross-cycle parent directly
    const mFull = computeCycleMetrics(cyc2, members, [contribInCyc1, refundInCyc2]);
    expect(mFull.total_expenses).toBe(0);
    expect(mFull.total_contributions).toBe(-300_000);
    expect(mFull.pool_balance).toBe(-300_000);
  });

  it('ACC-03: allocateProportionalExact hits exact target sum and preserves 0-weight members', () => {
    const splits = allocateProportionalExact(50_000, [
      { member_id: 'm1', weight: 1, amount: 33_334 },
      { member_id: 'm2', weight: 1, amount: 33_334 },
      { member_id: 'm3', weight: 1, amount: 33_334 },
      { member_id: 'm4', weight: 0, amount: 0 },
    ]);
    const total = splits.reduce((acc, s) => acc + s.amount, 0);
    expect(total).toBe(50_000);
    expect(splits.find((s) => s.member_id === 'm4')?.amount).toBe(0);
  });

  it('ACC-05 & ACC-06: preserves opening_balance with >= 2 funds and decrements fund.outflow on EXPENSE refund', () => {
    const funds: Fund[] = [
      { id: 'f1', workspace_id: 'ws_1', name: 'Quỹ chính', code: 'MAIN', budget_cap: 5_000_000, sub_group_id: '', is_active: true, created_at: '' },
      { id: 'f2', workspace_id: 'ws_1', name: 'Quỹ dự phòng', code: 'RES', budget_cap: 0, sub_group_id: '', is_active: false, created_at: '' },
    ];
    const accounts: PaymentAccount[] = [
      { id: 'acc_1', workspace_id: 'ws_1', name: 'Bank', account_type: 'BANK', bank_bin: '970436', bank_name: 'VCB', account_number: '1234', account_holder: 'AN', opening_balance: 1_000_000, currency: 'VND', created_at: '' },
    ];
    const expense = makeTx('exp_1', {
      tx_type: 'EXPENSE',
      fund_id: 'f1',
      payment_account_id: 'acc_1',
      base_amount: 500_000,
    });
    const refund = makeTx('ref_1', {
      tx_type: 'REFUND',
      fund_id: 'f1',
      payment_account_id: 'acc_1',
      parent_transaction_id: 'exp_1',
      base_amount: 500_000,
    });

    const { fundBalances, accountBalances } = computeFundAndAccountBalances(funds, accounts, [expense, refund]);
    expect(fundBalances.get('f1')).toEqual({ inflow: 0, outflow: 0, balance: 1_000_000 });
    expect(accountBalances.get('acc_1')).toBe(1_000_000);
  });

  it('ACC-07: P2P_MIN_TRANSFERS does not drop creditors when poolCash < sumNet', () => {
    const transfers = computeSettlementPlan({
      positions: [
        {
          member_id: 'm1',
          display_name: 'An',
          member_kind: 'REAL',
          default_weight: 1,
          sponsored_by_member_id: '',
          contributions_paid: 200_000,
          p2p_expenses_paid: 0,
          expense_shares: 0,
          unsettled_advances: 0,
          net_position: 200_000,
        },
      ],
      poolBalance: 50_000,
      algorithm: 'P2P_MIN_TRANSFERS',
      billingMode: 'SEPARATE',
    });
    const totalCredited = transfers.reduce((s, tr) => s + tr.amount, 0);
    expect(totalCredited).toBe(200_000);
  });

  it('ACC-09: classifyCashBookEntry filters P2P, SETTLE_ADVANCE, INTERNAL transfer, and non-approved txs', () => {
    const contrib = makeTx('c1', { tx_type: 'CONTRIBUTION', payer_member_id: 'm1', base_amount: 100_000 });
    const contribRefund = makeTx('cr1', { tx_type: 'REFUND', payer_member_id: 'm1', parent_transaction_id: 'c1', title: 'Hoàn tác thu quỹ: A', base_amount: 100_000 });
    const poolExpense = makeTx('e1', { tx_type: 'EXPENSE', payer_member_id: SYSTEM_POOL_ID, base_amount: 50_000 });
    const p2pExpense = makeTx('e2', { tx_type: 'EXPENSE', payer_member_id: 'm1', base_amount: 50_000 });
    const adv = makeTx('a1', { tx_type: 'ADVANCE', payer_member_id: SYSTEM_POOL_ID, base_amount: 100_000 });
    const settleAdv = makeTx('sa1', { tx_type: 'SETTLE_ADVANCE', payer_member_id: 'm1', parent_transaction_id: 'a1', base_amount: 100_000 });
    const internalTransfer = makeTx('t1', { tx_type: 'TRANSFER', transfer_tag: 'INTERNAL', base_amount: 40_000 });
    const pending = makeTx('p1', { status: 'PENDING', tx_type: 'CONTRIBUTION', base_amount: 90_000 });

    const approvedById = new Map(
      [contrib, poolExpense, p2pExpense, adv, settleAdv, internalTransfer].map((t) => [t.id, t]),
    );
    expect(classifyCashBookEntry(contrib, approvedById)).toBe('IN');
    expect(classifyCashBookEntry(contribRefund, approvedById)).toBe('OUT');
    expect(classifyCashBookEntry(poolExpense, approvedById)).toBe('OUT');
    expect(classifyCashBookEntry(p2pExpense, approvedById)).toBeNull();
    expect(classifyCashBookEntry(adv, approvedById)).toBe('OUT');
    expect(classifyCashBookEntry(settleAdv, approvedById)).toBeNull();
    expect(classifyCashBookEntry(internalTransfer, approvedById)).toBeNull();
    expect(classifyCashBookEntry(pending, approvedById)).toBeNull();
  });

  it('BIZ-02 & SEC-03: parseLocalizedAmount and maskAccountNumber handle VN/US numbers & masking', () => {
    expect(parseLocalizedAmount('1.500.000')).toBe(1_500_000);
    expect(parseLocalizedAmount('1,500,000')).toBe(1_500_000);
    expect(parseLocalizedAmount('1.500.000,50')).toBe(1_500_000.5);
    expect(parseLocalizedAmount('500.000')).toBe(500_000);
    expect(maskAccountNumber('9988776655')).toBe('••••6655');
    expect(maskAccountNumber('123')).toBe('••••');
    expect(maskAccountNumber('')).toBe('');
  });
});

describe('broken split lines (written outside the app)', () => {
  const members = [makeMember('m1', 'An'), makeMember('m2', 'Bình'), makeMember('m3', 'Chi')];
  const goodTxs = (): LedgerTransaction[] => [
    makeTx('t1', {
      tx_type: 'CONTRIBUTION',
      payer_member_id: 'm1',
      base_amount: 500_000,
      original_amount: 500_000,
      split_mode: 'NONE',
    }),
    makeTx('t2', {
      tx_type: 'EXPENSE',
      payer_member_id: SYSTEM_POOL_ID,
      base_amount: 300_000,
      original_amount: 300_000,
      splits: [
        { member_id: 'm1', weight: 1, amount: 150_000 },
        { member_id: 'm2', weight: 1, amount: 150_000 },
      ],
    }),
  ];

  it('leaves them out of balances and lists them for the owner', () => {
    const hiddenNegative = makeTx('bad_negative', {
      server_seq: 7,
      tx_type: 'EXPENSE',
      payer_member_id: 'm1',
      base_amount: 100_000,
      original_amount: 100_000,
      splits: [
        { member_id: 'm1', weight: 1, amount: 100_000 },
        { member_id: 'm2', weight: 1, amount: -900_000 },
        { member_id: 'm3', weight: 1, amount: 900_000 },
      ],
    });
    const overAllocated = makeTx('bad_over', {
      tx_type: 'EXPENSE',
      payer_member_id: 'm2',
      base_amount: 100_000,
      original_amount: 100_000,
      splits: [
        { member_id: 'm1', weight: 1, amount: 100_000 },
        { member_id: 'm3', weight: 1, amount: 100_000 },
      ],
    });
    const stringAmount = makeTx('bad_shape', {
      tx_type: 'EXPENSE',
      payer_member_id: 'm2',
      base_amount: 100_000,
      original_amount: 100_000,
      splits: [
        { member_id: 'm1', weight: 1, amount: 50_000 },
        { member_id: 'm3', weight: 1, amount: '50000' as unknown as number },
      ],
    });

    const clean = computeCycleMetrics(makeCycle(), members, goodTxs());
    const withBad = computeCycleMetrics(makeCycle(), members, [
      ...goodTxs(),
      hiddenNegative,
      overAllocated,
      stringAmount,
    ]);

    expect(withBad.pool_balance).toBe(clean.pool_balance);
    expect(withBad.invariant_diff).toBe(0);
    expect(withBad.member_positions).toEqual(clean.member_positions);
    expect(withBad.excluded_txs.map((t) => t.id)).toEqual(['bad_negative', 'bad_over', 'bad_shape']);
    expect(clean.excluded_txs).toEqual([]);
  });

  it('still counts old transactions rounded up by a few dong', () => {
    const legacyRoundedUp = makeTx('legacy', {
      tx_type: 'EXPENSE',
      payer_member_id: SYSTEM_POOL_ID,
      base_amount: 100,
      original_amount: 100,
      splits: [
        { member_id: 'm1', weight: 1, amount: 34 },
        { member_id: 'm2', weight: 1, amount: 34 },
        { member_id: 'm3', weight: 1, amount: 34 },
      ],
    });
    const metrics = computeCycleMetrics(makeCycle(), members, [...goodTxs(), legacyRoundedUp]);
    expect(metrics.excluded_txs).toEqual([]);
  });
});

describe('poolShortfallAfter', () => {
  const members = [makeMember('m1', 'An'), makeMember('m2', 'Bình')];
  const txs: LedgerTransaction[] = [
    makeTx('t1', {
      tx_type: 'CONTRIBUTION',
      payer_member_id: 'm1',
      base_amount: 200_000,
      original_amount: 200_000,
      split_mode: 'NONE',
    }),
  ];

  it('reports how far the shared pool would go below zero', () => {
    const base = { cycle: makeCycle(), members, transactions: txs, payerMemberId: SYSTEM_POOL_ID };
    expect(poolShortfallAfter({ ...base, txType: 'EXPENSE', amount: 150_000 })).toEqual({
      balance: 200_000,
      shortfall: 0,
    });
    expect(poolShortfallAfter({ ...base, txType: 'EXPENSE', amount: 250_000 })).toEqual({
      balance: 200_000,
      shortfall: 50_000,
    });
    expect(
      poolShortfallAfter({ ...base, txType: 'ADVANCE', payerMemberId: 'm2', amount: 300_000 }).shortfall,
    ).toBe(100_000);
  });

  it('does not ask when the money does not come from the shared pool', () => {
    const base = { cycle: makeCycle(), members, transactions: txs, amount: 900_000 };
    expect(poolShortfallAfter({ ...base, txType: 'EXPENSE', payerMemberId: 'm1' }).shortfall).toBe(0);
    expect(poolShortfallAfter({ ...base, txType: 'CONTRIBUTION', payerMemberId: 'm1' }).shortfall).toBe(0);
    expect(
      poolShortfallAfter({ ...base, cycle: undefined, txType: 'EXPENSE', payerMemberId: SYSTEM_POOL_ID }).shortfall,
    ).toBe(0);
  });
});

describe('createMemberIdResolver', () => {
  it('resolves multi-hop merges, guards against cycles, and passes through SYSTEM_POOL', () => {
    const members: WorkspaceMember[] = [
      makeMember('m1', 'M1', { status: 'MERGED', merged_into_member_id: 'm2' }),
      makeMember('m2', 'M2', { status: 'MERGED', merged_into_member_id: 'm3' }),
      makeMember('m3', 'M3', { status: 'ACTIVE', merged_into_member_id: '' }),
      makeMember('c1', 'C1', { status: 'MERGED', merged_into_member_id: 'c2' }),
      makeMember('c2', 'C2', { status: 'MERGED', merged_into_member_id: 'c1' }),
    ];

    const resolve = createMemberIdResolver(members);
    expect(resolve('m1')).toBe('m3');
    expect(resolve('m2')).toBe('m3');
    expect(resolve('m3')).toBe('m3');
    expect(resolve(SYSTEM_POOL_ID)).toBe(SYSTEM_POOL_ID);
    expect(resolve('')).toBe('');
    expect(resolve('missing_id')).toBe('missing_id');
    expect(['c1', 'c2']).toContain(resolve('c1'));
    expect(['c1', 'c2']).toContain(resolve('c2'));
  });

  it('produces identical computeCycleMetrics output for multi-hop merged member IDs vs canonical IDs', () => {
    const mergedMembers: WorkspaceMember[] = [
      makeMember('m1', 'Old A', { status: 'MERGED', merged_into_member_id: 'm2' }),
      makeMember('m2', 'Old B', { status: 'MERGED', merged_into_member_id: 'm3' }),
      makeMember('m3', 'Canonical', { status: 'ACTIVE' }),
      makeMember('m4', 'Peer', { status: 'ACTIVE' }),
    ];
    const canonicalMembers: WorkspaceMember[] = [
      makeMember('m3', 'Canonical', { status: 'ACTIVE' }),
      makeMember('m4', 'Peer', { status: 'ACTIVE' }),
    ];

    const cycle = makeCycle('cyc_merge');
    const mergedTxs: LedgerTransaction[] = [
      makeTx('tx_contrib', {
        tx_type: 'CONTRIBUTION',
        payer_member_id: 'm1',
        base_amount: 300_000,
        original_amount: 300_000,
        split_mode: 'NONE',
      }),
      makeTx('tx_exp', {
        tx_type: 'EXPENSE',
        payer_member_id: SYSTEM_POOL_ID,
        base_amount: 200_000,
        original_amount: 200_000,
        splits: [
          { member_id: 'm2', weight: 1, amount: 100_000 },
          { member_id: 'm4', weight: 1, amount: 100_000 },
        ],
      }),
    ];
    const canonicalTxs: LedgerTransaction[] = [
      makeTx('tx_contrib', {
        tx_type: 'CONTRIBUTION',
        payer_member_id: 'm3',
        base_amount: 300_000,
        original_amount: 300_000,
        split_mode: 'NONE',
      }),
      makeTx('tx_exp', {
        tx_type: 'EXPENSE',
        payer_member_id: SYSTEM_POOL_ID,
        base_amount: 200_000,
        original_amount: 200_000,
        splits: [
          { member_id: 'm3', weight: 1, amount: 100_000 },
          { member_id: 'm4', weight: 1, amount: 100_000 },
        ],
      }),
    ];

    const withMerge = computeCycleMetrics(cycle, mergedMembers, mergedTxs);
    const direct = computeCycleMetrics(cycle, canonicalMembers, canonicalTxs);
    expect(withMerge).toEqual(direct);
  });
});
