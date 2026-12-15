import type { FirestoreRestClient } from './firestoreRest.ts';
import type { UsageStatsRecord } from './usageStats.ts';

const DAY_MS = 86_400_000;
const ERROR_LOG_KEEP_DAYS = 90;
const ADMIN_LOG_KEEP_DAYS = 365;
const PUSH_DAILY_KEEP_DAYS = 30;
const PRUNE_BATCH_SIZE = 200;
const DEFAULT_ERROR_ALERT_THRESHOLD = 20;
const WEBHOOK_TIMEOUT_MS = 5000;

export interface PrunedAdminDataSummary {
  supportCodesDeleted: number;
  errorLogsDeleted: number;
  adminLogsDeleted: number;
  pushDailyDeleted: number;
}

export interface DailyAlertOutcome {
  sent: boolean;
  reason?: 'NOT_CONFIGURED' | 'BELOW_THRESHOLD' | 'DELIVERY_FAILED';
  status?: number;
}

function isDisallowedWebhookHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || !host.includes('.')) {
    return host === 'localhost' || host === '::1' || !host.includes('.');
  }
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }
  if (
    host.startsWith('127.') ||
    host.startsWith('10.') ||
    host.startsWith('192.168.') ||
    host.startsWith('169.254.') ||
    host.startsWith('0.') ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host)
  ) {
    return true;
  }
  if (/^(::1|fc|fd|fe80)/i.test(host)) {
    return true;
  }
  return false;
}

export function isValidAdminAlertWebhookUrl(raw: string | undefined): boolean {
  const trimmed = (raw || '').trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return false;
    return !isDisallowedWebhookHost(parsed.hostname);
  } catch {
    return false;
  }
}

export function parseErrorAlertThreshold(raw: string | undefined): number {
  const n = Number((raw || '').trim());
  if (!Number.isFinite(n) || n < 1) return DEFAULT_ERROR_ALERT_THRESHOLD;
  return Math.min(10_000, Math.floor(n));
}

async function pruneCollectionByCutoff(
  firestore: FirestoreRestClient,
  collectionId: string,
  field: string,
  cutoffIso: string,
  valueType?: 'timestamp',
): Promise<number> {
  const ids = await firestore.listDocumentIds(
    {
      collectionId,
      filters: [{ field, op: 'LESS_THAN', value: cutoffIso, ...(valueType ? { valueType } : {}) }],
    },
    PRUNE_BATCH_SIZE,
  );
  await firestore.deleteDocuments(ids.map((id) => `${collectionId}/${id}`));
  return ids.length;
}

/** Dọn mã hỗ trợ hết hạn và nhật ký cũ quá hạn lưu giữ trong tác vụ cron hằng ngày. */
export async function pruneExpiredAdminData(
  firestore: FirestoreRestClient,
  nowMs: number,
): Promise<PrunedAdminDataSummary> {
  const nowIso = new Date(nowMs).toISOString();
  const errorCutoffIso = new Date(nowMs - ERROR_LOG_KEEP_DAYS * DAY_MS).toISOString();
  const adminCutoffIso = new Date(nowMs - ADMIN_LOG_KEEP_DAYS * DAY_MS).toISOString();
  const pushDailyCutoffIso = new Date(nowMs - PUSH_DAILY_KEEP_DAYS * DAY_MS).toISOString();

  const [supportCodesDeleted, errorLogsDeleted, adminLogsDeleted, pushDailyDeleted] = await Promise.all([
    pruneCollectionByCutoff(firestore, 'support_codes', 'expires_at', nowIso, 'timestamp'),
    pruneCollectionByCutoff(firestore, 'system_error_logs', 'created_at', errorCutoffIso),
    pruneCollectionByCutoff(firestore, 'system_admin_logs', 'created_at', adminCutoffIso),
    pruneCollectionByCutoff(firestore, 'push_daily', 'sent_at', pushDailyCutoffIso),
  ]);

  return {
    supportCodesDeleted,
    errorLogsDeleted,
    adminLogsDeleted,
    pushDailyDeleted,
  };
}

/** Gửi cảnh báo webhook HTTPS khi số lỗi ngày vượt ngưỡng cấu hình. */
export async function sendDailyAdminAlert(params: {
  stats: UsageStatsRecord;
  env: Record<string, string | undefined>;
  fetchImpl: typeof fetch;
  nowMs: number;
}): Promise<DailyAlertOutcome> {
  const webhookUrl = (params.env.ADMIN_ALERT_WEBHOOK_URL || '').trim();
  if (!isValidAdminAlertWebhookUrl(webhookUrl)) {
    return { sent: false, reason: 'NOT_CONFIGURED' };
  }
  const threshold = parseErrorAlertThreshold(params.env.ADMIN_ERROR_ALERT_THRESHOLD);
  if (params.stats.errors_new < threshold) {
    return { sent: false, reason: 'BELOW_THRESHOLD' };
  }

  try {
    const signal =
      typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
        ? AbortSignal.timeout(WEBHOOK_TIMEOUT_MS)
        : undefined;
    const resp = await params.fetchImpl(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        event: 'admin.daily_error_threshold',
        date: params.stats.date,
        errorsNew: params.stats.errors_new,
        threshold,
        feedbackNew: params.stats.feedback_new,
        usersActive1d: params.stats.users_active_1d,
        aiQuestions: params.stats.ai_questions,
        sentAt: new Date(params.nowMs).toISOString(),
      }),
      ...(signal ? { signal } : {}),
    });
    if (!resp.ok) {
      return { sent: false, reason: 'DELIVERY_FAILED', status: resp.status };
    }
    return { sent: true, status: resp.status };
  } catch {
    return { sent: false, reason: 'DELIVERY_FAILED' };
  }
}
