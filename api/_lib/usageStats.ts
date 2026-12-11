// Đếm số liệu sử dụng của một ngày (giờ Việt Nam) và lưu vào system_stats/{YYYY-MM-DD}.
// Chỉ lưu ngày và con số: không tên, không email, không tên quỹ, không số tiền.
import type { FirestoreRestClient } from './firestoreRest.ts';
import type { AuthUserActivity } from './identityToolkit.ts';

const DAY_MS = 86_400_000;
const VN_OFFSET_MS = 7 * 3_600_000;
export const STATS_COLLECTION = 'system_stats';
export const STATS_KEEP_DAYS = 400;
export const RECOUNT_COOLDOWN_MS = 10 * 60_000;
/** Mỗi lần chỉ xoá tối đa chừng này ngày cũ để không chạy quá lâu. */
const PRUNE_BATCH = 50;

export interface VnDayWindow {
  /** Ngày theo giờ Việt Nam, dạng YYYY-MM-DD. */
  dateKey: string;
  startMs: number;
  endMs: number;
}

export function vnDateKey(ms: number): string {
  return new Date(ms + VN_OFFSET_MS).toISOString().slice(0, 10);
}

/** Ngày hôm qua theo giờ Việt Nam so với thời điểm nowMs. */
export function previousVnDay(nowMs: number): VnDayWindow {
  const todayKey = vnDateKey(nowMs);
  const todayStartMs = Date.parse(`${todayKey}T00:00:00.000Z`) - VN_OFFSET_MS;
  const startMs = todayStartMs - DAY_MS;
  return { dateKey: vnDateKey(startMs), startMs, endMs: todayStartMs };
}

export interface UsageStatsRecord {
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

export function summarizeUsers(
  users: AuthUserActivity[],
  window: VnDayWindow,
): Pick<UsageStatsRecord, 'users_total' | 'users_new' | 'users_active_1d' | 'users_active_7d'> {
  const weekStartMs = window.endMs - 7 * DAY_MS;
  let usersNew = 0;
  let active1d = 0;
  let active7d = 0;
  for (const user of users) {
    if (user.createdAtMs !== null && user.createdAtMs >= window.startMs && user.createdAtMs < window.endMs) {
      usersNew += 1;
    }
    // Firebase chỉ giữ lần dùng gần nhất, nên ai dùng hôm qua rồi dùng tiếp sáng nay vẫn được tính.
    if (user.lastActiveMs !== null && user.lastActiveMs >= window.startMs) active1d += 1;
    if (user.lastActiveMs !== null && user.lastActiveMs >= weekStartMs) active7d += 1;
  }
  return {
    users_total: users.length,
    users_new: usersNew,
    users_active_1d: active1d,
    users_active_7d: active7d,
  };
}

export interface ComputeStatsDeps {
  firestore: FirestoreRestClient;
  listUsers: () => Promise<AuthUserActivity[]>;
  nowMs: number;
  source: UsageStatsRecord['source'];
}

export async function computeUsageStats(deps: ComputeStatsDeps): Promise<UsageStatsRecord> {
  const window = previousVnDay(deps.nowMs);
  const startIso = new Date(window.startMs).toISOString();
  const endIso = new Date(window.endMs).toISOString();
  const createdInWindow = [
    { field: 'created_at', op: 'GREATER_THAN_OR_EQUAL' as const, value: startIso },
    { field: 'created_at', op: 'LESS_THAN' as const, value: endIso },
  ];
  // Bộ đếm AI tính ngày theo giờ quốc tế: ngày quốc tế cùng tên bắt đầu lúc 7 giờ sáng giờ Việt Nam.
  const aiDayIndex = Math.floor((window.startMs + VN_OFFSET_MS) / DAY_MS);
  const { firestore } = deps;

  const [users, workspacesTotal, workspacesNew, transactionsNew, errorsNew, feedbackNew, ai] =
    await Promise.all([
      deps.listUsers(),
      firestore.aggregate({ collectionId: 'workspaces' }),
      firestore.aggregate({ collectionId: 'workspaces', filters: createdInWindow }),
      firestore.aggregate({ collectionId: 'transactions', allDescendants: true, filters: createdInWindow }),
      firestore.aggregate({ collectionId: 'system_error_logs', filters: createdInWindow }),
      firestore.aggregate({ collectionId: 'system_feedback', filters: createdInWindow }),
      firestore.aggregate(
        { collectionId: 'ai_usage', filters: [{ field: 'day_index', op: 'EQUAL', value: aiDayIndex }] },
        'day_count',
      ),
    ]);

  return {
    date: window.dateKey,
    ...summarizeUsers(users, window),
    workspaces_total: workspacesTotal.count,
    workspaces_new: workspacesNew.count,
    transactions_new: transactionsNew.count,
    errors_new: errorsNew.count,
    feedback_new: feedbackNew.count,
    ai_questions: ai.sum,
    computed_at: new Date(deps.nowMs).toISOString(),
    source: deps.source,
  };
}

export async function saveUsageStats(
  firestore: FirestoreRestClient,
  record: UsageStatsRecord,
): Promise<void> {
  await firestore.setDocument(`${STATS_COLLECTION}/${record.date}`, { ...record });
}

/** Xoá các ngày cũ hơn 400 ngày. */
export async function pruneOldUsageStats(firestore: FirestoreRestClient, nowMs: number): Promise<number> {
  const cutoffKey = vnDateKey(nowMs - STATS_KEEP_DAYS * DAY_MS);
  const ids = await firestore.listDocumentIds(
    { collectionId: STATS_COLLECTION, filters: [{ field: 'date', op: 'LESS_THAN', value: cutoffKey }] },
    PRUNE_BATCH,
  );
  await firestore.deleteDocuments(ids.map((id) => `${STATS_COLLECTION}/${id}`));
  return ids.length;
}

/** Còn bao nhiêu mili giây nữa mới được đếm lại (0 = đếm được ngay). */
export function recountWaitMs(lastComputedAt: unknown, nowMs: number): number {
  if (typeof lastComputedAt !== 'string') return 0;
  const lastMs = Date.parse(lastComputedAt);
  if (!Number.isFinite(lastMs)) return 0;
  return Math.max(0, lastMs + RECOUNT_COOLDOWN_MS - nowMs);
}
