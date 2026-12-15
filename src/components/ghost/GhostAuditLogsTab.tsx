import React, { useMemo, useState } from 'react';
import { Download, Search, ShieldCheck } from 'lucide-react';
import type { Lang } from '../../types/ledger.ts';
import type { SystemAdminLogRecord } from '../../services/systemAdminService.ts';
import { formatAdminIsoShort } from '../../core/adminExport.ts';
import { normalizeSearchText } from '../../core/searchText.ts';
import { formatText, useDict } from '../../i18n/translations.ts';

interface GhostAuditLogsTabProps {
  lang: Lang;
  logs: SystemAdminLogRecord[];
  loading: boolean;
  hasMore: boolean;
  loadingMore: boolean;
  onLoadMore: () => void;
  onExportCsv: (rows: SystemAdminLogRecord[]) => void;
  onExportJson: (rows: SystemAdminLogRecord[]) => void;
}

export const GhostAuditLogsTab: React.FC<GhostAuditLogsTabProps> = ({
  lang,
  logs,
  loading,
  hasMore,
  loadingMore,
  onLoadMore,
  onExportCsv,
  onExportJson,
}) => {
  const portal = useDict(lang).ghost.portal;
  const l = portal.logs;
  const [search, setSearch] = useState('');

  const filtered = useMemo(() => {
    const q = normalizeSearchText(search);
    if (!q) return logs;
    return logs.filter((log) =>
      normalizeSearchText(
        `${log.action} ${log.summary} ${log.actor_email} ${log.actor_uid} ${log.target_type}/${log.target_id}`,
      ).includes(q),
    );
  }, [logs, search]);

  return (
    <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
      <div className="px-4 py-3 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-emerald-600" />
          <h2 className="text-sm font-bold text-slate-900">
            {formatText(l.title, { count: filtered.length })}
          </h2>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] text-slate-500">{l.appendOnlyHint}</span>
          <button
            type="button"
            onClick={() => onExportCsv(filtered)}
            disabled={filtered.length === 0}
            className="h-8 px-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{portal.exportCsv}</span>
          </button>
          <button
            type="button"
            onClick={() => onExportJson(filtered)}
            disabled={filtered.length === 0}
            className="h-8 px-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{portal.exportJson}</span>
          </button>
        </div>
      </div>

      <div className="px-4 py-2.5 border-b border-slate-100 bg-slate-50/50">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={l.searchPlaceholder}
            className="w-full h-9 pl-9 pr-3 rounded-xl border border-slate-200 bg-white text-xs"
          />
        </div>
      </div>

      <div className="divide-y divide-slate-100 max-h-[560px] overflow-y-auto">
        {loading && logs.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">{portal.loadingTab}</div>
        ) : (
          filtered.map((log) => (
            <div key={log.id} className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="min-w-0 space-y-0.5">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="px-2 py-0.5 rounded-md bg-sky-50 border border-sky-200 text-brand-hover text-[10px] font-mono font-semibold">
                    {log.action}
                  </span>
                  <span className="text-xs font-semibold text-slate-800">{log.summary}</span>
                </div>
                <div className="text-[11px] text-slate-500 font-mono">
                  {formatText(l.actorPrefix, { actor: log.actor_email || log.actor_uid })} ·{' '}
                  {formatText(l.targetPrefix, { target: `${log.target_type}/${log.target_id}` })}
                </div>
              </div>
              <span className="text-[11px] text-slate-500 font-mono shrink-0">
                {formatAdminIsoShort(log.created_at)}
              </span>
            </div>
          ))
        )}
        {!loading && filtered.length === 0 && (
          <div className="p-6 text-center text-xs text-slate-500">{l.empty}</div>
        )}
      </div>

      {hasMore && (
        <div className="px-4 py-3 border-t border-slate-100 bg-slate-50/50 flex justify-center">
          <button
            type="button"
            onClick={onLoadMore}
            disabled={loadingMore}
            className="h-8 px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50 text-xs font-semibold text-slate-700"
          >
            {loadingMore ? portal.loadingMore : portal.loadMore}
          </button>
        </div>
      )}
    </div>
  );
};
