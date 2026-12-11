// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const store = vi.hoisted(() => ({
  docs: [] as Array<{ id: string; day_index: number; day_count: number }>,
  fail: false,
}));

type Filter = { type: 'where'; field: string; op: string; value: number };
type Query = { filters: Filter[]; order?: string; max?: number };

function runQuery(q: Query) {
  if (store.fail) throw new Error('permission-denied');
  let rows = store.docs.filter((d) =>
    q.filters.every((f) => {
      const v = d[f.field as 'day_index' | 'day_count'];
      return f.op === '==' ? v === f.value : v >= f.value;
    }),
  );
  if (q.order) rows = [...rows].sort((a, b) => b.day_count - a.day_count);
  if (q.max) rows = rows.slice(0, q.max);
  return rows;
}

vi.mock('firebase/firestore', () => ({
  collection: () => ({ filters: [] }),
  where: (field: string, op: string, value: number) => ({ type: 'where', field, op, value }),
  orderBy: (field: string) => ({ type: 'orderBy', field }),
  limit: (n: number) => ({ type: 'limit', n }),
  query: (_base: unknown, ...parts: Array<{ type: string; field?: string; n?: number }>) => ({
    filters: parts.filter((p) => p.type === 'where'),
    order: parts.find((p) => p.type === 'orderBy')?.field,
    max: parts.find((p) => p.type === 'limit')?.n,
  }),
  count: () => ({ kind: 'count' }),
  sum: (field: string) => ({ kind: 'sum', field }),
  getAggregateFromServer: async (q: Query) => {
    const rows = runQuery(q);
    return { data: () => ({ askers: rows.length, questions: rows.reduce((s, r) => s + r.day_count, 0) }) };
  },
  getDocs: async (q: Query) => {
    const rows = runQuery(q);
    return { docs: rows.map((r) => ({ id: r.id, data: () => r })) };
  },
}));

vi.mock('../src/lib/firebase.ts', () => ({ db: {} }));

import { fetchAiUsageToday, shortenUid } from '../src/services/systemAdmin/aiUsageStats.ts';
import { AiUsageTodayCard } from '../src/components/ghost/AiUsageTodayCard.tsx';
import { translations } from '../src/i18n/translations.ts';

const NOW = Date.UTC(2026, 11, 11, 3, 0, 0);
const TODAY = Math.floor(NOW / 86_400_000);

beforeEach(() => {
  store.docs = [];
  store.fail = false;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('AI usage on /ghost (feature C)', () => {
  it('adds up today only, ranks the heaviest askers and ignores unlimited users when counting who hit the limit', async () => {
    store.docs = [
      { id: 'uid_a', day_index: TODAY, day_count: 3 },
      { id: 'uid_b', day_index: TODAY, day_count: 25 },
      { id: 'uid_vip', day_index: TODAY, day_count: 40 },
      { id: 'uid_old', day_index: TODAY - 1, day_count: 25 },
    ];
    const res = await fetchAiUsageToday({ dailyLimit: 25, unlimitedUids: ['uid_vip'], nowMs: NOW });
    expect(res.totalQuestions).toBe(68);
    expect(res.askers).toBe(3);
    expect(res.hitLimit).toBe(1);
    expect(res.topAskers.map((a) => a.uid)).toEqual(['uid_vip', 'uid_b', 'uid_a']);
    expect(res.topAskers[0].isUnlimited).toBe(true);
  });

  it('shortens long user ids but keeps short ones whole', () => {
    expect(shortenUid('abcdefghijklmnopqrstu')).toBe('abcdef…rstu');
    expect(shortenUid('short_uid')).toBe('short_uid');
  });

  it('shows the empty message when nobody asked today, and the AI-off note', async () => {
    render(<AiUsageTodayCard lang="vi" aiEnabled={false} dailyLimit={25} unlimitedUids={[]} />);
    expect(await screen.findByText(translations.vi.ghost.aiUsage.empty)).toBeTruthy();
    expect(screen.getByText(translations.vi.ghost.aiUsage.aiOffNote)).toBeTruthy();
  });

  it('shows an error with a retry button, and loads after retrying', async () => {
    store.fail = true;
    render(<AiUsageTodayCard lang="en" aiEnabled dailyLimit={25} unlimitedUids={[]} />);
    expect(await screen.findByText(translations.en.ghost.aiUsage.loadError)).toBeTruthy();
    store.fail = false;
    store.docs = [{ id: 'uid_a', day_index: TODAY, day_count: 2 }];
    fireEvent.click(screen.getByText(translations.en.ghost.retry));
    expect(await screen.findByText('2 questions')).toBeTruthy();
  });
});
