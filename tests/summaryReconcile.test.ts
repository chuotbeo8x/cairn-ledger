import { describe, expect, it } from 'vitest';
import { computeCycleFundAndAccountDeltas } from '../src/core/ledgerMath.ts';
import { diffCycleSummary } from '../src/core/summaryReconcile.ts';
import type { CycleSummarySnapshot, LedgerTransaction } from '../src/types/ledger.ts';

function snap(overrides: Partial<CycleSummarySnapshot> = {}): CycleSummarySnapshot {
  return {
    total_contributions: 500_000,
    total_expenses: 200_000,
    pool_balance: 300_000,
    approved_tx_count: 3,
    pending_tx_count: 0,
    fund_deltas: { f1: { inflow: 500_000, outflow: 200_000, balance: 300_000 } },
    account_deltas: { a1: 300_000 },
    computed_at: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('diffCycleSummary', () => {
  it('reports nothing when the stored summary matches', () => {
    expect(diffCycleSummary(snap(), snap({ computed_at: 'later' }))).toEqual([]);
  });

  it('reports pool, fund and account differences, including ids missing from the stored summary', () => {
    const actual = snap({
      pool_balance: 250_000,
      fund_deltas: {
        f1: { inflow: 500_000, outflow: 250_000, balance: 250_000 },
        f2: { inflow: 10_000, outflow: 0, balance: 10_000 },
      },
      account_deltas: { a1: 250_000 },
    });
    const diffs = diffCycleSummary(snap(), actual);
    expect(diffs).toEqual([
      { field: 'pool_balance', id: '', stored: 300_000, actual: 250_000 },
      { field: 'fund', id: 'f1', stored: 300_000, actual: 250_000 },
      { field: 'fund', id: 'f2', stored: 0, actual: 10_000 },
      { field: 'account', id: 'a1', stored: 300_000, actual: 250_000 },
    ]);
  });

  it('compares only the pool balance for old summaries without per-fund figures', () => {
    const stored = snap({ fund_deltas: undefined, account_deltas: undefined });
    expect(diffCycleSummary(stored, snap({ account_deltas: { a1: 1 } }))).toEqual([]);
  });

  it('excludes invalid over-allocated split transactions from computeCycleFundAndAccountDeltas', () => {
    const baseTx: LedgerTransaction = {
      id: 'tx_valid',
      workspace_id: 'ws_1',
      cycle_id: 'cyc_1',
      server_seq: 1,
      tx_type: 'CONTRIBUTION',
      status: 'APPROVED',
      title: 'Valid contrib',
      notes: '',
      payer_member_id: 'm1',
      fund_id: 'f1',
      to_fund_id: '',
      payment_account_id: 'a1',
      to_payment_account_id: '',
      original_amount: 500_000,
      original_currency: 'VND',
      exchange_rate: 1,
      base_amount: 500_000,
      split_mode: 'NONE',
      splits: [],
      parent_transaction_id: '',
      transfer_tag: '',
      system_kind: '',
      parent_tx_type: '',
      e_invoice_tax_code: '',
      e_invoice_number: '',
      receipt_filename: '',
      created_by_uid: 'u1',
      created_by_member_id: 'm1',
      approved_by_member_id: 'm1',
      occurred_at: '2026-12-01',
      created_at: '2026-12-01T00:00:00.000Z',
      updated_at: '2026-12-01T00:00:00.000Z',
    };
    const invalidExpense: LedgerTransaction = {
      ...baseTx,
      id: 'tx_invalid',
      server_seq: 2,
      tx_type: 'EXPENSE',
      title: 'Over-allocated expense',
      payer_member_id: '__POOL__',
      original_amount: 100_000,
      base_amount: 100_000,
      split_mode: 'EXACT_AMOUNT',
      splits: [{ member_id: 'm1', weight: 1, amount: 250_000 }],
    };

    const { fundDeltas, accountDeltas } = computeCycleFundAndAccountDeltas([baseTx, invalidExpense]);
    expect(fundDeltas).toEqual({ f1: { inflow: 500_000, outflow: 0, balance: 500_000 } });
    expect(accountDeltas).toEqual({ a1: 500_000 });
  });
});
