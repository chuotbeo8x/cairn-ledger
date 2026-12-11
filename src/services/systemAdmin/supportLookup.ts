import { callAdminGateway } from './adminGateway.ts';

export interface SupportAccount {
  uid: string;
  email: string | null;
  displayName: string | null;
  createdAt: string | null;
  lastActiveAt: string | null;
  disabled: boolean;
  /** Quản trị viên thì không có nút khóa. */
  isAdmin: boolean;
  aiBlocked: boolean;
}

export interface SupportWorkspaceRow {
  id: string;
  name: string;
  role: string;
  memberCount: number;
  createdAt: string;
  archived: boolean;
  hasPublicLink: boolean;
  hasActiveInvite: boolean;
  sharingLocked: boolean;
}

export interface SupportErrorRow {
  id: string;
  source?: string;
  code?: string;
  message?: string;
  route?: string;
  created_at?: string;
}

export interface SupportFeedbackRow {
  id: string;
  category?: string;
  message?: string;
  status?: string;
  created_at?: string;
}

export interface SupportLookupResult extends Record<string, unknown> {
  method: 'code' | 'feedback' | 'no_code';
  account: SupportAccount;
  workspaces: SupportWorkspaceRow[];
  errors: SupportErrorRow[];
  feedback: SupportFeedbackRow[];
  aiToday: number;
}

/** Cách tra: bằng mã người dùng gửi, từ một góp ý, hoặc khi chưa có mã (bắt buộc lý do). */
export type SupportLookupInput =
  | { code: string }
  | { feedbackId: string }
  | { emailOrUid: string; reason: string };

export function lookupSupportUser(input: SupportLookupInput, fetchImpl?: typeof fetch): Promise<SupportLookupResult> {
  if ('emailOrUid' in input) {
    const target = input.emailOrUid.trim();
    const by = target.includes('@') ? { email: target } : { uid: target };
    return callAdminGateway<SupportLookupResult>('support.lookup', { ...by, reason: input.reason }, fetchImpl);
  }
  return callAdminGateway<SupportLookupResult>('support.lookup', input, fetchImpl);
}
