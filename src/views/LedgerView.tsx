import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronUp,
  FileCheck2,
  LayoutGrid,
  Lock,
  Pencil,
  RotateCcw,
  Search,
  Table2,
  X,
} from 'lucide-react';
import {
  Cycle,
  Fund,
  Lang,
  LedgerTransaction,
  PaymentAccount,
  SYSTEM_POOL_ID,
  TxStatus,
  TxType,
  Workspace,
  WorkspaceMember,
} from '../types/ledger.ts';
import { formatCurrency, formatDate, maskDisplayName } from '../core/ledgerMath.ts';
import { reviewPendingTransaction } from '../services/ledgerService.ts';
import { useDict } from '../i18n/translations.ts';
import { AppSelect } from '../components/AppSelect.tsx';
import { LedgerCardView } from '../components/LedgerCardView.tsx';
import { ActionIconButton } from '../components/ActionIconButton.tsx';

interface LedgerViewProps {
  workspace: Workspace;
  cycle: Cycle | undefined;
  members: WorkspaceMember[];
  funds: Fund[];
  accounts: PaymentAccount[];
  transactions: LedgerTransaction[];
  actorMember?: WorkspaceMember;
  lang: Lang;
  onCreateCounterTx: (parentTx: LedgerTransaction, intent?: 'reverse' | 'refund') => void;
  onEditPendingTx?: (tx: LedgerTransaction) => void;
  onOpenComposer: () => void;
  onToast?: (msg: string) => void;
  privacyVersion?: string;
}

export const LedgerView: React.FC<LedgerViewProps> = React.memo(({
  workspace,
  cycle,
  members,
  funds,
  accounts,
  transactions,
  actorMember,
  lang,
  onCreateCounterTx,
  onEditPendingTx,
  onOpenComposer,
  onToast,
}) => {
  const t = useDict(lang);
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'ALL' | TxType>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | TxStatus>('ALL');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'card' | 'table'>(() =>
    typeof window !== 'undefined' && window.innerWidth < 1024 ? 'card' : 'table',
  );
  const PAGE_SIZE = 25;
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [cycle?.id, typeFilter, statusFilter, search]);

  const txById = useMemo(
    () => new Map(transactions.map((item) => [item.id, item])),
    [transactions],
  );

  const reversedParentIds = useMemo(() => {
    const set = new Set<string>();
    for (const item of transactions) {
      if (
        item.status !== 'REJECTED' &&
        item.parent_transaction_id &&
        (item.tx_type === 'REFUND' || item.tx_type === 'TRANSFER')
      ) {
        set.add(item.parent_transaction_id);
      }
    }
    return set;
  }, [transactions]);

  const canReverseTx = (tx: LedgerTransaction) =>
    tx.status === 'APPROVED' &&
    cycle?.status === 'OPEN' &&
    (tx.tx_type === 'EXPENSE' ||
      tx.tx_type === 'CONTRIBUTION' ||
      (tx.tx_type === 'TRANSFER' && tx.transfer_tag === 'INTERNAL'));

  const isInflowTx = (tx: LedgerTransaction) => {
    if (tx.tx_type === 'CONTRIBUTION') return true;
    if (tx.tx_type === 'REFUND') {
      const parent = tx.parent_transaction_id ? txById.get(tx.parent_transaction_id) : undefined;
      return parent?.tx_type !== 'CONTRIBUTION';
    }
    return false;
  };

  const handleReviewPending = async (tx: LedgerTransaction, decision: 'APPROVED' | 'REJECTED') => {
    if (!actorMember) return;
    setReviewingId(tx.id);
    try {
      await reviewPendingTransaction({
        workspaceId: workspace.id,
        tx,
        decision,
        approver: actorMember,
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

  const memberName = (id: string) =>
    id === SYSTEM_POOL_ID
      ? t.common.pool
      : maskDisplayName(members.find((m) => m.id === id)?.display_name ?? id);
  const fundName = (id: string) => funds.find((f) => f.id === id)?.name ?? '—';
  const accountName = (id: string) => accounts.find((a) => a.id === id)?.name ?? '—';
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

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return transactions.filter((tx) => {
      if (cycle && tx.cycle_id !== cycle.id) return false;
      if (typeFilter !== 'ALL' && tx.tx_type !== typeFilter) return false;
      if (statusFilter !== 'ALL' && tx.status !== statusFilter) return false;
      if (!q) return true;
      return (
        tx.title.toLowerCase().includes(q) ||
        tx.notes.toLowerCase().includes(q) ||
        tx.e_invoice_number.toLowerCase().includes(q) ||
        tx.e_invoice_tax_code.toLowerCase().includes(q) ||
        memberName(tx.payer_member_id).toLowerCase().includes(q) ||
        `#${tx.server_seq}`.includes(q)
      );
    });
  }, [transactions, cycle, typeFilter, statusFilter, search, members]);

  const visibleTransactions = useMemo(
    () => filtered.slice(0, visibleCount),
    [filtered, visibleCount],
  );
  const remainingCount = Math.max(0, filtered.length - visibleTransactions.length);

  const txTypeOptions: Array<'ALL' | TxType> =
    workspace.mode === 'ORGANIZATION'
      ? ['ALL', 'CONTRIBUTION', 'EXPENSE', 'ADVANCE', 'SETTLE_ADVANCE', 'REFUND', 'TRANSFER']
      : ['ALL', 'CONTRIBUTION', 'EXPENSE', 'REFUND', 'TRANSFER'];

  return (
    <div className="space-y-4">
      {/* Append-Only Notice & Filters */}
      <div className="bg-white border border-slate-200/95 shadow-xs rounded-2xl p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-600">
          <div className="inline-flex items-center gap-1.5">
            <Lock className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
            <span>
              {lang === 'vi'
                ? 'Phiếu chờ duyệt có thể sửa trực tiếp · Giao dịch đã xác nhận được giữ nguyên và điều chỉnh bằng nút Hoàn tác.'
                : 'Pending entries can be edited · Confirmed entries stay locked and adjust via 1-click Reversal.'}
            </span>
          </div>
          <div className="flex items-center justify-between sm:justify-end gap-2.5 shrink-0">
            <span className="font-mono font-semibold text-slate-600">
              {filtered.length} {lang === 'vi' ? 'giao dịch' : 'entries'}
            </span>
            <div
              role="group"
              aria-label={lang === 'vi' ? 'Chế độ hiển thị sổ thu chi' : 'Transaction view mode'}
              className="inline-flex items-center rounded-xl bg-slate-100 p-0.5 border border-slate-200"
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
        </div>

        <div className="flex flex-col lg:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t.common.searchPlaceholder}
              className="w-full h-11 pl-10 pr-3 rounded-xl border border-slate-300 text-sm text-slate-900 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-brand/30"
            />
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            {txTypeOptions.map((opt) => {
              const optLabel =
                opt === 'ALL'
                  ? t.common.all
                  : opt === 'CONTRIBUTION' && workspace.mode === 'PERSONAL'
                    ? lang === 'vi'
                      ? 'Thu nhập'
                      : 'Income'
                    : opt === 'CONTRIBUTION' && workspace.mode === 'ORGANIZATION'
                      ? lang === 'vi'
                        ? 'Thu ngân sách'
                        : 'Budget Inflow'
                      : t.txTypes[opt];
              return (
                <button
                  key={opt}
                  type="button"
                  onClick={() => setTypeFilter(opt)}
                  className={`min-h-[40px] px-3 rounded-xl text-xs font-semibold whitespace-nowrap transition-colors ${
                    typeFilter === opt
                      ? 'bg-brand text-white hover:bg-brand-hover'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {optLabel}
                </button>
              );
            })}
          </div>

          <AppSelect
            value={statusFilter}
            onChange={(val) => setStatusFilter(val as 'ALL' | TxStatus)}
            className="h-11 font-semibold text-slate-700"
            options={[
              { value: 'ALL', label: lang === 'vi' ? 'Mọi trạng thái' : 'All Status' },
              { value: 'APPROVED', label: t.common.approved },
              { value: 'PENDING', label: t.common.pendingApproval },
              { value: 'REJECTED', label: t.common.rejected },
            ]}
          />
        </div>
      </div>

      {/* Data Table View or Touch-Friendly Card View */}
      {viewMode === 'table' ? (
        <div
          data-table="true"
          className="bg-white border border-slate-200/95 shadow-xs rounded-2xl overflow-hidden"
        >
          <div className="overflow-x-auto snap-x snap-mandatory">
            <table className="w-full min-w-[840px] text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-100/80 text-[11px] font-bold text-slate-600 uppercase tracking-wider">
                <th className="py-3 px-4 w-14 whitespace-nowrap snap-start">#</th>
                <th className="py-3 px-3 snap-start">{lang === 'vi' ? 'Nội dung giao dịch' : 'Transaction'}</th>
                <th className="py-3 px-3 snap-start">{lang === 'vi' ? 'Người chi & Nguồn tiền' : 'Payer & Source'}</th>
                <th className="py-3 px-3 whitespace-nowrap snap-start">{lang === 'vi' ? 'Trạng thái' : 'Status'}</th>
                <th className="py-3 px-4 text-right min-w-[156px] whitespace-nowrap snap-start">{lang === 'vi' ? 'Số tiền' : 'Amount'}</th>
                <th className="py-3 px-4 text-right w-24 whitespace-nowrap snap-start">
                  {lang === 'vi' ? 'Thao tác' : 'Action'}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/80 text-sm">
              {visibleTransactions.map((tx) => {
                const isExpanded = expandedId === tx.id;
                const isInflow = isInflowTx(tx);
                const hasReversal = reversedParentIds.has(tx.id);
                const isSelfMakerOrg =
                  workspace.mode === 'ORGANIZATION' &&
                  tx.status === 'PENDING' &&
                  actorMember?.id === tx.created_by_member_id;
                return (
                  <React.Fragment key={tx.id}>
                    <tr className="hover:bg-slate-50 transition-colors">
                      <td className="py-3 px-4 font-mono text-xs font-medium text-slate-600 align-top snap-start">
                        #{tx.server_seq}
                      </td>
                      <td className="py-3 px-3 align-top snap-start">
                      <button
                        type="button"
                        onClick={() => setExpandedId(isExpanded ? null : tx.id)}
                        className="text-left group flex items-start gap-2.5"
                      >
                        <div
                          className={`mt-0.5 w-8 h-8 rounded-xl border flex items-center justify-center shrink-0 ${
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
                            <RotateCcw className="w-3.5 h-3.5" />
                          ) : tx.tx_type === 'TRANSFER' ? (
                            <ArrowLeftRight className="w-3.5 h-3.5" />
                          ) : isInflow ? (
                            <ArrowDownLeft className="w-3.5 h-3.5" />
                          ) : (
                            <ArrowUpRight className="w-3.5 h-3.5" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900 group-hover:text-brand inline-flex items-center gap-1.5">
                            <span>{tx.title}</span>
                            {isExpanded ? (
                              <ChevronUp className="w-3.5 h-3.5 text-slate-500" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5 text-slate-500" />
                            )}
                          </div>
                          <div className="text-xs text-slate-600 mt-0.5">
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
                            {hasReversal && (
                              <span className="text-amber-800 font-semibold">
                                {' '}· {lang === 'vi' ? 'Đã có hoàn tác' : 'Reversed'}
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
                    <td className="py-3 px-3 text-xs text-slate-600 align-top snap-start">
                      <div className="font-semibold text-slate-900">{memberName(tx.payer_member_id)}</div>
                      <div className="text-slate-600">
                        {fundName(tx.fund_id)} · {accountName(tx.payment_account_id)}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-xs align-top whitespace-nowrap snap-start">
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
                    <td className="py-3 px-4 text-right align-top whitespace-nowrap min-w-[156px] snap-start">
                      <div
                        className={`font-mono font-bold tabular-nums whitespace-nowrap ${
                          isInflow ? 'text-emerald-700' : 'text-slate-900'
                        }`}
                      >
                        {isInflow ? '+' : '-'}
                        {formatCurrency(tx.base_amount, workspace.base_currency)}
                      </div>
                      {tx.original_currency !== workspace.base_currency && (
                        <div className="text-[11px] font-mono text-slate-600 tabular-nums whitespace-nowrap">
                          {formatCurrency(tx.original_amount, tx.original_currency)} @ {tx.exchange_rate}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right align-top whitespace-nowrap snap-start">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        {tx.status === 'PENDING' && cycle?.status === 'OPEN' && actorMember && (
                          <>
                            {onEditPendingTx && (
                              <ActionIconButton
                                icon={<Pencil className="w-3.5 h-3.5" />}
                                tooltip={lang === 'vi' ? 'Sửa phiếu chờ duyệt' : 'Edit pending entry'}
                                disabled={reviewingId === tx.id}
                                onClick={() => onEditPendingTx(tx)}
                              />
                            )}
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

                        {canReverseTx(tx) && tx.tx_type === 'EXPENSE' && (
                          <>
                            <ActionIconButton
                              icon={<RotateCcw className="w-3.5 h-3.5" />}
                              tooltip={
                                lang === 'vi'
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

                        {tx.status === 'APPROVED' && cycle?.status === 'OPEN' && tx.tx_type === 'ADVANCE' && (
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
            {filtered.length === 0 && (
              <tr>
                <td colSpan={6} className="py-12 text-center space-y-3">
                  <p className="text-sm text-slate-600">{t.common.emptyLedger}</p>
                  <button
                    type="button"
                    onClick={onOpenComposer}
                    className="min-h-[44px] px-4 rounded-xl bg-brand text-white hover:bg-brand-hover text-xs font-semibold"
                  >
                    {t.common.logFirstEntry}
                  </button>
                </td>
              </tr>
            )}
            </tbody>
          </table>
        </div>
      </div>
      ) : (
        <LedgerCardView
          transactions={visibleTransactions}
          workspace={workspace}
          cycle={cycle}
          actorMember={actorMember}
          lang={lang}
          expandedId={expandedId}
          reviewingId={reviewingId}
          reversedParentIds={reversedParentIds}
          memberName={memberName}
          fundName={fundName}
          accountName={accountName}
          isInflowTx={isInflowTx}
          canReverseTx={canReverseTx}
          onToggleExpand={(id) => setExpandedId((prev) => (prev === id ? null : id))}
          onReviewPending={handleReviewPending}
          onEditPendingTx={onEditPendingTx}
          onCreateCounterTx={onCreateCounterTx}
          onOpenComposer={onOpenComposer}
        />
      )}

      {remainingCount > 0 && (
        <div className="flex justify-center pt-1">
          <button
            type="button"
            onClick={() => setVisibleCount((prev) => prev + PAGE_SIZE)}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 hover:border-slate-300 text-xs font-bold text-slate-700 shadow-xs transition-all"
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
