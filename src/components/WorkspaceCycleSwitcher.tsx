import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import {
  Building2,
  Calendar,
  Check,
  ChevronDown,
  ChevronsUpDown,
  LayoutGrid,
  Plus,
  Search,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { Cycle, Lang, Workspace, WorkspaceMode } from '../types/ledger.ts';
import { formatDate } from '../core/ledgerMath.ts';
import { useDict } from '../i18n/translations.ts';

interface WorkspaceCycleSwitcherProps {
  variant: 'sidebar' | 'mobile-header';
  workspaces: Workspace[];
  activeWorkspace: Workspace | undefined;
  cycles: Cycle[];
  activeCycle: Cycle | undefined;
  lang: Lang;
  onSelectWorkspace: (workspaceId: string) => void;
  onSelectCycle: (cycleId: string) => void;
  onViewAllWorkspaces?: () => void;
  onCreateWorkspace?: () => void;
  onOpenImportDb?: () => void;
}

function ModeIcon({ mode, className = 'w-4 h-4' }: { mode: WorkspaceMode; className?: string }) {
  if (mode === 'PERSONAL') return <Wallet className={className} />;
  if (mode === 'ORGANIZATION') return <Building2 className={className} />;
  return <Users className={className} />;
}

function modeBadgeStyle(mode: WorkspaceMode): string {
  if (mode === 'PERSONAL') return 'bg-violet-500/10 text-violet-600 border-violet-200/80';
  if (mode === 'ORGANIZATION') return 'bg-amber-500/10 text-amber-700 border-amber-200/80';
  return 'bg-sky-500/10 text-sky-600 border-sky-200/80';
}

function cycleStatusBadge(status: Cycle['status'], label: string) {
  const cls =
    status === 'OPEN'
      ? 'bg-emerald-50 text-emerald-700 border-emerald-200/80'
      : status === 'SETTLING'
        ? 'bg-amber-50 text-amber-700 border-amber-200/80'
        : 'bg-slate-100 text-slate-600 border-slate-200/80';

  const dotCls =
    status === 'OPEN'
      ? 'bg-emerald-500'
      : status === 'SETTLING'
        ? 'bg-amber-500'
        : 'bg-slate-400';

  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-semibold shrink-0 ${cls}`}>
      <span className={`w-1.5 h-1.5 rounded-full ${dotCls}`} />
      {label}
    </span>
  );
}

export const WorkspaceCycleSwitcher: React.FC<WorkspaceCycleSwitcherProps> = ({
  variant,
  workspaces,
  activeWorkspace,
  cycles,
  activeCycle,
  lang,
  onSelectWorkspace,
  onSelectCycle,
  onViewAllWorkspaces,
  onCreateWorkspace,
}) => {
  const t = useDict(lang);

  // Desktop popover states
  const [wsOpen, setWsOpen] = useState(false);
  const [cycleOpen, setCycleOpen] = useState(false);
  const [wsQuery, setWsQuery] = useState('');

  // Mobile unified bottom-sheet state
  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);
  const [mobileTab, setMobileTab] = useState<'workspace' | 'cycle'>('workspace');
  const [showAllMobileWs, setShowAllMobileWs] = useState(false);

  const recordWorkspaceUsage = (wsId: string) => {
    try {
      const raw = localStorage.getItem('cairn_ws_usage_v1');
      const map = raw ? (JSON.parse(raw) as Record<string, number>) : {};
      map[wsId] = (map[wsId] || 0) + 1;
      localStorage.setItem('cairn_ws_usage_v1', JSON.stringify(map));
    } catch {
      // ignore storage errors
    }
  };

  const wsRef = useRef<HTMLDivElement>(null);
  const cycleRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (wsOpen && wsRef.current && !wsRef.current.contains(e.target as Node)) {
        setWsOpen(false);
      }
      if (cycleOpen && cycleRef.current && !cycleRef.current.contains(e.target as Node)) {
        setCycleOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setWsOpen(false);
        setCycleOpen(false);
        setMobileSheetOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('keydown', handleKey);
    };
  }, [wsOpen, cycleOpen]);

  const sortedWorkspaces = useMemo(() => {
    let usageMap: Record<string, number> = {};
    try {
      const raw = localStorage.getItem('cairn_ws_usage_v1');
      if (raw) usageMap = JSON.parse(raw) as Record<string, number>;
    } catch {
      // ignore
    }
    return [...workspaces].sort((a, b) => {
      if (a.id === activeWorkspace?.id) return -1;
      if (b.id === activeWorkspace?.id) return 1;
      const ua = usageMap[a.id] || 0;
      const ub = usageMap[b.id] || 0;
      if (ub !== ua) return ub - ua;
      return (b.updated_at || '').localeCompare(a.updated_at || '');
    });
  }, [workspaces, activeWorkspace?.id]);

  const filteredWorkspaces = useMemo(() => {
    const q = wsQuery.trim().toLowerCase();
    if (!q) return sortedWorkspaces;
    return sortedWorkspaces.filter(
      (w) =>
        w.name.toLowerCase().includes(q) ||
        t.modes[w.mode].toLowerCase().includes(q) ||
        w.base_currency.toLowerCase().includes(q),
    );
  }, [sortedWorkspaces, wsQuery, t.modes]);

  const mobileVisibleWorkspaces = useMemo(() => {
    if (wsQuery.trim() || showAllMobileWs) return filteredWorkspaces;
    return filteredWorkspaces.slice(0, 3);
  }, [filteredWorkspaces, wsQuery, showAllMobileWs]);

  // Order cycles newest first so OPEN / latest month is at top
  const orderedCycles = useMemo(() => {
    return [...cycles].sort((a, b) => {
      if (a.status === 'OPEN' && b.status !== 'OPEN') return -1;
      if (b.status === 'OPEN' && a.status !== 'OPEN') return 1;
      return b.start_date.localeCompare(a.start_date);
    });
  }, [cycles]);

  // ==============================================================
  // VARIANT 1: MOBILE TOP HEADER PILL + SPRING BOTTOM SHEET
  // ==============================================================
  if (variant === 'mobile-header') {
    const mobileSheet = (
      <AnimatePresence>
        {mobileSheetOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={(e) => {
              if (e.target === e.currentTarget) setMobileSheetOpen(false);
            }}
            className="lg:hidden fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-end"
          >
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', stiffness: 380, damping: 36 }}
              className="w-full bg-white rounded-t-3xl border-t border-slate-200 shadow-2xl max-h-[85vh] flex flex-col overflow-hidden pb-[max(1.25rem,env(safe-area-inset-bottom))]"
            >
              {/* Drag handle + Header */}
              <div className="pt-2.5 pb-3 px-4 border-b border-slate-100">
                <div className="w-10 h-1 rounded-full bg-slate-200 mx-auto mb-3" />
                <div className="flex items-center justify-between gap-2">
                  <div className="flex bg-slate-100 p-1 rounded-xl gap-1">
                    <button
                      type="button"
                      onClick={() => setMobileTab('workspace')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                        mobileTab === 'workspace'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-500 hover:text-slate-700'
                      }`}
                    >
                      {lang === 'vi' ? `Chọn Quỹ (${workspaces.length})` : `Funds (${workspaces.length})`}
                    </button>
                    {cycles.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setMobileTab('cycle')}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                          mobileTab === 'cycle'
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-500 hover:text-slate-700'
                        }`}
                      >
                        {lang === 'vi' ? `Chu kỳ (${cycles.length})` : `Cycles (${cycles.length})`}
                      </button>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setMobileSheetOpen(false)}
                    className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center text-slate-500"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Body */}
              <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
                {mobileTab === 'workspace' ? (
                  <>
                    {/* Search input */}
                    <div className="relative">
                      <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={wsQuery}
                        onChange={(e) => setWsQuery(e.target.value)}
                        placeholder={lang === 'vi' ? 'Tìm nhanh tên quỹ...' : 'Search funds...'}
                        className="w-full h-10 pl-9 pr-8 rounded-xl bg-slate-50 border border-slate-200/90 text-xs font-medium text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-brand/25"
                      />
                      {wsQuery && (
                        <button
                          type="button"
                          onClick={() => setWsQuery('')}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-0.5"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>

                    {!wsQuery.trim() && !showAllMobileWs && workspaces.length > 3 && (
                      <div className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider px-0.5">
                        {lang === 'vi' ? 'Quỹ hay dùng nhất' : 'Most used'}
                      </div>
                    )}

                    {mobileVisibleWorkspaces.length === 0 ? (
                      <div className="py-6 text-center text-xs text-slate-400">
                        {lang === 'vi' ? 'Không tìm thấy quỹ phù hợp' : 'No matching funds'}
                      </div>
                    ) : (
                      mobileVisibleWorkspaces.map((w) => {
                        const isActive = w.id === activeWorkspace?.id;
                        return (
                          <button
                            key={w.id}
                            type="button"
                            onClick={() => {
                              recordWorkspaceUsage(w.id);
                              onSelectWorkspace(w.id);
                              setWsQuery('');
                              setMobileSheetOpen(false);
                            }}
                            className={`w-full p-3 rounded-2xl border flex items-center justify-between gap-3 text-left transition-all active:scale-[0.99] ${
                              isActive
                                ? 'border-brand/40 bg-sky-50/70 ring-2 ring-brand/15'
                                : 'border-slate-200/80 bg-white hover:bg-slate-50'
                            }`}
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <div className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${modeBadgeStyle(w.mode)}`}>
                                <ModeIcon mode={w.mode} className="w-5 h-5" />
                              </div>
                              <div className="min-w-0">
                                <div className="text-sm font-bold text-slate-900 truncate">{w.name}</div>
                                <div className="text-xs text-slate-500 flex items-center gap-1.5 mt-0.5">
                                  <span>{t.modes[w.mode]}</span>
                                  <span>·</span>
                                  <span className="font-mono">{w.base_currency}</span>
                                </div>
                              </div>
                            </div>
                            {isActive && (
                              <span className="w-6 h-6 rounded-full bg-brand text-white flex items-center justify-center shrink-0">
                                <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                              </span>
                            )}
                          </button>
                        );
                      })
                    )}

                    {!wsQuery.trim() && filteredWorkspaces.length > 3 && (
                      <button
                        type="button"
                        onClick={() => setShowAllMobileWs((v) => !v)}
                        className="w-full py-2.5 rounded-xl border border-dashed border-slate-300 bg-slate-50/70 hover:bg-slate-100 text-xs font-semibold text-slate-700 inline-flex items-center justify-center gap-1.5 transition-colors"
                      >
                        <span>
                          {showAllMobileWs
                            ? lang === 'vi'
                              ? 'Thu gọn danh sách'
                              : 'Show less'
                            : lang === 'vi'
                              ? `Xem tất cả (${filteredWorkspaces.length} quỹ)`
                              : `Show all (${filteredWorkspaces.length})`}
                        </span>
                        <ChevronDown
                          className={`w-3.5 h-3.5 transition-transform duration-150 ${
                            showAllMobileWs ? 'rotate-180' : ''
                          }`}
                        />
                      </button>
                    )}

                    {(onViewAllWorkspaces || onCreateWorkspace) && (
                      <div className="pt-2 grid grid-cols-2 gap-2">
                        {onViewAllWorkspaces && (
                          <button
                            type="button"
                            onClick={() => {
                              setMobileSheetOpen(false);
                              onViewAllWorkspaces();
                            }}
                            className="min-h-[44px] px-3 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-800 inline-flex items-center justify-center gap-1.5"
                          >
                            <LayoutGrid className="w-4 h-4" />
                            <span>{lang === 'vi' ? 'Tất cả Quỹ' : 'All Funds'}</span>
                          </button>
                        )}
                        {onCreateWorkspace && (
                          <button
                            type="button"
                            onClick={() => {
                              setMobileSheetOpen(false);
                              onCreateWorkspace();
                            }}
                            className="min-h-[44px] px-3 rounded-xl bg-brand hover:bg-brand-hover text-xs font-bold text-white inline-flex items-center justify-center gap-1.5 shadow-xs shadow-brand/20"
                          >
                            <Plus className="w-4 h-4 stroke-[2.5]" />
                            <span>{lang === 'vi' ? 'Tạo quỹ mới' : 'New Fund'}</span>
                          </button>
                        )}
                      </div>
                    )}
                  </>
                ) : (
                  orderedCycles.map((c) => {
                    const isActive = c.id === activeCycle?.id;
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => {
                          onSelectCycle(c.id);
                          setMobileSheetOpen(false);
                        }}
                        className={`w-full p-3 rounded-2xl border flex items-center justify-between gap-3 text-left transition-all active:scale-[0.99] ${
                          isActive
                            ? 'border-brand/40 bg-sky-50/70 ring-2 ring-brand/15'
                            : 'border-slate-200/80 bg-white hover:bg-slate-50'
                        }`}
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-bold text-slate-900 truncate">{c.name}</span>
                            {cycleStatusBadge(c.status, t.cycleStatuses[c.status])}
                          </div>
                          <div className="text-xs font-mono tabular-nums text-slate-500">
                            {c.code} · {formatDate(c.start_date)} → {c.end_date ? formatDate(c.end_date) : '...'}
                          </div>
                        </div>
                        {isActive && (
                          <span className="w-6 h-6 rounded-full bg-brand text-white flex items-center justify-center shrink-0">
                            <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                          </span>
                        )}
                      </button>
                    );
                  })
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    );

    return (
      <>
        <button
          type="button"
          onClick={() => {
            setMobileTab('workspace');
            setMobileSheetOpen(true);
          }}
          className="lg:hidden flex items-center gap-2 min-w-0 max-w-[185px] sm:max-w-[240px] pl-2 pr-2.5 py-1.5 rounded-xl bg-slate-100/80 hover:bg-slate-200/70 active:scale-[0.98] border border-slate-200/80 transition-all text-left"
        >
          {activeWorkspace ? (
            <span className={`w-6 h-6 rounded-lg border flex items-center justify-center shrink-0 ${modeBadgeStyle(activeWorkspace.mode)}`}>
              <ModeIcon mode={activeWorkspace.mode} className="w-3.5 h-3.5" />
            </span>
          ) : (
            <span className="w-6 h-6 rounded-lg bg-slate-200 flex items-center justify-center shrink-0">
              <Wallet className="w-3.5 h-3.5 text-slate-600" />
            </span>
          )}
          <div className="min-w-0 flex-1">
            <div className="text-xs font-bold text-slate-900 truncate leading-tight">
              {activeWorkspace?.name || 'FundHub'}
            </div>
            {activeCycle && (
              <div className="text-[10px] font-mono text-slate-500 truncate leading-tight flex items-center gap-1">
                <span className={`w-1.5 h-1.5 rounded-full ${activeCycle.status === 'OPEN' ? 'bg-emerald-500' : 'bg-slate-400'}`} />
                <span>{activeCycle.code}</span>
              </div>
            )}
          </div>
          <ChevronsUpDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
        </button>

        {typeof document !== 'undefined' ? createPortal(mobileSheet, document.body) : null}
      </>
    );
  }

  // ==============================================================
  // VARIANT 2: DESKTOP SIDEBAR POPOVERS
  // ==============================================================
  return (
    <div className="p-3 border-b border-slate-200/80 space-y-2">
      {/* Workspace Selector Card + Quick Actions */}
      <div ref={wsRef} className="relative">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              setCycleOpen(false);
              setWsOpen((v) => !v);
            }}
            className={`flex-1 min-w-0 p-2 rounded-xl border text-left flex items-center justify-between gap-2 transition-all ${
              wsOpen
                ? 'border-brand/50 bg-sky-50/50 ring-2 ring-brand/15'
                : 'border-slate-200/90 bg-slate-50/80 hover:bg-slate-100/80'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              {activeWorkspace ? (
                <span className={`w-7 h-7 rounded-lg border flex items-center justify-center shrink-0 ${modeBadgeStyle(activeWorkspace.mode)}`}>
                  <ModeIcon mode={activeWorkspace.mode} className="w-3.5 h-3.5" />
                </span>
              ) : (
                <span className="w-7 h-7 rounded-lg bg-slate-200 flex items-center justify-center shrink-0">
                  <Wallet className="w-3.5 h-3.5 text-slate-500" />
                </span>
              )}
              <div className="min-w-0">
                <div className="text-xs font-bold text-slate-900 truncate leading-tight">
                  {activeWorkspace?.name || (lang === 'vi' ? 'Chưa có quỹ' : 'No workspace')}
                </div>
                <div className="text-[10px] text-slate-500 truncate leading-tight mt-0.5">
                  {activeWorkspace
                    ? `${t.modes[activeWorkspace.mode]} · ${activeWorkspace.base_currency}`
                    : lang === 'vi'
                      ? 'Chọn quỹ'
                      : 'Select fund'}
                </div>
              </div>
            </div>
            <ChevronsUpDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          </button>
        </div>

        {/* Workspace Popover */}
        <AnimatePresence>
          {wsOpen && (
            <motion.div
              initial={{ opacity: 0, y: -6, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -4, scale: 0.97 }}
              transition={{ duration: 0.15, ease: [0.16, 1, 0.3, 1] }}
              className="absolute left-0 right-0 mt-1.5 z-40 bg-white rounded-2xl border border-slate-200/90 shadow-xl overflow-hidden"
            >
              {workspaces.length > 4 && (
                <div className="p-2 border-b border-slate-100">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={wsQuery}
                      onChange={(e) => setWsQuery(e.target.value)}
                      placeholder={lang === 'vi' ? 'Tìm nhanh quỹ...' : 'Filter funds...'}
                      className="w-full h-8 pl-8 pr-2.5 rounded-lg bg-slate-50 border border-slate-200/80 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-brand/25"
                      autoFocus
                    />
                  </div>
                </div>
              )}

              <div className="max-h-64 overflow-y-auto p-1.5 space-y-0.5">
                {filteredWorkspaces.length === 0 ? (
                  <div className="py-6 text-center text-xs text-slate-400">
                    {lang === 'vi' ? 'Không tìm thấy quỹ phù hợp' : 'No matching workspace'}
                  </div>
                ) : (
                  filteredWorkspaces.map((w) => {
                    const isActive = w.id === activeWorkspace?.id;
                    return (
                      <button
                        key={w.id}
                        type="button"
                        onClick={() => {
                          recordWorkspaceUsage(w.id);
                          onSelectWorkspace(w.id);
                          setWsOpen(false);
                          setWsQuery('');
                        }}
                        className={`w-full px-2.5 py-2 rounded-xl flex items-center justify-between gap-2 text-left transition-colors ${
                          isActive ? 'bg-sky-50 text-slate-900' : 'hover:bg-slate-50 text-slate-700'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className={`w-7 h-7 rounded-lg border flex items-center justify-center shrink-0 ${modeBadgeStyle(w.mode)}`}>
                            <ModeIcon mode={w.mode} className="w-3.5 h-3.5" />
                          </span>
                          <div className="min-w-0">
                            <div className="text-xs font-bold truncate">{w.name}</div>
                            <div className="text-[10px] text-slate-500">
                              {t.modes[w.mode]} · <span className="font-mono">{w.base_currency}</span>
                            </div>
                          </div>
                        </div>
                        {isActive && <Check className="w-3.5 h-3.5 text-brand shrink-0 stroke-[2.5]" />}
                      </button>
                    );
                  })
                )}
              </div>

              {(onViewAllWorkspaces || onCreateWorkspace) && (
                <div className="p-1.5 border-t border-slate-100 bg-slate-50/70 flex items-center gap-1.5">
                  {onViewAllWorkspaces && (
                    <button
                      type="button"
                      onClick={() => {
                        setWsOpen(false);
                        onViewAllWorkspaces();
                      }}
                      className="flex-1 h-8 px-2 rounded-lg text-[11px] font-semibold text-slate-700 hover:bg-white border border-transparent hover:border-slate-200 inline-flex items-center justify-center gap-1 transition-colors"
                    >
                      <LayoutGrid className="w-3.5 h-3.5 text-slate-500" />
                      <span>{lang === 'vi' ? 'Tất cả quỹ' : 'All funds'}</span>
                    </button>
                  )}
                  {onCreateWorkspace && (
                    <button
                      type="button"
                      onClick={() => {
                        setWsOpen(false);
                        onCreateWorkspace();
                      }}
                      className="flex-1 h-8 px-2 rounded-lg bg-brand hover:bg-brand-hover text-[11px] font-bold text-white inline-flex items-center justify-center gap-1 transition-colors"
                    >
                      <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
                      <span>{lang === 'vi' ? 'Tạo quỹ mới' : 'New fund'}</span>
                    </button>
                  )}
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Cycle Selector Pill */}
      {cycles.length > 0 && (
        <div ref={cycleRef} className="relative">
          <button
            type="button"
            onClick={() => {
              setWsOpen(false);
              setCycleOpen((v) => !v);
            }}
            className={`w-full px-2.5 py-2 rounded-xl border text-left flex items-center justify-between gap-2 transition-all ${
              cycleOpen
                ? 'border-brand/50 bg-sky-50/40 ring-2 ring-brand/15'
                : 'border-slate-200/80 bg-white hover:bg-slate-50/80'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span className="text-xs font-semibold text-slate-800 truncate">
                {activeCycle?.name || '...'}
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {activeCycle && cycleStatusBadge(activeCycle.status, t.cycleStatuses[activeCycle.status])}
              <ChevronDown
                className={`w-3.5 h-3.5 text-slate-400 transition-transform duration-150 ${
                  cycleOpen ? 'rotate-180' : ''
                }`}
              />
            </div>
          </button>

          {/* Cycle Popover */}
          <AnimatePresence>
            {cycleOpen && (
              <motion.div
                initial={{ opacity: 0, y: -6, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -4, scale: 0.97 }}
                transition={{ duration: 0.15, ease: [0.16, 1, 0.3, 1] }}
                className="absolute left-0 right-0 mt-1.5 z-40 bg-white rounded-2xl border border-slate-200/90 shadow-xl overflow-hidden"
              >
                <div className="px-3 py-2 border-b border-slate-100 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  {lang === 'vi' ? 'Chọn chu kỳ quyết toán' : 'Select Cycle'}
                </div>
                <div className="max-h-60 overflow-y-auto p-1.5 space-y-0.5">
                  {orderedCycles.map((c) => {
                    const isActive = c.id === activeCycle?.id;
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => {
                          onSelectCycle(c.id);
                          setCycleOpen(false);
                        }}
                        className={`w-full px-2.5 py-2 rounded-xl flex items-center justify-between gap-2 text-left transition-colors ${
                          isActive ? 'bg-sky-50 text-slate-900' : 'hover:bg-slate-50 text-slate-700'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs font-semibold truncate">{c.name}</span>
                          </div>
                          <div className="text-[10px] font-mono tabular-nums text-slate-400 mt-0.5">
                            {c.code} · {formatDate(c.start_date)}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {cycleStatusBadge(c.status, t.cycleStatuses[c.status])}
                          {isActive && <Check className="w-3.5 h-3.5 text-brand stroke-[2.5]" />}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}
    </div>
  );
};
