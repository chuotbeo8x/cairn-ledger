import React, { useCallback, useEffect, useState } from 'react';
import { BarChart3, RefreshCw } from 'lucide-react';
import type { Lang } from '../../types/ledger.ts';
import { formatText, useDict } from '../../i18n/translations.ts';
import {
  fetchAiUsageToday,
  shortenUid,
  type AiUsageToday,
} from '../../services/systemAdmin/aiUsageStats.ts';

interface AiUsageTodayCardProps {
  lang: Lang;
  aiEnabled: boolean;
  dailyLimit: number;
  unlimitedUids: string[];
}

type LoadState = { status: 'loading' } | { status: 'error' } | { status: 'ready'; data: AiUsageToday };

/** Khung "Lượt dùng hôm nay" trong mục AI và thông báo của /ghost (chỉ đọc). */
export const AiUsageTodayCard: React.FC<AiUsageTodayCardProps> = ({
  lang,
  aiEnabled,
  dailyLimit,
  unlimitedUids,
}) => {
  const t = useDict(lang).ghost;
  const [state, setState] = useState<LoadState>({ status: 'loading' });
  const unlimitedKey = unlimitedUids.join(',');

  const load = useCallback(async () => {
    setState({ status: 'loading' });
    try {
      const data = await fetchAiUsageToday({
        dailyLimit,
        unlimitedUids: unlimitedKey ? unlimitedKey.split(',') : [],
      });
      setState({ status: 'ready', data });
    } catch {
      setState({ status: 'error' });
    }
  }, [dailyLimit, unlimitedKey]);

  useEffect(() => {
    void load();
  }, [load]);

  const loading = state.status === 'loading';
  const data = state.status === 'ready' ? state.data : null;

  return (
    <section
      className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs space-y-4"
      aria-busy={loading}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2">
          <BarChart3 className="w-5 h-5 text-sky-600 mt-0.5" />
          <div>
            <h2 className="text-sm font-bold text-slate-900">{t.aiUsage.title}</h2>
            <p className="text-[11px] text-slate-500">{t.aiUsage.dayNote}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="h-9 px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5 disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>{t.refresh}</span>
        </button>
      </div>

      {!aiEnabled && (
        <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
          {t.aiUsage.aiOffNote}
        </p>
      )}

      {state.status === 'error' && (
        <div className="flex items-center justify-between gap-3 text-xs text-rose-800 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">
          <span>{t.aiUsage.loadError}</span>
          <button type="button" onClick={() => void load()} className="font-semibold underline">
            {t.retry}
          </button>
        </div>
      )}

      {state.status !== 'error' && (
        <div className="grid grid-cols-3 gap-3">
          {[
            { label: t.aiUsage.totalQuestions, value: data?.totalQuestions },
            { label: t.aiUsage.askers, value: data?.askers },
            { label: t.aiUsage.hitLimit, value: data?.hitLimit },
          ].map((item) => (
            <div key={item.label} className="rounded-xl bg-slate-50 border border-slate-100 p-3">
              <div className="text-[11px] font-medium text-slate-500">{item.label}</div>
              <div className="mt-1 text-xl font-bold text-slate-900 tabular-nums">{item.value ?? '–'}</div>
            </div>
          ))}
        </div>
      )}

      {data && data.topAskers.length === 0 && (
        <p className="text-xs text-slate-500">{t.aiUsage.empty}</p>
      )}

      {data && data.topAskers.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-xs font-semibold text-slate-700">{t.aiUsage.topAskers}</h3>
          <ol className="divide-y divide-slate-100 border border-slate-100 rounded-xl">
            {data.topAskers.map((asker, index) => (
              <li key={asker.uid} className="flex items-center justify-between gap-3 px-3 py-2 text-xs">
                <span className="flex items-center gap-2 min-w-0">
                  <span className="w-5 text-slate-400 tabular-nums">{index + 1}</span>
                  <span className="font-mono text-slate-800 truncate" title={asker.uid}>
                    {shortenUid(asker.uid)}
                  </span>
                  {asker.isUnlimited && (
                    <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-semibold">
                      {t.aiUsage.unlimited}
                    </span>
                  )}
                </span>
                <span className="font-semibold text-slate-900 tabular-nums">
                  {formatText(t.aiUsage.questionsCount, { count: asker.count })}
                </span>
              </li>
            ))}
          </ol>
        </div>
      )}
    </section>
  );
};
