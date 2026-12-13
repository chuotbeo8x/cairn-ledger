import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Clock,
  Lock,
  RotateCcw,
  ShieldCheck,
  WifiOff,
  X,
} from 'lucide-react';
import {
  Cycle,
  Fund,
  Lang,
  LedgerTransaction,
  PaymentAccount,
  SYSTEM_POOL_ID,
  TransactionSplit,
  Workspace,
  WorkspaceMember,
} from '../types/ledger.ts';
import {
  allocateProportionalExact,
  computeBaseAmount,
  formatCurrency,
  formatDate,
  getLocalTodayIso,
  maskDisplayName,
} from '../core/ledgerMath.ts';
import {
  doesTransactionRequireApproval,
  postLedgerTransaction,
} from '../services/ledger/transactionService.ts';
import { useDict } from '../i18n/translations.ts';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock.ts';
import { useEscapeKey } from '../hooks/useEscapeKey.ts';
import {
  getBottomSheetOverlayStyle,
  getBottomSheetPanelMaxHeight,
  useVisualViewport,
} from '../hooks/useVisualViewport.ts';
import { useOnlineStatus } from '../hooks/usePWAInstall.ts';
import { PlatformBridge } from '../core/platformBridge.ts';
import { loadUserPreferences } from '../core/userPreferences.ts';
import { isLocalStorageMode } from '../lib/localMode.ts';

interface ReverseTransactionModalProps {
  open: boolean;
  onClose: () => void;
  workspace: Workspace;
  cycle: Cycle | undefined;
  actorMember: WorkspaceMember | undefined;
  members: WorkspaceMember[];
  funds: Fund[];
  accounts: PaymentAccount[];
  transactions?: LedgerTransaction[];
  parentTx: LedgerTransaction;
  intent?: 'reverse' | 'refund';
  lang: Lang;
  simulatedOffline: boolean;
  onSuccess: (msg: string) => void;
}

export const ReverseTransactionModal: React.FC<ReverseTransactionModalProps> = ({
  open,
  onClose,
  workspace,
  cycle,
  actorMember,
  members,
  funds,
  accounts,
  transactions = [],
  parentTx,
  intent = 'reverse',
  lang,
  simulatedOffline,
  onSuccess,
}) => {
  const t = useDict(lang);
  useBodyScrollLock(open);
  const vp = useVisualViewport(open);
  const browserOnline = useOnlineStatus();
  const isOffline = !isLocalStorageMode() && (!browserOnline || simulatedOffline);
  const userPrefs = useMemo(() => loadUserPreferences(), []);

  const counterTxType = parentTx.tx_type === 'TRANSFER' ? 'TRANSFER' : 'REFUND';

  const { alreadyRefundedOriginal, alreadyRefundedBase } = useMemo(() => {
    let orig = 0;
    let base = 0;
    for (const item of transactions) {
      if (
        item.status !== 'REJECTED' &&
        item.tx_type === counterTxType &&
        item.parent_transaction_id === parentTx.id
      ) {
        orig += item.original_amount;
        base += item.base_amount;
      }
    }
    return { alreadyRefundedOriginal: orig, alreadyRefundedBase: base };
  }, [transactions, parentTx.id, counterTxType]);

  const remainingOriginalAmount = Math.max(0, parentTx.original_amount - alreadyRefundedOriginal);
  const remainingBaseAmount = Math.max(0, parentTx.base_amount - alreadyRefundedBase);

  const isPartialRefundFlow = intent === 'refund' && parentTx.tx_type === 'EXPENSE';
  const [refundOriginalAmount, setRefundOriginalAmount] = useState<number>(remainingOriginalAmount);
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  useEscapeKey(open && !submitting, onClose);

  const effectiveOriginalAmount = isPartialRefundFlow
    ? Math.max(0, Math.round(refundOriginalAmount))
    : remainingOriginalAmount;

  const effectiveBaseAmount = useMemo(() => {
    if (effectiveOriginalAmount === parentTx.original_amount && alreadyRefundedBase === 0) {
      return parentTx.base_amount;
    }
    if (effectiveOriginalAmount === remainingOriginalAmount && remainingBaseAmount > 0) {
      return remainingBaseAmount;
    }
    return Math.min(remainingBaseAmount, computeBaseAmount(effectiveOriginalAmount, parentTx.exchange_rate || 1));
  }, [
    effectiveOriginalAmount,
    parentTx.original_amount,
    parentTx.base_amount,
    parentTx.exchange_rate,
    alreadyRefundedBase,
    remainingOriginalAmount,
    remainingBaseAmount,
  ]);

  // Exact locked splits for full reversal; proportional auto-reallocated splits for partial refund
  const effectiveSplits: TransactionSplit[] = useMemo(() => {
    if (parentTx.tx_type === 'CONTRIBUTION' || parentTx.tx_type === 'TRANSFER') {
      return [];
    }
    if (!parentTx.splits || parentTx.splits.length === 0) {
      return [];
    }
    if (effectiveBaseAmount === parentTx.base_amount) {
      return parentTx.splits.map((s) => ({ ...s }));
    }
    if (effectiveBaseAmount <= 0) return [];
    return allocateProportionalExact(effectiveBaseAmount, parentTx.splits);
  }, [parentTx, effectiveBaseAmount]);

  const willRequireApproval = useMemo(
    () =>
      doesTransactionRequireApproval({
        workspace,
        actorMember,
        txType: counterTxType,
        parentTransactionId: parentTx.id,
      }),
    [workspace, actorMember, counterTxType, parentTx.id],
  );

  if (!open) return null;

  const memberName = (id: string) =>
    id === SYSTEM_POOL_ID
      ? t.common.pool
      : maskDisplayName(members.find((m) => m.id === id)?.display_name ?? id);

  const fundName = (id: string) => funds.find((f) => f.id === id)?.name || '—';
  const accountName = (id: string) => accounts.find((a) => a.id === id)?.name || '—';

  const autoTitle = (() => {
    if (parentTx.tx_type === 'EXPENSE') {
      return isPartialRefundFlow
        ? `${lang === 'vi' ? 'Hoàn tiền' : 'Refund'}: ${parentTx.title}`
        : `${lang === 'vi' ? 'Hoàn tác' : 'Reversal'}: ${parentTx.title}`;
    }
    if (parentTx.tx_type === 'CONTRIBUTION') {
      return `${lang === 'vi' ? 'Hoàn tác thu quỹ' : 'Contribution reversal'}: ${parentTx.title}`;
    }
    return `${lang === 'vi' ? 'Hoàn tác chuyển quỹ' : 'Transfer reversal'}: ${parentTx.title}`;
  })().slice(0, 160);

  const impactDescription = (() => {
    const formattedAmt = formatCurrency(effectiveBaseAmount, workspace.base_currency);
    if (parentTx.tx_type === 'EXPENSE') {
      const splitCount = effectiveSplits.length;
      if (parentTx.payer_member_id === SYSTEM_POOL_ID) {
        return lang === 'vi'
          ? `Sẽ hoàn lại +${formattedAmt} vào Quỹ chung (${accountName(parentTx.payment_account_id)})${
              splitCount > 0 ? ` và khấu trừ lại phần chia của ${splitCount} thành viên` : ''
            }.`
          : `Will credit +${formattedAmt} back to Shared Pool (${accountName(parentTx.payment_account_id)})${
              splitCount > 0 ? ` and offset splits across ${splitCount} members` : ''
            }.`;
      }
      return lang === 'vi'
        ? `Sẽ đối trừ ${formattedAmt} cho người trả hộ ${memberName(parentTx.payer_member_id)}${
            splitCount > 0 ? ` và gỡ phần chia của ${splitCount} thành viên` : ''
          }.`
        : `Will offset ${formattedAmt} paid by ${memberName(parentTx.payer_member_id)}${
            splitCount > 0 ? ` and reverse splits for ${splitCount} members` : ''
          }.`;
    }
    if (parentTx.tx_type === 'CONTRIBUTION') {
      return lang === 'vi'
        ? `Sẽ hoàn tác khoản đóng quỹ -${formattedAmt} của ${memberName(parentTx.payer_member_id)} ra khỏi ${accountName(parentTx.payment_account_id)}.`
        : `Will reverse -${formattedAmt} contribution from ${memberName(parentTx.payer_member_id)} out of ${accountName(parentTx.payment_account_id)}.`;
    }
    return lang === 'vi'
      ? `Sẽ chuyển ngược ${formattedAmt} từ ${fundName(parentTx.to_fund_id || parentTx.fund_id)} (${accountName(parentTx.to_payment_account_id || parentTx.payment_account_id)}) về lại ${fundName(parentTx.fund_id)} (${accountName(parentTx.payment_account_id)}).`
      : `Will transfer ${formattedAmt} back from ${fundName(parentTx.to_fund_id || parentTx.fund_id)} (${accountName(parentTx.to_payment_account_id || parentTx.payment_account_id)}) to ${fundName(parentTx.fund_id)} (${accountName(parentTx.payment_account_id)}).`;
  })();

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setErrorMsg('');

    if (!cycle || !actorMember) {
      setErrorMsg(lang === 'vi' ? 'Chưa chọn kỳ quỹ đang hoạt động.' : 'No active cycle selected.');
      return;
    }
    if (parentTx.status !== 'APPROVED') {
      setErrorMsg(
        lang === 'vi'
          ? 'Chỉ có thể hoàn tác hoặc hoàn tiền cho giao dịch đã duyệt.'
          : 'Only approved entries can be reversed or refunded.',
      );
      return;
    }
    if (isOffline) {
      setErrorMsg(
        lang === 'vi'
          ? 'Cần kết nối mạng để ghi bút toán hoàn tác liên kết với phiếu gốc.'
          : 'Online connection required to post a linked reversal entry.',
      );
      return;
    }
    if (remainingBaseAmount <= 0 || remainingOriginalAmount <= 0) {
      setErrorMsg(
        lang === 'vi'
          ? 'Giao dịch này đã được hoàn tác / hoàn tiền đủ 100%.'
          : 'This entry has already been 100% reversed/refunded.',
      );
      return;
    }
    if (effectiveOriginalAmount <= 0 || effectiveBaseAmount <= 0) {
      setErrorMsg(lang === 'vi' ? 'Số tiền hoàn phải lớn hơn 0.' : 'Refund amount must be greater than 0.');
      return;
    }
    if (effectiveOriginalAmount > remainingOriginalAmount || effectiveBaseAmount > remainingBaseAmount) {
      setErrorMsg(
        lang === 'vi'
          ? `Số tiền hoàn không được vượt quá phần còn lại (${formatCurrency(remainingOriginalAmount, parentTx.original_currency)}).`
          : `Refund amount cannot exceed remaining balance (${formatCurrency(remainingOriginalAmount, parentTx.original_currency)}).`,
      );
      return;
    }

    setSubmitting(true);
    if (userPrefs.hapticFeedback) {
      await PlatformBridge.triggerHaptic();
    }

    try {
      const isTransfer = parentTx.tx_type === 'TRANSFER';
      const created = await postLedgerTransaction({
        workspace,
        cycle,
        actorMember,
        txType: counterTxType,
        title: autoTitle,
        notes: reason.trim(),
        payerMemberId: isTransfer ? SYSTEM_POOL_ID : parentTx.payer_member_id,
        fundId: isTransfer ? parentTx.to_fund_id || parentTx.fund_id : parentTx.fund_id,
        toFundId: isTransfer ? parentTx.fund_id : '',
        paymentAccountId: isTransfer
          ? parentTx.to_payment_account_id || parentTx.payment_account_id
          : parentTx.payment_account_id,
        toPaymentAccountId: isTransfer ? parentTx.payment_account_id : '',
        originalAmount: effectiveOriginalAmount,
        originalCurrency: parentTx.original_currency,
        exchangeRate: parentTx.exchange_rate || 1,
        baseAmount: effectiveBaseAmount,
        splitMode:
          effectiveSplits.length > 0
            ? effectiveBaseAmount !== parentTx.base_amount
              ? 'EXACT_AMOUNT'
              : parentTx.split_mode !== 'NONE'
                ? parentTx.split_mode
                : 'EXACT_AMOUNT'
            : 'NONE',
        splits: effectiveSplits,
        parentTransactionId: parentTx.id,
        transferTag: isTransfer ? 'INTERNAL' : '',
        occurredAt: getLocalTodayIso(),
        existingTransactions: transactions,
      });

      const statusText =
        created.status === 'PENDING'
          ? lang === 'vi'
            ? 'đang chờ phê duyệt'
            : 'pending approval'
          : lang === 'vi'
            ? 'đã hoàn tất trên sổ quỹ'
            : 'posted to ledger';

      onSuccess(
        lang === 'vi'
          ? `Đã ghi bút toán #${created.server_seq} (${statusText}) · ${formatCurrency(created.base_amount, workspace.base_currency)}`
          : `Posted counter-entry #${created.server_seq} (${statusText}) · ${formatCurrency(created.base_amount, workspace.base_currency)}`,
      );
      onClose();
    } catch (err) {
      setErrorMsg((err as Error).message || 'Không thể ghi bút toán hoàn tác.');
    } finally {
      setSubmitting(false);
    }
  };

  const sheetMaxHeight = getBottomSheetPanelMaxHeight(vp, 16);

  return (
    <div
      style={getBottomSheetOverlayStyle(vp)}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/45 p-0 sm:p-4 animate-fade-in"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        style={sheetMaxHeight ? { maxHeight: sheetMaxHeight } : undefined}
        className="w-full sm:max-w-lg bg-white rounded-t-3xl sm:rounded-3xl border border-slate-200 shadow-2xl overflow-hidden flex flex-col max-h-[92dvh]"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                isPartialRefundFlow
                  ? 'bg-emerald-50 border border-emerald-200 text-emerald-700'
                  : 'bg-amber-50 border border-amber-200 text-amber-700'
              }`}
            >
              {parentTx.tx_type === 'TRANSFER' ? (
                <ArrowLeftRight className="w-4 h-4" />
              ) : (
                <RotateCcw className="w-4 h-4" />
              )}
            </div>
            <div className="min-w-0">
              <h3 className="text-base font-bold text-slate-900 truncate">
                {isPartialRefundFlow
                  ? lang === 'vi'
                    ? 'Xác nhận hoàn tiền từ khoản chi'
                    : 'Confirm Expense Refund'
                  : lang === 'vi'
                    ? 'Xác nhận hoàn tác giao dịch'
                    : 'Confirm Transaction Reversal'}
              </h3>
              <p className="text-xs text-slate-500 truncate">
                {lang === 'vi'
                  ? `Tạo bút toán đối ứng cho phiếu #${parentTx.server_seq} · giữ nguyên lịch sử gốc`
                  : `Posts a counter-entry for #${parentTx.server_seq} · original stays immutable`}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="w-9 h-9 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 inline-flex items-center justify-center shrink-0"
            aria-label={t.common.close}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <form onSubmit={handleConfirm} className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-5 space-y-4">
          {isOffline && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2">
              <WifiOff className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span>
                {lang === 'vi'
                  ? 'Bạn đang ngoại tuyến. Hãy kết nối lại mạng để xác nhận hoàn tác giao dịch này.'
                  : 'You are offline. Reconnect to confirm this reversal.'}
              </span>
            </div>
          )}

          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-medium text-rose-800 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Read-only Original Entry Summary */}
          <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/90 space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  {lang === 'vi' ? 'Phiếu gốc cần hoàn tác' : 'Original Entry'} · #{parentTx.server_seq}
                </div>
                <div className="text-sm font-bold text-slate-900 mt-0.5 break-words">
                  {parentTx.title}
                </div>
              </div>
              <div className="text-right shrink-0">
                <div className="text-base font-bold font-mono tabular-nums text-slate-900">
                  {formatCurrency(parentTx.base_amount, workspace.base_currency)}
                </div>
                {parentTx.original_currency !== workspace.base_currency && (
                  <div className="text-[11px] font-mono text-slate-500">
                    {formatCurrency(parentTx.original_amount, parentTx.original_currency)}
                  </div>
                )}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-x-4 gap-y-2 pt-2.5 border-t border-slate-200/80 text-xs">
              <div>
                <span className="text-slate-500 block text-[11px]">
                  {lang === 'vi' ? 'Loại & Ngày ghi' : 'Type & Date'}
                </span>
                <span className="font-semibold text-slate-800">
                  {t.txTypes[parentTx.tx_type]} · {formatDate(parentTx.occurred_at)}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block text-[11px]">
                  {parentTx.tx_type === 'CONTRIBUTION'
                    ? lang === 'vi'
                      ? 'Người đóng'
                      : 'Contributor'
                    : lang === 'vi'
                      ? 'Nguồn chi'
                      : 'Paid by'}
                </span>
                <span className="font-semibold text-slate-800">
                  {memberName(parentTx.payer_member_id)}
                </span>
              </div>
              <div className="col-span-2">
                <span className="text-slate-500 block text-[11px]">
                  {parentTx.tx_type === 'TRANSFER'
                    ? lang === 'vi'
                      ? 'Luồng chuyển gốc'
                      : 'Original Transfer'
                    : lang === 'vi'
                      ? 'Quỹ mục đích & Tài khoản'
                      : 'Fund & Account'}
                </span>
                <span className="font-semibold text-slate-800">
                  {parentTx.tx_type === 'TRANSFER'
                    ? `${fundName(parentTx.fund_id)} (${accountName(parentTx.payment_account_id)}) → ${fundName(parentTx.to_fund_id || parentTx.fund_id)} (${accountName(parentTx.to_payment_account_id || parentTx.payment_account_id)})`
                    : `${fundName(parentTx.fund_id)} · ${accountName(parentTx.payment_account_id)}`}
                </span>
              </div>
            </div>
          </div>

          {/* Partial Refund Amount Input (ONLY shown for Refund intent on EXPENSE) */}
          {isPartialRefundFlow && (
            <div className="p-3.5 rounded-2xl border border-emerald-200 bg-emerald-50/50 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-semibold text-emerald-950">
                  {lang === 'vi'
                    ? `Số tiền được hoàn (${parentTx.original_currency})`
                    : `Refund Amount (${parentTx.original_currency})`}
                </label>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setRefundOriginalAmount(Math.max(1, Math.round(remainingOriginalAmount / 2)))}
                    className="px-2 py-0.5 rounded-lg bg-white border border-emerald-200 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100"
                  >
                    50%
                  </button>
                  <button
                    type="button"
                    onClick={() => setRefundOriginalAmount(remainingOriginalAmount)}
                    className="px-2 py-0.5 rounded-lg bg-white border border-emerald-200 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100"
                  >
                    100%
                  </button>
                </div>
              </div>
              <input
                type="number"
                min={1}
                max={remainingOriginalAmount}
                step="any"
                value={refundOriginalAmount || ''}
                onChange={(e) => setRefundOriginalAmount(Number(e.target.value) || 0)}
                className="w-full h-11 px-3.5 rounded-xl border border-emerald-300 bg-white font-mono text-sm font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
              />
              <p className="text-[11px] text-emerald-800">
                {alreadyRefundedOriginal > 0
                  ? lang === 'vi'
                    ? `Đã hoàn ${formatCurrency(alreadyRefundedOriginal, parentTx.original_currency)} · Còn tối đa ${formatCurrency(remainingOriginalAmount, parentTx.original_currency)}.`
                    : `Already refunded ${formatCurrency(alreadyRefundedOriginal, parentTx.original_currency)} · Max remaining ${formatCurrency(remainingOriginalAmount, parentTx.original_currency)}.`
                  : lang === 'vi'
                    ? `Tối đa ${formatCurrency(remainingOriginalAmount, parentTx.original_currency)}. Hệ thống tự chia lại theo đúng tỷ lệ phiếu gốc.`
                    : `Max ${formatCurrency(remainingOriginalAmount, parentTx.original_currency)}. Splits are re-allocated proportionally to the original entry.`}
              </p>
            </div>
          )}

          {/* Impact Callout */}
          <div
            className={`p-3.5 rounded-2xl border text-xs leading-relaxed flex items-start gap-2.5 ${
              isPartialRefundFlow
                ? 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
                : 'bg-amber-50/80 border-amber-200 text-amber-950'
            }`}
          >
            <ShieldCheck
              className={`w-4 h-4 shrink-0 mt-0.5 ${
                isPartialRefundFlow ? 'text-emerald-600' : 'text-amber-600'
              }`}
            />
            <div className="space-y-1">
              <div className="font-bold">
                {lang === 'vi' ? 'Tác động khi xác nhận' : 'Accounting Impact'}
              </div>
              <p>{impactDescription}</p>
            </div>
          </div>

          {/* Read-only Locked Split Breakdown */}
          {effectiveSplits.length > 0 && (
            <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
              <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5 text-slate-400" />
                  <span>
                    {lang === 'vi'
                      ? `Hoàn trả chia tiền (${effectiveSplits.length} thành viên)`
                      : `Reversed Splits (${effectiveSplits.length} members)`}
                  </span>
                </span>
                <span className="text-[11px] text-slate-500">
                  {lang === 'vi' ? 'Khớp nguyên trạng phiếu gốc' : 'Locked to original'}
                </span>
              </div>
              <div className="divide-y divide-slate-100 max-h-40 overflow-y-auto">
                {effectiveSplits.map((sp) => (
                  <div
                    key={sp.member_id}
                    className="px-3.5 py-2 flex items-center justify-between gap-2 text-xs"
                  >
                    <span className="font-medium text-slate-800 truncate">
                      {memberName(sp.member_id)}
                    </span>
                    <span className="font-mono font-semibold tabular-nums text-emerald-700 shrink-0">
                      -{formatCurrency(sp.amount, workspace.base_currency)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Approval Notice if workspace requires approval */}
          {willRequireApproval && (
            <div className="p-3 rounded-xl bg-sky-50 border border-sky-200 text-xs text-sky-900 flex items-start gap-2">
              <Clock className="w-4 h-4 text-sky-600 shrink-0 mt-0.5" />
              <span>
                {lang === 'vi'
                  ? 'Quỹ đang bật chế độ phê duyệt — bút toán hoàn tác sẽ được tạo ở trạng thái Chờ duyệt.'
                  : 'Approval workflow is enabled — this counter-entry will be created as Pending approval.'}
              </span>
            </div>
          )}

          {/* Optional Reason Input */}
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700">
              {lang === 'vi' ? 'Lý do hoàn tác (không bắt buộc)' : 'Reason (optional)'}
            </label>
            <input
              type="text"
              maxLength={300}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={
                lang === 'vi'
                  ? 'VD: Nhập nhầm số tiền, hủy đơn, nhà cung cấp hoàn tiền...'
                  : 'e.g., Wrong amount entered, order canceled, vendor refund...'
              }
              className="w-full h-11 px-3.5 rounded-xl border border-slate-200 bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-brand/25 focus:border-brand"
            />
          </div>

          {/* Actions */}
          <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100">
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="min-h-[44px] px-4 rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 text-xs font-semibold transition-colors"
            >
              {t.common.cancel}
            </button>
            <button
              type="submit"
              disabled={submitting || isOffline || remainingBaseAmount <= 0 || remainingOriginalAmount <= 0}
              className={`min-h-[44px] px-5 rounded-xl text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-xs transition-colors disabled:opacity-50 ${
                isPartialRefundFlow
                  ? 'bg-emerald-600 hover:bg-emerald-700'
                  : 'bg-amber-600 hover:bg-amber-700'
              }`}
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>
                {submitting
                  ? lang === 'vi'
                    ? 'Đang xử lý...'
                    : 'Processing...'
                  : isPartialRefundFlow
                    ? lang === 'vi'
                      ? 'Xác nhận hoàn tiền'
                      : 'Confirm Refund'
                    : lang === 'vi'
                      ? 'Xác nhận hoàn tác'
                      : 'Confirm Reversal'}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
