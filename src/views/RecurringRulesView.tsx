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
import { formatCurrency } from '../core/ledgerMath.ts';
import {
  createRecurringRule,
  deleteRecurringRule,
  executeRecurringRule,
  toggleRecurringRule,
  updateRecurringRule,
} from '../services/ledgerService.ts';
import { useDict } from '../i18n/translations.ts';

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
  const [ruleKind, setRuleKind] = useState<RecurringRuleKind>('CONTRIBUTION_CALL');
  const [title, setTitle] = useState('');
  const [amount, setAmount] = useState<number>(500000);
  const [fundId, setFundId] = useState(funds[0]?.id || '');
  const [accountId, setAccountId] = useState(accounts[0]?.id || '');
  const [splitMode, setSplitMode] = useState<'EQUAL' | 'WEIGHTED' | 'NONE'>('WEIGHTED');
  const [cadence, setCadence] = useState<RecurringCadence>('MONTHLY');
  const [dayOfPeriod, setDayOfPeriod] = useState<number>(5);
  const [nextRunAt, setNextRunAt] = useState(new Date().toISOString().slice(0, 10));
  const [busyId, setBusyId] = useState<string>('');

  // Inline Edit state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editAmount, setEditAmount] = useState<number>(0);
  const [editCadence, setEditCadence] = useState<RecurringCadence>('MONTHLY');
  const [editNextRunAt, setEditNextRunAt] = useState('');

  const today = new Date().toISOString().slice(0, 10);
  const dueRules = rules.filter((r) => r.is_active && r.next_run_at <= today);

  const startEdit = (r: RecurringRule) => {
    setEditingId(r.id);
    setEditTitle(r.title);
    setEditAmount(r.amount);
    setEditCadence(r.cadence);
    setEditNextRunAt(r.next_run_at);
  };

  const handleSaveEdit = async (r: RecurringRule) => {
    if (!actorMember || !editTitle.trim() || editAmount <= 0) return;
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
    if (!actorMember || !title.trim() || amount <= 0) return;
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
        payerMemberId: SYSTEM_POOL_ID,
        splitMode,
        cadence,
        dayOfPeriod,
        nextRunAt,
        actor: actorMember,
      });
      setTitle('');
      onToast(lang === 'vi' ? 'Đã lưu quy tắc Thu / Chi định kỳ.' : 'Recurring rule created.');
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setBusyId('');
    }
  };

  const handleRunRule = async (rule: RecurringRule) => {
    if (!actorMember || !cycle) {
      onToast(lang === 'vi' ? 'Vui lòng chọn kỳ quỹ đang OPEN.' : 'Select an OPEN cycle first.');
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
    if (!actorMember || !cycle || dueRules.length === 0) return;
    setBusyId('batch');
    try {
      let totalCreated = 0;
      for (const r of dueRules) {
        const res = await executeRecurringRule({ workspace, cycle, rule: r, members, actor: actorMember });
        totalCreated += res.createdCount;
      }
      onToast(
        lang === 'vi'
          ? `Đã kích hoạt ${dueRules.length} lịch đến hạn (tạo ${totalCreated} bản ghi).`
          : `Executed ${dueRules.length} due rule(s) (${totalCreated} records).`,
      );
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setBusyId('');
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Run All Due */}
      <section className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <CalendarClock className="w-4 h-4 text-emerald-600" />
            <span>{lang === 'vi' ? 'Lịch Thu Quỹ & Chi Cố Định Định Kỳ' : 'Recurring Contributions & Fixed Expenses'}</span>
          </h3>
          <p className="text-xs text-slate-500">
            {lang === 'vi'
              ? 'Tự động phát hành yêu cầu đóng quỹ (nhân trọng số thành viên) hoặc ghi nhận chi phí định kỳ vào kỳ OPEN.'
              : 'Schedule automated contribution calls (weight-aware) or recurring fixed expense entries.'}
          </p>
        </div>

        <button
          type="button"
          onClick={handleRunAllDue}
          disabled={dueRules.length === 0 || busyId === 'batch' || cycle?.status !== 'OPEN'}
          className="min-h-[44px] px-4 rounded-xl bg-brand text-white text-xs font-semibold hover:bg-brand-hover disabled:opacity-40 inline-flex items-center gap-1.5 shrink-0"
        >
          <Zap className="w-4 h-4 text-emerald-400" />
          <span>
            {lang === 'vi'
              ? `Kích hoạt lịch đến hạn (${dueRules.length})`
              : `Run All Due (${dueRules.length})`}
          </span>
        </button>
      </section>

      {/* Active Rules List */}
      <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="divide-y divide-slate-100">
          {rules.map((r) => {
            const isDue = r.is_active && r.next_run_at <= today;
            const isEditing = editingId === r.id;

            if (isEditing) {
              return (
                <div key={r.id} className="p-4 sm:p-5 bg-slate-50/70 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                    <input
                      type="text"
                      value={editTitle}
                      onChange={(e) => setEditTitle(e.target.value)}
                      className="sm:col-span-5 h-10 rounded-lg border border-slate-200 bg-white px-3 text-xs"
                    />
                    <input
                      type="number"
                      min={1}
                      value={editAmount}
                      onChange={(e) => setEditAmount(Math.max(0, Math.round(Number(e.target.value) || 0)))}
                      className="sm:col-span-3 h-10 rounded-lg border border-slate-200 bg-white px-3 text-xs font-mono tabular-nums"
                    />
                    <select
                      value={editCadence}
                      onChange={(e) => setEditCadence(e.target.value as RecurringCadence)}
                      className="sm:col-span-2 h-10 rounded-lg border border-slate-200 bg-white px-2 text-xs"
                    >
                      <option value="WEEKLY">{t.cadences.WEEKLY}</option>
                      <option value="MONTHLY">{t.cadences.MONTHLY}</option>
                      <option value="QUARTERLY">{t.cadences.QUARTERLY}</option>
                      <option value="PER_CYCLE">{t.cadences.PER_CYCLE}</option>
                    </select>
                    <input
                      type="date"
                      value={editNextRunAt}
                      onChange={(e) => setEditNextRunAt(e.target.value)}
                      className="sm:col-span-2 h-10 rounded-lg border border-slate-200 bg-white px-2 text-xs font-mono"
                    />
                  </div>
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setEditingId(null)}
                      className="min-h-[36px] px-3 rounded-lg border border-slate-200 bg-white text-xs text-slate-600 inline-flex items-center gap-1"
                    >
                      <X className="w-3.5 h-3.5" />
                      <span>{t.common.cancel}</span>
                    </button>
                    <button
                      type="button"
                      disabled={busyId === r.id}
                      onClick={() => handleSaveEdit(r)}
                      className="min-h-[36px] px-3.5 rounded-lg bg-brand text-white hover:bg-brand-hover text-xs font-semibold inline-flex items-center gap-1"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>{lang === 'vi' ? 'Lưu thay đổi' : 'Save'}</span>
                    </button>
                  </div>
                </div>
              );
            }

            return (
              <div key={r.id} className="p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap text-xs text-slate-500">
                    <span className={r.rule_kind === 'CONTRIBUTION_CALL' ? 'text-emerald-700 font-semibold' : 'text-slate-800 font-semibold'}>
                      {r.rule_kind === 'CONTRIBUTION_CALL'
                        ? lang === 'vi'
                          ? 'Thu quỹ định kỳ'
                          : 'Contribution Call'
                        : lang === 'vi'
                          ? 'Chi cố định định kỳ'
                          : 'Fixed Expense'}
                    </span>
                    <span>·</span>
                    <span>{t.cadences[r.cadence]}</span>
                    <span>·</span>
                    <span>
                      {r.split_mode === 'WEIGHTED'
                        ? lang === 'vi'
                          ? 'Theo trọng số'
                          : 'Weighted'
                        : r.split_mode === 'EQUAL'
                          ? lang === 'vi'
                            ? 'Chia đều'
                            : 'Equal'
                          : '—'}
                    </span>
                    {!r.is_active && (
                      <>
                        <span>·</span>
                        <span className="text-amber-700 font-semibold">{lang === 'vi' ? 'Tạm dừng' : 'Paused'}</span>
                      </>
                    )}
                    {isDue && (
                      <>
                        <span>·</span>
                        <span className="text-emerald-700 font-semibold">{lang === 'vi' ? 'Đến hạn chạy' : 'Due Now'}</span>
                      </>
                    )}
                  </div>
                  <div className="text-sm font-bold text-slate-900">{r.title}</div>
                  <div className="text-xs text-slate-500 font-mono">
                    {formatCurrency(r.amount, r.currency)} · {funds.find((f) => f.id === r.fund_id)?.name || '—'} ·{' '}
                    {lang === 'vi' ? 'Kỳ chạy kế tiếp' : 'Next run'}: {r.next_run_at}
                    {r.last_run_at && ` · ${lang === 'vi' ? 'Lần cuối' : 'Last'}: ${r.last_run_at}`}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleRunRule(r)}
                    disabled={busyId === r.id || cycle?.status !== 'OPEN'}
                    className="min-h-[40px] px-3.5 rounded-xl bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-40 text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>{busyId === r.id ? '...' : lang === 'vi' ? 'Chạy ngay' : 'Run Now'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => startEdit(r)}
                    className="min-h-[40px] min-w-[40px] rounded-xl border border-slate-200 flex items-center justify-center text-slate-600 hover:bg-slate-50"
                    title={lang === 'vi' ? 'Sửa lịch' : 'Edit rule'}
                  >
                    <Pencil className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      if (!actorMember) return;
                      await toggleRecurringRule(workspace.id, r, actorMember);
                      onToast(lang === 'vi' ? 'Đã cập nhật trạng thái lịch.' : 'Rule status updated.');
                    }}
                    className="min-h-[40px] min-w-[40px] rounded-xl border border-slate-200 flex items-center justify-center text-slate-600 hover:bg-slate-50"
                    title={r.is_active ? 'Tạm dừng' : 'Kích hoạt'}
                  >
                    {r.is_active ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      if (!actorMember) return;
                      await deleteRecurringRule(workspace.id, r, actorMember);
                      onToast(lang === 'vi' ? 'Đã xóa lịch định kỳ.' : 'Rule deleted.');
                    }}
                    className="min-h-[40px] min-w-[40px] rounded-xl border border-slate-200 flex items-center justify-center text-slate-500 hover:text-red-600 hover:border-red-200"
                    title="Xóa"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            );
          })}
          {rules.length === 0 && (
            <div className="p-8 text-center text-sm text-slate-500">
              {lang === 'vi' ? 'Chưa có quy tắc Thu / Chi định kỳ nào.' : 'No recurring rules configured.'}
            </div>
          )}
        </div>
      </section>

      {/* Create Recurring Rule Form */}
      <form onSubmit={handleCreate} className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
        <h4 className="text-sm font-bold text-slate-900">
          {lang === 'vi' ? 'Tạo Lịch Thu / Chi Định Kỳ Mới' : 'Create Recurring Rule'}
        </h4>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="space-y-1">
            <label className="text-xs font-medium text-slate-600">{lang === 'vi' ? 'Loại lịch' : 'Rule Kind'}</label>
            <select
              value={ruleKind}
              onChange={(e) => setRuleKind(e.target.value as RecurringRuleKind)}
              className="w-full h-11 rounded-xl border border-slate-200 px-3 text-xs bg-white"
            >
              <option value="CONTRIBUTION_CALL">{lang === 'vi' ? 'Thu quỹ định kỳ (Sinh yêu cầu đóng)' : 'Contribution Call'}</option>
              <option value="FIXED_EXPENSE">{lang === 'vi' ? 'Chi cố định định kỳ (Ghi sổ EXPENSE)' : 'Fixed Expense'}</option>
            </select>
          </div>
          <div className="sm:col-span-2 space-y-1">
            <label className="text-xs font-medium text-slate-600">{lang === 'vi' ? 'Tiêu đề' : 'Title'}</label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={lang === 'vi' ? 'VD: Thu quỹ sinh hoạt tháng, Thuê sân cầu lông...' : 'e.g. Monthly dues, Office internet...'}
              className="w-full h-11 rounded-xl border border-slate-200 px-3 text-sm"
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium text-slate-600">
              {lang === 'vi' ? 'Định mức / Số tiền' : 'Base Amount'} ({workspace.base_currency})
            </label>
            <input
              type="number"
              required
              min={1}
              value={amount || ''}
              onChange={(e) => setAmount(Math.max(0, Math.round(Number(e.target.value) || 0)))}
              className="w-full h-11 rounded-xl border border-slate-200 px-3 text-sm font-mono tabular-nums"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <div className="space-y-1">
            <label className="text-xs font-medium text-slate-600">{lang === 'vi' ? 'Chu kỳ lặp' : 'Cadence'}</label>
            <select
              value={cadence}
              onChange={(e) => setCadence(e.target.value as RecurringCadence)}
              className="w-full h-10 rounded-xl border border-slate-200 px-2.5 text-xs bg-white"
            >
              <option value="WEEKLY">{t.cadences.WEEKLY}</option>
              <option value="MONTHLY">{t.cadences.MONTHLY}</option>
              <option value="QUARTERLY">{t.cadences.QUARTERLY}</option>
              <option value="PER_CYCLE">{t.cadences.PER_CYCLE}</option>
            </select>
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium text-slate-600">{lang === 'vi' ? 'Cách phân bổ' : 'Split Mode'}</label>
            <select
              value={splitMode}
              onChange={(e) => setSplitMode(e.target.value as 'EQUAL' | 'WEIGHTED' | 'NONE')}
              className="w-full h-10 rounded-xl border border-slate-200 px-2.5 text-xs bg-white"
            >
              <option value="WEIGHTED">{lang === 'vi' ? 'Nhân trọng số (WEIGHTED)' : 'Weighted'}</option>
              <option value="EQUAL">{lang === 'vi' ? 'Chia đều (EQUAL)' : 'Equal'}</option>
            </select>
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium text-slate-600">{lang === 'vi' ? 'Quỹ mục đích' : 'Fund'}</label>
            <select
              value={fundId}
              onChange={(e) => setFundId(e.target.value)}
              className="w-full h-10 rounded-xl border border-slate-200 px-2.5 text-xs bg-white"
            >
              {funds.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium text-slate-600">{lang === 'vi' ? 'Tài khoản' : 'Account'}</label>
            <select
              value={accountId}
              onChange={(e) => setAccountId(e.target.value)}
              className="w-full h-10 rounded-xl border border-slate-200 px-2.5 text-xs bg-white"
            >
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium text-slate-600">{lang === 'vi' ? 'Ngày chạy tiếp theo' : 'Next Run'}</label>
            <input
              type="date"
              value={nextRunAt}
              onChange={(e) => {
                setNextRunAt(e.target.value);
                setDayOfPeriod(Number(e.target.value.slice(8, 10)) || 5);
              }}
              className="w-full h-10 rounded-xl border border-slate-200 px-2.5 text-xs font-mono"
            />
          </div>
        </div>

        <button
          type="submit"
          disabled={busyId === 'create'}
          className="min-h-[44px] px-5 rounded-xl bg-brand text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-brand-hover"
        >
          <Plus className="w-4 h-4" />
          <span>{lang === 'vi' ? 'Lưu quy tắc định kỳ' : 'Save Recurring Rule'}</span>
        </button>
      </form>
    </div>
  );
};
