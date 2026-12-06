import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import {
  Building2,
  Calendar,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsUpDown,
  LayoutGrid,
  Plus,
  RotateCcw,
  Search,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { Cycle, Lang, Workspace, WorkspaceMode } from '../types/ledger.ts';
import { useDict } from '../i18n/translations.ts';
import { normalizeSearchText } from '../core/searchText.ts';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock.ts';
import { useEscapeKey } from '../hooks/useEscapeKey.ts';
import {
  getBottomSheetPanelMaxHeight,
  useVisualViewport,
} from '../hooks/useVisualViewport.ts';

interface WorkspaceCycleSwitcherProps {
  variant: 'sidebar' | 'mobile-header';
  workspaces: Workspace[];
  activeWorkspace: Workspace | undefined;
  cycles: Cycle[];
  activeCycle: Cycle | undefined;
  isCyclePageActive?: boolean;
  lang: Lang;
  onSelectWorkspace: (workspaceId: string) => void;
  onSelectCycle: (cycleId: string) => void;
  onOpenCycleHistory?: () => void;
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
  if (mode === 'PERSONAL') return 'bg-violet-500/12 text-violet-700 border-violet-200/90';
  if (mode === 'ORGANIZATION') return 'bg-amber-500/14 text-amber-800 border-amber-300/80';
  return 'bg-sky-500/12 text-[#0066CC] border-sky-200/90';
}

function modeTriggerSurface(mode: WorkspaceMode): string {
  if (mode === 'PERSONAL') return 'bg-violet-50/70 hover:bg-violet-100/70 border-violet-200/85';
  if (mode === 'ORGANIZATION') return 'bg-amber-50/70 hover:bg-amber-100/70 border-amber-300/75';
  return 'bg-sky-50/65 hover:bg-sky-100/65 border-sky-200/85';
}

function modeTextTone(mode: WorkspaceMode): string {
  if (mode === 'PERSONAL') return 'text-violet-700';
  if (mode === 'ORGANIZATION') return 'text-amber-800';
  return 'text-[#0066CC]';
}

function modeShortLabel(mode: WorkspaceMode, lang: Lang): string {
  if (mode === 'PERSONAL') return lang === 'vi' ? 'Cá nhân' : 'Personal';
  if (mode === 'ORGANIZATION') return lang === 'vi' ? 'Tổ chức' : 'Org';
  return lang === 'vi' ? 'Nhóm' : 'Group';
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
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11px] font-semibold shrink-0 ${cls}`}>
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
  isCyclePageActive = false,
  lang,
  onSelectWorkspace,
  onSelectCycle,
  onOpenCycleHistory,
  onViewAllWorkspaces,
  onCreateWorkspace,
}) => {
  const t = useDict(lang);

  // Desktop popover states
  const [wsOpen, setWsOpen] = useState(false);
  const [wsQuery, setWsQuery] = useState('');

  // Mobile unified bottom-sheet state
  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);
  const [showAllMobileWs, setShowAllMobileWs] = useState(false);
  const closeMobileSheet = () => {
    setMobileSheetOpen(false);
    setWsQuery('');
    setShowAllMobileWs(false);
  };
  useBodyScrollLock(variant === 'mobile-header' && mobileSheetOpen);
  const vp = useVisualViewport(variant === 'mobile-header' && mobileSheetOpen);
  useEscapeKey(
    wsOpen || (variant === 'mobile-header' && mobileSheetOpen),
    () => {
      setWsOpen(false);
      closeMobileSheet();
    },
  );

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

  useEffect(() => {
    if (!wsOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (wsRef.current && !wsRef.current.contains(e.target as Node)) {
        setWsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [wsOpen]);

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
    const q = normalizeSearchText(wsQuery);
    if (!q) return sortedWorkspaces;
    return sortedWorkspaces.filter(
      (w) =>
        normalizeSearchText(w.name).includes(q) ||
        normalizeSearchText(t.modes[w.mode]).includes(q) ||
        normalizeSearchText(w.base_currency).includes(q),
    );
  }, [sortedWorkspaces, wsQuery, t.modes]);

  const isMobileSearching = vp.isKeyboardOpen || Boolean(wsQuery.trim());

  const mobileVisibleWorkspaces = useMemo(() => {
    if (wsQuery.trim() || showAllMobileWs || vp.isKeyboardOpen) return filteredWorkspaces;
    return filteredWorkspaces.slice(0, 3);
  }, [filteredWorkspaces, wsQuery, showAllMobileWs, vp.isKeyboardOpen]);

  const openCycle = useMemo(
    () => cycles.find((c) => c.status === 'OPEN'),
    [cycles],
  );

  // ==============================================================
  // VARIANT 1: MOBILE TOP HEADER PILL + SPRING BOTTOM SHEET
  // ==============================================================
  if (variant === 'mobile-header') {
    const sheetMaxHeight = getBottomSheetPanelMaxHeight(vp, 16);
    const mobileSheetStyle: React.CSSProperties = {
      contain: 'layout style paint',
      ...(vp.keyboardInset > 0 ? { bottom: `${vp.keyboardInset}px` } : {}),
      ...(sheetMaxHeight ? { height: sheetMaxHeight, maxHeight: sheetMaxHeight } : {}),
    };

    const mobileSheet = (
      <AnimatePresence>
        {mobileSheetOpen && (
          <motion.div
            key="ws-switcher-backdrop"
            aria-hidden="true"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18, ease: 'easeOut' }}
            onClick={closeMobileSheet}
            className="lg:hidden fixed inset-0 z-50 bg-slate-950/45 will-change-[opacity]"
          />
        )}
        {mobileSheetOpen && (
          <motion.div
            key="ws-switcher-sheet"
            role="dialog"
            aria-modal="true"
            aria-label={lang === 'vi' ? 'Chuyển Quỹ' : 'Switch Fund'}
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            transition={{ duration: 0.24, ease: [0.32, 0.72, 0, 1] }}
            style={mobileSheetStyle}
            className="lg:hidden fixed inset-x-0 bottom-0 z-50 w-full bg-white rounded-t-3xl border-t border-slate-200 shadow-2xl max-h-[85dvh] flex flex-col overflow-hidden will-change-transform transform-gpu"
          >
              {/* Drag handle + Header */}
              <div className="pt-2.5 pb-3 px-4 border-b border-slate-100 shrink-0">
                <div className="w-10 h-1 rounded-full bg-slate-200 mx-auto mb-2.5" />
                <div className="flex items-center justify-between gap-2">
                  <div className="text-sm font-bold text-slate-900">
                    {lang === 'vi' ? `Chuyển Quỹ (${workspaces.length})` : `Switch Fund (${workspaces.length})`}
                  </div>
                  <button
                    type="button"
                    onClick={closeMobileSheet}
                    aria-label={lang === 'vi' ? 'Đóng' : 'Close'}
                    className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200/80 flex items-center justify-center text-slate-500 transition-colors"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Active Cycle Entry Card (hidden while searching/keyboard open to keep search results spacious) */}
              {cycles.length > 0 && activeCycle && !isMobileSearching && (
                <div className="px-4 pt-3 pb-2.5 border-b border-slate-100 shrink-0 space-y-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      closeMobileSheet();
                      onOpenCycleHistory?.();
                    }}
                    className="w-full p-2.5 rounded-2xl border border-slate-200 bg-slate-50/80 hover:bg-slate-100/80 flex items-center justify-between gap-3 text-left transition-colors"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="w-8 h-8 rounded-xl bg-white border border-slate-200 flex items-center justify-center text-slate-600 shrink-0">
                        <Calendar className="w-4 h-4" />
                      </span>
                      <div className="min-w-0">
                        <div className="text-[11px] font-medium text-slate-500">
                          {lang === 'vi'
                            ? `Kỳ quỹ đang xem · ${cycles.length} kỳ`
                            : `Active Cycle · ${cycles.length} total`}
                        </div>
                        <div className="text-xs font-semibold text-slate-900 truncate mt-0.5">
                          {activeCycle.name}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {cycleStatusBadge(activeCycle.status, t.cycleStatuses[activeCycle.status])}
                      <ChevronRight className="w-4 h-4 text-slate-400" />
                    </div>
                  </button>

                  {activeCycle.status !== 'OPEN' && openCycle && openCycle.id !== activeCycle.id && (
                    <button
                      type="button"
                      onClick={() => {
                        onSelectCycle(openCycle.id);
                        closeMobileSheet();
                      }}
                      className="w-full py-2 px-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>
                        {lang === 'vi'
                          ? `Quay về kỳ đang mở (${openCycle.name})`
                          : `Back to open cycle (${openCycle.name})`}
                      </span>
                    </button>
                  )}
                </div>
              )}

              {/* Pinned Search input (only shown when > 3 funds) */}
              {workspaces.length > 3 && (
                <div className="px-4 pt-3 pb-2 border-b border-slate-100/80 bg-white shrink-0">
                  <div className="relative">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      enterKeyHint="search"
                      autoComplete="off"
                      autoCorrect="off"
                      spellCheck={false}
                      value={wsQuery}
                      onFocus={() => vp.scheduleSync()}
                      onBlur={() => vp.scheduleSync()}
                      onChange={(e) => setWsQuery(e.target.value)}
                      placeholder={lang === 'vi' ? 'Tìm nhanh tên quỹ...' : 'Search funds...'}
                      className="w-full h-10 pl-9 pr-9 rounded-xl bg-slate-50 border border-slate-200/90 text-xs font-medium text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand/25 focus:border-brand"
                    />
                    {wsQuery && (
                      <button
                        type="button"
                        onClick={() => setWsQuery('')}
                        aria-label={lang === 'vi' ? 'Xóa tìm kiếm' : 'Clear search'}
                        className="absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 inline-flex items-center justify-center"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Scrollable Results Body */}
              <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 py-3 space-y-2.5">
                {!isMobileSearching && !showAllMobileWs && workspaces.length > 3 && (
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
                          closeMobileSheet();
                        }}
                        className={`w-full p-2.5 rounded-2xl border flex items-center justify-between gap-3 text-left transition-all active:scale-[0.99] ${
                          isActive
                            ? 'border-brand/40 bg-sky-50/70 ring-2 ring-brand/15'
                            : 'border-slate-200/80 bg-white hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${modeBadgeStyle(w.mode)}`}>
                            <ModeIcon mode={w.mode} className="w-4 h-4" />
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

                {!isMobileSearching && filteredWorkspaces.length > 3 && (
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
              </div>

              {(onViewAllWorkspaces || onCreateWorkspace) && !vp.isKeyboardOpen && (
                <div className="px-4 pt-2.5 pb-[max(1rem,env(safe-area-inset-bottom))] border-t border-slate-100 bg-white shrink-0 grid grid-cols-2 gap-2">
                  {onViewAllWorkspaces && (
                    <button
                      type="button"
                      onClick={() => {
                        closeMobileSheet();
                        onViewAllWorkspaces();
                      }}
                      className="min-h-[42px] px-3 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-800 inline-flex items-center justify-center gap-1.5"
                    >
                      <LayoutGrid className="w-4 h-4" />
                      <span>{lang === 'vi' ? 'Tất cả Quỹ' : 'All Funds'}</span>
                    </button>
                  )}
                  {onCreateWorkspace && (
                    <button
                      type="button"
                      onClick={() => {
                        closeMobileSheet();
                        onCreateWorkspace();
                      }}
                      className="min-h-[42px] px-3 rounded-xl bg-brand hover:bg-brand-hover text-xs font-bold text-white inline-flex items-center justify-center gap-1.5 shadow-xs shadow-brand/20"
                    >
                      <Plus className="w-4 h-4 stroke-[2.5]" />
                      <span>{lang === 'vi' ? 'Tạo quỹ mới' : 'New Fund'}</span>
                    </button>
                  )}
                </div>
              )}
          </motion.div>
        )}
      </AnimatePresence>
    );

    return (
      <>
        <button
          type="button"
          onClick={() => {
            setMobileSheetOpen(true);
          }}
          title={activeWorkspace ? `${activeWorkspace.name} · ${t.modes[activeWorkspace.mode]}` : 'FundHub'}
          className="lg:hidden inline-flex items-center gap-1.5 min-w-0 max-w-full h-9 pl-1.5 pr-2 rounded-xl bg-white hover:bg-slate-50 active:scale-[0.98] border border-slate-200/95 shadow-2xs transition-all text-left"
        >
          {activeWorkspace ? (
            <span className={`w-6 h-6 rounded-lg border flex items-center justify-center shrink-0 ${modeBadgeStyle(activeWorkspace.mode)}`}>
              <ModeIcon mode={activeWorkspace.mode} className="w-3.5 h-3.5" />
            </span>
          ) : (
            <span className="w-6 h-6 rounded-lg bg-slate-100 border border-slate-200 flex items-center justify-center shrink-0">
              <Wallet className="w-3.5 h-3.5 text-slate-600" />
            </span>
          )}
          <div className="min-w-0 flex-1 flex items-center gap-1.5">
            <span className="text-xs font-bold text-slate-900 truncate leading-none">
              {activeWorkspace?.name || 'FundHub'}
            </span>
            {activeCycle ? (
              <>
                <span className="text-slate-300 text-xs shrink-0 leading-none" aria-hidden="true">·</span>
                <span className="text-[11px] font-mono font-medium text-slate-500 inline-flex items-center gap-1 shrink-0 leading-none">
                  <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${activeCycle.status === 'OPEN' ? 'bg-emerald-500' : 'bg-slate-400'}`} />
                  <span>{activeCycle.code}</span>
                </span>
              </>
            ) : activeWorkspace ? (
              <>
                <span className="text-slate-300 text-xs shrink-0 leading-none" aria-hidden="true">·</span>
                <span className={`text-[11px] font-semibold shrink-0 leading-none ${modeTextTone(activeWorkspace.mode)}`}>
                  {modeShortLabel(activeWorkspace.mode, lang)}
                </span>
              </>
            ) : null}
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
              setWsOpen((v) => !v);
            }}
            className={`flex-1 min-w-0 p-2 rounded-xl border text-left flex items-center justify-between gap-2 transition-all ${
              wsOpen
                ? 'border-brand/50 bg-sky-50/50 ring-2 ring-brand/15'
                : activeWorkspace
                  ? modeTriggerSurface(activeWorkspace.mode)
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
                <div className="text-xs font-semibold text-slate-900 truncate leading-tight">
                  {activeWorkspace?.name || (lang === 'vi' ? 'Chưa có quỹ' : 'No workspace')}
                </div>
                <div className="text-[11px] truncate leading-tight mt-0.5 flex items-center gap-1">
                  {activeWorkspace ? (
                    <>
                      <span className={`font-semibold ${modeTextTone(activeWorkspace.mode)}`}>
                        {t.modes[activeWorkspace.mode]}
                      </span>
                      <span className="text-slate-300" aria-hidden="true">·</span>
                      <span className="text-slate-500 font-mono">{activeWorkspace.base_currency}</span>
                    </>
                  ) : (
                    <span className="text-slate-500">{lang === 'vi' ? 'Chọn quỹ' : 'Select fund'}</span>
                  )}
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
                            <div className="text-xs font-semibold truncate">{w.name}</div>
                            <div className="text-[11px] text-slate-500">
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
                      className="flex-1 h-8 px-2 rounded-lg bg-brand hover:bg-brand-hover text-[11px] font-semibold text-white inline-flex items-center justify-center gap-1 transition-colors"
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

      {/* Active Cycle Navigation Button -> Dedicated Cycle History Page */}
      {cycles.length > 0 && (
        <div className="space-y-1">
          <button
            type="button"
            onClick={() => {
              setWsOpen(false);
              onOpenCycleHistory?.();
            }}
            title={
              lang === 'vi'
                ? 'Mở trang Lịch sử kỳ quỹ để xem và chuyển kỳ'
                : 'Open Cycle History page'
            }
            className={`w-full px-2.5 py-2 rounded-xl border text-left flex items-center justify-between gap-2 transition-all ${
              isCyclePageActive
                ? 'border-brand/50 bg-sky-50/70 ring-2 ring-brand/15'
                : 'border-slate-200/80 bg-white hover:bg-slate-50/90 hover:border-slate-300'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              <Calendar
                className={`w-3.5 h-3.5 shrink-0 ${
                  isCyclePageActive ? 'text-brand' : 'text-slate-400'
                }`}
              />
              <span className="text-xs font-semibold text-slate-800 truncate">
                {activeCycle?.name || '...'}
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {activeCycle && cycleStatusBadge(activeCycle.status, t.cycleStatuses[activeCycle.status])}
              <ChevronRight
                className={`w-3.5 h-3.5 transition-colors ${
                  isCyclePageActive ? 'text-brand' : 'text-slate-400'
                }`}
              />
            </div>
          </button>

          {activeCycle && activeCycle.status !== 'OPEN' && openCycle && openCycle.id !== activeCycle.id && (
            <button
              type="button"
              onClick={() => onSelectCycle(openCycle.id)}
              className="w-full px-2.5 py-1.5 rounded-lg bg-emerald-50/80 hover:bg-emerald-100/80 border border-emerald-200/80 text-[11px] font-semibold text-emerald-800 flex items-center justify-between gap-1.5 transition-colors"
            >
              <span className="inline-flex items-center gap-1 truncate">
                <RotateCcw className="w-3 h-3 shrink-0" />
                <span className="truncate">
                  {lang === 'vi' ? `Về kỳ đang mở (${openCycle.code})` : `Open cycle (${openCycle.code})`}
                </span>
              </span>
              <ChevronRight className="w-3 h-3 shrink-0" />
            </button>
          )}
        </div>
      )}
    </div>
  );
};
