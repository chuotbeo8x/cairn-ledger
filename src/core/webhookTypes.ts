import type { WorkspaceMode } from '../types/ledger.ts';

export const WORKSPACE_WEBHOOK_CHANNELS = [
  'TELEGRAM',
  'DISCORD',
  'SLACK',
  'GOOGLE_CHAT',
  'SOCCHAT',
  'GENERIC',
] as const;

export type WorkspaceWebhookChannel = (typeof WORKSPACE_WEBHOOK_CHANNELS)[number];

export type WorkspaceWebhookStatus = 'ACTIVE' | 'PAUSED';
export type WorkspaceWebhookScenario = 'summary' | 'reminder' | 'test';
export type GenericWebhookPayloadMode = 'full' | 'text_only' | 'custom_template';

export const MAX_WEBHOOKS_PER_WORKSPACE = 3;
export const MAX_WEBHOOK_NAME_LEN = 60;
export const MAX_WEBHOOK_MESSAGE_LEN = 3500;
export const MAX_WEBHOOK_URL_LEN = 600;
export const MAX_WEBHOOK_TEMPLATE_LEN = 1500;
export const WEBHOOK_TEST_COOLDOWN_MS = 15_000;
export const WEBHOOK_WINDOW_MS = 10 * 60_000;
export const WEBHOOK_WINDOW_LIMIT = 10;
export const WEBHOOK_DAILY_LIMIT = 30;
export const WEBHOOK_WARN_FAILURES = 5;
export const WEBHOOK_PAUSE_FAILURES = 10;
export const WEBHOOK_DELIVERY_HISTORY_LIMIT = 20;

export const WEBHOOK_CONFIGS_SUBCOLLECTION = 'webhook_configs';
export const WEBHOOK_DELIVERIES_SUBCOLLECTION = 'webhook_deliveries';
export const WEBHOOK_QUOTA_SUBCOLLECTION = 'webhook_quota';

export interface WorkspaceWebhookSummary {
  id: string;
  workspace_id: string;
  name: string;
  channel: WorkspaceWebhookChannel;
  target_preview: string;
  has_secret: boolean;
  payload_mode?: GenericWebhookPayloadMode;
  custom_template?: string;
  status: WorkspaceWebhookStatus;
  default_selected: boolean;
  consecutive_failures: number;
  last_error: string;
  last_delivered_at: string;
  created_at: string;
  updated_at: string;
}

export interface WorkspaceWebhookDelivery {
  id: string;
  hook_id: string;
  hook_name: string;
  channel: WorkspaceWebhookChannel;
  scenario: WorkspaceWebhookScenario;
  actor_uid: string;
  actor_name: string;
  outcome: 'DELIVERED' | 'FAILED';
  http_status: number | null;
  latency_ms: number;
  error_code: string;
  created_at: string;
}

export interface WorkspaceWebhookSendSummaryPayload {
  cycle_id?: string;
  cycle_name?: string;
  cycle_code?: string;
  cycle_status?: string;
  currency?: string;
  pool_balance?: number;
  total_contributions?: number;
  total_expenses?: number;
  debtors_count?: number;
  public_url?: string;
}

export interface WorkspaceWebhookSendItemResult {
  hook_id: string;
  hook_name: string;
  channel: WorkspaceWebhookChannel;
  outcome: 'DELIVERED' | 'FAILED';
  http_status: number | null;
  latency_ms: number;
  error_code: string;
  error_detail?: string;
  auto_paused?: boolean;
}

export type WebhookGatewayErrorCode =
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'ACCOUNT_LOCKED'
  | 'SHARING_LOCKED'
  | 'WORKSPACE_NOT_FOUND'
  | 'UNSUPPORTED_WORKSPACE_MODE'
  | 'WORKSPACE_ARCHIVED'
  | 'WEBHOOK_NOT_CONFIGURED'
  | 'UNKNOWN_ACTION'
  | 'INVALID_WORKSPACE'
  | 'INVALID_CHANNEL'
  | 'INVALID_NAME'
  | 'INVALID_TARGET'
  | 'INVALID_TEMPLATE'
  | 'INVALID_MESSAGE'
  | 'SECRET_LINK_FORBIDDEN'
  | 'WEBHOOK_LIMIT_REACHED'
  | 'WEBHOOK_NOT_FOUND'
  | 'NO_ACTIVE_WEBHOOKS'
  | 'COOLDOWN'
  | 'RATE_LIMITED'
  | 'NETWORK'
  | 'WEBHOOK_FAILED';

export const KNOWN_WEBHOOK_ERROR_CODES: readonly WebhookGatewayErrorCode[] = [
  'UNAUTHORIZED',
  'FORBIDDEN',
  'ACCOUNT_LOCKED',
  'SHARING_LOCKED',
  'WORKSPACE_NOT_FOUND',
  'UNSUPPORTED_WORKSPACE_MODE',
  'WORKSPACE_ARCHIVED',
  'WEBHOOK_NOT_CONFIGURED',
  'UNKNOWN_ACTION',
  'INVALID_WORKSPACE',
  'INVALID_CHANNEL',
  'INVALID_NAME',
  'INVALID_TARGET',
  'INVALID_TEMPLATE',
  'INVALID_MESSAGE',
  'SECRET_LINK_FORBIDDEN',
  'WEBHOOK_LIMIT_REACHED',
  'WEBHOOK_NOT_FOUND',
  'NO_ACTIVE_WEBHOOKS',
  'COOLDOWN',
  'RATE_LIMITED',
  'NETWORK',
  'WEBHOOK_FAILED',
];

export function isWebhookChannel(value: unknown): value is WorkspaceWebhookChannel {
  return (
    typeof value === 'string' &&
    (WORKSPACE_WEBHOOK_CHANNELS as readonly string[]).includes(value)
  );
}

export function isWebhookScenario(value: unknown): value is WorkspaceWebhookScenario {
  return value === 'summary' || value === 'reminder' || value === 'test';
}

export function isWorkspaceWebhookEligible(mode: WorkspaceMode | string | undefined): boolean {
  return mode === 'GROUP' || mode === 'ORGANIZATION';
}

/** Chặn gửi nội dung chứa đường dẫn bí mật nhận tài khoản (#m=claim_token) vào kênh nhóm. */
export function containsSecretClaimLink(text: string): boolean {
  return /(?:\/(?:p|public)\/[A-Za-z0-9_-]+)?[#?&]m=[A-Za-z0-9_%-]{4,}/i.test(text);
}
