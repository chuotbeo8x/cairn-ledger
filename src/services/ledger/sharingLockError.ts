import { translations } from '../../i18n/translations.ts';
import type { Lang } from '../../types/ledger.ts';

/** Quản trị viên đang khóa chia sẻ của quỹ: không tạo link công khai hay bật lời mời được (tính năng G). */
export class WorkspaceSharingLockedError extends Error {
  constructor() {
    super(translations.vi.moderation.sharingLocked);
    this.name = 'WorkspaceSharingLockedError';
  }
}

/** Câu báo lỗi chia sẻ theo ngôn ngữ đang chọn. Tách riêng để màn hình không phải tải Firestore. */
export function sharingErrorText(error: unknown, lang: Lang, fallback: string): string {
  if (error instanceof WorkspaceSharingLockedError) return translations[lang].moderation.sharingLocked;
  return (error as Error | undefined)?.message || fallback;
}
