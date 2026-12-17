import React, { useState } from 'react';
import { Check, FileCheck2, FileCode2, Pencil, ShieldCheck, X } from 'lucide-react';
import {
  Cycle,
  FundPermission,
  Lang,
  LedgerTransaction,
  RolloverMode,
  SettlementMode,
  SYSTEM_POOL_ID,
  Workspace,
  WorkspaceMember,
} from '../types/ledger.ts';
import {
  computeCycleMetrics,
  formatCurrency,
  formatDate,
  getEffectiveWorkspaceRole,
} from '../core/ledgerMath.ts';
import {
  canActorEditPendingTransaction,
  canActorReviewPendingTransaction,
  reviewPendingTransaction,
} from '../services/ledger/transactionService.ts';
import { updateWorkspaceSettings } from '../services/ledger/userAndWorkspaceService.ts';
import { useDict } from '../i18n/translations.ts';
import { AppSelect } from '../components/AppSelect.tsx';
import { getSettlementModeOptions } from '../core/expenseSource.ts';

interface GovernanceAdvancesViewProps {
  workspace: Workspace;
  cycle: Cycle | undefined;
  members: WorkspaceMember[];
  transactions: LedgerTransaction[];
  fundPermissions?: FundPermission[];
  actorMember: WorkspaceMember | undefined;
  lang: Lang;
  onSettleAdvance: (advanceTx: LedgerTransaction) => void;
  onEditPendingTx?: (tx: LedgerTransaction) => void;
  onToast: (msg: string) => void;
}

export const GovernanceAdvancesView: React.FC<GovernanceAdvancesViewProps> = ({
  workspace,
  cycle,
  members,
  transactions,
  fundPermissions = [],
  actorMember,
  lang,
  onSettleAdvance,
  onEditPendingTx,
  onToast,
}) => {
  const t = useDict(lang);
  const [busyId, setBusyId] = useState('');
  const effectiveRole = getEffectiveWorkspaceRole(workspace, actorMember);
  const canManageWorkspace = effectiveRole === 'OWNER' || effectiveRole === 'ADMIN';
  const canWrite = effectiveRole !== 'VIEWER' && !workspace.archived;
  const isReadOnlyPolicy = !canManageWorkspace || workspace.archived;

  const metrics = computeCycleMetrics(cycle, members, transactions);
  const einvoiceTxs = transactions.filter(
    (tx) => (!cycle || tx.cycle_id === cycle.id) && (tx.e_invoice_tax_code || tx.e_invoice_number),
  );
  const memberName = (id: string) =>
    id === SYSTEM_POOL_ID ? t.common.pool : members.find((m) => m.id === id)?.display_name ?? id;

  const handleReview = async (tx: LedgerTransaction, decision: 'APPROVED' | 'REJECTED') => {
    if (!actorMember || workspace.archived) return;
    setBusyId(tx.id);
    try {
      await reviewPendingTransaction({
        workspaceId: workspace.id,
        workspace,
        tx,
        decision,
        approver: actorMember,
        fundPermissions,
      });
      onToast(
        decision === 'APPROVED'
          ? lang === 'vi'
            ? `Đã phê duyệt giao dịch #${tx.server_seq} và khóa bảo vệ số liệu.`
            : `Approved #${tx.server_seq}.`
          : lang === 'vi'
            ? `Đã từ chối giao dịch #${tx.server_seq}.`
            : `Rejected #${tx.server_seq}.`,
      );
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setBusyId('');
    }
  };

  const handleToggleApproval = async () => {
    if (!actorMember || isReadOnlyPolicy || workspace.mode === 'ORGANIZATION') return;
    setBusyId('settings');
    try {
      await updateWorkspaceSettings(
        workspace.id,
        { approval_required: !workspace.approval_required },
        { id: actorMember.id, name: actorMember.display_name },
      );
      onToast(lang === 'vi' ? 'Đã cập nhật quy trình phê duyệt.' : 'Updated approval workflow.');
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setBusyId('');
    }
  };

  return (
    <div className="space-y-6">
      {workspace.archived && (
        <div
          role="status"
          className="px-4 py-3 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-900 font-medium"
        >
          {lang === 'vi'
            ? 'Quỹ này đã được lưu trữ (chỉ đọc). Không thể duyệt, chỉnh sửa giao dịch hay hoàn ứng.'
            : 'This workspace is archived (read-only). Approvals, edits, and advance settlements are disabled.'}
        </div>
      )}
      {/* Pending Approval Queue */}
      <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h3 className="text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-amber-600" />
              <span>{lang === 'vi' ? 'Đề nghị chi chờ phê duyệt' : 'Pending Expense Approvals'}</span>
            </h3>
            <p className="text-xs text-slate-500">
              {lang === 'vi'
                ? 'Các khoản chi sau khi được duyệt sẽ được khóa bảo toàn để đảm bảo minh bạch.'
                : 'Approved expenses are locked to preserve financial integrity.'}
            </p>
          </div>
          <span className="font-mono text-xs font-semibold text-amber-700">{metrics.pending_txs.length}</span>
        </div>

        <div className="divide-y divide-slate-100">
          {metrics.pending_txs.map((tx) => {
            const isSelfMakerOrg =
              workspace.mode === 'ORGANIZATION' && actorMember?.id === tx.created_by_member_id;
            const isMultiUserOrg =
              workspace.mode === 'ORGANIZATION' && (workspace.member_uids?.length ?? 1) > 1;
            const makerCheckerBlocked = isSelfMakerOrg && isMultiUserOrg;
            const canReview = canActorReviewPendingTransaction({
              workspace,
              actorMember,
              tx,
              fundPermissions,
              cycleStatus: cycle?.status,
            });
            const canEdit = Boolean(
              onEditPendingTx &&
                cycle?.status === 'OPEN' &&
                canActorEditPendingTransaction({
                  workspace,
                  actorMember,
                  tx,
                  fundPermissions,
                  cycleStatus: cycle?.status,
                }),
            );
            return (
              <div key={tx.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-xs text-slate-500">
                    <span className="font-mono">#{tx.server_seq}</span> · {t.txTypes[tx.tx_type]} · {formatDate(tx.occurred_at)}
                    {tx.e_invoice_number && ` · ${lang === 'vi' ? 'Hóa đơn' : 'Invoice'} ${tx.e_invoice_tax_code}/${tx.e_invoice_number}`}
                  </div>
                  <div className="text-sm font-semibold text-slate-900">{tx.title}</div>
                  <div className="text-xs text-slate-500">
                    {lang === 'vi' ? 'Người đề xuất' : 'Submitted by'}: {memberName(tx.created_by_member_id)} ·{' '}
                    <span className="font-mono font-bold text-slate-900">
                      {formatCurrency(tx.base_amount, workspace.base_currency)}
                    </span>
                  </div>
                  {isSelfMakerOrg && (
                    <div className="text-[11px] text-amber-700 mt-0.5">
                      {makerCheckerBlocked
                        ? lang === 'vi'
                          ? 'Bạn là người tạo đề nghị này nên cần một người duyệt khác xác nhận.'
                          : 'Another approver must review your submission.'
                        : lang === 'vi'
                          ? 'Bạn là người tạo phiếu này — nên để quản trị viên khác duyệt giúp minh bạch hơn.'
                          : 'You created this entry — prefer another approver to sign off.'}
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-2 shrink-0 flex-wrap">
                  {canEdit && onEditPendingTx && (
                    <button
                      type="button"
                      disabled={busyId === tx.id}
                      onClick={() => onEditPendingTx(tx)}
                      className="min-h-[40px] px-3 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-semibold inline-flex items-center gap-1"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      <span>{lang === 'vi' ? 'Sửa' : 'Edit'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busyId === tx.id || !canReview}
                    onClick={() => handleReview(tx, 'REJECTED')}
                    className="min-h-[40px] px-3.5 rounded-xl border border-red-200 text-red-700 hover:bg-red-50 disabled:opacity-40 disabled:cursor-not-allowed text-xs font-semibold inline-flex items-center gap-1"
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>{lang === 'vi' ? 'Từ chối' : 'Reject'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={busyId === tx.id || !canReview}
                    onClick={() => handleReview(tx, 'APPROVED')}
                    className="min-h-[40px] px-3.5 rounded-xl bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-40 disabled:cursor-not-allowed text-xs font-semibold inline-flex items-center gap-1"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>{lang === 'vi' ? 'Phê duyệt' : 'Approve'}</span>
                  </button>
                </div>
              </div>
            );
          })}
          {metrics.pending_txs.length === 0 && (
            <div className="p-8 text-center text-xs text-slate-500">
              {lang === 'vi' ? 'Không có giao dịch nào đang chờ duyệt.' : 'No pending approvals.'}
            </div>
          )}
        </div>
      </section>

      {/* Unsettled Cash Advances */}
      <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h3 className="text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2">
              <FileCheck2 className="w-4 h-4 text-emerald-600" />
              <span>{lang === 'vi' ? 'Theo dõi Tạm ứng & Hoàn ứng' : 'Cash Advances & Reimbursements'}</span>
            </h3>
            <p className="text-xs text-slate-500">
              {lang === 'vi'
                ? 'Tạm ứng được theo dõi riêng và chỉ ghi nhận vào chi phí thực tế khi nhân viên nộp chứng từ hoàn ứng.'
                : 'Advances track employee liability separately until settled with receipts.'}
            </p>
          </div>
          <span className="font-mono text-xs font-semibold text-slate-700">
            {metrics.unsettled_advance_txs.length}
          </span>
        </div>

        <div className="divide-y divide-slate-100">
          {metrics.unsettled_advance_txs.map((adv) => {
            const recipient = adv.splits[0]?.member_id || adv.payer_member_id;
            const settledAmt = transactions
              .filter(
                (tx) =>
                  tx.status === 'APPROVED' &&
                  tx.parent_transaction_id === adv.id &&
                  (tx.tx_type === 'SETTLE_ADVANCE' || tx.tx_type === 'REFUND'),
              )
              .reduce((sum, tx) => sum + tx.base_amount, 0);
            const remainingAmt = Math.max(0, adv.base_amount - settledAmt);
            return (
              <div key={adv.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <div className="text-xs text-slate-500 font-mono">
                    #{adv.server_seq} · {formatDate(adv.occurred_at)}
                  </div>
                  <div className="text-sm font-semibold text-slate-900">{adv.title}</div>
                  <div className="text-xs text-slate-500">
                    {lang === 'vi' ? 'Nhân viên tạm ứng' : 'Employee'}: <strong>{memberName(recipient)}</strong> ·{' '}
                    <span className="font-mono font-bold text-slate-900">
                      {lang === 'vi' ? 'Còn lại' : 'Remaining'}:{' '}
                      {formatCurrency(remainingAmt, workspace.base_currency)}
                    </span>
                    {settledAmt > 0 && (
                      <span className="text-slate-400 font-mono">
                        {' '}
                        / {formatCurrency(adv.base_amount, workspace.base_currency)}
                      </span>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={cycle?.status !== 'OPEN' || !canWrite}
                  onClick={() => {
                    if (!canWrite) return;
                    onSettleAdvance(adv);
                  }}
                  className="min-h-[40px] px-4 rounded-xl bg-brand text-white text-xs font-semibold hover:bg-brand-hover disabled:opacity-40 shrink-0"
                >
                  {lang === 'vi' ? 'Hoàn ứng ngay' : 'Settle Advance'}
                </button>
              </div>
            );
          })}
          {metrics.unsettled_advance_txs.length === 0 && (
            <div className="p-8 text-center text-xs text-slate-500">
              {lang === 'vi' ? 'Tất cả khoản tạm ứng đều đã hoàn ứng đầy đủ.' : 'No unsettled advances.'}
            </div>
          )}
        </div>
      </section>

      {/* E-Invoice Compliance Registry & Governance Controls */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
          <h4 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <FileCode2 className="w-4 h-4 text-emerald-600" />
            <span>{lang === 'vi' ? 'Danh sách hóa đơn đã lưu (tự kiểm tra trùng)' : 'Saved Invoices (Duplicate Check)'}</span>
          </h4>
          <div className="divide-y divide-slate-100 text-xs">
            {einvoiceTxs.map((tx) => (
              <div key={tx.id} className="py-2.5 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-semibold text-slate-900 truncate">{tx.title}</div>
                  <div className="font-mono text-slate-500">
                    MST: {tx.e_invoice_tax_code} · HĐ: {tx.e_invoice_number}
                  </div>
                </div>
                <span className="font-mono font-semibold text-slate-800 shrink-0">
                  {formatCurrency(tx.base_amount, workspace.base_currency)}
                </span>
              </div>
            ))}
            {einvoiceTxs.length === 0 && (
              <p className="py-4 text-slate-500">
                {lang === 'vi' ? 'Chưa có hóa đơn điện tử nào được đăng ký trong kỳ.' : 'No e-invoices recorded.'}
              </p>
            )}
          </div>
        </section>

        <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
          <h4 className="text-sm font-bold text-slate-900">
            {lang === 'vi' ? 'Cấu hình Quản trị Không gian' : 'Workspace Governance Policy'}
          </h4>
          <div className="flex items-center justify-between gap-3 py-2 border-b border-slate-100">
            <div>
              <div className="text-xs font-semibold text-slate-900">
                {lang === 'vi' ? 'Bắt buộc quy trình Duyệt chi' : 'Mandatory Approval Workflow'}
              </div>
              <div className="text-[11px] text-slate-500">
                {workspace.mode === 'ORGANIZATION'
                  ? lang === 'vi'
                    ? 'Khoản chi, tạm ứng, hoàn ứng và hoàn tác luôn vào trạng thái Chờ duyệt để kiểm soát 2 người.'
                    : 'Expenses, advances, settlements, and reversals always require approval.'
                  : t.approvalPolicy.groupSelfApprove}
              </div>
            </div>
            <button
              type="button"
              disabled={busyId === 'settings' || isReadOnlyPolicy || workspace.mode === 'ORGANIZATION'}
              onClick={handleToggleApproval}
              className={`min-h-[38px] px-3.5 rounded-xl text-xs font-semibold border whitespace-nowrap shrink-0 disabled:opacity-60 disabled:cursor-not-allowed ${
                workspace.mode === 'ORGANIZATION' || workspace.approval_required
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-slate-50 border-slate-200 text-slate-700'
              }`}
            >
              {workspace.mode === 'ORGANIZATION'
                ? lang === 'vi'
                  ? 'Bắt buộc (Tổ chức)'
                  : 'Mandatory (Org)'
                : workspace.approval_required
                  ? lang === 'vi'
                    ? 'Đang bật'
                    : 'Enabled'
                  : lang === 'vi'
                    ? 'Đang tắt'
                    : 'Disabled'}
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-xs text-slate-600">{lang === 'vi' ? 'Cơ chế quyết toán mặc định' : 'Default Settlement'}</label>
              {workspace.mode === 'ORGANIZATION' ? (
                <div className="h-10 px-3 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-700 flex items-center">
                  {lang === 'vi' ? 'Tập trung qua Quỹ chung (khóa theo Tổ chức)' : 'Shared Pool Only (Organization Policy)'}
                </div>
              ) : (
                <AppSelect
                  disabled={isReadOnlyPolicy}
                  value={workspace.default_settlement_mode}
                  onChange={async (val) => {
                    if (!actorMember || isReadOnlyPolicy) return;
                    try {
                      await updateWorkspaceSettings(
                        workspace.id,
                        { default_settlement_mode: val as SettlementMode },
                        { id: actorMember.id, name: actorMember.display_name },
                      );
                      onToast(lang === 'vi' ? 'Đã lưu cơ chế quyết toán.' : 'Saved settlement mode.');
                    } catch (err) {
                      onToast((err as Error).message);
                    }
                  }}
                  className="w-full"
                  options={getSettlementModeOptions(t.settlementModes)}
                />
              )}
            </div>
            <div className="space-y-1">
              <label className="text-xs text-slate-600">{lang === 'vi' ? 'Cách chuyển số dư cuối kỳ' : 'Default Rollover'}</label>
              <AppSelect
                disabled={isReadOnlyPolicy}
                value={
                  workspace.mode === 'ORGANIZATION' && workspace.default_rollover_mode === 'PARTIAL_ROLLOVER'
                    ? 'POOL_ONLY_ROLLOVER'
                    : workspace.default_rollover_mode
                }
                onChange={async (val) => {
                  if (!actorMember || isReadOnlyPolicy) return;
                  try {
                    await updateWorkspaceSettings(
                      workspace.id,
                      { default_rollover_mode: val as RolloverMode },
                      { id: actorMember.id, name: actorMember.display_name },
                    );
                    onToast(lang === 'vi' ? 'Đã lưu cách chuyển số dư.' : 'Saved rollover mode.');
                  } catch (err) {
                    onToast((err as Error).message);
                  }
                }}
                className="w-full"
                options={
                  workspace.mode === 'ORGANIZATION'
                    ? [
                        { value: 'POOL_ONLY_ROLLOVER', label: lang === 'vi' ? 'Chỉ chuyển tồn quỹ chung' : 'Pool Only' },
                        { value: 'FULL_ROLLOVER', label: lang === 'vi' ? 'Chuyển tồn quỹ & công nợ nhân sự' : 'Pool & Staff Balances' },
                      ]
                    : [
                        { value: 'FULL_ROLLOVER', label: lang === 'vi' ? 'Chuyển tồn quỹ & công nợ' : 'Pool & Balances' },
                        { value: 'POOL_ONLY_ROLLOVER', label: lang === 'vi' ? 'Chỉ chuyển tồn quỹ chung' : 'Pool Only' },
                        { value: 'PARTIAL_ROLLOVER', label: lang === 'vi' ? 'Chốt khách vãng lai, giữ nhóm chính' : 'Keep Core Members' },
                      ]
                }
              />
            </div>
          </div>
        </section>
      </div>
    </div>
  );
};
