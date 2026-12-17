import {
  collection,
  doc,
  getDocs,
  query,
  runTransaction,
  where,
  writeBatch,
} from "../../lib/dataStore.ts";
import { db, handleFirestoreError, OperationType } from "../../lib/firebase.ts";
import {
  ContributionRequest,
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
import { findSplitShapeProblem } from "../../core/splitIntegrity.ts";
import {
  generateId,
  getEffectiveWorkspaceRole,
  getLocalTodayIso,
} from "../../core/ledgerMath.ts";
import {
  auditLogIdFor,
  auditLogRef,
  buildAuditLog,
  nowIso,
  requireUid,
} from "./shared.ts";

/**
 * Extracts a linked ContributionRequest ID from a CONTRIBUTION transaction's notes
 * (supports both manual/webhook notes and unmatched allocation tags).
 */
export function extractContributionRequestIdFromNotes(notes?: string): string {
  const raw = (notes || '').trim();
  if (!raw) return '';
  const tagMatch = raw.match(/\[CONTRIB_REQ:([a-zA-Z0-9_-]+)\]/);
  if (tagMatch?.[1]) return tagMatch[1];
  const noteMatch = raw.match(/Xác nhận thu từ yêu cầu\s+([a-zA-Z0-9_-]+)/);
  return noteMatch?.[1] || '';
}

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
 * while equal/weighted/percentage splits may exceed it by at most 1 unit per member (older entries were
 * ceil-rounded; new ones sum exactly). Shape checks are shared with the balance math via splitIntegrity.
 */
export function validateTransactionSplitSum(
  baseAmt: number,
  splits: TransactionSplit[],
  splitMode: SplitMode,
  transferTag?: string,
): void {
  const shapeProblem = findSplitShapeProblem(splits, transferTag);
  if (shapeProblem === 'TOO_MANY') {
    throw new Error(
      'Mỗi giao dịch chỉ hỗ trợ chia tối đa 50 thành viên. Vui lòng tách thành nhiều phiếu hoặc chia theo nhóm.',
    );
  }
  if (shapeProblem === 'BAD_SHAPE') {
    throw new Error('Số tiền phân bổ của thành viên không hợp lệ.');
  }
  if (shapeProblem === 'NEGATIVE') {
    throw new Error('Số tiền phân bổ của thành viên không được âm.');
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
  reversalLockRef: ReturnType<typeof doc> | null;
}

const PASSTHROUGH_ERROR_PREFIXES = [
  'Hóa đơn điện tử trùng lặp:',
  'Giao dịch này đã được hoàn tác',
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
    reversalLockRef: isCappedParentChild(params.txType, params.parentTransactionId)
      ? doc(db, 'workspaces', params.workspace.id, 'reversal_locks', params.parentTransactionId!)
      : null,
  };
}

type LedgerTransactionHandle = Parameters<Parameters<typeof runTransaction>[1]>[0];

/** Loại giao dịch con bị giới hạn tổng theo giao dịch gốc: hoàn tiền/hoàn tác, hoàn ứng và hoàn tác chuyển quỹ. */
export function isCappedParentChild(txType: TxType, parentTransactionId?: string): boolean {
  if (!parentTransactionId) return false;
  return txType === "REFUND" || txType === "SETTLE_ADVANCE" || txType === "TRANSFER";
}

/**
 * Đọc từ máy chủ tổng các khoản hoàn / hoàn ứng / hoàn tác chuyển quỹ đã ghi cho một giao dịch gốc,
 * cộng gộp cả nhánh APPROVED lẫn PENDING (kể cả SETTLE_ADVANCE + REFUND chung một khoản Tạm ứng).
 */
async function fetchCappedChildrenTotals(params: {
  workspaceId: string;
  parentTransactionId: string;
  excludeTxId?: string;
}): Promise<{ all: number; approved: number }> {
  const snap = await getDocs(
    query(
      collection(db, "workspaces", params.workspaceId, "transactions"),
      where("workspace_id", "==", params.workspaceId),
      where("parent_transaction_id", "==", params.parentTransactionId),
    ),
  );
  let all = 0;
  let approved = 0;
  for (const d of snap.docs) {
    const t = d.data() as LedgerTransaction;
    if (t.id === params.excludeTxId) continue;
    if (!isCappedParentChild(t.tx_type, t.parent_transaction_id)) continue;
    if (t.status === "APPROVED") {
      approved += t.base_amount;
      all += t.base_amount;
    } else if (t.status === "PENDING") {
      all += t.base_amount;
    }
  }
  return { all, approved };
}

/** Một cách kiểm tra chung cho lúc ghi và lúc duyệt: tổng các khoản con không vượt giao dịch gốc. */
export function assertWithinParentCap(params: {
  txType: TxType;
  parentAmount: number;
  priorTotal: number;
  amount: number;
}): void {
  if (
    params.txType !== "REFUND" &&
    params.txType !== "SETTLE_ADVANCE" &&
    params.txType !== "TRANSFER"
  ) {
    return;
  }
  const total = params.priorTotal + params.amount;
  if (total <= params.parentAmount) return;
  const remaining = Math.max(0, params.parentAmount - params.priorTotal);
  const label =
    params.txType === "SETTLE_ADVANCE"
      ? "Tổng số tiền hoàn ứng"
      : params.txType === "TRANSFER"
        ? "Tổng số tiền hoàn tác chuyển quỹ"
        : "Tổng số tiền hoàn";
  throw new Error(
    `${label} (${total}) vượt quá giao dịch gốc (${params.parentAmount}). Phần còn có thể hoàn: ${remaining}.`,
  );
}

/**
 * Cách ghi sổ chung duy nhất: ghi một hoặc nhiều bút toán (kèm các thay đổi đi theo) trong
 * MỘT lần ghi Firestore. Nếu mạng rớt giữa chừng thì không có gì được ghi, thử lại an toàn.
 * - guard: đọc / kiểm tra thêm trước khi ghi (vd. kỳ nguồn chưa khóa sổ). Ném LedgerGuardError để dừng.
 * - beforeWrites: ghi các khóa bổ sung trước khi ghi bút toán (chỉ chạy sau khi tất cả lệnh đọc đã xong).
 * - extraWrites: các thay đổi khác cần ghi cùng lúc (vd. tạo kỳ mới, đánh dấu nợ đã thu).
 */
export async function commitLedgerEntries(options: {
  workspace: Workspace;
  entries: PostLedgerTransactionParams[];
  guard?: (transaction: LedgerTransactionHandle) => Promise<void>;
  beforeWrites?: (transaction: LedgerTransactionHandle) => void;
  extraWrites?: (transaction: LedgerTransactionHandle, committedTxs: LedgerTransaction[]) => void;
}): Promise<LedgerTransaction[]> {
  const workspace = options.workspace;
  if (workspace.archived) {
    throw new Error('Quỹ đã lưu trữ nên không thể ghi thêm giao dịch mới.');
  }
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

  // Tổng các khoản con đã có theo từng giao dịch gốc (gộp mọi loại hoàn/hoàn ứng/hoàn tác), đọc trước khi ghi.
  const priorAllByParent = new Map<string, number>();
  const priorApprovedByParent = new Map<string, number>();
  for (const entry of prepared) {
    const parentId = entry.params.parentTransactionId;
    if (!parentId || !isCappedParentChild(entry.params.txType, parentId)) continue;
    if (priorAllByParent.has(parentId)) continue;
    const totals = await fetchCappedChildrenTotals({
      workspaceId: workspace.id,
      parentTransactionId: parentId,
    });
    priorAllByParent.set(parentId, totals.all);
    priorApprovedByParent.set(parentId, totals.approved);
  }

  try {
    const committedTxs = await runTransaction(db, async (transaction) => {
      const wsSnap = await transaction.get(wsRef);
      const rawSeq = wsSnap.exists()
        ? (wsSnap.data() as Workspace).next_server_seq
        : workspace.next_server_seq;
      const currentSeq =
        typeof rawSeq === "number" && Number.isInteger(rawSeq) && rawSeq >= 0 ? rawSeq : 1;

      const existingByTxId = new Map<string, LedgerTransaction>();
      for (const entry of prepared) {
        if (!entry.params.txId) continue;
        const existingTxSnap = await transaction.get(entry.txRef);
        if (existingTxSnap.exists()) {
          existingByTxId.set(entry.txId, existingTxSnap.data() as LedgerTransaction);
        }
      }
      if (
        existingByTxId.size === prepared.length &&
        prepared.length > 0 &&
        !options.extraWrites &&
        !options.beforeWrites
      ) {
        return prepared.map((e) => existingByTxId.get(e.txId)!);
      }

      if (options.guard) await options.guard(transaction);

      const batchAllByParent = new Map(priorAllByParent);
      const batchApprovedByParent = new Map(priorApprovedByParent);
      const lockStates = new Map<
        string,
        {
          ref: ReturnType<typeof doc>;
          exists: boolean;
          total: number;
          approved: number;
          lastTxId: string;
          lastTxType: TxType;
        }
      >();
      const touchedLockParents = new Set<string>();
      const contribReqLive = new Map<
        string,
        { ref: ReturnType<typeof doc>; expected: number; paid: number }
      >();
      const contribReqPatches = new Map<
        string,
        { ref: ReturnType<typeof doc>; paid_amount: number; status: ContributionRequest['status'] }
      >();
      const parentTypes: Array<TxType | ''> = [];
      for (const entry of prepared) {
        let detectedParentType: TxType | '' = '';
        if (entry.parentRef) {
          const parentSnap = await transaction.get(entry.parentRef);
          if (!parentSnap.exists()) {
            throw new Error("Không tìm thấy giao dịch gốc để thực hiện hoàn tác / hoàn tiền / hoàn ứng.");
          }
          const parentData = parentSnap.data() as LedgerTransaction;
          const cappedChild = isCappedParentChild(entry.params.txType, entry.params.parentTransactionId);
          if (cappedChild && parentData.status !== "APPROVED") {
            throw new Error("Chỉ có thể hoàn tác, hoàn tiền hoặc hoàn ứng đối với giao dịch đã được duyệt.");
          }
          detectedParentType = parentData.tx_type;
          if (
            (entry.params.txType === "REFUND" || (entry.params.txType === "TRANSFER" && cappedChild)) &&
            entry.baseAmt > parentData.base_amount
          ) {
            throw new Error("Số tiền hoàn không được vượt quá số tiền của giao dịch gốc.");
          }
          if (entry.reversalLockRef) {
            let lockState = lockStates.get(parentData.id);
            if (!lockState) {
              const existingReversalLock = await transaction.get(entry.reversalLockRef);
              if (existingReversalLock.exists()) {
                const lockData = existingReversalLock.data() as Record<string, unknown>;
                if (typeof lockData.total_amount !== "number") {
                  throw new LedgerGuardError("Giao dịch này đã được hoàn tác / hoàn ứng đủ 100% trước đó.");
                }
                lockState = {
                  ref: entry.reversalLockRef,
                  exists: true,
                  total: Number(lockData.total_amount),
                  approved: Number(lockData.approved_amount ?? 0),
                  lastTxId: String(lockData.transaction_id || ""),
                  lastTxType: (lockData.tx_type as TxType) || entry.params.txType,
                };
              } else {
                lockState = {
                  ref: entry.reversalLockRef,
                  exists: false,
                  total: 0,
                  approved: 0,
                  lastTxId: "",
                  lastTxType: entry.params.txType,
                };
              }
              lockStates.set(parentData.id, lockState);
            }
            if (cappedChild && !existingByTxId.has(entry.txId)) {
              const effectivePrior = Math.max(batchAllByParent.get(parentData.id) ?? 0, lockState.total);
              const effectivePriorApproved = Math.max(
                batchApprovedByParent.get(parentData.id) ?? 0,
                lockState.approved,
              );
              assertWithinParentCap({
                txType: entry.params.txType,
                parentAmount: parentData.base_amount,
                priorTotal: effectivePrior,
                amount: entry.baseAmt,
              });
              // Nhiều khoản con cho cùng một giao dịch gốc trong cùng lần ghi cũng được cộng dồn vào lock.
              lockState.total = effectivePrior + entry.baseAmt;
              lockState.approved = effectivePriorApproved + (entry.needsApproval ? 0 : entry.baseAmt);
              lockState.lastTxId = entry.txId;
              lockState.lastTxType = entry.params.txType;
              batchAllByParent.set(parentData.id, lockState.total);
              batchApprovedByParent.set(parentData.id, lockState.approved);
              touchedLockParents.add(parentData.id);
            }
          } else if (cappedChild && !existingByTxId.has(entry.txId)) {
            const effectivePrior = batchAllByParent.get(parentData.id) ?? 0;
            assertWithinParentCap({
              txType: entry.params.txType,
              parentAmount: parentData.base_amount,
              priorTotal: effectivePrior,
              amount: entry.baseAmt,
            });
            batchAllByParent.set(parentData.id, effectivePrior + entry.baseAmt);
          }

          if (
            entry.params.txType === "REFUND" &&
            !entry.needsApproval &&
            !existingByTxId.has(entry.txId) &&
            parentData.tx_type === "CONTRIBUTION"
          ) {
            const actorRole = getEffectiveWorkspaceRole(workspace, entry.params.actorMember);
            if (actorRole === "OWNER" || actorRole === "ADMIN") {
              const reqId = extractContributionRequestIdFromNotes(parentData.notes);
              if (reqId) {
                let state = contribReqLive.get(reqId);
                if (!state) {
                  const reqRef = doc(db, "workspaces", workspace.id, "contribution_requests", reqId);
                  const reqSnap = await transaction.get(reqRef);
                  if (reqSnap.exists()) {
                    const reqData = reqSnap.data() as ContributionRequest;
                    state = {
                      ref: reqRef,
                      expected: Math.max(0, Math.round(reqData.expected_amount)),
                      paid: Math.max(0, Math.round(reqData.paid_amount)),
                    };
                    contribReqLive.set(reqId, state);
                  }
                }
                if (state) {
                  const nextPaid = Math.max(0, state.paid - entry.baseAmt);
                  state.paid = nextPaid;
                  const nextStatus: ContributionRequest["status"] =
                    nextPaid >= state.expected ? "PAID" : nextPaid > 0 ? "PARTIAL" : "UNPAID";
                  contribReqPatches.set(reqId, {
                    ref: state.ref,
                    paid_amount: nextPaid,
                    status: nextStatus,
                  });
                }
              }
            }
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

      options.beforeWrites?.(transaction);

      // Cả lô dùng chung một số thứ tự: luật Firestore chỉ cho tăng next_server_seq thêm 1 mỗi lần ghi.
      const seq = Math.max(1, currentSeq);
      let wroteAnyNewTx = false;
      const txs = prepared.map((entry, idx) => {
        const preExisting = existingByTxId.get(entry.txId);
        if (preExisting) return preExisting;
        wroteAnyNewTx = true;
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
        // Nhật ký ghi cùng lần với giao dịch: không có chuyện giao dịch đã lưu mà nhật ký thì thiếu.
        const auditId = auditLogIdFor(tx.id, 'post');
        transaction.set(
          auditLogRef(workspace.id, auditId),
          buildAuditLog(
            {
              workspaceId: workspace.id,
              actorMemberId: params.actorMember.id,
              actorName: params.actorMember.display_name,
              action: `POST_${tx.tx_type}`,
              entityType: 'TRANSACTION',
              entityId: tx.id,
              newSummary: `#${tx.server_seq} ${tx.title} · ${tx.base_amount} ${workspace.base_currency} (${tx.status})`,
            },
            auditId,
          ),
        );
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
      for (const parentId of touchedLockParents) {
        const lockState = lockStates.get(parentId);
        if (!lockState) continue;
        if (!lockState.exists) {
          transaction.set(lockState.ref, {
            id: parentId,
            workspace_id: workspace.id,
            parent_transaction_id: parentId,
            transaction_id: lockState.lastTxId,
            tx_type: lockState.lastTxType,
            total_amount: lockState.total,
            approved_amount: lockState.approved,
            created_at: now,
            updated_at: now,
          });
        } else {
          transaction.update(lockState.ref, {
            transaction_id: lockState.lastTxId,
            tx_type: lockState.lastTxType,
            total_amount: lockState.total,
            approved_amount: lockState.approved,
            updated_at: now,
          });
        }
      }
      if (wroteAnyNewTx) {
        transaction.update(wsRef, {
          next_server_seq: currentSeq + 1,
          updated_at: now,
        });
      }
      for (const patch of contribReqPatches.values()) {
        transaction.update(patch.ref, {
          paid_amount: patch.paid_amount,
          status: patch.status,
        });
      }
      options.extraWrites?.(transaction, txs);
      return txs;
    });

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

export function canActorReviewPendingTransaction(params: {
  workspace?: Workspace;
  actorMember?: WorkspaceMember;
  tx: LedgerTransaction;
  fundPermissions?: FundPermission[];
  cycleStatus?: Cycle['status'];
}): boolean {
  if (!params.actorMember || params.workspace?.archived || params.cycleStatus === 'CLOSED') {
    return false;
  }
  if (params.tx.status !== 'PENDING') return false;
  if (
    params.workspace?.mode === 'ORGANIZATION' &&
    (params.workspace.member_uids?.length ?? 1) > 1 &&
    params.actorMember.id === params.tx.created_by_member_id
  ) {
    return false;
  }
  try {
    assertFundPermissionForAction({
      workspace: params.workspace,
      actorMember: params.actorMember,
      fundId: params.tx.fund_id,
      txType: params.tx.tx_type,
      fundPermissions: params.fundPermissions,
      action: 'APPROVE',
    });
    return true;
  } catch {
    return false;
  }
}

export function canActorEditPendingTransaction(params: {
  workspace?: Workspace;
  actorMember?: WorkspaceMember;
  tx: LedgerTransaction;
  fundPermissions?: FundPermission[];
  cycleStatus?: Cycle['status'];
}): boolean {
  if (!params.actorMember || params.workspace?.archived || params.cycleStatus === 'CLOSED') {
    return false;
  }
  if (params.tx.status !== 'PENDING') return false;
  const wsRole = getEffectiveWorkspaceRole(params.workspace, params.actorMember);
  if (
    wsRole !== 'OWNER' &&
    wsRole !== 'ADMIN' &&
    params.tx.created_by_member_id !== params.actorMember.id
  ) {
    return false;
  }
  try {
    assertFundPermissionForAction({
      workspace: params.workspace,
      actorMember: params.actorMember,
      fundId: params.tx.fund_id,
      txType: params.tx.tx_type,
      fundPermissions: params.fundPermissions,
      action: 'CREATE',
    });
    return true;
  } catch {
    return false;
  }
}

export async function reviewPendingTransaction(params: {
  workspaceId: string;
  workspace?: Workspace;
  tx: LedgerTransaction;
  decision: 'APPROVED' | 'REJECTED';
  approver: WorkspaceMember;
  fundPermissions?: FundPermission[];
}): Promise<void> {
  if (params.workspace?.archived) {
    throw new Error('Quỹ đã lưu trữ nên không thể duyệt hoặc từ chối giao dịch.');
  }
  if (params.tx.status !== 'PENDING') {
    throw new Error('Chỉ có thể duyệt hoặc từ chối giao dịch đang chờ duyệt.');
  }
  if (
    params.workspace?.mode === 'ORGANIZATION' &&
    (params.workspace.member_uids?.length ?? 1) > 1 &&
    params.approver.id === params.tx.created_by_member_id
  ) {
    throw new Error('Bạn là người tạo đề nghị này nên cần một người duyệt khác xác nhận.');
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
  const isCapped = isCappedParentChild(params.tx.tx_type, params.tx.parent_transaction_id);
  const priorTotals =
    params.decision === 'APPROVED' && isCapped
      ? await fetchCappedChildrenTotals({
          workspaceId: params.workspaceId,
          parentTransactionId: params.tx.parent_transaction_id,
          excludeTxId: params.tx.id,
        })
      : { all: 0, approved: 0 };

  const oldLockKey =
    params.decision === 'REJECTED'
      ? buildEInvoiceLockKey(params.tx.e_invoice_tax_code, params.tx.e_invoice_number)
      : '';
  const now = nowIso();
  const statusPatch = {
    status: params.decision,
    approved_by_member_id: params.approver.id,
    updated_at: now,
  };
  // Nhật ký duyệt/từ chối ghi cùng lần với việc đổi trạng thái.
  const auditId = auditLogIdFor(params.tx.id, params.decision === 'APPROVED' ? 'approve' : 'reject');
  const auditDocRef = auditLogRef(params.workspaceId, auditId);
  const auditLog = buildAuditLog(
    {
      workspaceId: params.workspaceId,
      actorMemberId: params.approver.id,
      actorName: params.approver.display_name,
      action: params.decision === 'APPROVED' ? 'APPROVE_TRANSACTION' : 'REJECT_TRANSACTION',
      entityType: 'TRANSACTION',
      entityId: params.tx.id,
      oldSummary: `status=PENDING · ${params.tx.base_amount}`,
      newSummary: `status=${params.decision} · ${params.tx.title}`,
    },
    auditId,
  );

  try {
    if (isCapped || oldLockKey) {
      await runTransaction(db, async (transaction) => {
        const txSnap = await transaction.get(txRef);
        if (!txSnap.exists() || (txSnap.data() as LedgerTransaction).status !== 'PENDING') {
          throw new LedgerGuardError('Chỉ có thể duyệt hoặc từ chối giao dịch đang chờ duyệt.');
        }
        const liveTx = txSnap.data() as LedgerTransaction;
        const liveIsCapped = isCappedParentChild(liveTx.tx_type, liveTx.parent_transaction_id);
        const parentRef =
          params.decision === 'APPROVED' && liveIsCapped
            ? doc(db, 'workspaces', params.workspaceId, 'transactions', liveTx.parent_transaction_id)
            : null;
        const reversalLockRef = liveIsCapped
          ? doc(db, 'workspaces', params.workspaceId, 'reversal_locks', liveTx.parent_transaction_id)
          : null;
        const liveOldLockKey =
          params.decision === 'REJECTED'
            ? buildEInvoiceLockKey(liveTx.e_invoice_tax_code, liveTx.e_invoice_number)
            : '';
        const einvoiceLockRef = liveOldLockKey
          ? doc(db, 'workspaces', params.workspaceId, 'einvoice_index', liveOldLockKey)
          : null;

        const parentSnap = parentRef ? await transaction.get(parentRef) : null;
        const reversalSnap = reversalLockRef ? await transaction.get(reversalLockRef) : null;
        const einvoiceSnap = einvoiceLockRef ? await transaction.get(einvoiceLockRef) : null;

        let lockData: Record<string, unknown> | undefined;
        let isLegacyLock = false;
        let lockTotal = 0;
        let lockApproved = 0;
        let nextApproved = 0;
        let nextTotal = 0;
        let contribReqPatch: {
          ref: ReturnType<typeof doc>;
          paid_amount: number;
          status: ContributionRequest['status'];
        } | null = null;

        if (params.decision === 'APPROVED' && liveIsCapped) {
          if (!parentSnap || !parentSnap.exists()) {
            throw new LedgerGuardError('Không tìm thấy giao dịch gốc để thực hiện hoàn tác / hoàn tiền / hoàn ứng.');
          }
          const parentData = parentSnap.data() as LedgerTransaction;
          if (parentData.status !== 'APPROVED') {
            throw new LedgerGuardError('Chỉ có thể hoàn tác, hoàn tiền hoặc hoàn ứng đối với giao dịch đã được duyệt.');
          }
          lockData = reversalSnap?.exists() ? (reversalSnap.data() as Record<string, unknown>) : undefined;
          isLegacyLock = Boolean(lockData && typeof lockData.total_amount !== 'number');
          if (isLegacyLock && lockData?.transaction_id !== liveTx.id) {
            throw new LedgerGuardError('Giao dịch này đã được hoàn tác / hoàn ứng đủ 100% trước đó.');
          }
          lockTotal = lockData && typeof lockData.total_amount === 'number' ? Number(lockData.total_amount) : 0;
          lockApproved = lockData && typeof lockData.approved_amount === 'number' ? Number(lockData.approved_amount) : 0;
          const effectivePriorApproved = Math.max(priorTotals.approved, lockApproved);
          assertWithinParentCap({
            txType: liveTx.tx_type,
            parentAmount: parentData.base_amount,
            priorTotal: effectivePriorApproved,
            amount: liveTx.base_amount,
          });
          nextApproved = effectivePriorApproved + liveTx.base_amount;
          nextTotal = Math.min(
            parentData.base_amount,
            Math.max(lockTotal, nextApproved, priorTotals.all + liveTx.base_amount),
          );

          if (liveTx.tx_type === 'REFUND' && parentData.tx_type === 'CONTRIBUTION') {
            const approverRole = getEffectiveWorkspaceRole(params.workspace, params.approver);
            if (approverRole === 'OWNER' || approverRole === 'ADMIN') {
              const reqId = extractContributionRequestIdFromNotes(parentData.notes);
              if (reqId) {
                const reqRef = doc(db, 'workspaces', params.workspaceId, 'contribution_requests', reqId);
                const reqSnap = await transaction.get(reqRef);
                if (reqSnap.exists()) {
                  const liveReq = reqSnap.data() as ContributionRequest;
                  const nextPaid = Math.max(0, Math.round(liveReq.paid_amount) - liveTx.base_amount);
                  contribReqPatch = {
                    ref: reqRef,
                    paid_amount: nextPaid,
                    status:
                      nextPaid >= Math.round(liveReq.expected_amount)
                        ? 'PAID'
                        : nextPaid > 0
                          ? 'PARTIAL'
                          : 'UNPAID',
                  };
                }
              }
            }
          }
        }

        transaction.update(txRef, statusPatch);
        transaction.set(auditDocRef, auditLog);
        if (contribReqPatch) {
          transaction.update(contribReqPatch.ref, {
            paid_amount: contribReqPatch.paid_amount,
            status: contribReqPatch.status,
          });
        }

        if (params.decision === 'APPROVED' && liveIsCapped && reversalLockRef && !isLegacyLock) {
          if (!reversalSnap?.exists()) {
            transaction.set(reversalLockRef, {
              id: liveTx.parent_transaction_id,
              workspace_id: params.workspaceId,
              parent_transaction_id: liveTx.parent_transaction_id,
              transaction_id: liveTx.id,
              tx_type: liveTx.tx_type,
              total_amount: nextTotal,
              approved_amount: nextApproved,
              created_at: now,
              updated_at: now,
            });
          } else {
            transaction.update(reversalLockRef, {
              total_amount: nextTotal,
              approved_amount: nextApproved,
              transaction_id: liveTx.id,
              tx_type: liveTx.tx_type,
              updated_at: now,
            });
          }
        } else if (params.decision === 'REJECTED') {
          if (einvoiceLockRef && einvoiceSnap?.exists() && einvoiceSnap.data()?.transaction_id === liveTx.id) {
            transaction.delete(einvoiceLockRef);
          }
          if (reversalLockRef && reversalSnap?.exists()) {
            const rejLock = reversalSnap.data() as Record<string, unknown>;
            if (typeof rejLock.total_amount !== 'number') {
              if (rejLock.transaction_id === liveTx.id) {
                transaction.delete(reversalLockRef);
              }
            } else {
              const curApproved = Number(rejLock.approved_amount ?? 0);
              const updatedTotal = Math.max(curApproved, Number(rejLock.total_amount) - liveTx.base_amount);
              if (updatedTotal === 0 && curApproved === 0 && rejLock.transaction_id === liveTx.id) {
                transaction.delete(reversalLockRef);
              } else {
                transaction.update(reversalLockRef, {
                  total_amount: updatedTotal,
                  approved_amount: curApproved,
                  transaction_id: liveTx.id,
                  updated_at: now,
                });
              }
            }
          }
        }
      });
    } else {
      const batch = writeBatch(db);
      batch.update(txRef, statusPatch);
      batch.set(auditDocRef, auditLog);
      await batch.commit();
    }
  } catch (err) {
    if (
      err instanceof LedgerGuardError ||
      (err instanceof Error && PASSTHROUGH_ERROR_PREFIXES.some((prefix) => err.message.startsWith(prefix)))
    ) {
      throw err;
    }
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
  if (params.workspace.archived) {
    throw new Error('Quỹ đã lưu trữ nên không thể chỉnh sửa giao dịch.');
  }
  if (params.tx.status !== 'PENDING') {
    throw new Error('Chỉ có thể chỉnh sửa giao dịch khi còn ở trạng thái Chờ duyệt.');
  }
  const wsRole = getEffectiveWorkspaceRole(params.workspace, params.actorMember);
  if (
    wsRole !== 'OWNER' &&
    wsRole !== 'ADMIN' &&
    params.tx.created_by_member_id !== params.actorMember.id
  ) {
    throw new Error('Chỉ người tạo hoặc Quản trị viên mới có quyền chỉnh sửa giao dịch đang chờ duyệt.');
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
  const isCapped = isCappedParentChild(params.tx.tx_type, params.tx.parent_transaction_id);
  const priorOthers = isCapped
    ? (
        await fetchCappedChildrenTotals({
          workspaceId: params.workspace.id,
          parentTransactionId: params.tx.parent_transaction_id,
          excludeTxId: params.tx.id,
        })
      ).all
    : 0;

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
      const txSnap = await transaction.get(txRef);
      if (!txSnap.exists() || (txSnap.data() as LedgerTransaction).status !== 'PENDING') {
        throw new LedgerGuardError('Chỉ có thể chỉnh sửa giao dịch khi còn ở trạng thái Chờ duyệt.');
      }
      const liveTx = txSnap.data() as LedgerTransaction;
      const liveIsCapped = isCappedParentChild(liveTx.tx_type, liveTx.parent_transaction_id);
      const parentRef = liveIsCapped
        ? doc(db, 'workspaces', params.workspace.id, 'transactions', liveTx.parent_transaction_id)
        : null;
      const reversalLockRef = liveIsCapped
        ? doc(db, 'workspaces', params.workspace.id, 'reversal_locks', liveTx.parent_transaction_id)
        : null;

      const parentSnap = parentRef ? await transaction.get(parentRef) : null;
      const reversalSnap = reversalLockRef ? await transaction.get(reversalLockRef) : null;

      let isLegacyLock = false;
      let nextLockTotal = 0;
      let nextLockApproved = 0;

      if (liveIsCapped) {
        if (!parentSnap || !parentSnap.exists()) {
          throw new LedgerGuardError('Không tìm thấy giao dịch gốc để thực hiện hoàn tác / hoàn tiền / hoàn ứng.');
        }
        const parentData = parentSnap.data() as LedgerTransaction;
        if (parentData.status !== 'APPROVED') {
          throw new LedgerGuardError('Chỉ có thể hoàn tác, hoàn tiền hoặc hoàn ứng đối với giao dịch đã được duyệt.');
        }
        const lockData = reversalSnap?.exists() ? (reversalSnap.data() as Record<string, unknown>) : undefined;
        isLegacyLock = Boolean(lockData && typeof lockData.total_amount !== 'number');
        if (isLegacyLock && lockData?.transaction_id !== liveTx.id) {
          throw new LedgerGuardError('Giao dịch này đã được hoàn tác / hoàn ứng đủ 100% trước đó.');
        }
        const lockTotal = lockData && typeof lockData.total_amount === 'number' ? Number(lockData.total_amount) : 0;
        const lockApproved = lockData && typeof lockData.approved_amount === 'number' ? Number(lockData.approved_amount) : 0;
        const effectivePrior = Math.max(priorOthers, Math.max(lockApproved, lockTotal - liveTx.base_amount));
        assertWithinParentCap({
          txType: liveTx.tx_type,
          parentAmount: parentData.base_amount,
          priorTotal: effectivePrior,
          amount: baseAmt,
        });
        nextLockTotal = effectivePrior + baseAmt;
        nextLockApproved = lockApproved;
      }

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
      if (liveIsCapped && reversalLockRef && !isLegacyLock) {
        if (!reversalSnap?.exists()) {
          transaction.set(reversalLockRef, {
            id: liveTx.parent_transaction_id,
            workspace_id: params.workspace.id,
            parent_transaction_id: liveTx.parent_transaction_id,
            transaction_id: liveTx.id,
            tx_type: liveTx.tx_type,
            total_amount: nextLockTotal,
            approved_amount: nextLockApproved,
            created_at: now,
            updated_at: now,
          });
        } else {
          transaction.update(reversalLockRef, {
            total_amount: nextLockTotal,
            approved_amount: nextLockApproved,
            transaction_id: liveTx.id,
            tx_type: liveTx.tx_type,
            updated_at: now,
          });
        }
      }
      const auditLog = buildAuditLog({
        workspaceId: params.workspace.id,
        actorMemberId: params.actorMember.id,
        actorName: params.actorMember.display_name,
        action: 'UPDATE_PENDING_TRANSACTION',
        entityType: 'TRANSACTION',
        entityId: params.tx.id,
        oldSummary: `#${params.tx.server_seq} ${params.tx.title} · ${params.tx.base_amount}`,
        newSummary: `#${params.tx.server_seq} ${cleanTitle} · ${baseAmt} (PENDING)`,
      });
      transaction.set(auditLogRef(params.workspace.id, auditLog.id), auditLog);
    });

  } catch (err) {
    if (
      err instanceof LedgerGuardError ||
      (err instanceof Error && PASSTHROUGH_ERROR_PREFIXES.some((prefix) => err.message.startsWith(prefix)))
    ) {
      throw err;
    }
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}
