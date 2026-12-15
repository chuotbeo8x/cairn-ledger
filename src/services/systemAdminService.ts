import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db } from '../lib/firebase.ts';
import { getRecentClientErrors, type ClientErrorRecord } from '../core/errorTelemetry.ts';
import { DEFAULT_SUPPORT_EMAIL, normalizeSupportEmail } from '../core/moderation.ts';
import type {
  PublicCycleProjection,
  Workspace,
  WorkspaceInvite,
} from '../types/ledger.ts';
import {
  ERROR_LOG_SLOTS_PER_DAY,
  FEEDBACK_SLOTS_PER_DAY,
  makeDailySlotId,
  markDailySlotUsed,
  nextDailySlot,
  resetDailySlotCounters,
  utcDayIndex,
} from './dailySlotIds.ts';

export interface SystemAdminRecord {
  uid: string;
  active: boolean;
  email?: string;
  role?: string;
  note?: string;
}

export type SystemBannerTone = 'info' | 'warning' | 'emerald';

export interface SystemGlobalConfig {
  ai_enabled: boolean;
  ai_daily_limit: number;
  ai_rpm_limit: number;
  ai_primary_model: string;
  ai_vip_uids: string[];
  banner_enabled: boolean;
  banner_text_vi: string;
  banner_text_en: string;
  banner_tone: SystemBannerTone;
  /** Email liên hệ cho người bị khóa tài khoản hoặc bị tắt trợ lý AI. */
  support_email: string;
  updated_at: string;
  updated_by_uid: string;
}

export interface SystemErrorLogRecord {
  id: string;
  uid: string;
  source: ClientErrorRecord['source'];
  code: string;
  message: string;
  route: string;
  created_at: string;
}

export interface SystemAdminLogRecord {
  id: string;
  actor_uid: string;
  actor_email: string;
  action: string;
  target_type: string;
  target_id: string;
  summary: string;
  created_at: string;
}

export type SystemFeedbackCategory = 'BUG' | 'FEATURE' | 'QUESTION' | 'OTHER';
export type SystemFeedbackStatus = 'NEW' | 'REVIEWED' | 'RESOLVED';

export interface SystemFeedbackRecord {
  id: string;
  uid: string;
  category: SystemFeedbackCategory;
  message: string;
  contact: string;
  diagnostic_summary: string;
  status: SystemFeedbackStatus;
  admin_note: string;
  created_at: string;
  updated_at: string;
}

export const DEFAULT_SYSTEM_GLOBAL_CONFIG: SystemGlobalConfig = {
  ai_enabled: true,
  ai_daily_limit: 25,
  ai_rpm_limit: 6,
  ai_primary_model: '',
  ai_vip_uids: [],
  banner_enabled: false,
  banner_text_vi: '',
  banner_text_en: '',
  banner_tone: 'info',
  support_email: DEFAULT_SUPPORT_EMAIL,
  updated_at: '',
  updated_by_uid: '',
};

const adminCheckCache = new Map<string, SystemAdminRecord | null>();
let globalConfigCache: { value: SystemGlobalConfig; fetchedAt: number; hasAdminAccess: boolean } | null = null;
const pushedErrorFingerprints = new Set<string>();
let pushedErrorCount = 0;
let lastFeedbackSentAt = 0;
const MAX_CLIENT_ERROR_WRITES_PER_SESSION = 5;
const FEEDBACK_COOLDOWN_MS = 10_000;

function nowIso(): string {
  return new Date().toISOString();
}

function makeLogId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

export function clearAdminCheckCache(): void {
  adminCheckCache.clear();
  globalConfigCache = null;
}

export function resetSystemAdminCachesForTests(): void {
  adminCheckCache.clear();
  globalConfigCache = null;
  pushedErrorFingerprints.clear();
  pushedErrorCount = 0;
  lastFeedbackSentAt = 0;
  resetDailySlotCounters();
}

/** Checks `/system_admins/{uid}` directly; returns record only when `active === true`. */
export async function checkIsSystemAdmin(uid: string): Promise<SystemAdminRecord | null> {
  const cleanUid = (uid || '').trim();
  if (!cleanUid || cleanUid === 'local_device_user') return null;
  if (adminCheckCache.has(cleanUid)) {
    return adminCheckCache.get(cleanUid) ?? null;
  }
  try {
    const snap = await getDoc(doc(db, 'system_admins', cleanUid));
    if (!snap.exists()) {
      adminCheckCache.set(cleanUid, null);
      return null;
    }
    const data = snap.data() as Record<string, unknown>;
    if (data?.active !== true) {
      adminCheckCache.set(cleanUid, null);
      return null;
    }
    const record: SystemAdminRecord = {
      uid: cleanUid,
      active: true,
      email: typeof data.email === 'string' ? data.email : undefined,
      role: typeof data.role === 'string' ? data.role : 'SUPER_ADMIN',
      note: typeof data.note === 'string' ? data.note : undefined,
    };
    adminCheckCache.set(cleanUid, record);
    return record;
  } catch {
    return null;
  }
}

export async function appendSystemAdminLog(params: {
  actorUid: string;
  actorEmail: string;
  action: string;
  targetType: string;
  targetId: string;
  summary: string;
}): Promise<void> {
  const id = makeLogId('adm');
  const record: SystemAdminLogRecord = {
    id,
    actor_uid: params.actorUid.slice(0, 128),
    actor_email: (params.actorEmail || '').slice(0, 200),
    action: params.action.slice(0, 80),
    target_type: params.targetType.slice(0, 64),
    target_id: params.targetId.slice(0, 128),
    summary: params.summary.slice(0, 500),
    created_at: nowIso(),
  };
  await setDoc(doc(db, 'system_admin_logs', id), record);
}

export async function fetchSystemAdminLogs(maxItems = 100): Promise<SystemAdminLogRecord[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'system_admin_logs'), orderBy('created_at', 'desc'), limit(maxItems)),
    );
    return snap.docs.map((d) => d.data() as SystemAdminLogRecord);
  } catch {
    const snap = await getDocs(query(collection(db, 'system_admin_logs'), limit(maxItems)));
    return snap.docs
      .map((d) => d.data() as SystemAdminLogRecord)
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
  }
}

function normalizeGlobalConfig(raw: Record<string, unknown> | undefined): SystemGlobalConfig {
  if (!raw) return { ...DEFAULT_SYSTEM_GLOBAL_CONFIG };
  const tone =
    raw.banner_tone === 'warning' || raw.banner_tone === 'emerald' ? raw.banner_tone : 'info';
  const daily = Number(raw.ai_daily_limit);
  const rpm = Number(raw.ai_rpm_limit);
  return {
    ai_enabled: typeof raw.ai_enabled === 'boolean' ? raw.ai_enabled : true,
    ai_daily_limit: Number.isFinite(daily) && daily >= 1 ? Math.min(5000, Math.floor(daily)) : 25,
    ai_rpm_limit: Number.isFinite(rpm) && rpm >= 1 ? Math.min(300, Math.floor(rpm)) : 6,
    ai_primary_model:
      typeof raw.ai_primary_model === 'string' ? raw.ai_primary_model.trim().slice(0, 120) : '',
    ai_vip_uids: Array.isArray(raw.ai_vip_uids)
      ? raw.ai_vip_uids
          .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
          .map((x) => x.trim().slice(0, 128))
          .slice(0, 100)
      : [],
    banner_enabled: raw.banner_enabled === true,
    banner_text_vi:
      typeof raw.banner_text_vi === 'string' ? raw.banner_text_vi.slice(0, 400) : '',
    banner_text_en:
      typeof raw.banner_text_en === 'string' ? raw.banner_text_en.slice(0, 400) : '',
    banner_tone: tone,
    support_email: normalizeSupportEmail(raw.support_email),
    updated_at: typeof raw.updated_at === 'string' ? raw.updated_at : '',
    updated_by_uid: typeof raw.updated_by_uid === 'string' ? raw.updated_by_uid : '',
  };
}

export async function fetchSystemGlobalConfig(
  forceRefresh = false,
  options?: { includeAdminAccess?: boolean },
): Promise<SystemGlobalConfig> {
  const includeAdminAccess = Boolean(options?.includeAdminAccess);
  if (
    !forceRefresh &&
    globalConfigCache &&
    Date.now() - globalConfigCache.fetchedAt < 60_000 &&
    (!includeAdminAccess || globalConfigCache.hasAdminAccess)
  ) {
    return globalConfigCache.value;
  }
  try {
    const snap = await getDoc(doc(db, 'system_config', 'global'));
    const normalized = snap.exists()
      ? normalizeGlobalConfig(snap.data() as Record<string, unknown>)
      : { ...DEFAULT_SYSTEM_GLOBAL_CONFIG };
    if (includeAdminAccess) {
      try {
        const aiSnap = await getDoc(doc(db, 'system_config', 'ai_access'));
        if (aiSnap.exists()) {
          const aiRaw = aiSnap.data() as Record<string, unknown>;
          if (Array.isArray(aiRaw.ai_vip_uids)) {
            normalized.ai_vip_uids = aiRaw.ai_vip_uids
              .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
              .map((x) => x.trim().slice(0, 128))
              .slice(0, 100);
          }
        }
      } catch {
        // Fallback to any legacy ai_vip_uids on global if ai_access does not exist yet
      }
    }
    globalConfigCache = {
      value: normalized,
      fetchedAt: Date.now(),
      hasAdminAccess: includeAdminAccess,
    };
    return normalized;
  } catch {
    return { ...DEFAULT_SYSTEM_GLOBAL_CONFIG };
  }
}

export async function saveSystemGlobalConfig(
  config: Omit<SystemGlobalConfig, 'updated_at' | 'updated_by_uid'>,
  actor: { uid: string; email: string },
): Promise<SystemGlobalConfig> {
  const payload: SystemGlobalConfig = {
    ai_enabled: Boolean(config.ai_enabled),
    ai_daily_limit: Math.max(1, Math.min(5000, Math.floor(Number(config.ai_daily_limit) || 25))),
    ai_rpm_limit: Math.max(1, Math.min(300, Math.floor(Number(config.ai_rpm_limit) || 6))),
    ai_primary_model: (config.ai_primary_model || '').trim().slice(0, 120),
    ai_vip_uids: Array.from(
      new Set(
        (config.ai_vip_uids || [])
          .map((x) => x.trim().slice(0, 128))
          .filter(Boolean),
      ),
    ).slice(0, 100),
    banner_enabled: Boolean(config.banner_enabled),
    banner_text_vi: (config.banner_text_vi || '').trim().slice(0, 400),
    banner_text_en: (config.banner_text_en || '').trim().slice(0, 400),
    banner_tone:
      config.banner_tone === 'warning' || config.banner_tone === 'emerald'
        ? config.banner_tone
        : 'info',
    support_email: normalizeSupportEmail(config.support_email),
    updated_at: nowIso(),
    updated_by_uid: actor.uid.slice(0, 128),
  };

  // Xóa ai_vip_uids / ai_blocked_uids khỏi /system_config/global và lưu quyền AI ở /system_config/ai_access (chỉ admin đọc được).
  // Email mặc định thì không lưu, để cấu hình cũ vẫn hợp luật khi luật mới chưa được đưa lên.
  const { support_email: supportEmail, ai_vip_uids: vipUids, ...rest } = payload;
  let legacyBlockedUids: string[] | undefined;
  try {
    const aiSnap = await getDoc(doc(db, 'system_config', 'ai_access'));
    const aiData = aiSnap.exists() ? (aiSnap.data() as Record<string, unknown>) : undefined;
    if (!aiData || !Array.isArray(aiData.ai_blocked_uids)) {
      const globalSnap = await getDoc(doc(db, 'system_config', 'global'));
      const globalData = globalSnap.exists()
        ? (globalSnap.data() as Record<string, unknown>)
        : undefined;
      if (Array.isArray(globalData?.ai_blocked_uids)) {
        legacyBlockedUids = globalData.ai_blocked_uids
          .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
          .map((x) => x.trim().slice(0, 128))
          .slice(0, 500);
      }
    }
  } catch {
    // Bỏ qua nếu không đọc được tài liệu cũ trước khi ghi
  }
  await setDoc(
    doc(db, 'system_config', 'ai_access'),
    {
      ai_vip_uids: vipUids,
      ...(legacyBlockedUids ? { ai_blocked_uids: legacyBlockedUids } : {}),
      updated_at: payload.updated_at,
      updated_by_uid: payload.updated_by_uid,
    },
    { merge: true },
  );
  await setDoc(
    doc(db, 'system_config', 'global'),
    {
      ...rest,
      ai_vip_uids: deleteField(),
      ai_blocked_uids: deleteField(),
      support_email: supportEmail === DEFAULT_SUPPORT_EMAIL ? deleteField() : supportEmail,
    },
    { merge: true },
  );
  globalConfigCache = { value: payload, fetchedAt: Date.now(), hasAdminAccess: true };

  await appendSystemAdminLog({
    actorUid: actor.uid,
    actorEmail: actor.email,
    action: 'UPDATE_SYSTEM_CONFIG',
    targetType: 'system_config',
    targetId: 'global',
    summary: `AI=${payload.ai_enabled ? 'ON' : 'OFF'} (${payload.ai_daily_limit}/ngày, ${payload.ai_rpm_limit}/phút, VIP=${payload.ai_vip_uids.length}), Banner=${payload.banner_enabled ? 'ON' : 'OFF'}`,
  });
  return payload;
}

/** Pushes redacted client errors to `/system_error_logs` (session-capped & deduplicated). */
export async function pushClientErrorToFirestore(
  uid: string,
  record: ClientErrorRecord,
): Promise<void> {
  const cleanUid = (uid || '').trim();
  if (!cleanUid || cleanUid === 'local_device_user') return;
  if (pushedErrorCount >= MAX_CLIENT_ERROR_WRITES_PER_SESSION) return;
  if (/system_admins|system_error_logs/i.test(record.message)) return;

  const fingerprint = `${record.source}:${record.code || ''}:${record.message.slice(0, 120)}`;
  if (pushedErrorFingerprints.has(fingerprint)) return;

  // Luật Firestore chỉ nhận mỗi người ERROR_LOG_SLOTS_PER_DAY bản ghi lỗi mỗi ngày (xem dailySlotIds.ts).
  const day = utcDayIndex();
  const slot = nextDailySlot('err', cleanUid, day, ERROR_LOG_SLOTS_PER_DAY);
  if (slot === null) return;

  pushedErrorFingerprints.add(fingerprint);
  pushedErrorCount += 1;
  markDailySlotUsed('err', cleanUid, day, slot);

  const id = makeDailySlotId('err', cleanUid, day, slot);
  const payload: SystemErrorLogRecord = {
    id,
    uid: cleanUid.slice(0, 128),
    source: record.source,
    code: (record.code || '').slice(0, 64),
    message: record.message.slice(0, 300),
    route: (record.route || '/').slice(0, 120),
    created_at: record.timestamp || nowIso(),
  };

  try {
    await setDoc(doc(db, 'system_error_logs', id), payload);
  } catch {
    // Never recursively re-report telemetry sink failures
  }
}

export async function fetchSystemErrorLogs(maxItems = 80): Promise<SystemErrorLogRecord[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'system_error_logs'), orderBy('created_at', 'desc'), limit(maxItems)),
    );
    return snap.docs.map((d) => d.data() as SystemErrorLogRecord);
  } catch {
    const snap = await getDocs(query(collection(db, 'system_error_logs'), limit(maxItems)));
    return snap.docs
      .map((d) => d.data() as SystemErrorLogRecord)
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
  }
}

export async function deleteSystemErrorLog(
  logId: string,
  actor?: { uid: string; email: string },
): Promise<void> {
  await deleteDoc(doc(db, 'system_error_logs', logId));
  if (actor) {
    await appendSystemAdminLog({
      actorUid: actor.uid,
      actorEmail: actor.email,
      action: 'DELETE_ERROR_LOG',
      targetType: 'system_error_logs',
      targetId: logId,
      summary: `Đã xóa bản ghi lỗi ${logId}`,
    });
  }
}

/**
 * Fetches system-level admin metadata ONLY (never reads private `/users` or live member workspaces).
 * Only workspaces flagged `migrated_pending_claim === true` are queried for migration handoff.
 */
export async function fetchAdminOverviewData(maxItems = 100): Promise<{
  admins: SystemAdminRecord[];
  pendingWorkspaces: Workspace[];
}> {
  const [adminsSnap, pendingSnap] = await Promise.all([
    getDocs(query(collection(db, 'system_admins'), limit(50))),
    getDocs(
      query(
        collection(db, 'workspaces'),
        where('migrated_pending_claim', '==', true),
        limit(maxItems),
      ),
    ),
  ]);

  const admins = adminsSnap.docs.map((d) => {
    const data = d.data() as Record<string, unknown>;
    return {
      uid: d.id,
      active: data.active === true,
      email: typeof data.email === 'string' ? data.email : undefined,
      role: typeof data.role === 'string' ? data.role : 'SUPER_ADMIN',
      note: typeof data.note === 'string' ? data.note : undefined,
    };
  });

  const pendingWorkspaces = pendingSnap.docs
    .map((d) => d.data() as Workspace)
    .sort((a, b) => (b.updated_at || b.created_at || '').localeCompare(a.updated_at || a.created_at || ''));

  return { admins, pendingWorkspaces };
}

export async function updateMigratedWorkspaceAdmin(params: {
  workspaceId: string;
  memberEmails: string[];
  migratedPendingClaim: boolean;
  archived: boolean;
  actor: { uid: string; email: string };
}): Promise<void> {
  const cleanEmails = Array.from(
    new Set(
      params.memberEmails
        .map((e) => e.trim().toLowerCase())
        .filter((e) => e.includes('@')),
    ),
  ).slice(0, 50);

  await updateDoc(doc(db, 'workspaces', params.workspaceId), {
    member_emails: cleanEmails,
    migrated_pending_claim: params.migratedPendingClaim,
    archived: params.archived,
    updated_at: nowIso(),
  });

  await appendSystemAdminLog({
    actorUid: params.actor.uid,
    actorEmail: params.actor.email,
    action: 'UPDATE_MIGRATED_WORKSPACE',
    targetType: 'workspaces',
    targetId: params.workspaceId,
    summary: `emails=${cleanEmails.length}, pendingClaim=${params.migratedPendingClaim}, archived=${params.archived}`,
  });
}

export async function fetchAdminPublicShares(maxItems = 80): Promise<{
  publicCycles: PublicCycleProjection[];
  invites: WorkspaceInvite[];
}> {
  const [cyclesSnap, invitesSnap] = await Promise.all([
    getDocs(query(collection(db, 'public_cycles'), limit(maxItems))),
    getDocs(query(collection(db, 'workspace_invites'), limit(maxItems))),
  ]);

  const publicCycles = cyclesSnap.docs
    .map((d) => d.data() as PublicCycleProjection)
    .sort((a, b) => (b.updated_at || '').localeCompare(a.updated_at || ''));

  const invites = invitesSnap.docs
    .map((d) => d.data() as WorkspaceInvite)
    .sort((a, b) => (b.updated_at || b.created_at || '').localeCompare(a.updated_at || a.created_at || ''));

  return { publicCycles, invites };
}

export async function revokeAdminPublicCycle(
  publicToken: string,
  actor: { uid: string; email: string },
): Promise<void> {
  await deleteDoc(doc(db, 'public_cycles', publicToken));
  await appendSystemAdminLog({
    actorUid: actor.uid,
    actorEmail: actor.email,
    action: 'REVOKE_PUBLIC_CYCLE',
    targetType: 'public_cycles',
    targetId: publicToken,
    summary: `Thu hồi khẩn cấp link công khai /p/${publicToken}`,
  });
}

export async function setAdminInviteActive(
  joinToken: string,
  isActive: boolean,
  actor: { uid: string; email: string },
): Promise<void> {
  await updateDoc(doc(db, 'workspace_invites', joinToken), {
    is_active: isActive,
    updated_at: nowIso(),
  });
  await appendSystemAdminLog({
    actorUid: actor.uid,
    actorEmail: actor.email,
    action: isActive ? 'ENABLE_INVITE' : 'LOCK_INVITE',
    targetType: 'workspace_invites',
    targetId: joinToken,
    summary: `${isActive ? 'Mở khóa' : 'Khóa tạm'} mã mời /join/${joinToken}`,
  });
}

export async function deleteAdminInvite(
  joinToken: string,
  actor: { uid: string; email: string },
): Promise<void> {
  await deleteDoc(doc(db, 'workspace_invites', joinToken));
  await appendSystemAdminLog({
    actorUid: actor.uid,
    actorEmail: actor.email,
    action: 'DELETE_INVITE',
    targetType: 'workspace_invites',
    targetId: joinToken,
    summary: `Xóa vĩnh viễn mã mời /join/${joinToken}`,
  });
}

/** Submits voluntary feedback or bug report to `/system_feedback` (cooldown-protected, no private ledger data). */
export async function submitUserFeedback(params: {
  uid: string;
  category: SystemFeedbackCategory;
  message: string;
  contact?: string;
  includeDiagnostics?: boolean;
  platformLabel?: string;
}): Promise<SystemFeedbackRecord> {
  const cleanUid = (params.uid || '').trim();
  if (!cleanUid || cleanUid === 'local_device_user') {
    throw new Error('Vui lòng đăng nhập Google để gửi góp ý trực tuyến.');
  }
  const cleanMsg = (params.message || '').trim().slice(0, 1500);
  if (cleanMsg.length < 3) {
    throw new Error('Nội dung góp ý cần ít nhất 3 ký tự.');
  }
  const nowMs = Date.now();
  if (lastFeedbackSentAt && nowMs - lastFeedbackSentAt < FEEDBACK_COOLDOWN_MS) {
    throw new Error('Bạn vừa gửi góp ý xong, vui lòng đợi vài giây trước khi gửi tiếp.');
  }

  let diagnosticSummary = '';
  if (params.includeDiagnostics) {
    const errors = getRecentClientErrors().slice(-5);
    const parts: string[] = [];
    if (params.platformLabel) {
      parts.push(`Platform: ${params.platformLabel}`);
    }
    if (errors.length > 0) {
      for (const err of errors) {
        parts.push(`[${err.source}${err.code ? `:${err.code}` : ''}] ${err.route} — ${err.message}`);
      }
    } else {
      parts.push('No recent client errors recorded in session.');
    }
    diagnosticSummary = parts.join('\n').slice(0, 800);
  }

  const now = nowIso();
  const baseRecord: Omit<SystemFeedbackRecord, 'id'> = {
    uid: cleanUid.slice(0, 128),
    category:
      params.category === 'BUG' ||
      params.category === 'FEATURE' ||
      params.category === 'QUESTION'
        ? params.category
        : 'OTHER',
    message: cleanMsg,
    contact: (params.contact || '').trim().slice(0, 200),
    diagnostic_summary: diagnosticSummary,
    status: 'NEW',
    admin_note: '',
    created_at: now,
    updated_at: now,
  };

  // Luật Firestore chỉ nhận mỗi người FEEDBACK_SLOTS_PER_DAY góp ý mỗi ngày (xem dailySlotIds.ts).
  // Ô bị từ chối thường là ô thiết bị khác đã dùng, nên thử ô kế tiếp.
  const day = utcDayIndex(nowMs);
  for (;;) {
    const slot = nextDailySlot('fb', cleanUid, day, FEEDBACK_SLOTS_PER_DAY);
    if (slot === null) {
      throw new Error(
        `Hôm nay bạn đã gửi đủ ${FEEDBACK_SLOTS_PER_DAY} góp ý. Ngày mai bạn gửi tiếp được.`,
      );
    }
    const id = makeDailySlotId('fb', cleanUid, day, slot);
    const record: SystemFeedbackRecord = { id, ...baseRecord };
    try {
      await setDoc(doc(db, 'system_feedback', id), record);
    } catch (err) {
      if ((err as { code?: string } | null)?.code !== 'permission-denied') throw err;
      markDailySlotUsed('fb', cleanUid, day, slot);
      continue;
    }
    markDailySlotUsed('fb', cleanUid, day, slot);
    lastFeedbackSentAt = nowMs;
    return record;
  }
}

export async function fetchSystemFeedbacks(maxItems = 100): Promise<SystemFeedbackRecord[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'system_feedback'), orderBy('created_at', 'desc'), limit(maxItems)),
    );
    return snap.docs.map((d) => d.data() as SystemFeedbackRecord);
  } catch {
    const snap = await getDocs(query(collection(db, 'system_feedback'), limit(maxItems)));
    return snap.docs
      .map((d) => d.data() as SystemFeedbackRecord)
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
  }
}

export async function updateSystemFeedbackAdmin(params: {
  id: string;
  status: SystemFeedbackStatus;
  adminNote: string;
  actor: { uid: string; email: string };
}): Promise<void> {
  const cleanNote = (params.adminNote || '').trim().slice(0, 500);
  await updateDoc(doc(db, 'system_feedback', params.id), {
    status: params.status,
    admin_note: cleanNote,
    updated_at: nowIso(),
  });
  await appendSystemAdminLog({
    actorUid: params.actor.uid,
    actorEmail: params.actor.email,
    action: 'UPDATE_FEEDBACK',
    targetType: 'system_feedback',
    targetId: params.id,
    summary: `status=${params.status}${cleanNote ? `, note="${cleanNote.slice(0, 80)}"` : ''}`,
  });
}

export async function deleteSystemFeedbackAdmin(
  id: string,
  actor: { uid: string; email: string },
): Promise<void> {
  await deleteDoc(doc(db, 'system_feedback', id));
  await appendSystemAdminLog({
    actorUid: actor.uid,
    actorEmail: actor.email,
    action: 'DELETE_FEEDBACK',
    targetType: 'system_feedback',
    targetId: id,
    summary: `Xóa góp ý ${id}`,
  });
}
