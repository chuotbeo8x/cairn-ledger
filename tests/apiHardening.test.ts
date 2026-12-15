import { beforeEach, describe, expect, it, vi } from 'vitest';
import { toBase64Url } from '../api/_lib/firebaseEnv.ts';
import { resetIdTokenCacheForTests, verifyFirebaseIdToken } from '../api/_lib/firebaseIdToken.ts';
import { FirestoreRestClient, MAX_COMMIT_WRITES } from '../api/_lib/firestoreRest.ts';
import { resetGoogleAuthCacheForTests } from '../api/_lib/googleAuth.ts';
import {
  applyCorsHeaders,
  headerValue,
  MAX_REQUEST_BODY_BYTES,
  PayloadTooLargeError,
  readNodeRequestBody,
  type NodeLikeRes,
} from '../api/_lib/http.ts';
import { handleAdminCore, default as adminHandler } from '../api/admin.ts';
import { handleAiChatCore, default as chatHandler, resetAiProxyCachesForTests } from '../api/chat.ts';
import { makeServiceAccountJson, makeSignedFirebaseToken } from './helpers/firebaseTestTokens.ts';
import { makeFakeServer } from './helpers/fakeAdminServer.ts';

function makeMockRes() {
  const headers: Record<string, string> = {};
  let statusCode = 0;
  let body: unknown;
  let ended = false;
  const res: NodeLikeRes = {
    status(code: number) {
      statusCode = code;
      return res;
    },
    setHeader(name: string, value: string) {
      headers[name.toLowerCase()] = value;
    },
    json(payload: unknown) {
      body = payload;
    },
    end() {
      ended = true;
    },
  };
  return {
    res,
    headers,
    getStatus: () => statusCode,
    getBody: () => body,
    isEnded: () => ended,
  };
}

async function signCustomJwt(
  headerObj: Record<string, unknown>,
  payloadObj: Record<string, unknown>,
): Promise<{ token: string; jwk: JsonWebKey }> {
  const keyPair = await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  );
  const pubJwk = await crypto.subtle.exportKey('jwk', keyPair.publicKey);
  const jwk = { ...pubJwk, kid: 'custom-kid-1', use: 'sig', alg: 'RS256' };
  const h = toBase64Url(JSON.stringify(headerObj));
  const p = toBase64Url(JSON.stringify(payloadObj));
  const sig = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    keyPair.privateKey,
    new TextEncoder().encode(`${h}.${p}`),
  );
  return { token: `${h}.${p}.${toBase64Url(new Uint8Array(sig))}`, jwk };
}

const PROJECT_ID = 'fundhubcc';
const NOW_MS = Date.UTC(2026, 11, 15, 10, 0, 0);

describe('API server hardening (Wave 3)', () => {
  beforeEach(() => {
    resetIdTokenCacheForTests();
    resetGoogleAuthCacheForTests();
    resetAiProxyCachesForTests();
  });

  it('applies strict CORS allowlist (never *) and resolves headers case-insensitively', () => {
    const reqCase = { headers: { Authorization: 'Bearer abc', ORIGIN: 'https://fundhub.cc' } };
    expect(headerValue(reqCase, 'authorization')).toBe('Bearer abc');
    expect(headerValue(reqCase, 'origin')).toBe('https://fundhub.cc');

    const env = {
      APP_URL: 'https://fundhub.cc/dashboard',
      ALLOWED_ORIGINS: 'https://staging.fundhub.cc, invalid-url',
      VERCEL_URL: 'cairn-preview.vercel.app',
    };

    for (const allowed of [
      'http://localhost:3001',
      'https://localhost',
      'http://127.0.0.1:4173',
      'capacitor://localhost',
      'https://fundhub.cc',
      'https://staging.fundhub.cc',
      'https://cairn-preview.vercel.app',
    ]) {
      const m = makeMockRes();
      applyCorsHeaders({ headers: { Origin: allowed } }, m.res, 'POST, OPTIONS', env);
      expect(m.headers['access-control-allow-origin']).toBe(allowed);
      expect(m.headers['vary']).toBe('Origin');
      expect(m.headers['cache-control']).toBe('no-store');
    }

    // Disallowed origin or missing origin MUST NOT receive Access-Control-Allow-Origin: *
    const evilRes = makeMockRes();
    applyCorsHeaders({ headers: { origin: 'https://evil.example' } }, evilRes.res, 'POST, OPTIONS', env);
    expect(evilRes.headers['access-control-allow-origin']).toBeUndefined();
    expect(evilRes.headers['vary']).toBe('Origin');

    const noOriginRes = makeMockRes();
    applyCorsHeaders(
      { headers: {} },
      noOriginRes.res,
      'POST, OPTIONS',
      { APP_URL: 'MY_APP_URL' },
    );
    expect(noOriginRes.headers['access-control-allow-origin']).toBeUndefined();
    expect(noOriginRes.headers['vary']).toBe('Origin');
  });

  it('rejects oversized bodies (>256KB) in readNodeRequestBody and returns 413 from handlers', async () => {
    const bigStr = JSON.stringify({ pad: 'a'.repeat(MAX_REQUEST_BODY_BYTES + 100) });

    await expect(readNodeRequestBody({ body: bigStr })).rejects.toBeInstanceOf(PayloadTooLargeError);

    await expect(
      readNodeRequestBody({
        headers: { 'Content-Length': String(MAX_REQUEST_BODY_BYTES + 1) },
        body: '{}',
      }),
    ).rejects.toBeInstanceOf(PayloadTooLargeError);

    const streamChunks = [
      new Uint8Array(150 * 1024).fill(97),
      new Uint8Array(150 * 1024).fill(98),
    ];
    await expect(
      readNodeRequestBody({
        async *[Symbol.asyncIterator]() {
          for (const c of streamChunks) yield c;
        },
      }),
    ).rejects.toBeInstanceOf(PayloadTooLargeError);

    await expect(
      readNodeRequestBody({
        async *[Symbol.asyncIterator]() {
          yield 'x'.repeat(MAX_REQUEST_BODY_BYTES + 10);
        },
      }),
    ).rejects.toBeInstanceOf(PayloadTooLargeError);

    const chatRes = makeMockRes();
    await chatHandler(
      { method: 'POST', headers: { origin: 'http://localhost:3001' }, body: bigStr },
      chatRes.res,
    );
    expect(chatRes.getStatus()).toBe(413);
    expect(chatRes.getBody()).toEqual({ error: 'Payload too large.', code: 'PAYLOAD_TOO_LARGE' });

    const adminRes = makeMockRes();
    await adminHandler(
      { method: 'POST', headers: { origin: 'http://localhost:3001' }, body: bigStr },
      adminRes.res,
    );
    expect(adminRes.getStatus()).toBe(413);
    expect(adminRes.getBody()).toEqual({ error: 'Payload too large.', code: 'PAYLOAD_TOO_LARGE' });
  });

  it('validates chat messages BEFORE calling Firestore rate-limit counters', async () => {
    const nowSec = Math.floor(NOW_MS / 1000);
    const { token, jwk } = await makeSignedFirebaseToken({
      projectId: PROJECT_ID,
      uid: 'uid_empty_msg',
      nowSec,
    });
    const fetchedUrls: string[] = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      fetchedUrls.push(url);
      if (url.includes('/jwk/securetoken')) {
        return new Response(JSON.stringify({ keys: [jwk] }), { status: 200 });
      }
      if (url.includes('/documents/system_config/global')) {
        return new Response(
          JSON.stringify({ fields: { ai_enabled: { booleanValue: true } } }),
          { status: 200 },
        );
      }
      return new Response('{}', { status: 500 });
    }) as unknown as typeof fetch;

    const res = await handleAiChatCore({
      method: 'POST',
      authHeader: `Bearer ${token}`,
      body: { messages: [] },
      env: { FIREBASE_PROJECT_ID: PROJECT_ID, GROQ_API_KEY: 'gsk_test' },
      fetchImpl,
      nowMs: NOW_MS,
    });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('BAD_REQUEST');
    expect(fetchedUrls.some((u) => u.includes('/ai_usage/') || u.endsWith(':commit'))).toBe(false);
  });

  it('chunks FirestoreRestClient commit and deleteDocuments calls to at most MAX_COMMIT_WRITES (450)', async () => {
    const batchSizes: number[] = [];
    const client = new FirestoreRestClient(
      { projectId: PROJECT_ID, databaseId: 'fundhubdb' },
      'svc-tok',
      (async (_input: RequestInfo | URL, init?: RequestInit) => {
        const parsed = JSON.parse(String(init?.body)) as { writes: unknown[] };
        batchSizes.push(parsed.writes.length);
        return new Response('{}', { status: 200 });
      }) as typeof fetch,
    );

    await client.deleteDocuments(Array.from({ length: 950 }, (_, i) => `col/doc_${i}`));
    expect(batchSizes).toEqual([MAX_COMMIT_WRITES, MAX_COMMIT_WRITES, 50]);

    batchSizes.length = 0;
    await client.commit([]);
    expect(batchSizes).toEqual([]);
  });

  it('blocks path traversal IDs in moderation/supportLookup, batches lockSharing invites, and isolates push goneIds cleanup errors', async () => {
    const saJson = await makeServiceAccountJson(PROJECT_ID);
    const { token, jwk } = await makeSignedFirebaseToken({
      projectId: PROJECT_ID,
      uid: 'uid_ghost',
      nowSec: Math.floor(NOW_MS / 1000),
      claims: { email: 'ghost@example.com', admin: true },
    });
    const server = makeFakeServer(PROJECT_ID, jwk, [
      { localId: 'uid_ghost', email: 'ghost@example.com', createdAt: '1', lastLoginAt: '2' },
    ]);
    server.docs.set('workspaces/ws_1', { name: 'Quỹ Test', owner_uid: 'uid_ghost' });
    server.docs.set('workspace_invites/inv_1', { workspace_id: 'ws_1', is_active: true });
    server.docs.set('workspace_invites/inv_2', { workspace_id: 'ws_1', is_active: true });
    server.docs.set('workspace_invites/inv_3', { workspace_id: 'ws_1', is_active: true });

    let commitCalls = 0;
    let throwOnGoneDelete = false;
    const wrappedFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.endsWith(':commit')) {
        const body = JSON.parse(String(init?.body)) as { writes: Array<{ delete?: string }> };
        if (throwOnGoneDelete && body.writes.some((w) => w.delete?.includes('push_devices/'))) {
          return new Response('{"error":"transient"}', { status: 500 });
        }
        commitCalls += 1;
      }
      return server.fetchImpl(input, init);
    };
    const env = { FIREBASE_PROJECT_ID: PROJECT_ID, FIREBASE_SERVICE_ACCOUNT: saJson };
    const call = (body: Record<string, unknown>) =>
      handleAdminCore({
        method: 'POST',
        authHeader: `Bearer ${token}`,
        body,
        env,
        fetchImpl: wrappedFetch,
        nowMs: NOW_MS,
      });

    // Reject path traversal across moderation & supportLookup
    expect(await call({ action: 'account.lock', uid: '../secret', reason: 'AI_ABUSE' })).toEqual({
      status: 400,
      body: { code: 'MISSING_TARGET' },
    });
    expect(await call({ action: 'ai.block', uid: 'users/other', reason: 'AI_ABUSE' })).toEqual({
      status: 400,
      body: { code: 'MISSING_TARGET' },
    });
    expect(await call({ action: 'ai.unblock', uid: '..', note: 'mở lại tài khoản' })).toEqual({
      status: 400,
      body: { code: 'MISSING_TARGET' },
    });
    expect(await call({ action: 'sharing.lock', workspaceId: 'ws_1/../../x', reason: 'FAKE_PUBLIC_LINK' })).toEqual({
      status: 400,
      body: { code: 'MISSING_TARGET' },
    });
    expect(await call({ action: 'sharing.unlock', workspaceId: 'ws/1', note: 'xác minh lại' })).toEqual({
      status: 400,
      body: { code: 'MISSING_TARGET' },
    });
    expect(await call({ action: 'support.lookup', feedbackId: '../evil' })).toEqual({
      status: 404,
      body: { code: 'USER_NOT_FOUND' },
    });
    expect(await call({ action: 'support.lookup', uid: 'foo/bar', reason: 'support ticket' })).toEqual({
      status: 400,
      body: { code: 'MISSING_TARGET' },
    });

    // Batches all 3 invite deactivations into a single :commit call
    commitCalls = 0;
    const lockRes = await call({
      action: 'sharing.lock',
      workspaceId: 'ws_1',
      reason: 'FAKE_PUBLIC_LINK',
    });
    expect(lockRes).toEqual({
      status: 200,
      body: { ok: true, removedLinks: 0, disabledInvites: 3 },
    });
    // set share lock + set moderation lock + single batch commit of 3 invites + appendAdminLog = 4 commits
    expect(commitCalls).toBe(4);
    expect(server.docs.get('workspace_invites/inv_1')?.is_active).toBe(false);
    expect(server.docs.get('workspace_invites/inv_2')?.is_active).toBe(false);
    expect(server.docs.get('workspace_invites/inv_3')?.is_active).toBe(false);

    // pushNotify still saves push_sends and SEND_PUSH audit log even if goneIds cleanup fails
    server.docs.set('push_devices/dev_ok', { token: 'tok_ok', lang: 'vi', platform: 'web', general_opt_in: true });
    server.docs.set('push_devices/dev_gone', { token: 'tok_gone', lang: 'vi', platform: 'web', general_opt_in: true });
    server.setFcmReply((tok) =>
      tok === 'tok_gone'
        ? new Response(JSON.stringify({ error: { details: [{ errorCode: 'UNREGISTERED' }] } }), { status: 404 })
        : new Response(JSON.stringify({ name: 'projects/x/messages/1' }), { status: 200 }),
    );
    throwOnGoneDelete = true;
    const pushRes = await call({
      action: 'push.send',
      audience: 'all',
      titleVi: 'Thông báo',
      bodyVi: 'Nội dung gửi test đủ dài để qua kiểm tra',
      titleEn: 'Notice',
      bodyEn: 'Notification body long enough for validation',
      showBanner: false,
    });
    expect(pushRes.status).toBe(200);
    expect(pushRes.body).toEqual({ ok: true, targetCount: 2, delivered: 1, failed: 1, removed: 1 });
    expect([...server.docs.keys()].some((k) => k.startsWith('push_sends/'))).toBe(true);
    expect([...server.docs.values()].some((d) => d.action === 'SEND_PUSH')).toBe(true);
  });

  it('rejects JWT tokens with non-JWT typ header or future nbf claim', async () => {
    const nowSec = Math.floor(NOW_MS / 1000);
    const badTyp = await signCustomJwt(
      { alg: 'RS256', kid: 'custom-kid-1', typ: 'at+jwt' },
      {
        aud: PROJECT_ID,
        iss: `https://securetoken.google.com/${PROJECT_ID}`,
        sub: 'uid_1',
        iat: nowSec - 10,
        exp: nowSec + 3600,
      },
    );
    await expect(
      verifyFirebaseIdToken(badTyp.token, PROJECT_ID, {
        nowMs: NOW_MS,
        fetchImpl: async () => new Response(JSON.stringify({ keys: [badTyp.jwk] }), { status: 200 }),
      }),
    ).rejects.toThrow(/Unsupported Firebase token header/);

    resetIdTokenCacheForTests();
    const futureNbf = await signCustomJwt(
      { alg: 'RS256', kid: 'custom-kid-1', typ: 'JWT' },
      {
        aud: PROJECT_ID,
        iss: `https://securetoken.google.com/${PROJECT_ID}`,
        sub: 'uid_1',
        iat: nowSec - 10,
        nbf: nowSec + 300,
        exp: nowSec + 3600,
      },
    );
    await expect(
      verifyFirebaseIdToken(futureNbf.token, PROJECT_ID, {
        nowMs: NOW_MS,
        fetchImpl: async () => new Response(JSON.stringify({ keys: [futureNbf.jwk] }), { status: 200 }),
      }),
    ).rejects.toThrow(/not yet valid/);
  });
});
