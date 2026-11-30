import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Plus,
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
  computeSettlementPlan,
  formatCurrency,
  formatDate,
  formatShortDate,
  getLocalTodayIso,
  maskDisplayName,
  toLocalDateKey,
} from '../core/ledgerMath.ts';
import { renderSettlementCardPng } from '../core/exportEngine.ts';
import { PlatformBridge } from '../core/platformBridge.ts';
import {
  createNewCycle,
  publishPublicCycleProjection,
} from '../services/ledgerService.ts';
import { useDict } from '../i18n/translations.ts';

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
  onOpenPublicRoute: (publicToken: string, claimToken?: string) => void;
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
  onSelectCycle,
  onToast,
}) => {
  const t = useDict(lang);
  const [syncingPublic, setSyncingPublic] = useState(false);
  const [sharingPng, setSharingPng] = useState(false);
  const [showNewCycle, setShowNewCycle] = useState(false);
  const [newCycleName, setNewCycleName] = useState('');
  const [newCycleCode, setNewCycleCode] = useState('');
  const [creatingCycle, setCreatingCycle] = useState(false);
  const [activeBarDay, setActiveBarDay] = useState<string | null>(null);
  const chartScrollRef = useRef<HTMLDivElement | null>(null);
  const barRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const todayIso = getLocalTodayIso();

  const metrics = computeCycleMetrics(cycle, members, transactions);
  const invariantOk = metrics.invariant_diff === 0;

  const cycleTxs = useMemo(
    () => transactions.filter((tx) => !cycle || tx.cycle_id === cycle.id),
    [transactions, cycle],
  );
  const recentTxs = useMemo(() => cycleTxs.slice(0, 6), [cycleTxs]);

  // Daily Cashflow Pulse bars across the cycle (always includes today for open cycles so users see current position)
  const cashflowSeries = useMemo(() => {
    const byDay = new Map<string, { day: string; inflow: number; outflow: number }>();
    for (const tx of cycleTxs) {
      if (tx.status !== 'APPROVED') continue;
      if (tx.tx_type === 'TRANSFER') continue;
      const day = toLocalDateKey(tx.occurred_at);
      if (!day) continue;
      const entry = byDay.get(day) || { day, inflow: 0, outflow: 0 };
      if (tx.tx_type === 'CONTRIBUTION' || tx.tx_type === 'REFUND') {
        entry.inflow += tx.base_amount;
      } else {
        entry.outflow += tx.base_amount;
      }
      byDay.set(day, entry);
    }
    if (byDay.size > 0 && (!cycle || cycle.status === 'OPEN') && !byDay.has(todayIso)) {
      byDay.set(todayIso, { day: todayIso, inflow: 0, outflow: 0 });
    }
    const list = Array.from(byDay.values()).sort((a, b) => a.day.localeCompare(b.day));
    const maxVal = Math.max(
      1,
      ...list.map((d) => Math.max(d.inflow, d.outflow)),
    );
    return { list, maxVal };
  }, [cycleTxs, cycle, todayIso]);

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

  const publicUrl = cycle ? `${window.location.origin}/p/${cycle.public_token}` : '';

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

  const handleShareZaloCard = async () => {
    if (!cycle) return;
    setSharingPng(true);
    try {
      await publishPublicCycleProjection({
        workspace,
        cycle,
        members,
        accounts,
        transactions,
        contributionRequests,
      });
      const bankAcc = accounts.find((a) => a.account_type === 'BANK') || accounts[0];
      const plan = computeSettlementPlan({
        positions: metrics.member_positions,
        poolBalance: metrics.pool_balance,
        algorithm: cycle.settlement_mode === 'P2P_ONLY' ? 'P2P_MIN_TRANSFERS' : 'POOL_SETTLEMENT',
        billingMode: 'SEPARATE',
      });
      const blob = await renderSettlementCardPng({
        workspaceName: workspace.name,
        cycleName: cycle.name,
        cycleCode: cycle.code,
        cycleStatus: cycle.status,
        currency: workspace.base_currency,
        poolBalance: metrics.pool_balance,
        totalExpenses: metrics.total_expenses,
        members: metrics.member_positions.map((p) => ({ name: p.display_name, net: p.net_position })),
        transfers: plan.map((tr) => ({
          from: memberName(tr.from_member_id),
          to: memberName(tr.to_member_id),
          amount: tr.amount,
        })),
        vietQr: bankAcc
          ? {
              bankBin: bankAcc.bank_bin,
              bankName: bankAcc.bank_name,
              accountNumber: bankAcc.account_number,
              accountHolder: bankAcc.account_holder,
              purpose: `${cycle.code} QUY`,
            }
          : undefined,
      });
      const res = await PlatformBridge.shareContent({
        title: `${workspace.name} · ${cycle.name}`,
        text: `${workspace.name} — ${cycle.name}\nQuỹ chung: ${formatCurrency(metrics.pool_balance, workspace.base_currency)} | Tổng chi: ${formatCurrency(metrics.total_expenses, workspace.base_currency)}\nXem chi tiết & VietQR:`,
        url: publicUrl,
        fileBlob: blob,
        filename: `TongKet_${cycle.code}.png`,
      });
      onToast(
        res.method === 'fallback'
          ? lang === 'vi'
            ? 'Đã tải ảnh PNG & chép tin nhắn Zalo vào bộ nhớ tạm.'
            : 'Downloaded PNG card & copied summary link.'
          : lang === 'vi'
            ? 'Đã mở hộp thoại chia sẻ hệ thống.'
            : 'Opened system share sheet.',
      );
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setSharingPng(false);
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
        <div className="lg:col-span-7 min-w-0 hero-obsidian text-white rounded-3xl p-5 sm:p-6 flex flex-col justify-between gap-4 relative overflow-hidden">
          <div className="space-y-4">
            {/* Header row: Prominent Fund Name + Metadata on left, Balance Check badge on right */}
            <div className="flex items-start justify-between gap-3 flex-wrap">
              <div className="space-y-1 min-w-0">
                <h2 className="text-xl sm:text-2xl font-extrabold tracking-tight text-white truncate">
                  {workspace.name}
                </h2>
                <div className="flex items-center gap-2 flex-wrap text-xs text-sky-100/85">
                  <span className="font-semibold text-sky-50">{t.modes[workspace.mode]}</span>
                  <span aria-hidden="true" className="text-sky-200/50">·</span>
                  <span className="font-mono">{workspace.base_currency}</span>
                  {cycle && (
                    <>
                      <span aria-hidden="true" className="text-sky-200/50">·</span>
                      <span className="font-mono">{cycle.code}</span>
                      <span aria-hidden="true" className="text-sky-200/50">·</span>
                      <span
                        className={
                          cycle.status === 'OPEN'
                            ? 'text-emerald-200 font-semibold'
                            : cycle.status === 'SETTLING'
                              ? 'text-amber-200 font-semibold'
                              : 'text-sky-100/75 font-semibold'
                        }
                      >
                        {t.cycleStatuses[cycle.status]}
                      </span>
                    </>
                  )}
                </div>
              </div>

              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/10 border border-white/15 text-xs font-medium shrink-0">
                {invariantOk ? (
                  <>
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-200" />
                    <span className="text-emerald-100">
                      {lang === 'vi' ? 'Số liệu khớp 100%' : 'Balanced 100%'}
                    </span>
                  </>
                ) : (
                  <>
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-200" />
                    <span className="text-amber-100 font-mono">
                      {lang === 'vi' ? 'Lệch' : 'Diff'} {formatCurrency(metrics.invariant_diff, workspace.base_currency)}
                    </span>
                  </>
                )}
              </div>
            </div>

            {/* Active Cycle Title & Hero Balance */}
            <div className="space-y-1">
              <div className="text-xs font-medium text-sky-100/85">
                {cycle ? cycle.name : workspace.name} — {lang === 'vi' ? 'Số dư Quỹ chung' : 'Shared Pool Balance'}
              </div>
              <div
                className={`text-3xl sm:text-4xl font-bold font-mono tabular-nums tracking-tight ${
                  metrics.pool_balance >= 0 ? 'text-white' : 'text-rose-200'
                }`}
              >
                {formatCurrency(metrics.pool_balance, workspace.base_currency)}
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-sky-100/80 font-mono tabular-nums pt-0.5">
                <span>
                  {lang === 'vi' ? 'Đầu kỳ' : 'Opening'}: {formatCurrency(metrics.opening_pool_balance, workspace.base_currency)}
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  {lang === 'vi' ? 'Tổng chênh lệch' : 'Net sum'}: {formatCurrency(metrics.sum_net_positions, workspace.base_currency)}
                </span>
              </div>
            </div>

            {/* Inflow vs Outflow Proportion Meter */}
            <div className="space-y-1.5 pt-1">
              <div className="flex items-center justify-between text-[11px] text-sky-100/90">
                <span>
                  {lang === 'vi' ? 'Tỷ trọng Thu / Chi kỳ này' : 'Cycle Inflow / Outflow Ratio'}
                </span>
                <span className="font-mono tabular-nums">
                  <span className="text-emerald-200 font-semibold">{inflowSharePct}%</span>
                  <span className="text-sky-200/60 mx-1">/</span>
                  <span className="text-white/90">{100 - inflowSharePct}%</span>
                </span>
              </div>
              <div className="h-2 w-full rounded-full bg-white/20 overflow-hidden flex">
                <motion.div
                  initial={{ width: 0 }}
                  animate={{ width: `${inflowSharePct}%` }}
                  transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
                  className="h-full bg-[#38E378] rounded-l-full"
                />
                <div className="h-full flex-1 bg-white/25" />
              </div>
            </div>
          </div>

          {/* Action Row inside Hero */}
          <div className="grid grid-cols-2 sm:flex sm:flex-wrap sm:items-center sm:justify-between gap-2 pt-3 border-t border-white/15">
            {cycle && workspace.mode !== 'PERSONAL' && (
              <>
                <button
                  type="button"
                  onClick={handleShareZaloCard}
                  disabled={sharingPng}
                  className="min-h-[38px] px-3 rounded-xl bg-white/15 hover:bg-white/22 border border-white/20 text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <Share2 className="w-3.5 h-3.5 text-emerald-200 shrink-0" />
                  <span>{sharingPng ? '...' : lang === 'vi' ? 'Chia sẻ ảnh' : 'Share PNG'}</span>
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await handlePublishPublic(false);
                    onOpenPublicRoute(cycle.public_token);
                  }}
                  disabled={syncingPublic}
                  className="min-h-[38px] px-3 rounded-xl bg-white/15 hover:bg-white/22 border border-white/20 text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <ExternalLink className="w-3.5 h-3.5 text-sky-100 shrink-0" />
                  <span className="truncate">{t.common.publicLink}</span>
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await handlePublishPublic(false);
                    await PlatformBridge.copyText(publicUrl);
                    onToast(lang === 'vi' ? 'Đã chép link trang chia sẻ (dán gửi vào nhóm chat).' : 'Copied public share link.');
                  }}
                  className="min-h-[38px] px-3 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-xs font-medium text-white inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
                  title={publicUrl}
                >
                  <Copy className="w-3.5 h-3.5 shrink-0" />
                  <span>{lang === 'vi' ? 'Chép link' : 'Copy'}</span>
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => setShowNewCycle((v) => !v)}
              className={`min-h-[38px] px-3 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-xs font-medium text-white inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 sm:ml-auto ${
                !cycle || workspace.mode === 'PERSONAL' ? 'col-span-2 sm:col-span-1' : ''
              }`}
            >
              <Plus className="w-3.5 h-3.5 shrink-0" />
              <span>{lang === 'vi' ? 'Kỳ mới' : 'New Cycle'}</span>
            </button>
          </div>
        </div>

        {/* Right: Cashflow Pulse Chart & Fund Budget Health */}
        <div
          data-chart="true"
          className="analytical-chart lg:col-span-5 min-w-0 app-surface rounded-3xl p-4 sm:p-5 flex flex-col justify-between gap-4 overflow-hidden"
        >
          {/* Interactive Daily Cashflow Bars */}
          <div className="space-y-3 min-w-0">
            <div className="flex items-start justify-between gap-2 flex-wrap">
              <div className="min-w-0 flex-1 space-y-0.5">
                <h3 className="text-sm font-bold text-slate-900">
                  {lang === 'vi' ? 'Nhịp dòng tiền trong kỳ' : 'Cycle Cashflow Pulse'}
                </h3>
                <div className="text-xs text-slate-500">
                  {inspectedDay ? (
                    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 font-mono tabular-nums text-[11px] sm:text-xs">
                      <span className={`shrink-0 ${inspectedDay.day === todayIso ? 'text-brand font-semibold' : ''}`}>
                        {inspectedDay.day === todayIso
                          ? `${lang === 'vi' ? 'Hôm nay' : 'Today'} · ${formatDate(inspectedDay.day)}`
                          : formatDate(inspectedDay.day)}
                      </span>
                      <span aria-hidden="true" className="text-slate-300">·</span>
                      <span className="text-emerald-700 font-semibold whitespace-nowrap">
                        +{formatCurrency(inspectedDay.inflow, workspace.base_currency)}
                      </span>
                      <span aria-hidden="true" className="text-slate-300">/</span>
                      <span className="text-slate-700 font-semibold whitespace-nowrap">
                        -{formatCurrency(inspectedDay.outflow, workspace.base_currency)}
                      </span>
                    </div>
                  ) : lang === 'vi' ? (
                    'Chưa có biến động đã duyệt trong kỳ'
                  ) : (
                    'No approved entries yet'
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2 text-[11px] text-slate-500 shrink-0 pt-0.5">
                {hasTodayInChart && inspectedDay?.day !== todayIso && (
                  <button
                    type="button"
                    onClick={() => {
                      setActiveBarDay(todayIso);
                      scrollToDay(todayIso, 'smooth');
                    }}
                    className="px-2 py-0.5 rounded-lg bg-brand/10 text-brand hover:bg-brand/15 font-semibold transition-colors"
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

            {cashflowSeries.list.length > 0 ? (
              <div
                ref={chartScrollRef}
                className="relative w-full max-w-full flex overflow-x-auto snap-x snap-mandatory items-end gap-1.5 sm:gap-2 pt-2 pb-1.5"
              >
                {cashflowSeries.list.map((d) => {
                  const inH = Math.max(6, Math.round((d.inflow / cashflowSeries.maxVal) * 76));
                  const outH = Math.max(6, Math.round((d.outflow / cashflowSeries.maxVal) * 76));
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
                      className={`min-w-[58px] flex-1 shrink-0 snap-center flex flex-col items-center gap-1.5 rounded-xl py-1.5 px-1 transition-colors ${
                        isSelected
                          ? isToday
                            ? 'bg-brand/10 ring-1 ring-brand/25'
                            : 'bg-slate-100/90'
                          : isToday
                            ? 'bg-brand/5 hover:bg-brand/10'
                            : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="w-full h-[78px] flex items-end justify-center gap-1">
                        <motion.div
                          initial={{ scaleY: 0 }}
                          animate={{ scaleY: 1 }}
                          transition={{ duration: 0.32, ease: [0.16, 1, 0.3, 1] }}
                          style={{ height: d.inflow > 0 ? `${inH}px` : '4px', transformOrigin: 'bottom' }}
                          className={`w-2.5 max-w-[42%] rounded-t-md ${
                            d.inflow > 0 ? 'bg-emerald-500' : 'bg-slate-200'
                          }`}
                        />
                        <motion.div
                          initial={{ scaleY: 0 }}
                          animate={{ scaleY: 1 }}
                          transition={{ duration: 0.36, ease: [0.16, 1, 0.3, 1] }}
                          style={{ height: d.outflow > 0 ? `${outH}px` : '4px', transformOrigin: 'bottom' }}
                          className={`w-2.5 max-w-[42%] rounded-t-md ${
                            d.outflow > 0 ? 'bg-brand' : 'bg-slate-200'
                          }`}
                        />
                      </div>
                      <span
                        className={`inline-flex items-center gap-1 text-[10.5px] leading-none font-mono tabular-nums whitespace-nowrap ${
                          isToday ? 'text-brand font-bold' : 'text-slate-500'
                        }`}
                      >
                        {isToday && <span className="w-1.5 h-1.5 rounded-full bg-brand shrink-0" />}
                        {formatShortDate(d.day)}
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="h-24 rounded-2xl bg-slate-50/80 border border-dashed border-slate-200 flex items-center justify-center text-xs text-slate-400 px-3 text-center">
                {lang === 'vi' ? 'Ghi nhận giao dịch để xem biểu đồ dòng tiền' : 'Log transactions to visualize cashflow'}
              </div>
            )}
          </div>

          {/* Top Funds Utilization Snapshot */}
          <div className="pt-3.5 border-t border-slate-100 space-y-2.5 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5 min-w-0">
                <Wallet className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span className="truncate">{lang === 'vi' ? 'Sức khỏe các Quỹ mục đích' : 'Purpose Funds Health'}</span>
              </span>
              <button
                type="button"
                onClick={() => onNavigate('funds')}
                className="text-[11px] font-semibold text-emerald-700 hover:text-emerald-800 shrink-0"
              >
                {lang === 'vi' ? 'Xem tất cả' : 'View all'}
              </button>
            </div>
            {fundHealth.length > 0 ? (
              <div className="space-y-2">
                {fundHealth.map(({ fund, stat, pct }) => (
                  <div key={fund.id} className="space-y-1">
                    <div className="flex items-center justify-between text-xs gap-2">
                      <span className="font-medium text-slate-700 truncate">{fund.name}</span>
                      <span className="font-mono tabular-nums text-slate-900 font-semibold shrink-0">
                        {formatCurrency(stat.balance, workspace.base_currency)}
                        {fund.budget_cap > 0 && (
                          <span className="text-[11px] text-slate-400 font-normal ml-1">
                            ({pct}%)
                          </span>
                        )}
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                      <motion.div
                        initial={{ width: 0 }}
                        animate={{ width: `${fund.budget_cap > 0 ? Math.max(4, pct) : stat.balance > 0 ? 100 : 12}%` }}
                        transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
                        className={`h-full rounded-full ${
                          fund.budget_cap > 0
                            ? pct >= 90
                              ? 'bg-rose-500'
                              : pct >= 75
                                ? 'bg-amber-500'
                                : 'bg-emerald-500'
                            : stat.balance >= 0
                              ? 'bg-emerald-500/75'
                              : 'bg-rose-500'
                        }`}
                      />
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-slate-400">
                {lang === 'vi' ? 'Chưa có quỹ mục đích.' : 'No funds configured.'}
              </p>
            )}
          </div>
        </div>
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
        <div className="app-surface rounded-2xl p-4 flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-2xl bg-emerald-50 border border-emerald-200/70 text-emerald-700 flex items-center justify-center shrink-0">
            <ArrowDownLeft className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="text-xs font-medium text-slate-500">
              {lang === 'vi' ? 'Tổng Thu / Đóng quỹ' : 'Total Contributions'}
            </div>
            <div className="text-xl font-bold font-mono tabular-nums tracking-tight text-slate-900 truncate">
              {formatCurrency(metrics.total_contributions, workspace.base_currency)}
            </div>
            <div className="text-[11px] text-slate-500">
              {lang === 'vi' ? 'Khoản thu đã xác nhận' : 'Confirmed inflows'}
            </div>
          </div>
        </div>

        <div className="app-surface rounded-2xl p-4 flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-2xl bg-slate-100 border border-slate-200/80 text-slate-800 flex items-center justify-center shrink-0">
            <ArrowUpRight className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="text-xs font-medium text-slate-500">
              {lang === 'vi' ? 'Tổng Chi tiêu' : 'Total Expenses'}
            </div>
            <div className="text-xl font-bold font-mono tabular-nums tracking-tight text-slate-900 truncate">
              {formatCurrency(metrics.total_expenses, workspace.base_currency)}
            </div>
            <div className="text-[11px] text-slate-500 truncate">
              {metrics.total_advances_outstanding > 0
                ? `${lang === 'vi' ? 'Tạm ứng chưa hoàn' : 'Open advances'}: ${formatCurrency(metrics.total_advances_outstanding, workspace.base_currency)}`
                : lang === 'vi'
                  ? 'Chi tiêu thực tế trong kỳ'
                  : 'Actual cycle expenses'}
            </div>
          </div>
        </div>

        <button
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
          className="app-surface rounded-2xl p-4 flex items-center justify-between gap-3 text-left hover:border-slate-300 group"
        >
          <div className="flex items-center gap-3.5 min-w-0">
            <div
              className={`w-11 h-11 rounded-2xl border flex items-center justify-center shrink-0 ${
                metrics.pending_txs.length > 0
                  ? 'bg-amber-50 border-amber-200/80 text-amber-700'
                  : 'bg-sky-50 border-sky-200/80 text-sky-700'
              }`}
            >
              {metrics.pending_txs.length > 0 ? (
                <Clock className="w-5 h-5" />
              ) : (
                <CheckCircle2 className="w-5 h-5" />
              )}
            </div>
            <div className="min-w-0">
              <div className="text-xs font-medium text-slate-500">
                {lang === 'vi' ? 'Cần duyệt & Tạm ứng' : 'Approvals & Advances'}
              </div>
              <div className="text-lg font-bold text-slate-900 truncate">
                {metrics.pending_txs.length > 0
                  ? lang === 'vi'
                    ? `${metrics.pending_txs.length} phiếu chờ duyệt`
                    : `${metrics.pending_txs.length} pending`
                  : lang === 'vi'
                    ? 'Sổ sách sẵn sàng'
                    : 'All caught up'}
              </div>
              <div className="text-[11px] text-slate-500 truncate">
                {lang === 'vi'
                  ? `${metrics.unsettled_advance_txs.length} tạm ứng · ${cycleTxs.length} giao dịch`
                  : `${metrics.unsettled_advance_txs.length} advances · ${cycleTxs.length} entries`}
              </div>
            </div>
          </div>
          <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-slate-900 group-hover:translate-x-0.5 transition-transform shrink-0" />
        </button>
      </section>

      {/* Main 2-column grid: Member Net Positions + Recent Ledger */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Member Net Positions Table */}
        <section data-table="true" className="xl:col-span-7 min-w-0 app-surface rounded-3xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                {lang === 'vi' ? 'Công nợ & Chênh lệch thành viên' : 'Member Balances'}
              </h3>
              <p className="text-xs text-slate-500">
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
          <ul className="md:hidden divide-y divide-slate-100">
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
                      <div className="font-semibold text-slate-900 truncate">{displayName}</div>
                      <div className="text-xs text-slate-500 truncate">
                        {t.memberKinds[pos.member_kind]}
                        {pos.default_weight !== 1 && ` · ×${pos.default_weight}`}
                        {pos.sponsored_by_member_id &&
                          ` · ${lang === 'vi' ? 'Bảo lãnh' : 'Sponsored'}: ${memberName(pos.sponsored_by_member_id)}`}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div
                        className={`font-mono tabular-nums font-bold text-base whitespace-nowrap ${
                          isPositive ? 'text-emerald-700' : isNegative ? 'text-rose-600' : 'text-slate-500'
                        }`}
                      >
                        {formatCurrency(pos.net_position, workspace.base_currency, true)}
                      </div>
                      <div
                        className={`text-[11px] font-semibold ${
                          isPositive ? 'text-emerald-600' : isNegative ? 'text-rose-500' : 'text-slate-400'
                        }`}
                      >
                        {statusLabel}
                      </div>
                    </div>
                  </div>

                  <div className="mt-2.5 pl-[52px] flex items-center gap-3">
                    <div className="flex-1 min-w-0 grid grid-cols-2 gap-2 text-xs">
                      <div className="rounded-lg bg-slate-50 px-2.5 py-1.5 min-w-0">
                        <div className="text-[11px] text-slate-500">
                          {lang === 'vi' ? 'Đã đóng / Ứng' : 'Paid'}
                        </div>
                        <div className="font-mono tabular-nums font-semibold text-slate-800 truncate">
                          {formatCurrency(paid, workspace.base_currency)}
                        </div>
                      </div>
                      <div className="rounded-lg bg-slate-50 px-2.5 py-1.5 min-w-0">
                        <div className="text-[11px] text-slate-500">
                          {lang === 'vi' ? 'Phần chi' : 'Share'}
                        </div>
                        <div className="font-mono tabular-nums font-semibold text-slate-800 truncate">
                          {formatCurrency(share, workspace.base_currency)}
                        </div>
                      </div>
                    </div>
                  </div>
                  {pos.net_position !== 0 && (
                    <div className="mt-2 ml-[52px] h-1 rounded-full bg-slate-100 overflow-hidden">
                      <div
                        style={{ width: `${Math.max(8, barPct)}%` }}
                        className={`h-full rounded-full ${isPositive ? 'bg-emerald-500' : 'bg-rose-500'}`}
                      />
                    </div>
                  )}
                </li>
              );
            })}
            {metrics.member_positions.length === 0 && (
              <li className="py-8 text-center text-xs text-slate-500">
                {lang === 'vi' ? 'Chưa có thành viên nào.' : 'No members yet.'}
              </li>
            )}
          </ul>

          <div className="hidden md:block overflow-x-auto snap-x snap-mandatory">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-100 bg-slate-50/60 text-[11px] font-semibold text-slate-500">
                  <th className="py-3 px-4 snap-start">{lang === 'vi' ? 'Thành viên' : 'Member'}</th>
                  <th className="py-3 px-3 text-right snap-start">{lang === 'vi' ? 'Đã đóng / Ứng' : 'Paid'}</th>
                  <th className="py-3 px-3 text-right snap-start">{lang === 'vi' ? 'Phần chi' : 'Share'}</th>
                  <th className="py-3 px-4 text-right snap-start">{lang === 'vi' ? 'Chênh lệch' : 'Balance'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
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
                            <div className="font-semibold text-slate-900 truncate">{displayName}</div>
                            <div className="text-[11px] text-slate-500 truncate">
                              {t.memberKinds[pos.member_kind]}
                              {pos.default_weight !== 1 && ` · ×${pos.default_weight}`}
                              {pos.sponsored_by_member_id &&
                                ` · ${lang === 'vi' ? 'Bảo lãnh' : 'Sponsored'}: ${memberName(pos.sponsored_by_member_id)}`}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-xs text-slate-700">
                        {formatCurrency(pos.contributions_paid + pos.p2p_expenses_paid, workspace.base_currency)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-xs text-slate-700">
                        {formatCurrency(pos.expense_shares + pos.unsettled_advances, workspace.base_currency)}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div
                          className={`font-mono tabular-nums font-semibold text-sm ${
                            pos.net_position > 0
                              ? 'text-emerald-700'
                              : pos.net_position < 0
                                ? 'text-rose-600'
                                : 'text-slate-500'
                          }`}
                        >
                          {formatCurrency(pos.net_position, workspace.base_currency, true)}
                        </div>
                        {pos.net_position !== 0 && (
                          <div className="mt-1 h-1 w-16 ml-auto rounded-full bg-slate-100 overflow-hidden">
                            <div
                              style={{ width: `${Math.max(12, barPct)}%` }}
                              className={`h-full rounded-full ${
                                pos.net_position > 0 ? 'bg-emerald-500' : 'bg-rose-500'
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
                    <td colSpan={4} className="py-8 text-center text-xs text-slate-500">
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
          <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900">
              {lang === 'vi' ? 'Giao dịch gần nhất' : 'Recent Transactions'}
            </h3>
            <button
              type="button"
              onClick={() => onNavigate('ledger')}
              className="text-xs font-semibold text-emerald-700 hover:text-emerald-800 inline-flex items-center gap-1"
            >
              <span>{lang === 'vi' ? 'Xem sổ thu chi' : 'View all'}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="divide-y divide-slate-100 flex-1">
            {recentTxs.map((tx) => {
              const isIn = tx.tx_type === 'CONTRIBUTION' || tx.tx_type === 'REFUND';
              const isTransfer = tx.tx_type === 'TRANSFER';
              const isRefund = tx.tx_type === 'REFUND';
              return (
                <div
                  key={tx.id}
                  onClick={() => onNavigate('ledger')}
                  className="px-5 py-3.5 flex items-center justify-between gap-3 hover:bg-slate-50/80 transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${
                        isRefund
                          ? 'bg-amber-50 border-amber-200/80 text-amber-700'
                          : isTransfer
                            ? 'bg-sky-50 border-sky-200/80 text-sky-700'
                            : isIn
                              ? 'bg-emerald-50 border-emerald-200/80 text-emerald-700'
                              : 'bg-slate-100 border-slate-200/80 text-slate-700'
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
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-slate-900 truncate">{tx.title}</div>
                      <div className="flex items-center gap-1.5 text-[11px] text-slate-500 truncate mt-0.5">
                        <span className="font-mono">#{tx.server_seq}</span>
                        <span>·</span>
                        <span className="truncate">{memberName(tx.payer_member_id)}</span>
                        <span>·</span>
                        <span className="font-mono tabular-nums">{formatDate(tx.occurred_at)}</span>
                        {tx.status !== 'APPROVED' && (
                          <>
                            <span>·</span>
                            <span
                              className={
                                tx.status === 'PENDING'
                                  ? 'text-amber-700 font-semibold'
                                  : 'text-rose-600 font-semibold'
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
                  <div
                    className={`font-mono text-sm font-bold tabular-nums shrink-0 ${
                      isIn ? 'text-emerald-700' : 'text-slate-900'
                    }`}
                  >
                    {isIn ? '+' : '-'}
                    {formatCurrency(tx.base_amount, workspace.base_currency)}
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
    </div>
  );
};
