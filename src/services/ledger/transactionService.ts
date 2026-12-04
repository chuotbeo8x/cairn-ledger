import {
  doc,
  runTransaction,
  updateDoc,
} from "firebase/firestore";
import { db, handleFirestoreError, OperationType } from "../../lib/firebase.ts";
import {
  Cycle,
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
} from "../../core/ledgerMath.ts";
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
function validateTransactionSplitSum(
  baseAmt: number,
  splits: TransactionSplit[],
  splitMode: SplitMode,
  transferTag?: string,
): void {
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
}): Promise<LedgerTransaction> {
  const uid = requireUid();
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
  const einvoiceLockKey =
    cleanTax && cleanInv
      ? `${cleanTax.replace(/[^a-zA-Z0-9]/g, '')}_${cleanInv.replace(/[^a-zA-Z0-9]/g, '')}`.slice(0, 120)
      : '';

  // Verify integer split invariant
  const baseAmt = Math.max(0, Math.round(params.baseAmount));
  validateTransactionSplitSum(baseAmt, params.splits, params.splitMode, params.transferTag);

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
  const einvoiceRef = einvoiceLockKey
    ? doc(db, 'workspaces', params.workspace.id, 'einvoice_index', einvoiceLockKey)
    : null;
  const now = nowIso();
  const path = `workspaces/${params.workspace.id}/transactions/${txId}`;

  try {
    const committedTx = await runTransaction(db, async (transaction) => {
      const wsSnap = await transaction.get(wsRef);
      const currentSeq = wsSnap.exists()
        ? ((wsSnap.data() as Workspace).next_server_seq || 1)
        : params.workspace.next_server_seq;

      if (einvoiceRef) {
        const existingLock = await transaction.get(einvoiceRef);
        if (existingLock.exists()) {
          throw new Error(
            `Hóa đơn điện tử trùng lặp: MST ${cleanTax} · Số HĐ ${cleanInv} đã được thanh toán trước đó!`,
          );
        }
      }

      const tx: LedgerTransaction = {
        id: txId,
        workspace_id: params.workspace.id,
        cycle_id: params.cycle.id,
        server_seq: currentSeq,
        tx_type: params.txType,
        status: needsApproval ? 'PENDING' : 'APPROVED',
        title: params.title.trim().slice(0, 200),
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
        parent_transaction_id: params.parentTransactionId || '',
        transfer_tag: params.transferTag || '',
        e_invoice_tax_code: cleanTax,
        e_invoice_number: cleanInv,
        receipt_filename: (params.receiptFilename ?? '').slice(0, 200),
        created_by_uid: uid,
        created_by_member_id: params.actorMember.id,
        approved_by_member_id: needsApproval ? '' : params.actorMember.id,
        occurred_at: params.occurredAt || now.slice(0, 10),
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

    await appendAuditLog({
      workspaceId: params.workspace.id,
      actorMemberId: params.actorMember.id,
      actorName: params.actorMember.display_name,
      action: `POST_${params.txType}`,
      entityType: 'TRANSACTION',
      entityId: txId,
      newSummary: `#${committedTx.server_seq} ${committedTx.title} · ${committedTx.base_amount} ${params.workspace.base_currency} (${committedTx.status})`,
    });

    return committedTx;
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('Hóa đơn điện tử trùng lặp:')) {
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

  const isAdminActor =
    params.actorMember?.base_role === 'OWNER' ||
    params.actorMember?.base_role === 'ADMIN';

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
  tx: LedgerTransaction;
  decision: 'APPROVED' | 'REJECTED';
  approver: WorkspaceMember;
}): Promise<void> {
  if (params.tx.status !== 'PENDING') {
    throw new Error('Chỉ có thể duyệt hoặc từ chối giao dịch đang chờ duyệt.');
  }
  const path = `workspaces/${params.workspaceId}/transactions/${params.tx.id}`;
  try {
    await updateDoc(doc(db, 'workspaces', params.workspaceId, 'transactions', params.tx.id), {
      status: params.decision,
      approved_by_member_id: params.approver.id,
      updated_at: nowIso(),
    });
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
}): Promise<void> {
  if (params.tx.status !== 'PENDING') {
    throw new Error('Chỉ có thể chỉnh sửa giao dịch khi còn ở trạng thái Chờ duyệt.');
  }
  const cleanTitle = params.title.trim().slice(0, 200);
  if (!cleanTitle) {
    throw new Error('Vui lòng nhập diễn giải giao dịch.');
  }
  const baseAmt = Math.max(0, Math.round(params.baseAmount));
  if (baseAmt <= 0) {
    throw new Error('Số tiền phải lớn hơn 0.');
  }
  validateTransactionSplitSum(baseAmt, params.splits, params.splitMode, params.tx.transfer_tag);

  const now = nowIso();
  const path = `workspaces/${params.workspace.id}/transactions/${params.tx.id}`;
  try {
    await updateDoc(doc(db, 'workspaces', params.workspace.id, 'transactions', params.tx.id), {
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
      e_invoice_tax_code: (params.eInvoiceTaxCode ?? '').trim().slice(0, 32),
      e_invoice_number: (params.eInvoiceNumber ?? '').trim().slice(0, 64),
      receipt_filename: (params.receiptFilename ?? '').slice(0, 200),
      occurred_at: params.occurredAt || params.tx.occurred_at,
      updated_at: now,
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
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}
