import React from 'react';
import { UploadCloud } from 'lucide-react';
import type { Lang, Workspace } from '../../types/ledger.ts';
import { formatText, useDict } from '../../i18n/translations.ts';

interface GhostMigrationTabProps {
  lang: Lang;
  canMutate: boolean;
  pendingWorkspaces: Workspace[];
  editingWsId: string | null;
  editingEmails: string;
  editingPendingClaim: boolean;
  editingArchived: boolean;
  savingWsEdit: boolean;
  onOpenImport: () => void;
  onStartEdit: (ws: Workspace) => void;
  onCancelEdit: () => void;
  onChangeEmails: (val: string) => void;
  onChangePendingClaim: (val: boolean) => void;
  onChangeArchived: (val: boolean) => void;
  onSaveEdit: (wsId: string) => void;
}

export const GhostMigrationTab: React.FC<GhostMigrationTabProps> = ({
  lang,
  canMutate,
  pendingWorkspaces,
  editingWsId,
  editingEmails,
  editingPendingClaim,
  editingArchived,
  savingWsEdit,
  onOpenImport,
  onStartEdit,
  onCancelEdit,
  onChangeEmails,
  onChangePendingClaim,
  onChangeArchived,
  onSaveEdit,
}) => {
  const portal = useDict(lang).ghost.portal;
  const m = portal.migration;

  return (
    <div className="space-y-5">
      {!canMutate && (
        <p role="status" className="text-xs text-slate-700 bg-slate-100 border border-slate-200 rounded-2xl px-4 py-3">
          {portal.superAdminRequired}
        </p>
      )}

      <div className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-xs">
        <div className="space-y-1">
          <h2 className="text-base font-bold text-slate-900">{m.title}</h2>
          <p className="text-xs text-slate-600 leading-relaxed">{m.description}</p>
        </div>
        {canMutate && (
          <button
            type="button"
            onClick={onOpenImport}
            className="min-h-[42px] px-4 rounded-xl bg-brand hover:bg-brand-hover text-white text-xs font-bold inline-flex items-center justify-center gap-2 shrink-0 shadow-xs"
          >
            <UploadCloud className="w-4 h-4" />
            <span>{m.openImportBtn}</span>
          </button>
        )}
      </div>

      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
        <div className="px-4 py-3 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-900">
            {formatText(m.pendingTitle, { count: pendingWorkspaces.length })}
          </h3>
          <span className="text-[11px] text-slate-500">{m.pendingHint}</span>
        </div>

        <div className="divide-y divide-slate-100">
          {pendingWorkspaces.map((ws) => {
            const isEditing = canMutate && editingWsId === ws.id;
            return (
              <div key={ws.id} className="p-4 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-bold text-slate-900">{ws.name}</span>
                      <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-100 text-amber-800">
                        {m.statusWaiting}
                      </span>
                      {ws.archived && (
                        <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-slate-200 text-slate-700">
                          {m.statusArchived}
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-slate-500 font-mono">
                      {formatText(m.metaLine, {
                        id: ws.id,
                        uidsCount: ws.member_uids.length,
                        emails: (ws.member_emails || []).join(', ') || m.noneEmails,
                      })}
                    </div>
                  </div>

                  {canMutate && !isEditing && (
                    <button
                      type="button"
                      onClick={() => onStartEdit(ws)}
                      className="h-8 px-3 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700"
                    >
                      {m.editBtn}
                    </button>
                  )}
                </div>

                {isEditing && (
                  <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        {m.emailsLabel}
                      </label>
                      <textarea
                        rows={2}
                        value={editingEmails}
                        onChange={(e) => onChangeEmails(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-mono"
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-4 text-xs">
                      <label className="inline-flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={editingPendingClaim}
                          onChange={(e) => onChangePendingClaim(e.target.checked)}
                        />
                        <span>{m.keepPendingLabel}</span>
                      </label>
                      <label className="inline-flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={editingArchived}
                          onChange={(e) => onChangeArchived(e.target.checked)}
                        />
                        <span>{m.archiveLabel}</span>
                      </label>
                    </div>
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={onCancelEdit}
                        className="h-8 px-3 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-600"
                      >
                        {m.cancelBtn}
                      </button>
                      <button
                        type="button"
                        disabled={savingWsEdit}
                        onClick={() => onSaveEdit(ws.id)}
                        className="h-8 px-3.5 rounded-lg bg-brand hover:bg-brand-hover text-white text-xs font-semibold shadow-xs disabled:opacity-50"
                      >
                        {savingWsEdit ? m.savingBtn : m.saveBtn}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
          {pendingWorkspaces.length === 0 && (
            <div className="p-6 text-center text-xs text-slate-500">{m.empty}</div>
          )}
        </div>
      </div>
    </div>
  );
};
