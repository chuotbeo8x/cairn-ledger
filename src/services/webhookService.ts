import {
  KNOWN_WEBHOOK_ERROR_CODES,
  type GenericWebhookPayloadMode,
  type WebhookGatewayErrorCode,
  type WorkspaceWebhookChannel,
  type WorkspaceWebhookDelivery,
  type WorkspaceWebhookSendItemResult,
  type WorkspaceWebhookSendSummaryPayload,
  type WorkspaceWebhookStatus,
  type WorkspaceWebhookSummary,
} from '../core/webhookTypes.ts';
import { auth } from '../lib/firebaseAuth.ts';
import type { Lang } from '../types/ledger.ts';

export class WebhookGatewayError extends Error {
  constructor(
    readonly code: WebhookGatewayErrorCode,
    readonly retryAfterSec?: number,
    readonly reason?: string,
  ) {
    super(`Webhook gateway error: ${code}`);
    this.name = 'WebhookGatewayError';
  }
}

async function callWebhookGateway<T extends Record<string, unknown>>(
  action: string,
  payload: Record<string, unknown>,
  fetchImpl: typeof fetch = (input, init) => globalThis.fetch(input, init),
): Promise<T> {
  const user = auth.currentUser;
  if (!user) throw new WebhookGatewayError('UNAUTHORIZED');
  const idToken = await user.getIdToken();
  const baseUrl = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '');

  let resp: Response;
  try {
    resp = await fetchImpl(`${baseUrl}/api/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({ ...payload, action }),
    });
  } catch {
    throw new WebhookGatewayError('NETWORK');
  }

  const data = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
  if (resp.ok) return data as T;

  const code =
    KNOWN_WEBHOOK_ERROR_CODES.find((known) => known === data.code) ?? 'WEBHOOK_FAILED';
  const retryAfterSec = typeof data.retryAfterSec === 'number' ? data.retryAfterSec : undefined;
  const reason = typeof data.reason === 'string' ? data.reason : undefined;
  throw new WebhookGatewayError(code, retryAfterSec, reason);
}

export async function listWorkspaceWebhooks(
  workspaceId: string,
  fetchImpl?: typeof fetch,
): Promise<WorkspaceWebhookSummary[]> {
  const res = await callWebhookGateway<{ webhooks?: WorkspaceWebhookSummary[] }>(
    'webhook.list',
    { workspaceId },
    fetchImpl,
  );
  return Array.isArray(res.webhooks) ? res.webhooks : [];
}

export async function listWorkspaceWebhookDeliveries(
  workspaceId: string,
  fetchImpl?: typeof fetch,
): Promise<WorkspaceWebhookDelivery[]> {
  const res = await callWebhookGateway<{ deliveries?: WorkspaceWebhookDelivery[] }>(
    'webhook.deliveries',
    { workspaceId },
    fetchImpl,
  );
  return Array.isArray(res.deliveries) ? res.deliveries : [];
}

export interface CreateWorkspaceWebhookInput {
  workspaceId: string;
  name: string;
  channel: WorkspaceWebhookChannel;
  url?: string;
  botToken?: string;
  chatId?: string;
  threadId?: string;
  payloadMode?: GenericWebhookPayloadMode;
  customTemplate?: string;
  defaultSelected?: boolean;
}

export async function createWorkspaceWebhook(
  input: CreateWorkspaceWebhookInput,
  fetchImpl?: typeof fetch,
): Promise<{ webhook: WorkspaceWebhookSummary; signingSecret?: string }> {
  const res = await callWebhookGateway<{
    webhook: WorkspaceWebhookSummary;
    signingSecret?: string;
  }>('webhook.create', { ...input }, fetchImpl);
  return {
    webhook: res.webhook,
    ...(typeof res.signingSecret === 'string' ? { signingSecret: res.signingSecret } : {}),
  };
}

export interface UpdateWorkspaceWebhookInput {
  workspaceId: string;
  hookId: string;
  name?: string;
  status?: WorkspaceWebhookStatus;
  defaultSelected?: boolean;
  url?: string;
  botToken?: string;
  chatId?: string;
  threadId?: string;
  payloadMode?: GenericWebhookPayloadMode;
  customTemplate?: string;
  rotateSecret?: boolean;
}

export async function updateWorkspaceWebhook(
  input: UpdateWorkspaceWebhookInput,
  fetchImpl?: typeof fetch,
): Promise<{ webhook: WorkspaceWebhookSummary; signingSecret?: string }> {
  const res = await callWebhookGateway<{
    webhook: WorkspaceWebhookSummary;
    signingSecret?: string;
  }>('webhook.update', { ...input }, fetchImpl);
  return {
    webhook: res.webhook,
    ...(typeof res.signingSecret === 'string' ? { signingSecret: res.signingSecret } : {}),
  };
}

export async function deleteWorkspaceWebhook(
  workspaceId: string,
  hookId: string,
  fetchImpl?: typeof fetch,
): Promise<void> {
  await callWebhookGateway('webhook.delete', { workspaceId, hookId }, fetchImpl);
}

export async function testWorkspaceWebhook(
  params: { workspaceId: string; hookId: string; lang: Lang },
  fetchImpl?: typeof fetch,
): Promise<{ ok: boolean; result: WorkspaceWebhookSendItemResult }> {
  return callWebhookGateway<{ ok: boolean; result: WorkspaceWebhookSendItemResult }>(
    'webhook.test',
    params,
    fetchImpl,
  );
}

export async function sendWorkspaceWebhook(
  params: {
    workspaceId: string;
    hookIds: string[];
    scenario: 'summary' | 'reminder';
    message: string;
    actorName?: string;
    summary?: WorkspaceWebhookSendSummaryPayload;
  },
  fetchImpl?: typeof fetch,
): Promise<{
  ok: boolean;
  delivered: number;
  failed: number;
  results: WorkspaceWebhookSendItemResult[];
}> {
  return callWebhookGateway<{
    ok: boolean;
    delivered: number;
    failed: number;
    results: WorkspaceWebhookSendItemResult[];
  }>('webhook.send', params, fetchImpl);
}

/** Dịch mã lỗi từ /api/webhook sang câu thông báo dễ hiểu cho người dùng. */
export function webhookErrorMessage(error: unknown, lang: Lang): string {
  const vi = lang === 'vi';
  if (!(error instanceof WebhookGatewayError)) {
    return vi ? 'Không thể kết nối máy chủ webhook. Vui lòng thử lại.' : 'Webhook request failed. Please try again.';
  }
  switch (error.code) {
    case 'UNAUTHORIZED':
      return vi ? 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.' : 'Session expired. Please sign in again.';
    case 'FORBIDDEN':
      return vi ? 'Chỉ Chủ quỹ hoặc Quản trị quỹ mới có quyền thao tác webhook.' : 'Only Workspace Owner or Admin can manage webhooks.';
    case 'ACCOUNT_LOCKED':
      return vi ? 'Tài khoản đang bị tạm khóa.' : 'Account is currently locked.';
    case 'SHARING_LOCKED':
      return vi ? 'Tính năng chia sẻ của quỹ này đang bị tạm khóa.' : 'Sharing is currently locked for this workspace.';
    case 'UNSUPPORTED_WORKSPACE_MODE':
      return vi ? 'Webhook chỉ hỗ trợ quỹ Nhóm và Tổ chức.' : 'Webhooks are only available for Group and Organization workspaces.';
    case 'WORKSPACE_ARCHIVED':
      return vi ? 'Quỹ đang ở chế độ lưu trữ, không thể thay đổi hoặc gửi webhook.' : 'Workspace is archived and cannot modify or send webhooks.';
    case 'WEBHOOK_NOT_CONFIGURED':
      return vi ? 'Máy chủ chưa bật khóa mã hóa webhook (WEBHOOK_ENCRYPTION_KEY).' : 'Server webhook encryption key is not configured yet.';
    case 'INVALID_NAME':
      return vi ? 'Tên kênh không hợp lệ (1–60 ký tự).' : 'Channel name must be 1–60 characters.';
    case 'INVALID_TEMPLATE':
      return vi
        ? 'Mẫu JSON tùy chỉnh không hợp lệ (phải là đối tượng JSON đúng cú pháp, tối đa 1.500 ký tự).'
        : 'Custom JSON template must be a valid JSON object (max 1,500 chars).';
    case 'INVALID_TARGET':
      if (error.reason === 'INVALID_TELEGRAM_TOKEN') {
        return vi ? 'Bot Token Telegram không đúng định dạng (ví dụ 123456:ABC...).' : 'Invalid Telegram Bot Token format.';
      }
      if (error.reason === 'INVALID_TELEGRAM_CHAT_ID') {
        return vi ? 'Chat ID Telegram không hợp lệ (dùng số âm của nhóm hoặc @username).' : 'Invalid Telegram Chat ID.';
      }
      if (error.reason === 'INVALID_GOOGLE_CHAT_HOST' || error.reason === 'INVALID_GOOGLE_CHAT_PATH' || error.reason === 'MISSING_GOOGLE_CHAT_CREDENTIALS') {
        return vi
          ? 'Link Google Chat phải là https://chat.googleapis.com/v1/spaces/.../messages kèm key và token.'
          : 'Google Chat URL must be https://chat.googleapis.com/v1/spaces/.../messages with key & token.';
      }
      if (error.reason === 'INVALID_DISCORD_HOST' || error.reason === 'INVALID_DISCORD_PATH') {
        return vi ? 'Link Discord Webhook phải bắt đầu bằng https://discord.com/api/webhooks/...' : 'Discord webhook URL must start with https://discord.com/api/webhooks/...';
      }
      if (error.reason === 'INVALID_SLACK_HOST' || error.reason === 'INVALID_SLACK_PATH') {
        return vi ? 'Link Slack Webhook phải bắt đầu bằng https://hooks.slack.com/services/...' : 'Slack webhook URL must start with https://hooks.slack.com/services/...';
      }
      return vi ? 'Địa chỉ webhook không hợp lệ hoặc không an toàn (chỉ chấp nhận HTTPS công khai).' : 'Invalid or disallowed webhook target (public HTTPS required).';
    case 'INVALID_MESSAGE':
      return vi ? 'Nội dung tin nhắn trống hoặc vượt quá 3.500 ký tự.' : 'Message is empty or exceeds 3,500 characters.';
    case 'SECRET_LINK_FORBIDDEN':
      return vi
        ? 'Không thể gửi tin chứa đường dẫn nhận tài khoản cá nhân (#m=...) vào kênh nhóm.'
        : 'Cannot send personal account-claim links (#m=...) to a group webhook.';
    case 'WEBHOOK_LIMIT_REACHED':
      return vi ? 'Mỗi quỹ chỉ cấu hình tối đa 3 kênh webhook.' : 'Each workspace can have at most 3 webhook channels.';
    case 'WEBHOOK_NOT_FOUND':
      return vi ? 'Không tìm thấy kênh webhook này.' : 'Webhook channel not found.';
    case 'NO_ACTIVE_WEBHOOKS':
      return vi ? 'Chưa chọn kênh webhook nào đang hoạt động.' : 'No active webhook channels selected.';
    case 'COOLDOWN':
      return vi
        ? `Vui lòng đợi ${error.retryAfterSec ?? 15} giây trước khi gửi thử lại.`
        : `Please wait ${error.retryAfterSec ?? 15}s before sending another test.`;
    case 'RATE_LIMITED':
      return error.retryAfterSec
        ? vi
          ? `Bạn đã gửi quá nhiều lần trong 10 phút. Thử lại sau ${error.retryAfterSec} giây.`
          : `Too many webhook sends. Try again in ${error.retryAfterSec}s.`
        : vi
          ? 'Quỹ đã đạt giới hạn 30 lần gửi webhook hôm nay. Vui lòng thử lại vào ngày mai.'
          : 'Workspace reached the daily limit of 30 webhook sends.';
    case 'NETWORK':
      return vi ? 'Mất kết nối mạng khi gọi máy chủ webhook.' : 'Network error calling webhook server.';
    default:
      return vi ? 'Gửi yêu cầu webhook thất bại. Vui lòng thử lại.' : 'Webhook request failed. Please try again.';
  }
}
