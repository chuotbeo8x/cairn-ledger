import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronUp,
  FileCheck2,
  Lock,
  Pencil,
  RotateCcw,
  Search,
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
import { formatCurrency, maskDisplayName } from '../core/ledgerMath.ts';
import { reviewPendingTransaction } from '../services/ledgerService.ts';
import { useDict } from '../i18n/translations.ts';
import { AppSelect } from '../components/AppSelect.tsx';

interface LedgerViewProps {
  workspace: Workspace;
  cycle: Cycle | undefined;
  members: WorkspaceMember[];
  funds: Fund[];
  accounts: PaymentAccount[];
  transactions: LedgerTransaction[];
  actorMember?: WorkspaceMember;
  lang: Lang;
  onCreateCounterTx: (parentTx: LedgerTransaction) => void;
  onEditPendingTx?: (tx: LedgerTransaction) => void;
  onOpenComposer: () => void;
  onToast?: (msg: string) => void;
}

export const LedgerView: React.FC<LedgerViewProps> = ({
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
      <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-600">
          <div className="inline-flex items-center gap-1.5">
            <Lock className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
            <span>
              {lang === 'vi'
                ? 'Chưa duyệt được sửa trực tiếp · Đã ghi sổ được khóa bảo toàn và điều chỉnh bằng nút Hoàn tác 1 chạm.'
                : 'Pending entries can be edited · Confirmed entries stay locked and adjust via 1-click Reversal.'}
            </span>
          </div>
          <span className="font-mono text-slate-500 shrink-0">
            {filtered.length} {lang === 'vi' ? 'bút toán' : 'entries'}
          </span>
        </div>

        <div className="flex flex-col lg:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t.common.searchPlaceholder}
              className="w-full h-11 pl-10 pr-3 rounded-xl border border-slate-200 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand/30"
            />
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            {txTypeOptions.map((opt) => (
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
                {opt === 'ALL' ? t.common.all : t.txTypes[opt]}
              </button>
            ))}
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

      {/* Desktop High-Density Table */}
      <div className="hidden lg:block bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
              <th className="py-3 px-4 w-16">#</th>
              <th className="py-3 px-3">{lang === 'vi' ? 'Nội dung & Chứng từ' : 'Entry & Ref'}</th>
              <th className="py-3 px-3">{lang === 'vi' ? 'Người chi / Quỹ / TK' : 'Payer / Fund / Acct'}</th>
              <th className="py-3 px-3">{lang === 'vi' ? 'Trạng thái' : 'Status'}</th>
              <th className="py-3 px-4 text-right">{lang === 'vi' ? 'Số tiền' : 'Amount'}</th>
              <th className="py-3 px-4 text-right">{lang === 'vi' ? 'Thao tác' : 'Action'}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 text-sm">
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
                  <tr className="hover:bg-slate-50/80 transition-colors">
                    <td className="py-3 px-4 font-mono text-xs text-slate-500 align-top">
                      #{tx.server_seq}
                    </td>
                    <td className="py-3 px-3 align-top">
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
                          <div className="font-semibold text-slate-900 group-hover:text-emerald-700 inline-flex items-center gap-1.5">
                            <span>{tx.title}</span>
                            {isExpanded ? (
                              <ChevronUp className="w-3.5 h-3.5 text-slate-400" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                            )}
                          </div>
                          <div className="text-xs text-slate-500 mt-0.5">
                            {t.txTypes[tx.tx_type]} · {tx.occurred_at.slice(0, 10)}
                            {tx.transfer_tag && ` · ${tx.transfer_tag}`}
                            {tx.e_invoice_number && ` · HĐĐT ${tx.e_invoice_tax_code}/${tx.e_invoice_number}`}
                            {hasReversal && (
                              <span className="text-amber-700 font-medium">
                                {' '}· {lang === 'vi' ? 'Đã có hoàn tác' : 'Reversed'}
                              </span>
                            )}
                          </div>
                          {isSelfMakerOrg && (
                            <div className="text-[11px] text-amber-700 mt-0.5">
                              {lang === 'vi'
                                ? 'Phiếu do bạn lập — nên để quản trị viên khác duyệt (kiểm soát 2 người).'
                                : 'You created this entry — consider having another approver sign off.'}
                            </div>
                          )}
                        </div>
                      </button>
                    </td>
                    <td className="py-3 px-3 text-xs text-slate-600 align-top">
                      <div className="font-medium text-slate-800">{memberName(tx.payer_member_id)}</div>
                      <div className="text-slate-500">
                        {fundName(tx.fund_id)} · {accountName(tx.payment_account_id)}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-xs align-top">
                      <span
                        className={`font-semibold ${
                          tx.status === 'APPROVED'
                            ? 'text-emerald-700'
                            : tx.status === 'PENDING'
                              ? 'text-amber-700'
                              : 'text-red-600'
                        }`}
                      >
                        {tx.status === 'APPROVED'
                          ? t.common.approved
                          : tx.status === 'PENDING'
                            ? t.common.pendingApproval
                            : t.common.rejected}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right align-top">
                      <div
                        className={`font-mono font-semibold tabular-nums ${
                          isInflow ? 'text-emerald-700' : 'text-slate-900'
                        }`}
                      >
                        {isInflow ? '+' : '-'}
                        {formatCurrency(tx.base_amount, workspace.base_currency)}
                      </div>
                      {tx.original_currency !== workspace.base_currency && (
                        <div className="text-[11px] font-mono text-slate-400 tabular-nums">
                          {formatCurrency(tx.original_amount, tx.original_currency)} @ {tx.exchange_rate}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right align-top">
                      {tx.status === 'PENDING' && cycle?.status === 'OPEN' && actorMember && (
                        <div className="inline-flex items-center gap-1.5">
                          {onEditPendingTx && (
                            <button
                              type="button"
                              disabled={reviewingId === tx.id}
                              onClick={() => onEditPendingTx(tx)}
                              className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 text-slate-700 text-xs font-medium hover:bg-slate-50 disabled:opacity-50 inline-flex items-center gap-1"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                              <span>{lang === 'vi' ? 'Sửa' : 'Edit'}</span>
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={reviewingId === tx.id}
                            onClick={() => handleReviewPending(tx, 'APPROVED')}
                            className="min-h-[34px] px-2.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 disabled:opacity-50 inline-flex items-center gap-1"
                          >
                            <Check className="w-3.5 h-3.5" />
                            <span>{lang === 'vi' ? 'Duyệt' : 'Approve'}</span>
                          </button>
                          <button
                            type="button"
                            disabled={reviewingId === tx.id}
                            onClick={() => handleReviewPending(tx, 'REJECTED')}
                            className="min-h-[34px] px-2.5 rounded-lg border border-red-200 text-red-700 text-xs font-semibold hover:bg-red-50 disabled:opacity-50 inline-flex items-center gap-1"
                          >
                            <X className="w-3.5 h-3.5" />
                            <span>{lang === 'vi' ? 'Từ chối' : 'Reject'}</span>
                          </button>
                        </div>
                      )}
                      {canReverseTx(tx) && (
                        <button
                          type="button"
                          onClick={() => onCreateCounterTx(tx)}
                          className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>
                            {tx.tx_type === 'EXPENSE'
                              ? lang === 'vi'
                                ? 'Hoàn tác / Hoàn tiền'
                                : 'Reverse / Refund'
                              : lang === 'vi'
                                ? 'Hoàn tác'
                                : 'Reverse'}
                          </span>
                        </button>
                      )}
                      {tx.status === 'APPROVED' && cycle?.status === 'OPEN' && tx.tx_type === 'ADVANCE' && (
                        <button
                          type="button"
                          onClick={() => onCreateCounterTx(tx)}
                          className="min-h-[34px] px-2.5 rounded-lg border border-emerald-200 bg-emerald-50 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 inline-flex items-center gap-1"
                        >
                          <FileCheck2 className="w-3.5 h-3.5" />
                          <span>{t.common.settleAdvance}</span>
                        </button>
                      )}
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
                        {tx.splits.length > 0 && (
                          <div className="space-y-1">
                            <div className="font-semibold text-slate-700">
                              {lang === 'vi' ? 'Chi tiết chia tiền' : 'Split Allocation'} ({tx.split_mode})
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
                  <p className="text-sm text-slate-500">{t.common.emptyLedger}</p>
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

      {/* Mobile Touch-Friendly Card List */}
      <div className="lg:hidden space-y-2.5">
        {visibleTransactions.map((tx) => {
          const isExpanded = expandedId === tx.id;
          const isInflow = isInflowTx(tx);
          const hasReversal = reversedParentIds.has(tx.id);
          const isSelfMakerOrg =
            workspace.mode === 'ORGANIZATION' &&
            tx.status === 'PENDING' &&
            actorMember?.id === tx.created_by_member_id;
          return (
            <div key={tx.id} className="app-surface rounded-2xl p-4 space-y-2.5">
              <div
                onClick={() => setExpandedId(isExpanded ? null : tx.id)}
                className="flex items-start justify-between gap-3 cursor-pointer"
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  <div
                    className={`mt-0.5 w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${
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
                      <RotateCcw className="w-4 h-4" />
                    ) : tx.tx_type === 'TRANSFER' ? (
                      <ArrowLeftRight className="w-4 h-4" />
                    ) : isInflow ? (
                      <ArrowDownLeft className="w-4 h-4" />
                    ) : (
                      <ArrowUpRight className="w-4 h-4" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs text-slate-500">
                      <span className="font-mono">#{tx.server_seq}</span> · {t.txTypes[tx.tx_type]} ·{' '}
                      <span
                        className={`font-semibold ${
                          tx.status === 'APPROVED'
                            ? 'text-emerald-700'
                            : tx.status === 'PENDING'
                              ? 'text-amber-700'
                              : 'text-red-600'
                        }`}
                      >
                        {tx.status === 'APPROVED'
                          ? t.common.approved
                          : tx.status === 'PENDING'
                            ? t.common.pendingApproval
                            : t.common.rejected}
                      </span>
                      {hasReversal && (
                        <span className="text-amber-700 font-medium">
                          {' '}· {lang === 'vi' ? 'Đã hoàn tác' : 'Reversed'}
                        </span>
                      )}
                    </div>
                    <div className="text-sm font-semibold text-slate-900 mt-0.5 truncate">{tx.title}</div>
                    <div className="text-xs text-slate-500 mt-0.5 truncate">
                      {memberName(tx.payer_member_id)} · {tx.occurred_at.slice(0, 10)}
                    </div>
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className={`font-mono text-sm font-bold tabular-nums ${isInflow ? 'text-emerald-700' : 'text-slate-900'}`}>
                    {isInflow ? '+' : '-'}
                    {formatCurrency(tx.base_amount, workspace.base_currency)}
                  </div>
                  {tx.original_currency !== workspace.base_currency && (
                    <div className="text-[11px] font-mono text-slate-400">
                      {formatCurrency(tx.original_amount, tx.original_currency)}
                    </div>
                  )}
                </div>
              </div>

              {isExpanded && (
                <div className="pt-2.5 border-t border-slate-100 text-xs space-y-2">
                  <div className="text-slate-600">
                    {fundName(tx.fund_id)} · {accountName(tx.payment_account_id)}
                  </div>
                  {tx.notes && <p className="text-slate-600">{tx.notes}</p>}
                  {isSelfMakerOrg && (
                    <p className="text-[11px] text-amber-700">
                      {lang === 'vi'
                        ? 'Phiếu do bạn lập — nên để quản trị viên khác duyệt (kiểm soát 2 người).'
                        : 'You created this entry — consider having another approver sign off.'}
                    </p>
                  )}
                  {tx.splits.length > 0 && (
                    <div className="space-y-1">
                      {tx.splits.map((s) => (
                        <div key={s.member_id} className="flex justify-between py-1 border-b border-slate-50">
                          <span className="text-slate-700">{memberName(s.member_id)}</span>
                          <span className="font-mono font-semibold">{formatCurrency(s.amount, workspace.base_currency)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                  {tx.status === 'PENDING' && cycle?.status === 'OPEN' && actorMember && (
                    <div className="space-y-2 pt-1">
                      {onEditPendingTx && (
                        <button
                          type="button"
                          disabled={reviewingId === tx.id}
                          onClick={() => onEditPendingTx(tx)}
                          className="w-full min-h-[44px] rounded-xl border border-slate-200 text-slate-800 font-semibold hover:bg-slate-50 inline-flex items-center justify-center gap-1.5"
                        >
                          <Pencil className="w-4 h-4" />
                          <span>{lang === 'vi' ? 'Chỉnh sửa phiếu chờ duyệt' : 'Edit Pending Entry'}</span>
                        </button>
                      )}
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          disabled={reviewingId === tx.id}
                          onClick={() => handleReviewPending(tx, 'APPROVED')}
                          className="min-h-[44px] rounded-xl bg-emerald-600 text-white font-semibold hover:bg-emerald-700 disabled:opacity-50 inline-flex items-center justify-center gap-1.5"
                        >
                          <Check className="w-4 h-4" />
                          <span>{lang === 'vi' ? 'Duyệt' : 'Approve'}</span>
                        </button>
                        <button
                          type="button"
                          disabled={reviewingId === tx.id}
                          onClick={() => handleReviewPending(tx, 'REJECTED')}
                          className="min-h-[44px] rounded-xl border border-red-200 text-red-700 font-semibold hover:bg-red-50 disabled:opacity-50 inline-flex items-center justify-center gap-1.5"
                        >
                          <X className="w-4 h-4" />
                          <span>{lang === 'vi' ? 'Từ chối' : 'Reject'}</span>
                        </button>
                      </div>
                    </div>
                  )}
                  {(canReverseTx(tx) || (tx.status === 'APPROVED' && cycle?.status === 'OPEN' && tx.tx_type === 'ADVANCE')) && (
                    <button
                      type="button"
                      onClick={() => onCreateCounterTx(tx)}
                      className="w-full min-h-[44px] rounded-xl border border-slate-200 font-semibold text-slate-800 hover:bg-slate-50"
                    >
                      {tx.tx_type === 'ADVANCE'
                        ? t.common.settleAdvance
                        : tx.tx_type === 'EXPENSE'
                          ? lang === 'vi'
                            ? 'Hoàn tác / Hoàn tiền'
                            : 'Reverse / Refund'
                          : lang === 'vi'
                            ? 'Hoàn tác giao dịch'
                            : 'Reverse Transaction'}
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}
        {filtered.length === 0 && (
          <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center space-y-3">
            <p className="text-sm text-slate-500">{t.common.emptyLedger}</p>
            <button
              type="button"
              onClick={onOpenComposer}
              className="min-h-[44px] px-4 rounded-xl bg-brand text-white hover:bg-brand-hover text-xs font-semibold"
            >
              {t.common.logFirstEntry}
            </button>
          </div>
        )}
      </div>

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
};
