import React, { useState } from 'react';
import { CalendarClock, Check, Pause, Pencil, Play, Plus, Trash2, X, Zap } from 'lucide-react';
import {
  Cycle,
  Fund,
  Lang,
  PaymentAccount,
  RecurringCadence,
  RecurringRule,
  RecurringRuleKind,
  SYSTEM_POOL_ID,
  Workspace,
  WorkspaceMember,
} from '../types/ledger.ts';
import { formatCurrency, formatDate, getEffectiveWorkspaceRole, getLocalTodayIso } from '../core/ledgerMath.ts';
import {
  createRecurringRule,
  deleteRecurringRule,
  executeRecurringRule,
  toggleRecurringRule,
  updateRecurringRule,
} from '../services/ledger/recurringAndCollectionService.ts';
import { useDict } from '../i18n/translations.ts';
import { AppSelect } from '../components/AppSelect.tsx';
import { getEffectiveSettlementMode, getRecurringExpensePayerId } from '../core/expenseSource.ts';

interface RecurringRulesViewProps {
  workspace: Workspace;
  cycle: Cycle | undefined;
  rules: RecurringRule[];
  members: WorkspaceMember[];
  funds: Fund[];
  accounts: PaymentAccount[];
  actorMember: WorkspaceMember | undefined;
  lang: Lang;
  onToast: (msg: string) => void;
}

export const RecurringRulesView: React.FC<RecurringRulesViewProps> = ({
  workspace,
  cycle,
  rules,
  members,
  funds,
  accounts,
  actorMember,
  lang,
  onToast,
}) => {
  const t = useDict(lang);
  const isPersonal = workspace.mode === 'PERSONAL';
  const isOrg = workspace.mode === 'ORGANIZATION';
  const isGroup = workspace.mode === 'GROUP';
  const effectiveRole = getEffectiveWorkspaceRole(workspace, actorMember);
  const canManageRules = effectiveRole === 'OWNER' || effectiveRole === 'ADMIN';

  const [showCreate, setShowCreate] = useState(false);
  const [ruleKind, setRuleKind] = useState<RecurringRuleKind>(isGroup ? 'CONTRIBUTION_CALL' : 'FIXED_EXPENSE');
  const [title, setTitle] = useState('');
  const [amount, setAmount] = useState<number>(500000);
  const [fundId, setFundId] = useState(funds[0]?.id || '');
  const [accountId, setAccountId] = useState(accounts[0]?.id || '');
  const [splitMode, setSplitMode] = useState<'EQUAL' | 'WEIGHTED' | 'NONE'>(isGroup ? 'WEIGHTED' : 'NONE');
  const [cadence, setCadence] = useState<RecurringCadence>('MONTHLY');
  const [dayOfPeriod, setDayOfPeriod] = useState<number>(5);
  const [nextRunAt, setNextRunAt] = useState(() => getLocalTodayIso());
  const [busyId, setBusyId] = useState<string>('');

  // Inline Edit state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editAmount, setEditAmount] = useState<number>(0);
  const [editCadence, setEditCadence] = useState<RecurringCadence>('MONTHLY');
  const [editNextRunAt, setEditNextRunAt] = useState('');

  const today = getLocalTodayIso();
  const dueRules = rules.filter((r) => r.is_active && r.next_run_at <= today);
  const hasMultipleDestinations = funds.length > 1 || accounts.length > 1;

  const applyPreset = (preset: {
    kind: RecurringRuleKind;
    title: string;
    amount: number;
    cadence: RecurringCadence;
    splitMode: 'EQUAL' | 'WEIGHTED' | 'NONE';
  }) => {
    setRuleKind(preset.kind);
    setTitle(preset.title);
    setAmount(preset.amount);
    setCadence(preset.cadence);
    setSplitMode(preset.splitMode);
    setShowCreate(true);
  };

  const startEdit = (r: RecurringRule) => {
    setEditingId(r.id);
    setEditTitle(r.title);
    setEditAmount(r.amount);
    setEditCadence(r.cadence);
    setEditNextRunAt(r.next_run_at);
  };

  const handleSaveEdit = async (r: RecurringRule) => {
    if (busyId || !canManageRules || !actorMember || !editTitle.trim() || editAmount <= 0) return;
    setBusyId(r.id);
    try {
      await updateRecurringRule({
        workspaceId: workspace.id,
        rule: r,
        title: editTitle,
        amount: editAmount,
        cadence: editCadence,
        dayOfPeriod: Number(editNextRunAt.slice(8, 10)) || r.day_of_period,
        nextRunAt: editNextRunAt || r.next_run_at,
        actor: actorMember,
      });
      setEditingId(null);
      onToast(lang === 'vi' ? 'Đã cập nhật lịch định kỳ.' : 'Recurring rule updated.');
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setBusyId('');
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busyId || !canManageRules || !actorMember || !title.trim() || amount <= 0) return;
    setBusyId('create');
    try {
      await createRecurringRule({
        workspaceId: workspace.id,
        ruleKind,
        title,
        amount,
        currency: workspace.base_currency,
        fundId: fundId || funds[0]?.id || '',
        paymentAccountId: accountId || accounts[0]?.id || '',
        payerMemberId:
          isPersonal && ruleKind === 'CONTRIBUTION_CALL'
            ? actorMember.id
            : ruleKind === 'FIXED_EXPENSE'
              ? getRecurringExpensePayerId(getEffectiveSettlementMode(workspace, cycle), actorMember.id)
              : SYSTEM_POOL_ID,
        splitMode: isGroup ? splitMode : 'NONE',
        cadence,
        dayOfPeriod,
        nextRunAt,
        actor: actorMember,
      });
      setTitle('');
      setShowCreate(false);
      onToast(lang === 'vi' ? 'Đã lưu quy tắc Thu / Chi định kỳ.' : 'Recurring rule created.');
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setBusyId('');
    }
  };

  const handleRunRule = async (rule: RecurringRule) => {
    if (busyId || !canManageRules) return;
    if (!actorMember || !cycle) {
      onToast(lang === 'vi' ? 'Vui lòng chọn kỳ quỹ đang mở.' : 'Select an open cycle first.');
      return;
    }
    setBusyId(rule.id);
    try {
      const res = await executeRecurringRule({
        workspace,
        cycle,
        rule,
        members,
        actor: actorMember,
      });
      onToast(res.summary);
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setBusyId('');
    }
  };

  const handleRunAllDue = async () => {
    if (busyId || !canManageRules || !actorMember || !cycle || dueRules.length === 0) return;
    setBusyId('batch');
    try {
      let totalCreated = 0;
      for (const r of dueRules) {
        const res = await executeRecurringRule({ workspace, cycle, rule: r, members, actor: actorMember });
        totalCreated += res.createdCount;
      }
      onToast(
        lang === 'vi'
          ? `Đã kích hoạt ${dueRules.length} lịch đến hạn (${totalCreated} bản ghi).`
          : `Executed ${dueRules.length} due rule(s) (${totalCreated} records).`,
      );
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setBusyId('');
    }
  };

  return (
    <div className="space-y-4">
      <section className="bg-white border border-slate-200/95 rounded-2xl overflow-hidden shadow-xs">
        {/* Compact Header */}
        <div className="px-4 py-3 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2.5">
          <div className="min-w-0">
            <h3 className="text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2">
              <CalendarClock className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>{lang === 'vi' ? 'Thu chi định kỳ' : 'Recurring Rules'}</span>
              <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[11px] font-mono">
                {rules.length}
              </span>
            </h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              {isPersonal
                ? lang === 'vi'
                  ? 'Tạo mẫu thu nhập hoặc chi tiêu cố định lặp lại theo tuần, tháng.'
                  : 'Reusable templates for repeating personal income or fixed expenses.'
                : isOrg
                  ? lang === 'vi'
                    ? 'Tạo mẫu chi vận hành cố định hoặc nạp ngân sách định kỳ từ quỹ chung.'
                    : 'Reusable templates for repeating operating expenses or budget inflows.'
                  : lang === 'vi'
                    ? 'Tạo mẫu thu quỹ hoặc chi cố định lặp lại theo tuần, tháng hoặc chu kỳ.'
                    : 'Reusable templates for repeating contributions or fixed expenses.'}
            </p>
          </div>

          {canManageRules && (
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {dueRules.length > 0 && (
                <button
                  type="button"
                  onClick={handleRunAllDue}
                  disabled={busyId === 'batch' || cycle?.status !== 'OPEN'}
                  className="h-9 px-3 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 disabled:opacity-40 inline-flex items-center gap-1.5"
                >
                  <Zap className="w-3.5 h-3.5" />
                  <span>
                    {lang === 'vi' ? `Chạy đến hạn (${dueRules.length})` : `Run Due (${dueRules.length})`}
                  </span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowCreate((v) => !v)}
                className={`h-9 px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                  showCreate
                    ? 'bg-slate-200 text-slate-800'
                    : 'bg-brand text-white hover:bg-brand-hover'
                }`}
              >
                {showCreate ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                <span>{showCreate ? (lang === 'vi' ? 'Đóng' : 'Close') : lang === 'vi' ? 'Tạo lịch' : 'New Rule'}</span>
              </button>
            </div>
          )}
        </div>

        {/* Collapsible Compact Creation Form */}
        {canManageRules && showCreate && (
          <form onSubmit={handleCreate} className="p-4 bg-slate-50/80 border-b border-slate-200/80 space-y-2.5">
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
              <div className="sm:col-span-3">
                <AppSelect
                  value={ruleKind}
                  onChange={(val) => setRuleKind(val as RecurringRuleKind)}
                  className="w-full h-9 text-xs"
                  options={
                    isPersonal
                      ? [
                          { value: 'FIXED_EXPENSE', label: lang === 'vi' ? 'Chi tiêu định kỳ' : 'Recurring Expense' },
                          { value: 'CONTRIBUTION_CALL', label: lang === 'vi' ? 'Thu nhập định kỳ' : 'Recurring Income' },
                        ]
                      : isOrg
                        ? [
                            { value: 'FIXED_EXPENSE', label: lang === 'vi' ? 'Chi vận hành cố định' : 'Operating Expense' },
                            { value: 'CONTRIBUTION_CALL', label: lang === 'vi' ? 'Thu ngân sách định kỳ' : 'Budget Inflow' },
                          ]
                        : [
                            { value: 'CONTRIBUTION_CALL', label: lang === 'vi' ? 'Thu quỹ định kỳ' : 'Contribution Call' },
                            { value: 'FIXED_EXPENSE', label: lang === 'vi' ? 'Chi cố định' : 'Fixed Expense' },
                          ]
                  }
                />
              </div>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={
                  isPersonal
                    ? lang === 'vi'
                      ? 'VD: Lương tháng, Tiền nhà, Internet...'
                      : 'e.g. Monthly salary, Rent, Internet...'
                    : isOrg
                      ? lang === 'vi'
                        ? 'VD: Thuê văn phòng, Điện nước, Nạp ngân sách...'
                        : 'e.g. Office rent, Utilities, Budget top-up...'
                      : lang === 'vi'
                        ? 'VD: Thu quỹ tháng, Tiền sân...'
                        : 'e.g. Monthly dues, Court rent...'
                }
                className="sm:col-span-6 h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs"
              />
              <input
                type="number"
                required
                min={1}
                value={amount || ''}
                onChange={(e) => setAmount(Math.max(0, Math.round(Number(e.target.value) || 0)))}
                placeholder={workspace.base_currency}
                className="sm:col-span-3 h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-mono tabular-nums text-right"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
              <div className={isGroup ? 'sm:col-span-3' : 'sm:col-span-4'}>
                <AppSelect
                  value={cadence}
                  onChange={(val) => setCadence(val as RecurringCadence)}
                  className="w-full h-9 text-xs"
                  options={[
                    { value: 'WEEKLY', label: t.cadences.WEEKLY },
                    { value: 'MONTHLY', label: t.cadences.MONTHLY },
                    { value: 'QUARTERLY', label: t.cadences.QUARTERLY },
                    { value: 'PER_CYCLE', label: t.cadences.PER_CYCLE },
                  ]}
                />
              </div>
              {isGroup && (
                <div className="sm:col-span-3">
                  <AppSelect
                    value={splitMode}
                    onChange={(val) => setSplitMode(val as 'EQUAL' | 'WEIGHTED' | 'NONE')}
                    className="w-full h-9 text-xs"
                    options={[
                      { value: 'WEIGHTED', label: lang === 'vi' ? 'Theo số suất' : 'By shares' },
                      { value: 'EQUAL', label: lang === 'vi' ? 'Chia đều' : 'Equal' },
                    ]}
                  />
                </div>
              )}
              <input
                type="date"
                value={nextRunAt}
                onChange={(e) => {
                  setNextRunAt(e.target.value);
                  setDayOfPeriod(Number(e.target.value.slice(8, 10)) || 5);
                }}
                title={lang === 'vi' ? 'Ngày chạy tiếp theo' : 'Next run date'}
                className={`${isGroup ? 'sm:col-span-3' : 'sm:col-span-4'} h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-mono`}
              />
              <button
                type="submit"
                disabled={busyId === 'create'}
                className={`${isGroup ? 'sm:col-span-3' : 'sm:col-span-4'} h-9 px-3 rounded-lg bg-brand text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 hover:bg-brand-hover disabled:opacity-50`}
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{lang === 'vi' ? 'Lưu lịch' : 'Save Rule'}</span>
              </button>
            </div>

            {hasMultipleDestinations && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-0.5">
                {funds.length > 1 && (
                  <AppSelect
                    value={fundId}
                    onChange={setFundId}
                    className="w-full h-9 text-xs"
                    options={funds.map((f) => ({ value: f.id, label: `${lang === 'vi' ? 'Quỹ' : 'Fund'}: ${f.name}` }))}
                  />
                )}
                {accounts.length > 1 && (
                  <AppSelect
                    value={accountId}
                    onChange={setAccountId}
                    className="w-full h-9 text-xs"
                    options={accounts.map((a) => ({ value: a.id, label: `${lang === 'vi' ? 'TK' : 'Acc'}: ${a.name}` }))}
                  />
                )}
              </div>
            )}
          </form>
        )}

        {/* Compact Rules Rows */}
        <div className="divide-y divide-slate-100">
          {rules.map((r) => {
            const isDue = r.is_active && r.next_run_at <= today;
            const isEditing = editingId === r.id;
            const dotClass = !r.is_active
              ? 'bg-slate-300'
              : isDue
                ? 'bg-emerald-500'
                : 'bg-brand';

            if (isEditing) {
              return (
                <div key={r.id} className="p-3.5 bg-slate-50/80 space-y-2.5">
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                    <input
                      type="text"
                      value={editTitle}
                      onChange={(e) => setEditTitle(e.target.value)}
                      className="sm:col-span-5 h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs"
                    />
                    <input
                      type="number"
                      min={1}
                      value={editAmount}
                      onChange={(e) => setEditAmount(Math.max(0, Math.round(Number(e.target.value) || 0)))}
                      className="sm:col-span-3 h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-mono tabular-nums text-right"
                    />
                    <AppSelect
                      value={editCadence}
                      onChange={(val) => setEditCadence(val as RecurringCadence)}
                      className="sm:col-span-2 h-9 rounded-lg text-xs"
                      options={[
                        { value: 'WEEKLY', label: t.cadences.WEEKLY },
                        { value: 'MONTHLY', label: t.cadences.MONTHLY },
                        { value: 'QUARTERLY', label: t.cadences.QUARTERLY },
                        { value: 'PER_CYCLE', label: t.cadences.PER_CYCLE },
                      ]}
                    />
                    <input
                      type="date"
                      value={editNextRunAt}
                      onChange={(e) => setEditNextRunAt(e.target.value)}
                      className="sm:col-span-2 h-9 rounded-lg border border-slate-200 bg-white px-2 text-xs font-mono"
                    />
                  </div>
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setEditingId(null)}
                      className="h-8 px-3 rounded-lg border border-slate-200 bg-white text-xs text-slate-600 inline-flex items-center gap-1"
                    >
                      <X className="w-3.5 h-3.5" />
                      <span>{t.common.cancel}</span>
                    </button>
                    <button
                      type="button"
                      disabled={busyId === r.id}
                      onClick={() => handleSaveEdit(r)}
                      className="h-8 px-3 rounded-lg bg-brand text-white hover:bg-brand-hover text-xs font-semibold inline-flex items-center gap-1"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>{lang === 'vi' ? 'Lưu' : 'Save'}</span>
                    </button>
                  </div>
                </div>
              );
            }

            return (
              <div
                key={r.id}
                className="px-4 py-2.5 flex flex-wrap sm:flex-nowrap items-center justify-between gap-2.5 hover:bg-slate-50/70 transition-colors"
              >
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  <span className={`w-2 h-2 rounded-full shrink-0 ${dotClass}`} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-semibold text-slate-900 truncate">{r.title}</span>
                      <span
                        className={`text-[11px] font-semibold px-1.5 py-0.5 rounded ${
                          r.rule_kind === 'CONTRIBUTION_CALL'
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {r.rule_kind === 'CONTRIBUTION_CALL'
                          ? isPersonal
                            ? lang === 'vi'
                              ? 'Thu nhập'
                              : 'Income'
                            : isOrg
                              ? lang === 'vi'
                                ? 'Ngân sách'
                                : 'Budget'
                              : lang === 'vi'
                                ? 'Thu'
                                : 'Call'
                          : lang === 'vi'
                            ? 'Chi'
                            : 'Expense'}
                      </span>
                      {!r.is_active && (
                        <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded bg-amber-50 text-amber-700">
                          {lang === 'vi' ? 'Tạm dừng' : 'Paused'}
                        </span>
                      )}
                      {isDue && (
                        <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800">
                          {lang === 'vi' ? 'Đến hạn' : 'Due'}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-500 font-mono truncate mt-0.5">
                      {t.cadences[r.cadence]}
                      {isGroup && r.split_mode === 'WEIGHTED'
                        ? lang === 'vi'
                          ? ' · Theo suất'
                          : ' · Shares'
                        : isGroup && r.split_mode === 'EQUAL'
                          ? lang === 'vi'
                            ? ' · Chia đều'
                            : ' · Equal'
                          : ''}
                      {' · '}
                      {lang === 'vi' ? 'Kế tiếp' : 'Next'}: {formatDate(r.next_run_at)}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0 ml-auto">
                  <span className="text-xs font-bold font-mono tabular-nums text-slate-900 mr-1">
                    {formatCurrency(r.amount, r.currency)}
                  </span>
                  {canManageRules && (
                    <>
                      <button
                        type="button"
                        onClick={() => handleRunRule(r)}
                        disabled={busyId === r.id || cycle?.status !== 'OPEN'}
                        title={lang === 'vi' ? 'Chạy ngay vào kỳ đang mở' : 'Run into open cycle'}
                        className="h-8 px-2.5 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-40 text-[11px] font-semibold inline-flex items-center gap-1"
                      >
                        <Play className="w-3 h-3" />
                        <span>{busyId === r.id ? '...' : lang === 'vi' ? 'Chạy' : 'Run'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => startEdit(r)}
                        className="w-8 h-8 rounded-lg border border-slate-200 flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-50"
                        title={lang === 'vi' ? 'Sửa lịch' : 'Edit rule'}
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          if (busyId || !actorMember) return;
                          setBusyId(r.id);
                          try {
                            await toggleRecurringRule(workspace.id, r, actorMember);
                            onToast(lang === 'vi' ? 'Đã cập nhật trạng thái.' : 'Rule status updated.');
                          } catch (err) {
                            onToast((err as Error).message);
                          } finally {
                            setBusyId('');
                          }
                        }}
                        className="w-8 h-8 rounded-lg border border-slate-200 flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-50"
                        title={r.is_active ? (lang === 'vi' ? 'Tạm dừng' : 'Pause') : lang === 'vi' ? 'Kích hoạt' : 'Resume'}
                      >
                        {r.is_active ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          if (busyId || !actorMember) return;
                          setBusyId(r.id);
                          try {
                            await deleteRecurringRule(workspace.id, r, actorMember);
                            onToast(lang === 'vi' ? 'Đã xóa lịch định kỳ.' : 'Rule deleted.');
                          } catch (err) {
                            onToast((err as Error).message);
                          } finally {
                            setBusyId('');
                          }
                        }}
                        className="w-8 h-8 rounded-lg border border-slate-200 flex items-center justify-center text-slate-400 hover:text-red-600 hover:border-red-200"
                        title={lang === 'vi' ? 'Xóa' : 'Delete'}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}

          {rules.length === 0 && (
            <div className="p-6 text-center space-y-3">
              <p className="text-xs text-slate-500">
                {canManageRules
                  ? lang === 'vi'
                    ? 'Chưa có lịch thu / chi định kỳ nào. Chọn nhanh mẫu bên dưới để tạo:'
                    : 'No recurring rules yet. Start from a quick preset:'
                  : lang === 'vi'
                    ? 'Chưa có lịch thu / chi định kỳ nào.'
                    : 'No recurring rules yet.'}
              </p>
              {canManageRules && (
              <div className="flex flex-wrap items-center justify-center gap-2">
                {isPersonal ? (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        applyPreset({
                          kind: 'CONTRIBUTION_CALL',
                          title: lang === 'vi' ? 'Lương hàng tháng' : 'Monthly Salary',
                          amount: 15000000,
                          cadence: 'MONTHLY',
                          splitMode: 'NONE',
                        })
                      }
                      className="h-8 px-3 rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-800 text-xs font-semibold hover:bg-emerald-100"
                    >
                      + {lang === 'vi' ? 'Thu nhập tháng' : 'Monthly Income'}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        applyPreset({
                          kind: 'FIXED_EXPENSE',
                          title: lang === 'vi' ? 'Tiền nhà / Chi cố định tháng' : 'Monthly Rent / Bills',
                          amount: 3000000,
                          cadence: 'MONTHLY',
                          splitMode: 'NONE',
                        })
                      }
                      className="h-8 px-3 rounded-lg border border-slate-200 bg-slate-50 text-slate-700 text-xs font-semibold hover:bg-slate-100"
                    >
                      + {lang === 'vi' ? 'Chi cố định tháng' : 'Monthly Expense'}
                    </button>
                  </>
                ) : isOrg ? (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        applyPreset({
                          kind: 'FIXED_EXPENSE',
                          title: lang === 'vi' ? 'Chi phí vận hành cố định' : 'Monthly Operating Expense',
                          amount: 5000000,
                          cadence: 'MONTHLY',
                          splitMode: 'NONE',
                        })
                      }
                      className="h-8 px-3 rounded-lg border border-slate-200 bg-slate-50 text-slate-700 text-xs font-semibold hover:bg-slate-100"
                    >
                      + {lang === 'vi' ? 'Chi vận hành cố định' : 'Fixed Operating Expense'}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        applyPreset({
                          kind: 'CONTRIBUTION_CALL',
                          title: lang === 'vi' ? 'Nạp ngân sách định kỳ' : 'Recurring Budget Inflow',
                          amount: 20000000,
                          cadence: 'MONTHLY',
                          splitMode: 'NONE',
                        })
                      }
                      className="h-8 px-3 rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-800 text-xs font-semibold hover:bg-emerald-100"
                    >
                      + {lang === 'vi' ? 'Nạp ngân sách tháng' : 'Monthly Budget Inflow'}
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        applyPreset({
                          kind: 'CONTRIBUTION_CALL',
                          title: lang === 'vi' ? 'Đóng quỹ hàng tháng' : 'Monthly Contribution',
                          amount: 500000,
                          cadence: 'MONTHLY',
                          splitMode: 'WEIGHTED',
                        })
                      }
                      className="h-8 px-3 rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-800 text-xs font-semibold hover:bg-emerald-100"
                    >
                      + {lang === 'vi' ? 'Đóng quỹ tháng (500k)' : 'Monthly Call (500k)'}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        applyPreset({
                          kind: 'FIXED_EXPENSE',
                          title: lang === 'vi' ? 'Chi phí cố định hàng tháng' : 'Monthly Fixed Expense',
                          amount: 200000,
                          cadence: 'MONTHLY',
                          splitMode: 'EQUAL',
                        })
                      }
                      className="h-8 px-3 rounded-lg border border-slate-200 bg-slate-50 text-slate-700 text-xs font-semibold hover:bg-slate-100"
                    >
                      + {lang === 'vi' ? 'Chi cố định tháng (200k)' : 'Monthly Expense (200k)'}
                    </button>
                  </>
                )}
              </div>
              )}
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
