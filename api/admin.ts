// Cổng quản trị: một hàm Vercel duy nhất cho các việc cần quyền cao của trang /ghost
// (gói Hobby của Vercel giới hạn 12 hàm, nên mọi việc quản trị đi chung một cửa).
// Dùng khoá dịch vụ Firebase trong biến môi trường FIREBASE_SERVICE_ACCOUNT, chỉ có trên Vercel.
//
// - GET  /api/admin?task=daily-stats  (tác vụ hằng ngày của Vercel, kèm CRON_SECRET)
// - POST /api/admin { action: 'stats.recount' }  (quản trị viên, kèm mã đăng nhập Firebase)
// - POST /api/admin { action: 'support.lookup', code | feedbackId | email/uid + reason }  (quản trị viên)
// - POST /api/admin { action: 'account.lock' | 'account.unlock' | 'ai.block' | 'ai.unblock'
//                     | 'sharing.lock' | 'sharing.unlock' | 'locks.list', ... }  (quản trị viên)
// - POST /api/admin { action: 'push.preview' | 'push.send' | 'push.history', ... }  (quản trị viên)
// - GET  /api/admin?task=contact  (công khai: email liên hệ cho người bị khóa tài khoản)
import { DEFAULT_SUPPORT_EMAIL, normalizeSupportEmail } from '../src/core/moderation.ts';
import {
  adminError,
  resolveAdminRole,
  secretsMatch,
  type AdminAction,
  type AdminResult,
  type AdminRole,
} from './_lib/adminGate.ts';
import { pruneExpiredAdminData, sendDailyAdminAlert } from './_lib/cronMaintenance.ts';
import { getRuntimeEnv, resolveFirebaseTarget, wrapFetch, type RuntimeEnv } from './_lib/firebaseEnv.ts';
import { readBearerToken, verifyFirebaseIdToken, type VerifiedFirebaseUser } from './_lib/firebaseIdToken.ts';
import { FirestoreRestClient } from './_lib/firestoreRest.ts';
import { getGoogleAccessToken, readServiceAccount, ServiceAccountMissingError } from './_lib/googleAuth.ts';
import {
  applyCorsHeaders,
  headerValue,
  PayloadTooLargeError,
  readNodeRequestBody,
  type NodeLikeReq,
  type NodeLikeRes,
} from './_lib/http.ts';
import { listAuthUserActivity } from './_lib/identityToolkit.ts';
import {
  blockAi,
  listLocks,
  lockAccount,
  lockSharing,
  readSupportEmail,
  unblockAi,
  unlockAccount,
  unlockSharing,
} from './_lib/moderation.ts';
import { listPushHistory, previewPush, sendPush } from './_lib/pushNotify.ts';
import { supportLookup } from './_lib/supportLookup.ts';
import { getSystemHealth } from './_lib/systemHealth.ts';
import {
  computeUsageStats,
  previousVnDay,
  pruneOldUsageStats,
  recountWaitMs,
  saveUsageStats,
  STATS_COLLECTION,
  type UsageStatsRecord,
} from './_lib/usageStats.ts';

export interface HandleAdminParams {
  method?: string;
  authHeader?: string;
  task?: string;
  body?: unknown;
  env?: RuntimeEnv;
  fetchImpl?: typeof fetch;
  nowMs?: number;
}

interface ServerClients {
  firestore: FirestoreRestClient;
  accessToken: string;
  target: ReturnType<typeof resolveFirebaseTarget>;
}

async function connectServer(env: RuntimeEnv, fetchImpl: typeof fetch, nowMs: number): Promise<ServerClients> {
  const account = readServiceAccount(env);
  const target = resolveFirebaseTarget(env);
  const accessToken = await getGoogleAccessToken(account, fetchImpl, nowMs);
  return { firestore: new FirestoreRestClient(target, accessToken, fetchImpl), accessToken, target };
}

async function countAndSave(
  server: ServerClients,
  fetchImpl: typeof fetch,
  nowMs: number,
  source: UsageStatsRecord['source'],
): Promise<UsageStatsRecord> {
  const record = await computeUsageStats({
    firestore: server.firestore,
    listUsers: () => listAuthUserActivity(server.target, server.accessToken, fetchImpl),
    nowMs,
    source,
  });
  await saveUsageStats(server.firestore, record);
  await pruneOldUsageStats(server.firestore, nowMs);
  return record;
}

const recountStats: AdminAction = async (ctx) => {
  const { dateKey } = previousVnDay(ctx.nowMs);
  const existing = await ctx.firestore.getDocument(`${STATS_COLLECTION}/${dateKey}`);
  const waitMs = recountWaitMs(existing?.computed_at, ctx.nowMs);
  if (waitMs > 0) {
    return adminError(429, 'COOLDOWN', { retryAfterSec: Math.ceil(waitMs / 1000) });
  }
  const stats = await countAndSave(ctx, ctx.fetchImpl, ctx.nowMs, 'manual');
  return { status: 200, body: { ok: true, stats } };
};

interface ActionEntry {
  handler: AdminAction;
  minRole: AdminRole;
}

const ACTIONS: Record<string, ActionEntry> = {
  'stats.recount': { handler: recountStats, minRole: 'SUPER_ADMIN' },
  'system.health': { handler: getSystemHealth, minRole: 'SUPPORT' },
  'support.lookup': { handler: supportLookup, minRole: 'SUPPORT' },
  'account.lock': { handler: lockAccount, minRole: 'SUPER_ADMIN' },
  'account.unlock': { handler: unlockAccount, minRole: 'SUPER_ADMIN' },
  'ai.block': { handler: blockAi, minRole: 'SUPER_ADMIN' },
  'ai.unblock': { handler: unblockAi, minRole: 'SUPER_ADMIN' },
  'sharing.lock': { handler: lockSharing, minRole: 'SUPER_ADMIN' },
  'sharing.unlock': { handler: unlockSharing, minRole: 'SUPER_ADMIN' },
  'locks.list': { handler: listLocks, minRole: 'SUPPORT' },
  'push.preview': { handler: previewPush, minRole: 'SUPPORT' },
  'push.send': { handler: sendPush, minRole: 'SUPER_ADMIN' },
  'push.history': { handler: listPushHistory, minRole: 'SUPPORT' },
};

/** Không cần đăng nhập. Lỗi gì cũng trả email mặc định, để màn hình tạm khóa luôn có cách liên hệ. */
async function readContact(params: HandleAdminParams, env: RuntimeEnv): Promise<AdminResult> {
  const fetchImpl = wrapFetch(params.fetchImpl);
  try {
    const server = await connectServer(env, fetchImpl, params.nowMs ?? Date.now());
    return { status: 200, body: { supportEmail: normalizeSupportEmail(await readSupportEmail(server)) } };
  } catch {
    return { status: 200, body: { supportEmail: DEFAULT_SUPPORT_EMAIL } };
  }
}

async function runDailyCron(params: HandleAdminParams, env: RuntimeEnv): Promise<AdminResult> {
  const fetchImpl = wrapFetch(params.fetchImpl);
  const nowMs = params.nowMs ?? Date.now();
  const given = readBearerToken(params.authHeader) ?? '';
  // Không có CRON_SECRET thì từ chối luôn, để không ai gọi thay tác vụ hằng ngày.
  if (!secretsMatch(given, (env.CRON_SECRET || '').trim())) {
    return adminError(401, 'UNAUTHORIZED');
  }
  const server = await connectServer(env, fetchImpl, nowMs);
  const stats = await countAndSave(server, fetchImpl, nowMs, 'cron');
  await Promise.all([
    pruneExpiredAdminData(server.firestore, nowMs).catch(() => undefined),
    sendDailyAdminAlert({ stats, env, fetchImpl, nowMs }),
  ]);
  return { status: 200, body: { ok: true, date: stats.date } };
}

async function runAdminAction(params: HandleAdminParams, env: RuntimeEnv): Promise<AdminResult> {
  const fetchImpl = wrapFetch(params.fetchImpl);
  const nowMs = params.nowMs ?? Date.now();
  const token = readBearerToken(params.authHeader);
  if (!token) return adminError(401, 'UNAUTHORIZED');

  let caller: VerifiedFirebaseUser;
  try {
    caller = await verifyFirebaseIdToken(token, resolveFirebaseTarget(env).projectId, { fetchImpl, nowMs });
  } catch {
    return adminError(401, 'UNAUTHORIZED');
  }

  const body = (params.body && typeof params.body === 'object' ? params.body : {}) as Record<string, unknown>;
  const entry = typeof body.action === 'string' ? ACTIONS[body.action] : undefined;
  if (!entry) return adminError(400, 'UNKNOWN_ACTION');

  const server = await connectServer(env, fetchImpl, nowMs);
  const adminRole = await resolveAdminRole(server.firestore, caller);
  if (!adminRole) {
    return adminError(403, 'FORBIDDEN');
  }
  if (entry.minRole === 'SUPER_ADMIN' && adminRole !== 'SUPER_ADMIN') {
    return adminError(403, 'FORBIDDEN');
  }
  return entry.handler({ ...server, caller, adminRole, fetchImpl, nowMs, env, body });
}

export async function handleAdminCore(params: HandleAdminParams): Promise<AdminResult> {
  const method = (params.method || 'POST').toUpperCase();
  if (method === 'OPTIONS') return { status: 204, body: {} };
  const env = getRuntimeEnv(params.env);
  try {
    if (method === 'GET' && params.task === 'daily-stats') return await runDailyCron(params, env);
    if (method === 'GET' && params.task === 'contact') return await readContact(params, env);
    if (method === 'POST') return await runAdminAction(params, env);
    return adminError(405, 'METHOD_NOT_ALLOWED');
  } catch (error) {
    if (error instanceof ServiceAccountMissingError) return adminError(503, 'ADMIN_NOT_CONFIGURED');
    return adminError(500, 'ADMIN_FAILED');
  }
}

function readTask(req: NodeLikeReq): string | undefined {
  const fromQuery = req.query?.task;
  if (typeof fromQuery === 'string') return fromQuery;
  if (Array.isArray(fromQuery)) return fromQuery[0];
  try {
    return new URL(req.url || '', 'http://localhost').searchParams.get('task') ?? undefined;
  } catch {
    return undefined;
  }
}

export default async function handler(req: NodeLikeReq, res: NodeLikeRes): Promise<void> {
  applyCorsHeaders(req, res, 'GET, POST, OPTIONS');
  const method = (req.method || '').toUpperCase();
  const task = readTask(req);
  let body: unknown;
  if (method === 'POST') {
    try {
      body = await readNodeRequestBody(req);
    } catch (err) {
      if (err instanceof PayloadTooLargeError) {
        res.status(413).json({ error: 'Payload too large.', code: 'PAYLOAD_TOO_LARGE' });
        return;
      }
      throw err;
    }
  }
  const result = await handleAdminCore({
    method: req.method,
    authHeader: headerValue(req, 'authorization'),
    task,
    body,
  });
  if (result.status === 204) {
    res.status(204).end();
    return;
  }
  if (method === 'GET' && task === 'contact') res.setHeader('Cache-Control', 'public, s-maxage=3600');
  res.status(result.status).json(result.body);
}
