import { beforeEach, describe, expect, it } from 'vitest';
import { handleAdminCore } from '../api/admin.ts';
import { resetIdTokenCacheForTests } from '../api/_lib/firebaseIdToken.ts';
import { fromFirestoreFields, toFirestoreFields, type PlainValue } from '../api/_lib/firestoreRest.ts';
import { resetGoogleAuthCacheForTests } from '../api/_lib/googleAuth.ts';
import { toAuthUserActivity } from '../api/_lib/identityToolkit.ts';
import { previousVnDay, recountWaitMs, summarizeUsers } from '../api/_lib/usageStats.ts';
import { makeServiceAccountJson, makeSignedFirebaseToken } from './helpers/firebaseTestTokens.ts';

const PROJECT_ID = 'fundhubcc';
const DOCS_PREFIX = `projects/${PROJECT_ID}/databases/fundhubdb/documents/`;
const CRON_NOW_MS = Date.parse('2026-12-11T00:05:00.000Z'); // 7 giờ 05 sáng 11/12 giờ Việt Nam
const DAY_MS = 86_400_000;

const AUTH_USERS = [
  // Tạo và dùng hôm qua (giờ Việt Nam).
  { createdAt: String(Date.parse('2026-12-10T03:00:00Z')), lastLoginAt: String(Date.parse('2026-12-10T03:00:00Z')) },
  // Dùng 5 ngày trước, chỉ có lần làm mới phiên (dạng ISO).
  { createdAt: String(Date.parse('2026-11-01T00:00:00Z')), lastRefreshAt: '2026-12-06T10:00:00.000Z' },
  // Lâu rồi không dùng.
  { createdAt: String(Date.parse('2026-10-01T00:00:00Z')), lastLoginAt: String(Date.parse('2026-11-20T00:00:00Z')) },
  // Tạo sáng nay, sau khi hết ngày hôm qua.
  { createdAt: String(Date.parse('2026-12-10T18:00:00Z')), lastLoginAt: String(Date.parse('2026-12-10T18:00:00Z')) },
];

const AGGREGATES: Record<string, { count: number; sum?: number }> = {
  workspaces: { count: 7 },
  'workspaces|filtered': { count: 2 },
  'transactions|filtered': { count: 15 },
  'system_error_logs|filtered': { count: 3 },
  'system_feedback|filtered': { count: 1 },
  'ai_usage|filtered': { count: 4, sum: 9 },
};

interface FakeServer {
  fetchImpl: typeof fetch;
  docs: Map<string, Record<string, PlainValue>>;
  aggregationBodies: Array<Record<string, any>>;
  calls: string[];
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function makeFakeServer(jwk: JsonWebKey): FakeServer {
  const docs = new Map<string, Record<string, PlainValue>>();
  const aggregationBodies: Array<Record<string, any>> = [];
  const calls: string[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    calls.push(`${init?.method ?? 'GET'} ${url}`);
    if (url.includes('/jwk/securetoken')) return jsonResponse({ keys: [jwk] });
    if (url === 'https://oauth2.googleapis.com/token') {
      return jsonResponse({ access_token: 'google_access_token', expires_in: 3600 });
    }
    if (url.includes('accounts:batchGet')) return jsonResponse({ users: AUTH_USERS });
    if (url.endsWith(':runAggregationQuery')) {
      const body = JSON.parse(String(init?.body));
      aggregationBodies.push(body);
      const query = body.structuredAggregationQuery.structuredQuery;
      const key = `${query.from[0].collectionId}${query.where ? '|filtered' : ''}`;
      const found = AGGREGATES[key] ?? { count: 0 };
      const aggregateFields: Record<string, unknown> = { n: { integerValue: String(found.count) } };
      if (found.sum !== undefined) aggregateFields.s = { integerValue: String(found.sum) };
      return jsonResponse([{ result: { aggregateFields } }]);
    }
    if (url.endsWith(':runQuery')) return jsonResponse([]);
    if (url.endsWith(':commit')) {
      const body = JSON.parse(String(init?.body)) as {
        writes: Array<{ update?: { name: string; fields: any }; delete?: string }>;
      };
      for (const write of body.writes) {
        if (write.update) docs.set(write.update.name.replace(DOCS_PREFIX, ''), fromFirestoreFields(write.update.fields));
        if (write.delete) docs.delete(write.delete.replace(DOCS_PREFIX, ''));
      }
      return jsonResponse({});
    }
    const docPath = url.split('/documents/')[1];
    if (docPath && (init?.method ?? 'GET') === 'GET') {
      const data = docs.get(docPath);
      return data ? jsonResponse({ fields: toFirestoreFields(data) }) : jsonResponse({}, 404);
    }
    return jsonResponse({ error: `unexpected ${url}` }, 500);
  };
  return { fetchImpl, docs, aggregationBodies, calls };
}

let serviceAccountJson = '';

async function setup(params: { uid?: string; claims?: Record<string, unknown> } = {}) {
  const { token, jwk } = await makeSignedFirebaseToken({
    projectId: PROJECT_ID,
    uid: params.uid ?? 'uid_ghost',
    nowSec: Math.floor(CRON_NOW_MS / 1000),
    claims: { email: 'ghost@example.com', ...params.claims },
  });
  const server = makeFakeServer(jwk);
  const env = {
    FIREBASE_PROJECT_ID: PROJECT_ID,
    FIREBASE_SERVICE_ACCOUNT: serviceAccountJson,
    CRON_SECRET: 'cron_secret_value',
  };
  return { token, server, env };
}

beforeEach(async () => {
  resetIdTokenCacheForTests();
  resetGoogleAuthCacheForTests();
  if (!serviceAccountJson) serviceAccountJson = await makeServiceAccountJson(PROJECT_ID);
});

describe('usage stats helpers', () => {
  it('counts the previous day in Vietnam time (cron runs at 7am Vietnam)', () => {
    const window = previousVnDay(CRON_NOW_MS);
    expect(window.dateKey).toBe('2026-12-10');
    expect(new Date(window.startMs).toISOString()).toBe('2026-12-09T17:00:00.000Z');
    expect(new Date(window.endMs).toISOString()).toBe('2026-12-10T17:00:00.000Z');
    // Một phút trước nửa đêm giờ Việt Nam vẫn là ngày 11, nên "hôm qua" vẫn là ngày 10.
    expect(previousVnDay(Date.parse('2026-12-11T16:59:00Z')).dateKey).toBe('2026-12-10');
    expect(previousVnDay(Date.parse('2026-12-11T17:00:00Z')).dateKey).toBe('2026-12-11');
  });

  it('summarizes sign-in activity without keeping anything about who the users are', () => {
    const users = AUTH_USERS.map(toAuthUserActivity);
    expect(summarizeUsers(users, previousVnDay(CRON_NOW_MS))).toEqual({
      users_total: 4,
      users_new: 1,
      users_active_1d: 2,
      users_active_7d: 3,
    });
    expect(toAuthUserActivity({})).toEqual({ createdAtMs: null, lastActiveMs: null });
  });

  it('allows a recount only 10 minutes after the last count', () => {
    const now = CRON_NOW_MS;
    expect(recountWaitMs(undefined, now)).toBe(0);
    expect(recountWaitMs('not a date', now)).toBe(0);
    expect(recountWaitMs(new Date(now - 3 * 60_000).toISOString(), now)).toBe(7 * 60_000);
    expect(recountWaitMs(new Date(now - 11 * 60_000).toISOString(), now)).toBe(0);
  });
});

describe('admin gateway: daily stats task', () => {
  it('refuses the daily task without the right CRON_SECRET, or when none is set', async () => {
    const { server, env } = await setup();
    const base = { method: 'GET', task: 'daily-stats', fetchImpl: server.fetchImpl, nowMs: CRON_NOW_MS };
    expect((await handleAdminCore({ ...base, env })).status).toBe(401);
    expect((await handleAdminCore({ ...base, env, authHeader: 'Bearer wrong' })).status).toBe(401);
    const noSecret = { ...env, CRON_SECRET: '' };
    expect((await handleAdminCore({ ...base, env: noSecret, authHeader: 'Bearer ' })).status).toBe(401);
    expect(server.docs.size).toBe(0);
  });

  it('counts yesterday and saves only the date and numbers', async () => {
    const { server, env } = await setup();
    const result = await handleAdminCore({
      method: 'GET',
      task: 'daily-stats',
      authHeader: 'Bearer cron_secret_value',
      env,
      fetchImpl: server.fetchImpl,
      nowMs: CRON_NOW_MS,
    });
    expect(result).toEqual({ status: 200, body: { ok: true, date: '2026-12-10' } });
    expect(server.docs.get('system_stats/2026-12-10')).toEqual({
      date: '2026-12-10',
      users_total: 4,
      users_new: 1,
      users_active_1d: 2,
      users_active_7d: 3,
      workspaces_total: 7,
      workspaces_new: 2,
      transactions_new: 15,
      errors_new: 3,
      feedback_new: 1,
      ai_questions: 9,
      computed_at: new Date(CRON_NOW_MS).toISOString(),
      source: 'cron',
    });

    const transactionsQuery = server.aggregationBodies
      .map((b) => b.structuredAggregationQuery.structuredQuery)
      .find((q) => q.from[0].collectionId === 'transactions');
    expect(transactionsQuery.from[0].allDescendants).toBe(true);
    const aiQuery = server.aggregationBodies.find(
      (b) => b.structuredAggregationQuery.structuredQuery.from[0].collectionId === 'ai_usage',
    );
    expect(aiQuery?.structuredAggregationQuery.structuredQuery.where.fieldFilter.value).toEqual({
      integerValue: String(Date.parse('2026-12-10T00:00:00Z') / DAY_MS),
    });
  });

  it('says the gateway is not set up when the Firebase service key is missing', async () => {
    const { server, env } = await setup();
    const result = await handleAdminCore({
      method: 'GET',
      task: 'daily-stats',
      authHeader: 'Bearer cron_secret_value',
      env: { ...env, FIREBASE_SERVICE_ACCOUNT: '' },
      fetchImpl: server.fetchImpl,
      nowMs: CRON_NOW_MS,
    });
    expect(result).toEqual({ status: 503, body: { code: 'ADMIN_NOT_CONFIGURED' } });
  });
});

describe('admin gateway: recount now', () => {
  it('rejects signed-out callers and people who are not admins', async () => {
    const { token, server, env } = await setup({ uid: 'uid_plain' });
    const base = { method: 'POST', body: { action: 'stats.recount' }, env, fetchImpl: server.fetchImpl, nowMs: CRON_NOW_MS };
    expect((await handleAdminCore(base)).status).toBe(401);
    expect((await handleAdminCore({ ...base, authHeader: 'Bearer not.a.token' })).status).toBe(401);
    expect(await handleAdminCore({ ...base, authHeader: `Bearer ${token}` })).toEqual({
      status: 403,
      body: { code: 'FORBIDDEN' },
    });
    expect(server.docs.has('system_stats/2026-12-10')).toBe(false);
  });

  it('lets an admin recount, then asks to wait 10 minutes before the next one', async () => {
    const { token, server, env } = await setup();
    server.docs.set('system_admins/uid_ghost', { active: true });
    const base = {
      method: 'POST',
      authHeader: `Bearer ${token}`,
      body: { action: 'stats.recount' },
      env,
      fetchImpl: server.fetchImpl,
    };

    const first = await handleAdminCore({ ...base, nowMs: CRON_NOW_MS });
    expect(first.status).toBe(200);
    expect((first.body.stats as Record<string, unknown>).source).toBe('manual');
    expect(server.docs.get('system_stats/2026-12-10')?.users_total).toBe(4);

    const second = await handleAdminCore({ ...base, nowMs: CRON_NOW_MS + 60_000 });
    expect(second).toEqual({ status: 429, body: { code: 'COOLDOWN', retryAfterSec: 540 } });
  });

  it('accepts the admin claim on the account itself, like the Firestore rules do', async () => {
    const { token, server, env } = await setup({ claims: { admin: true } });
    const result = await handleAdminCore({
      method: 'POST',
      authHeader: `Bearer ${token}`,
      body: { action: 'stats.recount' },
      env,
      fetchImpl: server.fetchImpl,
      nowMs: CRON_NOW_MS,
    });
    expect(result.status).toBe(200);
  });

  it('rejects unknown actions before touching the database', async () => {
    const { token, server, env } = await setup();
    const result = await handleAdminCore({
      method: 'POST',
      authHeader: `Bearer ${token}`,
      body: { action: 'users.deleteAll' },
      env,
      fetchImpl: server.fetchImpl,
      nowMs: CRON_NOW_MS,
    });
    expect(result).toEqual({ status: 400, body: { code: 'UNKNOWN_ACTION' } });
    expect(server.calls.some((c) => c.includes('firestore.googleapis.com'))).toBe(false);
  });
});
