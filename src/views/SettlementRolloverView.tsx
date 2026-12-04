import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowRight,
  ArrowUpRight,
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
import { VietQrCard } from '../components/VietQrCard.tsx';
import { findBankByBin } from '../core/vietqr.ts';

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
  const t = useDict(lang);
  const effectiveRole = getEffectiveWorkspaceRole(workspace, actorMember);
  const isAdminRole = effectiveRole === 'OWNER' || effectiveRole === 'ADMIN';
  const isOrg = workspace.mode === 'ORGANIZATION';
  const [billingMode, setBillingMode] = useState<BillingMode>('SEPARATE');
  const [algorithm, setAlgorithm] = useState<SettlementAlgorithm>(
    isOrg
      ? 'POOL_SETTLEMENT'
      : cycle?.settlement_mode === 'P2P_ONLY'
        ? 'P2P_MIN_TRANSFERS'
        : 'POOL_SETTLEMENT',
  );
  const [rolloverMode, setRolloverMode] = useState<RolloverMode>(
    isOrg && workspace.default_rollover_mode === 'PARTIAL_ROLLOVER'
      ? 'POOL_ONLY_ROLLOVER'
      : workspace.default_rollover_mode,
  );
  const effectiveAlgorithm: SettlementAlgorithm = isOrg ? 'POOL_SETTLEMENT' : algorithm;
  const effectiveBillingMode: BillingMode = isOrg ? 'SEPARATE' : billingMode;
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
  const [exitingIds, setExitingIds] = useState<string[]>([]);
  const [showExitingPicker, setShowExitingPicker] = useState(false);
  const [qrSettlement, setQrSettlement] = useState<SettlementItem | null>(null);
  const [busy, setBusy] = useState(false);
  const [showAllHistory, setShowAllHistory] = useState(false);
  const [showHistorySection, setShowHistorySection] = useState(false);
  const [confirmCloseCycle, setConfirmCloseCycle] = useState(false);
  const [confirmRollover, setConfirmRollover] = useState(false);
  const [confirmDeleteSettlementId, setConfirmDeleteSettlementId] = useState<string | null>(null);

  useEffect(() => {
    setConfirmCloseCycle(false);
    setConfirmRollover(false);
    setConfirmDeleteSettlementId(null);
  }, [cycle?.id]);

  const hasSponsoredMembers = useMemo(
    () => members.some((m) => Boolean(m.sponsored_by_member_id)),
    [members],
  );

  const metrics = useMemo(() => computeCycleMetrics(cycle, members, transactions), [cycle, members, transactions]);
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
      }),
    [metrics, effectiveAlgorithm, effectiveBillingMode, members],
  );

  const cycleSettlements = useMemo(
    () => settlementItems.filter((s) => !cycle || s.cycle_id === cycle.id),
    [settlementItems, cycle],
  );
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
    if (target === 'SETTLING' && !guards.canTransitionToSettling) {
      onToast(
        lang === 'vi'
          ? 'Cần xử lý xong các mục đang chờ trước khi bắt đầu quyết toán.'
          : 'Please resolve all pending items before starting settlement.',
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
            {isAdminRole && !workspace.archived && cycle.status === 'OPEN' && (
              <button
                type="button"
                disabled={busy || !guards.canTransitionToSettling}
                onClick={() => handleTransition('SETTLING')}
                className="min-h-[40px] px-4 rounded-xl bg-brand text-white text-xs font-semibold hover:bg-brand-hover disabled:opacity-40"
              >
                {lang === 'vi' ? 'Bắt đầu quyết toán' : 'Start Settlement'}
              </button>
            )}
            {isAdminRole && !workspace.archived && cycle.status === 'SETTLING' && (
              <>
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
                  <span>{lang === 'vi' ? 'Mở lại' : 'Reopen'}</span>
                </button>
                {confirmCloseCycle ? (
                  <div className="flex items-center gap-1.5 bg-rose-50 border border-rose-200 rounded-xl px-2.5 py-1">
                    <span className="text-xs font-semibold text-rose-800">
                      {lang === 'vi' ? 'Khóa sổ kỳ này?' : 'Lock this cycle?'}
                    </span>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleTransition('CLOSED')}
                      className="min-h-[36px] px-3 rounded-lg bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700"
                    >
                      {lang === 'vi' ? 'Khóa sổ' : 'Lock'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmCloseCycle(false)}
                      className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-600"
                    >
                      {t.common.cancel}
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setConfirmCloseCycle(true)}
                    className="min-h-[40px] px-4 rounded-xl bg-emerald-700 text-white text-xs font-semibold hover:bg-emerald-800 inline-flex items-center gap-1.5"
                  >
                    <Lock className="w-3.5 h-3.5" />
                    <span>{lang === 'vi' ? 'Chốt & khóa sổ' : 'Close Cycle'}</span>
                  </button>
                )}
              </>
            )}
          </div>
        </div>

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


      {/* Settlement Engine Config & Preview / Persisted Items */}
      <section className="bg-white border border-slate-200/95 shadow-xs rounded-2xl p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <h3 className="text-sm sm:text-base font-bold text-slate-900">
            {isOrg
              ? lang === 'vi'
                ? 'Lệnh hoàn trả chi hộ & thu hồi tạm ứng'
                : 'Reimbursements & Advance Recoveries'
              : lang === 'vi'
                ? 'Lệnh thanh toán'
                : 'Settlement Transfers'}
          </h3>
          {isOrg ? (
            <span className="text-xs font-semibold text-slate-600 bg-slate-100 border border-slate-200 px-3 py-1.5 rounded-xl">
              {lang === 'vi' ? 'Quyết toán tập trung qua Quỹ chung' : 'Via Organization Pool Only'}
            </span>
          ) : cycleSettlements.length > 0 || cycle.status !== 'OPEN' ? (
            <span className="text-xs font-semibold text-slate-600 bg-slate-100 border border-slate-200 px-3 py-1.5 rounded-xl">
              {cycle.settlement_mode === 'P2P_ONLY'
                ? lang === 'vi'
                  ? 'Chuyển trực tiếp (đã chốt)'
                  : 'Minimal Direct (locked)'
                : lang === 'vi'
                  ? 'Qua Quỹ chung (đã chốt)'
                  : 'Via Shared Pool (locked)'}
            </span>
          ) : (
            <div className="flex flex-wrap gap-2">
              <AppSelect
                value={algorithm}
                onChange={(val) => setAlgorithm(val as SettlementAlgorithm)}
                className="max-w-full font-semibold h-9"
                options={[
                  { value: 'POOL_SETTLEMENT', label: lang === 'vi' ? 'Qua Quỹ chung' : 'Via Shared Pool' },
                  { value: 'P2P_MIN_TRANSFERS', label: lang === 'vi' ? 'Chuyển trực tiếp (ít lệnh nhất)' : 'Minimal Direct Transfers' },
                ]}
              />
              {hasSponsoredMembers && (
                <AppSelect
                  value={billingMode}
                  onChange={(val) => setBillingMode(val as BillingMode)}
                  className="max-w-full font-semibold h-9"
                  options={[
                    { value: 'SEPARATE', label: lang === 'vi' ? 'Tính riêng từng khách' : 'Separate Billing' },
                    { value: 'ROLLUP', label: lang === 'vi' ? 'Gộp vào người bảo lãnh' : 'Roll-up to Sponsor' },
                  ]}
                />
              )}
            </div>
          )}
        </div>


        {/* Live Preview when OPEN or Persisted Items when SETTLING/CLOSED */}
        {cycleSettlements.length > 0 ? (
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
          <div data-table="true">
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
                {lang === 'vi' ? 'Mọi thành viên đều đã cân bằng 0 ₫.' : 'All member balances are already settled at 0.'}
              </div>
            )}
          </div>
        )}
      </section>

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

      {/* Inter-Cycle Rollover Wizard */}
      {isAdminRole && !workspace.archived && cycle.status !== 'CLOSED' && (
        <form onSubmit={handleRollover} className="bg-white border border-slate-200/95 shadow-xs rounded-2xl p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Repeat className="w-4 h-4 text-emerald-700" />
            <h3 className="text-sm sm:text-base font-bold text-slate-900">
              {lang === 'vi' ? 'Chuyển số dư sang kỳ mới' : 'Rollover to Next Cycle'}
            </h3>
          </div>
          <p className="text-xs text-slate-600">
            {lang === 'vi'
              ? 'Khóa sổ kỳ hiện tại và tự động chuyển tiền tồn quỹ cùng công nợ sang kỳ tiếp theo. Thành viên rời nhóm còn nợ sẽ được theo dõi tại Danh sách công nợ quá hạn.'
              : 'Closes this cycle and carries forward remaining pool funds and member balances to the next cycle.'}
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-semibold text-slate-700">{lang === 'vi' ? 'Tên kỳ mới' : 'Next Cycle Name'}</label>
                <span className="text-[11px] font-mono text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded-md">
                  {autoNextCycleCode}
                </span>
              </div>
              <input
                type="text"
                required
                value={nextCycleName}
                onChange={(e) => setNextCycleName(e.target.value)}
                className="w-full h-10 rounded-xl border border-slate-300 px-3 text-xs text-slate-900"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-semibold text-slate-700">{lang === 'vi' ? 'Cách chuyển số dư' : 'Rollover Method'}</label>
              <AppSelect
                value={rolloverMode}
                onChange={(val) => setRolloverMode(val as RolloverMode)}
                className="w-full"
                options={
                  isOrg
                    ? [
                        { value: 'POOL_ONLY_ROLLOVER', label: lang === 'vi' ? 'Chỉ chuyển tồn quỹ chung' : 'Shared Pool Only' },
                        { value: 'FULL_ROLLOVER', label: lang === 'vi' ? 'Chuyển tồn quỹ & công nợ nhân sự' : 'Pool & Staff Balances' },
                      ]
                    : [
                        { value: 'FULL_ROLLOVER', label: lang === 'vi' ? 'Chuyển tồn quỹ & công nợ thành viên' : 'Pool & Member Balances' },
                        { value: 'POOL_ONLY_ROLLOVER', label: lang === 'vi' ? 'Chỉ chuyển tồn quỹ chung' : 'Shared Pool Only' },
                        { value: 'PARTIAL_ROLLOVER', label: lang === 'vi' ? 'Chốt khách vãng lai, giữ nhóm chính' : 'Settle Guests, Keep Core' },
                      ]
                }
              />
            </div>
          </div>

          {/* Collapsible secondary option: mark exiting members */}
          {metrics.member_positions.length > 0 && (
            <div className="rounded-xl border border-slate-200/90 bg-slate-50/50 overflow-hidden">
              <button
                type="button"
                onClick={() => setShowExitingPicker((v) => !v)}
                aria-expanded={showExitingPicker}
                className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-slate-100/70 transition-colors"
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
                <div className="px-3.5 pb-2.5 flex flex-wrap gap-1.5">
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
                <div className="px-3.5 pb-3 pt-2 border-t border-slate-200/80 space-y-2.5 bg-white">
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
                  disabled={busy || !guards.canTransitionToSettling}
                  className="min-h-[38px] px-4 rounded-lg bg-brand text-white text-xs font-semibold hover:bg-brand-hover disabled:opacity-40"
                >
                  {busy ? '...' : lang === 'vi' ? 'Xác nhận chuyển kỳ' : 'Confirm Rollover'}
                </button>
              </div>
            </div>
          ) : (
            <button
              type="submit"
              disabled={busy || !guards.canTransitionToSettling}
              className="min-h-[44px] px-5 rounded-xl bg-brand text-white text-xs font-semibold hover:bg-brand-hover disabled:opacity-40"
            >
              {busy ? '...' : lang === 'vi' ? 'Chốt kỳ & Mở kỳ tiếp theo' : 'Close & Start Next Cycle'}
            </button>
          )}
        </form>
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
                          await settleOverdueDebt(workspace.id, d, actorMember, {
                            workspace,
                            activeCycle: openCycleTarget,
                            fundId: funds[0]?.id || '',
                            paymentAccountId: accounts[0]?.id || '',
                          });
                          onToast(
                            openCycleTarget
                              ? lang === 'vi'
                                ? 'Đã tất toán nợ quá hạn và ghi nhận thu quỹ.'
                                : 'Overdue debt settled and posted to ledger.'
                              : lang === 'vi'
                                ? 'Đã tất toán công nợ quá hạn.'
                                : 'Overdue debt settled.',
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
