import React, { useEffect, useMemo, useState } from 'react';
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
  SettlementItem,
  SYSTEM_POOL_ID,
  Workspace,
  WorkspaceMember,
} from '../types/ledger.ts';
import {
  computeCycleMetrics,
  computeFundAndAccountBalances,
  formatCurrency,
  formatDate,
  generateCycleCodeFromName,
  getLocalTodayIso,
  maskDisplayName,
  toLocalDateKey,
} from '../core/ledgerMath.ts';
import { createNewCycle } from '../services/ledger/cycleAndSettlementService.ts';
import { publishPublicCycleProjection } from '../services/ledger/offlineAndSharingService.ts';
import { useDict } from '../i18n/translations.ts';
import { QuickJoinQrModal } from '../components/QuickJoinQrModal.tsx';
import { CashflowDayPoint, CashflowPulseChart } from '../components/CashflowPulseChart.tsx';

interface OverviewViewProps {
  workspace: Workspace;
  cycle: Cycle | undefined;
  members: WorkspaceMember[];
  funds: Fund[];
  accounts: PaymentAccount[];
  transactions: LedgerTransaction[];
  contributionRequests: ContributionRequest[];
  settlementItems?: SettlementItem[];
  actorMember: WorkspaceMember | undefined;
  lang: Lang;
  onOpenComposer: () => void;
  onNavigate: (tab: ActiveNavTab) => void;
  onOpenPublicRoute: (publicToken: string, claimToken?: string, memberId?: string) => void;
  onOpenJoinRoute?: (joinToken: string) => void;
  onOpenShareSheet?: (opts?: { scenario?: 'summary' | 'reminder' | 'member'; memberId?: string }) => void;
  onSelectCycle: (cycleId: string) => void;
  onToast: (msg: string) => void;
  privacyVersion?: string;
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

export const OverviewView: React.FC<OverviewViewProps> = React.memo(({
  workspace,
  cycle,
  members,
  funds,
  accounts,
  transactions,
  contributionRequests,
  settlementItems,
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
  const [creatingCycle, setCreatingCycle] = useState(false);
  const autoNewCycleCode = useMemo(
    () => generateCycleCodeFromName(newCycleName, cycle ? [cycle.code] : []),
    [newCycleName, cycle],
  );
  const [activeBarDay, setActiveBarDay] = useState<string | null>(null);
  const todayIso = getLocalTodayIso();

  const isAdmin = actorMember?.base_role === 'OWNER' || actorMember?.base_role === 'ADMIN';
  const canOpenQuickJoin = Boolean(
    workspace.mode !== 'PERSONAL' &&
      actorMember &&
      !workspace.archived &&
      (isAdmin || Boolean(workspace.join_token)),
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
        if (tx.transfer_tag === 'CARRY_OVER_OUT' && tx.parent_transaction_id) {
          if (cycle || approvedById.get(tx.parent_transaction_id)?.title.startsWith('Chi quyết toán')) {
            dIn = tx.base_amount;
          } else {
            continue;
          }
        } else if (tx.transfer_tag === 'CARRY_OVER_OUT' && (cycle || tx.title.startsWith('Chi quyết toán'))) {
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
    let runningBalance = metrics.opening_pool_balance;
    const list: CashflowDayPoint[] = Array.from(byDay.values())
      .sort((a, b) => a.day.localeCompare(b.day))
      .map((entry) => {
        runningBalance += entry.inflow - entry.outflow;
        return { ...entry, balanceAfter: runningBalance };
      });
    return { list };
  }, [cycleTxs, cycle, metrics.opening_pool_balance]);

  const defaultTargetDay = useMemo(() => {
    const { list } = cashflowSeries;
    if (list.length === 0) return null;
    if (list.some((d) => d.day === todayIso)) return todayIso;
    const pastOrToday = list.filter((d) => d.day <= todayIso);
    if (pastOrToday.length > 0) return pastOrToday[pastOrToday.length - 1].day;
    return list[0].day;
  }, [cashflowSeries, todayIso]);

  useEffect(() => {
    setActiveBarDay(defaultTargetDay);
  }, [workspace.id, cycle?.id, defaultTargetDay]);

  const isPersonal = workspace.mode === 'PERSONAL';
  const isOrg = workspace.mode === 'ORGANIZATION';

  const txTypeLabel = (txType: LedgerTransaction['tx_type']): string => {
    if (isPersonal && txType === 'CONTRIBUTION') {
      return lang === 'vi' ? 'Thu nhập' : 'Income';
    }
    if (isOrg && txType === 'CONTRIBUTION') {
      return lang === 'vi' ? 'Thu ngân sách' : 'Budget Inflow';
    }
    return t.txTypes[txType];
  };

  // Top funds utilization snapshot (cumulative fund balance across all cycles + current cycle cap usage)
  const { fundHealth, personalFundRows, personalAccountRows } = useMemo(() => {
    const { fundBalances: allFundBalances, accountBalances: allAccountBalances } =
      computeFundAndAccountBalances(funds, accounts, transactions);
    const { fundBalances: cycleFundBalances } = computeFundAndAccountBalances(funds, accounts, cycleTxs);
    const activeFunds = funds.filter((f) => f.is_active);
    const health = activeFunds.slice(0, 3).map((f) => {
      const stat = allFundBalances.get(f.id) || { inflow: 0, outflow: 0, balance: 0 };
      const cycleOutflow = cycleFundBalances.get(f.id)?.outflow || 0;
      const pct = f.budget_cap > 0 ? Math.min(100, Math.round((cycleOutflow / f.budget_cap) * 100)) : 0;
      return { fund: f, stat, pct };
    });
    const fundRows = activeFunds.map((f) => {
      const cum = allFundBalances.get(f.id) || { inflow: 0, outflow: 0, balance: 0 };
      const cyc = cycleFundBalances.get(f.id) || { inflow: 0, outflow: 0, balance: 0 };
      return { fund: f, cumulativeBalance: cum.balance, cycleInflow: cyc.inflow, cycleOutflow: cyc.outflow };
    });
    const accRows = accounts.map((a) => ({
      account: a,
      balance: allAccountBalances.get(a.id) ?? a.opening_balance,
    }));
    return { fundHealth: health, personalFundRows: fundRows, personalAccountRows: accRows };
  }, [funds, accounts, transactions, cycleTxs]);

  const personalNetCashflow = metrics.total_contributions - metrics.total_expenses;
  const personalSavingsRate =
    metrics.total_contributions > 0
      ? Math.round((personalNetCashflow / metrics.total_contributions) * 100)
      : null;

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
    if (!isAdmin) return;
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
        settlementItems,
        privacyMasked: nextMask,
        persistCyclePrivacy: Boolean(togglePrivacy),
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
        code: autoNewCycleCode,
        settlementMode: workspace.default_settlement_mode,
        rolloverMode: workspace.default_rollover_mode,
        actor: actorMember,
      });
      onSelectCycle(created.id);
      setNewCycleName('');
      setShowNewCycle(false);
      onToast(lang === 'vi' ? `Đã tạo kỳ mới: ${created.name}` : `Created cycle: ${created.name}`);
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setCreatingCycle(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* HERO 2-COLUMN SPLIT: Obsidian Balance Anchor + Cashflow Pulse & Fund Health */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Left: Contextual Mode Focal Balance Card */}
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
          className={`lg:col-span-7 min-w-0 text-white rounded-3xl p-5 sm:p-6 flex flex-col justify-between gap-4 relative overflow-hidden ${
            isPersonal
              ? 'hero-mode-personal'
              : isOrg
                ? 'hero-mode-org'
                : 'hero-mode-group'
          }`}
        >
          <div className="space-y-4">
            {/* Header row: Prominent Fund Name + Metadata on left, Balance Check badge on right */}
            <div className="flex items-start justify-between gap-3 flex-wrap">
              <div className="space-y-1.5 min-w-0">
                <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-white break-words leading-tight">
                  {workspace.name}
                </h2>
                <div className={`flex items-center gap-2 flex-wrap text-xs ${isOrg ? 'text-[#EEDFC7]' : 'text-slate-200'}`}>
                  <span
                    className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-[11px] font-semibold ${
                      isPersonal
                        ? 'bg-violet-300/20 border-violet-200/35 text-violet-100'
                        : isOrg
                          ? 'bg-[#EEDFC7]/16 border-[#EEDFC7]/35 text-[#EEDFC7]'
                          : 'bg-sky-300/20 border-sky-200/35 text-sky-100'
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        isPersonal ? 'bg-violet-300' : isOrg ? 'bg-[#CE7F20] ring-1 ring-[#EEDFC7]/60' : 'bg-sky-200'
                      }`}
                    />
                    {t.modes[workspace.mode]}
                  </span>
                  <span aria-hidden="true" className="text-white/40">·</span>
                  <span className={`font-mono ${isOrg ? 'text-[#EEDFC7]' : 'text-slate-100'}`}>{workspace.base_currency}</span>
                  {cycle && (
                    <>
                      <span aria-hidden="true" className="text-white/40">·</span>
                      <span className={`font-mono ${isOrg ? 'text-[#EEDFC7]' : 'text-slate-100'}`}>{cycle.code}</span>
                      <span aria-hidden="true" className="text-white/40">·</span>
                      <span
                        className={
                          cycle.status === 'OPEN'
                            ? isOrg
                              ? 'text-[#EEDFC7] font-semibold'
                              : 'text-emerald-300 font-semibold'
                            : cycle.status === 'SETTLING'
                              ? 'text-amber-300 font-semibold'
                              : isOrg
                                ? 'text-[#EEDFC7] font-semibold'
                                : 'text-slate-200 font-semibold'
                        }
                      >
                        {t.cycleStatuses[cycle.status]}
                      </span>
                    </>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2 flex-wrap shrink-0">
                <div
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-xs font-semibold shrink-0 ${
                    isOrg && invariantOk
                      ? 'bg-[#607938]/90 border-[#EEDFC7]/35'
                      : 'bg-white/14 border-white/25'
                  }`}
                >
                  {invariantOk ? (
                    <>
                      <ShieldCheck className={`w-3.5 h-3.5 ${isOrg ? 'text-[#EEDFC7]' : 'text-emerald-300'}`} />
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

                {canOpenQuickJoin && (
                  <button
                    type="button"
                    onClick={() => setShowQuickJoinModal(true)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-xs font-semibold text-white whitespace-nowrap shrink-0 transition-colors ${
                      isOrg
                        ? 'bg-[#EEDFC7]/16 hover:bg-[#EEDFC7]/26 border-[#EEDFC7]/30'
                        : 'bg-white/18 hover:bg-white/28 border-white/30'
                    }`}
                  >
                    <QrCode className={`w-3.5 h-3.5 shrink-0 ${isOrg ? 'text-[#EEDFC7]' : 'text-emerald-300'}`} />
                    <span>{lang === 'vi' ? 'Mời bằng QR' : 'QR Invite'}</span>
                  </button>
                )}
              </div>
            </div>

            {/* Active Cycle Title & Hero Balance */}
            <div className="space-y-1">
              <div className={`text-xs font-medium ${isOrg ? 'text-[#EEDFC7]' : 'text-slate-200'}`}>
                {cycle ? cycle.name : workspace.name} — {lang === 'vi' ? 'Tiền quỹ hiện có' : 'Current Fund Balance'}
              </div>
              <div
                className={`text-3xl sm:text-4xl font-bold font-mono tabular-nums tracking-tight ${
                  metrics.pool_balance >= 0 ? 'text-white' : 'text-rose-200'
                }`}
              >
                {formatCurrency(metrics.pool_balance, workspace.base_currency)}
              </div>
              <div className={`flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-mono tabular-nums pt-0.5 ${isOrg ? 'text-[#EEDFC7]' : 'text-slate-200'}`}>
                <span>
                  {lang === 'vi' ? 'Đầu kỳ' : 'Opening'}: {formatCurrency(metrics.opening_pool_balance, workspace.base_currency)}
                </span>
                <span aria-hidden="true" className={isOrg ? 'text-[#EEDFC7]/60' : 'text-slate-400'}>·</span>
                <span>
                  {lang === 'vi' ? 'Biến động trong kỳ' : 'Cycle net change'}:{' '}
                  {formatCurrency(metrics.pool_balance - metrics.opening_pool_balance, workspace.base_currency, true)}
                </span>
              </div>
            </div>

            {/* Inflow vs Outflow Proportion Meter */}
            <div className="space-y-1.5 pt-1">
              <div className={`flex items-center justify-between text-[11px] ${isOrg ? 'text-[#EEDFC7]' : 'text-slate-200'}`}>
                <span>
                  {lang === 'vi' ? 'Tỷ trọng Thu / Chi kỳ này' : 'Cycle Inflow / Outflow Ratio'}
                </span>
                <span className="font-mono tabular-nums">
                  <span className={`font-bold ${isOrg ? 'text-[#CFE69A]' : 'text-emerald-300'}`}>{inflowSharePct}%</span>
                  <span className={`mx-1 ${isOrg ? 'text-[#EEDFC7]/60' : 'text-slate-400'}`}>/</span>
                  <span className="text-white font-semibold">{100 - inflowSharePct}%</span>
                </span>
              </div>
              <div className={`h-2.5 w-full rounded-full overflow-hidden flex ${isOrg ? 'bg-[#3A220D]/80 border border-[#EEDFC7]/25' : 'bg-slate-950/35'}`}>
                <motion.div
                  initial={{ width: 0 }}
                  animate={{ width: `${inflowSharePct}%` }}
                  transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
                  className={`h-full rounded-l-full ${isOrg ? 'bg-gradient-to-r from-[#7EA345] to-[#A7CC64]' : 'bg-emerald-400'}`}
                />
                <div className={`h-full flex-1 ${isOrg ? 'bg-[#3A220D]/40' : 'bg-sky-300/35'}`} />
              </div>
            </div>
          </div>

          {/* Action Row inside Hero */}
          <div className={`grid grid-cols-2 sm:flex sm:flex-wrap sm:items-center gap-2 pt-3 border-t ${isOrg ? 'border-[#EEDFC7]/20' : 'border-white/20'}`}>
            {cycle && workspace.mode !== 'PERSONAL' && (
              <>
                <button
                  type="button"
                  onClick={() => onOpenShareSheet?.({ scenario: 'summary' })}
                  className={`min-h-[40px] px-3.5 rounded-xl bg-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 shadow-xs transition-colors ${
                    isOrg
                      ? 'text-[#533416] hover:bg-[#EEDFC7]'
                      : 'text-brand hover:bg-sky-50'
                  }`}
                >
                  <Share2 className="w-3.5 h-3.5 shrink-0" />
                  <span>{lang === 'vi' ? 'Chia sẻ & Thu quỹ' : 'Share & Collect'}</span>
                </button>
                {debtorsCount > 0 && (
                  <button
                    type="button"
                    onClick={() => onOpenShareSheet?.({ scenario: 'reminder' })}
                    className={`min-h-[40px] px-3 rounded-xl border text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                      isOrg
                        ? 'bg-[#EEDFC7]/16 hover:bg-[#EEDFC7]/26 border-[#EEDFC7]/30'
                        : 'bg-white/16 hover:bg-white/26 border-white/25'
                    }`}
                  >
                    <BellRing className={`w-3.5 h-3.5 shrink-0 ${isOrg ? 'text-[#EEDFC7]' : 'text-amber-300'}`} />
                    <span>
                      {lang === 'vi' ? `Nhắc đóng (${debtorsCount})` : `Remind (${debtorsCount})`}
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={async () => {
                    if (isAdmin) {
                      await handlePublishPublic(false);
                    }
                    onOpenPublicRoute(cycle.public_token);
                  }}
                  disabled={syncingPublic}
                  className={`min-h-[40px] px-3 rounded-xl border text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                    isOrg
                      ? 'bg-[#EEDFC7]/16 hover:bg-[#EEDFC7]/26 border-[#EEDFC7]/30'
                      : 'bg-white/14 hover:bg-white/24 border-white/22'
                  }`}
                >
                  <ExternalLink className={`w-3.5 h-3.5 shrink-0 ${isOrg ? 'text-[#EEDFC7]' : 'text-sky-200'}`} />
                  <span className="truncate">{t.common.publicLink}</span>
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => setShowNewCycle((v) => !v)}
              className={`min-h-[40px] px-3 rounded-xl border text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 sm:ml-auto transition-colors ${
                isOrg
                  ? 'bg-[#EEDFC7]/16 hover:bg-[#EEDFC7]/26 border-[#EEDFC7]/30'
                  : 'bg-white/14 hover:bg-white/24 border-white/22'
              } ${
                !cycle || workspace.mode === 'PERSONAL'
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
          className="analytical-chart lg:col-span-5 min-w-0 app-surface rounded-3xl p-3.5 sm:p-5 flex flex-col justify-between gap-3 sm:gap-4 overflow-hidden"
        >
          {/* Interactive Daily Cashflow Spline & Running Balance Chart */}
          <CashflowPulseChart
            points={cashflowSeries.list}
            openingBalance={metrics.opening_pool_balance}
            currency={workspace.base_currency}
            lang={lang}
            todayIso={todayIso}
            activeDay={activeBarDay}
            onSelectDay={setActiveBarDay}
          />

          {/* Top Funds Utilization Snapshot */}
          <div className="pt-3.5 border-t border-slate-200/80 space-y-2.5 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-800 inline-flex items-center gap-1.5 min-w-0">
                <Wallet className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                <span className="truncate">{lang === 'vi' ? 'Sức khỏe các Quỹ mục đích' : 'Purpose Funds Health'}</span>
              </span>
              <button
                type="button"
                onClick={() => onNavigate('funds')}
                className="text-[11px] font-semibold text-brand hover:text-brand-hover shrink-0"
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
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-medium text-slate-600">
                  {lang === 'vi' ? 'Tên kỳ quỹ mới' : 'New Cycle Name'}
                </label>
                <span className="text-[11px] font-mono text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded-md">
                  {lang === 'vi' ? 'Mã tự động' : 'Auto code'}: {autoNewCycleCode}
                </span>
              </div>
              <input
                type="text"
                required
                value={newCycleName}
                onChange={(e) => setNewCycleName(e.target.value)}
                placeholder={lang === 'vi' ? 'Ví dụ: Chu kỳ Tháng 12/2026' : 'e.g. Cycle Dec 2026'}
                className="w-full h-11 rounded-xl border border-slate-200 px-3 text-sm focus:outline-none focus:ring-2 focus:ring-brand/25"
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

      {/* Mobile Compact KPI Strip (2-col Thu/Chi + Action Alert only when items need attention) */}
      <section className="sm:hidden space-y-2.5">
        <div className="grid grid-cols-2 gap-2.5">
          <div className="app-surface rounded-2xl p-3 flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center shrink-0">
              <ArrowDownLeft className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="text-[11px] font-medium text-slate-500 truncate">
                {isPersonal
                  ? lang === 'vi'
                    ? 'Tổng Thu'
                    : 'Income'
                  : isOrg
                    ? lang === 'vi'
                      ? 'Thu ngân sách'
                      : 'Inflow'
                    : lang === 'vi'
                      ? 'Tổng Thu'
                      : 'Collected'}
              </div>
              <div className="text-sm font-bold font-mono tabular-nums text-emerald-700 truncate">
                {formatCurrency(metrics.total_contributions, workspace.base_currency)}
              </div>
            </div>
          </div>

          <div className="app-surface rounded-2xl p-3 flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-slate-100 border border-slate-200 text-slate-800 flex items-center justify-center shrink-0">
              <ArrowUpRight className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="text-[11px] font-medium text-slate-500 truncate">
                {lang === 'vi' ? 'Tổng Chi' : 'Expenses'}
              </div>
              <div className="text-sm font-bold font-mono tabular-nums text-slate-950 truncate">
                {formatCurrency(metrics.total_expenses, workspace.base_currency)}
              </div>
            </div>
          </div>
        </div>

        {!isPersonal &&
          (metrics.pending_txs.length > 0 ||
            (isOrg && metrics.unsettled_advance_txs.length > 0) ||
            debtorsCount > 0) && (
            <button
              type="button"
              onClick={() =>
                onNavigate(
                  metrics.pending_txs.length > 0 || (isOrg && metrics.unsettled_advance_txs.length > 0)
                    ? isOrg || workspace.approval_required
                      ? 'governance'
                      : 'ledger'
                    : 'settlement',
                )
              }
              className="w-full app-surface rounded-2xl px-3.5 py-2.5 flex items-center justify-between gap-2.5 text-left active:bg-slate-50 transition-colors"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span
                  className={`w-8 h-8 rounded-xl border flex items-center justify-center shrink-0 ${
                    metrics.pending_txs.length > 0
                      ? 'bg-amber-50 border-amber-300 text-amber-800'
                      : 'bg-sky-50 border-sky-200 text-brand'
                  }`}
                >
                  <Clock className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-900 truncate">
                    {metrics.pending_txs.length > 0
                      ? lang === 'vi'
                        ? `${metrics.pending_txs.length} phiếu chờ duyệt`
                        : `${metrics.pending_txs.length} pending approval`
                      : isOrg && metrics.unsettled_advance_txs.length > 0
                        ? lang === 'vi'
                          ? `${metrics.unsettled_advance_txs.length} khoản tạm ứng chưa hoàn`
                          : `${metrics.unsettled_advance_txs.length} open advances`
                        : lang === 'vi'
                          ? `${debtorsCount} thành viên cần đóng thêm`
                          : `${debtorsCount} member(s) owe`}
                  </div>
                </div>
              </div>
              <ArrowRight className="w-4 h-4 text-slate-500 shrink-0" />
            </button>
          )}
      </section>

      {/* Secondary 3-Column KPI Strip with Tactile Icon Tiles (Tablet/Desktop) */}
      <section className="hidden sm:grid sm:grid-cols-3 gap-4">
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
              {isPersonal
                ? lang === 'vi'
                  ? 'Tổng Thu nhập'
                  : 'Total Income'
                : isOrg
                  ? lang === 'vi'
                    ? 'Tổng Thu ngân sách'
                    : 'Total Budget Inflow'
                  : lang === 'vi'
                    ? 'Tổng Thu / Đóng quỹ'
                    : 'Total Contributions'}
            </div>
            <div className="text-xl font-bold font-mono tabular-nums tracking-tight text-slate-950 truncate">
              {formatCurrency(metrics.total_contributions, workspace.base_currency)}
            </div>
            <div className="text-[11px] text-slate-600">
              {isPersonal
                ? lang === 'vi'
                  ? 'Thu nhập & nạp tiền kỳ này'
                  : 'Income & top-ups this cycle'
                : lang === 'vi'
                  ? 'Khoản thu đã xác nhận'
                  : 'Confirmed inflows'}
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
              {isOrg && metrics.total_advances_outstanding > 0
                ? `${lang === 'vi' ? 'Tạm ứng chưa hoàn' : 'Open advances'}: ${formatCurrency(metrics.total_advances_outstanding, workspace.base_currency)}`
                : lang === 'vi'
                  ? 'Chi tiêu thực tế trong kỳ'
                  : 'Actual cycle expenses'}
            </div>
          </div>
        </motion.div>

        {isPersonal ? (
          <motion.button
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.22, delay: 0.16, ease: [0.22, 1, 0.36, 1] }}
            whileHover={{ y: -2 }}
            whileTap={{ scale: 0.985 }}
            type="button"
            onClick={() => onNavigate('ledger')}
            className="app-surface rounded-2xl p-4 flex items-center justify-between gap-3 text-left hover:border-slate-400 group transition-colors"
          >
            <div className="flex items-center gap-3.5 min-w-0">
              <div
                className={`w-11 h-11 rounded-2xl border flex items-center justify-center shrink-0 ${
                  personalNetCashflow >= 0
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                    : 'bg-rose-50 border-rose-200 text-rose-700'
                }`}
              >
                <Wallet className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-600">
                  {lang === 'vi' ? 'Cân đối thu – chi kỳ này' : 'Net Cycle Cashflow'}
                </div>
                <div
                  className={`text-xl font-bold font-mono tabular-nums tracking-tight truncate ${
                    personalNetCashflow >= 0 ? 'text-emerald-700' : 'text-rose-700'
                  }`}
                >
                  {formatCurrency(personalNetCashflow, workspace.base_currency, true)}
                </div>
                <div className="text-[11px] text-slate-600 truncate">
                  {personalSavingsRate !== null
                    ? lang === 'vi'
                      ? `Tỷ lệ dư ${personalSavingsRate}% · ${cycleTxs.length} giao dịch`
                      : `Savings rate ${personalSavingsRate}% · ${cycleTxs.length} entries`
                    : lang === 'vi'
                      ? `${cycleTxs.length} giao dịch trong kỳ`
                      : `${cycleTxs.length} entries this cycle`}
                </div>
              </div>
            </div>
            <ArrowRight className="w-4 h-4 text-slate-500 group-hover:text-slate-950 group-hover:translate-x-0.5 transition-transform shrink-0" />
          </motion.button>
        ) : (
          <motion.button
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.22, delay: 0.16, ease: [0.22, 1, 0.36, 1] }}
            whileHover={{ y: -2 }}
            whileTap={{ scale: 0.985 }}
            type="button"
            onClick={() =>
              onNavigate(
                metrics.pending_txs.length > 0 || (isOrg && metrics.unsettled_advance_txs.length > 0)
                  ? isOrg || workspace.approval_required
                    ? 'governance'
                    : 'ledger'
                  : 'settlement',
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
                  {isOrg
                    ? lang === 'vi'
                      ? 'Cần duyệt & Tạm ứng'
                      : 'Approvals & Advances'
                    : workspace.approval_required
                      ? lang === 'vi'
                        ? 'Duyệt chi & Sổ sách'
                        : 'Approvals & Ledger'
                      : lang === 'vi'
                        ? 'Tiến độ kỳ quỹ'
                        : 'Cycle Status'}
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
                  {isOrg
                    ? lang === 'vi'
                      ? `${metrics.unsettled_advance_txs.length} tạm ứng · ${cycleTxs.length} giao dịch`
                      : `${metrics.unsettled_advance_txs.length} advances · ${cycleTxs.length} entries`
                    : debtorsCount > 0
                      ? lang === 'vi'
                        ? `${debtorsCount} thành viên cần đóng · ${cycleTxs.length} giao dịch`
                        : `${debtorsCount} member(s) owe · ${cycleTxs.length} entries`
                      : lang === 'vi'
                        ? `${cycleTxs.length} giao dịch trong kỳ`
                        : `${cycleTxs.length} entries this cycle`}
                </div>
              </div>
            </div>
            <ArrowRight className="w-4 h-4 text-slate-500 group-hover:text-slate-950 group-hover:translate-x-0.5 transition-transform shrink-0" />
          </motion.button>
        )}
      </section>

      {/* Main 2-column grid: Personal Funds/Wallets OR Member Net Positions + Recent Ledger */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {isPersonal ? (
          <section className="xl:col-span-7 min-w-0 app-surface rounded-3xl overflow-hidden flex flex-col">
            <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-slate-200/80 flex items-center justify-between gap-3">
              <div>
                <h3 className="text-sm sm:text-base font-bold text-slate-950">
                  {lang === 'vi' ? 'Phân bổ Quỹ mục đích & Ví tiền' : 'Funds & Wallets Overview'}
                </h3>
                <p className="text-xs text-slate-600">
                  {lang === 'vi'
                    ? 'Theo dõi thu chi từng quỹ mục đích và số dư hiện có trên các ví của bạn'
                    : 'Track inflows, outflows, and current balances across your funds and wallets'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('funds')}
                className="text-xs font-semibold text-brand hover:text-brand-hover inline-flex items-center gap-1 shrink-0"
              >
                <span>{lang === 'vi' ? 'Quản lý ví' : 'Manage'}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="p-4 sm:p-5 space-y-5 flex-1">
              <div className="space-y-2.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  {lang === 'vi' ? 'Quỹ mục đích' : 'Funds'}
                </div>
                <div className="divide-y divide-slate-200/80 border border-slate-200/80 rounded-2xl overflow-hidden bg-white">
                  {personalFundRows.map(({ fund, cumulativeBalance, cycleInflow, cycleOutflow }) => (
                    <div
                      key={fund.id}
                      onClick={() => onNavigate('funds')}
                      className="px-4 py-3 flex items-center justify-between gap-3 hover:bg-slate-50/80 transition-colors cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-slate-950 truncate">{fund.name}</div>
                        <div className="text-[11px] text-slate-600 font-mono tabular-nums mt-0.5">
                          <span className="text-emerald-700">
                            +{formatCurrency(cycleInflow, workspace.base_currency)}
                          </span>
                          {' · '}
                          <span className="text-slate-700">
                            -{formatCurrency(cycleOutflow, workspace.base_currency)}
                          </span>
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="font-mono tabular-nums font-bold text-sm text-slate-950">
                          {formatCurrency(cumulativeBalance, workspace.base_currency)}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {lang === 'vi' ? 'Số dư hiện tại' : 'Balance'}
                        </div>
                      </div>
                    </div>
                  ))}
                  {personalFundRows.length === 0 && (
                    <div className="p-5 text-center text-xs text-slate-500">
                      {lang === 'vi' ? 'Chưa có quỹ mục đích nào.' : 'No funds yet.'}
                    </div>
                  )}
                </div>
              </div>

              {personalAccountRows.length > 0 && (
                <div className="space-y-2.5">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    {lang === 'vi' ? 'Ví & Tài khoản thanh toán' : 'Wallets & Accounts'}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {personalAccountRows.map(({ account, balance }) => (
                      <button
                        key={account.id}
                        type="button"
                        onClick={() => onNavigate('funds')}
                        className="p-3.5 rounded-2xl border border-slate-200/80 bg-slate-50/60 hover:bg-slate-50 text-left transition-colors flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-900 truncate">{account.name}</div>
                          <div className="text-[11px] text-slate-500 truncate">
                            {account.bank_name || (account.account_type === 'CASH' ? (lang === 'vi' ? 'Tiền mặt' : 'Cash') : account.account_type)}
                          </div>
                        </div>
                        <div className="font-mono tabular-nums font-bold text-sm text-slate-950 shrink-0">
                          {formatCurrency(balance, account.currency || workspace.base_currency)}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </section>
        ) : (
        /* Member Net Positions Table (GROUP & ORGANIZATION) */
        <section data-table="true" className="xl:col-span-7 min-w-0 app-surface rounded-3xl overflow-hidden">
          <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-slate-200/80 flex items-center justify-between gap-3">
            <div>
              <h3 className="text-sm sm:text-base font-bold text-slate-950">
                {isOrg
                  ? lang === 'vi'
                    ? 'Công nợ nhân sự (Chi hộ & Tạm ứng)'
                    : 'Staff Reimbursements & Advances'
                  : lang === 'vi'
                    ? 'Công nợ & Chênh lệch thành viên'
                    : 'Member Balances'}
              </h3>
              <p className="text-xs text-slate-600">
                {isOrg
                  ? lang === 'vi'
                    ? 'Số dương (+) công ty hoàn lại · Số âm (−) tạm ứng chưa hoàn'
                    : 'Positive (+) company owes staff · Negative (−) unsettled advances'
                  : lang === 'vi'
                    ? 'Số dương (+) được hoàn lại · Số âm (−) cần đóng thêm'
                    : 'Positive (+) owed back · Negative (−) owes fund'}
              </p>
            </div>
            {cycle && (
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
                ? isOrg
                  ? lang === 'vi'
                    ? 'Cần hoàn lại'
                    : 'Reimburse'
                  : lang === 'vi'
                    ? 'Được hoàn'
                    : 'Owed back'
                : isNegative
                  ? isOrg
                    ? lang === 'vi'
                      ? 'Chưa hoàn ứng'
                      : 'Advance due'
                    : lang === 'vi'
                      ? 'Cần đóng thêm'
                      : 'Owes'
                  : lang === 'vi'
                    ? 'Đã cân bằng'
                    : 'Settled';
              return (
                <li
                  key={pos.member_id}
                  onClick={() => onNavigate('members')}
                  className="px-4 py-3 active:bg-slate-50 transition-colors cursor-pointer space-y-2"
                >
                  <div className="flex items-start gap-2.5">
                    {avatarUrl ? (
                      <img
                        src={avatarUrl}
                        alt={displayName}
                        referrerPolicy="no-referrer"
                        className="w-9 h-9 rounded-xl border border-slate-200 object-cover shrink-0 mt-0.5"
                      />
                    ) : (
                      <div
                        className={`w-9 h-9 rounded-xl border text-xs font-semibold flex items-center justify-center shrink-0 mt-0.5 ${getAvatarTone(pos.member_id)}`}
                      >
                        {getInitials(displayName)}
                      </div>
                    )}
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="text-sm font-bold text-slate-950 break-words leading-tight">
                        {displayName}
                      </div>
                      <div className="text-xs text-slate-500 leading-snug">
                        {t.memberKinds[pos.member_kind]}
                        {!isOrg && pos.default_weight !== 1 && ` · ${pos.default_weight} ${lang === 'vi' ? 'suất' : 'shares'}`}
                        {pos.sponsored_by_member_id &&
                          ` · ${lang === 'vi' ? 'Bảo lãnh' : 'Sponsored'}: ${memberName(pos.sponsored_by_member_id)}`}
                      </div>
                    </div>
                    <div className="text-right shrink-0 space-y-0.5">
                      <div
                        className={`font-mono tabular-nums font-bold text-base whitespace-nowrap leading-tight ${
                          isPositive ? 'text-emerald-700' : isNegative ? 'text-rose-700' : 'text-slate-700'
                        }`}
                      >
                        {formatCurrency(pos.net_position, workspace.base_currency, true)}
                      </div>
                      <div
                        className={`text-[11px] font-semibold leading-snug whitespace-nowrap ${
                          isPositive ? 'text-emerald-700' : isNegative ? 'text-rose-700' : 'text-slate-500'
                        }`}
                      >
                        {statusLabel}
                      </div>
                    </div>
                  </div>

                  <div className="rounded-xl bg-slate-100/75 border border-slate-200/70 px-3 py-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                    <div className="inline-flex items-baseline gap-1.5">
                      <span className="text-[11px] text-slate-500 font-medium">
                        {isOrg
                          ? lang === 'vi'
                            ? 'Chi hộ / Nộp:'
                            : 'Paid / Claim:'
                          : lang === 'vi'
                            ? 'Đã đóng / Ứng:'
                            : 'Paid:'}
                      </span>
                      <span className="text-xs font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                        {formatCurrency(paid, workspace.base_currency)}
                      </span>
                    </div>
                    <div className="inline-flex items-baseline gap-1.5">
                      <span className="text-[11px] text-slate-500 font-medium">
                        {isOrg
                          ? lang === 'vi'
                            ? 'Tạm ứng:'
                            : 'Advances:'
                          : lang === 'vi'
                            ? 'Phần chi:'
                            : 'Share:'}
                      </span>
                      <span className="text-xs font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                        {formatCurrency(share, workspace.base_currency)}
                      </span>
                    </div>
                  </div>
                  {pos.net_position !== 0 && (
                    <div className="h-1 rounded-full bg-slate-200/85 overflow-hidden">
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
                <tr className="border-b border-slate-200 bg-slate-100/70 text-[11px] font-semibold text-slate-600">
                  <th className="py-3 px-4 snap-start">
                    {isOrg ? (lang === 'vi' ? 'Nhân sự' : 'Staff') : lang === 'vi' ? 'Thành viên' : 'Member'}
                  </th>
                  <th className="py-3 px-3 text-right snap-start">
                    {isOrg ? (lang === 'vi' ? 'Chi hộ / Nộp' : 'Paid / Claim') : lang === 'vi' ? 'Đã đóng / Ứng' : 'Paid'}
                  </th>
                  <th className="py-3 px-3 text-right snap-start">
                    {isOrg ? (lang === 'vi' ? 'Tạm ứng' : 'Advances') : lang === 'vi' ? 'Phần chi' : 'Share'}
                  </th>
                  <th className="py-3 px-4 text-right snap-start">
                    {isOrg ? (lang === 'vi' ? 'Công nợ' : 'Balance') : lang === 'vi' ? 'Chênh lệch' : 'Balance'}
                  </th>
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
                              className={`w-8 h-8 rounded-xl border text-[11px] font-semibold flex items-center justify-center shrink-0 ${getAvatarTone(pos.member_id)}`}
                            >
                              {getInitials(displayName)}
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-950 truncate">{displayName}</div>
                            <div className="text-[11px] text-slate-500 truncate">
                              {t.memberKinds[pos.member_kind]}
                              {pos.default_weight !== 1 && ` · ${pos.default_weight} ${lang === 'vi' ? 'suất' : 'shares'}`}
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
        )}

        {/* Recent Immutable Ledger Entries */}
        <section className="xl:col-span-5 app-surface rounded-3xl overflow-hidden flex flex-col">
          <div className="px-4 sm:px-5 py-3 sm:py-4 border-b border-slate-200/80 flex items-center justify-between gap-2">
            <h3 className="text-sm sm:text-base font-bold text-slate-950">
              {lang === 'vi' ? 'Giao dịch gần nhất' : 'Recent Transactions'}
            </h3>
            <button
              type="button"
              onClick={() => onNavigate('ledger')}
              className="text-xs font-semibold text-brand hover:text-brand-hover inline-flex items-center gap-1 shrink-0"
            >
              <span>{lang === 'vi' ? 'Xem sổ thu chi' : 'View all'}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="divide-y divide-slate-200/75 flex-1">
            {recentTxs.map((tx) => {
              const isIn = tx.tx_type === 'CONTRIBUTION' || tx.tx_type === 'REFUND';
              const isTransfer = tx.tx_type === 'TRANSFER';
              const isRefund = tx.tx_type === 'REFUND';
              const isSpecialType =
                tx.tx_type === 'ADVANCE' ||
                tx.tx_type === 'SETTLE_ADVANCE' ||
                tx.tx_type === 'REFUND' ||
                tx.tx_type === 'TRANSFER';
              const fundLabel = funds.length > 1 ? funds.find((f) => f.id === tx.fund_id)?.name : undefined;
              const fullDate = formatDate(tx.occurred_at);
              const currentYearSuffix = `/${new Date().getFullYear()}`;
              const compactDate = fullDate.endsWith(currentYearSuffix)
                ? fullDate.slice(0, -currentYearSuffix.length)
                : fullDate;

              return (
                <div
                  key={tx.id}
                  onClick={() => onNavigate('ledger')}
                  className="px-3.5 sm:px-5 py-2.5 sm:py-3 flex items-start gap-2.5 sm:gap-3 hover:bg-slate-50/90 active:bg-slate-50 transition-colors cursor-pointer"
                >
                  <div
                    className={`w-7 h-7 sm:w-8 sm:h-8 mt-0.5 rounded-lg sm:rounded-xl border flex items-center justify-center shrink-0 ${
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
                      <RotateCcw className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                    ) : isTransfer ? (
                      <ArrowLeftRight className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                    ) : isIn ? (
                      <ArrowDownLeft className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                    ) : (
                      <ArrowUpRight className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                    )}
                  </div>

                  <div className="flex-1 min-w-0">
                    {/* Row 1: Uncut Title + Right-Aligned Amount on the same line */}
                    <div className="flex items-start justify-between gap-2.5">
                      <div className="text-sm font-semibold text-slate-950 break-words leading-snug min-w-0">
                        {tx.title}
                      </div>
                      <div className="text-right shrink-0">
                        <div
                          className={`font-mono text-sm font-bold tabular-nums whitespace-nowrap leading-snug ${
                            isIn ? 'text-emerald-700' : 'text-slate-900'
                          }`}
                        >
                          {isIn ? '+' : '-'}
                          {formatCurrency(tx.base_amount, workspace.base_currency)}
                        </div>
                        {tx.original_currency !== workspace.base_currency && (
                          <div className="font-mono text-[11px] tabular-nums text-slate-400 whitespace-nowrap leading-tight">
                            {formatCurrency(tx.original_amount, tx.original_currency)}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Row 2: Compact, high-signal metadata — zero truncation */}
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-slate-500 leading-snug">
                      {!isPersonal && (
                        <span className="font-medium text-slate-700 break-words">
                          {memberName(tx.payer_member_id)}
                        </span>
                      )}
                      {isSpecialType && (
                        <>
                          {!isPersonal && <span className="text-slate-300" aria-hidden="true">·</span>}
                          <span className="font-semibold text-slate-700">{txTypeLabel(tx.tx_type)}</span>
                        </>
                      )}
                      {fundLabel && (
                        <>
                          {(!isPersonal || isSpecialType) && (
                            <span className="text-slate-300" aria-hidden="true">·</span>
                          )}
                          <span className="break-words text-slate-500">{fundLabel}</span>
                        </>
                      )}
                      {(!isPersonal || isSpecialType || Boolean(fundLabel)) && (
                        <span className="text-slate-300" aria-hidden="true">·</span>
                      )}
                      <span className="font-mono tabular-nums whitespace-nowrap text-slate-500">
                        {compactDate}
                      </span>
                      {tx.status !== 'APPROVED' && (
                        <>
                          <span className="text-slate-300" aria-hidden="true">·</span>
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

      {showQuickJoinModal && canOpenQuickJoin && actorMember && (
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
});
