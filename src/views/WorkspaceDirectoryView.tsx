import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import {
  Archive,
  ArrowLeft,
  ArrowRight,
  ArrowUpDown,
  Building2,
  ChevronDown,
  Clock,
  CloudUpload,
  Database,
  Filter,
  HardDrive,
  LayoutGrid,
  List,
  Plus,
  RotateCcw,
  Search,
  Share2,
  Star,
  Trash2,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { Lang, Workspace, WorkspaceMode } from '../types/ledger.ts';
import { formatCurrency, formatDate } from '../core/ledgerMath.ts';
import { normalizeSearchText } from '../core/searchText.ts';
import { formatText, useDict } from '../i18n/translations.ts';
import { WorkspaceDirectorySkeleton } from '../components/LoadingSkeletons.tsx';
import { AppSelect } from '../components/AppSelect.tsx';
import { WorkspaceHydratedData } from '../services/ledger/shared.ts';
import {
  computeWorkspaceDirectorySummary,
  fetchWorkspaceDirectorySummary,
  WorkspaceDirectorySummary,
} from '../services/ledger/offlineAndSharingService.ts';
import {
  loadWorkspaceSnapshotCache,
  scheduleWorkspaceSnapshotCache,
} from '../core/offlineDb.ts';
import {
  DirectoryViewMode,
  loadDirectoryViewMode,
  loadPinnedWorkspaceIds,
  saveDirectoryViewMode,
  savePinnedWorkspaceIds,
} from '../core/userPreferences.ts';

type SortOption = 'most_used' | 'recent' | 'highest_balance' | 'name_asc';

interface WorkspaceDirectoryViewProps {
  workspaces: Workspace[];
  userUid: string;
  lang: Lang;
  loading?: boolean;
  isLocalMode?: boolean;
  signingInGoogle?: boolean;
  onRequestGoogleSignIn?: () => void;
  onExitLocalMode?: () => void;
  pendingLocalSyncCount?: number;
  restoringWorkspaces?: Workspace[];
  onOpenLocalSyncModal?: () => void;
  onResumeRestoringWorkspace?: (ws: Workspace) => void;
  onDeleteRestoringWorkspace?: (ws: Workspace) => Promise<void> | void;
  getMemoryCachedData?: (workspaceId: string) => WorkspaceHydratedData | undefined;
  onSelectWorkspace: (workspaceId: string) => void;
  onQuickAddTransaction?: (workspaceId: string) => void;
  onQuickShareWorkspace?: (workspaceId: string) => void;
  onPrefetchWorkspace?: (workspaceId: string) => void;
  onCreateWorkspace: (presetMode?: WorkspaceMode) => void;
  onImportDb: () => void;
  onOpenSystemBackup?: () => void;
  onRestoreWorkspace?: (ws: Workspace) => Promise<void>;
  onToast?: (msg: string) => void;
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
    badge: 'bg-sky-50 text-[#0066CC] border-sky-200/80',
    iconBox: 'bg-sky-500/10 text-[#0080EE] border-sky-200/80',
  };
}

function recordWorkspaceUsage(wsId: string) {
  try {
    const raw = localStorage.getItem('cairn_ws_usage_v1');
    const map = raw ? (JSON.parse(raw) as Record<string, number>) : {};
    map[wsId] = (map[wsId] || 0) + 1;
    localStorage.setItem('cairn_ws_usage_v1', JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

export const WorkspaceDirectoryView: React.FC<WorkspaceDirectoryViewProps> = ({
  workspaces,
  userUid,
  lang,
  loading = false,
  isLocalMode = false,
  signingInGoogle = false,
  onRequestGoogleSignIn,
  onExitLocalMode,
  pendingLocalSyncCount = 0,
  restoringWorkspaces = [],
  onOpenLocalSyncModal,
  onResumeRestoringWorkspace,
  onDeleteRestoringWorkspace,
  getMemoryCachedData,
  onSelectWorkspace,
  onQuickAddTransaction,
  onQuickShareWorkspace,
  onPrefetchWorkspace,
  onCreateWorkspace,
  onImportDb,
  onOpenSystemBackup,
  onRestoreWorkspace,
  onToast,
}) => {
  const t = useDict(lang);
  const [query, setQuery] = useState('');
  const [modeFilter, setModeFilter] = useState<'ALL' | WorkspaceMode | 'ARCHIVED'>('ALL');
  const [sortBy, setSortBy] = useState<SortOption>('most_used');
  const [viewMode, setViewMode] = useState<DirectoryViewMode>(() => loadDirectoryViewMode());
  const [pinnedIds, setPinnedIds] = useState<string[]>(() => loadPinnedWorkspaceIds(userUid));
  const [showAll, setShowAll] = useState(false);
  const [restoringId, setRestoringId] = useState<string | null>(null);

  // Instant memory + IndexedDB summaries hydrated progressively with live Firestore data
  const [summaries, setSummaries] = useState<Record<string, WorkspaceDirectorySummary>>(() => {
    const initial: Record<string, WorkspaceDirectorySummary> = {};
    if (getMemoryCachedData) {
      for (const w of workspaces) {
        const mem = getMemoryCachedData(w.id);
        if (mem && (mem.cycles.length > 0 || mem.transactions.length > 0 || mem.members.length > 0)) {
          initial[w.id] = computeWorkspaceDirectorySummary(w, mem);
        }
      }
    }
    return initial;
  });

  const fetchedIdsRef = useRef<Set<string>>(new Set());

  // Sync pinned IDs when userUid changes
  useEffect(() => {
    setPinnedIds(loadPinnedWorkspaceIds(userUid));
  }, [userUid]);

  // Hydrate summaries from Memory -> IndexedDB -> Live Firestore (batched, non-blocking)
  useEffect(() => {
    if (!userUid || workspaces.length === 0) return;
    let cancelled = false;
    const summaryCacheKey = `ws_summaries_${userUid}`;

    const hydrate = async () => {
      // 1. Synchronous memory cache updates (always freshest if user just visited a workspace)
      const memUpdates: Record<string, WorkspaceDirectorySummary> = {};
      if (getMemoryCachedData) {
        for (const w of workspaces) {
          const mem = getMemoryCachedData(w.id);
          if (mem && (mem.cycles.length > 0 || mem.transactions.length > 0 || mem.members.length > 0)) {
            memUpdates[w.id] = computeWorkspaceDirectorySummary(w, mem);
          }
        }
      }

      // 2. IndexedDB summary cache + individual workspace snapshot cache
      const cachedMapEntry = isLocalMode
        ? null
        : await loadWorkspaceSnapshotCache<Record<string, WorkspaceDirectorySummary>>(
            summaryCacheKey,
          );
      if (cancelled) return;

      const mergedFromCache: Record<string, WorkspaceDirectorySummary> = {
        ...cachedMapEntry?.payload,
        ...memUpdates,
      };

      // Also check individual ws_${id} IDB caches for any missing ones
      const missingInCache = isLocalMode
        ? []
        : workspaces.filter((w) => !mergedFromCache[w.id]);
      if (missingInCache.length > 0) {
        await Promise.all(
          missingInCache.slice(0, 12).map(async (w) => {
            const snap = await loadWorkspaceSnapshotCache<WorkspaceHydratedData>(`ws_${w.id}`);
            if (snap?.payload && !cancelled) {
              mergedFromCache[w.id] = computeWorkspaceDirectorySummary(w, snap.payload);
            }
          }),
        );
      }

      if (cancelled) return;
      if (Object.keys(mergedFromCache).length > 0) {
        setSummaries((prev) => ({ ...prev, ...mergedFromCache }));
      }

      // 3. Background live refresh (max concurrency 4, skip already refreshed this mount)
      const toFetch = workspaces.filter((w) => !fetchedIdsRef.current.has(w.id));
      const CONCURRENCY = 4;
      const latestMap: Record<string, WorkspaceDirectorySummary> = { ...mergedFromCache };

      for (let i = 0; i < toFetch.length; i += CONCURRENCY) {
        if (cancelled) return;
        const batch = toFetch.slice(i, i + CONCURRENCY);
        const results = await Promise.allSettled(
          batch.map((w) => fetchWorkspaceDirectorySummary(w)),
        );
        if (cancelled) return;
        let changed = false;
        results.forEach((res, idx) => {
          const w = batch[idx];
          if (res.status === 'fulfilled') {
            fetchedIdsRef.current.add(w.id);
            latestMap[w.id] = res.value;
            changed = true;
          }
        });
        if (changed) {
          setSummaries((prev) => ({ ...prev, ...latestMap }));
          if (!isLocalMode) {
            scheduleWorkspaceSnapshotCache(summaryCacheKey, latestMap, 500);
          }
        }
      }
    };

    void hydrate();
    return () => {
      cancelled = true;
    };
  }, [workspaces, userUid, isLocalMode, getMemoryCachedData]);

  const pinnedSet = useMemo(() => new Set(pinnedIds), [pinnedIds]);

  const handleTogglePin = (e: React.MouseEvent, ws: Workspace) => {
    e.stopPropagation();
    const isPinned = pinnedSet.has(ws.id);
    const next = isPinned
      ? pinnedIds.filter((id) => id !== ws.id)
      : [ws.id, ...pinnedIds.filter((id) => id !== ws.id)];
    setPinnedIds(next);
    savePinnedWorkspaceIds(userUid, next);
    onToast?.(
      isPinned
        ? lang === 'vi'
          ? `Đã bỏ ghim "${ws.name}".`
          : `Unpinned "${ws.name}".`
        : lang === 'vi'
          ? `Đã ghim "${ws.name}" lên đầu danh sách.`
          : `Pinned "${ws.name}" to the top.`,
    );
  };

  const handleChangeViewMode = (next: DirectoryViewMode) => {
    setViewMode(next);
    saveDirectoryViewMode(next);
  };

  const handleOpenWorkspace = (wsId: string) => {
    recordWorkspaceUsage(wsId);
    onSelectWorkspace(wsId);
  };

  const activeWorkspaces = useMemo(
    () => workspaces.filter((w) => !w.archived),
    [workspaces],
  );
  const archivedWorkspaces = useMemo(
    () => workspaces.filter((w) => Boolean(w.archived)),
    [workspaces],
  );

  // If user unarchives the last archived fund while on the ARCHIVED tab, bounce back to ALL
  useEffect(() => {
    if (modeFilter === 'ARCHIVED' && archivedWorkspaces.length === 0) {
      setModeFilter('ALL');
    }
  }, [modeFilter, archivedWorkspaces.length]);

  const handleRestoreClick = async (e: React.MouseEvent, ws: Workspace) => {
    e.stopPropagation();
    if (!onRestoreWorkspace || restoringId) return;
    setRestoringId(ws.id);
    try {
      await onRestoreWorkspace(ws);
    } finally {
      setRestoringId((curr) => (curr === ws.id ? null : curr));
    }
  };

  // Portfolio aggregate metrics across active (non-archived) workspaces
  const portfolioStats = useMemo(() => {
    const totalsByCurrency = new Map<string, number>();
    let totalPending = 0;
    let totalUnpaid = 0;
    let groupCount = 0;
    let personalCount = 0;
    let orgCount = 0;
    let hydratedCount = 0;

    for (const w of activeWorkspaces) {
      if (w.mode === 'GROUP') groupCount++;
      else if (w.mode === 'PERSONAL') personalCount++;
      else orgCount++;

      const sum = summaries[w.id];
      if (sum) {
        hydratedCount++;
        const cur = w.base_currency || 'VND';
        totalsByCurrency.set(cur, (totalsByCurrency.get(cur) || 0) + sum.pool_balance);
        totalPending += sum.pending_count;
        totalUnpaid += sum.unpaid_count;
      }
    }

    // Order currencies: VND first if present, else by count/magnitude
    const currencyEntries = Array.from(totalsByCurrency.entries()).sort((a, b) => {
      if (a[0] === 'VND') return -1;
      if (b[0] === 'VND') return 1;
      return Math.abs(b[1]) - Math.abs(a[1]);
    });

    return {
      currencyEntries,
      totalPending,
      totalUnpaid,
      groupCount,
      personalCount,
      orgCount,
      archivedCount: archivedWorkspaces.length,
      hydratedCount,
    };
  }, [activeWorkspaces, archivedWorkspaces.length, summaries]);

  const sortedWorkspaces = useMemo(() => {
    let usageMap: Record<string, number> = {};
    try {
      const raw = localStorage.getItem('cairn_ws_usage_v1');
      if (raw) usageMap = JSON.parse(raw) as Record<string, number>;
    } catch {
      // ignore
    }

    return [...workspaces].sort((a, b) => {
      // Pinned always float first (preserving pin order)
      const pinA = pinnedIds.indexOf(a.id);
      const pinB = pinnedIds.indexOf(b.id);
      if (pinA !== -1 && pinB === -1) return -1;
      if (pinB !== -1 && pinA === -1) return 1;
      if (pinA !== -1 && pinB !== -1) return pinA - pinB;

      if (sortBy === 'highest_balance') {
        const balA = summaries[a.id]?.pool_balance ?? -Infinity;
        const balB = summaries[b.id]?.pool_balance ?? -Infinity;
        if (balB !== balA) return balB - balA;
      } else if (sortBy === 'name_asc') {
        return a.name.localeCompare(b.name, 'vi');
      } else if (sortBy === 'recent') {
        return (b.updated_at || '').localeCompare(a.updated_at || '');
      } else {
        // most_used default
        const ua = usageMap[a.id] || 0;
        const ub = usageMap[b.id] || 0;
        if (ub !== ua) return ub - ua;
      }
      return (b.updated_at || '').localeCompare(a.updated_at || '');
    });
  }, [workspaces, pinnedIds, sortBy, summaries]);

  const filteredWorkspaces = useMemo(() => {
    const q = normalizeSearchText(query);
    return sortedWorkspaces.filter((w) => {
      if (modeFilter === 'ARCHIVED') {
        if (!w.archived) return false;
      } else {
        if (w.archived) return false;
        if (modeFilter !== 'ALL' && w.mode !== modeFilter) return false;
      }
      if (!q) return true;
      const sum = summaries[w.id];
      return (
        normalizeSearchText(w.name).includes(q) ||
        normalizeSearchText(w.base_currency).includes(q) ||
        normalizeSearchText(t.modes[w.mode]).includes(q) ||
        (sum?.active_cycle_name ? normalizeSearchText(sum.active_cycle_name).includes(q) : false)
      );
    });
  }, [sortedWorkspaces, query, modeFilter, summaries, t.modes]);

  const isFiltering = Boolean(query.trim()) || modeFilter !== 'ALL';
  const visibleWorkspaces = useMemo(() => {
    if (isFiltering || showAll) return filteredWorkspaces;
    return filteredWorkspaces.slice(0, viewMode === 'compact' ? 15 : 9);
  }, [filteredWorkspaces, isFiltering, showAll, viewMode]);

  const pinnedVisible = useMemo(
    () => visibleWorkspaces.filter((w) => pinnedSet.has(w.id)),
    [visibleWorkspaces, pinnedSet],
  );
  const unpinnedVisible = useMemo(
    () => visibleWorkspaces.filter((w) => !pinnedSet.has(w.id)),
    [visibleWorkspaces, pinnedSet],
  );

  const renderRestoringBanner = () => {
    if (restoringWorkspaces.length === 0) return null;
    return (
      <div
        data-testid="restoring-workspaces-banner"
        className="rounded-2xl border border-amber-200 bg-amber-50/90 px-4 py-3 text-left space-y-2.5 shadow-2xs"
      >
        <div className="space-y-0.5">
          <div className="text-xs sm:text-sm font-bold text-amber-950">
            {formatText(t.restore.bannerTitle, { count: restoringWorkspaces.length })}
          </div>
          <p className="text-[11px] sm:text-xs text-amber-900/90 leading-relaxed">
            {t.restore.bannerSubtitle}
          </p>
        </div>
        <div className="space-y-2">
          {restoringWorkspaces.map((ws) => (
            <div
              key={ws.id}
              className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl bg-white/85 border border-amber-200/80 px-3 py-2"
            >
              <span className="text-xs font-semibold text-slate-900 truncate">{ws.name}</span>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {onResumeRestoringWorkspace && (
                  <button
                    type="button"
                    disabled={restoringId === ws.id}
                    onClick={() => onResumeRestoringWorkspace(ws)}
                    className="min-h-[34px] px-3 rounded-lg bg-brand hover:bg-brand-hover text-white text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>{t.restore.continueBtn}</span>
                  </button>
                )}
                {onDeleteRestoringWorkspace && (
                  <button
                    type="button"
                    disabled={restoringId === ws.id}
                    onClick={async () => {
                      setRestoringId(ws.id);
                      try {
                        await onDeleteRestoringWorkspace(ws);
                      } finally {
                        setRestoringId(null);
                      }
                    }}
                    className="min-h-[34px] px-3 rounded-lg border border-rose-300 bg-white hover:bg-rose-50 text-rose-700 text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>{restoringId === ws.id ? t.restore.deletingBtn : t.restore.deleteBtn}</span>
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  };

  if (loading && workspaces.length === 0) {
    return <WorkspaceDirectorySkeleton />;
  }

  if (workspaces.length === 0) {
    const quickFundTypes: Array<{
      mode: WorkspaceMode;
      icon: React.ReactNode;
      accentClass: string;
      title: string;
      subtitle: string;
    }> = [
      {
        mode: 'GROUP',
        icon: <Users className="w-4 h-4" />,
        accentClass: 'bg-sky-50 text-[#0080EE]',
        title: lang === 'vi' ? 'Quỹ nhóm / Gia đình' : 'Group / Family Fund',
        subtitle:
          lang === 'vi'
            ? 'Chia tiền, VietQR & quyết toán'
            : 'Cost splitting, VietQR & settlements',
      },
      {
        mode: 'PERSONAL',
        icon: <Wallet className="w-4 h-4" />,
        accentClass: 'bg-violet-50 text-violet-600',
        title: lang === 'vi' ? 'Quỹ cá nhân' : 'Personal Fund',
        subtitle:
          lang === 'vi'
            ? 'Thu chi hằng ngày, nhiều ví & hũ'
            : 'Daily tracking, wallets & savings',
      },
      {
        mode: 'ORGANIZATION',
        icon: <Building2 className="w-4 h-4" />,
        accentClass: 'bg-amber-50 text-amber-700',
        title: lang === 'vi' ? 'Quỹ tổ chức / CLB' : 'Organization / Club',
        subtitle:
          lang === 'vi'
            ? 'Duyệt chi, tạm ứng & xuất báo cáo'
            : 'Approvals, advances & audit exports',
      },
    ];

    return (
      <motion.div
        initial={{ opacity: 0, y: 12, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
        className="max-w-lg mx-auto pt-0.5 sm:pt-5 space-y-2.5 sm:space-y-4"
      >
        {/* 1. Primary Welcome & Uniform Actions Card */}
        <div className="bg-white border border-slate-200/95 rounded-3xl p-4 sm:p-7 text-center space-y-3.5 sm:space-y-4 shadow-xs">
          <div className="w-11 h-11 sm:w-12 sm:h-12 rounded-2xl bg-sky-50/80 border border-sky-100 flex items-center justify-center mx-auto p-2">
            <img src="/assets/aistudio/logo-fundhub_9886d8fa.svg" alt="FundHub" className="w-full h-full object-contain" />
          </div>

          <div className="space-y-1.5 sm:space-y-2">
            {isLocalMode && (
              <div className="flex justify-center">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-sky-50 border border-sky-200/90 text-[11px] font-semibold text-sky-800">
                  <HardDrive className="w-3 h-3 shrink-0" />
                  <span>
                    {lang === 'vi'
                      ? 'Lưu trên thiết bị · Ngoại tuyến'
                      : 'On this device · Offline ready'}
                  </span>
                </span>
              </div>
            )}

            <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
              {lang === 'vi' ? 'Chưa có quỹ nào' : 'No Funds Yet'}
            </h2>

            <p className="text-[13px] sm:text-sm text-slate-600 leading-relaxed max-w-sm mx-auto [text-wrap:balance]">
              {isLocalMode ? (
                lang === 'vi' ? (
                  <>
                    <span className="block">
                      Tạo quỹ đầu tiên và ghi thu chi ngay trên thiết bị, không cần đăng nhập.
                    </span>
                    <span className="block mt-1">
                      Bạn có thể đồng bộ Google bất cứ lúc nào.
                    </span>
                  </>
                ) : (
                  <>
                    <span className="block">
                      Create your first fund and track expenses right on this device—no sign-in needed.
                    </span>
                    <span className="block mt-1">
                      You can sync with Google anytime.
                    </span>
                  </>
                )
              ) : lang === 'vi' ? (
                'Bắt đầu bằng việc tạo quỹ cá nhân, quỹ nhóm gia đình hoặc quỹ tổ chức đầu tiên của bạn.'
              ) : (
                'Get started by creating your first personal, group, or organization fund.'
              )}
            </p>
          </div>

          {renderRestoringBanner()}

          {!isLocalMode && pendingLocalSyncCount > 0 && onOpenLocalSyncModal && (
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50/90 p-3.5 text-left flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="text-xs text-emerald-950 space-y-0.5">
                <div className="font-bold">
                  {lang === 'vi'
                    ? `Có ${pendingLocalSyncCount} quỹ lưu trên máy sẵn sàng đưa lên Cloud`
                    : `${pendingLocalSyncCount} local fund(s) ready to sync to Cloud`}
                </div>
                <div className="text-[11px] text-emerald-800">
                  {lang === 'vi'
                    ? 'Tải ngay dữ liệu quỹ bạn đã tạo trên máy vào tài khoản Google này.'
                    : 'Upload funds you created locally to this Google account.'}
                </div>
              </div>
              <button
                type="button"
                onClick={onOpenLocalSyncModal}
                className="w-full sm:w-auto shrink-0 min-h-[40px] px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5"
              >
                <CloudUpload className="w-3.5 h-3.5" />
                <span>{lang === 'vi' ? 'Đồng bộ ngay' : 'Sync Now'}</span>
              </button>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 sm:gap-2.5 pt-0.5">
            <button
              type="button"
              onClick={() => onCreateWorkspace()}
              className="w-full min-h-[46px] sm:min-h-[48px] px-5 rounded-2xl bg-brand text-white text-sm font-bold hover:bg-brand-hover shadow-sm shadow-brand/25 inline-flex items-center justify-center gap-2 transition-all active:scale-[0.98]"
            >
              <Plus className="w-4 h-4 stroke-[2.5] shrink-0" />
              <span>{lang === 'vi' ? 'Tạo quỹ mới' : 'Create New Fund'}</span>
            </button>
            <button
              type="button"
              onClick={onImportDb}
              className="w-full min-h-[44px] sm:min-h-[46px] px-4 rounded-2xl bg-slate-50 border border-slate-200/95 text-slate-800 text-sm font-semibold hover:bg-slate-100 inline-flex items-center justify-center gap-2 transition-all active:scale-[0.98]"
            >
              <Database className="w-4 h-4 text-brand shrink-0" />
              <span>{lang === 'vi' ? 'Khôi phục tệp sao lưu' : 'Restore Backup'}</span>
            </button>
          </div>
        </div>

        {/* 2. Quick-Start Fund Types Card */}
        <div className="bg-white border border-slate-200/95 rounded-2xl overflow-hidden shadow-xs text-left">
          <div className="px-4 py-2 bg-slate-50/70 border-b border-slate-100 text-[11px] font-bold uppercase tracking-wider text-slate-500">
            {lang === 'vi' ? 'Chọn nhanh loại quỹ' : 'Quick start by fund type'}
          </div>
          <div className="divide-y divide-slate-100">
            {quickFundTypes.map((item) => (
              <button
                key={item.mode}
                type="button"
                onClick={() => onCreateWorkspace(item.mode)}
                className="w-full px-3.5 sm:px-4 py-2.5 sm:py-3 flex items-center gap-3 hover:bg-slate-50/90 active:bg-slate-100/80 transition-colors text-left"
              >
                <span className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${item.accentClass}`}>
                  {item.icon}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[13.5px] font-bold text-slate-900 leading-snug">
                    {item.title}
                  </span>
                  <span className="block text-xs text-slate-500 leading-snug">
                    {item.subtitle}
                  </span>
                </span>
                <ArrowRight className="w-4 h-4 text-slate-400 shrink-0" />
              </button>
            ))}
          </div>
        </div>

        {/* 3. Cloud Sync Footer Strip */}
        {isLocalMode && onRequestGoogleSignIn && (
          <div className="bg-sky-50/80 border border-sky-200/80 rounded-2xl px-3.5 sm:px-4 py-2.5 sm:py-3 flex items-center justify-between gap-3 text-left">
            <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-white border border-sky-200/80 text-brand flex items-center justify-center shrink-0">
                <CloudUpload className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-bold text-slate-900 leading-snug">
                  {lang === 'vi' ? 'Đồng bộ đa máy?' : 'Sync across devices?'}
                </div>
                <div className="text-[11px] text-slate-600 leading-snug">
                  {lang === 'vi' ? 'Đăng nhập Google Cloud' : 'Use Google Cloud backup'}
                </div>
              </div>
            </div>
            <button
              type="button"
              disabled={signingInGoogle}
              onClick={onRequestGoogleSignIn}
              className="shrink-0 min-h-[36px] px-3.5 rounded-xl bg-white border border-sky-200 hover:bg-sky-100/60 disabled:opacity-60 text-brand text-xs font-bold inline-flex items-center justify-center transition-colors shadow-2xs"
            >
              {signingInGoogle
                ? lang === 'vi'
                  ? 'Đang mở...'
                  : 'Opening...'
                : lang === 'vi'
                  ? 'Đăng nhập'
                  : 'Sign in'}
            </button>
          </div>
        )}

        {isLocalMode && onExitLocalMode && (
          <div className="text-center pt-0.5">
            <button
              type="button"
              onClick={onExitLocalMode}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-800 px-3 py-1.5 rounded-lg transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
              <span>{lang === 'vi' ? 'Về trang giới thiệu' : 'Back to Landing Page'}</span>
            </button>
          </div>
        )}
      </motion.div>
    );
  }

  const renderGridCard = (w: Workspace, idx: number) => {
    const accent = modeAccent(w.mode);
    const isOwner = w.owner_uid === userUid;
    const isArchived = Boolean(w.archived);
    const canRestore =
      isArchived &&
      (isOwner || w.member_roles?.[userUid] === 'OWNER' || w.member_roles?.[userUid] === 'ADMIN');
    const isPinned = !isArchived && pinnedSet.has(w.id);
    const sum = summaries[w.id];

    return (
      <motion.div
        key={w.id}
        role="button"
        tabIndex={0}
        layout="position"
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{
          duration: 0.22,
          delay: Math.min(idx * 0.035, 0.24),
          ease: [0.22, 1, 0.36, 1],
          layout: { duration: 0.22, ease: [0.22, 1, 0.36, 1] },
        }}
        whileHover={{ y: -3 }}
        whileTap={{ scale: 0.99 }}
        onMouseEnter={() => onPrefetchWorkspace?.(w.id)}
        onFocus={() => onPrefetchWorkspace?.(w.id)}
        onTouchStart={() => onPrefetchWorkspace?.(w.id)}
        onClick={() => handleOpenWorkspace(w.id)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            handleOpenWorkspace(w.id);
          }
        }}
        className={`group cursor-pointer border rounded-2xl p-4 sm:p-5 text-left flex flex-col justify-between gap-3.5 shadow-xs hover:shadow-md transition-colors focus:outline-none focus:ring-2 focus:ring-brand/30 ${
          isArchived
            ? 'bg-slate-50/70 border-slate-200/90 hover:border-amber-400/70'
            : isPinned
              ? 'bg-white border-amber-300/90 hover:border-brand/70 ring-1 ring-amber-200/40'
              : 'bg-white border-slate-200/95 hover:border-brand/60'
        }`}
      >
        <div className="space-y-3 w-full">
          {/* Header: Mode Icon + Name + Pin Star / Archived Badge */}
          <div className="flex items-start justify-between gap-2.5">
            <div className="flex items-start gap-3 min-w-0">
              <div
                className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 transition-transform duration-200 group-hover:scale-105 ${
                  isArchived ? 'bg-slate-100 text-slate-500 border-slate-200' : accent.iconBox
                }`}
              >
                {isArchived ? <Archive className="w-5 h-5" /> : <ModeIcon mode={w.mode} className="w-5 h-5" />}
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 min-w-0">
                  <h3 className="text-sm sm:text-base font-bold text-slate-900 group-hover:text-brand transition-colors truncate leading-snug">
                    {w.name}
                  </h3>
                  {isArchived && (
                    <span className="shrink-0 px-1.5 py-0.5 rounded-md bg-amber-100/90 border border-amber-200 text-[11px] font-semibold text-amber-800">
                      {lang === 'vi' ? 'Lưu trữ' : 'Archived'}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1.5 text-[11px] text-slate-500 mt-0.5 flex-wrap">
                  <span className="font-semibold text-slate-700">{t.modes[w.mode]}</span>
                  <span>·</span>
                  <span>{isOwner ? (lang === 'vi' ? 'Chủ quỹ' : 'Owner') : (lang === 'vi' ? 'Thành viên' : 'Member')}</span>
                  {w.mode !== 'PERSONAL' && (
                    <>
                      <span>·</span>
                      <span>
                        {sum ? sum.active_members_count : w.member_uids.length}{' '}
                        {lang === 'vi' ? 'TV' : 'mbrs'}
                      </span>
                    </>
                  )}
                </div>
              </div>
            </div>

            {!isArchived && (
              <motion.button
                type="button"
                whileTap={{ scale: 0.78 }}
                onClick={(e) => handleTogglePin(e, w)}
                aria-label={
                  isPinned
                    ? lang === 'vi'
                      ? 'Bỏ ghim quỹ'
                      : 'Unpin fund'
                    : lang === 'vi'
                      ? 'Ghim quỹ lên đầu'
                      : 'Pin fund to top'
                }
                title={
                  isPinned
                    ? lang === 'vi'
                      ? 'Bỏ ghim'
                      : 'Unpin'
                    : lang === 'vi'
                      ? 'Ghim lên đầu'
                      : 'Pin to top'
                }
                className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 transition-colors ${
                  isPinned
                    ? 'bg-amber-50 text-amber-500 hover:bg-amber-100'
                    : 'text-slate-300 hover:text-amber-500 hover:bg-slate-100'
                }`}
              >
                <Star className={`w-4 h-4 ${isPinned ? 'fill-amber-400 text-amber-500' : ''}`} />
              </motion.button>
            )}
          </div>

          {/* Focal Balance & Active Cycle Block */}
          <div className="rounded-xl bg-slate-50/90 border border-slate-200/70 px-3.5 py-2.5 space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-slate-500">
                {lang === 'vi' ? 'Số dư hiện tại' : 'Current balance'}
              </span>
              <span className="text-[11px] font-mono font-semibold text-slate-500">
                {w.base_currency}
              </span>
            </div>

            {sum ? (
              <div
                className={`text-xl font-bold font-mono tabular-nums tracking-tight leading-tight ${
                  sum.pool_balance < 0 ? 'text-rose-700' : 'text-slate-950'
                }`}
              >
                {formatCurrency(sum.pool_balance, w.base_currency)}
              </div>
            ) : (
              <div className="h-7 w-32 rounded-lg bg-slate-200/75 animate-pulse" />
            )}

            <div className="flex items-center justify-between gap-2 pt-0.5 text-[11px] text-slate-600">
              {sum?.active_cycle_name ? (
                <span className="inline-flex items-center gap-1.5 truncate">
                  <span
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                      sum.active_cycle_status === 'OPEN'
                        ? 'bg-emerald-500'
                        : sum.active_cycle_status === 'SETTLING'
                          ? 'bg-amber-500'
                          : 'bg-slate-400'
                    }`}
                  />
                  <span className="truncate font-medium">{sum.active_cycle_name}</span>
                </span>
              ) : (
                <span className="text-slate-400">
                  {w.updated_at ? formatDate(w.updated_at) : ''}
                </span>
              )}
              {sum && (
                <span className="font-mono text-[11px] text-slate-500 shrink-0">
                  {sum.tx_count} {lang === 'vi' ? 'GD' : 'tx'}
                </span>
              )}
            </div>
          </div>

          {/* Actionable Alerts (only shown when attention needed) */}
          {sum && (sum.pending_count > 0 || sum.unpaid_count > 0) && (
            <div className="flex flex-wrap items-center gap-1.5">
              {sum.pending_count > 0 && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-amber-50 border border-amber-200/90 text-[11px] font-semibold text-amber-800">
                  <Clock className="w-3 h-3 shrink-0" />
                  <span>
                    {sum.pending_count} {lang === 'vi' ? 'chờ duyệt' : 'pending'}
                  </span>
                </span>
              )}
              {sum.unpaid_count > 0 && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-rose-50 border border-rose-200/90 text-[11px] font-semibold text-rose-700">
                  <span className="w-1.5 h-1.5 rounded-full bg-rose-500 shrink-0" />
                  <span>
                    {sum.unpaid_count} {lang === 'vi' ? 'người chưa đóng' : 'unpaid'}
                  </span>
                </span>
              )}
            </div>
          )}
        </div>

        {/* Footer: 1-Tap Quick Actions + Open Indicator */}
        <div className="w-full pt-2.5 border-t border-slate-100 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            {isArchived ? (
              canRestore && onRestoreWorkspace ? (
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.93 }}
                  disabled={restoringId === w.id}
                  onClick={(e) => void handleRestoreClick(e, w)}
                  className="min-h-[34px] px-2.5 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-300 text-[11px] font-semibold text-amber-900 inline-flex items-center gap-1.5 transition-colors disabled:opacity-50"
                >
                  <RotateCcw className={`w-3.5 h-3.5 ${restoringId === w.id ? 'animate-spin' : ''}`} />
                  <span>
                    {restoringId === w.id
                      ? lang === 'vi'
                        ? 'Đang khôi phục...'
                        : 'Restoring...'
                      : lang === 'vi'
                        ? 'Khôi phục quỹ'
                        : 'Restore'}
                  </span>
                </motion.button>
              ) : (
                <span className="text-[11px] text-slate-500">
                  {lang === 'vi' ? 'Chỉ xem lịch sử' : 'Read-only archive'}
                </span>
              )
            ) : (
              <>
                {onQuickAddTransaction && (
                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.93 }}
                    onClick={(e) => {
                      e.stopPropagation();
                      recordWorkspaceUsage(w.id);
                      onQuickAddTransaction(w.id);
                    }}
                    className="min-h-[34px] px-2.5 rounded-lg bg-sky-50 hover:bg-sky-100 border border-sky-200/80 text-[11px] font-semibold text-[#0066CC] inline-flex items-center gap-1 transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
                    <span>{lang === 'vi' ? 'Thu/Chi' : 'Add'}</span>
                  </motion.button>
                )}
                {onQuickShareWorkspace && w.mode !== 'PERSONAL' && (
                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.93 }}
                    onClick={(e) => {
                      e.stopPropagation();
                      recordWorkspaceUsage(w.id);
                      onQuickShareWorkspace(w.id);
                    }}
                    className="min-h-[34px] px-2.5 rounded-lg bg-slate-50 hover:bg-slate-100 border border-slate-200/90 text-[11px] font-semibold text-slate-700 inline-flex items-center gap-1 transition-colors"
                  >
                    <Share2 className="w-3 h-3" />
                    <span>{lang === 'vi' ? 'Chia sẻ' : 'Share'}</span>
                  </motion.button>
                )}
              </>
            )}
          </div>

          <span className="text-xs font-semibold text-brand inline-flex items-center gap-1 group-hover:translate-x-1 transition-transform shrink-0">
            <span>{isArchived ? (lang === 'vi' ? 'Xem lại' : 'View') : (lang === 'vi' ? 'Mở' : 'Open')}</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </span>
        </div>
      </motion.div>
    );
  };

  const renderCompactRow = (w: Workspace, idx: number) => {
    const accent = modeAccent(w.mode);
    const isArchived = Boolean(w.archived);
    const canRestore =
      isArchived &&
      (w.owner_uid === userUid ||
        w.member_roles?.[userUid] === 'OWNER' ||
        w.member_roles?.[userUid] === 'ADMIN');
    const isPinned = !isArchived && pinnedSet.has(w.id);
    const sum = summaries[w.id];

    return (
      <motion.div
        key={w.id}
        role="button"
        tabIndex={0}
        layout="position"
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{
          duration: 0.18,
          delay: Math.min(idx * 0.025, 0.2),
          ease: [0.22, 1, 0.36, 1],
        }}
        onMouseEnter={() => onPrefetchWorkspace?.(w.id)}
        onTouchStart={() => onPrefetchWorkspace?.(w.id)}
        onClick={() => handleOpenWorkspace(w.id)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            handleOpenWorkspace(w.id);
          }
        }}
        className={`group cursor-pointer min-h-[66px] px-3.5 sm:px-4 py-2.5 flex items-center justify-between gap-2.5 transition-colors focus:outline-none focus:bg-sky-50/50 ${
          isArchived ? 'bg-slate-50/60 hover:bg-amber-50/40' : 'bg-white hover:bg-slate-50/90 active:bg-slate-100/70'
        }`}
      >
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <div
            className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${
              isArchived ? 'bg-slate-100 text-slate-500 border-slate-200' : accent.iconBox
            }`}
          >
            {isArchived ? <Archive className="w-4 h-4" /> : <ModeIcon mode={w.mode} className="w-4 h-4" />}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="text-sm font-bold text-slate-900 group-hover:text-brand truncate transition-colors">
                {w.name}
              </span>
              {isArchived && (
                <span className="shrink-0 px-1.5 py-0.5 rounded-md bg-amber-100 border border-amber-200 text-[11px] font-semibold text-amber-800">
                  {lang === 'vi' ? 'Lưu trữ' : 'Archived'}
                </span>
              )}
              {isPinned && <Star className="w-3 h-3 fill-amber-400 text-amber-500 shrink-0" />}
            </div>
            <div className="flex items-center gap-1.5 text-[11px] text-slate-500 mt-0.5 flex-wrap">
              <span className="truncate">
                {sum?.active_cycle_name || t.modes[w.mode]}
              </span>
              {sum && sum.pending_count > 0 && (
                <span className="text-amber-700 font-semibold">
                  · {sum.pending_count} {lang === 'vi' ? 'chờ duyệt' : 'pending'}
                </span>
              )}
              {sum && sum.unpaid_count > 0 && (
                <span className="text-rose-600 font-semibold">
                  · {sum.unpaid_count} {lang === 'vi' ? 'chưa đóng' : 'unpaid'}
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <div className="text-right mr-1">
            {sum ? (
              <div
                className={`text-sm font-bold font-mono tabular-nums ${
                  sum.pool_balance < 0 ? 'text-rose-700' : 'text-slate-950'
                }`}
              >
                {formatCurrency(sum.pool_balance, w.base_currency)}
              </div>
            ) : (
              <div className="h-4 w-20 rounded bg-slate-200/80 animate-pulse" />
            )}
            <div className="text-[11px] text-slate-400 font-mono">
              {t.modes[w.mode]}
            </div>
          </div>

          {isArchived ? (
            canRestore && onRestoreWorkspace ? (
              <motion.button
                type="button"
                whileTap={{ scale: 0.9 }}
                disabled={restoringId === w.id}
                onClick={(e) => void handleRestoreClick(e, w)}
                className="h-8 px-2.5 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-300 text-[11px] font-semibold text-amber-900 inline-flex items-center gap-1 shrink-0 disabled:opacity-50"
              >
                <RotateCcw className={`w-3.5 h-3.5 ${restoringId === w.id ? 'animate-spin' : ''}`} />
                <span className="hidden sm:inline">{lang === 'vi' ? 'Khôi phục' : 'Restore'}</span>
              </motion.button>
            ) : null
          ) : (
            <>
              {onQuickAddTransaction && (
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.88 }}
                  onClick={(e) => {
                    e.stopPropagation();
                    recordWorkspaceUsage(w.id);
                    onQuickAddTransaction(w.id);
                  }}
                  aria-label={lang === 'vi' ? `Ghi thu chi vào ${w.name}` : `Quick add to ${w.name}`}
                  title={lang === 'vi' ? 'Ghi nhanh thu/chi' : 'Quick add transaction'}
                  className="w-8 h-8 rounded-lg bg-sky-50 hover:bg-sky-100 border border-sky-200/80 text-[#0080EE] flex items-center justify-center shrink-0"
                >
                  <Plus className="w-4 h-4 stroke-[2.5]" />
                </motion.button>
              )}

              <motion.button
                type="button"
                whileTap={{ scale: 0.8 }}
                onClick={(e) => handleTogglePin(e, w)}
                aria-label={isPinned ? (lang === 'vi' ? 'Bỏ ghim' : 'Unpin') : (lang === 'vi' ? 'Ghim' : 'Pin')}
                className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 transition-colors ${
                  isPinned
                    ? 'bg-amber-50 text-amber-500'
                    : 'text-slate-300 hover:text-amber-500 hover:bg-slate-100'
                }`}
              >
                <Star className={`w-3.5 h-3.5 ${isPinned ? 'fill-amber-400 text-amber-500' : ''}`} />
              </motion.button>
            </>
          )}
        </div>
      </motion.div>
    );
  };

  const renderSection = (items: Workspace[], startIndex = 0) => {
    if (viewMode === 'compact') {
      return (
        <div className="bg-white border border-slate-200/95 rounded-2xl divide-y divide-slate-100 overflow-hidden shadow-xs">
          {items.map((w, i) => renderCompactRow(w, startIndex + i))}
        </div>
      );
    }
    return (
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {items.map((w, i) => renderGridCard(w, startIndex + i))}
      </div>
    );
  };

  const primaryCurrencyTotal = portfolioStats.currencyEntries[0];
  const secondaryCurrencyTotals = portfolioStats.currencyEntries.slice(1);

  return (
    <div className="space-y-5">
      {isLocalMode && (
        <div className="rounded-2xl border border-sky-200 bg-sky-50/90 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-2xs">
          <div className="flex items-start gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-white border border-sky-200 flex items-center justify-center text-brand shrink-0 mt-0.5">
              <HardDrive className="w-4 h-4" />
            </div>
            <div className="min-w-0 space-y-0.5">
              <div className="text-xs sm:text-sm font-bold text-slate-900">
                {lang === 'vi'
                  ? 'Đang ở chế độ Lưu trên máy (chưa đăng nhập Google)'
                  : 'Local-First Mode (Not signed in to Google)'}
              </div>
              <p className="text-[11px] sm:text-xs text-slate-600 leading-relaxed">
                {lang === 'vi'
                  ? 'Dữ liệu được lưu trực tiếp trong IndexedDB trên thiết bị này. Đăng nhập Google bất cứ lúc nào để đồng bộ đa máy, chia sẻ link Zalo và mời thành viên bằng QR.'
                  : 'Your data is stored safely in IndexedDB on this device. Sign in with Google anytime for multi-device Cloud sync, public Zalo links, and QR invites.'}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {onOpenSystemBackup && (
              <button
                type="button"
                onClick={onOpenSystemBackup}
                className="min-h-[38px] px-3 rounded-xl border border-sky-200 bg-white hover:bg-sky-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5"
              >
                <Database className="w-3.5 h-3.5 text-brand" />
                <span>{lang === 'vi' ? 'Sao lưu JSON' : 'JSON Backup'}</span>
              </button>
            )}
            {onRequestGoogleSignIn && (
              <button
                type="button"
                disabled={signingInGoogle}
                onClick={onRequestGoogleSignIn}
                className="min-h-[38px] px-3.5 rounded-xl bg-brand hover:bg-brand-hover disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-2xs"
              >
                <CloudUpload className="w-3.5 h-3.5" />
                <span>
                  {signingInGoogle
                    ? lang === 'vi'
                      ? 'Đang mở Google...'
                      : 'Signing in...'
                    : lang === 'vi'
                      ? 'Đăng nhập Google & đồng bộ'
                      : 'Sign in Google & Sync'}
                </span>
              </button>
            )}
          </div>
        </div>
      )}

      {renderRestoringBanner()}

      {!isLocalMode && pendingLocalSyncCount > 0 && onOpenLocalSyncModal && (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/90 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-2xs">
          <div className="flex items-start gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-white border border-emerald-200 flex items-center justify-center text-emerald-700 shrink-0 mt-0.5">
              <CloudUpload className="w-4 h-4" />
            </div>
            <div className="min-w-0 space-y-0.5">
              <div className="text-xs sm:text-sm font-bold text-slate-900">
                {lang === 'vi'
                  ? `Phát hiện ${pendingLocalSyncCount} quỹ lưu trên máy sẵn sàng đồng bộ`
                  : `${pendingLocalSyncCount} local fund(s) ready to sync to Cloud`}
              </div>
              <p className="text-[11px] sm:text-xs text-slate-600 leading-relaxed">
                {lang === 'vi'
                  ? 'Tải toàn bộ thành viên, kỳ quỹ, giao dịch và tài khoản bạn đã tạo trên máy lên tài khoản Google.'
                  : 'Upload members, cycles, transactions, and accounts created locally to your Google account.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenLocalSyncModal}
            className="shrink-0 min-h-[38px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 shadow-2xs"
          >
            <CloudUpload className="w-3.5 h-3.5" />
            <span>{lang === 'vi' ? 'Đồng bộ lên Cloud' : 'Sync to Cloud'}</span>
          </button>
        </div>
      )}

      {/* 1. PORTFOLIO HERO SUMMARY BANNER */}
      <motion.section
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
        className="hero-obsidian text-white rounded-2xl sm:rounded-3xl p-4 sm:p-5 shadow-md relative overflow-hidden"
      >
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div className="space-y-1.5 min-w-0 flex-1">
            <div className="flex items-center justify-between sm:justify-start gap-2 text-xs text-sky-100/90 font-medium">
              <span className="truncate">{lang === 'vi' ? 'Tổng số dư các Quỹ đang hoạt động' : 'Combined Balance Across Active Funds'}</span>
              <span className="shrink-0 px-2 py-0.5 rounded-full bg-white/15 border border-white/20 font-mono text-[11px] text-white font-semibold">
                {activeWorkspaces.length} {lang === 'vi' ? 'quỹ' : 'funds'}
              </span>
            </div>

            {primaryCurrencyTotal ? (
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <div className="text-2xl sm:text-3xl font-bold font-mono tabular-nums tracking-tight text-white">
                  {formatCurrency(primaryCurrencyTotal[1], primaryCurrencyTotal[0])}
                </div>
                {secondaryCurrencyTotals.map(([cur, amt]) => (
                  <span
                    key={cur}
                    className="text-xs sm:text-sm font-mono font-semibold text-sky-200 bg-white/10 border border-white/15 px-2.5 py-0.5 rounded-lg"
                  >
                    + {formatCurrency(amt, cur)}
                  </span>
                ))}
              </div>
            ) : activeWorkspaces.length === 0 ? (
              <div className="text-2xl sm:text-3xl font-bold font-mono tabular-nums tracking-tight text-white/80">
                {formatCurrency(0, 'VND')}
              </div>
            ) : (
              <div className="h-9 w-48 rounded-xl bg-white/15 animate-pulse" />
            )}

            {/* Clean 1-line portfolio breakdown + alert badges (filter pills live below toolbar) */}
            {(portfolioStats.groupCount > 0 ||
              portfolioStats.personalCount > 0 ||
              portfolioStats.orgCount > 0 ||
              portfolioStats.archivedCount > 0 ||
              portfolioStats.totalPending > 0 ||
              portfolioStats.totalUnpaid > 0) && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 pt-0.5">
                {(portfolioStats.groupCount > 0 ||
                  portfolioStats.personalCount > 0 ||
                  portfolioStats.orgCount > 0 ||
                  portfolioStats.archivedCount > 0) && (
                  <p className="text-xs text-sky-100/90 font-medium">
                    {[
                      portfolioStats.groupCount > 0
                        ? `${portfolioStats.groupCount} ${lang === 'vi' ? 'Nhóm' : 'Group'}`
                        : null,
                      portfolioStats.personalCount > 0
                        ? `${portfolioStats.personalCount} ${lang === 'vi' ? 'Cá nhân' : 'Personal'}`
                        : null,
                      portfolioStats.orgCount > 0
                        ? `${portfolioStats.orgCount} ${lang === 'vi' ? 'Tổ chức' : 'Org'}`
                        : null,
                      portfolioStats.archivedCount > 0
                        ? `${portfolioStats.archivedCount} ${lang === 'vi' ? 'Lưu trữ' : 'Archived'}`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                )}
                {portfolioStats.totalPending > 0 && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-400/20 border border-amber-300/35 text-[11px] text-amber-100 font-semibold">
                    <Clock className="w-3 h-3 text-amber-300" />
                    <span>
                      {portfolioStats.totalPending} {lang === 'vi' ? 'chờ duyệt' : 'pending'}
                    </span>
                  </span>
                )}
                {portfolioStats.totalUnpaid > 0 && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-400/20 border border-rose-300/35 text-[11px] text-rose-100 font-semibold">
                    <span className="w-1.5 h-1.5 rounded-full bg-rose-300" />
                    <span>
                      {portfolioStats.totalUnpaid} {lang === 'vi' ? 'chưa đóng' : 'unpaid'}
                    </span>
                  </span>
                )}
              </div>
            )}
          </div>

          <div className="w-full grid grid-cols-2 sm:w-auto sm:flex sm:flex-nowrap items-center gap-2 pt-3 border-t border-white/15 sm:pt-0 sm:border-t-0 shrink-0">
            <motion.button
              type="button"
              whileTap={{ scale: 0.96 }}
              onClick={onOpenSystemBackup || onImportDb}
              className="min-h-[40px] sm:min-h-[44px] px-3 sm:px-3.5 rounded-xl bg-white/14 hover:bg-white/24 border border-white/25 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
              title={
                lang === 'vi'
                  ? isLocalMode
                    ? 'Xuất sao lưu các quỹ trên máy hoặc khôi phục từ tệp JSON'
                    : 'Xuất sao lưu các quỹ trong tài khoản hoặc khôi phục từ tệp JSON'
                  : 'Export your workspaces backup or restore from JSON'
              }
            >
              <Database className="w-4 h-4 text-sky-200 shrink-0" />
              <span>{lang === 'vi' ? 'Sao lưu / Nhập' : 'Backup / Import'}</span>
            </motion.button>
            <motion.button
              type="button"
              whileTap={{ scale: 0.96 }}
              onClick={() => onCreateWorkspace()}
              className="min-h-[40px] sm:min-h-[44px] px-3 sm:px-4 rounded-xl bg-white hover:bg-sky-50 text-[#0066CC] text-xs sm:text-sm font-bold shadow-sm shadow-slate-950/15 inline-flex items-center justify-center gap-1.5 sm:gap-2 whitespace-nowrap shrink-0 transition-colors"
            >
              <Plus className="w-4 h-4 stroke-[2.5] shrink-0" />
              {lang === 'vi' ? (
                <span>Tạo quỹ mới</span>
              ) : (
                <>
                  <span className="sm:hidden">New Fund</span>
                  <span className="hidden sm:inline">Create New Fund</span>
                </>
              )}
            </motion.button>
          </div>
        </div>
      </motion.section>

      {/* 2. CONTROLS TOOLBAR: Search, Mode Filters, Sort & Grid/Compact Switch */}
      {(() => {
        const showModeFilter = activeWorkspaces.length > 1 || archivedWorkspaces.length > 0;
        const modeFilterOptions = [
          {
            value: 'ALL',
            label:
              lang === 'vi'
                ? `Đang hoạt động (${activeWorkspaces.length})`
                : `Active (${activeWorkspaces.length})`,
          },
          { value: 'GROUP', label: t.modes.GROUP },
          { value: 'PERSONAL', label: t.modes.PERSONAL },
          { value: 'ORGANIZATION', label: t.modes.ORGANIZATION },
          ...(archivedWorkspaces.length > 0
            ? [
                {
                  value: 'ARCHIVED',
                  label:
                    lang === 'vi'
                      ? `Đã lưu trữ (${archivedWorkspaces.length})`
                      : `Archived (${archivedWorkspaces.length})`,
                },
              ]
            : []),
        ];

        const renderViewModeToggle = (layoutSuffix: string) => (
          <div className="inline-flex items-center p-1 rounded-xl bg-white border border-slate-300 h-10 shrink-0">
            <button
              type="button"
              onClick={() => handleChangeViewMode('grid')}
              aria-pressed={viewMode === 'grid'}
              title={lang === 'vi' ? 'Xem dạng thẻ' : 'Card grid view'}
              className={`relative h-8 px-2.5 rounded-lg inline-flex items-center gap-1 text-xs font-semibold transition-colors ${
                viewMode === 'grid' ? 'text-brand' : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              {viewMode === 'grid' && (
                <motion.span
                  layoutId={`directory-view-pill-${layoutSuffix}`}
                  transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                  className="absolute inset-0 rounded-lg bg-sky-50 border border-sky-200/80"
                />
              )}
              <LayoutGrid className="relative z-10 w-3.5 h-3.5" />
              <span className="relative z-10 hidden sm:inline">
                {lang === 'vi' ? 'Thẻ' : 'Cards'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => handleChangeViewMode('compact')}
              aria-pressed={viewMode === 'compact'}
              title={lang === 'vi' ? 'Xem danh sách gọn' : 'Compact list view'}
              className={`relative h-8 px-2.5 rounded-lg inline-flex items-center gap-1 text-xs font-semibold transition-colors ${
                viewMode === 'compact' ? 'text-brand' : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              {viewMode === 'compact' && (
                <motion.span
                  layoutId={`directory-view-pill-${layoutSuffix}`}
                  transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                  className="absolute inset-0 rounded-lg bg-sky-50 border border-sky-200/80"
                />
              )}
              <List className="relative z-10 w-3.5 h-3.5" />
              <span className="relative z-10 hidden sm:inline">
                {lang === 'vi' ? 'Gọn' : 'Compact'}
              </span>
            </button>
          </div>
        );

        return (
          <div className="space-y-2.5">
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
              {/* Search (+ mobile view mode toggle on right) */}
              <div className="flex items-center gap-2 flex-1 min-w-0">
                <div className="relative flex-1 min-w-0">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={
                      lang === 'vi' ? 'Tìm nhanh tên quỹ hoặc kỳ quỹ...' : 'Search by fund or cycle name...'
                    }
                    className="w-full h-10 pl-10 pr-9 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 transition-all"
                  />
                  {query && (
                    <button
                      type="button"
                      onClick={() => setQuery('')}
                      aria-label={lang === 'vi' ? 'Xóa tìm kiếm' : 'Clear search'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full hover:bg-slate-100 text-slate-400 flex items-center justify-center"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                <div className="sm:hidden shrink-0">{renderViewModeToggle('mobile')}</div>
              </div>

              {/* Mobile: Filter + Sort custom selects side-by-side; Desktop: Sort + View Mode Toggle */}
              <div className="flex items-center gap-2 shrink-0">
                {showModeFilter && (
                  <div className="sm:hidden flex-1 min-w-0">
                    <AppSelect
                      value={modeFilter}
                      onChange={(val) => setModeFilter(val as 'ALL' | WorkspaceMode | 'ARCHIVED')}
                      ariaLabel={lang === 'vi' ? 'Lọc theo loại quỹ' : 'Filter by fund type'}
                      leadingIcon={<Filter className="w-3.5 h-3.5 text-slate-500" />}
                      className="w-full border-slate-300 font-semibold"
                      options={modeFilterOptions}
                    />
                  </div>
                )}

                <div className="flex-1 min-w-0 sm:flex-initial">
                  <AppSelect
                    value={sortBy}
                    onChange={(val) => setSortBy(val as SortOption)}
                    ariaLabel={lang === 'vi' ? 'Sắp xếp danh sách quỹ' : 'Sort funds'}
                    leadingIcon={<ArrowUpDown className="w-3.5 h-3.5 text-slate-500" />}
                    className="w-full sm:w-auto sm:min-w-[164px] border-slate-300 font-semibold"
                    options={[
                      { value: 'most_used', label: lang === 'vi' ? 'Hay dùng nhất' : 'Most used' },
                      { value: 'recent', label: lang === 'vi' ? 'Mới cập nhật' : 'Recently updated' },
                      {
                        value: 'highest_balance',
                        label: lang === 'vi' ? 'Số dư cao nhất' : 'Highest balance',
                      },
                      { value: 'name_asc', label: lang === 'vi' ? 'Tên A → Z' : 'Name A → Z' },
                    ]}
                  />
                </div>

                <div className="hidden sm:block shrink-0">{renderViewModeToggle('desktop')}</div>
              </div>
            </div>

            {/* Desktop/Tablet Mode Filter Pills (Mobile uses custom AppSelect above) */}
            {showModeFilter && (
              <div className="hidden sm:flex items-center gap-1.5 overflow-x-auto pb-0.5">
                {(['ALL', 'GROUP', 'PERSONAL', 'ORGANIZATION'] as const).map((m) => {
                  const active = modeFilter === m;
                  return (
                    <motion.button
                      key={m}
                      type="button"
                      whileTap={{ scale: 0.95 }}
                      onClick={() => setModeFilter(m)}
                      className={`relative px-3 py-1.5 rounded-xl border text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                        active
                          ? 'border-brand text-brand'
                          : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {active && (
                        <motion.span
                          layoutId="directory-mode-pill"
                          transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                          className="absolute inset-0 rounded-xl bg-sky-50"
                        />
                      )}
                      <span className="relative z-10">
                        {m === 'ALL'
                          ? lang === 'vi'
                            ? `Đang hoạt động (${activeWorkspaces.length})`
                            : `Active (${activeWorkspaces.length})`
                          : t.modes[m]}
                      </span>
                    </motion.button>
                  );
                })}

                {archivedWorkspaces.length > 0 && (
                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.95 }}
                    onClick={() => setModeFilter('ARCHIVED')}
                    className={`relative px-3 py-1.5 rounded-xl border text-xs font-semibold whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 transition-colors ${
                      modeFilter === 'ARCHIVED'
                        ? 'border-amber-400 text-amber-900'
                        : 'border-slate-300 bg-white text-slate-600 hover:bg-amber-50/50'
                    }`}
                  >
                    {modeFilter === 'ARCHIVED' && (
                      <motion.span
                        layoutId="directory-mode-pill"
                        transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                        className="absolute inset-0 rounded-xl bg-amber-50"
                      />
                    )}
                    <Archive className="relative z-10 w-3.5 h-3.5 text-amber-600" />
                    <span className="relative z-10">
                      {lang === 'vi'
                        ? `Đã lưu trữ (${archivedWorkspaces.length})`
                        : `Archived (${archivedWorkspaces.length})`}
                    </span>
                  </motion.button>
                )}
              </div>
            )}
          </div>
        );
      })()}

      {/* 3. FUNDS LIST (With Pinned Section Separation) */}
      {modeFilter === 'ARCHIVED' && filteredWorkspaces.length > 0 && (
        <div className="rounded-2xl bg-amber-50/80 border border-amber-200/90 px-4 py-3 text-xs text-amber-900 flex items-start gap-2.5">
          <Archive className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
          <p className="leading-relaxed">
            {lang === 'vi'
              ? 'Các quỹ đã lưu trữ không tính vào tổng số dư đang hoạt động và được ẩn khỏi thanh chuyển nhanh. Bạn vẫn có thể bấm vào từng quỹ để xem toàn bộ lịch sử giao dịch hoặc bấm Khôi phục quỹ bất cứ lúc nào.'
              : 'Archived funds are excluded from active balance totals and hidden from the quick switcher. You can open any fund to inspect its full history or restore it anytime.'}
          </p>
        </div>
      )}

      {filteredWorkspaces.length === 0 ? (
        <div className="bg-white border border-slate-200/95 rounded-2xl p-10 text-center space-y-2.5">
          <div className="text-sm font-semibold text-slate-700">
            {!query && modeFilter === 'ALL' && archivedWorkspaces.length > 0
              ? lang === 'vi'
                ? 'Hiện không có quỹ đang hoạt động nào.'
                : 'No active funds right now.'
              : lang === 'vi'
                ? 'Không tìm thấy quỹ nào phù hợp.'
                : 'No matching funds found.'}
          </div>
          {!query && modeFilter === 'ALL' && archivedWorkspaces.length > 0 ? (
            <button
              type="button"
              onClick={() => setModeFilter('ARCHIVED')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-50 border border-amber-300 text-xs font-semibold text-amber-900 hover:bg-amber-100"
            >
              <Archive className="w-3.5 h-3.5" />
              <span>
                {lang === 'vi'
                  ? `Xem ${archivedWorkspaces.length} quỹ đã lưu trữ`
                  : `View ${archivedWorkspaces.length} archived funds`}
              </span>
            </button>
          ) : (
            (query || modeFilter !== 'ALL') && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setModeFilter('ALL');
                }}
                className="text-xs font-semibold text-brand hover:underline"
              >
                {lang === 'vi' ? 'Xóa bộ lọc' : 'Reset filters'}
              </button>
            )
          )}
        </div>
      ) : (
        <div className="space-y-5">
          {pinnedVisible.length > 0 && unpinnedVisible.length > 0 ? (
            <>
              <div className="space-y-2.5">
                <div className="flex items-center gap-1.5 px-1 text-xs font-semibold uppercase tracking-wider text-amber-700">
                  <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-500" />
                  <span>{lang === 'vi' ? 'Quỹ đã ghim' : 'Pinned Funds'}</span>
                </div>
                {renderSection(pinnedVisible, 0)}
              </div>

              <div className="space-y-2.5">
                <div className="px-1 text-xs font-semibold uppercase tracking-wider text-slate-400">
                  {lang === 'vi' ? 'Các quỹ khác' : 'Other Funds'}
                </div>
                {renderSection(unpinnedVisible, pinnedVisible.length)}
              </div>
            </>
          ) : (
            renderSection(visibleWorkspaces, 0)
          )}

          {!isFiltering && filteredWorkspaces.length > visibleWorkspaces.length && !showAll && (
            <div className="flex justify-center pt-1">
              <button
                type="button"
                onClick={() => setShowAll(true)}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 hover:border-slate-300 text-xs font-semibold text-slate-700 shadow-xs transition-all"
              >
                <span>
                  {lang === 'vi'
                    ? `Xem thêm (còn ${filteredWorkspaces.length - visibleWorkspaces.length} quỹ)`
                    : `Show more (${filteredWorkspaces.length - visibleWorkspaces.length} more)`}
                </span>
                <ChevronDown className="w-4 h-4 text-slate-500" />
              </button>
            </div>
          )}

          {!isFiltering && showAll && filteredWorkspaces.length > (viewMode === 'compact' ? 15 : 9) && (
            <div className="flex justify-center pt-1">
              <button
                type="button"
                onClick={() => setShowAll(false)}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 hover:border-slate-300 text-xs font-semibold text-slate-700 shadow-xs transition-all"
              >
                <span>{lang === 'vi' ? 'Thu gọn danh sách' : 'Show fewer funds'}</span>
                <ChevronDown className="w-4 h-4 text-slate-500 rotate-180" />
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
