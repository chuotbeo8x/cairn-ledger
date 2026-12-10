import { doc, setDoc, writeBatch } from '../lib/dataStore.ts';
import { db } from '../lib/firebase.ts';
import { isLocalStorageMode } from '../lib/localMode.ts';
import { getActiveUid } from './ledger/shared.ts';
import {
  AuditLog,
  ContributionRequest,
  Cycle,
  Fund,
  FundPermission,
  LedgerTransaction,
  PaymentAccount,
  RecurringRule,
  SubGroup,
  SYSTEM_POOL_ID,
  UnmatchedIncoming,
  Workspace,
  WorkspaceMember,
} from '../types/ledger.ts';
import { calculateSplits, generateId, generateToken } from '../core/ledgerMath.ts';
import { publishPublicCycleProjection } from './ledger/offlineAndSharingService.ts';

/**
 * Seeds 3 realistic Vietnamese sample workspaces showcasing all 3 tiers:
 * 1. Quỹ Sinh Hoạt Cá Nhân (PERSONAL)
 * 2. Chuyến Đi Đà Nẵng 2026 (GROUP - with Virtual Group "Gia đình anh Hùng - 3 người", Hybrid P2P + Pool, Unmatched Webhook, Recurring Rule)
 * 3. Công ty TNHH Kestrel Studio (ORGANIZATION - with Departments, Fund Permissions, PENDING approval, Unsettled ADVANCE, E-Invoice Lock, Recurring Office Rent)
 */
export async function seedVietnameseSampleWorkspaces(ownerName: string): Promise<string> {
  const uid = getActiveUid();
  if (!uid) throw new Error('Vui lòng đăng nhập trước khi khởi tạo dữ liệu mẫu.');
  const now = new Date().toISOString();
  const today = now.slice(0, 10);

  // ==============================================================
  // WORKSPACE 1: GROUP — Chuyến Đi Đà Nẵng 2026
  // ==============================================================
  const grpWsId = generateId('ws');
  const grpWs: Workspace = {
    id: grpWsId,
    name: 'Chuyến Đi Đà Nẵng 2026',
    mode: 'GROUP',
    base_currency: 'VND',
    approval_required: false,
    default_settlement_mode: 'HYBRID',
    default_rollover_mode: 'FULL_ROLLOVER',
    owner_uid: uid,
    member_uids: [uid],
    member_roles: { [uid]: 'OWNER' },
    next_server_seq: 6,
    last_claimed_member_id: '',
    archived: false,
    created_at: now,
    updated_at: now,
  };

  const mOwner: WorkspaceMember = {
    id: generateId('mem'),
    workspace_id: grpWsId,
    user_id: uid,
    display_name: ownerName || 'Minh Anh (Thủ quỹ)',
    member_kind: 'REAL',
    base_role: 'OWNER',
    default_weight: 1,
    sponsored_by_member_id: '',
    sub_group_id: '',
    claim_token: '',
    status: 'ACTIVE',
    merged_into_member_id: '',
    payment_bank_bin: '970436',
    payment_account_no: '1018886668',
    payment_account_name: (ownerName || 'MINH ANH').toUpperCase(),
    created_at: now,
  };
  const mLan: WorkspaceMember = {
    id: generateId('mem'),
    workspace_id: grpWsId,
    user_id: '',
    display_name: 'Nguyễn Thu Lan',
    member_kind: 'VIRTUAL_INDIVIDUAL',
    base_role: 'MEMBER',
    default_weight: 1,
    sponsored_by_member_id: mOwner.id,
    sub_group_id: '',
    claim_token: generateToken(14),
    status: 'ACTIVE',
    merged_into_member_id: '',
    payment_bank_bin: '970407',
    payment_account_no: '19036688990011',
    payment_account_name: 'NGUYEN THU LAN',
    created_at: now,
  };
  const mHungFamily: WorkspaceMember = {
    id: generateId('mem'),
    workspace_id: grpWsId,
    user_id: '',
    display_name: 'Gia đình anh Hùng (3 người)',
    member_kind: 'VIRTUAL_GROUP',
    base_role: 'MEMBER',
    default_weight: 3,
    sponsored_by_member_id: mOwner.id,
    sub_group_id: '',
    claim_token: generateToken(14),
    status: 'ACTIVE',
    merged_into_member_id: '',
    payment_bank_bin: '970422',
    payment_account_no: '0988776655',
    payment_account_name: 'TRAN QUOC HUNG',
    created_at: now,
  };
  const mTuan: WorkspaceMember = {
    id: generateId('mem'),
    workspace_id: grpWsId,
    user_id: '',
    display_name: 'Lê Hoàng Tuấn',
    member_kind: 'VIRTUAL_INDIVIDUAL',
    base_role: 'MEMBER',
    default_weight: 1,
    sponsored_by_member_id: mOwner.id,
    sub_group_id: '',
    claim_token: generateToken(14),
    status: 'ACTIVE',
    merged_into_member_id: '',
    payment_bank_bin: '970415',
    payment_account_no: '108870012345',
    payment_account_name: 'LE HOANG TUAN',
    created_at: now,
  };
  const grpMembers = [mOwner, mLan, mHungFamily, mTuan];

  const grpSubGroup: SubGroup = {
    id: generateId('sg'),
    workspace_id: grpWsId,
    name: 'Nhóm Gia Đình Anh Hùng',
    kind: 'FAMILY_UNIT',
    leader_member_id: mOwner.id,
    budget_cap: 0,
    created_at: now,
  };
  mHungFamily.sub_group_id = grpSubGroup.id;

  const grpFundFood: Fund = {
    id: generateId('fnd'),
    workspace_id: grpWsId,
    name: 'Quỹ Ăn Uống & Hải Sản',
    code: 'FOOD',
    budget_cap: 15000000,
    sub_group_id: '',
    is_active: true,
    created_at: now,
  };
  const grpFundHotel: Fund = {
    id: generateId('fnd'),
    workspace_id: grpWsId,
    name: 'Quỹ Khách Sạn & Di Chuyển',
    code: 'STAY',
    budget_cap: 20000000,
    sub_group_id: '',
    is_active: true,
    created_at: now,
  };
  const grpAccVcb: PaymentAccount = {
    id: generateId('acc'),
    workspace_id: grpWsId,
    name: 'Vietcombank Quỹ Nhóm',
    account_type: 'BANK',
    bank_bin: '970436',
    bank_name: 'Vietcombank',
    account_number: '1018886668',
    account_holder: (ownerName || 'MINH ANH').toUpperCase(),
    opening_balance: 0,
    currency: 'VND',
    created_at: now,
  };
  const grpAccCash: PaymentAccount = {
    id: generateId('acc'),
    workspace_id: grpWsId,
    name: 'Tiền Mặt Thủ Quỹ',
    account_type: 'CASH',
    bank_bin: '',
    bank_name: 'Tiền mặt',
    account_number: '',
    account_holder: ownerName || 'Thủ quỹ',
    opening_balance: 0,
    currency: 'VND',
    created_at: now,
  };

  const grpCycle: Cycle = {
    id: generateId('cyc'),
    workspace_id: grpWsId,
    name: 'Đợt 1 · Đà Nẵng - Hội An',
    code: 'DN26',
    status: 'OPEN',
    settlement_mode: 'HYBRID',
    rollover_mode: 'FULL_ROLLOVER',
    public_token: generateToken(16),
    privacy_masked: false,
    opening_pool_balance: 0,
    source_cycle_id: '',
    start_date: today,
    end_date: '',
    closed_at: '',
    created_at: now,
  };

  // Weighted split for Seafood Dinner (6,000,000 VND across 6 total weights: 1+1+3+1)
  const seafoodSplit = calculateSplits({
    baseAmount: 6000000,
    mode: 'WEIGHTED',
    payerMemberId: SYSTEM_POOL_ID,
    beneficiaries: grpMembers.map((m) => ({ member_id: m.id, weight: m.default_weight })),
  });
  // Equal split for Car Rental paid P2P by Lan (1,000,000 VND across 3 adults -> tests 1 VND penny remainder!)
  const carSplit = calculateSplits({
    baseAmount: 1000000,
    mode: 'EQUAL',
    payerMemberId: mLan.id,
    beneficiaries: [
      { member_id: mOwner.id },
      { member_id: mLan.id },
      { member_id: mTuan.id },
    ],
  });

  const grpTxs: LedgerTransaction[] = [
    {
      id: generateId('tx'),
      workspace_id: grpWsId,
      cycle_id: grpCycle.id,
      server_seq: 1,
      tx_type: 'CONTRIBUTION',
      status: 'APPROVED',
      title: 'Đóng quỹ đợt 1 — Chủ quỹ',
      notes: 'Chuyển khoản VCB [DN26 M01]',
      payer_member_id: mOwner.id,
      fund_id: grpFundFood.id,
      to_fund_id: '',
      payment_account_id: grpAccVcb.id,
      to_payment_account_id: '',
      original_amount: 3000000,
      original_currency: 'VND',
      exchange_rate: 1,
      base_amount: 3000000,
      split_mode: 'NONE',
      splits: [],
      parent_transaction_id: '',
      transfer_tag: '',

      system_kind: '',

      parent_tx_type: '',
      e_invoice_tax_code: '',
      e_invoice_number: '',
      receipt_filename: '',
      created_by_uid: uid,
      created_by_member_id: mOwner.id,
      approved_by_member_id: mOwner.id,
      occurred_at: today,
      created_at: now,
      updated_at: now,
    },
    {
      id: generateId('tx'),
      workspace_id: grpWsId,
      cycle_id: grpCycle.id,
      server_seq: 2,
      tx_type: 'CONTRIBUTION',
      status: 'APPROVED',
      title: 'Đóng quỹ đợt 1 — Gia đình anh Hùng (3 suất)',
      notes: 'Chuyển khoản VCB [DN26 M03]',
      payer_member_id: mHungFamily.id,
      fund_id: grpFundFood.id,
      to_fund_id: '',
      payment_account_id: grpAccVcb.id,
      to_payment_account_id: '',
      original_amount: 9000000,
      original_currency: 'VND',
      exchange_rate: 1,
      base_amount: 9000000,
      split_mode: 'NONE',
      splits: [],
      parent_transaction_id: '',
      transfer_tag: '',

      system_kind: '',

      parent_tx_type: '',
      e_invoice_tax_code: '',
      e_invoice_number: '',
      receipt_filename: '',
      created_by_uid: uid,
      created_by_member_id: mOwner.id,
      approved_by_member_id: mOwner.id,
      occurred_at: today,
      created_at: now,
      updated_at: now,
    },
    {
      id: generateId('tx'),
      workspace_id: grpWsId,
      cycle_id: grpCycle.id,
      server_seq: 3,
      tx_type: 'EXPENSE',
      status: 'APPROVED',
      title: 'Tiệc hải sản Bé Mặn tối ngày 1',
      notes: 'Chia theo trọng số đầu người (tổng 6 suất)',
      payer_member_id: SYSTEM_POOL_ID,
      fund_id: grpFundFood.id,
      to_fund_id: '',
      payment_account_id: grpAccVcb.id,
      to_payment_account_id: '',
      original_amount: 6000000,
      original_currency: 'VND',
      exchange_rate: 1,
      base_amount: 6000000,
      split_mode: 'WEIGHTED',
      splits: seafoodSplit.splits,
      parent_transaction_id: '',
      transfer_tag: '',

      system_kind: '',

      parent_tx_type: '',
      e_invoice_tax_code: '',
      e_invoice_number: '',
      receipt_filename: 'bill_haisan_beman.jpg',
      created_by_uid: uid,
      created_by_member_id: mOwner.id,
      approved_by_member_id: mOwner.id,
      occurred_at: today,
      created_at: now,
      updated_at: now,
    },
    {
      id: generateId('tx'),
      workspace_id: grpWsId,
      cycle_id: grpCycle.id,
      server_seq: 4,
      tx_type: 'EXPENSE',
      status: 'APPROVED',
      title: 'Thuê xe 16 chỗ đi Hội An (Lan ứng trước P2P)',
      notes: 'Chia đều 3 người — 1 đồng lẻ tự động cộng cho người chi (Lan)',
      payer_member_id: mLan.id,
      fund_id: grpFundHotel.id,
      to_fund_id: '',
      payment_account_id: grpAccCash.id,
      to_payment_account_id: '',
      original_amount: 1000000,
      original_currency: 'VND',
      exchange_rate: 1,
      base_amount: 1000000,
      split_mode: 'EQUAL',
      splits: carSplit.splits,
      parent_transaction_id: '',
      transfer_tag: '',

      system_kind: '',

      parent_tx_type: '',
      e_invoice_tax_code: '',
      e_invoice_number: '',
      receipt_filename: '',
      created_by_uid: uid,
      created_by_member_id: mOwner.id,
      approved_by_member_id: mOwner.id,
      occurred_at: today,
      created_at: now,
      updated_at: now,
    },
    {
      id: generateId('tx'),
      workspace_id: grpWsId,
      cycle_id: grpCycle.id,
      server_seq: 5,
      tx_type: 'EXPENSE',
      status: 'APPROVED',
      title: 'Đặt phòng resort Mỹ Khê (thanh toán 200 USD)',
      notes: 'Quy đổi đa tiền tệ 200 USD × 25.400 VND',
      payer_member_id: SYSTEM_POOL_ID,
      fund_id: grpFundHotel.id,
      to_fund_id: '',
      payment_account_id: grpAccVcb.id,
      to_payment_account_id: '',
      original_amount: 200,
      original_currency: 'USD',
      exchange_rate: 25400,
      base_amount: 5080000,
      split_mode: 'WEIGHTED',
      splits: calculateSplits({
        baseAmount: 5080000,
        mode: 'WEIGHTED',
        payerMemberId: SYSTEM_POOL_ID,
        beneficiaries: grpMembers.map((m) => ({ member_id: m.id, weight: m.default_weight })),
      }).splits,
      parent_transaction_id: '',
      transfer_tag: '',

      system_kind: '',

      parent_tx_type: '',
      e_invoice_tax_code: '',
      e_invoice_number: '',
      receipt_filename: 'booking_mykhe_usd.pdf',
      created_by_uid: uid,
      created_by_member_id: mOwner.id,
      approved_by_member_id: mOwner.id,
      occurred_at: today,
      created_at: now,
      updated_at: now,
    },
  ];

  const grpReqs: ContributionRequest[] = [
    {
      id: generateId('creq'),
      workspace_id: grpWsId,
      cycle_id: grpCycle.id,
      member_id: mOwner.id,
      fund_id: grpFundFood.id,
      kind: 'FIXED_QUOTA',
      title: 'Đóng quỹ Đà Nẵng Đợt 1',
      reference_code: 'DN26 M01',
      expected_amount: 3000000,
      paid_amount: 3000000,
      prepaid_credit_applied: 0,
      opening_debt_added: 0,
      status: 'PAID',
      due_date: today,
      created_at: now,
    },
    {
      id: generateId('creq'),
      workspace_id: grpWsId,
      cycle_id: grpCycle.id,
      member_id: mLan.id,
      fund_id: grpFundFood.id,
      kind: 'FIXED_QUOTA',
      title: 'Đóng quỹ Đà Nẵng Đợt 1',
      reference_code: 'DN26 M02',
      expected_amount: 3000000,
      paid_amount: 0,
      prepaid_credit_applied: 0,
      opening_debt_added: 0,
      status: 'UNPAID',
      due_date: today,
      created_at: now,
    },
    {
      id: generateId('creq'),
      workspace_id: grpWsId,
      cycle_id: grpCycle.id,
      member_id: mHungFamily.id,
      fund_id: grpFundFood.id,
      kind: 'FIXED_QUOTA',
      title: 'Đóng quỹ Đà Nẵng Đợt 1 (x3 suất)',
      reference_code: 'DN26 M03',
      expected_amount: 9000000,
      paid_amount: 9000000,
      prepaid_credit_applied: 0,
      opening_debt_added: 0,
      status: 'PAID',
      due_date: today,
      created_at: now,
    },
    {
      id: generateId('creq'),
      workspace_id: grpWsId,
      cycle_id: grpCycle.id,
      member_id: mTuan.id,
      fund_id: grpFundFood.id,
      kind: 'FIXED_QUOTA',
      title: 'Đóng quỹ Đà Nẵng Đợt 1',
      reference_code: 'DN26 M04',
      expected_amount: 3000000,
      paid_amount: 0,
      prepaid_credit_applied: 0,
      opening_debt_added: 0,
      status: 'UNPAID',
      due_date: today,
      created_at: now,
    },
  ];

  const grpRecurring: RecurringRule = {
    id: generateId('rec'),
    workspace_id: grpWsId,
    rule_kind: 'CONTRIBUTION_CALL',
    title: 'Thu quỹ du lịch bổ sung hàng tháng',
    tx_type: 'CONTRIBUTION',
    amount: 500000,
    currency: 'VND',
    fund_id: grpFundFood.id,
    payment_account_id: grpAccVcb.id,
    payer_member_id: SYSTEM_POOL_ID,
    split_mode: 'WEIGHTED',
    cadence: 'MONTHLY',
    day_of_period: 5,
    next_run_at: today,
    last_run_at: '',
    is_active: true,
    created_by_member_id: mOwner.id,
    created_at: now,
  };

  const grpUnmatched: UnmatchedIncoming = {
    id: generateId('unm'),
    workspace_id: grpWsId,
    external_tx_id: 'SEPAY-20261129-8841',
    provider: 'SEPAY',
    amount: 6000000,
    transfer_content: 'LE HOANG TUAN CHUYEN TIEN QUY HO LAN VA TUAN',
    sender_name: 'LE HOANG TUAN',
    payment_account_id: grpAccVcb.id,
    status: 'UNMATCHED',
    allocated_at: '',
    created_at: now,
  };

  const grpAudit: AuditLog = {
    id: generateId('aud'),
    workspace_id: grpWsId,
    actor_uid: uid,
    actor_member_id: mOwner.id,
    actor_name: mOwner.display_name,
    action: 'SEED_WORKSPACE',
    entity_type: 'WORKSPACE',
    entity_id: grpWsId,
    old_summary: '',
    newSummary: '',
    new_summary: 'Khởi tạo không gian Quỹ Nhóm mẫu Chuyến Đi Đà Nẵng 2026',
    created_at: now,
  } as unknown as AuditLog;
  // Clean extra key
  const cleanGrpAudit: AuditLog = {
    id: grpAudit.id,
    workspace_id: grpWsId,
    actor_uid: uid,
    actor_member_id: mOwner.id,
    actor_name: mOwner.display_name,
    action: 'SEED_WORKSPACE',
    entity_type: 'WORKSPACE',
    entity_id: grpWsId,
    old_summary: '',
    new_summary: 'Khởi tạo không gian Quỹ Nhóm mẫu Chuyến Đi Đà Nẵng 2026',
    created_at: now,
  };

  await setDoc(doc(db, 'workspaces', grpWsId), grpWs);
  const b1 = writeBatch(db);
  b1.set(doc(db, 'workspaces', grpWsId, 'sub_groups', grpSubGroup.id), grpSubGroup);
  for (const m of grpMembers) {
    b1.set(doc(db, 'workspaces', grpWsId, 'members', m.id), { ...m, claim_token: '' });
    if (m.claim_token) {
      b1.set(doc(db, 'workspaces', grpWsId, 'member_secrets', m.id), {
        id: m.id,
        workspace_id: grpWsId,
        claim_token: m.claim_token,
        created_at: m.created_at,
      });
    }
  }
  b1.set(doc(db, 'workspaces', grpWsId, 'funds', grpFundFood.id), grpFundFood);
  b1.set(doc(db, 'workspaces', grpWsId, 'funds', grpFundHotel.id), grpFundHotel);
  b1.set(doc(db, 'workspaces', grpWsId, 'payment_accounts', grpAccVcb.id), grpAccVcb);
  b1.set(doc(db, 'workspaces', grpWsId, 'payment_accounts', grpAccCash.id), grpAccCash);
  b1.set(doc(db, 'workspaces', grpWsId, 'cycles', grpCycle.id), grpCycle);
  for (const tx of grpTxs) b1.set(doc(db, 'workspaces', grpWsId, 'transactions', tx.id), tx);
  for (const req of grpReqs) b1.set(doc(db, 'workspaces', grpWsId, 'contribution_requests', req.id), req);
  b1.set(doc(db, 'workspaces', grpWsId, 'recurring_rules', grpRecurring.id), grpRecurring);
  b1.set(doc(db, 'workspaces', grpWsId, 'unmatched_incoming', grpUnmatched.id), grpUnmatched);
  b1.set(doc(db, 'workspaces', grpWsId, 'audit_logs', cleanGrpAudit.id), cleanGrpAudit);
  await b1.commit();

  if (!isLocalStorageMode()) {
    await publishPublicCycleProjection({
      workspace: grpWs,
      cycle: grpCycle,
      members: grpMembers,
      accounts: [grpAccVcb, grpAccCash],
      transactions: grpTxs,
      contributionRequests: grpReqs,
    });
  }

  // ==============================================================
  // WORKSPACE 2: ORGANIZATION — Công ty TNHH Kestrel Studio
  // ==============================================================
  const orgWsId = generateId('ws');
  const orgWs: Workspace = {
    id: orgWsId,
    name: 'Công ty TNHH Kestrel Studio',
    mode: 'ORGANIZATION',
    base_currency: 'VND',
    approval_required: true,
    default_settlement_mode: 'POOL_ONLY',
    default_rollover_mode: 'POOL_ONLY_ROLLOVER',
    owner_uid: uid,
    member_uids: [uid],
    member_roles: { [uid]: 'OWNER' },
    next_server_seq: 5,
    last_claimed_member_id: '',
    archived: false,
    created_at: now,
    updated_at: now,
  };

  const oOwner: WorkspaceMember = {
    id: generateId('mem'),
    workspace_id: orgWsId,
    user_id: uid,
    display_name: ownerName || 'Giám Đốc Tài Chính',
    member_kind: 'REAL',
    base_role: 'OWNER',
    default_weight: 1,
    sponsored_by_member_id: '',
    sub_group_id: '',
    claim_token: '',
    status: 'ACTIVE',
    merged_into_member_id: '',
    payment_bank_bin: '970407',
    payment_account_no: '190388991122',
    payment_account_name: 'KESTREL STUDIO CO LTD',
    created_at: now,
  };
  const oStaff: WorkspaceMember = {
    id: generateId('mem'),
    workspace_id: orgWsId,
    user_id: '',
    display_name: 'Phạm Quốc Bảo (Marketing)',
    member_kind: 'VIRTUAL_INDIVIDUAL',
    base_role: 'MEMBER',
    default_weight: 1,
    sponsored_by_member_id: oOwner.id,
    sub_group_id: '',
    claim_token: generateToken(14),
    status: 'ACTIVE',
    merged_into_member_id: '',
    payment_bank_bin: '970422',
    payment_account_no: '880011223344',
    payment_account_name: 'PHAM QUOC BAO',
    created_at: now,
  };

  const deptMkt: SubGroup = {
    id: generateId('sg'),
    workspace_id: orgWsId,
    name: 'Phòng Marketing & Sự Kiện',
    kind: 'DEPARTMENT',
    leader_member_id: oOwner.id,
    budget_cap: 50000000,
    created_at: now,
  };
  oStaff.sub_group_id = deptMkt.id;

  const orgFundOps: Fund = {
    id: generateId('fnd'),
    workspace_id: orgWsId,
    name: 'Quỹ Vận Hành Văn Phòng',
    code: 'OPS',
    budget_cap: 100000000,
    sub_group_id: '',
    is_active: true,
    created_at: now,
  };
  const orgFundMkt: Fund = {
    id: generateId('fnd'),
    workspace_id: orgWsId,
    name: 'Quỹ Marketing Q4',
    code: 'MKT',
    budget_cap: 50000000,
    sub_group_id: deptMkt.id,
    is_active: true,
    created_at: now,
  };
  const orgPerm: FundPermission = {
    id: `${orgFundMkt.id}_${oStaff.id}`,
    workspace_id: orgWsId,
    fund_id: orgFundMkt.id,
    member_id: oStaff.id,
    role: 'CONTRIBUTOR',
    created_at: now,
  };
  const orgAccTcb: PaymentAccount = {
    id: generateId('acc'),
    workspace_id: orgWsId,
    name: 'Techcombank Doanh Nghiệp',
    account_type: 'BANK',
    bank_bin: '970407',
    bank_name: 'Techcombank',
    account_number: '190388991122',
    account_holder: 'CONG TY TNHH KESTREL STUDIO',
    opening_balance: 50000000,
    currency: 'VND',
    created_at: now,
  };
  const orgCycle: Cycle = {
    id: generateId('cyc'),
    workspace_id: orgWsId,
    name: 'Kỳ Kế Toán Tháng 11/2026',
    code: 'T1126',
    status: 'OPEN',
    settlement_mode: 'POOL_ONLY',
    rollover_mode: 'POOL_ONLY_ROLLOVER',
    public_token: generateToken(16),
    privacy_masked: true,
    opening_pool_balance: 50000000,
    source_cycle_id: '',
    start_date: '2026-11-01',
    end_date: '2026-11-30',
    closed_at: '',
    created_at: now,
  };

  const orgAdvId = generateId('tx');
  const orgTxs: LedgerTransaction[] = [
    {
      id: generateId('tx'),
      workspace_id: orgWsId,
      cycle_id: orgCycle.id,
      server_seq: 1,
      tx_type: 'CONTRIBUTION',
      status: 'APPROVED',
      title: 'Cấp ngân sách Marketing Q4 từ quỹ công ty',
      notes: 'Phiếu thu nội bộ PT-01',
      payer_member_id: oOwner.id,
      fund_id: orgFundMkt.id,
      to_fund_id: '',
      payment_account_id: orgAccTcb.id,
      to_payment_account_id: '',
      original_amount: 30000000,
      original_currency: 'VND',
      exchange_rate: 1,
      base_amount: 30000000,
      split_mode: 'NONE',
      splits: [],
      parent_transaction_id: '',
      transfer_tag: '',

      system_kind: '',

      parent_tx_type: '',
      e_invoice_tax_code: '',
      e_invoice_number: '',
      receipt_filename: '',
      created_by_uid: uid,
      created_by_member_id: oOwner.id,
      approved_by_member_id: oOwner.id,
      occurred_at: '2026-11-05',
      created_at: now,
      updated_at: now,
    },
    {
      id: orgAdvId,
      workspace_id: orgWsId,
      cycle_id: orgCycle.id,
      server_seq: 2,
      tx_type: 'ADVANCE',
      status: 'APPROVED',
      title: 'Tạm ứng tổ chức hội thảo khách hàng — Phạm Quốc Bảo',
      notes: 'Chưa tính vào chi phí P&L cho tới khi hoàn ứng chứng từ',
      payer_member_id: SYSTEM_POOL_ID,
      fund_id: orgFundMkt.id,
      to_fund_id: '',
      payment_account_id: orgAccTcb.id,
      to_payment_account_id: '',
      original_amount: 10000000,
      original_currency: 'VND',
      exchange_rate: 1,
      base_amount: 10000000,
      split_mode: 'EXACT_AMOUNT',
      splits: [{ member_id: oStaff.id, weight: 1, amount: 10000000 }],
      parent_transaction_id: '',
      transfer_tag: '',

      system_kind: '',

      parent_tx_type: '',
      e_invoice_tax_code: '',
      e_invoice_number: '',
      receipt_filename: 'phieu_tam_ung_02.pdf',
      created_by_uid: uid,
      created_by_member_id: oOwner.id,
      approved_by_member_id: oOwner.id,
      occurred_at: '2026-11-12',
      created_at: now,
      updated_at: now,
    },
    {
      id: generateId('tx'),
      workspace_id: orgWsId,
      cycle_id: orgCycle.id,
      server_seq: 3,
      tx_type: 'EXPENSE',
      status: 'APPROVED',
      title: 'Thuê văn phòng Tòa nhà Bitexco tháng 11',
      notes: 'Có hóa đơn điện tử GTGT hợp lệ',
      payer_member_id: SYSTEM_POOL_ID,
      fund_id: orgFundOps.id,
      to_fund_id: '',
      payment_account_id: orgAccTcb.id,
      to_payment_account_id: '',
      original_amount: 18500000,
      original_currency: 'VND',
      exchange_rate: 1,
      base_amount: 18500000,
      split_mode: 'EQUAL',
      splits: [
        { member_id: oOwner.id, weight: 1, amount: 9250000 },
        { member_id: oStaff.id, weight: 1, amount: 9250000 },
      ],
      parent_transaction_id: '',
      transfer_tag: '',

      system_kind: '',

      parent_tx_type: '',
      e_invoice_tax_code: '0301234567',
      e_invoice_number: '00001829',
      receipt_filename: 'HD_Bitexco_00001829.xml',
      created_by_uid: uid,
      created_by_member_id: oOwner.id,
      approved_by_member_id: oOwner.id,
      occurred_at: '2026-11-15',
      created_at: now,
      updated_at: now,
    },
    {
      id: generateId('tx'),
      workspace_id: orgWsId,
      cycle_id: orgCycle.id,
      server_seq: 4,
      tx_type: 'EXPENSE',
      status: 'PENDING',
      title: 'Chi phí chạy quảng cáo Google Ads chiến dịch Tết',
      notes: 'Đang chờ Kế toán trưởng / Chủ quỹ phê duyệt',
      payer_member_id: SYSTEM_POOL_ID,
      fund_id: orgFundMkt.id,
      to_fund_id: '',
      payment_account_id: orgAccTcb.id,
      to_payment_account_id: '',
      original_amount: 4500000,
      original_currency: 'VND',
      exchange_rate: 1,
      base_amount: 4500000,
      split_mode: 'EQUAL',
      splits: [
        { member_id: oOwner.id, weight: 1, amount: 2250000 },
        { member_id: oStaff.id, weight: 1, amount: 2250000 },
      ],
      parent_transaction_id: '',
      transfer_tag: '',

      system_kind: '',

      parent_tx_type: '',
      e_invoice_tax_code: '',
      e_invoice_number: '',
      receipt_filename: 'de_nghi_chi_ads.pdf',
      created_by_uid: uid,
      created_by_member_id: oStaff.id,
      approved_by_member_id: '',
      occurred_at: today,
      created_at: now,
      updated_at: now,
    },
  ];

  const orgRecurring: RecurringRule = {
    id: generateId('rec'),
    workspace_id: orgWsId,
    rule_kind: 'FIXED_EXPENSE',
    title: 'Tiền thuê văn phòng cố định hàng tháng',
    tx_type: 'EXPENSE',
    amount: 18500000,
    currency: 'VND',
    fund_id: orgFundOps.id,
    payment_account_id: orgAccTcb.id,
    payer_member_id: SYSTEM_POOL_ID,
    split_mode: 'EQUAL',
    cadence: 'MONTHLY',
    day_of_period: 1,
    next_run_at: today,
    last_run_at: '2026-11-01',
    is_active: true,
    created_by_member_id: oOwner.id,
    created_at: now,
  };

  const orgAudit: AuditLog = {
    id: generateId('aud'),
    workspace_id: orgWsId,
    actor_uid: uid,
    actor_member_id: oOwner.id,
    actor_name: oOwner.display_name,
    action: 'SEED_WORKSPACE',
    entity_type: 'WORKSPACE',
    entity_id: orgWsId,
    old_summary: '',
    new_summary: 'Khởi tạo không gian Kế toán Tổ chức mẫu Công ty TNHH Kestrel Studio',
    created_at: now,
  };

  await setDoc(doc(db, 'workspaces', orgWsId), orgWs);
  const b2 = writeBatch(db);
  b2.set(doc(db, 'workspaces', orgWsId, 'sub_groups', deptMkt.id), deptMkt);
  b2.set(doc(db, 'workspaces', orgWsId, 'members', oOwner.id), { ...oOwner, claim_token: '' });
  b2.set(doc(db, 'workspaces', orgWsId, 'members', oStaff.id), { ...oStaff, claim_token: '' });
  if (oStaff.claim_token) {
    b2.set(doc(db, 'workspaces', orgWsId, 'member_secrets', oStaff.id), {
      id: oStaff.id,
      workspace_id: orgWsId,
      claim_token: oStaff.claim_token,
      created_at: oStaff.created_at,
    });
  }
  b2.set(doc(db, 'workspaces', orgWsId, 'funds', orgFundOps.id), orgFundOps);
  b2.set(doc(db, 'workspaces', orgWsId, 'funds', orgFundMkt.id), orgFundMkt);
  b2.set(doc(db, 'workspaces', orgWsId, 'fund_permissions', orgPerm.id), orgPerm);
  b2.set(doc(db, 'workspaces', orgWsId, 'payment_accounts', orgAccTcb.id), orgAccTcb);
  b2.set(doc(db, 'workspaces', orgWsId, 'cycles', orgCycle.id), orgCycle);
  for (const tx of orgTxs) b2.set(doc(db, 'workspaces', orgWsId, 'transactions', tx.id), tx);
  b2.set(doc(db, 'workspaces', orgWsId, 'einvoice_index', '0301234567_00001829'), {
    id: '0301234567_00001829',
    workspace_id: orgWsId,
    tax_code: '0301234567',
    invoice_number: '00001829',
    transaction_id: orgTxs[2].id,
    created_at: now,
  });
  b2.set(doc(db, 'workspaces', orgWsId, 'recurring_rules', orgRecurring.id), orgRecurring);
  b2.set(doc(db, 'workspaces', orgWsId, 'audit_logs', orgAudit.id), orgAudit);
  await b2.commit();

  // ==============================================================
  // WORKSPACE 3: PERSONAL — Quỹ Sinh Hoạt Cá Nhân
  // ==============================================================
  const perWsId = generateId('ws');
  const perWs: Workspace = {
    id: perWsId,
    name: 'Quỹ Sinh Hoạt Cá Nhân',
    mode: 'PERSONAL',
    base_currency: 'VND',
    approval_required: false,
    default_settlement_mode: 'POOL_ONLY',
    default_rollover_mode: 'FULL_ROLLOVER',
    owner_uid: uid,
    member_uids: [uid],
    member_roles: { [uid]: 'OWNER' },
    next_server_seq: 3,
    last_claimed_member_id: '',
    archived: false,
    created_at: now,
    updated_at: now,
  };
  const pOwner: WorkspaceMember = {
    id: generateId('mem'),
    workspace_id: perWsId,
    user_id: uid,
    display_name: ownerName || 'Tôi',
    member_kind: 'REAL',
    base_role: 'OWNER',
    default_weight: 1,
    sponsored_by_member_id: '',
    sub_group_id: '',
    claim_token: '',
    status: 'ACTIVE',
    merged_into_member_id: '',
    payment_bank_bin: '970436',
    payment_account_no: '0011001932418',
    payment_account_name: (ownerName || 'PERSONAL').toUpperCase(),
    created_at: now,
  };
  const pFundLiving: Fund = {
    id: generateId('fnd'),
    workspace_id: perWsId,
    name: 'Chi tiêu Thiết yếu',
    code: 'ESS',
    budget_cap: 12000000,
    sub_group_id: '',
    is_active: true,
    created_at: now,
  };
  const pFundSave: Fund = {
    id: generateId('fnd'),
    workspace_id: perWsId,
    name: 'Quỹ Dự phòng Khẩn cấp',
    code: 'SAV',
    budget_cap: 50000000,
    sub_group_id: '',
    is_active: true,
    created_at: now,
  };
  const pAcc: PaymentAccount = {
    id: generateId('acc'),
    workspace_id: perWsId,
    name: 'Tài khoản MB Bank Cá nhân',
    account_type: 'BANK',
    bank_bin: '970422',
    bank_name: 'MB Bank',
    account_number: '0909888777',
    account_holder: (ownerName || 'PERSONAL').toUpperCase(),
    opening_balance: 25000000,
    currency: 'VND',
    created_at: now,
  };
  const pCycle: Cycle = {
    id: generateId('cyc'),
    workspace_id: perWsId,
    name: 'Tháng 11/2026',
    code: 'P1126',
    status: 'OPEN',
    settlement_mode: 'POOL_ONLY',
    rollover_mode: 'FULL_ROLLOVER',
    public_token: generateToken(16),
    privacy_masked: true,
    opening_pool_balance: 25000000,
    source_cycle_id: '',
    start_date: '2026-11-01',
    end_date: '',
    closed_at: '',
    created_at: now,
  };
  const pTx1: LedgerTransaction = {
    id: generateId('tx'),
    workspace_id: perWsId,
    cycle_id: pCycle.id,
    server_seq: 1,
    tx_type: 'CONTRIBUTION',
    status: 'APPROVED',
    title: 'Lương tháng 11',
    notes: 'Nạp ngân sách chi tiêu hàng tháng',
    payer_member_id: pOwner.id,
    fund_id: pFundLiving.id,
    to_fund_id: '',
    payment_account_id: pAcc.id,
    to_payment_account_id: '',
    original_amount: 22000000,
    original_currency: 'VND',
    exchange_rate: 1,
    base_amount: 22000000,
    split_mode: 'NONE',
    splits: [],
    parent_transaction_id: '',
    transfer_tag: '',

    system_kind: '',

    parent_tx_type: '',
    e_invoice_tax_code: '',
    e_invoice_number: '',
    receipt_filename: '',
    created_by_uid: uid,
    created_by_member_id: pOwner.id,
    approved_by_member_id: pOwner.id,
    occurred_at: '2026-11-05',
    created_at: now,
    updated_at: now,
  };
  const pTx2: LedgerTransaction = {
    id: generateId('tx'),
    workspace_id: perWsId,
    cycle_id: pCycle.id,
    server_seq: 2,
    tx_type: 'EXPENSE',
    status: 'APPROVED',
    title: 'Đi siêu thị WinMart & tiền điện nước',
    notes: '',
    payer_member_id: SYSTEM_POOL_ID,
    fund_id: pFundLiving.id,
    to_fund_id: '',
    payment_account_id: pAcc.id,
    to_payment_account_id: '',
    original_amount: 2450000,
    original_currency: 'VND',
    exchange_rate: 1,
    base_amount: 2450000,
    split_mode: 'EQUAL',
    splits: [{ member_id: pOwner.id, weight: 1, amount: 2450000 }],
    parent_transaction_id: '',
    transfer_tag: '',

    system_kind: '',

    parent_tx_type: '',
    e_invoice_tax_code: '',
    e_invoice_number: '',
    receipt_filename: '',
    created_by_uid: uid,
    created_by_member_id: pOwner.id,
    approved_by_member_id: pOwner.id,
    occurred_at: today,
    created_at: now,
    updated_at: now,
  };
  const pAudit: AuditLog = {
    id: generateId('aud'),
    workspace_id: perWsId,
    actor_uid: uid,
    actor_member_id: pOwner.id,
    actor_name: pOwner.display_name,
    action: 'SEED_WORKSPACE',
    entity_type: 'WORKSPACE',
    entity_id: perWsId,
    old_summary: '',
    new_summary: 'Khởi tạo không gian Cá nhân mẫu Quỹ Sinh Hoạt Cá Nhân',
    created_at: now,
  };

  await setDoc(doc(db, 'workspaces', perWsId), perWs);
  const b3 = writeBatch(db);
  b3.set(doc(db, 'workspaces', perWsId, 'members', pOwner.id), pOwner);
  b3.set(doc(db, 'workspaces', perWsId, 'funds', pFundLiving.id), pFundLiving);
  b3.set(doc(db, 'workspaces', perWsId, 'funds', pFundSave.id), pFundSave);
  b3.set(doc(db, 'workspaces', perWsId, 'payment_accounts', pAcc.id), pAcc);
  b3.set(doc(db, 'workspaces', perWsId, 'cycles', pCycle.id), pCycle);
  b3.set(doc(db, 'workspaces', perWsId, 'transactions', pTx1.id), pTx1);
  b3.set(doc(db, 'workspaces', perWsId, 'transactions', pTx2.id), pTx2);
  b3.set(doc(db, 'workspaces', perWsId, 'audit_logs', pAudit.id), pAudit);
  await b3.commit();

  return grpWsId;
}
