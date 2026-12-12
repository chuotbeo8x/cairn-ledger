import { afterEach, describe, expect, it } from 'vitest';
import {
  makeDailySlotId,
  markDailySlotUsed,
  nextDailySlot,
  resetDailySlotCounters,
  utcDayIndex,
} from '../src/services/dailySlotIds.ts';

afterEach(() => resetDailySlotCounters());

describe('daily slot ids', () => {
  it('builds ids that match the Firestore rule format', () => {
    const day = utcDayIndex(Date.UTC(2026, 11, 12, 23, 0));
    expect(day).toBe(Math.floor(Date.UTC(2026, 11, 12) / 86_400_000));
    expect(makeDailySlotId('fb', 'uid123', day, 3)).toBe(`fb_uid123_${day}_3`);
  });

  it('moves to the next slot after one is used and stops at the limit', () => {
    expect(nextDailySlot('fb', 'u1', 100, 2)).toBe(0);
    markDailySlotUsed('fb', 'u1', 100, 0);
    expect(nextDailySlot('fb', 'u1', 100, 2)).toBe(1);
    markDailySlotUsed('fb', 'u1', 100, 1);
    expect(nextDailySlot('fb', 'u1', 100, 2)).toBeNull();
  });

  it('starts fresh on a new day and keeps people and kinds apart', () => {
    markDailySlotUsed('fb', 'u1', 100, 4);
    expect(nextDailySlot('fb', 'u1', 101, 5)).toBe(0);
    expect(nextDailySlot('fb', 'u2', 100, 5)).toBe(0);
    expect(nextDailySlot('err', 'u1', 100, 5)).toBe(0);
  });
});
