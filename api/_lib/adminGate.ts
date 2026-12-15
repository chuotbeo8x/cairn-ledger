// Kiểm tra người gọi cổng quản trị có phải quản trị viên không, và kiểu dữ liệu dùng chung cho các việc quản trị.
import type { FirebaseTarget, RuntimeEnv } from './firebaseEnv.ts';
import type { FirestoreRestClient } from './firestoreRest.ts';
import type { VerifiedFirebaseUser } from './firebaseIdToken.ts';

export interface AdminResult {
  status: number;
  body: Record<string, unknown>;
}

export interface AdminActionContext {
  caller: VerifiedFirebaseUser;
  firestore: FirestoreRestClient;
  target: FirebaseTarget;
  accessToken: string;
  fetchImpl: typeof fetch;
  nowMs: number;
  env: RuntimeEnv;
  body: Record<string, unknown>;
}

export type AdminAction = (ctx: AdminActionContext) => Promise<AdminResult>;

/** Giống luật isAppAdmin(): có quyền admin gắn vào tài khoản, hoặc /system_admins/{uid}.active == true. */
export async function isCallerAdmin(
  firestore: FirestoreRestClient,
  caller: VerifiedFirebaseUser,
): Promise<boolean> {
  if (caller.adminClaim) return true;
  const record = await firestore.getDocument(`system_admins/${caller.uid}`);
  return record?.active === true;
}

export function isSafeDocId(id: string): boolean {
  return id.length >= 1 && id.length <= 128 && id !== '.' && id !== '..' && /^[a-zA-Z0-9_.:-]+$/.test(id);
}

export function adminError(status: number, code: string, extra?: Record<string, unknown>): AdminResult {
  return { status, body: { code, ...extra } };
}

/** So sánh chuỗi bí mật mà không lộ độ dài khớp qua thời gian chạy. */
export function secretsMatch(given: string, expected: string): boolean {
  if (!expected) return false;
  let diff = given.length ^ expected.length;
  for (let i = 0; i < expected.length; i++) {
    diff |= (given.charCodeAt(i % Math.max(given.length, 1)) || 0) ^ expected.charCodeAt(i);
  }
  return diff === 0;
}

/** Ghi một dòng vào Nhật ký quản trị (cùng dạng với app ghi trong systemAdminService). */
export async function appendAdminLog(
  ctx: Pick<AdminActionContext, 'firestore' | 'caller' | 'nowMs'>,
  entry: { action: string; targetType: string; targetId: string; summary: string },
): Promise<void> {
  const rand = crypto.randomUUID().replace(/-/g, '').slice(0, 10);
  const id = `adm_${ctx.nowMs.toString(36)}_${rand}`;
  await ctx.firestore.setDocument(`system_admin_logs/${id}`, {
    id,
    actor_uid: ctx.caller.uid.slice(0, 128),
    actor_email: (ctx.caller.email ?? '').slice(0, 200),
    action: entry.action.slice(0, 80),
    target_type: entry.targetType.slice(0, 64),
    target_id: entry.targetId.slice(0, 128),
    summary: entry.summary.slice(0, 500),
    created_at: new Date(ctx.nowMs).toISOString(),
  });
}
