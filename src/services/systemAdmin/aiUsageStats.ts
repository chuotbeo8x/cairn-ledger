import {
  collection,
  count,
  getAggregateFromServer,
  getDocs,
  limit,
  orderBy,
  query,
  sum,
  where,
} from 'firebase/firestore';
import { db } from '../../lib/firebase.ts';
import { aiDayIndex } from '../../core/aiUsageLimit.ts';

/** Bộ đếm lượt hỏi AI nằm ở /ai_usage/{uid}; chỉ có số lượt, không có nội dung câu hỏi. */
const AI_USAGE_COLLECTION = 'ai_usage';
const TOP_ASKERS_LIMIT = 10;
/** Đủ lớn cho quy mô hiện tại; nếu vượt thì số "chạm giới hạn" là số tối thiểu. */
const HIT_LIMIT_SCAN_MAX = 500;

export interface AiUsageTopAsker {
  uid: string;
  count: number;
  isUnlimited: boolean;
}

export interface AiUsageToday {
  dayIndex: number;
  totalQuestions: number;
  askers: number;
  hitLimit: number;
  topAskers: AiUsageTopAsker[];
}

export function shortenUid(uid: string): string {
  return uid.length <= 12 ? uid : `${uid.slice(0, 6)}…${uid.slice(-4)}`;
}

/**
 * Đọc bộ đếm của ngày hôm nay (ngày theo giờ UTC, tức từ 7 giờ sáng giờ Việt Nam).
 * Chỉ quản trị viên được đọc (luật Firestore). Dùng phép đếm/cộng của Firestore nên tốn rất ít lượt đọc.
 */
export async function fetchAiUsageToday(params: {
  dailyLimit: number;
  unlimitedUids: string[];
  nowMs?: number;
}): Promise<AiUsageToday> {
  const dayIndex = aiDayIndex(params.nowMs ?? Date.now());
  const usage = collection(db, AI_USAGE_COLLECTION);
  const today = where('day_index', '==', dayIndex);
  const unlimited = new Set(params.unlimitedUids);

  const [totals, topSnap, hitSnap] = await Promise.all([
    getAggregateFromServer(query(usage, today), {
      askers: count(),
      questions: sum('day_count'),
    }),
    getDocs(query(usage, today, orderBy('day_count', 'desc'), limit(TOP_ASKERS_LIMIT))),
    getDocs(
      query(
        usage,
        today,
        where('day_count', '>=', Math.max(1, Math.floor(params.dailyLimit))),
        limit(HIT_LIMIT_SCAN_MAX),
      ),
    ),
  ]);

  const data = totals.data();
  const topAskers = topSnap.docs.map((d) => ({
    uid: d.id,
    count: Number(d.data().day_count) || 0,
    isUnlimited: unlimited.has(d.id),
  }));
  // Người không giới hạn có thể vượt mức ngày mà không bị chặn, nên không tính là "chạm giới hạn".
  const hitLimit = hitSnap.docs.filter((d) => !unlimited.has(d.id)).length;

  return {
    dayIndex,
    totalQuestions: Number(data.questions) || 0,
    askers: Number(data.askers) || 0,
    hitLimit,
    topAskers,
  };
}
