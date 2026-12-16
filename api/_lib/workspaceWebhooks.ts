// Xử lý toàn bộ thao tác Webhook thông báo theo Quỹ (Phạm vi A — bắn thủ công).
// Quyền: chỉ OWNER hoặc ADMIN của quỹ Nhóm (GROUP) / Tổ chức (ORGANIZATION).
import { MODERATION_LOCKS_COLLECTION, SHARE_LOCKS_COLLECTION } from '../../src/core/moderation.ts';
import {
  containsSecretClaimLink,
  isWebhookChannel,
  isWorkspaceWebhookEligible,
  MAX_WEBHOOK_MESSAGE_LEN,
  MAX_WEBHOOK_NAME_LEN,
  MAX_WEBHOOK_TEMPLATE_LEN,
  MAX_WEBHOOKS_PER_WORKSPACE,
  WEBHOOK_CONFIGS_SUBCOLLECTION,
  WEBHOOK_DAILY_LIMIT,
  WEBHOOK_DELIVERIES_SUBCOLLECTION,
  WEBHOOK_DELIVERY_HISTORY_LIMIT,
  WEBHOOK_PAUSE_FAILURES,
  WEBHOOK_QUOTA_SUBCOLLECTION,
  WEBHOOK_TEST_COOLDOWN_MS,
  WEBHOOK_WINDOW_LIMIT,
  WEBHOOK_WINDOW_MS,
  type GenericWebhookPayloadMode,
  type WorkspaceWebhookChannel,
  type WorkspaceWebhookDelivery,
  type WorkspaceWebhookScenario,
  type WorkspaceWebhookSendItemResult,
  type WorkspaceWebhookSendSummaryPayload,
  type WorkspaceWebhookStatus,
  type WorkspaceWebhookSummary,
} from '../../src/core/webhookTypes.ts';
import { isSafeDocId } from './adminGate.ts';
import type { RuntimeEnv } from './firebaseEnv.ts';
import type { VerifiedFirebaseUser } from './firebaseIdToken.ts';
import type { FirestoreRestClient, PlainValue } from './firestoreRest.ts';
import {
  decryptWebhookJson,
  encryptWebhookJson,
  generateWebhookSigningSecret,
  maskWebhookTarget,
  parseWebhookEncryptionKey,
  type StoredUrlTarget,
  type StoredWebhookTarget,
} from './webhookCrypto.ts';
import { formatWebhookRequest } from './webhookFormatters.ts';
import {
  safeWebhookFetch,
  validateCustomJsonTemplate,
  validateWebhookTarget,
  type DnsLookupFn,
} from './webhookSafety.ts';

export interface WebhookResult {
  status: number;
  body: Record<string, unknown>;
}

export interface WebhookActionContext {
  caller: VerifiedFirebaseUser;
  firestore: FirestoreRestClient;
  fetchImpl: typeof fetch;
  dnsLookup?: DnsLookupFn;
  nowMs: number;
  env: RuntimeEnv;
  body: Record<string, unknown>;
}

interface WorkspaceRecord {
  id: string;
  name: string;
  mode: string;
  ownerUid: string;
  archived: boolean;
  restoring: boolean;
  role: 'OWNER' | 'ADMIN';
}

interface StoredWebhookDoc {
  id: string;
  workspace_id: string;
  name: string;
  channel: WorkspaceWebhookChannel;
  encrypted_target: string;
  target_preview: string;
  encrypted_secret: string;
  has_secret: boolean;
  payload_mode?: GenericWebhookPayloadMode;
  custom_template?: string;
  status: WorkspaceWebhookStatus;
  default_selected: boolean;
  consecutive_failures: number;
  last_error: string;
  last_delivered_at: string;
  last_tested_at: string;
  created_by_uid: string;
  created_at: string;
  updated_at: string;
}

function webhookError(status: number, code: string, extra?: Record<string, unknown>): WebhookResult {
  return { status, body: { code, ...extra } };
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function asNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function asBool(value: unknown, fallback = false): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function vnDayKey(nowMs: number): string {
  const vnDate = new Date(nowMs + 7 * 3_600_000);
  const y = vnDate.getUTCFullYear();
  const m = String(vnDate.getUTCMonth() + 1).padStart(2, '0');
  const d = String(vnDate.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function shortId(prefix: string, nowMs: number): string {
  const rand = crypto.randomUUID().replace(/-/g, '').slice(0, 10);
  return `${prefix}_${nowMs.toString(36)}_${rand}`;
}

function parsePayloadMode(raw: unknown): GenericWebhookPayloadMode {
  if (raw === 'text_only') return 'text_only';
  if (raw === 'custom_template') return 'custom_template';
  return 'full';
}

function toSummary(doc: StoredWebhookDoc): WorkspaceWebhookSummary {
  return {
    id: doc.id,
    workspace_id: doc.workspace_id,
    name: doc.name,
    channel: doc.channel,
    target_preview: doc.target_preview,
    has_secret: doc.has_secret,
    ...(doc.channel === 'GENERIC'
      ? {
          payload_mode: doc.payload_mode ?? 'full',
          ...(doc.custom_template ? { custom_template: doc.custom_template } : {}),
        }
      : {}),
    status: doc.status,
    default_selected: doc.default_selected,
    consecutive_failures: doc.consecutive_failures,
    last_error: doc.last_error,
    last_delivered_at: doc.last_delivered_at,
    created_at: doc.created_at,
    updated_at: doc.updated_at,
  };
}

function parseStoredWebhookDoc(id: string, data: Record<string, PlainValue>): StoredWebhookDoc | null {
  const channel = data.channel;
  if (!isWebhookChannel(channel)) return null;
  const payloadMode: GenericWebhookPayloadMode | undefined =
    channel === 'GENERIC' ? parsePayloadMode(data.payload_mode) : undefined;
  const customTemplate = channel === 'GENERIC' ? asString(data.custom_template) : '';
  return {
    id: asString(data.id) || id,
    workspace_id: asString(data.workspace_id),
    name: asString(data.name),
    channel,
    encrypted_target: asString(data.encrypted_target),
    target_preview: asString(data.target_preview),
    encrypted_secret: asString(data.encrypted_secret),
    has_secret: asBool(data.has_secret, Boolean(asString(data.encrypted_secret))),
    ...(payloadMode ? { payload_mode: payloadMode } : {}),
    ...(customTemplate ? { custom_template: customTemplate } : {}),
    status: data.status === 'PAUSED' ? 'PAUSED' : 'ACTIVE',
    default_selected: asBool(data.default_selected, true),
    consecutive_failures: Math.max(0, Math.floor(asNumber(data.consecutive_failures, 0))),
    last_error: asString(data.last_error),
    last_delivered_at: asString(data.last_delivered_at),
    last_tested_at: asString(data.last_tested_at),
    created_by_uid: asString(data.created_by_uid),
    created_at: asString(data.created_at),
    updated_at: asString(data.updated_at),
  };
}

function parseDeliveryDoc(id: string, data: Record<string, PlainValue>): WorkspaceWebhookDelivery | null {
  const channel = data.channel;
  if (!isWebhookChannel(channel)) return null;
  const rawScenario = data.scenario;
  const scenario: WorkspaceWebhookScenario =
    rawScenario === 'reminder' || rawScenario === 'test' ? rawScenario : 'summary';
  return {
    id: asString(data.id) || id,
    hook_id: asString(data.hook_id),
    hook_name: asString(data.hook_name),
    channel,
    scenario,
    actor_uid: asString(data.actor_uid),
    actor_name: asString(data.actor_name),
    outcome: data.outcome === 'DELIVERED' ? 'DELIVERED' : 'FAILED',
    http_status: typeof data.http_status === 'number' ? data.http_status : null,
    latency_ms: Math.max(0, Math.floor(asNumber(data.latency_ms, 0))),
    error_code: asString(data.error_code),
    created_at: asString(data.created_at),
  };
}

async function isAccountLocked(firestore: FirestoreRestClient, uid: string): Promise<boolean> {
  const locks = await firestore.queryDocuments(
    {
      collectionId: MODERATION_LOCKS_COLLECTION,
      filters: [
        { field: 'active', op: 'EQUAL', value: true },
        { field: 'target_type', op: 'EQUAL', value: 'user' },
        { field: 'target_id', op: 'EQUAL', value: uid },
      ],
    },
    1,
    ['active'],
  );
  return locks.length > 0;
}

async function authorizeWorkspaceAdmin(
  ctx: WebhookActionContext,
  opts: { requireActiveWorkspace: boolean; checkShareLock?: boolean },
): Promise<WorkspaceRecord | WebhookResult> {
  const workspaceId = asString(ctx.body.workspaceId);
  if (!workspaceId || !isSafeDocId(workspaceId)) {
    return webhookError(400, 'INVALID_WORKSPACE');
  }

  if (await isAccountLocked(ctx.firestore, ctx.caller.uid)) {
    return webhookError(403, 'ACCOUNT_LOCKED');
  }

  const wsDoc = await ctx.firestore.getDocument(`workspaces/${workspaceId}`);
  if (!wsDoc) return webhookError(404, 'WORKSPACE_NOT_FOUND');

  const ownerUid = asString(wsDoc.owner_uid);
  const memberRoles =
    wsDoc.member_roles && typeof wsDoc.member_roles === 'object' && !Array.isArray(wsDoc.member_roles)
      ? (wsDoc.member_roles as Record<string, PlainValue>)
      : {};
  let role: 'OWNER' | 'ADMIN' | null = null;
  if (ownerUid === ctx.caller.uid) {
    role = 'OWNER';
  } else if (memberRoles[ctx.caller.uid] === 'ADMIN') {
    const memberUids = Array.isArray(wsDoc.member_uids) ? wsDoc.member_uids : [];
    if (memberUids.includes(ctx.caller.uid)) {
      role = 'ADMIN';
    }
  }
  if (!role) return webhookError(403, 'FORBIDDEN');

  const mode = asString(wsDoc.mode);
  if (!isWorkspaceWebhookEligible(mode)) {
    return webhookError(400, 'UNSUPPORTED_WORKSPACE_MODE');
  }

  const archived = wsDoc.archived === true;
  const restoring = wsDoc.restoring === true;
  if (opts.requireActiveWorkspace && (archived || restoring)) {
    return webhookError(400, 'WORKSPACE_ARCHIVED');
  }

  if (opts.checkShareLock) {
    const shareLock = await ctx.firestore.getDocument(`${SHARE_LOCKS_COLLECTION}/${workspaceId}`);
    if (shareLock) return webhookError(403, 'SHARING_LOCKED');
  }

  return {
    id: workspaceId,
    name: asString(wsDoc.name) || 'FundHub',
    mode,
    ownerUid,
    archived,
    restoring,
    role,
  };
}

function isErrorResult(val: unknown): val is WebhookResult {
  return typeof val === 'object' && val !== null && 'status' in val && 'body' in val;
}

async function resolveActorName(
  ctx: WebhookActionContext,
  workspaceId: string,
): Promise<{ memberId: string; displayName: string }> {
  const fromBody = asString(ctx.body.actorName).slice(0, 80);
  try {
    const members = await ctx.firestore.queryDocuments(
      {
        collectionId: 'members',
        parentPath: `workspaces/${workspaceId}`,
        filters: [{ field: 'user_id', op: 'EQUAL', value: ctx.caller.uid }],
      },
      1,
      ['id', 'display_name'],
    );
    if (members[0]) {
      const displayName = asString(members[0].data.display_name) || fromBody || ctx.caller.email || 'Admin';
      return { memberId: asString(members[0].data.id) || members[0].id, displayName };
    }
  } catch {
    // Fallback to token/body display name
  }
  return { memberId: '', displayName: fromBody || ctx.caller.email || 'Admin' };
}

async function appendWorkspaceAuditLog(
  ctx: WebhookActionContext,
  workspaceId: string,
  actor: { memberId: string; displayName: string },
  entry: { action: string; entityId: string; oldSummary?: string; newSummary: string },
): Promise<void> {
  const id = shortId('aud', ctx.nowMs);
  await ctx.firestore
    .setDocument(`workspaces/${workspaceId}/audit_logs/${id}`, {
      id,
      workspace_id: workspaceId,
      actor_uid: ctx.caller.uid.slice(0, 128),
      actor_member_id: actor.memberId.slice(0, 128),
      actor_name: actor.displayName.slice(0, 120),
      action: entry.action.slice(0, 64),
      entity_type: 'WEBHOOK',
      entity_id: entry.entityId.slice(0, 128),
      old_summary: (entry.oldSummary ?? '').slice(0, 500),
      new_summary: entry.newSummary.slice(0, 500),
      created_at: new Date(ctx.nowMs).toISOString(),
    })
    .catch(() => undefined);
}

function sanitizeSummaryPayload(raw: unknown): WorkspaceWebhookSendSummaryPayload | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const out: WorkspaceWebhookSendSummaryPayload = {};
  if (typeof obj.cycle_id === 'string' && obj.cycle_id.trim()) out.cycle_id = obj.cycle_id.trim().slice(0, 128);
  if (typeof obj.cycle_name === 'string' && obj.cycle_name.trim()) out.cycle_name = obj.cycle_name.trim().slice(0, 120);
  if (typeof obj.cycle_code === 'string' && obj.cycle_code.trim()) out.cycle_code = obj.cycle_code.trim().slice(0, 40);
  if (typeof obj.cycle_status === 'string' && obj.cycle_status.trim()) out.cycle_status = obj.cycle_status.trim().slice(0, 24);
  if (typeof obj.currency === 'string' && obj.currency.trim()) out.currency = obj.currency.trim().slice(0, 12);
  if (typeof obj.pool_balance === 'number' && Number.isFinite(obj.pool_balance)) out.pool_balance = obj.pool_balance;
  if (typeof obj.total_contributions === 'number' && Number.isFinite(obj.total_contributions)) {
    out.total_contributions = obj.total_contributions;
  }
  if (typeof obj.total_expenses === 'number' && Number.isFinite(obj.total_expenses)) {
    out.total_expenses = obj.total_expenses;
  }
  if (typeof obj.debtors_count === 'number' && Number.isFinite(obj.debtors_count)) {
    out.debtors_count = Math.max(0, Math.floor(obj.debtors_count));
  }
  if (typeof obj.public_url === 'string' && obj.public_url.trim().startsWith('https://')) {
    const cleanUrl = obj.public_url.trim().slice(0, 300);
    if (!containsSecretClaimLink(cleanUrl)) {
      out.public_url = cleanUrl;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

async function listWorkspaceHooks(
  firestore: FirestoreRestClient,
  workspaceId: string,
): Promise<StoredWebhookDoc[]> {
  const rows = await firestore.queryDocuments(
    {
      collectionId: WEBHOOK_CONFIGS_SUBCOLLECTION,
      parentPath: `workspaces/${workspaceId}`,
      orderBy: { field: 'created_at', direction: 'ASCENDING' },
    },
    MAX_WEBHOOKS_PER_WORKSPACE + 5,
  );
  const hooks: StoredWebhookDoc[] = [];
  for (const row of rows) {
    const parsed = parseStoredWebhookDoc(row.id, row.data);
    if (parsed) hooks.push(parsed);
  }
  return hooks;
}

async function deliverToHook(params: {
  ctx: WebhookActionContext;
  workspace: WorkspaceRecord;
  hook: StoredWebhookDoc;
  scenario: WorkspaceWebhookScenario;
  actor: { memberId: string; displayName: string };
  message: string;
  summary?: WorkspaceWebhookSendSummaryPayload;
  encryptionKey: string;
  isTest?: boolean;
}): Promise<WorkspaceWebhookSendItemResult> {
  const { ctx, workspace, hook, scenario, actor, message, summary, encryptionKey, isTest } = params;
  const deliveryId = shortId('whd', ctx.nowMs);
  const nowIso = new Date(ctx.nowMs).toISOString();

  let target: StoredWebhookTarget;
  let signingSecret: string | undefined;
  try {
    target = await decryptWebhookJson<StoredWebhookTarget>(hook.encrypted_target, encryptionKey);
    if (hook.channel === 'GENERIC' && hook.encrypted_secret) {
      const secretObj = await decryptWebhookJson<{ secret?: string }>(hook.encrypted_secret, encryptionKey);
      signingSecret = secretObj.secret;
    }
  } catch {
    return {
      hook_id: hook.id,
      hook_name: hook.name,
      channel: hook.channel,
      outcome: 'FAILED',
      http_status: null,
      latency_ms: 0,
      error_code: 'DECRYPT_FAILED',
    };
  }

  const effectiveTarget: StoredWebhookTarget =
    hook.channel === 'GENERIC'
      ? {
          ...(target as StoredUrlTarget),
          payloadMode: hook.payload_mode ?? (target as StoredUrlTarget).payloadMode ?? 'full',
          ...(hook.custom_template ? { customTemplate: hook.custom_template } : {}),
        }
      : target;

  const formatted = await formatWebhookRequest({
    channel: hook.channel,
    target: effectiveTarget,
    signingSecret,
    input: {
      deliveryId,
      workspaceId: workspace.id,
      workspaceName: workspace.name,
      workspaceMode: workspace.mode,
      scenario,
      actorName: actor.displayName,
      message,
      summary,
      nowMs: ctx.nowMs,
    },
  });

  const outcome = await safeWebhookFetch({
    url: formatted.url,
    headers: formatted.headers,
    body: formatted.body,
    fetchImpl: ctx.fetchImpl,
    dnsLookup: ctx.dnsLookup,
    skipDnsCheck: formatted.skipDnsCheck,
  });

  const nextFailures = outcome.ok ? 0 : hook.consecutive_failures + 1;
  const autoPaused = !outcome.ok && nextFailures >= WEBHOOK_PAUSE_FAILURES;
  const nextStatus: WorkspaceWebhookStatus = autoPaused ? 'PAUSED' : hook.status;

  await Promise.all([
    ctx.firestore
      .updateFields(`workspaces/${workspace.id}/${WEBHOOK_CONFIGS_SUBCOLLECTION}/${hook.id}`, {
        consecutive_failures: nextFailures,
        last_error: outcome.ok ? '' : outcome.errorCode,
        ...(outcome.ok ? { last_delivered_at: nowIso } : {}),
        ...(isTest ? { last_tested_at: nowIso } : {}),
        ...(autoPaused ? { status: nextStatus } : {}),
        updated_at: nowIso,
      })
      .catch(() => undefined),
    ctx.firestore
      .setDocument(`workspaces/${workspace.id}/${WEBHOOK_DELIVERIES_SUBCOLLECTION}/${deliveryId}`, {
        id: deliveryId,
        hook_id: hook.id,
        hook_name: hook.name,
        channel: hook.channel,
        scenario,
        actor_uid: ctx.caller.uid,
        actor_name: actor.displayName.slice(0, 120),
        outcome: outcome.ok ? 'DELIVERED' : 'FAILED',
        http_status: outcome.httpStatus,
        latency_ms: outcome.latencyMs,
        error_code: outcome.errorCode,
        created_at: nowIso,
      })
      .catch(() => undefined),
  ]);

  return {
    hook_id: hook.id,
    hook_name: hook.name,
    channel: hook.channel,
    outcome: outcome.ok ? 'DELIVERED' : 'FAILED',
    http_status: outcome.httpStatus,
    latency_ms: outcome.latencyMs,
    error_code: outcome.errorCode,
    ...(outcome.errorDetail ? { error_detail: outcome.errorDetail } : {}),
    ...(autoPaused ? { auto_paused: true } : {}),
  };
}

// ---- Actions ----

export async function listWebhooks(ctx: WebhookActionContext): Promise<WebhookResult> {
  const ws = await authorizeWorkspaceAdmin(ctx, { requireActiveWorkspace: false });
  if (isErrorResult(ws)) return ws;
  const hooks = await listWorkspaceHooks(ctx.firestore, ws.id);
  return { status: 200, body: { ok: true, webhooks: hooks.map(toSummary) } };
}

export async function listWebhookDeliveries(ctx: WebhookActionContext): Promise<WebhookResult> {
  const ws = await authorizeWorkspaceAdmin(ctx, { requireActiveWorkspace: false });
  if (isErrorResult(ws)) return ws;
  const rows = await ctx.firestore.queryDocuments(
    {
      collectionId: WEBHOOK_DELIVERIES_SUBCOLLECTION,
      parentPath: `workspaces/${ws.id}`,
      orderBy: { field: 'created_at', direction: 'DESCENDING' },
    },
    WEBHOOK_DELIVERY_HISTORY_LIMIT,
  );
  const deliveries: WorkspaceWebhookDelivery[] = [];
  for (const row of rows) {
    const parsed = parseDeliveryDoc(row.id, row.data);
    if (parsed) deliveries.push(parsed);
  }
  return { status: 200, body: { ok: true, deliveries } };
}

export async function createWebhook(ctx: WebhookActionContext): Promise<WebhookResult> {
  const encryptionKey = (ctx.env.WEBHOOK_ENCRYPTION_KEY || '').trim();
  if (!parseWebhookEncryptionKey(encryptionKey)) {
    return webhookError(503, 'WEBHOOK_NOT_CONFIGURED');
  }
  const ws = await authorizeWorkspaceAdmin(ctx, { requireActiveWorkspace: true });
  if (isErrorResult(ws)) return ws;

  const channel = ctx.body.channel;
  if (!isWebhookChannel(channel)) return webhookError(400, 'INVALID_CHANNEL');

  const name = asString(ctx.body.name);
  if (!name || name.length > MAX_WEBHOOK_NAME_LEN) {
    return webhookError(400, 'INVALID_NAME');
  }

  const targetCheck = validateWebhookTarget(channel, {
    url: ctx.body.url,
    botToken: ctx.body.botToken,
    chatId: ctx.body.chatId,
    threadId: ctx.body.threadId,
    payloadMode: ctx.body.payloadMode,
  });
  if (!targetCheck.ok) {
    return webhookError(400, 'INVALID_TARGET', { reason: targetCheck.reason });
  }

  const payloadMode: GenericWebhookPayloadMode | undefined =
    channel === 'GENERIC' ? parsePayloadMode(ctx.body.payloadMode) : undefined;
  let customTemplate = '';
  if (channel === 'GENERIC' && payloadMode === 'custom_template') {
    const tplCheck = validateCustomJsonTemplate(ctx.body.customTemplate, MAX_WEBHOOK_TEMPLATE_LEN);
    if (!tplCheck.ok) {
      return webhookError(400, 'INVALID_TEMPLATE', { reason: tplCheck.reason });
    }
    customTemplate = tplCheck.template;
  }

  const existing = await listWorkspaceHooks(ctx.firestore, ws.id);
  if (existing.length >= MAX_WEBHOOKS_PER_WORKSPACE) {
    return webhookError(400, 'WEBHOOK_LIMIT_REACHED');
  }

  const id = shortId('whk', ctx.nowMs);
  const nowIso = new Date(ctx.nowMs).toISOString();
  const encryptedTarget = await encryptWebhookJson(targetCheck.target, encryptionKey);
  const targetPreview = maskWebhookTarget(channel, targetCheck.target);

  let signingSecret: string | undefined;
  let encryptedSecret = '';
  if (channel === 'GENERIC') {
    signingSecret = generateWebhookSigningSecret();
    encryptedSecret = await encryptWebhookJson({ secret: signingSecret }, encryptionKey);
  }

  const defaultSelected = ctx.body.defaultSelected !== false;
  const doc: StoredWebhookDoc = {
    id,
    workspace_id: ws.id,
    name,
    channel,
    encrypted_target: encryptedTarget,
    target_preview: targetPreview,
    encrypted_secret: encryptedSecret,
    has_secret: Boolean(encryptedSecret),
    ...(payloadMode ? { payload_mode: payloadMode } : {}),
    ...(customTemplate ? { custom_template: customTemplate } : {}),
    status: 'ACTIVE',
    default_selected: defaultSelected,
    consecutive_failures: 0,
    last_error: '',
    last_delivered_at: '',
    last_tested_at: '',
    created_by_uid: ctx.caller.uid,
    created_at: nowIso,
    updated_at: nowIso,
  };

  await ctx.firestore.setDocument(
    `workspaces/${ws.id}/${WEBHOOK_CONFIGS_SUBCOLLECTION}/${id}`,
    doc as unknown as Record<string, PlainValue>,
  );

  const actor = await resolveActorName(ctx, ws.id);
  await appendWorkspaceAuditLog(ctx, ws.id, actor, {
    action: 'WEBHOOK_CREATE',
    entityId: id,
    newSummary: `Thêm kênh webhook "${name}" (${channel})`,
  });

  return {
    status: 200,
    body: {
      ok: true,
      webhook: toSummary(doc),
      ...(signingSecret ? { signingSecret } : {}),
    },
  };
}

export async function updateWebhook(ctx: WebhookActionContext): Promise<WebhookResult> {
  const encryptionKey = (ctx.env.WEBHOOK_ENCRYPTION_KEY || '').trim();
  if (!parseWebhookEncryptionKey(encryptionKey)) {
    return webhookError(503, 'WEBHOOK_NOT_CONFIGURED');
  }
  const ws = await authorizeWorkspaceAdmin(ctx, { requireActiveWorkspace: true });
  if (isErrorResult(ws)) return ws;

  const hookId = asString(ctx.body.hookId);
  if (!hookId || !isSafeDocId(hookId)) return webhookError(400, 'WEBHOOK_NOT_FOUND');

  const path = `workspaces/${ws.id}/${WEBHOOK_CONFIGS_SUBCOLLECTION}/${hookId}`;
  const rawExisting = await ctx.firestore.getDocument(path);
  if (!rawExisting) return webhookError(404, 'WEBHOOK_NOT_FOUND');
  const existing = parseStoredWebhookDoc(hookId, rawExisting);
  if (!existing) return webhookError(404, 'WEBHOOK_NOT_FOUND');

  const updates: Record<string, PlainValue> = {
    updated_at: new Date(ctx.nowMs).toISOString(),
  };

  let nextName = existing.name;
  if (ctx.body.name !== undefined) {
    const candidate = asString(ctx.body.name);
    if (!candidate || candidate.length > MAX_WEBHOOK_NAME_LEN) {
      return webhookError(400, 'INVALID_NAME');
    }
    nextName = candidate;
    updates.name = nextName;
  }

  let nextStatus: WorkspaceWebhookStatus = existing.status;
  if (ctx.body.status === 'ACTIVE' || ctx.body.status === 'PAUSED') {
    nextStatus = ctx.body.status;
    updates.status = nextStatus;
    if (nextStatus === 'ACTIVE') {
      updates.consecutive_failures = 0;
      updates.last_error = '';
    }
  }

  let nextDefaultSelected = existing.default_selected;
  if (typeof ctx.body.defaultSelected === 'boolean') {
    nextDefaultSelected = ctx.body.defaultSelected;
    updates.default_selected = nextDefaultSelected;
  }

  let nextPayloadMode = existing.payload_mode;
  let nextCustomTemplate = existing.custom_template ?? '';
  if (existing.channel === 'GENERIC') {
    if (
      ctx.body.payloadMode === 'full' ||
      ctx.body.payloadMode === 'text_only' ||
      ctx.body.payloadMode === 'custom_template'
    ) {
      nextPayloadMode = ctx.body.payloadMode;
      updates.payload_mode = nextPayloadMode;
    }
    if (ctx.body.customTemplate !== undefined || nextPayloadMode === 'custom_template') {
      const candidateTemplate =
        ctx.body.customTemplate !== undefined ? ctx.body.customTemplate : nextCustomTemplate;
      if (nextPayloadMode === 'custom_template') {
        const tplCheck = validateCustomJsonTemplate(candidateTemplate, MAX_WEBHOOK_TEMPLATE_LEN);
        if (!tplCheck.ok) {
          return webhookError(400, 'INVALID_TEMPLATE', { reason: tplCheck.reason });
        }
        nextCustomTemplate = tplCheck.template;
        updates.custom_template = nextCustomTemplate;
      } else if (ctx.body.customTemplate !== undefined) {
        const rawTpl = asString(ctx.body.customTemplate);
        nextCustomTemplate = rawTpl.slice(0, MAX_WEBHOOK_TEMPLATE_LEN);
        updates.custom_template = nextCustomTemplate;
      }
    }
  }

  const hasTargetUpdate =
    ctx.body.url !== undefined ||
    ctx.body.botToken !== undefined ||
    ctx.body.chatId !== undefined ||
    ctx.body.threadId !== undefined;

  let nextPreview = existing.target_preview;
  if (hasTargetUpdate) {
    const targetCheck = validateWebhookTarget(existing.channel, {
      url: ctx.body.url,
      botToken: ctx.body.botToken,
      chatId: ctx.body.chatId,
      threadId: ctx.body.threadId,
      payloadMode: nextPayloadMode,
    });
    if (!targetCheck.ok) {
      return webhookError(400, 'INVALID_TARGET', { reason: targetCheck.reason });
    }
    updates.encrypted_target = await encryptWebhookJson(targetCheck.target, encryptionKey);
    nextPreview = maskWebhookTarget(existing.channel, targetCheck.target);
    updates.target_preview = nextPreview;
    updates.consecutive_failures = 0;
    updates.last_error = '';
  }

  let rotatedSecret: string | undefined;
  if (ctx.body.rotateSecret === true && existing.channel === 'GENERIC') {
    rotatedSecret = generateWebhookSigningSecret();
    updates.encrypted_secret = await encryptWebhookJson({ secret: rotatedSecret }, encryptionKey);
    updates.has_secret = true;
  }

  await ctx.firestore.updateFields(path, updates);

  const actor = await resolveActorName(ctx, ws.id);
  await appendWorkspaceAuditLog(ctx, ws.id, actor, {
    action: 'WEBHOOK_UPDATE',
    entityId: hookId,
    oldSummary: `${existing.name} (${existing.status})`,
    newSummary: `Cập nhật kênh webhook "${nextName}" (${nextStatus}${rotatedSecret ? ', xoay khóa ký' : ''})`,
  });

  const merged: StoredWebhookDoc = {
    ...existing,
    name: nextName,
    status: nextStatus,
    default_selected: nextDefaultSelected,
    ...(nextPayloadMode ? { payload_mode: nextPayloadMode } : {}),
    ...(nextCustomTemplate ? { custom_template: nextCustomTemplate } : {}),
    target_preview: nextPreview,
    has_secret: rotatedSecret ? true : existing.has_secret,
    consecutive_failures:
      typeof updates.consecutive_failures === 'number'
        ? updates.consecutive_failures
        : existing.consecutive_failures,
    last_error: typeof updates.last_error === 'string' ? updates.last_error : existing.last_error,
    updated_at: String(updates.updated_at),
  };

  return {
    status: 200,
    body: {
      ok: true,
      webhook: toSummary(merged),
      ...(rotatedSecret ? { signingSecret: rotatedSecret } : {}),
    },
  };
}

export async function deleteWebhook(ctx: WebhookActionContext): Promise<WebhookResult> {
  const ws = await authorizeWorkspaceAdmin(ctx, { requireActiveWorkspace: true });
  if (isErrorResult(ws)) return ws;

  const hookId = asString(ctx.body.hookId);
  if (!hookId || !isSafeDocId(hookId)) return webhookError(400, 'WEBHOOK_NOT_FOUND');

  const path = `workspaces/${ws.id}/${WEBHOOK_CONFIGS_SUBCOLLECTION}/${hookId}`;
  const rawExisting = await ctx.firestore.getDocument(path);
  if (!rawExisting) return webhookError(404, 'WEBHOOK_NOT_FOUND');
  const existing = parseStoredWebhookDoc(hookId, rawExisting);

  await ctx.firestore.deleteDocuments([path]);

  const actor = await resolveActorName(ctx, ws.id);
  await appendWorkspaceAuditLog(ctx, ws.id, actor, {
    action: 'WEBHOOK_DELETE',
    entityId: hookId,
    oldSummary: existing ? `${existing.name} (${existing.channel})` : hookId,
    newSummary: `Xóa kênh webhook "${existing?.name || hookId}"`,
  });

  return { status: 200, body: { ok: true, deletedId: hookId } };
}

export async function testWebhook(ctx: WebhookActionContext): Promise<WebhookResult> {
  const encryptionKey = (ctx.env.WEBHOOK_ENCRYPTION_KEY || '').trim();
  if (!parseWebhookEncryptionKey(encryptionKey)) {
    return webhookError(503, 'WEBHOOK_NOT_CONFIGURED');
  }
  const ws = await authorizeWorkspaceAdmin(ctx, { requireActiveWorkspace: true, checkShareLock: true });
  if (isErrorResult(ws)) return ws;

  const hookId = asString(ctx.body.hookId);
  if (!hookId || !isSafeDocId(hookId)) return webhookError(400, 'WEBHOOK_NOT_FOUND');

  const path = `workspaces/${ws.id}/${WEBHOOK_CONFIGS_SUBCOLLECTION}/${hookId}`;
  const rawExisting = await ctx.firestore.getDocument(path);
  if (!rawExisting) return webhookError(404, 'WEBHOOK_NOT_FOUND');
  const hook = parseStoredWebhookDoc(hookId, rawExisting);
  if (!hook) return webhookError(404, 'WEBHOOK_NOT_FOUND');

  if (hook.last_tested_at) {
    const elapsed = ctx.nowMs - Date.parse(hook.last_tested_at);
    if (Number.isFinite(elapsed) && elapsed >= 0 && elapsed < WEBHOOK_TEST_COOLDOWN_MS) {
      return webhookError(429, 'COOLDOWN', {
        retryAfterSec: Math.ceil((WEBHOOK_TEST_COOLDOWN_MS - elapsed) / 1000),
      });
    }
  }

  const actor = await resolveActorName(ctx, ws.id);
  const lang = ctx.body.lang === 'en' ? 'en' : 'vi';
  const testMessage =
    lang === 'en'
      ? `Test notification from FundHub for workspace "${ws.name}". Your webhook connection is working properly.`
      : `Đây là tin nhắn thử nghiệm từ FundHub cho quỹ "${ws.name}". Kết nối webhook đang hoạt động bình thường.`;

  const result = await deliverToHook({
    ctx,
    workspace: ws,
    hook,
    scenario: 'test',
    actor,
    message: testMessage,
    encryptionKey,
    isTest: true,
  });

  return { status: 200, body: { ok: result.outcome === 'DELIVERED', result } };
}

export async function sendWebhookMessage(ctx: WebhookActionContext): Promise<WebhookResult> {
  const encryptionKey = (ctx.env.WEBHOOK_ENCRYPTION_KEY || '').trim();
  if (!parseWebhookEncryptionKey(encryptionKey)) {
    return webhookError(503, 'WEBHOOK_NOT_CONFIGURED');
  }
  const ws = await authorizeWorkspaceAdmin(ctx, { requireActiveWorkspace: true, checkShareLock: true });
  if (isErrorResult(ws)) return ws;

  const scenario = ctx.body.scenario;
  if (scenario !== 'summary' && scenario !== 'reminder') {
    return webhookError(400, 'INVALID_MESSAGE');
  }

  const message = asString(ctx.body.message);
  if (!message || message.length > MAX_WEBHOOK_MESSAGE_LEN) {
    return webhookError(400, 'INVALID_MESSAGE');
  }
  if (containsSecretClaimLink(message)) {
    return webhookError(400, 'SECRET_LINK_FORBIDDEN');
  }

  const allHooks = await listWorkspaceHooks(ctx.firestore, ws.id);
  const activeHooks = allHooks.filter((h) => h.status === 'ACTIVE');

  const requestedIds = Array.isArray(ctx.body.hookIds)
    ? ctx.body.hookIds.filter((x): x is string => typeof x === 'string' && isSafeDocId(x))
    : null;
  const targets = requestedIds
    ? activeHooks.filter((h) => requestedIds.includes(h.id))
    : activeHooks.filter((h) => h.default_selected);

  if (targets.length === 0) {
    return webhookError(400, 'NO_ACTIVE_WEBHOOKS');
  }

  // Giới hạn tần suất: tối đa 10 lần / 10 phút và 30 lần / ngày mỗi quỹ
  const dayKey = vnDayKey(ctx.nowMs);
  const quotaPath = `workspaces/${ws.id}/${WEBHOOK_QUOTA_SUBCOLLECTION}/${dayKey}`;
  const quotaDoc = await ctx.firestore.getDocument(quotaPath);
  const dailyCount = Math.max(0, Math.floor(asNumber(quotaDoc?.count, 0)));
  if (dailyCount >= WEBHOOK_DAILY_LIMIT) {
    return webhookError(429, 'RATE_LIMITED', { limitType: 'daily' });
  }

  const prevWindowStart = Math.max(0, Math.floor(asNumber(quotaDoc?.window_start, 0)));
  const prevWindowCount = Math.max(0, Math.floor(asNumber(quotaDoc?.window_count, 0)));
  const inSameWindow = prevWindowStart > 0 && ctx.nowMs - prevWindowStart < WEBHOOK_WINDOW_MS;
  if (inSameWindow && prevWindowCount >= WEBHOOK_WINDOW_LIMIT) {
    const retryAfterSec = Math.max(1, Math.ceil((WEBHOOK_WINDOW_MS - (ctx.nowMs - prevWindowStart)) / 1000));
    return webhookError(429, 'RATE_LIMITED', { limitType: 'window', retryAfterSec });
  }

  await ctx.firestore.setDocument(quotaPath, {
    day: dayKey,
    count: dailyCount + 1,
    window_start: inSameWindow ? prevWindowStart : ctx.nowMs,
    window_count: inSameWindow ? prevWindowCount + 1 : 1,
    updated_at: new Date(ctx.nowMs).toISOString(),
  });

  const actor = await resolveActorName(ctx, ws.id);
  const summary = sanitizeSummaryPayload(ctx.body.summary);

  const results = await Promise.all(
    targets.map((hook) =>
      deliverToHook({
        ctx,
        workspace: ws,
        hook,
        scenario,
        actor,
        message,
        summary,
        encryptionKey,
      }),
    ),
  );

  const delivered = results.filter((r) => r.outcome === 'DELIVERED').length;
  const failed = results.length - delivered;

  await appendWorkspaceAuditLog(ctx, ws.id, actor, {
    action: 'WEBHOOK_SEND',
    entityId: summary?.cycle_id || ws.id,
    newSummary: `Gửi thông báo (${scenario === 'reminder' ? 'Nhắc đóng quỹ' : 'Tổng kết quỹ'}) tới ${delivered}/${results.length} kênh: ${results.map((r) => r.hook_name).join(', ')}`,
  });

  return {
    status: 200,
    body: {
      ok: delivered > 0,
      delivered,
      failed,
      results,
    },
  };
}
