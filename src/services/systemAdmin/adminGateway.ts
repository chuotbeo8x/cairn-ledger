import { auth } from '../../lib/firebase.ts';

/** Mã lỗi cổng quản trị trả về (xem api/admin.ts). Màn hình dịch mã này thành câu chữ. */
export type AdminGatewayErrorCode =
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'COOLDOWN'
  | 'ADMIN_NOT_CONFIGURED'
  | 'UNKNOWN_ACTION'
  | 'INVALID_CODE'
  | 'LOCKED'
  | 'USER_NOT_FOUND'
  | 'REASON_REQUIRED'
  | 'MISSING_TARGET'
  | 'CANNOT_TARGET_SELF'
  | 'CANNOT_TARGET_ADMIN'
  | 'NOTE_TOO_LONG'
  | 'WORKSPACE_NOT_FOUND'
  | 'LIST_FULL'
  | 'INVALID_MESSAGE'
  | 'NO_RECIPIENTS'
  | 'DAILY_LIMIT'
  | 'SEND_FAILED'
  | 'NETWORK'
  | 'ADMIN_FAILED';

const KNOWN_CODES: AdminGatewayErrorCode[] = [
  'UNAUTHORIZED',
  'FORBIDDEN',
  'COOLDOWN',
  'ADMIN_NOT_CONFIGURED',
  'UNKNOWN_ACTION',
  'INVALID_CODE',
  'LOCKED',
  'USER_NOT_FOUND',
  'REASON_REQUIRED',
  'MISSING_TARGET',
  'CANNOT_TARGET_SELF',
  'CANNOT_TARGET_ADMIN',
  'NOTE_TOO_LONG',
  'WORKSPACE_NOT_FOUND',
  'LIST_FULL',
  'INVALID_MESSAGE',
  'NO_RECIPIENTS',
  'DAILY_LIMIT',
  'SEND_FAILED',
];

export class AdminGatewayError extends Error {
  constructor(
    readonly code: AdminGatewayErrorCode,
    readonly retryAfterSec?: number,
  ) {
    super(`Admin gateway error: ${code}`);
    this.name = 'AdminGatewayError';
  }
}

/** Gọi cổng quản trị /api/admin bằng mã đăng nhập của quản trị viên đang dùng /ghost. */
export async function callAdminGateway<T extends Record<string, unknown>>(
  action: string,
  payload: Record<string, unknown> = {},
  fetchImpl: typeof fetch = (input, init) => globalThis.fetch(input, init),
): Promise<T> {
  const user = auth.currentUser;
  if (!user) throw new AdminGatewayError('UNAUTHORIZED');
  const idToken = await user.getIdToken();
  const baseUrl = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '');

  let resp: Response;
  try {
    resp = await fetchImpl(`${baseUrl}/api/admin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
      body: JSON.stringify({ ...payload, action }),
    });
  } catch {
    throw new AdminGatewayError('NETWORK');
  }

  const data = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
  if (resp.ok) return data as T;
  const code = KNOWN_CODES.find((known) => known === data.code) ?? 'ADMIN_FAILED';
  const retryAfterSec = typeof data.retryAfterSec === 'number' ? data.retryAfterSec : undefined;
  throw new AdminGatewayError(code, retryAfterSec);
}
