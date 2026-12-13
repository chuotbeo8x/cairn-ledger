/**
 * Mã tài liệu theo "ô ghi mỗi ngày" cho các bản ghi người dùng tự gửi lên (nhật ký lỗi, góp ý).
 *
 * Luật Firestore chỉ cho tạo tài liệu có mã `tiềnTố_uid_ngày_ô`, với ô nằm trong giới hạn của
 * từng loại, và cấm sửa. Ghi lại vào một ô đã có là sửa, nên bị chặn. Vì thế mỗi người chỉ ghi
 * được tối đa số ô đó trong một ngày, kể cả khi ghi từ ngoài app.
 *
 * Ngày là số ngày UTC kể từ 1970 (giống `aiNowDay()` trong luật). Máy này nhớ ô nào đã dùng để
 * lần sau thử ô kế tiếp; nếu thiết bị khác đã dùng ô đó, luật từ chối và ta thử ô sau.
 */

export const ERROR_LOG_SLOTS_PER_DAY = 20;
export const FEEDBACK_SLOTS_PER_DAY = 5;

const DAY_MS = 86_400_000;
const memoryCounters = new Map<string, number>();

export function utcDayIndex(nowMs: number = Date.now()): number {
  return Math.floor(nowMs / DAY_MS);
}

export function makeDailySlotId(prefix: string, uid: string, day: number, slot: number): string {
  return `${prefix}_${uid}_${day}_${slot}`;
}

function counterKey(prefix: string, uid: string, day: number): string {
  return `fh_daily_slot_${prefix}_${uid}_${day}`;
}

function readStorage(key: string): number | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(key);
    if (raw === null) return null;
    const parsed = Number.parseInt(raw, 10);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
  } catch {
    // Trình duyệt chặn bộ nhớ (chế độ riêng tư): chỉ dùng bộ đếm trong phiên.
    return null;
  }
}

function writeStorage(key: string, value: number): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(key, String(value));
  } catch {
    // Không lưu được thì vẫn còn bộ đếm trong phiên.
  }
}

/** Ô đầu tiên máy này chưa dùng trong ngày; `null` khi đã hết ô. */
export function nextDailySlot(prefix: string, uid: string, day: number, maxSlots: number): number | null {
  const key = counterKey(prefix, uid, day);
  const next = Math.max(memoryCounters.get(key) ?? 0, readStorage(key) ?? 0);
  return next < maxSlots ? next : null;
}

/** Ghi nhận một ô đã dùng (ghi thành công hoặc bị luật từ chối vì đã có). */
export function markDailySlotUsed(prefix: string, uid: string, day: number, slot: number): void {
  const key = counterKey(prefix, uid, day);
  const next = Math.max(slot + 1, memoryCounters.get(key) ?? 0);
  memoryCounters.set(key, next);
  writeStorage(key, next);
}

/** Chỉ dùng trong test. */
export function resetDailySlotCounters(): void {
  memoryCounters.clear();
}
