import {
  doc,
  runTransaction,
  updateDoc,
} from "../../lib/dataStore.ts";
import { db, handleFirestoreError, OperationType } from "../../lib/firebase.ts";
import {
  Cycle,
  FundPermission,
  LedgerTransaction,
  SplitMode,
  SYSTEM_POOL_ID,
  TransactionSplit,
  TxType,
  Workspace,
  WorkspaceMember,
} from "../../types/ledger.ts";
import {
  generateId,
  getEffectiveWorkspaceRole,
  getLocalTodayIso,
} from "../../core/ledgerMath.ts";
import { reportClientError } from "../../core/errorTelemetry.ts";
import {
  appendAuditLog,
  nowIso,
  requireUid,
} from "./shared.ts";

/**
 * Validates integer split allocation: EXACT_AMOUNT must match `baseAmt` to the cent,
 * while equal/weighted/percentage splits may ceil-round up by at most 1 unit per member
 * with the small surplus retained in the shared pool.
 */
export function buildEInvoiceLockKey(taxCode?: string, invoiceNumber?: string): string {
  const cleanTax = (taxCode ?? '').trim().slice(0, 32);
  const cleanInv = (invoiceNumber ?? '').trim().slice(0, 64);
  if (!cleanTax || !cleanInv) return '';
  const taxAlnum = cleanTax.replace(/[^a-zA-Z0-9]/g, '');
  const invAlnum = cleanInv.replace(/[^a-zA-Z0-9]/g, '');
  if (!taxAlnum || !invAlnum) return '';
  return `${taxAlnum}_${invAlnum}`.slice(0, 120);
}

/**
 * Validates integer split allocation: EXACT_AMOUNT must match `baseAmt` to the cent,
 * while equal/weighted/percentage splits may ceil-round up by at most 1 unit per member
 * with the small surplus retained in the shared pool. Enforces <= 50 splits & finite non-negative amounts.
 */
export function validateTransactionSplitSum(
  baseAmt: number,
  splits: TransactionSplit[],
  splitMode: SplitMode,
  transferTag?: string,
): void {
  if (splits.length > 50) {
    throw new Error(
      'Mỗi giao dịch chỉ hỗ trợ chia tối đa 50 thành viên. Vui lòng tách thành nhiều phiếu hoặc chia theo nhóm.',
    );
  }
  for (const s of splits) {
    if (!Number.isFinite(s.amount)) {
      throw new Error('Số tiền phân bổ của thành viên không hợp lệ.');
    }
    if (transferTag !== 'CARRY_OVER_IN' && Math.round(s.amount) < 0) {
      throw new Error('Số tiền phân bổ của thành viên không được âm.');
    }
  }
  if (splits.length === 0 || transferTag === 'CARRY_OVER_IN') return;
  const splitSum = splits.reduce((acc, s) => acc + Math.round(s.amount), 0);
  if (splitMode === 'EXACT_AMOUNT') {
    if (splitSum !== baseAmt) {
      throw new Error(`Tổng phân bổ chia tiền (${splitSum}) phải khớp chính xác số tiền gốc (${baseAmt}).`);
    }
    return;
  }
  if (splitSum < baseAmt || splitSum > baseAmt + splits.length) {
    throw new Error(
      `Tổng phân bổ chia tiền (${splitSum}) không hợp lệ so với số tiền gốc (${baseAmt}).`,
    );
  }
}

/**
 * Mirrors firestore.rules fund_permissions enforcement on the client so restricted roles
 * get immediate Vietnamese feedback before hitting Firestore rules.
 */
export function assertFundPermissionForAction(params: {
  workspace?: Workspace;
  actorMember: WorkspaceMember;
  fundId: string;
  txType: TxType;
  fundPermissions?: FundPermission[];
  action: "CREATE" | "APPROVE";
}): void {
  const wsRole = getEffectiveWorkspaceRole(params.workspace, params.actorMember);
  if (wsRole === "OWNER" || wsRole === "ADMIN") return;
  if (wsRole === "VIEWER") {
    throw new Error("Tài khoản Chỉ xem (VIEWER) không có quyền thực hiện thao tác ghi hoặc duyệt.");
  }

  const matched = params.fundPermissions?.find(
    (fp) => fp.fund_id === params.fundId && fp.member_id === params.actorMember.id,
  );

  if (params.action === "CREATE") {
    if (!params.fundId || !matched) return;
    if (matched.role === "VIEWER") {
      throw new Error("Bạn chỉ có quyền Xem (VIEWER) đối với quỹ này nên không thể tạo hoặc sửa giao dịch.");
    }
    if (
      matched.role === "CONTRIBUTOR" &&
      !["CONTRIBUTION", "EXPENSE", "REFUND"].includes(params.txType)
    ) {
      throw new Error("Quyền Người đóng góp trên quỹ này chỉ cho phép tạo Thu quỹ, Chi tiêu hoặc Hoàn trả.");
    }
    return;
  }

  // APPROVE / REJECT
  if (!params.fundId) {
    if (wsRole !== "APPROVER") {
      throw new Error("Chỉ Chủ quỹ, Quản trị viên hoặc Người duyệt chi mới có quyền phê duyệt giao dịch.");
    }
    return;
  }

  if (wsRole === "APPROVER") {
    if (matched && !["APPROVER", "TREASURER"].includes(matched.role)) {
      throw new Error("Bạn không có quyền phê duyệt đối với quỹ được chọn (bị giới hạn bởi phân quyền quỹ).");
    }
    return;
  }

  // MEMBER can only approve if explicitly assigned APPROVER role on that fund
  if (!matched || matched.role !== "APPROVER") {
    throw new Error("Bạn không có quyền Người duyệt chi trên quỹ này để phê duyệt giao dịch.");
  }
}

export async function postLedgerTransaction(params: {
  workspace: Workspace;
  cycle: Cycle;
  actorMember: WorkspaceMember;
  txType: TxType;
  title: string;
  notes?: string;
  payerMemberId: string;
  fundId: string;
  toFundId?: string;
  paymentAccountId: string;
  toPaymentAccountId?: string;
  originalAmount: number;
  originalCurrency: string;
  exchangeRate: number;
  baseAmount: number;
  splitMode: SplitMode;
  splits: TransactionSplit[];
  parentTransactionId?: string;
  transferTag?: '' | 'INTERNAL' | 'CARRY_OVER_OUT' | 'CARRY_OVER_IN';
  eInvoiceTaxCode?: string;
  eInvoiceNumber?: string;
  receiptFilename?: string;
  occurredAt?: string;
  forceApproved?: boolean;
  allowSettling?: boolean;
  fundPermissions?: FundPermission[];
  existingTransactions?: LedgerTransaction[];
}): Promise<LedgerTransaction> {
  const uid = requireUid();
  assertFundPermissionForAction({
    workspace: params.workspace,
    actorMember: params.actorMember,
    fundId: params.fundId,
    txType: params.txType,
    fundPermissions: params.fundPermissions,
    action: "CREATE",
  });
  const blockedByCycleStatus =
    params.cycle.status === 'CLOSED' ||
    (params.cycle.status === 'SETTLING' && !params.allowSettling);
  if (blockedByCycleStatus && !params.transferTag?.startsWith('CARRY_OVER')) {
    throw new Error(
      `Kỳ quỹ "${params.cycle.name}" đã khóa sổ nên không thể thêm giao dịch mới.`,
    );
  }

  const cleanTax = (params.eInvoiceTaxCode ?? '').trim().slice(0, 32);
  const cleanInv = (params.eInvoiceNumber ?? '').trim().slice(0, 64);
  const einvoiceLockKey = buildEInvoiceLockKey(cleanTax, cleanInv);

  if (!Number.isFinite(params.baseAmount) || !Number.isFinite(params.originalAmount)) {
    throw new Error('Số tiền giao dịch không hợp lệ.');
  }

  // Verify integer split invariant
  const baseAmt = Math.max(0, Math.round(params.baseAmount));
  if (baseAmt <= 0 && !(params.transferTag === 'CARRY_OVER_IN' && params.splits.length > 0)) {
    throw new Error('Số tiền giao dịch phải lớn hơn 0.');
  }
  validateTransactionSplitSum(baseAmt, params.splits, params.splitMode, params.transferTag);

  if (params.txType === "REFUND" && params.parentTransactionId && params.existingTransactions) {
    const parentInList = params.existingTransactions.find((t) => t.id === params.parentTransactionId);
    if (parentInList) {
      if (parentInList.status !== "APPROVED") {
        throw new Error("Chỉ có thể hoàn tác hoặc hoàn tiền đối với giao dịch đã được duyệt.");
      }
      const priorRefunded = params.existingTransactions
        .filter(
          (t) =>
            t.status !== "REJECTED" &&
            t.tx_type === "REFUND" &&
            t.parent_transaction_id === params.parentTransactionId,
        )
        .reduce((acc, t) => acc + t.base_amount, 0);
      if (priorRefunded + baseAmt > parentInList.base_amount) {
        const rem = Math.max(0, parentInList.base_amount - priorRefunded);
        throw new Error(
          `Tổng số tiền hoàn (${priorRefunded + baseAmt}) vượt quá giao dịch gốc (${parentInList.base_amount}). Phần còn có thể hoàn: ${rem}.`,
        );
      }
    }
  }

  const needsApproval = doesTransactionRequireApproval({
    workspace: params.workspace,
    actorMember: params.actorMember,
    txType: params.txType,
    parentTransactionId: params.parentTransactionId,
    forceApproved: params.forceApproved,
  });

  const wsRef = doc(db, 'workspaces', params.workspace.id);
  const txId = generateId('tx');
  const txRef = doc(db, 'workspaces', params.workspace.id, 'transactions', txId);
  const parentRef =
    params.parentTransactionId && (params.txType === "REFUND" || params.txType === "SETTLE_ADVANCE")
      ? doc(db, "workspaces", params.workspace.id, "transactions", params.parentTransactionId)
      : null;
  const einvoiceRef = einvoiceLockKey
    ? doc(db, 'workspaces', params.workspace.id, 'einvoice_index', einvoiceLockKey)
    : null;
  const now = nowIso();
  const path = `workspaces/${params.workspace.id}/transactions/${txId}`;

  try {
    const committedTx = await runTransaction(db, async (transaction) => {
      const wsSnap = await transaction.get(wsRef);
      const rawSeq = wsSnap.exists()
        ? (wsSnap.data() as Workspace).next_server_seq
        : params.workspace.next_server_seq;
      const currentSeq =
        typeof rawSeq === "number" && Number.isInteger(rawSeq) && rawSeq >= 0 ? rawSeq : 1;

      let detectedParentType: TxType | null = null;
      if (parentRef) {
        const parentSnap = await transaction.get(parentRef);
        if (!parentSnap.exists()) {
          throw new Error("Không tìm thấy giao dịch gốc để thực hiện hoàn tác / hoàn tiền / hoàn ứng.");
        }
        const parentData = parentSnap.data() as LedgerTransaction;
        if (parentData.status !== "APPROVED") {
          throw new Error("Chỉ có thể hoàn tác, hoàn tiền hoặc hoàn ứng đối với giao dịch đã được duyệt.");
        }
        detectedParentType = parentData.tx_type;
        if (params.txType === "REFUND" && baseAmt > parentData.base_amount) {
          throw new Error("Số tiền hoàn không được vượt quá số tiền của giao dịch gốc.");
        }
      }

      if (einvoiceRef) {
        const existingLock = await transaction.get(einvoiceRef);
        if (existingLock.exists()) {
          throw new Error(
            `Hóa đơn điện tử trùng lặp: MST ${cleanTax} · Số HĐ ${cleanInv} đã được thanh toán trước đó!`,
          );
        }
      }

      const rawNotes = (params.notes ?? '').trim();
      const typeMarker =
        params.txType === 'REFUND' && detectedParentType
          ? `[PARENT_TYPE:${detectedParentType}]`
          : '';
      const composedNotes =
        typeMarker && !rawNotes.includes('[PARENT_TYPE:')
          ? (rawNotes ? `${rawNotes} ${typeMarker}` : typeMarker)
          : rawNotes;

      const tx: LedgerTransaction = {
        id: txId,
        workspace_id: params.workspace.id,
        cycle_id: params.cycle.id,
        server_seq: Math.max(1, currentSeq),
        tx_type: params.txType,
        status: needsApproval ? 'PENDING' : 'APPROVED',
        title: params.title.trim().slice(0, 200),
        notes: composedNotes.slice(0, 500),
        payer_member_id: params.payerMemberId || SYSTEM_POOL_ID,
        fund_id: params.fundId || '',
        to_fund_id: params.toFundId || '',
        payment_account_id: params.paymentAccountId || '',
        to_payment_account_id: params.toPaymentAccountId || '',
        original_amount: Math.max(0, Math.round(params.originalAmount)),
        original_currency: (params.originalCurrency || params.workspace.base_currency).slice(0, 8),
        exchange_rate: Number(params.exchangeRate) > 0 ? Number(params.exchangeRate) : 1,
        base_amount: baseAmt,
        split_mode: params.splitMode,
        splits: params.splits.slice(0, 50).map((s) => ({
          member_id: s.member_id,
          weight: Number.isFinite(Number(s.weight)) ? Math.max(0, Number(s.weight)) : 1,
          amount: Math.round(s.amount),
        })),
        parent_transaction_id: params.parentTransactionId || '',
        transfer_tag: params.transferTag || '',
        e_invoice_tax_code: cleanTax,
        e_invoice_number: cleanInv,
        receipt_filename: (params.receiptFilename ?? '').slice(0, 200),
        created_by_uid: uid,
        created_by_member_id: params.actorMember.id,
        approved_by_member_id: needsApproval ? '' : params.actorMember.id,
        occurred_at: params.occurredAt || getLocalTodayIso(),
        created_at: now,
        updated_at: now,
      };

      transaction.set(txRef, tx);
      transaction.update(wsRef, {
        next_server_seq: currentSeq + 1,
        updated_at: now,
      });
      if (einvoiceRef) {
        transaction.set(einvoiceRef, {
          id: einvoiceLockKey,
          workspace_id: params.workspace.id,
          tax_code: cleanTax,
          invoice_number: cleanInv,
          transaction_id: txId,
          created_at: now,
        });
      }
      return tx;
    });

    try {
      await appendAuditLog({
        workspaceId: params.workspace.id,
        actorMemberId: params.actorMember.id,
        actorName: params.actorMember.display_name,
        action: `POST_${params.txType}`,
        entityType: 'TRANSACTION',
        entityId: txId,
        newSummary: `#${committedTx.server_seq} ${committedTx.title} · ${committedTx.base_amount} ${params.workspace.base_currency} (${committedTx.status})`,
      });
    } catch (auditErr) {
      reportClientError('Firestore', auditErr, {
        operationType: 'AUDIT_LOG',
      });
    }

    return committedTx;
  } catch (err) {
    if (
      err instanceof Error &&
      (err.message.startsWith('Hóa đơn điện tử trùng lặp:') ||
        err.message.startsWith('Chỉ có thể ') ||
        err.message.startsWith('Không tìm thấy ') ||
        err.message.startsWith('Số tiền hoàn ') ||
        err.message.startsWith('Tổng số tiền hoàn '))
    ) {
      throw err;
    }
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export function doesTransactionRequireApproval(params: {
  workspace: Workspace;
  actorMember?: WorkspaceMember;
  txType: TxType;
  parentTransactionId?: string;
  forceApproved?: boolean;
}): boolean {
  if (params.forceApproved) return false;
  if (params.workspace.mode === 'PERSONAL' || !params.workspace.approval_required) return false;

  const effectiveRole = getEffectiveWorkspaceRole(params.workspace, params.actorMember);
  const isAdminActor = effectiveRole === 'OWNER' || effectiveRole === 'ADMIN';

  const isGovernedType =
    params.txType === 'EXPENSE' ||
    params.txType === 'ADVANCE' ||
    params.txType === 'SETTLE_ADVANCE' ||
    params.txType === 'REFUND' ||
    (params.txType === 'TRANSFER' && Boolean(params.parentTransactionId));

  // When approval_required is active, non-admin writers must go through approval for ALL tx types
  // (including CONTRIBUTION and TRANSFER) to prevent self-approved deposit forgery.
  if (!isAdminActor) return true;

  if (!isGovernedType) return false;

  if (params.workspace.mode === 'ORGANIZATION') {
    return true;
  }

  // GROUP with approval_required enabled: OWNER/ADMIN actions auto-approve for smooth UX.
  return false;
}

export async function reviewPendingTransaction(params: {
  workspaceId: string;
  workspace?: Workspace;
  tx: LedgerTransaction;
  decision: 'APPROVED' | 'REJECTED';
  approver: WorkspaceMember;
  fundPermissions?: FundPermission[];
}): Promise<void> {
  if (params.tx.status !== 'PENDING') {
    throw new Error('Chỉ có thể duyệt hoặc từ chối giao dịch đang chờ duyệt.');
  }
  assertFundPermissionForAction({
    workspace: params.workspace,
    actorMember: params.approver,
    fundId: params.tx.fund_id,
    txType: params.tx.tx_type,
    fundPermissions: params.fundPermissions,
    action: "APPROVE",
  });
  const path = `workspaces/${params.workspaceId}/transactions/${params.tx.id}`;
  const txRef = doc(db, 'workspaces', params.workspaceId, 'transactions', params.tx.id);
  const oldLockKey =
    params.decision === 'REJECTED'
      ? buildEInvoiceLockKey(params.tx.e_invoice_tax_code, params.tx.e_invoice_number)
      : '';
  try {
    if (oldLockKey) {
      const lockRef = doc(db, 'workspaces', params.workspaceId, 'einvoice_index', oldLockKey);
      try {
        await runTransaction(db, async (transaction) => {
          const lockSnap = await transaction.get(lockRef);
          transaction.update(txRef, {
            status: params.decision,
            approved_by_member_id: params.approver.id,
            updated_at: nowIso(),
          });
          if (lockSnap.exists() && lockSnap.data()?.transaction_id === params.tx.id) {
            transaction.delete(lockRef);
          }
        });
      } catch {
        // Fallback if deployed Firestore rules still disallow deleting einvoice_index
        await updateDoc(txRef, {
          status: params.decision,
          approved_by_member_id: params.approver.id,
          updated_at: nowIso(),
        });
      }
    } else {
      await updateDoc(txRef, {
        status: params.decision,
        approved_by_member_id: params.approver.id,
        updated_at: nowIso(),
      });
    }
    await appendAuditLog({
      workspaceId: params.workspaceId,
      actorMemberId: params.approver.id,
      actorName: params.approver.display_name,
      action: params.decision === 'APPROVED' ? 'APPROVE_TRANSACTION' : 'REJECT_TRANSACTION',
      entityType: 'TRANSACTION',
      entityId: params.tx.id,
      oldSummary: `status=PENDING · ${params.tx.base_amount}`,
      newSummary: `status=${params.decision} · ${params.tx.title}`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updatePendingTransaction(params: {
  workspace: Workspace;
  tx: LedgerTransaction;
  actorMember: WorkspaceMember;
  title: string;
  notes?: string;
  payerMemberId: string;
  fundId: string;
  toFundId?: string;
  paymentAccountId: string;
  toPaymentAccountId?: string;
  originalAmount: number;
  originalCurrency: string;
  exchangeRate: number;
  baseAmount: number;
  splitMode: SplitMode;
  splits: TransactionSplit[];
  eInvoiceTaxCode?: string;
  eInvoiceNumber?: string;
  receiptFilename?: string;
  occurredAt?: string;
  fundPermissions?: FundPermission[];
}): Promise<void> {
  if (params.tx.status !== 'PENDING') {
    throw new Error('Chỉ có thể chỉnh sửa giao dịch khi còn ở trạng thái Chờ duyệt.');
  }
  assertFundPermissionForAction({
    workspace: params.workspace,
    actorMember: params.actorMember,
    fundId: params.fundId,
    txType: params.tx.tx_type,
    fundPermissions: params.fundPermissions,
    action: "CREATE",
  });
  const cleanTitle = params.title.trim().slice(0, 200);
  if (!cleanTitle) {
    throw new Error('Vui lòng nhập diễn giải giao dịch.');
  }
  if (!Number.isFinite(params.baseAmount) || !Number.isFinite(params.originalAmount)) {
    throw new Error('Số tiền giao dịch không hợp lệ.');
  }
  const baseAmt = Math.max(0, Math.round(params.baseAmount));
  if (baseAmt <= 0) {
    throw new Error('Số tiền phải lớn hơn 0.');
  }
  validateTransactionSplitSum(baseAmt, params.splits, params.splitMode, params.tx.transfer_tag);

  const cleanTax = (params.eInvoiceTaxCode ?? '').trim().slice(0, 32);
  const cleanInv = (params.eInvoiceNumber ?? '').trim().slice(0, 64);
  const oldLockKey = buildEInvoiceLockKey(params.tx.e_invoice_tax_code, params.tx.e_invoice_number);
  const newLockKey = buildEInvoiceLockKey(cleanTax, cleanInv);

  const now = nowIso();
  const path = `workspaces/${params.workspace.id}/transactions/${params.tx.id}`;
  const txRef = doc(db, 'workspaces', params.workspace.id, 'transactions', params.tx.id);
  try {
    await runTransaction(db, async (transaction) => {
      let existingNewLockExists = false;
      const newLockRef = newLockKey
        ? doc(db, 'workspaces', params.workspace.id, 'einvoice_index', newLockKey)
        : null;
      const oldLockRef =
        oldLockKey && oldLockKey !== newLockKey
          ? doc(db, 'workspaces', params.workspace.id, 'einvoice_index', oldLockKey)
          : null;

      if (newLockRef && newLockKey !== oldLockKey) {
        const newSnap = await transaction.get(newLockRef);
        if (newSnap.exists()) {
          throw new Error(
            `Hóa đơn điện tử trùng lặp: MST ${cleanTax} · Số HĐ ${cleanInv} đã được thanh toán trước đó!`,
          );
        }
        existingNewLockExists = false;
      } else {
        existingNewLockExists = true;
      }

      const oldSnap = oldLockRef ? await transaction.get(oldLockRef) : null;

      transaction.update(txRef, {
        title: cleanTitle,
        notes: (params.notes ?? '').trim().slice(0, 500),
        payer_member_id: params.payerMemberId || SYSTEM_POOL_ID,
        fund_id: params.fundId || '',
        to_fund_id: params.toFundId || '',
        payment_account_id: params.paymentAccountId || '',
        to_payment_account_id: params.toPaymentAccountId || '',
        original_amount: Math.max(0, Math.round(params.originalAmount)),
        original_currency: (params.originalCurrency || params.workspace.base_currency).slice(0, 8),
        exchange_rate: Number(params.exchangeRate) > 0 ? Number(params.exchangeRate) : 1,
        base_amount: baseAmt,
        split_mode: params.splitMode,
        splits: params.splits.slice(0, 50).map((s) => ({
          member_id: s.member_id,
          weight: Number.isFinite(Number(s.weight)) ? Math.max(0, Number(s.weight)) : 1,
          amount: Math.round(s.amount),
        })),
        e_invoice_tax_code: cleanTax,
        e_invoice_number: cleanInv,
        receipt_filename: (params.receiptFilename ?? '').slice(0, 200),
        occurred_at: params.occurredAt || params.tx.occurred_at,
        updated_at: now,
      });

      if (newLockRef && !existingNewLockExists) {
        transaction.set(newLockRef, {
          id: newLockKey,
          workspace_id: params.workspace.id,
          tax_code: cleanTax,
          invoice_number: cleanInv,
          transaction_id: params.tx.id,
          created_at: now,
        });
      }
      if (oldLockRef && oldSnap?.exists() && oldSnap.data()?.transaction_id === params.tx.id) {
        transaction.delete(oldLockRef);
      }
    });

    await appendAuditLog({
      workspaceId: params.workspace.id,
      actorMemberId: params.actorMember.id,
      actorName: params.actorMember.display_name,
      action: 'UPDATE_PENDING_TRANSACTION',
      entityType: 'TRANSACTION',
      entityId: params.tx.id,
      oldSummary: `#${params.tx.server_seq} ${params.tx.title} · ${params.tx.base_amount}`,
      newSummary: `#${params.tx.server_seq} ${cleanTitle} · ${baseAmt} (PENDING)`,
    });
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('Hóa đơn điện tử trùng lặp:')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}
