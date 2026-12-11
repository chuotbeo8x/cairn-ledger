import { translations } from '../i18n/translations.ts';
import type { Lang } from '../types/ledger.ts';
import { askConfirm } from '../components/ConfirmHost.tsx';

/** Kỳ mới mặc định che tên và số tài khoản trên trang công khai. */
export const DEFAULT_CYCLE_PRIVACY_MASKED = true;

/**
 * Hỏi lại trước khi bỏ che trên trang công khai. Dùng chung cho mọi nút bật/tắt che tên.
 * Trả về true nếu được phép đổi sang trạng thái `nextMasked`.
 */
export async function confirmPublicPrivacyChange(nextMasked: boolean, lang: Lang): Promise<boolean> {
  if (nextMasked) return true;
  return askConfirm({ message: translations[lang].publicShare.confirmShowNames, lang });
}
