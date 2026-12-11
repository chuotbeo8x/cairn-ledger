import { describe, expect, it } from 'vitest';
import { diffCycleSummary } from '../src/core/summaryReconcile.ts';
import type { CycleSummarySnapshot } from '../src/types/ledger.ts';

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
});
