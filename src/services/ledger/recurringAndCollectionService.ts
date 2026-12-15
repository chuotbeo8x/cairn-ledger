import {
  deleteDoc,
  doc,
  runTransaction,
  setDoc,
  updateDoc,
  writeBatch,
} from "../../lib/dataStore.ts";
import { db, handleFirestoreError, OperationType } from "../../lib/firebase.ts";
import {
  ContributionKind,
  ContributionRequest,
  Cycle,
  LedgerTransaction,
  RecurringCadence,
  RecurringRule,
  RecurringRuleKind,
  SplitMode,
  SYSTEM_POOL_ID,
  TransactionSplit,
  UnmatchedIncoming,
  WebhookProvider,
  Workspace,
  WorkspaceMember,
} from "../../types/ledger.ts";
import {
  calculateSplits,
  computeNextRunDate,
  generateId,
  getEffectiveWorkspaceRole,
  getLocalTodayIso,
  matchesReferenceCodeToken,
} from "../../core/ledgerMath.ts";
import {
  appendAuditLog,
  auditLogRef,
  BatchOp,
  buildAuditLog,
  commitBatchOperations,
  nowIso,
} from "./shared.ts";
import { commitLedgerEntries, LedgerGuardError, postLedgerTransaction } from "./transactionService.ts";

// ==========================================
// RECURRING RULES (THU / CHI ĐỊNH KỲ)
// ==========================================

export async function createRecurringRule(params: {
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
  const id = generateId('rec');
  const rule: RecurringRule = {
    id,
    workspace_id: params.workspaceId,
    rule_kind: params.ruleKind,
    title: params.title.trim().slice(0, 160),
    tx_type: params.ruleKind === 'CONTRIBUTION_CALL' ? 'CONTRIBUTION' : 'EXPENSE',
    amount: Math.max(1, Math.round(params.amount)),
    currency: params.currency || 'VND',
    fund_id: params.fundId,
    payment_account_id: params.paymentAccountId,
    payer_member_id: params.payerMemberId || SYSTEM_POOL_ID,
    split_mode: params.splitMode,
    cadence: params.cadence,
    day_of_period: Math.min(31, Math.max(1, Math.round(params.dayOfPeriod))),
    next_run_at: params.nextRunAt || getLocalTodayIso(),
    last_run_at: '',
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
  workspaceId: string;
  rule: RecurringRule;
  title: string;
  amount: number;
  cadence: RecurringCadence;
  dayOfPeriod: number;
  nextRunAt: string;
  actor: WorkspaceMember;
}): Promise<void> {
  const cleanTitle = params.title.trim().slice(0, 160);
  const cleanAmount = Math.max(1, Math.round(Number(params.amount) || 0));
  const cleanDay = Math.min(31, Math.max(1, Math.round(Number(params.dayOfPeriod) || 1)));
  if (!cleanTitle) throw new Error('Tiêu đề lịch định kỳ không được để trống.');
  const path = `workspaces/${params.workspaceId}/recurring_rules/${params.rule.id}`;
  try {
    await updateDoc(doc(db, 'workspaces', params.workspaceId, 'recurring_rules', params.rule.id), {
      title: cleanTitle,
      amount: cleanAmount,
      cadence: params.cadence,
      day_of_period: cleanDay,
      next_run_at: params.nextRunAt.slice(0, 32),
    });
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

export async function toggleRecurringRule(workspaceId: string, rule: RecurringRule, actor: WorkspaceMember): Promise<void> {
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

export async function deleteRecurringRule(workspaceId: string, rule: RecurringRule, actor: WorkspaceMember): Promise<void> {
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
 * - CONTRIBUTION_CALL: generates ContributionRequests for every active member (multiplied by default_weight if WEIGHTED)
 * - FIXED_EXPENSE: posts an EXPENSE transaction (respecting workspace approval_required workflow)
 */
export async function executeRecurringRule(params: {
  workspace: Workspace;
  cycle: Cycle;
  rule: RecurringRule;
  members: WorkspaceMember[];
  actor: WorkspaceMember;
}): Promise<{ createdCount: number; summary: string }> {
  if (params.cycle.status !== 'OPEN') {
    throw new Error('Chỉ có thể kích hoạt lịch định kỳ vào kỳ quỹ đang mở.');
  }
  const activeMembers = params.members.filter((m) => m.status === 'ACTIVE');
  const today = getLocalTodayIso();
  const nextRun = computeNextRunDate(today, params.rule.cadence, params.rule.day_of_period);

  if (params.rule.rule_kind === 'CONTRIBUTION_CALL') {
    // PERSONAL recurring income or ORGANIZATION direct budget inflow -> post CONTRIBUTION directly
    if (
      params.workspace.mode === 'PERSONAL' ||
      (params.workspace.mode === 'ORGANIZATION' && params.rule.split_mode === 'NONE')
    ) {
      const inflowPayerId =
        params.workspace.mode === 'ORGANIZATION'
          ? SYSTEM_POOL_ID
          : params.actor.id || activeMembers[0]?.id || SYSTEM_POOL_ID;

      await postLedgerTransaction({
        workspace: params.workspace,
        cycle: params.cycle,
        actorMember: params.actor,
        txType: 'CONTRIBUTION',
        title: `${params.rule.title} (Định kỳ ${today})`,
        notes: `Tự động ghi từ lịch định kỳ "${params.rule.title}"`,
        payerMemberId: inflowPayerId,
        fundId: params.rule.fund_id,
        paymentAccountId: params.rule.payment_account_id,
        originalAmount: params.rule.amount,
        originalCurrency: params.rule.currency || params.workspace.base_currency,
        exchangeRate: 1,
        baseAmount: params.rule.amount,
        splitMode: 'NONE',
        splits: [],
        occurredAt: today,
      });

      await updateDoc(doc(db, 'workspaces', params.workspace.id, 'recurring_rules', params.rule.id), {
        last_run_at: today,
        next_run_at: nextRun,
      });

      return {
        createdCount: 1,
        summary:
          params.workspace.mode === 'PERSONAL'
            ? `Đã ghi nhận khoản thu nhập định kỳ "${params.rule.title}".`
            : `Đã ghi nhận khoản nạp ngân sách định kỳ "${params.rule.title}".`,
      };
    }

    const ops: BatchOp[] = [];
    let idx = 1;
    for (const m of activeMembers) {
      const reqId = generateId('creq');
      const mult = params.rule.split_mode === 'WEIGHTED' ? m.default_weight : 1;
      const expected = Math.round(params.rule.amount * mult);
      const refCode = `${params.cycle.code} M${String(idx).padStart(2, '0')}`;
      idx++;
      const req: ContributionRequest = {
        id: reqId,
        workspace_id: params.workspace.id,
        cycle_id: params.cycle.id,
        member_id: m.id,
        fund_id: params.rule.fund_id,
        kind: 'FIXED_QUOTA',
        title: `${params.rule.title} (${today})`,
        reference_code: refCode,
        expected_amount: expected,
        paid_amount: 0,
        prepaid_credit_applied: 0,
        opening_debt_added: 0,
        status: 'UNPAID',
        due_date: nextRun,
        created_at: nowIso(),
      };
      ops.push({
        type: 'set',
        ref: doc(db, 'workspaces', params.workspace.id, 'contribution_requests', reqId),
        data: req as unknown as Record<string, unknown>,
      });
    }
    ops.push({
      type: 'update',
      ref: doc(db, 'workspaces', params.workspace.id, 'recurring_rules', params.rule.id),
      data: {
        last_run_at: today,
        next_run_at: nextRun,
      },
    });
    await commitBatchOperations(ops, 400);

    await appendAuditLog({
      workspaceId: params.workspace.id,
      actorMemberId: params.actor.id,
      actorName: params.actor.display_name,
      action: 'RUN_RECURRING_CONTRIBUTION',
      entityType: 'RECURRING_RULE',
      entityId: params.rule.id,
      newSummary: `Sinh ${activeMembers.length} yêu cầu thu quỹ cho "${params.rule.title}"`,
    });
    return {
      createdCount: activeMembers.length,
      summary: `Đã tạo ${activeMembers.length} yêu cầu đóng quỹ cho kỳ ${params.cycle.name}.`,
    };
  }

  // FIXED_EXPENSE
  let effectiveSplitMode: SplitMode = 'NONE';
  let effectiveSplits: TransactionSplit[] = [];

  if (params.workspace.mode === 'ORGANIZATION') {
    // Organization fixed expenses are paid from shared pool without member splitting
    effectiveSplitMode = 'NONE';
    effectiveSplits = [];
  } else if (params.workspace.mode === 'PERSONAL') {
    // Personal fixed expenses assign silently to owner to keep pool/net invariant at 0
    const ownerId = params.actor.id || activeMembers[0]?.id;
    effectiveSplitMode = ownerId ? 'EQUAL' : 'NONE';
    effectiveSplits = ownerId ? [{ member_id: ownerId, weight: 1, amount: params.rule.amount }] : [];
  } else {
    const beneficiaries = activeMembers.map((m) => ({
      member_id: m.id,
      weight: params.rule.split_mode === 'WEIGHTED' ? m.default_weight : 1,
    }));
    effectiveSplitMode = params.rule.split_mode === 'NONE' ? 'EQUAL' : params.rule.split_mode;
    const splitRes = calculateSplits({
      baseAmount: params.rule.amount,
      mode: effectiveSplitMode,
      payerMemberId: params.rule.payer_member_id,
      beneficiaries,
    });
    effectiveSplits = splitRes.splits;
  }

  await postLedgerTransaction({
    workspace: params.workspace,
    cycle: params.cycle,
    actorMember: params.actor,
    txType: 'EXPENSE',
    title: `${params.rule.title} (Định kỳ ${today})`,
    notes: `Tự động ghi từ lịch định kỳ "${params.rule.title}"`,
    payerMemberId: params.rule.payer_member_id || SYSTEM_POOL_ID,
    fundId: params.rule.fund_id,
    paymentAccountId: params.rule.payment_account_id,
    originalAmount: params.rule.amount,
    originalCurrency: params.rule.currency || params.workspace.base_currency,
    exchangeRate: 1,
    baseAmount: params.rule.amount,
    splitMode: effectiveSplitMode,
    splits: effectiveSplits,
    occurredAt: today,
  });

  await updateDoc(doc(db, 'workspaces', params.workspace.id, 'recurring_rules', params.rule.id), {
    last_run_at: today,
    next_run_at: nextRun,
  });

  return {
    createdCount: 1,
    summary: `Đã ghi nhận khoản chi định kỳ "${params.rule.title}".`,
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
  actor: WorkspaceMember;
}): Promise<number> {
  const activeMembers = params.members.filter((m) => m.status === 'ACTIVE');
  const ops: BatchOp[] = [];
  const now = nowIso();
  const todayLocal = getLocalTodayIso();
  let idx = 1;
  for (const m of activeMembers) {
    const reqId = generateId('creq');
    const amount = params.multiplyByWeight
      ? Math.round(params.baseQuotaAmount * m.default_weight)
      : Math.round(params.baseQuotaAmount);
    const refCode = `${params.cycle.code} M${String(idx).padStart(2, '0')}`;
    idx++;
    const req: ContributionRequest = {
      id: reqId,
      workspace_id: params.workspace.id,
      cycle_id: params.cycle.id,
      member_id: m.id,
      fund_id: params.fundId,
      kind: params.kind,
      title: params.title.trim().slice(0, 160),
      reference_code: refCode,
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
  }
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
  const reqRef = doc(db, 'workspaces', params.workspace.id, 'contribution_requests', params.req.id);
  if (params.newStatus === 'VERIFYING') {
    await updateDoc(reqRef, { status: 'VERIFYING' });
    return { ...params.req, status: 'VERIFYING' };
  }

  const remaining = Math.max(0, params.req.expected_amount - params.req.paid_amount);
  const delta = params.paidDelta !== undefined ? Math.max(0, Math.round(params.paidDelta)) : remaining;
  if (delta <= 0) {
    const newPaid = params.req.paid_amount;
    const finalStatus: ContributionRequest['status'] =
      newPaid >= params.req.expected_amount ? 'PAID' : 'PARTIAL';
    await updateDoc(reqRef, {
      paid_amount: newPaid,
      status: finalStatus,
    });
    return { ...params.req, paid_amount: newPaid, status: finalStatus };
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
      const liveReq = reqSnap.exists() ? (reqSnap.data() as ContributionRequest) : params.req;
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
): Promise<number> {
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
  const paidByRequestId = new Map<string, number>();
  for (const r of params.contributionRequests) {
    paidByRequestId.set(r.id, r.paid_amount);
  }
  for (const alloc of params.allocations) {
    const cleanAmt = Math.round(alloc.amount);
    if (cleanAmt <= 0) continue;
    await postLedgerTransaction({
      workspace: params.workspace,
      cycle: params.cycle,
      actorMember: params.actor,
      txType: 'CONTRIBUTION',
      title: `Phân bổ sao kê ${params.item.provider}: ${params.item.sender_name}`,
      notes: `Ref ngân hàng ${params.item.external_tx_id} · "${params.item.transfer_content}"`,
      payerMemberId: alloc.member_id,
      fundId: params.fundId,
      paymentAccountId: params.item.payment_account_id,
      originalAmount: cleanAmt,
      originalCurrency: params.workspace.base_currency,
      exchangeRate: 1,
      baseAmount: cleanAmt,
      splitMode: 'NONE',
      splits: [],
      forceApproved: true,
    });
    if (alloc.request_id) {
      const req = params.contributionRequests.find((r) => r.id === alloc.request_id);
      if (req) {
        const currentPaid = paidByRequestId.get(req.id) ?? req.paid_amount;
        const newPaid = currentPaid + cleanAmt;
        paidByRequestId.set(req.id, newPaid);
        await updateDoc(doc(db, 'workspaces', params.workspace.id, 'contribution_requests', req.id), {
          paid_amount: newPaid,
          status: newPaid >= req.expected_amount ? 'PAID' : 'PARTIAL',
        });
      }
    }
  }
  await updateDoc(doc(db, 'workspaces', params.workspace.id, 'unmatched_incoming', params.item.id), {
    status: 'ALLOCATED',
    allocated_at: nowIso(),
  });
}

