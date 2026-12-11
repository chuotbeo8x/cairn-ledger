import { translations } from '../i18n/translations.ts';
import type { Lang } from '../types/ledger.ts';

/** Kỳ mới mặc định che tên và số tài khoản trên trang công khai. */
export const DEFAULT_CYCLE_PRIVACY_MASKED = true;

/**
 * Hỏi lại trước khi bỏ che trên trang công khai. Dùng chung cho mọi nút bật/tắt che tên.
 * Trả về true nếu được phép đổi sang trạng thái `nextMasked`.
 */
export function confirmPublicPrivacyChange(nextMasked: boolean, lang: Lang): boolean {
  if (nextMasked) return true;
  if (typeof window === 'undefined' || typeof window.confirm !== 'function') return false;
  return window.confirm(translations[lang].publicShare.confirmShowNames);
}
