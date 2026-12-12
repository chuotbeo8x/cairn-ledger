import { describe, expect, it } from 'vitest';
import {
  MAX_SPLITS_PER_TRANSACTION,
  findSplitShapeProblem,
  isSplitSumWithinAmount,
} from '../src/core/splitIntegrity.ts';

const line = (member_id: string, amount: number) => ({ member_id, weight: 1, amount });

describe('findSplitShapeProblem', () => {
  it('accepts normal split lines and an empty list', () => {
    expect(findSplitShapeProblem([line('m1', 50), line('m2', 50)])).toBeNull();
    expect(findSplitShapeProblem([])).toBeNull();
  });

  it('flags a negative line anywhere in the list, except for carried-over balances', () => {
    const splits = [line('m1', 100), line('m2', -500), line('m3', 500)];
    expect(findSplitShapeProblem(splits)).toBe('NEGATIVE');
    expect(findSplitShapeProblem(splits, 'CARRY_OVER_IN')).toBeNull();
  });

  it('flags malformed lines and too many lines', () => {
    expect(findSplitShapeProblem('oops')).toBe('BAD_SHAPE');
    expect(findSplitShapeProblem([line('m1', 1), { member_id: 'm2', amount: '5' }])).toBe('BAD_SHAPE');
    expect(findSplitShapeProblem([line('', 1)])).toBe('BAD_SHAPE');
    expect(findSplitShapeProblem([{ member_id: 'm1', amount: Number.NaN }])).toBe('BAD_SHAPE');
    const tooMany = Array.from({ length: MAX_SPLITS_PER_TRANSACTION + 1 }, (_, i) => line(`m${i}`, 1));
    expect(findSplitShapeProblem(tooMany)).toBe('TOO_MANY');
  });
});

describe('isSplitSumWithinAmount', () => {
  it('allows the old round-up of one dong per line and nothing more', () => {
    expect(isSplitSumWithinAmount(100, [line('m1', 34), line('m2', 34), line('m3', 34)])).toBe(true);
    expect(isSplitSumWithinAmount(100, [line('m1', 100), line('m2', 100)])).toBe(false);
    expect(isSplitSumWithinAmount(100, [])).toBe(true);
  });
});
