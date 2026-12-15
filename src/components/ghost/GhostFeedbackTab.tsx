import React from 'react';
import { Download, LifeBuoy, MessageSquare, Trash2 } from 'lucide-react';
import type { Lang } from '../../types/ledger.ts';
import type {
  SystemFeedbackRecord,
  SystemFeedbackStatus,
} from '../../services/systemAdminService.ts';
import { formatAdminIsoShort } from '../../core/adminExport.ts';
import { formatText, useDict } from '../../i18n/translations.ts';

interface GhostFeedbackTabProps {
  lang: Lang;
  canMutate: boolean;
  feedbacks: SystemFeedbackRecord[];
  statusFilter: 'ALL' | SystemFeedbackStatus;
  notesDraft: Record<string, string>;
  loading: boolean;
  hasMore: boolean;
  loadingMore: boolean;
  onChangeFilter: (next: 'ALL' | SystemFeedbackStatus) => void;
  onChangeNote: (id: string, note: string) => void;
  onUpdateStatus: (fb: SystemFeedbackRecord, status: SystemFeedbackStatus) => void;
  onDelete: (id: string) => void;
  onViewSender: (feedbackId: string) => void;
  onLoadMore: () => void;
  onExportCsv: (rows: SystemFeedbackRecord[]) => void;
  onExportJson: (rows: SystemFeedbackRecord[]) => void;
}

export const GhostFeedbackTab: React.FC<GhostFeedbackTabProps> = ({
  lang,
  canMutate,
  feedbacks,
  statusFilter,
  notesDraft,
  loading,
  hasMore,
  loadingMore,
  onChangeFilter,
  onChangeNote,
  onUpdateStatus,
  onDelete,
  onViewSender,
  onLoadMore,
  onExportCsv,
  onExportJson,
}) => {
  const dict = useDict(lang).ghost;
  const portal = dict.portal;
  const f = portal.feedback;
  const supportText = dict.support;

  const filtered =
    statusFilter === 'ALL' ? feedbacks : feedbacks.filter((item) => item.status === statusFilter);

  return (
    <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
      <div className="px-4 py-3 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <MessageSquare className="w-4 h-4 text-sky-600" />
          <h2 className="text-sm font-bold text-slate-900">
            {formatText(f.title, { count: filtered.length })}
          </h2>
        </div>
        <div className="flex flex-wrap items-center gap-2">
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
            value={statusFilter}
            onChange={(e) => onChangeFilter(e.target.value as 'ALL' | SystemFeedbackStatus)}
            className="h-8 px-2.5 rounded-lg border border-slate-200 text-xs bg-white"
          >
            <option value="ALL">{f.filterAll}</option>
            <option value="NEW">{f.filterNew}</option>
            <option value="REVIEWED">{f.filterReviewed}</option>
            <option value="RESOLVED">{f.filterResolved}</option>
          </select>
        </div>
      </div>

      <div className="divide-y divide-slate-100 max-h-[620px] overflow-y-auto">
        {loading && feedbacks.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">{portal.loadingTab}</div>
        ) : (
          filtered.map((fb) => (
            <div key={fb.id} className="p-4 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="px-2 py-0.5 rounded bg-sky-50 border border-sky-200 text-sky-800 text-[10px] font-bold">
                      {fb.category}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                        fb.status === 'NEW'
                          ? 'bg-amber-100 text-amber-800'
                          : fb.status === 'REVIEWED'
                            ? 'bg-indigo-100 text-indigo-800'
                            : 'bg-emerald-100 text-emerald-800'
                      }`}
                    >
                      {fb.status}
                    </span>
                    <span className="text-[11px] text-slate-500">
                      {formatAdminIsoShort(fb.created_at)}
                    </span>
                  </div>
                  <p className="text-sm text-slate-900 whitespace-pre-wrap break-words">{fb.message}</p>
                  <div className="text-[11px] text-slate-500 font-mono">
                    UID: {fb.uid}
                    {fb.contact ? ` · ${formatText(f.contactPrefix, { contact: fb.contact })}` : ''}
                  </div>
                  {fb.uid && (
                    <button
                      type="button"
                      onClick={() => onViewSender(fb.id)}
                      className="h-7 px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-semibold text-sky-700 inline-flex items-center gap-1"
                    >
                      <LifeBuoy className="w-3 h-3" />
                      <span>{supportText.viewSender}</span>
                    </button>
                  )}
                </div>
              </div>

              {fb.diagnostic_summary && (
                <pre className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-slate-800 text-[11px] font-mono whitespace-pre-wrap break-words overflow-x-auto">
                  {fb.diagnostic_summary}
                </pre>
              )}

              <div className="flex flex-col sm:flex-row sm:items-center gap-2 pt-1">
                <input
                  type="text"
                  maxLength={500}
                  value={notesDraft[fb.id] ?? ''}
                  onChange={(e) => onChangeNote(fb.id, e.target.value)}
                  placeholder={f.notePlaceholder}
                  className="flex-1 h-8 px-2.5 rounded-lg border border-slate-200 text-xs"
                />
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => onUpdateStatus(fb, 'REVIEWED')}
                    className="h-8 px-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700"
                  >
                    {f.markReviewed}
                  </button>
                  <button
                    type="button"
                    onClick={() => onUpdateStatus(fb, 'RESOLVED')}
                    className="h-8 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
                  >
                    {f.markResolved}
                  </button>
                  {canMutate && (
                    <button
                      type="button"
                      onClick={() => onDelete(fb.id)}
                      aria-label={formatText(f.deleteAria, { id: fb.id })}
                      className="h-8 w-8 rounded-lg bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 inline-flex items-center justify-center"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))
        )}
        {!loading && filtered.length === 0 && (
          <div className="p-6 text-center text-xs text-slate-500">{f.empty}</div>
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
