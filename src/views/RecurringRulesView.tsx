import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  CalendarClock,
  Check,
  Pause,
  Pencil,
  Play,
  Plus,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import {
  ActiveNavTab,
  ContributionRequest,
  Cycle,
  Fund,
  Lang,
  LedgerTransaction,
  PaymentAccount,
  RecurringCadence,
  RecurringRule,
  RecurringRuleKind,
  SYSTEM_POOL_ID,
  Workspace,
  WorkspaceMember,
} from '../types/ledger.ts';
import {
  advanceRecurringNextRunDate,
  createMemberIdResolver,
  formatCurrency,
  formatDate,
  getEffectiveWorkspaceRole,
  getLocalTodayIso,
  isRecurringRuleDue,
  isRecurringRuleRunAhead,
} from '../core/ledgerMath.ts';
import {
  createRecurringRule,
  deleteRecurringRule,
  executeRecurringRule,
  toggleRecurringRule,
  updateRecurringRule,
} from '../services/ledger/recurringAndCollectionService.ts';
import { useDict } from '../i18n/translations.ts';
import { AppSelect } from '../components/AppSelect.tsx';
import { askConfirm } from '../components/ConfirmHost.tsx';
import {
  coerceExpensePayer,
  getEffectiveSettlementMode,
  getExpenseSourcePolicy,
  getRecurringExpensePayerId,
} from '../core/expenseSource.ts';
import { confirmPoolOverdraft, poolShortfallAfter } from '../core/poolOverdraft.ts';

interface RecurringRulesViewProps {
  workspace: Workspace;
  cycle: Cycle | undefined;
  rules: RecurringRule[];
  members: WorkspaceMember[];
  funds: Fund[];
  accounts: PaymentAccount[];
  transactions?: LedgerTransaction[];
  contributionRequests?: ContributionRequest[];
  actorMember: WorkspaceMember | undefined;
  lang: Lang;
  onToast: (msg: string) => void;
  onNavigate?: (tab: ActiveNavTab) => void;
  onOpenShareSheet?: (opts?: { scenario?: 'summary' | 'reminder' | 'member'; memberId?: string }) => void;
}

export const RecurringRulesView: React.FC<RecurringRulesViewProps> = ({
  workspace,
  cycle,
  rules,
  members,
  funds,
  accounts,
  transactions = [],
  contributionRequests = [],
  actorMember,
  lang,
  onToast,
  onNavigate,
  onOpenShareSheet,
}) => {
  const t = useDict(lang);
  const isPersonal = workspace.mode === 'PERSONAL';
  const isOrg = workspace.mode === 'ORGANIZATION';
  const isGroup = workspace.mode === 'GROUP';
  const effectiveRole = getEffectiveWorkspaceRole(workspace, actorMember);
  const canManageRules = (effectiveRole === 'OWNER' || effectiveRole === 'ADMIN') && !workspace.archived;
  const isCycleOpen = cycle?.status === 'OPEN';

  const activeFunds = useMemo(() => {
    const active = funds.filter((f) => f.is_active);
    return active.length > 0 ? active : funds;
  }, [funds]);

  const activeMembers = useMemo(() => members.filter((m) => m.status === 'ACTIVE'), [members]);

  const settlementMode = getEffectiveSettlementMode(workspace, cycle);
  const poolBalance = useMemo(
    () =>
      cycle
        ? poolShortfallAfter({
            cycle,
            members,
            transactions,
            txType: 'EXPENSE',
            payerMemberId: SYSTEM_POOL_ID,
            amount: 0,
          }).balance
        : 0,
    [cycle, members, transactions],
  );

  const createExpensePolicy = useMemo(
    () =>
      getExpenseSourcePolicy({
        settlementMode,
        poolBalance,
        recorderId: actorMember?.id || '',
      }),
    [settlementMode, poolBalance, actorMember?.id],
  );

  const [showCreate, setShowCreate] = useState(false);
  const [ruleKind, setRuleKind] = useState<RecurringRuleKind>(isGroup ? 'CONTRIBUTION_CALL' : 'FIXED_EXPENSE');
  const [title, setTitle] = useState('');
  const [amount, setAmount] = useState<number>(500000);
  const [fundId, setFundId] = useState(() => activeFunds[0]?.id || '');
  const [accountId, setAccountId] = useState(() => accounts[0]?.id || '');
  const [splitMode, setSplitMode] = useState<'EQUAL' | 'WEIGHTED' | 'NONE'>(isGroup ? 'WEIGHTED' : 'NONE');
  const [payerMemberId, setPayerMemberId] = useState<string>(() => createExpensePolicy.defaultPayerId);
  const [cadence, setCadence] = useState<RecurringCadence>('MONTHLY');
  const [nextRunAt, setNextRunAt] = useState(() => getLocalTodayIso());
  const [dayOfPeriod, setDayOfPeriod] = useState<number>(() => Number(getLocalTodayIso().slice(8, 10)) || 1);
  const [busyId, setBusyId] = useState<string>('');
  const [lastCallRun, setLastCallRun] = useState<{ title: string; createdCount: number } | null>(null);

  // Inline Edit state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editAmount, setEditAmount] = useState<number>(0);
  const [editCadence, setEditCadence] = useState<RecurringCadence>('MONTHLY');
  const [editNextRunAt, setEditNextRunAt] = useState('');
  const [editFundId, setEditFundId] = useState('');
  const [editAccountId, setEditAccountId] = useState('');
  const [editSplitMode, setEditSplitMode] = useState<'EQUAL' | 'WEIGHTED' | 'NONE'>('WEIGHTED');
  const [editPayerMemberId, setEditPayerMemberId] = useState<string>(SYSTEM_POOL_ID);

  // Reset form state cleanly when switching workspaces
  useEffect(() => {
    const todayIso = getLocalTodayIso();
    setShowCreate(false);
    setEditingId(null);
    setLastCallRun(null);
    setRuleKind(workspace.mode === 'GROUP' ? 'CONTRIBUTION_CALL' : 'FIXED_EXPENSE');
    setTitle('');
    setAmount(500000);
    setFundId(activeFunds[0]?.id || '');
    setAccountId(accounts[0]?.id || '');
    setSplitMode(workspace.mode === 'GROUP' ? 'WEIGHTED' : 'NONE');
    setPayerMemberId(getRecurringExpensePayerId(settlementMode, actorMember?.id || ''));
    setCadence('MONTHLY');
    setNextRunAt(todayIso);
    setDayOfPeriod(Number(todayIso.slice(8, 10)) || 1);
    // Only reset on workspace identity/mode switch
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspace.id, workspace.mode]);

  // Keep selected fund/account valid when workspace catalogs update
  useEffect(() => {
    if (!fundId || !funds.some((f) => f.id === fundId)) {
      setFundId(activeFunds[0]?.id || '');
    }
  }, [activeFunds, funds, fundId]);

  useEffect(() => {
    if (!accountId || !accounts.some((a) => a.id === accountId)) {
      setAccountId(accounts[0]?.id || '');
    }
  }, [accounts, accountId]);

  // Keep payer coerced when settlement mode or pool balance shifts in GROUP FIXED_EXPENSE
  useEffect(() => {
    if (isGroup && ruleKind === 'FIXED_EXPENSE') {
      setPayerMemberId((prev) => coerceExpensePayer(prev || createExpensePolicy.defaultPayerId, createExpensePolicy));
    }
  }, [isGroup, ruleKind, createExpensePolicy]);

  const today = getLocalTodayIso();
  const dueRules = rules.filter((r) => isRecurringRuleDue(r, today, cycle));
  const hasMultipleDestinations = activeFunds.length > 1 || accounts.length > 1;

  const resetCreateForm = () => {
    const todayIso = getLocalTodayIso();
    setRuleKind(isGroup ? 'CONTRIBUTION_CALL' : 'FIXED_EXPENSE');
    setTitle('');
    setAmount(500000);
    setFundId(activeFunds[0]?.id || '');
    setAccountId(accounts[0]?.id || '');
    setSplitMode(isGroup ? 'WEIGHTED' : 'NONE');
    setPayerMemberId(createExpensePolicy.defaultPayerId);
    setCadence('MONTHLY');
    setNextRunAt(todayIso);
    setDayOfPeriod(Number(todayIso.slice(8, 10)) || 1);
  };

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
    if (isGroup && preset.kind === 'FIXED_EXPENSE') {
      setPayerMemberId(createExpensePolicy.defaultPayerId);
    }
    setShowCreate(true);
  };

  const startEdit = (r: RecurringRule) => {
    setEditingId(r.id);
    setEditTitle(r.title);
    setEditAmount(r.amount);
    setEditCadence(r.cadence);
    setEditNextRunAt(r.next_run_at);
    setEditFundId(r.fund_id || activeFunds[0]?.id || '');
    setEditAccountId(r.payment_account_id || accounts[0]?.id || '');
    setEditSplitMode(r.split_mode || (isGroup ? 'WEIGHTED' : 'NONE'));
    setEditPayerMemberId(r.payer_member_id || SYSTEM_POOL_ID);
  };

  const resolveMember = useMemo(() => createMemberIdResolver(members), [members]);

  const resolveEffectiveRulePayer = (r: RecurringRule): string => {
    if (r.rule_kind !== 'FIXED_EXPENSE') return r.payer_member_id;
    if (r.payer_member_id === SYSTEM_POOL_ID) return SYSTEM_POOL_ID;
    const resolvedId = r.payer_member_id ? resolveMember(r.payer_member_id) : '';
    const matched = resolvedId ? members.find((m) => m.id === resolvedId) : undefined;
    if (matched && matched.status === 'ACTIVE') return matched.id;
    return getRecurringExpensePayerId(settlementMode, actorMember?.id || '');
  };

  const buildPayerOptions = (keepPayerId?: string) => {
    const policy = getExpenseSourcePolicy({
      settlementMode,
      poolBalance,
      recorderId: actorMember?.id || '',
      keepPayerId,
    });
    const opts: Array<{ value: string; label: string }> = [];
    if (policy.showPool) {
      opts.push({ value: SYSTEM_POOL_ID, label: lang === 'vi' ? 'Quỹ chung (Pool)' : 'Shared Pool' });
    }
    for (const m of activeMembers) {
      opts.push({ value: m.id, label: m.display_name });
    }
    if (keepPayerId && keepPayerId !== SYSTEM_POOL_ID && !activeMembers.some((m) => m.id === keepPayerId)) {
      const legacy = members.find((m) => m.id === keepPayerId);
      opts.push({
        value: keepPayerId,
        label: legacy
          ? `${legacy.display_name} (${lang === 'vi' ? 'Đã rời nhóm' : 'Exited'})`
          : lang === 'vi'
            ? 'Thành viên cũ (cần đổi)'
            : 'Legacy member',
      });
    }
    return opts;
  };

  const handleSaveEdit = async (r: RecurringRule) => {
    if (busyId || !canManageRules || !actorMember) return;
    const trimmed = editTitle.trim();
    if (!trimmed) {
      onToast(lang === 'vi' ? 'Vui lòng nhập tên lịch định kỳ.' : 'Please enter a rule title.');
      return;
    }
    if (trimmed.length > 160) {
      onToast(lang === 'vi' ? 'Tên lịch không vượt quá 160 ký tự.' : 'Rule title must be 160 characters or fewer.');
      return;
    }
    if (editAmount <= 0) {
      onToast(lang === 'vi' ? 'Số tiền phải lớn hơn 0.' : 'Amount must be greater than 0.');
      return;
    }
    if (editCadence !== 'PER_CYCLE' && !editNextRunAt) {
      onToast(lang === 'vi' ? 'Vui lòng chọn ngày chạy kế tiếp.' : 'Please select next run date.');
      return;
    }

    const nextDate = editNextRunAt || r.next_run_at || today;
    const nextDayOfPeriod =
      editNextRunAt && editNextRunAt !== r.next_run_at
        ? Number(editNextRunAt.slice(8, 10)) || r.day_of_period
        : r.day_of_period;

    setBusyId(r.id);
    try {
      await updateRecurringRule({
        workspace,
        workspaceId: workspace.id,
        rule: r,
        title: trimmed,
        amount: editAmount,
        cadence: editCadence,
        dayOfPeriod: nextDayOfPeriod,
        nextRunAt: nextDate,
        fundId: editFundId || r.fund_id,
        paymentAccountId: editAccountId || r.payment_account_id,
        splitMode: isGroup ? editSplitMode : 'NONE',
        payerMemberId: isGroup && r.rule_kind === 'FIXED_EXPENSE' ? editPayerMemberId : r.payer_member_id,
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
    if (busyId || !canManageRules || !actorMember) return;
    const trimmed = title.trim();
    if (!trimmed) {
      onToast(lang === 'vi' ? 'Vui lòng nhập tên lịch định kỳ.' : 'Please enter a rule title.');
      return;
    }
    if (trimmed.length > 160) {
      onToast(lang === 'vi' ? 'Tên lịch không vượt quá 160 ký tự.' : 'Rule title must be 160 characters or fewer.');
      return;
    }
    if (amount <= 0) {
      onToast(lang === 'vi' ? 'Số tiền phải lớn hơn 0.' : 'Amount must be greater than 0.');
      return;
    }
    const effectiveNextRun = nextRunAt || today;
    if (cadence !== 'PER_CYCLE' && !nextRunAt) {
      onToast(lang === 'vi' ? 'Vui lòng chọn ngày chạy kế tiếp.' : 'Please select next run date.');
      return;
    }

    const resolvedPayerId =
      isPersonal && ruleKind === 'CONTRIBUTION_CALL'
        ? actorMember.id
        : ruleKind === 'FIXED_EXPENSE'
          ? isGroup
            ? coerceExpensePayer(payerMemberId, createExpensePolicy)
            : SYSTEM_POOL_ID
          : SYSTEM_POOL_ID;

    setBusyId('create');
    try {
      await createRecurringRule({
        workspace,
        workspaceId: workspace.id,
        ruleKind,
        title: trimmed,
        amount,
        currency: workspace.base_currency,
        fundId: fundId || activeFunds[0]?.id || '',
        paymentAccountId: accountId || accounts[0]?.id || '',
        payerMemberId: resolvedPayerId,
        splitMode: isGroup ? (splitMode === 'NONE' ? 'WEIGHTED' : splitMode) : 'NONE',
        cadence,
        dayOfPeriod,
        nextRunAt: effectiveNextRun,
        actor: actorMember,
      });
      resetCreateForm();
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
    if (!actorMember || !cycle || cycle.status !== 'OPEN') {
      onToast(lang === 'vi' ? 'Vui lòng chọn kỳ quỹ đang mở.' : 'Select an open cycle first.');
      return;
    }
    if (!rule.is_active) {
      onToast(lang === 'vi' ? 'Lịch này đang tạm dừng.' : 'This rule is paused.');
      return;
    }

    const isDueNow = isRecurringRuleDue(rule, today, cycle);
    if (isRecurringRuleRunAhead(rule, today, cycle)) {
      onToast(
        rule.cadence === 'PER_CYCLE'
          ? lang === 'vi'
            ? `Lịch "${rule.title}" đã chạy trong kỳ này rồi.`
            : `Rule "${rule.title}" already ran in this cycle.`
          : lang === 'vi'
            ? `Lịch "${rule.title}" đã được chạy trước cho kỳ tới. Hạn kế tiếp: ${formatDate(rule.next_run_at)}.`
            : `Rule "${rule.title}" was already run ahead. Next due: ${formatDate(rule.next_run_at)}.`,
      );
      return;
    }
    if (!isDueNow) {
      const afterEarly = advanceRecurringNextRunDate({
        currentNextRunAt: rule.next_run_at,
        todayIso: today,
        cadence: rule.cadence,
        dayOfPeriod: rule.day_of_period,
      });
      const okEarly = await askConfirm({
        lang,
        message:
          lang === 'vi'
            ? `Lịch "${rule.title}" chưa đến hạn (${formatDate(rule.next_run_at)}). Chạy sớm sẽ ghi trước cho kỳ ${formatDate(rule.next_run_at)} và hạn kế tiếp lùi sang ${formatDate(afterEarly)}. Chỉ được chạy sớm 1 kỳ. Tiếp tục?`
            : `Rule "${rule.title}" is not due until ${formatDate(rule.next_run_at)}. Running early covers that period and moves the next due date to ${formatDate(afterEarly)}. Only one period ahead is allowed. Continue?`,
        confirmLabel: lang === 'vi' ? 'Chạy sớm' : 'Run early',
      });
      if (!okEarly) return;
    }

    if (rule.rule_kind === 'FIXED_EXPENSE') {
      const effectivePayer = resolveEffectiveRulePayer(rule);
      const okOverdraft = await confirmPoolOverdraft({
        cycle,
        members,
        transactions,
        txType: 'EXPENSE',
        payerMemberId: effectivePayer,
        amount: rule.amount,
        currency: rule.currency,
        lang,
      });
      if (!okOverdraft) return;
    }

    setBusyId(rule.id);
    try {
      const res = await executeRecurringRule({
        workspace,
        cycle,
        rule,
        members,
        funds,
        accounts,
        existingContributionRequests: contributionRequests,
        actor: actorMember,
      });
      onToast(res.summary);
      if (isGroup && rule.rule_kind === 'CONTRIBUTION_CALL' && res.createdCount > 0) {
        setLastCallRun({ title: rule.title, createdCount: res.createdCount });
      }
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setBusyId('');
    }
  };

  const handleRunAllDue = async () => {
    if (busyId || !canManageRules || !actorMember || !cycle || cycle.status !== 'OPEN' || dueRules.length === 0) {
      return;
    }

    const okBatch = await askConfirm({
      lang,
      message:
        lang === 'vi'
          ? `Chạy tất cả ${dueRules.length} lịch đến hạn vào kỳ đang mở?`
          : `Run all ${dueRules.length} due rule(s) into the open cycle?`,
      confirmLabel: lang === 'vi' ? 'Chạy tất cả' : 'Run all',
    });
    if (!okBatch) return;

    const totalPoolOutflow = dueRules.reduce((sum, r) => {
      if (r.rule_kind !== 'FIXED_EXPENSE') return sum;
      return resolveEffectiveRulePayer(r) === SYSTEM_POOL_ID ? sum + r.amount : sum;
    }, 0);

    if (totalPoolOutflow > 0) {
      const okOverdraft = await confirmPoolOverdraft({
        cycle,
        members,
        transactions,
        txType: 'EXPENSE',
        payerMemberId: SYSTEM_POOL_ID,
        amount: totalPoolOutflow,
        currency: workspace.base_currency,
        lang,
      });
      if (!okOverdraft) return;
    }

    const multipleCalls = dueRules.filter((r) => r.rule_kind === 'CONTRIBUTION_CALL').length > 1;
    setBusyId('batch');
    let executedCount = 0;
    let totalCreated = 0;
    let callCreatedCount = 0;
    let lastCallTitle = '';

    try {
      for (const r of dueRules) {
        const res = await executeRecurringRule({
          workspace,
          cycle,
          rule: r,
          members,
          funds,
          accounts,
          existingContributionRequests: multipleCalls ? undefined : contributionRequests,
          actor: actorMember,
        });
        executedCount += 1;
        totalCreated += res.createdCount;
        if (isGroup && r.rule_kind === 'CONTRIBUTION_CALL' && res.createdCount > 0) {
          callCreatedCount += res.createdCount;
          lastCallTitle = r.title;
        }
      }
      if (callCreatedCount > 0) {
        setLastCallRun({ title: lastCallTitle, createdCount: callCreatedCount });
      }
      onToast(
        lang === 'vi'
          ? `Đã kích hoạt ${dueRules.length} lịch đến hạn (${totalCreated} bản ghi).`
          : `Executed ${dueRules.length} due rule(s) (${totalCreated} records).`,
      );
    } catch (err) {
      if (callCreatedCount > 0) {
        setLastCallRun({ title: lastCallTitle, createdCount: callCreatedCount });
      }
      if (executedCount > 0) {
        onToast(
          lang === 'vi'
            ? `Đã chạy ${executedCount}/${dueRules.length} lịch trước khi gặp lỗi: ${(err as Error).message}`
            : `Executed ${executedCount}/${dueRules.length} rule(s) before error: ${(err as Error).message}`,
        );
      } else {
        onToast((err as Error).message);
      }
    } finally {
      setBusyId('');
    }
  };

  const handleToggleRule = async (r: RecurringRule) => {
    if (busyId || !canManageRules || !actorMember) return;
    setBusyId(r.id);
    try {
      await toggleRecurringRule(workspace.id, r, actorMember, workspace);
      onToast(
        r.is_active
          ? lang === 'vi'
            ? 'Đã tạm dừng lịch định kỳ.'
            : 'Recurring rule paused.'
          : lang === 'vi'
            ? 'Đã kích hoạt lại lịch định kỳ.'
            : 'Recurring rule resumed.',
      );
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setBusyId('');
    }
  };

  const handleDeleteRule = async (r: RecurringRule) => {
    if (busyId || !canManageRules || !actorMember) return;
    const ok = await askConfirm({
      lang,
      message:
        lang === 'vi'
          ? `Xóa lịch định kỳ "${r.title}"? Các giao dịch hoặc phiếu thu đã tạo trước đó vẫn được giữ nguyên.`
          : `Delete recurring rule "${r.title}"? Previously created transactions or requests will stay intact.`,
      confirmLabel: lang === 'vi' ? 'Xóa' : 'Delete',
    });
    if (!ok) return;

    setBusyId(r.id);
    try {
      await deleteRecurringRule(workspace.id, r, actorMember, workspace);
      onToast(lang === 'vi' ? 'Đã xóa lịch định kỳ.' : 'Rule deleted.');
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setBusyId('');
    }
  };

  const isAnyBusy = Boolean(busyId);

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
                  disabled={isAnyBusy || !isCycleOpen}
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
                disabled={isAnyBusy}
                onClick={() => setShowCreate((v) => !v)}
                className={`h-9 px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors disabled:opacity-50 ${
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

        {/* Status Banners */}
        {workspace.archived && (
          <div className="px-4 py-2.5 bg-slate-100 border-b border-slate-200 text-xs text-slate-700 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-slate-500 shrink-0" />
            <span>
              {lang === 'vi'
                ? 'Không gian quỹ đã lưu trữ — chỉ xem, không thể chỉnh sửa hoặc chạy lịch định kỳ.'
                : 'Workspace is archived — read-only mode.'}
            </span>
          </div>
        )}

        {!workspace.archived && !isCycleOpen && (
          <div className="px-4 py-2.5 bg-amber-50 border-b border-amber-200 text-xs text-amber-900 flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              <span>
                {lang === 'vi'
                  ? 'Chưa có kỳ quỹ đang mở (OPEN) — cần mở kỳ quỹ để kích hoạt các lịch định kỳ.'
                  : 'No OPEN cycle selected — open a cycle before running recurring rules.'}
              </span>
            </div>
            {onNavigate && (
              <button
                type="button"
                onClick={() => onNavigate('settlement')}
                className="text-xs font-semibold text-amber-900 underline hover:text-amber-700"
              >
                {lang === 'vi' ? 'Mở kỳ quỹ' : 'Manage Cycles'}
              </button>
            )}
          </div>
        )}

        {/* Post-run Group Contribution Call CTA */}
        {lastCallRun && isGroup && (
          <div className="px-4 py-3 bg-emerald-50 border-b border-emerald-200 flex flex-wrap items-center justify-between gap-2.5">
            <div className="text-xs text-emerald-950 min-w-0 flex-1">
              <span className="font-semibold">
                {lang === 'vi'
                  ? `Đã phát hành ${lastCallRun.createdCount} phiếu thu cho "${lastCallRun.title}".`
                  : `Issued ${lastCallRun.createdCount} contribution request(s) for "${lastCallRun.title}".`}
              </span>{' '}
              <span className="text-emerald-800">
                {lang === 'vi'
                  ? 'Thành viên chưa đóng đã sẵn sàng trong Thu quỹ & Nhắc đóng.'
                  : 'Unpaid members are now queued in Collections & Reminders.'}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {onNavigate && (
                <button
                  type="button"
                  onClick={() => onNavigate('collections')}
                  className="h-8 px-3 rounded-lg bg-white border border-emerald-300 text-emerald-900 text-xs font-semibold hover:bg-emerald-100 inline-flex items-center gap-1.5"
                >
                  <span>{lang === 'vi' ? 'Mở Thu quỹ & Sao kê' : 'Open Collections'}</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}
              {onOpenShareSheet && (
                <button
                  type="button"
                  onClick={() => onOpenShareSheet({ scenario: 'reminder' })}
                  className="h-8 px-3 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 inline-flex items-center gap-1.5"
                >
                  <Bell className="w-3.5 h-3.5" />
                  <span>{lang === 'vi' ? 'Nhắc đóng quỹ' : 'Remind Members'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setLastCallRun(null)}
                aria-label={lang === 'vi' ? 'Đóng thông báo' : 'Dismiss'}
                className="w-7 h-7 rounded-lg text-emerald-700 hover:bg-emerald-100 inline-flex items-center justify-center"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Collapsible Compact Creation Form */}
        {canManageRules && showCreate && (
          <form onSubmit={handleCreate} noValidate className="p-4 bg-slate-50/80 border-b border-slate-200/80 space-y-2.5">
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
              <div className="sm:col-span-3">
                <AppSelect
                  value={ruleKind}
                  onChange={(val) => {
                    const nextKind = val as RecurringRuleKind;
                    setRuleKind(nextKind);
                    if (isGroup && nextKind === 'FIXED_EXPENSE') {
                      setPayerMemberId(createExpensePolicy.defaultPayerId);
                    }
                    if (isGroup && nextKind === 'CONTRIBUTION_CALL' && splitMode === 'NONE') {
                      setSplitMode('WEIGHTED');
                    }
                  }}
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
                maxLength={160}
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
                min={1}
                value={amount || ''}
                onChange={(e) => setAmount(Math.max(0, Math.round(Number(e.target.value) || 0)))}
                placeholder={workspace.base_currency}
                className="sm:col-span-3 h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-mono tabular-nums text-right"
              />
            </div>

            {isGroup && (
              <p className="text-[11px] text-slate-500 px-0.5">
                {ruleKind === 'CONTRIBUTION_CALL'
                  ? splitMode === 'WEIGHTED'
                    ? lang === 'vi'
                      ? 'Định mức thu mỗi suất (sẽ nhân với số suất của từng thành viên đang tham gia).'
                      : 'Per-share rate (multiplied by each active member weight).'
                    : lang === 'vi'
                      ? 'Số tiền thu mỗi thành viên (mọi thành viên đang tham gia đóng bằng nhau).'
                      : 'Per-member rate (equal amount per active member).'
                  : lang === 'vi'
                    ? 'Tổng chi phí cố định (sẽ ghi nhận một giao dịch chi và chia cho các thành viên).'
                    : 'Total fixed expense (logged as one expense and split across active members).'}
              </p>
            )}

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
                    value={splitMode === 'NONE' ? 'WEIGHTED' : splitMode}
                    onChange={(val) => setSplitMode(val as 'EQUAL' | 'WEIGHTED' | 'NONE')}
                    className="w-full h-9 text-xs"
                    options={[
                      { value: 'WEIGHTED', label: lang === 'vi' ? 'Theo số suất' : 'By shares' },
                      { value: 'EQUAL', label: lang === 'vi' ? 'Chia đều' : 'Equal' },
                    ]}
                  />
                </div>
              )}
              {cadence === 'PER_CYCLE' ? (
                <div
                  className={`${isGroup ? 'sm:col-span-3' : 'sm:col-span-4'} h-9 rounded-lg border border-slate-200 bg-slate-100/80 px-2.5 text-[11px] text-slate-600 flex items-center`}
                >
                  {lang === 'vi' ? 'Chạy 1 lần mỗi kỳ quỹ mở' : 'Once per open cycle'}
                </div>
              ) : (
                <input
                  type="date"
                  value={nextRunAt}
                  onChange={(e) => {
                    setNextRunAt(e.target.value);
                    setDayOfPeriod(Number(e.target.value.slice(8, 10)) || 1);
                  }}
                  title={lang === 'vi' ? 'Ngày chạy tiếp theo' : 'Next run date'}
                  className={`${isGroup ? 'sm:col-span-3' : 'sm:col-span-4'} h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-mono`}
                />
              )}
              <button
                type="submit"
                disabled={isAnyBusy}
                className={`${isGroup ? 'sm:col-span-3' : 'sm:col-span-4'} h-9 px-3 rounded-lg bg-brand text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 hover:bg-brand-hover disabled:opacity-50`}
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{lang === 'vi' ? 'Lưu lịch' : 'Save Rule'}</span>
              </button>
            </div>

            {(hasMultipleDestinations || (isGroup && ruleKind === 'FIXED_EXPENSE')) && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-0.5">
                {activeFunds.length > 1 && (
                  <AppSelect
                    value={fundId}
                    onChange={setFundId}
                    className="w-full h-9 text-xs"
                    options={activeFunds.map((f) => ({
                      value: f.id,
                      label: `${lang === 'vi' ? 'Quỹ' : 'Fund'}: ${f.name}`,
                    }))}
                  />
                )}
                {accounts.length > 1 && (
                  <AppSelect
                    value={accountId}
                    onChange={setAccountId}
                    className="w-full h-9 text-xs"
                    options={accounts.map((a) => ({
                      value: a.id,
                      label: `${lang === 'vi' ? 'TK' : 'Acc'}: ${a.name}`,
                    }))}
                  />
                )}
                {isGroup && ruleKind === 'FIXED_EXPENSE' && (
                  <AppSelect
                    value={payerMemberId}
                    onChange={setPayerMemberId}
                    className="w-full h-9 text-xs"
                    options={buildPayerOptions().map((opt) => ({
                      value: opt.value,
                      label: `${lang === 'vi' ? 'Nguồn chi' : 'Payer'}: ${opt.label}`,
                    }))}
                  />
                )}
              </div>
            )}
          </form>
        )}

        {/* Compact Rules Rows */}
        <div className="divide-y divide-slate-100">
          {rules.map((r) => {
            const isDue = isRecurringRuleDue(r, today, cycle);
            const ranThisCycle = r.cadence === 'PER_CYCLE' && Boolean(cycle?.id) && r.last_run_cycle_id === cycle?.id;
            const isRunAhead = isRecurringRuleRunAhead(r, today, cycle);
            const isEditing = editingId === r.id;
            const dotClass = !r.is_active ? 'bg-slate-300' : isDue ? 'bg-emerald-500' : 'bg-brand';

            const ruleFund = funds.find((f) => f.id === r.fund_id);
            const ruleAcc = accounts.find((a) => a.id === r.payment_account_id);
            const payerObj =
              r.payer_member_id && r.payer_member_id !== SYSTEM_POOL_ID
                ? members.find((m) => m.id === r.payer_member_id)
                : undefined;
            const hasInactiveFund = Boolean(r.fund_id && (!ruleFund || !ruleFund.is_active));
            const hasExitedPayer =
              r.rule_kind === 'FIXED_EXPENSE' &&
              Boolean(r.payer_member_id) &&
              r.payer_member_id !== SYSTEM_POOL_ID &&
              (!payerObj || payerObj.status !== 'ACTIVE');
            const hasP2pPoolWarning =
              isGroup &&
              r.rule_kind === 'FIXED_EXPENSE' &&
              r.payer_member_id === SYSTEM_POOL_ID &&
              settlementMode === 'P2P_ONLY' &&
              poolBalance <= 0;

            if (isEditing) {
              const editSaveInvalid =
                isAnyBusy || !editTitle.trim() || editTitle.trim().length > 160 || editAmount <= 0;
              return (
                <form
                  key={r.id}
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleSaveEdit(r);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      e.preventDefault();
                      setEditingId(null);
                    }
                  }}
                  noValidate
                  className="p-3.5 bg-slate-50/80 space-y-2.5"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                    <input
                      type="text"
                      maxLength={160}
                      value={editTitle}
                      onChange={(e) => setEditTitle(e.target.value)}
                      className="sm:col-span-5 h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs"
                    />
                    <input
                      type="number"
                      min={1}
                      value={editAmount || ''}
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
                    {editCadence === 'PER_CYCLE' ? (
                      <div className="sm:col-span-2 h-9 rounded-lg border border-slate-200 bg-slate-100/80 px-2 text-[11px] text-slate-600 flex items-center justify-center">
                        {lang === 'vi' ? 'Theo kỳ' : 'Per cycle'}
                      </div>
                    ) : (
                      <input
                        type="date"
                        value={editNextRunAt}
                        onChange={(e) => setEditNextRunAt(e.target.value)}
                        className="sm:col-span-2 h-9 rounded-lg border border-slate-200 bg-white px-2 text-xs font-mono"
                      />
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                    {funds.length > 0 && (
                      <div className="sm:col-span-4">
                        <AppSelect
                          value={editFundId}
                          onChange={setEditFundId}
                          className="w-full h-9 text-xs"
                          options={funds.map((f) => ({
                            value: f.id,
                            label: `${lang === 'vi' ? 'Quỹ' : 'Fund'}: ${f.name}${f.is_active ? '' : lang === 'vi' ? ' (Ngừng)' : ' (Inactive)'}`,
                          }))}
                        />
                      </div>
                    )}
                    {accounts.length > 0 && (
                      <div className="sm:col-span-4">
                        <AppSelect
                          value={editAccountId}
                          onChange={setEditAccountId}
                          className="w-full h-9 text-xs"
                          options={accounts.map((a) => ({
                            value: a.id,
                            label: `${lang === 'vi' ? 'TK' : 'Acc'}: ${a.name}`,
                          }))}
                        />
                      </div>
                    )}
                    {isGroup && (
                      <div className="sm:col-span-2">
                        <AppSelect
                          value={editSplitMode === 'NONE' ? 'WEIGHTED' : editSplitMode}
                          onChange={(val) => setEditSplitMode(val as 'EQUAL' | 'WEIGHTED' | 'NONE')}
                          className="w-full h-9 text-xs"
                          options={[
                            { value: 'WEIGHTED', label: lang === 'vi' ? 'Theo suất' : 'By shares' },
                            { value: 'EQUAL', label: lang === 'vi' ? 'Chia đều' : 'Equal' },
                          ]}
                        />
                      </div>
                    )}
                    {isGroup && r.rule_kind === 'FIXED_EXPENSE' && (
                      <div className="sm:col-span-2">
                        <AppSelect
                          value={editPayerMemberId}
                          onChange={setEditPayerMemberId}
                          className="w-full h-9 text-xs"
                          options={buildPayerOptions(r.payer_member_id).map((opt) => ({
                            value: opt.value,
                            label: opt.label,
                          }))}
                        />
                      </div>
                    )}
                  </div>

                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      disabled={isAnyBusy}
                      onClick={() => setEditingId(null)}
                      className="h-8 px-3 rounded-lg border border-slate-200 bg-white text-xs text-slate-600 inline-flex items-center gap-1 disabled:opacity-40"
                    >
                      <X className="w-3.5 h-3.5" />
                      <span>{t.common.cancel}</span>
                    </button>
                    <button
                      type="submit"
                      disabled={editSaveInvalid}
                      className="h-8 px-3 rounded-lg bg-brand text-white hover:bg-brand-hover text-xs font-semibold inline-flex items-center gap-1 disabled:opacity-40"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>{lang === 'vi' ? 'Lưu' : 'Save'}</span>
                    </button>
                  </div>
                </form>
              );
            }

            const payerLabel =
              r.rule_kind === 'FIXED_EXPENSE' && isGroup
                ? r.payer_member_id === SYSTEM_POOL_ID
                  ? lang === 'vi'
                    ? 'Quỹ chung'
                    : 'Shared pool'
                  : payerObj?.display_name || (lang === 'vi' ? 'Thành viên cũ' : 'Legacy member')
                : '';

            const groupUnitHint =
              isGroup && r.rule_kind === 'CONTRIBUTION_CALL'
                ? r.split_mode === 'EQUAL'
                  ? lang === 'vi'
                    ? '/ người'
                    : '/ member'
                  : lang === 'vi'
                    ? '/ suất'
                    : '/ share'
                : '';

            return (
              <div
                key={r.id}
                className="px-4 py-2.5 flex flex-wrap sm:flex-nowrap items-center justify-between gap-2.5 hover:bg-slate-50/70 transition-colors"
              >
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  <span className={`w-2 h-2 rounded-full shrink-0 ${dotClass}`} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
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
                      {ranThisCycle && (
                        <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                          {lang === 'vi' ? 'Đã chạy kỳ này' : 'Ran this cycle'}
                        </span>
                      )}
                      {hasInactiveFund && (
                        <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded bg-rose-50 text-rose-700">
                          {lang === 'vi' ? 'Quỹ đã ngừng' : 'Inactive fund'}
                        </span>
                      )}
                      {hasExitedPayer && (
                        <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded bg-amber-50 text-amber-800">
                          {lang === 'vi' ? 'Người chi đã rời nhóm' : 'Payer exited'}
                        </span>
                      )}
                      {hasP2pPoolWarning && (
                        <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded bg-amber-50 text-amber-800">
                          {lang === 'vi' ? 'Kỳ P2P chưa có quỹ chung' : 'P2P pool empty'}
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
                      {r.cadence === 'PER_CYCLE'
                        ? lang === 'vi'
                          ? 'Mỗi kỳ mở'
                          : 'Each open cycle'
                        : `${lang === 'vi' ? 'Kế tiếp' : 'Next'}: ${formatDate(r.next_run_at)}`}
                      {r.last_run_at ? ` · ${lang === 'vi' ? 'Gần nhất' : 'Last'}: ${formatDate(r.last_run_at)}` : ''}
                      {ruleFund ? ` · ${ruleFund.name}` : ''}
                      {ruleAcc ? ` · ${ruleAcc.name}` : ''}
                      {payerLabel ? ` · ${payerLabel}` : ''}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0 ml-auto">
                  <span className="text-xs font-bold font-mono tabular-nums text-slate-900 mr-1">
                    {formatCurrency(r.amount, r.currency)}
                    {groupUnitHint && <span className="font-normal text-slate-500 ml-0.5">{groupUnitHint}</span>}
                  </span>
                  {canManageRules && (
                    <>
                      <button
                        type="button"
                        onClick={() => handleRunRule(r)}
                        disabled={isAnyBusy || !isCycleOpen || !r.is_active || isRunAhead}
                        title={
                          !r.is_active
                            ? lang === 'vi'
                              ? 'Bật lại lịch trước khi chạy'
                              : 'Resume rule before running'
                            : isRunAhead
                              ? r.cadence === 'PER_CYCLE'
                                ? lang === 'vi'
                                  ? 'Đã chạy trong kỳ này'
                                  : 'Already ran this cycle'
                                : lang === 'vi'
                                  ? `Đã chạy trước cho kỳ tới — hạn kế tiếp ${formatDate(r.next_run_at)}`
                                  : `Already run ahead — next due ${formatDate(r.next_run_at)}`
                              : isDue
                                ? lang === 'vi'
                                  ? 'Chạy vào kỳ đang mở'
                                  : 'Run into open cycle'
                                : lang === 'vi'
                                  ? `Chưa đến hạn — chạy sớm cho kỳ ${formatDate(r.next_run_at)}`
                                  : `Not due — run early for ${formatDate(r.next_run_at)}`
                        }
                        className={`h-8 px-2.5 rounded-lg disabled:opacity-40 text-[11px] font-semibold inline-flex items-center gap-1 ${
                          isDue
                            ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                            : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        <Play className="w-3 h-3" />
                        <span>
                          {busyId === r.id
                            ? '...'
                            : isRunAhead
                              ? lang === 'vi'
                                ? 'Đã chạy'
                                : 'Done'
                              : isDue
                                ? lang === 'vi'
                                  ? 'Chạy'
                                  : 'Run'
                                : lang === 'vi'
                                  ? 'Chạy sớm'
                                  : 'Run early'}
                        </span>
                      </button>
                      <button
                        type="button"
                        disabled={isAnyBusy}
                        onClick={() => startEdit(r)}
                        className="w-8 h-8 rounded-lg border border-slate-200 flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-50 disabled:opacity-40"
                        title={lang === 'vi' ? 'Sửa lịch' : 'Edit rule'}
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={isAnyBusy}
                        onClick={() => handleToggleRule(r)}
                        className="w-8 h-8 rounded-lg border border-slate-200 flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-50 disabled:opacity-40"
                        title={r.is_active ? (lang === 'vi' ? 'Tạm dừng' : 'Pause') : lang === 'vi' ? 'Kích hoạt' : 'Resume'}
                      >
                        {r.is_active ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                      </button>
                      <button
                        type="button"
                        disabled={isAnyBusy}
                        onClick={() => handleDeleteRule(r)}
                        className="w-8 h-8 rounded-lg border border-slate-200 flex items-center justify-center text-slate-400 hover:text-red-600 hover:border-red-200 disabled:opacity-40"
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
