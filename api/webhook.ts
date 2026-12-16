// Cổng Webhook theo Quỹ (Phạm vi A — bắn thủ công): một hàm Vercel duy nhất cho toàn bộ quản lý và gửi webhook.
// - POST /api/webhook { action: 'webhook.list' | 'webhook.create' | 'webhook.update' | 'webhook.delete'
//                              | 'webhook.test' | 'webhook.send' | 'webhook.deliveries', workspaceId, ... }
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
import type { DnsLookupFn } from './_lib/webhookSafety.ts';
import {
  createWebhook,
  deleteWebhook,
  listWebhookDeliveries,
  listWebhooks,
  sendWebhookMessage,
  testWebhook,
  updateWebhook,
  type WebhookActionContext,
  type WebhookResult,
} from './_lib/workspaceWebhooks.ts';

export interface HandleWebhookParams {
  method?: string;
  authHeader?: string;
  body?: unknown;
  env?: RuntimeEnv;
  fetchImpl?: typeof fetch;
  dnsLookup?: DnsLookupFn;
  nowMs?: number;
}

type WebhookActionHandler = (ctx: WebhookActionContext) => Promise<WebhookResult>;

const ACTIONS: Record<string, WebhookActionHandler> = {
  'webhook.list': listWebhooks,
  'webhook.create': createWebhook,
  'webhook.update': updateWebhook,
  'webhook.delete': deleteWebhook,
  'webhook.test': testWebhook,
  'webhook.send': sendWebhookMessage,
  'webhook.deliveries': listWebhookDeliveries,
};

export async function handleWebhookCore(params: HandleWebhookParams): Promise<WebhookResult> {
  const method = (params.method || 'POST').toUpperCase();
  if (method === 'OPTIONS') return { status: 204, body: {} };
  if (method !== 'POST') return { status: 405, body: { code: 'METHOD_NOT_ALLOWED' } };

  const env = getRuntimeEnv(params.env);
  const fetchImpl = wrapFetch(params.fetchImpl);
  const nowMs = params.nowMs ?? Date.now();

  const token = readBearerToken(params.authHeader);
  if (!token) return { status: 401, body: { code: 'UNAUTHORIZED' } };

  const target = resolveFirebaseTarget(env);
  let caller: VerifiedFirebaseUser;
  try {
    caller = await verifyFirebaseIdToken(token, target.projectId, { fetchImpl, nowMs });
  } catch {
    return { status: 401, body: { code: 'UNAUTHORIZED' } };
  }

  const body = (params.body && typeof params.body === 'object' ? params.body : {}) as Record<string, unknown>;
  const handler = typeof body.action === 'string' ? ACTIONS[body.action] : undefined;
  if (!handler) return { status: 400, body: { code: 'UNKNOWN_ACTION' } };

  try {
    const account = readServiceAccount(env);
    const accessToken = await getGoogleAccessToken(account, fetchImpl, nowMs);
    const firestore = new FirestoreRestClient(target, accessToken, fetchImpl);
    return await handler({
      caller,
      firestore,
      fetchImpl,
      dnsLookup: params.dnsLookup,
      nowMs,
      env,
      body,
    });
  } catch (error) {
    if (error instanceof ServiceAccountMissingError) {
      return { status: 503, body: { code: 'WEBHOOK_NOT_CONFIGURED' } };
    }
    return { status: 500, body: { code: 'WEBHOOK_FAILED' } };
  }
}

export default async function handler(req: NodeLikeReq, res: NodeLikeRes): Promise<void> {
  applyCorsHeaders(req, res, 'POST, OPTIONS');
  const method = (req.method || '').toUpperCase();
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
  const result = await handleWebhookCore({
    method: req.method,
    authHeader: headerValue(req, 'authorization'),
    body,
  });
  if (result.status === 204) {
    res.status(204).end();
    return;
  }
  res.status(result.status).json(result.body);
}
