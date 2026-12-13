// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const getIdTokenMock = vi.fn().mockResolvedValue('mock_firebase_token');

vi.mock('../src/lib/firebase.ts', () => ({
  auth: {
    currentUser: {
      uid: 'uid_owner',
      email: 'secret-owner@example.com',
      getIdToken: () => getIdTokenMock(),
    },
  },
  db: {},
}));

import { resetGroqModelCacheForTests } from '../src/core/aiPrompt.ts';
import {
  handleAiChatCore,
  resetAiProxyCachesForTests,
} from '../api/chat.ts';
import { makeSignedFirebaseToken } from './helpers/firebaseTestTokens.ts';
import {
  buildSanitizedWorkspaceContext,
  classifyQuickVoiceUtterance,
  clearStoredGroqByokKey,
  extractDraftFromAiReply,
  sendAiChatMessage,
  setStoredGroqByokKey,
} from '../src/services/aiAssistantService.ts';
import { AiAssistantSheet } from '../src/components/AiAssistantSheet.tsx';
import {
  Cycle,
  Fund,
  LedgerTransaction,
  SYSTEM_POOL_ID,
  Workspace,
  WorkspaceMember,
} from '../src/types/ledger.ts';

const NOW = '2026-12-08T10:00:00.000Z';

const workspace: Workspace = {
  id: 'ws_ai',
  name: 'Nhóm Cầu Lông',
  mode: 'GROUP',
  base_currency: 'VND',
  approval_required: false,
  default_settlement_mode: 'POOL_ONLY',
  default_rollover_mode: 'FULL_ROLLOVER',
  owner_uid: 'uid_owner',
  member_uids: ['uid_owner', 'uid_an'],
  member_roles: { uid_owner: 'OWNER', uid_an: 'MEMBER' },
  next_server_seq: 2,
  last_claimed_member_id: '',
  archived: false,
  created_at: NOW,
  updated_at: NOW,
};

const cycle: Cycle = {
  id: 'cyc_ai',
  workspace_id: workspace.id,
  name: 'Tháng 12/2026',
  code: '2026-12',
  status: 'OPEN',
  settlement_mode: 'POOL_ONLY',
  rollover_mode: 'FULL_ROLLOVER',
  public_token: 'pub_cyc_ai',
  privacy_masked: false,
  opening_pool_balance: 0,
  source_cycle_id: '',
  start_date: '2026-12-01',
  end_date: '',
  closed_at: '',
  created_at: NOW,
};

const members: WorkspaceMember[] = [
  {
    id: 'm_owner',
    workspace_id: workspace.id,
    user_id: 'uid_owner',
    display_name: 'Minh Anh',
    member_kind: 'REAL',
    base_role: 'OWNER',
    default_weight: 1,
    sponsored_by_member_id: '',
    sub_group_id: '',
    claim_token: 'secret_claim_token_999',
    status: 'ACTIVE',
    merged_into_member_id: '',
    payment_bank_bin: '970436',
    payment_account_no: '12345678901234',
    payment_account_name: 'MINH ANH',
    email: 'private-minhanh@example.com',
    created_at: NOW,
  },
  {
    id: 'm_an',
    workspace_id: workspace.id,
    user_id: 'uid_an',
    display_name: 'Hoàng An',
    member_kind: 'REAL',
    base_role: 'MEMBER',
    default_weight: 1,
    sponsored_by_member_id: '',
    sub_group_id: '',
    claim_token: '',
    status: 'ACTIVE',
    merged_into_member_id: '',
    payment_bank_bin: '',
    payment_account_no: '998877665544',
    payment_account_name: 'HOANG AN',
    email: 'private-hoangan@example.com',
    created_at: NOW,
  },
];

const funds: Fund[] = [
  {
    id: 'fund_1',
    workspace_id: workspace.id,
    name: 'Quỹ sân',
    code: 'SAN',
    budget_cap: 0,
    sub_group_id: '',
    is_active: true,
    created_at: NOW,
  },
];

const transactions: LedgerTransaction[] = [
  {
    id: 'tx_1',
    workspace_id: workspace.id,
    cycle_id: cycle.id,
    server_seq: 1,
    tx_type: 'EXPENSE',
    status: 'APPROVED',
    title: 'Thuê sân tuần 1',
    notes: '',
    payer_member_id: 'm_owner',
    fund_id: 'fund_1',
    to_fund_id: '',
    payment_account_id: 'acc_1',
    to_payment_account_id: '',
    original_amount: 200_000,
    original_currency: 'VND',
    exchange_rate: 1,
    base_amount: 200_000,
    split_mode: 'EQUAL',
    splits: [
      { member_id: 'm_owner', weight: 1, amount: 100_000 },
      { member_id: 'm_an', weight: 1, amount: 100_000 },
    ],
    parent_transaction_id: '',
    transfer_tag: '',
    e_invoice_tax_code: '0309998887',
    e_invoice_number: '00001234',
    receipt_filename: '',
    created_by_uid: 'uid_owner',
    created_by_member_id: 'm_owner',
    approved_by_member_id: 'm_owner',
    occurred_at: NOW,
    created_at: NOW,
    updated_at: NOW,
  },
];

beforeEach(() => {
  vi.clearAllMocks();
  clearStoredGroqByokKey();
  resetAiProxyCachesForTests();
  resetGroqModelCacheForTests();
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = vi.fn();
  }
});

afterEach(() => {
  cleanup();
  clearStoredGroqByokKey();
  resetAiProxyCachesForTests();
  resetGroqModelCacheForTests();
  vi.unstubAllGlobals();
});

describe('AI Assistant service & Groq serverless proxy', () => {
  it('buildSanitizedWorkspaceContext includes ledger metrics while stripping PII & sensitive fields', () => {
    const context = buildSanitizedWorkspaceContext({
      workspace,
      cycle,
      members,
      funds,
      transactions,
      lang: 'vi',
    });

    expect(context).toContain('Nhóm Cầu Lông');
    expect(context).toContain('Tháng 12/2026');
    expect(context).toContain('Minh Anh');
    expect(context).toContain('Hoàng An');
    expect(context).toContain('Thuê sân tuần 1');
    expect(context).toContain('Quỹ sân');

    // Sensitive fields MUST NOT appear in context sent to AI
    expect(context).not.toContain('private-minhanh@example.com');
    expect(context).not.toContain('private-hoangan@example.com');
    expect(context).not.toContain('12345678901234');
    expect(context).not.toContain('998877665544');
    expect(context).not.toContain('secret_claim_token_999');
    expect(context).not.toContain('0309998887');
    expect(context).not.toContain('uid_owner');
  });

  it('extractDraftFromAiReply parses json:draft block with member matching and strips fenced block from message', () => {
    const rawReply = [
      'Mình đã soạn sẵn phiếu chi tiền nước 150.000đ cho bạn:',
      '```json:draft',
      '{"txType":"EXPENSE","title":"Tiền nước sau trận","originalAmount":150000,"payerName":"Hoang An","splitMemberNames":["Minh Anh","Hoang An"],"occurredAt":"2026-12-08"}',
      '```',
    ].join('\n');

    const { cleanReply, draftPreview } = extractDraftFromAiReply({
      rawReply,
      members,
      funds,
      workspace,
      lang: 'vi',
    });

    expect(cleanReply).toBe('Mình đã soạn sẵn phiếu chi tiền nước 150.000đ cho bạn:');
    expect(draftPreview).not.toBeNull();
    expect(draftPreview?.draft).toEqual({
      txType: 'EXPENSE',
      title: 'Tiền nước sau trận',
      originalAmount: 150_000,
      payerMemberId: 'm_an',
      selectedSplitMemberIds: ['m_owner', 'm_an'],
      occurredAt: '2026-12-08',
    });
  });

  it('handleAiChatCore enforces missing key, Firebase auth, Groq fallback on 429, and per-user rate limit', async () => {
    // 1. Missing GROQ_API_KEY -> 503
    const noKeyRes = await handleAiChatCore({
      method: 'POST',
      authHeader: 'Bearer anything',
      body: { messages: [{ role: 'user', content: 'Hi' }] },
      env: {},
    });
    expect(noKeyRes.status).toBe(503);
    expect(noKeyRes.body.code).toBe('MISSING_API_KEY');

    // 2. Missing Authorization header -> 401
    const noAuthRes = await handleAiChatCore({
      method: 'POST',
      body: { messages: [{ role: 'user', content: 'Hi' }] },
      env: { GROQ_API_KEY: 'gsk_server_test' },
    });
    expect(noAuthRes.status).toBe(401);

    // 3. Valid signed Firebase token + primary 429 triggers automatic fallback model
    const nowMs = Date.UTC(2026, 11, 8, 12, 0, 0);
    const { token, jwk } = await makeSignedFirebaseToken({
      projectId: 'battrace',
      uid: 'uid_verified_1',
      nowSec: Math.floor(nowMs / 1000),
    });

    let usageDoc: { fields: Record<string, { integerValue: string }>; updateTime: string } | null = null;
    const calledModels: string[] = [];
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('googleapis.com/service_accounts')) {
        return new Response(JSON.stringify({ keys: [jwk] }), {
          status: 200,
          headers: { 'content-type': 'application/json', 'cache-control': 'max-age=3600' },
        });
      }
      if (url.includes('/documents/system_config/global')) {
        return new Response(
          JSON.stringify({
            fields: {
              ai_enabled: { booleanValue: true },
              ai_rpm_limit: { integerValue: '1' },
              ai_daily_limit: { integerValue: '5' },
            },
          }),
          { status: 200 },
        );
      }
      if (url.includes('firestore.googleapis.com')) {
        if (url.endsWith(':commit')) {
          const body = JSON.parse(String(init?.body)) as {
            writes: Array<{ update: { fields: Record<string, { integerValue: string }> } }>;
          };
          usageDoc = { fields: body.writes[0].update.fields, updateTime: 'v1' };
          return new Response('{}', { status: 200 });
        }
        if (!usageDoc) return new Response('{"error":{"status":"NOT_FOUND"}}', { status: 404 });
        return new Response(JSON.stringify(usageDoc), { status: 200 });
      }
      const reqBody = JSON.parse(String(init?.body || '{}')) as { model?: string };
      calledModels.push(reqBody.model || '');
      if (reqBody.model === 'llama-3.3-70b-versatile') {
        return new Response(JSON.stringify({ error: { message: 'rate limit' } }), { status: 429 });
      }
      return new Response(
        JSON.stringify({
          model: 'llama-3.1-8b-instant',
          choices: [{ message: { content: 'Hoàng An đang thiếu 100.000 ₫.' } }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }) as unknown as typeof fetch;

    const okRes = await handleAiChatCore({
      method: 'POST',
      authHeader: `Bearer ${token}`,
      body: {
        messages: [{ role: 'user', content: 'Ai thiếu tiền?' }],
        contextSummary: 'Minh Anh +100k, Hoàng An -100k',
        lang: 'vi',
      },
      env: {
        GROQ_API_KEY: 'gsk_server_test',
        FIREBASE_PROJECT_ID: 'battrace',
        AI_RPM_LIMIT: '1',
        AI_DAILY_LIMIT: '5',
      },
      fetchImpl: mockFetch,
      nowMs,
    });

    expect(okRes.status).toBe(200);
    expect(okRes.body.reply).toBe('Hoàng An đang thiếu 100.000 ₫.');
    expect(okRes.body.model).toBe('llama-3.1-8b-instant');
    expect(okRes.body.remainingToday).toBe(4);
    expect(calledModels).toEqual(['llama-3.3-70b-versatile', 'llama-3.1-8b-instant']);

    // 4. Exceeding per-user RPM limit returns 429 without hitting Groq
    const rateLimited = await handleAiChatCore({
      method: 'POST',
      authHeader: `Bearer ${token}`,
      body: { messages: [{ role: 'user', content: 'Hỏi tiếp' }], lang: 'vi' },
      env: {
        GROQ_API_KEY: 'gsk_server_test',
        FIREBASE_PROJECT_ID: 'battrace',
        AI_RPM_LIMIT: '1',
        AI_DAILY_LIMIT: '5',
      },
      fetchImpl: mockFetch,
      nowMs: nowMs + 1000,
    });
    expect(rateLimited.status).toBe(429);
    expect(rateLimited.body.code).toBe('RATE_LIMITED');
    expect(String(rateLimited.body.error)).not.toMatch(/API Key/i);
  });

  it('counts AI questions in Firestore across restarts and fails closed (503) when config or counter is unavailable', async () => {
    const nowMs = Date.UTC(2026, 11, 11, 2, 0, 0);
    const { token, jwk } = await makeSignedFirebaseToken({
      projectId: 'fundhubcc',
      uid: 'uid_daily',
      nowSec: Math.floor(nowMs / 1000),
    });

    // Firestore giả qua REST: lưu một tài liệu ai_usage và kiểm tra điều kiện ghi theo phiên bản.
    let usageDoc: { fields: Record<string, { integerValue: string }>; updateTime: string } | null = null;
    let version = 0;
    let groqCalls = 0;
    let forceConflictOnce = false;
    let refuseFirestore = false;
    let failConfig = false;
    const fakeFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('googleapis.com/service_accounts')) {
        return new Response(JSON.stringify({ keys: [jwk] }), {
          status: 200,
          headers: { 'content-type': 'application/json', 'cache-control': 'max-age=3600' },
        });
      }
      if (url.includes('/documents/system_config/global')) {
        if (failConfig) {
          return new Response('{"error":{"status":"UNAVAILABLE"}}', { status: 503 });
        }
        return new Response(
          JSON.stringify({
            fields: {
              ai_enabled: { booleanValue: true },
              ai_rpm_limit: { integerValue: '5' },
              ai_daily_limit: { integerValue: '3' },
            },
          }),
          { status: 200 },
        );
      }
      if (url.includes('firestore.googleapis.com')) {
        expect(url).toContain('/databases/fundhubdb/');
        if (refuseFirestore) return new Response('{"error":{"status":"PERMISSION_DENIED"}}', { status: 403 });
        if (url.endsWith(':commit')) {
          const body = JSON.parse(String(init?.body)) as {
            writes: Array<{
              update: { fields: Record<string, { integerValue: string }> };
              currentDocument: { exists?: boolean; updateTime?: string };
              updateTransforms: Array<{ fieldPath: string }>;
            }>;
          };
          const w = body.writes[0];
          expect(w.updateTransforms[0].fieldPath).toBe('updated_at');
          if (forceConflictOnce) {
            forceConflictOnce = false;
            // Một lượt hỏi khác vừa ghi trước.
            version += 1;
            if (usageDoc) {
              usageDoc.updateTime = `v${version}`;
              usageDoc.fields.day_count = { integerValue: String(Number(usageDoc.fields.day_count.integerValue) + 1) };
              usageDoc.fields.minute_count = {
                integerValue: String(Number(usageDoc.fields.minute_count.integerValue) + 1),
              };
            }
          }
          const pre = w.currentDocument;
          const ok = pre.exists === false ? usageDoc === null : usageDoc?.updateTime === pre.updateTime;
          if (!ok) return new Response('{"error":{"status":"FAILED_PRECONDITION"}}', { status: 400 });
          version += 1;
          usageDoc = { fields: w.update.fields, updateTime: `v${version}` };
          return new Response('{}', { status: 200 });
        }
        if (!usageDoc) return new Response('{"error":{"status":"NOT_FOUND"}}', { status: 404 });
        return new Response(JSON.stringify(usageDoc), { status: 200 });
      }
      groqCalls += 1;
      return new Response(
        JSON.stringify({ model: 'llama-3.3-70b-versatile', choices: [{ message: { content: 'OK' } }] }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }) as unknown as typeof fetch;

    const ask = (atMs: number) =>
      handleAiChatCore({
        method: 'POST',
        authHeader: `Bearer ${token}`,
        body: { messages: [{ role: 'user', content: 'Quỹ còn bao nhiêu?' }], lang: 'vi' },
        env: { GROQ_API_KEY: 'gsk_server_test', FIREBASE_PROJECT_ID: 'fundhubcc', AI_RPM_LIMIT: '5', AI_DAILY_LIMIT: '3' },
        fetchImpl: fakeFetch,
        nowMs: atMs,
      });

    const first = await ask(nowMs);
    expect(first.status).toBe(200);
    expect(first.body.remainingToday).toBe(2);
    expect(usageDoc!.fields.day_count.integerValue).toBe('1');

    // Máy chủ khởi động lại: bộ nhớ trống, nhưng bộ đếm ở Firestore vẫn còn.
    resetAiProxyCachesForTests();
    forceConflictOnce = true;
    const second = await ask(nowMs + 120_000);
    expect(second.status).toBe(200);
    // Lượt giành ghi trước đã được tính, nên lượt này là lượt thứ 3.
    expect(second.body.remainingToday).toBe(0);
    expect(usageDoc!.fields.day_count.integerValue).toBe('3');

    resetAiProxyCachesForTests();
    const blocked = await ask(nowMs + 240_000);
    expect(blocked.status).toBe(429);
    expect(blocked.body.code).toBe('RATE_LIMITED');
    expect(blocked.body.remainingToday).toBe(0);
    expect(groqCalls).toBe(2);

    // Firestore từ chối đọc/ghi bộ đếm lượt hỏi -> từ chối 503 & báo thử lại sau (không dùng bộ đếm trên từng máy chủ).
    refuseFirestore = true;
    resetAiProxyCachesForTests();
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const counterUnavailable = await ask(nowMs + 360_000);
    expect(counterUnavailable.status).toBe(503);
    expect(counterUnavailable.body.code).toBe('AI_SERVICE_UNAVAILABLE');
    expect(String(counterUnavailable.body.error)).toMatch(/thử lại sau/i);
    expect(groqCalls).toBe(2);

    // Không đọc được /system_config/global -> cũng từ chối 503, không gọi Groq, và phục hồi ngay ở lượt kế tiếp khi đọc lại được.
    refuseFirestore = false;
    failConfig = true;
    usageDoc = null;
    resetAiProxyCachesForTests();
    const configUnavailable = await ask(nowMs + 420_000);
    expect(configUnavailable.status).toBe(503);
    expect(configUnavailable.body.code).toBe('AI_SERVICE_UNAVAILABLE');
    expect(String(configUnavailable.body.error)).toMatch(/thử lại sau/i);
    expect(groqCalls).toBe(2);

    failConfig = false;
    const recovered = await ask(nowMs + 421_000);
    expect(recovered.status).toBe(200);
    expect(groqCalls).toBe(3);
    warnSpy.mockRestore();
  });

  it('still counts questions from unlimited (VIP) users so /ghost can see them, without ever blocking them', async () => {
    const nowMs = Date.UTC(2026, 11, 11, 3, 0, 0);
    const { token, jwk } = await makeSignedFirebaseToken({
      projectId: 'fundhubcc',
      uid: 'uid_vip',
      nowSec: Math.floor(nowMs / 1000),
    });
    const committed: Array<Record<string, { integerValue: string }>> = [];
    const fakeFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('googleapis.com/service_accounts')) {
        return new Response(JSON.stringify({ keys: [jwk] }), { status: 200 });
      }
      if (url.includes('/documents/system_config/global')) {
        return new Response(
          JSON.stringify({
            fields: {
              ai_enabled: { booleanValue: true },
              ai_daily_limit: { integerValue: '1' },
              ai_rpm_limit: { integerValue: '1' },
              ai_vip_uids: { arrayValue: { values: [{ stringValue: 'uid_vip' }] } },
            },
          }),
          { status: 200 },
        );
      }
      if (url.endsWith(':commit')) {
        const body = JSON.parse(String(init?.body)) as {
          writes: Array<{ update: { name: string; fields: Record<string, { integerValue: string }> } }>;
        };
        expect(body.writes[0].update.name).toContain('/ai_usage/uid_vip');
        committed.push(body.writes[0].update.fields);
        return new Response('{}', { status: 200 });
      }
      if (url.includes('/ai_usage/')) {
        return new Response('{"error":{"status":"NOT_FOUND"}}', { status: 404 });
      }
      return new Response(JSON.stringify({ model: 'm', choices: [{ message: { content: 'OK' } }] }), { status: 200 });
    }) as unknown as typeof fetch;

    for (let i = 0; i < 3; i++) {
      const res = await handleAiChatCore({
        method: 'POST',
        authHeader: `Bearer ${token}`,
        body: { messages: [{ role: 'user', content: 'Hi' }], lang: 'vi' },
        env: { GROQ_API_KEY: 'gsk_test', FIREBASE_PROJECT_ID: 'fundhubcc' },
        fetchImpl: fakeFetch,
        nowMs: nowMs + i * 1000,
      });
      // Giới hạn chung là 1 lượt/ngày, nhưng người không giới hạn vẫn được hỏi.
      expect(res.status).toBe(200);
    }
    expect(committed).toHaveLength(3);
  });

  it('AiAssistantSheet hides key-entry UI, renders replies, applies drafts, and shows playful rate-limit messages', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            reply: [
              'Mình gợi ý phiếu chi sân cầu lông:',
              '```json:draft',
              '{"txType":"EXPENSE","title":"Tiền cầu lông","originalAmount":350000,"payerName":"Quỹ chung"}',
              '```',
            ].join('\n'),
            model: 'llama-3.3-70b-versatile',
            remainingToday: 1,
            dailyLimit: 25,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: 'Hôm nay tôi gõ máy tính sổ quỹ đủ 25 lượt rồi, xin phép đi pha ly cà phê nghỉ tay chút nha!',
            code: 'RATE_LIMITED',
            remainingToday: 0,
            dailyLimit: 25,
          }),
          { status: 429, headers: { 'content-type': 'application/json' } },
        ),
      );
    vi.stubGlobal('fetch', fetchMock);

    const onApplyDraft = vi.fn();
    const onToast = vi.fn();

    render(
      <AiAssistantSheet
        open={true}
        onClose={vi.fn()}
        workspace={workspace}
        cycle={cycle}
        members={members}
        funds={funds}
        transactions={transactions}
        lang="vi"
        isLocalMode={false}
        canWrite={true}
        onApplyDraft={onApplyDraft}
        onToast={onToast}
      />,
    );

    expect(screen.getByRole('dialog', { name: 'Trợ lý Quỹ AI' })).toBeTruthy();

    // Key input UI is completely hidden from end users
    expect(screen.queryByRole('button', { name: /Groq API Key/i })).toBeNull();
    expect(screen.queryByPlaceholderText('gsk_...')).toBeNull();

    // Click quick prompt -> sends message via /api/chat -> renders clean text + draft button
    fireEvent.click(screen.getByRole('button', { name: /Kỳ này ai còn thiếu tiền/i }));

    await waitFor(() => {
      expect(screen.getByText('Mình gợi ý phiếu chi sân cầu lông:')).toBeTruthy();
    });
    expect(screen.getByText('Còn 1/25 lượt')).toBeTruthy();

    const applyBtn = screen.getByRole('button', { name: /Mở phiếu ghi sổ/i });
    fireEvent.click(applyBtn);
    expect(onApplyDraft).toHaveBeenCalledWith(
      expect.objectContaining({
        txType: 'EXPENSE',
        title: 'Tiền cầu lông',
        originalAmount: 350_000,
        payerMemberId: SYSTEM_POOL_ID,
      }),
    );

    // Next message hits 429 -> renders playful quip in a normal friendly bubble (not rose error styling)
    const inputEl = screen.getByPlaceholderText(/Hỏi số dư/i);
    fireEvent.change(inputEl, { target: { value: 'Hỏi thêm câu nữa' } });
    fireEvent.submit(inputEl.closest('form')!);

    const playfulBubble = await screen.findByText(/xin phép đi pha ly cà phê nghỉ tay chút nha/i);
    expect(playfulBubble.className).not.toContain('bg-rose-50');
    expect(screen.getByText('Còn 0/25 lượt')).toBeTruthy();
  });

  it('sendAiChatMessage invokes globalThis.fetch with globalThis receiver (never Illegal invocation on Window)', async () => {
    function strictWindowFetch(this: unknown): Promise<Response> {
      if (this !== globalThis && this !== undefined) {
        throw new TypeError("Failed to execute 'fetch' on 'Window': Illegal invocation");
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({
            model: 'llama-3.3-70b-versatile',
            choices: [{ message: { content: 'OK' } }],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      );
    }
    vi.stubGlobal('fetch', strictWindowFetch);
    setStoredGroqByokKey('gsk_receiver_check');

    const byokRes = await sendAiChatMessage({
      messages: [{ role: 'user', content: 'Test BYOK receiver' }],
      contextSummary: 'Summary',
      lang: 'vi',
      isLocalMode: false,
    });
    expect(byokRes.reply).toBe('OK');

    clearStoredGroqByokKey();
    vi.stubGlobal('fetch', function strictProxyFetch(this: unknown): Promise<Response> {
      if (this !== globalThis && this !== undefined) {
        throw new TypeError("Failed to execute 'fetch' on 'Window': Illegal invocation");
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({ reply: 'OK proxy', model: 'llama-3.3-70b-versatile' }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      );
    });
    const proxyRes = await sendAiChatMessage({
      messages: [{ role: 'user', content: 'Test proxy receiver' }],
      contextSummary: 'Summary',
      lang: 'vi',
      isLocalMode: false,
    });
    expect(proxyRes.reply).toBe('OK proxy');
  });

  it('auto-discovers active Groq chat models when primary model does not exist/no access and caches working model', async () => {
    const calledModels: string[] = [];
    let discoveredCount = 0;

    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/openai/v1/models')) {
        discoveredCount += 1;
        return new Response(
          JSON.stringify({
            data: [
              { id: 'whisper-large-v3', active: true },
              { id: 'llama-prompt-guard-2-22m', active: true },
              { id: 'qwen/qwen3.8-27b', active: true },
              { id: 'llama-3.1-8b-instant', active: true },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }

      const reqBody = JSON.parse(String(init?.body || '{}')) as { model?: string };
      const modelId = reqBody.model || '';
      calledModels.push(modelId);
      if (modelId === 'llama-3.3-70b-versatile') {
        return new Response(
          JSON.stringify({
            error: {
              message:
                'The model `llama-3.3-70b-versatile` does not exist or you do not have access to it.',
            },
          }),
          { status: 404, headers: { 'content-type': 'application/json' } },
        );
      }

      return new Response(
        JSON.stringify({
          model: modelId,
          choices: [{ message: { content: '<think>reasoning</think>\nTổng quỹ còn 200.000 ₫.' } }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }) as unknown as typeof fetch;

    setStoredGroqByokKey('gsk_discover_test_1');

    const first = await sendAiChatMessage({
      messages: [{ role: 'user', content: 'Quỹ còn bao nhiêu?' }],
      contextSummary: 'Pool=200k',
      lang: 'vi',
      isLocalMode: false,
      fetchImpl: mockFetch,
    });

    expect(discoveredCount).toBe(1);
    expect(first.model).toBe('qwen/qwen3.8-27b');
    expect(first.reply).toBe('Tổng quỹ còn 200.000 ₫.');
    expect(calledModels).toEqual(['llama-3.3-70b-versatile', 'qwen/qwen3.8-27b']);

    // Second request uses cached working model directly on first try
    const second = await sendAiChatMessage({
      messages: [{ role: 'user', content: 'Hỏi lại' }],
      contextSummary: 'Pool=200k',
      lang: 'vi',
      isLocalMode: false,
      fetchImpl: mockFetch,
    });

    expect(second.model).toBe('qwen/qwen3.8-27b');
    expect(calledModels).toEqual([
      'llama-3.3-70b-versatile',
      'qwen/qwen3.8-27b',
      'qwen/qwen3.8-27b',
    ]);
  });

  it('classifyQuickVoiceUtterance distinguishes simple local entries, complex entries, and AI questions', () => {
    expect(classifyQuickVoiceUtterance('50 nghìn trà đá', 50_000)).toBe('SIMPLE_TX');
    expect(classifyQuickVoiceUtterance('chi 120k mua nước', 120_000)).toBe('SIMPLE_TX');
    expect(
      classifyQuickVoiceUtterance('hôm qua Minh trả tiền sân 350k chia cho An với Bình', 350_000),
    ).toBe('COMPLEX_TX');
    expect(classifyQuickVoiceUtterance('ba lít rưỡi tiền ăn trưa hôm nay', 0)).toBe('COMPLEX_TX');
    expect(classifyQuickVoiceUtterance('kỳ này ai còn thiếu tiền?', 0)).toBe('QUESTION');
    expect(classifyQuickVoiceUtterance('tóm tắt quỹ gửi zalo', 0)).toBe('QUESTION');
  });

  it('AiAssistantSheet auto-sends initialPrompt on open and supports voice microphone input', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            reply: 'Hoàng An còn thiếu 100.000 ₫.',
            model: 'llama-3.3-70b-versatile',
            remainingToday: 24,
            dailyLimit: 25,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            reply: 'Tổng chi kỳ này là 200.000 ₫.',
            model: 'llama-3.3-70b-versatile',
            remainingToday: 23,
            dailyLimit: 25,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      );
    vi.stubGlobal('fetch', fetchMock);
    Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true });

    let latestRec: {
      onstart: (() => void) | null;
      onresult: ((ev: { results: ArrayLike<{ isFinal?: boolean; 0?: { transcript?: string } }> }) => void) | null;
      onend: (() => void) | null;
      start: () => void;
      stop: () => void;
      abort: () => void;
    } | null = null;

    function MockSpeechRecognition() {
      const rec = {
        lang: 'vi-VN',
        continuous: false,
        interimResults: true,
        maxAlternatives: 1,
        onstart: null as (() => void) | null,
        onresult: null as ((ev: { results: ArrayLike<{ isFinal?: boolean; 0?: { transcript?: string } }> }) => void) | null,
        onerror: null as (() => void) | null,
        onend: null as (() => void) | null,
        start() {
          latestRec = rec;
          rec.onstart?.();
        },
        stop() {
          rec.onend?.();
        },
        abort() {},
      };
      return rec;
    }

    vi.stubGlobal('SpeechRecognition', MockSpeechRecognition);

    const onInitialPromptConsumed = vi.fn();

    render(
      <AiAssistantSheet
        open={true}
        onClose={vi.fn()}
        workspace={workspace}
        cycle={cycle}
        members={members}
        funds={funds}
        transactions={transactions}
        lang="vi"
        isLocalMode={false}
        canWrite={true}
        initialPrompt="Kỳ này ai thiếu tiền?"
        onInitialPromptConsumed={onInitialPromptConsumed}
        onApplyDraft={vi.fn()}
        onToast={vi.fn()}
      />,
    );

    expect(onInitialPromptConsumed).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(screen.getByText('Hoàng An còn thiếu 100.000 ₫.')).toBeTruthy();
    });

    // Click Mic button inside AiAssistantSheet and simulate spoken query
    fireEvent.click(screen.getByRole('button', { name: 'Nói bằng micro' }));
    expect(latestRec).not.toBeNull();
    latestRec!.onresult?.({
      results: [{ isFinal: true, 0: { transcript: 'Tổng chi kỳ này bao nhiêu?' } }],
    });
    latestRec!.onend?.();

    await waitFor(() => {
      expect(screen.getByText('Tổng chi kỳ này là 200.000 ₫.')).toBeTruthy();
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
