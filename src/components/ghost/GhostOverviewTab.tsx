import React from 'react';
import { Globe, KeyRound, MessageSquare, ShieldCheck, UploadCloud } from 'lucide-react';
import type { Lang } from '../../types/ledger.ts';
import type { SystemAdminRecord } from '../../services/systemAdminService.ts';
import { formatText, useDict } from '../../i18n/translations.ts';
import { SystemHealthCard } from './SystemHealthCard.tsx';
import { UsageStatsCard } from './UsageStatsCard.tsx';

interface GhostOverviewTabProps {
  lang: Lang;
  canMutate: boolean;
  healthReloadKey: number;
  admins: SystemAdminRecord[];
  pendingWorkspacesCount: number;
  publicCyclesCount: number | null;
  invitesCount: number | null;
  newFeedbackCount: number | null;
  totalFeedbackCount: number | null;
  errorLogsCount: number | null;
  aiEnabled: boolean;
}

export const GhostOverviewTab: React.FC<GhostOverviewTabProps> = ({
  lang,
  canMutate,
  healthReloadKey,
  admins,
  pendingWorkspacesCount,
  publicCyclesCount,
  invitesCount,
  newFeedbackCount,
  totalFeedbackCount,
  errorLogsCount,
  aiEnabled,
}) => {
  const o = useDict(lang).ghost.portal.overview;
  const sharesLoaded = publicCyclesCount !== null && invitesCount !== null;
  const feedbackLoaded = newFeedbackCount !== null && totalFeedbackCount !== null;

  return (
    <div className="space-y-6">
      <SystemHealthCard lang={lang} reloadKey={healthReloadKey} />

      <UsageStatsCard lang={lang} canRecount={canMutate} />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
          <div className="text-xs font-medium text-slate-500 flex items-center gap-1.5">
            <KeyRound className="w-3.5 h-3.5 text-sky-600" />
            <span>{o.systemAdmins}</span>
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900">
            {admins.filter((a) => a.active).length}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">{o.consoleConfigured}</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
          <div className="text-xs font-medium text-slate-500 flex items-center gap-1.5">
            <UploadCloud className="w-3.5 h-3.5 text-amber-600" />
            <span>{o.pendingWorkspaces}</span>
          </div>
          <div className="mt-2 text-2xl font-bold text-amber-700">{pendingWorkspacesCount}</div>
          <div className="mt-1 text-[11px] text-slate-500 font-mono">migrated_pending_claim == true</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
          <div className="text-xs font-medium text-slate-500 flex items-center gap-1.5">
            <Globe className="w-3.5 h-3.5 text-indigo-600" />
            <span>{o.sharesCount}</span>
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900">
            {sharesLoaded ? publicCyclesCount + invitesCount : '—'}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            {sharesLoaded
              ? formatText(o.sharesBreakdown, { cycles: publicCyclesCount, invites: invitesCount })
              : o.notLoadedHint}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
          <div className="text-xs font-medium text-slate-500 flex items-center gap-1.5">
            <MessageSquare className="w-3.5 h-3.5 text-emerald-600" />
            <span>{o.feedbackAndAi}</span>
          </div>
          <div className="mt-2 text-lg font-bold text-slate-900">
            {feedbackLoaded
              ? formatText(o.feedbackSummary, { newCount: newFeedbackCount, totalCount: totalFeedbackCount })
              : '—'}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            {formatText(o.aiAndErrors, {
              aiStatus: aiEnabled ? o.aiOn : o.aiOff,
              errorCount: errorLogsCount ?? '—',
            })}
          </div>
        </div>
      </div>

      {/* Zero-Access Privacy Architecture Card */}
      <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-5 flex items-start gap-3.5">
        <ShieldCheck className="w-6 h-6 text-emerald-700 shrink-0 mt-0.5" />
        <div className="space-y-1.5">
          <h2 className="text-sm font-bold text-emerald-950">{o.zeroAccessTitle}</h2>
          <p className="text-xs text-emerald-900 leading-relaxed">
            {o.zeroAccessBodyBefore}
            <strong>{o.zeroAccessBodyStrong}</strong>
            {o.zeroAccessBodyAfter}
          </p>
        </div>
      </div>

      {/* Console Setup & Admin Registry */}
      <div className="bg-gradient-to-br from-white via-sky-50/60 to-sky-50 text-slate-900 rounded-2xl p-4 sm:p-5 border border-sky-200/90 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2 text-xs font-bold text-brand-hover uppercase tracking-wider">
            <KeyRound className="w-3.5 h-3.5 shrink-0" />
            <span>{o.registryTitle}</span>
          </div>
          <p className="text-xs text-slate-700 leading-relaxed">
            {o.registryBodyBefore}
            <code className="px-1.5 py-0.5 rounded bg-sky-100/80 border border-sky-200/80 text-sky-900 font-mono">
              system_admins/{'{uid}'}
            </code>
            {o.registryBodyWith}
            <code className="px-1.5 py-0.5 rounded bg-emerald-100/80 border border-emerald-200/80 text-emerald-800 font-mono">
              active: true
            </code>
            ).
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {admins.map((a) => (
            <span
              key={a.uid}
              className={`px-2.5 py-1 rounded-xl text-[11px] font-mono font-medium border ${
                a.active
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-slate-100 border-slate-200 text-slate-500'
              }`}
            >
              {a.email || a.uid} · {a.role || 'SUPER_ADMIN'} ({a.active ? o.statusActive : o.statusOff})
            </span>
          ))}
        </div>
      </div>
    </div>
  );
};
