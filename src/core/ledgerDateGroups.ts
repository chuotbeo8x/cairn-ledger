import { Lang, LedgerTransaction } from '../types/ledger.ts';
import { formatDate, formatShortDate, getLocalTodayIso, toLocalDateKey } from './ledgerMath.ts';

export interface LedgerDateGroup {
  dateKey: string;
  primaryLabel: string;
  secondaryLabel: string;
  shortChipLabel: string;
  isToday: boolean;
  transactions: LedgerTransaction[];
  inflow: number;
  outflow: number;
  pendingCount: number;
}

const VI_WEEKDAYS = ['Chủ nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'];
const EN_WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function formatDateGroupLabels(
  dateKey: string,
  todayKey: string,
  yesterdayKey: string,
  lang: Lang,
): { primaryLabel: string; secondaryLabel: string; shortChipLabel: string; isToday: boolean } {
  if (!dateKey || dateKey === 'UNKNOWN') {
    const unknown = lang === 'vi' ? 'Không rõ ngày' : 'Unknown date';
    return {
      primaryLabel: unknown,
      secondaryLabel: '',
      shortChipLabel: unknown,
      isToday: false,
    };
  }

  const displayDate = formatDate(dateKey);
  const shortDate = formatShortDate(dateKey);

  if (dateKey === todayKey) {
    const todayLabel = lang === 'vi' ? 'Hôm nay' : 'Today';
    return {
      primaryLabel: todayLabel,
      secondaryLabel: displayDate,
      shortChipLabel: todayLabel,
      isToday: true,
    };
  }

  if (dateKey === yesterdayKey) {
    const yesterdayLabel = lang === 'vi' ? 'Hôm qua' : 'Yesterday';
    return {
      primaryLabel: yesterdayLabel,
      secondaryLabel: displayDate,
      shortChipLabel: yesterdayLabel,
      isToday: false,
    };
  }

  const match = dateKey.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (match) {
    const localDate = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    if (!Number.isNaN(localDate.getTime())) {
      const weekday =
        lang === 'vi'
          ? VI_WEEKDAYS[localDate.getDay()]
          : EN_WEEKDAYS[localDate.getDay()];
      return {
        primaryLabel: `${weekday}, ${displayDate}`,
        secondaryLabel: '',
        shortChipLabel: shortDate,
        isToday: false,
      };
    }
  }

  return {
    primaryLabel: displayDate,
    secondaryLabel: '',
    shortChipLabel: shortDate,
    isToday: false,
  };
}

/**
 * Sorts transactions newest local calendar date first, then newest server_seq first
 * within the same date so date sections remain strictly grouped even for backdated entries.
 */
export function sortTransactionsByDateDesc(
  transactions: LedgerTransaction[],
): LedgerTransaction[] {
  return [...transactions].sort((a, b) => {
    const aKey = toLocalDateKey(a.occurred_at) || '';
    const bKey = toLocalDateKey(b.occurred_at) || '';
    if (aKey !== bKey) {
      return bKey.localeCompare(aKey);
    }
    return (b.server_seq ?? 0) - (a.server_seq ?? 0);
  });
}

/**
 * Groups ledger transactions by local calendar date (YYYY-MM-DD) with daily totals
 * and localized human-readable date headers.
 */
export function groupTransactionsByDate(
  transactions: LedgerTransaction[],
  isInflowTx: (tx: LedgerTransaction) => boolean,
  lang: Lang,
): LedgerDateGroup[] {
  const todayKey = getLocalTodayIso(0);
  const yesterdayKey = getLocalTodayIso(-1);

  const buckets = new Map<string, LedgerDateGroup>();

  for (const tx of transactions) {
    const key = toLocalDateKey(tx.occurred_at) || 'UNKNOWN';
    let group = buckets.get(key);
    if (!group) {
      const labels = formatDateGroupLabels(key, todayKey, yesterdayKey, lang);
      group = {
        dateKey: key,
        primaryLabel: labels.primaryLabel,
        secondaryLabel: labels.secondaryLabel,
        shortChipLabel: labels.shortChipLabel,
        isToday: labels.isToday,
        transactions: [],
        inflow: 0,
        outflow: 0,
        pendingCount: 0,
      };
      buckets.set(key, group);
    }

    group.transactions.push(tx);

    if (tx.status === 'PENDING') {
      group.pendingCount += 1;
    }

    if (tx.status !== 'REJECTED') {
      if (isInflowTx(tx)) {
        group.inflow += tx.base_amount;
      } else if (tx.tx_type !== 'TRANSFER') {
        group.outflow += tx.base_amount;
      }
    }
  }

  return Array.from(buckets.values()).sort((a, b) => {
    if (a.dateKey === 'UNKNOWN') return 1;
    if (b.dateKey === 'UNKNOWN') return -1;
    return b.dateKey.localeCompare(a.dateKey);
  });
}
