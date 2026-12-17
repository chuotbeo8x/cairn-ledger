export type Lang = 'vi' | 'en';

export type WorkspaceMode = 'PERSONAL' | 'GROUP' | 'ORGANIZATION';
export type SettlementMode = 'POOL_ONLY' | 'P2P_ONLY' | 'HYBRID';
export type RolloverMode = 'FULL_ROLLOVER' | 'POOL_ONLY_ROLLOVER' | 'PARTIAL_ROLLOVER';

export type MemberKind = 'REAL' | 'VIRTUAL_INDIVIDUAL' | 'VIRTUAL_GROUP';
export type BaseRole = 'OWNER' | 'ADMIN' | 'APPROVER' | 'MEMBER' | 'VIEWER';
export type FundRole = 'TREASURER' | 'APPROVER' | 'CONTRIBUTOR' | 'VIEWER';
export type MemberStatus = 'ACTIVE' | 'MERGED' | 'ANONYMIZED' | 'EXITED';

export type SubGroupKind = 'DEPARTMENT' | 'FAMILY_UNIT' | 'GROUP';
export type AccountType = 'CASH' | 'BANK' | 'EWALLET';

export type CycleStatus = 'OPEN' | 'SETTLING' | 'CLOSED';

export type TxType =
  | 'CONTRIBUTION'
  | 'EXPENSE'
  | 'ADVANCE'
  | 'SETTLE_ADVANCE'
  | 'REFUND'
  | 'TRANSFER';

export type TxStatus = 'PENDING' | 'APPROVED' | 'REJECTED';
export type SplitMode = 'EQUAL' | 'EXACT_AMOUNT' | 'PERCENTAGE' | 'WEIGHTED' | 'NONE';
export type TransferTag = '' | 'INTERNAL' | 'CARRY_OVER_OUT' | 'CARRY_OVER_IN';

/**
 * Loại bút toán do hệ thống tự sinh. Lưu thành trường riêng để kế toán không phải đoán
 * từ tiêu đề / ghi chú do người dùng gõ. '' = giao dịch thường do người dùng nhập.
 */
export type SystemKind =
  | ''
  | 'ROLLOVER_OUT'
  | 'ROLLOVER_IN'
  | 'MEMBER_CARRY_IN'
  | 'SETTLEMENT_COLLECT'
  | 'SETTLEMENT_PAYOUT'
  | 'SETTLEMENT_PAYOUT_ADJUST'
  | 'SETTLEMENT_P2P'
  | 'SETTLEMENT_UNDO'
  | 'OVERDUE_DEBT_COLLECT'
  | 'OVERDUE_DEBT_CLEAR';

export const SYSTEM_KINDS: readonly SystemKind[] = [
  '',
  'ROLLOVER_OUT',
  'ROLLOVER_IN',
  'MEMBER_CARRY_IN',
  'SETTLEMENT_COLLECT',
  'SETTLEMENT_PAYOUT',
  'SETTLEMENT_PAYOUT_ADJUST',
  'SETTLEMENT_P2P',
  'SETTLEMENT_UNDO',
  'OVERDUE_DEBT_COLLECT',
  'OVERDUE_DEBT_CLEAR',
];

export type RecurringRuleKind = 'CONTRIBUTION_CALL' | 'FIXED_EXPENSE';
export type RecurringCadence = 'WEEKLY' | 'MONTHLY' | 'QUARTERLY' | 'PER_CYCLE';

export type ContributionKind = 'FIXED_QUOTA' | 'VOLUNTARY' | 'TOP_UP';
export type ContributionStatus = 'UNPAID' | 'PARTIAL' | 'VERIFYING' | 'PAID';

export type WebhookProvider = 'SEPAY' | 'CASSO' | 'PAYOS' | 'CSV';
export type SettlementAlgorithm = 'POOL_SETTLEMENT' | 'P2P_MIN_TRANSFERS';
export type BillingMode = 'SEPARATE' | 'ROLLUP';

export const SYSTEM_POOL_ID = 'SYSTEM_POOL';

export interface UserProfile {
  uid: string;
  email: string;
  display_name: string;
  preferred_lang: Lang;
  payment_bank_bin?: string;
  payment_account_no?: string;
  payment_account_name?: string;
  created_at: string;
  updated_at: string;
}

export interface Workspace {
  id: string;
  name: string;
  mode: WorkspaceMode;
  base_currency: string;
  approval_required: boolean;
  default_settlement_mode: SettlementMode;
  default_rollover_mode: RolloverMode;
  owner_uid: string;
  member_uids: string[];
  member_emails?: string[];
  member_roles?: Record<string, BaseRole>;
  next_server_seq: number;
  last_claimed_member_id: string;
  join_token?: string;
  migrated_pending_claim?: boolean;
  restoring?: boolean;
  archived: boolean;
  created_at: string;
  updated_at: string;
}

export interface WorkspaceInvite {
  join_token: string;
  workspace_id: string;
  workspace_name: string;
  workspace_mode: WorkspaceMode;
  base_currency: string;
  default_role: 'MEMBER' | 'VIEWER';
  inviter_name: string;
  member_count: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface SubGroup {
  id: string;
  workspace_id: string;
  name: string;
  kind: SubGroupKind;
  leader_member_id: string;
  budget_cap: number;
  created_at: string;
}

export interface WorkspaceMember {
  id: string;
  workspace_id: string;
  user_id: string;
  display_name: string;
  member_kind: MemberKind;
  base_role: BaseRole;
  default_weight: number;
  sponsored_by_member_id: string;
  sub_group_id: string;
  sub_group_ids?: string[];
  claim_token: string;
  claimed_with_token?: string;
  status: MemberStatus;
  merged_into_member_id: string;
  payment_bank_bin: string;
  payment_account_no: string;
  payment_account_name: string;
  email?: string;
  avatar_url?: string;
  created_at: string;
}

export interface Fund {
  id: string;
  workspace_id: string;
  name: string;
  code: string;
  budget_cap: number;
  sub_group_id: string;
  is_active: boolean;
  created_at: string;
}

export interface FundPermission {
  id: string;
  workspace_id: string;
  fund_id: string;
  member_id: string;
  role: FundRole;
  created_at: string;
}

export interface PaymentAccount {
  id: string;
  workspace_id: string;
  name: string;
  account_type: AccountType;
  bank_bin: string;
  bank_name: string;
  account_number: string;
  account_holder: string;
  opening_balance: number;
  currency: string;
  created_at: string;
}

export interface CycleFundDelta {
  inflow: number;
  outflow: number;
  balance: number;
}

export interface CycleSummarySnapshot {
  total_contributions: number;
  total_expenses: number;
  pool_balance: number;
  approved_tx_count: number;
  pending_tx_count: number;
  fund_deltas?: Record<string, CycleFundDelta>;
  account_deltas?: Record<string, number>;
  computed_at: string;
}

export interface Cycle {
  id: string;
  workspace_id: string;
  name: string;
  code: string;
  status: CycleStatus;
  settlement_mode: SettlementMode;
  rollover_mode: RolloverMode;
  public_token: string;
  privacy_masked: boolean;
  opening_pool_balance: number;
  source_cycle_id: string;
  start_date: string;
  end_date: string;
  closed_at: string;
  closed_summary?: CycleSummarySnapshot;
  created_at: string;
}

export interface TransactionSplit {
  member_id: string;
  weight: number;
  amount: number;
}

export interface LedgerTransaction {
  id: string;
  workspace_id: string;
  cycle_id: string;
  server_seq: number;
  tx_type: TxType;
  status: TxStatus;
  title: string;
  notes: string;
  payer_member_id: string;
  fund_id: string;
  to_fund_id: string;
  payment_account_id: string;
  to_payment_account_id: string;
  original_amount: number;
  original_currency: string;
  exchange_rate: number;
  base_amount: number;
  split_mode: SplitMode;
  splits: TransactionSplit[];
  parent_transaction_id: string;
  transfer_tag: TransferTag;
  /** Có từ bản sửa lỗi 12/2026. Dữ liệu cũ thiếu trường này -> đọc qua inferLegacySystemKind. */
  system_kind?: SystemKind;
  /** Loại giao dịch gốc (cho REFUND / SETTLE_ADVANCE / hoàn tác). '' khi không có gốc. */
  parent_tx_type?: TxType | '';
  e_invoice_tax_code: string;
  e_invoice_number: string;
  receipt_filename: string;
  created_by_uid: string;
  created_by_member_id: string;
  approved_by_member_id: string;
  occurred_at: string;
  created_at: string;
  updated_at: string;
}

export interface RecurringRule {
  id: string;
  workspace_id: string;
  rule_kind: RecurringRuleKind;
  title: string;
  tx_type: 'CONTRIBUTION' | 'EXPENSE';
  amount: number;
  currency: string;
  fund_id: string;
  payment_account_id: string;
  payer_member_id: string;
  split_mode: 'EQUAL' | 'WEIGHTED' | 'NONE';
  cadence: RecurringCadence;
  day_of_period: number;
  next_run_at: string;
  last_run_at: string;
  last_run_cycle_id?: string;
  is_active: boolean;
  created_by_member_id: string;
  created_at: string;
}

export interface ContributionRequest {
  id: string;
  workspace_id: string;
  cycle_id: string;
  member_id: string;
  fund_id: string;
  kind: ContributionKind;
  title: string;
  reference_code: string;
  expected_amount: number;
  paid_amount: number;
  prepaid_credit_applied: number;
  opening_debt_added: number;
  status: ContributionStatus;
  due_date: string;
  created_at: string;
  /** Lịch định kỳ đã sinh phiếu này (nếu có). */
  recurring_rule_id?: string;
  /** Kỳ lịch đã dùng khi sinh phiếu (ngày lịch hoặc `cycle:<id>`), để không sinh trùng. */
  recurring_period_key?: string;
  /** Kỳ quỹ đầu tiên phát hành phiếu, khi phiếu còn nợ được chuyển sang kỳ sau. */
  carried_from_cycle_id?: string;
}

export interface UnmatchedIncoming {
  id: string;
  workspace_id: string;
  external_tx_id: string;
  provider: WebhookProvider;
  amount: number;
  transfer_content: string;
  sender_name: string;
  payment_account_id: string;
  status: 'UNMATCHED' | 'ALLOCATED';
  allocated_at: string;
  created_at: string;
}

export interface SettlementItem {
  id: string;
  workspace_id: string;
  cycle_id: string;
  from_member_id: string;
  to_member_id: string;
  amount: number;
  billing_mode: BillingMode;
  algorithm: SettlementAlgorithm;
  status: 'PENDING' | 'PAID' | 'ROLLED_OVER';
  reference_code: string;
  paid_at: string;
  created_at: string;
}

export interface OverdueDebt {
  id: string;
  workspace_id: string;
  source_cycle_id: string;
  member_id: string;
  member_name: string;
  amount: number;
  status: 'OPEN' | 'SETTLED';
  settled_at: string;
  created_at: string;
}

export interface SyncQuarantine {
  id: string;
  workspace_id: string;
  target_cycle_id: string;
  client_tx_id: string;
  title: string;
  tx_type: string;
  base_amount: number;
  payer_member_id: string;
  fund_id: string;
  payment_account_id: string;
  reason: string;
  status: 'QUARANTINED' | 'MOVED' | 'DISCARDED';
  payload_json?: string;
  created_at: string;
}

export interface AuditLog {
  id: string;
  workspace_id: string;
  actor_uid: string;
  actor_member_id: string;
  actor_name: string;
  action: string;
  entity_type: string;
  entity_id: string;
  old_summary: string;
  new_summary: string;
  created_at: string;
}

export interface ExportBundle {
  id: string;
  workspace_id: string;
  cycle_id: string;
  bundle_type: 'AUDIT_ZIP' | 'XLSX' | 'PNG_CARD' | 'VOUCHER_PDF';
  filename: string;
  sha256_hash: string;
  tx_count: number;
  total_volume: number;
  created_by_name: string;
  created_at: string;
}

export interface PublicMemberSummary {
  member_id: string;
  display_name: string;
  member_kind: MemberKind;
  default_weight: number;
  sponsored_by_member_id: string;
  claim_token_hash: string;
  claim_role?: 'MEMBER' | 'VIEWER';
  contributions_paid: number;
  p2p_paid: number;
  expense_shares: number;
  unsettled_advances: number;
  net_position: number;
  unpaid_contribution_due?: number;
  reference_code: string;
  payment_bank_bin?: string;
  payment_bank_name?: string;
  payment_account_no?: string;
  payment_account_name?: string;
}

export interface PublicTxSplitSummary {
  name: string;
  amount: number;
}

export interface PublicTxSummary {
  id: string;
  server_seq: number;
  tx_type: TxType;
  title: string;
  payer_name: string;
  base_amount: number;
  occurred_at: string;
  splits?: PublicTxSplitSummary[];
}

export interface PublicTransferSummary {
  from_member_id: string;
  to_member_id: string;
  from_name: string;
  to_name: string;
  amount: number;
  status?: 'PENDING' | 'PAID' | 'ROLLED_OVER';
}

export interface PublicCycleProjection {
  public_token: string;
  workspace_id: string;
  owner_uid?: string;
  workspace_name: string;
  workspace_mode: WorkspaceMode;
  cycle_id: string;
  cycle_name: string;
  cycle_code: string;
  cycle_status: CycleStatus;
  base_currency: string;
  privacy_masked: boolean;
  pool_balance: number;
  total_contributions?: number;
  total_expenses?: number;
  bank_bin: string;
  bank_name: string;
  account_number: string;
  account_holder: string;
  members_summary: PublicMemberSummary[];
  recent_transactions: PublicTxSummary[];
  settlement_transfers?: PublicTransferSummary[];
  updated_at: string;
}

export interface PublicBundleHash {
  sha256_hash: string;
  workspace_id: string;
  owner_uid?: string;
  workspace_name: string;
  cycle_name: string;
  filename: string;
  tx_count: number;
  total_volume: number;
  created_at: string;
}

/**
 * Pointer to a receipt file stored in the uploader's own Google Drive.
 * Kept in its own collection (workspaces/{ws}/receipt_backups/{txId}) because
 * approved transactions are immutable.
 */
export interface ReceiptBackupRecord {
  id: string;
  workspace_id: string;
  transaction_id: string;
  drive_file_id: string;
  drive_web_url: string;
  file_name: string;
  uploaded_by_uid: string;
  uploaded_by_name: string;
  uploaded_at: string;
}

export interface OfflineQueuedTx {
  client_tx_id: string;
  owner_uid?: string;
  workspace_id: string;
  cycle_id: string;
  tx_type: TxType;
  title: string;
  notes: string;
  payer_member_id: string;
  fund_id: string;
  to_fund_id?: string;
  payment_account_id: string;
  to_payment_account_id?: string;
  original_amount: number;
  original_currency: string;
  exchange_rate: number;
  base_amount: number;
  split_mode: SplitMode;
  splits: TransactionSplit[];
  e_invoice_tax_code: string;
  e_invoice_number: string;
  receipt_filename: string;
  occurred_at: string;
  queued_at: string;
}

export interface UserPreferences {
  defaultCurrency: string;
  defaultSplitMode: 'EQUAL' | 'WEIGHTED' | 'EXACT_AMOUNT' | 'PERCENTAGE';
  hapticFeedback: boolean;
  compactTables: boolean;
  privacyMode: boolean;
  privacyMaskNames: boolean;
  privacyAutoHideOnSwitch: boolean;
  /** Reopen the last viewed workspace (fund) on next app launch. */
  rememberLastWorkspace: boolean;
}

export type ActiveNavTab =
  | 'overview'
  | 'ledger'
  | 'funds'
  | 'cycles'
  | 'members'
  | 'recurring'
  | 'collections'
  | 'settlement'
  | 'governance'
  | 'offline'
  | 'audit'
  | 'settings';
