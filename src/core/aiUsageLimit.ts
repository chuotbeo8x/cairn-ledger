// Một cách đếm lượt hỏi AI dùng chung cho cả bộ đếm lưu ở Firestore lẫn bộ đếm dự phòng trong bộ nhớ.
// Đếm theo "ô" cố định: một ô mỗi phút và một ô mỗi ngày (giờ UTC).
// Luật Firestore ở /ai_usage/{uid} kiểm tra đúng các bước này, nên hai bên phải giữ khớp nhau.

export interface AiUsageCounter {
  dayIndex: number;
  dayCount: number;
  minuteIndex: number;
  minuteCount: number;
}

export interface AiUsageLimits {
  rpm: number;
  daily: number;
}

export interface AiUsageDecision {
  allowed: boolean;
  remainingToday: number;
  dailyLimit: number;
  retryAfterSeconds: number;
  /** Bộ đếm mới cần lưu khi lượt hỏi được cho qua; null khi bị chặn (không ghi gì). */
  next: AiUsageCounter | null;
}

export const AI_DAY_MS = 86_400_000;
export const AI_MINUTE_MS = 60_000;

export function aiDayIndex(nowMs: number): number {
  return Math.floor(nowMs / AI_DAY_MS);
}

export function aiMinuteIndex(nowMs: number): number {
  return Math.floor(nowMs / AI_MINUTE_MS);
}

export function decideAiUsage(
  stored: AiUsageCounter | null,
  nowMs: number,
  limits: AiUsageLimits,
): AiUsageDecision {
  const rpmLimit = Math.max(1, Math.floor(limits.rpm));
  const dailyLimit = Math.max(1, Math.floor(limits.daily));
  const nowDay = aiDayIndex(nowMs);
  const nowMinute = aiMinuteIndex(nowMs);

  // Không bao giờ lùi ô: nếu ô đã lưu mới hơn (lệch giờ vài giây giữa các máy), tiếp tục đếm trên ô đó.
  const sameDay = Boolean(stored && stored.dayIndex >= nowDay);
  const dayIndex = sameDay && stored ? stored.dayIndex : nowDay;
  const dayCount = sameDay && stored ? Math.max(0, stored.dayCount) : 0;
  const sameMinute = Boolean(stored && stored.minuteIndex >= nowMinute);
  const minuteIndex = sameMinute && stored ? stored.minuteIndex : nowMinute;
  const minuteCount = sameMinute && stored ? Math.max(0, stored.minuteCount) : 0;

  if (dayCount >= dailyLimit) {
    return {
      allowed: false,
      remainingToday: 0,
      dailyLimit,
      retryAfterSeconds: Math.max(60, Math.ceil(((dayIndex + 1) * AI_DAY_MS - nowMs) / 1000)),
      next: null,
    };
  }

  if (minuteCount >= rpmLimit) {
    return {
      allowed: false,
      remainingToday: Math.max(0, dailyLimit - dayCount),
      dailyLimit,
      retryAfterSeconds: Math.max(1, Math.ceil(((minuteIndex + 1) * AI_MINUTE_MS - nowMs) / 1000)),
      next: null,
    };
  }

  return {
    allowed: true,
    remainingToday: Math.max(0, dailyLimit - (dayCount + 1)),
    dailyLimit,
    retryAfterSeconds: 0,
    next: {
      dayIndex,
      dayCount: dayCount + 1,
      minuteIndex,
      minuteCount: minuteCount + 1,
    },
  };
}
