import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Banknote, Check, Landmark, Pencil, Plus, QrCode, Shield, Smartphone, Trash2, Wallet, X } from 'lucide-react';
import {
  AccountType,
  Cycle,
  CycleSummarySnapshot,
  Fund,
  FundPermission,
  FundRole,
  Lang,
  LedgerTransaction,
  PaymentAccount,
  SubGroup,
  Workspace,
  WorkspaceMember,
} from '../types/ledger.ts';
import {
  computeFundAndAccountBalancesWithSummaries,
  formatCurrency,
  getEffectiveWorkspaceRole,
  maskBankAccount,
} from '../core/ledgerMath.ts';
import {
  DEFAULT_BANK_BIN,
  DEFAULT_EWALLET_BIN,
  findBankByBin,
  isEwalletBin,
  VIETNAM_BANKS,
  VIETNAM_EWALLETS,
} from '../core/vietqr.ts';

/** Danh mục ngân hàng hoặc ví điện tử (VietQR) tương ứng với loại tài khoản. */
function directoryForType(type: AccountType) {
  return type === 'EWALLET' ? VIETNAM_EWALLETS : VIETNAM_BANKS;
}

/** Giá trị chọn "Ví khác" – ví chưa hỗ trợ VietQR (MoMo, ZaloPay...), lưu bank_bin rỗng và không tạo QR. */
const OTHER_WALLET = 'OTHER_WALLET';

/** BIN hợp lệ cho loại tài khoản; nếu BIN hiện tại không thuộc danh mục thì dùng mặc định. */
function resolveBinForType(type: AccountType, bin: string): string {
  if (type === 'EWALLET') return isEwalletBin(bin) || bin === OTHER_WALLET ? bin : DEFAULT_EWALLET_BIN;
  return VIETNAM_BANKS.some((b) => b.bin === bin) ? bin : DEFAULT_BANK_BIN;
}

/** BIN thực sự lưu vào Firestore (rỗng với tiền mặt hoặc ví khác). */
function binToSave(type: AccountType, bin: string): string {
  if (type === 'CASH') return '';
  const resolved = resolveBinForType(type, bin);
  return resolved === OTHER_WALLET ? '' : resolved;
}

function directoryOptions(type: AccountType, lang: 'vi' | 'en') {
  const options = directoryForType(type).map((b) => ({
    value: b.bin,
    label: b.shortName.toLowerCase() === b.name.toLowerCase() ? b.shortName : `${b.shortName} · ${b.name}`,
  }));
  if (type === 'EWALLET') {
    options.push({
      value: OTHER_WALLET,
      label: lang === 'vi' ? 'Ví khác (không tạo QR)' : 'Other wallet (no QR)',
    });
  }
  return options;
}
import {
  addFund,
  addPaymentAccount,
  deleteFund,
  deleteFundPermission,
  deletePaymentAccount,
  updateFundProfile,
  updatePaymentAccount,
  upsertFundPermission,
} from '../services/ledger/fundAndAccountService.ts';
import {
  backfillCycleClosedSummary,
  buildCycleSummarySnapshot,
  reconcileClosedCycleSummaries,
} from '../services/ledger/subscriptionService.ts';
import { useDict } from '../i18n/translations.ts';
import { VietQrCard } from '../components/VietQrCard.tsx';
import { AppSelect } from '../components/AppSelect.tsx';
import { QrScannerModal } from '../components/QrScannerModal.tsx';

interface FundsAccountsViewProps {
  workspace: Workspace;
  cycle: Cycle | undefined;
  cycles?: Cycle[];
  funds: Fund[];
  fundPermissions: FundPermission[];
  accounts: PaymentAccount[];
  subGroups: SubGroup[];
  members: WorkspaceMember[];
  transactions: LedgerTransaction[];
  hasAllHistoryTxs?: boolean;
  actorMember: WorkspaceMember | undefined;
  lang: Lang;
  advancedMode?: boolean;
  onToast: (msg: string) => void;
}

export const FundsAccountsView: React.FC<FundsAccountsViewProps> = ({
  workspace,
  cycle,
  cycles = [],
  funds,
  fundPermissions,
  accounts,
  subGroups,
  members,
  transactions,
  hasAllHistoryTxs = false,
  actorMember,
  lang,
  advancedMode,
  onToast,
}) => {
  const { fundBalances, accountBalances } = useMemo(
    () => computeFundAndAccountBalancesWithSummaries(funds, accounts, cycles, transactions),
    [funds, accounts, cycles, transactions],
  );

  // One-time silent Admin backfill of fund_deltas & account_deltas onto legacy CLOSED cycles
  // whenever all-history transactions are loaded, making subsequent visits O(active_cycle).
  const backfilledDeltaIdsRef = useRef<Set<string>>(new Set());
  const effectiveRole = getEffectiveWorkspaceRole(workspace, actorMember);
  const isAdmin = effectiveRole === 'OWNER' || effectiveRole === 'ADMIN';
  const canManage = isAdmin && !workspace.archived;
  useEffect(() => {
    if (!hasAllHistoryTxs || !isAdmin || workspace.archived || transactions.length === 0) return;
    const candidates = cycles.filter(
      (c) =>
        c.status === 'CLOSED' &&
        (!c.closed_summary?.fund_deltas || !c.closed_summary?.account_deltas) &&
        !backfilledDeltaIdsRef.current.has(`${workspace.id}:${c.id}`),
    );
    if (candidates.length === 0) return;
    for (const c of candidates) {
      backfilledDeltaIdsRef.current.add(`${workspace.id}:${c.id}`);
      const fresh = buildCycleSummarySnapshot(c, members, transactions);
      const merged: CycleSummarySnapshot = c.closed_summary
        ? {
            ...c.closed_summary,
            fund_deltas: fresh.fund_deltas,
            account_deltas: fresh.account_deltas,
          }
        : fresh;
      void backfillCycleClosedSummary(workspace.id, c.id, merged);
    }
  }, [hasAllHistoryTxs, isAdmin, workspace.id, workspace.archived, cycles, members, transactions]);

  const t = useDict(lang);
  const [reconciling, setReconciling] = useState(false);
  const [reconcileMessage, setReconcileMessage] = useState<{ text: string; ok: boolean } | null>(null);
  const handleReconcile = async () => {
    setReconciling(true);
    setReconcileMessage(null);
    try {
      const { checked, mismatches } = await reconcileClosedCycleSummaries({
        workspaceId: workspace.id,
        cycles,
        members,
      });
      if (checked === 0) {
        setReconcileMessage({ text: t.summaryReconcile.none, ok: true });
      } else if (mismatches.length === 0) {
        setReconcileMessage({ text: t.summaryReconcile.allMatch.replace('{count}', String(checked)), ok: true });
      } else {
        setReconcileMessage({
          text: t.summaryReconcile.mismatch
            .replace('{count}', String(mismatches.length))
            .replace('{names}', mismatches.map((m) => m.cycle.name).join(', ')),
          ok: false,
        });
      }
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setReconciling(false);
    }
  };

  // Add Fund form
  const [fundName, setFundName] = useState('');
  const [fundCode, setFundCode] = useState('');
  const [budgetCap, setBudgetCap] = useState(0);
  const [fundSubGroupId, setFundSubGroupId] = useState('');

  // Edit / Delete Fund state
  const [editingFundId, setEditingFundId] = useState<string | null>(null);
  const [editFundName, setEditFundName] = useState('');
  const [editFundCode, setEditFundCode] = useState('');
  const [editFundCap, setEditFundCap] = useState(0);
  const [editFundSubGroupId, setEditFundSubGroupId] = useState('');
  const [editFundActive, setEditFundActive] = useState(true);
  const [confirmDeleteFundId, setConfirmDeleteFundId] = useState<string | null>(null);

  // Add Account form
  const [accName, setAccName] = useState('');
  const [accType, setAccType] = useState<AccountType>('BANK');
  const [bankBin, setBankBin] = useState('970436');
  const [accNo, setAccNo] = useState('');
  const [accHolder, setAccHolder] = useState('');
  const [openingBal, setOpeningBal] = useState(0);

  // Edit / Delete Account state
  const [editingAccId, setEditingAccId] = useState<string | null>(null);
  const [editAccName, setEditAccName] = useState('');
  const [editAccBankBin, setEditAccBankBin] = useState('970436');
  const [editAccNo, setEditAccNo] = useState('');
  const [editAccHolder, setEditAccHolder] = useState('');
  const [editAccOpeningBal, setEditAccOpeningBal] = useState(0);
  const [confirmDeleteAccId, setConfirmDeleteAccId] = useState<string | null>(null);

  // Fund Permission form
  const [permFundId, setPermFundId] = useState(funds[0]?.id || '');
  const [permMemberId, setPermMemberId] = useState(members[0]?.id || '');
  const [permRole, setPermRole] = useState<FundRole>('TREASURER');

  const [showAddFund, setShowAddFund] = useState(false);
  const [showAddAccount, setShowAddAccount] = useState(false);
  const [qrPreviewAcc, setQrPreviewAcc] = useState<PaymentAccount | null>(null);
  const [bankQrTarget, setBankQrTarget] = useState<'add' | 'edit' | null>(null);
  const [busy, setBusy] = useState(false);

  const activeMembers = useMemo(() => members.filter((m) => m.status === 'ACTIVE'), [members]);

  useEffect(() => {
    setShowAddFund(false);
    setShowAddAccount(false);
    setEditingFundId(null);
    setConfirmDeleteFundId(null);
    setEditingAccId(null);
    setConfirmDeleteAccId(null);
    setQrPreviewAcc(null);
    setBankQrTarget(null);
    setReconcileMessage(null);
    setFundName('');
    setFundCode('');
    setBudgetCap(0);
    setFundSubGroupId('');
    setAccName('');
    setAccNo('');
    setAccHolder('');
    setOpeningBal(0);
  }, [workspace.id]);

  const prevWorkspaceIdRef = useRef(workspace.id);
  useEffect(() => {
    const switchedWorkspace = prevWorkspaceIdRef.current !== workspace.id;
    prevWorkspaceIdRef.current = workspace.id;
    const firstFundId = funds[0]?.id || '';
    const firstMemberId = activeMembers[0]?.id || '';
    setPermFundId((prev) =>
      !switchedWorkspace && prev && funds.some((f) => f.id === prev) ? prev : firstFundId,
    );
    setPermMemberId((prev) =>
      !switchedWorkspace && prev && activeMembers.some((m) => m.id === prev) ? prev : firstMemberId,
    );
  }, [workspace.id, funds, activeMembers]);

  const isFundUsed = (fundId: string) =>
    transactions.some((tx) => tx.fund_id === fundId || tx.to_fund_id === fundId) ||
    cycles.some((c) => c.status === 'CLOSED' && c.closed_summary?.fund_deltas?.[fundId] !== undefined);

  const isAccountUsed = (accountId: string) =>
    transactions.some((tx) => tx.payment_account_id === accountId || tx.to_payment_account_id === accountId) ||
    cycles.some((c) => c.status === 'CLOSED' && c.closed_summary?.account_deltas?.[accountId] !== undefined);

  const handleAddFund = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage || !actorMember || !fundName.trim()) return;
    setBusy(true);
    try {
      await addFund({
        workspaceId: workspace.id,
        workspace,
        name: fundName,
        code: fundCode || 'FND',
        budgetCap,
        subGroupId: fundSubGroupId,
        actor: actorMember,
      });
      setFundName('');
      setFundCode('');
      setBudgetCap(0);
      setShowAddFund(false);
      onToast(lang === 'vi' ? 'Đã tạo quỹ con mới.' : 'Sub-fund created.');
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const startEditFund = (f: Fund) => {
    setEditingFundId(f.id);
    setEditFundName(f.name);
    setEditFundCode(f.code);
    setEditFundCap(f.budget_cap);
    setEditFundSubGroupId(f.sub_group_id || '');
    setEditFundActive(f.is_active);
    setConfirmDeleteFundId(null);
  };

  const handleSaveFund = async (f: Fund) => {
    if (!canManage || !actorMember || !editFundName.trim()) return;
    if (!editFundActive && f.is_active && funds.filter((x) => x.is_active).length <= 1) {
      onToast(
        lang === 'vi'
          ? 'Cần giữ ít nhất 1 quỹ con đang hoạt động.'
          : 'At least one active sub-fund must remain.',
      );
      return;
    }
    setBusy(true);
    try {
      await updateFundProfile({
        workspaceId: workspace.id,
        workspace,
        fund: f,
        name: editFundName,
        code: editFundCode,
        budgetCap: editFundCap,
        subGroupId: editFundSubGroupId,
        isActive: editFundActive,
        actor: actorMember,
      });
      setEditingFundId(null);
      onToast(lang === 'vi' ? `Đã cập nhật quỹ "${editFundName}".` : `Updated fund "${editFundName}".`);
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteFund = async (f: Fund) => {
    if (!canManage || !actorMember) return;
    if (isFundUsed(f.id)) {
      onToast(
        lang === 'vi'
          ? 'Quỹ này đã có giao dịch lịch sử nên không thể xóa. Hãy bấm Sửa và chuyển sang "Tạm ngưng".'
          : 'This fund has ledger entries and cannot be deleted. Pause it via Edit instead.',
      );
      setConfirmDeleteFundId(null);
      return;
    }
    setBusy(true);
    try {
      await deleteFund({ workspaceId: workspace.id, workspace, fund: f, actor: actorMember });
      setConfirmDeleteFundId(null);
      onToast(lang === 'vi' ? `Đã xóa quỹ "${f.name}".` : `Deleted fund "${f.name}".`);
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleAddAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage || !actorMember || !accName.trim()) return;
    setBusy(true);
    const effectiveBin = binToSave(accType, bankBin);
    const bank = effectiveBin ? findBankByBin(effectiveBin) : undefined;
    try {
      await addPaymentAccount({
        workspaceId: workspace.id,
        workspace,
        name: accName,
        accountType: accType,
        bankBin: effectiveBin,
        bankName: effectiveBin ? bank?.name || effectiveBin : accType,
        accountNumber: accNo,
        accountHolder: accHolder || actorMember.display_name.toUpperCase(),
        openingBalance: openingBal,
        currency: workspace.base_currency,
        actor: actorMember,
      });
      setAccName('');
      setAccNo('');
      setAccHolder('');
      setOpeningBal(0);
      setShowAddAccount(false);
      onToast(lang === 'vi' ? 'Đã thêm tài khoản / ví tiền mới.' : 'Payment account added.');
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const startEditAccount = (a: PaymentAccount) => {
    setEditingAccId(a.id);
    setEditAccName(a.name);
    setEditAccBankBin(
      a.account_type === 'EWALLET' && !a.bank_bin
        ? OTHER_WALLET
        : resolveBinForType(a.account_type, a.bank_bin || ''),
    );
    setEditAccNo(a.account_number || '');
    setEditAccHolder(a.account_holder || '');
    setEditAccOpeningBal(a.opening_balance);
    setConfirmDeleteAccId(null);
  };

  const handleSaveAccount = async (a: PaymentAccount) => {
    if (!canManage || !actorMember || !editAccName.trim()) return;
    setBusy(true);
    const effectiveBin = binToSave(a.account_type, editAccBankBin);
    const bank = effectiveBin ? findBankByBin(effectiveBin) : undefined;
    try {
      await updatePaymentAccount({
        workspaceId: workspace.id,
        workspace,
        account: a,
        name: editAccName,
        bankBin: effectiveBin,
        bankName: effectiveBin
          ? bank?.name || effectiveBin
          : a.account_type === 'EWALLET' && a.bank_name && !isEwalletBin(a.bank_bin)
            ? a.bank_name
            : a.account_type,
        accountNumber: editAccNo,
        accountHolder: editAccHolder,
        openingBalance: editAccOpeningBal,
        actor: actorMember,
      });
      setEditingAccId(null);
      onToast(lang === 'vi' ? `Đã cập nhật tài khoản "${editAccName}".` : `Updated account "${editAccName}".`);
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteAccount = async (a: PaymentAccount) => {
    if (!canManage || !actorMember) return;
    if (isAccountUsed(a.id)) {
      onToast(
        lang === 'vi'
          ? 'Tài khoản này đã có lịch sử giao dịch nên không thể xóa.'
          : 'Cannot delete an account that has recorded transactions.',
      );
      setConfirmDeleteAccId(null);
      return;
    }
    setBusy(true);
    try {
      await deletePaymentAccount({ workspaceId: workspace.id, workspace, account: a, actor: actorMember });
      setConfirmDeleteAccId(null);
      if (qrPreviewAcc?.id === a.id) setQrPreviewAcc(null);
      onToast(lang === 'vi' ? `Đã xóa tài khoản "${a.name}".` : `Deleted account "${a.name}".`);
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleAssignPermission = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage || !actorMember || !permFundId || !permMemberId) return;
    setBusy(true);
    try {
      await upsertFundPermission({
        workspaceId: workspace.id,
        workspace,
        fundId: permFundId,
        memberId: permMemberId,
        role: permRole,
        actor: actorMember,
      });
      onToast(lang === 'vi' ? 'Đã phân quyền cấp Quỹ.' : 'Fund permission updated.');
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleDeletePermission = async (fp: FundPermission) => {
    if (!canManage || !actorMember) return;
    setBusy(true);
    try {
      await deleteFundPermission({ workspaceId: workspace.id, workspace, permission: fp, actor: actorMember });
      onToast(lang === 'vi' ? 'Đã gỡ quyền cấp Quỹ.' : 'Fund permission removed.');
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const hasClosedSummaries = cycles.some((c) => c.status === 'CLOSED' && c.closed_summary);

  return (
    <div className="space-y-6">
      {workspace.archived && (
        <div
          role="status"
          className="px-4 py-3 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-900 font-medium"
        >
          {lang === 'vi'
            ? 'Quỹ này đã được lưu trữ (chỉ đọc). Không thể thêm, sửa, xóa quỹ con, tài khoản hay phân quyền.'
            : 'This workspace is archived (read-only). Editing sub-funds, accounts, and permissions is disabled.'}
        </div>
      )}
      {isAdmin && hasClosedSummaries && (
        <section className="bg-white border border-slate-200 rounded-2xl p-4 space-y-2">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-slate-900">{t.summaryReconcile.title}</h3>
              <p className="text-xs text-slate-500 mt-0.5">{t.summaryReconcile.hint}</p>
            </div>
            <button
              type="button"
              disabled={reconciling}
              onClick={() => void handleReconcile()}
              className="min-h-[40px] px-3.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60 shrink-0"
            >
              {reconciling ? t.summaryReconcile.running : t.summaryReconcile.button}
            </button>
          </div>
          {reconcileMessage && (
            <p
              role="status"
              className={`text-xs rounded-lg px-3 py-2 ${
                reconcileMessage.ok ? 'bg-emerald-50 text-emerald-900' : 'bg-rose-50 text-rose-900'
              }`}
            >
              {reconcileMessage.text}
            </p>
          )}
        </section>
      )}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        {/* Logical Purpose Funds */}
        <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2">
                <Wallet className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>{lang === 'vi' ? 'Quỹ con theo mục đích' : 'Purpose Sub-Funds'}</span>
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {lang === 'vi'
                  ? 'Chia ngân sách bên trong quỹ này thành các hũ quỹ con và theo dõi hạn mức chi tiêu.'
                  : 'Organize internal budgets into sub-funds and track spending caps.'}
              </p>
            </div>
            {canManage && (
              <button
                type="button"
                onClick={() => setShowAddFund((v) => !v)}
                className={`min-h-[40px] px-3.5 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 shrink-0 transition-colors ${
                  showAddFund
                    ? 'border border-slate-200 bg-slate-100 text-slate-700 hover:bg-slate-200'
                    : 'bg-brand text-white hover:bg-brand-hover'
                }`}
              >
                {showAddFund ? (
                  <>
                    <X className="w-4 h-4 shrink-0" />
                    <span>{lang === 'vi' ? 'Hủy' : 'Cancel'}</span>
                  </>
                ) : (
                  <>
                    <Plus className="w-4 h-4 shrink-0" />
                    <span>{lang === 'vi' ? 'Thêm quỹ con' : 'Add Sub-Fund'}</span>
                  </>
                )}
              </button>
            )}
          </div>

          <div className="divide-y divide-slate-100">
            {funds.map((f) => {
              const stat = fundBalances.get(f.id) || { inflow: 0, outflow: 0, balance: 0 };
              const utilPct = f.budget_cap > 0 ? Math.min(100, Math.round((stat.outflow / f.budget_cap) * 100)) : 0;
              const sg = subGroups.find((s) => s.id === f.sub_group_id);
              const isEditing = editingFundId === f.id;
              const isConfirmingDelete = confirmDeleteFundId === f.id;

              if (isEditing) {
                return (
                  <div key={f.id} className="py-3.5 space-y-2.5 bg-slate-50/70 -mx-2 px-2 rounded-xl">
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                      <input
                        type="text"
                        value={editFundName}
                        onChange={(e) => setEditFundName(e.target.value)}
                        placeholder={lang === 'vi' ? 'Tên quỹ' : 'Fund name'}
                        className="sm:col-span-6 h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs"
                      />
                      <input
                        type="text"
                        value={editFundCode}
                        onChange={(e) => setEditFundCode(e.target.value)}
                        placeholder="CODE"
                        className="sm:col-span-3 h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-mono uppercase"
                      />
                      <input
                        type="number"
                        min={0}
                        value={editFundCap}
                        onChange={(e) => setEditFundCap(Math.max(0, Math.round(Number(e.target.value) || 0)))}
                        placeholder={lang === 'vi' ? 'Hạn mức' : 'Cap'}
                        className="sm:col-span-3 h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-mono"
                      />
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        {subGroups.length > 0 && (
                          <AppSelect
                            value={editFundSubGroupId}
                            onChange={setEditFundSubGroupId}
                            className="h-9 rounded-lg"
                            options={[
                              { value: '', label: lang === 'vi' ? 'Không nhóm con' : 'No sub-group' },
                              ...subGroups.map((s) => ({ value: s.id, label: s.name })),
                            ]}
                          />
                        )}
                        <AppSelect
                          value={editFundActive ? 'active' : 'paused'}
                          onChange={(val) => setEditFundActive(val === 'active')}
                          className="h-9 rounded-lg"
                          options={[
                            { value: 'active', label: lang === 'vi' ? 'Đang hoạt động' : 'Active' },
                            { value: 'paused', label: lang === 'vi' ? 'Tạm ngưng' : 'Paused' },
                          ]}
                        />
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setEditingFundId(null)}
                          className="min-h-[40px] sm:min-h-[36px] px-3 rounded-lg border border-slate-200 bg-white text-xs text-slate-600 inline-flex items-center gap-1"
                        >
                          <X className="w-3.5 h-3.5" />
                          <span>{lang === 'vi' ? 'Hủy' : 'Cancel'}</span>
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleSaveFund(f)}
                          className="min-h-[40px] sm:min-h-[36px] px-3 rounded-lg bg-brand text-white hover:bg-brand-hover text-xs font-semibold inline-flex items-center gap-1"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>{lang === 'vi' ? 'Lưu' : 'Save'}</span>
                        </button>
                      </div>
                    </div>
                  </div>
                );
              }

              return (
                <div key={f.id} className="py-3.5 space-y-2">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-slate-900">
                        {f.name}{' '}
                        <span className="font-mono text-xs text-slate-400">[{f.code}]</span>
                        {!f.is_active && (
                          <span className="text-xs font-medium text-amber-700 ml-1.5">
                            · {lang === 'vi' ? 'Tạm ngưng' : 'Paused'}
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-slate-500 mt-0.5">
                        <span className="whitespace-nowrap">
                          {lang === 'vi' ? 'Thu' : 'In'}:{' '}
                          <span className="font-mono">{formatCurrency(stat.inflow, workspace.base_currency)}</span>
                        </span>
                        <span className="whitespace-nowrap">
                          {lang === 'vi' ? 'Chi' : 'Out'}:{' '}
                          <span className="font-mono">{formatCurrency(stat.outflow, workspace.base_currency)}</span>
                        </span>
                        {sg && <span className="whitespace-nowrap">· {sg.name}</span>}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <div
                        className={`font-mono text-sm font-bold tabular-nums ${
                          stat.balance >= 0 ? 'text-emerald-700' : 'text-red-600'
                        }`}
                      >
                        {formatCurrency(stat.balance, workspace.base_currency)}
                      </div>
                      {canManage && (
                        <>
                          <button
                            type="button"
                            onClick={() => startEditFund(f)}
                            className="min-h-[40px] min-w-[40px] sm:min-h-[36px] sm:min-w-[36px] rounded-lg border border-slate-200 flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-50"
                            title={lang === 'vi' ? 'Sửa quỹ' : 'Edit fund'}
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          {!isConfirmingDelete ? (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteFundId(f.id)}
                              className="min-h-[40px] min-w-[40px] sm:min-h-[36px] sm:min-w-[36px] rounded-lg border border-slate-200 flex items-center justify-center text-slate-500 hover:text-red-600 hover:border-red-200"
                              title={lang === 'vi' ? 'Xóa quỹ' : 'Delete fund'}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          ) : (
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => handleDeleteFund(f)}
                                className="min-h-[40px] sm:min-h-[36px] px-2.5 rounded-lg bg-red-600 text-white text-xs font-semibold"
                              >
                                {lang === 'vi' ? 'Xóa' : 'Delete'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteFundId(null)}
                                className="min-h-[40px] sm:min-h-[36px] px-2.5 rounded-lg border border-slate-200 text-xs text-slate-600"
                              >
                                {lang === 'vi' ? 'Hủy' : 'Cancel'}
                              </button>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                  {f.budget_cap > 0 && (
                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px] text-slate-500 font-mono">
                        <span>
                          {lang === 'vi' ? 'Hạn mức ngân sách' : 'Budget Cap'}:{' '}
                          {formatCurrency(f.budget_cap, workspace.base_currency)}
                        </span>
                        <span className={utilPct >= 90 ? 'text-red-600 font-semibold' : ''}>{utilPct}%</span>
                      </div>
                      <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
                        <div
                          className={`h-full rounded-full ${utilPct >= 90 ? 'bg-red-500' : utilPct >= 75 ? 'bg-amber-500' : 'bg-emerald-600'}`}
                          style={{ width: `${utilPct}%` }}
                        />
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {canManage && showAddFund && (
            <form onSubmit={handleAddFund} className="pt-3 border-t border-slate-200 space-y-2.5 bg-sky-50/40 -mx-5 px-5 py-4">
              <div className="text-xs font-semibold text-slate-700">
                {lang === 'vi' ? 'Thêm quỹ con mới' : 'Create Sub-Fund'}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                <input
                  type="text"
                  required
                  value={fundName}
                  onChange={(e) => setFundName(e.target.value)}
                  placeholder={lang === 'vi' ? 'Tên quỹ con (VD: Quỹ Ăn uống)' : 'Sub-fund name'}
                  className="sm:col-span-5 h-10 rounded-xl border border-slate-200 bg-white px-3 text-xs"
                />
                <input
                  type="text"
                  value={fundCode}
                  onChange={(e) => setFundCode(e.target.value)}
                  placeholder="FOOD"
                  className="sm:col-span-3 h-10 rounded-xl border border-slate-200 bg-white px-3 text-xs font-mono uppercase"
                />
                <input
                  type="number"
                  min={0}
                  value={budgetCap || ''}
                  onChange={(e) => setBudgetCap(Math.max(0, Math.round(Number(e.target.value) || 0)))}
                  placeholder={lang === 'vi' ? 'Hạn mức (0 = không)' : 'Cap'}
                  className="sm:col-span-4 h-10 rounded-xl border border-slate-200 bg-white px-3 text-xs font-mono"
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {subGroups.length > 0 && (
                  <AppSelect
                    value={fundSubGroupId}
                    onChange={setFundSubGroupId}
                    options={[
                      { value: '', label: lang === 'vi' ? 'Không gắn nhóm con' : 'No sub-group' },
                      ...subGroups.map((sg) => ({ value: sg.id, label: sg.name })),
                    ]}
                  />
                )}
                <button
                  type="submit"
                  disabled={busy}
                  className="min-h-[40px] px-4 rounded-xl bg-brand text-white hover:bg-brand-hover text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{lang === 'vi' ? 'Tạo quỹ con' : 'Add Sub-Fund'}</span>
                </button>
              </div>
            </form>
          )}
        </section>

        {/* Physical Payment Accounts */}
        <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2">
                <Landmark className="w-4 h-4 text-slate-700 shrink-0" />
                <span>{lang === 'vi' ? 'Tài khoản & Ví tiền' : 'Bank & Cash Accounts'}</span>
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {lang === 'vi'
                  ? 'Tài khoản ngân hàng, tiền mặt hoặc ví điện tử dùng nhận chuyển khoản VietQR và theo dõi thu chi.'
                  : 'Bank, cash, or e-wallet accounts for VietQR and tracking.'}
              </p>
            </div>
            {canManage && (
              <button
                type="button"
                onClick={() => setShowAddAccount((v) => !v)}
                className={`min-h-[40px] px-3.5 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 shrink-0 transition-colors ${
                  showAddAccount
                    ? 'border border-slate-200 bg-slate-100 text-slate-700 hover:bg-slate-200'
                    : 'bg-brand text-white hover:bg-brand-hover'
                }`}
              >
                {showAddAccount ? (
                  <>
                    <X className="w-4 h-4 shrink-0" />
                    <span>{lang === 'vi' ? 'Hủy' : 'Cancel'}</span>
                  </>
                ) : (
                  <>
                    <Plus className="w-4 h-4 shrink-0" />
                    <span>{lang === 'vi' ? 'Thêm tài khoản' : 'Add Account'}</span>
                  </>
                )}
              </button>
            )}
          </div>

          <div className="divide-y divide-slate-100">
            {accounts.map((a) => {
              const bal = accountBalances.get(a.id) ?? a.opening_balance;
              const isEditing = editingAccId === a.id;
              const isConfirmingDelete = confirmDeleteAccId === a.id;

              if (isEditing) {
                return (
                  <div key={a.id} className="py-3.5 space-y-2.5 bg-slate-50/70 -mx-2 px-2 rounded-xl">
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                      <input
                        type="text"
                        value={editAccName}
                        onChange={(e) => setEditAccName(e.target.value)}
                        placeholder={lang === 'vi' ? 'Tên tài khoản' : 'Account name'}
                        className="sm:col-span-8 h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs"
                      />
                      <input
                        type="number"
                        value={editAccOpeningBal}
                        onChange={(e) => setEditAccOpeningBal(Math.round(Number(e.target.value) || 0))}
                        placeholder={lang === 'vi' ? 'Số dư đầu' : 'Opening'}
                        className="sm:col-span-4 h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-mono"
                      />
                    </div>
                    {a.account_type !== 'CASH' && (
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-medium text-slate-500">
                            {a.account_type === 'EWALLET'
                              ? lang === 'vi'
                                ? 'Thông tin ví điện tử (VietQR)'
                                : 'E-wallet details (VietQR)'
                              : lang === 'vi'
                                ? 'Thông tin ngân hàng (VietQR)'
                                : 'Bank details (VietQR)'}
                          </span>
                          <button
                            type="button"
                            onClick={() => setBankQrTarget('edit')}
                            className="min-h-[38px] px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                          >
                            <QrCode className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                            <span className="sm:hidden">{lang === 'vi' ? 'Quét QR' : 'Scan QR'}</span>
                            <span className="hidden sm:inline">{lang === 'vi' ? 'Quét QR điền nhanh' : 'Scan Bank QR'}</span>
                          </button>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                          <AppSelect
                            value={resolveBinForType(a.account_type, editAccBankBin)}
                            onChange={setEditAccBankBin}
                            searchable
                            className="h-9 rounded-lg"
                            options={directoryOptions(a.account_type, lang)}
                          />
                          <input
                            type="text"
                            inputMode={a.account_type === 'EWALLET' ? 'tel' : undefined}
                            value={editAccNo}
                            onChange={(e) => setEditAccNo(e.target.value)}
                            placeholder={
                              a.account_type === 'EWALLET'
                                ? lang === 'vi'
                                  ? 'Số điện thoại ví'
                                  : 'Wallet phone number'
                                : lang === 'vi'
                                  ? 'Số tài khoản'
                                  : 'Account No'
                            }
                            className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-mono"
                          />
                          <input
                            type="text"
                            value={editAccHolder}
                            onChange={(e) => setEditAccHolder(e.target.value)}
                            placeholder={lang === 'vi' ? 'Chủ tài khoản' : 'Holder'}
                            className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs uppercase"
                          />
                        </div>
                      </div>
                    )}
                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => setEditingAccId(null)}
                        className="min-h-[40px] sm:min-h-[36px] px-3 rounded-lg border border-slate-200 bg-white text-xs text-slate-600 inline-flex items-center gap-1"
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>{lang === 'vi' ? 'Hủy' : 'Cancel'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleSaveAccount(a)}
                        className="min-h-[40px] sm:min-h-[36px] px-3 rounded-lg bg-brand text-white hover:bg-brand-hover text-xs font-semibold inline-flex items-center gap-1"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>{lang === 'vi' ? 'Lưu' : 'Save'}</span>
                      </button>
                    </div>
                  </div>
                );
              }

              return (
                <div key={a.id} className="py-3.5 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${
                          a.account_type === 'BANK'
                            ? 'bg-indigo-50 border-indigo-200/80 text-indigo-700'
                            : a.account_type === 'EWALLET'
                              ? 'bg-sky-50 border-sky-200/80 text-sky-700'
                              : 'bg-emerald-50 border-emerald-200/80 text-emerald-700'
                        }`}
                      >
                        {a.account_type === 'BANK' ? (
                          <Landmark className="w-4 h-4" />
                        ) : a.account_type === 'EWALLET' ? (
                          <Smartphone className="w-4 h-4" />
                        ) : (
                          <Banknote className="w-4 h-4" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-slate-900 truncate">{a.name}</div>
                        <div className="text-xs text-slate-500 font-mono truncate">
                          {a.account_type === 'BANK'
                            ? lang === 'vi'
                              ? 'Ngân hàng'
                              : 'Bank'
                            : a.account_type === 'EWALLET'
                              ? lang === 'vi'
                                ? 'Ví điện tử'
                                : 'E-Wallet'
                              : lang === 'vi'
                                ? 'Tiền mặt'
                                : 'Cash'}
                          {a.bank_name && a.bank_name !== a.account_type ? ` · ${a.bank_name}` : ''}
                          {a.account_number ? ` · ${maskBankAccount(a.account_number)}` : ''}
                        </div>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2 shrink-0 pl-13 sm:pl-0">
                      <div className="sm:text-right sm:mr-1">
                        <div className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                          {formatCurrency(bal, a.currency)}
                        </div>
                        <div className="text-[11px] text-slate-400 font-mono">
                          {lang === 'vi' ? 'Đầu' : 'Init'}: {formatCurrency(a.opening_balance, a.currency)}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        {a.account_type !== 'CASH' && a.bank_bin && a.account_number && (
                          <button
                            type="button"
                            onClick={() => setQrPreviewAcc(qrPreviewAcc?.id === a.id ? null : a)}
                            className={`min-h-[40px] min-w-[40px] sm:min-h-[36px] sm:min-w-[36px] rounded-lg border flex items-center justify-center transition-colors ${
                              qrPreviewAcc?.id === a.id
                                ? 'border-brand bg-sky-50 text-brand'
                                : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                            }`}
                            title="VietQR"
                          >
                            <QrCode className="w-4 h-4 text-emerald-600" />
                          </button>
                        )}
                        {canManage && (
                          <>
                            <button
                              type="button"
                              onClick={() => startEditAccount(a)}
                              className="min-h-[40px] min-w-[40px] sm:min-h-[36px] sm:min-w-[36px] rounded-lg border border-slate-200 flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-50"
                              title={lang === 'vi' ? 'Sửa tài khoản' : 'Edit account'}
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            {!isConfirmingDelete ? (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteAccId(a.id)}
                                className="min-h-[40px] min-w-[40px] sm:min-h-[36px] sm:min-w-[36px] rounded-lg border border-slate-200 flex items-center justify-center text-slate-500 hover:text-red-600 hover:border-red-200"
                                title={lang === 'vi' ? 'Xóa tài khoản' : 'Delete account'}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            ) : (
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => handleDeleteAccount(a)}
                                  className="min-h-[40px] sm:min-h-[36px] px-2.5 rounded-lg bg-red-600 text-white text-xs font-semibold"
                                >
                                  {lang === 'vi' ? 'Xóa' : 'Delete'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteAccId(null)}
                                  className="min-h-[40px] sm:min-h-[36px] px-2.5 rounded-lg border border-slate-200 text-xs text-slate-600"
                                >
                                  {lang === 'vi' ? 'Hủy' : 'Cancel'}
                                </button>
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                  {qrPreviewAcc?.id === a.id && (
                    <VietQrCard
                      bankBin={a.bank_bin}
                      bankName={a.bank_name}
                      accountNumber={a.account_number}
                      accountHolder={a.account_holder}
                      purpose={`${cycle?.code || 'QUY'} NOP QUY`}
                      cycleStatus={cycle?.status || 'OPEN'}
                      lang={lang}
                      compact
                      onClose={() => setQrPreviewAcc(null)}
                    />
                  )}
                </div>
              );
            })}
          </div>

          {canManage && showAddAccount && (
            <form onSubmit={handleAddAccount} className="pt-4 border-t border-slate-200 space-y-2.5 bg-sky-50/40 -mx-5 px-5 py-4">
              <div className="text-xs font-semibold text-slate-700">
                {lang === 'vi' ? 'Thêm Tài khoản thanh toán' : 'Add Payment Account'}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                <input
                  type="text"
                  required
                  value={accName}
                  onChange={(e) => setAccName(e.target.value)}
                  placeholder={lang === 'vi' ? 'Tên tài khoản (VD: TK Techcombank)' : 'Account name'}
                  className="sm:col-span-6 h-10 rounded-xl border border-slate-200 bg-white px-3 text-xs"
                />
                <AppSelect
                  value={accType}
                  onChange={(val) => setAccType(val as AccountType)}
                  className="sm:col-span-3"
                  options={[
                    { value: 'BANK', label: lang === 'vi' ? 'Ngân hàng' : 'Bank' },
                    { value: 'CASH', label: lang === 'vi' ? 'Tiền mặt' : 'Cash' },
                    { value: 'EWALLET', label: lang === 'vi' ? 'Ví điện tử' : 'E-Wallet' },
                  ]}
                />
                <input
                  type="number"
                  value={openingBal || ''}
                  onChange={(e) => setOpeningBal(Math.round(Number(e.target.value) || 0))}
                  placeholder={lang === 'vi' ? 'Số dư đầu' : 'Opening'}
                  className="sm:col-span-3 h-10 rounded-xl border border-slate-200 bg-white px-3 text-xs font-mono"
                />
              </div>

              {accType !== 'CASH' && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-medium text-slate-500">
                      {accType === 'EWALLET'
                        ? lang === 'vi'
                          ? 'Ví điện tử & Số điện thoại ví (tạo mã VietQR)'
                          : 'E-wallet & Wallet phone (for VietQR)'
                        : lang === 'vi'
                          ? 'Ngân hàng & Số tài khoản (tạo mã VietQR)'
                          : 'Bank & Account Number (for VietQR)'}
                    </span>
                    <button
                      type="button"
                      onClick={() => setBankQrTarget('add')}
                      className="min-h-[38px] px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                    >
                      <QrCode className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      <span className="sm:hidden">{lang === 'vi' ? 'Quét QR' : 'Scan QR'}</span>
                      <span className="hidden sm:inline">{lang === 'vi' ? 'Quét QR điền nhanh' : 'Scan Bank QR'}</span>
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <AppSelect
                      value={resolveBinForType(accType, bankBin)}
                      onChange={setBankBin}
                      searchable
                      options={directoryOptions(accType, lang)}
                    />
                    <input
                      type="text"
                      inputMode={accType === 'EWALLET' ? 'tel' : undefined}
                      value={accNo}
                      onChange={(e) => setAccNo(e.target.value)}
                      placeholder={
                        accType === 'EWALLET'
                          ? lang === 'vi'
                            ? 'Số điện thoại ví (VD: 09xxxxxxxx)'
                            : 'Wallet phone number'
                          : lang === 'vi'
                            ? 'Số tài khoản'
                            : 'Account Number'
                      }
                      className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-xs font-mono"
                    />
                    <input
                      type="text"
                      value={accHolder}
                      onChange={(e) => setAccHolder(e.target.value)}
                      placeholder={lang === 'vi' ? 'Chủ tài khoản' : 'Holder Name'}
                      className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-xs uppercase"
                    />
                  </div>
                </div>
              )}

              <button
                type="submit"
                disabled={busy}
                className="min-h-[40px] px-4 rounded-xl bg-brand text-white hover:bg-brand-hover text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{lang === 'vi' ? 'Lưu tài khoản' : 'Add Account'}</span>
              </button>
            </form>
          )}
        </section>
      </div>

      {/* Fund-Level RBAC Permissions (Progressive disclosure for ORGANIZATION or Advanced Mode) */}
      {(workspace.mode === 'ORGANIZATION' || advancedMode) && workspace.mode !== 'PERSONAL' && (
        <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Shield className="w-4 h-4 text-emerald-600" />
            <h3 className="text-sm sm:text-base font-bold text-slate-900">
              {lang === 'vi' ? 'Phân quyền chuyên trách theo từng Quỹ' : 'Fund-Level Permissions'}
            </h3>
          </div>

          {canManage && (
            <form onSubmit={handleAssignPermission} className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
              <AppSelect
                value={permFundId}
                onChange={setPermFundId}
                options={funds.map((f) => ({ value: f.id, label: f.name }))}
              />
              <AppSelect
                value={permMemberId}
                onChange={setPermMemberId}
                options={activeMembers.map((m) => ({ value: m.id, label: m.display_name }))}
              />
              <AppSelect
                value={permRole}
                onChange={(val) => setPermRole(val as FundRole)}
                options={[
                  { value: 'TREASURER', label: lang === 'vi' ? 'Thủ quỹ' : 'Treasurer' },
                  { value: 'APPROVER', label: lang === 'vi' ? 'Người duyệt chi' : 'Approver' },
                  { value: 'CONTRIBUTOR', label: lang === 'vi' ? 'Người đóng góp' : 'Contributor' },
                  { value: 'VIEWER', label: lang === 'vi' ? 'Chỉ xem' : 'Viewer' },
                ]}
              />
              <button
                type="submit"
                disabled={busy}
                className="h-10 rounded-xl bg-brand text-white hover:bg-brand-hover text-xs font-semibold"
              >
                {lang === 'vi' ? 'Gán quyền quỹ' : 'Assign Role'}
              </button>
            </form>
          )}

          {fundPermissions.length > 0 && (
            <div className="divide-y divide-slate-100 text-xs">
              {fundPermissions.map((fp) => (
                <div key={fp.id} className="py-2 flex items-center justify-between gap-2">
                  <span className="text-slate-700">
                    <strong>{members.find((m) => m.id === fp.member_id)?.display_name || fp.member_id}</strong> ·{' '}
                    {funds.find((f) => f.id === fp.fund_id)?.name || fp.fund_id}
                  </span>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-semibold text-emerald-700">
                      {fp.role === 'TREASURER'
                        ? lang === 'vi'
                          ? 'Thủ quỹ'
                          : 'Treasurer'
                        : fp.role === 'APPROVER'
                          ? lang === 'vi'
                            ? 'Người duyệt chi'
                            : 'Approver'
                          : fp.role === 'CONTRIBUTOR'
                            ? lang === 'vi'
                              ? 'Người đóng góp'
                              : 'Contributor'
                            : lang === 'vi'
                              ? 'Chỉ xem'
                              : 'Viewer'}
                    </span>
                    {canManage && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleDeletePermission(fp)}
                        className="min-h-[40px] min-w-[40px] sm:min-h-[36px] sm:min-w-[36px] rounded-lg border border-slate-200 flex items-center justify-center text-slate-400 hover:text-red-600 hover:border-red-200"
                        title={lang === 'vi' ? 'Gỡ quyền' : 'Remove permission'}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
      <QrScannerModal
        open={bankQrTarget !== null}
        onClose={() => setBankQrTarget(null)}
        lang={lang}
        onDecoded={(parsed) => {
          const matchedBank = findBankByBin(parsed.bankBin);
          const isWallet = isEwalletBin(matchedBank?.bin);
          if (bankQrTarget === 'edit') {
            const editingAcc = accounts.find((acc) => acc.id === editingAccId);
            const typeMatches = !editingAcc || (editingAcc.account_type === 'EWALLET') === isWallet;
            if (matchedBank && typeMatches) setEditAccBankBin(matchedBank.bin);
            if (parsed.accountNumber) setEditAccNo(parsed.accountNumber);
            if (parsed.accountName && !editAccHolder.trim()) setEditAccHolder(parsed.accountName.toUpperCase());
          } else {
            if (matchedBank) {
              setAccType(isWallet ? 'EWALLET' : 'BANK');
              setBankBin(matchedBank.bin);
            }
            if (parsed.accountNumber) setAccNo(parsed.accountNumber);
            if (parsed.accountName && !accHolder.trim()) setAccHolder(parsed.accountName.toUpperCase());
            if (!accName.trim() && matchedBank) setAccName(isWallet ? matchedBank.name : `TK ${matchedBank.name}`);
          }
          onToast(
            lang === 'vi'
              ? `Đã điền ${matchedBank ? matchedBank.name : `BIN ${parsed.bankBin}`} · STK ${parsed.accountNumber}. Kiểm tra và bấm Lưu.`
              : `Filled ${matchedBank ? matchedBank.name : `BIN ${parsed.bankBin}`} · ${parsed.accountNumber}. Review and save.`,
          );
        }}
      />
    </div>
  );
};
