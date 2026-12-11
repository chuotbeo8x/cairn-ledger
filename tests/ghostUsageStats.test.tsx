// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const store = vi.hoisted(() => ({
  rows: [] as Array<{ date: string }>,
  fail: false,
  gatewayResponses: [] as Array<{ status: number; body: Record<string, unknown> }>,
  gatewayCalls: [] as Array<{ url: string; body: Record<string, unknown>; auth: string }>,
}));

vi.mock('firebase/firestore', () => ({
  collection: () => ({}),
  orderBy: () => ({}),
  limit: () => ({}),
  query: () => ({}),
  getDocs: async () => {
    if (store.fail) throw new Error('permission-denied');
    const rows = [...store.rows].sort((a, b) => b.date.localeCompare(a.date));
    return { docs: rows.map((r) => ({ id: r.date, data: () => r })) };
  },
}));

vi.mock('../src/lib/firebase.ts', () => ({
  db: {},
  auth: { currentUser: { getIdToken: async () => 'admin_id_token' } },
}));

import { UsageStatsCard } from '../src/components/ghost/UsageStatsCard.tsx';
import { translations, formatText } from '../src/i18n/translations.ts';
import {
  buildChartDays,
  expectedLatestDateKey,
  weekOverWeek,
  type DailyUsageStats,
} from '../src/services/systemAdmin/usageStats.ts';

const NOW = Date.parse('2026-12-11T03:00:00Z'); // 10 giờ sáng 11/12 giờ Việt Nam
const vi_ = translations.vi.ghost.usageStats;

function day(date: string, overrides: Partial<DailyUsageStats> = {}): DailyUsageStats {
  return {
    date,
    users_total: 100,
    users_new: 2,
    users_active_1d: 20,
    users_active_7d: 60,
    workspaces_total: 40,
    workspaces_new: 1,
    transactions_new: 30,
    errors_new: 0,
    feedback_new: 0,
    ai_questions: 5,
    computed_at: `${date}T17:01:00.000Z`,
    source: 'cron',
    ...overrides,
  };
}

beforeEach(() => {
  store.rows = [];
  store.fail = false;
  store.gatewayResponses = [];
  store.gatewayCalls = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    store.gatewayCalls.push({
      url,
      body: JSON.parse(String(init.body)),
      auth: String((init.headers as Record<string, string>).Authorization),
    });
    const next = store.gatewayResponses.shift() ?? { status: 500, body: {} };
    return new Response(JSON.stringify(next.body), { status: next.status });
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('usage stats helpers', () => {
  it('leaves missing days empty instead of guessing', () => {
    const days = buildChartDays([day('2026-12-10'), day('2026-12-08')], '2026-12-10');
    expect(days).toHaveLength(30);
    expect(days[0].date).toBe('2026-11-11');
    expect(days[29].stats?.date).toBe('2026-12-10');
    expect(days[28].stats).toBeNull();
    expect(days[27].stats?.date).toBe('2026-12-08');
  });

  it('compares with exactly one week earlier, or says there is nothing to compare', () => {
    const latest = day('2026-12-10', { users_total: 112 });
    expect(weekOverWeek([latest, day('2026-12-03')], latest, 'users_total')).toBe(12);
    expect(weekOverWeek([latest, day('2026-12-04')], latest, 'users_total')).toBeNull();
  });

  it('expects yesterday (Vietnam time) to be the newest counted day', () => {
    expect(expectedLatestDateKey(NOW)).toBe('2026-12-10');
    expect(expectedLatestDateKey(Date.parse('2026-12-10T17:30:00Z'))).toBe('2026-12-10');
  });
});

describe('UsageStatsCard', () => {
  it('shows the empty message and counts for the first time on request', async () => {
    store.gatewayResponses.push({ status: 200, body: { ok: true, stats: day('2026-12-10') } });
    render(<UsageStatsCard lang="vi" nowMs={NOW} />);
    expect(await screen.findByText(vi_.empty)).toBeTruthy();

    store.rows = [day('2026-12-10')];
    fireEvent.click(screen.getByRole('button', { name: vi_.recount }));
    expect(await screen.findByText(vi_.users)).toBeTruthy();
    expect(store.gatewayCalls).toEqual([
      { url: '/api/admin', body: { action: 'stats.recount' }, auth: 'Bearer admin_id_token' },
    ]);
    expect(screen.queryByText(vi_.empty)).toBeNull();
  });

  it('shows 4 tiles compared with last week, and the numbers of a tapped day', async () => {
    store.rows = [
      day('2026-12-10', { users_total: 112, transactions_new: 41 }),
      day('2026-12-03', { users_total: 100, transactions_new: 45 }),
      day('2026-12-05', { users_new: 9 }),
    ];
    render(<UsageStatsCard lang="vi" nowMs={NOW} />);
    expect(await screen.findByText(formatText(vi_.vsLastWeek, { delta: '+12' }))).toBeTruthy();
    expect(screen.getByText(formatText(vi_.vsLastWeek, { delta: '-4' }))).toBeTruthy();
    // Số đang mới, nên không có dòng "Số mới nhất là của ngày ...".
    expect(screen.queryByText(/Số mới nhất là của ngày/)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: formatText(vi_.barLabel, { date: '05/12/2026', value: '60' }) }));
    expect(screen.getByText(formatText(vi_.dayTitle, { date: '05/12/2026' }))).toBeTruthy();
    expect(screen.getByText(vi_.usersNew).nextSibling?.textContent).toBe('9');

    fireEvent.click(screen.getByRole('button', { name: formatText(vi_.barLabel, { date: '06/12/2026', value: vi_.dayMissing }) }));
    expect(screen.getByText(vi_.dayMissing)).toBeTruthy();
  });

  it('says which day the numbers are from when last night\'s count was missed', async () => {
    store.rows = [day('2026-12-08')];
    render(<UsageStatsCard lang="vi" nowMs={NOW} />);
    expect(await screen.findByText(formatText(vi_.stale, { date: '08/12/2026' }))).toBeTruthy();
  });

  it('asks to wait after a recent count, and explains when the server is not set up', async () => {
    store.rows = [day('2026-12-10')];
    store.gatewayResponses.push({ status: 429, body: { code: 'COOLDOWN', retryAfterSec: 300 } });
    store.gatewayResponses.push({ status: 503, body: { code: 'ADMIN_NOT_CONFIGURED' } });
    render(<UsageStatsCard lang="vi" nowMs={NOW} />);
    await screen.findByText(vi_.users);

    fireEvent.click(screen.getByRole('button', { name: vi_.recount }));
    expect(await screen.findByText(vi_.cooldown)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: vi_.recount }));
    expect(await screen.findByText(vi_.notConfigured)).toBeTruthy();
  });

  it('shows the load error with a retry button', async () => {
    store.fail = true;
    render(<UsageStatsCard lang="en" nowMs={NOW} />);
    expect(await screen.findByText(translations.en.ghost.loadError)).toBeTruthy();
    store.fail = false;
    store.rows = [day('2026-12-10')];
    fireEvent.click(screen.getByRole('button', { name: translations.en.ghost.retry }));
    expect(await screen.findByText(translations.en.ghost.usageStats.users)).toBeTruthy();
  });
});
