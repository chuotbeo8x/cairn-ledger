import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  runTransaction,
  query,
  setDoc,
  updateDoc,
  where,
} from "../../lib/dataStore.ts";
import { DEFAULT_CYCLE_PRIVACY_MASKED } from "../../core/publicPrivacy.ts";
import { describeRolloverBlocker, findRolloverBlockers, willCarryMemberBalance } from "../../core/rolloverGuards.ts";
import { db, handleFirestoreError, OperationType } from "../../lib/firebase.ts";
import {
  BillingMode,
  ContributionRequest,
  Cycle,
  LedgerTransaction,
  OverdueDebt,
  RolloverMode,
  SettlementAlgorithm,
  SettlementItem,
  SettlementMode,
  SYSTEM_POOL_ID,
  TransactionSplit,
  Workspace,
  WorkspaceMember,
} from "../../types/ledger.ts";
import {
  computeCycleMetrics,
  computeSettlementPlan,
  generateCycleCodeFromName,
  generateId,
  generateToken,
  getLocalTodayIso,
  getSystemKind,
  selectCarryableContributionRequests,
} from "../../core/ledgerMath.ts";
import {
  appendAuditLog,
  auditLogRef,
  BatchOp,
  buildAuditLog,
  commitBatchOperations,
  nowIso,
} from "./shared.ts";
import { buildCycleSummarySnapshot, fetchCycleTransactionsOnce } from "./subscriptionService.ts";
import {
  commitLedgerEntries,
  LedgerGuardError,
  PostLedgerTransactionParams,
  postLedgerTransaction,
} from "./transactionService.ts";

// ==========================================
// CYCLE LIFECYCLE, SETTLEMENT & ROLLOVER
// ==========================================

interface NewCycleInput {
  workspace: Workspace;
  name: string;
  code: string;
  settlementMode: SettlementMode;
  rolloverMode: RolloverMode;
  openingPoolBalance?: number;
  sourceCycleId?: string;
}

/** Dựng tài liệu kỳ quỹ mới (dùng chung cho mở kỳ thủ công và kết chuyển kỳ). */
function buildNewCycleDoc(params: NewCycleInput, id: string): Cycle {
  return {
    id,
    workspace_id: params.workspace.id,
    name: params.name.trim().slice(0, 120),
    code:
      params.code.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 24) ||
      generateCycleCodeFromName(params.name),
    status: 'OPEN',
    settlement_mode: params.settlementMode,
    rollover_mode: params.rolloverMode,
    public_token: generateToken(16),
    privacy_masked: DEFAULT_CYCLE_PRIVACY_MASKED,
    opening_pool_balance: Math.round(params.openingPoolBalance ?? 0),
    source_cycle_id: params.sourceCycleId || '',
    start_date: getLocalTodayIso(),
    end_date: '',
    closed_at: '',
    created_at: nowIso(),
  };
}

async function appendCreateCycleAudit(workspaceId: string, cycle: Cycle, actor: WorkspaceMember): Promise<void> {
  await appendAuditLog({
    workspaceId,
    actorMemberId: actor.id,
    actorName: actor.display_name,
    action: 'CREATE_CYCLE',
    entityType: 'CYCLE',
    entityId: cycle.id,
    newSummary: `${cycle.name} (${cycle.code}) · Opening Pool=${cycle.opening_pool_balance}`,
  });
}

async function resolveWorkspaceContributionRequests(
  workspaceId: string,
  provided?: ContributionRequest[],
): Promise<ContributionRequest[]> {
  if (provided) return provided;
  const snap = await getDocs(
    query(
      collection(db, 'workspaces', workspaceId, 'contribution_requests'),
      where('workspace_id', '==', workspaceId),
    ),
  );
  return snap.docs.map((d) => d.data() as ContributionRequest);
}

function assertActiveWorkspaceForCycle(workspace?: Pick<Workspace, 'archived'>): void {
  if (workspace?.archived) {
    throw new Error('Quỹ đã lưu trữ nên không thể thay đổi kỳ quỹ hoặc quyết toán.');
  }
}

export async function createNewCycle(params: NewCycleInput & { actor: WorkspaceMember }): Promise<Cycle> {
  assertActiveWorkspaceForCycle(params.workspace);
  // Luôn kiểm tra: kết chuyển kỳ đã có đường ghi riêng (executeInterCycleRollover) nên không cần bỏ qua bước này.
  const existingCyclesSnap = await getDocs(
    query(collection(db, 'workspaces', params.workspace.id, 'cycles'), where('workspace_id', '==', params.workspace.id)),
  );
  const hasActiveCycle = existingCyclesSnap.docs.some((d) => {
    const st = (d.data() as Cycle).status;
    return st === 'OPEN' || st === 'SETTLING';
  });
  if (hasActiveCycle) {
    throw new Error(
      'Đang có kỳ quỹ chưa khóa sổ. Vui lòng chốt sổ hoặc chuyển kỳ hiện tại trước khi mở kỳ mới.',
    );
  }
  const cycle = buildNewCycleDoc(params, generateId('cyc'));
  await setDoc(doc(db, 'workspaces', params.workspace.id, 'cycles', cycle.id), cycle);
  await appendCreateCycleAudit(params.workspace.id, cycle, params.actor);
  // Mọi kỳ cũ đều đã khóa: phiếu thu quỹ còn nợ (ví dụ do "chỉ khóa sổ" không kết chuyển) được chuyển sang kỳ mới.
  if (params.workspace.mode === 'GROUP') {
    try {
      const carry = selectCarryableContributionRequests(
        await resolveWorkspaceContributionRequests(params.workspace.id),
        cycle.id,
      );
      if (carry.length > 0) {
        await commitBatchOperations(
          carry.map((req) => ({
            type: 'update' as const,
            ref: doc(db, 'workspaces', params.workspace.id, 'contribution_requests', req.id),
            data: { cycle_id: cycle.id, carried_from_cycle_id: req.carried_from_cycle_id || req.cycle_id },
          })),
          400,
        );
        await appendAuditLog({
          workspaceId: params.workspace.id,
          actorMemberId: params.actor.id,
          actorName: params.actor.display_name,
          action: 'CARRY_CONTRIBUTION_REQUESTS',
          entityType: 'CYCLE',
          entityId: cycle.id,
          newSummary: `Chuyển ${carry.length} phiếu thu quỹ còn nợ sang ${cycle.name}`,
        });
      }
    } catch (err) {
      console.warn('Không chuyển được phiếu thu quỹ còn nợ sang kỳ mới', err);
    }
  }
  return cycle;
}

export async function updateCycleDetails(params: {
  workspaceId: string;
  workspace?: Pick<Workspace, 'archived'>;
  cycle: Cycle;
  name: string;
  settlementMode: SettlementMode;
  rolloverMode: RolloverMode;
  endDate: string;
  actor: WorkspaceMember;
}): Promise<void> {
  assertActiveWorkspaceForCycle(params.workspace);
  if (params.cycle.status === 'CLOSED') {
    throw new Error('Kỳ quỹ đã khóa sổ không thể chỉnh sửa.');
  }
  const cleanName = params.name.trim().slice(0, 120);
  if (!cleanName) throw new Error('Tên kỳ quỹ không được để trống.');
  const path = `workspaces/${params.workspaceId}/cycles/${params.cycle.id}`;
  try {
    await updateDoc(doc(db, 'workspaces', params.workspaceId, 'cycles', params.cycle.id), {
      name: cleanName,
      settlement_mode: params.settlementMode,
      rollover_mode: params.rolloverMode,
      end_date: params.endDate.trim().slice(0, 32),
    });
    await appendAuditLog({
      workspaceId: params.workspaceId,
      actorMemberId: params.actor.id,
      actorName: params.actor.display_name,
      action: 'UPDATE_CYCLE',
      entityType: 'CYCLE',
      entityId: params.cycle.id,
      oldSummary: params.cycle.name,
      newSummary: `${cleanName} (${params.settlementMode} / ${params.rolloverMode})`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

async function collectPendingSettlementDeleteOps(
  workspaceId: string,
  cycleId: string,
): Promise<BatchOp[]> {
  // Query by workspace_id to satisfy firestore.rules `allow list: resource.data.workspace_id == workspaceId`.
  const existingSnap = await getDocs(
    query(
      collection(db, 'workspaces', workspaceId, 'settlement_items'),
      where('workspace_id', '==', workspaceId),
    ),
  );
  const ops: BatchOp[] = [];
  existingSnap.docs.forEach((d) => {
    const existing = d.data() as SettlementItem;
    if (existing.cycle_id === cycleId && existing.status === 'PENDING') {
      ops.push({ type: 'delete', ref: d.ref });
    }
  });
  return ops;
}

export async function transitionCycleState(params: {
  workspace: Workspace;
  cycle: Cycle;
  targetStatus: 'OPEN' | 'SETTLING' | 'CLOSED';
  billingMode?: BillingMode;
  algorithm?: SettlementAlgorithm;
  collectDebtsOnly?: boolean;
  members?: WorkspaceMember[];
  transactions?: LedgerTransaction[];
  actor: WorkspaceMember;
}): Promise<void> {
  assertActiveWorkspaceForCycle(params.workspace);
  const cycleRef = doc(db, 'workspaces', params.workspace.id, 'cycles', params.cycle.id);
  const now = nowIso();

  if (params.targetStatus === 'SETTLING' && params.members && params.transactions) {
    const metrics = computeCycleMetrics(params.cycle, params.members, params.transactions);
    const plan = computeSettlementPlan({
      positions: metrics.member_positions,
      poolBalance: metrics.pool_balance,
      algorithm: params.algorithm || (params.cycle.settlement_mode === 'P2P_ONLY' ? 'P2P_MIN_TRANSFERS' : 'POOL_SETTLEMENT'),
      billingMode: params.billingMode || 'SEPARATE',
      members: params.members,
      collectDebtsOnly: params.collectDebtsOnly,
    });

    // Remove any stale PENDING settlement items for this cycle so re-opening & re-settling never duplicates them.
    const ops: BatchOp[] = await collectPendingSettlementDeleteOps(
      params.workspace.id,
      params.cycle.id,
    );
    ops.push({ type: 'update', ref: cycleRef, data: { status: 'SETTLING' } });
    plan.forEach((tr, idx) => {
      const sid = generateId('stl');
      const item: SettlementItem = {
        id: sid,
        workspace_id: params.workspace.id,
        cycle_id: params.cycle.id,
        from_member_id: tr.from_member_id,
        to_member_id: tr.to_member_id,
        amount: tr.amount,
        billing_mode: tr.billing_mode,
        algorithm: tr.algorithm,
        status: 'PENDING',
        reference_code: `${params.cycle.code} QT${String(idx + 1).padStart(2, '0')}`,
        paid_at: '',
        created_at: now,
      };
      ops.push({
        type: 'set',
        ref: doc(db, 'workspaces', params.workspace.id, 'settlement_items', sid),
        data: item as unknown as Record<string, unknown>,
      });
    });
    await commitBatchOperations(ops, 400);
  } else if (params.targetStatus === 'OPEN') {
    const ops: BatchOp[] = await collectPendingSettlementDeleteOps(
      params.workspace.id,
      params.cycle.id,
    );
    ops.push({ type: 'update', ref: cycleRef, data: { status: 'OPEN' } });
    await commitBatchOperations(ops, 400);
  } else if (params.targetStatus === 'CLOSED') {
    const txsForSummary =
      params.transactions ?? (await fetchCycleTransactionsOnce(params.workspace.id, params.cycle.id, false));
    const closedSummary = buildCycleSummarySnapshot(
      params.cycle,
      params.members ?? [],
      txsForSummary,
    );
    const closeData: Record<string, unknown> = {
      status: 'CLOSED',
      closed_at: now,
      end_date: getLocalTodayIso(),
      closed_summary: closedSummary,
    };
    if (params.cycle.status === 'OPEN') {
      const ops: BatchOp[] = await collectPendingSettlementDeleteOps(
        params.workspace.id,
        params.cycle.id,
      );
      ops.push({ type: 'update', ref: cycleRef, data: closeData });
      await commitBatchOperations(ops, 400);
    } else {
      await updateDoc(cycleRef, closeData);
    }
  }

  await appendAuditLog({
    workspaceId: params.workspace.id,
    actorMemberId: params.actor.id,
    actorName: params.actor.display_name,
    action: `CYCLE_${params.targetStatus}`,
    entityType: 'CYCLE',
    entityId: params.cycle.id,
    oldSummary: `status=${params.cycle.status}`,
    newSummary: `status=${params.targetStatus}`,
  });
}

/** Chỉ tin mã [STL:...] trong ghi chú của bút toán do hệ thống tạo, không tin chữ người dùng tự gõ. */
function isSystemTx(tx: LedgerTransaction): boolean {
  return getSystemKind(tx) !== '';
}

export function settlementItemHasLedgerEntry(
  item: SettlementItem,
  transactions: LedgerTransaction[],
): boolean {
  const stlMarker = `[STL:${item.id}]`;
  const refMarker = item.reference_code ? `(${item.reference_code})` : '';
  return transactions.some(
    (tx) =>
      tx.status !== 'REJECTED' &&
      ((isSystemTx(tx) && tx.notes.includes(stlMarker)) ||
        (tx.cycle_id === item.cycle_id && Boolean(refMarker) && tx.notes.includes(refMarker))),
  );
}

/**
 * Returns active APPROVED transactions created via "Sync Ledger" ([STL:<item.id>])
 * that have not yet been reversed by a linked counter-entry.
 */
export function findActiveSettlementSyncTransactions(
  item: SettlementItem,
  transactions: LedgerTransaction[],
): LedgerTransaction[] {
  const stlMarker = `[STL:${item.id}]`;
  const reversedIds = new Set<string>();
  for (const tx of transactions) {
    if (tx.status !== 'REJECTED' && tx.parent_transaction_id) {
      reversedIds.add(tx.parent_transaction_id);
    }
  }
  return transactions.filter(
    (tx) =>
      tx.status === 'APPROVED' &&
      isSystemTx(tx) &&
      tx.notes.includes(stlMarker) &&
      !reversedIds.has(tx.id),
  );
}

export function hasReversedSettlementSync(
  item: SettlementItem,
  transactions: LedgerTransaction[],
): boolean {
  const stlMarker = `[STL:${item.id}]`;
  const undoMarker = `[UNDO_STL:${item.id}]`;
  if (transactions.some((tx) => tx.status !== 'REJECTED' && isSystemTx(tx) && tx.notes.includes(undoMarker))) {
    return true;
  }
  const hasAnyStl = transactions.some(
    (tx) => tx.status !== 'REJECTED' && isSystemTx(tx) && tx.notes.includes(stlMarker),
  );
  return hasAnyStl && findActiveSettlementSyncTransactions(item, transactions).length === 0;
}

/** Các bút toán ghi sổ cho một lệnh quyết toán (chưa ghi). Dùng chung cho xác nhận đã trả và đồng bộ sổ. */
function buildSettlementLedgerEntries(params: {
  workspace: Workspace;
  cycle: Cycle;
  item: SettlementItem;
  members: WorkspaceMember[];
  defaultFundId: string;
  defaultAccountId: string;
  actor: WorkspaceMember;
}): PostLedgerTransactionParams[] {
  const { workspace, cycle, item, members, defaultFundId, defaultAccountId, actor } = params;
  if (item.amount <= 0) return [];

  const memberName = (id: string) =>
    members.find((m) => m.id === id)?.display_name || id;
  const marker = `${item.reference_code ? `(${item.reference_code}) ` : ''}[STL:${item.id}]`;

  if (item.to_member_id === SYSTEM_POOL_ID) {
    // Member pays debt into Shared Pool -> CONTRIBUTION
    return [{
      workspace,
      cycle,
      actorMember: actor,
      txType: 'CONTRIBUTION',
      title: `Thu quyết toán: ${memberName(item.from_member_id)} ➔ Quỹ chung`,
      notes: `Xác nhận lệnh quyết toán ${marker}`,
      payerMemberId: item.from_member_id,
      fundId: defaultFundId,
      paymentAccountId: defaultAccountId,
      originalAmount: item.amount,
      originalCurrency: workspace.base_currency,
      exchangeRate: 1,
      baseAmount: item.amount,
      splitMode: 'NONE',
      splits: [],
      systemKind: 'SETTLEMENT_COLLECT',
      forceApproved: true,
      allowSettling: true,
    }];
  } else if (item.from_member_id === SYSTEM_POOL_ID) {
    // Shared Pool pays out surplus to Member -> paired CARRY_OVER_OUT + CARRY_OVER_IN adjustment
    const toName = memberName(item.to_member_id);
    // Hai bút toán đi cặp phải ghi cùng lúc, nếu không quỹ đã chi mà công nợ chưa giảm.
    const payoutEntry: PostLedgerTransactionParams = {
      workspace,
      cycle,
      actorMember: actor,
      txType: 'TRANSFER',
      title: `Chi quyết toán từ Quỹ ➔ ${toName}`,
      notes: `Xác nhận chi quyết toán ${marker}`,
      payerMemberId: SYSTEM_POOL_ID,
      fundId: defaultFundId,
      paymentAccountId: defaultAccountId,
      originalAmount: item.amount,
      originalCurrency: workspace.base_currency,
      exchangeRate: 1,
      baseAmount: item.amount,
      splitMode: 'NONE',
      splits: [],
      transferTag: 'CARRY_OVER_OUT',
      systemKind: 'SETTLEMENT_PAYOUT',
      forceApproved: true,
      allowSettling: true,
    };
    const adjustEntry: PostLedgerTransactionParams = {
      workspace,
      cycle,
      actorMember: actor,
      txType: 'TRANSFER',
      title: `Điều chỉnh công nợ nhận chi quyết toán: ${toName}`,
      notes: `Điều chỉnh nhận chi quyết toán ${marker}`,
      payerMemberId: SYSTEM_POOL_ID,
      fundId: defaultFundId,
      paymentAccountId: defaultAccountId,
      originalAmount: item.amount,
      originalCurrency: workspace.base_currency,
      exchangeRate: 1,
      baseAmount: item.amount,
      splitMode: 'EXACT_AMOUNT',
      splits: [{ member_id: item.to_member_id, weight: 1, amount: -item.amount }],
      transferTag: 'CARRY_OVER_IN',
      systemKind: 'SETTLEMENT_PAYOUT_ADJUST',
      forceApproved: true,
      allowSettling: true,
    };
    return [payoutEntry, adjustEntry];
  }
  // Direct P2P transfer between two members
  {
    const fromName = memberName(item.from_member_id);
    const toName = memberName(item.to_member_id);
    return [{
      workspace,
      cycle,
      actorMember: actor,
      txType: 'TRANSFER',
      title: `Thanh toán quyết toán: ${fromName} ➔ ${toName}`,
      notes: `Quyết toán P2P ${marker}`,
      payerMemberId: item.from_member_id,
      fundId: defaultFundId,
      paymentAccountId: defaultAccountId,
      originalAmount: item.amount,
      originalCurrency: workspace.base_currency,
      exchangeRate: 1,
      baseAmount: item.amount,
      splitMode: 'EXACT_AMOUNT',
      splits: [
        { member_id: item.from_member_id, weight: 1, amount: item.amount },
        { member_id: item.to_member_id, weight: 1, amount: -item.amount },
      ],
      transferTag: 'CARRY_OVER_IN',
      systemKind: 'SETTLEMENT_P2P',
      forceApproved: true,
      allowSettling: true,
    }];
  }
}

async function postSettlementLedgerEntries(params: Parameters<typeof buildSettlementLedgerEntries>[0]): Promise<void> {
  const entries = buildSettlementLedgerEntries(params);
  if (entries.length === 0) return;
  await commitLedgerEntries({ workspace: params.workspace, entries });
}

export async function confirmSettlementItemPaid(
  workspaceId: string,
  item: SettlementItem,
  actor: WorkspaceMember,
  ctx?: {
    workspace: Workspace;
    cycle: Cycle;
    members: WorkspaceMember[];
    transactions: LedgerTransaction[];
    defaultFundId: string;
    defaultAccountId: string;
  },
): Promise<void> {
  assertActiveWorkspaceForCycle(ctx?.workspace);
  if (item.status === 'PAID') return;
  const itemRef = doc(db, 'workspaces', workspaceId, 'settlement_items', item.id);
  const alreadyPaidMessage = 'Lệnh quyết toán này đã được xác nhận trước đó.';
  // Bút toán và trạng thái PAID ghi trong MỘT lần: hai người bấm cùng lúc thì chỉ một lần được ghi.
  const entries =
    ctx && !settlementItemHasLedgerEntry(item, ctx.transactions)
      ? buildSettlementLedgerEntries({
          workspace: ctx.workspace,
          cycle: ctx.cycle,
          item,
          members: ctx.members,
          defaultFundId: ctx.defaultFundId,
          defaultAccountId: ctx.defaultAccountId,
          actor,
        })
      : [];
  const guard = async (transaction: Parameters<NonNullable<Parameters<typeof commitLedgerEntries>[0]['guard']>>[0]) => {
    const snap = await transaction.get(itemRef);
    if (!snap.exists() || (snap.data() as SettlementItem).status !== 'PENDING') {
      throw new LedgerGuardError(alreadyPaidMessage);
    }
  };
  const markPaid = (transaction: Parameters<NonNullable<Parameters<typeof commitLedgerEntries>[0]['extraWrites']>>[0]) => {
    transaction.update(itemRef, { status: 'PAID', paid_at: nowIso() });
  };
  if (ctx) {
    await commitLedgerEntries({ workspace: ctx.workspace, entries, guard, extraWrites: markPaid });
  } else {
    await runTransaction(db, async (transaction) => {
      await guard(transaction);
      markPaid(transaction);
    });
  }
  await appendAuditLog({
    workspaceId,
    actorMemberId: actor.id,
    actorName: actor.display_name,
    action: 'CONFIRM_SETTLEMENT_PAID',
    entityType: 'SETTLEMENT_ITEM',
    entityId: item.id,
    newSummary: `${item.from_member_id} -> ${item.to_member_id}: ${item.amount}`,
  });
}

export async function syncPaidSettlementToLedger(params: {
  workspace: Workspace;
  cycle: Cycle;
  item: SettlementItem;
  members: WorkspaceMember[];
  transactions: LedgerTransaction[];
  defaultFundId: string;
  defaultAccountId: string;
  actor: WorkspaceMember;
}): Promise<boolean> {
  if (params.item.status !== 'PAID') return false;
  if (settlementItemHasLedgerEntry(params.item, params.transactions)) return false;
  await postSettlementLedgerEntries(params);
  return true;
}

/**
 * Reverses mistaken ledger entries created by `syncPaidSettlementToLedger` ([STL:<id>]),
 * preserving immutable ledger history while restoring exact pool & member balances.
 */
export async function undoPaidSettlementSync(params: {
  workspace: Workspace;
  cycle: Cycle;
  cycles?: Cycle[];
  item: SettlementItem;
  transactions: LedgerTransaction[];
  actor: WorkspaceMember;
}): Promise<{ reversedCount: number; pendingApproval: boolean }> {
  assertActiveWorkspaceForCycle(params.workspace);
  const activeSynced = findActiveSettlementSyncTransactions(params.item, params.transactions);
  if (activeSynced.length === 0) {
    return { reversedCount: 0, pendingApproval: false };
  }

  const canForceApprove = !(
    params.workspace.mode === 'ORGANIZATION' &&
    params.workspace.approval_required &&
    (params.workspace.member_uids?.length ?? 0) > 1
  );
  const undoMarker = `[UNDO_STL:${params.item.id}]`;
  const entries: PostLedgerTransactionParams[] = [];

  for (const tx of activeSynced) {
    const targetCycle =
      params.cycles?.find((c) => c.id === tx.cycle_id) ||
      (params.cycle.id === tx.cycle_id ? params.cycle : undefined);
    if (!targetCycle) {
      throw new Error('Không tìm thấy kỳ quỹ chứa bút toán cần hoàn tác.');
    }
    if (targetCycle.status === 'CLOSED') {
      throw new Error(
        `Kỳ "${targetCycle.name}" đã đóng sổ nên không thể tự hoàn tác. Vui lòng tạo giao dịch điều chỉnh ở kỳ đang mở.`,
      );
    }

    if (tx.tx_type === 'CONTRIBUTION') {
      entries.push({
        workspace: params.workspace,
        cycle: targetCycle,
        actorMember: params.actor,
        txType: 'REFUND',
        title: `Hoàn tác ghi sổ: ${tx.title}`,
        notes: `Hoàn tác lệnh quyết toán ghi nhầm ${undoMarker}`,
        payerMemberId: tx.payer_member_id,
        fundId: tx.fund_id,
        paymentAccountId: tx.payment_account_id,
        originalAmount: tx.original_amount,
        originalCurrency: tx.original_currency,
        exchangeRate: tx.exchange_rate || 1,
        baseAmount: tx.base_amount,
        splitMode: 'NONE',
        splits: [],
        parentTransactionId: tx.id,
        systemKind: 'SETTLEMENT_UNDO',
        forceApproved: canForceApprove,
        allowSettling: true,
      });
    } else if (tx.tx_type === 'TRANSFER' && tx.transfer_tag === 'CARRY_OVER_OUT') {
      const toLabel = tx.title.replace(/^Chi quyết toán từ Quỹ\s*➔\s*/i, '').trim();
      entries.push({
        workspace: params.workspace,
        cycle: targetCycle,
        actorMember: params.actor,
        txType: 'TRANSFER',
        title: `Hoàn tác chi quyết toán: ${toLabel}`,
        notes: `Hoàn tác chi quyết toán ghi nhầm ${undoMarker}`,
        payerMemberId: SYSTEM_POOL_ID,
        fundId: tx.fund_id,
        paymentAccountId: tx.payment_account_id,
        originalAmount: tx.original_amount,
        originalCurrency: tx.original_currency,
        exchangeRate: tx.exchange_rate || 1,
        baseAmount: tx.base_amount,
        splitMode: 'NONE',
        splits: [],
        parentTransactionId: tx.id,
        transferTag: 'CARRY_OVER_OUT',
        systemKind: 'SETTLEMENT_UNDO',
        forceApproved: canForceApprove,
        allowSettling: true,
      });
    } else if (tx.tx_type === 'TRANSFER' && tx.transfer_tag === 'CARRY_OVER_IN') {
      entries.push({
        workspace: params.workspace,
        cycle: targetCycle,
        actorMember: params.actor,
        txType: 'TRANSFER',
        title: `Hoàn tác ghi sổ: ${tx.title}`,
        notes: `Hoàn tác công nợ quyết toán ghi nhầm ${undoMarker}`,
        payerMemberId: tx.payer_member_id,
        fundId: tx.fund_id,
        paymentAccountId: tx.payment_account_id,
        originalAmount: tx.original_amount,
        originalCurrency: tx.original_currency,
        exchangeRate: tx.exchange_rate || 1,
        baseAmount: tx.base_amount,
        splitMode: tx.splits.length > 0 ? 'EXACT_AMOUNT' : 'NONE',
        splits: tx.splits.map((s) => ({
          member_id: s.member_id,
          weight: s.weight,
          amount: -Math.round(s.amount),
        })),
        parentTransactionId: tx.id,
        transferTag: 'CARRY_OVER_IN',
        systemKind: 'SETTLEMENT_UNDO',
        forceApproved: canForceApprove,
        allowSettling: true,
      });
    }
  }

  if (entries.length === 0) {
    return { reversedCount: 0, pendingApproval: false };
  }

  const auditDoc = buildAuditLog({
    workspaceId: params.workspace.id,
    actorMemberId: params.actor.id,
    actorName: params.actor.display_name,
    action: 'UNDO_SETTLEMENT_SYNC',
    entityType: 'SETTLEMENT_ITEM',
    entityId: params.item.id,
    newSummary: `Reversed ${entries.length} ledger entry(ies) for ${params.item.from_member_id} -> ${params.item.to_member_id} (${params.item.amount})`,
  });

  await commitLedgerEntries({
    workspace: params.workspace,
    entries,
    extraWrites: (transaction) => {
      transaction.set(auditLogRef(params.workspace.id, auditDoc.id), auditDoc);
    },
  });

  return { reversedCount: entries.length, pendingApproval: !canForceApprove };
}

export async function deleteSettlementItem(
  workspaceId: string,
  itemId: string,
  workspace?: Pick<Workspace, 'archived'>,
): Promise<void> {
  assertActiveWorkspaceForCycle(workspace);
  await deleteDoc(doc(db, 'workspaces', workspaceId, 'settlement_items', itemId));
}

/**
 * Creates a single on-demand refund SettlementItem (SYSTEM_POOL -> member) during SETTLING
 * when an admin wants to pay back a specific member instead of carrying their credit forward.
 * Idempotent if a PENDING refund item already exists for the same member in this cycle.
 */
export async function createSingleRefundSettlementItem(params: {
  workspace: Workspace;
  cycle: Cycle;
  memberId: string;
  amount: number;
  billingMode?: BillingMode;
  existingItems: SettlementItem[];
  actor: WorkspaceMember;
}): Promise<SettlementItem | null> {
  assertActiveWorkspaceForCycle(params.workspace);
  if (params.cycle.status === 'CLOSED') {
    throw new Error('Kỳ quỹ đã khóa sổ không thể tạo lệnh hoàn tiền.');
  }
  const roundedAmount = Math.round(params.amount);
  if (roundedAmount <= 0) return null;

  const sameCycleItems = params.existingItems.filter((s) => s.cycle_id === params.cycle.id);
  const existingPending = sameCycleItems.find(
    (s) =>
      s.status === 'PENDING' &&
      s.from_member_id === SYSTEM_POOL_ID &&
      s.to_member_id === params.memberId,
  );
  if (existingPending) return existingPending;

  let maxSeq = sameCycleItems.length;
  for (const item of sameCycleItems) {
    const match = item.reference_code.match(/QT(\d+)$/i);
    if (match) {
      const n = Number(match[1]);
      if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
    }
  }
  const nextSeq = maxSeq + 1;

  const sid = generateId('stl');
  const item: SettlementItem = {
    id: sid,
    workspace_id: params.workspace.id,
    cycle_id: params.cycle.id,
    from_member_id: SYSTEM_POOL_ID,
    to_member_id: params.memberId,
    amount: roundedAmount,
    billing_mode: params.billingMode || 'SEPARATE',
    algorithm: 'POOL_SETTLEMENT',
    status: 'PENDING',
    reference_code: `${params.cycle.code} QT${String(nextSeq).padStart(2, '0')}`,
    paid_at: '',
    created_at: nowIso(),
  };

  await setDoc(
    doc(db, 'workspaces', params.workspace.id, 'settlement_items', sid),
    item as unknown as Record<string, unknown>,
  );
  await appendAuditLog({
    workspaceId: params.workspace.id,
    actorMemberId: params.actor.id,
    actorName: params.actor.display_name,
    action: 'CREATE_REFUND_SETTLEMENT',
    entityType: 'SETTLEMENT_ITEM',
    entityId: sid,
    newSummary: `${SYSTEM_POOL_ID} -> ${params.memberId}: ${roundedAmount}`,
  });
  return item;
}

export async function syncCycleOpeningBalance(params: {
  workspace: Workspace;
  cycle: Cycle;
  sourceCycle: Cycle;
  members: WorkspaceMember[];
  transactions: LedgerTransaction[];
  defaultFundId: string;
  defaultAccountId: string;
  actor: WorkspaceMember;
}): Promise<void> {
  assertActiveWorkspaceForCycle(params.workspace);
  const { workspace, cycle, sourceCycle, members, transactions, defaultFundId, defaultAccountId, actor } = params;
  // Danh sách trên màn hình thường chỉ có kỳ đang xem: thiếu giao dịch kỳ trước thì đọc lại từ máy chủ.
  let sourceTxs = transactions.filter((tx) => tx.cycle_id === sourceCycle.id);
  if (sourceTxs.length === 0) {
    sourceTxs = await fetchCycleTransactionsOnce(workspace.id, sourceCycle.id, sourceCycle.status === 'CLOSED');
  }
  const prevMetrics = computeCycleMetrics(sourceCycle, members, sourceTxs);
  // Cùng một nguồn số với màn hình: bản tóm tắt lúc đóng kỳ, nếu có.
  const openingPool = Math.max(0, sourceCycle.closed_summary?.pool_balance ?? prevMetrics.pool_balance);

  await updateDoc(doc(db, 'workspaces', workspace.id, 'cycles', cycle.id), {
    opening_pool_balance: Math.round(openingPool),
  });

  const carrySplits: TransactionSplit[] = prevMetrics.member_positions
    .filter((p) => p.net_position !== 0)
    .map((p) => ({ member_id: p.member_id, weight: 1, amount: p.net_position }));

  const alreadyHasMemberCarry = transactions.some(
    (tx) =>
      tx.status !== 'REJECTED' &&
      tx.cycle_id === cycle.id &&
      tx.transfer_tag === 'CARRY_OVER_IN' &&
      getSystemKind(tx) === 'MEMBER_CARRY_IN',
  );

  if (carrySplits.length > 0 && !alreadyHasMemberCarry) {
    await postLedgerTransaction({
      workspace,
      cycle,
      actorMember: actor,
      txType: 'TRANSFER',
      title: `Kết chuyển số dư thành viên từ ${sourceCycle.name}`,
      notes: `Đồng bộ số dư đầu kỳ & công nợ thành viên từ ${sourceCycle.code}`,
      payerMemberId: SYSTEM_POOL_ID,
      fundId: defaultFundId,
      paymentAccountId: defaultAccountId,
      originalAmount: openingPool,
      originalCurrency: workspace.base_currency,
      exchangeRate: 1,
      baseAmount: openingPool,
      splitMode: 'EXACT_AMOUNT',
      splits: carrySplits,
      transferTag: 'CARRY_OVER_IN',
      systemKind: 'MEMBER_CARRY_IN',
      forceApproved: true,
      allowSettling: true,
    });
  }
}

/**
 * Execute Inter-Cycle Rollover (FULL_ROLLOVER, POOL_ONLY_ROLLOVER, PARTIAL_ROLLOVER):
 * Creates paired double-entry CARRY_OVER_OUT (Cycle N) and CARRY_OVER_IN (Cycle N+1),
 * closes Cycle N, creates Cycle N+1 with Opening Pool Balance & carry-forward credits/debts,
 * and logs unpaid exiting debtors in Overdue Debt Registry.
 */
function rolloverFnv1aPair(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code + ((i + 1) & 0xff);
    h2 = Math.imul(h2, 0x01000193);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

/** Mã cố định theo kỳ nguồn: thử lại sau khi rớt mạng sẽ ghi đè đúng chỗ, không sinh bản trùng. */
export function getRolloverDocIds(sourceCycleId: string) {
  const cycleHash = rolloverFnv1aPair(sourceCycleId);
  return {
    nextCycleId: `cyc_r_${cycleHash}`,
    carryOutTxId: `tx_ro_${cycleHash}`,
    carryInTxId: `tx_ri_${cycleHash}`,
    debtId: (memberId: string) => `dbt_${rolloverFnv1aPair(`${sourceCycleId}\u0000${memberId}`)}`,
  };
}

// Giới hạn của Firestore là 500 thay đổi trong một lần ghi; chừa chỗ cho kỳ mới, bút toán và kỳ nguồn.
const MAX_ROLLOVER_SIDE_WRITES = 450;

export async function executeInterCycleRollover(params: {
  workspace: Workspace;
  sourceCycle: Cycle;
  nextCycleName: string;
  nextCycleCode: string;
  rolloverMode: RolloverMode;
  exitingMemberIds: string[];
  members: WorkspaceMember[];
  transactions: LedgerTransaction[];
  settlementItems: SettlementItem[];
  defaultFundId: string;
  defaultAccountId: string;
  actor: WorkspaceMember;
  /** Phiếu thu quỹ hiện có; bỏ trống thì tự tải theo kỳ nguồn. */
  contributionRequests?: ContributionRequest[];
}): Promise<Cycle> {
  assertActiveWorkspaceForCycle(params.workspace);
  const lockedMessage = `Kỳ quỹ "${params.sourceCycle.name}" đã khóa sổ trước đó nên không thể kết chuyển lại.`;
  if (params.sourceCycle.status === 'CLOSED') {
    throw new Error(lockedMessage);
  }
  const wsId = params.workspace.id;
  const ids = getRolloverDocIds(params.sourceCycle.id);
  const metrics = computeCycleMetrics(params.sourceCycle, params.members, params.transactions);
  const blockers = findRolloverBlockers({
    metrics,
    rolloverMode: params.rolloverMode,
    exitingMemberIds: params.exitingMemberIds,
    workspaceMode: params.workspace.mode,
  });
  if (blockers.length > 0) {
    throw new Error(
      blockers.map((b) => describeRolloverBlocker(b, 'vi', params.workspace.base_currency)).join(' '),
    );
  }
  // Đã chặn trường hợp quỹ âm ở trên, nên số dư đầu kỳ mới đúng bằng số dư cuối kỳ cũ.
  const nextPoolOpening = metrics.pool_balance;
  const rolloverNotes =
    params.rolloverMode === 'FULL_ROLLOVER'
      ? 'Chuyển toàn bộ số dư [ROLLOVER_IN]'
      : params.rolloverMode === 'POOL_ONLY_ROLLOVER'
        ? 'Chỉ chuyển số dư quỹ chung [ROLLOVER_IN]'
        : 'Chuyển một phần số dư [ROLLOVER_IN]';

  const nextCycle = buildNewCycleDoc(
    {
      workspace: params.workspace,
      name: params.nextCycleName,
      code: params.nextCycleCode,
      settlementMode: params.sourceCycle.settlement_mode,
      rolloverMode: params.rolloverMode,
      openingPoolBalance: nextPoolOpening,
      sourceCycleId: params.sourceCycle.id,
    },
    ids.nextCycleId,
  );

  // Per-member carry-over splits & Overdue Debt Registry
  const carrySplits: TransactionSplit[] = [];
  const exitingSet = new Set(params.exitingMemberIds);
  const debts: OverdueDebt[] = [];
  for (const pos of metrics.member_positions) {
    const isExiting = exitingSet.has(pos.member_id);
    if (willCarryMemberBalance(pos, params.rolloverMode, isExiting)) {
      carrySplits.push({ member_id: pos.member_id, weight: 1, amount: pos.net_position });
    }
    // Exiting debtor with unpaid balance -> record in global Overdue Debt Registry
    if (isExiting && pos.net_position < 0) {
      debts.push({
        id: ids.debtId(pos.member_id),
        workspace_id: wsId,
        source_cycle_id: params.sourceCycle.id,
        member_id: pos.member_id,
        member_name: pos.display_name,
        amount: Math.abs(pos.net_position),
        status: 'OPEN',
        settled_at: '',
        created_at: nowIso(),
      });
    }
  }

  const pendingItems = params.settlementItems.filter(
    (st) => st.cycle_id === params.sourceCycle.id && st.status === 'PENDING',
  );
  // Phiếu thu quỹ còn thiếu tiền: chuyển sang kỳ mới (giữ mã chuyển khoản) để không bị "xoá nợ" khi đóng kỳ.
  const carryRequests =
    params.workspace.mode === 'GROUP' || (params.contributionRequests?.length ?? 0) > 0
      ? selectCarryableContributionRequests(
          await resolveWorkspaceContributionRequests(wsId, params.contributionRequests).catch(
            () => [] as ContributionRequest[],
          ),
          nextCycle.id,
        )
      : [];
  if (debts.length + pendingItems.length + carryRequests.length > MAX_ROLLOVER_SIDE_WRITES) {
    throw new Error('Kỳ quỹ có quá nhiều lệnh quyết toán / phiếu thu đang chờ. Vui lòng xử lý bớt rồi kết chuyển lại.');
  }

  const entries: PostLedgerTransactionParams[] = [];
  if (nextPoolOpening > 0) {
    entries.push({
      workspace: params.workspace,
      cycle: params.sourceCycle,
      actorMember: params.actor,
      txType: 'TRANSFER',
      title: `Chuyển số dư quỹ sang ${nextCycle.name}`,
      notes: rolloverNotes,
      payerMemberId: SYSTEM_POOL_ID,
      fundId: params.defaultFundId,
      paymentAccountId: params.defaultAccountId,
      originalAmount: nextPoolOpening,
      originalCurrency: params.workspace.base_currency,
      exchangeRate: 1,
      baseAmount: nextPoolOpening,
      splitMode: 'NONE',
      splits: [],
      transferTag: 'CARRY_OVER_OUT',
      systemKind: 'ROLLOVER_OUT',
      txId: ids.carryOutTxId,
      forceApproved: true,
    });
  }
  if (nextPoolOpening > 0 || carrySplits.length > 0) {
    entries.push({
      workspace: params.workspace,
      cycle: nextCycle,
      actorMember: params.actor,
      txType: 'TRANSFER',
      title: `Nhận kết chuyển đầu kỳ từ ${params.sourceCycle.name}`,
      notes: rolloverNotes,
      payerMemberId: SYSTEM_POOL_ID,
      fundId: params.defaultFundId,
      paymentAccountId: params.defaultAccountId,
      originalAmount: nextPoolOpening,
      originalCurrency: params.workspace.base_currency,
      exchangeRate: 1,
      baseAmount: nextPoolOpening,
      splitMode: 'NONE',
      splits: carrySplits,
      transferTag: 'CARRY_OVER_IN',
      systemKind: 'ROLLOVER_IN',
      txId: ids.carryInTxId,
      forceApproved: true,
    });
  }

  const sourceRef = doc(db, 'workspaces', wsId, 'cycles', params.sourceCycle.id);
  const nextRef = doc(db, 'workspaces', wsId, 'cycles', nextCycle.id);

  // Một lần ghi duy nhất: kỳ mới + bút toán chuyển/nhận + sổ nợ quá hạn + lệnh quyết toán + phiếu thu chuyển kỳ + khóa kỳ nguồn.
  const liveCarryRequests: ContributionRequest[] = [];
  await commitLedgerEntries({
    workspace: params.workspace,
    entries,
    guard: async (transaction) => {
      const sourceSnap = await transaction.get(sourceRef);
      if (!sourceSnap.exists() || (sourceSnap.data() as Cycle).status === 'CLOSED') {
        throw new LedgerGuardError(lockedMessage);
      }
      const nextSnap = await transaction.get(nextRef);
      if (nextSnap.exists()) {
        throw new LedgerGuardError(lockedMessage);
      }
      liveCarryRequests.length = 0;
      for (const req of carryRequests) {
        const snap = await transaction.get(doc(db, 'workspaces', wsId, 'contribution_requests', req.id));
        if (!snap.exists()) continue;
        const live = snap.data() as ContributionRequest;
        if (selectCarryableContributionRequests([live], nextCycle.id).length > 0) {
          liveCarryRequests.push(live);
        }
      }
    },
    extraWrites: (transaction, committedTxs) => {
      transaction.set(nextRef, nextCycle);
      for (const debt of debts) {
        transaction.set(doc(db, 'workspaces', wsId, 'overdue_debts', debt.id), debt);
      }
      for (const req of liveCarryRequests) {
        transaction.update(doc(db, 'workspaces', wsId, 'contribution_requests', req.id), {
          cycle_id: nextCycle.id,
          carried_from_cycle_id: req.carried_from_cycle_id || req.cycle_id,
        });
      }
      for (const st of pendingItems) {
        const stRef = doc(db, 'workspaces', wsId, 'settlement_items', st.id);
        if (params.sourceCycle.status === 'OPEN') {
          transaction.delete(stRef);
        } else {
          transaction.update(stRef, { status: 'ROLLED_OVER' });
        }
      }
      const carryOutTx = committedTxs.find((tx) => tx.id === ids.carryOutTxId);
      const finalSourceTxs = carryOutTx ? [...params.transactions, carryOutTx] : params.transactions;
      transaction.update(sourceRef, {
        status: 'CLOSED',
        closed_at: nowIso(),
        end_date: getLocalTodayIso(),
        closed_summary: buildCycleSummarySnapshot(params.sourceCycle, params.members, finalSourceTxs),
      });
    },
  });

  await appendCreateCycleAudit(wsId, nextCycle, params.actor);
  await appendAuditLog({
    workspaceId: wsId,
    actorMemberId: params.actor.id,
    actorName: params.actor.display_name,
    action: 'EXECUTE_CYCLE_ROLLOVER',
    entityType: 'CYCLE',
    entityId: params.sourceCycle.id,
    oldSummary: `${params.sourceCycle.name} -> CLOSED`,
    newSummary: `${nextCycle.name} (${params.rolloverMode}, openingPool=${nextPoolOpening}${
      liveCarryRequests.length > 0 ? `, carriedRequests=${liveCarryRequests.length}` : ''
    })`,
  });

  return nextCycle;
}

/**
 * Thu hồi nợ quá hạn của thành viên đã rời quỹ. Ghi cùng lúc:
 * - Thu quỹ (tiền thật vào quỹ), và
 * - Bút toán xoá nợ (công nợ của người nợ về 0), để lần quyết toán sau người đó KHÔNG được trả lại tiền.
 * Cần một kỳ quỹ đang mở để ghi sổ.
 */
export async function settleOverdueDebt(
  workspaceId: string,
  debt: OverdueDebt,
  actor: WorkspaceMember,
  ledgerCtx?: {
    workspace: Workspace;
    activeCycle?: Cycle;
    fundId?: string;
    paymentAccountId?: string;
  },
): Promise<void> {
  assertActiveWorkspaceForCycle(ledgerCtx?.workspace);
  if (debt.status === 'SETTLED') return;
  const activeCycle = ledgerCtx?.activeCycle;
  if (!ledgerCtx || !activeCycle || activeCycle.status !== 'OPEN') {
    throw new Error('Cần có một kỳ quỹ đang mở để ghi nhận khoản thu hồi nợ quá hạn.');
  }
  const amount = Math.round(debt.amount);
  const debtRef = doc(db, 'workspaces', workspaceId, 'overdue_debts', debt.id);
  const settledAt = nowIso();
  const shared = {
    workspace: ledgerCtx.workspace,
    cycle: activeCycle,
    actorMember: actor,
    fundId: ledgerCtx.fundId || '',
    paymentAccountId: ledgerCtx.paymentAccountId || '',
    originalAmount: amount,
    originalCurrency: ledgerCtx.workspace.base_currency,
    exchangeRate: 1,
    baseAmount: amount,
    forceApproved: true,
  };
  const entries: PostLedgerTransactionParams[] =
    amount > 0
      ? [
          {
            ...shared,
            txType: 'CONTRIBUTION',
            title: `Thu hồi nợ quá hạn: ${debt.member_name}`,
            notes: `Tất toán công nợ liên kỳ [OVERDUE_DEBT:${debt.id}]`,
            payerMemberId: debt.member_id,
            splitMode: 'NONE',
            splits: [],
            systemKind: 'OVERDUE_DEBT_COLLECT',
          },
          {
            ...shared,
            txType: 'TRANSFER',
            title: `Xoá nợ quá hạn đã thu: ${debt.member_name}`,
            notes: `Khoản nợ từ kỳ trước đã thu đủ [OVERDUE_DEBT:${debt.id}]`,
            payerMemberId: SYSTEM_POOL_ID,
            splitMode: 'EXACT_AMOUNT',
            splits: [{ member_id: debt.member_id, weight: 1, amount: -amount }],
            transferTag: 'CARRY_OVER_IN',
            systemKind: 'OVERDUE_DEBT_CLEAR',
          },
        ]
      : [];

  await commitLedgerEntries({
    workspace: ledgerCtx.workspace,
    entries,
    guard: async (transaction) => {
      const debtSnap = await transaction.get(debtRef);
      if (!debtSnap.exists() || (debtSnap.data() as OverdueDebt).status === 'SETTLED') {
        throw new LedgerGuardError('Khoản nợ này đã được tất toán trước đó.');
      }
    },
    extraWrites: (transaction) => {
      transaction.update(debtRef, { status: 'SETTLED', settled_at: settledAt });
    },
  });

  await appendAuditLog({
    workspaceId,
    actorMemberId: actor.id,
    actorName: actor.display_name,
    action: 'SETTLE_OVERDUE_DEBT',
    entityType: 'OVERDUE_DEBT',
    entityId: debt.id,
    newSummary: `${debt.member_name} đã tất toán ${debt.amount}`,
  });
}
