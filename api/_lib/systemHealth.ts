import type { AdminAction, AdminActionContext } from './adminGate.ts';
import { isValidAdminAlertWebhookUrl, parseErrorAlertThreshold } from './cronMaintenance.ts';
import { previousVnDay, STATS_COLLECTION } from './usageStats.ts';

export interface SystemHealthReport {
  checkedAt: string;
  status: 'healthy' | 'degraded';
  statsFresh: boolean;
  latestStatsDate: string | null;
  expectedStatsDate: string;
  errorsLast24h: number;
  newFeedbackCount: number;
  activeLocksCount: number;
  aiConfigured: boolean;
  pushConfigured: boolean;
  cronConfigured: boolean;
  webhookConfigured: boolean;
}

const ONE_DAY_MS = 24 * 3_600_000;

/** Báo cáo sức khỏe hệ thống tức thì cho quản trị viên (chỉ gồm cờ cấu hình và số đếm, không lộ bí mật). */
export const getSystemHealth: AdminAction = async (ctx: AdminActionContext) => {
  const { dateKey: expectedStatsDate } = previousVnDay(ctx.nowMs);
  const cutoff24hIso = new Date(ctx.nowMs - ONE_DAY_MS).toISOString();

  const [latestStats, errors24h, newFeedback, activeLocks] = await Promise.all([
    ctx.firestore.queryDocuments(
      { collectionId: STATS_COLLECTION, orderBy: { field: 'date', direction: 'DESCENDING' } },
      1,
      ['date'],
    ),
    ctx.firestore.aggregate({
      collectionId: 'system_error_logs',
      filters: [{ field: 'created_at', op: 'GREATER_THAN_OR_EQUAL', value: cutoff24hIso }],
    }),
    ctx.firestore.aggregate({
      collectionId: 'system_feedback',
      filters: [{ field: 'status', op: 'EQUAL', value: 'NEW' }],
    }),
    ctx.firestore.aggregate({
      collectionId: 'moderation_locks',
      filters: [{ field: 'active', op: 'EQUAL', value: true }],
    }),
  ]);

  const latestStatsDate =
    typeof latestStats[0]?.data?.date === 'string' && latestStats[0].data.date
      ? latestStats[0].data.date
      : null;
  const statsFresh = latestStatsDate !== null && latestStatsDate >= expectedStatsDate;
  const threshold = parseErrorAlertThreshold(ctx.env.ADMIN_ERROR_ALERT_THRESHOLD);
  const errorsLast24h = errors24h.count;

  const cronConfigured = Boolean((ctx.env.CRON_SECRET || '').trim());
  const aiConfigured = Boolean((ctx.env.GROQ_API_KEY || '').trim());
  const pushConfigured = Boolean((ctx.env.FIREBASE_SERVICE_ACCOUNT || '').trim());
  const webhookConfigured = isValidAdminAlertWebhookUrl(ctx.env.ADMIN_ALERT_WEBHOOK_URL);

  const degraded = !statsFresh || errorsLast24h >= threshold;
  const health: SystemHealthReport = {
    checkedAt: new Date(ctx.nowMs).toISOString(),
    status: degraded ? 'degraded' : 'healthy',
    statsFresh,
    latestStatsDate,
    expectedStatsDate,
    errorsLast24h,
    newFeedbackCount: newFeedback.count,
    activeLocksCount: activeLocks.count,
    aiConfigured,
    pushConfigured,
    cronConfigured,
    webhookConfigured,
  };

  return { status: 200, body: { ok: true, health } };
};
