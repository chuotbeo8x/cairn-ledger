import { DEFAULT_SUPPORT_EMAIL, normalizeSupportEmail } from '../core/moderation.ts';
import { formatText, translations } from '../i18n/translations.ts';
import type { Lang } from '../types/ledger.ts';

/**
 * Email liên hệ cho người bị khóa tài khoản. Họ không đăng nhập được nên không đọc được cấu hình chung,
 * vì vậy hỏi cổng quản trị (không cần đăng nhập). Lỗi gì cũng dùng email mặc định.
 */
export async function fetchSupportContactEmail(
  fetchImpl: typeof fetch = (input, init) => globalThis.fetch(input, init),
): Promise<string> {
  const baseUrl = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '');
  try {
    const resp = await fetchImpl(`${baseUrl}/api/admin?task=contact`, { method: 'GET' });
    if (!resp.ok) return DEFAULT_SUPPORT_EMAIL;
    const data = (await resp.json()) as { supportEmail?: unknown };
    return normalizeSupportEmail(data.supportEmail);
  } catch {
    return DEFAULT_SUPPORT_EMAIL;
  }
}

/** Câu báo tài khoản tạm khóa, kèm email liên hệ. */
export async function accountLockedMessage(lang: Lang, fetchImpl?: typeof fetch): Promise<string> {
  const email = await fetchSupportContactEmail(fetchImpl);
  return formatText(translations[lang].moderation.accountLocked, { email });
}
