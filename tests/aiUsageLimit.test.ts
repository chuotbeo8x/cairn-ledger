import { describe, expect, it } from 'vitest';
import { AI_DAY_MS, AI_MINUTE_MS, decideAiUsage } from '../src/core/aiUsageLimit.ts';

const T0 = Date.UTC(2026, 11, 11, 3, 0, 10);
const limits = { rpm: 2, daily: 3 };

describe('decideAiUsage (đếm lượt hỏi AI)', () => {
  it('counts the first question and returns the counter to save', () => {
    const d = decideAiUsage(null, T0, limits);
    expect(d.allowed).toBe(true);
    expect(d.remainingToday).toBe(2);
    expect(d.next).toEqual({
      dayIndex: Math.floor(T0 / AI_DAY_MS),
      dayCount: 1,
      minuteIndex: Math.floor(T0 / AI_MINUTE_MS),
      minuteCount: 1,
    });
  });

  it('blocks a burst within the same minute and says when to retry', () => {
    let stored = decideAiUsage(null, T0, limits).next;
    stored = decideAiUsage(stored, T0 + 1000, limits).next;
    const blocked = decideAiUsage(stored, T0 + 2000, limits);
    expect(blocked.allowed).toBe(false);
    expect(blocked.next).toBeNull();
    expect(blocked.remainingToday).toBe(1);
    expect(blocked.retryAfterSeconds).toBe(48);
  });

  it('starts a new minute window but keeps counting the day, then blocks until UTC midnight', () => {
    let stored = decideAiUsage(null, T0, limits).next;
    stored = decideAiUsage(stored, T0 + 1000, limits).next;
    const nextMinute = decideAiUsage(stored, T0 + 60_000, limits);
    expect(nextMinute.allowed).toBe(true);
    expect(nextMinute.next?.minuteCount).toBe(1);
    expect(nextMinute.next?.dayCount).toBe(3);
    const dayBlocked = decideAiUsage(nextMinute.next, T0 + 120_000, limits);
    expect(dayBlocked.allowed).toBe(false);
    expect(dayBlocked.remainingToday).toBe(0);
    const midnight = (Math.floor(T0 / AI_DAY_MS) + 1) * AI_DAY_MS;
    expect(dayBlocked.retryAfterSeconds).toBe(Math.ceil((midnight - (T0 + 120_000)) / 1000));
    const tomorrow = decideAiUsage(nextMinute.next, midnight + 5, limits);
    expect(tomorrow.allowed).toBe(true);
    expect(tomorrow.next?.dayCount).toBe(1);
  });

  it('never moves the counter backwards when the saved window is slightly ahead of this clock', () => {
    const ahead = {
      dayIndex: Math.floor(T0 / AI_DAY_MS),
      dayCount: 1,
      minuteIndex: Math.floor(T0 / AI_MINUTE_MS) + 1,
      minuteCount: 2,
    };
    const d = decideAiUsage(ahead, T0, limits);
    expect(d.allowed).toBe(false);
    expect(d.next).toBeNull();
  });
});
