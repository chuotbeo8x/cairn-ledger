import React, { useCallback, useEffect, useState } from 'react';
import { Activity, AlertTriangle, CheckCircle2, RefreshCw } from 'lucide-react';
import type { Lang } from '../../types/ledger.ts';
import { formatText, useDict } from '../../i18n/translations.ts';
import { formatAdminIsoShort } from '../../core/adminExport.ts';
import {
  fetchSystemHealth,
  type SystemHealthReport,
} from '../../services/systemAdmin/systemHealth.ts';

interface SystemHealthCardProps {
  lang: Lang;
  reloadKey?: number;
}

type HealthState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; report: SystemHealthReport };

export const SystemHealthCard: React.FC<SystemHealthCardProps> = ({ lang, reloadKey = 0 }) => {
  const h = useDict(lang).ghost.health;
  const [state, setState] = useState<HealthState>({ status: 'loading' });

  const load = useCallback(async (_key?: number) => {
    setState({ status: 'loading' });
    try {
      const report = await fetchSystemHealth();
      setState({ status: 'ready', report });
    } catch {
      setState({ status: 'error' });
    }
  }, []);

  useEffect(() => {
    void load(reloadKey);
  }, [load, reloadKey]);

  const report = state.status === 'ready' ? state.report : null;
  const isHealthy = report?.status === 'healthy';

  return (
    <section
      className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs space-y-4"
      data-testid="system-health-card"
      aria-busy={state.status === 'loading'}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 flex-wrap">
          <Activity className="w-5 h-5 text-sky-600" />
          <h2 className="text-sm font-bold text-slate-900">{h.title}</h2>
          {report && (
            <span
              className={`px-2 py-0.5 rounded-full text-[11px] font-bold inline-flex items-center gap-1 ${
                isHealthy
                  ? 'bg-emerald-100 text-emerald-800'
                  : 'bg-rose-100 text-rose-800'
              }`}
            >
              {isHealthy ? (
                <CheckCircle2 className="w-3 h-3" />
              ) : (
                <AlertTriangle className="w-3 h-3" />
              )}
              <span>{isHealthy ? h.healthy : h.degraded}</span>
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          {report && (
            <span className="text-[11px] text-slate-500">
              {formatText(h.checkedAt, { time: formatAdminIsoShort(report.checkedAt) })}
            </span>
          )}
          <button
            type="button"
            onClick={() => void load(reloadKey)}
            disabled={state.status === 'loading'}
            className="h-8 px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${state.status === 'loading' ? 'animate-spin' : ''}`} />
            <span>{state.status === 'loading' ? h.checking : h.refresh}</span>
          </button>
        </div>
      </div>

      {state.status === 'error' && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 text-xs text-rose-800 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2"
        >
          <span>{h.loadError}</span>
          <button
            type="button"
            onClick={() => void load(reloadKey)}
            className="font-semibold underline shrink-0"
          >
            {h.refresh}
          </button>
        </div>
      )}

      {report && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3">
              <div className="text-[11px] text-slate-500">{h.statsDate}</div>
              <div className="mt-1 text-sm font-bold text-slate-900 font-mono">
                {report.latestStatsDate || '—'}
              </div>
              <div
                className={`mt-0.5 text-[11px] font-medium ${
                  report.statsFresh ? 'text-emerald-700' : 'text-amber-700'
                }`}
              >
                {report.statsFresh
                  ? h.statsFresh
                  : formatText(h.statsStale, { date: report.expectedStatsDate })}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3">
              <div className="text-[11px] text-slate-500">{h.errors24h}</div>
              <div className="mt-1 text-lg font-bold text-slate-900">{report.errorsLast24h}</div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3">
              <div className="text-[11px] text-slate-500">{h.newFeedback}</div>
              <div className="mt-1 text-lg font-bold text-slate-900">{report.newFeedbackCount}</div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3">
              <div className="text-[11px] text-slate-500">{h.activeLocks}</div>
              <div className="mt-1 text-lg font-bold text-slate-900">{report.activeLocksCount}</div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <span className="text-[11px] font-semibold text-slate-500 mr-1">{h.configFlags}:</span>
            {(
              [
                [h.aiFlag, report.aiConfigured],
                [h.pushFlag, report.pushConfigured],
                [h.cronFlag, report.cronConfigured],
                [h.webhookFlag, report.webhookConfigured],
              ] as const
            ).map(([label, ok]) => (
              <span
                key={label}
                className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
                  ok
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-slate-100 border-slate-200 text-slate-600'
                }`}
              >
                {label}: {ok ? h.configured : h.missing}
              </span>
            ))}
          </div>
        </>
      )}
    </section>
  );
};
