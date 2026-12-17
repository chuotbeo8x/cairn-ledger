import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  query,
  runTransaction,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from "../../lib/dataStore.ts";
import { db, handleFirestoreError, OperationType } from "../../lib/firebase.ts";
import {
  ContributionKind,
  ContributionRequest,
  Cycle,
  Fund,
  LedgerTransaction,
  PaymentAccount,
  RecurringCadence,
  RecurringRule,
  RecurringRuleKind,
  SplitMode,
  SYSTEM_POOL_ID,
  TransactionSplit,
  TxStatus,
  UnmatchedIncoming,
  WebhookProvider,
  Workspace,
  WorkspaceMember,
} from "../../types/ledger.ts";
import {
  advanceRecurringNextRunDate,
  calculateSplits,
  computeContributionRequestDueDate,
  createMemberIdResolver,
  generateId,
  getEffectiveWorkspaceRole,
  getLocalTodayIso,
  getRecurringRunPeriodKey,
  isRecurringRuleRunAhead,
  matchesReferenceCodeToken,
} from "../../core/ledgerMath.ts";
import {
  getEffectiveSettlementMode,
  getRecurringExpensePayerId,
} from "../../core/expenseSource.ts";
import {
  appendAuditLog,
  auditLogRef,
  BatchOp,
  buildAuditLog,
  commitBatchOperations,
  nowIso,
} from "./shared.ts";
import { commitLedgerEntries, LedgerGuardError } from "./transactionService.ts";

// ==========================================
// RECURRING RULES (THU / CHI ĐỊNH KỲ)
// ==========================================

function assertRecurringManageable(workspace: Workspace | undefined, actor: WorkspaceMember): void {
  if (workspace?.archived) {
    throw new Error('Quỹ đã lưu trữ nên không thể thay đổi hoặc chạy lịch định kỳ.');
  }
  const role = getEffectiveWorkspaceRole(workspace, actor);
  if (role !== 'OWNER' && role !== 'ADMIN') {
    throw new Error('Chỉ Chủ quỹ hoặc Quản trị viên mới có quyền quản lý lịch định kỳ.');
  }
}

export function buildUniqueContributionRefCodes(
  cycleCode: string,
  activeMembers: WorkspaceMember[],
  existingRequests: ContributionRequest[] = [],
  cycleId?: string,
): string[] {
  const cleanCycleCode = (cycleCode || 'QUY').trim().slice(0, 24) || 'QUY';
  const used = new Set<string>();
  for (const req of existingRequests) {
    if (cycleId && req.cycle_id !== cycleId) continue;
    const code = (req.reference_code || '').trim().toUpperCase();
    if (code) used.add(code);
  }
  for (let round = 1; round <= 1000; round++) {
    const suffixPrefix = round === 1 ? 'M' : `D${round} M`;
    const batchCodes = activeMembers.map((_, idx) =>
      `${cleanCycleCode} ${suffixPrefix}${String(idx + 1).padStart(2, '0')}`.trim().slice(0, 48),
    );
    if (batchCodes.every((c) => !used.has(c.toUpperCase()))) {
      return batchCodes;
    }
  }
  const tag = Date.now().toString(36).slice(-4).toUpperCase();
  return activeMembers.map((_, idx) =>
    `${cleanCycleCode} D${tag} M${String(idx + 1).padStart(2, '0')}`.trim().slice(0, 48),
  );
}

async function resolveCycleContributionRequests(
  workspaceId: string,
  provided?: ContributionRequest[],
): Promise<ContributionRequest[]> {
  if (provided) return provided;
  try {
    const snap = await getDocs(
      query(collection(db, 'workspaces', workspaceId, 'contribution_requests'), where('workspace_id', '==', workspaceId)),
    );
    return snap.docs.map((d) => d.data() as ContributionRequest);
  } catch {
    return [];
  }
}

export async function createRecurringRule(params: {
  workspace?: Workspace;
  workspaceId: string;
  ruleKind: RecurringRuleKind;
  title: string;
  amount: number;
  currency: string;
  fundId: string;
  paymentAccountId: string;
  payerMemberId: string;
  splitMode: 'EQUAL' | 'WEIGHTED' | 'NONE';
  cadence: RecurringCadence;
  dayOfPeriod: number;
  nextRunAt: string;
  actor: WorkspaceMember;
}): Promise<RecurringRule> {
  assertRecurringManageable(params.workspace, params.actor);
  const cleanTitle = params.title.trim().slice(0, 160);
  if (!cleanTitle) {
    throw new Error('Tiêu đề lịch định kỳ không được để trống.');
  }
  const rawAmt = Number(params.amount);
  const cleanAmount = Number.isFinite(rawAmt) ? Math.round(rawAmt) : 0;
  if (cleanAmount <= 0) {
    throw new Error('Số tiền lịch định kỳ phải lớn hơn 0.');
  }
  const cleanNextRunAt = (params.nextRunAt || getLocalTodayIso()).trim().slice(0, 32) || getLocalTodayIso();
  const parsedDay = Number.isFinite(Number(params.dayOfPeriod))
    ? Number(params.dayOfPeriod)
    : Number(cleanNextRunAt.slice(8, 10)) || 1;
  const id = generateId('rec');
  const rule: RecurringRule = {
    id,
    workspace_id: params.workspaceId,
    rule_kind: params.ruleKind,
    title: cleanTitle,
    tx_type: params.ruleKind === 'CONTRIBUTION_CALL' ? 'CONTRIBUTION' : 'EXPENSE',
    amount: cleanAmount,
    currency: (params.currency || 'VND').slice(0, 8),
    fund_id: (params.fundId || '').slice(0, 128),
    payment_account_id: (params.paymentAccountId || '').slice(0, 128),
    payer_member_id: (params.payerMemberId || SYSTEM_POOL_ID).slice(0, 128),
    split_mode: params.splitMode,
    cadence: params.cadence,
    day_of_period: Math.min(31, Math.max(1, Math.round(parsedDay))),
    next_run_at: cleanNextRunAt,
    last_run_at: '',
    last_run_cycle_id: '',
    is_active: true,
    created_by_member_id: params.actor.id,
    created_at: nowIso(),
  };
  try {
    await setDoc(doc(db, 'workspaces', params.workspaceId, 'recurring_rules', id), rule);
    await appendAuditLog({
      workspaceId: params.workspaceId,
      actorMemberId: params.actor.id,
      actorName: params.actor.display_name,
      action: 'CREATE_RECURRING_RULE',
      entityType: 'RECURRING_RULE',
      entityId: id,
      newSummary: `${rule.title} (${rule.rule_kind} · ${rule.cadence} · ${rule.amount})`,
    });
    return rule;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `workspaces/${params.workspaceId}/recurring_rules/${id}`);
  }
}

export async function updateRecurringRule(params: {
  workspace?: Workspace;
  workspaceId: string;
  rule: RecurringRule;
  title: string;
  amount: number;
  cadence: RecurringCadence;
  dayOfPeriod: number;
  nextRunAt: string;
  fundId?: string;
  paymentAccountId?: string;
  payerMemberId?: string;
  splitMode?: 'EQUAL' | 'WEIGHTED' | 'NONE';
  actor: WorkspaceMember;
}): Promise<void> {
  assertRecurringManageable(params.workspace, params.actor);
  const cleanTitle = params.title.trim().slice(0, 160);
  if (!cleanTitle) throw new Error('Tiêu đề lịch định kỳ không được để trống.');
  const rawAmt = Number(params.amount);
  const cleanAmount = Number.isFinite(rawAmt) ? Math.round(rawAmt) : 0;
  if (cleanAmount <= 0) throw new Error('Số tiền lịch định kỳ phải lớn hơn 0.');
  const cleanDay = Math.min(31, Math.max(1, Math.round(Number(params.dayOfPeriod) || params.rule.day_of_period || 1)));
  const cleanNextRunAt = (params.nextRunAt || params.rule.next_run_at || getLocalTodayIso()).trim().slice(0, 32);

  const patch: Record<string, unknown> = {
    title: cleanTitle,
    amount: cleanAmount,
    cadence: params.cadence,
    day_of_period: cleanDay,
    next_run_at: cleanNextRunAt,
  };
  if (params.fundId !== undefined) patch.fund_id = params.fundId.slice(0, 128);
  if (params.paymentAccountId !== undefined) patch.payment_account_id = params.paymentAccountId.slice(0, 128);
  if (params.payerMemberId !== undefined) {
    patch.payer_member_id = (params.payerMemberId || SYSTEM_POOL_ID).slice(0, 128);
  }
  if (params.splitMode !== undefined) patch.split_mode = params.splitMode;

  const path = `workspaces/${params.workspaceId}/recurring_rules/${params.rule.id}`;
  try {
    await updateDoc(doc(db, 'workspaces', params.workspaceId, 'recurring_rules', params.rule.id), patch);
    await appendAuditLog({
      workspaceId: params.workspaceId,
      actorMemberId: params.actor.id,
      actorName: params.actor.display_name,
      action: 'UPDATE_RECURRING_RULE',
      entityType: 'RECURRING_RULE',
      entityId: params.rule.id,
      oldSummary: `${params.rule.title} (${params.rule.amount})`,
      newSummary: `${cleanTitle} (${cleanAmount}, ${params.cadence})`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function toggleRecurringRule(
  workspaceId: string,
  rule: RecurringRule,
  actor: WorkspaceMember,
  workspace?: Workspace,
): Promise<void> {
  assertRecurringManageable(workspace, actor);
  const nextActive = !rule.is_active;
  try {
    await updateDoc(doc(db, 'workspaces', workspaceId, 'recurring_rules', rule.id), {
      is_active: nextActive,
    });
    await appendAuditLog({
      workspaceId,
      actorMemberId: actor.id,
      actorName: actor.display_name,
      action: nextActive ? 'ENABLE_RECURRING_RULE' : 'PAUSE_RECURRING_RULE',
      entityType: 'RECURRING_RULE',
      entityId: rule.id,
      newSummary: `${rule.title} -> active=${nextActive}`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `workspaces/${workspaceId}/recurring_rules/${rule.id}`);
  }
}

export async function deleteRecurringRule(
  workspaceId: string,
  rule: RecurringRule,
  actor: WorkspaceMember,
  workspace?: Workspace,
): Promise<void> {
  assertRecurringManageable(workspace, actor);
  try {
    await deleteDoc(doc(db, 'workspaces', workspaceId, 'recurring_rules', rule.id));
    await appendAuditLog({
      workspaceId,
      actorMemberId: actor.id,
      actorName: actor.display_name,
      action: 'DELETE_RECURRING_RULE',
      entityType: 'RECURRING_RULE',
      entityId: rule.id,
      oldSummary: rule.title,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `workspaces/${workspaceId}/recurring_rules/${rule.id}`);
  }
}

/**
 * Execute a recurring rule against an OPEN cycle:
 * - CONTRIBUTION_CALL: generates ContributionRequests (GROUP) or posts direct CONTRIBUTION (PERSONAL/ORG)
 * - FIXED_EXPENSE: posts an EXPENSE transaction atomically alongside rule schedule update
 */
export async function executeRecurringRule(params: {
  workspace: Workspace;
  cycle: Cycle;
  rule: RecurringRule;
  members: WorkspaceMember[];
  funds?: Fund[];
  accounts?: PaymentAccount[];
  existingContributionRequests?: ContributionRequest[];
  skipConcurrencyCheck?: boolean;
  actor: WorkspaceMember;
}): Promise<{
  createdCount: number;
  summary: string;
  kind: RecurringRuleKind;
  txStatus?: TxStatus;
  createdTxId?: string;
}> {
  assertRecurringManageable(params.workspace, params.actor);
  if (params.cycle.status !== 'OPEN') {
    throw new Error('Chỉ có thể kích hoạt lịch định kỳ vào kỳ quỹ đang mở.');
  }

  const activeMembers = params.members.filter((m) => m.status === 'ACTIVE');
  const today = getLocalTodayIso();
  if (isRecurringRuleRunAhead(params.rule, today, params.cycle)) {
    throw new Error(
      params.rule.cadence === 'PER_CYCLE'
        ? `Lịch "${params.rule.title}" đã chạy trong kỳ quỹ này rồi.`
        : `Lịch "${params.rule.title}" đã được chạy trước cho kỳ tới (hạn kế tiếp ${params.rule.next_run_at.slice(0, 10)}). Chỉ được chạy sớm tối đa 1 kỳ.`,
    );
  }
  const periodKey = getRecurringRunPeriodKey(params.rule, today, params.cycle);
  const nextRun = advanceRecurringNextRunDate({
    currentNextRunAt: params.rule.next_run_at,
    todayIso: today,
    cadence: params.rule.cadence,
    dayOfPeriod: params.rule.day_of_period,
  });

  const activeFunds = params.funds?.filter((f) => f.is_active) ?? [];
  const validFundIds = params.funds ? new Set(params.funds.map((f) => f.id)) : null;
  const effectiveFundId =
    params.rule.fund_id && (!validFundIds || validFundIds.has(params.rule.fund_id))
      ? params.rule.fund_id
      : activeFunds[0]?.id || params.funds?.[0]?.id || params.rule.fund_id || '';

  const validAccountIds = params.accounts ? new Set(params.accounts.map((a) => a.id)) : null;
  const effectiveAccountId =
    params.rule.payment_account_id && (!validAccountIds || validAccountIds.has(params.rule.payment_account_id))
      ? params.rule.payment_account_id
      : params.accounts?.[0]?.id || params.rule.payment_account_id || '';

  const ruleRef = doc(db, 'workspaces', params.workspace.id, 'recurring_rules', params.rule.id);

  const assertRuleFreshInTx = async (
    transaction: Parameters<Parameters<typeof runTransaction>[1]>[0],
  ): Promise<void> => {
    const snap = await transaction.get(ruleRef);
    if (!snap.exists()) {
      throw new LedgerGuardError('Lịch định kỳ này không còn tồn tại.');
    }
    if (!params.skipConcurrencyCheck) {
      const live = snap.data() as RecurringRule;
      if (
        live.last_run_at !== params.rule.last_run_at ||
        live.next_run_at !== params.rule.next_run_at ||
        (live.last_run_cycle_id || '') !== (params.rule.last_run_cycle_id || '')
      ) {
        throw new LedgerGuardError(
          'Lịch định kỳ này vừa được chạy hoặc cập nhật ở nơi khác. Vui lòng tải lại trước khi chạy.',
        );
      }
    }
  };

  if (params.rule.rule_kind === 'CONTRIBUTION_CALL') {
    // PERSONAL recurring income or ORGANIZATION direct budget inflow -> post CONTRIBUTION atomically
    if (
      params.workspace.mode === 'PERSONAL' ||
      (params.workspace.mode === 'ORGANIZATION' && params.rule.split_mode === 'NONE')
    ) {
      const inflowPayerId =
        params.workspace.mode === 'ORGANIZATION'
          ? SYSTEM_POOL_ID
          : params.actor.id || activeMembers[0]?.id || SYSTEM_POOL_ID;

      const ruleAuditDoc = buildAuditLog({
        workspaceId: params.workspace.id,
        actorMemberId: params.actor.id,
        actorName: params.actor.display_name,
        action: 'TRIGGER_RECURRING_RULE',
        entityType: 'RECURRING_RULE',
        entityId: params.rule.id,
        newSummary: `Ghi thu định kỳ "${params.rule.title}" (${params.rule.amount})`,
      });

      const [committedTx] = await commitLedgerEntries({
        workspace: params.workspace,
        entries: [
          {
            workspace: params.workspace,
            cycle: params.cycle,
            actorMember: params.actor,
            txType: 'CONTRIBUTION',
            title: `${params.rule.title} (Định kỳ ${today})`,
            notes: `Tự động ghi từ lịch định kỳ "${params.rule.title}"`,
            payerMemberId: inflowPayerId,
            fundId: effectiveFundId,
            paymentAccountId: effectiveAccountId,
            originalAmount: params.rule.amount,
            originalCurrency: params.rule.currency || params.workspace.base_currency,
            exchangeRate: 1,
            baseAmount: params.rule.amount,
            splitMode: 'NONE',
            splits: [],
            occurredAt: today,
          },
        ],
        guard: assertRuleFreshInTx,
        extraWrites: (transaction) => {
          transaction.update(ruleRef, {
            last_run_at: today,
            last_run_cycle_id: params.cycle.id,
            next_run_at: nextRun,
          });
          transaction.set(auditLogRef(params.workspace.id, ruleAuditDoc.id), ruleAuditDoc);
        },
      });

      const isPending = committedTx.status === 'PENDING';
      return {
        createdCount: 1,
        kind: 'CONTRIBUTION_CALL',
        txStatus: committedTx.status,
        createdTxId: committedTx.id,
        summary: isPending
          ? `Đã tạo phiếu thu định kỳ "${params.rule.title}" (đang chờ phê duyệt).`
          : params.workspace.mode === 'PERSONAL'
            ? `Đã ghi nhận khoản thu nhập định kỳ "${params.rule.title}".`
            : `Đã ghi nhận khoản nạp ngân sách định kỳ "${params.rule.title}".`,
      };
    }

    if (activeMembers.length === 0) {
      throw new Error('Chưa có thành viên đang hoạt động để tạo yêu cầu đóng quỹ.');
    }

    const existingReqs = await resolveCycleContributionRequests(
      params.workspace.id,
      params.existingContributionRequests,
    );
    // Không sinh trùng: thành viên đã có phiếu của cùng lịch cho cùng kỳ lịch thì bỏ qua.
    const resolveReqMember = createMemberIdResolver(params.members);
    const alreadyIssued = new Set(
      existingReqs
        .filter((r) => r.recurring_rule_id === params.rule.id && r.recurring_period_key === periodKey)
        .map((r) => resolveReqMember(r.member_id) || r.member_id),
    );
    const targetMembers = activeMembers.filter((m) => !alreadyIssued.has(m.id));
    if (targetMembers.length === 0) {
      throw new Error(`Mọi thành viên đã có phiếu thu của lịch "${params.rule.title}" cho kỳ này rồi.`);
    }
    const refCodes = buildUniqueContributionRefCodes(
      params.cycle.code,
      targetMembers,
      existingReqs,
      params.cycle.id,
    );
    const dateSuffix = ` (${today})`;
    const maxBaseLen = Math.max(1, 160 - dateSuffix.length);
    const reqTitle = `${(params.rule.title || 'Thu quỹ định kỳ').trim().slice(0, maxBaseLen)}${dateSuffix}`.slice(
      0,
      160,
    );
    const dueDate = computeContributionRequestDueDate(today, params.rule.cadence, nextRun);
    const now = nowIso();

    const requests: ContributionRequest[] = targetMembers.map((m, idx) => {
      const mult = params.rule.split_mode === 'WEIGHTED' ? m.default_weight : 1;
      const expected = Math.max(1, Math.round(params.rule.amount * mult));
      return {
        id: generateId('creq'),
        workspace_id: params.workspace.id,
        cycle_id: params.cycle.id,
        member_id: m.id,
        fund_id: effectiveFundId,
        kind: 'FIXED_QUOTA',
        title: reqTitle,
        reference_code: refCodes[idx],
        expected_amount: expected,
        paid_amount: 0,
        prepaid_credit_applied: 0,
        opening_debt_added: 0,
        status: 'UNPAID',
        due_date: dueDate,
        created_at: now,
        recurring_rule_id: params.rule.id,
        recurring_period_key: periodKey,
      };
    });

    const rulePatch = {
      last_run_at: today,
      last_run_cycle_id: params.cycle.id,
      next_run_at: nextRun,
    };
    const ruleAuditDoc = buildAuditLog({
      workspaceId: params.workspace.id,
      actorMemberId: params.actor.id,
      actorName: params.actor.display_name,
      action: 'TRIGGER_RECURRING_RULE',
      entityType: 'RECURRING_RULE',
      entityId: params.rule.id,
      newSummary: `Sinh ${requests.length} yêu cầu thu quỹ cho "${params.rule.title}" (${params.cycle.name})`,
    });

    if (requests.length <= 390) {
      try {
        await runTransaction(db, async (transaction) => {
          await assertRuleFreshInTx(transaction);
          for (const req of requests) {
            transaction.set(
              doc(db, 'workspaces', params.workspace.id, 'contribution_requests', req.id),
              req as unknown as Record<string, unknown>,
            );
          }
          transaction.update(ruleRef, rulePatch);
          transaction.set(auditLogRef(params.workspace.id, ruleAuditDoc.id), ruleAuditDoc);
        });
      } catch (err) {
        if (err instanceof LedgerGuardError) throw err;
        handleFirestoreError(err, OperationType.WRITE, `workspaces/${params.workspace.id}/recurring_rules/${params.rule.id}`);
      }
    } else {
      const ops: BatchOp[] = requests.map((req) => ({
        type: 'set',
        ref: doc(db, 'workspaces', params.workspace.id, 'contribution_requests', req.id),
        data: req as unknown as Record<string, unknown>,
      }));
      ops.push({ type: 'update', ref: ruleRef, data: rulePatch });
      await commitBatchOperations(ops, 400);
      await appendAuditLog({
        workspaceId: params.workspace.id,
        actorMemberId: params.actor.id,
        actorName: params.actor.display_name,
        action: 'TRIGGER_RECURRING_RULE',
        entityType: 'RECURRING_RULE',
        entityId: params.rule.id,
        newSummary: `Sinh ${requests.length} yêu cầu thu quỹ cho "${params.rule.title}" (${params.cycle.name})`,
      });
    }

    return {
      createdCount: requests.length,
      kind: 'CONTRIBUTION_CALL',
      summary: `Đã tạo ${requests.length} yêu cầu đóng quỹ cho kỳ ${params.cycle.name}.`,
    };
  }

  // FIXED_EXPENSE
  const resolveMember = createMemberIdResolver(params.members);
  const activeMemberIds = new Set(activeMembers.map((m) => m.id));
  let effectivePayerId = SYSTEM_POOL_ID;
  let effectiveSplitMode: SplitMode = 'NONE';
  let effectiveSplits: TransactionSplit[] = [];

  if (params.workspace.mode === 'ORGANIZATION') {
    effectivePayerId = SYSTEM_POOL_ID;
    effectiveSplitMode = 'NONE';
    effectiveSplits = [];
  } else if (params.workspace.mode === 'PERSONAL') {
    effectivePayerId = SYSTEM_POOL_ID;
    const ownerId = params.actor.id || activeMembers[0]?.id;
    effectiveSplitMode = ownerId ? 'EQUAL' : 'NONE';
    effectiveSplits = ownerId ? [{ member_id: ownerId, weight: 1, amount: params.rule.amount }] : [];
  } else {
    const rawPayer = params.rule.payer_member_id || '';
    const resolvedPayer = rawPayer && rawPayer !== SYSTEM_POOL_ID ? resolveMember(rawPayer) : rawPayer;
    if (resolvedPayer === SYSTEM_POOL_ID) {
      effectivePayerId = SYSTEM_POOL_ID;
    } else if (resolvedPayer && activeMemberIds.has(resolvedPayer)) {
      effectivePayerId = resolvedPayer;
    } else {
      effectivePayerId = getRecurringExpensePayerId(
        getEffectiveSettlementMode(params.workspace, params.cycle),
        params.actor.id,
      );
    }

    if (activeMembers.length === 0) {
      throw new Error('Chưa có thành viên đang hoạt động để chia khoản chi định kỳ.');
    }
    if (activeMembers.length > 50) {
      throw new Error(
        'Nhóm có hơn 50 thành viên hoạt động nên không thể chia tự động vào một phiếu chi định kỳ (giới hạn 50 người/phiếu).',
      );
    }

    const beneficiaries = activeMembers.map((m) => ({
      member_id: m.id,
      weight: params.rule.split_mode === 'WEIGHTED' ? m.default_weight : 1,
    }));
    effectiveSplitMode = params.rule.split_mode === 'NONE' ? 'EQUAL' : params.rule.split_mode;
    const splitRes = calculateSplits({
      baseAmount: params.rule.amount,
      mode: effectiveSplitMode,
      payerMemberId: effectivePayerId,
      beneficiaries,
    });
    if (splitRes.error || splitRes.splits.length === 0) {
      throw new Error(splitRes.error || 'Không thể chia khoản chi định kỳ cho danh sách thành viên hiện tại.');
    }
    effectiveSplits = splitRes.splits;
  }

  const ruleAuditDoc = buildAuditLog({
    workspaceId: params.workspace.id,
    actorMemberId: params.actor.id,
    actorName: params.actor.display_name,
    action: 'TRIGGER_RECURRING_RULE',
    entityType: 'RECURRING_RULE',
    entityId: params.rule.id,
    newSummary: `Ghi chi định kỳ "${params.rule.title}" (${params.rule.amount})`,
  });

  const [committedTx] = await commitLedgerEntries({
    workspace: params.workspace,
    entries: [
      {
        workspace: params.workspace,
        cycle: params.cycle,
        actorMember: params.actor,
        txType: 'EXPENSE',
        title: `${params.rule.title} (Định kỳ ${today})`,
        notes: `Tự động ghi từ lịch định kỳ "${params.rule.title}"`,
        payerMemberId: effectivePayerId,
        fundId: effectiveFundId,
        paymentAccountId: effectiveAccountId,
        originalAmount: params.rule.amount,
        originalCurrency: params.rule.currency || params.workspace.base_currency,
        exchangeRate: 1,
        baseAmount: params.rule.amount,
        splitMode: effectiveSplitMode,
        splits: effectiveSplits,
        occurredAt: today,
      },
    ],
    guard: assertRuleFreshInTx,
    extraWrites: (transaction) => {
      transaction.update(ruleRef, {
        last_run_at: today,
        last_run_cycle_id: params.cycle.id,
        next_run_at: nextRun,
      });
      transaction.set(auditLogRef(params.workspace.id, ruleAuditDoc.id), ruleAuditDoc);
    },
  });

  const isPending = committedTx.status === 'PENDING';
  return {
    createdCount: 1,
    kind: 'FIXED_EXPENSE',
    txStatus: committedTx.status,
    createdTxId: committedTx.id,
    summary: isPending
      ? `Đã tạo phiếu chi định kỳ "${params.rule.title}" (đang chờ phê duyệt).`
      : `Đã ghi nhận khoản chi định kỳ "${params.rule.title}".`,
  };
}

// ==========================================
// CONTRIBUTIONS & BANK WEBHOOK RECONCILIATION
// ==========================================

export async function issueContributionCall(params: {
  workspace: Workspace;
  cycle: Cycle;
  fundId: string;
  kind: ContributionKind;
  title: string;
  baseQuotaAmount: number;
  multiplyByWeight: boolean;
  dueDate: string;
  members: WorkspaceMember[];
  existingRequests?: ContributionRequest[];
  actor: WorkspaceMember;
}): Promise<number> {
  if (params.workspace.archived) {
    throw new Error('Quỹ đã lưu trữ nên không thể phát hành đợt thu quỹ mới.');
  }
  if (params.cycle.status !== 'OPEN') {
    throw new Error('Kỳ quỹ không ở trạng thái Đang mở nên không thể phát hành đợt thu quỹ mới.');
  }
  const activeMembers = params.members.filter((m) => m.status === 'ACTIVE');
  if (activeMembers.length === 0) {
    throw new Error('Chưa có thành viên đang hoạt động để phát hành đợt thu quỹ.');
  }
  const existingReqs = await resolveCycleContributionRequests(params.workspace.id, params.existingRequests);
  const refCodes = buildUniqueContributionRefCodes(
    params.cycle.code,
    activeMembers,
    existingReqs,
    params.cycle.id,
  );
  const ops: BatchOp[] = [];
  const now = nowIso();
  const todayLocal = getLocalTodayIso();
  activeMembers.forEach((m, idx) => {
    const reqId = generateId('creq');
    const amount = params.multiplyByWeight
      ? Math.max(1, Math.round(params.baseQuotaAmount * m.default_weight))
      : Math.max(1, Math.round(params.baseQuotaAmount));
    const req: ContributionRequest = {
      id: reqId,
      workspace_id: params.workspace.id,
      cycle_id: params.cycle.id,
      member_id: m.id,
      fund_id: params.fundId,
      kind: params.kind,
      title: params.title.trim().slice(0, 160),
      reference_code: refCodes[idx],
      expected_amount: amount,
      paid_amount: 0,
      prepaid_credit_applied: 0,
      opening_debt_added: 0,
      status: 'UNPAID',
      due_date: params.dueDate || todayLocal,
      created_at: now,
    };
    ops.push({
      type: 'set',
      ref: doc(db, 'workspaces', params.workspace.id, 'contribution_requests', reqId),
      data: req as unknown as Record<string, unknown>,
    });
  });
  await commitBatchOperations(ops, 400);
  await appendAuditLog({
    workspaceId: params.workspace.id,
    actorMemberId: params.actor.id,
    actorName: params.actor.display_name,
    action: 'ISSUE_CONTRIBUTION_CALL',
    entityType: 'CONTRIBUTION_REQUEST',
    entityId: params.cycle.id,
    newSummary: `${params.title} (${params.kind}) cho ${activeMembers.length} thành viên`,
  });
  return activeMembers.length;
}

export async function markContributionRequestStatus(params: {
  workspace: Workspace;
  cycle: Cycle;
  req: ContributionRequest;
  newStatus: 'VERIFYING' | 'PAID';
  paidDelta?: number;
  paymentAccountId: string;
  actor: WorkspaceMember;
  extraNote?: string;
}): Promise<ContributionRequest | undefined> {
  if (params.workspace.archived) {
    throw new Error('Quỹ đã lưu trữ nên không thể cập nhật trạng thái phiếu thu.');
  }
  if (params.cycle.status !== 'OPEN') {
    throw new Error('Kỳ quỹ không ở trạng thái Đang mở nên không thể cập nhật trạng thái phiếu thu.');
  }
  const reqRef = doc(db, 'workspaces', params.workspace.id, 'contribution_requests', params.req.id);
  if (params.newStatus === 'VERIFYING') {
    return runTransaction(db, async (transaction) => {
      const reqSnap = await transaction.get(reqRef);
      if (!reqSnap.exists()) {
        throw new LedgerGuardError('Không tìm thấy yêu cầu đóng quỹ.');
      }
      const liveReq = reqSnap.data() as ContributionRequest;
      if (liveReq.status === 'PAID') {
        throw new LedgerGuardError('Yêu cầu đóng quỹ này đã được xác nhận thu đủ trước đó.');
      }
      if (liveReq.status === 'VERIFYING') {
        return liveReq;
      }
      transaction.update(reqRef, { status: 'VERIFYING' });
      return { ...liveReq, status: 'VERIFYING' };
    });
  }

  const remaining = Math.max(0, Math.round(params.req.expected_amount) - Math.round(params.req.paid_amount));
  const delta = params.paidDelta !== undefined ? Math.max(0, Math.round(params.paidDelta)) : remaining;
  if (delta <= 0) {
    return runTransaction(db, async (transaction) => {
      const reqSnap = await transaction.get(reqRef);
      if (!reqSnap.exists()) {
        throw new LedgerGuardError('Không tìm thấy yêu cầu đóng quỹ.');
      }
      const liveReq = reqSnap.data() as ContributionRequest;
      if (liveReq.status === 'PAID') {
        return liveReq;
      }
      const newPaid = liveReq.paid_amount;
      const finalStatus: ContributionRequest['status'] =
        newPaid >= liveReq.expected_amount ? 'PAID' : 'PARTIAL';
      transaction.update(reqRef, {
        paid_amount: newPaid,
        status: finalStatus,
      });
      return { ...liveReq, paid_amount: newPaid, status: finalStatus };
    });
  }

  const baseNote = `Xác nhận thu từ yêu cầu ${params.req.id}`;
  const fullNote = params.extraNote ? `${baseNote} ${params.extraNote}` : baseNote;
  let newPaid = params.req.paid_amount + delta;
  let finalStatus: ContributionRequest['status'] =
    newPaid >= params.req.expected_amount ? 'PAID' : 'PARTIAL';

  await commitLedgerEntries({
    workspace: params.workspace,
    entries: [
      {
        workspace: params.workspace,
        cycle: params.cycle,
        actorMember: params.actor,
        txType: 'CONTRIBUTION',
        title: `Thu quỹ: ${params.req.title} [${params.req.reference_code}]`,
        notes: fullNote,
        payerMemberId: params.req.member_id,
        fundId: params.req.fund_id,
        paymentAccountId: params.paymentAccountId,
        originalAmount: delta,
        originalCurrency: params.workspace.base_currency,
        exchangeRate: 1,
        baseAmount: delta,
        splitMode: 'NONE',
        splits: [],
        forceApproved: true,
      },
    ],
    guard: async (transaction) => {
      const reqSnap = await transaction.get(reqRef);
      if (!reqSnap.exists()) {
        throw new LedgerGuardError('Không tìm thấy yêu cầu đóng quỹ.');
      }
      const liveReq = reqSnap.data() as ContributionRequest;
      const liveRemaining = Math.max(0, Math.round(liveReq.expected_amount) - Math.round(liveReq.paid_amount));
      if (liveReq.status === 'PAID' || liveRemaining <= 0) {
        throw new LedgerGuardError('Yêu cầu đóng quỹ này đã được xác nhận thu đủ trước đó.');
      }
      if (params.paidDelta === undefined && delta > liveRemaining) {
        throw new LedgerGuardError('Số tiền còn lại của yêu cầu đóng quỹ đã thay đổi. Vui lòng tải lại trước khi xác nhận.');
      }
      newPaid = liveReq.paid_amount + delta;
      finalStatus = newPaid >= liveReq.expected_amount ? 'PAID' : 'PARTIAL';
    },
    extraWrites: (transaction) => {
      transaction.update(reqRef, {
        paid_amount: newPaid,
        status: finalStatus,
      });
    },
  });
  return { ...params.req, paid_amount: newPaid, status: finalStatus };
}

/**
 * Mark historical/closed-cycle contribution requests as PAID without posting
 * new CONTRIBUTION transactions into the current active cycle.
 */
export async function resolveHistoricalContributionRequests(
  workspaceId: string,
  reqIds: string[],
  workspace?: Pick<Workspace, 'archived'>,
): Promise<number> {
  if (workspace?.archived) {
    throw new Error('Quỹ đã lưu trữ nên không thể đóng yêu cầu kỳ cũ.');
  }
  if (reqIds.length === 0) return 0;
  let updated = 0;
  const CHUNK = 400;
  for (let i = 0; i < reqIds.length; i += CHUNK) {
    const slice = reqIds.slice(i, i + CHUNK);
    const batch = writeBatch(db);
    for (const id of slice) {
      batch.update(doc(db, 'workspaces', workspaceId, 'contribution_requests', id), {
        status: 'PAID',
      });
      updated += 1;
    }
    await batch.commit();
  }
  return updated;
}

function toSafeExtTxKey(extId: string): string {
  const cleaned = extId.replace(/[^a-zA-Z0-9_-]/g, '_').replace(/^_+|_+$/g, '').slice(0, 100);
  if (cleaned) return `ext_${cleaned}`.slice(0, 120);
  let hash = 0;
  for (let i = 0; i < extId.length; i++) {
    hash = ((hash << 5) - hash + extId.charCodeAt(i)) | 0;
  }
  return `ext_${Math.abs(hash)}`;
}

/**
 * Generates a stable deterministic transaction ID for CSV/XLSX bank rows
 * missing a bank reference ID, derived from date, amount, content, sender, and
 * within-file occurrence index (zero randomness).
 */
export function buildDeterministicBankRowId(params: {
  date: string;
  amount: number;
  content: string;
  sender: string;
  occurrence?: number;
}): string {
  const normDate = String(params.date || '').trim().replace(/\s+/g, ' ').toLowerCase();
  const normAmt = Math.round(Number(params.amount) || 0);
  const normContent = String(params.content || '').trim().replace(/\s+/g, ' ').toLowerCase();
  const normSender = String(params.sender || '').trim().replace(/\s+/g, ' ').toLowerCase();
  const payload = `${normDate}|${normAmt}|${normContent}|${normSender}`;
  let h1 = 0x811c9dc5 >>> 0;
  let h2 = 0x9e3779b9 >>> 0;
  for (let i = 0; i < payload.length; i++) {
    const ch = payload.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= ch + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  const occ = Math.max(1, Math.floor(params.occurrence ?? 1));
  return `CSV_DET_${h1.toString(36)}_${h2.toString(36)}_${occ}`;
}

export function resolveCsvRowExternalId(params: {
  rawRef?: string;
  date?: string;
  amount: number;
  content?: string;
  sender?: string;
  occurrenceMap: Map<string, number>;
}): string {
  const explicit = String(params.rawRef || '').trim();
  if (explicit) return explicit;
  const normDate = String(params.date || '').trim().replace(/\s+/g, ' ').toLowerCase();
  const normAmt = Math.round(Number(params.amount) || 0);
  const normContent = String(params.content || '').trim().replace(/\s+/g, ' ').toLowerCase();
  const normSender = String(params.sender || '').trim().replace(/\s+/g, ' ').toLowerCase();
  const baseKey = `${normDate}|${normAmt}|${normContent}|${normSender}`;
  const occ = (params.occurrenceMap.get(baseKey) || 0) + 1;
  params.occurrenceMap.set(baseKey, occ);
  return buildDeterministicBankRowId({
    date: params.date || '',
    amount: params.amount,
    content: params.content || '',
    sender: params.sender || '',
    occurrence: occ,
  });
}

class BankTxDuplicateError extends LedgerGuardError {}

/**
 * Bank Webhook Ingestion Simulator (SePay / Casso / payOS / CSV):
 * - Enforces 3-layer external_tx_id idempotency (in-memory, unmatched_incoming/txs, Firestore processed_bank_txs)
 * - Atomically claims processed_bank_txs marker + writes ledger/request or unmatched_incoming + audit log in ONE transaction
 * - Auto-matches reference code (e.g. "DN26 M02") with word boundaries against unpaid ContributionRequests
 * - Unrecognized transfers go to UNMATCHED_INCOMING for 1-to-Many manual allocation
 */
export async function ingestBankWebhook(params: {
  workspace: Workspace;
  cycle: Cycle;
  provider: WebhookProvider;
  externalTxId: string;
  amount: number;
  transferContent: string;
  senderName: string;
  paymentAccountId: string;
  contributionRequests: ContributionRequest[];
  existingUnmatched: UnmatchedIncoming[];
  existingTransactions?: LedgerTransaction[];
  seenExternalIds?: Set<string>;
  actor: WorkspaceMember;
}): Promise<{
  matched: boolean;
  duplicate?: boolean;
  message: string;
  updatedRequest?: ContributionRequest;
  createdUnmatched?: UnmatchedIncoming;
}> {
  if (params.workspace.archived) {
    throw new Error('Quỹ đã lưu trữ nên không thể nhập sao kê hoặc đối soát ngân hàng.');
  }
  const cleanExtId = params.externalTxId.trim().slice(0, 128);
  const extTag = `[BANK_EXT:${cleanExtId}]`;
  if (
    !cleanExtId ||
    params.seenExternalIds?.has(cleanExtId) ||
    params.existingUnmatched.some((u) => u.external_tx_id === cleanExtId) ||
    params.existingTransactions?.some((t) => t.status !== 'REJECTED' && t.notes.includes(extTag))
  ) {
    return { matched: false, duplicate: true, message: `Giao dịch này đã được ghi nhận trước đó (${cleanExtId}).` };
  }

  const candidates = params.contributionRequests
    .filter((r) => r.cycle_id === params.cycle.id && r.status !== 'PAID' && Boolean(r.reference_code))
    .sort((a, b) => b.reference_code.length - a.reference_code.length);
  const matchedReq = candidates.find((r) =>
    matchesReferenceCodeToken(params.transferContent, r.reference_code),
  );
  const willMatchContribution = Boolean(matchedReq && params.cycle.status === 'OPEN');

  const extKey = toSafeExtTxKey(cleanExtId);
  const processedRef = doc(db, 'workspaces', params.workspace.id, 'processed_bank_txs', extKey);
  const now = nowIso();
  const markerData = {
    id: extKey,
    workspace_id: params.workspace.id,
    external_tx_id: cleanExtId,
    provider: params.provider,
    matched_request_id: willMatchContribution && matchedReq ? matchedReq.id : '',
    created_at: now,
  };

  if (willMatchContribution && matchedReq) {
    const reqRef = doc(db, 'workspaces', params.workspace.id, 'contribution_requests', matchedReq.id);
    const delta = Math.max(0, Math.round(params.amount));
    let newPaid = matchedReq.paid_amount + delta;
    let finalStatus: ContributionRequest['status'] =
      newPaid >= matchedReq.expected_amount ? 'PAID' : 'PARTIAL';

    try {
      if (delta > 0) {
        await commitLedgerEntries({
          workspace: params.workspace,
          entries: [
            {
              workspace: params.workspace,
              cycle: params.cycle,
              actorMember: params.actor,
              txType: 'CONTRIBUTION',
              title: `Thu quỹ: ${matchedReq.title} [${matchedReq.reference_code}]`,
              notes: `Xác nhận thu từ yêu cầu ${matchedReq.id} ${extTag}`,
              payerMemberId: matchedReq.member_id,
              fundId: matchedReq.fund_id,
              paymentAccountId: params.paymentAccountId,
              originalAmount: delta,
              originalCurrency: params.workspace.base_currency,
              exchangeRate: 1,
              baseAmount: delta,
              splitMode: 'NONE',
              splits: [],
              forceApproved: true,
            },
          ],
          guard: async (transaction) => {
            const existingProcessed = await transaction.get(processedRef);
            if (existingProcessed.exists()) {
              throw new BankTxDuplicateError();
            }
            const reqSnap = await transaction.get(reqRef);
            const liveReq = reqSnap.exists() ? (reqSnap.data() as ContributionRequest) : matchedReq;
            newPaid = liveReq.paid_amount + delta;
            finalStatus = newPaid >= liveReq.expected_amount ? 'PAID' : 'PARTIAL';
          },
          beforeWrites: (transaction) => {
            transaction.set(processedRef, markerData);
          },
          extraWrites: (transaction) => {
            transaction.update(reqRef, {
              paid_amount: newPaid,
              status: finalStatus,
            });
          },
        });
      } else {
        await runTransaction(db, async (transaction) => {
          const existingProcessed = await transaction.get(processedRef);
          if (existingProcessed.exists()) {
            throw new BankTxDuplicateError();
          }
          const reqSnap = await transaction.get(reqRef);
          const liveReq = reqSnap.exists() ? (reqSnap.data() as ContributionRequest) : matchedReq;
          newPaid = liveReq.paid_amount;
          finalStatus = newPaid >= liveReq.expected_amount ? 'PAID' : 'PARTIAL';
          transaction.set(processedRef, markerData);
          transaction.update(reqRef, {
            paid_amount: newPaid,
            status: finalStatus,
          });
        });
      }
    } catch (err) {
      if (err instanceof BankTxDuplicateError) {
        return { matched: false, duplicate: true, message: `Giao dịch này đã được ghi nhận trước đó (${cleanExtId}).` };
      }
      throw err;
    }

    return {
      matched: true,
      updatedRequest: { ...matchedReq, paid_amount: newPaid, status: finalStatus },
      message: `Đã tự động khớp mã [${matchedReq.reference_code}] và ghi nhận đóng quỹ.`,
    };
  }

  // Queue into UNMATCHED_INCOMING atomically with processed_bank_txs + audit_logs
  const id = generateId('unm');
  const item: UnmatchedIncoming = {
    id,
    workspace_id: params.workspace.id,
    external_tx_id: cleanExtId,
    provider: params.provider,
    amount: Math.max(1, Math.round(params.amount)),
    transfer_content: params.transferContent.trim().slice(0, 300),
    sender_name: params.senderName.trim().slice(0, 120) || 'Người chuyển ẩn danh',
    payment_account_id: params.paymentAccountId,
    status: 'UNMATCHED',
    allocated_at: '',
    created_at: now,
  };
  const unmatchedRef = doc(db, 'workspaces', params.workspace.id, 'unmatched_incoming', id);
  const auditDoc = buildAuditLog({
    workspaceId: params.workspace.id,
    actorMemberId: params.actor.id,
    actorName: params.actor.display_name,
    action: 'INGEST_UNMATCHED_BANK_TX',
    entityType: 'UNMATCHED_INCOMING',
    entityId: id,
    newSummary: `${params.provider} · ${item.amount} · "${item.transfer_content}"`,
  });

  const claimResult = await runTransaction(db, async (tx) => {
    const existingProcessed = await tx.get(processedRef);
    if (existingProcessed.exists()) {
      return 'DUPLICATE' as const;
    }
    tx.set(processedRef, markerData);
    tx.set(unmatchedRef, item);
    tx.set(auditLogRef(params.workspace.id, auditDoc.id), auditDoc);
    return 'CLAIMED' as const;
  });

  if (claimResult === 'DUPLICATE') {
    return { matched: false, duplicate: true, message: `Giao dịch này đã được ghi nhận trước đó (${cleanExtId}).` };
  }

  return {
    matched: false,
    createdUnmatched: item,
    message: `Chưa nhận diện được người gửi — đã chuyển sang mục Chờ phân loại để thủ quỹ chia cho thành viên.`,
  };
}

/**
 * 1-to-Many Treasurer Allocation for UNMATCHED_INCOMING bank transfers
 */
export async function allocateUnmatchedIncoming(params: {
  workspace: Workspace;
  cycle: Cycle;
  item: UnmatchedIncoming;
  fundId: string;
  allocations: Array<{ member_id: string; amount: number; request_id?: string }>;
  contributionRequests: ContributionRequest[];
  actor: WorkspaceMember;
}): Promise<void> {
  if (params.workspace.archived) {
    throw new Error('Quỹ đã lưu trữ nên không thể phân bổ sao kê ngân hàng.');
  }
  const actorRole = getEffectiveWorkspaceRole(params.workspace, params.actor);
  if (actorRole !== 'OWNER' && actorRole !== 'ADMIN') {
    throw new Error('Chỉ Chủ quỹ hoặc Quản trị viên mới có quyền phân bổ sao kê chưa khớp.');
  }
  if (params.cycle.status !== 'OPEN') {
    throw new Error(`Kỳ quỹ "${params.cycle.name}" không ở trạng thái Đang mở để ghi nhận phân bổ.`);
  }
  const sum = params.allocations.reduce((s, a) => s + Math.round(a.amount), 0);
  if (sum !== params.item.amount) {
    throw new Error(`Tổng phân bổ (${sum}) phải bằng đúng số tiền giao dịch ngân hàng (${params.item.amount}).`);
  }
  const validAllocations = params.allocations
    .map((a) => ({ ...a, cleanAmt: Math.round(a.amount) }))
    .filter((a) => a.cleanAmt > 0);
  if (validAllocations.length === 0) {
    throw new Error('Chưa có dòng phân bổ hợp lệ.');
  }

  const unmatchedRef = doc(db, 'workspaces', params.workspace.id, 'unmatched_incoming', params.item.id);
  const reqPatches = new Map<
    string,
    { ref: ReturnType<typeof doc>; paid_amount: number; status: ContributionRequest['status'] }
  >();

  await commitLedgerEntries({
    workspace: params.workspace,
    entries: validAllocations.map((alloc) => ({
      workspace: params.workspace,
      cycle: params.cycle,
      actorMember: params.actor,
      txType: 'CONTRIBUTION' as const,
      title: `Phân bổ sao kê ${params.item.provider}: ${params.item.sender_name}`,
      notes: `${alloc.request_id ? `[CONTRIB_REQ:${alloc.request_id}] ` : ''}Ref ngân hàng ${params.item.external_tx_id} · "${params.item.transfer_content}"`,
      payerMemberId: alloc.member_id,
      fundId: params.fundId,
      paymentAccountId: params.item.payment_account_id,
      originalAmount: alloc.cleanAmt,
      originalCurrency: params.workspace.base_currency,
      exchangeRate: 1,
      baseAmount: alloc.cleanAmt,
      splitMode: 'NONE' as const,
      splits: [],
      forceApproved: true,
    })),
    guard: async (transaction) => {
      const unmatchedSnap = await transaction.get(unmatchedRef);
      if (!unmatchedSnap.exists() || (unmatchedSnap.data() as UnmatchedIncoming).status !== 'UNMATCHED') {
        throw new LedgerGuardError('Khoản chuyển khoản này đã được phân bổ trước đó.');
      }

      const uniqueReqIds = Array.from(
        new Set(validAllocations.map((a) => a.request_id).filter((id): id is string => Boolean(id))),
      );
      const liveReqs = new Map<string, { ref: ReturnType<typeof doc>; data: ContributionRequest }>();
      for (const reqId of uniqueReqIds) {
        const ref = doc(db, 'workspaces', params.workspace.id, 'contribution_requests', reqId);
        const snap = await transaction.get(ref);
        if (!snap.exists()) {
          throw new LedgerGuardError('Không tìm thấy yêu cầu đóng quỹ được chọn để phân bổ.');
        }
        liveReqs.set(reqId, { ref, data: snap.data() as ContributionRequest });
      }

      for (const alloc of validAllocations) {
        if (!alloc.request_id) continue;
        const entry = liveReqs.get(alloc.request_id);
        if (!entry) continue;
        const existingPatch = reqPatches.get(alloc.request_id);
        const basePaid = existingPatch ? existingPatch.paid_amount : entry.data.paid_amount;
        const nextPaid = basePaid + alloc.cleanAmt;
        reqPatches.set(alloc.request_id, {
          ref: entry.ref,
          paid_amount: nextPaid,
          status: nextPaid >= entry.data.expected_amount ? 'PAID' : 'PARTIAL',
        });
      }
    },
    extraWrites: (transaction) => {
      for (const patch of reqPatches.values()) {
        transaction.update(patch.ref, {
          paid_amount: patch.paid_amount,
          status: patch.status,
        });
      }
      transaction.update(unmatchedRef, {
        status: 'ALLOCATED',
        allocated_at: nowIso(),
      });
    },
  });
}

