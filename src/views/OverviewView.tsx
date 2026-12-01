import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowRight,
  ArrowUpRight,
  BellRing,
  CheckCircle2,
  Clock,
  ExternalLink,
  Eye,
  EyeOff,
  Plus,
  QrCode,
  RotateCcw,
  Share2,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import {
  ActiveNavTab,
  ContributionRequest,
  Cycle,
  Fund,
  Lang,
  LedgerTransaction,
  PaymentAccount,
  SYSTEM_POOL_ID,
  Workspace,
  WorkspaceMember,
} from '../types/ledger.ts';
import {
  computeCycleMetrics,
  computeFundAndAccountBalances,
  formatCurrency,
  formatDate,
  formatShortDate,
  getLocalTodayIso,
  isGlobalPrivacyDisplayMaskEnabled,
  maskDisplayName,
  toLocalDateKey,
} from '../core/ledgerMath.ts';
import {
  createNewCycle,
  publishPublicCycleProjection,
} from '../services/ledgerService.ts';
import { useDict } from '../i18n/translations.ts';
import { QuickJoinQrModal } from '../components/QuickJoinQrModal.tsx';

interface OverviewViewProps {
  workspace: Workspace;
  cycle: Cycle | undefined;
  members: WorkspaceMember[];
  funds: Fund[];
  accounts: PaymentAccount[];
  transactions: LedgerTransaction[];
  contributionRequests: ContributionRequest[];
  actorMember: WorkspaceMember | undefined;
  lang: Lang;
  onOpenComposer: () => void;
  onNavigate: (tab: ActiveNavTab) => void;
  onOpenPublicRoute: (publicToken: string, claimToken?: string, memberId?: string) => void;
  onOpenJoinRoute?: (joinToken: string) => void;
  onOpenShareSheet?: (opts?: { scenario?: 'summary' | 'reminder' | 'member'; memberId?: string }) => void;
  onSelectCycle: (cycleId: string) => void;
  onToast: (msg: string) => void;
}

const AVATAR_TONES = [
  'bg-emerald-50 text-emerald-800 border-emerald-200/70',
  'bg-sky-50 text-sky-800 border-sky-200/70',
  'bg-amber-50 text-amber-800 border-amber-200/70',
  'bg-indigo-50 text-indigo-800 border-indigo-200/70',
  'bg-rose-50 text-rose-800 border-rose-200/70',
  'bg-teal-50 text-teal-800 border-teal-200/70',
];

function getAvatarTone(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return AVATAR_TONES[hash % AVATAR_TONES.length];
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }
  return (parts[0]?.slice(0, 2) || 'TV').toUpperCase();
}

function formatAxisAmount(amount: number): string {
  if (isGlobalPrivacyDisplayMaskEnabled()) return '•••';
  const abs = Math.abs(amount);
  if (abs >= 1_000_000_000) return `${(abs / 1_000_000_000).toFixed(1).replace(/\.0$/, '')}B`;
  if (abs >= 1_000_000) return `${(abs / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (abs >= 1_000) return `${Math.round(abs / 1_000)}k`;
  return String(Math.round(abs));
}

export const OverviewView: React.FC<OverviewViewProps> = ({
  workspace,
  cycle,
  members,
  funds,
  accounts,
  transactions,
  contributionRequests,
  actorMember,
  lang,
  onOpenComposer,
  onNavigate,
  onOpenPublicRoute,
  onOpenJoinRoute,
  onOpenShareSheet,
  onSelectCycle,
  onToast,
}) => {
  const t = useDict(lang);
  const [syncingPublic, setSyncingPublic] = useState(false);
  const [showQuickJoinModal, setShowQuickJoinModal] = useState(false);
  const [showNewCycle, setShowNewCycle] = useState(false);
  const [newCycleName, setNewCycleName] = useState('');
  const [newCycleCode, setNewCycleCode] = useState('');
  const [creatingCycle, setCreatingCycle] = useState(false);
  const [activeBarDay, setActiveBarDay] = useState<string | null>(null);
  const chartScrollRef = useRef<HTMLDivElement | null>(null);
  const barRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const todayIso = getLocalTodayIso();

  const isAdmin = actorMember?.base_role === 'OWNER' || actorMember?.base_role === 'ADMIN';
  const canOpenQuickJoin = Boolean(
    actorMember && !workspace.archived && (isAdmin || Boolean(workspace.join_token)),
  );
  const activeMemberCount = useMemo(
    () => members.filter((m) => m.status === 'ACTIVE').length,
    [members],
  );

  const metrics = computeCycleMetrics(cycle, members, transactions);
  const invariantOk = metrics.invariant_diff === 0;

  const cycleTxs = useMemo(
    () => transactions.filter((tx) => !cycle || tx.cycle_id === cycle.id),
    [transactions, cycle],
  );
  const recentTxs = useMemo(() => cycleTxs.slice(0, 6), [cycleTxs]);

  // Daily Cashflow Pulse bars across the cycle (aligned with pool inflows/outflows)
  const cashflowSeries = useMemo(() => {
    const approvedById = new Map<string, LedgerTransaction>();
    for (const tx of cycleTxs) {
      if (tx.status === 'APPROVED') approvedById.set(tx.id, tx);
    }
    const byDay = new Map<string, { day: string; inflow: number; outflow: number; txCount: number }>();
    for (const tx of cycleTxs) {
      if (tx.status !== 'APPROVED') continue;
      let dIn = 0;
      let dOut = 0;
      if (tx.tx_type === 'CONTRIBUTION') {
        dIn = tx.base_amount;
      } else if (tx.tx_type === 'EXPENSE') {
        if (tx.payer_member_id !== SYSTEM_POOL_ID) continue;
        dOut = tx.base_amount;
      } else if (tx.tx_type === 'ADVANCE') {
        dOut = tx.base_amount;
      } else if (tx.tx_type === 'SETTLE_ADVANCE') {
        continue;
      } else if (tx.tx_type === 'REFUND') {
        const parentTx = tx.parent_transaction_id ? approvedById.get(tx.parent_transaction_id) : undefined;
        if (parentTx?.tx_type === 'CONTRIBUTION') {
          dOut = tx.base_amount;
        } else if (tx.payer_member_id === SYSTEM_POOL_ID) {
          dIn = tx.base_amount;
        } else {
          continue;
        }
      } else if (tx.tx_type === 'TRANSFER') {
        if (tx.transfer_tag === 'CARRY_OVER_OUT' && (cycle || tx.title.startsWith('Chi quyết toán'))) {
          dOut = tx.base_amount;
        } else {
          continue;
        }
      }
      const day = toLocalDateKey(tx.occurred_at);
      if (!day || (dIn === 0 && dOut === 0)) continue;
      const entry = byDay.get(day) || { day, inflow: 0, outflow: 0, txCount: 0 };
      entry.inflow += dIn;
      entry.outflow += dOut;
      entry.txCount += 1;
      byDay.set(day, entry);
    }
    const list = Array.from(byDay.values()).sort((a, b) => a.day.localeCompare(b.day));
    const maxVal = Math.max(
      1,
      ...list.map((d) => Math.max(d.inflow, d.outflow)),
    );
    return { list, maxVal };
  }, [cycleTxs, cycle]);

  const defaultTargetDay = useMemo(() => {
    const { list } = cashflowSeries;
    if (list.length === 0) return null;
    if (list.some((d) => d.day === todayIso)) return todayIso;
    const pastOrToday = list.filter((d) => d.day <= todayIso);
    if (pastOrToday.length > 0) return pastOrToday[pastOrToday.length - 1].day;
    return list[0].day;
  }, [cashflowSeries, todayIso]);

  const scrollToDay = useCallback((day: string, behavior: ScrollBehavior = 'smooth') => {
    const container = chartScrollRef.current;
    const targetEl = barRefs.current.get(day);
    if (!container || !targetEl) return;
    const maxScrollLeft = Math.max(0, container.scrollWidth - container.clientWidth);
    const desiredLeft = targetEl.offsetLeft - (container.clientWidth - targetEl.offsetWidth) / 2;
    const clampedLeft = Math.max(0, Math.min(maxScrollLeft, desiredLeft));
    container.scrollTo({ left: clampedLeft, behavior });
  }, []);

  useEffect(() => {
    if (!defaultTargetDay) return;
    setActiveBarDay(defaultTargetDay);
    const rafId = window.requestAnimationFrame(() => {
      scrollToDay(defaultTargetDay, 'auto');
    });
    const timerId = window.setTimeout(() => {
      scrollToDay(defaultTargetDay, 'auto');
    }, 90);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(timerId);
    };
  }, [workspace.id, cycle?.id, defaultTargetDay, cashflowSeries.list.length, scrollToDay]);

  useEffect(() => {
    const container = chartScrollRef.current;
    if (!container || !defaultTargetDay || typeof ResizeObserver === 'undefined') return;
    let lastWidth = container.clientWidth;
    const observer = new ResizeObserver(() => {
      if (container.clientWidth !== lastWidth) {
        lastWidth = container.clientWidth;
        scrollToDay(defaultTargetDay, 'auto');
      }
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, [defaultTargetDay, scrollToDay]);

  // Top funds utilization snapshot (cumulative fund balance across all cycles + current cycle cap usage)
  const fundHealth = useMemo(() => {
    const { fundBalances: allFundBalances } = computeFundAndAccountBalances(funds, accounts, transactions);
    const { fundBalances: cycleFundBalances } = computeFundAndAccountBalances(funds, accounts, cycleTxs);
    return funds
      .filter((f) => f.is_active)
      .slice(0, 3)
      .map((f) => {
        const stat = allFundBalances.get(f.id) || { inflow: 0, outflow: 0, balance: 0 };
        const cycleOutflow = cycleFundBalances.get(f.id)?.outflow || 0;
        const pct =
          f.budget_cap > 0 ? Math.min(100, Math.round((cycleOutflow / f.budget_cap) * 100)) : 0;
        return { fund: f, stat, pct };
      });
  }, [funds, accounts, transactions, cycleTxs]);

  const maxAbsNet = useMemo(
    () => Math.max(1, ...metrics.member_positions.map((p) => Math.abs(p.net_position))),
    [metrics.member_positions],
  );

  const totalFlow = metrics.total_contributions + metrics.total_expenses;
  const inflowSharePct =
    totalFlow > 0 ? Math.round((metrics.total_contributions / totalFlow) * 100) : 50;

  const memberName = (id: string) =>
    id === SYSTEM_POOL_ID
      ? t.common.pool
      : maskDisplayName(members.find((m) => m.id === id)?.display_name ?? id);

  const debtorsCount = useMemo(
    () => metrics.member_positions.filter((p) => p.net_position < 0).length,
    [metrics.member_positions],
  );

  const handlePublishPublic = async (togglePrivacy?: boolean) => {
    if (!cycle) return;
    setSyncingPublic(true);
    try {
      const nextMask = togglePrivacy ? !cycle.privacy_masked : cycle.privacy_masked;
      await publishPublicCycleProjection({
        workspace,
        cycle,
        members,
        accounts,
        transactions,
        contributionRequests,
        privacyMasked: nextMask,
      });
      onToast(
        lang === 'vi'
          ? `Đã cập nhật trang chia sẻ công khai (${nextMask ? 'Đang ẩn tên thành viên' : 'Hiện đầy đủ tên'}).`
          : `Public share page updated (${nextMask ? 'Names hidden' : 'Full names shown'}).`,
      );
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setSyncingPublic(false);
    }
  };

  const handleCreateCycle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actorMember || !newCycleName.trim()) return;
    setCreatingCycle(true);
    try {
      const created = await createNewCycle({
        workspace,
        name: newCycleName.trim(),
        code: newCycleCode.trim() || `K${Date.now().toString().slice(-2)}`,
        settlementMode: workspace.default_settlement_mode,
        rolloverMode: workspace.default_rollover_mode,
        actor: actorMember,
      });
      onSelectCycle(created.id);
      setNewCycleName('');
      setNewCycleCode('');
      setShowNewCycle(false);
      onToast(lang === 'vi' ? `Đã tạo kỳ mới: ${created.name}` : `Created cycle: ${created.name}`);
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setCreatingCycle(false);
    }
  };

  const inspectedDay =
    cashflowSeries.list.find((d) => d.day === activeBarDay) ||
    cashflowSeries.list.find((d) => d.day === defaultTargetDay) ||
    cashflowSeries.list[cashflowSeries.list.length - 1] ||
    null;

  const hasTodayInChart = cashflowSeries.list.some((d) => d.day === todayIso);

  return (
    <div className="space-y-5">
      {/* HERO 2-COLUMN SPLIT: Obsidian Balance Anchor + Cashflow Pulse & Fund Health */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Left: Obsidian Focal Balance Card */}
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
          className="lg:col-span-7 min-w-0 hero-obsidian text-white rounded-3xl p-5 sm:p-6 flex flex-col justify-between gap-4 relative overflow-hidden"
        >
          <div className="space-y-4">
            {/* Header row: Prominent Fund Name + Metadata on left, Balance Check badge on right */}
            <div className="flex items-start justify-between gap-3 flex-wrap">
              <div className="space-y-1 min-w-0">
                <h2 className="text-xl sm:text-2xl font-extrabold tracking-tight text-white truncate">
                  {workspace.name}
                </h2>
                <div className="flex items-center gap-2 flex-wrap text-xs text-slate-200">
                  <span className="font-semibold text-white">{t.modes[workspace.mode]}</span>
                  <span aria-hidden="true" className="text-slate-400">·</span>
                  <span className="font-mono text-slate-100">{workspace.base_currency}</span>
                  {cycle && (
                    <>
                      <span aria-hidden="true" className="text-slate-400">·</span>
                      <span className="font-mono text-slate-100">{cycle.code}</span>
                      <span aria-hidden="true" className="text-slate-400">·</span>
                      <span
                        className={
                          cycle.status === 'OPEN'
                            ? 'text-emerald-300 font-semibold'
                            : cycle.status === 'SETTLING'
                              ? 'text-amber-300 font-semibold'
                              : 'text-slate-200 font-semibold'
                        }
                      >
                        {t.cycleStatuses[cycle.status]}
                      </span>
                    </>
                  )}
                </div>
              </div>

              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/14 border border-white/25 text-xs font-semibold shrink-0">
                {invariantOk ? (
                  <>
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-300" />
                    <span className="text-white">
                      {lang === 'vi' ? 'Số liệu khớp 100%' : 'Balanced 100%'}
                    </span>
                  </>
                ) : (
                  <>
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-300" />
                    <span className="text-amber-100 font-mono">
                      {lang === 'vi' ? 'Lệch' : 'Diff'} {formatCurrency(metrics.invariant_diff, workspace.base_currency)}
                    </span>
                  </>
                )}
              </div>
            </div>

            {/* Active Cycle Title & Hero Balance */}
            <div className="space-y-1">
              <div className="text-xs font-medium text-slate-200">
                {cycle ? cycle.name : workspace.name} — {lang === 'vi' ? 'Tiền quỹ hiện có' : 'Current Fund Balance'}
              </div>
              <div
                className={`text-3xl sm:text-4xl font-bold font-mono tabular-nums tracking-tight ${
                  metrics.pool_balance >= 0 ? 'text-white' : 'text-rose-200'
                }`}
              >
                {formatCurrency(metrics.pool_balance, workspace.base_currency)}
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-200 font-mono tabular-nums pt-0.5">
                <span>
                  {lang === 'vi' ? 'Đầu kỳ' : 'Opening'}: {formatCurrency(metrics.opening_pool_balance, workspace.base_currency)}
                </span>
                <span aria-hidden="true" className="text-slate-400">·</span>
                <span>
                  {lang === 'vi' ? 'Biến động trong kỳ' : 'Cycle net change'}:{' '}
                  {formatCurrency(metrics.pool_balance - metrics.opening_pool_balance, workspace.base_currency, true)}
                </span>
              </div>
            </div>

            {/* Inflow vs Outflow Proportion Meter */}
            <div className="space-y-1.5 pt-1">
              <div className="flex items-center justify-between text-[11px] text-slate-200">
                <span>
                  {lang === 'vi' ? 'Tỷ trọng Thu / Chi kỳ này' : 'Cycle Inflow / Outflow Ratio'}
                </span>
                <span className="font-mono tabular-nums">
                  <span className="text-emerald-300 font-bold">{inflowSharePct}%</span>
                  <span className="text-slate-400 mx-1">/</span>
                  <span className="text-white font-semibold">{100 - inflowSharePct}%</span>
                </span>
              </div>
              <div className="h-2.5 w-full rounded-full bg-slate-950/35 overflow-hidden flex">
                <motion.div
                  initial={{ width: 0 }}
                  animate={{ width: `${inflowSharePct}%` }}
                  transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
                  className="h-full bg-emerald-400 rounded-l-full"
                />
                <div className="h-full flex-1 bg-sky-300/35" />
              </div>
            </div>
          </div>

          {/* Action Row inside Hero */}
          <div className="grid grid-cols-2 sm:flex sm:flex-wrap sm:items-center gap-2 pt-3 border-t border-white/20">
            {cycle && workspace.mode !== 'PERSONAL' && (
              <>
                <button
                  type="button"
                  onClick={() => onOpenShareSheet?.({ scenario: 'summary' })}
                  className="min-h-[40px] px-3.5 rounded-xl bg-white hover:bg-sky-50 text-xs font-bold text-brand inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 shadow-xs transition-colors"
                >
                  <Share2 className="w-3.5 h-3.5 shrink-0" />
                  <span>{lang === 'vi' ? 'Chia sẻ & Thu quỹ' : 'Share & Collect'}</span>
                </button>
                {debtorsCount > 0 && (
                  <button
                    type="button"
                    onClick={() => onOpenShareSheet?.({ scenario: 'reminder' })}
                    className="min-h-[40px] px-3 rounded-xl bg-white/16 hover:bg-white/26 border border-white/25 text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                  >
                    <BellRing className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                    <span>
                      {lang === 'vi' ? `Nhắc đóng (${debtorsCount})` : `Remind (${debtorsCount})`}
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={async () => {
                    await handlePublishPublic(false);
                    onOpenPublicRoute(cycle.public_token);
                  }}
                  disabled={syncingPublic}
                  className="min-h-[40px] px-3 rounded-xl bg-white/14 hover:bg-white/24 border border-white/22 text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                >
                  <ExternalLink className="w-3.5 h-3.5 text-sky-200 shrink-0" />
                  <span className="truncate">{t.common.publicLink}</span>
                </button>
              </>
            )}

            {canOpenQuickJoin && (
              <button
                type="button"
                onClick={() => setShowQuickJoinModal(true)}
                className="min-h-[40px] px-3 rounded-xl bg-white/16 hover:bg-white/26 border border-white/25 text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
              >
                <QrCode className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
                <span>{lang === 'vi' ? 'Mời bằng QR' : 'QR Invite'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setShowNewCycle((v) => !v)}
              className={`min-h-[40px] px-3 rounded-xl bg-white/14 hover:bg-white/24 border border-white/22 text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 sm:ml-auto transition-colors ${
                (!cycle || workspace.mode === 'PERSONAL') && !canOpenQuickJoin
                  ? 'col-span-2 sm:col-span-1'
                  : ''
              }`}
            >
              <Plus className="w-3.5 h-3.5 shrink-0" />
              <span>{lang === 'vi' ? 'Kỳ mới' : 'New Cycle'}</span>
            </button>
          </div>
        </motion.div>

        {/* Right: Cashflow Pulse Chart & Fund Budget Health */}
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.24, delay: 0.05, ease: [0.22, 1, 0.36, 1] }}
          data-chart="true"
          className="analytical-chart lg:col-span-5 min-w-0 app-surface rounded-3xl p-4 sm:p-5 flex flex-col justify-between gap-4 overflow-hidden"
        >
          {/* Interactive Daily Cashflow Bars */}
          <div className="space-y-2.5 min-w-0">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2 min-w-0">
                <h3 className="text-sm font-bold text-slate-900 truncate">
                  {lang === 'vi' ? 'Nhịp dòng tiền trong kỳ' : 'Cycle Cashflow Pulse'}
                </h3>
                {cashflowSeries.list.length > 0 && (
                  <span className="px-1.5 py-0.5 rounded-md bg-slate-100 text-[10.5px] font-mono font-semibold text-slate-600 shrink-0">
                    {cashflowSeries.list.length} {lang === 'vi' ? 'ngày' : 'd'}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2 text-[11px] font-medium text-slate-600 shrink-0">
                {hasTodayInChart && inspectedDay?.day !== todayIso && (
                  <button
                    type="button"
                    onClick={() => {
                      setActiveBarDay(todayIso);
                      scrollToDay(todayIso, 'smooth');
                    }}
                    className="px-2 py-0.5 rounded-lg bg-brand/12 text-brand hover:bg-brand/20 font-bold transition-colors"
                  >
                    {lang === 'vi' ? 'Hôm nay' : 'Today'}
                  </button>
                )}
                <span className="inline-flex items-center gap-1">
                  <span className="w-2 h-2 rounded-xs bg-emerald-500" />
                  {lang === 'vi' ? 'Thu' : 'In'}
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2 h-2 rounded-xs bg-brand" />
                  {lang === 'vi' ? 'Chi' : 'Out'}
                </span>
              </div>
            </div>

            {inspectedDay ? (
              <div className="rounded-xl bg-slate-50/90 border border-slate-200/80 px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-[11px] font-mono tabular-nums">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span
                    className={
                      inspectedDay.day === todayIso
                        ? 'text-brand font-bold'
                        : 'text-slate-800 font-semibold'
                    }
                  >
                    {inspectedDay.day === todayIso
                      ? `${lang === 'vi' ? 'Hôm nay' : 'Today'} (${formatShortDate(inspectedDay.day)})`
                      : formatDate(inspectedDay.day)}
                  </span>
                  <span className="text-slate-400">·</span>
                  <span className="text-slate-500">
                    {inspectedDay.txCount} {lang === 'vi' ? 'GD' : 'tx'}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span className="text-emerald-700 font-bold">
                    +{formatCurrency(inspectedDay.inflow, workspace.base_currency)}
                  </span>
                  <span className="text-slate-700 font-bold">
                    -{formatCurrency(inspectedDay.outflow, workspace.base_currency)}
                  </span>
                  <span
                    className={`font-bold ${
                      inspectedDay.inflow - inspectedDay.outflow >= 0
                        ? 'text-emerald-700'
                        : 'text-rose-600'
                    }`}
                  >
                    ({formatCurrency(inspectedDay.inflow - inspectedDay.outflow, workspace.base_currency, true)})
                  </span>
                </div>
              </div>
            ) : (
              <div className="text-xs text-slate-500">
                {lang === 'vi' ? 'Chưa có biến động tiền quỹ trong kỳ' : 'No pool cashflow entries yet'}
              </div>
            )}

            {cashflowSeries.list.length > 0 ? (
              <div className="relative rounded-2xl bg-slate-50/60 border border-slate-200/70 pt-3 pb-1.5 px-2">
                {/* Reference horizontal gridlines & compact axis scale */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-2.5 top-3 h-[84px] flex flex-col justify-between text-[9.5px] font-mono text-slate-400 select-none"
                >
                  <div className="flex items-center gap-1.5">
                    <span className="border-t border-dashed border-slate-200/90 flex-1" />
                    <span className="bg-slate-50/90 px-1 rounded leading-none">
                      {formatAxisAmount(cashflowSeries.maxVal)}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="border-t border-dashed border-slate-200/80 flex-1" />
                    <span className="bg-slate-50/90 px-1 rounded leading-none">
                      {formatAxisAmount(Math.round(cashflowSeries.maxVal / 2))}
                    </span>
                  </div>
                  <div className="border-b border-slate-200" />
                </div>

                <div
                  ref={chartScrollRef}
                  className={`relative w-full max-w-full flex overflow-x-auto snap-x snap-mandatory items-end gap-1.5 ${
                    cashflowSeries.list.length <= 5 ? 'justify-around' : 'pr-8'
                  }`}
                >
                  {cashflowSeries.list.map((d) => {
                    const inH = d.inflow > 0 ? Math.max(4, Math.round((d.inflow / cashflowSeries.maxVal) * 84)) : 2;
                    const outH = d.outflow > 0 ? Math.max(4, Math.round((d.outflow / cashflowSeries.maxVal) * 84)) : 2;
                    const isSelected = inspectedDay?.day === d.day;
                    const isToday = d.day === todayIso;
                    return (
                      <button
                        key={d.day}
                        ref={(el) => {
                          if (el) {
                            barRefs.current.set(d.day, el);
                          } else {
                            barRefs.current.delete(d.day);
                          }
                        }}
                        type="button"
                        onMouseEnter={() => setActiveBarDay(d.day)}
                        onFocus={() => setActiveBarDay(d.day)}
                        onClick={() => {
                          setActiveBarDay(d.day);
                          scrollToDay(d.day, 'smooth');
                        }}
                        className={`min-w-[46px] max-w-[76px] flex-1 shrink-0 snap-center flex flex-col items-center gap-1.5 rounded-xl pb-1 px-1 transition-colors ${
                          isSelected
                            ? 'bg-sky-50/90 ring-1 ring-brand/30'
                            : isToday
                              ? 'bg-brand/5 hover:bg-sky-50/70'
                              : 'hover:bg-white/80'
                        }`}
                      >
                        <div className="w-full h-[84px] flex items-end justify-center gap-1">
                          <div
                            style={{ height: `${inH}px` }}
                            className={`w-2.5 sm:w-3 rounded-t-md transition-[height] duration-300 ease-out ${
                              d.inflow > 0 ? 'bg-emerald-500' : 'bg-slate-200'
                            }`}
                          />
                          <div
                            style={{ height: `${outH}px` }}
                            className={`w-2.5 sm:w-3 rounded-t-md transition-[height] duration-300 ease-out ${
                              d.outflow > 0 ? 'bg-brand' : 'bg-slate-200'
                            }`}
                          />
                        </div>
                        <span
                          className={`inline-flex items-center gap-1 text-[10.5px] leading-none font-mono tabular-nums whitespace-nowrap ${
                            isSelected || isToday ? 'text-brand font-bold' : 'text-slate-600 font-medium'
                          }`}
                        >
                          {isToday && <span className="w-1.5 h-1.5 rounded-full bg-brand shrink-0" />}
                          {formatShortDate(d.day)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="h-24 rounded-2xl bg-slate-100/80 border border-dashed border-slate-300 flex items-center justify-center text-xs text-slate-600 px-3 text-center">
                {lang === 'vi' ? 'Ghi nhận giao dịch để xem biểu đồ dòng tiền' : 'Log transactions to visualize cashflow'}
              </div>
            )}
          </div>

          {/* Top Funds Utilization Snapshot */}
          <div className="pt-3.5 border-t border-slate-200/80 space-y-2.5 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-800 inline-flex items-center gap-1.5 min-w-0">
                <Wallet className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                <span className="truncate">{lang === 'vi' ? 'Sức khỏe các Quỹ mục đích' : 'Purpose Funds Health'}</span>
              </span>
              <button
                type="button"
                onClick={() => onNavigate('funds')}
                className="text-[11px] font-bold text-brand hover:text-brand-hover shrink-0"
              >
                {lang === 'vi' ? 'Xem tất cả' : 'View all'}
              </button>
            </div>
            {fundHealth.length > 0 ? (
              <div className="space-y-2">
                {fundHealth.map(({ fund, stat, pct }) => (
                  <div key={fund.id} className="space-y-1">
                    <div className="flex items-center justify-between text-xs gap-2">
                      <span className="font-semibold text-slate-800 truncate">{fund.name}</span>
                      <span className="font-mono tabular-nums text-slate-900 font-bold shrink-0">
                        {formatCurrency(stat.balance, workspace.base_currency)}
                        {fund.budget_cap > 0 && (
                          <span className="text-[11px] text-slate-600 font-medium ml-1">
                            ({pct}%)
                          </span>
                        )}
                      </span>
                    </div>
                    <div className="h-2 w-full rounded-full bg-slate-200/85 overflow-hidden">
                      <motion.div
                        initial={{ width: 0 }}
                        animate={{ width: `${fund.budget_cap > 0 ? Math.max(4, pct) : stat.balance > 0 ? 100 : 12}%` }}
                        transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
                        className={`h-full rounded-full ${
                          fund.budget_cap > 0
                            ? pct >= 90
                              ? 'bg-rose-600'
                              : pct >= 75
                                ? 'bg-amber-600'
                                : 'bg-emerald-600'
                            : stat.balance >= 0
                              ? 'bg-emerald-600'
                              : 'bg-rose-600'
                        }`}
                      />
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-slate-600">
                {lang === 'vi' ? 'Chưa có quỹ mục đích.' : 'No funds configured.'}
              </p>
            )}
          </div>
        </motion.div>
      </section>

      {/* Collapsible New Cycle Form */}
      <AnimatePresence>
        {showNewCycle && (
          <motion.form
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.16 }}
            onSubmit={handleCreateCycle}
            className="app-surface rounded-2xl p-4 flex flex-col sm:flex-row items-stretch sm:items-end gap-3"
          >
            <div className="flex-1 space-y-1">
              <label className="text-xs font-medium text-slate-600">
                {lang === 'vi' ? 'Tên kỳ quỹ mới' : 'New Cycle Name'}
              </label>
              <input
                type="text"
                required
                value={newCycleName}
                onChange={(e) => setNewCycleName(e.target.value)}
                placeholder={lang === 'vi' ? 'Ví dụ: Tháng 12/2026' : 'e.g. Dec 2026'}
                className="w-full h-11 rounded-xl border border-slate-200 px-3 text-sm focus:outline-none focus:ring-2 focus:ring-brand/25"
              />
            </div>
            <div className="sm:w-36 space-y-1">
              <label className="text-xs font-medium text-slate-600">
                {lang === 'vi' ? 'Mã viết tắt' : 'Cycle Code'}
              </label>
              <input
                type="text"
                value={newCycleCode}
                onChange={(e) => setNewCycleCode(e.target.value)}
                placeholder="T12"
                className="w-full h-11 rounded-xl border border-slate-200 px-3 text-sm font-mono uppercase focus:outline-none focus:ring-2 focus:ring-brand/25"
              />
            </div>
            <button
              type="submit"
              disabled={creatingCycle}
              className="h-11 px-5 rounded-xl bg-brand text-white text-xs font-semibold hover:bg-brand-hover whitespace-nowrap"
            >
              {creatingCycle ? '...' : lang === 'vi' ? 'Tạo kỳ mới' : 'Create Cycle'}
            </button>
          </motion.form>
        )}
      </AnimatePresence>

      {/* Secondary 3-Column KPI Strip with Tactile Icon Tiles */}
      <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.22, delay: 0.08, ease: [0.22, 1, 0.36, 1] }}
          className="app-surface rounded-2xl p-4 flex items-center gap-3.5"
        >
          <div className="w-11 h-11 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-800 flex items-center justify-center shrink-0">
            <ArrowDownLeft className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="text-xs font-semibold text-slate-600">
              {lang === 'vi' ? 'Tổng Thu / Đóng quỹ' : 'Total Contributions'}
            </div>
            <div className="text-xl font-bold font-mono tabular-nums tracking-tight text-slate-950 truncate">
              {formatCurrency(metrics.total_contributions, workspace.base_currency)}
            </div>
            <div className="text-[11px] text-slate-600">
              {lang === 'vi' ? 'Khoản thu đã xác nhận' : 'Confirmed inflows'}
            </div>
          </div>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.22, delay: 0.12, ease: [0.22, 1, 0.36, 1] }}
          className="app-surface rounded-2xl p-4 flex items-center gap-3.5"
        >
          <div className="w-11 h-11 rounded-2xl bg-slate-100 border border-slate-300/80 text-slate-900 flex items-center justify-center shrink-0">
            <ArrowUpRight className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="text-xs font-semibold text-slate-600">
              {lang === 'vi' ? 'Tổng Chi tiêu' : 'Total Expenses'}
            </div>
            <div className="text-xl font-bold font-mono tabular-nums tracking-tight text-slate-950 truncate">
              {formatCurrency(metrics.total_expenses, workspace.base_currency)}
            </div>
            <div className="text-[11px] text-slate-600 truncate">
              {metrics.total_advances_outstanding > 0
                ? `${lang === 'vi' ? 'Tạm ứng chưa hoàn' : 'Open advances'}: ${formatCurrency(metrics.total_advances_outstanding, workspace.base_currency)}`
                : lang === 'vi'
                  ? 'Chi tiêu thực tế trong kỳ'
                  : 'Actual cycle expenses'}
            </div>
          </div>
        </motion.div>

        <motion.button
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.22, delay: 0.16, ease: [0.22, 1, 0.36, 1] }}
          whileHover={{ y: -2 }}
          whileTap={{ scale: 0.985 }}
          type="button"
          onClick={() =>
            onNavigate(
              metrics.pending_txs.length > 0 || metrics.unsettled_advance_txs.length > 0
                ? workspace.mode === 'ORGANIZATION' || workspace.approval_required
                  ? 'governance'
                  : 'ledger'
                : workspace.mode !== 'PERSONAL'
                  ? 'settlement'
                  : 'ledger',
            )
          }
          className="app-surface rounded-2xl p-4 flex items-center justify-between gap-3 text-left hover:border-slate-400 group transition-colors"
        >
          <div className="flex items-center gap-3.5 min-w-0">
            <div
              className={`w-11 h-11 rounded-2xl border flex items-center justify-center shrink-0 ${
                metrics.pending_txs.length > 0
                  ? 'bg-amber-50 border-amber-300 text-amber-800'
                  : 'bg-sky-50 border-sky-200 text-brand'
              }`}
            >
              {metrics.pending_txs.length > 0 ? (
                <Clock className="w-5 h-5" />
              ) : (
                <CheckCircle2 className="w-5 h-5" />
              )}
            </div>
            <div className="min-w-0">
              <div className="text-xs font-semibold text-slate-600">
                {lang === 'vi' ? 'Cần duyệt & Tạm ứng' : 'Approvals & Advances'}
              </div>
              <div className="text-lg font-bold text-slate-950 truncate">
                {metrics.pending_txs.length > 0
                  ? lang === 'vi'
                    ? `${metrics.pending_txs.length} phiếu chờ duyệt`
                    : `${metrics.pending_txs.length} pending`
                  : lang === 'vi'
                    ? 'Sổ sách sẵn sàng'
                    : 'All caught up'}
              </div>
              <div className="text-[11px] text-slate-600 truncate">
                {lang === 'vi'
                  ? `${metrics.unsettled_advance_txs.length} tạm ứng · ${cycleTxs.length} giao dịch`
                  : `${metrics.unsettled_advance_txs.length} advances · ${cycleTxs.length} entries`}
              </div>
            </div>
          </div>
          <ArrowRight className="w-4 h-4 text-slate-500 group-hover:text-slate-950 group-hover:translate-x-0.5 transition-transform shrink-0" />
        </motion.button>
      </section>

      {/* Main 2-column grid: Member Net Positions + Recent Ledger */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Member Net Positions Table */}
        <section data-table="true" className="xl:col-span-7 min-w-0 app-surface rounded-3xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200/80 flex items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-950">
                {lang === 'vi' ? 'Công nợ & Chênh lệch thành viên' : 'Member Balances'}
              </h3>
              <p className="text-xs text-slate-600">
                {lang === 'vi' ? 'Số dương (+) được hoàn lại · Số âm (−) cần đóng thêm' : 'Positive (+) owed back · Negative (−) owes fund'}
              </p>
            </div>
            {cycle && workspace.mode !== 'PERSONAL' && (
              <button
                type="button"
                onClick={() => handlePublishPublic(true)}
                disabled={syncingPublic}
                title={
                  lang === 'vi'
                    ? 'Bật/tắt ẩn tên đầy đủ trên trang chia sẻ công khai'
                    : 'Toggle full vs masked names on the public share page'
                }
                className="min-h-[38px] px-3 rounded-xl border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 shrink-0"
              >
                {cycle.privacy_masked ? (
                  <EyeOff className="w-3.5 h-3.5 text-amber-600" />
                ) : (
                  <Eye className="w-3.5 h-3.5 text-emerald-600" />
                )}
                <span className="hidden sm:inline">
                  {cycle.privacy_masked
                    ? lang === 'vi'
                      ? 'Ẩn tên link công khai'
                      : 'Public Names: Hidden'
                    : lang === 'vi'
                      ? 'Hiện tên link công khai'
                      : 'Public Names: Shown'}
                </span>
              </button>
            )}
          </div>

          {/* Mobile: stacked cards — balance is the headline, paid/share secondary */}
          <ul className="md:hidden divide-y divide-slate-200/80">
            {metrics.member_positions.map((pos) => {
              const displayName = maskDisplayName(pos.display_name);
              const memberObj = members.find((m) => m.id === pos.member_id);
              const rawAvatarUrl = memberObj?.avatar_url;
              const avatarUrl = rawAvatarUrl && /^https:\/\//i.test(rawAvatarUrl) ? rawAvatarUrl : '';
              const barPct = Math.min(100, Math.round((Math.abs(pos.net_position) / maxAbsNet) * 100));
              const paid = pos.contributions_paid + pos.p2p_expenses_paid;
              const share = pos.expense_shares + pos.unsettled_advances;
              const isPositive = pos.net_position > 0;
              const isNegative = pos.net_position < 0;
              const statusLabel = isPositive
                ? lang === 'vi'
                  ? 'Được hoàn'
                  : 'Owed back'
                : isNegative
                  ? lang === 'vi'
                    ? 'Cần đóng thêm'
                    : 'Owes'
                  : lang === 'vi'
                    ? 'Đã cân bằng'
                    : 'Settled';
              return (
                <li
                  key={pos.member_id}
                  onClick={() => workspace.mode !== 'PERSONAL' && onNavigate('members')}
                  className={`px-4 py-3.5 active:bg-slate-50 transition-colors ${
                    workspace.mode !== 'PERSONAL' ? 'cursor-pointer' : ''
                  }`}
                >
                  <div className="flex items-center gap-3">
                    {avatarUrl ? (
                      <img
                        src={avatarUrl}
                        alt={displayName}
                        referrerPolicy="no-referrer"
                        className="w-10 h-10 rounded-xl border border-slate-200 object-cover shrink-0"
                      />
                    ) : (
                      <div
                        className={`w-10 h-10 rounded-xl border text-xs font-bold flex items-center justify-center shrink-0 ${getAvatarTone(pos.member_id)}`}
                      >
                        {getInitials(displayName)}
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="font-bold text-slate-950 truncate">{displayName}</div>
                      <div className="text-xs text-slate-600 truncate">
                        {t.memberKinds[pos.member_kind]}
                        {pos.default_weight !== 1 && ` · ×${pos.default_weight}`}
                        {pos.sponsored_by_member_id &&
                          ` · ${lang === 'vi' ? 'Bảo lãnh' : 'Sponsored'}: ${memberName(pos.sponsored_by_member_id)}`}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div
                        className={`font-mono tabular-nums font-bold text-base whitespace-nowrap ${
                          isPositive ? 'text-emerald-700' : isNegative ? 'text-rose-700' : 'text-slate-600'
                        }`}
                      >
                        {formatCurrency(pos.net_position, workspace.base_currency, true)}
                      </div>
                      <div
                        className={`text-[11px] font-semibold ${
                          isPositive ? 'text-emerald-700' : isNegative ? 'text-rose-700' : 'text-slate-600'
                        }`}
                      >
                        {statusLabel}
                      </div>
                    </div>
                  </div>

                  <div className="mt-2.5 pl-[52px] flex items-center gap-3">
                    <div className="flex-1 min-w-0 grid grid-cols-2 gap-2 text-xs">
                      <div className="rounded-lg bg-slate-100/80 border border-slate-200/75 px-2.5 py-1.5 min-w-0">
                        <div className="text-[11px] font-medium text-slate-600">
                          {lang === 'vi' ? 'Đã đóng / Ứng' : 'Paid'}
                        </div>
                        <div className="font-mono tabular-nums font-bold text-slate-900 truncate">
                          {formatCurrency(paid, workspace.base_currency)}
                        </div>
                      </div>
                      <div className="rounded-lg bg-slate-100/80 border border-slate-200/75 px-2.5 py-1.5 min-w-0">
                        <div className="text-[11px] font-medium text-slate-600">
                          {lang === 'vi' ? 'Phần chi' : 'Share'}
                        </div>
                        <div className="font-mono tabular-nums font-bold text-slate-900 truncate">
                          {formatCurrency(share, workspace.base_currency)}
                        </div>
                      </div>
                    </div>
                  </div>
                  {pos.net_position !== 0 && (
                    <div className="mt-2 ml-[52px] h-1.5 rounded-full bg-slate-200/85 overflow-hidden">
                      <div
                        style={{ width: `${Math.max(8, barPct)}%` }}
                        className={`h-full rounded-full ${isPositive ? 'bg-emerald-600' : 'bg-rose-600'}`}
                      />
                    </div>
                  )}
                </li>
              );
            })}
            {metrics.member_positions.length === 0 && (
              <li className="py-8 text-center text-xs text-slate-600">
                {lang === 'vi' ? 'Chưa có thành viên nào.' : 'No members yet.'}
              </li>
            )}
          </ul>

          <div className="hidden md:block overflow-x-auto snap-x snap-mandatory">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-100/70 text-[11px] font-bold text-slate-600">
                  <th className="py-3 px-4 snap-start">{lang === 'vi' ? 'Thành viên' : 'Member'}</th>
                  <th className="py-3 px-3 text-right snap-start">{lang === 'vi' ? 'Đã đóng / Ứng' : 'Paid'}</th>
                  <th className="py-3 px-3 text-right snap-start">{lang === 'vi' ? 'Phần chi' : 'Share'}</th>
                  <th className="py-3 px-4 text-right snap-start">{lang === 'vi' ? 'Chênh lệch' : 'Balance'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/80 text-sm">
                {metrics.member_positions.map((pos) => {
                  const displayName = maskDisplayName(pos.display_name);
                  const memberObj = members.find((m) => m.id === pos.member_id);
                  const rawAvatarUrl = memberObj?.avatar_url;
                  const avatarUrl = rawAvatarUrl && /^https:\/\//i.test(rawAvatarUrl) ? rawAvatarUrl : '';
                  const barPct = Math.min(100, Math.round((Math.abs(pos.net_position) / maxAbsNet) * 100));
                  return (
                    <tr
                      key={pos.member_id}
                      onClick={() => workspace.mode !== 'PERSONAL' && onNavigate('members')}
                      className={`hover:bg-slate-50/80 transition-colors ${
                        workspace.mode !== 'PERSONAL' ? 'cursor-pointer' : ''
                      }`}
                    >
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2.5">
                          {avatarUrl ? (
                            <img
                              src={avatarUrl}
                              alt={displayName}
                              referrerPolicy="no-referrer"
                              className="w-8 h-8 rounded-xl border border-slate-200 object-cover shrink-0"
                            />
                          ) : (
                            <div
                              className={`w-8 h-8 rounded-xl border text-[11px] font-bold flex items-center justify-center shrink-0 ${getAvatarTone(pos.member_id)}`}
                            >
                              {getInitials(displayName)}
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-950 truncate">{displayName}</div>
                            <div className="text-[11px] text-slate-600 truncate">
                              {t.memberKinds[pos.member_kind]}
                              {pos.default_weight !== 1 && ` · ×${pos.default_weight}`}
                              {pos.sponsored_by_member_id &&
                                ` · ${lang === 'vi' ? 'Bảo lãnh' : 'Sponsored'}: ${memberName(pos.sponsored_by_member_id)}`}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-xs font-medium text-slate-800">
                        {formatCurrency(pos.contributions_paid + pos.p2p_expenses_paid, workspace.base_currency)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-xs font-medium text-slate-800">
                        {formatCurrency(pos.expense_shares + pos.unsettled_advances, workspace.base_currency)}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div
                          className={`font-mono tabular-nums font-bold text-sm ${
                            pos.net_position > 0
                              ? 'text-emerald-700'
                              : pos.net_position < 0
                                ? 'text-rose-700'
                                : 'text-slate-600'
                          }`}
                        >
                          {formatCurrency(pos.net_position, workspace.base_currency, true)}
                        </div>
                        {pos.net_position !== 0 && (
                          <div className="mt-1 h-1.5 w-16 ml-auto rounded-full bg-slate-200/85 overflow-hidden">
                            <div
                              style={{ width: `${Math.max(12, barPct)}%` }}
                              className={`h-full rounded-full ${
                                pos.net_position > 0 ? 'bg-emerald-600' : 'bg-rose-600'
                              }`}
                            />
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {metrics.member_positions.length === 0 && (
                  <tr>
                    <td colSpan={4} className="py-8 text-center text-xs text-slate-600">
                      {lang === 'vi' ? 'Chưa có thành viên nào.' : 'No members yet.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        {/* Recent Immutable Ledger Entries */}
        <section className="xl:col-span-5 app-surface rounded-3xl overflow-hidden flex flex-col">
          <div className="px-5 py-4 border-b border-slate-200/80 flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-950">
              {lang === 'vi' ? 'Giao dịch gần nhất' : 'Recent Transactions'}
            </h3>
            <button
              type="button"
              onClick={() => onNavigate('ledger')}
              className="text-xs font-bold text-brand hover:text-brand-hover inline-flex items-center gap-1"
            >
              <span>{lang === 'vi' ? 'Xem sổ thu chi' : 'View all'}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="divide-y divide-slate-200/80 flex-1">
            {recentTxs.map((tx) => {
              const isIn = tx.tx_type === 'CONTRIBUTION' || tx.tx_type === 'REFUND';
              const isTransfer = tx.tx_type === 'TRANSFER';
              const isRefund = tx.tx_type === 'REFUND';
              const fundLabel = funds.find((f) => f.id === tx.fund_id)?.name;
              return (
                <div
                  key={tx.id}
                  onClick={() => onNavigate('ledger')}
                  className="px-4 sm:px-5 py-3.5 flex items-start gap-3 hover:bg-slate-50/90 transition-colors cursor-pointer"
                >
                  <div
                    className={`w-9 h-9 mt-0.5 rounded-xl border flex items-center justify-center shrink-0 ${
                      isRefund
                        ? 'bg-amber-50 border-amber-300/80 text-amber-800'
                        : isTransfer
                          ? 'bg-sky-50 border-sky-300/80 text-brand'
                          : isIn
                            ? 'bg-emerald-50 border-emerald-300/80 text-emerald-800'
                            : 'bg-slate-100 border-slate-300/80 text-slate-800'
                    }`}
                  >
                    {isRefund ? (
                      <RotateCcw className="w-4 h-4" />
                    ) : isTransfer ? (
                      <ArrowLeftRight className="w-4 h-4" />
                    ) : isIn ? (
                      <ArrowDownLeft className="w-4 h-4" />
                    ) : (
                      <ArrowUpRight className="w-4 h-4" />
                    )}
                  </div>

                  <div className="flex-1 min-w-0 space-y-1">
                    <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-1 sm:gap-3">
                      <div className="text-sm font-semibold text-slate-950 break-words leading-snug">
                        {tx.title}
                      </div>
                      <div
                        className={`font-mono text-sm font-bold tabular-nums whitespace-nowrap shrink-0 ${
                          isIn ? 'text-emerald-700' : 'text-slate-900'
                        }`}
                      >
                        {isIn ? '+' : '-'}
                        {formatCurrency(tx.base_amount, workspace.base_currency)}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs sm:text-[11px] text-slate-600 leading-relaxed">
                      <span className="font-mono font-medium text-slate-700">#{tx.server_seq}</span>
                      <span className="text-slate-400" aria-hidden="true">·</span>
                      <span className="font-medium text-slate-700">{t.txTypes[tx.tx_type]}</span>
                      <span className="text-slate-400" aria-hidden="true">·</span>
                      <span className="break-words">{memberName(tx.payer_member_id)}</span>
                      {fundLabel && (
                        <>
                          <span className="text-slate-400" aria-hidden="true">·</span>
                          <span className="break-words text-slate-500">{fundLabel}</span>
                        </>
                      )}
                      <span className="text-slate-400" aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums whitespace-nowrap">
                        {formatDate(tx.occurred_at)}
                      </span>
                      {tx.original_currency !== workspace.base_currency && (
                        <>
                          <span className="text-slate-400" aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums text-slate-500 whitespace-nowrap">
                            {formatCurrency(tx.original_amount, tx.original_currency)}
                          </span>
                        </>
                      )}
                      {tx.status !== 'APPROVED' && (
                        <>
                          <span className="text-slate-400" aria-hidden="true">·</span>
                          <span
                            className={
                              tx.status === 'PENDING'
                                ? 'text-amber-700 font-semibold whitespace-nowrap'
                                : 'text-rose-600 font-semibold whitespace-nowrap'
                            }
                          >
                            {tx.status === 'PENDING'
                              ? lang === 'vi'
                                ? 'Chờ duyệt'
                                : 'Pending'
                              : lang === 'vi'
                                ? 'Từ chối'
                                : 'Rejected'}
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
            {recentTxs.length === 0 && (
              <div className="p-8 text-center space-y-3">
                <p className="text-sm text-slate-500">{t.common.emptyLedger}</p>
                <button
                  type="button"
                  onClick={onOpenComposer}
                  className="min-h-[44px] px-4 rounded-xl bg-brand text-white text-xs font-semibold hover:bg-brand-hover shadow-xs"
                >
                  {t.common.logFirstEntry}
                </button>
              </div>
            )}
          </div>
        </section>
      </div>

      {showQuickJoinModal && actorMember && (
        <QuickJoinQrModal
          workspace={workspace}
          activeMemberCount={activeMemberCount}
          actorMember={actorMember}
          lang={lang}
          onClose={() => setShowQuickJoinModal(false)}
          onPreviewJoinLink={(joinToken) => {
            setShowQuickJoinModal(false);
            onOpenJoinRoute?.(joinToken);
          }}
          onToast={onToast}
        />
      )}
    </div>
  );
};
