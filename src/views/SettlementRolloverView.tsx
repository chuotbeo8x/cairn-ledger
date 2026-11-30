import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Lock,
  QrCode,
  RefreshCcw,
  Repeat,
  ShieldAlert,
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
} from '../core/ledgerMath.ts';
import { AppSelect } from '../components/AppSelect.tsx';
import {
  confirmSettlementItemPaid,
  executeInterCycleRollover,
  settleOverdueDebt,
  transitionCycleState,
} from '../services/ledgerService.ts';
import { useDict } from '../i18n/translations.ts';
import { VietQrCard } from '../components/VietQrCard.tsx';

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
  actorMember: WorkspaceMember | undefined;
  lang: Lang;
  onNavigate: (tab: ActiveNavTab) => void;
  onSelectCycle: (cycleId: string) => void;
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
  actorMember,
  lang,
  onNavigate,
  onSelectCycle,
  onToast,
}) => {
  const t = useDict(lang);
  const [billingMode, setBillingMode] = useState<BillingMode>('SEPARATE');
  const [algorithm, setAlgorithm] = useState<SettlementAlgorithm>(
    cycle?.settlement_mode === 'P2P_ONLY' ? 'P2P_MIN_TRANSFERS' : 'POOL_SETTLEMENT',
  );
  const [rolloverMode, setRolloverMode] = useState<RolloverMode>(workspace.default_rollover_mode);
  const [nextCycleName, setNextCycleName] = useState(
    cycle ? `${cycle.name} — Kỳ kế tiếp` : 'Kỳ mới',
  );
  const [nextCycleCode, setNextCycleCode] = useState(cycle ? `${cycle.code}N` : 'K2');
  const [exitingIds, setExitingIds] = useState<string[]>([]);
  const [qrSettlement, setQrSettlement] = useState<SettlementItem | null>(null);
  const [busy, setBusy] = useState(false);

  const metrics = useMemo(() => computeCycleMetrics(cycle, members, transactions), [cycle, members, transactions]);
  const guards = useMemo(
    () => evaluateCyclePreFlightGuards(metrics, unmatchedIncoming),
    [metrics, unmatchedIncoming],
  );
  const previewPlan = useMemo(
    () =>
      computeSettlementPlan({
        positions: metrics.member_positions,
        poolBalance: metrics.pool_balance,
        algorithm,
        billingMode,
      }),
    [metrics, algorithm, billingMode],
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

  const bankAcc = accounts.find((a) => a.account_type === 'BANK') || accounts[0];

  const handleTransition = async (target: 'OPEN' | 'SETTLING' | 'CLOSED') => {
    if (!cycle || !actorMember) return;
    if (target === 'SETTLING' && !guards.canTransitionToSettling) {
      onToast(lang === 'vi' ? 'Chưa đạt đủ điều kiện Pre-flight Guards!' : 'Pre-flight guards failed.');
      return;
    }
    setBusy(true);
    try {
      await transitionCycleState({
        workspace,
        cycle,
        targetStatus: target,
        billingMode,
        algorithm,
        members,
        transactions,
        actor: actorMember,
      });
      onToast(
        lang === 'vi'
          ? `Đã chuyển kỳ ${cycle.name} sang trạng thái ${t.cycleStatuses[target]}.`
          : `Cycle transitioned to ${target}.`,
      );
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleRollover = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cycle || !actorMember) return;
    if (!guards.canTransitionToSettling) {
      onToast(lang === 'vi' ? 'Hãy xử lý hết các mục chặn (Pre-flight Guards) trước khi kết chuyển.' : 'Resolve blockers first.');
      return;
    }
    setBusy(true);
    try {
      const next = await executeInterCycleRollover({
        workspace,
        sourceCycle: cycle,
        nextCycleName: nextCycleName.trim() || `${cycle.name} (N+1)`,
        nextCycleCode: nextCycleCode.trim() || `${cycle.code}2`,
        rolloverMode,
        exitingMemberIds: exitingIds,
        members,
        transactions,
        settlementItems,
        defaultFundId: funds[0]?.id || '',
        defaultAccountId: accounts[0]?.id || '',
        actor: actorMember,
      });
      onSelectCycle(next.id);
      onToast(
        lang === 'vi'
          ? `Đã đóng ${cycle.name} và kết chuyển sang ${next.name} (CARRY_OVER_OUT / CARRY_OVER_IN).`
          : `Rolled over to ${next.name}.`,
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
      {/* Cycle State Machine & Pre-Flight Guards */}
      <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="text-xs text-slate-500">
              {lang === 'vi' ? 'Vòng đời Kỳ quỹ' : 'Cycle Lifecycle'} · <span className="font-mono">{cycle.code}</span>
            </div>
            <h3 className="text-lg font-bold text-slate-900">
              {cycle.name} —{' '}
              <span
                className={
                  cycle.status === 'OPEN'
                    ? 'text-emerald-700'
                    : cycle.status === 'SETTLING'
                      ? 'text-amber-700'
                      : 'text-slate-600'
                }
              >
                {t.cycleStatuses[cycle.status]}
              </span>
            </h3>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {cycle.status === 'OPEN' && (
              <button
                type="button"
                disabled={busy || !guards.canTransitionToSettling}
                onClick={() => handleTransition('SETTLING')}
                className="min-h-[44px] px-4 rounded-xl bg-brand text-white text-xs font-semibold hover:bg-brand-hover disabled:opacity-40"
              >
                {lang === 'vi' ? 'Bắt đầu Quyết toán kỳ' : 'Start Settlement'}
              </button>
            )}
            {cycle.status === 'SETTLING' && (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleTransition('OPEN')}
                  className="min-h-[44px] px-3.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5"
                >
                  <RefreshCcw className="w-3.5 h-3.5" />
                  <span>{lang === 'vi' ? 'Mở lại kỳ' : 'Reopen Cycle'}</span>
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleTransition('CLOSED')}
                  className="min-h-[44px] px-4 rounded-xl bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 inline-flex items-center gap-1.5"
                >
                  <Lock className="w-3.5 h-3.5" />
                  <span>{lang === 'vi' ? 'Chốt & Khóa sổ kỳ' : 'Close Cycle'}</span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* Pre-flight Guard Checklist */}
        <div className="border-t border-slate-100 pt-3.5 space-y-2">
          <div className="text-xs font-semibold text-slate-700">
            {lang === 'vi' ? 'Điều kiện trước khi quyết toán' : 'Settlement Readiness Checklist'}
          </div>
          {guards.canTransitionToSettling ? (
            <div className="flex items-center gap-2 text-xs text-emerald-700 font-medium">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>
                {lang === 'vi'
                  ? 'Tất cả điều kiện an toàn đã đạt: 0 giao dịch chờ duyệt, 0 tạm ứng chưa hoàn, 0 sao kê chưa định danh.'
                  : 'All pre-flight checks passed: 0 pending approvals, 0 open advances, 0 unmatched transfers.'}
              </span>
            </div>
          ) : (
            <div className="space-y-1.5">
              {guards.blockers.map((b) => (
                <div
                  key={b.code}
                  className="flex items-center justify-between gap-2 text-xs bg-amber-50 border border-amber-200 rounded-xl px-3.5 py-2.5 text-amber-900"
                >
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
                    <span>{lang === 'vi' ? b.messageVi : b.messageEn}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      onNavigate(b.code === 'UNMATCHED_INCOMING' ? 'collections' : 'governance')
                    }
                    className="font-semibold underline shrink-0"
                  >
                    {lang === 'vi' ? 'Xử lý ngay' : 'Resolve'}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Settlement Engine Config & Preview / Persisted Items */}
      <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-slate-900">
              {lang === 'vi' ? 'Thuật toán Quyết toán & Thanh toán' : 'Settlement Plan & Algorithms'}
            </h3>
            <p className="text-xs text-slate-500">
              {lang === 'vi'
                ? 'So sánh Quyết toán qua Quỹ chung và Thuật toán P2P tối giản (≤ N-1 lệnh), hỗ trợ Gộp bảo lãnh (Roll-up Billing).'
                : 'Compare Pool Settlement vs Greedy P2P Minimum Transfers with Separate or Sponsor Roll-up billing.'}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <AppSelect
              value={algorithm}
              onChange={(val) => setAlgorithm(val as SettlementAlgorithm)}
              className="font-semibold"
              options={[
                { value: 'POOL_SETTLEMENT', label: lang === 'vi' ? 'Thanh toán qua Quỹ chung' : 'Via Shared Pool' },
                { value: 'P2P_MIN_TRANSFERS', label: lang === 'vi' ? 'Chuyển trực tiếp tối giản ít lệnh nhất' : 'Minimal Direct Transfers' },
              ]}
            />
            <AppSelect
              value={billingMode}
              onChange={(val) => setBillingMode(val as BillingMode)}
              className="font-semibold"
              options={[
                { value: 'SEPARATE', label: lang === 'vi' ? 'Tính riêng từng khách' : 'Separate Billing' },
                { value: 'ROLLUP', label: lang === 'vi' ? 'Gộp phần khách vào người bảo lãnh' : 'Roll-up to Sponsor' },
              ]}
            />
          </div>
        </div>

        {/* Live Preview when OPEN or Persisted Items when SETTLING/CLOSED */}
        {cycleSettlements.length > 0 ? (
          <div className="space-y-3">
            {qrSettlement && bankAcc && (
              <VietQrCard
                bankBin={bankAcc.bank_bin}
                bankName={bankAcc.bank_name}
                accountNumber={bankAcc.account_number}
                accountHolder={bankAcc.account_holder}
                amount={qrSettlement.amount}
                purpose={qrSettlement.reference_code}
                cycleStatus={cycle.status}
                lang={lang}
                compact
              />
            )}
            <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
              {cycleSettlements.map((st) => (
                <div key={st.id} className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="text-xs text-slate-500 font-mono">
                      {st.reference_code} · {st.algorithm} ·{' '}
                      <span className={st.status === 'PAID' ? 'text-emerald-700 font-semibold' : 'text-amber-700 font-semibold'}>
                        {st.status}
                      </span>
                    </div>
                    <div className="text-sm font-semibold text-slate-900 flex items-center gap-2 mt-0.5">
                      <span>{memberName(st.from_member_id)}</span>
                      <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
                      <span>{memberName(st.to_member_id)}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                      {formatCurrency(st.amount, workspace.base_currency)}
                    </span>
                    {st.status === 'PENDING' && (
                      <>
                        <button
                          type="button"
                          onClick={() => setQrSettlement(qrSettlement?.id === st.id ? null : st)}
                          className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 text-xs font-medium inline-flex items-center gap-1"
                        >
                          <QrCode className="w-3.5 h-3.5 text-emerald-600" />
                          <span>QR</span>
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={async () => {
                            if (!actorMember) return;
                            setBusy(true);
                            try {
                              await confirmSettlementItemPaid(workspace.id, st, actorMember);
                              onToast(lang === 'vi' ? 'Đã xác nhận thanh toán lệnh quyết toán.' : 'Marked settlement PAID.');
                            } finally {
                              setBusy(false);
                            }
                          }}
                          className="min-h-[36px] px-3 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700"
                        >
                          {lang === 'vi' ? 'Xác nhận xong' : 'Mark Paid'}
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
            {previewPlan.map((tr, i) => (
              <div key={i} className="p-3.5 flex items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                    <span>{memberName(tr.from_member_id)}</span>
                    <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
                    <span>{memberName(tr.to_member_id)}</span>
                  </div>
                  <div className="text-xs text-slate-500">{tr.note}</div>
                </div>
                <span className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                  {formatCurrency(tr.amount, workspace.base_currency)}
                </span>
              </div>
            ))}
            {previewPlan.length === 0 && (
              <div className="p-6 text-center text-xs text-slate-500">
                {lang === 'vi' ? 'Mọi thành viên đều đã cân bằng 0 ₫.' : 'All member balances are already settled at 0.'}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Historical Settlements Across Previous Cycles */}
      {pastSettlements.length > 0 && (
        <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-bold text-slate-900">
                {lang === 'vi'
                  ? `Lịch sử quyết toán các kỳ trước (${pastSettlements.length})`
                  : `Historical Settlements (${pastSettlements.length})`}
              </h3>
              <p className="text-xs text-slate-500">
                {lang === 'vi'
                  ? 'Các khoản thanh toán bù trừ đã được ghi nhận từ những chu kỳ trước.'
                  : 'Settlement payments recorded in previous cycles.'}
              </p>
            </div>
          </div>
          <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
            {pastSettlements.map((st) => {
              const stCycleName = cycleNameById.get(st.cycle_id);
              return (
                <div key={st.id} className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs text-slate-500 font-mono flex flex-wrap items-center gap-1.5">
                      <span>{st.reference_code}</span>
                      <span>·</span>
                      <span className={st.status === 'PAID' ? 'text-emerald-700 font-semibold' : 'text-amber-700 font-semibold'}>
                        {st.status}
                      </span>
                      {stCycleName && (
                        <span className="font-sans px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[10px] font-medium">
                          {stCycleName}
                        </span>
                      )}
                      {st.paid_at && <span>· {st.paid_at.slice(0, 10)}</span>}
                    </div>
                    <div className="text-sm font-semibold text-slate-900 flex items-center gap-2 mt-0.5">
                      <span>{memberName(st.from_member_id)}</span>
                      <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span>{memberName(st.to_member_id)}</span>
                    </div>
                  </div>
                  <span className="font-mono text-sm font-bold text-slate-900 tabular-nums shrink-0">
                    {formatCurrency(st.amount, workspace.base_currency)}
                  </span>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Inter-Cycle Rollover Wizard */}
      {cycle.status !== 'CLOSED' && (
        <form onSubmit={handleRollover} className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Repeat className="w-4 h-4 text-emerald-600" />
            <h3 className="text-base font-bold text-slate-900">
              {lang === 'vi' ? 'Chuyển số dư sang kỳ mới' : 'Rollover to Next Cycle'}
            </h3>
          </div>
          <p className="text-xs text-slate-500">
            {lang === 'vi'
              ? 'Khóa sổ kỳ hiện tại và tự động chuyển tiền tồn quỹ cùng công nợ sang kỳ tiếp theo. Thành viên rời nhóm còn nợ sẽ được theo dõi tại Sổ Công Nợ Quá Hạn.'
              : 'Closes this cycle and carries forward remaining pool funds and member balances to the next cycle.'}
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-600">{lang === 'vi' ? 'Tên kỳ mới' : 'Next Cycle Name'}</label>
              <input
                type="text"
                required
                value={nextCycleName}
                onChange={(e) => setNextCycleName(e.target.value)}
                className="w-full h-10 rounded-xl border border-slate-200 px-3 text-xs"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-600">{lang === 'vi' ? 'Mã kỳ mới' : 'Next Cycle Code'}</label>
              <input
                type="text"
                required
                value={nextCycleCode}
                onChange={(e) => setNextCycleCode(e.target.value)}
                className="w-full h-10 rounded-xl border border-slate-200 px-3 text-xs font-mono uppercase"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-600">{lang === 'vi' ? 'Cách chuyển số dư' : 'Rollover Method'}</label>
              <AppSelect
                value={rolloverMode}
                onChange={(val) => setRolloverMode(val as RolloverMode)}
                className="w-full"
                options={[
                  { value: 'FULL_ROLLOVER', label: lang === 'vi' ? 'Chuyển tồn quỹ & công nợ thành viên' : 'Pool & Member Balances' },
                  { value: 'POOL_ONLY_ROLLOVER', label: lang === 'vi' ? 'Chỉ chuyển tồn quỹ chung' : 'Shared Pool Only' },
                  { value: 'PARTIAL_ROLLOVER', label: lang === 'vi' ? 'Chốt khách vãng lai, giữ nhóm chính' : 'Settle Guests, Keep Core' },
                ]}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="text-xs font-medium text-slate-600">
              {lang === 'vi'
                ? 'Đánh dấu thành viên rời nhóm (nếu còn dư nợ sẽ ghi vào Sổ Công Nợ Quá Hạn):'
                : 'Select exiting members (unpaid debtors move to Overdue Debt Registry):'}
            </div>
            <div className="flex flex-wrap gap-2">
              {metrics.member_positions.map((pos) => {
                const selected = exitingIds.includes(pos.member_id);
                return (
                  <button
                    key={pos.member_id}
                    type="button"
                    onClick={() =>
                      setExitingIds((prev) =>
                        prev.includes(pos.member_id) ? prev.filter((x) => x !== pos.member_id) : [...prev, pos.member_id],
                      )
                    }
                    className={`min-h-[36px] px-3 rounded-lg border text-xs font-medium ${
                      selected
                        ? 'border-red-300 bg-red-50 text-red-800'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {pos.display_name} ({formatCurrency(pos.net_position, workspace.base_currency, true)})
                  </button>
                );
              })}
            </div>
          </div>

          <button
            type="submit"
            disabled={busy || !guards.canTransitionToSettling}
            className="min-h-[44px] px-5 rounded-xl bg-brand text-white text-xs font-semibold hover:bg-brand-hover disabled:opacity-40"
          >
            {busy ? '...' : lang === 'vi' ? 'Thực hiện Kết chuyển & Mở Kỳ N+1' : 'Execute Rollover & Open Cycle N+1'}
          </button>
        </form>
      )}

      {/* Global Overdue Debt Registry */}
      {overdueDebts.length > 0 && (
        <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-red-600" />
            <h3 className="text-sm font-bold text-slate-900">
              {lang === 'vi' ? 'Sổ Công Nợ Quá Hạn (Overdue Debt Registry)' : 'Overdue Debt Registry'}
            </h3>
          </div>
          <div className="divide-y divide-slate-100">
            {overdueDebts.map((d) => (
              <div key={d.id} className="py-3 flex items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-semibold text-slate-900">{d.member_name}</div>
                  <div className="text-xs text-slate-500">
                    {d.status === 'OPEN' ? (
                      <span className="text-red-600 font-semibold">OPEN</span>
                    ) : (
                      <span className="text-emerald-700 font-semibold">SETTLED</span>
                    )}{' '}
                    · {d.created_at.slice(0, 10)}
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <span className="font-mono text-sm font-bold text-slate-900">
                    {formatCurrency(d.amount, workspace.base_currency)}
                  </span>
                  {d.status === 'OPEN' && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={async () => {
                        if (!actorMember) return;
                        setBusy(true);
                        try {
                          await settleOverdueDebt(workspace.id, d, actorMember);
                          onToast(lang === 'vi' ? 'Đã tất toán công nợ quá hạn.' : 'Overdue debt settled.');
                        } finally {
                          setBusy(false);
                        }
                      }}
                      className="min-h-[36px] px-3 rounded-lg bg-emerald-600 text-white text-xs font-semibold"
                    >
                      {lang === 'vi' ? 'Đã thu nợ' : 'Mark Settled'}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
