import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/firebase.ts', () => ({
  auth: {
    currentUser: {
      uid: 'uid_super',
      email: 'super@example.com',
      getIdToken: async () => 'admin_id_token_mock',
    },
  },
  db: {},
}));

import { handleAdminCore } from '../api/admin.ts';
import {
  isValidAdminAlertWebhookUrl,
  pruneExpiredAdminData,
  sendDailyAdminAlert,
} from '../api/_lib/cronMaintenance.ts';
import { resetIdTokenCacheForTests } from '../api/_lib/firebaseIdToken.ts';
import { FirestoreRestClient } from '../api/_lib/firestoreRest.ts';
import { resetGoogleAuthCacheForTests } from '../api/_lib/googleAuth.ts';
import type { UsageStatsRecord } from '../api/_lib/usageStats.ts';
import { handleAiChatCore, resetAiProxyCachesForTests } from '../api/chat.ts';
import { resetGroqModelCacheForTests } from '../src/core/aiPrompt.ts';
import { fetchSystemHealth } from '../src/services/systemAdmin/systemHealth.ts';
import { makeFakeServer, jsonResponse, type AuthAccount } from './helpers/fakeAdminServer.ts';
import { makeServiceAccountJson, makeSignedFirebaseToken } from './helpers/firebaseTestTokens.ts';

const PROJECT_ID = 'fundhubcc';
const NOW_MS = Date.parse('2026-12-11T03:00:00.000Z');
const DAY_MS = 86_400_000;

let serviceAccountJson = '';

function account(uid: string, email: string, extra: Partial<AuthAccount> = {}): AuthAccount {
  return {
    localId: uid,
    email,
    createdAt: String(Date.parse('2026-03-01T00:00:00Z')),
    lastLoginAt: String(Date.parse('2026-12-10T12:00:00Z')),
    ...extra,
  };
}

function makeStats(overrides: Partial<UsageStatsRecord> = {}): UsageStatsRecord {
  return {
    date: '2026-12-10',
    users_total: 120,
    users_new: 4,
    users_active_1d: 35,
    users_active_7d: 80,
    workspaces_total: 25,
    workspaces_new: 1,
    transactions_new: 90,
    errors_new: 3,
    feedback_new: 2,
    ai_questions: 42,
    computed_at: new Date(NOW_MS).toISOString(),
    source: 'cron',
    ...overrides,
  };
}

async function setup() {
  const nowSec = Math.floor(NOW_MS / 1000);
  const { token: superToken, jwk } = await makeSignedFirebaseToken({
    projectId: PROJECT_ID,
    uid: 'uid_super',
    nowSec,
    claims: { email: 'super@example.com' },
  });
  const { token: supportToken } = await makeSignedFirebaseToken({
    projectId: PROJECT_ID,
    uid: 'uid_support',
    nowSec,
    claims: { email: 'support@example.com' },
  });
  // Cùng chữ ký test JWK dùng cho user thường và token đặc biệt: tái tạo với cùng cặp khóa? Không —
  // makeSignedFirebaseToken sinh cặp RSA mới mỗi lần gọi, nên ta ký thêm từ token helper hoặc kiểm tra role qua doc/jwk.
  const accounts = [
    account('uid_super', 'super@example.com'),
    account('uid_support', 'support@example.com'),
    account('uid_lan', 'lan@example.com'),
    account('uid_minh', 'minh@example.com'),
    account('uid_hoa', 'hoa@example.com'),
    account('uid_ai1', 'ai1@example.com'),
    account('uid_ai2', 'ai2@example.com'),
  ];
  const server = makeFakeServer(PROJECT_ID, jwk, accounts);
  server.docs.set('system_admins/uid_super', { active: true, role: 'SUPER_ADMIN', email: 'super@example.com' });
  server.docs.set('system_admins/uid_support', { active: true, role: 'SUPPORT', email: 'support@example.com' });
  server.docs.set('system_config/global', {
    ai_enabled: true,
    ai_daily_limit: 25,
    ai_rpm_limit: 6,
    ai_primary_model: 'llama-3.3-70b-versatile',
    ai_fallback_model: 'custom-fallback-model',
    support_email: 'help@fundhub.app',
  });
  server.docs.set('system_stats/2026-12-10', { ...makeStats() });
  const env = {
    FIREBASE_PROJECT_ID: PROJECT_ID,
    FIREBASE_DATABASE_ID: 'fundhubdb',
    FIREBASE_SERVICE_ACCOUNT: serviceAccountJson,
    CRON_SECRET: 'super_secret_cron_token',
    GROQ_API_KEY: 'gsk_super_secret_groq_key',
    ADMIN_ALERT_WEBHOOK_URL: 'https://alerts.example.com/hook',
    ADMIN_ERROR_ALERT_THRESHOLD: '20',
  };
  const callAs = (
    token: string,
    action: string,
    body: Record<string, unknown> = {},
    customFetch: typeof fetch = server.fetchImpl,
  ) =>
    handleAdminCore({
      method: 'POST',
      authHeader: `Bearer ${token}`,
      body: { action, ...body },
      env,
      fetchImpl: customFetch,
      nowMs: NOW_MS,
    });
  return { server, accounts, superToken, supportToken, env, callAs, jwk };
}

beforeEach(async () => {
  resetIdTokenCacheForTests();
  resetGoogleAuthCacheForTests();
  resetAiProxyCachesForTests();
  resetGroqModelCacheForTests();
  if (!serviceAccountJson) serviceAccountJson = await makeServiceAccountJson(PROJECT_ID);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Admin RBAC (SUPER_ADMIN vs SUPPORT)', () => {
  it('allows SUPPORT read/code/feedback actions and rejects mutating or no_code actions with 403', async () => {
    const { server, env } = await setup();
    const { token: supportToken, jwk: supportJwk } = await makeSignedFirebaseToken({
      projectId: PROJECT_ID,
      uid: 'uid_support',
      nowSec: Math.floor(NOW_MS / 1000),
      claims: { email: 'support@example.com' },
    });
    const supportFetch: typeof fetch = async (input, init) => {
      if (String(input).includes('/jwk/securetoken')) return jsonResponse({ keys: [supportJwk] });
      return server.fetchImpl(input, init);
    };

    server.docs.set('support_codes/uid_lan', {
      code: 'K7Q2MX',
      uid: 'uid_lan',
      created_at: new Date(NOW_MS - 1000).toISOString(),
      expires_at: new Date(NOW_MS + 3_600_000).toISOString(),
    });
    server.docs.set('system_feedback/fb_1', {
      id: 'fb_1',
      uid: 'uid_lan',
      message: 'Need help',
      status: 'NEW',
      created_at: new Date(NOW_MS - 5000).toISOString(),
    });

    const callSupport = (action: string, body: Record<string, unknown> = {}) =>
      handleAdminCore({
        method: 'POST',
        authHeader: `Bearer ${supportToken}`,
        body: { action, ...body },
        env,
        fetchImpl: supportFetch,
        nowMs: NOW_MS,
      });

    expect((await callSupport('system.health')).status).toBe(200);
    expect((await callSupport('locks.list')).status).toBe(200);
    expect((await callSupport('push.preview', { audience: 'all' })).status).toBe(200);
    expect((await callSupport('push.history')).status).toBe(200);
    expect((await callSupport('support.lookup', { code: 'K7Q2MX' })).status).toBe(200);
    expect((await callSupport('support.lookup', { feedbackId: 'fb_1' })).status).toBe(200);

    // SUPPORT không được tra không cần mã (email/uid) và không được khóa/mở khóa/gửi push/đếm lại.
    expect(
      await callSupport('support.lookup', { email: 'lan@example.com', reason: 'Kiểm tra' }),
    ).toEqual({ status: 403, body: { code: 'FORBIDDEN' } });
    for (const [action, body] of [
      ['account.lock', { uid: 'uid_lan', reason: 'OTHER' }],
      ['account.unlock', { uid: 'uid_lan', note: 'mở khóa' }],
      ['ai.block', { uid: 'uid_lan', reason: 'AI_ABUSE' }],
      ['ai.unblock', { uid: 'uid_lan', note: 'mở lại' }],
      ['sharing.lock', { workspaceId: 'ws_1', reason: 'FAKE_PUBLIC_LINK' }],
      ['sharing.unlock', { workspaceId: 'ws_1', note: 'ổn rồi' }],
      ['push.send', { audience: 'all', titleVi: 'Hi', bodyVi: 'Hi', titleEn: 'Hi', bodyEn: 'Hi' }],
      ['stats.recount', {}],
    ] as const) {
      expect(await callSupport(action, { ...body })).toEqual({ status: 403, body: { code: 'FORBIDDEN' } });
    }
  });

  it('allows SUPER_ADMIN and custom-claim admins on privileged actions, and blocks unknown role', async () => {
    const { server, superToken, callAs, env } = await setup();
    expect(
      (await callAs(superToken, 'support.lookup', { email: 'lan@example.com', reason: 'Hỗ trợ khẩn' }))
        .status,
    ).toBe(200);
    expect(
      (await callAs(superToken, 'account.lock', { uid: 'uid_lan', reason: 'SPAM_INVITES' })).status,
    ).toBe(200);

    // Custom claim admin: true vẫn hoạt động khi chưa có tài liệu system_admins
    resetIdTokenCacheForTests();
    const { token: claimToken, jwk: claimJwk } = await makeSignedFirebaseToken({
      projectId: PROJECT_ID,
      uid: 'uid_claim_super',
      nowSec: Math.floor(NOW_MS / 1000),
      claims: { email: 'claim@example.com', admin: true },
    });
    const claimRes = await handleAdminCore({
      method: 'POST',
      authHeader: `Bearer ${claimToken}`,
      body: { action: 'support.lookup', uid: 'uid_lan', reason: 'Admin claim check' },
      env,
      fetchImpl: async (input, init) =>
        String(input).includes('/jwk/securetoken')
          ? jsonResponse({ keys: [claimJwk] })
          : server.fetchImpl(input, init),
      nowMs: NOW_MS,
    });
    expect(claimRes.status).toBe(200);

    // Vai trò lạ trong system_admins bị từ chối fail-closed
    server.docs.set('system_admins/uid_bogus', { active: true, role: 'VIEWER' });
    resetIdTokenCacheForTests();
    const { token: bogusToken, jwk: bogusJwk } = await makeSignedFirebaseToken({
      projectId: PROJECT_ID,
      uid: 'uid_bogus',
      nowSec: Math.floor(NOW_MS / 1000),
    });
    const bogusRes = await handleAdminCore({
      method: 'POST',
      authHeader: `Bearer ${bogusToken}`,
      body: { action: 'system.health' },
      env,
      fetchImpl: async (input, init) =>
        String(input).includes('/jwk/securetoken')
          ? jsonResponse({ keys: [bogusJwk] })
          : server.fetchImpl(input, init),
      nowMs: NOW_MS,
    });
    expect(bogusRes).toEqual({ status: 403, body: { code: 'FORBIDDEN' } });
  });
});

describe('Immediate revocation, locked_account_uids in /api/chat, and remote fallback model', () => {
  it('sets validSince on disable, syncs locked_account_uids, rejects chat with 403 ACCOUNT_LOCKED, and honors remote ai_fallback_model', async () => {
    const { server, accounts, superToken, callAs, env } = await setup();

    const lockRes = await callAs(superToken, 'account.lock', {
      uid: 'uid_lan',
      reason: 'SPAM_INVITES',
      note: 'spam',
    });
    expect(lockRes).toEqual({ status: 200, body: { ok: true } });

    const lan = accounts.find((a) => a.localId === 'uid_lan')!;
    expect(lan.disabled).toBe(true);
    expect(lan.validSince).toBe(String(Math.floor(NOW_MS / 1000)));
    expect(server.docs.get('system_config/ai_access')?.locked_account_uids).toEqual(['uid_lan']);

    // Token của uid_lan ký trước khi bị khóa vẫn còn hiệu lực chữ ký JWT, nhưng /api/chat chặn ngay nhờ locked_account_uids.
    resetIdTokenCacheForTests();
    const { token: lanToken, jwk: lanJwk } = await makeSignedFirebaseToken({
      projectId: PROJECT_ID,
      uid: 'uid_lan',
      nowSec: Math.floor(NOW_MS / 1000) - 300,
    });
    const groqModelsCalled: string[] = [];
    const chatFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.includes('/jwk/securetoken')) return jsonResponse({ keys: [lanJwk] });
      if (url === 'https://api.groq.com/openai/v1/chat/completions') {
        const parsed = JSON.parse(String(init?.body)) as { model: string };
        groqModelsCalled.push(parsed.model);
        if (parsed.model === 'llama-3.3-70b-versatile') {
          return jsonResponse({ error: { message: 'rate limit' } }, 429);
        }
        return jsonResponse({
          model: parsed.model,
          choices: [{ message: { content: 'Xin chào từ fallback' } }],
        });
      }
      return server.fetchImpl(input, init);
    };

    const lockedChat = await handleAiChatCore({
      method: 'POST',
      authHeader: `Bearer ${lanToken}`,
      body: { lang: 'vi', messages: [{ role: 'user', content: 'Quỹ còn bao nhiêu?' }] },
      env,
      fetchImpl: chatFetch,
      nowMs: NOW_MS,
    });
    expect(lockedChat.status).toBe(403);
    expect(lockedChat.body.code).toBe('ACCOUNT_LOCKED');
    expect(String(lockedChat.body.error)).toContain('help@fundhub.app');
    expect(groqModelsCalled).toHaveLength(0);

    // Mở khóa -> bỏ uid_lan khỏi locked_account_uids và không gửi lại validSince
    resetIdTokenCacheForTests();
    const unlockRes = await callAs(superToken, 'account.unlock', { uid: 'uid_lan', note: 'đã xác minh' });
    expect(unlockRes).toEqual({ status: 200, body: { ok: true } });
    expect(lan.disabled).toBe(false);
    expect(server.docs.get('system_config/ai_access')?.locked_account_uids).toEqual([]);

    // Sau khi cache cấu hình AI hết hạn (61 giây sau), lượt chat hoạt động lại và dùng ai_fallback_model khi primary gặp 429.
    resetIdTokenCacheForTests();
    const okChat = await handleAiChatCore({
      method: 'POST',
      authHeader: `Bearer ${lanToken}`,
      body: { lang: 'vi', messages: [{ role: 'user', content: 'Quỹ còn bao nhiêu?' }] },
      env,
      fetchImpl: chatFetch,
      nowMs: NOW_MS + 61_000,
    });
    expect(okChat.status).toBe(200);
    expect(okChat.body.reply).toBe('Xin chào từ fallback');
    expect(groqModelsCalled).toEqual(['llama-3.3-70b-versatile', 'custom-fallback-model']);
  });
});

describe('Batched lookup in listLocks', () => {
  it('resolves multiple locked and ai-blocked users in a single batch accounts:lookup call', async () => {
    const { server, superToken, callAs } = await setup();
    server.docs.set('moderation_locks/l1', {
      target_type: 'user',
      target_id: 'uid_lan',
      reason: 'OTHER',
      note: 'a',
      locked_at: '2026-12-10T01:00:00.000Z',
      locked_by_email: 'super@example.com',
      active: true,
    });
    server.docs.set('moderation_locks/l2', {
      target_type: 'user',
      target_id: 'uid_minh',
      reason: 'SPAM_INVITES',
      note: 'b',
      locked_at: '2026-12-10T02:00:00.000Z',
      locked_by_email: 'super@example.com',
      active: true,
    });
    server.docs.set('moderation_locks/l3', {
      target_type: 'user',
      target_id: 'uid_hoa',
      reason: 'OTHER',
      note: 'c',
      locked_at: '2026-12-10T03:00:00.000Z',
      locked_by_email: 'super@example.com',
      active: true,
    });
    server.docs.set('moderation_locks/l4', {
      target_type: 'workspace',
      target_id: 'ws_lock',
      reason: 'FAKE_PUBLIC_LINK',
      note: 'd',
      locked_at: '2026-12-10T04:00:00.000Z',
      locked_by_email: 'super@example.com',
      active: true,
    });
    server.docs.set('workspaces/ws_lock', { name: 'Quỹ Test Khóa' });
    server.docs.set('system_config/ai_access', { ai_blocked_uids: ['uid_ai1', 'uid_ai2'] });

    server.lookupCalls.length = 0;
    const listed = await callAs(superToken, 'locks.list');
    expect(listed.status).toBe(200);
    expect(server.lookupCalls).toHaveLength(1);
    expect(server.lookupCalls[0]?.localId?.sort()).toEqual([
      'uid_ai1',
      'uid_ai2',
      'uid_hoa',
      'uid_lan',
      'uid_minh',
    ]);
    expect((listed.body as { items: Array<{ label: string }> }).items.map((i) => i.label)).toEqual([
      'Quỹ Test Khóa',
      'hoa@example.com',
      'minh@example.com',
      'lan@example.com',
    ]);
    expect((listed.body as { aiBlocked: Array<{ label: string }> }).aiBlocked).toEqual([
      { uid: 'uid_ai1', label: 'ai1@example.com' },
      { uid: 'uid_ai2', label: 'ai2@example.com' },
    ]);
  });
});

describe('system.health action and client wrapper', () => {
  it('returns healthy/degraded snapshot without leaking raw secrets and wraps fetchSystemHealth', async () => {
    const { server, superToken, callAs } = await setup();
    server.docs.set('system_error_logs/err_recent', { created_at: new Date(NOW_MS - 3600_000).toISOString() });
    server.docs.set('system_feedback/fb_open', { status: 'NEW' });
    server.docs.set('moderation_locks/lock_open', { active: true });

    const healthyRes = await callAs(superToken, 'system.health');
    expect(healthyRes.status).toBe(200);
    expect(healthyRes.body.health).toEqual({
      checkedAt: new Date(NOW_MS).toISOString(),
      status: 'healthy',
      statsFresh: true,
      latestStatsDate: '2026-12-10',
      expectedStatsDate: '2026-12-10',
      errorsLast24h: 1,
      newFeedbackCount: 1,
      activeLocksCount: 1,
      aiConfigured: true,
      pushConfigured: true,
      cronConfigured: true,
      webhookConfigured: true,
    });
    const serialized = JSON.stringify(healthyRes.body);
    expect(serialized).not.toContain('super_secret_cron_token');
    expect(serialized).not.toContain('gsk_super_secret_groq_key');
    expect(serialized).not.toContain('alerts.example.com');

    // Khi thiếu thống kê hôm qua -> degraded
    server.docs.delete('system_stats/2026-12-10');
    const degradedRes = await callAs(superToken, 'system.health');
    expect((degradedRes.body.health as { status: string; statsFresh: boolean }).status).toBe('degraded');
    expect((degradedRes.body.health as { statsFresh: boolean }).statsFresh).toBe(false);

    // Client wrapper
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse({ ok: true, health: healthyRes.body.health }),
    );
    const report = await fetchSystemHealth();
    expect(report).toEqual(healthyRes.body.health);
  });
});

describe('Cron maintenance pruning and SSRF-safe webhook alerts', () => {
  it('prunes expired support codes and aged logs while preserving fresh records', async () => {
    const { server } = await setup();
    const firestore = new FirestoreRestClient(
      { projectId: PROJECT_ID, databaseId: 'fundhubdb' },
      'tok',
      server.fetchImpl,
    );
    server.docs.set('support_codes/old_code', {
      expires_at: new Date(NOW_MS - 60_000).toISOString(),
    });
    server.docs.set('support_codes/fresh_code', {
      expires_at: new Date(NOW_MS + 60_000).toISOString(),
    });
    server.docs.set('system_error_logs/err_old', {
      created_at: new Date(NOW_MS - 91 * DAY_MS).toISOString(),
    });
    server.docs.set('system_error_logs/err_recent', {
      created_at: new Date(NOW_MS - 10 * DAY_MS).toISOString(),
    });
    server.docs.set('system_admin_logs/adm_old', {
      created_at: new Date(NOW_MS - 366 * DAY_MS).toISOString(),
    });
    server.docs.set('system_admin_logs/adm_recent', {
      created_at: new Date(NOW_MS - 30 * DAY_MS).toISOString(),
    });
    server.docs.set('push_daily/2026-10-01', {
      sent_at: new Date(NOW_MS - 31 * DAY_MS).toISOString(),
    });
    server.docs.set('push_daily/2026-12-01', {
      sent_at: new Date(NOW_MS - 5 * DAY_MS).toISOString(),
    });

    const summary = await pruneExpiredAdminData(firestore, NOW_MS);
    expect(summary).toEqual({
      supportCodesDeleted: 1,
      errorLogsDeleted: 1,
      adminLogsDeleted: 1,
      pushDailyDeleted: 1,
    });
    expect(server.docs.has('support_codes/old_code')).toBe(false);
    expect(server.docs.has('support_codes/fresh_code')).toBe(true);
    expect(server.docs.has('system_error_logs/err_old')).toBe(false);
    expect(server.docs.has('system_error_logs/err_recent')).toBe(true);
    expect(server.docs.has('system_admin_logs/adm_old')).toBe(false);
    expect(server.docs.has('system_admin_logs/adm_recent')).toBe(true);
    expect(server.docs.has('push_daily/2026-10-01')).toBe(false);
    expect(server.docs.has('push_daily/2026-12-01')).toBe(true);
  });

  it('validates HTTPS webhook URLs against SSRF targets and delivers threshold alerts without throwing', async () => {
    expect(isValidAdminAlertWebhookUrl('https://hooks.slack.com/services/T000/B000/XXX')).toBe(true);
    for (const bad of [
      '',
      'not-a-url',
      'http://hooks.slack.com/services/a',
      'https://localhost/hook',
      'https://127.0.0.1/hook',
      'https://10.0.0.1/hook',
      'https://172.16.0.1/hook',
      'https://192.168.1.10/hook',
      'https://169.254.169.254/latest/meta-data',
      'https://[::1]/hook',
      'https://metrics.local/hook',
      'https://admin.internal/hook',
    ]) {
      expect(isValidAdminAlertWebhookUrl(bad)).toBe(false);
    }

    expect(
      await sendDailyAdminAlert({
        stats: makeStats({ errors_new: 25 }),
        env: {},
        fetchImpl: async () => jsonResponse({ ok: true }),
        nowMs: NOW_MS,
      }),
    ).toEqual({ sent: false, reason: 'NOT_CONFIGURED' });

    expect(
      await sendDailyAdminAlert({
        stats: makeStats({ errors_new: 5 }),
        env: { ADMIN_ALERT_WEBHOOK_URL: 'https://alerts.example.com/hook', ADMIN_ERROR_ALERT_THRESHOLD: '20' },
        fetchImpl: async () => jsonResponse({ ok: true }),
        nowMs: NOW_MS,
      }),
    ).toEqual({ sent: false, reason: 'BELOW_THRESHOLD' });

    const deliveries: Array<{ url: string; body: Record<string, unknown> }> = [];
    const sent = await sendDailyAdminAlert({
      stats: makeStats({ errors_new: 25 }),
      env: { ADMIN_ALERT_WEBHOOK_URL: 'https://alerts.example.com/hook', ADMIN_ERROR_ALERT_THRESHOLD: '20' },
      fetchImpl: async (input, init) => {
        deliveries.push({ url: String(input), body: JSON.parse(String(init?.body)) });
        return jsonResponse({ received: true }, 202);
      },
      nowMs: NOW_MS,
    });
    expect(sent).toEqual({ sent: true, status: 202 });
    expect(deliveries).toHaveLength(1);
    expect(deliveries[0]?.body).toEqual(
      expect.objectContaining({
        event: 'admin.daily_error_threshold',
        date: '2026-12-10',
        errorsNew: 25,
        threshold: 20,
      }),
    );

    expect(
      await sendDailyAdminAlert({
        stats: makeStats({ errors_new: 30 }),
        env: { ADMIN_ALERT_WEBHOOK_URL: 'https://alerts.example.com/hook', ADMIN_ERROR_ALERT_THRESHOLD: '20' },
        fetchImpl: async () => jsonResponse({ err: 'boom' }, 500),
        nowMs: NOW_MS,
      }),
    ).toEqual({ sent: false, reason: 'DELIVERY_FAILED', status: 500 });

    expect(
      await sendDailyAdminAlert({
        stats: makeStats({ errors_new: 30 }),
        env: { ADMIN_ALERT_WEBHOOK_URL: 'https://alerts.example.com/hook', ADMIN_ERROR_ALERT_THRESHOLD: '20' },
        fetchImpl: async () => {
          throw new Error('ECONNRESET');
        },
        nowMs: NOW_MS,
      }),
    ).toEqual({ sent: false, reason: 'DELIVERY_FAILED' });
  });
});
