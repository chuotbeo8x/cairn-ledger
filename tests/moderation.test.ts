import { beforeEach, describe, expect, it } from 'vitest';
import { handleAdminCore } from '../api/admin.ts';
import { resetIdTokenCacheForTests } from '../api/_lib/firebaseIdToken.ts';
import { resetGoogleAuthCacheForTests } from '../api/_lib/googleAuth.ts';
import {
  AccountLockedError,
  DEFAULT_SUPPORT_EMAIL,
  isAccountDisabledError,
  isValidSupportEmail,
  normalizeSupportEmail,
} from '../src/core/moderation.ts';
import { sharingErrorText, WorkspaceSharingLockedError } from '../src/services/ledger/sharingLockError.ts';
import { translations } from '../src/i18n/translations.ts';
import { makeServiceAccountJson, makeSignedFirebaseToken } from './helpers/firebaseTestTokens.ts';
import { makeFakeServer, type AuthAccount, type Docs } from './helpers/fakeAdminServer.ts';

const PROJECT_ID = 'fundhubcc';
const NOW_MS = Date.parse('2026-12-11T03:00:00.000Z');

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

async function setup() {
  const { token, jwk } = await makeSignedFirebaseToken({
    projectId: PROJECT_ID,
    uid: 'uid_ghost',
    nowSec: Math.floor(NOW_MS / 1000),
    claims: { email: 'ghost@example.com', admin: true },
  });
  const accounts = [
    account('uid_lan', 'lan@example.com'),
    account('uid_ghost', 'ghost@example.com', { customAttributes: JSON.stringify({ admin: true }) }),
    account('uid_mod', 'mod@example.com'),
  ];
  const server = makeFakeServer(PROJECT_ID, jwk, accounts);
  server.docs.set('system_admins/uid_mod', { active: true, email: 'mod@example.com' });
  server.docs.set('system_config/global', { ai_enabled: true, ai_daily_limit: 25 });
  const env = { FIREBASE_PROJECT_ID: PROJECT_ID, FIREBASE_SERVICE_ACCOUNT: serviceAccountJson };
  const call = (action: string, body: Record<string, unknown> = {}) =>
    handleAdminCore({
      method: 'POST',
      authHeader: `Bearer ${token}`,
      body: { action, ...body },
      env,
      fetchImpl: server.fetchImpl,
      nowMs: NOW_MS,
    });
  return { server, accounts, call, env };
}

function adminLogs(docs: Docs) {
  return [...docs.entries()].filter(([path]) => path.startsWith('system_admin_logs/')).map(([, d]) => d);
}

function locks(docs: Docs) {
  return [...docs.entries()].filter(([path]) => path.startsWith('moderation_locks/')).map(([, d]) => d);
}

beforeEach(async () => {
  resetIdTokenCacheForTests();
  resetGoogleAuthCacheForTests();
  if (!serviceAccountJson) serviceAccountJson = await makeServiceAccountJson(PROJECT_ID);
});

describe('admin gateway: lock and unlock an account', () => {
  it('locks sign-in, keeps the reason only in the admin lock record, and unlocks with a note', async () => {
    const { server, accounts, call } = await setup();
    const lan = accounts.find((a) => a.localId === 'uid_lan')!;

    const locked = await call('account.lock', { uid: 'uid_lan', reason: 'SPAM_INVITES', note: 'gửi 300 lời mời' });
    expect(locked).toEqual({ status: 200, body: { ok: true } });
    expect(lan.disabled).toBe(true);
    expect(locks(server.docs)).toEqual([
      expect.objectContaining({ target_type: 'user', target_id: 'uid_lan', reason: 'SPAM_INVITES', active: true }),
    ]);
    expect(adminLogs(server.docs)[0]).toEqual(
      expect.objectContaining({ action: 'LOCK_ACCOUNT', target_id: 'uid_lan' }),
    );
    expect(String(adminLogs(server.docs)[0].summary)).toContain('Spam lời mời');

    // Khóa lần hai không tạo bản ghi trùng.
    await call('account.lock', { uid: 'uid_lan', reason: 'OTHER' });
    expect(locks(server.docs)).toHaveLength(1);

    expect(await call('account.unlock', { uid: 'uid_lan', note: 'x' })).toEqual({
      status: 400,
      body: { code: 'REASON_REQUIRED' },
    });
    expect(await call('account.unlock', { uid: 'uid_lan', note: 'nhầm người' })).toEqual({
      status: 200,
      body: { ok: true },
    });
    expect(lan.disabled).toBe(false);
    expect(locks(server.docs)[0]).toEqual(
      expect.objectContaining({ active: false, unlock_note: 'nhầm người', unlocked_by_uid: 'uid_ghost' }),
    );
    expect(adminLogs(server.docs).map((l) => l.action)).toContain('UNLOCK_ACCOUNT');
  });

  it('refuses to lock yourself, another admin, a missing account, or without a listed reason', async () => {
    const { server, call } = await setup();
    expect(await call('account.lock', { uid: 'uid_ghost', reason: 'OTHER' })).toEqual({
      status: 400,
      body: { code: 'CANNOT_TARGET_SELF' },
    });
    expect(await call('account.lock', { uid: 'uid_mod', reason: 'OTHER' })).toEqual({
      status: 400,
      body: { code: 'CANNOT_TARGET_ADMIN' },
    });
    expect(await call('account.lock', { uid: 'uid_gone', reason: 'OTHER' })).toEqual({
      status: 404,
      body: { code: 'USER_NOT_FOUND' },
    });
    expect(await call('account.lock', { uid: 'uid_lan', reason: 'BECAUSE' })).toEqual({
      status: 400,
      body: { code: 'REASON_REQUIRED' },
    });
    expect(await call('account.lock', { uid: 'uid_lan', reason: 'OTHER', note: 'a'.repeat(301) })).toEqual({
      status: 400,
      body: { code: 'NOTE_TOO_LONG' },
    });
    expect(locks(server.docs)).toHaveLength(0);
    expect(adminLogs(server.docs)).toHaveLength(0);
  });
});

describe('admin gateway: turn off the AI assistant for one person', () => {
  it('adds and removes the person in ai_access config without touching global settings', async () => {
    const { server, call } = await setup();
    expect(await call('ai.block', { uid: 'uid_lan', reason: 'AI_ABUSE' })).toEqual({
      status: 200,
      body: { ok: true },
    });
    expect(server.docs.get('system_config/global')).toEqual({
      ai_enabled: true,
      ai_daily_limit: 25,
    });
    expect(server.docs.get('system_config/ai_access')).toEqual(
      expect.objectContaining({
        ai_blocked_uids: ['uid_lan'],
      }),
    );

    const listed = await call('locks.list');
    expect((listed.body as any).aiBlocked).toEqual([{ uid: 'uid_lan', label: 'lan@example.com' }]);

    await call('ai.unblock', { uid: 'uid_lan', note: 'đã nói chuyện' });
    expect(server.docs.get('system_config/ai_access')?.ai_blocked_uids).toEqual([]);
    expect(adminLogs(server.docs).map((l) => l.action).sort()).toEqual(['BLOCK_AI', 'UNBLOCK_AI']);
  });

  it('migrates legacy ai_blocked_uids from system_config/global while preserving legacy ai_vip_uids', async () => {
    const { server, call } = await setup();
    server.docs.set('system_config/global', {
      ai_enabled: true,
      ai_vip_uids: ['uid_vip'],
      ai_blocked_uids: ['uid_old'],
    });
    expect(await call('ai.block', { uid: 'uid_lan', reason: 'AI_ABUSE' })).toEqual({
      status: 200,
      body: { ok: true },
    });
    expect(server.docs.get('system_config/ai_access')).toEqual(
      expect.objectContaining({
        ai_vip_uids: ['uid_vip'],
        ai_blocked_uids: ['uid_old', 'uid_lan'],
      }),
    );
    expect(server.docs.get('system_config/global')).toEqual({
      ai_enabled: true,
      ai_vip_uids: ['uid_vip'],
      ai_blocked_uids: ['uid_old'],
    });
  });

  it('stops at the size limit', async () => {
    const { server, call } = await setup();
    const full = Array.from({ length: 500 }, (_, i) => `uid_${i}`);
    server.docs.set('system_config/ai_access', { ai_blocked_uids: full });
    expect(await call('ai.block', { uid: 'uid_lan', reason: 'AI_ABUSE' })).toEqual({
      status: 400,
      body: { code: 'LIST_FULL' },
    });
  });
});

describe('admin gateway: lock sharing of a fund', () => {
  it('removes public links, turns off invites, and lists the lock with the fund name', async () => {
    const { server, call } = await setup();
    server.docs.set('workspaces/ws_1', { name: 'Quỹ lớp 12A', owner_uid: 'uid_lan' });
    server.docs.set('public_cycles/pub_1', { workspace_id: 'ws_1' });
    server.docs.set('public_cycles/pub_2', { workspace_id: 'ws_1' });
    server.docs.set('public_cycles/pub_other', { workspace_id: 'ws_2' });
    server.docs.set('workspace_invites/inv_1', { workspace_id: 'ws_1', is_active: true, token: 't1' });
    server.docs.set('workspace_invites/inv_2', { workspace_id: 'ws_2', is_active: true });

    const result = await call('sharing.lock', { workspaceId: 'ws_1', reason: 'FAKE_PUBLIC_LINK' });
    expect(result).toEqual({ status: 200, body: { ok: true, removedLinks: 2, disabledInvites: 1 } });
    expect(server.docs.has('public_cycles/pub_1')).toBe(false);
    expect(server.docs.has('public_cycles/pub_other')).toBe(true);
    expect(server.docs.get('workspace_invites/inv_1')).toEqual({ workspace_id: 'ws_1', is_active: false, token: 't1' });
    expect(server.docs.get('workspace_invites/inv_2')?.is_active).toBe(true);
    // Dấu khóa chủ quỹ đọc được không chứa lý do.
    expect(Object.keys(server.docs.get('workspace_share_locks/ws_1') ?? {}).sort()).toEqual([
      'locked_at',
      'workspace_id',
    ]);

    const listed = await call('locks.list');
    expect((listed.body as any).items).toEqual([
      expect.objectContaining({
        targetType: 'workspace',
        targetId: 'ws_1',
        label: 'Quỹ lớp 12A',
        reason: 'FAKE_PUBLIC_LINK',
        lockedByEmail: 'ghost@example.com',
      }),
    ]);

    await call('sharing.unlock', { workspaceId: 'ws_1', note: 'chủ quỹ đã giải thích' });
    expect(server.docs.has('workspace_share_locks/ws_1')).toBe(false);
    expect(((await call('locks.list')).body as any).items).toEqual([]);
  });

  it('says when the fund does not exist', async () => {
    const { call } = await setup();
    expect(await call('sharing.lock', { workspaceId: 'ws_gone', reason: 'OTHER' })).toEqual({
      status: 404,
      body: { code: 'WORKSPACE_NOT_FOUND' },
    });
  });
});

describe('support contact for locked people', () => {
  it('serves the contact email without sign-in, and falls back to the default', async () => {
    const { server, env } = await setup();
    const read = () => handleAdminCore({ method: 'GET', task: 'contact', env, fetchImpl: server.fetchImpl, nowMs: NOW_MS });
    expect(await read()).toEqual({ status: 200, body: { supportEmail: DEFAULT_SUPPORT_EMAIL } });
    server.docs.set('system_config/global', { support_email: 'help@fundhub.cc' });
    expect(await read()).toEqual({ status: 200, body: { supportEmail: 'help@fundhub.cc' } });
    server.docs.set('system_config/global', { support_email: 'not an email' });
    expect(await read()).toEqual({ status: 200, body: { supportEmail: DEFAULT_SUPPORT_EMAIL } });
  });

  it('checks emails and recognizes a locked account error', () => {
    expect(isValidSupportEmail('help@fundhub.cc')).toBe(true);
    expect(isValidSupportEmail('help@')).toBe(false);
    expect(normalizeSupportEmail('  ')).toBe(DEFAULT_SUPPORT_EMAIL);
    expect(isAccountDisabledError({ code: 'auth/user-disabled' })).toBe(true);
    expect(isAccountDisabledError({ code: 'auth/popup-closed-by-user' })).toBe(false);
    expect(new AccountLockedError()).toBeInstanceOf(Error);
  });

  it('turns a sharing lock into a plain sentence in the chosen language', () => {
    expect(sharingErrorText(new WorkspaceSharingLockedError(), 'en', 'x')).toBe(translations.en.moderation.sharingLocked);
    expect(sharingErrorText(new Error('Mạng lỗi'), 'vi', 'x')).toBe('Mạng lỗi');
    expect(sharingErrorText(undefined, 'vi', 'Thử lại')).toBe('Thử lại');
  });
});
