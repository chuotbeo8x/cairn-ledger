import type { ModerationReason, ModerationTargetType } from '../../core/moderation.ts';
import { callAdminGateway } from './adminGateway.ts';

/** Khóa tài khoản, tắt trợ lý AI, khóa chia sẻ của quỹ (tính năng G). Mọi việc chạy ở cổng quản trị. */

export interface LockInput {
  reason: ModerationReason;
  note: string;
}

export interface LockedItem {
  targetType: ModerationTargetType;
  targetId: string;
  /** Email của tài khoản hoặc tên quỹ. */
  label: string;
  reason: ModerationReason;
  note: string;
  lockedAt: string;
  lockedByEmail: string;
}

export interface LocksList extends Record<string, unknown> {
  items: LockedItem[];
  aiBlocked: Array<{ uid: string; label: string }>;
}

export interface SharingLockResult extends Record<string, unknown> {
  removedLinks: number;
  disabledInvites: number;
}

export async function lockAccount(uid: string, input: LockInput): Promise<void> {
  await callAdminGateway('account.lock', { uid, ...input });
}

export async function unlockAccount(uid: string, note: string): Promise<void> {
  await callAdminGateway('account.unlock', { uid, note });
}

export async function blockAiForUser(uid: string, input: LockInput): Promise<void> {
  await callAdminGateway('ai.block', { uid, ...input });
}

export async function unblockAiForUser(uid: string, note: string): Promise<void> {
  await callAdminGateway('ai.unblock', { uid, note });
}

export function lockWorkspaceSharing(workspaceId: string, input: LockInput): Promise<SharingLockResult> {
  return callAdminGateway<SharingLockResult>('sharing.lock', { workspaceId, ...input });
}

export async function unlockWorkspaceSharing(workspaceId: string, note: string): Promise<void> {
  await callAdminGateway('sharing.unlock', { workspaceId, note });
}

export async function fetchLocks(): Promise<LocksList> {
  const data = await callAdminGateway<Partial<LocksList>>('locks.list');
  return {
    items: Array.isArray(data.items) ? data.items : [],
    aiBlocked: Array.isArray(data.aiBlocked) ? data.aiBlocked : [],
  };
}
