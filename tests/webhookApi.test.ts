import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { handleWebhookCore } from '../api/webhook.ts';
import { resetIdTokenCacheForTests } from '../api/_lib/firebaseIdToken.ts';
import { resetGoogleAuthCacheForTests } from '../api/_lib/googleAuth.ts';
import { makeFakeServer } from './helpers/fakeAdminServer.ts';
import { makeServiceAccountJson, makeSignedFirebaseToken } from './helpers/firebaseTestTokens.ts';

const PROJECT = 'fundhubcc';
const NOW = Date.parse('2026-12-16T05:00:00.000Z');
const NOW_SEC = Math.floor(NOW / 1000);
const ENC_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

let serviceAccount: string;

beforeAll(async () => {
  serviceAccount = await makeServiceAccountJson(PROJECT);
});

beforeEach(() => {
  resetIdTokenCacheForTests();
  resetGoogleAuthCacheForTests();
});

function makeTestEnv(extra: Record<string, string | undefined> = {}) {
  return {
    FIREBASE_PROJECT_ID: PROJECT,
    FIREBASE_DATABASE_ID: 'fundhubdb',
    FIREBASE_SERVICE_ACCOUNT: serviceAccount,
    WEBHOOK_ENCRYPTION_KEY: ENC_KEY,
    ...extra,
  };
}

function seedGroupWorkspace(docs: Map<string, Record<string, any>>, overrides: Record<string, any> = {}) {
  docs.set('workspaces/ws_group', {
    id: 'ws_group',
    name: 'Quỹ Cầu Lông',
    mode: 'GROUP',
    base_currency: 'VND',
    owner_uid: 'uid_owner',
    member_uids: ['uid_owner', 'uid_admin', 'uid_member', 'uid_viewer'],
    member_roles: {
      uid_owner: 'OWNER',
      uid_admin: 'ADMIN',
      uid_member: 'MEMBER',
      uid_viewer: 'VIEWER',
    },
    archived: false,
    created_at: '2026-12-01T00:00:00.000Z',
    updated_at: '2026-12-01T00:00:00.000Z',
    ...overrides,
  });
  docs.set('workspaces/ws_group/members/m_owner', {
    id: 'm_owner',
    workspace_id: 'ws_group',
    user_id: 'uid_owner',
    display_name: 'Chủ Quỹ A',
  });
}

describe('/api/webhook gateway', () => {
  it('supports full CRUD, Google Chat + Generic HMAC delivery, test cooldown, and audit logs', async () => {
    const { token: ownerToken, jwk } = await makeSignedFirebaseToken({
      projectId: PROJECT,
      uid: 'uid_owner',
      nowSec: NOW_SEC,
      claims: { email: 'owner@example.com', email_verified: true },
    });
    const server = makeFakeServer(PROJECT, jwk, []);
    seedGroupWorkspace(server.docs);

    const outboundCalls: Array<{ url: string; headers: Record<string, string>; body: string }> = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      if (
        url.startsWith('https://chat.googleapis.com/') ||
        url.startsWith('https://hooks.example.com/') ||
        url.startsWith('https://api.telegram.org/')
      ) {
        const hdrs: Record<string, string> = {};
        for (const [k, v] of Object.entries((init?.headers as Record<string, string>) || {})) {
          hdrs[k] = String(v);
        }
        outboundCalls.push({ url, headers: hdrs, body: String(init?.body || '') });
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      return server.fetchImpl(input, init);
    };

    const env = makeTestEnv();

    // 1. Create Google Chat webhook
    const createGchat = await handleWebhookCore({
      authHeader: `Bearer ${ownerToken}`,
      body: {
        action: 'webhook.create',
        workspaceId: 'ws_group',
        name: 'Google Chat Nhóm',
        channel: 'GOOGLE_CHAT',
        url: 'https://chat.googleapis.com/v1/spaces/AAAA9999/messages?key=SecretKey123&token=SecretTok456',
      },
      env,
      fetchImpl,
      dnsLookup: async () => ['93.184.216.34'],
      nowMs: NOW,
    });
    expect(createGchat.status).toBe(200);
    const gchatHook = createGchat.body.webhook as Record<string, any>;
    expect(gchatHook.target_preview).toContain('Google Chat · spaces/');
    expect(gchatHook.target_preview).not.toContain('SecretKey123');
    expect(createGchat.body.signingSecret).toBeUndefined();

    // 2. Create Generic webhook -> returns 1-time signingSecret
    const createGeneric = await handleWebhookCore({
      authHeader: `Bearer ${ownerToken}`,
      body: {
        action: 'webhook.create',
        workspaceId: 'ws_group',
        name: 'n8n Flow',
        channel: 'GENERIC',
        url: 'https://hooks.example.com/fundhub',
      },
      env,
      fetchImpl,
      dnsLookup: async () => ['93.184.216.34'],
      nowMs: NOW + 1000,
    });
    expect(createGeneric.status).toBe(200);
    expect(String(createGeneric.body.signingSecret)).toMatch(/^whsec_/);
    const genericHook = createGeneric.body.webhook as Record<string, any>;

    // 3. List webhooks -> never leaks raw target or signingSecret
    const listRes = await handleWebhookCore({
      authHeader: `Bearer ${ownerToken}`,
      body: { action: 'webhook.list', workspaceId: 'ws_group' },
      env,
      fetchImpl,
      nowMs: NOW + 2000,
    });
    expect(listRes.status).toBe(200);
    const listed = listRes.body.webhooks as Array<Record<string, any>>;
    expect(listed).toHaveLength(2);
    expect(JSON.stringify(listed)).not.toContain('SecretKey123');
    expect(JSON.stringify(listed)).not.toContain(String(createGeneric.body.signingSecret));

    // 4. Test Google Chat webhook + enforce 15s cooldown
    const testOk = await handleWebhookCore({
      authHeader: `Bearer ${ownerToken}`,
      body: { action: 'webhook.test', workspaceId: 'ws_group', hookId: gchatHook.id, lang: 'vi' },
      env,
      fetchImpl,
      nowMs: NOW + 3000,
    });
    expect(testOk.status).toBe(200);
    expect(testOk.body.ok).toBe(true);

    const testCooldown = await handleWebhookCore({
      authHeader: `Bearer ${ownerToken}`,
      body: { action: 'webhook.test', workspaceId: 'ws_group', hookId: gchatHook.id, lang: 'vi' },
      env,
      fetchImpl,
      nowMs: NOW + 5000,
    });
    expect(testCooldown.status).toBe(429);
    expect(testCooldown.body.code).toBe('COOLDOWN');

    // 5. Manual send to both channels
    const sendRes = await handleWebhookCore({
      authHeader: `Bearer ${ownerToken}`,
      body: {
        action: 'webhook.send',
        workspaceId: 'ws_group',
        hookIds: [gchatHook.id, genericHook.id],
        scenario: 'reminder',
        message: 'Nhắc đóng quỹ tháng 12: còn 3 người chưa đóng.',
        summary: { pool_balance: 500000, debtors_count: 3 },
      },
      env,
      fetchImpl,
      dnsLookup: async () => ['93.184.216.34'],
      nowMs: NOW + 6000,
    });
    expect(sendRes.status).toBe(200);
    expect(sendRes.body.delivered).toBe(2);
    expect(sendRes.body.failed).toBe(0);
    const genericCall = outboundCalls.find((c) => c.url === 'https://hooks.example.com/fundhub');
    expect(genericCall?.headers['X-FundHub-Signature-256']).toMatch(/^sha256=/);

    // 6. Deliveries history and audit logs recorded
    const deliveriesRes = await handleWebhookCore({
      authHeader: `Bearer ${ownerToken}`,
      body: { action: 'webhook.deliveries', workspaceId: 'ws_group' },
      env,
      fetchImpl,
      nowMs: NOW + 7000,
    });
    expect(deliveriesRes.status).toBe(200);
    expect((deliveriesRes.body.deliveries as unknown[]).length).toBe(3);

    const auditDocs = [...server.docs.entries()].filter(([path]) =>
      path.startsWith('workspaces/ws_group/audit_logs/'),
    );
    expect(auditDocs.some(([, doc]) => doc.action === 'WEBHOOK_CREATE')).toBe(true);
    expect(auditDocs.some(([, doc]) => doc.action === 'WEBHOOK_SEND')).toBe(true);

    // 7. Delete webhook
    const delRes = await handleWebhookCore({
      authHeader: `Bearer ${ownerToken}`,
      body: { action: 'webhook.delete', workspaceId: 'ws_group', hookId: gchatHook.id },
      env,
      fetchImpl,
      nowMs: NOW + 8000,
    });
    expect(delRes.status).toBe(200);
  });

  it('enforces RBAC, workspace mode, secret claim link block, locks, and 3-hook cap', async () => {
    const env = makeTestEnv();

    // MEMBER gets 403 FORBIDDEN
    const memberAuth = await makeSignedFirebaseToken({
      projectId: PROJECT,
      uid: 'uid_member',
      nowSec: NOW_SEC,
      claims: { email: 'member@example.com', email_verified: true },
    });
    const memberServer = makeFakeServer(PROJECT, memberAuth.jwk, []);
    seedGroupWorkspace(memberServer.docs);
    const memberRes = await handleWebhookCore({
      authHeader: `Bearer ${memberAuth.token}`,
      body: { action: 'webhook.list', workspaceId: 'ws_group' },
      env,
      fetchImpl: memberServer.fetchImpl,
      nowMs: NOW,
    });
    expect(memberRes.status).toBe(403);
    expect(memberRes.body.code).toBe('FORBIDDEN');

    resetIdTokenCacheForTests();
    const ownerAuth = await makeSignedFirebaseToken({
      projectId: PROJECT,
      uid: 'uid_owner',
      nowSec: NOW_SEC,
      claims: { email: 'owner@example.com', email_verified: true },
    });
    const server = makeFakeServer(PROJECT, ownerAuth.jwk, []);
    seedGroupWorkspace(server.docs);
    server.docs.set('workspaces/ws_personal', {
      id: 'ws_personal',
      name: 'Ví Cá Nhân',
      mode: 'PERSONAL',
      owner_uid: 'uid_owner',
      member_uids: ['uid_owner'],
      archived: false,
    });

    // PERSONAL workspace gets 400 UNSUPPORTED_WORKSPACE_MODE
    const personalRes = await handleWebhookCore({
      authHeader: `Bearer ${ownerAuth.token}`,
      body: { action: 'webhook.list', workspaceId: 'ws_personal' },
      env,
      fetchImpl: server.fetchImpl,
      nowMs: NOW,
    });
    expect(personalRes.status).toBe(400);
    expect(personalRes.body.code).toBe('UNSUPPORTED_WORKSPACE_MODE');

    // Missing WEBHOOK_ENCRYPTION_KEY returns 503
    const missingKeyRes = await handleWebhookCore({
      authHeader: `Bearer ${ownerAuth.token}`,
      body: {
        action: 'webhook.create',
        workspaceId: 'ws_group',
        name: 'Hook 1',
        channel: 'DISCORD',
        url: 'https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz123456',
      },
      env: makeTestEnv({ WEBHOOK_ENCRYPTION_KEY: '' }),
      fetchImpl: server.fetchImpl,
      nowMs: NOW,
    });
    expect(missingKeyRes.status).toBe(503);
    expect(missingKeyRes.body.code).toBe('WEBHOOK_NOT_CONFIGURED');

    // Max 3 webhooks per workspace
    for (let i = 1; i <= 3; i += 1) {
      const r = await handleWebhookCore({
        authHeader: `Bearer ${ownerAuth.token}`,
        body: {
          action: 'webhook.create',
          workspaceId: 'ws_group',
          name: `Discord ${i}`,
          channel: 'DISCORD',
          url: `https://discord.com/api/webhooks/12345678901234567${i}/abcdefghijklmnopqrstuvwxyz123456`,
        },
        env,
        fetchImpl: server.fetchImpl,
        nowMs: NOW + i * 100,
      });
      expect(r.status).toBe(200);
    }
    const fourth = await handleWebhookCore({
      authHeader: `Bearer ${ownerAuth.token}`,
      body: {
        action: 'webhook.create',
        workspaceId: 'ws_group',
        name: 'Discord 4',
        channel: 'DISCORD',
        url: 'https://discord.com/api/webhooks/123456789012345679/abcdefghijklmnopqrstuvwxyz123456',
      },
      env,
      fetchImpl: server.fetchImpl,
      nowMs: NOW + 500,
    });
    expect(fourth.status).toBe(400);
    expect(fourth.body.code).toBe('WEBHOOK_LIMIT_REACHED');

    // Reject message containing #m= secret claim token
    const secretLinkRes = await handleWebhookCore({
      authHeader: `Bearer ${ownerAuth.token}`,
      body: {
        action: 'webhook.send',
        workspaceId: 'ws_group',
        scenario: 'reminder',
        message: 'Link cá nhân https://fundhub.cc/p/abc123456789#m=secretClaim99',
      },
      env,
      fetchImpl: server.fetchImpl,
      nowMs: NOW + 1000,
    });
    expect(secretLinkRes.status).toBe(400);
    expect(secretLinkRes.body.code).toBe('SECRET_LINK_FORBIDDEN');

    // Share lock blocks sending
    server.docs.set('workspace_share_locks/ws_group', { workspace_id: 'ws_group', locked_at: '2026-12-16T00:00:00Z' });
    const shareLockedRes = await handleWebhookCore({
      authHeader: `Bearer ${ownerAuth.token}`,
      body: {
        action: 'webhook.send',
        workspaceId: 'ws_group',
        scenario: 'summary',
        message: 'Báo cáo quỹ tháng 12',
      },
      env,
      fetchImpl: server.fetchImpl,
      nowMs: NOW + 1100,
    });
    expect(shareLockedRes.status).toBe(403);
    expect(shareLockedRes.body.code).toBe('SHARING_LOCKED');

    // Account lock blocks all operations
    server.docs.set('moderation_locks/lock_1', {
      active: true,
      target_type: 'user',
      target_id: 'uid_owner',
    });
    const accountLockedRes = await handleWebhookCore({
      authHeader: `Bearer ${ownerAuth.token}`,
      body: { action: 'webhook.list', workspaceId: 'ws_group' },
      env,
      fetchImpl: server.fetchImpl,
      nowMs: NOW + 1200,
    });
    expect(accountLockedRes.status).toBe(403);
    expect(accountLockedRes.body.code).toBe('ACCOUNT_LOCKED');
  });

  it('auto-pauses a webhook after 10 consecutive failures and enforces 10-min rate limit', async () => {
    const ownerAuth = await makeSignedFirebaseToken({
      projectId: PROJECT,
      uid: 'uid_owner',
      nowSec: NOW_SEC,
      claims: { email: 'owner@example.com', email_verified: true },
    });
    const server = makeFakeServer(PROJECT, ownerAuth.jwk, []);
    seedGroupWorkspace(server.docs);
    const env = makeTestEnv();

    const failingFetch: typeof fetch = async (input, init) => {
      if (String(input).startsWith('https://discord.com/')) {
        return new Response('Not Found', { status: 404 });
      }
      return server.fetchImpl(input, init);
    };

    const created = await handleWebhookCore({
      authHeader: `Bearer ${ownerAuth.token}`,
      body: {
        action: 'webhook.create',
        workspaceId: 'ws_group',
        name: 'Broken Discord',
        channel: 'DISCORD',
        url: 'https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz123456',
      },
      env,
      fetchImpl: failingFetch,
      nowMs: NOW,
    });
    const hookId = (created.body.webhook as Record<string, any>).id as string;

    // 10 sends fail -> 10th auto-pauses the webhook
    let lastResult: Record<string, any> | undefined;
    for (let i = 0; i < 10; i += 1) {
      const res = await handleWebhookCore({
        authHeader: `Bearer ${ownerAuth.token}`,
        body: {
          action: 'webhook.send',
          workspaceId: 'ws_group',
          hookIds: [hookId],
          scenario: 'summary',
          message: `Test send #${i + 1}`,
        },
        env,
        fetchImpl: failingFetch,
        nowMs: NOW + (i + 1) * 1000,
      });
      expect(res.status).toBe(200);
      lastResult = (res.body.results as Array<Record<string, any>>)[0];
    }
    expect(lastResult?.auto_paused).toBe(true);

    // 11th send inside the same 10-min window hits RATE_LIMITED (after re-enabling hook)
    await handleWebhookCore({
      authHeader: `Bearer ${ownerAuth.token}`,
      body: { action: 'webhook.update', workspaceId: 'ws_group', hookId, status: 'ACTIVE' },
      env,
      fetchImpl: failingFetch,
      nowMs: NOW + 12_000,
    });
    const rateLimited = await handleWebhookCore({
      authHeader: `Bearer ${ownerAuth.token}`,
      body: {
        action: 'webhook.send',
        workspaceId: 'ws_group',
        hookIds: [hookId],
        scenario: 'summary',
        message: '11th send',
      },
      env,
      fetchImpl: failingFetch,
      nowMs: NOW + 13_000,
    });
    expect(rateLimited.status).toBe(429);
    expect(rateLimited.body.code).toBe('RATE_LIMITED');
  });
});
