import React from 'react';
import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  Calendar,
  Check,
  ChevronDown,
  ChevronUp,
  FileCheck2,
  Pencil,
  RotateCcw,
  User,
  Wallet,
  X,
} from 'lucide-react';
import {
  Cycle,
  Lang,
  LedgerTransaction,
  Workspace,
  WorkspaceMember,
} from '../types/ledger.ts';
import { formatCurrency, formatDate } from '../core/ledgerMath.ts';
import { useDict } from '../i18n/translations.ts';

export interface LedgerCardViewProps {
  transactions: LedgerTransaction[];
  workspace: Workspace;
  cycle: Cycle | undefined;
  actorMember?: WorkspaceMember;
  lang: Lang;
  expandedId: string | null;
  reviewingId: string | null;
  reversedParentIds: Set<string>;
  memberName: (id: string) => string;
  fundName: (id: string) => string;
  accountName: (id: string) => string;
  isInflowTx: (tx: LedgerTransaction) => boolean;
  canReverseTx: (tx: LedgerTransaction) => boolean;
  onToggleExpand: (id: string) => void;
  onReviewPending: (tx: LedgerTransaction, decision: 'APPROVED' | 'REJECTED') => void;
  onEditPendingTx?: (tx: LedgerTransaction) => void;
  onCreateCounterTx: (parentTx: LedgerTransaction) => void;
  onOpenComposer: () => void;
}

export const LedgerCardView: React.FC<LedgerCardViewProps> = ({
  transactions,
  workspace,
  cycle,
  actorMember,
  lang,
  expandedId,
  reviewingId,
  reversedParentIds,
  memberName,
  fundName,
  accountName,
  isInflowTx,
  canReverseTx,
  onToggleExpand,
  onReviewPending,
  onEditPendingTx,
  onCreateCounterTx,
  onOpenComposer,
}) => {
  const t = useDict(lang);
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

  if (transactions.length === 0) {
    return (
      <div
        data-table="true"
        className="bg-white border border-slate-200 rounded-2xl p-6 text-center space-y-3"
      >
        <p className="text-base text-slate-600">{t.common.emptyLedger}</p>
        <button
          type="button"
          onClick={onOpenComposer}
          className="min-h-[44px] px-5 rounded-xl bg-brand text-white hover:bg-brand-hover text-base font-semibold"
        >
          {t.common.logFirstEntry}
        </button>
      </div>
    );
  }

  return (
    <div data-table="true" className="grid grid-cols-1 md:grid-cols-2 gap-3">
      {transactions.map((tx) => {
        const isExpanded = expandedId === tx.id;
        const isInflow = isInflowTx(tx);
        const hasReversal = reversedParentIds.has(tx.id);
        const isSelfMakerOrg =
          workspace.mode === 'ORGANIZATION' &&
          tx.status === 'PENDING' &&
          actorMember?.id === tx.created_by_member_id;

        const statusLabel =
          tx.status === 'APPROVED'
            ? t.common.approved
            : tx.status === 'PENDING'
              ? t.common.pendingApproval
              : t.common.rejected;

        const statusBadgeTone =
          tx.status === 'APPROVED'
            ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
            : tx.status === 'PENDING'
              ? 'bg-amber-50 border-amber-300 text-amber-900'
              : 'bg-rose-50 border-rose-300 text-rose-800';

        return (
          <article
            key={tx.id}
            className="app-surface rounded-2xl p-4 space-y-3 min-w-0"
          >
            {/* Clickable Card Summary Header (all display text >= 16px) */}
            <button
              type="button"
              onClick={() => onToggleExpand(tx.id)}
              aria-expanded={isExpanded}
              className="w-full text-left space-y-3 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 rounded-xl"
            >
              {/* Top Row: Icon + Title + Expand chevron */}
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3 min-w-0">
                  <div
                    className={`mt-0.5 w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${
                      tx.tx_type === 'REFUND'
                        ? 'bg-amber-50 border-amber-300/80 text-amber-800'
                        : tx.tx_type === 'TRANSFER'
                          ? 'bg-sky-50 border-sky-300/80 text-brand'
                          : isInflow
                            ? 'bg-emerald-50 border-emerald-300/80 text-emerald-800'
                            : 'bg-slate-100 border-slate-300/80 text-slate-800'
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
                    <h4 className="text-base font-bold text-slate-950 leading-snug break-words">
                      {tx.title}
                    </h4>
                    <div className="text-base text-slate-600 leading-snug flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                      <span className="font-mono font-medium">#{tx.server_seq}</span>
                      <span aria-hidden="true" className="text-slate-400">·</span>
                      <span>{t.txTypes[tx.tx_type]}</span>
                    </div>
                  </div>
                </div>
                <span className="mt-1 text-slate-500 shrink-0">
                  {isExpanded ? (
                    <ChevronUp className="w-5 h-5" />
                  ) : (
                    <ChevronDown className="w-5 h-5" />
                  )}
                </span>
              </div>

              {/* Summary Metrics Strip: Amount, Member, Status (minimum 16px) */}
              <div className="rounded-xl bg-slate-100/80 border border-slate-200/90 p-3 space-y-2.5">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="text-base text-slate-600 font-semibold">
                    {lang === 'vi' ? 'Số tiền' : 'Amount'}
                  </span>
                  <div className="text-right">
                    <div
                      className={`font-mono text-lg font-bold tabular-nums leading-tight ${
                        isInflow ? 'text-emerald-700' : 'text-slate-950'
                      }`}
                    >
                      {isInflow ? '+' : '-'}
                      {formatCurrency(tx.base_amount, workspace.base_currency)}
                    </div>
                    {tx.original_currency !== workspace.base_currency && (
                      <div className="text-base font-mono text-slate-600 tabular-nums">
                        {formatCurrency(tx.original_amount, tx.original_currency)} @ {tx.exchange_rate}
                      </div>
                    )}
                  </div>
                </div>

                <div className="pt-2 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <div className="inline-flex items-center gap-1.5 min-w-0 text-base text-slate-900 font-semibold">
                    <User className="w-4 h-4 text-slate-600 shrink-0" />
                    <span className="truncate">{memberName(tx.payer_member_id)}</span>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <span
                      className={`inline-flex items-center px-2.5 py-0.5 rounded-lg border text-base font-semibold ${statusBadgeTone}`}
                    >
                      {statusLabel}
                    </span>
                    {hasReversal && (
                      <span className="inline-flex items-center px-2.5 py-0.5 rounded-lg border border-amber-300 bg-amber-50 text-amber-900 text-base font-medium">
                        {lang === 'vi' ? 'Đã hoàn tác' : 'Reversed'}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            </button>

            {/* Expanded Detail Panel */}
            {isExpanded && (
              <div className="pt-3 border-t border-slate-200/80 space-y-3 text-base">
                <div className="space-y-1.5 text-slate-700">
                  <div className="flex items-center gap-2">
                    <Calendar className="w-4 h-4 text-slate-600 shrink-0" />
                    <span className="font-mono tabular-nums font-medium">{formatDate(tx.occurred_at)}</span>
                    {tx.transfer_tag && (
                      <span className="text-slate-600">· {transferTagLabel(tx.transfer_tag)}</span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <Wallet className="w-4 h-4 text-slate-600 shrink-0" />
                    <span>
                      {fundName(tx.fund_id)} · {accountName(tx.payment_account_id)}
                    </span>
                  </div>
                  {tx.e_invoice_number && (
                    <div className="font-mono text-slate-600">
                      {lang === 'vi' ? 'Hóa đơn' : 'Invoice'} {tx.e_invoice_tax_code}/{tx.e_invoice_number}
                    </div>
                  )}
                </div>

                {tx.notes && (
                  <p className="text-base text-slate-700 bg-slate-50 rounded-xl px-3 py-2">
                    {tx.notes}
                  </p>
                )}

                {tx.parent_transaction_id && (
                  <p className="text-base text-slate-500 break-all">
                    {lang === 'vi' ? 'Liên kết giao dịch gốc' : 'Linked original entry'}:{' '}
                    <span className="font-mono">{tx.parent_transaction_id}</span>
                  </p>
                )}

                {isSelfMakerOrg && (
                  <p className="text-base text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
                    {lang === 'vi'
                      ? 'Phiếu do bạn tạo — nên để người quản lý khác xác nhận giúp minh bạch hơn.'
                      : 'You created this entry — consider having another approver sign off.'}
                  </p>
                )}

                {tx.splits.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-base font-semibold text-slate-800">
                      {lang === 'vi' ? 'Chi tiết chia tiền' : 'Split Breakdown'} ({splitModeLabel(tx.split_mode)})
                    </div>
                    <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white overflow-hidden">
                      {tx.splits.map((s) => (
                        <div
                          key={s.member_id}
                          className="flex items-center justify-between gap-2 px-3 py-2 text-base"
                        >
                          <span className="text-slate-700 truncate">{memberName(s.member_id)}</span>
                          <span className="font-mono font-semibold text-slate-900 tabular-nums shrink-0">
                            {formatCurrency(s.amount, workspace.base_currency)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {tx.status === 'PENDING' && cycle?.status === 'OPEN' && actorMember && (
                  <div className="space-y-2 pt-1">
                    {onEditPendingTx && (
                      <button
                        type="button"
                        disabled={reviewingId === tx.id}
                        onClick={() => onEditPendingTx(tx)}
                        className="w-full min-h-[44px] px-4 rounded-xl border border-slate-200 text-slate-800 text-base font-semibold hover:bg-slate-50 disabled:opacity-50 inline-flex items-center justify-center gap-2"
                      >
                        <Pencil className="w-4 h-4" />
                        <span>{lang === 'vi' ? 'Chỉnh sửa phiếu chờ duyệt' : 'Edit Pending Entry'}</span>
                      </button>
                    )}
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={reviewingId === tx.id}
                        onClick={() => onReviewPending(tx, 'APPROVED')}
                        className="min-h-[44px] px-3 rounded-xl bg-emerald-600 text-white text-base font-semibold hover:bg-emerald-700 disabled:opacity-50 inline-flex items-center justify-center gap-1.5"
                      >
                        <Check className="w-4 h-4" />
                        <span>{lang === 'vi' ? 'Duyệt' : 'Approve'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={reviewingId === tx.id}
                        onClick={() => onReviewPending(tx, 'REJECTED')}
                        className="min-h-[44px] px-3 rounded-xl border border-red-200 text-red-700 text-base font-semibold hover:bg-red-50 disabled:opacity-50 inline-flex items-center justify-center gap-1.5"
                      >
                        <X className="w-4 h-4" />
                        <span>{lang === 'vi' ? 'Từ chối' : 'Reject'}</span>
                      </button>
                    </div>
                  </div>
                )}

                {(canReverseTx(tx) ||
                  (tx.status === 'APPROVED' && cycle?.status === 'OPEN' && tx.tx_type === 'ADVANCE')) && (
                  <button
                    type="button"
                    onClick={() => onCreateCounterTx(tx)}
                    className="w-full min-h-[44px] px-4 rounded-xl border border-slate-200 text-base font-semibold text-slate-800 hover:bg-slate-50 inline-flex items-center justify-center gap-2"
                  >
                    {tx.tx_type === 'ADVANCE' ? (
                      <FileCheck2 className="w-4 h-4 text-emerald-700" />
                    ) : (
                      <RotateCcw className="w-4 h-4 text-slate-600" />
                    )}
                    <span>
                      {tx.tx_type === 'ADVANCE'
                        ? t.common.settleAdvance
                        : tx.tx_type === 'EXPENSE'
                          ? lang === 'vi'
                            ? 'Hoàn tác / Hoàn tiền'
                            : 'Reverse / Refund'
                          : lang === 'vi'
                            ? 'Hoàn tác giao dịch'
                            : 'Reverse Transaction'}
                    </span>
                  </button>
                )}
              </div>
            )}
          </article>
        );
      })}
    </div>
  );
};
