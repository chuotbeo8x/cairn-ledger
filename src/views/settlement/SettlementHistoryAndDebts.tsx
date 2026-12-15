import React, { useState } from 'react';
import { ChevronDown, ShieldAlert } from 'lucide-react';
import {
  Cycle,
  Fund,
  Lang,
  OverdueDebt,
  PaymentAccount,
  SettlementItem,
  SYSTEM_POOL_ID,
  Workspace,
  WorkspaceMember,
} from '../../types/ledger.ts';
import { formatCurrency, formatDate } from '../../core/ledgerMath.ts';
import { settleOverdueDebt } from '../../services/ledger/cycleAndSettlementService.ts';
import { SettlementRow } from './SettlementRow.tsx';

const HISTORY_PREVIEW = 6;

export interface SettlementHistoryAndDebtsProps {
  workspace: Workspace;
  cycles: Cycle[];
  funds: Fund[];
  accounts: PaymentAccount[];
  actorMember: WorkspaceMember | undefined;
  isAdminRole: boolean;
  lang: Lang;
  busy: boolean;
  setBusy: (v: boolean) => void;
  pastSettlements: SettlementItem[];
  overdueDebts: OverdueDebt[];
  cycleNameById: Map<string, string>;
  memberName: (id: string) => string;
  renderPaidItemMaintenance: (st: SettlementItem) => React.ReactNode;
  onToast: (msg: string) => void;
}

export const SettlementHistoryAndDebts: React.FC<SettlementHistoryAndDebtsProps> = ({
  workspace,
  cycles,
  funds,
  accounts,
  actorMember,
  isAdminRole,
  lang,
  busy,
  setBusy,
  pastSettlements,
  overdueDebts,
  cycleNameById,
  memberName,
  renderPaidItemMaintenance,
  onToast,
}) => {
  const [showHistorySection, setShowHistorySection] = useState(false);
  const [showAllHistory, setShowAllHistory] = useState(false);

  return (
    <>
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
    </>
  );
};
