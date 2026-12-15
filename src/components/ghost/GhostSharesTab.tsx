import React, { useMemo } from 'react';
import { ExternalLink, Lock, Search, Trash2, Unlock } from 'lucide-react';
import type { Lang, PublicCycleProjection, WorkspaceInvite } from '../../types/ledger.ts';
import { formatAdminIsoShort } from '../../core/adminExport.ts';
import { normalizeSearchText } from '../../core/searchText.ts';
import { formatText, useDict } from '../../i18n/translations.ts';

interface GhostSharesTabProps {
  lang: Lang;
  canMutate: boolean;
  search: string;
  publicCycles: PublicCycleProjection[];
  invites: WorkspaceInvite[];
  loading: boolean;
  hasMorePublicCycles: boolean;
  hasMoreInvites: boolean;
  loadingMorePublicCycles: boolean;
  loadingMoreInvites: boolean;
  onChangeSearch: (val: string) => void;
  onLockSharing: (target: { workspaceId: string; name: string }) => void;
  onRevokePublicCycle: (publicToken: string) => void;
  onToggleInvite: (inv: WorkspaceInvite) => void;
  onDeleteInvite: (joinToken: string) => void;
  onLoadMorePublicCycles: () => void;
  onLoadMoreInvites: () => void;
}

export const GhostSharesTab: React.FC<GhostSharesTabProps> = ({
  lang,
  canMutate,
  search,
  publicCycles,
  invites,
  loading,
  hasMorePublicCycles,
  hasMoreInvites,
  loadingMorePublicCycles,
  loadingMoreInvites,
  onChangeSearch,
  onLockSharing,
  onRevokePublicCycle,
  onToggleInvite,
  onDeleteInvite,
  onLoadMorePublicCycles,
  onLoadMoreInvites,
}) => {
  const ghostDict = useDict(lang).ghost;
  const portal = ghostDict.portal;
  const s = portal.shares;
  const moderationText = ghostDict.moderation;

  const filteredPublicCycles = useMemo(() => {
    const q = normalizeSearchText(search);
    if (!q) return publicCycles;
    return publicCycles.filter((p) =>
      normalizeSearchText(`${p.public_token} ${p.workspace_name} ${p.workspace_id} ${p.cycle_name}`).includes(q),
    );
  }, [publicCycles, search]);

  const filteredInvites = useMemo(() => {
    const q = normalizeSearchText(search);
    if (!q) return invites;
    return invites.filter((inv) =>
      normalizeSearchText(`${inv.join_token} ${inv.workspace_name} ${inv.workspace_id}`).includes(q),
    );
  }, [invites, search]);

  return (
    <div className="space-y-5">
      <div className="relative">
        <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
        <input
          type="search"
          value={search}
          onChange={(e) => onChangeSearch(e.target.value)}
          placeholder={s.searchPlaceholder}
          className="w-full h-11 pl-10 pr-4 rounded-2xl bg-white border border-slate-200 text-sm"
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Public Cycles */}
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs flex flex-col">
          <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900">
              {formatText(s.publicCyclesTitle, { count: filteredPublicCycles.length })}
            </h2>
          </div>
          <div className="divide-y divide-slate-100 max-h-[500px] overflow-y-auto">
            {loading && publicCycles.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">{portal.loadingTab}</div>
            ) : (
              filteredPublicCycles.map((pc) => {
                const exposesBank = Boolean(pc.account_number && !pc.privacy_masked);
                return (
                  <div key={pc.public_token} className="p-4 flex items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-bold text-slate-900">{pc.workspace_name}</span>
                        <span className="text-[11px] text-slate-500">({pc.cycle_name})</span>
                        {pc.privacy_masked ? (
                          <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-semibold">
                            {s.maskedBadge}
                          </span>
                        ) : exposesBank ? (
                          <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-semibold">
                            {s.bankExposedBadge}
                          </span>
                        ) : null}
                      </div>
                      <div className="text-[11px] font-mono text-slate-500 truncate">
                        /p/{pc.public_token} · {formatText(s.updatedPrefix, { time: formatAdminIsoShort(pc.updated_at) })}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <a
                        href={`/p/${encodeURIComponent(pc.public_token)}`}
                        target="_blank"
                        rel="noreferrer"
                        aria-label={formatText(s.openLinkAria, { token: pc.public_token })}
                        className="h-8 w-8 rounded-lg border border-slate-200 hover:bg-slate-50 inline-flex items-center justify-center text-slate-600"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                      {canMutate && (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              onLockSharing({ workspaceId: pc.workspace_id, name: pc.workspace_name })
                            }
                            className="h-8 px-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700"
                          >
                            {moderationText.lockSharing}
                          </button>
                          <button
                            type="button"
                            onClick={() => onRevokePublicCycle(pc.public_token)}
                            className="h-8 px-2.5 rounded-lg bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-xs font-semibold"
                          >
                            {s.revokeBtn}
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })
            )}
            {!loading && filteredPublicCycles.length === 0 && (
              <div className="p-6 text-center text-xs text-slate-500">{s.publicEmpty}</div>
            )}
          </div>
          {hasMorePublicCycles && (
            <div className="px-4 py-3 border-t border-slate-100 bg-slate-50/50 flex justify-center mt-auto">
              <button
                type="button"
                onClick={onLoadMorePublicCycles}
                disabled={loadingMorePublicCycles}
                className="h-8 px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50 text-xs font-semibold text-slate-700"
              >
                {loadingMorePublicCycles ? portal.loadingMore : portal.loadMore}
              </button>
            </div>
          )}
        </div>

        {/* Workspace Invites */}
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs flex flex-col">
          <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900">
              {formatText(s.invitesTitle, { count: filteredInvites.length })}
            </h2>
          </div>
          <div className="divide-y divide-slate-100 max-h-[500px] overflow-y-auto">
            {loading && invites.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">{portal.loadingTab}</div>
            ) : (
              filteredInvites.map((inv) => (
                <div key={inv.join_token} className="p-4 flex items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs font-bold text-slate-900">{inv.workspace_name}</span>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                          inv.is_active
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-slate-200 text-slate-700'
                        }`}
                      >
                        {inv.is_active ? s.inviteOpen : s.inviteLocked}
                      </span>
                      <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                        {inv.default_role}
                      </span>
                    </div>
                    <div className="text-[11px] font-mono text-slate-500 truncate">
                      /join/{inv.join_token} · {formatText(s.inviterPrefix, { name: inv.inviter_name })}
                    </div>
                  </div>
                  {canMutate && (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          onLockSharing({ workspaceId: inv.workspace_id, name: inv.workspace_name })
                        }
                        className="h-8 px-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700"
                      >
                        {moderationText.lockSharing}
                      </button>
                      <button
                        type="button"
                        onClick={() => onToggleInvite(inv)}
                        className="h-8 px-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1"
                      >
                        {inv.is_active ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                        <span>{inv.is_active ? s.lockBtn : s.unlockBtn}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteInvite(inv.join_token)}
                        aria-label={formatText(s.deleteInviteAria, { token: inv.join_token })}
                        className="h-8 w-8 rounded-lg bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 inline-flex items-center justify-center"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
            {!loading && filteredInvites.length === 0 && (
              <div className="p-6 text-center text-xs text-slate-500">{s.invitesEmpty}</div>
            )}
          </div>
          {hasMoreInvites && (
            <div className="px-4 py-3 border-t border-slate-100 bg-slate-50/50 flex justify-center mt-auto">
              <button
                type="button"
                onClick={onLoadMoreInvites}
                disabled={loadingMoreInvites}
                className="h-8 px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50 text-xs font-semibold text-slate-700"
              >
                {loadingMoreInvites ? portal.loadingMore : portal.loadMore}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
