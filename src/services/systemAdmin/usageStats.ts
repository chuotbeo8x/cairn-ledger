import { collection, getDocs, limit, orderBy, query } from 'firebase/firestore';
import { db } from '../../lib/firebase.ts';
import { callAdminGateway } from './adminGateway.ts';

/** Một ngày số liệu trong /system_stats/{YYYY-MM-DD} (máy chủ ghi, quản trị viên chỉ đọc). */
export interface DailyUsageStats {
  date: string;
  users_total: number;
  users_new: number;
  users_active_1d: number;
  users_active_7d: number;
  workspaces_total: number;
  workspaces_new: number;
  transactions_new: number;
  errors_new: number;
  feedback_new: number;
  ai_questions: number;
  computed_at: string;
  source: 'cron' | 'manual';
}

export type UsageMetric = 'users_total' | 'users_active_7d' | 'workspaces_total' | 'transactions_new';

const STATS_COLLECTION = 'system_stats';
/** 30 ngày cho biểu đồ, thêm 7 ngày để so với tuần trước. */
const DAYS_TO_LOAD = 37;
const DAY_MS = 86_400_000;
const VN_OFFSET_MS = 7 * 3_600_000;
const NUMBER_FIELDS: Array<keyof DailyUsageStats> = [
  'users_total',
  'users_new',
  'users_active_1d',
  'users_active_7d',
  'workspaces_total',
  'workspaces_new',
  'transactions_new',
  'errors_new',
  'feedback_new',
  'ai_questions',
];

function toDailyStats(raw: Record<string, unknown>): DailyUsageStats {
  const record: Record<string, unknown> = {
    date: String(raw.date ?? ''),
    computed_at: String(raw.computed_at ?? ''),
    source: raw.source === 'manual' ? 'manual' : 'cron',
  };
  for (const field of NUMBER_FIELDS) {
    const value = Number(raw[field]);
    record[field] = Number.isFinite(value) ? value : 0;
  }
  return record as unknown as DailyUsageStats;
}

/** Các ngày có số, mới nhất trước. */
export async function fetchRecentUsageStats(): Promise<DailyUsageStats[]> {
  const snap = await getDocs(
    query(collection(db, STATS_COLLECTION), orderBy('date', 'desc'), limit(DAYS_TO_LOAD)),
  );
  return snap.docs.map((d) => toDailyStats(d.data()));
}

export async function recountUsageStats(): Promise<DailyUsageStats> {
  const result = await callAdminGateway<{ stats?: Record<string, unknown> }>('stats.recount');
  return toDailyStats(result.stats ?? {});
}

/** Ngày YYYY-MM-DD lùi `days` ngày. */
export function shiftDateKey(dateKey: string, days: number): string {
  return new Date(Date.parse(`${dateKey}T00:00:00.000Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** Hôm qua theo giờ Việt Nam: ngày mà tác vụ hằng ngày lẽ ra đã đếm. */
export function expectedLatestDateKey(nowMs: number): string {
  return shiftDateKey(new Date(nowMs + VN_OFFSET_MS).toISOString().slice(0, 10), -1);
}

/** 30 ngày tính tới ngày mới nhất; ngày thiếu số để null (cột trống, không đoán). */
export function buildChartDays(
  stats: DailyUsageStats[],
  latestDateKey: string,
  days = 30,
): Array<{ date: string; stats: DailyUsageStats | null }> {
  const byDate = new Map(stats.map((s) => [s.date, s]));
  const result: Array<{ date: string; stats: DailyUsageStats | null }> = [];
  for (let offset = days - 1; offset >= 0; offset--) {
    const date = shiftDateKey(latestDateKey, -offset);
    result.push({ date, stats: byDate.get(date) ?? null });
  }
  return result;
}

/** Chênh lệch so với đúng 7 ngày trước; null khi ngày đó chưa có số. */
export function weekOverWeek(
  stats: DailyUsageStats[],
  latest: DailyUsageStats,
  metric: UsageMetric,
): number | null {
  const weekAgo = stats.find((s) => s.date === shiftDateKey(latest.date, -7));
  return weekAgo ? latest[metric] - weekAgo[metric] : null;
}
