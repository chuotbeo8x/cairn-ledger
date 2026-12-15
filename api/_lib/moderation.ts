// Khóa tài khoản, tắt trợ lý AI cho một người, khóa chia sẻ của quỹ (tính năng G).
// Mọi thao tác: chỉ quản trị viên, bắt buộc lý do, ghi vào Nhật ký quản trị.
import {
  isModerationReason,
  MODERATION_LOCKS_COLLECTION,
  MODERATION_NOTE_MAX,
  SHARE_LOCKS_COLLECTION,
  UNLOCK_NOTE_MIN,
  type ModerationReason,
  type ModerationTargetType,
} from '../../src/core/moderation.ts';
import { translations } from '../../src/i18n/translations.ts';
import {
  adminError,
  appendAdminLog,
  isSafeDocId,
  type AdminAction,
  type AdminActionContext,
  type AdminResult,
} from './adminGate.ts';
import { toFirestoreFields, type FirestoreFilter, type QueriedDocument } from './firestoreRest.ts';
import { lookupAuthUser, lookupAuthUsers, setAuthUserDisabled } from './identityToolkit.ts';

export const SYSTEM_CONFIG_PATH = 'system_config/global';
export const AI_ACCESS_CONFIG_PATH = 'system_config/ai_access';
const MAX_SHARE_ITEMS = 200;
const MAX_LIST_ITEMS = 200;
export const MAX_AI_BLOCKED = 500;
export const MAX_LOCKED_ACCOUNTS = 1000;

type ActorContext = Pick<AdminActionContext, 'firestore' | 'caller' | 'nowMs'>;

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function isResult(value: unknown): value is AdminResult {
  return typeof value === 'object' && value !== null && 'status' in value && 'body' in value;
}

/** Lý do chọn từ danh sách, ghi chú tùy chọn. */
function readLockReason(body: Record<string, unknown>): { reason: ModerationReason; note: string } | AdminResult {
  if (!isModerationReason(body.reason)) return adminError(400, 'REASON_REQUIRED');
  const note = text(body.note);
  if (note.length > MODERATION_NOTE_MAX) return adminError(400, 'NOTE_TOO_LONG');
  return { reason: body.reason, note };
}

/** Khi mở lại: ghi lý do bằng lời, bắt buộc. */
function readUnlockNote(body: Record<string, unknown>): string | AdminResult {
  const note = text(body.note);
  if (note.length < UNLOCK_NOTE_MIN) return adminError(400, 'REASON_REQUIRED');
  if (note.length > MODERATION_NOTE_MAX) return adminError(400, 'NOTE_TOO_LONG');
  return note;
}

function lockSummary(reason: ModerationReason, note: string): string {
  const label = translations.vi.ghost.moderation.reasons[reason];
  return `Lý do: ${label}${note ? `. Ghi chú: ${note}` : ''}`;
}

/** Không cho khóa chính mình hay quản trị viên khác. */
async function checkLockableUser(ctx: AdminActionContext, uid: string): Promise<AdminResult | null> {
  if (!uid || !isSafeDocId(uid)) return adminError(400, 'MISSING_TARGET');
  if (uid === ctx.caller.uid) return adminError(400, 'CANNOT_TARGET_SELF');
  const account = await lookupAuthUser(ctx.target, ctx.accessToken, ctx.fetchImpl, { uid });
  if (!account) return adminError(404, 'USER_NOT_FOUND');
  const adminRecord = await ctx.firestore.getDocument(`system_admins/${uid}`);
  if (account.adminClaim || adminRecord?.active === true) return adminError(400, 'CANNOT_TARGET_ADMIN');
  return null;
}

// ---- Bản ghi khóa ----

async function activeLocks(
  ctx: Pick<AdminActionContext, 'firestore'>,
  target?: { type: ModerationTargetType; id: string },
): Promise<QueriedDocument[]> {
  const filters: FirestoreFilter[] = [{ field: 'active', op: 'EQUAL', value: true }];
  if (target) {
    filters.push({ field: 'target_type', op: 'EQUAL', value: target.type });
    filters.push({ field: 'target_id', op: 'EQUAL', value: target.id });
  }
  return ctx.firestore.queryDocuments({ collectionId: MODERATION_LOCKS_COLLECTION, filters }, MAX_LIST_ITEMS);
}

async function recordLock(
  ctx: ActorContext,
  target: { type: ModerationTargetType; id: string },
  reason: ModerationReason,
  note: string,
): Promise<void> {
  if ((await activeLocks(ctx, target)).length > 0) return;
  const id = `lock_${ctx.nowMs.toString(36)}_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`;
  await ctx.firestore.setDocument(`${MODERATION_LOCKS_COLLECTION}/${id}`, {
    target_type: target.type,
    target_id: target.id,
    reason,
    note,
    locked_by_uid: ctx.caller.uid,
    locked_by_email: ctx.caller.email ?? '',
    locked_at: new Date(ctx.nowMs).toISOString(),
    active: true,
    unlocked_at: '',
    unlocked_by_uid: '',
    unlock_note: '',
  });
}

async function closeLocks(
  ctx: ActorContext,
  target: { type: ModerationTargetType; id: string },
  note: string,
): Promise<void> {
  const nowIso = new Date(ctx.nowMs).toISOString();
  for (const lock of await activeLocks(ctx, target)) {
    await ctx.firestore.updateFields(`${MODERATION_LOCKS_COLLECTION}/${lock.id}`, {
      active: false,
      unlocked_at: nowIso,
      unlocked_by_uid: ctx.caller.uid,
      unlock_note: note,
    });
  }
}

async function syncLockedAccountUid(
  ctx: Pick<AdminActionContext, 'firestore' | 'caller' | 'nowMs'>,
  uid: string,
  locked: boolean,
): Promise<void> {
  const aiAccess = await ctx.firestore.getDocument(AI_ACCESS_CONFIG_PATH);
  const current = filterUidStrings(aiAccess?.locked_account_uids);
  const next = (
    locked
      ? current.includes(uid)
        ? current
        : [...current, uid]
      : current.filter((id) => id !== uid)
  ).slice(-MAX_LOCKED_ACCOUNTS);
  const now = new Date(ctx.nowMs).toISOString();
  if (aiAccess !== null) {
    await ctx.firestore.updateFields(AI_ACCESS_CONFIG_PATH, {
      locked_account_uids: next,
      updated_at: now,
      updated_by_uid: ctx.caller.uid,
    });
    return;
  }
  await ctx.firestore.setDocument(AI_ACCESS_CONFIG_PATH, {
    locked_account_uids: next,
    updated_at: now,
    updated_by_uid: ctx.caller.uid,
  });
}

// ---- Khóa tài khoản ----

export const lockAccount: AdminAction = async (ctx) => {
  const uid = text(ctx.body.uid);
  const parsed = readLockReason(ctx.body);
  if (isResult(parsed)) return parsed;
  const blocked = await checkLockableUser(ctx, uid);
  if (blocked) return blocked;

  await setAuthUserDisabled(ctx.target, ctx.accessToken, ctx.fetchImpl, uid, true, ctx.nowMs);
  await syncLockedAccountUid(ctx, uid, true);
  await recordLock(ctx, { type: 'user', id: uid }, parsed.reason, parsed.note);
  await appendAdminLog(ctx, {
    action: 'LOCK_ACCOUNT',
    targetType: 'user',
    targetId: uid,
    summary: lockSummary(parsed.reason, parsed.note),
  });
  return { status: 200, body: { ok: true } };
};

export const unlockAccount: AdminAction = async (ctx) => {
  const uid = text(ctx.body.uid);
  if (!uid || !isSafeDocId(uid)) return adminError(400, 'MISSING_TARGET');
  const note = readUnlockNote(ctx.body);
  if (isResult(note)) return note;

  await setAuthUserDisabled(ctx.target, ctx.accessToken, ctx.fetchImpl, uid, false, ctx.nowMs);
  await syncLockedAccountUid(ctx, uid, false);
  await closeLocks(ctx, { type: 'user', id: uid }, note);
  await appendAdminLog(ctx, {
    action: 'UNLOCK_ACCOUNT',
    targetType: 'user',
    targetId: uid,
    summary: `Lý do mở khóa: ${note}`,
  });
  return { status: 200, body: { ok: true } };
};

// ---- Tắt trợ lý AI cho một người ----

function filterUidStrings(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.filter((v): v is string => typeof v === 'string') : [];
}

async function readAiBlockedUids(
  ctx: Pick<AdminActionContext, 'firestore'>,
): Promise<{ existsInAiAccess: boolean; uids: string[]; legacyVips: string[] }> {
  const aiAccess = await ctx.firestore.getDocument(AI_ACCESS_CONFIG_PATH);
  if (aiAccess !== null && Array.isArray(aiAccess.ai_blocked_uids)) {
    return {
      existsInAiAccess: true,
      uids: filterUidStrings(aiAccess.ai_blocked_uids),
      legacyVips: [],
    };
  }
  const legacyConfig = await ctx.firestore.getDocument(SYSTEM_CONFIG_PATH);
  return {
    existsInAiAccess: aiAccess !== null,
    uids: filterUidStrings(legacyConfig?.ai_blocked_uids),
    legacyVips: filterUidStrings(legacyConfig?.ai_vip_uids),
  };
}

async function writeAiBlockedUids(
  ctx: AdminActionContext,
  existsInAiAccess: boolean,
  uids: string[],
  legacyVips: string[],
): Promise<void> {
  const now = new Date(ctx.nowMs).toISOString();
  // Lưu danh sách chặn AI trong tài liệu riêng chỉ admin mới đọc được, giữ nguyên ai_vip_uids.
  if (existsInAiAccess) {
    await ctx.firestore.updateFields(AI_ACCESS_CONFIG_PATH, {
      ai_blocked_uids: uids,
      updated_at: now,
      updated_by_uid: ctx.caller.uid,
    });
    return;
  }
  await ctx.firestore.setDocument(AI_ACCESS_CONFIG_PATH, {
    ...(legacyVips.length > 0 ? { ai_vip_uids: legacyVips } : {}),
    ai_blocked_uids: uids,
    updated_at: now,
    updated_by_uid: ctx.caller.uid,
  });
}

export const blockAi: AdminAction = async (ctx) => {
  const uid = text(ctx.body.uid);
  const parsed = readLockReason(ctx.body);
  if (isResult(parsed)) return parsed;
  const blocked = await checkLockableUser(ctx, uid);
  if (blocked) return blocked;

  const current = await readAiBlockedUids(ctx);
  if (!current.uids.includes(uid)) {
    if (current.uids.length >= MAX_AI_BLOCKED) return adminError(400, 'LIST_FULL');
    await writeAiBlockedUids(ctx, current.existsInAiAccess, [...current.uids, uid], current.legacyVips);
  }
  await appendAdminLog(ctx, {
    action: 'BLOCK_AI',
    targetType: 'user',
    targetId: uid,
    summary: lockSummary(parsed.reason, parsed.note),
  });
  return { status: 200, body: { ok: true } };
};

export const unblockAi: AdminAction = async (ctx) => {
  const uid = text(ctx.body.uid);
  if (!uid || !isSafeDocId(uid)) return adminError(400, 'MISSING_TARGET');
  const note = readUnlockNote(ctx.body);
  if (isResult(note)) return note;

  const current = await readAiBlockedUids(ctx);
  if (current.uids.includes(uid)) {
    await writeAiBlockedUids(
      ctx,
      current.existsInAiAccess,
      current.uids.filter((u) => u !== uid),
      current.legacyVips,
    );
  }
  await appendAdminLog(ctx, {
    action: 'UNBLOCK_AI',
    targetType: 'user',
    targetId: uid,
    summary: `Lý do bật lại: ${note}`,
  });
  return { status: 200, body: { ok: true } };
};

// ---- Khóa chia sẻ của quỹ ----

export const lockSharing: AdminAction = async (ctx) => {
  const workspaceId = text(ctx.body.workspaceId);
  if (!workspaceId || !isSafeDocId(workspaceId)) return adminError(400, 'MISSING_TARGET');
  const parsed = readLockReason(ctx.body);
  if (isResult(parsed)) return parsed;
  const workspace = await ctx.firestore.getDocument(`workspaces/${workspaceId}`);
  if (!workspace) return adminError(404, 'WORKSPACE_NOT_FOUND');

  // Ghi dấu khóa trước, để chủ quỹ không bật lại kịp trong lúc đang tắt.
  await ctx.firestore.setDocument(`${SHARE_LOCKS_COLLECTION}/${workspaceId}`, {
    workspace_id: workspaceId,
    locked_at: new Date(ctx.nowMs).toISOString(),
  });
  await recordLock(ctx, { type: 'workspace', id: workspaceId }, parsed.reason, parsed.note);

  const byWorkspace: FirestoreFilter = { field: 'workspace_id', op: 'EQUAL', value: workspaceId };
  const links = await ctx.firestore.listDocumentIds(
    { collectionId: 'public_cycles', filters: [byWorkspace] },
    MAX_SHARE_ITEMS,
  );
  await ctx.firestore.deleteDocuments(links.map((id) => `public_cycles/${id}`));

  const invites = await ctx.firestore.listDocumentIds(
    {
      collectionId: 'workspace_invites',
      filters: [byWorkspace, { field: 'is_active', op: 'EQUAL', value: true }],
    },
    MAX_SHARE_ITEMS,
  );
  if (invites.length > 0) {
    const disabledFields = toFirestoreFields({ is_active: false });
    await ctx.firestore.commit(
      invites.map((inviteId) => ({
        update: {
          name: ctx.firestore.documentName(`workspace_invites/${inviteId}`),
          fields: disabledFields,
        },
        updateMask: { fieldPaths: ['is_active'] },
        currentDocument: { exists: true },
      })),
    );
  }

  await appendAdminLog(ctx, {
    action: 'LOCK_SHARING',
    targetType: 'workspace',
    targetId: workspaceId,
    summary: `${lockSummary(parsed.reason, parsed.note)}. Đã gỡ ${links.length} link công khai, tắt ${invites.length} lời mời.`,
  });
  return { status: 200, body: { ok: true, removedLinks: links.length, disabledInvites: invites.length } };
};

export const unlockSharing: AdminAction = async (ctx) => {
  const workspaceId = text(ctx.body.workspaceId);
  if (!workspaceId || !isSafeDocId(workspaceId)) return adminError(400, 'MISSING_TARGET');
  const note = readUnlockNote(ctx.body);
  if (isResult(note)) return note;
  await ctx.firestore.deleteDocuments([`${SHARE_LOCKS_COLLECTION}/${workspaceId}`]);
  await closeLocks(ctx, { type: 'workspace', id: workspaceId }, note);
  await appendAdminLog(ctx, {
    action: 'UNLOCK_SHARING',
    targetType: 'workspace',
    targetId: workspaceId,
    summary: `Lý do mở khóa: ${note}`,
  });
  return { status: 200, body: { ok: true } };
};

// ---- Danh sách Đang khóa ----

export const listLocks: AdminAction = async (ctx) => {
  const [locks, ai] = await Promise.all([activeLocks(ctx), readAiBlockedUids(ctx)]);
  const userUids = new Set<string>(ai.uids);
  const workspaceIds = new Set<string>();
  for (const { data } of locks) {
    const targetId = typeof data.target_id === 'string' ? data.target_id : '';
    if (!targetId) continue;
    if (data.target_type === 'workspace') workspaceIds.add(targetId);
    else userUids.add(targetId);
  }
  const [usersMap, wsEntries] = await Promise.all([
    lookupAuthUsers(ctx.target, ctx.accessToken, ctx.fetchImpl, Array.from(userUids)),
    Promise.all(
      Array.from(workspaceIds).map(async (id) => {
        const ws = await ctx.firestore.getDocument(`workspaces/${id}`);
        return [id, typeof ws?.name === 'string' ? ws.name : ''] as const;
      }),
    ),
  ]);
  const wsLabels = new Map<string, string>(wsEntries);
  const labelFor = (type: unknown, id: string): string =>
    type === 'workspace' ? (wsLabels.get(id) ?? '') : (usersMap.get(id)?.email ?? '');

  const items = locks.map(({ data }) => {
    const targetId = typeof data.target_id === 'string' ? data.target_id : '';
    const targetType = data.target_type === 'workspace' ? 'workspace' : 'user';
    return {
      targetType,
      targetId,
      label: labelFor(targetType, targetId),
      reason: data.reason,
      note: data.note,
      lockedAt: data.locked_at,
      lockedByEmail: data.locked_by_email,
    };
  });
  const aiBlocked = ai.uids.map((uid) => ({ uid, label: usersMap.get(uid)?.email ?? '' }));
  items.sort((a, b) => String(b.lockedAt).localeCompare(String(a.lockedAt)));
  return { status: 200, body: { ok: true, items, aiBlocked } };
};

/** Trạng thái khóa của một người và các quỹ của họ, để màn hình Hỗ trợ người dùng hiện nút đúng. */
export async function readModerationState(
  ctx: Pick<AdminActionContext, 'firestore'>,
  uid: string,
  workspaceIds: string[],
): Promise<{ isAdmin: boolean; aiBlocked: boolean; sharingLockedIds: string[] }> {
  const [adminRecord, ai, shareLocks] = await Promise.all([
    ctx.firestore.getDocument(`system_admins/${uid}`),
    readAiBlockedUids(ctx),
    Promise.all(workspaceIds.map((id) => ctx.firestore.getDocument(`${SHARE_LOCKS_COLLECTION}/${id}`))),
  ]);
  return {
    isAdmin: adminRecord?.active === true,
    aiBlocked: ai.uids.includes(uid),
    sharingLockedIds: workspaceIds.filter((_, i) => shareLocks[i] !== null),
  };
}

/** Email liên hệ cho người bị khóa. Trang này không cần đăng nhập, vì người bị khóa không đăng nhập được. */
export async function readSupportEmail(ctx: Pick<AdminActionContext, 'firestore'>): Promise<unknown> {
  const config = await ctx.firestore.getDocument(SYSTEM_CONFIG_PATH);
  return config?.support_email;
}
