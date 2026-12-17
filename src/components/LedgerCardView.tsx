import React from 'react';
import { ReceiptBackupStatus } from './receiptBackup/ReceiptBackupStatus.tsx';
import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  FileCheck2,
  Pencil,
  RotateCcw,
  X,
} from 'lucide-react';
import {
  Cycle,
  Lang,
  LedgerTransaction,
  Workspace,
  WorkspaceMember,
} from '../types/ledger.ts';
import { formatCurrency, getEffectiveWorkspaceRole } from '../core/ledgerMath.ts';
import { LedgerDateGroup } from '../core/ledgerDateGroups.ts';
import { useDict } from '../i18n/translations.ts';

export type ParentCounterStatus = 'NONE' | 'PARTIAL' | 'PENDING_FULL' | 'FULL';

export interface LedgerCardViewProps {
  dateGroups: LedgerDateGroup[];
  collapsedDates: Set<string>;
  onToggleDateGroup: (dateKey: string) => void;
  workspace: Workspace;
  cycle: Cycle | undefined;
  actorMember?: WorkspaceMember;
  lang: Lang;
  expandedId: string | null;
  reviewingId: string | null;
  getParentCounterStatus: (tx: LedgerTransaction) => ParentCounterStatus;
  memberName: (id: string) => string;
  fundName: (id: string) => string;
  accountName: (id: string) => string;
  isInflowTx: (tx: LedgerTransaction) => boolean;
  canReverseTx: (tx: LedgerTransaction) => boolean;
  canSettleAdvanceTx: (tx: LedgerTransaction) => boolean;
  canApprovePendingTx: (tx: LedgerTransaction) => boolean;
  canEditPendingTx: (tx: LedgerTransaction) => boolean;
  onToggleExpand: (id: string) => void;
  onReviewPending: (tx: LedgerTransaction, decision: 'APPROVED' | 'REJECTED') => void;
  onEditPendingTx?: (tx: LedgerTransaction) => void;
  onCreateCounterTx: (parentTx: LedgerTransaction, intent?: 'refund' | 'reverse') => void;
  onOpenComposer: () => void;
  hasActiveFilters?: boolean;
  onResetFilters?: () => void;
}

export const LedgerCardView: React.FC<LedgerCardViewProps> = ({
  dateGroups,
  collapsedDates,
  onToggleDateGroup,
  workspace,
  cycle,
  actorMember,
  lang,
  expandedId,
  reviewingId,
  getParentCounterStatus,
  memberName,
  fundName,
  accountName,
  isInflowTx,
  canReverseTx,
  canSettleAdvanceTx,
  canApprovePendingTx,
  canEditPendingTx,
  onToggleExpand,
  onReviewPending,
  onEditPendingTx,
  onCreateCounterTx,
  onOpenComposer,
  hasActiveFilters,
  onResetFilters,
}) => {
  const t = useDict(lang);

  const transferTagLabel = (tag: string) => {
    if (tag === 'INTERNAL') return lang === 'vi' ? 'Chuyển nội bộ' : 'Internal transfer';
    if (tag === 'CARRY_OVER_IN') return lang === 'vi' ? 'Nhận số dư kỳ trước' : 'Carried in from previous cycle';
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

  const txTypeLabel = (txType: LedgerTransaction['tx_type']) => {
    if (txType === 'CONTRIBUTION') {
      if (workspace.mode === 'PERSONAL') return lang === 'vi' ? 'Thu nhập' : 'Income';
      if (workspace.mode === 'ORGANIZATION') return lang === 'vi' ? 'Thu ngân sách' : 'Budget Inflow';
    }
    return t.txTypes[txType];
  };

  const canCreateTx =
    !workspace.archived &&
    cycle?.status === 'OPEN' &&
    getEffectiveWorkspaceRole(workspace, actorMember) !== 'VIEWER';

  if (dateGroups.length === 0) {
    return (
      <div className="bg-white border border-slate-200/95 shadow-xs rounded-2xl py-12 px-6 text-center space-y-3">
        <p className="text-sm text-slate-600">
          {hasActiveFilters
            ? lang === 'vi'
              ? 'Không tìm thấy giao dịch nào khớp với từ khóa hoặc bộ lọc hiện tại.'
              : 'No transactions match your current search or filters.'
            : t.common.emptyLedger}
        </p>
        {hasActiveFilters && onResetFilters ? (
          <button
            type="button"
            onClick={onResetFilters}
            className="min-h-[42px] px-4 rounded-xl bg-slate-100 text-slate-800 hover:bg-slate-200 text-xs font-semibold transition-colors"
          >
            {lang === 'vi' ? 'Xóa bộ lọc' : 'Reset Filters'}
          </button>
        ) : canCreateTx ? (
          <button
            type="button"
            onClick={onOpenComposer}
            className="min-h-[42px] px-4 rounded-xl bg-brand text-white hover:bg-brand-hover text-xs font-semibold shadow-xs transition-colors"
          >
            {t.common.logFirstEntry}
          </button>
        ) : null}
      </div>
    );
  }

  return (
    <div className="space-y-3.5">
      {dateGroups.map((group) => {
        const isCollapsed = collapsedDates.has(group.dateKey);
        const sectionId = `ledger-date-group-${group.dateKey}`;
        const anchorId = `ledger-date-section-${group.dateKey}`;

        return (
          <section
            key={group.dateKey}
            id={anchorId}
            className="scroll-mt-16 bg-white border border-slate-200/95 rounded-2xl shadow-xs"
          >
            {/* Sticky Collapsible Date Section Header */}
            <button
              type="button"
              onClick={() => onToggleDateGroup(group.dateKey)}
              aria-expanded={!isCollapsed}
              aria-controls={sectionId}
              className={`sticky top-14 z-10 w-full min-h-[48px] px-3.5 py-2.5 text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand/40 ${
                isCollapsed
                  ? 'rounded-2xl bg-white hover:bg-slate-50/90'
                  : 'rounded-t-2xl bg-slate-50/98 border-b border-slate-200/85 hover:bg-slate-100/90'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 min-w-0">
                  <ChevronRight
                    className={`w-4 h-4 text-slate-500 shrink-0 transition-transform duration-150 ${
                      isCollapsed ? '' : 'rotate-90'
                    }`}
                  />
                  <span
                    className={`text-sm font-bold tracking-tight ${
                      group.isToday ? 'text-brand' : 'text-slate-900'
                    }`}
                  >
                    {group.primaryLabel}
                  </span>
                  {group.secondaryLabel && (
                    <span className="text-xs font-mono text-slate-500 tabular-nums">
                      {group.secondaryLabel}
                    </span>
                  )}
                  <span className="text-xs text-slate-500 font-medium whitespace-nowrap">
                    · {group.transactions.length}{' '}
                    {lang === 'vi' ? 'GD' : group.transactions.length === 1 ? 'entry' : 'entries'}
                  </span>
                  {group.pendingCount > 0 && (
                    <span className="text-[11px] font-semibold text-amber-700 whitespace-nowrap">
                      · {group.pendingCount} {lang === 'vi' ? 'chờ duyệt' : 'pending'}
                    </span>
                  )}
                </div>

                {(group.inflow > 0 || group.outflow > 0) && (
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 pl-5.5 sm:pl-0 text-xs font-mono font-semibold tabular-nums">
                    {group.inflow > 0 && (
                      <span className="text-emerald-700 whitespace-nowrap">
                        +{formatCurrency(group.inflow, workspace.base_currency)}
                      </span>
                    )}
                    {group.inflow > 0 && group.outflow > 0 && (
                      <span aria-hidden="true" className="text-slate-300">/</span>
                    )}
                    {group.outflow > 0 && (
                      <span className="text-slate-800 whitespace-nowrap">
                        -{formatCurrency(group.outflow, workspace.base_currency)}
                      </span>
                    )}
                  </div>
                )}
              </div>
            </button>

            {/* Transactions in Date Section */}
            {!isCollapsed && (
              <div
                id={sectionId}
                className="divide-y divide-slate-100 md:divide-y-0 md:grid md:grid-cols-2 md:gap-3 md:p-3 md:bg-slate-50/45 rounded-b-2xl items-start"
              >
                {group.transactions.map((tx, idx) => {
                  const isLast = idx === group.transactions.length - 1;
                  const isExpanded = expandedId === tx.id;
                  const isInflow = isInflowTx(tx);
                  const counterStatus = getParentCounterStatus(tx);
                  const counterStatusLabel =
                    counterStatus === 'NONE'
                      ? ''
                      : tx.tx_type === 'ADVANCE'
                        ? counterStatus === 'FULL'
                          ? lang === 'vi'
                            ? 'Đã hoàn ứng'
                            : 'Settled'
                          : counterStatus === 'PENDING_FULL'
                            ? lang === 'vi'
                              ? 'Chờ duyệt hoàn ứng'
                              : 'Settlement pending'
                            : lang === 'vi'
                              ? 'Đã hoàn ứng một phần'
                              : 'Partially settled'
                        : counterStatus === 'FULL'
                          ? lang === 'vi'
                            ? 'Đã hoàn tác'
                            : 'Reversed'
                          : counterStatus === 'PENDING_FULL'
                            ? lang === 'vi'
                              ? 'Chờ duyệt hoàn tác'
                              : 'Reversal pending'
                            : lang === 'vi'
                              ? 'Đã hoàn một phần'
                              : 'Partially refunded';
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

                  const statusTextClass =
                    tx.status === 'APPROVED'
                      ? 'text-emerald-700'
                      : tx.status === 'PENDING'
                        ? 'text-amber-700'
                        : 'text-rose-700';

                  const iconToneClass =
                    tx.tx_type === 'REFUND'
                      ? 'bg-amber-50 border-amber-200/90 text-amber-700'
                      : tx.tx_type === 'TRANSFER'
                        ? 'bg-sky-50 border-sky-200/90 text-brand'
                        : isInflow
                          ? 'bg-emerald-50 border-emerald-200/90 text-emerald-700'
                          : 'bg-slate-100/90 border-slate-200/90 text-slate-700';

                  const showApproveActions = canApprovePendingTx(tx);
                  const showEditPending = Boolean(onEditPendingTx) && canEditPendingTx(tx);
                  const showPendingActions = showApproveActions || showEditPending;
                  const showReverseActions = canReverseTx(tx);
                  const showSettleAdvance = canSettleAdvanceTx(tx);
                  const hasActions = showPendingActions || showReverseActions || showSettleAdvance;

                  return (
                    <article
                      key={tx.id}
                      className={`bg-white transition-colors duration-150 min-w-0 md:rounded-xl md:border md:shadow-2xs ${
                        isLast ? 'rounded-b-2xl md:rounded-xl' : ''
                      } ${
                        isExpanded
                          ? 'bg-brand/[0.02] md:bg-white md:border-brand/40 md:ring-1 md:ring-brand/15'
                          : 'md:border-slate-200/90 md:hover:border-slate-300'
                      }`}
                    >
                      {/* Primary Card Summary (Click to Expand) */}
                      <div
                        role="button"
                        tabIndex={0}
                        onClick={() => onToggleExpand(tx.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            onToggleExpand(tx.id);
                          }
                        }}
                        aria-expanded={isExpanded}
                        className={`group w-full text-left px-3.5 py-3 sm:p-3.5 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand/40 ${
                          isLast && !isExpanded ? 'rounded-b-2xl md:rounded-xl' : 'md:rounded-xl'
                        }`}
                      >
                        {/* Top Row: Semantic Icon + Title/Meta | Right-Aligned Amount */}
                        <div className="flex items-start justify-between gap-2.5 sm:gap-3">
                          <div className="flex items-start gap-2.5 sm:gap-3 min-w-0">
                            <div
                              className={`mt-0.5 w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${iconToneClass}`}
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

                            <div className="min-w-0 space-y-0.5">
                              <h4 className="text-sm font-semibold text-slate-950 group-hover:text-brand transition-colors leading-snug break-words">
                                {tx.title}
                              </h4>
                              <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-slate-500">
                                <span className="font-mono font-medium text-slate-600">#{tx.server_seq}</span>
                                <span aria-hidden="true" className="text-slate-300">·</span>
                                <span className="text-slate-600 font-medium">{txTypeLabel(tx.tx_type)}</span>
                                {counterStatusLabel && (
                                  <>
                                    <span aria-hidden="true" className="text-slate-300">·</span>
                                    <span
                                      className={`font-semibold whitespace-nowrap ${
                                        tx.tx_type === 'ADVANCE' && counterStatus === 'FULL'
                                          ? 'text-emerald-700'
                                          : 'text-amber-700'
                                      }`}
                                    >
                                      {counterStatusLabel}
                                    </span>
                                  </>
                                )}
                              </div>
                            </div>
                          </div>

                          <div className="text-right shrink-0">
                            <div
                              className={`font-mono text-sm sm:text-base font-bold tabular-nums whitespace-nowrap leading-snug ${
                                isInflow ? 'text-emerald-700' : 'text-slate-950'
                              }`}
                            >
                              {isInflow ? '+' : '-'}
                              {formatCurrency(tx.base_amount, workspace.base_currency)}
                            </div>
                            {tx.original_currency !== workspace.base_currency && (
                              <div className="text-[11px] font-mono text-slate-500 tabular-nums whitespace-nowrap mt-0.5">
                                {formatCurrency(tx.original_amount, tx.original_currency)}
                              </div>
                            )}
                          </div>
                        </div>

                        {/* Quiet Footer Strip: Source/Payer + Unboxed Status + Chevron */}
                        <div className="mt-2.5 pt-2 border-t border-slate-100 flex items-center justify-between gap-2.5 text-xs">
                          <div className="min-w-0 break-words text-slate-600 leading-snug">
                            {workspace.mode === 'PERSONAL' ? (
                              <>
                                <span className="font-medium text-slate-800">{fundName(tx.fund_id)}</span>
                                <span aria-hidden="true" className="mx-1.5 text-slate-300">·</span>
                                <span className="text-slate-500">{accountName(tx.payment_account_id)}</span>
                              </>
                            ) : (
                              <>
                                <span className="font-medium text-slate-800">{memberName(tx.payer_member_id)}</span>
                                <span aria-hidden="true" className="mx-1.5 text-slate-300">·</span>
                                <span className="text-slate-500">{fundName(tx.fund_id)}</span>
                              </>
                            )}
                          </div>

                          <div className="inline-flex items-center gap-1.5 shrink-0">
                            {showApproveActions && (
                              <span
                                className="inline-flex items-center gap-1 mr-0.5"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <button
                                  type="button"
                                  disabled={reviewingId === tx.id}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onReviewPending(tx, 'APPROVED');
                                  }}
                                  aria-label={lang === 'vi' ? 'Duyệt giao dịch' : 'Approve transaction'}
                                  className="min-h-[36px] px-2.5 rounded-lg bg-emerald-600 text-white text-[11px] font-semibold hover:bg-emerald-700 disabled:opacity-50 inline-flex items-center gap-1 whitespace-nowrap"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                  <span>{lang === 'vi' ? 'Duyệt' : 'Approve'}</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={reviewingId === tx.id}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onReviewPending(tx, 'REJECTED');
                                  }}
                                  aria-label={lang === 'vi' ? 'Từ chối giao dịch' : 'Reject transaction'}
                                  className="min-h-[36px] min-w-[36px] px-2 rounded-lg border border-rose-200 bg-white text-rose-700 hover:bg-rose-50 disabled:opacity-50 inline-flex items-center justify-center"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </span>
                            )}
                            {!showApproveActions && (
                              <span className={`font-semibold whitespace-nowrap ${statusTextClass}`}>
                                {statusLabel}
                              </span>
                            )}
                            {isExpanded ? (
                              <ChevronUp className="w-4 h-4 text-slate-400 group-hover:text-slate-600 transition-colors" />
                            ) : (
                              <ChevronDown className="w-4 h-4 text-slate-400 group-hover:text-slate-600 transition-colors" />
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Expanded Detail Section */}
                      {isExpanded && (
                        <div
                          className={`border-t border-slate-100 bg-slate-50/65 px-3.5 sm:px-4 py-3.5 space-y-3 text-xs md:rounded-b-xl ${
                            isLast ? 'rounded-b-2xl' : ''
                          }`}
                        >
                          {/* Compact Incremental Key-Value Details */}
                          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2">
                            {workspace.mode !== 'PERSONAL' && (
                              <div>
                                <dt className="text-[11px] text-slate-500">
                                  {lang === 'vi' ? 'Tài khoản' : 'Account'}
                                </dt>
                                <dd className="font-medium text-slate-800 mt-0.5 break-words">
                                  {accountName(tx.payment_account_id)}
                                </dd>
                              </div>
                            )}

                  {tx.transfer_tag && (
                    <div>
                      <dt className="text-[11px] text-slate-500">
                        {lang === 'vi' ? 'Phân loại chuyển khoản' : 'Transfer Type'}
                      </dt>
                      <dd className="font-medium text-slate-800 mt-0.5">
                        {transferTagLabel(tx.transfer_tag)}
                      </dd>
                    </div>
                  )}

                  {tx.original_currency !== workspace.base_currency && (
                    <div>
                      <dt className="text-[11px] text-slate-500">
                        {lang === 'vi' ? 'Nguyên tệ & Tỷ giá' : 'Original Amount & Rate'}
                      </dt>
                      <dd className="font-mono font-medium text-slate-800 tabular-nums mt-0.5">
                        {formatCurrency(tx.original_amount, tx.original_currency)} @ {tx.exchange_rate}
                      </dd>
                    </div>
                  )}

                  {tx.e_invoice_number && (
                    <div>
                      <dt className="text-[11px] text-slate-500">
                        {lang === 'vi' ? 'Hóa đơn điện tử' : 'E-Invoice'}
                      </dt>
                      <dd className="font-mono font-medium text-slate-800 mt-0.5">
                        {tx.e_invoice_tax_code}/{tx.e_invoice_number}
                      </dd>
                    </div>
                  )}

                  {tx.receipt_filename && (
                    <div className="sm:col-span-2">
                      <dt className="text-[11px] text-slate-500">
                        {lang === 'vi' ? 'Hóa đơn đính kèm' : 'Attached receipt'}
                      </dt>
                      <dd className="mt-0.5 space-y-1">
                        <span className="font-mono text-slate-700 break-all">{tx.receipt_filename}</span>
                        <ReceiptBackupStatus transactionId={tx.id} lang={lang} />
                      </dd>
                    </div>
                  )}

                  {tx.parent_transaction_id && (
                    <div className="sm:col-span-2">
                      <dt className="text-[11px] text-slate-500">
                        {lang === 'vi' ? 'Liên kết giao dịch gốc' : 'Linked Original Entry'}
                      </dt>
                      <dd className="font-mono text-slate-600 mt-0.5 break-all">
                        {tx.parent_transaction_id}
                      </dd>
                    </div>
                  )}
                </dl>

                {tx.notes && (
                  <div className="pt-2 border-t border-slate-200/70">
                    <span className="text-[11px] text-slate-500 block">
                      {lang === 'vi' ? 'Ghi chú' : 'Notes'}
                    </span>
                    <p className="text-slate-700 leading-relaxed mt-0.5 break-words">{tx.notes}</p>
                  </div>
                )}

                {isSelfMakerOrg && (
                  <p className="text-amber-800 bg-amber-50/90 border border-amber-200/80 rounded-xl px-3 py-2 leading-relaxed">
                    {lang === 'vi'
                      ? 'Phiếu do bạn tạo — nên để người quản lý khác xác nhận giúp minh bạch hơn.'
                      : 'You created this entry — consider having another approver sign off.'}
                  </p>
                )}

                {workspace.mode !== 'PERSONAL' && tx.splits.length > 0 && (
                  <div className="pt-2 border-t border-slate-200/70 space-y-1.5">
                    <div className="text-[11px] font-semibold text-slate-600">
                      {tx.tx_type === 'ADVANCE'
                        ? lang === 'vi'
                          ? 'Nhân viên nhận tạm ứng'
                          : 'Advance Recipient'
                        : `${lang === 'vi' ? 'Chi tiết chia tiền' : 'Split Breakdown'} (${splitModeLabel(tx.split_mode)})`}
                    </div>
                    <div className="divide-y divide-slate-200/70 border-y border-slate-200/70">
                      {tx.splits.map((s) => (
                        <div
                          key={s.member_id}
                          className="flex items-center justify-between gap-2 py-1.5"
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

                {hasActions && (
                  <div className="pt-2 border-t border-slate-200/70 flex flex-wrap items-center gap-2">
                    {showPendingActions && (
                      <>
                        {showApproveActions && (
                          <>
                            <button
                              type="button"
                              disabled={reviewingId === tx.id}
                              onClick={() => onReviewPending(tx, 'APPROVED')}
                              className="min-h-[38px] px-3.5 rounded-xl bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 disabled:opacity-50 inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                            >
                              <Check className="w-3.5 h-3.5" />
                              <span>{lang === 'vi' ? 'Duyệt' : 'Approve'}</span>
                            </button>
                            <button
                              type="button"
                              disabled={reviewingId === tx.id}
                              onClick={() => onReviewPending(tx, 'REJECTED')}
                              className="min-h-[38px] px-3.5 rounded-xl bg-white border border-rose-200 text-rose-700 text-xs font-semibold hover:bg-rose-50 disabled:opacity-50 inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                            >
                              <X className="w-3.5 h-3.5" />
                              <span>{lang === 'vi' ? 'Từ chối' : 'Reject'}</span>
                            </button>
                          </>
                        )}
                        {showEditPending && onEditPendingTx && (
                          <button
                            type="button"
                            disabled={reviewingId === tx.id}
                            onClick={() => onEditPendingTx(tx)}
                            className="min-h-[38px] px-3.5 rounded-xl bg-white border border-slate-200 text-slate-700 text-xs font-semibold hover:bg-slate-100 disabled:opacity-50 inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                            <span>{lang === 'vi' ? 'Sửa phiếu' : 'Edit'}</span>
                          </button>
                        )}
                      </>
                    )}

                    {showReverseActions && tx.tx_type === 'EXPENSE' && (
                      <>
                        <button
                          type="button"
                          onClick={() => onCreateCounterTx(tx, 'refund')}
                          className="min-h-[38px] px-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold hover:bg-emerald-100/80 inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                        >
                          <ArrowDownLeft className="w-3.5 h-3.5" />
                          <span>{lang === 'vi' ? 'Ghi hoàn tiền' : 'Record Refund'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onCreateCounterTx(tx, 'reverse')}
                          className="min-h-[38px] px-3.5 rounded-xl bg-white border border-slate-200 text-slate-700 text-xs font-semibold hover:bg-slate-100 inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>
                            {counterStatus === 'PARTIAL'
                              ? lang === 'vi'
                                ? 'Hoàn nốt phần còn lại'
                                : 'Reverse Remainder'
                              : lang === 'vi'
                                ? 'Hoàn tác'
                                : 'Reverse'}
                          </span>
                        </button>
                      </>
                    )}

                    {showReverseActions && tx.tx_type !== 'EXPENSE' && (
                      <button
                        type="button"
                        onClick={() => onCreateCounterTx(tx, 'reverse')}
                        className="min-h-[38px] px-3.5 rounded-xl bg-white border border-slate-200 text-slate-700 text-xs font-semibold hover:bg-slate-100 inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>{lang === 'vi' ? 'Hoàn tác giao dịch' : 'Reverse Entry'}</span>
                      </button>
                    )}

                    {showSettleAdvance && (
                      <button
                        type="button"
                        onClick={() => onCreateCounterTx(tx)}
                        className="min-h-[38px] px-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold hover:bg-emerald-100/80 inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                      >
                        <FileCheck2 className="w-3.5 h-3.5" />
                        <span>{t.common.settleAdvance}</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          );
        })}
      </div>
    );
  };
