import { beforeEach, describe, expect, it } from 'vitest';
import { handleAdminCore } from '../api/admin.ts';
import { resetIdTokenCacheForTests } from '../api/_lib/firebaseIdToken.ts';
import {
  fromFirestoreFields,
  fromFirestoreValue,
  toFirestoreFields,
  type FirestoreValue,
  type PlainValue,
} from '../api/_lib/firestoreRest.ts';
import { resetGoogleAuthCacheForTests } from '../api/_lib/googleAuth.ts';
import { aiDayIndex } from '../src/core/aiUsageLimit.ts';
import { generateSupportCode, normalizeSupportCode, SUPPORT_CODE_ALPHABET } from '../src/core/supportCode.ts';
import { makeServiceAccountJson, makeSignedFirebaseToken } from './helpers/firebaseTestTokens.ts';

const PROJECT_ID = 'fundhubcc';
const DOCS_PREFIX = `projects/${PROJECT_ID}/databases/fundhubdb/documents/`;
const NOW_MS = Date.parse('2026-12-11T03:00:00.000Z');
const HOUR_MS = 3_600_000;

type Docs = Map<string, Record<string, PlainValue>>;

interface AuthAccount {
  localId: string;
  email: string;
  displayName?: string;
  createdAt: string;
  lastLoginAt: string;
  disabled?: boolean;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

/** Lọc tài liệu trong bộ nhớ giống truy vấn Firestore (đủ cho các truy vấn tra cứu hỗ trợ). */
function runFakeQuery(docs: Docs, parent: string, query: any): Array<[string, Record<string, PlainValue>]> {
  const collectionId = query.from[0].collectionId as string;
  const prefix = parent ? `${parent}/${collectionId}/` : `${collectionId}/`;
  const raw = query.where;
  const filters: any[] = raw ? (raw.compositeFilter ? raw.compositeFilter.filters : [raw]) : [];
  let rows = [...docs.entries()].filter(([path]) => path.startsWith(prefix) && !path.slice(prefix.length).includes('/'));
  for (const f of filters) {
    const { field, op, value } = f.fieldFilter;
    const expected = fromFirestoreValue(value as FirestoreValue);
    rows = rows.filter(([, data]) => {
      const actual = data[field.fieldPath];
      if (op === 'EQUAL') return actual === expected;
      if (op === 'ARRAY_CONTAINS') return Array.isArray(actual) && actual.includes(expected);
      throw new Error(`unsupported op ${op}`);
    });
  }
  const order = query.orderBy?.[0];
  if (order) {
    const key = order.field.fieldPath as string;
    rows.sort(([, a], [, b]) => String(a[key]).localeCompare(String(b[key])));
    if (order.direction === 'DESCENDING') rows.reverse();
  }
  return typeof query.limit === 'number' ? rows.slice(0, query.limit) : rows;
}

function makeFakeServer(jwk: JsonWebKey, accounts: AuthAccount[]) {
  const docs: Docs = new Map();
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    if (url.includes('/jwk/securetoken')) return jsonResponse({ keys: [jwk] });
    if (url === 'https://oauth2.googleapis.com/token') return jsonResponse({ access_token: 'tok', expires_in: 3600 });
    if (url.endsWith('accounts:lookup')) {
      const body = JSON.parse(String(init?.body));
      const found = accounts.filter(
        (a) => body.localId?.includes(a.localId) || body.email?.includes(a.email.toLowerCase()),
      );
      return jsonResponse(found.length ? { users: found } : {});
    }
    const [, afterDocs = ''] = url.split('/documents');
    const parent = afterDocs.replace(/^\//, '').replace(/:(runQuery|runAggregationQuery|commit)$/, '');
    if (url.endsWith(':runQuery')) {
      const body = JSON.parse(String(init?.body));
      const rows = runFakeQuery(docs, parent, body.structuredQuery);
      return jsonResponse(
        rows.map(([path, data]) => ({ document: { name: `${DOCS_PREFIX}${path}`, fields: toFirestoreFields(data) } })),
      );
    }
    if (url.endsWith(':runAggregationQuery')) {
      const body = JSON.parse(String(init?.body));
      const rows = runFakeQuery(docs, parent, body.structuredAggregationQuery.structuredQuery);
      return jsonResponse([{ result: { aggregateFields: { n: { integerValue: String(rows.length) } } } }]);
    }
    if (url.endsWith(':commit')) {
      const body = JSON.parse(String(init?.body)) as { writes: Array<{ update?: { name: string; fields: any } }> };
      for (const write of body.writes) {
        if (write.update) docs.set(write.update.name.replace(DOCS_PREFIX, ''), fromFirestoreFields(write.update.fields));
      }
      return jsonResponse({});
    }
    if (method === 'GET' && parent) {
      const data = docs.get(parent);
      return data ? jsonResponse({ fields: toFirestoreFields(data) }) : jsonResponse({}, 404);
    }
    return jsonResponse({ error: `unexpected ${url}` }, 500);
  };
  return { docs, fetchImpl };
}

const USER: AuthAccount = {
  localId: 'uid_lan',
  email: 'lan@example.com',
  displayName: 'Lan',
  createdAt: String(Date.parse('2026-03-01T00:00:00Z')),
  lastLoginAt: String(Date.parse('2026-12-10T12:00:00Z')),
};

let serviceAccountJson = '';

async function setup(options: { admin?: boolean } = {}) {
  const { token, jwk } = await makeSignedFirebaseToken({
    projectId: PROJECT_ID,
    uid: 'uid_ghost',
    nowSec: Math.floor(NOW_MS / 1000),
    claims: { email: 'ghost@example.com', ...(options.admin === false ? {} : { admin: true }) },
  });
  const server = makeFakeServer(jwk, [USER]);
  const env = { FIREBASE_PROJECT_ID: PROJECT_ID, FIREBASE_SERVICE_ACCOUNT: serviceAccountJson };
  const lookup = (body: Record<string, unknown>, nowMs = NOW_MS) =>
    handleAdminCore({
      method: 'POST',
      authHeader: `Bearer ${token}`,
      body: { action: 'support.lookup', ...body },
      env,
      fetchImpl: server.fetchImpl,
      nowMs,
    });
  return { server, lookup };
}

function seedUserData(docs: Docs) {
  docs.set('support_codes/uid_lan', {
    code: 'K7Q2MX',
    uid: 'uid_lan',
    created_at: new Date(NOW_MS - HOUR_MS).toISOString(),
    expires_at: new Date(NOW_MS + 23 * HOUR_MS).toISOString(),
  });
  docs.set('workspaces/ws_1', {
    name: 'Quỹ lớp 12A',
    owner_uid: 'uid_lan',
    member_uids: ['uid_lan', 'uid_b'],
    archived: false,
    created_at: '2026-05-01T00:00:00.000Z',
    next_server_seq: 99,
  });
  docs.set('workspaces/ws_1/members/m1', { status: 'ACTIVE' });
  docs.set('workspaces/ws_1/members/m2', { status: 'ACTIVE' });
  docs.set('workspaces/ws_1/members/m3', { status: 'EXITED' });
  docs.set('workspaces/ws_2', {
    name: 'Quỹ du lịch',
    owner_uid: 'uid_b',
    member_uids: ['uid_b', 'uid_lan'],
    member_roles: { uid_lan: 'APPROVER' },
    archived: true,
    created_at: '2026-06-01T00:00:00.000Z',
  });
  docs.set('workspaces/ws_other', { name: 'Không liên quan', owner_uid: 'uid_c', member_uids: ['uid_c'] });
  docs.set('public_cycles/pub_1', { workspace_id: 'ws_1' });
  docs.set('workspace_invites/inv_1', { workspace_id: 'ws_2', is_active: true });
  docs.set('workspace_invites/inv_2', { workspace_id: 'ws_1', is_active: false });
  docs.set('system_error_logs/e1', {
    uid: 'uid_lan', source: 'Firestore', code: 'permission-denied', message: 'Missing permissions', route: '/w', created_at: '2026-12-10T01:00:00.000Z',
  });
  docs.set('system_error_logs/e2', {
    uid: 'uid_b', source: 'Runtime', code: 'x', message: 'Other user', route: '/', created_at: '2026-12-10T02:00:00.000Z',
  });
  docs.set('system_feedback/fb_1', {
    uid: 'uid_lan', category: 'BUG', message: 'Không vào được quỹ', status: 'NEW', contact: 'zalo 0900', created_at: '2026-12-10T03:00:00.000Z',
  });
  docs.set('ai_usage/uid_lan', { day_index: aiDayIndex(NOW_MS), day_count: 4 });
}

function adminLogs(docs: Docs) {
  return [...docs.entries()].filter(([path]) => path.startsWith('system_admin_logs/')).map(([, d]) => d);
}

beforeEach(async () => {
  resetIdTokenCacheForTests();
  resetGoogleAuthCacheForTests();
  if (!serviceAccountJson) serviceAccountJson = await makeServiceAccountJson(PROJECT_ID);
});

describe('support codes', () => {
  it('makes 6-character codes without easily confused characters', () => {
    const code = generateSupportCode();
    expect(code).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
    expect(SUPPORT_CODE_ALPHABET).not.toMatch(/[01IO]/);
    expect(generateSupportCode(() => new Uint8Array([0, 31, 32, 255, 8, 24]))).toBe('A9A9J2');
  });

  it('accepts pasted codes with spaces, dashes or lowercase, and rejects the rest', () => {
    expect(normalizeSupportCode(' k7q-2mx ')).toBe('K7Q2MX');
    expect(normalizeSupportCode('K7Q2M')).toBeNull();
    expect(normalizeSupportCode('K7Q2M0')).toBeNull();
    expect(normalizeSupportCode('K7Q2MXX')).toBeNull();
  });
});

describe('admin gateway: support lookup', () => {
  it('shows the account, its funds, errors, feedback and AI use for a valid code', async () => {
    const { server, lookup } = await setup();
    seedUserData(server.docs);
    const result = await lookup({ code: 'k7q2mx' });
    expect(result.status).toBe(200);
    const body = result.body as Record<string, any>;
    expect(body.method).toBe('code');
    expect(body.account).toEqual({
      uid: 'uid_lan',
      email: 'lan@example.com',
      displayName: 'Lan',
      createdAt: '2026-03-01T00:00:00.000Z',
      lastActiveAt: '2026-12-10T12:00:00.000Z',
      disabled: false,
    });
    const byId = Object.fromEntries((body.workspaces as any[]).map((w) => [w.id, w]));
    expect(Object.keys(byId).sort()).toEqual(['ws_1', 'ws_2']);
    expect(byId.ws_1).toMatchObject({ role: 'OWNER', memberCount: 2, hasPublicLink: true, hasActiveInvite: false });
    expect(byId.ws_2).toMatchObject({ role: 'APPROVER', archived: true, hasPublicLink: false, hasActiveInvite: true });
    expect((body.errors as any[]).map((e) => e.id)).toEqual(['e1']);
    expect(body.feedback).toEqual([
      { id: 'fb_1', category: 'BUG', message: 'Không vào được quỹ', status: 'NEW', created_at: '2026-12-10T03:00:00.000Z' },
    ]);
    expect(body.aiToday).toBe(4);
    // Không có số tiền hay dữ liệu sổ quỹ trong kết quả.
    expect(JSON.stringify(body)).not.toMatch(/next_server_seq|amount|balance|contact/);

    const logs = adminLogs(server.docs);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ action: 'SUPPORT_LOOKUP', target_type: 'user', target_id: 'uid_lan', actor_uid: 'uid_ghost' });
  });

  it('gives the same answer for a wrong code and an expired one, and logs nothing', async () => {
    const { server, lookup } = await setup();
    seedUserData(server.docs);
    expect(await lookup({ code: 'ZZZZZZ' })).toEqual({ status: 404, body: { code: 'INVALID_CODE' } });
    server.docs.set('support_codes/uid_lan', {
      ...server.docs.get('support_codes/uid_lan')!,
      created_at: new Date(NOW_MS - 25 * HOUR_MS).toISOString(),
      expires_at: new Date(NOW_MS - HOUR_MS).toISOString(),
    });
    expect(await lookup({ code: 'K7Q2MX' })).toEqual({ status: 404, body: { code: 'INVALID_CODE' } });
    expect(await lookup({ code: 'bad' })).toEqual({ status: 404, body: { code: 'INVALID_CODE' } });
    expect(adminLogs(server.docs)).toHaveLength(0);
  });

  it('never trusts an expiry further than 24 hours after the code was made', async () => {
    const { server, lookup } = await setup();
    seedUserData(server.docs);
    server.docs.set('support_codes/uid_lan', {
      ...server.docs.get('support_codes/uid_lan')!,
      created_at: new Date(NOW_MS - 24 * HOUR_MS).toISOString(),
      expires_at: new Date(NOW_MS + 30 * 24 * HOUR_MS).toISOString(),
    });
    expect((await lookup({ code: 'K7Q2MX' })).status).toBe(404);
  });

  it('locks code entry for 10 minutes after 5 wrong tries, even for a right code', async () => {
    const { server, lookup } = await setup();
    seedUserData(server.docs);
    for (let i = 0; i < 4; i++) {
      expect((await lookup({ code: 'ZZZZZZ' }, NOW_MS + i * 1000)).status).toBe(404);
    }
    expect(await lookup({ code: 'ZZZZZZ' }, NOW_MS + 5000)).toEqual({
      status: 429,
      body: { code: 'LOCKED', retryAfterSec: 600 },
    });
    expect((await lookup({ code: 'K7Q2MX' }, NOW_MS + 60_000)).status).toBe(429);
    expect((await lookup({ code: 'K7Q2MX' }, NOW_MS + 5000 + 10 * 60_000 + 1)).status).toBe(200);
  });

  it('forgets old wrong tries after 10 minutes and after a right code', async () => {
    const { server, lookup } = await setup();
    seedUserData(server.docs);
    for (let i = 0; i < 4; i++) await lookup({ code: 'ZZZZZZ' }, NOW_MS + i * 1000);
    expect((await lookup({ code: 'ZZZZZZ' }, NOW_MS + 11 * 60_000)).status).toBe(404);
    expect((await lookup({ code: 'K7Q2MX' }, NOW_MS + 11 * 60_000 + 1)).status).toBe(200);
    expect(server.docs.get('support_lookup_guards/uid_ghost')?.failures).toEqual([]);
  });

  it('opens the sender of a feedback without a code', async () => {
    const { server, lookup } = await setup();
    seedUserData(server.docs);
    const result = await lookup({ feedbackId: 'fb_1' });
    expect(result.status).toBe(200);
    expect((result.body as any).account.uid).toBe('uid_lan');
    expect(adminLogs(server.docs)[0].summary).toContain('góp ý');
    expect((await lookup({ feedbackId: 'missing' })).status).toBe(404);
  });

  it('needs a reason to look up by email or user ID, and logs that reason', async () => {
    const { server, lookup } = await setup();
    seedUserData(server.docs);
    expect(await lookup({ email: 'lan@example.com' })).toEqual({ status: 400, body: { code: 'REASON_REQUIRED' } });
    expect(await lookup({ email: 'lan@example.com', reason: ' x ' })).toEqual({
      status: 400,
      body: { code: 'REASON_REQUIRED' },
    });
    expect(await lookup({ reason: 'nghi spam lời mời' })).toEqual({ status: 400, body: { code: 'MISSING_TARGET' } });

    const byEmail = await lookup({ email: 'LAN@example.com', reason: 'nghi spam lời mời' });
    expect(byEmail.status).toBe(200);
    expect((byEmail.body as any).method).toBe('no_code');
    expect(adminLogs(server.docs)[0].summary).toContain('Lý do: nghi spam lời mời');

    expect((await lookup({ uid: 'uid_lan', reason: 'kiểm tra lỗi' })).status).toBe(200);
  });

  it('says the account was not found when it was deleted', async () => {
    const { lookup } = await setup();
    expect(await lookup({ uid: 'uid_gone', reason: 'kiểm tra lỗi' })).toEqual({
      status: 404,
      body: { code: 'USER_NOT_FOUND' },
    });
  });

  it('refuses people who are not admins', async () => {
    const { server, lookup } = await setup({ admin: false });
    seedUserData(server.docs);
    expect(await lookup({ code: 'K7Q2MX' })).toEqual({ status: 403, body: { code: 'FORBIDDEN' } });
    expect(adminLogs(server.docs)).toHaveLength(0);
  });
});
