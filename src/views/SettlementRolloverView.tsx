import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  ArrowUpRight,
  Check,
  CheckCircle2,
  ChevronDown,
  Lock,
  QrCode,
  RefreshCcw,
  Repeat,
  RotateCcw,
  Share2,
  ShieldAlert,
  Trash2,
  UserMinus,
  X,
} from 'lucide-react';
import {
  ActiveNavTab,
  BillingMode,
  Cycle,
  Fund,
  Lang,
  LedgerTransaction,
  OverdueDebt,
  PaymentAccount,
  RolloverMode,
  SettlementAlgorithm,
  SettlementItem,
  SYSTEM_POOL_ID,
  UnmatchedIncoming,
  Workspace,
  WorkspaceMember,
} from '../types/ledger.ts';
import {
  computeCarriedCredits,
  computeCycleMetrics,
  computeSettlementPlan,
  evaluateCyclePreFlightGuards,
  formatCurrency,
  formatDate,
  generateCycleCodeFromName,
  getEffectiveWorkspaceRole,
  suggestNextCycleInfo,
} from '../core/ledgerMath.ts';
import { AppSelect } from '../components/AppSelect.tsx';
import {
  confirmSettlementItemPaid,
  createSingleRefundSettlementItem,
  deleteSettlementItem,
  executeInterCycleRollover,
  findActiveSettlementSyncTransactions,
  hasReversedSettlementSync,
  settlementItemHasLedgerEntry,
  settleOverdueDebt,
  syncCycleOpeningBalance,
  syncPaidSettlementToLedger,
  transitionCycleState,
  undoPaidSettlementSync,
} from '../services/ledger/cycleAndSettlementService.ts';
import { useDict } from '../i18n/translations.ts';
import { departedWithBalanceIds } from '../core/departedMembers.ts';
import { VietQrCard } from '../components/VietQrCard.tsx';
import { findBankByBin } from '../core/vietqr.ts';
import { describeRolloverBlocker, findRolloverBlockers, willCarryMemberBalance } from '../core/rolloverGuards.ts';

const HISTORY_PREVIEW = 6;

type SettlementDirection = 'TO_POOL' | 'FROM_POOL' | 'P2P';

interface SettlementRowProps {
  from: string;
  to: string;
  direction: SettlementDirection;
  amount: number;
  currency: string;
  lang: Lang;
  paid?: boolean;
  rolledOver?: boolean;
  preview?: boolean;
  meta?: string;
  actions?: React.ReactNode;
}

const SettlementRow: React.FC<SettlementRowProps> = ({
  from,
  to,
  direction,
  amount,
  currency,
  lang,
  paid,
  rolledOver,
  preview,
  meta,
  actions,
}) => {
  const rowTone =
    direction === 'TO_POOL'
      ? 'border-l-[3px] border-l-emerald-500 bg-white hover:bg-emerald-50/25'
      : direction === 'FROM_POOL'
        ? 'border-l-[3px] border-l-amber-500 bg-white hover:bg-amber-50/25'
        : 'border-l-[3px] border-l-sky-500 bg-white hover:bg-sky-50/25';

  const iconTone =
    direction === 'TO_POOL'
      ? 'bg-emerald-50 border-emerald-200/80 text-emerald-700'
      : direction === 'FROM_POOL'
        ? 'bg-amber-50 border-amber-200/80 text-amber-700'
        : 'bg-sky-50 border-sky-200/80 text-brand';

  const arrowTone =
    direction === 'TO_POOL'
      ? 'text-emerald-600'
      : direction === 'FROM_POOL'
        ? 'text-amber-600'
        : 'text-sky-600';

  const amountTone =
    direction === 'TO_POOL'
      ? 'text-emerald-700'
      : direction === 'FROM_POOL'
        ? 'text-amber-700'
        : 'text-brand';

  const directionLabel =
    direction === 'TO_POOL'
      ? lang === 'vi'
        ? 'Thu về quỹ'
        : 'To Pool'
      : direction === 'FROM_POOL'
        ? lang === 'vi'
          ? 'Quỹ hoàn trả'
          : 'Payout'
        : lang === 'vi'
          ? 'Trực tiếp'
          : 'Direct';

  const renderStatusText = (displayClass: string) => {
    if (preview) return null;
    if (paid) {
      return (
        <span className={`${displayClass} items-center gap-1 text-emerald-700 text-[11px] font-semibold shrink-0`}>
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
          {lang === 'vi' ? 'Đã trả' : 'Paid'}
        </span>
      );
    }
    if (rolledOver) {
      return (
        <span className={`${displayClass} items-center gap-1 text-sky-700 text-[11px] font-semibold shrink-0`}>
          <span className="w-1.5 h-1.5 rounded-full bg-sky-500" />
          {lang === 'vi' ? 'Kết chuyển' : 'Carried'}
        </span>
      );
    }
    return (
      <span className={`${displayClass} items-center gap-1 text-amber-700 text-[11px] font-semibold shrink-0`}>
        <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
        {lang === 'vi' ? 'Chờ trả' : 'Pending'}
      </span>
    );
  };

  const directionIcon =
    direction === 'TO_POOL' ? (
      <ArrowDownLeft className="w-4 h-4" />
    ) : direction === 'FROM_POOL' ? (
      <ArrowUpRight className="w-4 h-4" />
    ) : (
      <ArrowLeftRight className="w-4 h-4" />
    );

  return (
    <div className={`px-3.5 py-3 sm:py-2.5 flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-3 transition-colors ${rowTone}`}>
      {/* Mobile Header Row: Icon + subtle label + status dot | Amount */}
      <div className="flex sm:hidden items-center justify-between gap-2 w-full">
        <div className="flex items-center gap-2 min-w-0">
          <span className={`w-7 h-7 rounded-lg border flex items-center justify-center shrink-0 ${iconTone}`}>
            {directionIcon}
          </span>
          <span className={`text-xs font-semibold ${amountTone}`}>{directionLabel}</span>
          {renderStatusText('inline-flex')}
        </div>
        <div className={`text-sm font-bold font-mono tabular-nums shrink-0 ${amountTone}`}>
          {formatCurrency(amount, currency)}
        </div>
      </div>

      {/* Desktop Icon + Main Text Content (Full-width on mobile, zero text cutoff) */}
      <div className="flex items-center gap-3 min-w-0 flex-1">
        <span className={`hidden sm:flex w-8 h-8 rounded-xl border items-center justify-center shrink-0 ${iconTone}`}>
          {directionIcon}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5 text-sm font-semibold text-slate-900 min-w-0 leading-snug">
            <span className="break-words">{from}</span>
            <ArrowRight className={`w-3.5 h-3.5 shrink-0 ${arrowTone}`} />
            <span className="break-words">{to}</span>
            {renderStatusText('hidden sm:inline-flex ml-1')}
          </div>
          {meta && <div className="text-[11px] text-slate-500 leading-relaxed break-words mt-0.5">{meta}</div>}
        </div>
      </div>

      {/* Desktop Amount + Actions */}
      <div className="hidden sm:flex items-center gap-2 shrink-0 ml-auto">
        <div className={`text-sm font-bold font-mono tabular-nums ${amountTone}`}>
          {formatCurrency(amount, currency)}
        </div>
        {actions && <div className="flex items-center gap-1.5 shrink-0">{actions}</div>}
      </div>

      {/* Mobile Actions Row */}
      {actions && (
        <div className="flex sm:hidden flex-wrap items-center justify-end gap-1.5 w-full pt-1 border-t border-slate-200/50">
          {actions}
        </div>
      )}
    </div>
  );
};

interface SettlementRolloverViewProps {
  workspace: Workspace;
  cycle: Cycle | undefined;
  cycles?: Cycle[];
  members: WorkspaceMember[];
  funds: Fund[];
  accounts: PaymentAccount[];
  transactions: LedgerTransaction[];
  unmatchedIncoming: UnmatchedIncoming[];
  settlementItems: SettlementItem[];
  overdueDebts: OverdueDebt[];
  offlineQueueCount?: number;
  quarantineCount?: number;
  actorMember: WorkspaceMember | undefined;
  lang: Lang;
  onNavigate: (tab: ActiveNavTab) => void;
  onSelectCycle: (cycleId: string) => void;
  onOpenShareSheet?: (opts?: { scenario?: 'summary' | 'reminder' | 'member'; memberId?: string }) => void;
  onToast: (msg: string) => void;
}

export const SettlementRolloverView: React.FC<SettlementRolloverViewProps> = ({
  workspace,
  cycle,
  cycles = [],
  members,
  funds,
  accounts,
  transactions,
  unmatchedIncoming,
  settlementItems,
  overdueDebts,
  offlineQueueCount = 0,
  quarantineCount = 0,
  actorMember,
  lang,
  onNavigate,
  onSelectCycle,
  onOpenShareSheet,
  onToast,
}) => {
  type SettlementPreset = 'POOL_DEBT_ONLY' | 'POOL_FULL' | 'P2P_DIRECT';

  const t = useDict(lang);
  const effectiveRole = getEffectiveWorkspaceRole(workspace, actorMember);
  const isAdminRole = effectiveRole === 'OWNER' || effectiveRole === 'ADMIN';
  const isOrg = workspace.mode === 'ORGANIZATION';
  const defaultPreset: SettlementPreset = isOrg
    ? 'POOL_FULL'
    : cycle?.settlement_mode === 'P2P_ONLY'
      ? 'P2P_DIRECT'
      : 'POOL_DEBT_ONLY';
  const [settlementPreset, setSettlementPreset] = useState<SettlementPreset>(defaultPreset);
  const [billingMode, setBillingMode] = useState<BillingMode>('SEPARATE');
  const [rolloverMode, setRolloverMode] = useState<RolloverMode>(() =>
    isOrg && workspace.default_rollover_mode === 'PARTIAL_ROLLOVER'
      ? 'POOL_ONLY_ROLLOVER'
      : defaultPreset === 'POOL_DEBT_ONLY' && workspace.default_rollover_mode === 'POOL_ONLY_ROLLOVER'
        ? 'FULL_ROLLOVER'
        : workspace.default_rollover_mode,
  );
  const [finishAction, setFinishAction] = useState<'ROLLOVER' | 'CLOSE_ONLY'>('ROLLOVER');
  const [showAdvancedRollover, setShowAdvancedRollover] = useState(false);
  const [openSkipToStep3, setOpenSkipToStep3] = useState(false);
  const [earlyCloseExpanded, setEarlyCloseExpanded] = useState(false);

  const effectiveAlgorithm: SettlementAlgorithm = isOrg
    ? 'POOL_SETTLEMENT'
    : settlementPreset === 'P2P_DIRECT'
      ? 'P2P_MIN_TRANSFERS'
      : 'POOL_SETTLEMENT';
  const collectDebtsOnly = settlementPreset === 'POOL_DEBT_ONLY';
  const effectiveBillingMode: BillingMode = isOrg ? 'SEPARATE' : billingMode;

  const handleSelectPreset = (preset: SettlementPreset) => {
    setSettlementPreset(preset);
    setOpenSkipToStep3(false);
    if (preset === 'POOL_DEBT_ONLY' && rolloverMode === 'POOL_ONLY_ROLLOVER') {
      setRolloverMode('FULL_ROLLOVER');
    }
  };

  const initialNextCycle = useMemo(
    () => suggestNextCycleInfo(cycle, cycles, lang),
    [cycle, cycles, lang],
  );
  const [nextCycleName, setNextCycleName] = useState(initialNextCycle.name);
  useEffect(() => {
    setNextCycleName(initialNextCycle.name);
  }, [cycle?.id, initialNextCycle.name]);
  const autoNextCycleCode = useMemo(() => {
    const trimmed = nextCycleName.trim();
    if (!trimmed || trimmed === initialNextCycle.name) {
      return initialNextCycle.code;
    }
    return generateCycleCodeFromName(
      trimmed,
      cycles.map((c) => c.code),
    );
  }, [nextCycleName, initialNextCycle, cycles]);
  // null = người dùng chưa chỉnh: chọn sẵn những người đã rời mà còn số dư.
  const [exitingOverride, setExitingOverride] = useState<string[] | null>(null);
  const [showExitingPicker, setShowExitingPicker] = useState(false);
  const [qrSettlement, setQrSettlement] = useState<SettlementItem | null>(null);
  const [busy, setBusy] = useState(false);
  const [showAllHistory, setShowAllHistory] = useState(false);
  const [showHistorySection, setShowHistorySection] = useState(false);
  const [confirmCloseCycle, setConfirmCloseCycle] = useState(false);
  const [confirmRollover, setConfirmRollover] = useState(false);
  const [confirmDeleteSettlementId, setConfirmDeleteSettlementId] = useState<string | null>(null);

  useEffect(() => {
    setSettlementPreset(defaultPreset);
  }, [cycle?.id, defaultPreset]);

  useEffect(() => {
    setOpenSkipToStep3(false);
    setEarlyCloseExpanded(false);
    setFinishAction('ROLLOVER');
    setShowAdvancedRollover(false);
    setConfirmCloseCycle(false);
    setConfirmRollover(false);
    setConfirmDeleteSettlementId(null);
    setQrSettlement(null);
  }, [cycle?.id, cycle?.status]);

  const hasSponsoredMembers = useMemo(
    () => members.some((m) => Boolean(m.sponsored_by_member_id)),
    [members],
  );

  const metrics = useMemo(() => computeCycleMetrics(cycle, members, transactions), [cycle, members, transactions]);
  const departedExitingIds = useMemo(
    () => departedWithBalanceIds(metrics.member_positions, members),
    [metrics.member_positions, members],
  );
  const exitingIds = exitingOverride ?? departedExitingIds;
  const setExitingIds = (update: string[] | ((prev: string[]) => string[])) =>
    setExitingOverride((prev) => {
      const base = prev ?? departedExitingIds;
      return typeof update === 'function' ? update(base) : update;
    });
  useEffect(() => {
    setExitingOverride(null);
  }, [cycle?.id]);
  const guards = useMemo(
    () =>
      evaluateCyclePreFlightGuards(metrics, unmatchedIncoming, {
        offlineQueueCount,
        quarantineCount,
      }),
    [metrics, unmatchedIncoming, offlineQueueCount, quarantineCount],
  );
  const previewPlan = useMemo(
    () =>
      computeSettlementPlan({
        positions: metrics.member_positions,
        poolBalance: metrics.pool_balance,
        algorithm: effectiveAlgorithm,
        billingMode: effectiveBillingMode,
        members,
        collectDebtsOnly,
      }),
    [metrics, effectiveAlgorithm, effectiveBillingMode, members, collectDebtsOnly],
  );

  const carriedCreditsPreview = useMemo(
    () =>
      computeCarriedCredits({
        positions: metrics.member_positions,
        billingMode: effectiveBillingMode,
        members,
      }),
    [metrics.member_positions, effectiveBillingMode, members],
  );
  const carriedCreditsTotal = useMemo(
    () => carriedCreditsPreview.reduce((sum, item) => sum + item.amount, 0),
    [carriedCreditsPreview],
  );

  const cycleSettlements = useMemo(
    () => settlementItems.filter((s) => !cycle || s.cycle_id === cycle.id),
    [settlementItems, cycle],
  );
  const finalizedCycleSettlements = useMemo(
    () => cycleSettlements.filter((s) => s.status !== 'PENDING'),
    [cycleSettlements],
  );

  const settlingCarriedCredits = useMemo(() => {
    if (!cycle || cycle.status !== 'SETTLING') return [];
    const pendingRefundMemberIds = new Set(
      cycleSettlements
        .filter((s) => s.status === 'PENDING' && s.from_member_id === SYSTEM_POOL_ID)
        .map((s) => s.to_member_id),
    );
    return metrics.member_positions
      .filter((p) => p.net_position > 0 && !pendingRefundMemberIds.has(p.member_id))
      .sort((a, b) => b.net_position - a.net_position || a.display_name.localeCompare(b.display_name));
  }, [cycle, cycleSettlements, metrics.member_positions]);

  const rolloverSummary = useMemo(() => {
    const exitingSet = new Set(exitingIds);
    const nextPoolOpening = Math.max(0, metrics.pool_balance);
    const blockers = findRolloverBlockers({
      metrics,
      rolloverMode,
      exitingMemberIds: exitingIds,
      workspaceMode: workspace.mode,
    });
    let carriedMembersCount = 0;
    let carriedCreditsCount = 0;
    let carriedCreditsSum = 0;
    let carriedDebtsCount = 0;
    let exitingOverdueCount = 0;

    for (const pos of metrics.member_positions) {
      const isExiting = exitingSet.has(pos.member_id);
      const willCarry = willCarryMemberBalance(pos, rolloverMode, isExiting);
      if (willCarry) {
        carriedMembersCount += 1;
        if (pos.net_position > 0) {
          carriedCreditsCount += 1;
          carriedCreditsSum += pos.net_position;
        } else {
          carriedDebtsCount += 1;
        }
      }
      if (isExiting && pos.net_position < 0) {
        exitingOverdueCount += 1;
      }
    }

    const pendingItemsCount =
      cycle?.status === 'SETTLING'
        ? cycleSettlements.filter((s) => s.status === 'PENDING').length
        : 0;

    return {
      nextPoolOpening,
      carriedMembersCount,
      carriedCreditsCount,
      carriedCreditsSum,
      carriedDebtsCount,
      pendingItemsCount,
      exitingOverdueCount,
      blockers,
    };
  }, [metrics, rolloverMode, exitingIds, cycleSettlements, cycle?.status, workspace.mode]);

  type StepState = 'done' | 'active' | 'skipped' | 'upcoming';
  const totalCycleItems = cycleSettlements.length;
  const paidItemsCount = cycleSettlements.filter((s) => s.status === 'PAID').length;
  const pendingItemsCount = rolloverSummary.pendingItemsCount;
  const allSettlingPaid = cycle?.status === 'SETTLING' && pendingItemsCount === 0;
  const showStep3Expanded =
    isAdminRole &&
    !workspace.archived &&
    cycle?.status !== 'CLOSED' &&
    ((cycle?.status === 'OPEN' && openSkipToStep3) ||
      (cycle?.status === 'SETTLING' && (allSettlingPaid || earlyCloseExpanded)));

  const needsCollectionStep =
    cycle?.status === 'SETTLING' ||
    (cycle?.status === 'CLOSED'
      ? totalCycleItems > 0
      : previewPlan.length > 0 && !openSkipToStep3);
  const finishStepNum: 2 | 3 = needsCollectionStep ? 3 : 2;

  const step1State: StepState = cycle?.status === 'OPEN' && !openSkipToStep3 ? 'active' : 'done';
  const step2State: StepState =
    cycle?.status === 'CLOSED'
      ? totalCycleItems > 0
        ? 'done'
        : 'skipped'
      : cycle?.status === 'SETTLING'
        ? allSettlingPaid
          ? 'done'
          : 'active'
        : openSkipToStep3 || previewPlan.length === 0
          ? 'skipped'
          : 'upcoming';
  const step3State: StepState =
    cycle?.status === 'CLOSED' ? 'done' : showStep3Expanded ? 'active' : 'upcoming';

  const pastSettlements = useMemo(
    () =>
      settlementItems
        .filter((s) => cycle && s.cycle_id !== cycle.id)
        .sort((a, b) => (b.paid_at || b.created_at).localeCompare(a.paid_at || a.created_at)),
    [settlementItems, cycle],
  );
  const cycleNameById = useMemo(() => {
    const m = new Map<string, string>();
    for (const c of cycles) m.set(c.id, c.name);
    return m;
  }, [cycles]);

  const memberName = (id: string) =>
    id === SYSTEM_POOL_ID ? t.common.pool : members.find((m) => m.id === id)?.display_name ?? id;

  const poolBankAcc =
    accounts.find((a) => a.account_type === 'BANK' && Boolean(a.bank_bin.trim()) && Boolean(a.account_number.trim())) ||
    accounts.find((a) => Boolean(a.bank_bin.trim()) && Boolean(a.account_number.trim()));
  const resolveQrTarget = (st: SettlementItem) => {
    if (st.to_member_id === SYSTEM_POOL_ID) {
      if (!poolBankAcc) return null;
      return {
        bankBin: poolBankAcc.bank_bin.trim(),
        bankName: poolBankAcc.bank_name,
        accountNumber: poolBankAcc.account_number.trim(),
        accountHolder: poolBankAcc.account_holder,
      };
    }
    const recipient = members.find((m) => m.id === st.to_member_id);
    const bankBin = (recipient?.payment_bank_bin || '').trim();
    const accountNo = (recipient?.payment_account_no || '').trim();
    if (!recipient || !bankBin || !accountNo) return null;
    return {
      bankBin,
      bankName: findBankByBin(bankBin)?.name || bankBin,
      accountNumber: accountNo,
      accountHolder: (recipient.payment_account_name || '').trim() || recipient.display_name,
    };
  };
  const defaultFundId = funds[0]?.id || '';
  const defaultAccountId = accounts[0]?.id || '';

  // Detect un-transferred pool balance from the most recent previous cycle when active cycle starts at 0
  const uncarriedPrevCycle = useMemo(() => {
    if (!cycle || cycle.status === 'CLOSED' || cycle.opening_pool_balance !== 0) return null;
    const prevCycles = cycles
      .filter((c) => c.id !== cycle.id && c.created_at < cycle.created_at)
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
    const prevClosed = prevCycles[0];
    if (!prevClosed) return null;
    const prevBalance =
      prevClosed.closed_summary !== undefined
        ? prevClosed.closed_summary.pool_balance
        : computeCycleMetrics(prevClosed, members, transactions).pool_balance;
    if (prevBalance <= 0) return null;
    return { prevCycle: prevClosed, amount: prevBalance };
  }, [cycle, cycles, members, transactions]);

  const renderPaidItemMaintenance = (st: SettlementItem) => {
    if (st.status !== 'PAID' || !isAdminRole || workspace.archived || !actorMember) return null;
    const activeSyncedTxs = findActiveSettlementSyncTransactions(st, transactions);
    const isJournaled = settlementItemHasLedgerEntry(st, transactions);
    const wasUndoSynced = hasReversedSettlementSync(st, transactions);
    const isPastCycleItem = Boolean(cycle && st.cycle_id !== cycle.id);

    if (activeSyncedTxs.length > 0) {
      const targetCycle = cycles.find((c) => c.id === activeSyncedTxs[0].cycle_id) || cycle;
      const targetClosed = !targetCycle || targetCycle.status === 'CLOSED';
      return (
        <button
          type="button"
          disabled={busy || targetClosed || !cycle}
          onClick={async () => {
            if (!cycle) return;
            setBusy(true);
            try {
              const res = await undoPaidSettlementSync({
                workspace,
                cycle,
                cycles,
                item: st,
                transactions,
                actor: actorMember,
              });
              if (res.reversedCount === 0) {
                onToast(
                  lang === 'vi'
                    ? 'Không tìm thấy bút toán ghi sổ còn hiệu lực để hoàn tác.'
                    : 'No active synced ledger entries found to reverse.',
                );
              } else if (res.pendingApproval) {
                onToast(
                  lang === 'vi'
                    ? 'Đã tạo bút toán hoàn tác ghi sổ (đang chờ duyệt theo quy trình Tổ chức).'
                    : 'Created reversal entry pending approval.',
                );
              } else {
                onToast(
                  lang === 'vi'
                    ? 'Đã hoàn tác bút toán ghi sổ nhầm và khôi phục số dư. Bạn có thể bấm Xóa nếu đây là lệnh trùng từ dữ liệu cũ.'
                    : 'Reversed synced ledger entry and restored balances. You can now delete this duplicate item.',
                );
              }
            } catch (err) {
              onToast((err as Error).message);
            } finally {
              setBusy(false);
            }
          }}
          title={
            targetClosed
              ? lang === 'vi'
                ? 'Kỳ chứa bút toán đã đóng sổ nên không thể hoàn tác trực tiếp'
                : 'Target cycle is closed'
              : lang === 'vi'
                ? 'Tạo bút toán đối trừ để hủy tác động của thao tác Ghi vào sổ vừa bấm nhầm'
                : 'Reverse synced ledger entries for this settlement'
          }
          className="min-h-[38px] px-2.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-semibold whitespace-nowrap inline-flex items-center gap-1 disabled:opacity-45"
        >
          <RotateCcw className="w-3 h-3 shrink-0" />
          <span>{lang === 'vi' ? 'Hoàn tác ghi sổ' : 'Undo Sync'}</span>
        </button>
      );
    }

    if (isJournaled && !wasUndoSynced) return null;
    if (isPastCycleItem && !wasUndoSynced) return null;
    return (
      <>
        {!isJournaled && !wasUndoSynced && !isPastCycleItem && cycle && cycle.status !== 'CLOSED' && (
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              if (!cycle) return;
              setBusy(true);
              try {
                const posted = await syncPaidSettlementToLedger({
                  workspace,
                  cycle,
                  item: st,
                  members,
                  transactions,
                  defaultFundId,
                  defaultAccountId,
                  actor: actorMember,
                });
                onToast(
                  posted
                    ? lang === 'vi'
                      ? 'Đã ghi lệnh quyết toán vào sổ cái và cập nhật số dư.'
                      : 'Recorded settlement in ledger.'
                    : lang === 'vi'
                      ? 'Lệnh này đã có trong sổ cái.'
                      : 'Already in ledger.',
                );
              } catch (err) {
                onToast((err as Error).message);
              } finally {
                setBusy(false);
              }
            }}
            title={
              lang === 'vi'
                ? 'Lệnh này được bấm Đã trả trước đây nhưng chưa trừ vào sổ cái'
                : 'Sync this paid settlement into the ledger'
            }
            className="min-h-[38px] px-2.5 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-semibold whitespace-nowrap"
          >
            {lang === 'vi' ? 'Ghi vào sổ' : 'Sync Ledger'}
          </button>
        )}
        {confirmDeleteSettlementId === st.id ? (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await deleteSettlementItem(workspace.id, st.id);
                  setConfirmDeleteSettlementId(null);
                  onToast(
                    wasUndoSynced
                      ? lang === 'vi'
                        ? 'Đã xóa lệnh quyết toán sau khi hoàn tác ghi sổ.'
                        : 'Deleted settlement after reversing sync.'
                      : lang === 'vi'
                        ? 'Đã xóa lệnh quyết toán trùng.'
                        : 'Deleted duplicate settlement.',
                  );
                } catch (err) {
                  onToast((err as Error).message);
                } finally {
                  setBusy(false);
                }
              }}
              className="min-h-[38px] px-2.5 rounded-lg bg-rose-600 text-white hover:bg-rose-700 text-xs font-semibold"
            >
              {lang === 'vi' ? 'Xóa' : 'Delete'}
            </button>
            <button
              type="button"
              onClick={() => setConfirmDeleteSettlementId(null)}
              className="min-h-[38px] px-2.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-600 hover:bg-slate-50"
            >
              {t.common.cancel}
            </button>
          </div>
        ) : (
          <button
            type="button"
            disabled={busy}
            onClick={() => setConfirmDeleteSettlementId(st.id)}
            title={
              wasUndoSynced
                ? lang === 'vi'
                  ? 'Xóa lệnh quyết toán này (đã hoàn tác ghi sổ)'
                  : 'Delete settlement (sync already reversed)'
                : lang === 'vi'
                  ? 'Xóa lệnh trùng (chưa ghi sổ)'
                  : 'Delete duplicate'
            }
            aria-label={lang === 'vi' ? 'Xóa lệnh quyết toán' : 'Delete settlement'}
            className="min-w-[38px] min-h-[38px] rounded-lg border border-slate-200 text-slate-400 hover:text-rose-600 hover:border-rose-200 inline-flex items-center justify-center"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        )}
      </>
    );
  };

  const handleTransition = async (target: 'OPEN' | 'SETTLING' | 'CLOSED') => {
    if (busy || !cycle || !actorMember || !isAdminRole || workspace.archived) return;
    if ((target === 'SETTLING' || target === 'CLOSED') && !guards.canTransitionToSettling) {
      onToast(
        lang === 'vi'
          ? 'Cần xử lý xong các mục đang chờ trước khi quyết toán hoặc khóa sổ.'
          : 'Please resolve all pending items before settling or closing.',
      );
      return;
    }
    setBusy(true);
    try {
      await transitionCycleState({
        workspace,
        cycle,
        targetStatus: target,
        billingMode: effectiveBillingMode,
        algorithm: effectiveAlgorithm,
        collectDebtsOnly,
        members,
        transactions,
        actor: actorMember,
      });
      setConfirmCloseCycle(false);
      onToast(
        lang === 'vi'
          ? `Đã chuyển kỳ ${cycle.name} sang trạng thái ${t.cycleStatuses[target]}.`
          : `Cycle moved to ${t.cycleStatuses[target]}.`,
      );
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleRollover = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !cycle || !actorMember || !isAdminRole || workspace.archived) return;
    if (!guards.canTransitionToSettling) {
      onToast(
        lang === 'vi'
          ? 'Hãy xử lý hết các mục đang chờ trước khi chuyển sang kỳ mới.'
          : 'Please resolve pending items before rolling over.',
      );
      return;
    }
    if (rolloverSummary.blockers.length > 0) {
      onToast(describeRolloverBlocker(rolloverSummary.blockers[0], lang, workspace.base_currency));
      return;
    }
    if (!confirmRollover) {
      setConfirmRollover(true);
      return;
    }
    setBusy(true);
    try {
      const next = await executeInterCycleRollover({
        workspace,
        sourceCycle: cycle,
        nextCycleName: nextCycleName.trim() || initialNextCycle.name,
        nextCycleCode: autoNextCycleCode,
        rolloverMode,
        exitingMemberIds: exitingIds,
        members,
        transactions,
        settlementItems,
        defaultFundId: funds[0]?.id || '',
        defaultAccountId: accounts[0]?.id || '',
        actor: actorMember,
      });
      setConfirmRollover(false);
      onSelectCycle(next.id);
      onToast(
        lang === 'vi'
          ? `Đã chốt ${cycle.name} và chuyển số dư sang ${next.name}.`
          : `Closed ${cycle.name} and carried balances to ${next.name}.`,
      );
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (!cycle) return null;

  const presetOptions: Array<{
    id: SettlementPreset;
    title: string;
    desc: string;
    badge?: string;
  }> = isOrg
    ? [
        {
          id: 'POOL_FULL',
          title: lang === 'vi' ? 'Thu & hoàn hết qua Quỹ' : 'Settle all via Pool',
          desc:
            lang === 'vi'
              ? 'Hoàn trả nhân sự đã chi hộ và thu hồi tạm ứng / phần thiếu.'
              : 'Reimburse out-of-pocket staff and recover advances.',
        },
        {
          id: 'POOL_DEBT_ONLY',
          title:
            lang === 'vi'
              ? 'Chỉ thu nợ — giữ chi hộ sang kỳ sau'
              : 'Collect debts — carry credits',
          desc:
            lang === 'vi'
              ? 'Chỉ tạo lệnh thu phần thiếu; tiền chi hộ dương giữ lại sang kỳ sau.'
              : 'Only collect deficits; staff credits carry forward to next cycle.',
        },
      ]
    : [
        {
          id: 'POOL_DEBT_ONLY',
          title: lang === 'vi' ? 'Chỉ thu người còn thiếu' : 'Collect debts only',
          badge: lang === 'vi' ? 'Khuyên dùng' : 'Recommended',
          desc:
            lang === 'vi'
              ? 'Ai thiếu nộp vào quỹ; tiền dư của người khác giữ lại sang kỳ sau.'
              : 'Debtors pay into pool; positive balances carry to next cycle.',
        },
        {
          id: 'POOL_FULL',
          title: lang === 'vi' ? 'Thu & hoàn hết qua Quỹ' : 'Settle all via Pool',
          desc:
            lang === 'vi'
              ? 'Thu đủ người thiếu và hoàn trả ngay cho người đang dư.'
              : 'Collect from debtors and refund all creditors now.',
        },
        {
          id: 'P2P_DIRECT',
          title: lang === 'vi' ? 'Chuyển trực tiếp' : 'Direct transfers',
          desc:
            lang === 'vi'
              ? 'Người thiếu chuyển thẳng cho người dư, ít giao dịch nhất.'
              : 'Debtors pay creditors directly with minimal transfers.',
        },
      ];

  return (
    <div className="space-y-6">
      {/* Cycle State & Readiness (compact) */}
      <section className="bg-white border border-slate-200/95 shadow-xs rounded-2xl p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[11px] font-medium text-slate-500">
              {lang === 'vi' ? 'Kỳ quỹ' : 'Cycle'} · <span className="font-mono font-semibold">{cycle.code}</span>
            </div>
            <h3 className="text-sm sm:text-base font-bold text-slate-900 truncate">
              {cycle.name} —{' '}
              <span
                className={
                  cycle.status === 'OPEN'
                    ? 'text-emerald-700'
                    : cycle.status === 'SETTLING'
                      ? 'text-amber-800'
                      : 'text-slate-700'
                }
              >
                {t.cycleStatuses[cycle.status]}
              </span>
            </h3>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onOpenShareSheet && (
              <button
                type="button"
                onClick={() => onOpenShareSheet({ scenario: 'summary' })}
                className="min-h-[40px] px-3 rounded-xl border border-sky-200 bg-sky-50 text-xs font-semibold text-brand hover:bg-sky-100 inline-flex items-center gap-1.5"
              >
                <Share2 className="w-3.5 h-3.5" />
                <span>{lang === 'vi' ? 'Chia sẻ' : 'Share'}</span>
              </button>
            )}
            {isAdminRole && !workspace.archived && cycle.status === 'SETTLING' && (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setConfirmCloseCycle(false);
                  void handleTransition('OPEN');
                }}
                className="min-h-[40px] px-3 rounded-xl border border-slate-300 text-xs font-semibold text-slate-800 hover:bg-slate-50 inline-flex items-center gap-1.5"
              >
                <RefreshCcw className="w-3.5 h-3.5" />
                <span>{lang === 'vi' ? 'Mở lại kỳ' : 'Reopen'}</span>
              </button>
            )}
          </div>
        </div>

        {/* Progressive Stepper (2 steps when no payments needed/skipped, 3 steps when collecting) */}
        {(() => {
          const stepItems: Array<{
            num: 1 | 2 | 3;
            title: string;
            sub: string;
            state: StepState;
            onClick?: () => void;
          }> = [
            {
              num: 1,
              title: lang === 'vi' ? 'Phương án' : 'Plan',
              sub:
                step1State === 'active'
                  ? lang === 'vi'
                    ? 'Đang chọn'
                    : 'Choosing'
                  : lang === 'vi'
                    ? 'Đã chốt'
                    : 'Done',
              state: step1State,
              onClick:
                cycle.status === 'OPEN' && openSkipToStep3
                  ? () => setOpenSkipToStep3(false)
                  : undefined,
            },
            ...(needsCollectionStep
              ? [
                  {
                    num: 2 as const,
                    title: lang === 'vi' ? 'Thu & xác nhận' : 'Collect',
                    sub:
                      cycle.status === 'SETTLING' && totalCycleItems > 0
                        ? lang === 'vi'
                          ? `${paidItemsCount}/${totalCycleItems} xong`
                          : `${paidItemsCount}/${totalCycleItems} paid`
                        : step2State === 'done'
                          ? totalCycleItems > 0
                            ? lang === 'vi'
                              ? `Hoàn tất ${paidItemsCount}/${totalCycleItems}`
                              : `Done ${paidItemsCount}/${totalCycleItems}`
                            : lang === 'vi'
                              ? 'Không cần thu'
                              : 'None needed'
                          : lang === 'vi'
                            ? 'Chờ bắt đầu'
                            : 'Pending',
                    state: step2State,
                  },
                ]
              : []),
            {
              num: finishStepNum,
              title: lang === 'vi' ? 'Chốt kỳ' : 'Finish',
              sub:
                cycle.status === 'CLOSED'
                  ? lang === 'vi'
                    ? 'Đã khóa sổ'
                    : 'Closed'
                  : allSettlingPaid
                    ? lang === 'vi'
                      ? 'Sẵn sàng'
                      : 'Ready'
                    : step3State === 'active'
                      ? lang === 'vi'
                        ? 'Đang thực hiện'
                        : 'In progress'
                      : lang === 'vi'
                        ? 'Bước cuối'
                        : 'Final step',
              state: step3State,
            },
          ];

          const mobileFocusStepNum: 1 | 2 | 3 =
            step3State === 'active'
              ? finishStepNum
              : needsCollectionStep && step2State === 'active'
                ? 2
                : step1State === 'active'
                  ? 1
                  : cycle.status === 'CLOSED' || (needsCollectionStep && step2State === 'done')
                    ? finishStepNum
                    : 1;

          return (
            <ol
              aria-label={lang === 'vi' ? 'Tiến trình quyết toán' : 'Settlement progress'}
              className={`flex items-stretch gap-2 sm:grid ${
                needsCollectionStep ? 'sm:grid-cols-3' : 'sm:grid-cols-2'
              } pt-1`}
            >
              {stepItems.map((step) => {
                const isMobileFocus = step.num === mobileFocusStepNum;
                const circleCls =
                  step.state === 'done'
                    ? 'bg-emerald-600 text-white'
                    : step.state === 'active'
                      ? 'bg-brand text-white ring-4 ring-brand/15'
                      : step.state === 'skipped'
                        ? 'bg-slate-100 text-slate-400 border border-dashed border-slate-300'
                        : 'bg-slate-100 text-slate-500 border border-slate-200';
                const cardCls =
                  step.state === 'active'
                    ? 'border-brand/35 bg-sky-50/50'
                    : step.state === 'done'
                      ? 'border-emerald-200/80 bg-emerald-50/40'
                      : 'border-slate-200/80 bg-slate-50/60';
                const stepFullLabel = `${step.num}. ${step.title} — ${step.sub}`;
                const content = (
                  <>
                    <span
                      className={`w-6 h-6 rounded-full text-[11px] font-bold inline-flex items-center justify-center shrink-0 ${circleCls}`}
                    >
                      {step.state === 'done' ? (
                        <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                      ) : (
                        step.num
                      )}
                    </span>
                    <span className={isMobileFocus ? 'min-w-0 flex-1' : 'min-w-0 hidden sm:block'}>
                      <span
                        className={`block text-[11px] sm:text-xs font-bold text-slate-900 ${
                          isMobileFocus ? 'leading-snug sm:truncate' : 'truncate'
                        }`}
                      >
                        {step.num}. {step.title}
                      </span>
                      <span
                        className={`block text-[10px] sm:text-[11px] ${
                          isMobileFocus ? 'leading-snug sm:truncate' : 'truncate'
                        } ${
                          step.state === 'active'
                            ? 'text-brand font-semibold'
                            : step.state === 'done'
                              ? 'text-emerald-700 font-medium'
                              : 'text-slate-500'
                        }`}
                      >
                        {step.sub}
                      </span>
                    </span>
                  </>
                );
                return (
                  <li
                    key={step.num}
                    className={isMobileFocus ? 'flex-1 min-w-0' : 'shrink-0 sm:min-w-0'}
                  >
                    {step.onClick ? (
                      <button
                        type="button"
                        onClick={step.onClick}
                        title={stepFullLabel}
                        aria-label={stepFullLabel}
                        className={`w-full h-full ${
                          isMobileFocus ? 'px-3 justify-start' : 'min-w-[44px] px-2.5 justify-center sm:justify-start'
                        } py-2 rounded-xl border flex items-center gap-2 text-left hover:border-brand/60 transition-colors ${cardCls}`}
                      >
                        {content}
                      </button>
                    ) : (
                      <div
                        aria-current={step.state === 'active' ? 'step' : undefined}
                        title={stepFullLabel}
                        className={`w-full h-full ${
                          isMobileFocus ? 'px-3 justify-start' : 'min-w-[44px] px-2.5 justify-center sm:justify-start'
                        } py-2 rounded-xl border flex items-center gap-2 ${cardCls}`}
                      >
                        {content}
                      </div>
                    )}
                  </li>
                );
              })}
            </ol>
          );
        })()}

        {uncarriedPrevCycle && isAdminRole && !workspace.archived && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs bg-sky-50 border border-sky-200 rounded-xl px-3 py-2.5 text-sky-950">
            <span>
              {lang === 'vi'
                ? `${uncarriedPrevCycle.prevCycle.name} còn số dư ${formatCurrency(uncarriedPrevCycle.amount, workspace.base_currency)} chưa chuyển sang Đầu kỳ của kỳ này.`
                : `${uncarriedPrevCycle.prevCycle.name} has ${formatCurrency(uncarriedPrevCycle.amount, workspace.base_currency)} not yet carried into this cycle's opening balance.`}
            </span>
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                if (!actorMember) return;
                setBusy(true);
                try {
                  await syncCycleOpeningBalance({
                    workspace,
                    cycle,
                    sourceCycle: uncarriedPrevCycle.prevCycle,
                    members,
                    transactions,
                    defaultFundId,
                    defaultAccountId,
                    actor: actorMember,
                  });
                  onToast(
                    lang === 'vi'
                      ? `Đã đồng bộ Đầu kỳ (${formatCurrency(uncarriedPrevCycle.amount, workspace.base_currency)}) và công nợ thành viên từ kỳ trước.`
                      : 'Synced opening pool & member balances from previous cycle.',
                  );
                } catch (err) {
                  onToast((err as Error).message);
                } finally {
                  setBusy(false);
                }
              }}
              className="min-h-[38px] px-3 rounded-lg bg-brand text-white hover:bg-brand-hover font-semibold shrink-0 disabled:opacity-50"
            >
              {lang === 'vi' ? 'Đồng bộ Đầu kỳ' : 'Sync Opening Balance'}
            </button>
          </div>
        )}

        {guards.canTransitionToSettling ? (
          <div className="flex items-center gap-2 text-xs text-emerald-700 font-medium bg-emerald-50/70 border border-emerald-100 rounded-xl px-3 py-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{lang === 'vi' ? 'Sẵn sàng quyết toán.' : 'Ready to settle.'}</span>
          </div>
        ) : (
          <div className="space-y-1.5">
            {guards.blockers.map((b) => (
              <div
                key={b.code}
                className="flex items-center justify-between gap-2 text-xs bg-amber-50 border border-amber-200 rounded-xl px-3 py-2 text-amber-900"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
                  <span>{lang === 'vi' ? b.messageVi : b.messageEn}</span>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate(b.code === 'UNMATCHED_INCOMING' ? 'collections' : 'governance')}
                  className="font-semibold underline shrink-0"
                >
                  {lang === 'vi' ? 'Xử lý' : 'Resolve'}
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* STEP 1 / STEP 2: Active stage or skipped summary bar */}
      {cycle.status === 'OPEN' && openSkipToStep3 ? (
        <section className="rounded-2xl border border-slate-200/90 bg-slate-50/90 px-4 py-3 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2 text-xs text-slate-700 min-w-0">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>
              {previewPlan.length > 0
                ? lang === 'vi'
                  ? 'Bước 1: Đã bỏ qua tạo lệnh thu — toàn bộ số dư hiện có sẽ xử lý ở Bước 2 bên dưới.'
                  : 'Step 1: Skipped payment collection — balances will carry forward in Step 2 below.'
                : lang === 'vi'
                  ? 'Bước 1: Không có khoản cần thu — chốt kỳ & mở kỳ mới ở Bước 2 bên dưới.'
                  : 'Step 1: No payments needed — finish and start the next cycle in Step 2 below.'}
            </span>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => setOpenSkipToStep3(false)}
            className="min-h-[34px] px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5 shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>{lang === 'vi' ? 'Quay lại Bước 1' : 'Back to Step 1'}</span>
          </button>
        </section>
      ) : (
      <section className="bg-white border border-slate-200/95 shadow-xs rounded-2xl p-4 sm:p-5 space-y-3.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0 flex-wrap">
            {cycle.status === 'OPEN' ? (
              <span className="px-2 py-0.5 rounded-lg bg-sky-50 border border-sky-200 text-brand text-[11px] font-bold uppercase tracking-wide shrink-0">
                {lang === 'vi' ? 'Bước 1' : 'Step 1'}
              </span>
            ) : (
              <span
                className={`px-2 py-0.5 rounded-lg border text-[11px] font-bold uppercase tracking-wide shrink-0 ${
                  allSettlingPaid || cycle.status === 'CLOSED'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                    : 'bg-sky-50 border-sky-200 text-brand'
                }`}
              >
                {lang === 'vi' ? 'Bước 2' : 'Step 2'}
              </span>
            )}
            <h3 className="text-sm sm:text-base font-bold text-slate-900">
              {cycle.status === 'OPEN'
                ? lang === 'vi'
                  ? 'Chọn phương án thanh toán cuối kỳ'
                  : 'Choose Settlement Plan'
                : cycle.status === 'SETTLING'
                  ? lang === 'vi'
                    ? 'Thu tiền & Xác nhận'
                    : 'Collect & Confirm'
                  : lang === 'vi'
                    ? 'Kết quả thanh toán cuối kỳ'
                    : 'Final Settlement Summary'}
            </h3>
          </div>
          <div className="flex items-center gap-2 flex-wrap self-start sm:self-auto shrink-0">
            {cycle.status === 'SETTLING' && totalCycleItems > 0 && (
              <span
                className={`text-xs font-mono font-semibold px-2.5 py-1 rounded-lg border ${
                  allSettlingPaid
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                    : 'bg-amber-50 border-amber-200 text-amber-800'
                }`}
              >
                {lang === 'vi'
                  ? `${paidItemsCount}/${totalCycleItems} đã trả`
                  : `${paidItemsCount}/${totalCycleItems} paid`}
              </span>
            )}
            {cycle.status !== 'OPEN' && (() => {
              const lockedIsP2P =
                cycleSettlements.length > 0
                  ? cycleSettlements.some((s) => s.algorithm === 'P2P_MIN_TRANSFERS')
                  : cycle.settlement_mode === 'P2P_ONLY';
              return (
                <span className="text-xs font-semibold text-slate-600 bg-slate-100 border border-slate-200 px-3 py-1 rounded-xl">
                  {isOrg
                    ? lang === 'vi'
                      ? 'Qua Quỹ chung'
                      : 'Via Organization Pool'
                    : lockedIsP2P
                      ? lang === 'vi'
                        ? 'Chuyển trực tiếp (đã chốt)'
                        : 'Direct Transfers (locked)'
                      : lang === 'vi'
                        ? 'Qua Quỹ chung (đã chốt)'
                        : 'Via Shared Pool (locked)'}
                </span>
              );
            })()}
          </div>
        </div>

        {cycle.status === 'SETTLING' && totalCycleItems > 0 && (
          <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
            <div
              className="h-full rounded-full bg-emerald-600 transition-all duration-300"
              style={{ width: `${Math.round((paidItemsCount / totalCycleItems) * 100)}%` }}
            />
          </div>
        )}

        {cycle.status === 'OPEN' && (
          <div className="space-y-2.5">
            <div className={`grid grid-cols-1 gap-2 ${isOrg ? 'sm:grid-cols-2' : 'sm:grid-cols-3'}`}>
              {presetOptions.map((opt) => {
                const selected = settlementPreset === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => handleSelectPreset(opt.id)}
                    className={`p-3 rounded-xl border text-left transition-all flex flex-col justify-between gap-1 ${
                      selected
                        ? 'border-brand bg-sky-50/75 ring-2 ring-brand/15 shadow-2xs'
                        : 'border-slate-200 bg-white hover:bg-slate-50/80'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5 flex-wrap">
                      <span className={`text-xs font-bold ${selected ? 'text-brand' : 'text-slate-900'}`}>
                        {opt.title}
                      </span>
                      {opt.badge && (
                        <span className="px-1.5 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-700 text-[10px] font-semibold shrink-0">
                          {opt.badge}
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-600 leading-relaxed">{opt.desc}</p>
                  </button>
                );
              })}
            </div>

            {!isOrg && hasSponsoredMembers && (
              <div className="flex items-center justify-between gap-2 flex-wrap pt-1">
                <span className="text-xs font-medium text-slate-600">
                  {lang === 'vi' ? 'Khách được thành viên bảo lãnh:' : 'Sponsored guests:'}
                </span>
                <AppSelect
                  value={billingMode}
                  onChange={(val) => setBillingMode(val as BillingMode)}
                  className="max-w-full font-semibold h-9"
                  options={[
                    { value: 'SEPARATE', label: lang === 'vi' ? 'Tính riêng từng khách' : 'Separate Billing' },
                    { value: 'ROLLUP', label: lang === 'vi' ? 'Gộp vào người bảo lãnh' : 'Roll-up to Sponsor' },
                  ]}
                />
              </div>
            )}
          </div>
        )}

        {/* Live Preview when OPEN or Persisted Items when SETTLING/CLOSED */}
        {cycle.status !== 'OPEN' ? (
          cycleSettlements.length > 0 ? (
            <div data-table="true" className="divide-y divide-slate-100 border border-slate-200/80 rounded-xl overflow-hidden">
              {cycleSettlements.map((st) => {
                const isQrOpen = qrSettlement?.id === st.id;
                const isPaid = st.status === 'PAID';
                return (
                  <div key={st.id}>
                    <SettlementRow
                      from={memberName(st.from_member_id)}
                      to={memberName(st.to_member_id)}
                      direction={
                        st.to_member_id === SYSTEM_POOL_ID
                          ? 'TO_POOL'
                          : st.from_member_id === SYSTEM_POOL_ID
                            ? 'FROM_POOL'
                            : 'P2P'
                      }
                      amount={st.amount}
                      currency={workspace.base_currency}
                      paid={isPaid}
                      rolledOver={st.status === 'ROLLED_OVER'}
                      lang={lang}
                      meta={st.reference_code}
                      actions={
                        st.status === 'PENDING' ? (
                          <>
                            <button
                              type="button"
                              onClick={() => setQrSettlement(isQrOpen ? null : st)}
                              title={lang === 'vi' ? 'Mã QR thanh toán' : 'Payment QR'}
                              aria-label={lang === 'vi' ? 'Mã QR thanh toán' : 'Payment QR'}
                              className={`min-w-[38px] min-h-[38px] rounded-lg border inline-flex items-center justify-center transition-colors ${
                                isQrOpen
                                  ? 'border-brand bg-sky-50 text-brand'
                                  : 'border-slate-200 bg-white text-emerald-700 hover:bg-slate-50'
                              }`}
                            >
                              <QrCode className="w-4 h-4" />
                            </button>
                            {onOpenShareSheet && st.from_member_id !== SYSTEM_POOL_ID && (
                              <button
                                type="button"
                                onClick={() => onOpenShareSheet({ scenario: 'member', memberId: st.from_member_id })}
                                title={lang === 'vi' ? 'Nhắc thanh toán qua Zalo / VietQR' : 'Remind payer'}
                                className="min-h-[38px] px-2.5 rounded-lg border border-sky-200 bg-sky-50 hover:bg-sky-100 text-brand text-xs font-semibold inline-flex items-center gap-1"
                              >
                                <Share2 className="w-3.5 h-3.5" />
                                <span>{lang === 'vi' ? 'Nhắc' : 'Remind'}</span>
                              </button>
                            )}
                            {isAdminRole && !workspace.archived && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={async () => {
                                  if (!actorMember) return;
                                  setBusy(true);
                                  try {
                                    await confirmSettlementItemPaid(workspace.id, st, actorMember, {
                                      workspace,
                                      cycle,
                                      members,
                                      transactions,
                                      defaultFundId,
                                      defaultAccountId,
                                    });
                                    if (isQrOpen) setQrSettlement(null);
                                    onToast(
                                      lang === 'vi'
                                        ? 'Đã xác nhận thanh toán và cập nhật số dư quỹ.'
                                        : 'Marked settlement PAID and posted ledger entry.',
                                    );
                                  } catch (err) {
                                    onToast((err as Error).message);
                                  } finally {
                                    setBusy(false);
                                  }
                                }}
                                className="min-h-[38px] px-3 rounded-lg bg-emerald-700 text-white text-xs font-semibold hover:bg-emerald-800 disabled:opacity-50"
                              >
                                {lang === 'vi' ? 'Đã trả' : 'Paid'}
                              </button>
                            )}
                          </>
                        ) : (
                          renderPaidItemMaintenance(st)
                        )
                      }
                    />
                    {isQrOpen && (() => {
                      const qrTarget = resolveQrTarget(st);
                      const isPoolTarget = st.to_member_id === SYSTEM_POOL_ID;
                      const canOpenMemberProfile = st.to_member_id === actorMember?.id || isAdminRole;
                      return (
                        <div className="px-3 pb-3 bg-slate-50/60">
                          {qrTarget ? (
                            <VietQrCard
                              bankBin={qrTarget.bankBin}
                              bankName={qrTarget.bankName}
                              accountNumber={qrTarget.accountNumber}
                              accountHolder={qrTarget.accountHolder}
                              amount={st.amount}
                              purpose={st.reference_code}
                              cycleStatus={cycle.status}
                              lang={lang}
                              compact
                              onClose={() => setQrSettlement(null)}
                            />
                          ) : (
                            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2">
                              <span>
                                {isPoolTarget
                                  ? lang === 'vi'
                                    ? 'Chưa cấu hình tài khoản ngân hàng nhận quỹ để tạo mã VietQR.'
                                    : 'No fund bank account configured for VietQR generation.'
                                  : lang === 'vi'
                                    ? `${memberName(st.to_member_id)} chưa có thông tin tài khoản ngân hàng để tạo mã VietQR nhận tiền.`
                                    : `${memberName(st.to_member_id)} does not have bank account details yet to generate a refund VietQR.`}
                              </span>
                              {isPoolTarget ? (
                                <button
                                  type="button"
                                  onClick={() => onNavigate('funds')}
                                  className="font-semibold underline text-amber-950 shrink-0"
                                >
                                  {lang === 'vi' ? 'Thêm tài khoản' : 'Add account'}
                                </button>
                              ) : (
                                canOpenMemberProfile && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onNavigate(st.to_member_id === actorMember?.id ? 'settings' : 'members')
                                    }
                                    className="font-semibold underline text-amber-950 shrink-0"
                                  >
                                    {lang === 'vi' ? 'Cập nhật tài khoản' : 'Add bank info'}
                                  </button>
                                )
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })()}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="p-4 text-center text-xs font-medium text-slate-600 border border-slate-200 rounded-xl bg-slate-50/70">
              {lang === 'vi'
                ? 'Không có lệnh thanh toán nào trong kỳ này.'
                : 'No settlement transfers in this cycle.'}
            </div>
          )
        ) : (
          <div data-table="true" className="space-y-3">
            {previewPlan.length > 0 ? (
              <div className="divide-y divide-slate-100 border border-slate-200/80 rounded-xl overflow-hidden">
                {previewPlan.map((tr, i) => (
                  <SettlementRow
                    key={i}
                    from={memberName(tr.from_member_id)}
                    to={memberName(tr.to_member_id)}
                    direction={
                      tr.to_member_id === SYSTEM_POOL_ID
                        ? 'TO_POOL'
                        : tr.from_member_id === SYSTEM_POOL_ID
                          ? 'FROM_POOL'
                          : 'P2P'
                    }
                    amount={tr.amount}
                    currency={workspace.base_currency}
                    lang={lang}
                    preview
                    meta={tr.note || (lang === 'vi' ? `Lệnh dự kiến #${i + 1}` : `Proposed #${i + 1}`)}
                  />
                ))}
              </div>
            ) : (
              <div className="p-4 text-center text-xs font-medium text-slate-600 border border-slate-200 rounded-xl bg-slate-50/70">
                {collectDebtsOnly && carriedCreditsPreview.length > 0
                  ? lang === 'vi'
                    ? 'Không có ai còn thiếu tiền — bạn có thể đi thẳng xuống Bước 2 để chốt & chuyển tiền dư sang kỳ mới.'
                    : 'No members owe money — continue to Step 2 below to close and carry positive balances to the next cycle.'
                  : lang === 'vi'
                    ? 'Mọi thành viên đều đã cân bằng 0 ₫.'
                    : 'All member balances are already settled at 0.'}
              </div>
            )}

            {/* Carried Credits Reassurance Callout when Debt-Only mode is active */}
            {collectDebtsOnly && carriedCreditsPreview.length > 0 && (
              <div className="rounded-xl border border-sky-200/90 bg-sky-50/75 p-3 space-y-2">
                <div className="text-xs font-semibold text-sky-950">
                  {lang === 'vi'
                    ? `${carriedCreditsPreview.length} thành viên có số dư dương (+${formatCurrency(carriedCreditsTotal, workspace.base_currency)}) sẽ không tạo lệnh hoàn tiền — tự động giữ lại chuyển sang kỳ sau:`
                    : `${carriedCreditsPreview.length} member(s) with positive balances (+${formatCurrency(carriedCreditsTotal, workspace.base_currency)}) will carry forward to the next cycle:`}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {carriedCreditsPreview.map((item) => (
                    <span
                      key={item.member_id}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-sky-200 bg-white text-xs font-medium text-slate-800"
                    >
                      <span>{memberName(item.member_id)}</span>
                      <span className="font-mono font-semibold text-emerald-700">
                        +{formatCurrency(item.amount, workspace.base_currency)}
                      </span>
                    </span>
                  ))}
                </div>
              </div>
            )}

            {/* Step 1 Primary CTA */}
            {isAdminRole && !workspace.archived && (
              <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1">
                {previewPlan.length > 0 ? (
                  <>
                    <button
                      type="button"
                      disabled={busy || !guards.canTransitionToSettling}
                      onClick={() => handleTransition('SETTLING')}
                      className="min-h-[42px] px-4 rounded-xl bg-brand text-white text-xs font-semibold hover:bg-brand-hover disabled:opacity-40 inline-flex items-center gap-1.5"
                    >
                      <span>
                        {lang === 'vi'
                          ? `Bắt đầu thu tiền (${previewPlan.length} lệnh)`
                          : `Start Collection (${previewPlan.length})`}
                      </span>
                      <ArrowRight className="w-3.5 h-3.5 shrink-0" />
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setOpenSkipToStep3(true)}
                      className="min-h-[38px] px-2 text-xs font-semibold text-slate-600 hover:text-brand underline-offset-2 hover:underline inline-flex items-center gap-1 disabled:opacity-40"
                    >
                      <span>
                        {lang === 'vi'
                          ? 'Bỏ qua thu tiền, chốt kỳ luôn →'
                          : 'Skip payments & finish cycle →'}
                      </span>
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setOpenSkipToStep3(true)}
                    className="min-h-[42px] px-4 rounded-xl bg-brand text-white text-xs font-semibold hover:bg-brand-hover disabled:opacity-40 inline-flex items-center gap-1.5"
                  >
                    <span>
                      {lang === 'vi'
                        ? 'Tiếp tục sang Bước 2: Chốt & Mở kỳ mới'
                        : 'Continue to Step 2: Finish Cycle'}
                    </span>
                    <ArrowRight className="w-3.5 h-3.5 shrink-0" />
                  </button>
                )}
              </div>
            )}

            {finalizedCycleSettlements.length > 0 && (
              <div className="pt-2 border-t border-slate-100 space-y-2">
                <div className="text-xs font-semibold text-slate-700">
                  {lang === 'vi'
                    ? `Lệnh đã xác nhận trước đó trong kỳ này (${finalizedCycleSettlements.length})`
                    : `Previously confirmed in this cycle (${finalizedCycleSettlements.length})`}
                </div>
                <div className="divide-y divide-slate-100 border border-slate-200/80 rounded-xl overflow-hidden bg-slate-50/40">
                  {finalizedCycleSettlements.map((st) => (
                    <SettlementRow
                      key={st.id}
                      from={memberName(st.from_member_id)}
                      to={memberName(st.to_member_id)}
                      direction={
                        st.to_member_id === SYSTEM_POOL_ID
                          ? 'TO_POOL'
                          : st.from_member_id === SYSTEM_POOL_ID
                            ? 'FROM_POOL'
                            : 'P2P'
                      }
                      amount={st.amount}
                      currency={workspace.base_currency}
                      paid={st.status === 'PAID'}
                      rolledOver={st.status === 'ROLLED_OVER'}
                      lang={lang}
                      meta={st.reference_code}
                      actions={renderPaidItemMaintenance(st)}
                    />
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* During SETTLING: show positive balances kept for next cycle + optional 1-click "Hoàn tiền ngay" */}
        {cycle.status === 'SETTLING' && settlingCarriedCredits.length > 0 && (
          <div className="rounded-xl border border-sky-200/90 bg-sky-50/70 p-3.5 space-y-2.5">
            <div className="space-y-0.5">
              <div className="text-xs font-bold text-sky-950">
                {lang === 'vi'
                  ? 'Tiền dư / công hoàn giữ lại cho kỳ sau'
                  : 'Positive balances held for next cycle'}
              </div>
              <p className="text-[11px] text-sky-900/80">
                {lang === 'vi'
                  ? 'Những thành viên dưới đây sẽ tự động mang số dư dương sang kỳ mới ở Bước 3 (hoặc bấm "Hoàn tiền ngay" nếu muốn trả luôn trong kỳ này).'
                  : 'These members automatically carry positive balances to the next cycle in Step 3 (or tap "Refund now" to pay out immediately).'}
              </p>
            </div>
            <div className="divide-y divide-sky-200/60 bg-white rounded-xl border border-sky-200/80 overflow-hidden">
              {settlingCarriedCredits.map((pos) => (
                <div
                  key={pos.member_id}
                  className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-semibold text-slate-900 truncate">{pos.display_name}</span>
                    <span className="font-mono font-bold text-emerald-700 shrink-0">
                      +{formatCurrency(pos.net_position, workspace.base_currency)}
                    </span>
                  </div>
                  {isAdminRole && !workspace.archived && actorMember && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={async () => {
                        setBusy(true);
                        try {
                          await createSingleRefundSettlementItem({
                            workspace,
                            cycle,
                            memberId: pos.member_id,
                            amount: pos.net_position,
                            billingMode: effectiveBillingMode,
                            existingItems: settlementItems,
                            actor: actorMember,
                          });
                          onToast(
                            lang === 'vi'
                              ? `Đã tạo lệnh hoàn tiền cho ${pos.display_name}.`
                              : `Created refund transfer for ${pos.display_name}.`,
                          );
                        } catch (err) {
                          onToast((err as Error).message);
                        } finally {
                          setBusy(false);
                        }
                      }}
                      className="min-h-[34px] px-2.5 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-[11px] font-semibold shrink-0 disabled:opacity-45"
                    >
                      {lang === 'vi' ? 'Hoàn tiền ngay' : 'Refund now'}
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </section>
      )}

      {/* STEP 3: Waiting Bar during SETTLING (when pending items remain and not expanded) */}
      {isAdminRole && !workspace.archived && cycle.status === 'SETTLING' && pendingItemsCount > 0 && !earlyCloseExpanded && (
        <section className="rounded-2xl border border-slate-200/90 bg-slate-50/90 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="px-2 py-0.5 rounded-lg bg-slate-200/80 text-slate-600 text-[11px] font-bold uppercase tracking-wide shrink-0">
                {lang === 'vi' ? 'Bước 3' : 'Step 3'}
              </span>
              <h3 className="text-sm font-bold text-slate-800">
                {lang === 'vi' ? 'Chốt & Mở kỳ mới' : 'Finish & Start Next Cycle'}
              </h3>
            </div>
            <p className="text-xs text-slate-600">
              {lang === 'vi'
                ? `Đang chờ xác nhận xong ${pendingItemsCount} lệnh còn lại ở Bước 2 để tự mở bước chốt kỳ.`
                : `Waiting for ${pendingItemsCount} remaining transfer(s) in Step 2 before closing this cycle.`}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setEarlyCloseExpanded(true)}
            className="min-h-[38px] px-3.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 shrink-0 self-start sm:self-auto"
          >
            {lang === 'vi' ? 'Chốt kỳ sớm' : 'Finish early'}
          </button>
        </section>
      )}

      {/* STEP 3: Expanded Finish This Cycle Section */}
      {showStep3Expanded && (
        <section className="bg-white border border-slate-200/95 shadow-xs rounded-2xl p-4 sm:p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="flex items-center gap-2 min-w-0 flex-wrap">
              <span className="px-2 py-0.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-700 text-[11px] font-bold uppercase tracking-wide shrink-0">
                {lang === 'vi' ? `Bước ${finishStepNum}` : `Step ${finishStepNum}`}
              </span>
              <h3 className="text-sm sm:text-base font-bold text-slate-900">
                {lang === 'vi' ? 'Kết thúc kỳ hiện tại' : 'Finish This Cycle'}
              </h3>
              {cycle.status === 'SETTLING' && pendingItemsCount > 0 && earlyCloseExpanded && (
                <button
                  type="button"
                  onClick={() => {
                    setEarlyCloseExpanded(false);
                    setConfirmRollover(false);
                    setConfirmCloseCycle(false);
                  }}
                  className="min-h-[28px] px-2 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] font-semibold text-slate-600"
                >
                  {lang === 'vi' ? 'Thu gọn' : 'Collapse'}
                </button>
              )}
            </div>

            <div
              role="tablist"
              aria-label={lang === 'vi' ? 'Cách kết thúc kỳ' : 'Cycle finish action'}
              className="inline-flex rounded-xl bg-slate-100 p-1 self-start sm:self-auto shrink-0"
            >
              <button
                type="button"
                role="tab"
                aria-selected={finishAction === 'ROLLOVER'}
                onClick={() => {
                  setFinishAction('ROLLOVER');
                  setConfirmCloseCycle(false);
                }}
                className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                  finishAction === 'ROLLOVER'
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
                aria-selected={finishAction === 'CLOSE_ONLY'}
                onClick={() => {
                  setFinishAction('CLOSE_ONLY');
                  setConfirmRollover(false);
                }}
                className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                  finishAction === 'CLOSE_ONLY'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Lock className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                <span>{lang === 'vi' ? 'Chỉ khóa sổ' : 'Close Only'}</span>
              </button>
            </div>
          </div>

          {cycle.status === 'SETTLING' && allSettlingPaid && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/75 px-3 py-2 flex items-center gap-2 text-xs font-medium text-emerald-900">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>
                {totalCycleItems > 0
                  ? lang === 'vi'
                    ? 'Đã hoàn tất Bước 2 — sẵn sàng chốt kỳ và mở kỳ mới.'
                    : 'Step 2 complete — ready to finish and roll over to the next cycle.'
                  : lang === 'vi'
                    ? 'Không còn khoản thu/hoàn chờ xử lý — sẵn sàng chốt kỳ và mở kỳ mới.'
                    : 'No pending transfers left — ready to finish this cycle.'}
              </span>
            </div>
          )}

          {finishAction === 'ROLLOVER' ? (
            <form onSubmit={handleRollover} className="space-y-4">
              {/* Live 3-line summary */}
              <div className="rounded-xl border border-slate-200/90 bg-slate-50/80 p-3.5 space-y-1.5 text-xs text-slate-700">
                <div className="flex items-center justify-between gap-2">
                  <span>{lang === 'vi' ? 'Tồn quỹ chuyển sang kỳ mới' : 'Pool carried to next cycle'}:</span>
                  <span className="font-mono font-bold text-slate-900 tabular-nums">
                    {formatCurrency(rolloverSummary.nextPoolOpening, workspace.base_currency)}
                  </span>
                </div>
                <div className="text-slate-700 leading-relaxed">
                  {rolloverSummary.carriedMembersCount > 0 ? (
                    <>
                      <span className="font-medium">
                        {lang === 'vi'
                          ? `Chuyển ${rolloverSummary.carriedMembersCount} số dư sang kỳ sau: `
                          : `Carrying ${rolloverSummary.carriedMembersCount} member balances: `}
                      </span>
                      <span className="text-slate-600">
                        {[
                          rolloverSummary.carriedCreditsCount > 0
                            ? lang === 'vi'
                              ? `${rolloverSummary.carriedCreditsCount} có tiền dư (${formatCurrency(rolloverSummary.carriedCreditsSum, workspace.base_currency)})`
                              : `${rolloverSummary.carriedCreditsCount} with credit (${formatCurrency(rolloverSummary.carriedCreditsSum, workspace.base_currency)})`
                            : '',
                          rolloverSummary.carriedDebtsCount > 0
                            ? lang === 'vi'
                              ? `${rolloverSummary.carriedDebtsCount} còn thiếu`
                              : `${rolloverSummary.carriedDebtsCount} owing`
                            : '',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </>
                  ) : (
                    <span className="text-slate-600">
                      {rolloverMode === 'POOL_ONLY_ROLLOVER'
                        ? lang === 'vi'
                          ? 'Chỉ chuyển tồn quỹ chung; không mang công nợ cá nhân sang kỳ mới.'
                          : 'Shared pool only; individual balances stay settled in this cycle.'
                        : lang === 'vi'
                          ? 'Không có công nợ hay tiền dư thành viên cần chuyển sang kỳ sau.'
                          : 'No member credits or debts to carry forward.'}
                    </span>
                  )}
                </div>
                {(rolloverSummary.pendingItemsCount > 0 || rolloverSummary.exitingOverdueCount > 0) && (
                  <div className="pt-1 border-t border-slate-200/80 text-[11px] text-amber-800 flex flex-wrap items-center gap-x-3 gap-y-1">
                    {rolloverSummary.pendingItemsCount > 0 && (
                      <span>
                        {lang === 'vi'
                          ? `${rolloverSummary.pendingItemsCount} lệnh quyết toán chưa trả sẽ được chuyển sang kỳ mới.`
                          : `${rolloverSummary.pendingItemsCount} pending settlement item(s) will roll over.`}
                      </span>
                    )}
                    {rolloverSummary.exitingOverdueCount > 0 && (
                      <span>
                        {isOrg
                          ? lang === 'vi'
                            ? `${rolloverSummary.exitingOverdueCount} nhân sự nghỉ việc còn nợ chuyển sang Quá hạn.`
                            : `${rolloverSummary.exitingOverdueCount} departing staff owing move to Overdue.`
                          : lang === 'vi'
                            ? `${rolloverSummary.exitingOverdueCount} thành viên rời nhóm còn nợ chuyển sang Quá hạn.`
                            : `${rolloverSummary.exitingOverdueCount} leaving member(s) owing move to Overdue.`}
                      </span>
                    )}
                  </div>
                )}
              </div>

              {/* Next cycle name & auto code */}
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-semibold text-slate-700">
                    {lang === 'vi' ? 'Tên kỳ mới' : 'Next Cycle Name'}
                  </label>
                  <span className="text-[11px] font-mono text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded-md">
                    {autoNextCycleCode}
                  </span>
                </div>
                <input
                  type="text"
                  required
                  value={nextCycleName}
                  onChange={(e) => setNextCycleName(e.target.value)}
                  className="w-full h-10 rounded-xl border border-slate-300 px-3 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand/25 focus:border-brand"
                />
              </div>

              {/* Collapsible Advanced Options */}
              {(() => {
                const baselineRollover = isOrg
                  ? workspace.default_rollover_mode === 'PARTIAL_ROLLOVER'
                    ? 'POOL_ONLY_ROLLOVER'
                    : workspace.default_rollover_mode
                  : collectDebtsOnly && workspace.default_rollover_mode === 'POOL_ONLY_ROLLOVER'
                    ? 'FULL_ROLLOVER'
                    : workspace.default_rollover_mode;
                const isCustomized = rolloverMode !== baselineRollover || exitingIds.length > 0;
                return (
                  <div className="rounded-xl border border-slate-200/90 bg-slate-50/50 overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setShowAdvancedRollover((v) => !v)}
                      aria-expanded={showAdvancedRollover}
                      className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-slate-100/70 transition-colors"
                    >
                      <div className="flex items-center gap-2 min-w-0 flex-wrap">
                        <span className="text-xs font-semibold text-slate-700">
                          {lang === 'vi' ? 'Tùy chọn nâng cao' : 'Advanced options'}
                        </span>
                        {isCustomized && (
                          <span className="px-1.5 py-0.5 rounded-md bg-sky-100 text-brand text-[11px] font-semibold shrink-0">
                            {exitingIds.length > 0
                              ? lang === 'vi'
                                ? `${exitingIds.length} rời nhóm`
                                : `${exitingIds.length} leaving`
                              : lang === 'vi'
                                ? 'Đã tùy chỉnh'
                                : 'Customized'}
                          </span>
                        )}
                      </div>
                      <ChevronDown
                        className={`w-4 h-4 text-slate-400 shrink-0 transition-transform duration-150 ${
                          showAdvancedRollover ? 'rotate-180' : ''
                        }`}
                      />
                    </button>

                    {showAdvancedRollover && (
                      <div className="px-3.5 pb-3.5 pt-2.5 border-t border-slate-200/80 space-y-3 bg-white">
                        <div className="space-y-1.5">
                          <label className="text-xs font-semibold text-slate-700">
                            {lang === 'vi' ? 'Cách chuyển số dư' : 'Rollover Method'}
                          </label>
                          <AppSelect
                            value={rolloverMode}
                            onChange={(val) => setRolloverMode(val as RolloverMode)}
                            className="w-full"
                            options={
                              isOrg
                                ? [
                                    {
                                      value: 'POOL_ONLY_ROLLOVER',
                                      label: lang === 'vi' ? 'Chỉ chuyển tồn quỹ chung' : 'Shared Pool Only',
                                    },
                                    {
                                      value: 'FULL_ROLLOVER',
                                      label:
                                        lang === 'vi'
                                          ? 'Chuyển tồn quỹ & công nợ nhân sự'
                                          : 'Pool & Staff Balances',
                                    },
                                  ]
                                : [
                                    {
                                      value: 'FULL_ROLLOVER',
                                      label:
                                        lang === 'vi'
                                          ? 'Chuyển tồn quỹ & công nợ thành viên'
                                          : 'Pool & Member Balances',
                                    },
                                    {
                                      value: 'POOL_ONLY_ROLLOVER',
                                      label: lang === 'vi' ? 'Chỉ chuyển tồn quỹ chung' : 'Shared Pool Only',
                                    },
                                    {
                                      value: 'PARTIAL_ROLLOVER',
                                      label:
                                        lang === 'vi'
                                          ? 'Chốt khách vãng lai, giữ nhóm chính'
                                          : 'Settle Guests, Keep Core',
                                    },
                                  ]
                            }
                          />
                          <p className="text-[11px] text-slate-500 leading-relaxed">
                            {rolloverMode === 'FULL_ROLLOVER'
                              ? lang === 'vi'
                                ? 'Mang cả tiền dư lẫn nợ còn lại của từng thành viên sang kỳ tiếp theo.'
                                : 'Carries forward both credits and debts for every member into the next cycle.'
                              : rolloverMode === 'POOL_ONLY_ROLLOVER'
                                ? lang === 'vi'
                                  ? 'Chỉ giữ tồn quỹ chung; mọi thành viên bắt đầu kỳ mới với số dư 0.'
                                  : 'Only carries forward the shared pool; everyone starts the next cycle at 0.'
                                : lang === 'vi'
                                  ? 'Giữ số dư thành viên chính thức; các thành viên tạm/khách vãng lai được chốt dứt điểm.'
                                  : 'Carries forward core members while finalizing guest/temporary balances.'}
                          </p>
                        </div>

                        {metrics.member_positions.length > 0 && (
                          <div className="rounded-xl border border-slate-200/90 bg-slate-50/50 overflow-hidden">
                            <button
                              type="button"
                              onClick={() => setShowExitingPicker((v) => !v)}
                              aria-expanded={showExitingPicker}
                              className="w-full px-3 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-slate-100/70 transition-colors"
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <UserMinus className="w-4 h-4 text-slate-500 shrink-0" />
                                <span className="text-xs font-medium text-slate-700 truncate">
                                  {isOrg
                                    ? lang === 'vi'
                                      ? 'Đánh dấu nhân sự rời tổ chức (tùy chọn)'
                                      : 'Mark departing staff (optional)'
                                    : lang === 'vi'
                                      ? 'Đánh dấu thành viên rời nhóm (tùy chọn)'
                                      : 'Mark leaving members (optional)'}
                                </span>
                                {exitingIds.length > 0 && (
                                  <span className="px-1.5 py-0.5 rounded-md bg-rose-100 text-rose-800 text-[11px] font-semibold shrink-0">
                                    {lang === 'vi' ? `Đã chọn ${exitingIds.length}` : `${exitingIds.length} selected`}
                                  </span>
                                )}
                              </div>
                              <ChevronDown
                                className={`w-4 h-4 text-slate-400 shrink-0 transition-transform duration-150 ${
                                  showExitingPicker ? 'rotate-180' : ''
                                }`}
                              />
                            </button>

                            {!showExitingPicker && exitingIds.length > 0 && (
                              <div className="px-3 pb-2.5 flex flex-wrap gap-1.5">
                                {exitingIds.map((id) => {
                                  const pos = metrics.member_positions.find((p) => p.member_id === id);
                                  if (!pos) return null;
                                  return (
                                    <button
                                      key={id}
                                      type="button"
                                      onClick={() => setExitingIds((prev) => prev.filter((x) => x !== id))}
                                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-rose-200 bg-rose-50 text-rose-800 text-xs font-medium hover:bg-rose-100 transition-colors"
                                    >
                                      <span>
                                        {pos.display_name} ({formatCurrency(pos.net_position, workspace.base_currency, true)})
                                      </span>
                                      <X className="w-3 h-3 shrink-0" />
                                    </button>
                                  );
                                })}
                              </div>
                            )}

                            {showExitingPicker && (
                              <div className="px-3 pb-3 pt-2 border-t border-slate-200/80 space-y-2.5 bg-white">
                                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                                  <span>
                                    {isOrg
                                      ? lang === 'vi'
                                        ? 'Nhân sự còn tạm ứng chưa hoàn khi nghỉ sẽ được chuyển vào Danh sách công nợ quá hạn.'
                                        : 'Unsettled advances for departing staff move to Overdue Balances.'
                                      : lang === 'vi'
                                        ? 'Thành viên còn dư nợ khi rời nhóm sẽ được lưu vào Danh sách công nợ quá hạn.'
                                        : 'Unpaid balances for leaving members move to Overdue Balances.'}
                                  </span>
                                  {exitingIds.length > 0 && (
                                    <button
                                      type="button"
                                      onClick={() => setExitingIds([])}
                                      className="font-semibold text-rose-700 hover:underline shrink-0"
                                    >
                                      {lang === 'vi' ? 'Bỏ chọn tất cả' : 'Clear all'}
                                    </button>
                                  )}
                                </div>
                                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5 max-h-52 overflow-y-auto pr-0.5">
                                  {metrics.member_positions.map((pos) => {
                                    const selected = exitingIds.includes(pos.member_id);
                                    return (
                                      <button
                                        key={pos.member_id}
                                        type="button"
                                        onClick={() =>
                                          setExitingIds((prev) =>
                                            prev.includes(pos.member_id)
                                              ? prev.filter((x) => x !== pos.member_id)
                                              : [...prev, pos.member_id],
                                          )
                                        }
                                        className={`min-h-[38px] px-2.5 py-1.5 rounded-xl border text-xs flex items-center justify-between gap-2 text-left transition-colors ${
                                          selected
                                            ? 'border-rose-300 bg-rose-50 text-rose-900 font-semibold'
                                            : 'border-slate-200 bg-slate-50/60 text-slate-700 hover:bg-slate-100/70'
                                        }`}
                                      >
                                        <span className="truncate">{pos.display_name}</span>
                                        <span
                                          className={`font-mono text-[11px] tabular-nums shrink-0 ${
                                            pos.net_position < 0
                                              ? 'text-rose-700'
                                              : pos.net_position > 0
                                                ? 'text-emerald-700'
                                                : 'text-slate-400'
                                          }`}
                                        >
                                          {formatCurrency(pos.net_position, workspace.base_currency, true)}
                                        </span>
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })()}

              {rolloverSummary.blockers.length > 0 && (
                <div
                  role="alert"
                  className="rounded-xl border border-rose-200 bg-rose-50 p-3 flex items-start gap-2 text-xs text-rose-950"
                >
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    {rolloverSummary.blockers.map((b) => (
                      <p key={b.kind}>{describeRolloverBlocker(b, lang, workspace.base_currency)}</p>
                    ))}
                  </div>
                </div>
              )}

              {confirmRollover ? (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <div className="text-xs text-amber-950 font-medium">
                    {lang === 'vi'
                      ? `Xác nhận khóa kỳ "${cycle.name}" và chuyển số dư sang kỳ "${nextCycleName.trim() || initialNextCycle.name}"?`
                      : `Confirm locking "${cycle.name}" and rolling balances to "${nextCycleName.trim() || initialNextCycle.name}"?`}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setConfirmRollover(false)}
                      className="min-h-[38px] px-3 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700"
                    >
                      {t.common.cancel}
                    </button>
                    <button
                      type="submit"
                      disabled={busy || !guards.canTransitionToSettling || rolloverSummary.blockers.length > 0}
                      className="min-h-[38px] px-4 rounded-lg bg-brand text-white text-xs font-semibold hover:bg-brand-hover disabled:opacity-40"
                    >
                      {busy ? '...' : lang === 'vi' ? 'Xác nhận chuyển kỳ' : 'Confirm Rollover'}
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="submit"
                  disabled={busy || !guards.canTransitionToSettling || rolloverSummary.blockers.length > 0}
                  className="min-h-[44px] px-5 rounded-xl bg-brand text-white text-xs font-semibold hover:bg-brand-hover disabled:opacity-40"
                >
                  {busy ? '...' : lang === 'vi' ? 'Chốt kỳ & Mở kỳ mới' : 'Close & Start Next Cycle'}
                </button>
              )}
            </form>
          ) : (
            <div className="space-y-4">
              <p className="text-xs text-slate-600 leading-relaxed">
                {lang === 'vi'
                  ? 'Khóa sổ hoàn toàn kỳ này mà không tạo kỳ tiếp theo. Mọi giao dịch kỳ này sẽ không thể chỉnh sửa; nếu muốn mở kỳ khác sau này, bạn có thể tạo tại Lịch sử kỳ.'
                  : 'Lock this cycle completely without creating a new cycle yet. All transactions in this cycle become read-only.'}
              </p>

              {rolloverSummary.pendingItemsCount > 0 && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 flex items-start gap-2 text-xs text-amber-950">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <span>
                    {lang === 'vi'
                      ? `Hiện còn ${rolloverSummary.pendingItemsCount} lệnh quyết toán chưa xác nhận đã trả. Nếu chỉ khóa sổ mà không mở kỳ mới, các khoản dư còn lại sẽ không tự chuyển sang kỳ tiếp theo.`
                      : `${rolloverSummary.pendingItemsCount} pending settlement item(s) are still unpaid. Closing without rollover will not automatically carry balances forward.`}
                  </span>
                </div>
              )}

              {confirmCloseCycle ? (
                <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <div className="text-xs text-rose-950 font-medium">
                    {lang === 'vi'
                      ? `Xác nhận khóa sổ vĩnh viễn kỳ "${cycle.name}"?`
                      : `Confirm permanently closing "${cycle.name}"?`}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setConfirmCloseCycle(false)}
                      className="min-h-[38px] px-3 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700"
                    >
                      {t.common.cancel}
                    </button>
                    <button
                      type="button"
                      disabled={busy || !guards.canTransitionToSettling}
                      onClick={() => void handleTransition('CLOSED')}
                      className="min-h-[38px] px-4 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 disabled:opacity-40"
                    >
                      {busy ? '...' : lang === 'vi' ? 'Xác nhận khóa sổ' : 'Confirm Close'}
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={busy || !guards.canTransitionToSettling}
                  onClick={() => setConfirmCloseCycle(true)}
                  className="min-h-[44px] px-5 rounded-xl border border-slate-300 bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 disabled:opacity-40"
                >
                  {busy ? '...' : lang === 'vi' ? 'Khóa sổ kỳ này' : 'Close This Cycle'}
                </button>
              )}
            </div>
          )}
        </section>
      )}

      {/* Historical Settlements Across Previous Cycles (collapsible accordion) */}
      {pastSettlements.length > 0 && (
        <section className="bg-white border border-slate-200/95 shadow-xs rounded-2xl overflow-hidden">
          <button
            type="button"
            onClick={() => setShowHistorySection((v) => !v)}
            aria-expanded={showHistorySection}
            className="w-full px-4 py-3.5 flex items-center justify-between gap-2 text-left hover:bg-slate-50/70 transition-colors"
          >
            <h3 className="text-sm sm:text-base font-bold text-slate-900">
              {lang === 'vi' ? 'Lịch sử quyết toán' : 'Settlement History'}
              <span className="ml-1.5 px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[11px] font-mono">
                {pastSettlements.length}
              </span>
            </h3>
            <ChevronDown
              className={`w-4 h-4 text-slate-400 shrink-0 transition-transform duration-150 ${
                showHistorySection ? 'rotate-180' : ''
              }`}
            />
          </button>
          {showHistorySection && (
            <div className="px-4 pb-4 space-y-2.5 border-t border-slate-100 pt-3">
              <div className="divide-y divide-slate-100 border border-slate-200/80 rounded-xl overflow-hidden">
                {(showAllHistory ? pastSettlements : pastSettlements.slice(0, HISTORY_PREVIEW)).map((st) => (
                  <SettlementRow
                    key={st.id}
                    from={memberName(st.from_member_id)}
                    to={memberName(st.to_member_id)}
                    direction={
                      st.to_member_id === SYSTEM_POOL_ID
                        ? 'TO_POOL'
                        : st.from_member_id === SYSTEM_POOL_ID
                          ? 'FROM_POOL'
                          : 'P2P'
                    }
                    amount={st.amount}
                    currency={workspace.base_currency}
                    paid={st.status === 'PAID'}
                    rolledOver={st.status === 'ROLLED_OVER'}
                    lang={lang}
                    meta={[st.reference_code, cycleNameById.get(st.cycle_id), st.paid_at ? formatDate(st.paid_at) : '']
                      .filter(Boolean)
                      .join(' · ')}
                    actions={renderPaidItemMaintenance(st)}
                  />
                ))}
              </div>
              {pastSettlements.length > HISTORY_PREVIEW && (
                <div className="text-right">
                  <button
                    type="button"
                    onClick={() => setShowAllHistory((v) => !v)}
                    className="min-h-[38px] px-3 rounded-lg text-xs font-semibold text-brand hover:bg-sky-50"
                  >
                    {showAllHistory
                      ? lang === 'vi'
                        ? 'Thu gọn'
                        : 'Collapse'
                      : lang === 'vi'
                        ? `Xem tất cả (${pastSettlements.length})`
                        : `View all (${pastSettlements.length})`}
                  </button>
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* Global Overdue Debt Registry */}
      {overdueDebts.length > 0 && (
        <section className="bg-white border border-slate-200/95 shadow-xs rounded-2xl p-4 sm:p-5 space-y-3">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-rose-700 shrink-0" />
            <h3 className="text-sm sm:text-base font-bold text-slate-900">
              {lang === 'vi' ? 'Danh sách công nợ quá hạn' : 'Overdue Balances'}
            </h3>
          </div>
          <div data-table="true" className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {overdueDebts.map((d) => {
              const isOpen = d.status === 'OPEN';
              return (
                <article
                  key={d.id}
                  className="rounded-2xl border border-slate-200/95 bg-slate-50/75 p-4 space-y-3 min-w-0"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 space-y-1">
                      <div className="text-base font-bold text-slate-900 break-words">
                        {d.member_name}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-lg border font-semibold ${
                            isOpen
                              ? 'bg-rose-50 border-rose-300 text-rose-800'
                              : 'bg-emerald-50 border-emerald-300 text-emerald-900'
                          }`}
                        >
                          {isOpen
                            ? lang === 'vi'
                              ? 'Chưa thu'
                              : 'OPEN'
                            : lang === 'vi'
                              ? 'Đã tất toán'
                              : 'SETTLED'}
                        </span>
                        <span className="font-mono tabular-nums">{formatDate(d.created_at)}</span>
                      </div>
                    </div>
                    <span className="font-mono text-lg font-bold text-slate-900 tabular-nums shrink-0">
                      {formatCurrency(d.amount, workspace.base_currency)}
                    </span>
                  </div>

                  {isOpen && isAdminRole && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={async () => {
                        if (busy || !actorMember) return;
                        setBusy(true);
                        try {
                          const openCycleTarget = cycles.find((c) => c.status === 'OPEN');
                          if (!openCycleTarget) {
                            // Tiền thu nợ phải vào sổ của một kỳ đang mở, nếu không quỹ sẽ lệch.
                            onToast(
                              lang === 'vi'
                                ? 'Cần mở một kỳ quỹ trước khi ghi nhận thu nợ quá hạn.'
                                : 'Open a fund cycle before recording an overdue debt payment.',
                            );
                            return;
                          }
                          await settleOverdueDebt(workspace.id, d, actorMember, {
                            workspace,
                            activeCycle: openCycleTarget,
                            fundId: funds[0]?.id || '',
                            paymentAccountId: accounts[0]?.id || '',
                          });
                          onToast(
                            lang === 'vi'
                              ? 'Đã thu nợ quá hạn và ghi vào sổ quỹ.'
                              : 'Overdue debt collected and posted to the ledger.',
                          );
                        } catch (err) {
                          onToast((err as Error).message);
                        } finally {
                          setBusy(false);
                        }
                      }}
                      className="w-full min-h-[44px] px-4 rounded-xl bg-emerald-700 text-white text-xs font-semibold hover:bg-emerald-800 disabled:opacity-50"
                    >
                      {lang === 'vi' ? 'Đã thu nợ' : 'Mark Settled'}
                    </button>
                  )}
                </article>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
};
