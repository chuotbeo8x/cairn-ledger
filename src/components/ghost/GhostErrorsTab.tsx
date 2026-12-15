import React, { useMemo, useState } from 'react';
import { Download, FileWarning, Layers, List, Trash2 } from 'lucide-react';
import type { Lang } from '../../types/ledger.ts';
import type { SystemErrorLogRecord } from '../../services/systemAdminService.ts';
import { formatAdminIsoShort, groupSystemErrorLogs } from '../../core/adminExport.ts';
import { formatText, useDict } from '../../i18n/translations.ts';

interface GhostErrorsTabProps {
  lang: Lang;
  canMutate: boolean;
  errorLogs: SystemErrorLogRecord[];
  sourceFilter: 'ALL' | SystemErrorLogRecord['source'];
  loading: boolean;
  hasMore: boolean;
  loadingMore: boolean;
  deletingBulk: boolean;
  onChangeSourceFilter: (val: 'ALL' | SystemErrorLogRecord['source']) => void;
  onDeleteOne: (id: string) => void;
  onBulkDelete: (ids: string[]) => Promise<boolean>;
  onLoadMore: () => void;
  onExportCsv: (rows: SystemErrorLogRecord[]) => void;
  onExportJson: (rows: SystemErrorLogRecord[]) => void;
}

export const GhostErrorsTab: React.FC<GhostErrorsTabProps> = ({
  lang,
  canMutate,
  errorLogs,
  sourceFilter,
  loading,
  hasMore,
  loadingMore,
  deletingBulk,
  onChangeSourceFilter,
  onDeleteOne,
  onBulkDelete,
  onLoadMore,
  onExportCsv,
  onExportJson,
}) => {
  const portal = useDict(lang).ghost.portal;
  const e = portal.errors;
  const [viewMode, setViewMode] = useState<'list' | 'grouped'>('list');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const filtered = useMemo(() => {
    if (sourceFilter === 'ALL') return errorLogs;
    return errorLogs.filter((log) => log.source === sourceFilter);
  }, [errorLogs, sourceFilter]);

  const grouped = useMemo(() => groupSystemErrorLogs(filtered), [filtered]);

  const visibleIdSet = useMemo(() => new Set(filtered.map((l) => l.id)), [filtered]);
  const visibleSelectedIds = useMemo(
    () => selectedIds.filter((id) => visibleIdSet.has(id)),
    [selectedIds, visibleIdSet],
  );
  const selectedSet = useMemo(() => new Set(visibleSelectedIds), [visibleSelectedIds]);

  const toggleSelection = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
  };

  const selectAllVisible = () => {
    setSelectedIds(filtered.map((l) => l.id));
  };

  const clearSelection = () => {
    setSelectedIds([]);
  };

  const handleDeleteSelected = async () => {
    if (visibleSelectedIds.length === 0) return;
    const deleted = await onBulkDelete(visibleSelectedIds);
    if (deleted) {
      setSelectedIds((prev) => prev.filter((id) => !selectedSet.has(id)));
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
      <div className="px-4 py-3 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <FileWarning className="w-4 h-4 text-rose-600" />
          <h2 className="text-sm font-bold text-slate-900">
            {formatText(e.title, { count: filtered.length })}
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={`h-7 px-2.5 rounded-md text-xs font-semibold inline-flex items-center gap-1 ${
                viewMode === 'list' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              <List className="w-3.5 h-3.5" />
              <span>{e.viewList}</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('grouped')}
              className={`h-7 px-2.5 rounded-md text-xs font-semibold inline-flex items-center gap-1 ${
                viewMode === 'grouped' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>{e.viewGrouped}</span>
            </button>
          </div>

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

          <select
            value={sourceFilter}
            onChange={(ev) =>
              onChangeSourceFilter(ev.target.value as 'ALL' | SystemErrorLogRecord['source'])
            }
            className="h-8 px-2.5 rounded-lg border border-slate-200 text-xs bg-white"
          >
            <option value="ALL">{e.sourceAll}</option>
            <option value="Firestore">Firestore</option>
            <option value="ErrorBoundary">ErrorBoundary</option>
            <option value="Runtime">Runtime</option>
            <option value="UnhandledRejection">UnhandledRejection</option>
          </select>
        </div>
      </div>

      {canMutate && viewMode === 'list' && filtered.length > 0 && (
        <div className="px-4 py-2 border-b border-slate-100 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs">
            <button
              type="button"
              onClick={selectAllVisible}
              className="font-semibold text-sky-700 hover:underline"
            >
              {e.selectAll}
            </button>
            <span className="text-slate-300">|</span>
            <button
              type="button"
              onClick={clearSelection}
              disabled={visibleSelectedIds.length === 0}
              className="font-semibold text-slate-600 hover:underline disabled:opacity-40"
            >
              {e.clearSelection}
            </button>
            <span className="text-slate-500">
              {formatText(e.selectedCount, { count: visibleSelectedIds.length })}
            </span>
          </div>
          {visibleSelectedIds.length > 0 && (
            <button
              type="button"
              disabled={deletingBulk}
              onClick={() => void handleDeleteSelected()}
              className="h-7 px-3 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>
                {deletingBulk
                  ? e.deletingSelected
                  : formatText(e.deleteSelected, { count: visibleSelectedIds.length })}
              </span>
            </button>
          )}
        </div>
      )}

      <div className="divide-y divide-slate-100 max-h-[560px] overflow-y-auto">
        {loading && errorLogs.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">{portal.loadingTab}</div>
        ) : viewMode === 'list' ? (
          filtered.map((log) => (
            <div key={log.id} className="p-4 flex items-start justify-between gap-3">
              <div className="flex items-start gap-3 min-w-0">
                {canMutate && (
                  <input
                    type="checkbox"
                    aria-label={log.id}
                    checked={selectedSet.has(log.id)}
                    onChange={() => toggleSelection(log.id)}
                    className="mt-1 rounded border-slate-300"
                  />
                )}
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-bold">
                      {log.source}
                    </span>
                    {log.code && (
                      <span className="text-[10px] font-mono bg-slate-100 text-slate-700 px-1.5 py-0.5 rounded">
                        {log.code}
                      </span>
                    )}
                    <span className="text-[11px] text-slate-500">
                      {formatAdminIsoShort(log.created_at)} · {log.route}
                    </span>
                  </div>
                  <p className="text-xs text-slate-800 break-words font-mono">{log.message}</p>
                  <div className="text-[10px] text-slate-400 font-mono">UID: {log.uid}</div>
                </div>
              </div>
              {canMutate && (
                <button
                  type="button"
                  onClick={() => onDeleteOne(log.id)}
                  aria-label={formatText(e.deleteAria, { id: log.id })}
                  className="h-8 w-8 rounded-lg border border-slate-200 hover:bg-rose-50 hover:text-rose-700 text-slate-500 inline-flex items-center justify-center shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          ))
        ) : (
          grouped.map((group) => (
            <div key={group.fingerprint} className="p-4 flex items-start justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-bold">
                    {group.source}
                  </span>
                  {group.code && (
                    <span className="text-[10px] font-mono bg-slate-100 text-slate-700 px-1.5 py-0.5 rounded">
                      {group.code}
                    </span>
                  )}
                  <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-bold">
                    {formatText(e.groupOccurrences, { count: group.count })}
                  </span>
                  <span className="px-2 py-0.5 rounded-full bg-sky-50 text-sky-800 text-[10px] font-semibold">
                    {formatText(e.groupUsers, { count: group.uniqueUids.length })}
                  </span>
                  <span className="text-[11px] text-slate-500">
                    {formatText(e.latestPrefix, { time: formatAdminIsoShort(group.latestAt) })} ·{' '}
                    {group.route}
                  </span>
                </div>
                <p className="text-xs text-slate-800 break-words font-mono">{group.message}</p>
              </div>
              {canMutate && (
                <button
                  type="button"
                  disabled={deletingBulk}
                  onClick={() => void onBulkDelete(group.ids)}
                  className="h-8 px-2.5 rounded-lg bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-xs font-semibold inline-flex items-center gap-1 shrink-0 disabled:opacity-50"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{formatText(e.deleteGroup, { count: group.ids.length })}</span>
                </button>
              )}
            </div>
          ))
        )}

        {!loading && filtered.length === 0 && (
          <div className="p-6 text-center text-xs text-slate-500">{e.empty}</div>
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
