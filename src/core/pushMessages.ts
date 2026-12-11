// Thông báo chung gửi tới điện thoại và trình duyệt (tính năng F). Dùng chung cho app và máy chủ.

export const PUSH_TITLE_MAX = 50;
export const PUSH_BODY_MAX = 200;
export const PUSH_DEVICES_COLLECTION = 'push_devices';
export const PUSH_SENDS_COLLECTION = 'push_sends';
export const PUSH_DAILY_COLLECTION = 'push_daily';

export const PUSH_AUDIENCES = ['all', 'android', 'web'] as const;
export type PushAudience = (typeof PUSH_AUDIENCES)[number];
export type PushPlatform = 'web' | 'android';

export function isPushAudience(value: unknown): value is PushAudience {
  return typeof value === 'string' && (PUSH_AUDIENCES as readonly string[]).includes(value);
}

export interface PushDraft {
  titleVi: string;
  bodyVi: string;
  titleEn: string;
  bodyEn: string;
}

function clean(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * Kiểm tra nội dung trước khi gửi. Thiếu tiếng Anh (tiêu đề hoặc nội dung) thì mọi người nhận bản tiếng Việt.
 * Trả null khi tiếng Việt thiếu hoặc có phần quá dài.
 */
export function normalizePushDraft(input: Partial<Record<keyof PushDraft, unknown>>): PushDraft | null {
  const titleVi = clean(input.titleVi);
  const bodyVi = clean(input.bodyVi);
  const titleEn = clean(input.titleEn);
  const bodyEn = clean(input.bodyEn);
  if (!titleVi || !bodyVi) return null;
  const tooLong = [titleVi, titleEn].some((t) => t.length > PUSH_TITLE_MAX) || [bodyVi, bodyEn].some((b) => b.length > PUSH_BODY_MAX);
  if (tooLong) return null;
  if (!titleEn || !bodyEn) return { titleVi, bodyVi, titleEn: titleVi, bodyEn: bodyVi };
  return { titleVi, bodyVi, titleEn, bodyEn };
}

/** Tiêu đề và nội dung theo ngôn ngữ người nhận đã chọn trong app. */
export function pushTextFor(draft: PushDraft, lang: unknown): { title: string; body: string } {
  return lang === 'en' ? { title: draft.titleEn, body: draft.bodyEn } : { title: draft.titleVi, body: draft.bodyVi };
}

/** Câu hiện trên dải thông báo khi chọn "Hiện cả trên dải thông báo". */
export function pushBannerText(title: string, body: string): string {
  const joiner = /[.!?…:]$/.test(title) ? ' ' : '. ';
  return `${title}${joiner}${body}`;
}

const VN_OFFSET_MS = 7 * 3_600_000;

/** Ngày theo giờ Việt Nam (YYYY-MM-DD), để tính giới hạn một thông báo mỗi ngày. */
export function pushDayKey(nowMs: number): string {
  return new Date(nowMs + VN_OFFSET_MS).toISOString().slice(0, 10);
}

/** Mã tài liệu thiết bị: mỗi người một bản ghi cho mỗi thiết bị, kể cả khi hai người dùng chung máy. */
export function pushDeviceId(uid: string, tokenHash: string): string {
  return `${uid}_${tokenHash.slice(0, 40)}`;
}
