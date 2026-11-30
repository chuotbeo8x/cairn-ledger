import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  Building2,
  ChevronDown,
  Database,
  Plus,
  Search,
  Sparkles,
  Users,
  Wallet,
} from 'lucide-react';
import { Lang, Workspace, WorkspaceMode } from '../types/ledger.ts';
import { useDict } from '../i18n/translations.ts';

interface WorkspaceDirectoryViewProps {
  workspaces: Workspace[];
  userUid: string;
  lang: Lang;
  seeding: boolean;
  onSelectWorkspace: (workspaceId: string) => void;
  onCreateWorkspace: () => void;
  onImportDb: () => void;
  onSeedDemo: () => void;
}

function ModeIcon({ mode, className = 'w-5 h-5' }: { mode: WorkspaceMode; className?: string }) {
  if (mode === 'PERSONAL') return <Wallet className={className} />;
  if (mode === 'ORGANIZATION') return <Building2 className={className} />;
  return <Users className={className} />;
}

function modeAccent(mode: WorkspaceMode): { badge: string; iconBox: string } {
  if (mode === 'PERSONAL') {
    return {
      badge: 'bg-violet-50 text-violet-700 border-violet-200/80',
      iconBox: 'bg-violet-500/10 text-violet-600 border-violet-200/80',
    };
  }
  if (mode === 'ORGANIZATION') {
    return {
      badge: 'bg-amber-50 text-amber-800 border-amber-200/80',
      iconBox: 'bg-amber-500/10 text-amber-700 border-amber-200/80',
    };
  }
  return {
    badge: 'bg-sky-50 text-sky-700 border-sky-200/80',
    iconBox: 'bg-sky-500/10 text-sky-600 border-sky-200/80',
  };
}

export const WorkspaceDirectoryView: React.FC<WorkspaceDirectoryViewProps> = ({
  workspaces,
  userUid,
  lang,
  seeding,
  onSelectWorkspace,
  onCreateWorkspace,
  onImportDb,
  onSeedDemo,
}) => {
  const t = useDict(lang);
  const [query, setQuery] = useState('');
  const [modeFilter, setModeFilter] = useState<'ALL' | WorkspaceMode>('ALL');
  const [showAll, setShowAll] = useState(false);

  const sortedWorkspaces = useMemo(() => {
    let usageMap: Record<string, number> = {};
    try {
      const raw = localStorage.getItem('cairn_ws_usage_v1');
      if (raw) usageMap = JSON.parse(raw) as Record<string, number>;
    } catch {
      // ignore
    }
    return [...workspaces].sort((a, b) => {
      const ua = usageMap[a.id] || 0;
      const ub = usageMap[b.id] || 0;
      if (ub !== ua) return ub - ua;
      return (b.updated_at || '').localeCompare(a.updated_at || '');
    });
  }, [workspaces]);

  const filteredWorkspaces = useMemo(() => {
    const q = query.trim().toLowerCase();
    return sortedWorkspaces.filter((w) => {
      if (modeFilter !== 'ALL' && w.mode !== modeFilter) return false;
      if (!q) return true;
      return (
        w.name.toLowerCase().includes(q) ||
        w.base_currency.toLowerCase().includes(q) ||
        t.modes[w.mode].toLowerCase().includes(q)
      );
    });
  }, [sortedWorkspaces, query, modeFilter, t.modes]);

  const isFiltering = Boolean(query.trim()) || modeFilter !== 'ALL';
  const visibleWorkspaces = useMemo(() => {
    if (isFiltering || showAll) return filteredWorkspaces;
    return filteredWorkspaces.slice(0, 9);
  }, [filteredWorkspaces, isFiltering, showAll]);

  if (workspaces.length === 0) {
    return (
      <div className="max-w-xl mx-auto mt-8 bg-white border border-slate-200 rounded-3xl p-6 sm:p-8 text-center space-y-5 shadow-xs">
        <div className="w-14 h-14 rounded-2xl bg-sky-50/70 border border-slate-200/80 flex items-center justify-center mx-auto p-2.5">
          <img src="/assets/aistudio/logo-fundhub_9886d8fa.svg" alt="FundHub" className="w-full h-full object-contain" />
        </div>
        <div className="space-y-1.5">
          <div className="text-xs font-semibold uppercase tracking-wider text-sky-600">{t.tagline}</div>
          <h2 className="text-xl font-bold text-slate-900">
            {lang === 'vi' ? 'Chưa có Quỹ nào' : 'No Funds Yet'}
          </h2>
          <p className="text-sm text-slate-600">
            {lang === 'vi'
              ? 'Tạo quỹ mới, import từ cơ sở dữ liệu cũ, hoặc khởi tạo nhanh 3 không gian mẫu.'
              : 'Create a new fund, import from a legacy database, or seed 3 sample workspaces.'}
          </p>
        </div>
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-3">
          <button
            type="button"
            onClick={onCreateWorkspace}
            className="min-h-[48px] px-5 rounded-xl bg-brand text-white text-sm font-semibold hover:bg-brand-hover shadow-sm shadow-brand/20 inline-flex items-center justify-center gap-2"
          >
            <Plus className="w-4 h-4" />
            <span>{lang === 'vi' ? 'Tạo quỹ mới' : 'Create New Fund'}</span>
          </button>
          <button
            type="button"
            onClick={onImportDb}
            className="min-h-[48px] px-5 rounded-xl border border-blue-200 bg-blue-50 text-blue-800 text-sm font-semibold hover:bg-blue-100 inline-flex items-center justify-center gap-2"
          >
            <Database className="w-4 h-4" />
            <span>{lang === 'vi' ? 'Import dữ liệu cũ' : 'Import Legacy DB'}</span>
          </button>
          <button
            type="button"
            disabled={seeding}
            onClick={onSeedDemo}
            className="min-h-[48px] px-5 rounded-xl border border-slate-200 bg-white text-slate-700 text-sm font-semibold hover:bg-slate-50 inline-flex items-center justify-center gap-2 disabled:opacity-50"
          >
            <Sparkles className="w-4 h-4 text-emerald-600" />
            <span>{seeding ? t.seedingDemo : t.seedDemoBtn}</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 tracking-tight flex items-center gap-2.5">
            <span>{lang === 'vi' ? 'Danh sách các Quỹ' : 'Your Funds'}</span>
            <span className="px-2.5 py-0.5 rounded-full bg-slate-100 border border-slate-200 text-xs font-mono font-bold text-slate-700">
              {workspaces.length}
            </span>
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            {lang === 'vi'
              ? 'Chọn một quỹ để xem sổ cái chi tiết, hoặc tạo quỹ mới.'
              : 'Select a fund to view its ledger, or create a new fund.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onImportDb}
            className="min-h-[44px] px-4 rounded-xl border border-blue-200 bg-blue-50/80 hover:bg-blue-100 text-blue-700 text-xs sm:text-sm font-semibold inline-flex items-center gap-2 transition-colors"
          >
            <Database className="w-4 h-4" />
            <span>{lang === 'vi' ? 'Import DB cũ' : 'Import DB'}</span>
          </button>
          <button
            type="button"
            onClick={onCreateWorkspace}
            className="min-h-[44px] px-4 rounded-xl bg-brand hover:bg-brand-hover text-white text-xs sm:text-sm font-bold shadow-sm shadow-brand/25 inline-flex items-center gap-2 transition-all active:scale-[0.98]"
          >
            <Plus className="w-4 h-4 stroke-[2.5]" />
            <span>{lang === 'vi' ? 'Tạo quỹ mới' : 'Create New Fund'}</span>
          </button>
        </div>
      </div>

      {/* Search & Mode Filter */}
      {workspaces.length > 2 && (
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={lang === 'vi' ? 'Tìm nhanh theo tên quỹ...' : 'Search funds...'}
              className="w-full h-10 pl-10 pr-3.5 rounded-xl border border-slate-200 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-brand/25"
            />
          </div>
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            {(['ALL', 'GROUP', 'PERSONAL', 'ORGANIZATION'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setModeFilter(m)}
                className={`px-3 py-2 rounded-xl border text-xs font-semibold whitespace-nowrap shrink-0 transition-all ${
                  modeFilter === m
                    ? 'border-brand bg-sky-50 text-brand'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                {m === 'ALL' ? (lang === 'vi' ? 'Tất cả' : 'All') : t.modes[m]}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Funds Grid */}
      {filteredWorkspaces.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center text-sm text-slate-500">
          {lang === 'vi' ? 'Không tìm thấy quỹ nào phù hợp.' : 'No matching funds found.'}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {visibleWorkspaces.map((w) => {
              const accent = modeAccent(w.mode);
              const isOwner = w.owner_uid === userUid;
              return (
                <button
                  key={w.id}
                  type="button"
                  onClick={() => onSelectWorkspace(w.id)}
                  className="group bg-white border border-slate-200/90 hover:border-brand/50 rounded-2xl p-5 text-left flex flex-col justify-between gap-4 shadow-xs hover:shadow-md transition-all active:scale-[0.99]"
                >
                  <div className="space-y-3 w-full">
                    <div className="flex items-start justify-between gap-2">
                      <div className={`w-11 h-11 rounded-2xl border flex items-center justify-center shrink-0 ${accent.iconBox}`}>
                        <ModeIcon mode={w.mode} className="w-5 h-5" />
                      </div>
                      <div className="flex items-center gap-1.5 flex-wrap justify-end">
                        <span className={`px-2 py-0.5 rounded-full border text-[11px] font-semibold ${accent.badge}`}>
                          {t.modes[w.mode]}
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[11px] font-mono font-semibold">
                          {w.base_currency}
                        </span>
                      </div>
                    </div>

                    <div>
                      <h3 className="text-base font-bold text-slate-900 group-hover:text-brand transition-colors truncate">
                        {w.name}
                      </h3>
                      <p className="text-xs text-slate-500 mt-1 flex items-center gap-1.5">
                        <span>{isOwner ? (lang === 'vi' ? 'Chủ quỹ' : 'Owner') : (lang === 'vi' ? 'Thành viên' : 'Member')}</span>
                        <span>·</span>
                        <span>{w.member_uids.length} {lang === 'vi' ? 'tài khoản' : 'accounts'}</span>
                      </p>
                    </div>
                  </div>

                  <div className="w-full pt-3 border-t border-slate-100 flex items-center justify-between text-xs">
                    <span className="font-mono text-slate-400">
                      {w.updated_at ? w.updated_at.slice(0, 10) : ''}
                    </span>
                    <span className="font-bold text-brand inline-flex items-center gap-1 group-hover:translate-x-0.5 transition-transform">
                      <span>{lang === 'vi' ? 'Mở quỹ' : 'Open'}</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </span>
                  </div>
                </button>
              );
            })}
          </div>

          {!isFiltering && filteredWorkspaces.length > 9 && (
            <div className="flex justify-center pt-1">
              <button
                type="button"
                onClick={() => setShowAll((v) => !v)}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 hover:border-slate-300 text-xs font-bold text-slate-700 shadow-xs transition-all"
              >
                <span>
                  {showAll
                    ? lang === 'vi'
                      ? 'Thu gọn danh sách'
                      : 'Show fewer funds'
                    : lang === 'vi'
                      ? `Xem thêm (còn ${filteredWorkspaces.length - 9} quỹ)`
                      : `Show more (${filteredWorkspaces.length - 9} more)`}
                </span>
                <ChevronDown
                  className={`w-4 h-4 text-slate-500 transition-transform ${showAll ? 'rotate-180' : ''}`}
                />
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
};
