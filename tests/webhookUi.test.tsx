// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Cycle, Workspace, WorkspaceMember } from '../src/types/ledger.ts';
import type { WorkspaceWebhookSummary } from '../src/core/webhookTypes.ts';
import { ConfirmHost } from '../src/components/ConfirmHost.tsx';
import { WorkspaceWebhooksCard } from '../src/components/settings/WorkspaceWebhooksCard.tsx';
import { ShareSheetModal } from '../src/components/ShareSheetModal.tsx';

const webhookServiceMocks = vi.hoisted(() => ({
  listWorkspaceWebhooks: vi.fn(),
  listWorkspaceWebhookDeliveries: vi.fn(),
  createWorkspaceWebhook: vi.fn(),
  updateWorkspaceWebhook: vi.fn(),
  deleteWorkspaceWebhook: vi.fn(),
  testWorkspaceWebhook: vi.fn(),
  sendWorkspaceWebhook: vi.fn(),
}));

vi.mock('../src/services/webhookService.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/services/webhookService.ts')>();
  return {
    ...actual,
    ...webhookServiceMocks,
  };
});

vi.mock('../src/services/ledger/offlineAndSharingService.ts', () => ({
  publishPublicCycleProjection: vi.fn().mockResolvedValue(undefined),
}));

const BASE_GROUP_WS: Workspace = {
  id: 'ws_group_1',
  name: 'Quỹ Cầu Lông',
  mode: 'GROUP',
  base_currency: 'VND',
  approval_required: false,
  default_settlement_mode: 'POOL_ONLY',
  default_rollover_mode: 'FULL_ROLLOVER',
  owner_uid: 'uid_owner',
  member_uids: ['uid_owner'],
  member_roles: { uid_owner: 'OWNER' },
  next_server_seq: 1,
  last_claimed_member_id: '',
  archived: false,
  created_at: '2026-12-01T00:00:00.000Z',
  updated_at: '2026-12-01T00:00:00.000Z',
};

const BASE_CYCLE: Cycle = {
  id: 'cyc_1',
  workspace_id: 'ws_group_1',
  name: 'Tháng 12/2026',
  code: 'CK-202612',
  status: 'OPEN',
  settlement_mode: 'POOL_ONLY',
  rollover_mode: 'FULL_ROLLOVER',
  public_token: 'pub_tok_123456789',
  privacy_masked: false,
  opening_pool_balance: 0,
  source_cycle_id: '',
  start_date: '2026-12-01',
  end_date: '',
  closed_at: '',
  created_at: '2026-12-01T00:00:00.000Z',
};

const OWNER_MEMBER: WorkspaceMember = {
  id: 'mem_owner',
  workspace_id: 'ws_group_1',
  user_id: 'uid_owner',
  display_name: 'Minh Anh',
  member_kind: 'REAL',
  base_role: 'OWNER',
  default_weight: 1,
  sponsored_by_member_id: '',
  sub_group_id: '',
  claim_token: '',
  status: 'ACTIVE',
  merged_into_member_id: '',
  payment_bank_bin: '',
  payment_account_no: '',
  payment_account_name: '',
  created_at: '2026-12-01T00:00:00.000Z',
};

const SAMPLE_HOOK: WorkspaceWebhookSummary = {
  id: 'whk_gchat_1',
  workspace_id: 'ws_group_1',
  name: 'Google Chat Quỹ',
  channel: 'GOOGLE_CHAT',
  target_preview: 'Google Chat · spaces/AAAA…/***',
  has_secret: false,
  status: 'ACTIVE',
  default_selected: true,
  consecutive_failures: 0,
  last_error: '',
  last_delivered_at: '',
  created_at: '2026-12-16T00:00:00.000Z',
  updated_at: '2026-12-16T00:00:00.000Z',
};

beforeEach(() => {
  vi.clearAllMocks();
  webhookServiceMocks.listWorkspaceWebhooks.mockResolvedValue([]);
  webhookServiceMocks.listWorkspaceWebhookDeliveries.mockResolvedValue([]);
});

afterEach(() => {
  cleanup();
});

describe('WorkspaceWebhooksCard', () => {
  it('hides itself for PERSONAL workspaces and non-admin users, and shows cloud notice in localMode', () => {
    const onToast = vi.fn();
    const { container: personalContainer } = render(
      <WorkspaceWebhooksCard
        workspace={{ ...BASE_GROUP_WS, mode: 'PERSONAL' }}
        canManage
        lang="vi"
        onToast={onToast}
      />,
    );
    expect(personalContainer.innerHTML).toBe('');

    const { container: memberContainer } = render(
      <WorkspaceWebhooksCard workspace={BASE_GROUP_WS} canManage={false} lang="vi" onToast={onToast} />,
    );
    expect(memberContainer.innerHTML).toBe('');

    render(
      <WorkspaceWebhooksCard workspace={BASE_GROUP_WS} canManage isLocalMode lang="vi" onToast={onToast} />,
    );
    expect(screen.getByText(/chỉ hỗ trợ quỹ đồng bộ đám mây/i)).toBeTruthy();
  });

  it('creates a Google Chat webhook, tests it, and deletes it via ConfirmHost', async () => {
    const onToast = vi.fn();
    webhookServiceMocks.createWorkspaceWebhook.mockResolvedValue({ webhook: SAMPLE_HOOK });
    webhookServiceMocks.testWorkspaceWebhook.mockResolvedValue({
      ok: true,
      result: {
        hook_id: SAMPLE_HOOK.id,
        hook_name: SAMPLE_HOOK.name,
        channel: 'GOOGLE_CHAT',
        outcome: 'DELIVERED',
        http_status: 200,
        latency_ms: 145,
        error_code: '',
      },
    });
    webhookServiceMocks.deleteWorkspaceWebhook.mockResolvedValue(undefined);

    render(
      <>
        <ConfirmHost />
        <WorkspaceWebhooksCard workspace={BASE_GROUP_WS} canManage lang="vi" onToast={onToast} />
      </>,
    );

    await waitFor(() => expect(webhookServiceMocks.listWorkspaceWebhooks).toHaveBeenCalledTimes(1));

    // Open Add form and select Google Chat
    fireEvent.click(screen.getByRole('button', { name: /Thêm kênh/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Google Chat' }));

    fireEvent.change(screen.getByPlaceholderText(/Nhóm Cầu Lông/i), {
      target: { value: 'Google Chat Quỹ' },
    });
    fireEvent.change(screen.getByPlaceholderText(/chat\.googleapis\.com/i), {
      target: { value: 'https://chat.googleapis.com/v1/spaces/AAAA1234/messages?key=k1&token=t1' },
    });

    fireEvent.click(screen.getByRole('button', { name: /Lưu kênh/i }));

    await waitFor(() => {
      expect(webhookServiceMocks.createWorkspaceWebhook).toHaveBeenCalledWith(
        expect.objectContaining({
          workspaceId: 'ws_group_1',
          channel: 'GOOGLE_CHAT',
          name: 'Google Chat Quỹ',
        }),
      );
    });
    expect(screen.getByText('Google Chat Quỹ')).toBeTruthy();

    // Test webhook
    webhookServiceMocks.listWorkspaceWebhooks.mockResolvedValue([SAMPLE_HOOK]);
    fireEvent.click(screen.getByRole('button', { name: /Gửi thử/i }));
    await waitFor(() => {
      expect(webhookServiceMocks.testWorkspaceWebhook).toHaveBeenCalledWith({
        workspaceId: 'ws_group_1',
        hookId: SAMPLE_HOOK.id,
        lang: 'vi',
      });
    });

    // Delete webhook with confirmation dialog
    fireEvent.click(screen.getByRole('button', { name: /^Xóa$/i }));
    const confirmBtn = await screen.findByRole('button', { name: /Xóa kênh/i });
    fireEvent.click(confirmBtn);
    await waitFor(() => {
      expect(webhookServiceMocks.deleteWorkspaceWebhook).toHaveBeenCalledWith('ws_group_1', SAMPLE_HOOK.id);
    });
  });

  it('creates a dedicated SocChat webhook with only a URL (no JSON template needed)', async () => {
    const onToast = vi.fn();
    webhookServiceMocks.createWorkspaceWebhook.mockResolvedValue({
      webhook: { ...SAMPLE_HOOK, id: 'whk_soc', channel: 'SOCCHAT', name: 'SocChat Quỹ', target_preview: 'SocChat · webhook-socchat.vnpay.vn/***' },
    });

    render(<WorkspaceWebhooksCard workspace={BASE_GROUP_WS} canManage lang="vi" onToast={onToast} />);
    await waitFor(() => expect(webhookServiceMocks.listWorkspaceWebhooks).toHaveBeenCalled());

    fireEvent.click(screen.getByRole('button', { name: /Thêm kênh/i }));
    fireEvent.click(screen.getByRole('button', { name: 'SocChat' }));
    expect(screen.getByText(/Mở nhóm SocChat/i)).toBeTruthy();
    expect(screen.queryByText(/Mẫu JSON tùy chỉnh/i)).toBeNull();

    fireEvent.change(screen.getByPlaceholderText(/Nhóm Cầu Lông/i), { target: { value: 'SocChat Quỹ' } });
    fireEvent.change(screen.getByPlaceholderText(/webhook-socchat\.vnpay\.vn/i), {
      target: { value: 'https://webhook-socchat.vnpay.vn/api/v2/hooks/abc' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Lưu kênh/i }));

    await waitFor(() => {
      expect(webhookServiceMocks.createWorkspaceWebhook).toHaveBeenCalledWith(
        expect.objectContaining({ channel: 'SOCCHAT', name: 'SocChat Quỹ' }),
      );
    });
    const call = webhookServiceMocks.createWorkspaceWebhook.mock.calls.at(-1)?.[0] as Record<string, unknown>;
    expect(call.payloadMode).toBeUndefined();
    expect(call.customTemplate).toBeUndefined();
  });
});

describe('ShareSheetModal manual webhook integration', () => {
  it('shows webhook send strip in summary/reminder, sends on confirm, and hides in member scenario', async () => {
    const onToast = vi.fn();
    webhookServiceMocks.listWorkspaceWebhooks.mockResolvedValue([SAMPLE_HOOK]);
    webhookServiceMocks.sendWorkspaceWebhook.mockResolvedValue({
      ok: true,
      delivered: 1,
      failed: 0,
      results: [
        {
          hook_id: SAMPLE_HOOK.id,
          hook_name: SAMPLE_HOOK.name,
          channel: 'GOOGLE_CHAT',
          outcome: 'DELIVERED',
          http_status: 200,
          latency_ms: 120,
          error_code: '',
        },
      ],
    });

    render(
      <>
        <ConfirmHost />
        <ShareSheetModal
          open
          onClose={vi.fn()}
          workspace={BASE_GROUP_WS}
          cycle={BASE_CYCLE}
          actorMember={OWNER_MEMBER}
          members={[OWNER_MEMBER]}
          accounts={[]}
          transactions={[]}
          contributionRequests={[]}
          settlementItems={[]}
          lang="vi"
          initialScenario="summary"
          onOpenPublicRoute={vi.fn()}
          onToast={onToast}
        />
      </>,
    );

    const sendBtn = await screen.findByRole('button', { name: /Gửi Webhook \(1\)/i });
    expect(sendBtn).toBeTruthy();

    fireEvent.click(sendBtn);
    const confirmSend = await screen.findByRole('button', { name: /Gửi ngay/i });
    fireEvent.click(confirmSend);

    await waitFor(() => {
      expect(webhookServiceMocks.sendWorkspaceWebhook).toHaveBeenCalledWith(
        expect.objectContaining({
          workspaceId: 'ws_group_1',
          hookIds: [SAMPLE_HOOK.id],
          scenario: 'summary',
        }),
      );
    });

    // Switch to 1-on-1 member scenario -> webhook group send strip MUST disappear
    fireEvent.click(screen.getByRole('button', { name: /Gửi riêng/i }));
    await waitFor(() => {
      expect(screen.queryByText(/Gửi trực tiếp qua Webhook/i)).toBeNull();
    });
  });
});
