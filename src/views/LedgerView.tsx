import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  ChevronsDownUp,
  ChevronsUpDown,
  Clock,
  FileCheck2,
  LayoutGrid,
  Pencil,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Table2,
  X,
} from 'lucide-react';
import {
  Cycle,
  Fund,
  FundPermission,
  Lang,
  LedgerTransaction,
  PaymentAccount,
  SYSTEM_POOL_ID,
  TxStatus,
  TxType,
  Workspace,
  WorkspaceMember,
} from '../types/ledger.ts';
import {
  formatCurrency,
  formatDate,
  getEffectiveWorkspaceRole,
  getLocalTodayIso,
  maskDisplayName,
  toLocalDateKey,
} from '../core/ledgerMath.ts';
import {
  groupTransactionsByDate,
  sortTransactionsByDateDesc,
} from '../core/ledgerDateGroups.ts';
import {
  canActorEditPendingTransaction,
  canActorReviewPendingTransaction,
  reviewPendingTransaction,
} from '../services/ledger/transactionService.ts';
import { useDict } from '../i18n/translations.ts';
import { AppSelect } from '../components/AppSelect.tsx';
import { LedgerCardView, type ParentCounterStatus } from '../components/LedgerCardView.tsx';
import { ReceiptBackupStatus } from '../components/receiptBackup/ReceiptBackupStatus.tsx';
import { ActionIconButton } from '../components/ActionIconButton.tsx';
import { normalizeSearchText } from '../core/searchText.ts';

/**
 * Parses numeric amount queries including formatted numbers ("500.000", "500,000")
 * and Vietnamese/English shorthand ("500k", "1.5m", "2tr").
 */
function parseAmountQuery(raw: string): number | null {
  const cleaned = normalizeSearchText(raw)
    .replace(/[₫$€£¥]/g, '')
    .replace(/vnd|usd/g, '')
    .replace(/\s+/g, '');
  if (!cleaned) return null;

  const shorthand = cleaned.match(/^(\d+(?:[.,]\d+)?)(k|nghin|ngan|m|tr|trieu|b|ty)$/);
  if (shorthand) {
    const base = Number(shorthand[1].replace(',', '.'));
    if (!Number.isFinite(base)) return null;
    const unit = shorthand[2];
    if (unit === 'k' || unit === 'nghin' || unit === 'ngan') return Math.round(base * 1_000);
    if (unit === 'm' || unit === 'tr' || unit === 'trieu') return Math.round(base * 1_000_000);
    if (unit === 'b' || unit === 'ty') return Math.round(base * 1_000_000_000);
  }

  // Pure number with optional thousand separators (e.g. 500.000, 1,250,000, 500000)
  if (/^\d{1,3}(?:[.,]\d{3})+$/.test(cleaned) || /^\d+$/.test(cleaned)) {
    const digitsOnly = cleaned.replace(/[.,]/g, '');
    const num = Number(digitsOnly);
    return Number.isFinite(num) ? num : null;
  }

  const decimalNum = Number(cleaned.replace(',', '.'));
  return Number.isFinite(decimalNum) ? decimalNum : null;
}

function parseFilterBound(raw: string): number | null {
  if (!raw.trim()) return null;
  const parsed = parseAmountQuery(raw);
  return parsed !== null && parsed >= 0 ? parsed : null;
}

interface LedgerViewProps {
  workspace: Workspace;
  cycle: Cycle | undefined;
  members: WorkspaceMember[];
  funds: Fund[];
  fundPermissions?: FundPermission[];
  accounts: PaymentAccount[];
  transactions: LedgerTransaction[];
  actorMember?: WorkspaceMember;
  lang: Lang;
  onCreateCounterTx: (parentTx: LedgerTransaction, intent?: 'reverse' | 'refund') => void;
  onEditPendingTx?: (tx: LedgerTransaction) => void;
  onOpenComposer: () => void;
  onToast?: (msg: string) => void;
  privacyVersion?: string;
  presetFocus?: { memberId?: string; expandedTxId?: string; nonce: number } | null;
}

export const LedgerView: React.FC<LedgerViewProps> = React.memo(({
  workspace,
  cycle,
  members,
  funds,
  fundPermissions = [],
  accounts,
  transactions,
  actorMember,
  lang,
  onCreateCounterTx,
  onEditPendingTx,
  onOpenComposer,
  onToast,
  presetFocus,
}) => {
  const t = useDict(lang);
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'ALL' | TxType>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | TxStatus>('ALL');
  const [memberFilter, setMemberFilter] = useState<string>('ALL');
  const [fundFilter, setFundFilter] = useState<string>('ALL');
  const [minAmountInput, setMinAmountInput] = useState('');
  const [maxAmountInput, setMaxAmountInput] = useState('');
  const [datePreset, setDatePreset] = useState<'ALL' | 'TODAY' | '7D' | 'MONTH' | 'CUSTOM'>('ALL');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'card' | 'table'>(() =>
    typeof window !== 'undefined' && window.innerWidth < 1024 ? 'card' : 'table',
  );
  const PAGE_SIZE = 25;
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [collapsedDates, setCollapsedDates] = useState<Set<string>>(() => new Set());
  const [collapseInitKey, setCollapseInitKey] = useState<string>('');

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [
    cycle?.id,
    typeFilter,
    statusFilter,
    memberFilter,
    fundFilter,
    minAmountInput,
    maxAmountInput,
    datePreset,
    dateFrom,
    dateTo,
    search,
  ]);

  useEffect(() => {
    setMemberFilter('ALL');
    setFundFilter('ALL');
    setExpandedId(null);
  }, [workspace.id]);

  useEffect(() => {
    setMemberFilter('ALL');
    setFundFilter('ALL');
    setDatePreset('ALL');
    setDateFrom('');
    setDateTo('');
  }, [workspace.id]);

  useEffect(() => {
    if (!presetFocus) return;
    if (presetFocus.memberId) {
      setMemberFilter(presetFocus.memberId);
      setExpandedId(null);
    }
    if (presetFocus.expandedTxId) {
      setSearch('');
      setTypeFilter('ALL');
      setStatusFilter('ALL');
      setMemberFilter('ALL');
      setFundFilter('ALL');
      setMinAmountInput('');
      setMaxAmountInput('');
      setDatePreset('ALL');
      setDateFrom('');
      setDateTo('');
      setExpandedId(presetFocus.expandedTxId);
      const targetTx = transactions.find((tx) => tx.id === presetFocus.expandedTxId);
      const targetDateKey = targetTx ? toLocalDateKey(targetTx.occurred_at) : '';
      if (targetDateKey) {
        setCollapsedDates((prev) => {
          if (!prev.has(targetDateKey)) return prev;
          const next = new Set(prev);
          next.delete(targetDateKey);
          return next;
        });
      }
      setVisibleCount((prev) => Math.max(prev, transactions.length));
    }
  }, [presetFocus, transactions]);

  const txById = useMemo(
    () => new Map(transactions.map((item) => [item.id, item])),
    [transactions],
  );

  const parentCounterSummaryById = useMemo(() => {
    const summary = new Map<
      string,
      {
        refundTotal: number;
        refundPending: boolean;
        transferTotal: number;
        transferPending: boolean;
        settleTotal: number;
        settlePending: boolean;
      }
    >();
    const ensure = (parentId: string) => {
      let entry = summary.get(parentId);
      if (!entry) {
        entry = {
          refundTotal: 0,
          refundPending: false,
          transferTotal: 0,
          transferPending: false,
          settleTotal: 0,
          settlePending: false,
        };
        summary.set(parentId, entry);
      }
      return entry;
    };
    for (const item of transactions) {
      if (item.status === 'REJECTED' || !item.parent_transaction_id) continue;
      if (item.tx_type === 'REFUND') {
        const entry = ensure(item.parent_transaction_id);
        entry.refundTotal += item.base_amount;
        if (item.status === 'PENDING') entry.refundPending = true;
      } else if (item.tx_type === 'TRANSFER') {
        const entry = ensure(item.parent_transaction_id);
        entry.transferTotal += item.base_amount;
        if (item.status === 'PENDING') entry.transferPending = true;
      } else if (item.tx_type === 'SETTLE_ADVANCE') {
        const entry = ensure(item.parent_transaction_id);
        entry.settleTotal += item.base_amount;
        if (item.status === 'PENDING') entry.settlePending = true;
      }
    }
    return summary;
  }, [transactions]);

  const getParentCounterStatus = useCallback(
    (tx: LedgerTransaction): ParentCounterStatus => {
      if (tx.parent_transaction_id) return 'NONE';
      const entry = parentCounterSummaryById.get(tx.id);
      if (!entry) return 'NONE';
      if (tx.tx_type === 'EXPENSE') {
        if (entry.refundTotal <= 0) return 'NONE';
        if (entry.refundTotal < tx.base_amount) return 'PARTIAL';
        return entry.refundPending ? 'PENDING_FULL' : 'FULL';
      }
      if (tx.tx_type === 'CONTRIBUTION') {
        if (entry.refundTotal <= 0) return 'NONE';
        return entry.refundPending ? 'PENDING_FULL' : 'FULL';
      }
      if (tx.tx_type === 'TRANSFER' && tx.transfer_tag === 'INTERNAL') {
        if (entry.transferTotal <= 0) return 'NONE';
        return entry.transferPending ? 'PENDING_FULL' : 'FULL';
      }
      if (tx.tx_type === 'ADVANCE') {
        if (entry.settleTotal <= 0) return 'NONE';
        if (entry.settleTotal < tx.base_amount) return 'PARTIAL';
        return entry.settlePending ? 'PENDING_FULL' : 'FULL';
      }
      return 'NONE';
    },
    [parentCounterSummaryById],
  );

  const effectiveRole = getEffectiveWorkspaceRole(workspace, actorMember);
  const canCreateTx = !workspace.archived && cycle?.status === 'OPEN' && effectiveRole !== 'VIEWER';

  const canActorCreateCounterTx = useCallback(
    (tx: LedgerTransaction, counterTxType: TxType): boolean => {
      if (!actorMember || workspace.archived) return false;
      const wsRole = getEffectiveWorkspaceRole(workspace, actorMember);
      if (wsRole === 'OWNER' || wsRole === 'ADMIN') return true;
      if (wsRole === 'VIEWER') return false;
      const targetFundId = counterTxType === 'TRANSFER' ? tx.to_fund_id || tx.fund_id : tx.fund_id;
      if (!targetFundId) return true;
      const matched = fundPermissions.find(
        (fp) => fp.fund_id === targetFundId && fp.member_id === actorMember.id,
      );
      if (!matched) return true;
      if (matched.role === 'VIEWER') return false;
      if (
        matched.role === 'CONTRIBUTOR' &&
        !['CONTRIBUTION', 'EXPENSE', 'REFUND'].includes(counterTxType)
      ) {
        return false;
      }
      return true;
    },
    [actorMember, workspace, fundPermissions],
  );

  const canReverseTx = useCallback(
    (tx: LedgerTransaction): boolean => {
      if (tx.status !== 'APPROVED' || cycle?.status !== 'OPEN' || Boolean(tx.parent_transaction_id)) {
        return false;
      }
      const status = getParentCounterStatus(tx);
      if (status === 'FULL' || status === 'PENDING_FULL') return false;
      if (tx.tx_type === 'EXPENSE') {
        return canActorCreateCounterTx(tx, 'REFUND');
      }
      if (tx.tx_type === 'CONTRIBUTION') {
        return status === 'NONE' && canActorCreateCounterTx(tx, 'REFUND');
      }
      if (tx.tx_type === 'TRANSFER' && tx.transfer_tag === 'INTERNAL') {
        return status === 'NONE' && canActorCreateCounterTx(tx, 'TRANSFER');
      }
      return false;
    },
    [cycle?.status, getParentCounterStatus, canActorCreateCounterTx],
  );

  const canSettleAdvanceTx = useCallback(
    (tx: LedgerTransaction): boolean => {
      if (tx.status !== 'APPROVED' || cycle?.status !== 'OPEN' || tx.tx_type !== 'ADVANCE') {
        return false;
      }
      const status = getParentCounterStatus(tx);
      if (status === 'FULL' || status === 'PENDING_FULL') return false;
      return canActorCreateCounterTx(tx, 'SETTLE_ADVANCE');
    },
    [cycle?.status, getParentCounterStatus, canActorCreateCounterTx],
  );

  const isInflowTx = useCallback(
    (tx: LedgerTransaction) => {
      if (tx.tx_type === 'CONTRIBUTION') return true;
      if (tx.tx_type === 'REFUND') {
        const parent = tx.parent_transaction_id ? txById.get(tx.parent_transaction_id) : undefined;
        return parent?.tx_type !== 'CONTRIBUTION';
      }
      return false;
    },
    [txById],
  );

  const canApprovePendingTx = useCallback(
    (tx: LedgerTransaction): boolean =>
      canActorReviewPendingTransaction({
        workspace,
        actorMember,
        tx,
        fundPermissions,
        cycleStatus: cycle?.status,
      }),
    [workspace, cycle?.status, actorMember, fundPermissions],
  );

  const canEditPendingTx = useCallback(
    (tx: LedgerTransaction): boolean =>
      canActorEditPendingTransaction({
        workspace,
        actorMember,
        tx,
        fundPermissions,
        cycleStatus: cycle?.status,
      }),
    [workspace, cycle?.status, actorMember, fundPermissions],
  );

  const handleReviewPending = async (tx: LedgerTransaction, decision: 'APPROVED' | 'REJECTED') => {
    if (reviewingId || !actorMember || workspace.archived) return;
    setReviewingId(tx.id);
    try {
      await reviewPendingTransaction({
        workspaceId: workspace.id,
        workspace,
        tx,
        decision,
        approver: actorMember,
        fundPermissions,
      });
      onToast?.(
        decision === 'APPROVED'
          ? lang === 'vi'
            ? `Đã duyệt giao dịch "${tx.title}".`
            : `Approved "${tx.title}".`
          : lang === 'vi'
            ? `Đã từ chối giao dịch "${tx.title}".`
            : `Rejected "${tx.title}".`,
      );
    } catch (err) {
      onToast?.((err as Error).message);
    } finally {
      setReviewingId(null);
    }
  };

  const memberById = useMemo(() => new Map(members.map((m) => [m.id, m])), [members]);
  const fundById = useMemo(() => new Map(funds.map((f) => [f.id, f])), [funds]);
  const accountById = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);

  const memberName = useCallback(
    (id: string) =>
      id === SYSTEM_POOL_ID
        ? t.common.pool
        : maskDisplayName(memberById.get(id)?.display_name ?? id),
    [memberById, t.common.pool],
  );
  const fundName = useCallback(
    (id: string) => fundById.get(id)?.name ?? '—',
    [fundById],
  );
  const accountName = useCallback(
    (id: string) => accountById.get(id)?.name ?? '—',
    [accountById],
  );
  const transferTagLabel = (tag: string) => {
    if (tag === 'INTERNAL') return lang === 'vi' ? 'Chuyển nội bộ' : 'Internal transfer';
    if (tag === 'CARRY_OVER_IN') return lang === 'vi' ? 'Nhận số dư từ kỳ trước' : 'Carried in from previous cycle';
    if (tag === 'CARRY_OVER_OUT') return lang === 'vi' ? 'Chuyển số dư sang kỳ mới' : 'Carried over to next cycle';
    return tag;
  };
  const splitModeLabel = (mode: string) => {
    if (mode === 'EQUAL') return lang === 'vi' ? 'Chia đều' : 'Equal';
    if (mode === 'WEIGHTED') return lang === 'vi' ? 'Theo số suất' : 'By shares';
    if (mode === 'EXACT_AMOUNT') return lang === 'vi' ? 'Nhập từng người' : 'Exact amounts';
    if (mode === 'PERCENTAGE') return lang === 'vi' ? 'Theo %' : 'By percentage';
    return mode;
  };

  const rawMemberName = useCallback(
    (id: string) =>
      id === SYSTEM_POOL_ID
        ? t.common.pool
        : memberById.get(id)?.display_name ?? id,
    [memberById, t.common.pool],
  );

  const minAmountBound = parseFilterBound(minAmountInput);
  const maxAmountBound = parseFilterBound(maxAmountInput);
  const hasAmountFilter = minAmountBound !== null || maxAmountBound !== null;
  const hasDateFilter = datePreset !== 'ALL';
  const resolvedDateRange = useMemo(() => {
    if (datePreset === 'ALL') return { from: '', to: '' };
    const today = getLocalTodayIso();
    if (datePreset === 'TODAY') return { from: today, to: today };
    if (datePreset === '7D') return { from: getLocalTodayIso(-6), to: today };
    if (datePreset === 'MONTH') return { from: `${today.slice(0, 7)}-01`, to: today };
    return { from: dateFrom, to: dateTo };
  }, [datePreset, dateFrom, dateTo]);
  const advancedFilterCount =
    (hasAmountFilter ? 1 : 0) + (fundFilter !== 'ALL' ? 1 : 0) + (hasDateFilter ? 1 : 0);
  const mobileExtraFilterCount =
    advancedFilterCount +
    (memberFilter !== 'ALL' ? 1 : 0) +
    (statusFilter !== 'ALL' ? 1 : 0) +
    (typeFilter !== 'ALL' ? 1 : 0);
  const hasActiveFilters =
    Boolean(search.trim()) ||
    typeFilter !== 'ALL' ||
    statusFilter !== 'ALL' ||
    memberFilter !== 'ALL' ||
    fundFilter !== 'ALL' ||
    hasAmountFilter ||
    hasDateFilter;

  const handleResetFilters = () => {
    setSearch('');
    setTypeFilter('ALL');
    setStatusFilter('ALL');
    setMemberFilter('ALL');
    setFundFilter('ALL');
    setMinAmountInput('');
    setMaxAmountInput('');
    setDatePreset('ALL');
    setDateFrom('');
    setDateTo('');
  };

  const { cycleTotalCount, cyclePendingCount } = useMemo(() => {
    let total = 0;
    let pending = 0;
    for (const tx of transactions) {
      if (cycle && tx.cycle_id !== cycle.id) continue;
      total++;
      if (tx.status === 'PENDING') pending++;
    }
    return { cycleTotalCount: total, cyclePendingCount: pending };
  }, [transactions, cycle]);

  const filtered = useMemo(() => {
    const rawQuery = search.trim();
    const qNorm = normalizeSearchText(rawQuery);
    const qDigits = rawQuery.replace(/[^0-9]/g, '');
    const qParsedAmount = rawQuery ? parseAmountQuery(rawQuery) : null;

    return transactions.filter((tx) => {
      if (cycle && tx.cycle_id !== cycle.id) return false;
      if (typeFilter !== 'ALL' && tx.tx_type !== typeFilter) return false;
      if (statusFilter !== 'ALL' && tx.status !== statusFilter) return false;
      if (fundFilter !== 'ALL' && tx.fund_id !== fundFilter) return false;
      if (memberFilter !== 'ALL') {
        const matchesPayer = tx.payer_member_id === memberFilter;
        const matchesSplit = tx.splits.some((s) => s.member_id === memberFilter);
        if (!matchesPayer && !matchesSplit) return false;
      }
      if (minAmountBound !== null && tx.base_amount < minAmountBound) return false;
      if (maxAmountBound !== null && tx.base_amount > maxAmountBound) return false;
      if (resolvedDateRange.from || resolvedDateRange.to) {
        const txDate = toLocalDateKey(tx.occurred_at);
        if (resolvedDateRange.from && (!txDate || txDate < resolvedDateRange.from)) return false;
        if (resolvedDateRange.to && (!txDate || txDate > resolvedDateRange.to)) return false;
      }

      if (!rawQuery) return true;

      // Match description, notes, fund, account, invoice, sequence #
      const textHit =
        normalizeSearchText(tx.title).includes(qNorm) ||
        normalizeSearchText(tx.notes).includes(qNorm) ||
        normalizeSearchText(tx.e_invoice_number).includes(qNorm) ||
        normalizeSearchText(tx.e_invoice_tax_code).includes(qNorm) ||
        normalizeSearchText(fundName(tx.fund_id)).includes(qNorm) ||
        normalizeSearchText(accountName(tx.payment_account_id)).includes(qNorm) ||
        `#${tx.server_seq}`.includes(qNorm) ||
        String(tx.server_seq) === qNorm;
      if (textHit) return true;

      // Match member names (payer + split participants, both raw & masked)
      const memberHit =
        normalizeSearchText(memberName(tx.payer_member_id)).includes(qNorm) ||
        normalizeSearchText(rawMemberName(tx.payer_member_id)).includes(qNorm) ||
        tx.splits.some(
          (s) =>
            normalizeSearchText(memberName(s.member_id)).includes(qNorm) ||
            normalizeSearchText(rawMemberName(s.member_id)).includes(qNorm),
        );
      if (memberHit) return true;

      // Match amount (exact parsed shorthand like "500k" / "1.5m" or digit substring like "500000" / "500.000")
      if (qParsedAmount !== null) {
        if (
          Math.round(tx.base_amount) === Math.round(qParsedAmount) ||
          Math.round(tx.original_amount) === Math.round(qParsedAmount)
        ) {
          return true;
        }
      }
      if (qDigits.length >= 2) {
        if (
          String(Math.round(tx.base_amount)).includes(qDigits) ||
          String(Math.round(tx.original_amount)).includes(qDigits)
        ) {
          return true;
        }
      }

      return false;
    });
  }, [
    transactions,
    cycle,
    typeFilter,
    statusFilter,
    memberFilter,
    fundFilter,
    minAmountBound,
    maxAmountBound,
    search,
    fundName,
    accountName,
    memberName,
    rawMemberName,
    resolvedDateRange,
  ]);

  const filteredTotals = useMemo(() => {
    let inflow = 0;
    let outflow = 0;
    for (const tx of filtered) {
      if (tx.status !== 'APPROVED') continue;
      if (isInflowTx(tx)) {
        inflow += tx.base_amount;
      } else if (tx.tx_type !== 'TRANSFER') {
        outflow += tx.base_amount;
      }
    }
    return { inflow, outflow };
  }, [filtered, isInflowTx]);

  const sortedFiltered = useMemo(
    () => sortTransactionsByDateDesc(filtered),
    [filtered],
  );

  const visibleTransactions = useMemo(
    () => sortedFiltered.slice(0, visibleCount),
    [sortedFiltered, visibleCount],
  );
  const remainingCount = Math.max(0, sortedFiltered.length - visibleTransactions.length);

  const dateGroups = useMemo(
    () => groupTransactionsByDate(visibleTransactions, isInflowTx, lang),
    [visibleTransactions, isInflowTx, lang],
  );

  // Auto-expand all when searching/filtering; on mobile initial load of a workspace/cycle
  // with > 3 days, keep the 2 most recent days open and collapse older days for fast scanning.
  useEffect(() => {
    if (hasActiveFilters) {
      setCollapsedDates(new Set());
      return;
    }
    const scopeKey = `${workspace.id}:${cycle?.id ?? 'ALL'}`;
    if (dateGroups.length === 0) return;
    if (collapseInitKey === scopeKey) return;

    setCollapseInitKey(scopeKey);
    const isSmallScreen = typeof window !== 'undefined' && window.innerWidth < 768;
    if (isSmallScreen && dateGroups.length > 3) {
      setCollapsedDates(new Set(dateGroups.slice(2).map((g) => g.dateKey)));
    } else {
      setCollapsedDates(new Set());
    }
  }, [workspace.id, cycle?.id, hasActiveFilters, dateGroups, collapseInitKey]);

  const toggleDateGroup = (dateKey: string) => {
    setCollapsedDates((prev) => {
      const next = new Set(prev);
      if (next.has(dateKey)) {
        next.delete(dateKey);
      } else {
        next.add(dateKey);
      }
      return next;
    });
  };

  const handleJumpToDate = (dateKey: string) => {
    setCollapsedDates((prev) => {
      if (!prev.has(dateKey)) return prev;
      const next = new Set(prev);
      next.delete(dateKey);
      return next;
    });
    requestAnimationFrame(() => {
      const el = document.getElementById(`ledger-date-section-${dateKey}`);
      el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  };

  const allDateGroupsCollapsed =
    dateGroups.length > 0 && dateGroups.every((group) => collapsedDates.has(group.dateKey));

  const handleToggleAllDateGroups = () => {
    if (allDateGroupsCollapsed) {
      setCollapsedDates(new Set());
    } else {
      setCollapsedDates(new Set(dateGroups.map((group) => group.dateKey)));
    }
  };

  const txTypeOptions: Array<'ALL' | TxType> =
    workspace.mode === 'ORGANIZATION'
      ? ['ALL', 'CONTRIBUTION', 'EXPENSE', 'ADVANCE', 'SETTLE_ADVANCE', 'REFUND', 'TRANSFER']
      : ['ALL', 'CONTRIBUTION', 'EXPENSE', 'REFUND', 'TRANSFER'];

  const getTxTypeLabel = (opt: 'ALL' | TxType, allLabel = t.common.all): string => {
    if (opt === 'ALL') return allLabel;
    if (opt === 'CONTRIBUTION' && workspace.mode === 'PERSONAL') {
      return lang === 'vi' ? 'Thu nhập' : 'Income';
    }
    if (opt === 'CONTRIBUTION' && workspace.mode === 'ORGANIZATION') {
      return lang === 'vi' ? 'Thu ngân sách' : 'Budget Inflow';
    }
    return t.txTypes[opt];
  };

  const searchPlaceholder =
    workspace.mode === 'PERSONAL'
      ? lang === 'vi'
        ? 'Tìm theo mô tả, số tiền (vd: 500k, 1.5tr), ví hoặc #STT...'
        : 'Search description, amount (e.g. 500k), wallet, or #seq...'
      : lang === 'vi'
        ? 'Tìm theo mô tả, số tiền (vd: 500k), tên thành viên hoặc #STT...'
        : 'Search description, amount (e.g. 500k), member name, or #seq...';

  const amountPresets =
    workspace.base_currency === 'VND'
      ? [
          { label: '< 200k', min: '', max: '200000' },
          { label: '200k – 1tr', min: '200000', max: '1000000' },
          { label: '≥ 1tr', min: '1000000', max: '' },
        ]
      : [
          { label: '< 50', min: '', max: '50' },
          { label: '50 – 500', min: '50', max: '500' },
          { label: '≥ 500', min: '500', max: '' },
        ];

  return (
    <div className="space-y-4">
      {workspace.archived && (
        <div
          role="status"
          className="px-4 py-3 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-900 font-medium"
        >
          {lang === 'vi'
            ? 'Quỹ này đã được lưu trữ (chỉ đọc). Không thể ghi, sửa, duyệt hay hoàn tác giao dịch.'
            : 'This workspace is archived (read-only). Creating, editing, approving, or reversing transactions is disabled.'}
        </div>
      )}
      {/* Compact Search, Filter & View Controls */}
      <div className="bg-white border border-slate-200/95 shadow-xs rounded-2xl p-3.5 sm:p-4 space-y-2.5 sm:space-y-3">
        <div className="flex items-center justify-between gap-2 text-xs text-slate-600">
          <div className="flex items-center gap-2 min-w-0 flex-wrap">
            <span className="font-mono font-semibold text-slate-700">
              {filtered.length} {lang === 'vi' ? 'giao dịch' : 'entries'}
            </span>
            {cyclePendingCount > 0 && (
              <button
                type="button"
                onClick={() => setStatusFilter((prev) => (prev === 'PENDING' ? 'ALL' : 'PENDING'))}
                className={`min-h-[32px] px-2.5 rounded-full border text-xs font-semibold inline-flex items-center gap-1 transition-colors ${
                  statusFilter === 'PENDING'
                    ? 'border-amber-500 bg-amber-500 text-white'
                    : 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100'
                }`}
              >
                <Clock className="w-3 h-3" />
                <span>
                  {lang === 'vi' ? `Chờ duyệt (${cyclePendingCount})` : `Pending (${cyclePendingCount})`}
                </span>
              </button>
            )}
          </div>
          <div
            role="group"
            aria-label={lang === 'vi' ? 'Chế độ hiển thị sổ thu chi' : 'Transaction view mode'}
            className="inline-flex items-center rounded-xl bg-slate-100 p-0.5 border border-slate-200 shrink-0"
          >
            <button
              type="button"
              onClick={() => setViewMode('card')}
              aria-pressed={viewMode === 'card'}
              className={`min-h-[36px] px-2.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                viewMode === 'card'
                  ? 'bg-brand text-white shadow-xs'
                  : 'text-slate-700 hover:text-slate-950'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              <span>{lang === 'vi' ? 'Thẻ' : 'Cards'}</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('table')}
              aria-pressed={viewMode === 'table'}
              className={`min-h-[36px] px-2.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                viewMode === 'table'
                  ? 'bg-brand text-white shadow-xs'
                  : 'text-slate-700 hover:text-slate-950'
              }`}
            >
              <Table2 className="w-3.5 h-3.5" />
              <span>{lang === 'vi' ? 'Bảng' : 'Table'}</span>
            </button>
          </div>
        </div>

        {/* Single-Row Mobile Search + Filter Trigger (Desktop shows inline Member/Status selects) */}
        <div className="flex items-center gap-2">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={searchPlaceholder}
              aria-label={lang === 'vi' ? 'Tìm kiếm giao dịch' : 'Search transactions'}
              className="w-full h-11 pl-10 pr-9 rounded-xl border border-slate-300 text-sm text-slate-900 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand transition-colors"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                aria-label={lang === 'vi' ? 'Xóa từ khóa tìm kiếm' : 'Clear search'}
                className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 inline-flex items-center justify-center transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <div className="hidden sm:flex items-center gap-2 shrink-0">
            {workspace.mode !== 'PERSONAL' && members.length > 0 && (
              <AppSelect
                value={memberFilter}
                onChange={(val) => setMemberFilter(val)}
                className="h-11 min-w-[156px] font-semibold text-slate-700"
                options={[
                  { value: 'ALL', label: lang === 'vi' ? 'Mọi thành viên' : 'All Members' },
                  { value: SYSTEM_POOL_ID, label: t.common.pool },
                  ...members.map((m) => ({
                    value: m.id,
                    label: maskDisplayName(m.display_name),
                  })),
                ]}
              />
            )}

            <AppSelect
              value={statusFilter}
              onChange={(val) => setStatusFilter(val as 'ALL' | TxStatus)}
              className="h-11 min-w-[144px] font-semibold text-slate-700"
              options={[
                { value: 'ALL', label: lang === 'vi' ? 'Mọi trạng thái' : 'All Status' },
                { value: 'APPROVED', label: t.common.approved },
                { value: 'PENDING', label: t.common.pendingApproval },
                { value: 'REJECTED', label: t.common.rejected },
              ]}
            />
          </div>

          <button
            type="button"
            onClick={() => setShowAdvancedFilters((v) => !v)}
            aria-expanded={showAdvancedFilters}
            className={`h-11 px-3 sm:px-3.5 rounded-xl border text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
              showAdvancedFilters || mobileExtraFilterCount > 0
                ? 'border-brand/40 bg-brand/8 text-brand'
                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
            <span>{lang === 'vi' ? 'Bộ lọc' : 'Filters'}</span>
            {mobileExtraFilterCount > 0 && (
              <span className="font-mono text-[11px] font-semibold sm:hidden">
                ({mobileExtraFilterCount})
              </span>
            )}
            {advancedFilterCount > 0 && (
              <span className="hidden sm:inline font-mono text-[11px] font-semibold">
                ({advancedFilterCount})
              </span>
            )}
          </button>
        </div>

        {/* Desktop/Tablet Transaction Type Segmented Chips */}
        <div className="hidden sm:flex items-center gap-1.5 overflow-x-auto pb-0.5">
          {txTypeOptions.map((opt) => (
            <button
              key={opt}
              type="button"
              onClick={() => setTypeFilter(opt)}
              className={`min-h-[38px] px-3 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                typeFilter === opt
                  ? 'bg-brand text-white hover:bg-brand-hover'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {getTxTypeLabel(opt)}
            </button>
          ))}
        </div>

        {/* Collapsible Filters Sheet (Mobile Member/Status/Type + Date Range + Amount + Purpose Fund) */}
        {showAdvancedFilters && (
          <div className="pt-3 border-t border-slate-100 space-y-3">
            {/* Mobile-only compact selects */}
            <div className="grid grid-cols-1 gap-2 sm:hidden">
              <div className="grid grid-cols-2 gap-2">
                {workspace.mode !== 'PERSONAL' && members.length > 0 && (
                  <AppSelect
                    value={memberFilter}
                    onChange={(val) => setMemberFilter(val)}
                    className="h-10 font-semibold text-slate-700"
                    options={[
                      { value: 'ALL', label: lang === 'vi' ? 'Mọi thành viên' : 'All Members' },
                      { value: SYSTEM_POOL_ID, label: t.common.pool },
                      ...members.map((m) => ({
                        value: m.id,
                        label: maskDisplayName(m.display_name),
                      })),
                    ]}
                  />
                )}
                <AppSelect
                  value={statusFilter}
                  onChange={(val) => setStatusFilter(val as 'ALL' | TxStatus)}
                  className={`h-10 font-semibold text-slate-700 ${
                    workspace.mode === 'PERSONAL' || members.length === 0 ? 'col-span-2' : ''
                  }`}
                  options={[
                    { value: 'ALL', label: lang === 'vi' ? 'Mọi trạng thái' : 'All Status' },
                    { value: 'APPROVED', label: t.common.approved },
                    { value: 'PENDING', label: t.common.pendingApproval },
                    { value: 'REJECTED', label: t.common.rejected },
                  ]}
                />
              </div>
              <AppSelect
                value={typeFilter}
                onChange={(val) => setTypeFilter(val as 'ALL' | TxType)}
                ariaLabel={lang === 'vi' ? 'Lọc loại giao dịch' : 'Filter by transaction type'}
                className="h-10 font-semibold text-slate-700"
                options={txTypeOptions.map((opt) => ({
                  value: opt,
                  label: getTxTypeLabel(opt, lang === 'vi' ? 'Tất cả loại giao dịch' : 'All Types'),
                }))}
              />
            </div>

            {/* Date Range Filter Row */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-semibold text-slate-600 mr-1">
                  {lang === 'vi' ? 'Thời gian:' : 'Date:'}
                </span>
                {(
                  [
                    ['ALL', lang === 'vi' ? 'Tất cả' : 'All'],
                    ['TODAY', lang === 'vi' ? 'Hôm nay' : 'Today'],
                    ['7D', lang === 'vi' ? '7 ngày' : '7 days'],
                    ['MONTH', lang === 'vi' ? 'Tháng này' : 'This month'],
                    ['CUSTOM', lang === 'vi' ? 'Tùy chọn' : 'Custom'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setDatePreset(key)}
                    className={`min-h-[34px] px-2.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                      datePreset === key
                        ? 'bg-brand text-white'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {datePreset === 'CUSTOM' && (
                <div className="grid grid-cols-2 gap-2 max-w-sm">
                  <input
                    type="date"
                    value={dateFrom}
                    onChange={(e) => setDateFrom(e.target.value)}
                    aria-label={lang === 'vi' ? 'Từ ngày' : 'From date'}
                    className="h-10 px-2.5 rounded-xl border border-slate-300 text-xs font-mono text-slate-800"
                  />
                  <input
                    type="date"
                    value={dateTo}
                    onChange={(e) => setDateTo(e.target.value)}
                    aria-label={lang === 'vi' ? 'Đến ngày' : 'To date'}
                    className="h-10 px-2.5 rounded-xl border border-slate-300 text-xs font-mono text-slate-800"
                  />
                </div>
              )}
            </div>

            <div className="flex flex-col md:flex-row md:items-end justify-between gap-3">
              <div className="flex flex-col sm:flex-row sm:items-end gap-2.5 flex-1">
                <div className="grid grid-cols-2 gap-2 flex-1 max-w-md">
                  <label className="space-y-1 block">
                    <span className="text-[11px] font-semibold text-slate-600 block">
                      {lang === 'vi' ? `Số tiền từ (${workspace.base_currency})` : `Min Amount (${workspace.base_currency})`}
                    </span>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={minAmountInput}
                      onChange={(e) => setMinAmountInput(e.target.value)}
                      placeholder={workspace.base_currency === 'VND' ? 'vd: 100k' : 'e.g. 50'}
                      className="w-full h-10 px-3 rounded-xl border border-slate-300 text-sm font-mono tabular-nums text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand"
                    />
                  </label>
                  <label className="space-y-1 block">
                    <span className="text-[11px] font-semibold text-slate-600 block">
                      {lang === 'vi' ? `Đến (${workspace.base_currency})` : `Max Amount (${workspace.base_currency})`}
                    </span>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={maxAmountInput}
                      onChange={(e) => setMaxAmountInput(e.target.value)}
                      placeholder={workspace.base_currency === 'VND' ? 'vd: 2tr' : 'e.g. 500'}
                      className="w-full h-10 px-3 rounded-xl border border-slate-300 text-sm font-mono tabular-nums text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand"
                    />
                  </label>
                </div>

                {funds.length > 1 && (
                  <div className="space-y-1 min-w-[170px]">
                    <span className="text-[11px] font-semibold text-slate-600 block">
                      {lang === 'vi' ? 'Quỹ mục đích' : 'Purpose Fund'}
                    </span>
                    <AppSelect
                      value={fundFilter}
                      onChange={(val) => setFundFilter(val)}
                      className="h-10 font-semibold text-slate-700"
                      options={[
                        { value: 'ALL', label: lang === 'vi' ? 'Mọi quỹ mục đích' : 'All Funds' },
                        ...funds.map((f) => ({ value: f.id, label: f.name })),
                      ]}
                    />
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                {amountPresets.map((preset) => {
                  const isActive =
                    minAmountInput === preset.min && maxAmountInput === preset.max;
                  return (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => {
                        if (isActive) {
                          setMinAmountInput('');
                          setMaxAmountInput('');
                        } else {
                          setMinAmountInput(preset.min);
                          setMaxAmountInput(preset.max);
                        }
                      }}
                      className={`min-h-[34px] px-2.5 rounded-lg text-xs font-mono font-semibold transition-colors whitespace-nowrap ${
                        isActive
                          ? 'bg-brand text-white'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* Active Filter Summary & Quick Reset */}
        {hasActiveFilters && (
          <div className="pt-2.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-slate-600">
              <span>
                {lang === 'vi'
                  ? `Đang hiển thị ${filtered.length} / ${cycleTotalCount} giao dịch`
                  : `Showing ${filtered.length} of ${cycleTotalCount} entries`}
              </span>
              {filtered.length > 0 && (
                <>
                  <span aria-hidden="true" className="text-slate-300">·</span>
                  <span className="font-mono font-semibold text-emerald-700 tabular-nums">
                    +{formatCurrency(filteredTotals.inflow, workspace.base_currency)}
                  </span>
                  <span aria-hidden="true" className="text-slate-300">/</span>
                  <span className="font-mono font-semibold text-slate-900 tabular-nums">
                    -{formatCurrency(filteredTotals.outflow, workspace.base_currency)}
                  </span>
                </>
              )}
            </div>
            <button
              type="button"
              onClick={handleResetFilters}
              className="text-xs font-semibold text-brand hover:text-brand-hover inline-flex items-center gap-1 whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{lang === 'vi' ? 'Xóa bộ lọc' : 'Reset filters'}</span>
            </button>
          </div>
        )}
      </div>

      {/* Date Grouping Summary, Quick Day Navigation & Collapse/Expand All Control */}
      {dateGroups.length > 0 && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs">
            <span className="text-slate-600 font-medium">
              {lang === 'vi'
                ? `Nhóm theo ngày · ${dateGroups.length} ngày (${visibleTransactions.length} giao dịch)`
                : `Grouped by date · ${dateGroups.length} ${dateGroups.length === 1 ? 'day' : 'days'} (${visibleTransactions.length} ${visibleTransactions.length === 1 ? 'entry' : 'entries'})`}
            </span>
            {dateGroups.length > 1 && (
              <button
                type="button"
                onClick={handleToggleAllDateGroups}
                className="min-h-[34px] px-2.5 rounded-lg text-xs font-semibold text-slate-700 hover:text-slate-950 hover:bg-slate-200/70 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
              >
                {allDateGroupsCollapsed ? (
                  <>
                    <ChevronsUpDown className="w-3.5 h-3.5 text-slate-500" />
                    <span>{lang === 'vi' ? 'Mở rộng tất cả' : 'Expand all'}</span>
                  </>
                ) : (
                  <>
                    <ChevronsDownUp className="w-3.5 h-3.5 text-slate-500" />
                    <span>{lang === 'vi' ? 'Thu gọn tất cả' : 'Collapse all'}</span>
                  </>
                )}
              </button>
            )}
          </div>

          {dateGroups.length > 1 && (
            <div
              aria-label={lang === 'vi' ? 'Chuyển nhanh theo ngày' : 'Jump to date'}
              className="flex items-center gap-1.5 overflow-x-auto pb-0.5 px-0.5"
            >
              {dateGroups.map((group) => {
                const isCollapsed = collapsedDates.has(group.dateKey);
                return (
                  <button
                    key={group.dateKey}
                    type="button"
                    onClick={() => handleJumpToDate(group.dateKey)}
                    className={`min-h-[34px] px-2.5 rounded-lg border text-xs font-semibold whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 transition-colors ${
                      group.isToday
                        ? 'bg-brand/8 border-brand/30 text-brand hover:bg-brand/15'
                        : isCollapsed
                          ? 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                          : 'bg-slate-100/90 border-slate-200/90 text-slate-800 hover:bg-slate-200/70'
                    }`}
                  >
                    <span>{group.shortChipLabel}</span>
                    <span className="font-mono text-[11px] opacity-75">
                      ({group.transactions.length})
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Data Table View or Touch-Friendly Card View */}
      {viewMode === 'table' ? (
        <div
          data-table="true"
          className="bg-white border border-slate-200/95 shadow-xs rounded-2xl overflow-hidden"
        >
          <div className="overflow-x-auto snap-x snap-mandatory">
            <table className="w-full min-w-[840px] text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-100/80 text-[10px] sm:text-[11px] font-semibold text-slate-600 uppercase tracking-wider">
                <th className="py-2 sm:py-3 px-3 sm:px-4 w-12 sm:w-14 whitespace-nowrap snap-start">#</th>
                <th className="py-2 sm:py-3 px-3 snap-start">{lang === 'vi' ? 'Nội dung giao dịch' : 'Transaction'}</th>
                <th className="py-2 sm:py-3 px-3 snap-start">{lang === 'vi' ? 'Người chi & Nguồn tiền' : 'Payer & Source'}</th>
                <th className="py-2 sm:py-3 px-3 whitespace-nowrap snap-start">{lang === 'vi' ? 'Trạng thái' : 'Status'}</th>
                <th className="py-2 sm:py-3 px-3 sm:px-4 text-right min-w-[140px] sm:min-w-[156px] whitespace-nowrap snap-start">{lang === 'vi' ? 'Số tiền' : 'Amount'}</th>
                <th className="py-2 sm:py-3 px-3 sm:px-4 text-right w-20 sm:w-24 whitespace-nowrap snap-start">
                  {lang === 'vi' ? 'Thao tác' : 'Action'}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/80 text-[11px] sm:text-sm">
              {dateGroups.map((group) => {
                const isGroupCollapsed = collapsedDates.has(group.dateKey);
                return (
                  <React.Fragment key={group.dateKey}>
                    <tr
                      id={`ledger-date-section-${group.dateKey}`}
                      className="scroll-mt-16 bg-slate-50/95 hover:bg-slate-100/85 transition-colors"
                    >
                      <td colSpan={6} className="p-0">
                        <button
                          type="button"
                          onClick={() => toggleDateGroup(group.dateKey)}
                          aria-expanded={!isGroupCollapsed}
                          className="w-full px-2.5 sm:px-4 py-1.5 sm:py-2.5 flex items-center justify-between gap-2.5 sm:gap-4 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand/40"
                        >
                          <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                            <ChevronRight
                              className={`w-3.5 h-3.5 sm:w-4 sm:h-4 text-slate-500 shrink-0 transition-transform duration-150 ${
                                isGroupCollapsed ? '' : 'rotate-90'
                              }`}
                            />
                            <span
                              className={`text-[11px] sm:text-xs font-bold ${
                                group.isToday ? 'text-brand' : 'text-slate-900'
                              }`}
                            >
                              {group.primaryLabel}
                            </span>
                            {group.secondaryLabel && (
                              <span className="text-[10px] sm:text-xs font-mono text-slate-500 tabular-nums">
                                {group.secondaryLabel}
                              </span>
                            )}
                            <span className="text-[10px] sm:text-xs text-slate-500 font-medium">
                              · {group.transactions.length}{' '}
                              {lang === 'vi'
                                ? 'giao dịch'
                                : group.transactions.length === 1
                                  ? 'entry'
                                  : 'entries'}
                            </span>
                            {group.pendingCount > 0 && (
                              <span className="text-[10px] sm:text-[11px] font-semibold text-amber-700">
                                · {group.pendingCount} {lang === 'vi' ? 'chờ duyệt' : 'pending'}
                              </span>
                            )}
                          </div>
                          {(group.inflow > 0 || group.outflow > 0) && (
                            <div className="flex items-center gap-1.5 sm:gap-2 text-[11px] sm:text-xs font-mono font-semibold tabular-nums shrink-0">
                              {group.inflow > 0 && (
                                <span className="text-emerald-700">
                                  +{formatCurrency(group.inflow, workspace.base_currency)}
                                </span>
                              )}
                              {group.inflow > 0 && group.outflow > 0 && (
                                <span aria-hidden="true" className="text-slate-300">/</span>
                              )}
                              {group.outflow > 0 && (
                                <span className="text-slate-800">
                                  -{formatCurrency(group.outflow, workspace.base_currency)}
                                </span>
                              )}
                            </div>
                          )}
                        </button>
                      </td>
                    </tr>
                    {!isGroupCollapsed &&
                      group.transactions.map((tx) => {
                        const isExpanded = expandedId === tx.id;
                        const isInflow = isInflowTx(tx);
                        const counterStatus = getParentCounterStatus(tx);
                        const counterStatusLabel =
                          counterStatus === 'NONE'
                            ? ''
                            : tx.tx_type === 'ADVANCE'
                              ? counterStatus === 'FULL'
                                ? lang === 'vi'
                                  ? 'Đã hoàn ứng'
                                  : 'Settled'
                                : counterStatus === 'PENDING_FULL'
                                  ? lang === 'vi'
                                    ? 'Chờ duyệt hoàn ứng'
                                    : 'Settlement pending'
                                  : lang === 'vi'
                                    ? 'Đã hoàn ứng một phần'
                                    : 'Partially settled'
                              : counterStatus === 'FULL'
                                ? lang === 'vi'
                                  ? 'Đã hoàn tác'
                                  : 'Reversed'
                                : counterStatus === 'PENDING_FULL'
                                  ? lang === 'vi'
                                    ? 'Chờ duyệt hoàn tác'
                                    : 'Reversal pending'
                                  : lang === 'vi'
                                    ? 'Đã hoàn một phần'
                                    : 'Partially refunded';
                        const isSelfMakerOrg =
                          workspace.mode === 'ORGANIZATION' &&
                          tx.status === 'PENDING' &&
                          actorMember?.id === tx.created_by_member_id;
                        return (
                          <React.Fragment key={tx.id}>
                            <tr className="hover:bg-slate-50 transition-colors">
                              <td className="py-2 sm:py-3 px-3 sm:px-4 font-mono text-[10px] sm:text-xs font-medium text-slate-600 align-top snap-start">
                                #{tx.server_seq}
                              </td>
                      <td className="py-2 sm:py-3 px-3 align-top snap-start">
                      <button
                        type="button"
                        onClick={() => setExpandedId(isExpanded ? null : tx.id)}
                        className="text-left group flex items-start gap-2 sm:gap-2.5"
                      >
                        <div
                          className={`mt-0.5 w-6 h-6 sm:w-8 sm:h-8 rounded-lg sm:rounded-xl border flex items-center justify-center shrink-0 ${
                            tx.tx_type === 'REFUND'
                              ? 'bg-amber-50 border-amber-200/80 text-amber-700'
                              : tx.tx_type === 'TRANSFER'
                                ? 'bg-sky-50 border-sky-200/80 text-sky-700'
                                : isInflow
                                  ? 'bg-emerald-50 border-emerald-200/80 text-emerald-700'
                                  : 'bg-slate-100 border-slate-200/80 text-slate-700'
                          }`}
                        >
                          {tx.tx_type === 'REFUND' ? (
                            <RotateCcw className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                          ) : tx.tx_type === 'TRANSFER' ? (
                            <ArrowLeftRight className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                          ) : isInflow ? (
                            <ArrowDownLeft className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                          ) : (
                            <ArrowUpRight className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="text-[11px] sm:text-sm leading-snug font-semibold text-slate-900 group-hover:text-brand inline-flex items-center gap-1 sm:gap-1.5">
                            <span>{tx.title}</span>
                            {isExpanded ? (
                              <ChevronUp className="w-3.5 h-3.5 text-slate-500" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5 text-slate-500" />
                            )}
                          </div>
                          <div className="text-[10px] sm:text-xs text-slate-600 mt-0.5">
                            {tx.tx_type === 'CONTRIBUTION' && workspace.mode === 'PERSONAL'
                              ? lang === 'vi'
                                ? 'Thu nhập'
                                : 'Income'
                              : tx.tx_type === 'CONTRIBUTION' && workspace.mode === 'ORGANIZATION'
                                ? lang === 'vi'
                                  ? 'Thu ngân sách'
                                  : 'Budget Inflow'
                                : t.txTypes[tx.tx_type]}{' '}
                            · {formatDate(tx.occurred_at)}
                            {tx.transfer_tag && ` · ${transferTagLabel(tx.transfer_tag)}`}
                            {tx.e_invoice_number && ` · ${lang === 'vi' ? 'Hóa đơn' : 'Invoice'} ${tx.e_invoice_tax_code}/${tx.e_invoice_number}`}
                            {counterStatusLabel && (
                              <span
                                className={`font-semibold ${
                                  tx.tx_type === 'ADVANCE' && counterStatus === 'FULL'
                                    ? 'text-emerald-700'
                                    : 'text-amber-800'
                                }`}
                              >
                                {' '}· {counterStatusLabel}
                              </span>
                            )}
                          </div>
                          {isSelfMakerOrg && (
                            <div className="text-[11px] font-medium text-amber-800 mt-0.5">
                              {lang === 'vi'
                                ? 'Phiếu do bạn tạo — nên để người quản lý khác xác nhận giúp minh bạch hơn.'
                                : 'You created this entry — consider having another approver sign off.'}
                            </div>
                          )}
                        </div>
                      </button>
                    </td>
                    <td className="py-2 sm:py-3 px-3 text-[10px] sm:text-xs text-slate-600 align-top snap-start">
                      <div className="text-[11px] sm:text-xs font-semibold text-slate-900">{memberName(tx.payer_member_id)}</div>
                      <div className="text-slate-600">
                        {fundName(tx.fund_id)} · {accountName(tx.payment_account_id)}
                      </div>
                    </td>
                    <td className="py-2 sm:py-3 px-3 text-[10px] sm:text-xs align-top whitespace-nowrap snap-start">
                      <span
                        className={`font-semibold ${
                          tx.status === 'APPROVED'
                            ? 'text-emerald-700'
                            : tx.status === 'PENDING'
                              ? 'text-amber-800'
                              : 'text-rose-700'
                        }`}
                      >
                        {tx.status === 'APPROVED'
                          ? t.common.approved
                          : tx.status === 'PENDING'
                            ? t.common.pendingApproval
                            : t.common.rejected}
                      </span>
                    </td>
                    <td className="py-2 sm:py-3 px-3 sm:px-4 text-right align-top whitespace-nowrap min-w-[140px] sm:min-w-[156px] snap-start">
                      <div
                        className={`text-[11px] sm:text-sm font-mono font-bold tabular-nums whitespace-nowrap ${
                          isInflow ? 'text-emerald-700' : 'text-slate-900'
                        }`}
                      >
                        {isInflow ? '+' : '-'}
                        {formatCurrency(tx.base_amount, workspace.base_currency)}
                      </div>
                      {tx.original_currency !== workspace.base_currency && (
                        <div className="text-[10px] sm:text-[11px] font-mono text-slate-600 tabular-nums whitespace-nowrap">
                          {formatCurrency(tx.original_amount, tx.original_currency)} @ {tx.exchange_rate}
                        </div>
                      )}
                    </td>
                    <td className="py-2 sm:py-3 px-3 sm:px-4 text-right align-top whitespace-nowrap snap-start">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        {tx.status === 'PENDING' && actorMember && (
                          <>
                            {onEditPendingTx && canEditPendingTx(tx) && (
                              <ActionIconButton
                                icon={<Pencil className="w-3.5 h-3.5" />}
                                tooltip={lang === 'vi' ? 'Sửa phiếu chờ duyệt' : 'Edit pending entry'}
                                disabled={reviewingId === tx.id}
                                onClick={() => onEditPendingTx(tx)}
                              />
                            )}
                            {canApprovePendingTx(tx) && (
                              <>
                                <ActionIconButton
                                  icon={<Check className="w-3.5 h-3.5" />}
                                  tooltip={lang === 'vi' ? 'Duyệt giao dịch' : 'Approve transaction'}
                                  tone="solid-emerald"
                                  disabled={reviewingId === tx.id}
                                  onClick={() => handleReviewPending(tx, 'APPROVED')}
                                />
                                <ActionIconButton
                                  icon={<X className="w-3.5 h-3.5" />}
                                  tooltip={lang === 'vi' ? 'Từ chối giao dịch' : 'Reject transaction'}
                                  tone="rose"
                                  disabled={reviewingId === tx.id}
                                  onClick={() => handleReviewPending(tx, 'REJECTED')}
                                />
                              </>
                            )}
                          </>
                        )}

                        {canReverseTx(tx) && tx.tx_type === 'EXPENSE' && (
                          <>
                            <ActionIconButton
                              icon={<RotateCcw className="w-3.5 h-3.5" />}
                              tooltip={
                                counterStatus === 'PARTIAL'
                                  ? lang === 'vi'
                                    ? 'Hoàn nốt phần còn lại'
                                    : 'Reverse remaining balance'
                                  : lang === 'vi'
                                    ? 'Hoàn tác giao dịch (hủy bút toán sai)'
                                    : 'Reverse transaction'
                              }
                              onClick={() => onCreateCounterTx(tx, 'reverse')}
                            />
                            <ActionIconButton
                              icon={<ArrowDownLeft className="w-3.5 h-3.5" />}
                              tooltip={
                                lang === 'vi'
                                  ? 'Ghi nhận hoàn tiền (một phần hoặc toàn bộ)'
                                  : 'Record refund'
                              }
                              tone="emerald"
                              onClick={() => onCreateCounterTx(tx, 'refund')}
                            />
                          </>
                        )}

                        {canReverseTx(tx) && tx.tx_type !== 'EXPENSE' && (
                          <ActionIconButton
                            icon={<RotateCcw className="w-3.5 h-3.5" />}
                            tooltip={
                              tx.tx_type === 'CONTRIBUTION'
                                ? lang === 'vi'
                                  ? 'Hoàn tác khoản thu quỹ'
                                  : 'Reverse contribution'
                                : lang === 'vi'
                                  ? 'Hoàn tác lệnh chuyển quỹ'
                                  : 'Reverse transfer'
                            }
                            onClick={() => onCreateCounterTx(tx, 'reverse')}
                          />
                        )}

                        {canSettleAdvanceTx(tx) && (
                          <ActionIconButton
                            icon={<FileCheck2 className="w-3.5 h-3.5" />}
                            tooltip={t.common.settleAdvance}
                            tone="emerald"
                            onClick={() => onCreateCounterTx(tx)}
                          />
                        )}
                      </div>
                    </td>
                  </tr>
                  {isExpanded && (
                    <tr className="bg-slate-50/70">
                      <td colSpan={6} className="px-6 py-3.5 text-xs space-y-2">
                        {tx.notes && <p className="text-slate-600">{lang === 'vi' ? 'Ghi chú' : 'Notes'}: {tx.notes}</p>}
                        {tx.receipt_filename && (
                          <div className="space-y-1">
                            <p className="text-slate-600">
                              {lang === 'vi' ? 'Hóa đơn đính kèm' : 'Attached receipt'}:{' '}
                              <span className="font-mono">{tx.receipt_filename}</span>
                            </p>
                            <ReceiptBackupStatus transactionId={tx.id} lang={lang} />
                          </div>
                        )}
                        {tx.parent_transaction_id && (
                          <p className="text-slate-500">
                            {lang === 'vi' ? 'Liên kết giao dịch gốc' : 'Linked original entry'}:{' '}
                            <span className="font-mono">{tx.parent_transaction_id}</span>
                          </p>
                        )}
                        {workspace.mode !== 'PERSONAL' && tx.splits.length > 0 && (
                          <div className="space-y-1">
                            <div className="font-semibold text-slate-700">
                              {tx.tx_type === 'ADVANCE'
                                ? lang === 'vi'
                                  ? 'Nhân viên nhận tạm ứng'
                                  : 'Advance Recipient'
                                : `${lang === 'vi' ? 'Chi tiết chia tiền' : 'Split Breakdown'} (${splitModeLabel(tx.split_mode)})`}
                            </div>
                            <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                              {tx.splits.map((s) => (
                                <div
                                  key={s.member_id}
                                  className="flex items-center justify-between bg-white border border-slate-200 rounded-lg px-2.5 py-1.5"
                                >
                                  <span className="truncate text-slate-700">{memberName(s.member_id)}</span>
                                  <span className="font-mono font-semibold text-slate-900 tabular-nums ml-2">
                                    {formatCurrency(s.amount, workspace.base_currency)}
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </td>
                    </tr>
                  )}
                          </React.Fragment>
                        );
                      })}
                  </React.Fragment>
                );
              })}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={6} className="py-12 text-center space-y-3">
                  <p className="text-sm text-slate-600">
                    {hasActiveFilters
                      ? lang === 'vi'
                        ? 'Không tìm thấy giao dịch nào khớp với từ khóa hoặc bộ lọc hiện tại.'
                        : 'No transactions match your current search or filters.'
                      : t.common.emptyLedger}
                  </p>
                  {hasActiveFilters ? (
                    <button
                      type="button"
                      onClick={handleResetFilters}
                      className="min-h-[42px] px-4 rounded-xl bg-slate-100 text-slate-800 hover:bg-slate-200 text-xs font-semibold transition-colors"
                    >
                      {lang === 'vi' ? 'Xóa bộ lọc' : 'Reset Filters'}
                    </button>
                  ) : canCreateTx ? (
                    <button
                      type="button"
                      onClick={onOpenComposer}
                      className="min-h-[44px] px-4 rounded-xl bg-brand text-white hover:bg-brand-hover text-xs font-semibold"
                    >
                      {t.common.logFirstEntry}
                    </button>
                  ) : null}
                </td>
              </tr>
            )}
            </tbody>
          </table>
        </div>
      </div>
      ) : (
        <LedgerCardView
          dateGroups={dateGroups}
          collapsedDates={collapsedDates}
          onToggleDateGroup={toggleDateGroup}
          workspace={workspace}
          cycle={cycle}
          actorMember={actorMember}
          lang={lang}
          expandedId={expandedId}
          reviewingId={reviewingId}
          getParentCounterStatus={getParentCounterStatus}
          memberName={memberName}
          fundName={fundName}
          accountName={accountName}
          isInflowTx={isInflowTx}
          canReverseTx={canReverseTx}
          canSettleAdvanceTx={canSettleAdvanceTx}
          canApprovePendingTx={canApprovePendingTx}
          canEditPendingTx={canEditPendingTx}
          onToggleExpand={(id) => setExpandedId((prev) => (prev === id ? null : id))}
          onReviewPending={handleReviewPending}
          onEditPendingTx={onEditPendingTx}
          onCreateCounterTx={onCreateCounterTx}
          onOpenComposer={onOpenComposer}
          hasActiveFilters={hasActiveFilters}
          onResetFilters={handleResetFilters}
        />
      )}

      {remainingCount > 0 && (
        <div className="flex justify-center pt-1">
          <button
            type="button"
            onClick={() => setVisibleCount((prev) => prev + PAGE_SIZE)}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 hover:border-slate-300 text-xs font-semibold text-slate-700 shadow-xs transition-all"
          >
            <span>
              {lang === 'vi'
                ? `Xem thêm ${Math.min(PAGE_SIZE, remainingCount)} giao dịch (còn ${remainingCount})`
                : `Load ${Math.min(PAGE_SIZE, remainingCount)} more (${remainingCount} remaining)`}
            </span>
            <ChevronDown className="w-4 h-4 text-slate-500" />
          </button>
        </div>
      )}
    </div>
  );
});
