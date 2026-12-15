// Đọc danh sách tài khoản đăng nhập Firebase qua REST (Identity Toolkit) bằng khoá dịch vụ.
import type { FirebaseTarget } from './firebaseEnv.ts';

export interface AuthUserActivity {
  createdAtMs: number | null;
  /** Lần dùng app gần nhất: lần đăng nhập hoặc lần làm mới phiên, lấy cái mới hơn. */
  lastActiveMs: number | null;
}

interface RawAuthUser {
  createdAt?: string;
  lastLoginAt?: string;
  lastRefreshAt?: string;
}

const PAGE_SIZE = 1000;
/** Chặn vòng lặp vô hạn nếu máy chủ trả mã trang lạ (tối đa 100.000 tài khoản). */
const MAX_PAGES = 100;

function parseMs(raw: string | undefined): number | null {
  if (!raw) return null;
  const asNumber = Number(raw);
  if (Number.isFinite(asNumber) && /^\d+$/.test(raw)) return asNumber;
  const asDate = Date.parse(raw);
  return Number.isFinite(asDate) ? asDate : null;
}

export function toAuthUserActivity(raw: RawAuthUser): AuthUserActivity {
  const login = parseMs(raw.lastLoginAt);
  const refresh = parseMs(raw.lastRefreshAt);
  const lastActiveMs = login === null ? refresh : refresh === null ? login : Math.max(login, refresh);
  return { createdAtMs: parseMs(raw.createdAt), lastActiveMs };
}

/** Chỉ giữ ngày tạo và lần dùng gần nhất, không giữ email hay tên. */
export async function listAuthUserActivity(
  target: FirebaseTarget,
  accessToken: string,
  fetchImpl: typeof fetch,
): Promise<AuthUserActivity[]> {
  const result: AuthUserActivity[] = [];
  let pageToken = '';
  for (let page = 0; page < MAX_PAGES; page++) {
    const params = new URLSearchParams({ maxResults: String(PAGE_SIZE) });
    if (pageToken) params.set('nextPageToken', pageToken);
    const url = `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(
      target.projectId,
    )}/accounts:batchGet?${params.toString()}`;
    const resp = await fetchImpl(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!resp.ok) throw new Error(`Identity Toolkit batchGet failed (${resp.status})`);
    const json = (await resp.json()) as { users?: RawAuthUser[]; nextPageToken?: string };
    for (const user of json.users ?? []) {
      result.push(toAuthUserActivity(user));
    }
    if (!json.nextPageToken || (json.users ?? []).length === 0) return result;
    pageToken = json.nextPageToken;
  }
  return result;
}

export interface AuthUserProfile {
  uid: string;
  email: string | null;
  displayName: string | null;
  createdAtMs: number | null;
  lastActiveMs: number | null;
  disabled: boolean;
  /** Tài khoản có dấu quản trị viên gắn trực tiếp (custom claim admin == true). */
  adminClaim: boolean;
}

function hasAdminClaim(customAttributes: string | undefined): boolean {
  if (!customAttributes) return false;
  try {
    return (JSON.parse(customAttributes) as { admin?: unknown }).admin === true;
  } catch {
    return false;
  }
}

export const LOOKUP_BATCH_SIZE = 100;

interface RawLookupUser extends RawAuthUser {
  localId?: string;
  email?: string;
  displayName?: string;
  disabled?: boolean;
  customAttributes?: string;
}

function toAuthUserProfile(raw: RawLookupUser): AuthUserProfile | null {
  if (!raw.localId) return null;
  return {
    uid: raw.localId,
    email: raw.email ?? null,
    displayName: raw.displayName ?? null,
    ...toAuthUserActivity(raw),
    disabled: raw.disabled === true,
    adminClaim: hasAdminClaim(raw.customAttributes),
  };
}

/** Tìm một tài khoản theo mã người dùng hoặc email. Trả null khi không có (đã xoá hoặc chưa từng có). */
export async function lookupAuthUser(
  target: FirebaseTarget,
  accessToken: string,
  fetchImpl: typeof fetch,
  by: { uid: string } | { email: string },
): Promise<AuthUserProfile | null> {
  const url = `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(
    target.projectId,
  )}/accounts:lookup`;
  const resp = await fetchImpl(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify('uid' in by ? { localId: [by.uid] } : { email: [by.email] }),
  });
  if (!resp.ok) throw new Error(`Identity Toolkit lookup failed (${resp.status})`);
  const json = (await resp.json()) as { users?: RawLookupUser[] };
  const raw = json.users?.[0];
  return raw ? toAuthUserProfile(raw) : null;
}

/** Tra cứu nhiều tài khoản cùng lúc (tối đa 100 UID mỗi lượt gọi Identity Toolkit). */
export async function lookupAuthUsers(
  target: FirebaseTarget,
  accessToken: string,
  fetchImpl: typeof fetch,
  uids: string[],
): Promise<Map<string, AuthUserProfile>> {
  const result = new Map<string, AuthUserProfile>();
  const unique = Array.from(new Set(uids.map((id) => id.trim()).filter(Boolean)));
  if (unique.length === 0) return result;
  const url = `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(
    target.projectId,
  )}/accounts:lookup`;
  for (let i = 0; i < unique.length; i += LOOKUP_BATCH_SIZE) {
    const chunk = unique.slice(i, i + LOOKUP_BATCH_SIZE);
    const resp = await fetchImpl(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ localId: chunk }),
    });
    if (!resp.ok) throw new Error(`Identity Toolkit lookup failed (${resp.status})`);
    const json = (await resp.json()) as { users?: RawLookupUser[] };
    for (const raw of json.users ?? []) {
      const profile = toAuthUserProfile(raw);
      if (profile) result.set(profile.uid, profile);
    }
  }
  return result;
}

/** Khóa hoặc mở khóa đăng nhập của một tài khoản; đặt validSince khi khóa để thu hồi refresh token ngay. */
export async function setAuthUserDisabled(
  target: FirebaseTarget,
  accessToken: string,
  fetchImpl: typeof fetch,
  uid: string,
  disabled: boolean,
  nowMs = Date.now(),
): Promise<void> {
  const url = `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(
    target.projectId,
  )}/accounts:update`;
  const payload: Record<string, unknown> = { localId: uid, disableUser: disabled };
  if (disabled) {
    payload.validSince = String(Math.max(1, Math.floor(nowMs / 1000)));
  }
  const resp = await fetchImpl(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!resp.ok) throw new Error(`Identity Toolkit update failed (${resp.status})`);
}
