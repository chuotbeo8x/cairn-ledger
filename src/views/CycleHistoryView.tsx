import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
  Lock,
  Plus,
  Repeat,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import {
  ActiveNavTab,
  Cycle,
  CycleStatus,
  CycleSummarySnapshot,
  Lang,
  LedgerTransaction,
  Workspace,
  WorkspaceMember,
} from '../types/ledger.ts';
import {
  formatCurrency,
  formatDate,
} from '../core/ledgerMath.ts';
import {
  backfillCycleClosedSummary,
  buildCycleSummarySnapshot,
  createNewCycle,
  fetchCycleTransactionsOnce,
  getCachedCycleTransactions,
} from '../services/ledgerService.ts';
import { useDict } from '../i18n/translations.ts';

interface CycleHistoryViewProps {
  workspace: Workspace;
  cycles: Cycle[];
  activeCycle: Cycle | undefined;
  members: WorkspaceMember[];
  transactions: LedgerTransaction[];
  actorMember: WorkspaceMember | undefined;
  lang: Lang;
  onSelectCycle: (cycleId: string, navigateTo?: ActiveNavTab) => void;
  onToast: (msg: string) => void;
}

type StatusFilter = 'ALL' | CycleStatus;

const PAGE_SIZE = 10;

export const CycleHistoryView: React.FC<CycleHistoryViewProps> = ({
  workspace,
  cycles,
  activeCycle,
  members,
  transactions,
  actorMember,
  lang,
  onSelectCycle,
  onToast,
}) => {
  const t = useDict(lang);

  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [yearFilter, setYearFilter] = useState<string>('ALL');
  const [page, setPage] = useState<number>(1);

  // Lazy per-page computed summaries for visible rows without stored closed_summary
  const [hydratedSummaries, setHydratedSummaries] = useState<Record<string, CycleSummarySnapshot>>({});
  const [loadingCycleIds, setLoadingCycleIds] = useState<Record<string, boolean>>({});
  const backfilledRef = useRef<Set<string>>(new Set());

  // Create new cycle modal state
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newCycleName, setNewCycleName] = useState('');
  const [newCycleCode, setNewCycleCode] = useState('');
  const [newOpeningPool, setNewOpeningPool] = useState<number>(0);
  const [creating, setCreating] = useState(false);

  const canManageCycles =
    !workspace.archived &&
    (actorMember?.base_role === 'OWNER' || actorMember?.base_role === 'ADMIN');

  const isGroupOrOrg = workspace.mode !== 'PERSONAL';

  // Reset pagination & per-workspace hydrated cache when workspace changes
  useEffect(() => {
    setPage(1);
    setHydratedSummaries({});
    setLoadingCycleIds({});
  }, [workspace.id]);

  // Reset to page 1 when filters change
  useEffect(() => {
    setPage(1);
  }, [query, statusFilter, yearFilter]);

  // Live summary for the currently active cycle (already subscribed in real time)
  const activeCycleLiveSummary = useMemo(() => {
    if (!activeCycle) return null;
    return buildCycleSummarySnapshot(activeCycle, members, transactions);
  }, [activeCycle, members, transactions]);

  // Sort cycles: OPEN first, then SETTLING, then newest start_date / created_at
  const sortedCycles = useMemo(() => {
    return [...cycles].sort((a, b) => {
      if (a.status === 'OPEN' && b.status !== 'OPEN') return -1;
      if (b.status === 'OPEN' && a.status !== 'OPEN') return 1;
      if (a.status === 'SETTLING' && b.status === 'CLOSED') return -1;
      if (b.status === 'SETTLING' && a.status === 'CLOSED') return 1;
      const dateCmp = (b.start_date || '').localeCompare(a.start_date || '');
      if (dateCmp !== 0) return dateCmp;
      return (b.created_at || '').localeCompare(a.created_at || '');
    });
  }, [cycles]);

  const availableYears = useMemo(() => {
    const years = new Set<string>();
    for (const c of sortedCycles) {
      const yr = (c.start_date || c.created_at || '').slice(0, 4);
      if (/^\d{4}$/.test(yr)) years.add(yr);
    }
    return Array.from(years).sort((a, b) => b.localeCompare(a));
  }, [sortedCycles]);

  const openCycle = useMemo(
    () => cycles.find((c) => c.status === 'OPEN'),
    [cycles],
  );

  const counts = useMemo(() => {
    let open = 0;
    let settling = 0;
    let closed = 0;
    let cachedSnapshots = 0;
    for (const c of cycles) {
      if (c.status === 'OPEN') open += 1;
      else if (c.status === 'SETTLING') settling += 1;
      else closed += 1;
      if (c.closed_summary) cachedSnapshots += 1;
    }
    return { total: cycles.length, open, settling, closed, cachedSnapshots };
  }, [cycles]);

  const filteredCycles = useMemo(() => {
    const q = query.trim().toLowerCase();
    return sortedCycles.filter((cycle) => {
      const year = (cycle.start_date || cycle.created_at || '').slice(0, 4);
      if (statusFilter !== 'ALL' && cycle.status !== statusFilter) return false;
      if (yearFilter !== 'ALL' && year !== yearFilter) return false;
      if (q) {
        const hay = `${cycle.name} ${cycle.code} ${cycle.start_date} ${cycle.end_date}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [sortedCycles, query, statusFilter, yearFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredCycles.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);

  const paginatedCycles = useMemo(() => {
    const startIdx = (safePage - 1) * PAGE_SIZE;
    return filteredCycles.slice(startIdx, startIdx + PAGE_SIZE);
  }, [filteredCycles, safePage]);

  // Lazily hydrate ONLY the cycles on the current visible page that lack a stored closed_summary
  useEffect(() => {
    let cancelled = false;
    const missing = paginatedCycles.filter((c) => {
      if (activeCycle && c.id === activeCycle.id) return false;
      if (c.closed_summary) return false;
      if (hydratedSummaries[c.id]) return false;
      return true;
    });

    if (missing.length === 0) return;

    // Immediately satisfy any cycle already sitting in in-memory cache
    const fromCache: Record<string, CycleSummarySnapshot> = {};
    const toFetch: Cycle[] = [];
    for (const c of missing) {
      const cachedTxs = getCachedCycleTransactions(workspace.id, c.id);
      if (cachedTxs) {
        fromCache[c.id] = buildCycleSummarySnapshot(c, members, cachedTxs);
      } else {
        toFetch.push(c);
      }
    }

    if (Object.keys(fromCache).length > 0) {
      setHydratedSummaries((prev) => ({ ...prev, ...fromCache }));
    }

    if (toFetch.length === 0) return;

    setLoadingCycleIds((prev) => {
      const next = { ...prev };
      for (const c of toFetch) next[c.id] = true;
      return next;
    });

    void Promise.all(
      toFetch.map(async (c) => {
        try {
          const txs = await fetchCycleTransactionsOnce(workspace.id, c.id, c.status === 'CLOSED');
          if (cancelled) return;
          const summary = buildCycleSummarySnapshot(c, members, txs);
          setHydratedSummaries((prev) => ({ ...prev, [c.id]: summary }));

          // One-time immutable backfill for legacy CLOSED cycles so future views cost 0 tx reads
          const backfillKey = `${workspace.id}:${c.id}`;
          if (
            c.status === 'CLOSED' &&
            !c.closed_summary &&
            canManageCycles &&
            !backfilledRef.current.has(backfillKey)
          ) {
            backfilledRef.current.add(backfillKey);
            void backfillCycleClosedSummary(workspace.id, c.id, summary);
          }
        } catch {
          // Non-fatal: row gracefully keeps fallback opening balance display
        } finally {
          if (!cancelled) {
            setLoadingCycleIds((prev) => {
              const next = { ...prev };
              delete next[c.id];
              return next;
            });
          }
        }
      }),
    );

    return () => {
      cancelled = true;
    };
  }, [paginatedCycles, workspace.id, activeCycle, members, hydratedSummaries, canManageCycles]);

  const resolveCycleSummary = (cycle: Cycle): { summary: CycleSummarySnapshot | null; loading: boolean } => {
    if (activeCycle && cycle.id === activeCycle.id && activeCycleLiveSummary) {
      return { summary: activeCycleLiveSummary, loading: false };
    }
    if (cycle.closed_summary) {
      return { summary: cycle.closed_summary, loading: false };
    }
    if (hydratedSummaries[cycle.id]) {
      return { summary: hydratedSummaries[cycle.id], loading: false };
    }
    return { summary: null, loading: Boolean(loadingCycleIds[cycle.id]) };
  };

  const hasActiveFilters = query.trim().length > 0 || statusFilter !== 'ALL' || yearFilter !== 'ALL';

  const suggestDefaultCycle = () => {
    const now = new Date();
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const yyyy = now.getFullYear();
    setNewCycleName(lang === 'vi' ? `Tháng ${mm}/${yyyy}` : `${yyyy}-${mm}`);
    setNewCycleCode(`T${mm}-${String(yyyy).slice(-2)}`);
    setNewOpeningPool(0);
    setShowCreateModal(true);
  };

  const handleCreateCycle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actorMember || !newCycleName.trim()) return;
    setCreating(true);
    try {
      const created = await createNewCycle({
        workspace,
        name: newCycleName.trim(),
        code: newCycleCode.trim() || `K${Date.now().toString().slice(-2)}`,
        settlementMode: workspace.default_settlement_mode,
        rolloverMode: workspace.default_rollover_mode,
        openingPoolBalance: Math.max(0, Math.round(newOpeningPool || 0)),
        actor: actorMember,
      });
      setShowCreateModal(false);
      setNewCycleName('');
      setNewCycleCode('');
      setNewOpeningPool(0);
      onToast(lang === 'vi' ? `Đã tạo kỳ mới: ${created.name}` : `Created new cycle: ${created.name}`);
      onSelectCycle(created.id, 'overview');
    } catch (err) {
      onToast((err as Error).message || (lang === 'vi' ? 'Không thể tạo kỳ mới.' : 'Failed to create cycle.'));
    } finally {
      setCreating(false);
    }
  };

  const renderStatusText = (status: CycleStatus) => {
    if (status === 'OPEN') {
      return (
        <span className="font-semibold text-emerald-700">
          {t.cycleStatuses.OPEN}
        </span>
      );
    }
    if (status === 'SETTLING') {
      return (
        <span className="font-semibold text-amber-700">
          {t.cycleStatuses.SETTLING}
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 font-medium text-slate-500">
        <Lock className="w-3 h-3" />
        <span>{t.cycleStatuses.CLOSED}</span>
      </span>
    );
  };

  const pageNumbers = useMemo(() => {
    const pages: Array<number | 'ellipsis'> = [];
    if (totalPages <= 5) {
      for (let i = 1; i <= totalPages; i += 1) pages.push(i);
      return pages;
    }
    pages.push(1);
    if (safePage > 3) pages.push('ellipsis');
    const start = Math.max(2, safePage - 1);
    const end = Math.min(totalPages - 1, safePage + 1);
    for (let i = start; i <= end; i += 1) pages.push(i);
    if (safePage < totalPages - 2) pages.push('ellipsis');
    pages.push(totalPages);
    return pages;
  }, [totalPages, safePage]);

  const rangeStart = filteredCycles.length === 0 ? 0 : (safePage - 1) * PAGE_SIZE + 1;
  const rangeEnd = Math.min(filteredCycles.length, safePage * PAGE_SIZE);

  return (
    <div className="space-y-5">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1 min-w-0">
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
            {lang === 'vi' ? 'Lịch sử kỳ quỹ' : 'Cycle History'}
          </h1>
          <p className="text-sm text-slate-500">
            {lang === 'vi'
              ? 'Tra cứu, so sánh thu chi qua các kỳ và chọn kỳ quỹ bạn muốn xem chi tiết.'
              : 'Browse past cycles, compare totals, and switch the active cycle you are viewing.'}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          {openCycle && activeCycle && activeCycle.id !== openCycle.id && (
            <button
              type="button"
              onClick={() => onSelectCycle(openCycle.id, 'overview')}
              className="min-h-[40px] px-3.5 rounded-xl border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>
                {lang === 'vi' ? `Về kỳ đang mở (${openCycle.code})` : `Back to open (${openCycle.code})`}
              </span>
            </button>
          )}
          {canManageCycles && (
            <button
              type="button"
              onClick={suggestDefaultCycle}
              className="min-h-[40px] px-4 rounded-xl bg-brand hover:bg-brand-hover text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-xs shadow-brand/20 transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4 stroke-[2.5]" />
              <span>{lang === 'vi' ? 'Tạo kỳ mới' : 'New Cycle'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Single-elevation Summary Strip */}
      <div className="bg-white rounded-2xl border border-slate-200 grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 divide-x divide-slate-100 overflow-hidden">
        <div className="p-4">
          <div className="text-xs font-medium text-slate-500">
            {lang === 'vi' ? 'Đang xem hiện tại' : 'Currently Viewing'}
          </div>
          <div className="text-sm font-bold text-slate-900 mt-1 truncate">
            {activeCycle ? activeCycle.name : '—'}
          </div>
          {activeCycle && (
            <div className="text-xs text-slate-500 mt-0.5 flex items-center gap-1.5">
              <span className="font-mono">{activeCycle.code}</span>
              <span aria-hidden="true">·</span>
              {renderStatusText(activeCycle.status)}
            </div>
          )}
        </div>

        <div className="p-4">
          <div className="text-xs font-medium text-slate-500">
            {lang === 'vi' ? 'Tổng số kỳ quỹ' : 'Total Cycles'}
          </div>
          <div className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">
            {counts.total}
          </div>
          <div className="text-xs text-slate-500 mt-0.5">
            {lang === 'vi'
              ? `${counts.open} đang mở · ${counts.closed} đã khóa`
              : `${counts.open} open · ${counts.closed} closed`}
          </div>
        </div>

        <div className="p-4">
          <div className="text-xs font-medium text-slate-500">
            {lang === 'vi' ? 'Đang chờ chốt sổ' : 'In Settlement'}
          </div>
          <div className="text-xl font-bold font-mono tabular-nums text-amber-700 mt-1">
            {counts.settling}
          </div>
          <div className="text-xs text-slate-500 mt-0.5">
            {lang === 'vi' ? 'Cần rà soát công nợ' : 'Pending final close'}
          </div>
        </div>

        <div className="p-4">
          <div className="text-xs font-medium text-slate-500">
            {lang === 'vi' ? 'Giao dịch kỳ đang xem' : 'Active Cycle Entries'}
          </div>
          <div className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">
            {activeCycleLiveSummary?.approved_tx_count ?? 0}
          </div>
          <div className="text-xs text-slate-500 mt-0.5">
            {lang === 'vi'
              ? `Trên ${availableYears.length || 1} năm hoạt động`
              : `Across ${availableYears.length || 1} year(s)`}
          </div>
        </div>
      </div>

      {/* Main Table Card with Filter Toolbar & Pagination */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
        {/* Toolbar */}
        <div className="p-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          {/* Search Input */}
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={
                lang === 'vi'
                  ? 'Tìm theo tên kỳ, mã kỳ hoặc ngày...'
                  : 'Search by cycle name, code, or date...'
              }
              className="w-full h-10 pl-9 pr-8 rounded-xl bg-slate-50 border border-slate-200 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-brand/25 focus:bg-white transition-colors"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 p-1"
                aria-label={lang === 'vi' ? 'Xóa từ khóa' : 'Clear search'}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Status Segmented Filter + Year Select */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center p-1 rounded-xl bg-slate-100 gap-0.5 overflow-x-auto max-w-full">
              {(
                [
                  { id: 'ALL', label: lang === 'vi' ? 'Tất cả' : 'All' },
                  { id: 'OPEN', label: t.cycleStatuses.OPEN },
                  { id: 'SETTLING', label: t.cycleStatuses.SETTLING },
                  { id: 'CLOSED', label: t.cycleStatuses.CLOSED },
                ] as Array<{ id: StatusFilter; label: string }>
              ).map((tab) => {
                const selected = statusFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setStatusFilter(tab.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                      selected
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            {availableYears.length > 0 && (
              <select
                value={yearFilter}
                onChange={(e) => setYearFilter(e.target.value)}
                aria-label={lang === 'vi' ? 'Lọc theo năm' : 'Filter by year'}
                className="h-9 px-3 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-brand/25"
              >
                <option value="ALL">
                  {lang === 'vi' ? 'Tất cả các năm' : 'All years'}
                </option>
                {availableYears.map((yr) => (
                  <option key={yr} value={yr}>
                    {lang === 'vi' ? `Năm ${yr}` : yr}
                  </option>
                ))}
              </select>
            )}

            {hasActiveFilters && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setStatusFilter('ALL');
                  setYearFilter('ALL');
                }}
                className="h-9 px-3 rounded-xl text-xs font-semibold text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors whitespace-nowrap shrink-0"
              >
                {lang === 'vi' ? 'Xóa lọc' : 'Reset'}
              </button>
            )}
          </div>
        </div>

        {/* Empty State */}
        {paginatedCycles.length === 0 ? (
          <div className="py-14 px-6 text-center space-y-3">
            <div className="w-11 h-11 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto">
              <Calendar className="w-5 h-5" />
            </div>
            <div className="space-y-1">
              <div className="text-sm font-bold text-slate-900">
                {cycles.length === 0
                  ? lang === 'vi'
                    ? 'Chưa có kỳ quỹ nào'
                    : 'No cycles yet'
                  : lang === 'vi'
                    ? 'Không tìm thấy kỳ quỹ phù hợp'
                    : 'No matching cycles'}
              </div>
              <p className="text-xs text-slate-500 max-w-sm mx-auto">
                {cycles.length === 0
                  ? lang === 'vi'
                    ? 'Tạo kỳ quỹ đầu tiên để bắt đầu ghi nhận thu chi và theo dõi số dư theo từng giai đoạn.'
                    : 'Create your first cycle to start recording transactions and tracking balances.'
                  : lang === 'vi'
                    ? 'Thử đổi năm, trạng thái hoặc xóa từ khóa tìm kiếm.'
                    : 'Try changing the year, status filter, or clearing your search query.'}
              </p>
            </div>
            {cycles.length === 0 && canManageCycles ? (
              <button
                type="button"
                onClick={suggestDefaultCycle}
                className="min-h-[40px] px-4 rounded-xl bg-brand hover:bg-brand-hover text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
              >
                <Plus className="w-4 h-4" />
                <span>{lang === 'vi' ? 'Tạo kỳ đầu tiên' : 'Create First Cycle'}</span>
              </button>
            ) : hasActiveFilters ? (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setStatusFilter('ALL');
                  setYearFilter('ALL');
                }}
                className="min-h-[40px] px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition-colors"
              >
                {lang === 'vi' ? 'Hiển thị tất cả kỳ' : 'Show all cycles'}
              </button>
            ) : null}
          </div>
        ) : (
          <>
            {/* Desktop Data Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                    <th className="py-3 pl-5 pr-3">
                      {lang === 'vi' ? 'Kỳ quỹ & Thời gian' : 'Cycle & Period'}
                    </th>
                    <th className="py-3 px-3 text-right whitespace-nowrap">
                      {lang === 'vi' ? 'Giao dịch' : 'Entries'}
                    </th>
                    <th className="py-3 px-3 text-right whitespace-nowrap">
                      {lang === 'vi' ? 'Tổng thu' : 'Inflow'}
                    </th>
                    <th className="py-3 px-3 text-right whitespace-nowrap">
                      {lang === 'vi' ? 'Tổng chi' : 'Outflow'}
                    </th>
                    <th className="py-3 px-3 text-right whitespace-nowrap">
                      {lang === 'vi' ? 'Số dư quỹ' : 'Pool Balance'}
                    </th>
                    <th className="py-3 pl-3 pr-5 text-right whitespace-nowrap">
                      {lang === 'vi' ? 'Thao tác' : 'Action'}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {paginatedCycles.map((cycle) => {
                    const isActive = cycle.id === activeCycle?.id;
                    const { summary, loading } = resolveCycleSummary(cycle);
                    return (
                      <tr
                        key={cycle.id}
                        onClick={() => onSelectCycle(cycle.id, 'overview')}
                        className={`cursor-pointer transition-colors ${
                          isActive
                            ? 'bg-sky-50/60 hover:bg-sky-50'
                            : 'hover:bg-slate-50/90'
                        }`}
                      >
                        <td className="py-3.5 pl-5 pr-3">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="font-bold text-slate-900 break-words">
                              {cycle.name}
                            </span>
                            {isActive && (
                              <span className="text-xs font-semibold text-brand inline-flex items-center gap-0.5 shrink-0">
                                <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                                <span>{lang === 'vi' ? 'Đang xem' : 'Viewing'}</span>
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-slate-500 mt-0.5 flex items-center gap-1.5 flex-wrap">
                            <span className="font-mono tabular-nums text-slate-600">{cycle.code}</span>
                            <span aria-hidden="true">·</span>
                            {renderStatusText(cycle.status)}
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">
                              {formatDate(cycle.start_date)} → {cycle.end_date ? formatDate(cycle.end_date) : (lang === 'vi' ? 'Hiện tại' : 'Present')}
                            </span>
                          </div>
                        </td>

                        <td className="py-3.5 px-3 text-right whitespace-nowrap">
                          {loading || !summary ? (
                            <div className="h-4 w-10 ml-auto rounded bg-slate-100 animate-pulse" />
                          ) : (
                            <>
                              <div className="font-mono tabular-nums font-semibold text-slate-800">
                                {summary.approved_tx_count}
                              </div>
                              {summary.pending_tx_count > 0 && (
                                <div className="text-[11px] font-medium text-amber-700">
                                  +{summary.pending_tx_count} {lang === 'vi' ? 'chờ duyệt' : 'pending'}
                                </div>
                              )}
                            </>
                          )}
                        </td>

                        <td className="py-3.5 px-3 text-right font-mono tabular-nums font-semibold text-emerald-700 whitespace-nowrap">
                          {loading || !summary ? (
                            <div className="h-4 w-20 ml-auto rounded bg-slate-100 animate-pulse" />
                          ) : (
                            formatCurrency(summary.total_contributions, workspace.base_currency)
                          )}
                        </td>

                        <td className="py-3.5 px-3 text-right font-mono tabular-nums font-semibold text-rose-700 whitespace-nowrap">
                          {loading || !summary ? (
                            <div className="h-4 w-20 ml-auto rounded bg-slate-100 animate-pulse" />
                          ) : (
                            formatCurrency(summary.total_expenses, workspace.base_currency)
                          )}
                        </td>

                        <td className="py-3.5 px-3 text-right whitespace-nowrap">
                          {loading || !summary ? (
                            <div className="h-4 w-24 ml-auto rounded bg-slate-100 animate-pulse" />
                          ) : (
                            <>
                              <div className="font-mono tabular-nums font-bold text-slate-900">
                                {formatCurrency(summary.pool_balance, workspace.base_currency)}
                              </div>
                              {cycle.opening_pool_balance > 0 && (
                                <div className="text-[11px] font-mono tabular-nums text-slate-400">
                                  {lang === 'vi' ? 'Đầu kỳ: ' : 'Open: '}
                                  {formatCurrency(cycle.opening_pool_balance, workspace.base_currency)}
                                </div>
                              )}
                            </>
                          )}
                        </td>

                        <td
                          className="py-3.5 pl-3 pr-5 text-right whitespace-nowrap"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {isGroupOrOrg && cycle.status !== 'CLOSED' && (
                              <button
                                type="button"
                                onClick={() => onSelectCycle(cycle.id, 'settlement')}
                                title={lang === 'vi' ? 'Mở Quyết toán kỳ này' : 'Open Settlement for this cycle'}
                                className="h-9 px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0"
                              >
                                <Repeat className="w-3.5 h-3.5 text-slate-500" />
                                <span>{lang === 'vi' ? 'Chốt kỳ' : 'Settle'}</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => onSelectCycle(cycle.id, 'overview')}
                              className={`h-9 px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 ${
                                isActive
                                  ? 'bg-brand text-white hover:bg-brand-hover'
                                  : 'border border-slate-200 bg-white text-slate-800 hover:border-brand/40 hover:text-brand'
                              }`}
                            >
                              <span>
                                {isActive
                                  ? lang === 'vi'
                                    ? 'Vào tổng quan'
                                    : 'Open'
                                  : lang === 'vi'
                                    ? 'Xem kỳ này'
                                    : 'Select'}
                              </span>
                              <ArrowRight className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile List */}
            <div className="md:hidden divide-y divide-slate-100">
              {paginatedCycles.map((cycle) => {
                const isActive = cycle.id === activeCycle?.id;
                const { summary, loading } = resolveCycleSummary(cycle);
                return (
                  <div
                    key={cycle.id}
                    onClick={() => onSelectCycle(cycle.id, 'overview')}
                    className={`p-4 space-y-3 transition-colors active:bg-slate-50 ${
                      isActive ? 'bg-sky-50/50' : 'bg-white'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="text-sm font-bold text-slate-900 break-words">
                            {cycle.name}
                          </span>
                          {isActive && (
                            <span className="text-xs font-semibold text-brand inline-flex items-center gap-0.5 shrink-0">
                              <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                              <span>{lang === 'vi' ? 'Đang xem' : 'Viewing'}</span>
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-500 flex items-center gap-1.5 flex-wrap">
                          <span className="font-mono tabular-nums text-slate-600">{cycle.code}</span>
                          <span aria-hidden="true">·</span>
                          {renderStatusText(cycle.status)}
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">
                            {formatDate(cycle.start_date)} → {cycle.end_date ? formatDate(cycle.end_date) : '...'}
                          </span>
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="text-xs text-slate-400">
                          {lang === 'vi' ? 'Số dư quỹ' : 'Balance'}
                        </div>
                        {loading || !summary ? (
                          <div className="h-4 w-20 ml-auto mt-1 rounded bg-slate-100 animate-pulse" />
                        ) : (
                          <div className="text-sm font-bold font-mono tabular-nums text-slate-900">
                            {formatCurrency(summary.pool_balance, workspace.base_currency)}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs pt-2 border-t border-slate-100">
                      {loading || !summary ? (
                        <div className="h-4 w-36 rounded bg-slate-100 animate-pulse" />
                      ) : (
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono tabular-nums">
                          <span className="text-emerald-700 font-semibold">
                            +{formatCurrency(summary.total_contributions, workspace.base_currency)}
                          </span>
                          <span className="text-rose-700 font-semibold">
                            -{formatCurrency(summary.total_expenses, workspace.base_currency)}
                          </span>
                          <span className="text-slate-500">
                            {summary.approved_tx_count} {lang === 'vi' ? 'GD' : 'tx'}
                            {summary.pending_tx_count > 0 ? ` (+${summary.pending_tx_count})` : ''}
                          </span>
                        </div>
                      )}

                      <div
                        className="flex items-center gap-1.5 shrink-0 ml-auto"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {isGroupOrOrg && cycle.status !== 'CLOSED' && (
                          <button
                            type="button"
                            onClick={() => onSelectCycle(cycle.id, 'settlement')}
                            className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700"
                          >
                            {lang === 'vi' ? 'Chốt kỳ' : 'Settle'}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onSelectCycle(cycle.id, 'overview')}
                          className="min-h-[36px] px-3 rounded-lg bg-brand text-white text-xs font-semibold inline-flex items-center gap-1"
                        >
                          <span>{lang === 'vi' ? 'Xem' : 'Open'}</span>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Pagination Footer */}
            {filteredCycles.length > PAGE_SIZE && (
              <div className="px-4 sm:px-5 py-3.5 border-t border-slate-200 bg-slate-50/50 flex flex-col sm:flex-row items-center justify-between gap-3">
                <div className="text-xs text-slate-500 font-mono tabular-nums">
                  {lang === 'vi'
                    ? `Hiển thị ${rangeStart}–${rangeEnd} trên ${filteredCycles.length} kỳ`
                    : `Showing ${rangeStart}–${rangeEnd} of ${filteredCycles.length} cycles`}
                </div>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={safePage <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1 disabled:opacity-40 disabled:pointer-events-none transition-colors"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    <span>{lang === 'vi' ? 'Trước' : 'Prev'}</span>
                  </button>

                  {pageNumbers.map((item, idx) =>
                    item === 'ellipsis' ? (
                      <span
                        key={`ellipsis-${idx}`}
                        className="px-1.5 text-xs text-slate-400 select-none"
                      >
                        …
                      </span>
                    ) : (
                      <button
                        key={item}
                        type="button"
                        onClick={() => setPage(item)}
                        className={`min-w-[36px] min-h-[36px] px-2 rounded-lg text-xs font-mono font-semibold tabular-nums transition-colors ${
                          item === safePage
                            ? 'bg-brand text-white shadow-xs'
                            : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {item}
                      </button>
                    ),
                  )}

                  <button
                    type="button"
                    disabled={safePage >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1 disabled:opacity-40 disabled:pointer-events-none transition-colors"
                  >
                    <span>{lang === 'vi' ? 'Sau' : 'Next'}</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Create New Cycle Modal */}
      {showCreateModal && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/50 backdrop-blur-[2px] p-0 sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget && !creating) setShowCreateModal(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-3xl border border-slate-200 shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  {lang === 'vi' ? 'Tạo kỳ quỹ mới' : 'Create New Cycle'}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {lang === 'vi'
                    ? 'Tạo độc lập một kỳ mới. Nếu muốn chuyển số dư từ kỳ cũ, dùng mục Quyết toán kỳ.'
                    : 'Start a fresh cycle. To roll over balances from an existing cycle, use Settlement.'}
                </p>
              </div>
              <button
                type="button"
                disabled={creating}
                onClick={() => setShowCreateModal(false)}
                className="w-9 h-9 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 inline-flex items-center justify-center shrink-0"
                aria-label={t.common.close}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateCycle} className="p-5 space-y-4">
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-700">
                  {lang === 'vi' ? 'Tên kỳ quỹ' : 'Cycle Name'}
                </label>
                <input
                  type="text"
                  required
                  maxLength={120}
                  value={newCycleName}
                  onChange={(e) => setNewCycleName(e.target.value)}
                  placeholder={lang === 'vi' ? 'VD: Tháng 12/2026 hoặc Chuyến Đà Lạt' : 'e.g., Dec 2026 or Dalat Trip'}
                  className="w-full h-11 px-3.5 rounded-xl border border-slate-200 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand/25 focus:border-brand"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-slate-700">
                    {lang === 'vi' ? 'Mã ngắn' : 'Short Code'}
                  </label>
                  <input
                    type="text"
                    maxLength={24}
                    value={newCycleCode}
                    onChange={(e) => setNewCycleCode(e.target.value.toUpperCase())}
                    placeholder="T12-26"
                    className="w-full h-11 px-3.5 rounded-xl border border-slate-200 font-mono text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand/25 focus:border-brand"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-slate-700">
                    {lang === 'vi'
                      ? `Số dư đầu kỳ (${workspace.base_currency})`
                      : `Opening Pool (${workspace.base_currency})`}
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="any"
                    value={newOpeningPool || ''}
                    onChange={(e) => setNewOpeningPool(Number(e.target.value) || 0)}
                    placeholder="0"
                    className="w-full h-11 px-3.5 rounded-xl border border-slate-200 font-mono text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand/25 focus:border-brand"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  disabled={creating}
                  onClick={() => setShowCreateModal(false)}
                  className="min-h-[42px] px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="submit"
                  disabled={creating || !newCycleName.trim()}
                  className="min-h-[42px] px-5 rounded-xl bg-brand hover:bg-brand-hover text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  <Plus className="w-4 h-4" />
                  <span>
                    {creating
                      ? lang === 'vi'
                        ? 'Đang tạo...'
                        : 'Creating...'
                      : lang === 'vi'
                        ? 'Tạo kỳ mới'
                        : 'Create Cycle'}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
