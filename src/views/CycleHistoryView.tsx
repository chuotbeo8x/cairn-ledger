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
  Fund,
  Lang,
  LedgerTransaction,
  PaymentAccount,
  Workspace,
  WorkspaceMember,
} from '../types/ledger.ts';
import {
  formatCurrency,
  formatDate,
  generateCycleCodeFromName,
  getEffectiveWorkspaceRole,
  suggestNextCycleInfo,
} from '../core/ledgerMath.ts';
import {
  createNewCycle,
  executeInterCycleRollover,
  transitionCycleState,
} from '../services/ledger/cycleAndSettlementService.ts';
import {
  backfillCycleClosedSummary,
  buildCycleSummarySnapshot,
  fetchCycleTransactionsOnce,
  getCachedCycleTransactions,
} from '../services/ledger/subscriptionService.ts';
import { useDict } from '../i18n/translations.ts';
import { AppSelect } from '../components/AppSelect.tsx';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock.ts';
import { useEscapeKey } from '../hooks/useEscapeKey.ts';
import {
  getBottomSheetOverlayStyle,
  getBottomSheetPanelMaxHeight,
  useVisualViewport,
} from '../hooks/useVisualViewport.ts';
import { normalizeSearchText } from '../core/searchText.ts';

interface CycleHistoryViewProps {
  workspace: Workspace;
  cycles: Cycle[];
  activeCycle: Cycle | undefined;
  members: WorkspaceMember[];
  funds?: Fund[];
  accounts?: PaymentAccount[];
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
  funds = [],
  accounts = [],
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
  const [newOpeningPool, setNewOpeningPool] = useState<number>(0);
  const [carryPrevClosing, setCarryPrevClosing] = useState<boolean>(false);
  const [creating, setCreating] = useState(false);

  // Personal mode close/rollover modal state
  const [showPersonalCloseModal, setShowPersonalCloseModal] = useState(false);
  const [personalCloseAction, setPersonalCloseAction] = useState<'ROLLOVER' | 'CLOSE_ONLY'>('ROLLOVER');
  const [personalNextName, setPersonalNextName] = useState('');
  const [personalCarryBalance, setPersonalCarryBalance] = useState(true);
  const [personalSourceTxs, setPersonalSourceTxs] = useState<LedgerTransaction[]>([]);
  const [personalBusy, setPersonalBusy] = useState(false);

  const anyModalOpen = showCreateModal || showPersonalCloseModal;
  useBodyScrollLock(anyModalOpen);
  const vp = useVisualViewport(anyModalOpen);
  const createModalMaxHeight = getBottomSheetPanelMaxHeight(vp, 16);
  useEscapeKey(showCreateModal && !creating, () => setShowCreateModal(false));
  useEscapeKey(showPersonalCloseModal && !personalBusy, () => setShowPersonalCloseModal(false));

  const effectiveRole = getEffectiveWorkspaceRole(workspace, actorMember);
  const canManageCycles =
    !workspace.archived &&
    (effectiveRole === 'OWNER' || effectiveRole === 'ADMIN');

  const isGroupOrOrg = workspace.mode !== 'PERSONAL';

  // Reset pagination, filters, modals & per-workspace hydrated cache when workspace changes
  useEffect(() => {
    setPage(1);
    setQuery('');
    setStatusFilter('ALL');
    setYearFilter('ALL');
    setShowCreateModal(false);
    setShowPersonalCloseModal(false);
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

  const activeUnclosedCycle = useMemo(
    () => cycles.find((c) => c.status === 'OPEN') || cycles.find((c) => c.status === 'SETTLING'),
    [cycles],
  );

  const latestClosedCycle = useMemo(
    () =>
      [...cycles]
        .filter((c) => c.status === 'CLOSED')
        .sort((a, b) =>
          (b.closed_at || b.end_date || b.created_at || '').localeCompare(
            a.closed_at || a.end_date || a.created_at || '',
          ),
        )[0],
    [cycles],
  );

  const latestClosedBalance = useMemo(() => {
    if (!latestClosedCycle) return 0;
    const summary =
      latestClosedCycle.closed_summary ??
      (activeCycle?.id === latestClosedCycle.id ? activeCycleLiveSummary : undefined) ??
      hydratedSummaries[latestClosedCycle.id];
    return Math.max(0, Math.round(summary?.pool_balance ?? 0));
  }, [latestClosedCycle, activeCycle?.id, activeCycleLiveSummary, hydratedSummaries]);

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
    const q = normalizeSearchText(query);
    return sortedCycles.filter((cycle) => {
      const year = (cycle.start_date || cycle.created_at || '').slice(0, 4);
      if (statusFilter !== 'ALL' && cycle.status !== statusFilter) return false;
      if (yearFilter !== 'ALL' && year !== yearFilter) return false;
      if (q) {
        const hay = normalizeSearchText(
          `${cycle.name} ${cycle.code} ${cycle.start_date} ${cycle.end_date}`,
        );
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

  const autoCycleCode = useMemo(
    () =>
      generateCycleCodeFromName(
        newCycleName,
        cycles.map((c) => c.code),
      ),
    [newCycleName, cycles],
  );

  const personalNextCode = useMemo(
    () =>
      generateCycleCodeFromName(
        personalNextName,
        cycles.map((c) => c.code),
      ),
    [personalNextName, cycles],
  );

  const personalSourceBalance = useMemo(() => {
    if (!activeUnclosedCycle) return 0;
    if (activeUnclosedCycle.closed_summary) {
      return Math.max(0, Math.round(activeUnclosedCycle.closed_summary.pool_balance));
    }
    return Math.max(
      0,
      Math.round(
        buildCycleSummarySnapshot(activeUnclosedCycle, members, personalSourceTxs).pool_balance,
      ),
    );
  }, [activeUnclosedCycle, members, personalSourceTxs]);

  const suggestDefaultCycle = () => {
    const now = new Date();
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const yyyy = now.getFullYear();
    setNewCycleName(lang === 'vi' ? `Chu kỳ Tháng ${mm}/${yyyy}` : `Cycle ${yyyy}-${mm}`);
    setCarryPrevClosing(latestClosedBalance > 0);
    setNewOpeningPool(latestClosedBalance);
    setShowCreateModal(true);
  };

  const openPersonalCloseModal = async () => {
    if (!activeUnclosedCycle) return;
    const suggested = suggestNextCycleInfo(activeUnclosedCycle, cycles, lang);
    setPersonalNextName(suggested.name);
    setPersonalCloseAction('ROLLOVER');
    setPersonalCarryBalance(true);
    const cachedTxs =
      activeCycle?.id === activeUnclosedCycle.id
        ? transactions
        : getCachedCycleTransactions(workspace.id, activeUnclosedCycle.id) || [];
    setPersonalSourceTxs(cachedTxs);
    setShowPersonalCloseModal(true);

    if (activeCycle?.id !== activeUnclosedCycle.id && cachedTxs.length === 0) {
      try {
        const fetched = await fetchCycleTransactionsOnce(
          workspace.id,
          activeUnclosedCycle.id,
          false,
        );
        setPersonalSourceTxs(fetched);
      } catch {
        // Fallback fetch will be retried on submit
      }
    }
  };

  const handlePersonalFinish = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actorMember || !activeUnclosedCycle || personalBusy) return;
    setPersonalBusy(true);
    const knownTxs =
      activeCycle?.id === activeUnclosedCycle.id
        ? transactions
        : personalSourceTxs.length > 0
          ? personalSourceTxs
          : undefined;
    try {
      if (personalCloseAction === 'CLOSE_ONLY') {
        await transitionCycleState({
          workspace,
          cycle: activeUnclosedCycle,
          targetStatus: 'CLOSED',
          members,
          transactions: knownTxs,
          actor: actorMember,
        });
        setShowPersonalCloseModal(false);
        onToast(
          lang === 'vi'
            ? `Đã khóa sổ kỳ "${activeUnclosedCycle.name}".`
            : `Closed cycle "${activeUnclosedCycle.name}".`,
        );
        return;
      }

      const trimmedName =
        personalNextName.trim() ||
        suggestNextCycleInfo(activeUnclosedCycle, cycles, lang).name;
      if (personalCarryBalance) {
        const sourceTxs =
          knownTxs ??
          (await fetchCycleTransactionsOnce(
            workspace.id,
            activeUnclosedCycle.id,
            false,
          ));
        const nextCycle = await executeInterCycleRollover({
          workspace,
          sourceCycle: activeUnclosedCycle,
          nextCycleName: trimmedName,
          nextCycleCode: personalNextCode,
          rolloverMode: 'POOL_ONLY_ROLLOVER',
          exitingMemberIds: [],
          members,
          transactions: sourceTxs,
          settlementItems: [],
          defaultFundId: funds[0]?.id || '',
          defaultAccountId: accounts[0]?.id || '',
          actor: actorMember,
        });
        setShowPersonalCloseModal(false);
        onSelectCycle(nextCycle.id, 'overview');
        onToast(
          lang === 'vi'
            ? `Đã chốt "${activeUnclosedCycle.name}" và mở kỳ mới: ${nextCycle.name}`
            : `Closed "${activeUnclosedCycle.name}" and started ${nextCycle.name}.`,
        );
      } else {
        await transitionCycleState({
          workspace,
          cycle: activeUnclosedCycle,
          targetStatus: 'CLOSED',
          members,
          transactions: knownTxs,
          actor: actorMember,
        });
        const nextCycle = await createNewCycle({
          workspace,
          name: trimmedName,
          code: personalNextCode,
          settlementMode: workspace.default_settlement_mode,
          rolloverMode: workspace.default_rollover_mode,
          openingPoolBalance: 0,
          sourceCycleId: activeUnclosedCycle.id,
          actor: actorMember,
        });
        setShowPersonalCloseModal(false);
        onSelectCycle(nextCycle.id, 'overview');
        onToast(
          lang === 'vi'
            ? `Đã chốt "${activeUnclosedCycle.name}" và mở kỳ mới: ${nextCycle.name}`
            : `Closed "${activeUnclosedCycle.name}" and started ${nextCycle.name}.`,
        );
      }
    } catch (err) {
      onToast(
        (err as Error).message ||
          (lang === 'vi' ? 'Không thể kết thúc kỳ hiện tại.' : 'Failed to finish cycle.'),
      );
    } finally {
      setPersonalBusy(false);
    }
  };

  const handleCreateCycle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actorMember || !newCycleName.trim()) return;
    setCreating(true);
    try {
      const created = await createNewCycle({
        workspace,
        name: newCycleName.trim(),
        code: autoCycleCode,
        settlementMode: workspace.default_settlement_mode,
        rolloverMode: workspace.default_rollover_mode,
        openingPoolBalance: Math.max(0, Math.round(newOpeningPool || 0)),
        actor: actorMember,
      });
      setShowCreateModal(false);
      setNewCycleName('');
      setNewOpeningPool(0);
      setCarryPrevClosing(false);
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
      {workspace.archived && (
        <div
          role="status"
          className="px-4 py-3 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-900 font-medium"
        >
          {lang === 'vi'
            ? 'Quỹ này đã được lưu trữ (chỉ đọc). Không thể mở kỳ mới hay chốt kỳ.'
            : 'This workspace is archived (read-only). Creating or closing cycles is disabled.'}
        </div>
      )}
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
            activeUnclosedCycle ? (
              <button
                type="button"
                onClick={() => {
                  if (isGroupOrOrg) {
                    onSelectCycle(activeUnclosedCycle.id, 'settlement');
                  } else {
                    void openPersonalCloseModal();
                  }
                }}
                className="min-h-[40px] px-4 rounded-xl bg-brand hover:bg-brand-hover text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-xs shadow-brand/20 transition-colors whitespace-nowrap shrink-0"
              >
                <Repeat className="w-4 h-4 stroke-[2.25]" />
                <span>{lang === 'vi' ? 'Chốt kỳ & Mở kỳ mới' : 'Close & Rollover'}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={suggestDefaultCycle}
                className="min-h-[40px] px-4 rounded-xl bg-brand hover:bg-brand-hover text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-xs shadow-brand/20 transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4 stroke-[2.5]" />
                <span>{lang === 'vi' ? 'Tạo kỳ mới' : 'New Cycle'}</span>
              </button>
            )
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
              <AppSelect
                value={yearFilter}
                onChange={setYearFilter}
                ariaLabel={lang === 'vi' ? 'Lọc theo năm' : 'Filter by year'}
                className="h-9 font-semibold shrink-0"
                options={[
                  { value: 'ALL', label: lang === 'vi' ? 'Tất cả các năm' : 'All years' },
                  ...availableYears.map((yr) => ({
                    value: yr,
                    label: lang === 'vi' ? `Năm ${yr}` : yr,
                  })),
                ]}
              />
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
          style={getBottomSheetOverlayStyle(vp)}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/45 p-0 sm:p-4 animate-fade-in"
          onClick={(e) => {
            if (e.target === e.currentTarget && !creating) setShowCreateModal(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            style={createModalMaxHeight ? { maxHeight: createModalMaxHeight } : undefined}
            className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-3xl border border-slate-200 shadow-2xl max-h-[92dvh] flex flex-col overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  {lang === 'vi' ? 'Tạo kỳ quỹ mới' : 'Create New Cycle'}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {lang === 'vi'
                    ? 'Tạo kỳ mới để bắt đầu ghi nhận giao dịch thu chi.'
                    : 'Start a fresh cycle to track income and expenses.'}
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

            <form onSubmit={handleCreateCycle} className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-5 space-y-4">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="block text-xs font-semibold text-slate-700">
                    {lang === 'vi' ? 'Tên kỳ quỹ' : 'Cycle Name'}
                  </label>
                  <span className="text-[11px] font-mono text-slate-500 bg-slate-100 px-2 py-0.5 rounded-md">
                    {lang === 'vi' ? 'Mã tự động' : 'Auto code'}: {autoCycleCode}
                  </span>
                </div>
                <input
                  type="text"
                  required
                  maxLength={120}
                  value={newCycleName}
                  onChange={(e) => setNewCycleName(e.target.value)}
                  placeholder={lang === 'vi' ? 'VD: Chu kỳ Tháng 12/2026 hoặc Chuyến Đà Lạt' : 'e.g., Dec 2026 or Dalat Trip'}
                  className="w-full h-11 px-3.5 rounded-xl border border-slate-200 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand/25 focus:border-brand"
                />
              </div>

              {latestClosedCycle && latestClosedBalance > 0 && (
                <label className="flex items-start gap-2.5 p-3 rounded-xl border border-sky-200 bg-sky-50/70 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={carryPrevClosing}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setCarryPrevClosing(checked);
                      setNewOpeningPool(checked ? latestClosedBalance : 0);
                    }}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 text-brand focus:ring-brand"
                  />
                  <span className="text-xs text-slate-700 leading-relaxed">
                    {lang === 'vi'
                      ? `Chuyển số dư còn lại từ kỳ "${latestClosedCycle.name}" (${formatCurrency(latestClosedBalance, workspace.base_currency)}) làm số dư đầu kỳ`
                      : `Carry remaining balance from "${latestClosedCycle.name}" (${formatCurrency(latestClosedBalance, workspace.base_currency)}) as opening balance`}
                  </span>
                </label>
              )}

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
                  onChange={(e) => {
                    const val = Number(e.target.value) || 0;
                    setNewOpeningPool(val);
                    if (carryPrevClosing && val !== latestClosedBalance) {
                      setCarryPrevClosing(false);
                    }
                  }}
                  placeholder="0"
                  className="w-full h-11 px-3.5 rounded-xl border border-slate-200 font-mono text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand/25 focus:border-brand"
                />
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

      {/* Personal Mode Close / Rollover Modal */}
      {showPersonalCloseModal && activeUnclosedCycle && (
        <div
          style={getBottomSheetOverlayStyle(vp)}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/45 p-0 sm:p-4 animate-fade-in"
          onClick={(e) => {
            if (e.target === e.currentTarget && !personalBusy) setShowPersonalCloseModal(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={lang === 'vi' ? 'Chốt kỳ & Mở kỳ mới' : 'Close or Roll Over Cycle'}
            style={createModalMaxHeight ? { maxHeight: createModalMaxHeight } : undefined}
            className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-3xl border border-slate-200 shadow-2xl max-h-[92dvh] flex flex-col overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <h2 className="text-base font-bold text-slate-900">
                  {lang === 'vi' ? 'Kết thúc kỳ hiện tại' : 'Finish Current Cycle'}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5 truncate">
                  {activeUnclosedCycle.name} ({activeUnclosedCycle.code})
                </p>
              </div>
              <button
                type="button"
                disabled={personalBusy}
                onClick={() => setShowPersonalCloseModal(false)}
                className="w-9 h-9 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 inline-flex items-center justify-center shrink-0"
                aria-label={t.common.close}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={handlePersonalFinish}
              className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-5 space-y-4"
            >
              <div className="rounded-xl border border-slate-200 bg-slate-50/80 px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
                <span className="text-slate-600">
                  {lang === 'vi' ? 'Số dư hiện tại của kỳ' : 'Current cycle balance'}:
                </span>
                <span className="font-mono font-bold text-slate-900 tabular-nums">
                  {formatCurrency(personalSourceBalance, workspace.base_currency)}
                </span>
              </div>

              <div
                role="tablist"
                aria-label={lang === 'vi' ? 'Hành động kết thúc kỳ' : 'Cycle finish mode'}
                className="grid grid-cols-2 gap-1.5 rounded-xl bg-slate-100 p-1"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={personalCloseAction === 'ROLLOVER'}
                  onClick={() => setPersonalCloseAction('ROLLOVER')}
                  className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors ${
                    personalCloseAction === 'ROLLOVER'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Repeat className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  <span>{lang === 'vi' ? 'Chốt kỳ & Mở kỳ mới' : 'Close & Rollover'}</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={personalCloseAction === 'CLOSE_ONLY'}
                  onClick={() => setPersonalCloseAction('CLOSE_ONLY')}
                  className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors ${
                    personalCloseAction === 'CLOSE_ONLY'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Lock className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                  <span>{lang === 'vi' ? 'Chỉ khóa sổ' : 'Close Only'}</span>
                </button>
              </div>

              {personalCloseAction === 'ROLLOVER' ? (
                <div className="space-y-3.5">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label className="block text-xs font-semibold text-slate-700">
                        {lang === 'vi' ? 'Tên kỳ mới' : 'Next Cycle Name'}
                      </label>
                      <span className="text-[11px] font-mono text-slate-500 bg-slate-100 px-2 py-0.5 rounded-md">
                        {personalNextCode}
                      </span>
                    </div>
                    <input
                      type="text"
                      required
                      maxLength={120}
                      value={personalNextName}
                      onChange={(e) => setPersonalNextName(e.target.value)}
                      className="w-full h-11 px-3.5 rounded-xl border border-slate-200 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand/25 focus:border-brand"
                    />
                  </div>

                  <label className="flex items-start gap-2.5 p-3 rounded-xl border border-sky-200 bg-sky-50/70 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={personalCarryBalance}
                      onChange={(e) => setPersonalCarryBalance(e.target.checked)}
                      className="mt-0.5 h-4 w-4 rounded border-slate-300 text-brand focus:ring-brand"
                    />
                    <span className="text-xs text-slate-700 leading-relaxed">
                      {lang === 'vi'
                        ? `Chuyển số dư cuối kỳ (${formatCurrency(personalSourceBalance, workspace.base_currency)}) sang kỳ mới`
                        : `Carry closing balance (${formatCurrency(personalSourceBalance, workspace.base_currency)}) into the next cycle`}
                    </span>
                  </label>
                </div>
              ) : (
                <p className="text-xs text-slate-600 leading-relaxed">
                  {lang === 'vi'
                    ? 'Khóa sổ hoàn toàn kỳ này mà chưa tạo kỳ mới. Khi cần ghi nhận kỳ tiếp theo, bạn có thể nhấn "+ Tạo kỳ mới" bất cứ lúc nào.'
                    : 'Lock this cycle without opening a new cycle yet. You can create a new cycle anytime later.'}
                </p>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  disabled={personalBusy}
                  onClick={() => setShowPersonalCloseModal(false)}
                  className="min-h-[42px] px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="submit"
                  disabled={
                    personalBusy ||
                    (personalCloseAction === 'ROLLOVER' && !personalNextName.trim())
                  }
                  className="min-h-[42px] px-5 rounded-xl bg-brand hover:bg-brand-hover text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  {personalCloseAction === 'ROLLOVER' ? (
                    <Repeat className="w-4 h-4" />
                  ) : (
                    <Lock className="w-4 h-4" />
                  )}
                  <span>
                    {personalBusy
                      ? lang === 'vi'
                        ? 'Đang xử lý...'
                        : 'Processing...'
                      : personalCloseAction === 'ROLLOVER'
                        ? lang === 'vi'
                          ? 'Xác nhận chuyển kỳ'
                          : 'Confirm Rollover'
                        : lang === 'vi'
                          ? 'Xác nhận khóa sổ'
                          : 'Confirm Close'}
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
