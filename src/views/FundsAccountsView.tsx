import React, { useState } from 'react';
import { Banknote, Check, Landmark, Pencil, Plus, QrCode, Shield, Smartphone, Trash2, Wallet, X } from 'lucide-react';
import {
  AccountType,
  Cycle,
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
import { computeFundAndAccountBalances, formatCurrency, maskBankAccount } from '../core/ledgerMath.ts';
import { VIETNAM_BANKS } from '../core/vietqr.ts';
import {
  addFund,
  addPaymentAccount,
  deleteFund,
  deleteFundPermission,
  deletePaymentAccount,
  updateFundProfile,
  updatePaymentAccount,
  upsertFundPermission,
} from '../services/ledgerService.ts';
import { VietQrCard } from '../components/VietQrCard.tsx';

interface FundsAccountsViewProps {
  workspace: Workspace;
  cycle: Cycle | undefined;
  funds: Fund[];
  fundPermissions: FundPermission[];
  accounts: PaymentAccount[];
  subGroups: SubGroup[];
  members: WorkspaceMember[];
  transactions: LedgerTransaction[];
  actorMember: WorkspaceMember | undefined;
  lang: Lang;
  advancedMode?: boolean;
  onToast: (msg: string) => void;
}

export const FundsAccountsView: React.FC<FundsAccountsViewProps> = ({
  workspace,
  cycle,
  funds,
  fundPermissions,
  accounts,
  subGroups,
  members,
  transactions,
  actorMember,
  lang,
  advancedMode,
  onToast,
}) => {
  const { fundBalances, accountBalances } = computeFundAndAccountBalances(funds, accounts, transactions);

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

  const [qrPreviewAcc, setQrPreviewAcc] = useState<PaymentAccount | null>(null);
  const [busy, setBusy] = useState(false);

  const isFundUsed = (fundId: string) =>
    transactions.some((tx) => tx.fund_id === fundId || tx.to_fund_id === fundId);

  const isAccountUsed = (accountId: string) =>
    transactions.some((tx) => tx.payment_account_id === accountId || tx.to_payment_account_id === accountId);

  const handleAddFund = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actorMember || !fundName.trim()) return;
    setBusy(true);
    try {
      await addFund({
        workspaceId: workspace.id,
        name: fundName,
        code: fundCode || 'FND',
        budgetCap,
        subGroupId: fundSubGroupId,
        actor: actorMember,
      });
      setFundName('');
      setFundCode('');
      setBudgetCap(0);
      onToast(lang === 'vi' ? 'Đã tạo Quỹ mục đích mới.' : 'Logical fund created.');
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
    if (!actorMember || !editFundName.trim()) return;
    setBusy(true);
    try {
      await updateFundProfile({
        workspaceId: workspace.id,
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
    if (!actorMember) return;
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
      await deleteFund({ workspaceId: workspace.id, fund: f, actor: actorMember });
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
    if (!actorMember || !accName.trim()) return;
    setBusy(true);
    const bank = VIETNAM_BANKS.find((b) => b.bin === bankBin);
    try {
      await addPaymentAccount({
        workspaceId: workspace.id,
        name: accName,
        accountType: accType,
        bankBin: accType === 'BANK' ? bankBin : '',
        bankName: accType === 'BANK' ? bank?.name || bankBin : accType,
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
      onToast(lang === 'vi' ? 'Đã thêm Tài khoản thanh toán thực tế.' : 'Payment account added.');
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const startEditAccount = (a: PaymentAccount) => {
    setEditingAccId(a.id);
    setEditAccName(a.name);
    setEditAccBankBin(a.bank_bin || '970436');
    setEditAccNo(a.account_number || '');
    setEditAccHolder(a.account_holder || '');
    setEditAccOpeningBal(a.opening_balance);
    setConfirmDeleteAccId(null);
  };

  const handleSaveAccount = async (a: PaymentAccount) => {
    if (!actorMember || !editAccName.trim()) return;
    setBusy(true);
    const bank = VIETNAM_BANKS.find((b) => b.bin === editAccBankBin);
    try {
      await updatePaymentAccount({
        workspaceId: workspace.id,
        account: a,
        name: editAccName,
        bankBin: a.account_type === 'BANK' ? editAccBankBin : '',
        bankName: a.account_type === 'BANK' ? bank?.name || editAccBankBin : a.account_type,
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
    if (!actorMember) return;
    if (isAccountUsed(a.id)) {
      onToast(
        lang === 'vi'
          ? 'Tài khoản này đã có giao dịch lịch sử nên không thể xóa để bảo toàn đối soát sổ quỹ.'
          : 'Cannot delete an account that has recorded transactions.',
      );
      setConfirmDeleteAccId(null);
      return;
    }
    setBusy(true);
    try {
      await deletePaymentAccount({ workspaceId: workspace.id, account: a, actor: actorMember });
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
    if (!actorMember || !permFundId || !permMemberId) return;
    setBusy(true);
    try {
      await upsertFundPermission({
        workspaceId: workspace.id,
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
    if (!actorMember) return;
    setBusy(true);
    try {
      await deleteFundPermission({ workspaceId: workspace.id, permission: fp, actor: actorMember });
      onToast(lang === 'vi' ? 'Đã gỡ quyền cấp Quỹ.' : 'Fund permission removed.');
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        {/* Logical Purpose Funds */}
        <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Wallet className="w-4 h-4 text-emerald-600" />
                <span>{lang === 'vi' ? 'Hũ quỹ theo mục đích' : 'Budget Funds'}</span>
              </h3>
              <p className="text-xs text-slate-500">
                {lang === 'vi'
                  ? 'Chia ngân sách theo từng mục đích sử dụng và theo dõi hạn mức chi tiêu.'
                  : 'Organize budgets by purpose and track spending caps.'}
              </p>
            </div>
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
                          <select
                            value={editFundSubGroupId}
                            onChange={(e) => setEditFundSubGroupId(e.target.value)}
                            className="h-9 rounded-lg border border-slate-200 bg-white px-2 text-xs"
                          >
                            <option value="">{lang === 'vi' ? 'Không nhóm con' : 'No sub-group'}</option>
                            {subGroups.map((s) => (
                              <option key={s.id} value={s.id}>
                                {s.name}
                              </option>
                            ))}
                          </select>
                        )}
                        <select
                          value={editFundActive ? 'active' : 'paused'}
                          onChange={(e) => setEditFundActive(e.target.value === 'active')}
                          className="h-9 rounded-lg border border-slate-200 bg-white px-2 text-xs"
                        >
                          <option value="active">{lang === 'vi' ? 'Đang hoạt động' : 'Active'}</option>
                          <option value="paused">{lang === 'vi' ? 'Tạm ngưng' : 'Paused'}</option>
                        </select>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setEditingFundId(null)}
                          className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-600 inline-flex items-center gap-1"
                        >
                          <X className="w-3.5 h-3.5" />
                          <span>{lang === 'vi' ? 'Hủy' : 'Cancel'}</span>
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleSaveFund(f)}
                          className="min-h-[34px] px-3 rounded-lg bg-brand text-white hover:bg-brand-hover text-xs font-semibold inline-flex items-center gap-1"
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
                      <div className="text-xs text-slate-500">
                        {lang === 'vi' ? 'Thu' : 'In'}:{' '}
                        <span className="font-mono">{formatCurrency(stat.inflow, workspace.base_currency)}</span> ·{' '}
                        {lang === 'vi' ? 'Chi' : 'Out'}:{' '}
                        <span className="font-mono">{formatCurrency(stat.outflow, workspace.base_currency)}</span>
                        {sg && ` · ${sg.name}`}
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
                      <button
                        type="button"
                        onClick={() => startEditFund(f)}
                        className="min-h-[34px] min-w-[34px] rounded-lg border border-slate-200 flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-50"
                        title={lang === 'vi' ? 'Sửa quỹ' : 'Edit fund'}
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      {!isConfirmingDelete ? (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteFundId(f.id)}
                          className="min-h-[34px] min-w-[34px] rounded-lg border border-slate-200 flex items-center justify-center text-slate-500 hover:text-red-600 hover:border-red-200"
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
                            className="min-h-[34px] px-2.5 rounded-lg bg-red-600 text-white text-[11px] font-semibold"
                          >
                            {lang === 'vi' ? 'Xóa' : 'Delete'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteFundId(null)}
                            className="min-h-[34px] px-2 rounded-lg border border-slate-200 text-[11px] text-slate-600"
                          >
                            {lang === 'vi' ? 'Hủy' : 'Cancel'}
                          </button>
                        </div>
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

          <form onSubmit={handleAddFund} className="pt-3 border-t border-slate-200 space-y-2.5">
            <div className="text-xs font-semibold text-slate-700">
              {lang === 'vi' ? 'Thêm Quỹ mục đích mới' : 'Create Logical Fund'}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
              <input
                type="text"
                required
                value={fundName}
                onChange={(e) => setFundName(e.target.value)}
                placeholder={lang === 'vi' ? 'Tên quỹ (VD: Quỹ Ăn uống)' : 'Fund name'}
                className="sm:col-span-5 h-10 rounded-xl border border-slate-200 px-3 text-xs"
              />
              <input
                type="text"
                value={fundCode}
                onChange={(e) => setFundCode(e.target.value)}
                placeholder="FOOD"
                className="sm:col-span-3 h-10 rounded-xl border border-slate-200 px-3 text-xs font-mono uppercase"
              />
              <input
                type="number"
                min={0}
                value={budgetCap || ''}
                onChange={(e) => setBudgetCap(Math.max(0, Math.round(Number(e.target.value) || 0)))}
                placeholder={lang === 'vi' ? 'Hạn mức (0 = không)' : 'Cap'}
                className="sm:col-span-4 h-10 rounded-xl border border-slate-200 px-3 text-xs font-mono"
              />
            </div>
            <div className="flex items-center gap-2">
              {subGroups.length > 0 && (
                <select
                  value={fundSubGroupId}
                  onChange={(e) => setFundSubGroupId(e.target.value)}
                  className="h-10 rounded-xl border border-slate-200 px-2.5 text-xs bg-white"
                >
                  <option value="">{lang === 'vi' ? 'Không gắn nhóm con' : 'No sub-group'}</option>
                  {subGroups.map((sg) => (
                    <option key={sg.id} value={sg.id}>
                      {sg.name}
                    </option>
                  ))}
                </select>
              )}
              <button
                type="submit"
                disabled={busy}
                className="min-h-[40px] px-4 rounded-xl bg-brand text-white hover:bg-brand-hover text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{lang === 'vi' ? 'Tạo quỹ' : 'Add Fund'}</span>
              </button>
            </div>
          </form>
        </section>

        {/* Physical Payment Accounts */}
        <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
          <div>
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Landmark className="w-4 h-4 text-slate-700" />
              <span>{lang === 'vi' ? 'Tài khoản & Ví tiền thực tế' : 'Bank & Cash Accounts'}</span>
            </h3>
            <p className="text-xs text-slate-500">
              {lang === 'vi'
                ? 'Tài khoản ngân hàng, tiền mặt hoặc ví điện tử dùng nhận chuyển khoản VietQR và đối soát.'
                : 'Real-world bank, cash, or wallet accounts for VietQR and reconciliation.'}
            </p>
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
                    {a.account_type === 'BANK' && (
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <select
                          value={editAccBankBin}
                          onChange={(e) => setEditAccBankBin(e.target.value)}
                          className="h-9 rounded-lg border border-slate-200 bg-white px-2 text-xs"
                        >
                          {VIETNAM_BANKS.map((b) => (
                            <option key={b.bin} value={b.bin}>
                              {b.shortName} ({b.bin})
                            </option>
                          ))}
                        </select>
                        <input
                          type="text"
                          value={editAccNo}
                          onChange={(e) => setEditAccNo(e.target.value)}
                          placeholder={lang === 'vi' ? 'Số tài khoản' : 'Account No'}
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
                    )}
                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => setEditingAccId(null)}
                        className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-600 inline-flex items-center gap-1"
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>{lang === 'vi' ? 'Hủy' : 'Cancel'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleSaveAccount(a)}
                        className="min-h-[34px] px-3 rounded-lg bg-brand text-white hover:bg-brand-hover text-xs font-semibold inline-flex items-center gap-1"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>{lang === 'vi' ? 'Lưu' : 'Save'}</span>
                      </button>
                    </div>
                  </div>
                );
              }

              return (
                <div key={a.id} className="py-3.5 flex items-center justify-between gap-3">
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
                        {a.account_type}
                        {a.bank_name ? ` · ${a.bank_name}` : ''}
                        {a.account_number ? ` · ${maskBankAccount(a.account_number)}` : ''}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <div className="text-right mr-1">
                      <div className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                        {formatCurrency(bal, a.currency)}
                      </div>
                      <div className="text-[11px] text-slate-400 font-mono">
                        {lang === 'vi' ? 'Đầu' : 'Init'}: {formatCurrency(a.opening_balance, a.currency)}
                      </div>
                    </div>
                    {a.account_type === 'BANK' && a.account_number && (
                      <button
                        type="button"
                        onClick={() => setQrPreviewAcc(qrPreviewAcc?.id === a.id ? null : a)}
                        className="min-h-[34px] min-w-[34px] rounded-lg border border-slate-200 flex items-center justify-center text-slate-700 hover:bg-slate-50"
                        title="VietQR"
                      >
                        <QrCode className="w-3.5 h-3.5 text-emerald-600" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => startEditAccount(a)}
                      className="min-h-[34px] min-w-[34px] rounded-lg border border-slate-200 flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-50"
                      title={lang === 'vi' ? 'Sửa tài khoản' : 'Edit account'}
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    {!isConfirmingDelete ? (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteAccId(a.id)}
                        className="min-h-[34px] min-w-[34px] rounded-lg border border-slate-200 flex items-center justify-center text-slate-500 hover:text-red-600 hover:border-red-200"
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
                          className="min-h-[34px] px-2.5 rounded-lg bg-red-600 text-white text-[11px] font-semibold"
                        >
                          {lang === 'vi' ? 'Xóa' : 'Delete'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteAccId(null)}
                          className="min-h-[34px] px-2 rounded-lg border border-slate-200 text-[11px] text-slate-600"
                        >
                          {lang === 'vi' ? 'Hủy' : 'Cancel'}
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {qrPreviewAcc && (
            <VietQrCard
              bankBin={qrPreviewAcc.bank_bin}
              bankName={qrPreviewAcc.bank_name}
              accountNumber={qrPreviewAcc.account_number}
              accountHolder={qrPreviewAcc.account_holder}
              purpose={`${cycle?.code || 'QUY'} NOP QUY`}
              cycleStatus={cycle?.status || 'OPEN'}
              lang={lang}
              compact
            />
          )}

          <form onSubmit={handleAddAccount} className="pt-3 border-t border-slate-200 space-y-2.5">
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
                className="sm:col-span-6 h-10 rounded-xl border border-slate-200 px-3 text-xs"
              />
              <select
                value={accType}
                onChange={(e) => setAccType(e.target.value as AccountType)}
                className="sm:col-span-3 h-10 rounded-xl border border-slate-200 px-2.5 text-xs bg-white"
              >
                <option value="BANK">{lang === 'vi' ? 'Ngân hàng' : 'Bank'}</option>
                <option value="CASH">{lang === 'vi' ? 'Tiền mặt' : 'Cash'}</option>
                <option value="EWALLET">{lang === 'vi' ? 'Ví điện tử' : 'E-Wallet'}</option>
              </select>
              <input
                type="number"
                value={openingBal || ''}
                onChange={(e) => setOpeningBal(Math.round(Number(e.target.value) || 0))}
                placeholder={lang === 'vi' ? 'Số dư đầu' : 'Opening'}
                className="sm:col-span-3 h-10 rounded-xl border border-slate-200 px-3 text-xs font-mono"
              />
            </div>

            {accType === 'BANK' && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <select
                  value={bankBin}
                  onChange={(e) => setBankBin(e.target.value)}
                  className="h-10 rounded-xl border border-slate-200 px-2.5 text-xs bg-white"
                >
                  {VIETNAM_BANKS.map((b) => (
                    <option key={b.bin} value={b.bin}>
                      {b.shortName} ({b.bin})
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={accNo}
                  onChange={(e) => setAccNo(e.target.value)}
                  placeholder={lang === 'vi' ? 'Số tài khoản' : 'Account Number'}
                  className="h-10 rounded-xl border border-slate-200 px-3 text-xs font-mono"
                />
                <input
                  type="text"
                  value={accHolder}
                  onChange={(e) => setAccHolder(e.target.value)}
                  placeholder={lang === 'vi' ? 'Chủ tài khoản' : 'Holder Name'}
                  className="h-10 rounded-xl border border-slate-200 px-3 text-xs uppercase"
                />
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
        </section>
      </div>

      {/* Fund-Level RBAC Permissions (Progressive disclosure for ORGANIZATION or Advanced Mode) */}
      {(workspace.mode === 'ORGANIZATION' || advancedMode) && workspace.mode !== 'PERSONAL' && (
        <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Shield className="w-4 h-4 text-emerald-600" />
            <h3 className="text-sm font-bold text-slate-900">
              {lang === 'vi' ? 'Phân quyền chuyên trách theo từng Quỹ' : 'Fund-Level Permissions'}
            </h3>
          </div>

          <form onSubmit={handleAssignPermission} className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
            <select
              value={permFundId}
              onChange={(e) => setPermFundId(e.target.value)}
              className="h-10 rounded-xl border border-slate-200 px-3 text-xs bg-white"
            >
              {funds.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
            <select
              value={permMemberId}
              onChange={(e) => setPermMemberId(e.target.value)}
              className="h-10 rounded-xl border border-slate-200 px-3 text-xs bg-white"
            >
              {members
                .filter((m) => m.status === 'ACTIVE')
                .map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.display_name}
                  </option>
                ))}
            </select>
            <select
              value={permRole}
              onChange={(e) => setPermRole(e.target.value as FundRole)}
              className="h-10 rounded-xl border border-slate-200 px-3 text-xs bg-white"
            >
              <option value="TREASURER">Thủ quỹ (TREASURER)</option>
              <option value="APPROVER">Người duyệt chi (APPROVER)</option>
              <option value="CONTRIBUTOR">Người đóng góp (CONTRIBUTOR)</option>
              <option value="VIEWER">Chỉ xem (VIEWER)</option>
            </select>
            <button
              type="submit"
              disabled={busy}
              className="h-10 rounded-xl bg-brand text-white hover:bg-brand-hover text-xs font-semibold"
            >
              {lang === 'vi' ? 'Gán quyền quỹ' : 'Assign Role'}
            </button>
          </form>

          {fundPermissions.length > 0 && (
            <div className="divide-y divide-slate-100 text-xs">
              {fundPermissions.map((fp) => (
                <div key={fp.id} className="py-2 flex items-center justify-between gap-2">
                  <span className="text-slate-700">
                    <strong>{members.find((m) => m.id === fp.member_id)?.display_name || fp.member_id}</strong> ·{' '}
                    {funds.find((f) => f.id === fp.fund_id)?.name || fp.fund_id}
                  </span>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-mono font-semibold text-emerald-700">{fp.role}</span>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleDeletePermission(fp)}
                      className="min-h-[30px] min-w-[30px] rounded-lg border border-slate-200 flex items-center justify-center text-slate-400 hover:text-red-600 hover:border-red-200"
                      title={lang === 'vi' ? 'Gỡ quyền' : 'Remove permission'}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
};
