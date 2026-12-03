import { collection, doc, getDocs, setDoc, writeBatch } from 'firebase/firestore';
import { auth, db } from '../lib/firebase.ts';
import {
  AuditLog,
  ContributionRequest,
  Cycle,
  Fund,
  FundPermission,
  LedgerTransaction,
  OverdueDebt,
  PaymentAccount,
  RecurringRule,
  SettlementItem,
  SplitMode,
  SubGroup,
  SYSTEM_POOL_ID,
  TransactionSplit,
  TxType,
  UnmatchedIncoming,
  Workspace,
  WorkspaceMember,
} from '../types/ledger.ts';
import { generateId, generateToken } from '../core/ledgerMath.ts';
import { VIETNAM_BANKS } from '../core/vietqr.ts';

function nowIso(): string {
  return new Date().toISOString();
}

function parseIso(val: unknown, fallback?: string): string {
  if (!val) return fallback || nowIso();
  if (typeof val === 'string') {
    if (val.length === 10 && val.includes('-')) {
      return `${val}T12:00:00.000Z`;
    }
    const d = new Date(val);
    return isNaN(d.getTime()) ? (fallback || nowIso()) : d.toISOString();
  }
  if (typeof val === 'object' && val !== null) {
    const obj = val as Record<string, unknown>;
    if (typeof obj.iso === 'string') return obj.iso;
    if (typeof obj.seconds === 'number') {
      return new Date(obj.seconds * 1000).toISOString();
    }
  }
  return fallback || nowIso();
}

function findBankBinByName(bankName?: string): string {
  if (!bankName) return '';
  const clean = bankName.toLowerCase().replace(/[^a-z0-9]/g, '');
  const match = VIETNAM_BANKS.find(
    (b) =>
      clean.includes(b.shortName.toLowerCase()) ||
      b.shortName.toLowerCase().includes(clean) ||
      clean.includes(b.name.toLowerCase().replace(/[^a-z0-9]/g, '')) ||
      b.name.toLowerCase().replace(/[^a-z0-9]/g, '').includes(clean),
  );
  return match ? match.bin : '';
}

export interface OldMemberSummary {
  id: string;
  name: string;
  role: string;
  email: string;
  isGuest: boolean;
}

export interface OldFundSummary {
  id: string;
  name: string;
  description: string;
  category: string;
  accountingMode: string;
  currency: string;
  initialBalance: number;
  currentBalance: number;
  memberCount: number;
  expenseCount: number;
  totalExpenseAmount: number;
  transactionCount: number;
  contributionCount: number;
  totalContributionAmount: number;
  settlementCount: number;
  dateRange: { min: string; max: string };
  members: OldMemberSummary[];
  rawFund: Record<string, unknown>;
}

export interface OldDatabaseInspection {
  totalFunds: number;
  funds: OldFundSummary[];
}

export interface ImportProgress {
  phase: 'PARSING' | 'PREPARING' | 'WORKSPACE' | 'MEMBERS' | 'CYCLES' | 'TRANSACTIONS' | 'SETTLEMENTS' | 'COMMITTING' | 'COMPLETED' | 'ERROR';
  message: string;
  percent: number;
  itemsProcessed: number;
  totalItems: number;
}

export interface ImportFundOptions {
  database: Record<string, unknown>;
  fundId: string;
  ownerUid?: string;
  ownerDisplayName?: string;
  selectedMemberIdForOwner?: string;
  targetWorkspaceName?: string;
  onProgress?: (progress: ImportProgress) => void;
}

export interface ImportFundResult {
  workspaceId: string;
  workspaceName: string;
  membersImported: number;
  cyclesImported: number;
  transactionsImported: number;
  totalExpenseAmount: number;
  totalContributionAmount: number;
  settlementsImported: number;
  contributionRequestsImported: number;
}

export function parseOldDatabase(rawData: unknown): OldDatabaseInspection {
  if (!rawData || typeof rawData !== 'object') {
    throw new Error('Dữ liệu JSON không hợp lệ hoặc rỗng.');
  }
  const root = rawData as Record<string, unknown>;
  const fundsObj = (root.funds || {}) as Record<string, Record<string, unknown>>;
  const fundEntries = Object.entries(fundsObj);

  const fundSummaries: OldFundSummary[] = [];

  for (const [id, f] of fundEntries) {
    const subs = (f._subcollections || {}) as Record<string, Record<string, Record<string, unknown>>>;
    const membersObj = subs.members || {};
    const expensesObj = subs.expenses || {};
    const txsObj = subs.transactions || {};
    const cbrsObj = subs.contributions || {};
    const settlementsObj = subs.settlements || {};

    const members: OldMemberSummary[] = Object.entries(membersObj).map(([mid, m]) => ({
      id: mid,
      name: String(m.name || mid),
      role: String(m.role || 'member'),
      email: String(m.email || ''),
      isGuest: Boolean(m.isGuest),
    }));

    const expensesList = Object.values(expensesObj);
    let totalExpenseAmount = 0;
    let minDate = '';
    let maxDate = '';

    for (const exp of expensesList) {
      const amt = Number(exp.amount) || 0;
      totalExpenseAmount += Math.abs(amt);
      const d = String(exp.date || '');
      if (d) {
        if (!minDate || d < minDate) minDate = d;
        if (!maxDate || d > maxDate) maxDate = d;
      }
    }

    const cbrList = Object.values(cbrsObj);
    let totalContributionAmount = 0;
    for (const c of cbrList) {
      const amt = Number(c.amount) || 0;
      totalContributionAmount += Math.abs(amt);
      const d = String(c.date || '');
      if (d) {
        if (!minDate || d < minDate) minDate = d;
        if (!maxDate || d > maxDate) maxDate = d;
      }
    }

    fundSummaries.push({
      id,
      name: String(f.name || 'Quỹ không tên'),
      description: String(f.description || ''),
      category: String(f.category || 'general'),
      accountingMode: String(f.accountingMode || 'treasury'),
      currency: String(f.currency || 'VND'),
      initialBalance: Number(f.initialBalance) || 0,
      currentBalance: Number(f.currentBalance) || 0,
      memberCount: members.length,
      expenseCount: expensesList.length,
      totalExpenseAmount,
      transactionCount: Object.keys(txsObj).length,
      contributionCount: cbrList.length,
      totalContributionAmount,
      settlementCount: Object.keys(settlementsObj).length,
      dateRange: { min: minDate, max: maxDate },
      members,
      rawFund: f,
    });
  }

  // Sort by expenseCount descending so the most active funds appear first
  fundSummaries.sort((a, b) => b.expenseCount - a.expenseCount);

  return {
    totalFunds: fundSummaries.length,
    funds: fundSummaries,
  };
}

export async function importFundToWorkspace(options: ImportFundOptions): Promise<ImportFundResult> {
  const currentUid = options.ownerUid || auth.currentUser?.uid;
  if (!currentUid) {
    throw new Error('Vui lòng đăng nhập tài khoản trước khi thực hiện import dữ liệu.');
  }

  const root = options.database;
  const fundsObj = (root.funds || {}) as Record<string, Record<string, unknown>>;
  const fundData = fundsObj[options.fundId];
  if (!fundData) {
    throw new Error(`Không tìm thấy Quỹ ID [${options.fundId}] trong dữ liệu cũ.`);
  }

  const subs = (fundData._subcollections || {}) as Record<string, Record<string, Record<string, unknown>>>;
  const membersObj = subs.members || {};
  const expensesObj = subs.expenses || {};
  const txsObj = subs.transactions || {};
  const cbrsObj = subs.contributions || {};
  const settlementsObj = subs.settlements || {};
  const roundsObj = subs.contributionRounds || {};

  const onProgress = options.onProgress || (() => {});

  onProgress({
    phase: 'PREPARING',
    message: `Đang chuẩn bị dữ liệu Quỹ "${fundData.name || options.fundId}"...`,
    percent: 5,
    itemsProcessed: 0,
    totalItems: 100,
  });

  const now = nowIso();
  const fundCreatedAt = parseIso(fundData.createdAt, now);
  const fundUpdatedAt = parseIso(fundData.updatedAt, now);

  // 1. Workspace
  const wsId = generateId('ws');
  const wsName = (options.targetWorkspaceName || String(fundData.name || 'Quỹ Import')).trim().slice(0, 120);

  const fundCategory = String(fundData.category || '').toLowerCase();
  const memberEntries = Object.entries(membersObj);
  let wsMode: 'PERSONAL' | 'GROUP' | 'ORGANIZATION' = 'GROUP';
  if (fundCategory.includes('company') || fundCategory.includes('doanh nghiệp')) {
    wsMode = 'ORGANIZATION';
  } else if (fundCategory.includes('personal') || memberEntries.length <= 1) {
    wsMode = 'PERSONAL';
  }

  const ws: Workspace = {
    id: wsId,
    name: wsName,
    mode: wsMode,
    base_currency: (String(fundData.currency || 'VND')).toUpperCase().slice(0, 8),
    approval_required: false,
    default_settlement_mode: 'HYBRID',
    default_rollover_mode: 'FULL_ROLLOVER',
    owner_uid: currentUid,
    member_uids: [currentUid],
    next_server_seq: 1, // Will be updated after counting transactions
    last_claimed_member_id: '',
    archived: false,
    created_at: fundCreatedAt,
    updated_at: now,
  };

  // 2. Members mapping
  onProgress({
    phase: 'MEMBERS',
    message: 'Đang ánh xạ danh sách thành viên...',
    percent: 15,
    itemsProcessed: 0,
    totalItems: memberEntries.length,
  });

  const memberIdMap = new Map<string, string>(); // oldMemberId -> newMemberId
  const createdMembers: WorkspaceMember[] = [];
  let ownerMemberId = '';

  // Determine owner member ('__MIGRATOR__' = restore for original members without overwriting any member with currentUid)
  const isMigratorMode = options.selectedMemberIdForOwner === '__MIGRATOR__';
  let targetOwnerOldId = options.selectedMemberIdForOwner || '';
  if (!targetOwnerOldId) {
    // Try to match by admin/owner role
    const ownerCandidate = memberEntries.find(([, m]) => {
      const name = String(m.name || '').toLowerCase();
      return name.includes('chuột') || name.includes('chuot') || name.includes('thủ quỹ') || m.role === 'admin' || m.role === 'owner';
    });
    if (ownerCandidate) {
      targetOwnerOldId = ownerCandidate[0];
    } else if (memberEntries.length > 0) {
      targetOwnerOldId = memberEntries[0][0];
    }
  }

  for (const [oldId, m] of memberEntries) {
    const memId = generateId('mem');
    memberIdMap.set(oldId, memId);

    const isOwner = !isMigratorMode && oldId === targetOwnerOldId;
    if (isOwner) {
      ownerMemberId = memId;
    }

    const rawRole = String(m.role || 'member').toLowerCase();
    const baseRole = isOwner || (isMigratorMode && rawRole === 'owner')
      ? 'OWNER'
      : (rawRole === 'admin' || rawRole === 'treasurer' ? 'ADMIN' : 'MEMBER');

    const displayName = String(m.name || 'Thành viên').trim().slice(0, 120);
    const mBankCfg = (m.bankConfig || {}) as Record<string, unknown>;
    const resolvedBankBin =
      String(m.paymentBankBin || '') ||
      findBankBinByName(String(mBankCfg.bankName || mBankCfg.bankId || ''));
    const resolvedAccNo = String(m.paymentAccountNo || mBankCfg.accountNo || '').slice(0, 32);
    const resolvedAccName = String(m.paymentAccountName || mBankCfg.accountName || '').slice(0, 120);
    const rawAvatar = String(m.avatar || '').trim().slice(0, 500);
    const resolvedAvatar = /^https:\/\//i.test(rawAvatar) ? rawAvatar : '';
    const resolvedEmail = String(m.email || '').trim().toLowerCase().slice(0, 200);
    const isLinkedGoogle = isOwner || Boolean(m.userId);

    const memberDoc: WorkspaceMember = {
      id: memId,
      workspace_id: wsId,
      user_id: isOwner ? currentUid : (String(m.userId || '').slice(0, 128)),
      display_name: displayName,
      member_kind: isLinkedGoogle ? 'REAL' : 'VIRTUAL_INDIVIDUAL',
      base_role: baseRole,
      default_weight: 1,
      sponsored_by_member_id: '',
      sub_group_id: '',
      claim_token: isLinkedGoogle ? '' : generateToken(14),
      status: String(m.status || 'active').toLowerCase() === 'inactive' ? 'EXITED' : 'ACTIVE',
      merged_into_member_id: '',
      payment_bank_bin: resolvedBankBin.slice(0, 16),
      payment_account_no: resolvedAccNo,
      payment_account_name: resolvedAccName,
      ...(resolvedEmail ? { email: resolvedEmail } : {}),
      ...(resolvedAvatar ? { avatar_url: resolvedAvatar } : {}),
      created_at: parseIso(m.joinedAt, fundCreatedAt),
    };
    createdMembers.push(memberDoc);
  }

  // Fallback if no members existed in old fund
  if (createdMembers.length === 0) {
    const defaultOwnerId = generateId('mem');
    ownerMemberId = defaultOwnerId;
    const defaultOwner: WorkspaceMember = {
      id: defaultOwnerId,
      workspace_id: wsId,
      user_id: currentUid,
      display_name: options.ownerDisplayName || 'Chủ quỹ',
      member_kind: 'REAL',
      base_role: 'OWNER',
      default_weight: 1,
      sponsored_by_member_id: '',
      sub_group_id: '',
      claim_token: '',
      status: 'ACTIVE',
      merged_into_member_id: '',
      payment_bank_bin: '',
      payment_account_no: '',
      payment_account_name: '',
      created_at: fundCreatedAt,
    };
    createdMembers.push(defaultOwner);
  } else if (!ownerMemberId) {
    if (isMigratorMode) {
      const originalOwner = createdMembers.find((m) => m.base_role === 'OWNER') || createdMembers[0];
      ownerMemberId = originalOwner.id;
    } else {
      ownerMemberId = createdMembers[0].id;
      createdMembers[0].base_role = 'OWNER';
      createdMembers[0].user_id = currentUid;
      createdMembers[0].member_kind = 'REAL';
    }
  }

  // Include all existing Google UIDs & emails from old members so they can access immediately (even on a new Firebase project)
  const memberUidSet = new Set<string>([currentUid]);
  const memberEmailSet = new Set<string>();
  const memberRoles: Record<string, WorkspaceMember['base_role']> = {
    [currentUid]: 'OWNER',
  };
  for (const m of createdMembers) {
    if (m.user_id && /^[a-zA-Z0-9_\-]+$/.test(m.user_id) && m.user_id.length <= 128) {
      memberUidSet.add(m.user_id);
      if (m.user_id !== currentUid && Object.keys(memberRoles).length < 50) {
        memberRoles[m.user_id] = m.base_role;
      }
    }
    if (m.email && m.email.includes('@')) {
      memberEmailSet.add(m.email.toLowerCase());
    }
  }
  ws.member_uids = Array.from(memberUidSet).slice(0, 50);
  ws.member_roles = memberRoles;
  if (memberEmailSet.size > 0) {
    ws.member_emails = Array.from(memberEmailSet).slice(0, 50);
  }
  if (isMigratorMode) {
    ws.migrated_pending_claim = true;
  }

  // 3. Fund (Sub-fund)
  const mainFundId = generateId('fund');
  const mainFund: Fund = {
    id: mainFundId,
    workspace_id: wsId,
    name: `${wsName} - Quỹ chính`.slice(0, 120),
    code: 'MAIN',
    budget_cap: 0,
    sub_group_id: '',
    is_active: true,
    created_at: fundCreatedAt,
  };

  // 4. Payment Account
  const bankCfg = (fundData.bankConfig || {}) as Record<string, string>;
  const mainAccId = generateId('acc');
  const resolvedFundAccNo = String(bankCfg.accountNo || bankCfg.bankAccount || '').trim().slice(0, 32);
  const resolvedFundAccHolder = String(bankCfg.accountName || bankCfg.bankOwner || '').trim().slice(0, 120);
  const resolvedFundBankName = String(bankCfg.bankName || bankCfg.bankId || '').trim().slice(0, 80);
  const bankBin = findBankBinByName(bankCfg.bankName || bankCfg.bankId);
  const mainAccount: PaymentAccount = {
    id: mainAccId,
    workspace_id: wsId,
    name: resolvedFundAccNo
      ? `${resolvedFundBankName || 'Bank'} (${resolvedFundAccNo.slice(-4)})`.slice(0, 120)
      : 'Tài khoản Quỹ chính',
    account_type: resolvedFundAccNo ? 'BANK' : 'CASH',
    bank_bin: bankBin,
    bank_name: resolvedFundBankName,
    account_number: resolvedFundAccNo,
    account_holder: resolvedFundAccHolder,
    opening_balance: Math.round(Number(fundData.initialBalance) || 0),
    currency: (String(fundData.currency || 'VND')).toUpperCase().slice(0, 8),
    created_at: fundCreatedAt,
  };

  // 5. Detect and Create Cycles (Monthly Cycles)
  onProgress({
    phase: 'CYCLES',
    message: 'Đang phân tích các chu kỳ giao dịch theo tháng...',
    percent: 25,
    itemsProcessed: 0,
    totalItems: 100,
  });

  const monthKeysSet = new Set<string>();

  for (const exp of Object.values(expensesObj)) {
    const d = String(exp.date || '');
    if (d && d.length >= 7) monthKeysSet.add(d.slice(0, 7));
  }
  for (const c of Object.values(cbrsObj)) {
    const d = String(c.date || '');
    if (d && d.length >= 7) monthKeysSet.add(d.slice(0, 7));
  }
  for (const t of Object.values(txsObj)) {
    const d = String(t.date || '');
    if (d && d.length >= 7) monthKeysSet.add(d.slice(0, 7));
  }

  const sortedMonthKeys = Array.from(monthKeysSet).sort();
  if (sortedMonthKeys.length === 0) {
    sortedMonthKeys.push(now.slice(0, 7));
  }

  const latestMonthKey = sortedMonthKeys[sortedMonthKeys.length - 1];
  const cycleMap = new Map<string, Cycle>(); // 'YYYY-MM' -> Cycle
  const createdCycles: Cycle[] = [];

  for (let i = 0; i < sortedMonthKeys.length; i++) {
    const ym = sortedMonthKeys[i];
    const [year, month] = ym.split('-');
    const cycleId = generateId('cycle');
    const isLatest = ym === latestMonthKey;
    const lastDay = new Date(Number(year), Number(month), 0).getDate();

    const cycleDoc: Cycle = {
      id: cycleId,
      workspace_id: wsId,
      name: `Chu kỳ Tháng ${month}/${year}`,
      code: `CK-${year}${month}`,
      status: isLatest ? 'OPEN' : 'CLOSED',
      settlement_mode: 'HYBRID',
      rollover_mode: 'FULL_ROLLOVER',
      public_token: generateToken(16),
      privacy_masked: false,
      opening_pool_balance: 0,
      source_cycle_id: i > 0 ? createdCycles[i - 1].id : '',
      start_date: `${ym}-01`,
      end_date: `${ym}-${String(lastDay).padStart(2, '0')}`,
      closed_at: isLatest ? '' : parseIso(`${ym}-${lastDay}T23:59:59.000Z`),
      created_at: parseIso(`${ym}-01T00:00:00.000Z`),
    };

    cycleMap.set(ym, cycleDoc);
    createdCycles.push(cycleDoc);
  }

  const defaultCycleId = createdCycles[createdCycles.length - 1].id;

  // 6. Transform Transactions & Expenses
  onProgress({
    phase: 'TRANSACTIONS',
    message: 'Đang chuyển đổi lịch sử chi tiêu và giao dịch...',
    percent: 40,
    itemsProcessed: 0,
    totalItems: Object.keys(expensesObj).length + Object.keys(cbrsObj).length,
  });

  interface IntermediateTx {
    id: string;
    cycle_id: string;
    tx_type: TxType;
    status: 'APPROVED';
    title: string;
    notes: string;
    payer_member_id: string;
    original_amount: number;
    base_amount: number;
    split_mode: SplitMode;
    splits: TransactionSplit[];
    transfer_tag: '' | 'INTERNAL' | 'CARRY_OVER_OUT' | 'CARRY_OVER_IN';
    occurred_at: string;
    created_at: string;
    updated_at: string;
  }

  function scaleSplits(splits: TransactionSplit[], targetTotal: number, originalTotal: number): TransactionSplit[] {
    if (splits.length === 0 || originalTotal <= 0) return splits;
    const scaled = splits.map((sp) => ({
      ...sp,
      amount: Math.round((sp.amount * targetTotal) / originalTotal),
    }));
    const currentSum = scaled.reduce((s, sp) => s + sp.amount, 0);
    const diff = targetTotal - currentSum;
    if (diff !== 0 && scaled.length > 0) {
      scaled[0].amount += diff;
    }
    return scaled;
  }

  const rawTxList: IntermediateTx[] = [];
  let totalExpenseAmount = 0;
  let totalContributionAmount = 0;

  // A. Process all Expenses
  for (const exp of Object.values(expensesObj)) {
    const rawAmt = Number(exp.amount) || 0;
    const baseAmt = Math.round(Math.abs(rawAmt));
    totalExpenseAmount += baseAmt;

    const dateStr = String(exp.date || '');
    const ym = dateStr.slice(0, 7);
    const targetCycleId = cycleMap.get(ym)?.id || defaultCycleId;

    const source = String(exp.source || 'direct_fund');
    const isAdvance = source === 'member_advance' || source === 'advance';
    const isMixed = source === 'mixed';
    const memberPayerId = exp.paidByMemberId
      ? (memberIdMap.get(String(exp.paidByMemberId)) || ownerMemberId)
      : ownerMemberId;

    // Splits transformation
    const splits: TransactionSplit[] = [];
    const oldSplits = (exp.splits || []) as Array<Record<string, unknown>>;

    if (oldSplits.length > 0) {
      for (const sp of oldSplits) {
        const sid = memberIdMap.get(String(sp.memberId)) || ownerMemberId;
        const sAmt = Math.round(Math.abs(Number(sp.amount) || 0));
        const sWeight = Number(sp.weight || sp.shares) || 1;
        splits.push({
          member_id: sid,
          weight: sWeight,
          amount: sAmt,
        });
      }
    } else {
      // If splits empty, divide equally among all members
      const count = createdMembers.length;
      const share = count > 0 ? Math.floor(baseAmt / count) : baseAmt;
      let remainder = count > 0 ? baseAmt - share * count : 0;
      for (const m of createdMembers) {
        const extra = remainder > 0 ? 1 : 0;
        if (remainder > 0) remainder--;
        splits.push({
          member_id: m.id,
          weight: 1,
          amount: share + extra,
        });
      }
    }

    let splitMode: SplitMode = 'EQUAL';
    const rawSplitType = String(exp.splitType || '').toLowerCase();
    if (rawSplitType === 'shares') splitMode = 'WEIGHTED';
    else if (rawSplitType === 'exact') splitMode = 'EXACT_AMOUNT';

    const cat = String(exp.category || '');
    const desc = String(exp.description || '');
    const notesStr = String(exp.notes || '');
    const fullNotes = [cat ? `[${cat}]` : '', desc, notesStr].filter(Boolean).join(' - ').slice(0, 500);

    const occurredAt = dateStr ? `${dateStr}T12:00:00.000Z` : parseIso(exp.createdAt, fundCreatedAt);
    const title = (String(exp.title || 'Khoản chi tiêu')).trim().slice(0, 180);

    if (isMixed) {
      const fundAmt = Math.round(Math.abs(Number(exp.fundAmount) || 0));
      const advAmt = Math.round(Math.abs(Number(exp.advanceAmount) || 0));

      if (fundAmt > 0) {
        rawTxList.push({
          id: generateId('tx'),
          cycle_id: targetCycleId,
          tx_type: 'EXPENSE',
          status: 'APPROVED',
          title: `${title} (Quỹ chi)`.slice(0, 200),
          notes: fullNotes,
          payer_member_id: SYSTEM_POOL_ID,
          original_amount: fundAmt,
          base_amount: fundAmt,
          split_mode: splitMode,
          splits: scaleSplits(splits, fundAmt, baseAmt).slice(0, 50),
          transfer_tag: '',
          occurred_at: occurredAt,
          created_at: parseIso(exp.createdAt, occurredAt),
          updated_at: parseIso(exp.updatedAt, occurredAt),
        });
      }
      if (advAmt > 0) {
        rawTxList.push({
          id: generateId('tx'),
          cycle_id: targetCycleId,
          tx_type: 'EXPENSE',
          status: 'APPROVED',
          title: `${title} (Thành viên ứng)`.slice(0, 200),
          notes: fullNotes,
          payer_member_id: memberPayerId,
          original_amount: advAmt,
          base_amount: advAmt,
          split_mode: splitMode,
          splits: scaleSplits(splits, advAmt, baseAmt).slice(0, 50),
          transfer_tag: '',
          occurred_at: occurredAt,
          created_at: parseIso(exp.createdAt, occurredAt),
          updated_at: parseIso(exp.updatedAt, occurredAt),
        });
      }
    } else {
      const payerId = isAdvance ? memberPayerId : SYSTEM_POOL_ID;
      rawTxList.push({
        id: generateId('tx'),
        cycle_id: targetCycleId,
        tx_type: 'EXPENSE',
        status: 'APPROVED',
        title: title.slice(0, 200),
        notes: fullNotes,
        payer_member_id: payerId,
        original_amount: baseAmt,
        base_amount: baseAmt,
        split_mode: splitMode,
        splits: splits.slice(0, 50),
        transfer_tag: '',
        occurred_at: occurredAt,
        created_at: parseIso(exp.createdAt, occurredAt),
        updated_at: parseIso(exp.updatedAt, occurredAt),
      });
    }
  }

  // B. Process all Contributions
  for (const c of Object.values(cbrsObj)) {
    const rawAmt = Number(c.amount) || 0;
    const baseAmt = Math.round(Math.abs(rawAmt));
    totalContributionAmount += baseAmt;

    const dateStr = String(c.date || '');
    const ym = dateStr.slice(0, 7);
    const targetCycleId = cycleMap.get(ym)?.id || defaultCycleId;

    const payerId = memberIdMap.get(String(c.memberId)) || ownerMemberId;
    const occurredAt = dateStr ? `${dateStr}T12:00:00.000Z` : parseIso(c.createdAt, fundCreatedAt);

    rawTxList.push({
      id: generateId('tx'),
      cycle_id: targetCycleId,
      tx_type: 'CONTRIBUTION',
      status: 'APPROVED',
      title: (String(c.content || `Đóng quỹ: ${c.memberName || ''}`)).trim().slice(0, 200),
      notes: String(c.notes || '').slice(0, 500),
      payer_member_id: payerId,
      original_amount: baseAmt,
      base_amount: baseAmt,
      split_mode: 'NONE',
      splits: [],
      transfer_tag: '',
      occurred_at: occurredAt,
      created_at: parseIso(c.createdAt, occurredAt),
      updated_at: parseIso(c.updatedAt, occurredAt),
    });
  }

  // C. Settlements & Settlement Items (plus confirmed fund-level inflows/outflows)
  onProgress({
    phase: 'SETTLEMENTS',
    message: 'Đang chuyển đổi các đợt quyết toán cũ...',
    percent: 65,
    itemsProcessed: 0,
    totalItems: Object.keys(settlementsObj).length,
  });

  const createdSettlementItems: SettlementItem[] = [];

  for (const [stId, st] of Object.entries(settlementsObj)) {
    const stSubs = (st._subcollections || {}) as Record<string, Record<string, Record<string, unknown>>>;
    const rawPayments = st.payments;
    const arrFromPayments: Array<[string, Record<string, unknown>]> = Array.isArray(rawPayments)
      ? rawPayments.map((p, idx) => [String((p as Record<string, unknown>).id || `arr_${idx}`), p as Record<string, unknown>])
      : Object.entries((rawPayments || {}) as Record<string, Record<string, unknown>>);
    const arrFromSub = Object.entries(stSubs.payments || {});
    const mergedMap = new Map<string, Record<string, unknown>>([...arrFromPayments, ...arrFromSub]);

    const dateStr = String(st.date || '');
    const ym = dateStr.slice(0, 7);
    const targetCycleId = cycleMap.get(ym)?.id || defaultCycleId;

    for (const [pKey, p] of mergedMap.entries()) {
      const fromMem = String(p.fromMemberId || '');
      const toMem = String(p.toMemberId || '');
      const fromId = fromMem === 'FUND_BALANCE' ? SYSTEM_POOL_ID : (memberIdMap.get(fromMem) || ownerMemberId);
      const toId = toMem === 'FUND_BALANCE' ? SYSTEM_POOL_ID : (memberIdMap.get(toMem) || ownerMemberId);
      const pAmt = Math.round(Number(p.paidAmount || p.amount) || 0);
      const itemAmt = Math.round(Number(p.amount) || 0);

      if (itemAmt <= 0) continue;

      const pStatus = String(p.status || '').toLowerCase();
      const isSettledPayment = pStatus === 'confirmed' || pStatus === 'paid';
      const isCarriedForward = pStatus === 'carried_forward';
      const occurredAt = dateStr ? `${dateStr}T12:00:00.000Z` : parseIso(p.paidAt || p.confirmedAt || p.createdAt, st.createdAt as string);

      const sItem: SettlementItem = {
        id: generateId('st'),
        workspace_id: wsId,
        cycle_id: targetCycleId,
        from_member_id: fromId,
        to_member_id: toId,
        amount: itemAmt,
        billing_mode: 'SEPARATE',
        algorithm: 'POOL_SETTLEMENT',
        status: isSettledPayment ? 'PAID' : isCarriedForward ? 'ROLLED_OVER' : 'PENDING',
        reference_code: (String(p.reference || `STL-${stId.slice(0, 6)}-${pKey.slice(0, 4)}`)).slice(0, 48),
        paid_at: isSettledPayment || isCarriedForward ? parseIso(p.paidAt || p.confirmedAt || p.createdAt, st.createdAt as string) : '',
        created_at: parseIso(p.createdAt, fundCreatedAt),
      };
      createdSettlementItems.push(sItem);

      if (isSettledPayment && pAmt > 0) {
        if (toMem === 'FUND_BALANCE') {
          totalContributionAmount += pAmt;
          rawTxList.push({
            id: generateId('tx'),
            cycle_id: targetCycleId,
            tx_type: 'CONTRIBUTION',
            status: 'APPROVED',
            title: `Thu quyết toán: ${String(p.fromMemberName || 'Thành viên')} ➔ Quỹ chung`.slice(0, 200),
            notes: `Đợt: ${String(st.name || '')} (${sItem.reference_code})`.slice(0, 500),
            payer_member_id: fromId,
            original_amount: pAmt,
            base_amount: pAmt,
            split_mode: 'NONE',
            splits: [],
            transfer_tag: '',
            occurred_at: occurredAt,
            created_at: parseIso(p.paidAt || p.confirmedAt || p.createdAt, occurredAt),
            updated_at: parseIso(p.updatedAt || p.paidAt || p.confirmedAt, occurredAt),
          });
        } else if (fromMem === 'FUND_BALANCE') {
          rawTxList.push({
            id: generateId('tx'),
            cycle_id: targetCycleId,
            tx_type: 'TRANSFER',
            status: 'APPROVED',
            title: `Chi quyết toán từ Quỹ ➔ ${String(p.toMemberName || 'Thành viên')}`.slice(0, 200),
            notes: `Đợt: ${String(st.name || '')} (${sItem.reference_code})`.slice(0, 500),
            payer_member_id: SYSTEM_POOL_ID,
            original_amount: pAmt,
            base_amount: pAmt,
            split_mode: 'NONE',
            splits: [],
            transfer_tag: 'CARRY_OVER_OUT',
            occurred_at: occurredAt,
            created_at: parseIso(p.paidAt || p.confirmedAt || p.createdAt, occurredAt),
            updated_at: parseIso(p.updatedAt || p.paidAt || p.confirmedAt, occurredAt),
          });
          // Also reduce the recipient member's net position since they received payout from the pool
          rawTxList.push({
            id: generateId('tx'),
            cycle_id: targetCycleId,
            tx_type: 'TRANSFER',
            status: 'APPROVED',
            title: `Điều chỉnh công nợ nhận chi quyết toán: ${String(p.toMemberName || 'Thành viên')}`.slice(0, 200),
            notes: `Đợt: ${String(st.name || '')} (${sItem.reference_code})`.slice(0, 500),
            payer_member_id: SYSTEM_POOL_ID,
            original_amount: pAmt,
            base_amount: pAmt,
            split_mode: 'EXACT_AMOUNT',
            splits: [{ member_id: toId, weight: 1, amount: -pAmt }],
            transfer_tag: 'CARRY_OVER_IN',
            occurred_at: occurredAt,
            created_at: parseIso(p.paidAt || p.confirmedAt || p.createdAt, occurredAt),
            updated_at: parseIso(p.updatedAt || p.paidAt || p.confirmedAt, occurredAt),
          });
        } else {
          // P2P settlement between two members: adjust both members' net positions without affecting pool_balance
          rawTxList.push({
            id: generateId('tx'),
            cycle_id: targetCycleId,
            tx_type: 'TRANSFER',
            status: 'APPROVED',
            title: `Thanh toán quyết toán: ${String(p.fromMemberName || '')} ➔ ${String(p.toMemberName || '')}`.slice(0, 200),
            notes: `Đợt: ${String(st.name || '')} (${sItem.reference_code})`.slice(0, 500),
            payer_member_id: fromId,
            original_amount: pAmt,
            base_amount: pAmt,
            split_mode: 'EXACT_AMOUNT',
            splits: [
              { member_id: fromId, weight: 1, amount: pAmt },
              { member_id: toId, weight: 1, amount: -pAmt },
            ],
            transfer_tag: 'CARRY_OVER_IN',
            occurred_at: occurredAt,
            created_at: parseIso(p.paidAt || p.confirmedAt || p.createdAt, occurredAt),
            updated_at: parseIso(p.updatedAt || p.paidAt || p.confirmedAt, occurredAt),
          });
        }
      }
    }
  }

  // Sort chronologically ascending
  rawTxList.sort((a, b) => (a.occurred_at < b.occurred_at ? -1 : 1));

  // Compute cumulative member net positions & carry over across monthly cycles
  const memberNetMap = new Map<string, number>();
  for (const m of createdMembers) memberNetMap.set(m.id, 0);

  const rawListWithRollover: IntermediateTx[] = [];
  for (let i = 0; i < createdCycles.length; i++) {
    const cy = createdCycles[i];
    if (i > 0) {
      const carrySplits: TransactionSplit[] = [];
      for (const m of createdMembers) {
        const net = Math.round(memberNetMap.get(m.id) || 0);
        if (net !== 0) {
          carrySplits.push({ member_id: m.id, weight: 1, amount: net });
        }
      }
      if (carrySplits.length > 0) {
        const totalPositive = carrySplits.reduce((s, sp) => s + (sp.amount > 0 ? sp.amount : 0), 0);
        const cyStartIso = `${cy.start_date}T00:00:01.000Z`;
        rawListWithRollover.push({
          id: generateId('tx'),
          cycle_id: cy.id,
          tx_type: 'TRANSFER',
          status: 'APPROVED',
          title: `Kết chuyển số dư thành viên từ ${createdCycles[i - 1].name}`.slice(0, 200),
          notes: 'Số dư luỹ kế (đóng quỹ + ứng tiền - chi tiêu - quyết toán) từ các chu kỳ trước',
          payer_member_id: SYSTEM_POOL_ID,
          original_amount: totalPositive,
          base_amount: totalPositive,
          split_mode: 'EXACT_AMOUNT',
          splits: carrySplits.slice(0, 50),
          transfer_tag: 'CARRY_OVER_IN',
          occurred_at: cyStartIso,
          created_at: cyStartIso,
          updated_at: cyStartIso,
        });
      }
    }

    const cyTxs = rawTxList.filter((t) => t.cycle_id === cy.id);
    for (const t of cyTxs) {
      rawListWithRollover.push(t);
      if (t.tx_type === 'CONTRIBUTION') {
        memberNetMap.set(t.payer_member_id, (memberNetMap.get(t.payer_member_id) || 0) + t.base_amount);
      } else if (t.tx_type === 'EXPENSE') {
        if (t.payer_member_id !== SYSTEM_POOL_ID) {
          memberNetMap.set(t.payer_member_id, (memberNetMap.get(t.payer_member_id) || 0) + t.base_amount);
        }
        for (const sp of t.splits) {
          memberNetMap.set(sp.member_id, (memberNetMap.get(sp.member_id) || 0) - sp.amount);
        }
      } else if (t.tx_type === 'TRANSFER' && t.transfer_tag === 'CARRY_OVER_IN') {
        for (const sp of t.splits) {
          memberNetMap.set(sp.member_id, (memberNetMap.get(sp.member_id) || 0) + sp.amount);
        }
      }
    }
  }

  // Build final LedgerTransaction objects with sequential server_seq
  const createdTransactions: LedgerTransaction[] = [];
  let seq = 1;

  for (const it of rawListWithRollover) {
    const tx: LedgerTransaction = {
      id: it.id,
      workspace_id: wsId,
      cycle_id: it.cycle_id,
      server_seq: seq++,
      tx_type: it.tx_type,
      status: it.status,
      title: it.title,
      notes: it.notes,
      payer_member_id: it.payer_member_id,
      fund_id: mainFundId,
      to_fund_id: '',
      payment_account_id: mainAccId,
      to_payment_account_id: '',
      original_amount: it.original_amount,
      original_currency: ws.base_currency,
      exchange_rate: 1,
      base_amount: it.base_amount,
      split_mode: it.split_mode,
      splits: it.splits,
      parent_transaction_id: '',
      transfer_tag: it.transfer_tag,
      e_invoice_tax_code: '',
      e_invoice_number: '',
      receipt_filename: '',
      created_by_uid: currentUid,
      created_by_member_id: ownerMemberId,
      approved_by_member_id: ownerMemberId,
      occurred_at: it.occurred_at,
      created_at: it.created_at,
      updated_at: it.updated_at,
    };
    createdTransactions.push(tx);
  }

  ws.next_server_seq = seq;

  // Carry over cumulative pool_balance across monthly cycles
  let runningPool = Math.round(Number(fundData.initialBalance) || 0);
  for (const cy of createdCycles) {
    cy.opening_pool_balance = runningPool;
    for (const tx of createdTransactions) {
      if (tx.cycle_id !== cy.id) continue;
      if (tx.tx_type === 'CONTRIBUTION') {
        runningPool += tx.base_amount;
      } else if (tx.tx_type === 'EXPENSE' && tx.payer_member_id === SYSTEM_POOL_ID) {
        runningPool -= tx.base_amount;
      } else if (tx.tx_type === 'TRANSFER' && tx.transfer_tag === 'CARRY_OVER_OUT') {
        runningPool -= tx.base_amount;
      }
    }
  }

  // 8. Contribution Requests (from Rounds)
  const createdContributionRequests: ContributionRequest[] = [];

  for (const [rId, r] of Object.entries(roundsObj)) {
    const dateStr = String(r.startDate || r.dueDate || '');
    const ym = dateStr.slice(0, 7);
    const targetCycleId = cycleMap.get(ym)?.id || defaultCycleId;
    const rTitle = (String(r.name || 'Thu Quỹ')).slice(0, 160);
    const obligations = (r.obligations || {}) as Record<string, Record<string, unknown>>;

    for (const [obMemberId, ob] of Object.entries(obligations)) {
      const memId = memberIdMap.get(obMemberId) || ownerMemberId;
      const reqAmt = Math.round(Number(ob.requiredAmount) || 0);
      const paidAmt = Math.round(Number(ob.paidAmount) || 0);
      const statusStr = String(ob.status || '').toLowerCase();

      let reqStatus: 'UNPAID' | 'PARTIAL' | 'VERIFYING' | 'PAID' = 'UNPAID';
      if (statusStr === 'paid' || (reqAmt > 0 && paidAmt >= reqAmt)) {
        reqStatus = 'PAID';
      } else if (paidAmt > 0) {
        reqStatus = 'PARTIAL';
      }

      const cr: ContributionRequest = {
        id: generateId('cr'),
        workspace_id: wsId,
        cycle_id: targetCycleId,
        member_id: memId,
        fund_id: mainFundId,
        kind: 'FIXED_QUOTA',
        title: rTitle,
        reference_code: `THUQUY-${rId.slice(0, 6)}-${obMemberId.slice(0, 4)}`.toUpperCase(),
        expected_amount: reqAmt,
        paid_amount: paidAmt,
        prepaid_credit_applied: 0,
        opening_debt_added: 0,
        status: reqStatus,
        due_date: String(r.dueDate || r.startDate || '').slice(0, 32),
        created_at: parseIso(r.createdAt, fundCreatedAt),
      };
      createdContributionRequests.push(cr);
    }
  }

  // 9. Initial Audit Log
  const initialAuditLog: AuditLog = {
    id: generateId('audit'),
    workspace_id: wsId,
    actor_uid: currentUid,
    actor_member_id: ownerMemberId,
    actor_name: options.ownerDisplayName || 'Hệ thống Import',
    action: 'IMPORT_LEGACY_DATABASE',
    entity_type: 'WORKSPACE',
    entity_id: wsId,
    old_summary: '',
    new_summary: `Imported legacy fund "${fundData.name}" (${createdTransactions.length} txs, ${createdMembers.length} members, ${createdCycles.length} cycles)`,
    created_at: now,
  };

  // 10. Commit in batches to Firestore
  onProgress({
    phase: 'COMMITTING',
    message: 'Đang lưu dữ liệu vào Firestore...',
    percent: 80,
    itemsProcessed: 0,
    totalItems: 100,
  });

  interface WriteItem {
    path: [string, ...string[]];
    data: Record<string, unknown>;
  }

  // Create Workspace FIRST so isWorkspaceMember(wsId) in firestore.rules passes for subcollection batches
  await setDoc(doc(db, 'workspaces', ws.id), ws);

  const writeQueue: WriteItem[] = [];

  // Members (store virtual claim_token only in admin-only member_secrets subcollection)
  for (const m of createdMembers) {
    const secretToken = m.claim_token;
    writeQueue.push({
      path: ['workspaces', ws.id, 'members', m.id],
      data: { ...m, claim_token: '' } as unknown as Record<string, unknown>,
    });
    if (secretToken && secretToken.length >= 12) {
      writeQueue.push({
        path: ['workspaces', ws.id, 'member_secrets', m.id],
        data: {
          id: m.id,
          workspace_id: ws.id,
          claim_token: secretToken,
          created_at: m.created_at,
        },
      });
    }
  }

  // Fund & Account
  writeQueue.push({ path: ['workspaces', ws.id, 'funds', mainFund.id], data: mainFund as unknown as Record<string, unknown> });
  writeQueue.push({ path: ['workspaces', ws.id, 'payment_accounts', mainAccount.id], data: mainAccount as unknown as Record<string, unknown> });

  // Cycles — write as OPEN first so DB-layer closed-cycle immutability allows importing historical txs,
  // then seal historical cycles to CLOSED in a final batch after all transactions are committed.
  const cyclesToClose: Cycle[] = [];
  for (const c of createdCycles) {
    if (c.status === 'CLOSED') {
      cyclesToClose.push(c);
      writeQueue.push({
        path: ['workspaces', ws.id, 'cycles', c.id],
        data: { ...c, status: 'OPEN', closed_at: '' } as unknown as Record<string, unknown>,
      });
    } else {
      writeQueue.push({ path: ['workspaces', ws.id, 'cycles', c.id], data: c as unknown as Record<string, unknown> });
    }
  }

  // Transactions
  for (const tx of createdTransactions) {
    writeQueue.push({ path: ['workspaces', ws.id, 'transactions', tx.id], data: tx as unknown as Record<string, unknown> });
  }

  // Settlement Items
  for (const s of createdSettlementItems) {
    writeQueue.push({ path: ['workspaces', ws.id, 'settlement_items', s.id], data: s as unknown as Record<string, unknown> });
  }

  // Contribution Requests
  for (const cr of createdContributionRequests) {
    writeQueue.push({ path: ['workspaces', ws.id, 'contribution_requests', cr.id], data: cr as unknown as Record<string, unknown> });
  }

  // Audit Log
  writeQueue.push({ path: ['workspaces', ws.id, 'audit_logs', initialAuditLog.id], data: initialAuditLog as unknown as Record<string, unknown> });

  // Commit in chunks of up to 300 operations
  const BATCH_SIZE = 300;
  const totalOps = writeQueue.length + cyclesToClose.length;
  let committedOps = 0;

  for (let i = 0; i < writeQueue.length; i += BATCH_SIZE) {
    const chunk = writeQueue.slice(i, i + BATCH_SIZE);
    const batch = writeBatch(db);

    for (const item of chunk) {
      const [col, ...rest] = item.path;
      const ref = doc(db, col, ...rest);
      batch.set(ref, item.data);
    }

    await batch.commit();
    committedOps += chunk.length;

    const currentPercent = 80 + Math.round((committedOps / totalOps) * 18);
    onProgress({
      phase: 'COMMITTING',
      message: `Đang lưu Firestore... (${committedOps}/${totalOps} tài liệu)`,
      percent: Math.min(98, currentPercent),
      itemsProcessed: committedOps,
      totalItems: totalOps,
    });
  }

  // Seal historical cycles to CLOSED now that all transactions have been written
  if (cyclesToClose.length > 0) {
    for (let i = 0; i < cyclesToClose.length; i += BATCH_SIZE) {
      const chunk = cyclesToClose.slice(i, i + BATCH_SIZE);
      const closeBatch = writeBatch(db);
      for (const c of chunk) {
        closeBatch.update(doc(db, 'workspaces', ws.id, 'cycles', c.id), {
          status: 'CLOSED',
          closed_at: c.closed_at || now,
        });
      }
      await closeBatch.commit();
      committedOps += chunk.length;
    }
  }

  onProgress({
    phase: 'COMPLETED',
    message: `Đã import thành công Quỹ "${wsName}"!`,
    percent: 100,
    itemsProcessed: totalOps,
    totalItems: totalOps,
  });

  return {
    workspaceId: wsId,
    workspaceName: wsName,
    membersImported: createdMembers.length,
    cyclesImported: createdCycles.length,
    transactionsImported: createdTransactions.length,
    totalExpenseAmount,
    totalContributionAmount,
    settlementsImported: createdSettlementItems.length,
    contributionRequestsImported: createdContributionRequests.length,
  };
}

export async function syncLegacyGoogleMembersToWorkspace(params: {
  database: Record<string, unknown>;
  fundId: string;
  targetWorkspace: Workspace;
  targetMembers: WorkspaceMember[];
}): Promise<{ updatedMembers: number; addedUids: number; updatedAccounts: number }> {
  const fundsObj = (params.database.funds || {}) as Record<string, Record<string, unknown>>;
  const fundData = fundsObj[params.fundId];
  if (!fundData) {
    throw new Error(`Không tìm thấy Quỹ ID [${params.fundId}] trong file JSON.`);
  }

  const subs = (fundData._subcollections || {}) as Record<string, Record<string, Record<string, unknown>>>;
  const oldMembers = Object.values(subs.members || {});
  const oldByName = new Map<string, Record<string, unknown>>();
  for (const m of oldMembers) {
    const key = String(m.name || '').trim().toLowerCase();
    if (key) oldByName.set(key, m);
  }

  const batch = writeBatch(db);
  let updatedMembers = 0;
  const nextMemberUids = new Set<string>(params.targetWorkspace.member_uids || []);
  const beforeUidCount = nextMemberUids.size;
  const nextMemberEmails = new Set<string>(params.targetWorkspace.member_emails || []);
  const beforeEmailCount = nextMemberEmails.size;

  for (const curMem of params.targetMembers) {
    const oldMem = oldByName.get(curMem.display_name.trim().toLowerCase());
    if (!oldMem) continue;

    const oldUid = String(oldMem.userId || '').trim();
    const mBankCfg = (oldMem.bankConfig || {}) as Record<string, unknown>;
    const bankBin =
      String(oldMem.paymentBankBin || '') ||
      findBankBinByName(String(mBankCfg.bankName || mBankCfg.bankId || '')) ||
      curMem.payment_bank_bin;
    const accNo = String(oldMem.paymentAccountNo || mBankCfg.accountNo || curMem.payment_account_no || '').slice(0, 32);
    const accName = String(oldMem.paymentAccountName || mBankCfg.accountName || curMem.payment_account_name || '').slice(0, 120);
    const rawAvatarUrl = String(oldMem.avatar || curMem.avatar_url || '').trim().slice(0, 500);
    const avatarUrl = /^https:\/\//i.test(rawAvatarUrl) ? rawAvatarUrl : '';
    const memberEmail = String(oldMem.email || curMem.email || '').trim().toLowerCase().slice(0, 200);

    const nextUserId = (oldUid && /^[a-zA-Z0-9_\-]+$/.test(oldUid) ? oldUid : curMem.user_id).slice(0, 128);
    const nextKind = nextUserId ? 'REAL' : curMem.member_kind;

    if (nextUserId && /^[a-zA-Z0-9_\-]+$/.test(nextUserId)) {
      nextMemberUids.add(nextUserId);
    }
    if (memberEmail && memberEmail.includes('@')) {
      nextMemberEmails.add(memberEmail);
    }

    const changed =
      nextUserId !== curMem.user_id ||
      nextKind !== curMem.member_kind ||
      bankBin.slice(0, 16) !== curMem.payment_bank_bin ||
      accNo !== curMem.payment_account_no ||
      accName !== curMem.payment_account_name ||
      (memberEmail && memberEmail !== (curMem.email || '')) ||
      (avatarUrl && avatarUrl !== (curMem.avatar_url || ''));

    if (changed) {
      batch.update(doc(db, 'workspaces', params.targetWorkspace.id, 'members', curMem.id), {
        user_id: nextUserId,
        member_kind: nextKind,
        payment_bank_bin: bankBin.slice(0, 16),
        payment_account_no: accNo,
        payment_account_name: accName,
        ...(memberEmail ? { email: memberEmail } : {}),
        ...(avatarUrl ? { avatar_url: avatarUrl } : {}),
      });
      updatedMembers++;
    }
  }

  const uidArray = Array.from(nextMemberUids).slice(0, 50);
  const addedUids = uidArray.length - beforeUidCount;
  const emailArray = Array.from(nextMemberEmails).slice(0, 50);
  const addedEmails = emailArray.length - beforeEmailCount;
  if (addedUids > 0 || addedEmails > 0) {
    batch.update(doc(db, 'workspaces', params.targetWorkspace.id), {
      member_uids: uidArray,
      ...(emailArray.length > 0 ? { member_emails: emailArray } : {}),
      updated_at: nowIso(),
    });
  }

  // Also sync Fund-level bankConfig (QR nhận quỹ) into payment_accounts if missing
  let updatedAccounts = 0;
  const fundBankCfg = (fundData.bankConfig || {}) as Record<string, unknown>;
  const fundAccNo = String(fundBankCfg.accountNo || fundBankCfg.bankAccount || '').trim().slice(0, 32);
  const fundAccHolder = String(fundBankCfg.accountName || fundBankCfg.bankOwner || '').trim().slice(0, 120);
  const fundBankName = String(fundBankCfg.bankName || fundBankCfg.bankId || '').trim().slice(0, 80);
  const fundBankBin = findBankBinByName(String(fundBankCfg.bankName || fundBankCfg.bankId || ''));

  if (fundAccNo && fundBankBin) {
    const accSnap = await getDocs(collection(db, 'workspaces', params.targetWorkspace.id, 'payment_accounts'));
    const existingAccs = accSnap.docs.map((d) => d.data() as PaymentAccount);
    const alreadyHasSameAcc = existingAccs.some(
      (a) => a.account_number === fundAccNo && a.bank_bin === fundBankBin,
    );
    if (!alreadyHasSameAcc && existingAccs.length > 0) {
      const targetAcc = existingAccs.find((a) => !a.account_number) || existingAccs[0];
      batch.update(doc(db, 'workspaces', params.targetWorkspace.id, 'payment_accounts', targetAcc.id), {
        name: `${fundBankName || 'Bank'} (${fundAccNo.slice(-4)})`,
        account_type: 'BANK',
        bank_bin: fundBankBin,
        bank_name: fundBankName,
        account_number: fundAccNo,
        account_holder: fundAccHolder,
      });
      updatedAccounts++;
    }
  }

  if (updatedMembers > 0 || addedUids > 0 || addedEmails > 0 || updatedAccounts > 0) {
    await batch.commit();
  }

  return { updatedMembers, addedUids: Math.max(0, addedUids), updatedAccounts };
}

// ============================================================================
// NATIVE FUNDHUB BACKUP PARSER & RESTORE (System Backup v1 & Workspace Backup v1)
// ============================================================================

export interface NativeBackupWorkspaceEntry {
  id: string;
  name: string;
  mode: Workspace['mode'];
  currency: string;
  archived: boolean;
  cycleCount: number;
  memberCount: number;
  transactionCount: number;
  totalExpenseAmount: number;
  exportedAt: string;
  rawWorkspace: Workspace;
  rawData: Record<string, unknown>;
}

export interface NativeBackupInspection {
  schema: 'fundhub.system.backup.v1' | 'fundhub.workspace.backup.v1';
  exportedAt: string;
  totalWorkspaces: number;
  workspaces: NativeBackupWorkspaceEntry[];
}

export function isFundHubNativeBackup(rawData: unknown): boolean {
  if (!rawData || typeof rawData !== 'object') return false;
  const schema = (rawData as Record<string, unknown>).schema;
  return schema === 'fundhub.system.backup.v1' || schema === 'fundhub.workspace.backup.v1';
}

export function parseFundHubBackup(rawData: unknown): NativeBackupInspection {
  if (!rawData || typeof rawData !== 'object') {
    throw new Error('Tệp sao lưu JSON không hợp lệ.');
  }
  const root = rawData as Record<string, unknown>;
  const schema = root.schema;
  const exportedAt = typeof root.exported_at === 'string' ? root.exported_at : nowIso();

  const rawEntries: Array<{ workspace: Workspace; data: Record<string, unknown> }> = [];
  if (schema === 'fundhub.system.backup.v1' && Array.isArray(root.workspaces)) {
    for (const item of root.workspaces) {
      if (item && typeof item === 'object') {
        const obj = item as Record<string, unknown>;
        if (obj.workspace && typeof obj.workspace === 'object') {
          rawEntries.push({
            workspace: obj.workspace as Workspace,
            data: (obj.data && typeof obj.data === 'object' ? obj.data : {}) as Record<string, unknown>,
          });
        }
      }
    }
  } else if (schema === 'fundhub.workspace.backup.v1' && root.workspace && typeof root.workspace === 'object') {
    rawEntries.push({
      workspace: root.workspace as Workspace,
      data: (root.data && typeof root.data === 'object' ? root.data : {}) as Record<string, unknown>,
    });
  } else {
    throw new Error('Không nhận diện được định dạng sao lưu FundHub.');
  }

  const workspaces: NativeBackupWorkspaceEntry[] = rawEntries.map(({ workspace, data }) => {
    const cycles = Array.isArray(data.cycles) ? data.cycles : [];
    const members = Array.isArray(data.members) ? data.members : [];
    const txs = Array.isArray(data.transactions) ? (data.transactions as LedgerTransaction[]) : [];
    const totalExpenseAmount = txs
      .filter((tx) => tx.tx_type === 'EXPENSE' && tx.status === 'APPROVED')
      .reduce((sum, tx) => sum + (Number(tx.base_amount) || 0), 0);

    return {
      id: workspace.id || generateId('ws'),
      name: String(workspace.name || 'Quỹ FundHub'),
      mode: workspace.mode || 'GROUP',
      currency: String(workspace.base_currency || 'VND'),
      archived: Boolean(workspace.archived),
      cycleCount: cycles.length,
      memberCount: members.length,
      transactionCount: txs.length,
      totalExpenseAmount,
      exportedAt,
      rawWorkspace: workspace,
      rawData: data,
    };
  });

  return {
    schema,
    exportedAt,
    totalWorkspaces: workspaces.length,
    workspaces,
  };
}

export interface ImportNativeWorkspaceOptions {
  entry: NativeBackupWorkspaceEntry;
  ownerUid?: string;
  ownerEmail?: string;
  ownerDisplayName?: string;
  targetWorkspaceName?: string;
  preserveArchived?: boolean;
  onProgress?: (progress: ImportProgress) => void;
}

export async function importNativeWorkspaceBundle(
  options: ImportNativeWorkspaceOptions,
): Promise<ImportFundResult> {
  const currentUid = options.ownerUid || auth.currentUser?.uid;
  if (!currentUid) {
    throw new Error('Vui lòng đăng nhập tài khoản trước khi khôi phục dữ liệu.');
  }

  const onProgress = options.onProgress || (() => {});
  const { rawWorkspace: srcWs, rawData } = options.entry;
  const now = nowIso();
  const cleanEmail = (options.ownerEmail || auth.currentUser?.email || '').trim().toLowerCase();

  onProgress({
    phase: 'PREPARING',
    message: `Đang chuẩn bị khôi phục "${srcWs.name}"...`,
    percent: 8,
    itemsProcessed: 0,
    totalItems: 100,
  });

  const asArr = <T,>(val: unknown): T[] => (Array.isArray(val) ? (val as T[]) : []);
  const srcSubGroups = asArr<SubGroup>(rawData.sub_groups ?? rawData.subGroups);
  const srcMembers = asArr<WorkspaceMember>(rawData.members);
  const srcFunds = asArr<Fund>(rawData.funds);
  const srcFundPerms = asArr<FundPermission>(rawData.fund_permissions ?? rawData.fundPermissions);
  const srcAccounts = asArr<PaymentAccount>(rawData.payment_accounts ?? rawData.accounts);
  const srcCycles = asArr<Cycle>(rawData.cycles);
  const srcTxs = asArr<LedgerTransaction>(rawData.transactions);
  const srcRecurring = asArr<RecurringRule>(rawData.recurring_rules ?? rawData.recurringRules);
  const srcContribReqs = asArr<ContributionRequest>(
    rawData.contribution_requests ?? rawData.contributionRequests,
  );
  const srcUnmatched = asArr<UnmatchedIncoming>(rawData.unmatched_incoming ?? rawData.unmatchedIncoming);
  const srcSettlements = asArr<SettlementItem>(rawData.settlement_items ?? rawData.settlementItems);
  const srcOverdue = asArr<OverdueDebt>(rawData.overdue_debts ?? rawData.overdueDebts);
  const srcAuditLogs = asArr<AuditLog>(rawData.audit_logs ?? rawData.auditLogs);

  const newWsId = generateId('ws');
  const wsName = (options.targetWorkspaceName || srcWs.name || 'Quỹ khôi phục').trim().slice(0, 120);
  const wsMode: Workspace['mode'] =
    srcWs.mode === 'PERSONAL' || srcWs.mode === 'GROUP' || srcWs.mode === 'ORGANIZATION'
      ? srcWs.mode
      : 'GROUP';
  const baseCurrency = String(srcWs.base_currency || 'VND').slice(0, 8);

  // Build deterministic ID remapping tables so restored workspace is 100% isolated from existing docs
  const memberIdMap = new Map<string, string>();
  const subGroupIdMap = new Map<string, string>();
  const fundIdMap = new Map<string, string>();
  const accIdMap = new Map<string, string>();
  const cycleIdMap = new Map<string, string>();
  const txIdMap = new Map<string, string>();

  for (const m of srcMembers) memberIdMap.set(m.id, generateId('mem'));
  for (const sg of srcSubGroups) subGroupIdMap.set(sg.id, generateId('sg'));
  for (const f of srcFunds) fundIdMap.set(f.id, generateId('fnd'));
  for (const a of srcAccounts) accIdMap.set(a.id, generateId('acc'));
  for (const c of srcCycles) cycleIdMap.set(c.id, generateId('cyc'));
  for (const tx of srcTxs) txIdMap.set(tx.id, generateId('tx'));

  const mapMember = (id?: string) => {
    if (!id) return '';
    if (id === SYSTEM_POOL_ID) return SYSTEM_POOL_ID;
    return memberIdMap.get(id) ?? '';
  };

  // Identify which member corresponds to the importing owner
  let ownerMemberOldId =
    srcMembers.find((m) => m.user_id === currentUid)?.id ||
    (cleanEmail
      ? srcMembers.find((m) => (m.email || '').trim().toLowerCase() === cleanEmail)?.id
      : undefined) ||
    srcMembers.find((m) => m.base_role === 'OWNER')?.id ||
    srcMembers[0]?.id ||
    '';

  const maxSeq = srcTxs.reduce((mx, tx) => Math.max(mx, Math.floor(Number(tx.server_seq) || 0)), 0);
  const nextServerSeq = Math.max(Math.floor(Number(srcWs.next_server_seq) || 0), maxSeq);

  // Phase 1: Create workspace initially unlocked (approval_required=false, member_uids=[currentUid], archived=false)
  // so Firestore rules permit creating historical APPROVED transactions and OPEN cycles cleanly.
  const initialWsDoc: Workspace = {
    id: newWsId,
    name: wsName,
    mode: wsMode,
    base_currency: baseCurrency,
    approval_required: false,
    default_settlement_mode:
      srcWs.default_settlement_mode === 'POOL_ONLY' ||
      srcWs.default_settlement_mode === 'P2P_ONLY' ||
      srcWs.default_settlement_mode === 'HYBRID'
        ? srcWs.default_settlement_mode
        : 'POOL_ONLY',
    default_rollover_mode:
      srcWs.default_rollover_mode === 'FULL_ROLLOVER' ||
      srcWs.default_rollover_mode === 'POOL_ONLY_ROLLOVER' ||
      srcWs.default_rollover_mode === 'PARTIAL_ROLLOVER'
        ? srcWs.default_rollover_mode
        : 'FULL_ROLLOVER',
    owner_uid: currentUid,
    member_uids: [currentUid],
    ...(cleanEmail ? { member_emails: [cleanEmail] } : {}),
    member_roles: { [currentUid]: 'OWNER' },
    next_server_seq: nextServerSeq,
    last_claimed_member_id: '',
    archived: false,
    created_at: parseIso(srcWs.created_at, now),
    updated_at: now,
  };

  onProgress({
    phase: 'WORKSPACE',
    message: `Đang tạo không gian quỹ "${wsName}"...`,
    percent: 16,
    itemsProcessed: 1,
    totalItems: 100,
  });

  await setDoc(doc(db, 'workspaces', newWsId), initialWsDoc);

  // Helper to commit writes in chunks <= 400
  const queuedWrites: Array<{ path: [string, ...string[]]; data: Record<string, unknown> }> = [];
  const flushWrites = async (
    writes: Array<{ path: [string, ...string[]]; data: Record<string, unknown> }>,
    phase: ImportProgress['phase'],
    label: string,
    startPct: number,
    endPct: number,
  ) => {
    const CHUNK = 400;
    for (let i = 0; i < writes.length; i += CHUNK) {
      const slice = writes.slice(i, i + CHUNK);
      const batch = writeBatch(db);
      for (const item of slice) {
        const [first, ...rest] = item.path;
        batch.set(doc(db, first, ...rest), item.data);
      }
      await batch.commit();
      const frac = Math.min(1, (i + slice.length) / Math.max(1, writes.length));
      onProgress({
        phase,
        message: `${label} (${Math.min(writes.length, i + slice.length)}/${writes.length})...`,
        percent: Math.round(startPct + (endPct - startPct) * frac),
        itemsProcessed: Math.min(writes.length, i + slice.length),
        totalItems: writes.length,
      });
    }
  };

  // Phase 2: Prepare members, sub_groups, funds, accounts, and OPEN cycles
  const finalMemberUids = new Set<string>([currentUid]);
  const finalMemberEmails = new Set<string>(cleanEmail ? [cleanEmail] : []);
  const finalMemberRoles: Record<string, WorkspaceMember['base_role']> = { [currentUid]: 'OWNER' };

  if (srcMembers.length === 0) {
    const fallbackOwnerId = generateId('mem');
    ownerMemberOldId = '__FALLBACK__';
    memberIdMap.set('__FALLBACK__', fallbackOwnerId);
    const ownerMem: WorkspaceMember = {
      id: fallbackOwnerId,
      workspace_id: newWsId,
      user_id: currentUid,
      display_name: (options.ownerDisplayName || 'Chủ quỹ').slice(0, 120),
      member_kind: 'REAL',
      base_role: 'OWNER',
      default_weight: 1,
      sponsored_by_member_id: '',
      sub_group_id: '',
      claim_token: '',
      status: 'ACTIVE',
      merged_into_member_id: '',
      payment_bank_bin: '',
      payment_account_no: '',
      payment_account_name: '',
      ...(cleanEmail ? { email: cleanEmail } : {}),
      created_at: now,
    };
    queuedWrites.push({
      path: ['workspaces', newWsId, 'members', fallbackOwnerId],
      data: ownerMem as unknown as Record<string, unknown>,
    });
  } else {
    for (const m of srcMembers) {
      const newMid = memberIdMap.get(m.id)!;
      const isImportingOwner = m.id === ownerMemberOldId;
      const nextRole: WorkspaceMember['base_role'] = isImportingOwner
        ? 'OWNER'
        : m.base_role === 'OWNER'
          ? 'ADMIN'
          : m.base_role || 'MEMBER';
      const nextUid = isImportingOwner ? currentUid : String(m.user_id || '').slice(0, 128);
      const nextEmail = isImportingOwner
        ? cleanEmail || String(m.email || '').trim().toLowerCase().slice(0, 200)
        : String(m.email || '').trim().toLowerCase().slice(0, 200);
      const rawAvatar = String(m.avatar_url || '').trim().slice(0, 500);
      const safeAvatar = /^https:\/\//i.test(rawAvatar) ? rawAvatar : '';

      if (nextUid && /^[a-zA-Z0-9_\-]+$/.test(nextUid) && finalMemberUids.size < 50) {
        finalMemberUids.add(nextUid);
        finalMemberRoles[nextUid] = nextRole;
      }
      if (nextEmail && nextEmail.includes('@') && finalMemberEmails.size < 50) {
        finalMemberEmails.add(nextEmail);
      }

      const secretClaimToken = nextUid ? '' : String(m.claim_token || generateToken(16)).slice(0, 128);
      const cleanMem: Record<string, unknown> = {
        id: newMid,
        workspace_id: newWsId,
        user_id: nextUid,
        display_name: String(m.display_name || 'Thành viên').slice(0, 120),
        member_kind: nextUid
          ? 'REAL'
          : m.member_kind === 'VIRTUAL_GROUP'
            ? 'VIRTUAL_GROUP'
            : 'VIRTUAL_INDIVIDUAL',
        base_role: nextRole,
        default_weight: Math.min(100, Math.max(0.5, Number(m.default_weight) || 1)),
        sponsored_by_member_id: mapMember(m.sponsored_by_member_id),
        sub_group_id: m.sub_group_id ? subGroupIdMap.get(m.sub_group_id) ?? '' : '',
        claim_token: '',
        status:
          m.status === 'ACTIVE' || m.status === 'MERGED' || m.status === 'ANONYMIZED' || m.status === 'EXITED'
            ? m.status
            : 'ACTIVE',
        merged_into_member_id: mapMember(m.merged_into_member_id),
        payment_bank_bin: String(m.payment_bank_bin || '').slice(0, 16),
        payment_account_no: String(m.payment_account_no || '').slice(0, 32),
        payment_account_name: String(m.payment_account_name || '').slice(0, 120),
        created_at: parseIso(m.created_at, now),
      };
      if (nextEmail) cleanMem.email = nextEmail;
      if (safeAvatar) cleanMem.avatar_url = safeAvatar;

      queuedWrites.push({ path: ['workspaces', newWsId, 'members', newMid], data: cleanMem });
      if (secretClaimToken && /^[a-zA-Z0-9_-]{12,128}$/.test(secretClaimToken)) {
        queuedWrites.push({
          path: ['workspaces', newWsId, 'member_secrets', newMid],
          data: {
            id: newMid,
            workspace_id: newWsId,
            claim_token: secretClaimToken,
            created_at: cleanMem.created_at,
          },
        });
      }
    }
  }

  for (const sg of srcSubGroups) {
    const newSgId = subGroupIdMap.get(sg.id)!;
    queuedWrites.push({
      path: ['workspaces', newWsId, 'sub_groups', newSgId],
      data: {
        id: newSgId,
        workspace_id: newWsId,
        name: String(sg.name || 'Nhóm nhỏ').slice(0, 120),
        kind: sg.kind === 'DEPARTMENT' || sg.kind === 'FAMILY_UNIT' || sg.kind === 'GROUP' ? sg.kind : 'GROUP',
        leader_member_id: mapMember(sg.leader_member_id),
        budget_cap: Math.max(0, Math.round(Number(sg.budget_cap) || 0)),
        created_at: parseIso(sg.created_at, now),
      },
    });
  }

  for (const f of srcFunds) {
    const newFid = fundIdMap.get(f.id)!;
    queuedWrites.push({
      path: ['workspaces', newWsId, 'funds', newFid],
      data: {
        id: newFid,
        workspace_id: newWsId,
        name: String(f.name || 'Quỹ chung').slice(0, 120),
        code: String(f.code || 'MAIN').slice(0, 24),
        budget_cap: Math.max(0, Math.round(Number(f.budget_cap) || 0)),
        sub_group_id: f.sub_group_id ? subGroupIdMap.get(f.sub_group_id) ?? '' : '',
        is_active: f.is_active !== false,
        created_at: parseIso(f.created_at, now),
      },
    });
  }

  for (const fp of srcFundPerms) {
    const newFpId = generateId('fp');
    queuedWrites.push({
      path: ['workspaces', newWsId, 'fund_permissions', newFpId],
      data: {
        id: newFpId,
        workspace_id: newWsId,
        fund_id: fp.fund_id ? fundIdMap.get(fp.fund_id) ?? '' : '',
        member_id: mapMember(fp.member_id),
        role:
          fp.role === 'TREASURER' || fp.role === 'APPROVER' || fp.role === 'CONTRIBUTOR' || fp.role === 'VIEWER'
            ? fp.role
            : 'VIEWER',
        created_at: parseIso(fp.created_at, now),
      },
    });
  }

  for (const a of srcAccounts) {
    const newAccId = accIdMap.get(a.id)!;
    queuedWrites.push({
      path: ['workspaces', newWsId, 'payment_accounts', newAccId],
      data: {
        id: newAccId,
        workspace_id: newWsId,
        name: String(a.name || 'Tài khoản').slice(0, 120),
        account_type: a.account_type === 'CASH' || a.account_type === 'BANK' || a.account_type === 'EWALLET' ? a.account_type : 'BANK',
        bank_bin: String(a.bank_bin || '').slice(0, 16),
        bank_name: String(a.bank_name || '').slice(0, 80),
        account_number: String(a.account_number || '').slice(0, 32),
        account_holder: String(a.account_holder || '').slice(0, 120),
        opening_balance: Math.round(Number(a.opening_balance) || 0),
        currency: String(a.currency || baseCurrency).slice(0, 8),
        created_at: parseIso(a.created_at, now),
      },
    });
  }

  const cyclesToFinalize: Array<{ newCycleId: string; status: Cycle['status']; closed_at: string }> = [];
  let fallbackCycleId = '';

  if (srcCycles.length === 0) {
    fallbackCycleId = generateId('cyc');
    queuedWrites.push({
      path: ['workspaces', newWsId, 'cycles', fallbackCycleId],
      data: {
        id: fallbackCycleId,
        workspace_id: newWsId,
        name: 'Kỳ mặc định',
        code: 'KY01',
        status: 'OPEN',
        settlement_mode: initialWsDoc.default_settlement_mode,
        rollover_mode: initialWsDoc.default_rollover_mode,
        public_token: generateToken(20),
        privacy_masked: false,
        opening_pool_balance: 0,
        source_cycle_id: '',
        start_date: now.slice(0, 10),
        end_date: '',
        closed_at: '',
        created_at: now,
      },
    });
  } else {
    for (const c of srcCycles) {
      const newCid = cycleIdMap.get(c.id)!;
      if (!fallbackCycleId) fallbackCycleId = newCid;
      const origStatus: Cycle['status'] =
        c.status === 'OPEN' || c.status === 'SETTLING' || c.status === 'CLOSED' ? c.status : 'OPEN';
      if (origStatus !== 'OPEN') {
        cyclesToFinalize.push({
          newCycleId: newCid,
          status: origStatus,
          closed_at: String(c.closed_at || (origStatus === 'CLOSED' ? now : '')).slice(0, 64),
        });
      }
      queuedWrites.push({
        path: ['workspaces', newWsId, 'cycles', newCid],
        data: {
          id: newCid,
          workspace_id: newWsId,
          name: String(c.name || 'Kỳ quỹ').slice(0, 120),
          code: String(c.code || 'KY01').slice(0, 24),
          status: 'OPEN',
          settlement_mode:
            c.settlement_mode === 'POOL_ONLY' || c.settlement_mode === 'P2P_ONLY' || c.settlement_mode === 'HYBRID'
              ? c.settlement_mode
              : initialWsDoc.default_settlement_mode,
          rollover_mode:
            c.rollover_mode === 'FULL_ROLLOVER' ||
            c.rollover_mode === 'POOL_ONLY_ROLLOVER' ||
            c.rollover_mode === 'PARTIAL_ROLLOVER'
              ? c.rollover_mode
              : initialWsDoc.default_rollover_mode,
          public_token: generateToken(20),
          privacy_masked: Boolean(c.privacy_masked),
          opening_pool_balance: Math.round(Number(c.opening_pool_balance) || 0),
          source_cycle_id: c.source_cycle_id ? cycleIdMap.get(c.source_cycle_id) ?? '' : '',
          start_date: String(c.start_date || now.slice(0, 10)).slice(0, 32),
          end_date: String(c.end_date || '').slice(0, 32),
          closed_at: '',
          created_at: parseIso(c.created_at, now),
        },
      });
    }
  }

  await flushWrites(queuedWrites, 'MEMBERS', 'Đang khôi phục thành viên, quỹ & kỳ quỹ', 20, 45);

  // Phase 3: Restore all transactions (all cycles are currently OPEN, so rules allow create)
  const txWrites: Array<{ path: [string, ...string[]]; data: Record<string, unknown> }> = [];
  const ownerNewMemberId = memberIdMap.get(ownerMemberOldId) || Array.from(memberIdMap.values())[0] || '';
  let totalExpenseAmount = 0;
  let totalContributionAmount = 0;

  const sortedTxs = [...srcTxs].sort((a, b) => (a.server_seq || 0) - (b.server_seq || 0));
  sortedTxs.forEach((tx, idx) => {
    const newTxId = txIdMap.get(tx.id) || generateId('tx');
    const mappedCycleId = cycleIdMap.get(tx.cycle_id) || fallbackCycleId;
    const txType: TxType =
      tx.tx_type === 'CONTRIBUTION' ||
      tx.tx_type === 'EXPENSE' ||
      tx.tx_type === 'ADVANCE' ||
      tx.tx_type === 'SETTLE_ADVANCE' ||
      tx.tx_type === 'REFUND' ||
      tx.tx_type === 'TRANSFER'
        ? tx.tx_type
        : 'EXPENSE';
    const baseAmount = Math.max(0, Math.round(Number(tx.base_amount) || 0));
    if (txType === 'EXPENSE' && tx.status === 'APPROVED') totalExpenseAmount += baseAmount;
    if (txType === 'CONTRIBUTION' && tx.status === 'APPROVED') totalContributionAmount += baseAmount;

    const mappedSplits: TransactionSplit[] = Array.isArray(tx.splits)
      ? tx.splits.slice(0, 50).map((sp) => ({
          member_id: mapMember(sp.member_id) || ownerNewMemberId,
          weight: Number(sp.weight) || 1,
          amount:
            tx.transfer_tag === 'CARRY_OVER_IN'
              ? Math.round(Number(sp.amount) || 0)
              : Math.max(0, Math.round(Number(sp.amount) || 0)),
        }))
      : [];

    const payerId = mapMember(tx.payer_member_id) || SYSTEM_POOL_ID;

    txWrites.push({
      path: ['workspaces', newWsId, 'transactions', newTxId],
      data: {
        id: newTxId,
        workspace_id: newWsId,
        cycle_id: mappedCycleId,
        server_seq: Math.max(1, Math.floor(Number(tx.server_seq) || idx + 1)),
        tx_type: txType,
        status: tx.status === 'PENDING' ? 'PENDING' : 'APPROVED',
        title: String(tx.title || 'Giao dịch').slice(0, 200),
        notes: String(tx.notes || '').slice(0, 500),
        payer_member_id: payerId,
        fund_id: tx.fund_id ? fundIdMap.get(tx.fund_id) ?? '' : '',
        to_fund_id: tx.to_fund_id ? fundIdMap.get(tx.to_fund_id) ?? '' : '',
        payment_account_id: tx.payment_account_id ? accIdMap.get(tx.payment_account_id) ?? '' : '',
        to_payment_account_id: tx.to_payment_account_id ? accIdMap.get(tx.to_payment_account_id) ?? '' : '',
        original_amount: Math.max(0, Math.round(Number(tx.original_amount ?? baseAmount) || 0)),
        original_currency: String(tx.original_currency || baseCurrency).slice(0, 8),
        exchange_rate: Number(tx.exchange_rate) > 0 ? Number(tx.exchange_rate) : 1,
        base_amount: baseAmount,
        split_mode:
          tx.split_mode === 'EQUAL' ||
          tx.split_mode === 'EXACT_AMOUNT' ||
          tx.split_mode === 'PERCENTAGE' ||
          tx.split_mode === 'WEIGHTED' ||
          tx.split_mode === 'NONE'
            ? tx.split_mode
            : 'NONE',
        splits: mappedSplits,
        parent_transaction_id: tx.parent_transaction_id ? txIdMap.get(tx.parent_transaction_id) ?? '' : '',
        transfer_tag:
          tx.transfer_tag === '' ||
          tx.transfer_tag === 'INTERNAL' ||
          tx.transfer_tag === 'CARRY_OVER_OUT' ||
          tx.transfer_tag === 'CARRY_OVER_IN'
            ? tx.transfer_tag
            : '',
        e_invoice_tax_code: String(tx.e_invoice_tax_code || '').slice(0, 32),
        e_invoice_number: String(tx.e_invoice_number || '').slice(0, 64),
        receipt_filename: String(tx.receipt_filename || '').slice(0, 200),
        created_by_uid: currentUid,
        created_by_member_id: mapMember(tx.created_by_member_id) || ownerNewMemberId,
        approved_by_member_id: mapMember(tx.approved_by_member_id) || (tx.status === 'APPROVED' ? ownerNewMemberId : ''),
        occurred_at: parseIso(tx.occurred_at, now),
        created_at: parseIso(tx.created_at, now),
        updated_at: parseIso(tx.updated_at, now),
      },
    });
  });

  await flushWrites(txWrites, 'TRANSACTIONS', 'Đang khôi phục sổ giao dịch', 45, 78);

  // Phase 4: Secondary collections (recurring rules, collections, unmatched, settlements, overdue, audit logs)
  const secondaryWrites: Array<{ path: [string, ...string[]]; data: Record<string, unknown> }> = [];

  for (const r of srcRecurring) {
    const amt = Math.round(Number(r.amount) || 0);
    if (amt <= 0) continue;
    const id = generateId('rr');
    secondaryWrites.push({
      path: ['workspaces', newWsId, 'recurring_rules', id],
      data: {
        id,
        workspace_id: newWsId,
        rule_kind: r.rule_kind === 'FIXED_EXPENSE' ? 'FIXED_EXPENSE' : 'CONTRIBUTION_CALL',
        title: String(r.title || 'Lịch định kỳ').slice(0, 160),
        tx_type: r.tx_type === 'EXPENSE' ? 'EXPENSE' : 'CONTRIBUTION',
        amount: amt,
        currency: String(r.currency || baseCurrency).slice(0, 8),
        fund_id: r.fund_id ? fundIdMap.get(r.fund_id) ?? '' : '',
        payment_account_id: r.payment_account_id ? accIdMap.get(r.payment_account_id) ?? '' : '',
        payer_member_id: mapMember(r.payer_member_id),
        split_mode: r.split_mode === 'EQUAL' || r.split_mode === 'WEIGHTED' || r.split_mode === 'NONE' ? r.split_mode : 'EQUAL',
        cadence:
          r.cadence === 'WEEKLY' || r.cadence === 'MONTHLY' || r.cadence === 'QUARTERLY' || r.cadence === 'PER_CYCLE'
            ? r.cadence
            : 'MONTHLY',
        day_of_period: Math.min(31, Math.max(1, Math.round(Number(r.day_of_period) || 1))),
        next_run_at: String(r.next_run_at || '').slice(0, 64),
        last_run_at: String(r.last_run_at || '').slice(0, 64),
        is_active: Boolean(r.is_active),
        created_by_member_id: mapMember(r.created_by_member_id) || ownerNewMemberId,
        created_at: parseIso(r.created_at, now),
      },
    });
  }

  for (const cr of srcContribReqs) {
    const id = generateId('cr');
    secondaryWrites.push({
      path: ['workspaces', newWsId, 'contribution_requests', id],
      data: {
        id,
        workspace_id: newWsId,
        cycle_id: cycleIdMap.get(cr.cycle_id) || fallbackCycleId,
        member_id: mapMember(cr.member_id),
        fund_id: cr.fund_id ? fundIdMap.get(cr.fund_id) ?? '' : '',
        kind: cr.kind === 'VOLUNTARY' || cr.kind === 'TOP_UP' ? cr.kind : 'FIXED_QUOTA',
        title: String(cr.title || 'Đợt đóng quỹ').slice(0, 160),
        reference_code: String(cr.reference_code || '').slice(0, 48),
        expected_amount: Math.max(0, Math.round(Number(cr.expected_amount) || 0)),
        paid_amount: Math.max(0, Math.round(Number(cr.paid_amount) || 0)),
        prepaid_credit_applied: Math.max(0, Math.round(Number(cr.prepaid_credit_applied) || 0)),
        opening_debt_added: Math.max(0, Math.round(Number(cr.opening_debt_added) || 0)),
        status:
          cr.status === 'UNPAID' || cr.status === 'PARTIAL' || cr.status === 'VERIFYING' || cr.status === 'PAID'
            ? cr.status
            : 'UNPAID',
        due_date: String(cr.due_date || '').slice(0, 32),
        created_at: parseIso(cr.created_at, now),
      },
    });
  }

  for (const ui of srcUnmatched) {
    const amt = Math.round(Number(ui.amount) || 0);
    if (amt <= 0) continue;
    const id = generateId('ui');
    secondaryWrites.push({
      path: ['workspaces', newWsId, 'unmatched_incoming', id],
      data: {
        id,
        workspace_id: newWsId,
        external_tx_id: String(ui.external_tx_id || id).slice(0, 128),
        provider:
          ui.provider === 'SEPAY' || ui.provider === 'CASSO' || ui.provider === 'PAYOS' || ui.provider === 'CSV'
            ? ui.provider
            : 'CSV',
        amount: amt,
        transfer_content: String(ui.transfer_content || '').slice(0, 300),
        sender_name: String(ui.sender_name || '').slice(0, 120),
        payment_account_id: ui.payment_account_id ? accIdMap.get(ui.payment_account_id) ?? '' : '',
        status: ui.status === 'ALLOCATED' ? 'ALLOCATED' : 'UNMATCHED',
        allocated_at: String(ui.allocated_at || '').slice(0, 64),
        created_at: parseIso(ui.created_at, now),
      },
    });
  }

  for (const st of srcSettlements) {
    const amt = Math.round(Number(st.amount) || 0);
    if (amt <= 0) continue;
    const id = generateId('set');
    secondaryWrites.push({
      path: ['workspaces', newWsId, 'settlement_items', id],
      data: {
        id,
        workspace_id: newWsId,
        cycle_id: cycleIdMap.get(st.cycle_id) || fallbackCycleId,
        from_member_id: mapMember(st.from_member_id) || SYSTEM_POOL_ID,
        to_member_id: mapMember(st.to_member_id) || SYSTEM_POOL_ID,
        amount: amt,
        billing_mode: st.billing_mode === 'ROLLUP' ? 'ROLLUP' : 'SEPARATE',
        algorithm: st.algorithm === 'P2P_MIN_TRANSFERS' ? 'P2P_MIN_TRANSFERS' : 'POOL_SETTLEMENT',
        status: st.status === 'PAID' || st.status === 'ROLLED_OVER' ? st.status : 'PENDING',
        reference_code: String(st.reference_code || '').slice(0, 48),
        paid_at: String(st.paid_at || '').slice(0, 64),
        created_at: parseIso(st.created_at, now),
      },
    });
  }

  for (const od of srcOverdue) {
    const amt = Math.round(Number(od.amount) || 0);
    if (amt <= 0) continue;
    const id = generateId('od');
    secondaryWrites.push({
      path: ['workspaces', newWsId, 'overdue_debts', id],
      data: {
        id,
        workspace_id: newWsId,
        source_cycle_id: od.source_cycle_id ? cycleIdMap.get(od.source_cycle_id) ?? '' : '',
        member_id: mapMember(od.member_id),
        member_name: String(od.member_name || '').slice(0, 120),
        amount: amt,
        status: od.status === 'SETTLED' ? 'SETTLED' : 'OPEN',
        settled_at: String(od.settled_at || '').slice(0, 64),
        created_at: parseIso(od.created_at, now),
      },
    });
  }

  // Restore up to 250 latest audit logs + append a restore audit event
  for (const log of srcAuditLogs.slice(0, 250)) {
    const id = generateId('aud');
    secondaryWrites.push({
      path: ['workspaces', newWsId, 'audit_logs', id],
      data: {
        id,
        workspace_id: newWsId,
        actor_uid: currentUid,
        actor_member_id: mapMember(log.actor_member_id) || ownerNewMemberId,
        actor_name: String(log.actor_name || options.ownerDisplayName || 'FundHub').slice(0, 120),
        action: String(log.action || 'RESTORE').slice(0, 80),
        entity_type: String(log.entity_type || 'WORKSPACE').slice(0, 64),
        entity_id: String(log.entity_id || newWsId).slice(0, 128),
        old_summary: String(log.old_summary || '').slice(0, 1000),
        new_summary: String(log.new_summary || '').slice(0, 1000),
        created_at: parseIso(log.created_at, now),
      },
    });
  }

  const restoreAuditId = generateId('aud');
  secondaryWrites.push({
    path: ['workspaces', newWsId, 'audit_logs', restoreAuditId],
    data: {
      id: restoreAuditId,
      workspace_id: newWsId,
      actor_uid: currentUid,
      actor_member_id: ownerNewMemberId,
      actor_name: (options.ownerDisplayName || 'Chủ quỹ').slice(0, 120),
      action: 'LEGACY_IMPORT',
      entity_type: 'WORKSPACE',
      entity_id: newWsId,
      old_summary: '',
      new_summary: `Khôi phục bản sao lưu FundHub (${sortedTxs.length} GD, ${srcCycles.length} kỳ quỹ)`,
      created_at: now,
    },
  });

  await flushWrites(secondaryWrites, 'SETTLEMENTS', 'Đang khôi phục quyết toán & lịch sử', 78, 92);

  // Phase 5: Restore cycle statuses (SETTLING / CLOSED) & final workspace settings (approval_required, archived, rosters)
  onProgress({
    phase: 'COMMITTING',
    message: 'Đang hoàn tất trạng thái kỳ quỹ & phân quyền...',
    percent: 95,
    itemsProcessed: 95,
    totalItems: 100,
  });

  const finalBatch = writeBatch(db);
  for (const cyc of cyclesToFinalize) {
    finalBatch.update(doc(db, 'workspaces', newWsId, 'cycles', cyc.newCycleId), {
      status: cyc.status,
      closed_at: cyc.closed_at,
    });
  }
  finalBatch.update(doc(db, 'workspaces', newWsId), {
    approval_required: Boolean(srcWs.approval_required),
    archived: options.preserveArchived ? Boolean(srcWs.archived) : false,
    member_uids: Array.from(finalMemberUids).slice(0, 50),
    member_emails: Array.from(finalMemberEmails).slice(0, 50),
    member_roles: finalMemberRoles,
    updated_at: nowIso(),
  });
  await finalBatch.commit();

  onProgress({
    phase: 'COMPLETED',
    message: `Đã khôi phục hoàn tất "${wsName}"!`,
    percent: 100,
    itemsProcessed: 100,
    totalItems: 100,
  });

  return {
    workspaceId: newWsId,
    workspaceName: wsName,
    membersImported: Math.max(1, srcMembers.length),
    cyclesImported: Math.max(1, srcCycles.length),
    transactionsImported: sortedTxs.length,
    totalExpenseAmount,
    totalContributionAmount,
    settlementsImported: srcSettlements.length,
    contributionRequestsImported: srcContribReqs.length,
  };
}

