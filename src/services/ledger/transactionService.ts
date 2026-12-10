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
  SystemKind,
  SYSTEM_POOL_ID,
  TransactionSplit,
  TransferTag,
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

export interface PostLedgerTransactionParams {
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
  transferTag?: TransferTag;
  /** Loại bút toán hệ thống (chỉ Chủ quỹ / Quản trị viên). Bỏ trống = giao dịch thường. */
  systemKind?: SystemKind;
  /** Mã cố định để chống ghi trùng khi thử lại (vd. kết chuyển kỳ). Bỏ trống = sinh mã mới. */
  txId?: string;
  eInvoiceTaxCode?: string;
  eInvoiceNumber?: string;
  receiptFilename?: string;
  occurredAt?: string;
  forceApproved?: boolean;
  allowSettling?: boolean;
  fundPermissions?: FundPermission[];
  existingTransactions?: LedgerTransaction[];
}

/** Bút toán đã kiểm tra xong, sẵn sàng ghi trong một lần ghi Firestore. */
interface PreparedLedgerEntry {
  params: PostLedgerTransactionParams;
  baseAmt: number;
  cleanTax: string;
  cleanInv: string;
  einvoiceLockKey: string;
  needsApproval: boolean;
  txId: string;
  txRef: ReturnType<typeof doc>;
  parentRef: ReturnType<typeof doc> | null;
  einvoiceRef: ReturnType<typeof doc> | null;
}

const PASSTHROUGH_ERROR_PREFIXES = [
  'Hóa đơn điện tử trùng lặp:',
  'Chỉ có thể ',
  'Không tìm thấy ',
  'Số tiền hoàn ',
  'Tổng số tiền hoàn ',
];

/** Lỗi nghiệp vụ do chính hàm ghi sổ ném ra trong lúc ghi (không phải lỗi quyền / mạng). */
export class LedgerGuardError extends Error {}

function isSystemLedgerEntry(params: PostLedgerTransactionParams): boolean {
  return (
    Boolean(params.systemKind) ||
    params.transferTag === 'CARRY_OVER_OUT' ||
    params.transferTag === 'CARRY_OVER_IN'
  );
}

function prepareLedgerEntry(params: PostLedgerTransactionParams): PreparedLedgerEntry {
  assertFundPermissionForAction({
    workspace: params.workspace,
    actorMember: params.actorMember,
    fundId: params.fundId,
    txType: params.txType,
    fundPermissions: params.fundPermissions,
    action: "CREATE",
  });
  if (isSystemLedgerEntry(params)) {
    const role = getEffectiveWorkspaceRole(params.workspace, params.actorMember);
    if (role !== 'OWNER' && role !== 'ADMIN') {
      throw new Error('Chỉ Chủ quỹ hoặc Quản trị viên mới được ghi bút toán kết chuyển / quyết toán.');
    }
  }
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

  const txId = params.txId || generateId('tx');
  return {
    params,
    baseAmt,
    cleanTax,
    cleanInv,
    einvoiceLockKey,
    needsApproval,
    txId,
    txRef: doc(db, 'workspaces', params.workspace.id, 'transactions', txId),
    parentRef: params.parentTransactionId
      ? doc(db, "workspaces", params.workspace.id, "transactions", params.parentTransactionId)
      : null,
    einvoiceRef: einvoiceLockKey
      ? doc(db, 'workspaces', params.workspace.id, 'einvoice_index', einvoiceLockKey)
      : null,
  };
}

type LedgerTransactionHandle = Parameters<Parameters<typeof runTransaction>[1]>[0];

/**
 * Cách ghi sổ chung duy nhất: ghi một hoặc nhiều bút toán (kèm các thay đổi đi theo) trong
 * MỘT lần ghi Firestore. Nếu mạng rớt giữa chừng thì không có gì được ghi, thử lại an toàn.
 * - guard: đọc / kiểm tra thêm trước khi ghi (vd. kỳ nguồn chưa khóa sổ). Ném LedgerGuardError để dừng.
 * - extraWrites: các thay đổi khác cần ghi cùng lúc (vd. tạo kỳ mới, đánh dấu nợ đã thu).
 */
export async function commitLedgerEntries(options: {
  workspace: Workspace;
  entries: PostLedgerTransactionParams[];
  guard?: (transaction: LedgerTransactionHandle) => Promise<void>;
  extraWrites?: (transaction: LedgerTransactionHandle, committedTxs: LedgerTransaction[]) => void;
}): Promise<LedgerTransaction[]> {
  const workspace = options.workspace;
  if (options.entries.some((e) => e.workspace.id !== workspace.id)) {
    throw new Error('Các bút toán ghi cùng lúc phải thuộc cùng một quỹ.');
  }
  const uid = requireUid();
  const prepared = options.entries.map(prepareLedgerEntry);
  const wsRef = doc(db, 'workspaces', workspace.id);
  const now = nowIso();
  const path = prepared[0]
    ? `workspaces/${workspace.id}/transactions/${prepared[0].txId}`
    : `workspaces/${workspace.id}`;

  try {
    const committedTxs = await runTransaction(db, async (transaction) => {
      const wsSnap = await transaction.get(wsRef);
      const rawSeq = wsSnap.exists()
        ? (wsSnap.data() as Workspace).next_server_seq
        : workspace.next_server_seq;
      const currentSeq =
        typeof rawSeq === "number" && Number.isInteger(rawSeq) && rawSeq >= 0 ? rawSeq : 1;

      if (options.guard) await options.guard(transaction);

      const parentTypes: Array<TxType | ''> = [];
      for (const entry of prepared) {
        let detectedParentType: TxType | '' = '';
        if (entry.parentRef) {
          const parentSnap = await transaction.get(entry.parentRef);
          if (!parentSnap.exists()) {
            throw new Error("Không tìm thấy giao dịch gốc để thực hiện hoàn tác / hoàn tiền / hoàn ứng.");
          }
          const parentData = parentSnap.data() as LedgerTransaction;
          const parentMustBeApproved =
            entry.params.txType === "REFUND" || entry.params.txType === "SETTLE_ADVANCE";
          if (parentMustBeApproved && parentData.status !== "APPROVED") {
            throw new Error("Chỉ có thể hoàn tác, hoàn tiền hoặc hoàn ứng đối với giao dịch đã được duyệt.");
          }
          detectedParentType = parentData.tx_type;
          if (entry.params.txType === "REFUND" && entry.baseAmt > parentData.base_amount) {
            throw new Error("Số tiền hoàn không được vượt quá số tiền của giao dịch gốc.");
          }
        }
        parentTypes.push(detectedParentType);

        if (entry.einvoiceRef) {
          const existingLock = await transaction.get(entry.einvoiceRef);
          if (existingLock.exists()) {
            throw new Error(
              `Hóa đơn điện tử trùng lặp: MST ${entry.cleanTax} · Số HĐ ${entry.cleanInv} đã được thanh toán trước đó!`,
            );
          }
        }
      }

      // Cả lô dùng chung một số thứ tự: luật Firestore chỉ cho tăng next_server_seq thêm 1 mỗi lần ghi.
      const seq = Math.max(1, currentSeq);
      const txs = prepared.map((entry, idx) => {
        const params = entry.params;
        const tx: LedgerTransaction = {
          id: entry.txId,
          workspace_id: workspace.id,
          cycle_id: params.cycle.id,
          server_seq: seq,
          tx_type: params.txType,
          status: entry.needsApproval ? 'PENDING' : 'APPROVED',
          title: params.title.trim().slice(0, 200),
          notes: (params.notes ?? '').trim().slice(0, 500),
          payer_member_id: params.payerMemberId || SYSTEM_POOL_ID,
          fund_id: params.fundId || '',
          to_fund_id: params.toFundId || '',
          payment_account_id: params.paymentAccountId || '',
          to_payment_account_id: params.toPaymentAccountId || '',
          original_amount: Math.max(0, Math.round(params.originalAmount)),
          original_currency: (params.originalCurrency || workspace.base_currency).slice(0, 8),
          exchange_rate: Number(params.exchangeRate) > 0 ? Number(params.exchangeRate) : 1,
          base_amount: entry.baseAmt,
          split_mode: params.splitMode,
          splits: params.splits.slice(0, 50).map((s) => ({
            member_id: s.member_id,
            weight: Number.isFinite(Number(s.weight)) ? Math.max(0, Number(s.weight)) : 1,
            amount: Math.round(s.amount),
          })),
          parent_transaction_id: params.parentTransactionId || '',
          transfer_tag: params.transferTag || '',
          system_kind: params.systemKind || '',
          parent_tx_type: parentTypes[idx],
          e_invoice_tax_code: entry.cleanTax,
          e_invoice_number: entry.cleanInv,
          receipt_filename: (params.receiptFilename ?? '').slice(0, 200),
          created_by_uid: uid,
          created_by_member_id: params.actorMember.id,
          approved_by_member_id: entry.needsApproval ? '' : params.actorMember.id,
          occurred_at: params.occurredAt || getLocalTodayIso(),
          created_at: now,
          updated_at: now,
        };
        transaction.set(entry.txRef, tx);
        if (entry.einvoiceRef) {
          transaction.set(entry.einvoiceRef, {
            id: entry.einvoiceLockKey,
            workspace_id: workspace.id,
            tax_code: entry.cleanTax,
            invoice_number: entry.cleanInv,
            transaction_id: entry.txId,
            created_at: now,
          });
        }
        return tx;
      });
      if (txs.length > 0) {
        transaction.update(wsRef, {
          next_server_seq: currentSeq + 1,
          updated_at: now,
        });
      }
      options.extraWrites?.(transaction, txs);
      return txs;
    });

    for (const committedTx of committedTxs) {
      const actor = prepared.find((p) => p.txId === committedTx.id)?.params.actorMember;
      try {
        await appendAuditLog({
          workspaceId: workspace.id,
          actorMemberId: actor?.id || committedTx.created_by_member_id,
          actorName: actor?.display_name || '',
          action: `POST_${committedTx.tx_type}`,
          entityType: 'TRANSACTION',
          entityId: committedTx.id,
          newSummary: `#${committedTx.server_seq} ${committedTx.title} · ${committedTx.base_amount} ${workspace.base_currency} (${committedTx.status})`,
        });
      } catch (auditErr) {
        reportClientError('Firestore', auditErr, {
          operationType: 'AUDIT_LOG',
        });
      }
    }

    return committedTxs;
  } catch (err) {
    if (
      err instanceof LedgerGuardError ||
      (err instanceof Error && PASSTHROUGH_ERROR_PREFIXES.some((prefix) => err.message.startsWith(prefix)))
    ) {
      throw err;
    }
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function postLedgerTransaction(params: PostLedgerTransactionParams): Promise<LedgerTransaction> {
  const [tx] = await commitLedgerEntries({ workspace: params.workspace, entries: [params] });
  return tx;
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
