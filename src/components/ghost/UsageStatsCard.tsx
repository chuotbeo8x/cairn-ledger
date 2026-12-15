import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Activity, LineChart, Receipt, RefreshCw, Users, Wallet } from 'lucide-react';
import type { Lang } from '../../types/ledger.ts';
import { formatText, useDict } from '../../i18n/translations.ts';
import { formatDate, formatShortDate } from '../../core/ledgerMath.ts';
import { AdminGatewayError } from '../../services/systemAdmin/adminGateway.ts';
import {
  buildChartDays,
  expectedLatestDateKey,
  fetchRecentUsageStats,
  recountUsageStats,
  weekOverWeek,
  type DailyUsageStats,
  type UsageMetric,
} from '../../services/systemAdmin/usageStats.ts';

interface UsageStatsCardProps {
  lang: Lang;
  /** Để test cố định "hôm nay". */
  nowMs?: number;
  /** Chỉ SUPER_ADMIN mới được chạy recount qua /api/admin. */
  canRecount?: boolean;
}

type LoadState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; stats: DailyUsageStats[]; expectedLatest: string };
type RecountNotice = 'cooldown' | 'notConfigured' | 'error' | null;

const METRICS: Array<{ key: UsageMetric; icon: React.ReactNode }> = [
  { key: 'users_total', icon: <Users className="w-3.5 h-3.5 text-sky-600" /> },
  { key: 'users_active_7d', icon: <Activity className="w-3.5 h-3.5 text-emerald-600" /> },
  { key: 'workspaces_total', icon: <Wallet className="w-3.5 h-3.5 text-amber-600" /> },
  { key: 'transactions_new', icon: <Receipt className="w-3.5 h-3.5 text-indigo-600" /> },
];

/** Khung "Tình hình sử dụng" ở mục Tổng quan của /ghost: 4 ô số và biểu đồ 30 ngày. */
export const UsageStatsCard: React.FC<UsageStatsCardProps> = ({ lang, nowMs, canRecount = true }) => {
  const t = useDict(lang).ghost;
  const u = t.usageStats;
  const [state, setState] = useState<LoadState>({ status: 'loading' });
  const [metric, setMetric] = useState<UsageMetric>('users_active_7d');
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [recounting, setRecounting] = useState(false);
  const [notice, setNotice] = useState<RecountNotice>(null);
  const numberFormat = useMemo(() => new Intl.NumberFormat(lang === 'vi' ? 'vi-VN' : 'en-US'), [lang]);

  const metricLabels: Record<UsageMetric, string> = {
    users_total: u.users,
    users_active_7d: u.active7d,
    workspaces_total: u.workspaces,
    transactions_new: u.transactionsYesterday,
  };

  const load = useCallback(async () => {
    setState({ status: 'loading' });
    try {
      const stats = await fetchRecentUsageStats();
      setState({ status: 'ready', stats, expectedLatest: expectedLatestDateKey(nowMs ?? Date.now()) });
    } catch {
      setState({ status: 'error' });
    }
  }, [nowMs]);

  useEffect(() => {
    void load();
  }, [load]);

  const recount = async () => {
    setRecounting(true);
    setNotice(null);
    try {
      await recountUsageStats();
      await load();
    } catch (error) {
      const code = error instanceof AdminGatewayError ? error.code : null;
      setNotice(code === 'COOLDOWN' ? 'cooldown' : code === 'ADMIN_NOT_CONFIGURED' ? 'notConfigured' : 'error');
    } finally {
      setRecounting(false);
    }
  };

  const stats = state.status === 'ready' ? state.stats : [];
  const latest = stats[0] ?? null;
  const isStale = state.status === 'ready' && latest !== null && latest.date < state.expectedLatest;
  const chartDays = latest ? buildChartDays(stats, latest.date) : [];
  const chartMax = Math.max(1, ...chartDays.map((day) => day.stats?.[metric] ?? 0));
  const selected = chartDays.find((day) => day.date === selectedDate) ?? null;
  const formatDelta = (delta: number) => (delta > 0 ? `+${numberFormat.format(delta)}` : numberFormat.format(delta));

  const noticeText: Record<Exclude<RecountNotice, null>, string> = {
    cooldown: u.cooldown,
    notConfigured: u.notConfigured,
    error: u.recountError,
  };

  return (
    <section
      className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs space-y-4"
      aria-busy={state.status === 'loading' || recounting}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2">
          <LineChart className="w-5 h-5 text-sky-600" />
          <h2 className="text-sm font-bold text-slate-900">{u.title}</h2>
        </div>
        {canRecount && (
          <button
            type="button"
            onClick={() => void recount()}
            disabled={recounting || state.status === 'loading'}
            className="h-9 px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${recounting ? 'animate-spin' : ''}`} />
            <span>{recounting ? u.recounting : u.recount}</span>
          </button>
        )}
      </div>

      {notice && (
        <p role="status" className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
          {noticeText[notice]}
        </p>
      )}

      {state.status === 'error' && (
        <div className="flex items-center justify-between gap-3 text-xs text-rose-800 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">
          <span>{t.loadError}</span>
          <button type="button" onClick={() => void load()} className="font-semibold underline">
            {t.retry}
          </button>
        </div>
      )}

      {state.status === 'ready' && !latest && <p className="text-xs text-slate-500">{u.empty}</p>}

      {isStale && latest && (
        <p className="text-xs text-slate-600">{formatText(u.stale, { date: formatDate(latest.date) })}</p>
      )}

      {latest && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {METRICS.map((item) => {
              const delta = weekOverWeek(stats, latest, item.key);
              const active = metric === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setMetric(item.key)}
                  className={`text-start rounded-xl border p-3 transition ${
                    active ? 'border-sky-300 bg-sky-50' : 'border-slate-100 bg-slate-50 hover:bg-slate-100'
                  }`}
                >
                  <span className="text-[11px] font-medium text-slate-500 flex items-center gap-1.5">
                    {item.icon}
                    <span>{metricLabels[item.key]}</span>
                  </span>
                  <span className="block mt-1 text-2xl font-bold text-slate-900 tabular-nums">
                    {numberFormat.format(latest[item.key])}
                  </span>
                  <span className="block mt-0.5 text-[11px] text-slate-500">
                    {delta === null ? u.noWeekCompare : formatText(u.vsLastWeek, { delta: formatDelta(delta) })}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="space-y-2">
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="text-xs font-semibold text-slate-700">
                {formatText(u.chartTitle, { metric: metricLabels[metric] })}
              </h3>
              <span className="text-[11px] text-slate-400">{u.chartHint}</span>
            </div>
            <div className="flex items-end gap-[3px] h-28 border-b border-slate-200">
              {chartDays.map((day) => {
                const value = day.stats?.[metric] ?? null;
                const heightPct = value === null ? 0 : Math.max(2, Math.round((value / chartMax) * 100));
                const label = formatText(u.barLabel, {
                  date: formatDate(day.date),
                  value: value === null ? u.dayMissing : numberFormat.format(value),
                });
                return (
                  <button
                    key={day.date}
                    type="button"
                    aria-label={label}
                    title={label}
                    aria-pressed={selectedDate === day.date}
                    onClick={() => setSelectedDate(day.date)}
                    className="flex-1 h-full flex items-end"
                  >
                    <span
                      className={`w-full rounded-t ${selectedDate === day.date ? 'bg-sky-600' : 'bg-sky-300'}`}
                      style={{ height: `${heightPct}%` }}
                    />
                  </button>
                );
              })}
            </div>
            <div className="flex justify-between text-[10px] text-slate-400 tabular-nums">
              <span>{formatShortDate(chartDays[0]?.date)}</span>
              <span>{formatShortDate(latest.date)}</span>
            </div>
          </div>

          {selected && (
            <div className="rounded-xl border border-slate-100 bg-slate-50 p-3 space-y-2">
              <h3 className="text-xs font-semibold text-slate-700">
                {formatText(u.dayTitle, { date: formatDate(selected.date) })}
              </h3>
              {selected.stats ? (
                <dl className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-1 text-xs">
                  {(
                    [
                      [u.users, selected.stats.users_total],
                      [u.usersNew, selected.stats.users_new],
                      [u.active1d, selected.stats.users_active_1d],
                      [u.active7d, selected.stats.users_active_7d],
                      [u.workspaces, selected.stats.workspaces_total],
                      [u.workspacesNew, selected.stats.workspaces_new],
                      [u.transactionsNew, selected.stats.transactions_new],
                      [u.errorsNew, selected.stats.errors_new],
                      [u.feedbackNew, selected.stats.feedback_new],
                      [u.aiQuestions, selected.stats.ai_questions],
                    ] as Array<[string, number]>
                  ).map(([label, value]) => (
                    <div key={label} className="flex justify-between gap-2">
                      <dt className="text-slate-500">{label}</dt>
                      <dd className="font-semibold text-slate-900 tabular-nums">{numberFormat.format(value)}</dd>
                    </div>
                  ))}
                </dl>
              ) : (
                <p className="text-xs text-slate-500">{u.dayMissing}</p>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
};
