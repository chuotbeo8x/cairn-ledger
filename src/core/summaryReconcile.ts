import type { CycleSummarySnapshot } from '../types/ledger.ts';

/** Một chỗ lệch giữa bản tóm tắt đã lưu của kỳ đã đóng và số tính lại từ giao dịch. */
export interface SummaryDiff {
  field: 'pool_balance' | 'fund' | 'account';
  id: string;
  stored: number;
  actual: number;
}

function diffNumberMaps(
  field: 'fund' | 'account',
  stored: Record<string, number>,
  actual: Record<string, number>,
): SummaryDiff[] {
  const ids = new Set([...Object.keys(stored), ...Object.keys(actual)]);
  const diffs: SummaryDiff[] = [];
  for (const id of ids) {
    const s = Math.round(stored[id] ?? 0);
    const a = Math.round(actual[id] ?? 0);
    if (s !== a) diffs.push({ field, id, stored: s, actual: a });
  }
  return diffs;
}

/**
 * So bản tóm tắt đã lưu với bản tính lại. Bản tóm tắt cũ chưa có số theo quỹ/tài khoản thì chỉ so số dư quỹ chung,
 * vì khi đó tab Quỹ & Tài khoản không dùng phần đó.
 */
export function diffCycleSummary(stored: CycleSummarySnapshot, actual: CycleSummarySnapshot): SummaryDiff[] {
  const diffs: SummaryDiff[] = [];
  if (Math.round(stored.pool_balance) !== Math.round(actual.pool_balance)) {
    diffs.push({ field: 'pool_balance', id: '', stored: stored.pool_balance, actual: actual.pool_balance });
  }
  if (stored.fund_deltas && stored.account_deltas) {
    const balances = (m: CycleSummarySnapshot['fund_deltas']) =>
      Object.fromEntries(Object.entries(m ?? {}).map(([id, d]) => [id, d.balance]));
    diffs.push(...diffNumberMaps('fund', balances(stored.fund_deltas), balances(actual.fund_deltas)));
    diffs.push(...diffNumberMaps('account', stored.account_deltas, actual.account_deltas ?? {}));
  }
  return diffs;
}
