// Khóa tài khoản, tắt trợ lý AI cho một người, khóa chia sẻ của quỹ (tính năng G).
// Dùng chung cho app, /ghost và cổng quản trị.

export const MODERATION_REASONS = ['SPAM_INVITES', 'FAKE_PUBLIC_LINK', 'AI_ABUSE', 'OTHER'] as const;
export type ModerationReason = (typeof MODERATION_REASONS)[number];

export const MODERATION_NOTE_MAX = 300;
export const UNLOCK_NOTE_MIN = 3;

/** Email liên hệ mặc định khi cấu hình chung chưa đặt email khác. */
export const DEFAULT_SUPPORT_EMAIL = 'fundhubapp@gmail.com';

/** Bản ghi mỗi lần khóa (tài khoản hoặc chia sẻ của quỹ), kèm lý do và ghi chú. Chỉ máy chủ đọc và ghi. */
export const MODERATION_LOCKS_COLLECTION = 'moderation_locks';
/** Dấu đang khóa chia sẻ của một quỹ, tài liệu mang mã quỹ. Không chứa lý do, để chủ quỹ đọc được. */
export const SHARE_LOCKS_COLLECTION = 'workspace_share_locks';
export type ModerationTargetType = 'user' | 'workspace';

export function isModerationReason(value: unknown): value is ModerationReason {
  return typeof value === 'string' && (MODERATION_REASONS as readonly string[]).includes(value);
}

const SUPPORT_EMAIL_PATTERN = /^[^\s@]{1,64}@[^\s@]{1,160}\.[a-z]{2,24}$/;

export function isValidSupportEmail(value: unknown): boolean {
  return typeof value === 'string' && SUPPORT_EMAIL_PATTERN.test(value.trim().toLowerCase());
}

/** Sai dạng hoặc bỏ trống thì dùng email mặc định. */
export function normalizeSupportEmail(value: unknown): string {
  return isValidSupportEmail(value) ? (value as string).trim().toLowerCase() : DEFAULT_SUPPORT_EMAIL;
}

/** Đăng nhập bị từ chối vì quản trị viên đã khóa tài khoản. */
export class AccountLockedError extends Error {
  constructor() {
    super('ACCOUNT_LOCKED');
    this.name = 'AccountLockedError';
  }
}

/** Firebase báo tài khoản đã bị khóa (auth/user-disabled). */
export function isAccountDisabledError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'auth/user-disabled';
}
