import {
  BaseRole,
  BillingMode,
  ContributionRequest,
  Cycle,
  CycleFundDelta,
  Fund,
  Lang,
  LedgerTransaction,
  PaymentAccount,
  RecurringCadence,
  RecurringRule,
  SettlementAlgorithm,
  SplitMode,
  SystemKind,
  SYSTEM_POOL_ID,
  TransactionSplit,
  TxType,
  UnmatchedIncoming,
  Workspace,
  WorkspaceMember,
} from '../types/ledger.ts';
import { partitionCountableTransactions } from './splitIntegrity.ts';

/**
 * Resolves a member's authoritative RBAC role from the workspace document first
 * (owner_uid -> member_roles[uid]) before falling back to member.base_role.
 */
export function getEffectiveWorkspaceRole(
  workspace?: Workspace | null,
  actorMember?: WorkspaceMember | null,
): BaseRole {
  if (workspace && actorMember?.user_id) {
    if (workspace.owner_uid === actorMember.user_id) return 'OWNER';
    const mapped = workspace.member_roles?.[actorMember.user_id];
    if (
      mapped === 'OWNER' ||
      mapped === 'ADMIN' ||
      mapped === 'APPROVER' ||
      mapped === 'MEMBER' ||
      mapped === 'VIEWER'
    ) {
      return mapped;
    }
  }
  return actorMember?.base_role ?? 'VIEWER';
}

let globalPrivacyDisplayMask = false;
let globalPrivacyNameMask = false;

export function setGlobalPrivacyDisplayMask(enabled: boolean, maskNames = false): void {
  globalPrivacyDisplayMask = enabled;
  globalPrivacyNameMask = enabled && maskNames;
}

export function isGlobalPrivacyDisplayMaskEnabled(): boolean {
  return globalPrivacyDisplayMask;
}

export function isGlobalPrivacyNameMaskEnabled(): boolean {
  return globalPrivacyNameMask;
}

export function maskBankAccount(accountNo: string, force?: boolean): string {
  if (!accountNo) return '';
  const active = typeof force === 'boolean' ? force : globalPrivacyDisplayMask;
  if (!active) return accountNo;
  const clean = accountNo.trim();
  if (clean.length <= 4) return '••••••';
  return `•••• ${clean.slice(-4)}`;
}

export function maskAccountNumber(accountNumber: string): string {
  const clean = (accountNumber || '').trim();
  if (!clean) return '';
  if (clean.length <= 4) return '••••';
  return `••••${clean.slice(-4)}`;
}

export function maskEmailAddress(email: string, force?: boolean): string {
  if (!email) return '';
  const active = typeof force === 'boolean' ? force : globalPrivacyDisplayMask;
  if (!active) return email;
  const [local, domain] = email.split('@');
  if (!domain) return '••••••';
  const prefix = local.slice(0, Math.min(2, local.length));
  return `${prefix}•••@${domain}`;
}

export function maskDisplayName(name: string, force?: boolean): string {
  if (!name) return '';
  const active = typeof force === 'boolean' ? force : globalPrivacyNameMask;
  if (!active) return name;
  const trimmed = name.trim();
  if (
    !trimmed ||
    trimmed === 'Quỹ chung' ||
    trimmed === 'Shared Pool' ||
    trimmed.startsWith('Cựu thành viên') ||
    trimmed.startsWith('Former Member')
  ) {
    return trimmed;
  }
  const parts = trimmed.split(/\s+/);
  if (parts.length === 1) {
    return `${parts[0].slice(0, 1)}•••`;
  }
  const first = parts[0].slice(0, 1);
  const last = parts[parts.length - 1].slice(0, 1);
  return `${first}••• ${last}••`;
}

const VI_NUMBER_FORMATTER = new Intl.NumberFormat('vi-VN');

/**
 * Format integer minor-unit currency cleanly with tabular precision.
 * VND has 0 decimals; USD/EUR/SGD use integer minor or exact display.
 * Automatically masks on-screen amounts when global Privacy Mode is active
 * unless `options.bypassPrivacy` is explicitly true (used for exports & input math).
 */
export function formatCurrency(
  amount: number,
  currency = 'VND',
  showSign = false,
  options?: { bypassPrivacy?: boolean },
): string {
  if (globalPrivacyDisplayMask && !options?.bypassPrivacy) {
    return currency === 'VND' ? '•••••• ₫' : `•••••• ${currency}`;
  }
  const safeInt = Math.round(amount);
  const absVal = Math.abs(safeInt);
  const sign = safeInt < 0 ? '-' : showSign && safeInt > 0 ? '+' : '';
  const formatted = VI_NUMBER_FORMATTER.format(absVal);
  if (currency === 'VND') {
    return `${sign}${formatted} ₫`;
  }
  return `${sign}${formatted} ${currency}`;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/**
 * Returns today's date (or offset by N days) in the user's LOCAL timezone as YYYY-MM-DD.
 * Avoids UTC midnight date shifts from `new Date().toISOString().slice(0, 10)`.
 */
export function getLocalTodayIso(offsetDays = 0): string {
  const d = new Date();
  if (offsetDays !== 0) {
    d.setDate(d.getDate() + offsetDays);
  }
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/**
 * Normalizes any stored date string (YYYY-MM-DD or ISO timestamp) or Date into a local YYYY-MM-DD key.
 * Pure YYYY-MM-DD strings are kept as-is to prevent timezone shifting.
 */
export function toLocalDateKey(value?: string | Date | null): string {
  if (!value) return '';
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return '';
    return `${value.getFullYear()}-${pad2(value.getMonth() + 1)}-${pad2(value.getDate())}`;
  }
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return trimmed;
  }
  const parsed = new Date(trimmed);
  if (!Number.isNaN(parsed.getTime())) {
    return `${parsed.getFullYear()}-${pad2(parsed.getMonth() + 1)}-${pad2(parsed.getDate())}`;
  }
  const match = trimmed.match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : trimmed;
}

/**
 * Unified display date format across the app: DD/MM/YYYY (e.g. 30/11/2026).
 */
export function formatDate(value?: string | Date | null): string {
  const key = toLocalDateKey(value);
  if (!key) return '—';
  const match = key.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return key;
  return `${match[3]}/${match[2]}/${match[1]}`;
}

/**
 * Compact display date format for chart axes: DD/MM (e.g. 30/11).
 */
export function formatShortDate(value?: string | Date | null): string {
  const key = toLocalDateKey(value);
  if (!key) return '—';
  const match = key.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return key;
  return `${match[3]}/${match[2]}`;
}

/**
 * Unified display date & time format across the app: HH:mm · DD/MM/YYYY in local time.
 */
export function formatDateTime(value?: string | Date | null): string {
  if (!value) return '—';
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value.trim())) {
    return formatDate(value);
  }
  const parsed = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return formatDate(value);
  }
  return `${pad2(parsed.getHours())}:${pad2(parsed.getMinutes())} · ${pad2(parsed.getDate())}/${pad2(parsed.getMonth() + 1)}/${parsed.getFullYear()}`;
}

export function computeBaseAmount(originalAmount: number, exchangeRate: number): number {
  const safeOriginal = Number.isFinite(originalAmount) ? Math.max(0, originalAmount) : 0;
  const safeRate = Number.isFinite(exchangeRate) ? Math.max(0.0001, exchangeRate) : 1;
  return Math.round(safeOriginal * safeRate);
}

/**
 * Parses localized Vietnamese ("1.500.000", "1.500.000,50") and US ("1,500,000.50") currency strings.
 */
export function parseLocalizedAmount(raw: string | number | null | undefined): number {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw > 0 ? raw : 0;
  }
  const cleaned = String(raw ?? '').trim().replace(/[^\d.,-]/g, '');
  if (!cleaned || cleaned.startsWith('-')) return 0;

  const hasDot = cleaned.includes('.');
  const hasComma = cleaned.includes(',');
  let normalized = cleaned;

  if (hasDot && hasComma) {
    if (cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')) {
      normalized = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      normalized = cleaned.replace(/,/g, '');
    }
  } else if (hasDot) {
    const dots = (cleaned.match(/\./g) || []).length;
    if (dots > 1 || /^\d{1,3}\.\d{3}$/.test(cleaned)) {
      normalized = cleaned.replace(/\./g, '');
    }
  } else if (hasComma) {
    const commas = (cleaned.match(/,/g) || []).length;
    if (commas > 1 || /^\d{1,3},\d{3}$/.test(cleaned)) {
      normalized = cleaned.replace(/,/g, '');
    } else {
      normalized = cleaned.replace(',', '.');
    }
  }

  const parsed = Number(normalized);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

/**
 * Allocates an exact integer total proportionally across source splits using Largest Remainder,
 * guaranteeing `sum(result.amount) === Math.round(totalAmount)` and keeping 0-amount entries at 0.
 */
export function allocateProportionalExact(
  totalAmount: number,
  sourceSplits: TransactionSplit[],
): TransactionSplit[] {
  const target = Math.max(0, Math.round(totalAmount));
  if (sourceSplits.length === 0 || target <= 0) {
    return sourceSplits.map((s) => ({
      member_id: s.member_id,
      weight: s.weight,
      amount: 0,
    }));
  }
  const positiveWeights = sourceSplits.map((s) => Math.max(0, Math.round(s.amount)));
  const totalWeight = positiveWeights.reduce((acc, w) => acc + w, 0);
  if (totalWeight <= 0) {
    return sourceSplits.map((s) => ({
      member_id: s.member_id,
      weight: s.weight,
      amount: 0,
    }));
  }

  const provisional = sourceSplits.map((s, idx) => {
    const w = positiveWeights[idx];
    if (w <= 0) {
      return { member_id: s.member_id, weight: 0, floorAmt: 0, remainder: -1, idx };
    }
    const exact = (target * w) / totalWeight;
    const floorAmt = Math.floor(exact);
    return {
      member_id: s.member_id,
      weight: w,
      floorAmt,
      remainder: exact - floorAmt,
      idx,
    };
  });

  const surplus = target - provisional.reduce((acc, p) => acc + p.floorAmt, 0);
  const byRemainder = [...provisional]
    .filter((p) => p.weight > 0)
    .sort((a, b) => b.remainder - a.remainder || a.member_id.localeCompare(b.member_id) || a.idx - b.idx);
  const amounts = provisional.map((p) => p.floorAmt);
  for (let k = 0; k < surplus && byRemainder.length > 0; k++) {
    const item = byRemainder[k % byRemainder.length];
    amounts[item.idx] += 1;
  }

  return provisional.map((p, idx) => ({
    member_id: p.member_id,
    weight: p.weight,
    amount: amounts[idx],
  }));
}

export function generateToken(length = 16): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += alphabet[bytes[i] % alphabet.length];
  }
  return out;
}

export function generateId(prefix: string): string {
  return `${prefix}_${generateToken(10)}`;
}

/**
 * Builds a fast memoized resolver for merged member chains so repeated lookups
 * in a pass only index `members` once.
 */
export function createMemberIdResolver(members: WorkspaceMember[]): (memberId: string) => string {
  const byId = new Map<string, WorkspaceMember>();
  for (const m of members) {
    byId.set(m.id, m);
  }
  const cache = new Map<string, string>();
  return (memberId: string): string => {
    if (!memberId || memberId === SYSTEM_POOL_ID) return memberId;
    const hit = cache.get(memberId);
    if (hit !== undefined) return hit;
    let current = memberId;
    let hops = 0;
    while (hops < 8) {
      const rec = byId.get(current);
      if (!rec || rec.status !== 'MERGED' || !rec.merged_into_member_id) break;
      current = rec.merged_into_member_id;
      hops++;
    }
    cache.set(memberId, current);
    return current;
  };
}

/**
 * Resolve merged member chain deterministically so immutable historical transactions
 * automatically attribute to the merged target member.
 */
export function resolveMemberId(memberId: string, members: WorkspaceMember[]): string {
  if (!memberId || memberId === SYSTEM_POOL_ID) return memberId;
  const map = new Map(members.map((m) => [m.id, m]));
  let current = memberId;
  let hops = 0;
  while (hops < 8) {
    const rec = map.get(current);
    if (!rec || rec.status !== 'MERGED' || !rec.merged_into_member_id) break;
    current = rec.merged_into_member_id;
    hops++;
  }
  return current;
}

/**
 * Canonical integer split calculation. Equal/weighted/percentage shares always sum exactly to the
 * amount: whole parts first, then leftover units one by one (largest fraction first, payer wins ties).
 * remainderAssignedTo names the member who got the leftover when exactly one member got it all.
 */
export function calculateSplits(params: {
  baseAmount: number;
  mode: SplitMode;
  payerMemberId: string;
  beneficiaries: Array<{
    member_id: string;
    weight?: number;
    exact_amount?: number;
    percentage?: number;
  }>;
}): { splits: TransactionSplit[]; remainderAssignedTo: string | null; remainderAmount: number; error: string | null } {
  const total = Math.max(0, Math.round(params.baseAmount));
  if (params.mode === 'NONE' || params.beneficiaries.length === 0) {
    return { splits: [], remainderAssignedTo: null, remainderAmount: 0, error: null };
  }

  // Deterministic sort by member_id
  const sorted = [...params.beneficiaries].sort((a, b) => a.member_id.localeCompare(b.member_id));

  if (params.mode === 'EXACT_AMOUNT') {
    const splits = sorted.map((b) => ({
      member_id: b.member_id,
      weight: 1,
      amount: Math.max(0, Math.round(b.exact_amount ?? 0)),
    }));
    const sum = splits.reduce((acc, s) => acc + s.amount, 0);
    if (sum !== total) {
      return {
        splits,
        remainderAssignedTo: null,
        remainderAmount: total - sum,
        error: `Tổng chia tiền (${formatCurrency(sum, 'VND', false, { bypassPrivacy: true })}) khác số tiền giao dịch (${formatCurrency(total, 'VND', false, { bypassPrivacy: true })})`,
      };
    }
    return { splits, remainderAssignedTo: null, remainderAmount: 0, error: null };
  }

  let weights: number[] = [];
  if (params.mode === 'EQUAL') {
    weights = sorted.map(() => 1);
  } else if (params.mode === 'WEIGHTED') {
    weights = sorted.map((b) => {
      const n = Number(b.weight ?? 1);
      return Number.isFinite(n) ? Math.max(0, n) : 0;
    });
  } else if (params.mode === 'PERCENTAGE') {
    weights = sorted.map((b) => Math.max(0, Number(b.percentage ?? 0)));
    const pctSum = Math.round(weights.reduce((a, b) => a + b, 0) * 100) / 100;
    if (Math.abs(pctSum - 100) > 0.01) {
      return {
        splits: sorted.map((b, i) => ({ member_id: b.member_id, weight: weights[i], amount: 0 })),
        remainderAssignedTo: null,
        remainderAmount: 0,
        error: `Tổng tỷ lệ phần trăm phải bằng 100% (hiện tại: ${pctSum}%)`,
      };
    }
  }

  const totalWeight = weights.reduce((a, b) => a + b, 0);
  if (totalWeight <= 0) {
    return { splits: [], remainderAssignedTo: null, remainderAmount: 0, error: 'Tổng số suất chia phải lớn hơn 0' };
  }

  // Mỗi người nhận phần nguyên, phần lẻ còn lại chia từng đồng cho người có phần lẻ lớn nhất,
  // nên tổng các dòng chia luôn đúng bằng số tiền. Hòa nhau thì người trả tiền nhận trước, rồi theo mã.
  const exactShares = weights.map((w) => (total * w) / totalWeight);
  const amounts = exactShares.map((x) => Math.floor(x + Math.max(1e-9, x * 1e-12)));
  const wholeParts = [...amounts];
  const leftover = total - amounts.reduce((acc, a) => acc + a, 0);
  const order = sorted
    .map((b, idx) => ({ idx, isPayer: b.member_id === params.payerMemberId, fraction: exactShares[idx] - amounts[idx] }))
    .filter((o) => weights[o.idx] > 0)
    .sort((a, b) => b.fraction - a.fraction || Number(b.isPayer) - Number(a.isPayer) || a.idx - b.idx);
  for (let k = 0; k < leftover && order.length > 0; k++) {
    amounts[order[k % order.length].idx] += 1;
  }
  // Sai số dấu phẩy động hiếm khi làm phần nguyên vượt tổng: trả lại từ người có phần lẻ nhỏ nhất.
  for (let k = 0; k < -leftover && order.length > 0; k++) {
    amounts[order[order.length - 1 - (k % order.length)].idx] -= 1;
  }

  const splits: TransactionSplit[] = sorted.map((b, idx) => ({
    member_id: b.member_id,
    weight: weights[idx],
    amount: amounts[idx],
  }));
  const extraReceivers = splits.filter((s, idx) => s.amount > wholeParts[idx]);
  const singleReceiver = leftover > 0 && extraReceivers.length === 1 ? extraReceivers[0].member_id : null;

  return {
    splits,
    remainderAssignedTo: singleReceiver,
    remainderAmount: singleReceiver ? leftover : 0,
    error: null,
  };
}

export interface MemberNetPosition {
  member_id: string;
  display_name: string;
  member_kind: WorkspaceMember['member_kind'];
  default_weight: number;
  sponsored_by_member_id: string;
  contributions_paid: number;
  p2p_expenses_paid: number;
  expense_shares: number;
  unsettled_advances: number;
  net_position: number;
}

export interface CycleLedgerMetrics {
  pool_balance: number;
  opening_pool_balance: number;
  total_contributions: number;
  total_expenses: number;
  total_advances_outstanding: number;
  unallocated_inflow: number;
  unallocated_outflow: number;
  member_positions: MemberNetPosition[];
  sum_net_positions: number;
  invariant_diff: number; // Must be 0: (SUM(Net_i) - CarryOverNet) + (UnallocatedIn - UnallocatedOut) === PoolBalance - OpeningPool
  unsettled_advance_txs: LedgerTransaction[];
  pending_txs: LedgerTransaction[];
  /** Giao dịch có dòng chia tiền sai nên không được tính (chỉ có thể do ai đó ghi thẳng ngoài app). */
  excluded_txs: LedgerTransaction[];
}

const REFUND_PARENT_TYPES: readonly TxType[] = ['CONTRIBUTION', 'ADVANCE', 'SETTLE_ADVANCE', 'EXPENSE'];

/**
 * Đọc loại bút toán hệ thống từ chữ trong tiêu đề / ghi chú.
 * CHỈ dùng cho dữ liệu cũ chưa có trường system_kind (trước bản sửa 12/2026).
 * Đây là nơi duy nhất còn đoán theo chữ; script backfill, khôi phục sao lưu và nhập dữ liệu cũ đều gọi hàm này.
 */
export function inferLegacySystemKind(
  tx: Pick<LedgerTransaction, 'tx_type' | 'transfer_tag' | 'title' | 'notes' | 'parent_transaction_id' | 'payer_member_id'>,
): SystemKind {
  const title = tx.title || '';
  const notes = tx.notes || '';
  const isCarryOut = tx.tx_type === 'TRANSFER' && tx.transfer_tag === 'CARRY_OVER_OUT';
  const isCarryIn = tx.tx_type === 'TRANSFER' && tx.transfer_tag === 'CARRY_OVER_IN';

  if (notes.includes('[UNDO_STL:')) return 'SETTLEMENT_UNDO';
  if (notes.includes('[STL:')) {
    if (tx.tx_type === 'CONTRIBUTION') return 'SETTLEMENT_COLLECT';
    if (isCarryOut && !tx.parent_transaction_id) return 'SETTLEMENT_PAYOUT';
    if (isCarryIn) return tx.payer_member_id === SYSTEM_POOL_ID ? 'SETTLEMENT_PAYOUT_ADJUST' : 'SETTLEMENT_P2P';
  }
  if (isCarryOut) {
    if (!tx.parent_transaction_id && title.startsWith('Chi quyết toán')) return 'SETTLEMENT_PAYOUT';
    if (tx.parent_transaction_id && (title.includes('Chi quyết toán') || notes.includes('[SETTLEMENT_PAYOUT]'))) {
      return 'SETTLEMENT_UNDO';
    }
    if (!tx.parent_transaction_id && notes.includes('[ROLLOVER_IN]')) return 'ROLLOVER_OUT';
  }
  if (isCarryIn) {
    if (title.startsWith('Kết chuyển số dư thành viên')) return 'MEMBER_CARRY_IN';
    if (
      notes.includes('[ROLLOVER_IN]') ||
      title.startsWith('Nhận kết chuyển đầu kỳ') ||
      title.startsWith('Carry-over')
    ) {
      return 'ROLLOVER_IN';
    }
  }
  if (tx.tx_type === 'CONTRIBUTION') {
    if (notes.includes('[OVERDUE_DEBT:')) return 'OVERDUE_DEBT_COLLECT';
    if (title.startsWith('Thu quyết toán')) return 'SETTLEMENT_COLLECT';
  }
  return '';
}

/** Loại bút toán hệ thống: ưu tiên trường dữ liệu, chỉ đoán theo chữ khi là dữ liệu cũ. */
export function getSystemKind(tx: LedgerTransaction): SystemKind {
  if (typeof tx.system_kind === 'string') return tx.system_kind;
  return inferLegacySystemKind(tx);
}

function inferLegacyRefundParentType(tx: LedgerTransaction): TxType | null {
  for (const type of REFUND_PARENT_TYPES) {
    if (tx.notes.includes(`[PARENT_TYPE:${type}]`)) return type;
  }
  if (
    tx.splits.length === 0 &&
    tx.payer_member_id !== SYSTEM_POOL_ID &&
    (tx.title.startsWith('Hoàn tác thu quỹ') || tx.title.startsWith('Contribution reversal'))
  ) {
    return 'CONTRIBUTION';
  }
  return null;
}

export function getRefundParentType(
  tx: LedgerTransaction,
  approvedById: Map<string, LedgerTransaction>,
): TxType | null {
  if (tx.tx_type !== 'REFUND') return null;
  const parentTx = tx.parent_transaction_id ? approvedById.get(tx.parent_transaction_id) : undefined;
  if (parentTx) return parentTx.tx_type;
  if (typeof tx.parent_tx_type === 'string') return tx.parent_tx_type || null;
  return inferLegacyRefundParentType(tx);
}

export function isContributionRefundTx(
  tx: LedgerTransaction,
  approvedById: Map<string, LedgerTransaction>,
): boolean {
  return getRefundParentType(tx, approvedById) === 'CONTRIBUTION';
}

export function isAdvanceRefundTx(
  tx: LedgerTransaction,
  approvedById: Map<string, LedgerTransaction>,
): boolean {
  return getRefundParentType(tx, approvedById) === 'ADVANCE';
}

/**
 * Bút toán nhận số dư từ kỳ trước (hoặc xoá nợ quá hạn đã thu). Phần công nợ thành viên của
 * các bút toán này đã được tính ở kỳ trước nên bị loại khỏi phép kiểm tra cân bằng của kỳ này.
 */
export function isInterCycleCarryOverInTx(tx: LedgerTransaction): boolean {
  if (tx.tx_type !== 'TRANSFER' || tx.transfer_tag !== 'CARRY_OVER_IN') return false;
  const kind = getSystemKind(tx);
  return kind === 'ROLLOVER_IN' || kind === 'MEMBER_CARRY_IN' || kind === 'OVERDUE_DEBT_CLEAR';
}

/** Khoản quỹ chi trả cho thành viên khi quyết toán (tiền thật ra khỏi quỹ). */
export function isSettlementPayoutTx(tx: LedgerTransaction): boolean {
  return (
    tx.tx_type === 'TRANSFER' &&
    tx.transfer_tag === 'CARRY_OVER_OUT' &&
    !tx.parent_transaction_id &&
    getSystemKind(tx) === 'SETTLEMENT_PAYOUT'
  );
}

export function isSettlementPayoutReversalTx(
  tx: LedgerTransaction,
  approvedById: Map<string, LedgerTransaction>,
): boolean {
  if (tx.tx_type !== 'TRANSFER' || tx.transfer_tag !== 'CARRY_OVER_OUT' || !tx.parent_transaction_id) {
    return false;
  }
  if (getSystemKind(tx) === 'SETTLEMENT_UNDO') return true;
  const parentTx = approvedById.get(tx.parent_transaction_id);
  return Boolean(parentTx && getSystemKind(parentTx) === 'SETTLEMENT_PAYOUT');
}

/**
 * Classifies cash movements for TT200 Cash Book / Receipt & Payment Vouchers.
 * Excludes P2P out-of-pocket expenses, SETTLE_ADVANCE accrual clearances, internal transfers, and non-approved txs.
 */
export function classifyCashBookEntry(
  tx: LedgerTransaction,
  approvedById: Map<string, LedgerTransaction>,
): 'IN' | 'OUT' | null {
  if (tx.status !== 'APPROVED') return null;
  if (tx.tx_type === 'CONTRIBUTION') return 'IN';
  if (tx.tx_type === 'EXPENSE') {
    return tx.payer_member_id === SYSTEM_POOL_ID ? 'OUT' : null;
  }
  if (tx.tx_type === 'ADVANCE') return 'OUT';
  if (tx.tx_type === 'SETTLE_ADVANCE') return null;
  if (tx.tx_type === 'REFUND') {
    const parentType = getRefundParentType(tx, approvedById);
    if (parentType === 'CONTRIBUTION') return 'OUT';
    if (parentType === 'ADVANCE') return 'IN';
    if (parentType === 'SETTLE_ADVANCE') return null;
    return tx.payer_member_id === SYSTEM_POOL_ID ? 'IN' : null;
  }
  if (tx.tx_type === 'TRANSFER' && tx.transfer_tag === 'CARRY_OVER_OUT') {
    if (tx.parent_transaction_id) {
      return isSettlementPayoutReversalTx(tx, approvedById) ? 'IN' : null;
    }
    return isSettlementPayoutTx(tx) ? 'OUT' : null;
  }
  return null;
}

/**
 * Compute Canonical Net Positions and Pool Balance for a Cycle.
 * Net_i = (ContributionsPaid_i + P2PExpensesPaid_i) - (ExpenseShares_i + UnsettledAdvances_i)
 * Universal Invariant:
 *   (SUM(Net_i) - CarryOverInMemberNet) + (UnallocatedOrgInflow - UnallocatedOrgOutflow) === PoolBalance - OpeningPool
 * - In GROUP & PERSONAL modes, all inflows/expenses are member-linked so Unallocated === 0.
 * - In ORGANIZATION mode, direct budget top-ups (payer = SYSTEM_POOL) and unallocated org expenses
 *   (splits = []) flow through Unallocated without creating fake member debt, while employee
 *   out-of-pocket expenses (+Net) and unsettled advances (-Net) remain exact per employee.
 */
export function computeCycleMetrics(
  cycle: Cycle | undefined,
  members: WorkspaceMember[],
  allTransactions: LedgerTransaction[],
): CycleLedgerMetrics {
  const { countable: transactions, excluded } = partitionCountableTransactions(allTransactions);
  const activeMembers = members.filter((m) => m.status !== 'MERGED');
  const posMap = new Map<string, MemberNetPosition>();

  for (const m of activeMembers) {
    posMap.set(m.id, {
      member_id: m.id,
      display_name: m.display_name,
      member_kind: m.member_kind,
      default_weight: m.default_weight,
      sponsored_by_member_id: m.sponsored_by_member_id,
      contributions_paid: 0,
      p2p_expenses_paid: 0,
      expense_shares: 0,
      unsettled_advances: 0,
      net_position: 0,
    });
  }

  const resolveMember = createMemberIdResolver(members);
  const pendingTxs: LedgerTransaction[] = [];
  const approvedTxs: LedgerTransaction[] = [];
  const approvedById = new Map<string, LedgerTransaction>();

  for (const t of transactions) {
    if (t.status === 'APPROVED') {
      approvedById.set(t.id, t);
      if (!cycle || t.cycle_id === cycle.id) {
        approvedTxs.push(t);
      }
    } else if (t.status === 'PENDING' && (!cycle || t.cycle_id === cycle.id)) {
      pendingTxs.push(t);
    }
  }

  const openingPool = cycle ? cycle.opening_pool_balance : 0;
  let poolBalance = openingPool;
  let totalContributions = 0;
  let totalExpenses = 0;
  let carryOverInMemberNet = 0;
  let carryOverOutPool = 0;
  let unallocatedInflow = 0;
  let unallocatedOutflow = 0;

  // Track advance settlements and advance refunds linked by parent_transaction_id
  const settledByAdvanceId = new Map<string, number>();
  for (const tx of approvedTxs) {
    if (
      tx.parent_transaction_id &&
      (tx.tx_type === 'SETTLE_ADVANCE' || isAdvanceRefundTx(tx, approvedById))
    ) {
      settledByAdvanceId.set(
        tx.parent_transaction_id,
        (settledByAdvanceId.get(tx.parent_transaction_id) ?? 0) + tx.base_amount,
      );
    }
  }

  const unsettledAdvanceTxs: LedgerTransaction[] = [];

  for (const tx of approvedTxs) {
    const payerId = resolveMember(tx.payer_member_id);

    if (tx.tx_type === 'CONTRIBUTION') {
      poolBalance += tx.base_amount;
      totalContributions += tx.base_amount;
      const p = posMap.get(payerId);
      if (p) {
        p.contributions_paid += tx.base_amount;
      } else {
        unallocatedInflow += tx.base_amount;
      }
    } else if (tx.tx_type === 'EXPENSE') {
      totalExpenses += tx.base_amount;
      if (payerId === SYSTEM_POOL_ID) {
        poolBalance -= tx.base_amount;
      } else {
        const p = posMap.get(payerId);
        if (p) {
          p.p2p_expenses_paid += tx.base_amount;
        }
      }
      let allocatedSplits = 0;
      for (const sp of tx.splits) {
        const sid = resolveMember(sp.member_id);
        const rec = posMap.get(sid);
        if (rec) {
          rec.expense_shares += sp.amount;
          allocatedSplits += sp.amount;
        }
      }
      unallocatedOutflow += tx.base_amount - allocatedSplits;
    } else if (tx.tx_type === 'ADVANCE') {
      // Cash flows from SYSTEM_POOL to employee advance liability (excluded from P&L expenses)
      poolBalance -= tx.base_amount;
      const cleared = settledByAdvanceId.get(tx.id) ?? 0;
      const remaining = Math.max(0, tx.base_amount - cleared);
      if (remaining > 0) {
        unsettledAdvanceTxs.push(tx);
      }
      const beneficiaryId = tx.splits[0] ? resolveMember(tx.splits[0].member_id) : payerId;
      const rec = posMap.get(beneficiaryId);
      if (rec) {
        rec.unsettled_advances += tx.base_amount;
      }
    } else if (tx.tx_type === 'SETTLE_ADVANCE') {
      // Converts advance liability into actual expense
      totalExpenses += tx.base_amount;
      const empId = resolveMember(tx.payer_member_id);
      const emp = posMap.get(empId);
      if (emp) {
        // Reduce employee unsettled advance liability by cleared receipted amount
        emp.unsettled_advances -= tx.base_amount;
      }
      let allocatedSplits = 0;
      for (const sp of tx.splits) {
        const sid = resolveMember(sp.member_id);
        const rec = posMap.get(sid);
        if (rec) {
          rec.expense_shares += sp.amount;
          allocatedSplits += sp.amount;
        }
      }
      unallocatedOutflow += tx.base_amount - allocatedSplits;
    } else if (tx.tx_type === 'REFUND') {
      const parentType = getRefundParentType(tx, approvedById);
      if (parentType === 'CONTRIBUTION') {
        poolBalance -= tx.base_amount;
        totalContributions -= tx.base_amount;
        const p = posMap.get(payerId);
        if (p) {
          p.contributions_paid -= tx.base_amount;
        } else {
          unallocatedInflow -= tx.base_amount;
        }
      } else if (parentType === 'ADVANCE') {
        poolBalance += tx.base_amount;
        const parentAdv = tx.parent_transaction_id ? approvedById.get(tx.parent_transaction_id) : undefined;
        const beneficiaryId = tx.splits[0]
          ? resolveMember(tx.splits[0].member_id)
          : parentAdv?.splits[0]
            ? resolveMember(parentAdv.splits[0].member_id)
            : payerId;
        const emp = posMap.get(beneficiaryId);
        if (emp) {
          emp.unsettled_advances -= tx.base_amount;
        }
      } else if (parentType === 'SETTLE_ADVANCE') {
        totalExpenses -= tx.base_amount;
        const empId = resolveMember(tx.payer_member_id);
        const emp = posMap.get(empId);
        if (emp) {
          emp.unsettled_advances += tx.base_amount;
        }
        let allocatedSplits = 0;
        for (const sp of tx.splits) {
          const sid = resolveMember(sp.member_id);
          const rec = posMap.get(sid);
          if (rec) {
            rec.expense_shares -= sp.amount;
            allocatedSplits += sp.amount;
          }
        }
        unallocatedOutflow -= tx.base_amount - allocatedSplits;
      } else {
        totalExpenses -= tx.base_amount;
        if (payerId === SYSTEM_POOL_ID) {
          poolBalance += tx.base_amount;
        } else {
          const p = posMap.get(payerId);
          if (p) {
            p.p2p_expenses_paid -= tx.base_amount;
          }
        }
        let allocatedSplits = 0;
        for (const sp of tx.splits) {
          const sid = resolveMember(sp.member_id);
          const rec = posMap.get(sid);
          if (rec) {
            rec.expense_shares -= sp.amount;
            allocatedSplits += sp.amount;
          }
        }
        unallocatedOutflow -= tx.base_amount - allocatedSplits;
      }
    } else if (tx.tx_type === 'TRANSFER') {
      if (tx.transfer_tag === 'CARRY_OVER_OUT') {
        const isSettlementPayout = isSettlementPayoutTx(tx);
        const isSettlementPayoutReversal = isSettlementPayoutReversalTx(tx, approvedById);
        if (tx.parent_transaction_id) {
          if (isSettlementPayoutReversal) {
            poolBalance += tx.base_amount;
          } else if (cycle) {
            poolBalance += tx.base_amount;
            carryOverOutPool -= tx.base_amount;
          }
        } else if (isSettlementPayout) {
          poolBalance -= tx.base_amount;
        } else if (cycle) {
          poolBalance -= tx.base_amount;
          carryOverOutPool += tx.base_amount;
        }
      } else if (tx.transfer_tag === 'CARRY_OVER_IN') {
        const isInterCycleRollover = isInterCycleCarryOverInTx(tx);
        // When viewing all history across cycles (cycle === undefined), skip inter-cycle
        // rollover entries so previous cycles' balances are not double-counted.
        if (cycle || !isInterCycleRollover) {
          for (const sp of tx.splits) {
            const sid = resolveMember(sp.member_id);
            const rec = posMap.get(sid);
            if (rec) {
              if (isInterCycleRollover) {
                carryOverInMemberNet += sp.amount;
              }
              if (sp.amount >= 0) {
                rec.contributions_paid += sp.amount;
              } else {
                rec.expense_shares += Math.abs(sp.amount);
              }
            }
          }
        }
      }
    }
  }

  const memberPositions: MemberNetPosition[] = [];
  let sumNet = 0;
  let totalAdvancesOutstanding = 0;

  for (const pos of posMap.values()) {
    pos.net_position =
      pos.contributions_paid +
      pos.p2p_expenses_paid -
      (pos.expense_shares + pos.unsettled_advances);
    sumNet += pos.net_position;
    if (pos.unsettled_advances > 0) {
      totalAdvancesOutstanding += pos.unsettled_advances;
    }
    memberPositions.push(pos);
  }

  const poolOperationalDelta = (poolBalance + carryOverOutPool) - openingPool;
  const invariantDiff =
    (sumNet - carryOverInMemberNet) + (unallocatedInflow - unallocatedOutflow) - poolOperationalDelta;

  return {
    pool_balance: poolBalance,
    opening_pool_balance: openingPool,
    total_contributions: totalContributions,
    total_expenses: totalExpenses,
    total_advances_outstanding: totalAdvancesOutstanding,
    unallocated_inflow: unallocatedInflow,
    unallocated_outflow: unallocatedOutflow,
    member_positions: memberPositions,
    sum_net_positions: sumNet,
    invariant_diff: invariantDiff,
    unsettled_advance_txs: unsettledAdvanceTxs,
    pending_txs: pendingTxs,
    excluded_txs: cycle ? excluded.filter((t) => t.cycle_id === cycle.id) : excluded,
  };
}

export interface ComputedTransfer {
  from_member_id: string;
  to_member_id: string;
  amount: number;
  billing_mode: BillingMode;
  algorithm: SettlementAlgorithm;
  note: string;
}

export interface CarriedCreditSummary {
  member_id: string;
  amount: number;
}

/**
 * Computes positive member credits (net_position > 0) that will remain in the fund
 * when settling debts only and carrying credits forward to the next cycle.
 */
export function computeCarriedCredits(params: {
  positions: MemberNetPosition[];
  billingMode: BillingMode;
  members?: WorkspaceMember[];
}): CarriedCreditSummary[] {
  const effectiveMap = new Map<string, number>();
  const resolveMember = params.members ? createMemberIdResolver(params.members) : null;

  for (const p of params.positions) {
    let targetId = p.member_id;
    if (
      params.billingMode === 'ROLLUP' &&
      p.member_kind !== 'REAL' &&
      p.sponsored_by_member_id
    ) {
      targetId = resolveMember
        ? resolveMember(p.sponsored_by_member_id)
        : p.sponsored_by_member_id;
    }
    effectiveMap.set(targetId, (effectiveMap.get(targetId) ?? 0) + p.net_position);
  }

  const credits: CarriedCreditSummary[] = [];
  for (const [memberId, net] of effectiveMap.entries()) {
    if (net > 0) {
      credits.push({ member_id: memberId, amount: net });
    }
  }
  credits.sort((a, b) => b.amount - a.amount || a.member_id.localeCompare(b.member_id));
  return credits;
}

/**
 * Computes Settlement Plan supporting:
 * - Separate Billing vs Roll-up Billing (merging sponsored virtual members into sponsor)
 * - POOL_SETTLEMENT (Debtors -> SYSTEM_POOL, optionally SYSTEM_POOL -> Creditors unless collectDebtsOnly is true)
 * - P2P_MIN_TRANSFERS (Greedy max-debtor / max-creditor algorithm reducing transfers to <= N-1)
 */
export function computeSettlementPlan(params: {
  positions: MemberNetPosition[];
  poolBalance: number;
  algorithm: SettlementAlgorithm;
  billingMode: BillingMode;
  members?: WorkspaceMember[];
  collectDebtsOnly?: boolean;
}): ComputedTransfer[] {
  const effectiveMap = new Map<string, number>();
  const resolveMember = params.members ? createMemberIdResolver(params.members) : null;

  for (const p of params.positions) {
    let targetId = p.member_id;
    if (
      params.billingMode === 'ROLLUP' &&
      p.member_kind !== 'REAL' &&
      p.sponsored_by_member_id
    ) {
      targetId = resolveMember
        ? resolveMember(p.sponsored_by_member_id)
        : p.sponsored_by_member_id;
    }
    effectiveMap.set(targetId, (effectiveMap.get(targetId) ?? 0) + p.net_position);
  }

  const transfers: ComputedTransfer[] = [];

  if (params.algorithm === 'POOL_SETTLEMENT') {
    for (const [memberId, net] of effectiveMap.entries()) {
      if (net < 0) {
        transfers.push({
          from_member_id: memberId,
          to_member_id: SYSTEM_POOL_ID,
          amount: Math.abs(net),
          billing_mode: params.billingMode,
          algorithm: 'POOL_SETTLEMENT',
          note: 'Nộp bổ sung bù thâm hụt vào Quỹ chung',
        });
      } else if (net > 0 && !params.collectDebtsOnly) {
        transfers.push({
          from_member_id: SYSTEM_POOL_ID,
          to_member_id: memberId,
          amount: net,
          billing_mode: params.billingMode,
          algorithm: 'POOL_SETTLEMENT',
          note: 'Hoàn trả số dư từ Quỹ chung',
        });
      }
    }
    return transfers;
  }

  // P2P_MIN_TRANSFERS: Greedy matching max debtor with max creditor (<= N - 1 transfers)
  // Include SYSTEM_POOL if pool holds residual cash (Pool acts as a debtor owing its cash back to creditors!)
  const debtors: Array<{ id: string; amount: number }> = [];
  const creditors: Array<{ id: string; amount: number }> = [];

  for (const [id, net] of effectiveMap.entries()) {
    if (net < 0) debtors.push({ id, amount: Math.abs(net) });
    else if (net > 0) creditors.push({ id, amount: net });
  }

  if (params.poolBalance > 0) {
    debtors.push({ id: SYSTEM_POOL_ID, amount: params.poolBalance });
  } else if (params.poolBalance < 0) {
    creditors.push({ id: SYSTEM_POOL_ID, amount: Math.abs(params.poolBalance) });
  }

  debtors.sort((a, b) => b.amount - a.amount || a.id.localeCompare(b.id));
  creditors.sort((a, b) => b.amount - a.amount || a.id.localeCompare(b.id));

  let i = 0;
  let j = 0;
  while (i < debtors.length && j < creditors.length) {
    const d = debtors[i];
    const c = creditors[j];
    const transferAmt = Math.min(d.amount, c.amount);
    if (transferAmt > 0) {
      transfers.push({
        from_member_id: d.id,
        to_member_id: c.id,
        amount: transferAmt,
        billing_mode: params.billingMode,
        algorithm: 'P2P_MIN_TRANSFERS',
        note: d.id === SYSTEM_POOL_ID ? 'Chi trả từ Quỹ chung' : 'Thanh toán trực tiếp giữa thành viên',
      });
    }
    d.amount -= transferAmt;
    c.amount -= transferAmt;
    if (d.amount === 0) i++;
    if (c.amount === 0) j++;
  }

  // Any remaining member debtor balance stems from fair round-up surplus -> settle to Shared Pool
  while (i < debtors.length) {
    const d = debtors[i];
    if (d.amount > 0 && d.id !== SYSTEM_POOL_ID) {
      transfers.push({
        from_member_id: d.id,
        to_member_id: SYSTEM_POOL_ID,
        amount: d.amount,
        billing_mode: params.billingMode,
        algorithm: 'P2P_MIN_TRANSFERS',
        note: 'Phần dư làm tròn nộp về Quỹ chung',
      });
    }
    i++;
  }

  // Any remaining creditor balance (e.g. unallocated pool outflow) is settled from Shared Pool
  while (j < creditors.length) {
    const c = creditors[j];
    if (c.amount > 0 && c.id !== SYSTEM_POOL_ID) {
      transfers.push({
        from_member_id: SYSTEM_POOL_ID,
        to_member_id: c.id,
        amount: c.amount,
        billing_mode: params.billingMode,
        algorithm: 'P2P_MIN_TRANSFERS',
        note: 'Chi trả phần chênh lệch từ Quỹ chung',
      });
    }
    j++;
  }

  return transfers;
}

export interface PreFlightGuardResult {
  canTransitionToSettling: boolean;
  blockers: Array<{
    code:
      | 'PENDING_APPROVAL'
      | 'UNSETTLED_ADVANCE'
      | 'UNMATCHED_INCOMING'
      | 'OFFLINE_QUEUE'
      | 'SYNC_QUARANTINE'
      | 'INVARIANT_MISMATCH';
    count: number;
    messageVi: string;
    messageEn: string;
  }>;
}

export function evaluateCyclePreFlightGuards(
  metrics: CycleLedgerMetrics,
  unmatchedIncoming: UnmatchedIncoming[],
  options?: { offlineQueueCount?: number; quarantineCount?: number },
): PreFlightGuardResult {
  const blockers: PreFlightGuardResult['blockers'] = [];
  if (metrics.pending_txs.length > 0) {
    blockers.push({
      code: 'PENDING_APPROVAL',
      count: metrics.pending_txs.length,
      messageVi: `Còn ${metrics.pending_txs.length} giao dịch đang chờ duyệt. Hãy duyệt hoặc từ chối trước khi quyết toán.`,
      messageEn: `${metrics.pending_txs.length} transaction(s) still awaiting approval.`,
    });
  }
  if (metrics.unsettled_advance_txs.length > 0) {
    blockers.push({
      code: 'UNSETTLED_ADVANCE',
      count: metrics.unsettled_advance_txs.length,
      messageVi: `Còn ${metrics.unsettled_advance_txs.length} khoản tạm ứng chưa hoàn ứng.`,
      messageEn: `${metrics.unsettled_advance_txs.length} cash advance(s) not yet settled.`,
    });
  } else if (metrics.total_advances_outstanding > 0) {
    blockers.push({
      code: 'UNSETTLED_ADVANCE',
      count: 1,
      messageVi: 'Còn số dư tạm ứng chưa được hoàn ứng đầy đủ.',
      messageEn: 'There is still an unsettled advance balance.',
    });
  }
  const activeUnmatched = unmatchedIncoming.filter((u) => u.status === 'UNMATCHED');
  if (activeUnmatched.length > 0) {
    blockers.push({
      code: 'UNMATCHED_INCOMING',
      count: activeUnmatched.length,
      messageVi: `Còn ${activeUnmatched.length} khoản chuyển khoản chưa rõ người gửi cần phân loại.`,
      messageEn: `${activeUnmatched.length} unmatched incoming bank transfer(s) need assignment.`,
    });
  }
  const offlineCount = options?.offlineQueueCount ?? 0;
  if (offlineCount > 0) {
    blockers.push({
      code: 'OFFLINE_QUEUE',
      count: offlineCount,
      messageVi: `Còn ${offlineCount} giao dịch ngoại tuyến chưa đồng bộ lên máy chủ.`,
      messageEn: `${offlineCount} offline queued transaction(s) must be synced before settlement.`,
    });
  }
  const quarantineCount = options?.quarantineCount ?? 0;
  if (quarantineCount > 0) {
    blockers.push({
      code: 'SYNC_QUARANTINE',
      count: quarantineCount,
      messageVi: `Còn ${quarantineCount} giao dịch cách ly (quarantine) chưa được xử lý.`,
      messageEn: `${quarantineCount} quarantined sync item(s) must be resolved first.`,
    });
  }
  if (metrics.invariant_diff !== 0) {
    blockers.push({
      code: 'INVARIANT_MISMATCH',
      count: 1,
      messageVi: `Phát hiện chênh lệch đối soát sổ cái (${metrics.invariant_diff}). Vui lòng kiểm tra lại giao dịch trước khi quyết toán.`,
      messageEn: `Ledger invariant mismatch detected (${metrics.invariant_diff}).`,
    });
  }
  return {
    canTransitionToSettling: blockers.length === 0,
    blockers,
  };
}

/**
 * Compute real-time balances for Logical Funds and Physical Payment Accounts.
 */
export function computeFundAndAccountBalances(
  funds: Fund[],
  accounts: PaymentAccount[],
  transactionsInput: LedgerTransaction[],
  allTransactionsInput?: LedgerTransaction[],
): {
  fundBalances: Map<string, { inflow: number; outflow: number; balance: number }>;
  accountBalances: Map<string, number>;
} {
  // Bỏ qua giao dịch có dòng chia sai giống hệt computeCycleMetrics, để số quỹ và số tài khoản luôn khớp nhau.
  const transactions = partitionCountableTransactions(transactionsInput).countable;
  const allTransactions = allTransactionsInput
    ? allTransactionsInput === transactionsInput
      ? transactions
      : partitionCountableTransactions(allTransactionsInput).countable
    : undefined;
  const totalOpeningBalance = accounts.reduce((sum, a) => sum + a.opening_balance, 0);
  const fundBalances = new Map<string, { inflow: number; outflow: number; balance: number }>();
  const primaryFundIndex = funds.length > 0 ? Math.max(0, funds.findIndex((f) => f.is_active)) : -1;
  for (let i = 0; i < funds.length; i++) {
    const f = funds[i];
    const initBal = i === primaryFundIndex ? totalOpeningBalance : 0;
    fundBalances.set(f.id, { inflow: 0, outflow: 0, balance: initBal });
  }
  const accountBalances = new Map<string, number>();
  for (const a of accounts) {
    accountBalances.set(a.id, a.opening_balance);
  }

  const refTxs = allTransactions ?? transactions;
  const approvedById = new Map(
    refTxs.filter((t) => t.status === 'APPROVED').map((t) => [t.id, t]),
  );

  for (const tx of transactions) {
    if (tx.status !== 'APPROVED') continue;
    const f = fundBalances.get(tx.fund_id);

    if (tx.tx_type === 'CONTRIBUTION') {
      if (f) {
        f.inflow += tx.base_amount;
        f.balance += tx.base_amount;
      }
      if (tx.payment_account_id && accountBalances.has(tx.payment_account_id)) {
        accountBalances.set(tx.payment_account_id, (accountBalances.get(tx.payment_account_id) ?? 0) + tx.base_amount);
      }
    } else if (tx.tx_type === 'EXPENSE') {
      if (f) {
        f.outflow += tx.base_amount;
        if (tx.payer_member_id === SYSTEM_POOL_ID) {
          f.balance -= tx.base_amount;
        }
      }
      if (tx.payer_member_id === SYSTEM_POOL_ID && tx.payment_account_id && accountBalances.has(tx.payment_account_id)) {
        accountBalances.set(tx.payment_account_id, (accountBalances.get(tx.payment_account_id) ?? 0) - tx.base_amount);
      }
    } else if (tx.tx_type === 'ADVANCE') {
      // Cash decreases physical account, excluded from P&L fund expense
      if (tx.payment_account_id && accountBalances.has(tx.payment_account_id)) {
        accountBalances.set(tx.payment_account_id, (accountBalances.get(tx.payment_account_id) ?? 0) - tx.base_amount);
      }
    } else if (tx.tx_type === 'SETTLE_ADVANCE') {
      if (f) {
        f.outflow += tx.base_amount;
        f.balance -= tx.base_amount;
      }
    } else if (tx.tx_type === 'REFUND') {
      const parentType = getRefundParentType(tx, approvedById);
      if (parentType === 'CONTRIBUTION') {
        if (f) {
          f.inflow -= tx.base_amount;
          f.balance -= tx.base_amount;
        }
        if (tx.payment_account_id && accountBalances.has(tx.payment_account_id)) {
          accountBalances.set(tx.payment_account_id, (accountBalances.get(tx.payment_account_id) ?? 0) - tx.base_amount);
        }
      } else if (parentType === 'ADVANCE') {
        if (tx.payment_account_id && accountBalances.has(tx.payment_account_id)) {
          accountBalances.set(tx.payment_account_id, (accountBalances.get(tx.payment_account_id) ?? 0) + tx.base_amount);
        }
      } else if (parentType === 'SETTLE_ADVANCE') {
        if (f) {
          f.outflow -= tx.base_amount;
          f.balance += tx.base_amount;
        }
      } else {
        if (f) {
          f.outflow -= tx.base_amount;
          if (tx.payer_member_id === SYSTEM_POOL_ID) {
            f.balance += tx.base_amount;
          }
        }
        if (tx.payer_member_id === SYSTEM_POOL_ID && tx.payment_account_id && accountBalances.has(tx.payment_account_id)) {
          accountBalances.set(tx.payment_account_id, (accountBalances.get(tx.payment_account_id) ?? 0) + tx.base_amount);
        }
      }
    } else if (tx.tx_type === 'TRANSFER') {
      // Settlement payout from the pool to a member (cash actually leaves the fund).
      // Inter-cycle rollover CARRY_OVER_OUT/IN pairs stay neutral in the cumulative view.
      if (tx.transfer_tag === 'CARRY_OVER_OUT') {
        if (isSettlementPayoutReversalTx(tx, approvedById)) {
          if (f) {
            f.balance += tx.base_amount;
          }
          if (tx.payment_account_id && accountBalances.has(tx.payment_account_id)) {
            accountBalances.set(tx.payment_account_id, (accountBalances.get(tx.payment_account_id) ?? 0) + tx.base_amount);
          }
        } else if (isSettlementPayoutTx(tx)) {
          if (f) {
            f.balance -= tx.base_amount;
          }
          if (tx.payment_account_id && accountBalances.has(tx.payment_account_id)) {
            accountBalances.set(tx.payment_account_id, (accountBalances.get(tx.payment_account_id) ?? 0) - tx.base_amount);
          }
        }
      }
      if (tx.fund_id && tx.to_fund_id && tx.fund_id !== tx.to_fund_id) {
        const fromF = fundBalances.get(tx.fund_id);
        const toF = fundBalances.get(tx.to_fund_id);
        if (fromF) {
          fromF.outflow += tx.base_amount;
          fromF.balance -= tx.base_amount;
        }
        if (toF) {
          toF.inflow += tx.base_amount;
          toF.balance += tx.base_amount;
        }
      }
      if (tx.payment_account_id && tx.to_payment_account_id && tx.payment_account_id !== tx.to_payment_account_id) {
        if (accountBalances.has(tx.payment_account_id)) {
          accountBalances.set(tx.payment_account_id, (accountBalances.get(tx.payment_account_id) ?? 0) - tx.base_amount);
        }
        if (accountBalances.has(tx.to_payment_account_id)) {
          accountBalances.set(tx.to_payment_account_id, (accountBalances.get(tx.to_payment_account_id) ?? 0) + tx.base_amount);
        }
      }
    }
  }

  return { fundBalances, accountBalances };
}

/**
 * Compute pure per-cycle fund and payment-account deltas (excluding opening balances)
 * for storing in Cycle.closed_summary so cumulative balances can be summed in O(cycles).
 */
export function computeCycleFundAndAccountDeltas(
  cycleTransactions: LedgerTransaction[],
  allTransactions?: LedgerTransaction[],
): {
  fundDeltas: Record<string, CycleFundDelta>;
  accountDeltas: Record<string, number>;
} {
  const fundMap = new Map<string, CycleFundDelta>();
  const accountMap = new Map<string, number>();

  const ensureFund = (id: string): CycleFundDelta => {
    let rec = fundMap.get(id);
    if (!rec) {
      rec = { inflow: 0, outflow: 0, balance: 0 };
      fundMap.set(id, rec);
    }
    return rec;
  };
  const addAccount = (id: string, delta: number) => {
    if (!id) return;
    accountMap.set(id, (accountMap.get(id) ?? 0) + delta);
  };

  const { countable: countableCycleTxs } = partitionCountableTransactions(cycleTransactions);
  const countableRefTxs = allTransactions
    ? partitionCountableTransactions(allTransactions).countable
    : countableCycleTxs;
  const approvedById = new Map(
    countableRefTxs.filter((t) => t.status === 'APPROVED').map((t) => [t.id, t]),
  );

  for (const tx of countableCycleTxs) {
    if (tx.status !== 'APPROVED') continue;
    const f = tx.fund_id ? ensureFund(tx.fund_id) : null;

    if (tx.tx_type === 'CONTRIBUTION') {
      if (f) {
        f.inflow += tx.base_amount;
        f.balance += tx.base_amount;
      }
      addAccount(tx.payment_account_id, tx.base_amount);
    } else if (tx.tx_type === 'EXPENSE') {
      if (f) {
        f.outflow += tx.base_amount;
        if (tx.payer_member_id === SYSTEM_POOL_ID) {
          f.balance -= tx.base_amount;
        }
      }
      if (tx.payer_member_id === SYSTEM_POOL_ID) {
        addAccount(tx.payment_account_id, -tx.base_amount);
      }
    } else if (tx.tx_type === 'ADVANCE') {
      addAccount(tx.payment_account_id, -tx.base_amount);
    } else if (tx.tx_type === 'SETTLE_ADVANCE') {
      if (f) {
        f.outflow += tx.base_amount;
        f.balance -= tx.base_amount;
      }
    } else if (tx.tx_type === 'REFUND') {
      const parentType = getRefundParentType(tx, approvedById);
      if (parentType === 'CONTRIBUTION') {
        if (f) {
          f.inflow -= tx.base_amount;
          f.balance -= tx.base_amount;
        }
        addAccount(tx.payment_account_id, -tx.base_amount);
      } else if (parentType === 'ADVANCE') {
        addAccount(tx.payment_account_id, tx.base_amount);
      } else if (parentType === 'SETTLE_ADVANCE') {
        if (f) {
          f.outflow -= tx.base_amount;
          f.balance += tx.base_amount;
        }
      } else {
        if (f) {
          f.outflow -= tx.base_amount;
          if (tx.payer_member_id === SYSTEM_POOL_ID) {
            f.balance += tx.base_amount;
          }
        }
        if (tx.payer_member_id === SYSTEM_POOL_ID) {
          addAccount(tx.payment_account_id, tx.base_amount);
        }
      }
    } else if (tx.tx_type === 'TRANSFER') {
      if (tx.transfer_tag === 'CARRY_OVER_OUT') {
        if (isSettlementPayoutReversalTx(tx, approvedById)) {
          if (f) {
            f.balance += tx.base_amount;
          }
          addAccount(tx.payment_account_id, tx.base_amount);
        } else if (isSettlementPayoutTx(tx)) {
          if (f) {
            f.balance -= tx.base_amount;
          }
          addAccount(tx.payment_account_id, -tx.base_amount);
        }
      }
      if (tx.fund_id && tx.to_fund_id && tx.fund_id !== tx.to_fund_id) {
        const fromF = ensureFund(tx.fund_id);
        const toF = ensureFund(tx.to_fund_id);
        fromF.outflow += tx.base_amount;
        fromF.balance -= tx.base_amount;
        toF.inflow += tx.base_amount;
        toF.balance += tx.base_amount;
      }
      if (tx.payment_account_id && tx.to_payment_account_id && tx.payment_account_id !== tx.to_payment_account_id) {
        addAccount(tx.payment_account_id, -tx.base_amount);
        addAccount(tx.to_payment_account_id, tx.base_amount);
      }
    }
  }

  const fundDeltas: Record<string, CycleFundDelta> = {};
  for (const [id, rec] of Array.from(fundMap.entries()).slice(0, 100)) {
    fundDeltas[id] = {
      inflow: Math.round(rec.inflow),
      outflow: Math.round(rec.outflow),
      balance: Math.round(rec.balance),
    };
  }
  const accountDeltas: Record<string, number> = {};
  for (const [id, val] of Array.from(accountMap.entries()).slice(0, 100)) {
    accountDeltas[id] = Math.round(val);
  }

  return { fundDeltas, accountDeltas };
}

/**
 * Compute cumulative balances for Funds and Physical Payment Accounts using
 * precomputed closed_summary deltas for closed cycles + live transactions for
 * open/unsummarized cycles (avoiding full historical transaction reads).
 */
export function computeFundAndAccountBalancesWithSummaries(
  funds: Fund[],
  accounts: PaymentAccount[],
  cycles: Cycle[],
  transactions: LedgerTransaction[],
): {
  fundBalances: Map<string, { inflow: number; outflow: number; balance: number }>;
  accountBalances: Map<string, number>;
} {
  const summarizedCycleIds = new Set<string>();
  for (const c of cycles) {
    if (c.status === 'CLOSED' && c.closed_summary?.fund_deltas && c.closed_summary?.account_deltas) {
      summarizedCycleIds.add(c.id);
    }
  }

  const unsummarizedTxs =
    summarizedCycleIds.size > 0
      ? transactions.filter((tx) => !summarizedCycleIds.has(tx.cycle_id))
      : transactions;

  const { fundBalances, accountBalances } = computeFundAndAccountBalances(
    funds,
    accounts,
    unsummarizedTxs,
    transactions,
  );

  for (const c of cycles) {
    if (!summarizedCycleIds.has(c.id)) continue;
    const summary = c.closed_summary!;
    if (summary.fund_deltas) {
      for (const [fundId, delta] of Object.entries(summary.fund_deltas)) {
        const rec = fundBalances.get(fundId);
        if (rec) {
          rec.inflow += delta.inflow;
          rec.outflow += delta.outflow;
          rec.balance += delta.balance;
        }
      }
    }
    if (summary.account_deltas) {
      for (const [accId, delta] of Object.entries(summary.account_deltas)) {
        if (accountBalances.has(accId)) {
          accountBalances.set(accId, (accountBalances.get(accId) ?? 0) + delta);
        }
      }
    }
  }

  return { fundBalances, accountBalances };
}

export function maskMemberName(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length <= 1) {
    return `${name.slice(0, 1)}***`;
  }
  const last = parts[parts.length - 1];
  const initials = parts
    .slice(0, -1)
    .map((p) => `${p.charAt(0).toUpperCase()}.`)
    .join(' ');
  return `${initials} ${last}`;
}

export function computeNextRunDate(
  fromIso: string,
  cadence: 'WEEKLY' | 'MONTHLY' | 'QUARTERLY' | 'PER_CYCLE',
  dayOfPeriod: number,
): string {
  const localRef = fromIso ? fromIso.slice(0, 10) : getLocalTodayIso();
  const match = localRef.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const now = new Date();
  let y = match ? Number(match[1]) : now.getFullYear();
  let m = match ? Number(match[2]) : now.getMonth() + 1;
  let d = match ? Number(match[3]) : now.getDate();

  if (cadence === 'WEEKLY') {
    const dt = new Date(y, m - 1, d + 7);
    return `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`;
  }

  const monthStep = cadence === 'QUARTERLY' ? 3 : 1;
  const zeroBasedMonth = m - 1 + monthStep;
  y += Math.floor(zeroBasedMonth / 12);
  m = (zeroBasedMonth % 12) + 1;

  const maxDayInMonth = new Date(y, m, 0).getDate();
  const targetDay = cadence === 'PER_CYCLE' ? d : Math.max(1, Math.round(dayOfPeriod || d));
  d = Math.min(targetDay, maxDayInMonth);

  return `${y}-${pad2(m)}-${pad2(d)}`;
}

function addLocalDaysIso(isoDate: string, days: number): string {
  const m = isoDate.slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const dt = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + days) : new Date();
  return `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`;
}

/**
 * Advances a recurring rule's next_run_at anchored on its scheduled date when running early or
 * catching up from missed periods, avoiding day-of-week/day-of-month drift or backward jumps.
 */
export function advanceRecurringNextRunDate(params: {
  currentNextRunAt?: string;
  todayIso?: string;
  cadence: RecurringCadence;
  dayOfPeriod: number;
}): string {
  const today = (params.todayIso || getLocalTodayIso()).slice(0, 10);
  const rawCurrent = (params.currentNextRunAt || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(rawCurrent)) {
    return computeNextRunDate(today, params.cadence, params.dayOfPeriod);
  }
  if (rawCurrent > today) {
    return computeNextRunDate(rawCurrent, params.cadence, params.dayOfPeriod);
  }
  if (params.cadence === 'PER_CYCLE') {
    return computeNextRunDate(today, 'PER_CYCLE', params.dayOfPeriod);
  }
  let cursor = rawCurrent;
  for (let i = 0; i < 240; i++) {
    const next = computeNextRunDate(cursor, params.cadence, params.dayOfPeriod);
    if (next === cursor) break;
    cursor = next;
    if (cursor > today) return cursor;
  }
  return computeNextRunDate(today, params.cadence, params.dayOfPeriod);
}

export function isRecurringRuleDue(
  rule: Pick<RecurringRule, 'is_active' | 'cadence' | 'next_run_at' | 'last_run_at' | 'last_run_cycle_id'>,
  todayIso: string,
  cycle?: Pick<Cycle, 'id' | 'status'>,
): boolean {
  if (!rule.is_active) return false;
  const today = (todayIso || getLocalTodayIso()).slice(0, 10);
  if (rule.cadence === 'PER_CYCLE') {
    if (!cycle || cycle.status !== 'OPEN') return false;
    if (rule.last_run_cycle_id) {
      return rule.last_run_cycle_id !== cycle.id;
    }
    return !rule.last_run_at || !rule.next_run_at || rule.next_run_at.slice(0, 10) <= today;
  }
  return Boolean(rule.next_run_at) && rule.next_run_at.slice(0, 10) <= today;
}

/** Lùi một chu kỳ so với ngày lịch (ngược với computeNextRunDate). */
export function stepBackRecurringRunDate(
  isoDate: string,
  cadence: RecurringCadence,
  dayOfPeriod: number,
): string {
  const m = (isoDate || '').slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return '';
  const y0 = Number(m[1]);
  const m0 = Number(m[2]);
  const d0 = Number(m[3]);
  if (cadence === 'WEEKLY') return addLocalDaysIso(isoDate, -7);
  const monthStep = cadence === 'QUARTERLY' ? 3 : 1;
  const zeroBased = m0 - 1 - monthStep;
  const y = y0 + Math.floor(zeroBased / 12);
  const mm = (((zeroBased % 12) + 12) % 12) + 1;
  const maxDay = new Date(y, mm, 0).getDate();
  const targetDay = cadence === 'PER_CYCLE' ? d0 : Math.max(1, Math.round(dayOfPeriod || d0));
  return `${y}-${pad2(mm)}-${pad2(Math.min(targetDay, maxDay))}`;
}

/**
 * Lịch đã được chạy trước (sớm) một kỳ rồi -> không cho chạy sớm thêm nữa.
 * - Theo ngày: kỳ liền trước của next_run_at vẫn còn ở tương lai.
 * - Theo kỳ sổ: đã chạy trong kỳ đang mở.
 */
export function isRecurringRuleRunAhead(
  rule: Pick<RecurringRule, 'cadence' | 'next_run_at' | 'day_of_period' | 'last_run_cycle_id'>,
  todayIso: string,
  cycle?: Pick<Cycle, 'id'>,
): boolean {
  const today = (todayIso || getLocalTodayIso()).slice(0, 10);
  if (rule.cadence === 'PER_CYCLE') {
    return Boolean(cycle?.id) && rule.last_run_cycle_id === cycle?.id;
  }
  const next = (rule.next_run_at || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(next) || next <= today) return false;
  const prev = stepBackRecurringRunDate(next, rule.cadence, rule.day_of_period);
  return Boolean(prev) && prev > today;
}

/** Khoá kỳ lịch đang được dùng khi chạy: dùng để không sinh trùng phiếu thu cho cùng một kỳ. */
export function getRecurringRunPeriodKey(
  rule: Pick<RecurringRule, 'cadence' | 'next_run_at'>,
  todayIso: string,
  cycle?: Pick<Cycle, 'id'>,
): string {
  if (rule.cadence === 'PER_CYCLE') return `cycle:${cycle?.id || ''}`;
  const next = (rule.next_run_at || '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(next) ? next : (todayIso || getLocalTodayIso()).slice(0, 10);
}

/**
 * Phiếu thu quỹ còn thiếu tiền cần chuyển sang kỳ mới khi kết chuyển / mở kỳ mới.
 * Tại thời điểm đó mọi kỳ khác đều đã (hoặc sắp) khóa sổ, nên lấy mọi phiếu còn nợ
 * chưa nằm ở kỳ đích — kể cả phiếu "mồ côi" ở các kỳ đã khóa trước đây.
 */
export function selectCarryableContributionRequests(
  requests: ContributionRequest[],
  targetCycleId?: string,
): ContributionRequest[] {
  return requests.filter(
    (r) =>
      (!targetCycleId || r.cycle_id !== targetCycleId) &&
      r.status !== 'PAID' &&
      Math.round(r.expected_amount) - Math.round(r.paid_amount) > 0,
  );
}

export function computeContributionRequestDueDate(
  todayIso: string,
  cadence: RecurringCadence,
  nextRunAt: string,
): string {
  const today = (todayIso || getLocalTodayIso()).slice(0, 10);
  const windowDays = cadence === 'WEEKLY' ? 7 : 14;
  const target = addLocalDaysIso(today, windowDays);
  const cleanNext = (nextRunAt || '').trim().slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(cleanNext) && cleanNext > today && cleanNext < target) {
    return cleanNext;
  }
  return target;
}

export interface UnpaidContributionItem {
  id: string;
  title: string;
  remainingAmount: number;
  referenceCode: string;
  carriedFromCycleId?: string;
  dueDate?: string;
}

export interface UnpaidContributionSummary {
  unpaidAmount: number;
  unpaidCount: number;
  referenceCode: string;
  items: UnpaidContributionItem[];
}

/**
 * Aggregates unpaid ContributionRequest balances & preferred VietQR reference codes per canonical member
 * for an active (non-CLOSED) cycle.
 */
export function computeUnpaidContributionSummary(params: {
  cycle: Pick<Cycle, 'id' | 'status'> | undefined;
  members: WorkspaceMember[];
  contributionRequests: ContributionRequest[];
}): Map<string, UnpaidContributionSummary> {
  const map = new Map<string, UnpaidContributionSummary>();
  if (!params.cycle || params.cycle.status === 'CLOSED') return map;
  const resolveMember = createMemberIdResolver(params.members);
  const unpaidRefByMember = new Map<string, string>();
  const anyRefByMember = new Map<string, string>();
  const rawItemsByMember = new Map<
    string,
    Array<{ item: UnpaidContributionItem; createdAt: string; index: number }>
  >();
  let itemSeq = 0;

  for (const req of params.contributionRequests) {
    if (req.cycle_id !== params.cycle.id) continue;
    const memberId = resolveMember(req.member_id);
    if (!memberId) continue;
    const existing = map.get(memberId) || {
      unpaidAmount: 0,
      unpaidCount: 0,
      referenceCode: '',
      items: [],
    };
    if (req.reference_code && !anyRefByMember.has(memberId)) {
      anyRefByMember.set(memberId, req.reference_code);
    }
    if (req.status !== 'PAID') {
      const remaining = Math.max(0, Math.round(req.expected_amount) - Math.round(req.paid_amount));
      if (remaining > 0) {
        existing.unpaidAmount += remaining;
        existing.unpaidCount += 1;
        const carriedFromCycleId =
          req.carried_from_cycle_id && req.carried_from_cycle_id !== req.cycle_id
            ? req.carried_from_cycle_id
            : undefined;
        const list = rawItemsByMember.get(memberId) || [];
        list.push({
          item: {
            id: req.id,
            title: (req.title || '').trim(),
            remainingAmount: remaining,
            referenceCode: req.reference_code || '',
            ...(carriedFromCycleId ? { carriedFromCycleId } : {}),
            ...(req.due_date ? { dueDate: req.due_date } : {}),
          },
          createdAt: req.created_at || '',
          index: itemSeq++,
        });
        rawItemsByMember.set(memberId, list);
      }
      if (req.reference_code && !unpaidRefByMember.has(memberId)) {
        unpaidRefByMember.set(memberId, req.reference_code);
      }
    }
    map.set(memberId, existing);
  }

  for (const [memberId, entry] of map.entries()) {
    entry.referenceCode = unpaidRefByMember.get(memberId) || anyRefByMember.get(memberId) || '';
    const rawItems = rawItemsByMember.get(memberId);
    if (rawItems && rawItems.length > 0) {
      rawItems.sort((a, b) => {
        const aCarried = a.item.carriedFromCycleId ? 0 : 1;
        const bCarried = b.item.carriedFromCycleId ? 0 : 1;
        if (aCarried !== bCarried) return aCarried - bCarried;

        const aDue = a.item.dueDate || '';
        const bDue = b.item.dueDate || '';
        if (aDue && bDue && aDue !== bDue) return aDue.localeCompare(bDue);
        if (aDue !== bDue) return aDue ? -1 : 1;

        if (a.createdAt && b.createdAt && a.createdAt !== b.createdAt) {
          return a.createdAt.localeCompare(b.createdAt);
        }
        if (a.createdAt !== b.createdAt) return a.createdAt ? -1 : 1;

        return a.index - b.index;
      });
      entry.items = rawItems.map((r) => r.item);
    }
  }
  return map;
}

/**
 * Computes effective amount due for reminders & public pages without double-counting
 * pool-paid expenses against an unpaid contribution quota.
 */
export function getMemberAmountDue(netPosition: number, unpaidContributionDue = 0): number {
  const netDue = netPosition < 0 ? Math.abs(netPosition) : 0;
  const contribDue = Math.max(0, Math.round(unpaidContributionDue || 0));
  return Math.max(netDue, contribDue);
}

function stripDiacriticsAscii(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');
}

function ensureUniqueCycleCode(rawCode: string, existingCodes?: Iterable<string>): string {
  const base = rawCode.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 16) || 'K001';
  const used = new Set<string>();
  const usedCompact = new Set<string>();
  for (const c of existingCodes || []) {
    const clean = String(c || '').trim().toUpperCase();
    if (!clean) continue;
    used.add(clean);
    usedCompact.add(clean.replace(/[^A-Z0-9]/g, ''));
  }
  const hasConflict = (candidate: string) => used.has(candidate) || usedCompact.has(candidate);
  if (!hasConflict(base)) return base;

  if (/\d$/.test(base)) {
    for (let i = 1; i < 26; i++) {
      const suffix = String.fromCharCode(65 + i); // B..Z
      const candidate = `${base.slice(0, Math.max(1, 16 - suffix.length))}${suffix}`;
      if (!hasConflict(candidate)) return candidate;
    }
    let seq = 27;
    while (seq < 1000) {
      const suffix = `P${seq}`;
      const candidate = `${base.slice(0, Math.max(1, 16 - suffix.length))}${suffix}`;
      if (!hasConflict(candidate)) return candidate;
      seq += 1;
    }
  } else {
    let seq = 2;
    while (seq < 1000) {
      const suffix = String(seq);
      const candidate = `${base.slice(0, Math.max(1, 16 - suffix.length))}${suffix}`;
      if (!hasConflict(candidate)) return candidate;
      seq += 1;
    }
  }
  return `${base.slice(0, 12)}${Date.now().toString().slice(-4)}`;
}

/**
 * Automatically derives a clean, banking-safe, chronologically sortable cycle code from a cycle name
 * (e.g. "Chu kỳ Tháng 12/2026" -> "2026M12", "Quý 4/2026" -> "2026Q4", "Tuần 5/2026" -> "2026W05",
 * "Năm 2026" -> "2026FY", "Kỳ 44" -> "K044", "Đà Lạt 2026" -> "2026DL").
 */
export function generateCycleCodeFromName(
  name: string,
  existingCodes?: Iterable<string>,
): string {
  const trimmed = name.trim();
  const ascii = stripDiacriticsAscii(trimmed);
  const now = new Date();
  const curMm = String(now.getMonth() + 1).padStart(2, '0');
  const curYyyy = now.getFullYear();

  if (!trimmed) {
    return ensureUniqueCycleCode(`${curYyyy}M${curMm}`, existingCodes);
  }

  // 1. Quarter + Year (e.g., "Quý 4/2026", "Q4 2026", "2026Q4")
  const qMatch = ascii.match(
    /(?:^|[^A-Z0-9])(?:(20\d{2})\s*[-/]?\s*)?(?:Q|QUY)\s*([1-4])(?=$|[^A-Z0-9])(?:\D*(20\d{2}))?/i,
  );
  if (qMatch) {
    const yr = qMatch[1] || qMatch[3] || String(curYyyy);
    return ensureUniqueCycleCode(`${yr}Q${qMatch[2]}`, existingCodes);
  }

  // 2. Week + Year (1..53) (e.g., "Tuần 5/2026", "Week 12", "2026W05")
  const wMatch = ascii.match(
    /(?:^|[^A-Z0-9])(?:(20\d{2})\s*[-/]?\s*)?(?:TUAN|WEEK|W)\s*(\d{1,2})(?=$|[^A-Z0-9])(?:\D*(20\d{2}))?/i,
  );
  if (wMatch) {
    const wk = Number(wMatch[2]);
    if (wk >= 1 && wk <= 53) {
      const yr = wMatch[1] || wMatch[3] || String(curYyyy);
      return ensureUniqueCycleCode(`${yr}W${String(wk).padStart(2, '0')}`, existingCodes);
    }
  }

  // 3a. Month + Year: MM/YYYY or MM-YYYY
  const mmyyyy = ascii.match(/(?:^|\D)(0?[1-9]|1[0-2])\s*[/-]\s*(20\d{2})(?:\D|$)/);
  if (mmyyyy) {
    const mm = mmyyyy[1].padStart(2, '0');
    const yyyy = mmyyyy[2];
    return ensureUniqueCycleCode(`${yyyy}M${mm}`, existingCodes);
  }

  // 3b. Year + Month: YYYY-MM, YYYY/MM, or YYYYM##
  const yyyymm = ascii.match(/(?:^|\D)(20\d{2})\s*(?:[/-]|M)\s*(0?[1-9]|1[0-2])(?:\D|$)/i);
  if (yyyymm) {
    const yyyy = yyyymm[1];
    const mm = yyyymm[2].padStart(2, '0');
    return ensureUniqueCycleCode(`${yyyy}M${mm}`, existingCodes);
  }

  // 3c. Named month (e.g., "Tháng 12", "Month 3 2026")
  const monthOnly = ascii.match(/\b(?:thang|month)\s*(0?[1-9]|1[0-2])\b(?:\D*(20\d{2}))?/i);
  if (monthOnly) {
    const mm = monthOnly[1].padStart(2, '0');
    const yr = monthOnly[2] || String(curYyyy);
    return ensureUniqueCycleCode(`${yr}M${mm}`, existingCodes);
  }

  // 4. Fiscal Year (e.g., "Năm 2026", "FY 2026", "2026FY")
  const fyMatch =
    ascii.match(/^(?:chu\s*ky\s+|ky\s+|so\s+|quy\s+)?(?:nam|year|fy)\s*(20\d{2})$/i) ||
    ascii.match(/^(20\d{2})\s*fy$/i);
  if (fyMatch) {
    return ensureUniqueCycleCode(`${fyMatch[1]}FY`, existingCodes);
  }

  // 5. Sequential / Rolling Period (e.g., "Kỳ 44" -> "K044", "Đợt 5" -> "D005", "Vòng 12" -> "V012")
  const seqMatch = ascii.match(/\b(ky|dot|vong|period|round|sprint)\s*(\d{1,4})\b/i);
  if (seqMatch) {
    const prefixMap: Record<string, string> = {
      ky: 'K',
      period: 'K',
      dot: 'D',
      vong: 'V',
      round: 'V',
      sprint: 'S',
    };
    const p = prefixMap[seqMatch[1].toLowerCase()] || 'K';
    const rawNum = Number(seqMatch[2]);
    const numStr = rawNum >= 1000 ? String(rawNum) : String(rawNum).padStart(3, '0');
    return ensureUniqueCycleCode(`${p}${numStr}`, existingCodes);
  }

  // 6. Event / Project / Custom Title: YYYY + up to 4 ASCII initials (or first 4 letters for 1 word)
  const words = ascii
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  const yearInText = ascii.match(/\b(20\d{2})\b/)?.[1] || String(curYyyy);
  const alphaWords = words.filter((w) => !/^\d+$/.test(w));
  let tag = 'EV';
  if (alphaWords.length === 1) {
    tag = alphaWords[0].replace(/[^a-zA-Z]/g, '').slice(0, 4).toUpperCase() || 'EV';
  } else if (alphaWords.length > 1) {
    tag = alphaWords
      .slice(0, 4)
      .map((w) => w[0].toUpperCase())
      .join('');
  }
  return ensureUniqueCycleCode(`${yearInText}${tag}`, existingCodes);
}

/**
 * Matches a bank statement / webhook transfer description against an expected reference_code.
 * Normalizes Vietnamese diacritics, uppercases, ignores hyphens/punctuation differences introduced
 * by banking gateways, and enforces alphanumeric word boundaries to prevent partial-number collisions.
 */
export function matchesReferenceCodeToken(transferContent: string, rawRefCode: string): boolean {
  const normalizedContent = stripDiacriticsAscii(String(transferContent || '')).toUpperCase();
  const normalizedCode = stripDiacriticsAscii(String(rawRefCode || '')).trim().toUpperCase();
  if (!normalizedContent || !normalizedCode) return false;
  const parts = normalizedCode.split(/[^A-Z0-9]+/).filter(Boolean);
  if (parts.length === 0) return false;
  const escapedParts = parts.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const pattern = new RegExp(`(^|[^A-Z0-9])${escapedParts.join('[\\s\\-_./]*')}(?=$|[^A-Z0-9])`);
  return pattern.test(normalizedContent);
}

/**
 * Computes smart next-cycle name and unique auto-generated accounting code from the current cycle
 * (e.g., "Chu kỳ Tháng 11/2026" / "2026M11" -> "Chu kỳ Tháng 12/2026" / "2026M12").
 * Maintains full backward compatibility with legacy codes ("CK-202612", "Q4-2026", "K44", "K12").
 */
export function suggestNextCycleInfo(
  sourceCycle: Cycle | undefined,
  existingCycles: Cycle[],
  lang: Lang,
): { name: string; code: string } {
  const existingCodes = existingCycles.map((c) => c.code);
  const now = new Date();
  const curMm = now.getMonth() + 1;
  const curYyyy = now.getFullYear();

  if (!sourceCycle) {
    const mm = String(curMm).padStart(2, '0');
    const name = lang === 'vi' ? `Chu kỳ Tháng ${mm}/${curYyyy}` : `Cycle ${curYyyy}-${mm}`;
    return {
      name,
      code: generateCycleCodeFromName(name, existingCodes),
    };
  }

  const asciiName = stripDiacriticsAscii(sourceCycle.name);

  // 1. Quarterly (must run before MM/YYYY so "Quý 4/2026" is not misparsed as month 4)
  const qNameMatch = asciiName.match(
    /(?:^|[^A-Z0-9])(?:(20\d{2})\s*[-/]?\s*)?(?:Q|QUY)\s*([1-4])(?=$|[^A-Z0-9])(?:\D*(20\d{2}))?/i,
  );
  const qStdCodeMatch = sourceCycle.code.match(/^(20\d{2})Q([1-4])[A-Z]?$/i);
  const qLegCodeMatch = sourceCycle.code.match(/^Q([1-4])-(20\d{2})$/i);
  if (qNameMatch || qStdCodeMatch || qLegCodeMatch) {
    const q = qNameMatch
      ? Number(qNameMatch[2])
      : qStdCodeMatch
        ? Number(qStdCodeMatch[2])
        : Number(qLegCodeMatch![1]);
    const y = qNameMatch
      ? Number(qNameMatch[1] || qNameMatch[3] || curYyyy)
      : qStdCodeMatch
        ? Number(qStdCodeMatch[1])
        : Number(qLegCodeMatch![2]);
    const nextQ = q === 4 ? 1 : q + 1;
    const nextY = q === 4 ? y + 1 : y;
    let nextName = lang === 'vi' ? `Quý ${nextQ}/${nextY}` : `Q${nextQ} ${nextY}`;
    if (qNameMatch && /\b20\d{2}\b/.test(sourceCycle.name)) {
      nextName = sourceCycle.name
        .replace(/((?:^|\s)(?:qu[yý]|q)\s*)[1-4](?=$|\D)/i, `$1${nextQ}`)
        .replace(/\b20\d{2}\b/, String(nextY));
    }
    return {
      name: nextName,
      code: ensureUniqueCycleCode(`${nextY}Q${nextQ}`, existingCodes),
    };
  }

  // 2. Weekly (must run before MM/YYYY so "Tuần 5/2026" is not misparsed as month 5)
  const wNameMatch = asciiName.match(
    /(?:^|[^A-Z0-9])(?:(20\d{2})\s*[-/]?\s*)?(?:TUAN|WEEK|W)\s*(\d{1,2})(?=$|[^A-Z0-9])(?:\D*(20\d{2}))?/i,
  );
  const wNum = wNameMatch ? Number(wNameMatch[2]) : 0;
  const wCodeMatch = sourceCycle.code.match(/^(20\d{2})W(\d{2})[A-Z]?$/i);
  if ((wNameMatch && wNum >= 1 && wNum <= 53) || wCodeMatch) {
    const wk = wNameMatch && wNum >= 1 && wNum <= 53 ? wNum : Number(wCodeMatch![2]);
    const y =
      wNameMatch && wNum >= 1 && wNum <= 53
        ? Number(wNameMatch[1] || wNameMatch[3] || curYyyy)
        : Number(wCodeMatch![1]);
    const nextW = wk >= 52 ? 1 : wk + 1;
    const nextY = wk >= 52 ? y + 1 : y;
    const nextWStr = String(nextW).padStart(2, '0');
    let nextName = lang === 'vi' ? `Tuần ${nextWStr}/${nextY}` : `Week ${nextWStr}/${nextY}`;
    if (wNameMatch && /\b20\d{2}\b/.test(sourceCycle.name)) {
      nextName = sourceCycle.name
        .replace(/((?:^|\s)(?:tu[aầ]n|week|w)\s*)\d{1,2}(?=$|\D)/i, `$1${nextW}`)
        .replace(/\b20\d{2}\b/, String(nextY));
    }
    return {
      name: nextName,
      code: ensureUniqueCycleCode(`${nextY}W${nextWStr}`, existingCodes),
    };
  }

  // 3. Monthly
  const mmYyyyMatch = sourceCycle.name.match(/(0?[1-9]|1[0-2])\s*([/-])\s*(20\d{2})/);
  const yyyyMmMatch = sourceCycle.name.match(/(20\d{2})\s*([/-])\s*(0?[1-9]|1[0-2])/);
  const codeMonthMatch = sourceCycle.code.match(/^(?:CK-)?(20\d{2})M?(0[1-9]|1[0-2])[A-Z]?$/i);

  if (mmYyyyMatch) {
    const m = Number(mmYyyyMatch[1]);
    const sep = mmYyyyMatch[2];
    const y = Number(mmYyyyMatch[3]);
    const nextM = m === 12 ? 1 : m + 1;
    const nextY = m === 12 ? y + 1 : y;
    const nextMmStr = String(nextM).padStart(2, '0');
    const nextName = sourceCycle.name.replace(mmYyyyMatch[0], `${nextMmStr}${sep}${nextY}`);
    return {
      name: nextName,
      code: ensureUniqueCycleCode(`${nextY}M${nextMmStr}`, existingCodes),
    };
  }

  if (yyyyMmMatch) {
    const y = Number(yyyyMmMatch[1]);
    const sep = yyyyMmMatch[2];
    const m = Number(yyyyMmMatch[3]);
    const nextM = m === 12 ? 1 : m + 1;
    const nextY = m === 12 ? y + 1 : y;
    const nextMmStr = String(nextM).padStart(2, '0');
    const nextName = sourceCycle.name.replace(yyyyMmMatch[0], `${nextY}${sep}${nextMmStr}`);
    return {
      name: nextName,
      code: ensureUniqueCycleCode(`${nextY}M${nextMmStr}`, existingCodes),
    };
  }

  if (codeMonthMatch) {
    const y = Number(codeMonthMatch[1]);
    const m = Number(codeMonthMatch[2]);
    const nextM = m === 12 ? 1 : m + 1;
    const nextY = m === 12 ? y + 1 : y;
    const nextMmStr = String(nextM).padStart(2, '0');
    const nextName =
      lang === 'vi' ? `Chu kỳ Tháng ${nextMmStr}/${nextY}` : `Cycle ${nextY}-${nextMmStr}`;
    return {
      name: nextName,
      code: ensureUniqueCycleCode(`${nextY}M${nextMmStr}`, existingCodes),
    };
  }

  // Fiscal Year
  const fyNameMatch =
    asciiName.match(/^(?:chu\s*ky\s+|ky\s+|so\s+|quy\s+)?(?:nam|year|fy)\s*(20\d{2})$/i) ||
    asciiName.match(/^(20\d{2})\s*fy$/i);
  const fyCodeStd = sourceCycle.code.match(/^(20\d{2})FY[A-Z]?$/i);
  const fyCodeLeg = sourceCycle.code.match(/^FY(20\d{2})$/i);
  if (fyNameMatch || fyCodeStd || fyCodeLeg) {
    const y = Number((fyNameMatch?.[1] || fyCodeStd?.[1] || fyCodeLeg?.[1])!);
    const nextY = y + 1;
    const nextName = fyNameMatch
      ? sourceCycle.name.replace(/\b20\d{2}\b/, String(nextY))
      : lang === 'vi'
        ? `Năm ${nextY}`
        : `FY ${nextY}`;
    return {
      name: nextName,
      code: ensureUniqueCycleCode(`${nextY}FY`, existingCodes),
    };
  }

  // Sequential / Rolling numbered period (e.g. "Kỳ 44" / "K44" -> "Kỳ 45" / "K045")
  const trailingNum = asciiName.match(
    /^(.*?\b(?:ky|dot|vong|cycle|period|round|sprint)\s*)(\d{1,4})(\D*)$/i,
  );
  if (trailingNum) {
    const nextNum = Number(trailingNum[2]) + 1;
    const origMatch = sourceCycle.name.match(
      new RegExp(`(.*?)${trailingNum[2]}(${trailingNum[3].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})$`),
    );
    const nextName = origMatch ? `${origMatch[1]}${nextNum}${origMatch[2]}` : `${sourceCycle.name} ${nextNum}`;
    return {
      name: nextName,
      code: generateCycleCodeFromName(nextName, existingCodes),
    };
  }

  const seqCodeMatch = sourceCycle.code.match(/^([KDVS])(\d{1,4})$/i);
  if (seqCodeMatch) {
    const prefix = seqCodeMatch[1].toUpperCase();
    const nextNum = Number(seqCodeMatch[2]) + 1;
    const pad = nextNum >= 1000 ? String(nextNum) : String(nextNum).padStart(3, '0');
    return {
      name: lang === 'vi' ? `Kỳ ${nextNum}` : `Cycle ${nextNum}`,
      code: ensureUniqueCycleCode(`${prefix}${pad}`, existingCodes),
    };
  }

  // Fallback for event / custom names (e.g., "Đà Lạt 2026" / "2026DL" -> "2026DL2")
  const fallbackName =
    lang === 'vi' ? `${sourceCycle.name} — Kỳ kế tiếp` : `${sourceCycle.name} — Next`;
  const codeNumMatch = sourceCycle.code.match(/^([A-Z0-9]*?[A-Z])(\d+)$/i);
  const nextRawCode = codeNumMatch
    ? `${codeNumMatch[1]}${Number(codeNumMatch[2]) + 1}`
    : sourceCycle.code.trim() || generateCycleCodeFromName(fallbackName, existingCodes);
  return {
    name: fallbackName,
    code: ensureUniqueCycleCode(nextRawCode, existingCodes),
  };
}

export const MAX_MEMBER_SUB_GROUPS = 25;

export function normalizeSubGroupIds(
  subGroupIds?: ReadonlyArray<string>,
  fallbackSingleId?: string,
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const rawList = Array.isArray(subGroupIds)
    ? subGroupIds
    : fallbackSingleId
      ? [fallbackSingleId]
      : [];
  for (const raw of rawList) {
    if (typeof raw !== 'string') continue;
    const clean = raw.trim().slice(0, 128);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= MAX_MEMBER_SUB_GROUPS) break;
  }
  return out;
}

export function getMemberSubGroupIds(
  member?: Pick<WorkspaceMember, 'sub_group_id' | 'sub_group_ids'> | null,
): string[] {
  if (!member) return [];
  if (Array.isArray(member.sub_group_ids)) {
    return normalizeSubGroupIds(member.sub_group_ids);
  }
  return normalizeSubGroupIds(undefined, member.sub_group_id);
}

