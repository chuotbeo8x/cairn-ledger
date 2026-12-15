// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeServiceAccountJson } from './helpers/firebaseTestTokens.ts';

const mockStore = vi.hoisted(() => ({
  docs: new Map<string, Record<string, unknown>>(),
  collections: new Map<string, Array<{ id: string; data: Record<string, unknown> }>>(),
}));

const setDocMock = vi.fn(
  async (ref: { path: string }, data: Record<string, unknown>, opts?: { merge?: boolean }) => {
    const base = opts?.merge ? (mockStore.docs.get(ref.path) ?? {}) : {};
    mockStore.docs.set(ref.path, { ...base, ...data });
  },
);
const updateDocMock = vi.fn(async (ref: { path: string }, patch: Record<string, unknown>) => {
  const existing = mockStore.docs.get(ref.path) ?? {};
  mockStore.docs.set(ref.path, { ...existing, ...patch });
});
const deleteDocMock = vi.fn(async (ref: { path: string }) => {
  mockStore.docs.delete(ref.path);
});
const getDocMock = vi.fn(async (ref: { path: string }) => {
  const data = mockStore.docs.get(ref.path);
  return {
    id: ref.path.split('/').pop() || '',
    exists: () => Boolean(data),
    data: () => data,
  };
});
const batchCommitMock = vi.fn(async () => undefined);
const getDocsMock = vi.fn(
  async (q: { path?: string; constraints?: Array<Record<string, unknown>> }) => {
    const path = q?.path || '';
    let items = [...(mockStore.collections.get(path) ?? [])];
    const constraints = q?.constraints ?? [];
    for (const c of constraints) {
      if (c.type === 'orderBy') {
        const field = String(c.field ?? '');
        const dir = String(c.dir ?? 'asc');
        items.sort((a, b) => {
          const cmp = String(a.data[field] ?? '').localeCompare(String(b.data[field] ?? ''));
          return dir === 'desc' ? -cmp : cmp;
        });
      } else if (c.type === 'startAfter') {
        const orderC = constraints.find((item) => item.type === 'orderBy');
        const field = String(orderC?.field ?? 'created_at');
        const dir = String(orderC?.dir ?? 'desc');
        const cursor = String(c.cursor ?? '');
        items = items.filter((entry) => {
          const cmp = String(entry.data[field] ?? '').localeCompare(cursor);
          return dir === 'desc' ? cmp < 0 : cmp > 0;
        });
      } else if (c.type === 'limit') {
        const n = Number(c.n);
        if (Number.isFinite(n) && n >= 0) items = items.slice(0, n);
      }
    }
    return {
      empty: items.length === 0,
      docs: items.map((entry) => ({
        id: entry.id,
        data: () => entry.data,
      })),
    };
  },
);

const writeBatchMock = vi.fn(() => {
  const ops: Array<() => Promise<void>> = [];
  const batch = {
    set: (ref: { path: string }, data: Record<string, unknown>, opts?: { merge?: boolean }) => {
      ops.push(() => (opts === undefined ? setDocMock(ref, data) : setDocMock(ref, data, opts)));
      return batch;
    },
    update: (ref: { path: string }, patch: Record<string, unknown>) => {
      ops.push(() => updateDocMock(ref, patch));
      return batch;
    },
    delete: (ref: { path: string }) => {
      ops.push(() => deleteDocMock(ref));
      return batch;
    },
    commit: async () => {
      for (const op of ops) await op();
      await batchCommitMock();
    },
  };
  return batch;
});

vi.mock('firebase/firestore', () => ({
  collection: (_db: unknown, ...segments: string[]) => ({ path: segments.join('/') }),
  collectionGroup: (_db: unknown, name: string) => ({ path: `group:${name}` }),
  deleteDoc: (ref: { path: string }) => deleteDocMock(ref),
  deleteField: () => ({ type: 'deleteField' }),
  doc: (_db: unknown, ...segments: string[]) => ({ path: segments.join('/') }),
  getDoc: (ref: { path: string }) => getDocMock(ref),
  getDocs: (q: { path?: string; constraints?: Array<Record<string, unknown>> }) => getDocsMock(q),
  limit: (n: number) => ({ type: 'limit', n }),
  orderBy: (field: string, dir: string) => ({ type: 'orderBy', field, dir }),
  query: (target: { path: string }, ...constraints: Array<Record<string, unknown>>) => ({
    ...target,
    constraints,
  }),
  setDoc: (ref: { path: string }, data: Record<string, unknown>, opts?: { merge?: boolean }) =>
    opts === undefined ? setDocMock(ref, data) : setDocMock(ref, data, opts),
  startAfter: (cursor: unknown) => ({ type: 'startAfter', cursor }),
  updateDoc: (ref: { path: string }, patch: Record<string, unknown>) => updateDocMock(ref, patch),
  where: (field: string, op: string, value: unknown) => ({ type: 'where', field, op, value }),
  writeBatch: () => writeBatchMock(),
}));

vi.mock('../src/lib/firebase.ts', () => ({
  auth: {
    currentUser: {
      uid: 'uid_admin_1',
      email: 'ghost@fundhub.app',
      getIdToken: async () => 'mock_admin_token',
    },
  },
  db: {},
}));

import {
  bulkDeleteSystemErrorLogs,
  checkIsSystemAdmin,
  fetchAdminInvitesPage,
  fetchAdminPublicCyclesPage,
  fetchSystemAdminLogsPage,
  fetchSystemErrorLogsPage,
  fetchSystemFeedbacksPage,
  isSuperAdminRole,
  resetSystemAdminCachesForTests,
  saveSystemGlobalConfig,
  submitUserFeedback,
} from '../src/services/systemAdminService.ts';
import { clearClientErrorTelemetry, reportClientError } from '../src/core/errorTelemetry.ts';
import { DatabaseImportModal } from '../src/components/DatabaseImportModal.tsx';
import { GhostAdminView } from '../src/views/GhostAdminView.tsx';
import { handleAiChatCore, resetAiProxyCachesForTests } from '../api/chat.ts';
import { resetGroqModelCacheForTests } from '../src/core/aiPrompt.ts';

function toBase64Url(input: Uint8Array | string): string {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function makeSignedToken(projectId: string, uid: string, nowSec: number, kid = 'ghost-kid') {
  const keyPair = await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  );
  const pubJwk = await crypto.subtle.exportKey('jwk', keyPair.publicKey);
  const jwk = { ...pubJwk, kid, use: 'sig', alg: 'RS256' };
  const h = toBase64Url(JSON.stringify({ alg: 'RS256', kid, typ: 'JWT' }));
  const p = toBase64Url(
    JSON.stringify({
      aud: projectId,
      iss: `https://securetoken.google.com/${projectId}`,
      sub: uid,
      iat: nowSec - 10,
      exp: nowSec + 3600,
      auth_time: nowSec - 10,
    }),
  );
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', keyPair.privateKey, new TextEncoder().encode(`${h}.${p}`));
  return { token: `${h}.${p}.${toBase64Url(new Uint8Array(sig))}`, jwk };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockStore.docs.clear();
  mockStore.collections.clear();
  clearClientErrorTelemetry();
  resetSystemAdminCachesForTests();
  resetAiProxyCachesForTests();
  resetGroqModelCacheForTests();
});

afterEach(() => {
  cleanup();
  clearClientErrorTelemetry();
  resetSystemAdminCachesForTests();
  resetAiProxyCachesForTests();
  resetGroqModelCacheForTests();
});

describe('/ghost Admin System', () => {
  it('checkIsSystemAdmin only authorizes /system_admins/{uid} docs with active === true', async () => {
    expect(await checkIsSystemAdmin('uid_regular')).toBeNull();

    mockStore.docs.set('system_admins/uid_inactive', { active: false, email: 'off@test.dev' });
    expect(await checkIsSystemAdmin('uid_inactive')).toBeNull();

    mockStore.docs.set('system_admins/uid_admin', {
      active: true,
      email: 'admin@test.dev',
      role: 'SUPER_ADMIN',
    });
    const rec = await checkIsSystemAdmin('uid_admin');
    expect(rec).toEqual({
      uid: 'uid_admin',
      active: true,
      email: 'admin@test.dev',
      role: 'SUPER_ADMIN',
      note: undefined,
    });
  });

  it('DatabaseImportModal blocks legacy DB dump JSON for regular users but allows it in /ghost admin mode', async () => {
    const legacyDump = {
      funds: {
        old_f1: {
          name: 'Quỹ Lớp Cũ',
          currency: 'VND',
          _subcollections: {
            members: { m1: { name: 'Lan', role: 'member' } },
            expenses: {},
            contributions: {},
          },
        },
      },
    };
    const nativeBackup = {
      schema: 'fundhub.workspace.backup.v1',
      workspace: {
        id: 'ws_n1',
        name: 'Quỹ chuẩn',
        mode: 'GROUP',
        base_currency: 'VND',
      },
      cycles: [],
      members: [],
      funds: [],
      accounts: [],
      transactions: [],
    };

    const toastSpy = vi.fn();
    const { rerender } = render(
      <DatabaseImportModal
        isOpen={true}
        userUid="uid_user"
        userEmail="user@test.dev"
        userProfile={null}
        allowLegacyImport={false}
        lang="vi"
        initialBackupData={legacyDump}
        onClose={() => {}}
        onSelectWorkspace={() => {}}
        onToast={toastSpy}
      />,
    );

    await waitFor(() => {
      expect(toastSpy).toHaveBeenCalledWith(
        expect.stringContaining('không phải bản sao lưu chuẩn của FundHub'),
      );
    });
    expect(screen.queryByText('Quỹ Lớp Cũ')).toBeNull();

    rerender(
      <DatabaseImportModal
        isOpen={true}
        userUid="uid_user"
        userEmail="user@test.dev"
        userProfile={null}
        allowLegacyImport={false}
        lang="vi"
        initialBackupData={nativeBackup}
        onClose={() => {}}
        onSelectWorkspace={() => {}}
        onToast={toastSpy}
      />,
    );
    expect(await screen.findByText('Quỹ chuẩn')).toBeTruthy();

    rerender(
      <DatabaseImportModal
        isOpen={true}
        userUid="uid_admin_1"
        userEmail="ghost@fundhub.app"
        userProfile={null}
        allowLegacyImport={true}
        lang="vi"
        initialBackupData={legacyDump}
        onClose={() => {}}
        onSelectWorkspace={() => {}}
        onToast={toastSpy}
      />,
    );
    expect(await screen.findByText('Quỹ Lớp Cũ')).toBeTruthy();
  });

  it('handleAiChatCore enforces remote /system_config/global ai_enabled and ai_vip_uids', async () => {
    const nowMs = Date.UTC(2026, 11, 10, 12, 0, 0);
    const { token, jwk } = await makeSignedToken('battrace', 'uid_vip', Math.floor(nowMs / 1000));

    let aiEnabledRemote = false;
    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('googleapis.com/service_accounts')) {
        return new Response(JSON.stringify({ keys: [jwk] }), { status: 200 });
      }
      if (url.includes('/documents/system_config/global')) {
        return new Response(
          JSON.stringify({
            fields: {
              ai_enabled: { booleanValue: aiEnabledRemote },
              ai_daily_limit: { integerValue: '1' },
              ai_rpm_limit: { integerValue: '1' },
              ai_primary_model: { stringValue: 'llama-3.1-8b-instant' },
              ai_vip_uids: { arrayValue: { values: [{ stringValue: 'uid_vip' }] } },
            },
          }),
          { status: 200 },
        );
      }
      if (url.includes('/ai_usage/')) {
        return new Response('{"error":{"status":"NOT_FOUND"}}', { status: 404 });
      }
      if (url.endsWith(':commit')) {
        return new Response('{}', { status: 200 });
      }
      return new Response(
        JSON.stringify({
          model: 'llama-3.1-8b-instant',
          choices: [{ message: { content: 'VIP OK' } }],
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const disabledRes = await handleAiChatCore({
      method: 'POST',
      authHeader: `Bearer ${token}`,
      body: { messages: [{ role: 'user', content: 'Hi' }], lang: 'vi' },
      env: { GROQ_API_KEY: 'gsk_test', FIREBASE_PROJECT_ID: 'battrace' },
      fetchImpl: mockFetch,
      nowMs,
    });
    expect(disabledRes.status).toBe(429);
    expect(disabledRes.body.code).toBe('AI_DISABLED');

    aiEnabledRemote = true;
    const vipRes1 = await handleAiChatCore({
      method: 'POST',
      authHeader: `Bearer ${token}`,
      body: { messages: [{ role: 'user', content: 'Test 1' }], lang: 'vi' },
      env: { GROQ_API_KEY: 'gsk_test', FIREBASE_PROJECT_ID: 'battrace' },
      fetchImpl: mockFetch,
      nowMs: nowMs + 65_000,
    });
    expect(vipRes1.status).toBe(200);
    expect(vipRes1.body.remainingToday).toBe(999);

    const vipRes2 = await handleAiChatCore({
      method: 'POST',
      authHeader: `Bearer ${token}`,
      body: { messages: [{ role: 'user', content: 'Test 2' }], lang: 'vi' },
      env: { GROQ_API_KEY: 'gsk_test', FIREBASE_PROJECT_ID: 'battrace' },
      fetchImpl: mockFetch,
      nowMs: nowMs + 65_500,
    });
    expect(vipRes2.status).toBe(200);
    expect(vipRes2.body.reply).toBe('VIP OK');
  });

  it('handleAiChatCore refuses a person whose AI assistant was turned off, with the contact email', async () => {
    const nowMs = Date.UTC(2026, 11, 10, 12, 0, 0);
    const { token, jwk } = await makeSignedToken('battrace', 'uid_spam', Math.floor(nowMs / 1000));
    const groqCalls: string[] = [];
    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('googleapis.com/service_accounts')) {
        return new Response(JSON.stringify({ keys: [jwk] }), { status: 200 });
      }
      if (url.includes('/documents/system_config/global')) {
        return new Response(
          JSON.stringify({
            fields: {
              ai_enabled: { booleanValue: true },
              ai_blocked_uids: { arrayValue: { values: [{ stringValue: 'uid_spam' }] } },
              support_email: { stringValue: 'help@fundhub.cc' },
            },
          }),
          { status: 200 },
        );
      }
      groqCalls.push(url);
      return new Response(JSON.stringify({ choices: [{ message: { content: 'không được gọi' } }] }), { status: 200 });
    }) as unknown as typeof fetch;

    const res = await handleAiChatCore({
      method: 'POST',
      authHeader: `Bearer ${token}`,
      body: { messages: [{ role: 'user', content: 'Hi' }], lang: 'vi' },
      env: { GROQ_API_KEY: 'gsk_test', FIREBASE_PROJECT_ID: 'battrace' },
      fetchImpl: mockFetch,
      nowMs,
    });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('AI_BLOCKED');
    expect(String(res.body.error)).toContain('help@fundhub.cc');
    expect(groqCalls).toEqual([]);
  });

  it('handleAiChatCore loads ai_vip_uids and ai_blocked_uids from system_config/ai_access via service account and fails closed on 500', async () => {
    const nowMs = Date.UTC(2026, 11, 10, 12, 0, 0);
    const serviceAccountJson = await makeServiceAccountJson('battrace');
    const vipTok = await makeSignedToken('battrace', 'uid_vip', Math.floor(nowMs / 1000), 'kid-vip');
    const blockedTok = await makeSignedToken('battrace', 'uid_blocked', Math.floor(nowMs / 1000), 'kid-blocked');

    let aiAccessMode: 'pop' | 'empty_override' | 'error_500' = 'pop';
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('googleapis.com/service_accounts')) {
        return new Response(JSON.stringify({ keys: [vipTok.jwk, blockedTok.jwk] }), {
          status: 200,
        });
      }
      if (url === 'https://oauth2.googleapis.com/token') {
        return new Response(JSON.stringify({ access_token: 'svc-tok', expires_in: 3600 }), { status: 200 });
      }
      if (url.includes('/documents/system_config/global')) {
        expect(init?.headers).toEqual(expect.objectContaining({ Authorization: 'Bearer svc-tok' }));
        return new Response(
          JSON.stringify({
            fields: {
              ai_enabled: { booleanValue: true },
              ai_daily_limit: { integerValue: '1' },
              ai_rpm_limit: { integerValue: '1' },
              ai_primary_model: { stringValue: 'llama-3.1-8b-instant' },
              ai_blocked_uids: { arrayValue: { values: [{ stringValue: 'uid_vip' }] } },
            },
          }),
          { status: 200 },
        );
      }
      if (url.includes('/documents/system_config/ai_access')) {
        expect(init?.headers).toEqual(expect.objectContaining({ Authorization: 'Bearer svc-tok' }));
        if (aiAccessMode === 'error_500') {
          return new Response(JSON.stringify({ error: { message: 'boom' } }), { status: 500 });
        }
        if (aiAccessMode === 'empty_override') {
          return new Response(
            JSON.stringify({
              fields: {
                ai_vip_uids: { arrayValue: {} },
                ai_blocked_uids: { arrayValue: {} },
              },
            }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({
            fields: {
              ai_vip_uids: { arrayValue: { values: [{ stringValue: 'uid_vip' }] } },
              ai_blocked_uids: { arrayValue: { values: [{ stringValue: 'uid_blocked' }] } },
            },
          }),
          { status: 200 },
        );
      }
      if (url.includes('/ai_usage/')) {
        return new Response('{"error":{"status":"NOT_FOUND"}}', { status: 404 });
      }
      if (url.endsWith(':commit')) {
        return new Response('{}', { status: 200 });
      }
      return new Response(
        JSON.stringify({
          model: 'llama-3.1-8b-instant',
          choices: [{ message: { content: 'OK' } }],
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const env = {
      GROQ_API_KEY: 'gsk_test',
      FIREBASE_PROJECT_ID: 'battrace',
      FIREBASE_SERVICE_ACCOUNT: serviceAccountJson,
    };

    // 1. Reads VIP and blocked UIDs from ai_access instead of stale global
    const vipRes = await handleAiChatCore({
      method: 'POST',
      authHeader: `Bearer ${vipTok.token}`,
      body: { messages: [{ role: 'user', content: 'Hi' }], lang: 'vi' },
      env,
      fetchImpl: mockFetch,
      nowMs,
    });
    expect(vipRes.status).toBe(200);
    expect(vipRes.body.remainingToday).toBe(999);

    const blockedRes = await handleAiChatCore({
      method: 'POST',
      authHeader: `Bearer ${blockedTok.token}`,
      body: { messages: [{ role: 'user', content: 'Hi' }], lang: 'vi' },
      env,
      fetchImpl: mockFetch,
      nowMs,
    });
    expect(blockedRes.status).toBe(403);
    expect(blockedRes.body.code).toBe('AI_BLOCKED');

    // 2. Empty ai_blocked_uids: { arrayValue: {} } in ai_access overrides legacy global block list
    resetAiProxyCachesForTests();
    aiAccessMode = 'empty_override';
    const overrideRes = await handleAiChatCore({
      method: 'POST',
      authHeader: `Bearer ${vipTok.token}`,
      body: { messages: [{ role: 'user', content: 'Hi' }], lang: 'vi' },
      env,
      fetchImpl: mockFetch,
      nowMs,
    });
    expect(overrideRes.status).toBe(200);
    expect(overrideRes.body.remainingToday).toBe(0);

    // 3. Non-404 error reading ai_access fails closed with 503
    resetAiProxyCachesForTests();
    aiAccessMode = 'error_500';
    const failClosedRes = await handleAiChatCore({
      method: 'POST',
      authHeader: `Bearer ${vipTok.token}`,
      body: { messages: [{ role: 'user', content: 'Hi' }], lang: 'vi' },
      env,
      fetchImpl: mockFetch,
      nowMs,
    });
    expect(failClosedRes.status).toBe(503);
    expect(failClosedRes.body.code).toBe('AI_SERVICE_UNAVAILABLE');
  });

  it('GhostAdminView enforces zero-access privacy (never queries users/transactions), manages migrated workspaces, saves config, and revokes public links', async () => {
    const pendingWs = {
      id: 'ws_migrated_1',
      name: 'Quỹ Di Trú Chờ Nhận',
      mode: 'GROUP',
      base_currency: 'VND',
      owner_uid: 'uid_admin_1',
      member_uids: ['uid_admin_1'],
      member_emails: ['old-owner@test.dev'],
      migrated_pending_claim: true,
      archived: false,
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-10T00:00:00Z',
    };
    mockStore.docs.set('workspaces/ws_migrated_1', pendingWs);
    mockStore.collections.set('system_admins', [
      { id: 'uid_admin_1', data: { active: true, email: 'ghost@fundhub.app', role: 'SUPER_ADMIN' } },
    ]);
    mockStore.collections.set('workspaces', [{ id: 'ws_migrated_1', data: pendingWs }]);
    mockStore.collections.set('public_cycles', [
      {
        id: 'pub_tok_123456',
        data: {
          public_token: 'pub_tok_123456',
          workspace_id: 'ws_other',
          workspace_name: 'Quỹ Công Khai',
          cycle_name: 'Tháng 12',
          privacy_masked: false,
          account_number: '123456789',
          updated_at: '2026-12-10T00:00:00Z',
        },
      },
    ]);

    render(
      <GhostAdminView
        user={{ uid: 'uid_admin_1', email: 'ghost@fundhub.app' } as never}
        adminRecord={{ uid: 'uid_admin_1', active: true, email: 'ghost@fundhub.app', role: 'SUPER_ADMIN' }}
        lang="vi"
        onExitGhost={() => {}}
      />,
    );

    expect(await screen.findByText(/Cam kết Zero-Access Privacy/i)).toBeTruthy();

    const queriedPaths = getDocsMock.mock.calls.map((c) => (c[0] as { path?: string })?.path);
    expect(queriedPaths).not.toContain('users');
    expect(queriedPaths.some((p) => Boolean(p?.includes('/transactions')))).toBe(false);
    expect(queriedPaths).not.toContain('public_cycles');
    expect(queriedPaths).not.toContain('workspace_invites');
    expect(queriedPaths).not.toContain('system_error_logs');
    expect(queriedPaths).not.toContain('system_feedback');
    expect(queriedPaths).not.toContain('system_admin_logs');

    fireEvent.click(screen.getByRole('button', { name: /Di trú & Khôi phục hộ/i }));
    expect(await screen.findByText('Quỹ Di Trú Chờ Nhận')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Chỉnh email \/ trạng thái/i }));
    fireEvent.click(screen.getByRole('button', { name: /Lưu thay đổi/i }));

    await waitFor(() => {
      expect(updateDocMock).toHaveBeenCalledWith(
        { path: 'workspaces/ws_migrated_1' },
        expect.objectContaining({ member_emails: ['old-owner@test.dev'], migrated_pending_claim: true }),
      );
      expect(setDocMock).toHaveBeenCalledWith(
        expect.objectContaining({ path: expect.stringMatching(/^system_admin_logs\/adm_/) }),
        expect.objectContaining({ action: 'UPDATE_MIGRATED_WORKSPACE', target_id: 'ws_migrated_1' }),
      );
    });

    fireEvent.click(screen.getByRole('button', { name: /AI & Thông báo/i }));
    fireEvent.click(screen.getByRole('button', { name: /Lưu cấu hình hệ thống/i }));

    await waitFor(() => {
      expect(setDocMock).toHaveBeenCalledWith(
        { path: 'system_config/ai_access' },
        expect.objectContaining({ ai_vip_uids: [] }),
        { merge: true },
      );
      expect(setDocMock).toHaveBeenCalledWith(
        { path: 'system_config/global' },
        expect.objectContaining({
          ai_enabled: true,
          ai_daily_limit: 25,
          ai_vip_uids: { type: 'deleteField' },
          ai_blocked_uids: { type: 'deleteField' },
          support_email: { type: 'deleteField' },
        }),
        { merge: true },
      );
    });

    fireEvent.click(screen.getByRole('button', { name: /Link công khai & Mời/i }));
    const revokeBtn = await screen.findByRole('button', { name: 'Thu hồi' });
    fireEvent.click(revokeBtn);

    const cancelDialog = await screen.findByRole('alertdialog');
    fireEvent.click(within(cancelDialog).getByRole('button', { name: 'Hủy' }));
    await waitFor(() => {
      expect(screen.queryByRole('alertdialog')).toBeNull();
    });
    expect(deleteDocMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Thu hồi' }));
    const confirmDialog = await screen.findByRole('alertdialog');
    fireEvent.click(within(confirmDialog).getByRole('button', { name: 'Thu hồi' }));

    await waitFor(() => {
      expect(deleteDocMock).toHaveBeenCalledWith({ path: 'public_cycles/pub_tok_123456' });
    });
  });

  it('submitUserFeedback writes sanitized feedback and GhostAdminView reviews, notes, and resolves it', async () => {
    reportClientError('Runtime', new Error('Token secret_abc1234567890 failed for user@secret.com'), {
      operationType: 'sync-test',
    });

    const created = await submitUserFeedback({
      uid: 'uid_reporter',
      category: 'BUG',
      message: 'Nút xuất PDF trên mobile bị chậm',
      contact: 'reporter@test.dev',
      includeDiagnostics: true,
      platformLabel: 'Web',
    });

    expect(created.status).toBe('NEW');
    expect(created.diagnostic_summary).toContain('Platform: Web');
    expect(created.diagnostic_summary).toContain('[redacted-email]');
    expect(created.diagnostic_summary).not.toContain('user@secret.com');
    expect(setDocMock).toHaveBeenCalledWith(
      { path: `system_feedback/${created.id}` },
      expect.objectContaining({ id: created.id, status: 'NEW', uid: 'uid_reporter' }),
    );

    mockStore.collections.set('system_admins', [
      { id: 'uid_admin_1', data: { active: true, email: 'ghost@fundhub.app', role: 'SUPER_ADMIN' } },
    ]);
    mockStore.collections.set('system_feedback', [
      { id: created.id, data: created as unknown as Record<string, unknown> },
    ]);

    render(
      <GhostAdminView
        user={{ uid: 'uid_admin_1', email: 'ghost@fundhub.app' } as never}
        adminRecord={{ uid: 'uid_admin_1', active: true, email: 'ghost@fundhub.app', role: 'SUPER_ADMIN' }}
        lang="vi"
        onExitGhost={() => {}}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Góp ý & Báo lỗi/i }));
    expect(await screen.findByText('Nút xuất PDF trên mobile bị chậm')).toBeTruthy();

    const noteInput = screen.getByPlaceholderText(/Ghi chú xử lý nội bộ/i);
    fireEvent.change(noteInput, { target: { value: 'Đã kiểm tra và tối ưu' } });
    fireEvent.click(screen.getByRole('button', { name: 'Đã xử lý' }));

    await waitFor(() => {
      expect(updateDocMock).toHaveBeenCalledWith(
        { path: `system_feedback/${created.id}` },
        expect.objectContaining({ status: 'RESOLVED', admin_note: 'Đã kiểm tra và tối ưu' }),
      );
      expect(setDocMock).toHaveBeenCalledWith(
        expect.objectContaining({ path: expect.stringMatching(/^system_admin_logs\/adm_/) }),
        expect.objectContaining({ action: 'UPDATE_FEEDBACK', target_id: created.id }),
      );
    });
  });

  it('supports custom-claim admin fallback and distinguishes SUPER_ADMIN vs SUPPORT roles', async () => {
    const claimAdmin = await checkIsSystemAdmin({
      uid: 'uid_claim_admin',
      email: 'claim@test.dev',
      getIdTokenResult: async () => ({ claims: { admin: true } }),
    });
    expect(claimAdmin).toEqual({
      uid: 'uid_claim_admin',
      active: true,
      email: 'claim@test.dev',
      role: 'SUPER_ADMIN',
    });
    expect(isSuperAdminRole(claimAdmin)).toBe(true);

    const nonClaim = await checkIsSystemAdmin({
      uid: 'uid_non_admin_claim',
      email: 'regular@test.dev',
      getIdTokenResult: async () => ({ claims: { admin: false } }),
    });
    expect(nonClaim).toBeNull();

    expect(isSuperAdminRole({ uid: 'u1', active: true })).toBe(true);
    expect(isSuperAdminRole({ uid: 'u2', active: true, role: 'SUPER_ADMIN' })).toBe(true);
    expect(isSuperAdminRole({ uid: 'u3', active: true, role: 'SUPPORT' })).toBe(false);
    expect(isSuperAdminRole({ uid: 'u4', active: false, role: 'SUPER_ADMIN' })).toBe(false);
    expect(isSuperAdminRole(null)).toBe(false);
  });

  it('saves ai_fallback_model and bulk-deletes error logs inside atomic writeBatch commits', async () => {
    const actor = { uid: 'uid_admin_1', email: 'ghost@fundhub.app' };
    const savedWithFallback = await saveSystemGlobalConfig(
      {
        ai_enabled: true,
        ai_daily_limit: 25,
        ai_rpm_limit: 6,
        ai_primary_model: 'llama-3.3-70b-versatile',
        ai_fallback_model: 'llama-3.1-8b-instant',
        ai_vip_uids: ['uid_vip'],
        banner_enabled: false,
        banner_text_vi: '',
        banner_text_en: '',
        banner_tone: 'info',
        support_email: 'help@test.dev',
      },
      actor,
    );
    expect(savedWithFallback.ai_fallback_model).toBe('llama-3.1-8b-instant');
    expect(batchCommitMock).toHaveBeenCalledTimes(1);
    expect(setDocMock).toHaveBeenCalledWith(
      { path: 'system_config/global' },
      expect.objectContaining({
        ai_primary_model: 'llama-3.3-70b-versatile',
        ai_fallback_model: 'llama-3.1-8b-instant',
        support_email: 'help@test.dev',
      }),
      { merge: true },
    );

    batchCommitMock.mockClear();
    setDocMock.mockClear();
    await saveSystemGlobalConfig({ ...savedWithFallback, ai_fallback_model: '' }, actor);
    expect(batchCommitMock).toHaveBeenCalledTimes(1);
    expect(setDocMock).toHaveBeenCalledWith(
      { path: 'system_config/global' },
      expect.objectContaining({
        ai_fallback_model: { type: 'deleteField' },
      }),
      { merge: true },
    );

    batchCommitMock.mockClear();
    deleteDocMock.mockClear();
    setDocMock.mockClear();
    expect(await bulkDeleteSystemErrorLogs([], actor)).toBe(0);
    expect(batchCommitMock).not.toHaveBeenCalled();

    const deletedCount = await bulkDeleteSystemErrorLogs(['err_1', 'err_2', 'err_1'], actor);
    expect(deletedCount).toBe(2);
    expect(batchCommitMock).toHaveBeenCalledTimes(1);
    expect(deleteDocMock).toHaveBeenCalledWith({ path: 'system_error_logs/err_1' });
    expect(deleteDocMock).toHaveBeenCalledWith({ path: 'system_error_logs/err_2' });
    expect(setDocMock).toHaveBeenCalledWith(
      expect.objectContaining({ path: expect.stringMatching(/^system_admin_logs\/adm_/) }),
      expect.objectContaining({ action: 'BULK_DELETE_ERROR_LOGS', target_id: 'err_1' }),
    );
  });

  it('paginates logs, error logs, feedback, public cycles, and invites with startAfter cursors', async () => {
    mockStore.collections.set('system_admin_logs', [
      { id: 'a1', data: { id: 'a1', created_at: '2026-12-01T00:00:00.000Z' } },
      { id: 'a2', data: { id: 'a2', created_at: '2026-12-02T00:00:00.000Z' } },
      { id: 'a3', data: { id: 'a3', created_at: '2026-12-03T00:00:00.000Z' } },
    ]);
    mockStore.collections.set('system_error_logs', [
      { id: 'e1', data: { id: 'e1', created_at: '2026-12-01T00:00:00.000Z' } },
      { id: 'e2', data: { id: 'e2', created_at: '2026-12-02T00:00:00.000Z' } },
      { id: 'e3', data: { id: 'e3', created_at: '2026-12-03T00:00:00.000Z' } },
    ]);
    mockStore.collections.set('system_feedback', [
      { id: 'f1', data: { id: 'f1', created_at: '2026-12-01T00:00:00.000Z' } },
      { id: 'f2', data: { id: 'f2', created_at: '2026-12-02T00:00:00.000Z' } },
      { id: 'f3', data: { id: 'f3', created_at: '2026-12-03T00:00:00.000Z' } },
    ]);
    mockStore.collections.set('public_cycles', [
      { id: 'p1', data: { public_token: 'p1', updated_at: '2026-12-01T00:00:00.000Z' } },
      { id: 'p2', data: { public_token: 'p2', updated_at: '2026-12-02T00:00:00.000Z' } },
      { id: 'p3', data: { public_token: 'p3', updated_at: '2026-12-03T00:00:00.000Z' } },
    ]);
    mockStore.collections.set('workspace_invites', [
      { id: 'i1', data: { join_token: 'i1', updated_at: '2026-12-01T00:00:00.000Z' } },
      { id: 'i2', data: { join_token: 'i2', updated_at: '2026-12-02T00:00:00.000Z' } },
      { id: 'i3', data: { join_token: 'i3', updated_at: '2026-12-03T00:00:00.000Z' } },
    ]);

    const adminPage1 = await fetchSystemAdminLogsPage({ pageSize: 2 });
    expect(adminPage1.items.map((x) => x.id)).toEqual(['a3', 'a2']);
    expect(adminPage1.hasMore).toBe(true);
    expect(adminPage1.nextCursor).toBe('2026-12-02T00:00:00.000Z');
    const adminPage2 = await fetchSystemAdminLogsPage({ pageSize: 2, cursor: adminPage1.nextCursor });
    expect(adminPage2.items.map((x) => x.id)).toEqual(['a1']);
    expect(adminPage2.hasMore).toBe(false);
    expect(adminPage2.nextCursor).toBeNull();

    const errPage1 = await fetchSystemErrorLogsPage({ pageSize: 2 });
    expect(errPage1.items.map((x) => x.id)).toEqual(['e3', 'e2']);
    expect(errPage1.hasMore).toBe(true);
    expect((await fetchSystemErrorLogsPage({ pageSize: 2, cursor: errPage1.nextCursor })).items.map((x) => x.id)).toEqual(['e1']);

    const fbPage1 = await fetchSystemFeedbacksPage({ pageSize: 2 });
    expect(fbPage1.items.map((x) => x.id)).toEqual(['f3', 'f2']);
    expect((await fetchSystemFeedbacksPage({ pageSize: 2, cursor: fbPage1.nextCursor })).items.map((x) => x.id)).toEqual(['f1']);

    const cycPage1 = await fetchAdminPublicCyclesPage({ pageSize: 2 });
    expect(cycPage1.items.map((x) => x.public_token)).toEqual(['p3', 'p2']);
    expect((await fetchAdminPublicCyclesPage({ pageSize: 2, cursor: cycPage1.nextCursor })).items.map((x) => x.public_token)).toEqual(['p1']);

    const invPage1 = await fetchAdminInvitesPage({ pageSize: 2 });
    expect(invPage1.items.map((x) => x.join_token)).toEqual(['i3', 'i2']);
    expect((await fetchAdminInvitesPage({ pageSize: 2, cursor: invPage1.nextCursor })).items.map((x) => x.join_token)).toEqual(['i1']);
  });
});
