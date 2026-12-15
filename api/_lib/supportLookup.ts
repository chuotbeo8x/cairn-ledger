// Tra cứu hỗ trợ một người dùng (tính năng E): tài khoản, các quỹ đang tham gia, lỗi, góp ý, lượt hỏi AI hôm nay.
// Không đọc số tiền, giao dịch hay sổ quỹ. Kết quả không được lưu lại; nhật ký chỉ ghi ai đã tra ai, lúc nào, vì sao.
import { aiDayIndex } from '../../src/core/aiUsageLimit.ts';
import { normalizeSupportCode, SUPPORT_CODE_TTL_MS, SUPPORT_CODES_COLLECTION } from '../../src/core/supportCode.ts';
import { adminError, appendAdminLog, isSafeDocId, type AdminActionContext, type AdminResult } from './adminGate.ts';
import type { PlainValue } from './firestoreRest.ts';
import { lookupAuthUser, type AuthUserProfile } from './identityToolkit.ts';
import { readModerationState } from './moderation.ts';

const GUARDS_COLLECTION = 'support_lookup_guards';
const MAX_FAILURES = 5;
const FAILURE_WINDOW_MS = 10 * 60_000;
const LOCK_MS = 10 * 60_000;
const MAX_WORKSPACES = 30;
const RECENT_ITEMS = 20;
const REASON_MIN = 3;
const REASON_MAX = 300;

type LookupMethod = 'code' | 'feedback' | 'no_code';

interface LookupTarget {
  by: { uid: string } | { email: string };
  method: LookupMethod;
  reason: string;
}

function asString(value: PlainValue | undefined): string {
  return typeof value === 'string' ? value : '';
}

function parseMs(value: PlainValue | undefined): number | null {
  const ms = typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isFinite(ms) ? ms : null;
}

// ---- Khoá tạm khi nhập sai mã nhiều lần (lưu trên máy chủ, app không đọc hay ghi được) ----

async function readGuard(ctx: AdminActionContext): Promise<{ failures: number[]; lockedUntilMs: number }> {
  const raw = await ctx.firestore.getDocument(`${GUARDS_COLLECTION}/${ctx.caller.uid}`);
  const failures = Array.isArray(raw?.failures)
    ? raw.failures.map((f) => parseMs(f)).filter((ms): ms is number => ms !== null)
    : [];
  return { failures, lockedUntilMs: parseMs(raw?.locked_until) ?? 0 };
}

async function writeGuard(ctx: AdminActionContext, failures: number[], lockedUntilMs: number): Promise<void> {
  await ctx.firestore.setDocument(`${GUARDS_COLLECTION}/${ctx.caller.uid}`, {
    failures: failures.map((ms) => new Date(ms).toISOString()),
    locked_until: lockedUntilMs > 0 ? new Date(lockedUntilMs).toISOString() : '',
  });
}

async function recordCodeFailure(ctx: AdminActionContext): Promise<AdminResult> {
  const guard = await readGuard(ctx);
  const recent = [...guard.failures.filter((ms) => ms > ctx.nowMs - FAILURE_WINDOW_MS), ctx.nowMs];
  if (recent.length >= MAX_FAILURES) {
    await writeGuard(ctx, [], ctx.nowMs + LOCK_MS);
    return adminError(429, 'LOCKED', { retryAfterSec: Math.ceil(LOCK_MS / 1000) });
  }
  await writeGuard(ctx, recent, 0);
  // Cùng một câu cho mã sai và mã hết hạn: không cho biết mã có tồn tại hay không.
  return adminError(404, 'INVALID_CODE');
}

async function findUidByCode(ctx: AdminActionContext, code: string): Promise<string | null> {
  const matches = await ctx.firestore.queryDocuments(
    { collectionId: SUPPORT_CODES_COLLECTION, filters: [{ field: 'code', op: 'EQUAL', value: code }] },
    2,
  );
  // Hai người trùng mã (rất hiếm): không đoán, coi như mã không đúng.
  if (matches.length !== 1) return null;
  const { id, data } = matches[0];
  const createdMs = parseMs(data.created_at);
  const expiresMs = parseMs(data.expires_at);
  if (createdMs === null || expiresMs === null) return null;
  const validUntil = Math.min(expiresMs, createdMs + SUPPORT_CODE_TTL_MS);
  return validUntil > ctx.nowMs && data.uid === id ? id : null;
}

async function resolveLookupTarget(ctx: AdminActionContext): Promise<LookupTarget | AdminResult> {
  const body = ctx.body;
  if (typeof body.code === 'string') {
    const guard = await readGuard(ctx);
    if (guard.lockedUntilMs > ctx.nowMs) {
      return adminError(429, 'LOCKED', { retryAfterSec: Math.ceil((guard.lockedUntilMs - ctx.nowMs) / 1000) });
    }
    const code = normalizeSupportCode(body.code);
    const uid = code ? await findUidByCode(ctx, code) : null;
    if (!uid) return recordCodeFailure(ctx);
    if (guard.failures.length > 0) await writeGuard(ctx, [], 0);
    return { by: { uid }, method: 'code', reason: '' };
  }

  if (typeof body.feedbackId === 'string' && body.feedbackId.trim()) {
    const feedbackId = body.feedbackId.trim();
    if (!isSafeDocId(feedbackId)) return adminError(404, 'USER_NOT_FOUND');
    const feedback = await ctx.firestore.getDocument(`system_feedback/${feedbackId}`);
    const uid = asString(feedback?.uid);
    if (!uid || !isSafeDocId(uid)) return adminError(404, 'USER_NOT_FOUND');
    return { by: { uid }, method: 'feedback', reason: '' };
  }

  if (ctx.adminRole === 'SUPPORT') {
    return adminError(403, 'FORBIDDEN');
  }
  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  if (reason.length < REASON_MIN || reason.length > REASON_MAX) return adminError(400, 'REASON_REQUIRED');
  if (typeof body.email === 'string' && body.email.trim()) {
    return { by: { email: body.email.trim().toLowerCase() }, method: 'no_code', reason };
  }
  if (typeof body.uid === 'string' && body.uid.trim()) {
    const cleanUid = body.uid.trim();
    if (!isSafeDocId(cleanUid)) return adminError(400, 'MISSING_TARGET');
    return { by: { uid: cleanUid }, method: 'no_code', reason };
  }
  return adminError(400, 'MISSING_TARGET');
}

// ---- Thông tin hiển thị ----

export interface SupportWorkspace {
  id: string;
  name: string;
  role: string;
  memberCount: number;
  createdAt: string;
  archived: boolean;
  hasPublicLink: boolean;
  hasActiveInvite: boolean;
  /** Chia sẻ của quỹ đang bị quản trị viên khóa. */
  sharingLocked: boolean;
}

function roleOf(uid: string, data: Record<string, PlainValue>): string {
  if (data.owner_uid === uid) return 'OWNER';
  const roles = data.member_roles;
  if (roles && typeof roles === 'object' && !Array.isArray(roles)) {
    const role = (roles as Record<string, PlainValue>)[uid];
    if (typeof role === 'string') return role;
  }
  return 'VIEWER';
}

async function loadWorkspaces(
  ctx: AdminActionContext,
  uid: string,
): Promise<Omit<SupportWorkspace, 'sharingLocked'>[]> {
  const docs = await ctx.firestore.queryDocuments(
    { collectionId: 'workspaces', filters: [{ field: 'member_uids', op: 'ARRAY_CONTAINS', value: uid }] },
    MAX_WORKSPACES,
    ['name', 'owner_uid', 'member_roles', 'created_at', 'archived'],
  );
  return Promise.all(
    docs.map(async ({ id, data }) => {
      const byWorkspace = { field: 'workspace_id', op: 'EQUAL' as const, value: id };
      const [members, links, invites] = await Promise.all([
        ctx.firestore.aggregate({
          collectionId: 'members',
          parentPath: `workspaces/${id}`,
          filters: [{ field: 'status', op: 'EQUAL', value: 'ACTIVE' }],
        }),
        ctx.firestore.aggregate({ collectionId: 'public_cycles', filters: [byWorkspace] }),
        ctx.firestore.aggregate({
          collectionId: 'workspace_invites',
          filters: [byWorkspace, { field: 'is_active', op: 'EQUAL', value: true }],
        }),
      ]);
      return {
        id,
        name: asString(data.name),
        role: roleOf(uid, data),
        memberCount: members.count,
        createdAt: asString(data.created_at),
        archived: data.archived === true,
        hasPublicLink: links.count > 0,
        hasActiveInvite: invites.count > 0,
      };
    }),
  );
}

async function loadRecent(
  ctx: AdminActionContext,
  collectionId: string,
  uid: string,
  fields: string[],
): Promise<Array<Record<string, PlainValue>>> {
  const docs = await ctx.firestore.queryDocuments(
    {
      collectionId,
      filters: [{ field: 'uid', op: 'EQUAL', value: uid }],
      orderBy: { field: 'created_at', direction: 'DESCENDING' },
    },
    RECENT_ITEMS,
    fields,
  );
  // Chỉ lấy đúng các trường cần, kể cả khi máy chủ trả thừa (ví dụ thông tin liên hệ trong góp ý).
  return docs.map((d) => {
    const row: Record<string, PlainValue> = { id: d.id };
    for (const field of fields) if (field in d.data) row[field] = d.data[field];
    return row;
  });
}

async function loadAiToday(ctx: AdminActionContext, uid: string): Promise<number> {
  const counter = await ctx.firestore.getDocument(`ai_usage/${uid}`);
  if (!counter || counter.day_index !== aiDayIndex(ctx.nowMs)) return 0;
  return typeof counter.day_count === 'number' ? counter.day_count : 0;
}

function logSummary(method: LookupMethod, reason: string): string {
  if (method === 'code') return 'Tra cứu hỗ trợ bằng mã hỗ trợ';
  if (method === 'feedback') return 'Tra cứu hỗ trợ từ một góp ý (Xem người gửi)';
  return `Tra cứu hỗ trợ khi chưa có mã. Lý do: ${reason}`;
}

export async function supportLookup(ctx: AdminActionContext): Promise<AdminResult> {
  const target = await resolveLookupTarget(ctx);
  if ('status' in target) return target;

  const account: AuthUserProfile | null = await lookupAuthUser(ctx.target, ctx.accessToken, ctx.fetchImpl, target.by);
  if (!account) return adminError(404, 'USER_NOT_FOUND');

  const [workspaces, errors, feedback, aiToday] = await Promise.all([
    loadWorkspaces(ctx, account.uid),
    loadRecent(ctx, 'system_error_logs', account.uid, ['source', 'code', 'message', 'route', 'created_at']),
    loadRecent(ctx, 'system_feedback', account.uid, ['category', 'message', 'status', 'created_at']),
    loadAiToday(ctx, account.uid),
  ]);
  const moderation = await readModerationState(
    ctx,
    account.uid,
    workspaces.map((w) => w.id),
  );

  await appendAdminLog(ctx, {
    action: 'SUPPORT_LOOKUP',
    targetType: 'user',
    targetId: account.uid,
    summary: logSummary(target.method, target.reason),
  });

  return {
    status: 200,
    body: {
      ok: true,
      method: target.method,
      account: {
        uid: account.uid,
        email: account.email,
        displayName: account.displayName,
        createdAt: account.createdAtMs === null ? null : new Date(account.createdAtMs).toISOString(),
        lastActiveAt: account.lastActiveMs === null ? null : new Date(account.lastActiveMs).toISOString(),
        disabled: account.disabled,
        isAdmin: account.adminClaim || moderation.isAdmin,
        aiBlocked: moderation.aiBlocked,
      },
      workspaces: workspaces.map((w) => ({ ...w, sharingLocked: moderation.sharingLockedIds.includes(w.id) })),
      errors,
      feedback,
      aiToday,
    },
  };
}
