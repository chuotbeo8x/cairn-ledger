import { describe, expect, it } from 'vitest';
import {
  classifyCashBookEntry,
  computeCycleMetrics,
  getRefundParentType,
  getSystemKind,
  inferLegacySystemKind,
  isInterCycleCarryOverInTx,
  isSettlementPayoutReversalTx,
  isSettlementPayoutTx,
} from '../src/core/ledgerMath.ts';
import { settlementItemHasLedgerEntry } from '../src/services/ledger/cycleAndSettlementService.ts';
import { Cycle, LedgerTransaction, SettlementItem, SYSTEM_POOL_ID, WorkspaceMember } from '../src/types/ledger.ts';

// Lỗi 4: phân loại kế toán phải dựa vào trường dữ liệu (system_kind / parent_tx_type),
// chữ người dùng gõ vào tiêu đề / ghi chú không được làm đổi cách ghi sổ.

const NOW = '2026-12-01T00:00:00.000Z';

function makeTx(overrides: Partial<LedgerTransaction> = {}): LedgerTransaction {
  return {
    id: 'tx_1',
    workspace_id: 'ws_1',
    cycle_id: 'cyc_1',
    server_seq: 1,
    tx_type: 'TRANSFER',
    status: 'APPROVED',
    title: '',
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
    system_kind: '',
    parent_tx_type: '',
    e_invoice_tax_code: '',
    e_invoice_number: '',
    receipt_filename: '',
    created_by_uid: 'uid_owner',
    created_by_member_id: 'm_owner',
    approved_by_member_id: 'm_owner',
    occurred_at: '2026-12-01',
    created_at: NOW,
    updated_at: NOW,
    ...overrides,
  };
}

/** Bản ghi cũ (trước bản sửa): không có hai trường mới. */
function makeLegacyTx(overrides: Partial<LedgerTransaction> = {}): LedgerTransaction {
  const { system_kind: _k, parent_tx_type: _p, ...legacy } = makeTx(overrides);
  return legacy as LedgerTransaction;
}

const cycle: Cycle = {
  id: 'cyc_1',
  workspace_id: 'ws_1',
  name: 'Kỳ 1',
  code: 'K1',
  status: 'OPEN',
  settlement_mode: 'POOL_ONLY',
  rollover_mode: 'FULL_ROLLOVER',
  public_token: 'pub_tok_12345678',
  privacy_masked: false,
  opening_pool_balance: 0,
  source_cycle_id: '',
  start_date: '2026-12-01',
  end_date: '',
  closed_at: '',
  created_at: NOW,
};

const member: WorkspaceMember = {
  id: 'm_a',
  workspace_id: 'ws_1',
  user_id: 'uid_a',
  display_name: 'An',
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
  created_at: NOW,
};

describe('system_kind classification (fix: accounting no longer trusts typed text)', () => {
  it('a new entry whose title merely looks like a settlement payout is not booked as one', () => {
    const typed = makeTx({ transfer_tag: 'CARRY_OVER_OUT', title: 'Chi quyết toán từ Quỹ ➔ An' });
    expect(getSystemKind(typed)).toBe('');
    expect(isSettlementPayoutTx(typed)).toBe(false);
    expect(classifyCashBookEntry(typed, new Map())).toBeNull();

    const real = makeTx({ transfer_tag: 'CARRY_OVER_OUT', title: 'Bất kỳ', system_kind: 'SETTLEMENT_PAYOUT' });
    expect(isSettlementPayoutTx(real)).toBe(true);
    expect(classifyCashBookEntry(real, new Map())).toBe('OUT');
  });

  it('a new carry-in titled like a rollover does not hide member debt from the balance check', () => {
    const typed = makeTx({
      transfer_tag: 'CARRY_OVER_IN',
      title: 'Nhận kết chuyển đầu kỳ từ Kỳ 0',
      notes: '[ROLLOVER_IN]',
      split_mode: 'EXACT_AMOUNT',
      splits: [{ member_id: 'm_a', weight: 1, amount: -50_000 }],
    });
    expect(isInterCycleCarryOverInTx(typed)).toBe(false);
    expect(isInterCycleCarryOverInTx({ ...typed, system_kind: 'ROLLOVER_IN' })).toBe(true);
    expect(isInterCycleCarryOverInTx({ ...typed, system_kind: 'OVERDUE_DEBT_CLEAR' })).toBe(true);

    // Without the system flag the -50k is a real (unexplained) move, so the invariant flags it.
    expect(computeCycleMetrics(cycle, [member], [typed]).invariant_diff).not.toBe(0);
    expect(computeCycleMetrics(cycle, [member], [{ ...typed, system_kind: 'ROLLOVER_IN' }]).invariant_diff).toBe(0);
  });

  it('refund parent type comes from parent_tx_type, not from a [PARENT_TYPE:] marker typed in notes', () => {
    const typed = makeTx({
      tx_type: 'REFUND',
      payer_member_id: 'm_a',
      notes: 'hoàn [PARENT_TYPE:CONTRIBUTION]',
      title: 'Hoàn tác thu quỹ: tiền nhà',
    });
    expect(getRefundParentType(typed, new Map())).toBeNull();
    expect(getRefundParentType({ ...typed, parent_tx_type: 'ADVANCE' }, new Map())).toBe('ADVANCE');
  });

  it('settlement payout reversal is recognised from the parent kind, not from its title', () => {
    const payout = makeTx({ id: 'tx_pay', transfer_tag: 'CARRY_OVER_OUT', system_kind: 'SETTLEMENT_PAYOUT' });
    const other = makeTx({ id: 'tx_other', transfer_tag: 'CARRY_OVER_OUT', title: 'Chi quyết toán giả' });
    const reversal = (parentId: string) =>
      makeTx({ id: `rev_${parentId}`, transfer_tag: 'CARRY_OVER_OUT', parent_transaction_id: parentId });
    const byId = new Map([
      [payout.id, payout],
      [other.id, other],
    ]);
    expect(isSettlementPayoutReversalTx(reversal('tx_pay'), byId)).toBe(true);
    expect(isSettlementPayoutReversalTx(reversal('tx_other'), byId)).toBe(false);
  });

  it('a settlement item is not treated as booked because someone typed its [STL:] marker into a note', () => {
    const item: SettlementItem = {
      id: 'stl_1',
      workspace_id: 'ws_1',
      cycle_id: 'cyc_1',
      from_member_id: 'm_a',
      to_member_id: SYSTEM_POOL_ID,
      amount: 100_000,
      billing_mode: 'SEPARATE',
      algorithm: 'POOL_SETTLEMENT',
      status: 'PENDING',
      reference_code: '',
      paid_at: '',
      created_at: NOW,
    };
    const typed = makeTx({ tx_type: 'CONTRIBUTION', payer_member_id: 'm_a', notes: 'đã trả [STL:stl_1]' });
    expect(settlementItemHasLedgerEntry(item, [typed])).toBe(false);
    expect(settlementItemHasLedgerEntry(item, [{ ...typed, system_kind: 'SETTLEMENT_COLLECT' }])).toBe(true);
  });

  it('old data without the new fields is still read the old way (legacy path)', () => {
    expect(getSystemKind(makeLegacyTx({ transfer_tag: 'CARRY_OVER_OUT', title: 'Chi quyết toán từ Quỹ ➔ An' }))).toBe(
      'SETTLEMENT_PAYOUT',
    );
    expect(getSystemKind(makeLegacyTx({ transfer_tag: 'CARRY_OVER_IN', title: 'Kết chuyển số dư thành viên từ K0' }))).toBe(
      'MEMBER_CARRY_IN',
    );
    expect(getSystemKind(makeLegacyTx({ transfer_tag: 'CARRY_OVER_IN', notes: 'Chuyển toàn bộ số dư [ROLLOVER_IN]' }))).toBe(
      'ROLLOVER_IN',
    );
    expect(getSystemKind(makeLegacyTx({ transfer_tag: 'CARRY_OVER_OUT', notes: 'x [ROLLOVER_IN]' }))).toBe('ROLLOVER_OUT');
    expect(getSystemKind(makeLegacyTx({ tx_type: 'CONTRIBUTION', notes: '[OVERDUE_DEBT:d1]' }))).toBe('OVERDUE_DEBT_COLLECT');
    expect(
      getSystemKind(makeLegacyTx({ transfer_tag: 'CARRY_OVER_IN', notes: 'x [STL:s1]', payer_member_id: SYSTEM_POOL_ID })),
    ).toBe('SETTLEMENT_PAYOUT_ADJUST');
    expect(getSystemKind(makeLegacyTx({ transfer_tag: 'CARRY_OVER_IN', notes: 'x [STL:s1]', payer_member_id: 'm_a' }))).toBe(
      'SETTLEMENT_P2P',
    );
    expect(getSystemKind(makeLegacyTx({ tx_type: 'REFUND', notes: '[UNDO_STL:s1]' }))).toBe('SETTLEMENT_UNDO');
    expect(inferLegacySystemKind(makeLegacyTx({ tx_type: 'EXPENSE', title: 'Cafe' }))).toBe('');
    expect(
      getRefundParentType(makeLegacyTx({ tx_type: 'REFUND', notes: '[PARENT_TYPE:CONTRIBUTION]' }), new Map()),
    ).toBe('CONTRIBUTION');
  });
});
