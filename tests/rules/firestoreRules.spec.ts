import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';

const PROJECT_ID = 'demo-fundhub-rules';
const emulatorHost = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8089';
const [host, portStr] = emulatorHost.split(':');
const port = Number(portStr || 8089);

let testEnv: RulesTestEnvironment;

const NOW = '2026-12-01T00:00:00.000Z';

function baseWorkspaceDoc(overrides: Record<string, unknown> = {}) {
  return {
    id: 'ws_1',
    name: 'Test Group',
    mode: 'GROUP',
    base_currency: 'VND',
    approval_required: true,
    default_settlement_mode: 'POOL_ONLY',
    default_rollover_mode: 'FULL_ROLLOVER',
    owner_uid: 'uid_owner',
    member_uids: ['uid_owner', 'uid_approver', 'uid_member', 'uid_viewer'],
    member_roles: {
      uid_owner: 'OWNER',
      uid_approver: 'APPROVER',
      uid_member: 'MEMBER',
      uid_viewer: 'VIEWER',
    },
    next_server_seq: 1,
    last_claimed_member_id: '',
    archived: false,
    created_at: NOW,
    updated_at: NOW,
    ...overrides,
  };
}

function baseCycleDoc(
  status: 'OPEN' | 'SETTLING' | 'CLOSED' = 'OPEN',
  overrides: Record<string, unknown> = {},
) {
  return {
    id: 'cyc_1',
    workspace_id: 'ws_1',
    name: 'Tháng 12/2026',
    code: 'CK-202612',
    status,
    settlement_mode: 'POOL_ONLY',
    rollover_mode: 'FULL_ROLLOVER',
    public_token: 'pub_tok_123456',
    privacy_masked: false,
    opening_pool_balance: 0,
    source_cycle_id: '',
    start_date: '2026-12-01',
    end_date: '',
    closed_at: status === 'CLOSED' ? NOW : '',
    created_at: NOW,
    ...overrides,
  };
}

function baseMemberDoc(
  id: string,
  userId: string,
  baseRole: 'OWNER' | 'ADMIN' | 'APPROVER' | 'MEMBER' | 'VIEWER',
  overrides: Record<string, unknown> = {},
) {
  return {
    id,
    workspace_id: 'ws_1',
    user_id: userId,
    display_name: id,
    member_kind: 'REAL',
    base_role: baseRole,
    default_weight: 1,
    sponsored_by_member_id: '',
    sub_group_id: '',
    claim_token: '',
    status: 'ACTIVE',
    merged_into_member_id: '',
    payment_bank_bin: '',
    payment_account_no: '',
    payment_account_name: '',
    created_at: NOW,
    ...overrides,
  };
}

function baseTxDoc(overrides: Record<string, unknown> = {}) {
  return {
    id: 'tx_1',
    workspace_id: 'ws_1',
    cycle_id: 'cyc_1',
    server_seq: 1,
    tx_type: 'EXPENSE',
    status: 'APPROVED',
    title: 'Cafe team',
    notes: '',
    payer_member_id: 'SYSTEM_POOL',
    fund_id: 'f1',
    to_fund_id: '',
    payment_account_id: 'a1',
    to_payment_account_id: '',
    original_amount: 100_000,
    original_currency: 'VND',
    exchange_rate: 1,
    base_amount: 100_000,
    split_mode: 'EQUAL',
    splits: [{ member_id: 'm1', weight: 1, amount: 100_000 }],
    parent_transaction_id: '',
    transfer_tag: '',
    system_kind: '',
    parent_tx_type: '',
    e_invoice_tax_code: '',
    e_invoice_number: '',
    receipt_filename: '',
    created_by_uid: 'uid_owner',
    created_by_member_id: 'm_owner',
    approved_by_member_id: 'm_owner',
    occurred_at: '2026-12-01',
    created_at: NOW,
    updated_at: NOW,
    ...overrides,
  };
}

type Db = ReturnType<ReturnType<RulesTestEnvironment['authenticatedContext']>['firestore']>;

// Mục 13: nhật ký kiểm toán đi kèm giao dịch, cùng mã với auditLogIdFor() trong app.
function txAuditLogDoc(
  wsId: string,
  txId: string,
  event: 'post' | 'approve' | 'reject',
  actorUid: string,
  actorMemberId: string,
  overrides: Record<string, unknown> = {},
) {
  const id = `aud_${txId}_${event}`;
  return {
    id,
    workspace_id: wsId,
    actor_uid: actorUid,
    actor_member_id: actorMemberId,
    actor_name: 'Tester',
    action: event === 'post' ? 'POST_EXPENSE' : event === 'approve' ? 'APPROVE_TRANSACTION' : 'REJECT_TRANSACTION',
    entity_type: 'TRANSACTION',
    entity_id: txId,
    old_summary: '',
    new_summary: 'test',
    created_at: NOW,
    ...overrides,
  };
}

// Ghi giao dịch cùng nhật ký trong một lần, như commitLedgerEntries.
function postTxWithAudit(db: Db, txData: Record<string, unknown>) {
  const wsId = String(txData.workspace_id);
  const txId = String(txData.id);
  const batch = writeBatch(db);
  batch.set(doc(db, `workspaces/${wsId}/transactions/${txId}`), txData);
  batch.set(
    doc(db, `workspaces/${wsId}/audit_logs/aud_${txId}_post`),
    txAuditLogDoc(wsId, txId, 'post', String(txData.created_by_uid), String(txData.created_by_member_id)),
  );
  return batch.commit();
}

// Duyệt hoặc từ chối cùng nhật ký trong một lần, như reviewTransaction.
function reviewTxWithAudit(
  db: Db,
  wsId: string,
  txId: string,
  actorUid: string,
  patch: { status: 'APPROVED' | 'REJECTED'; approved_by_member_id: string; updated_at: string },
) {
  const event = patch.status === 'APPROVED' ? 'approve' : 'reject';
  const batch = writeBatch(db);
  batch.update(doc(db, `workspaces/${wsId}/transactions/${txId}`), patch);
  batch.set(
    doc(db, `workspaces/${wsId}/audit_logs/aud_${txId}_${event}`),
    txAuditLogDoc(wsId, txId, event, actorUid, patch.approved_by_member_id),
  );
  return batch.commit();
}

beforeAll(async () => {
  const rules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { host, port, rules },
  });
}, 20_000);

beforeEach(async () => {
  await testEnv.clearFirestore();
}, 20_000);

afterAll(async () => {
  await testEnv.cleanup();
}, 20_000);

describe('Firestore Security Rules invariants', { timeout: 20_000 }, () => {
  it('blocks unauthenticated and unverified-email users from workspace access', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'workspaces/ws_1'), baseWorkspaceDoc());
    });

    const unauthDb = testEnv.unauthenticatedContext().firestore();
    await assertFails(getDoc(doc(unauthDb, 'workspaces/ws_1')));

    const unverifiedDb = testEnv
      .authenticatedContext('uid_owner', { email: 'owner@example.com', email_verified: false })
      .firestore();
    await assertFails(getDoc(doc(unverifiedDb, 'workspaces/ws_1')));

    const verifiedDb = testEnv
      .authenticatedContext('uid_owner', { email: 'owner@example.com', email_verified: true })
      .firestore();
    await assertSucceeds(getDoc(doc(verifiedDb, 'workspaces/ws_1')));
  });

  it('enforces VIEWER read-only restrictions and keeps member_secrets admin-only', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'workspaces/ws_1'), baseWorkspaceDoc());
      await setDoc(doc(db, 'workspaces/ws_1/members/m_owner'), baseMemberDoc('m_owner', 'uid_owner', 'OWNER'));
      await setDoc(doc(db, 'workspaces/ws_1/members/m_approver'), baseMemberDoc('m_approver', 'uid_approver', 'APPROVER'));
      await setDoc(doc(db, 'workspaces/ws_1/members/m_member'), baseMemberDoc('m_member', 'uid_member', 'MEMBER'));
      await setDoc(doc(db, 'workspaces/ws_1/members/m_viewer'), baseMemberDoc('m_viewer', 'uid_viewer', 'VIEWER'));
      await setDoc(doc(db, 'workspaces/ws_1/cycles/cyc_1'), baseCycleDoc('OPEN'));
      await setDoc(doc(db, 'workspaces/ws_1/member_secrets/m_virt'), {
        id: 'm_virt',
        workspace_id: 'ws_1',
        claim_token: 'secret_claim_token_123456',
        created_at: NOW,
      });
    });

    const ownerDb = testEnv
      .authenticatedContext('uid_owner', { email: 'owner@example.com', email_verified: true })
      .firestore();
    const memberDb = testEnv
      .authenticatedContext('uid_member', { email: 'mem@example.com', email_verified: true })
      .firestore();
    const viewerDb = testEnv
      .authenticatedContext('uid_viewer', { email: 'view@example.com', email_verified: true })
      .firestore();

    // Only OWNER/ADMIN can read member_secrets
    await assertSucceeds(getDoc(doc(ownerDb, 'workspaces/ws_1/member_secrets/m_virt')));
    await assertFails(getDoc(doc(memberDb, 'workspaces/ws_1/member_secrets/m_virt')));
    await assertFails(getDoc(doc(viewerDb, 'workspaces/ws_1/member_secrets/m_virt')));

    // VIEWER can read cycle, but cannot create transactions
    await assertSucceeds(getDoc(doc(viewerDb, 'workspaces/ws_1/cycles/cyc_1')));
    await assertFails(
      setDoc(
        doc(viewerDb, 'workspaces/ws_1/transactions/tx_viewer'),
        baseTxDoc({
          id: 'tx_viewer',
          status: 'PENDING',
          created_by_uid: 'uid_viewer',
          created_by_member_id: 'm_viewer',
        }),
      ),
    );

    // Regular MEMBER cannot self-approve a transaction when approval_required is true
    await assertFails(
      setDoc(
        doc(memberDb, 'workspaces/ws_1/transactions/tx_mem_approved'),
        baseTxDoc({
          id: 'tx_mem_approved',
          status: 'APPROVED',
          created_by_uid: 'uid_member',
          created_by_member_id: 'm_member',
        }),
      ),
    );
    await assertSucceeds(
      postTxWithAudit(
        memberDb,
        baseTxDoc({
          id: 'tx_mem_pending',
          status: 'PENDING',
          created_by_uid: 'uid_member',
          created_by_member_id: 'm_member',
          approved_by_member_id: '',
        }),
      ),
    );
  });

  it('enforces transaction immutability and blocks writes into CLOSED cycles', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(
        doc(db, 'workspaces/ws_1'),
        baseWorkspaceDoc({ mode: 'ORGANIZATION', member_uids: ['uid_owner', 'uid_approver', 'uid_member'] }),
      );
      await setDoc(doc(db, 'workspaces/ws_1/members/m_owner'), baseMemberDoc('m_owner', 'uid_owner', 'OWNER'));
      await setDoc(doc(db, 'workspaces/ws_1/members/m_approver'), baseMemberDoc('m_approver', 'uid_approver', 'APPROVER'));
      await setDoc(doc(db, 'workspaces/ws_1/members/m_member'), baseMemberDoc('m_member', 'uid_member', 'MEMBER'));
      await setDoc(doc(db, 'workspaces/ws_1/cycles/cyc_open'), {
        ...baseCycleDoc('OPEN'),
        id: 'cyc_open',
      });
      await setDoc(doc(db, 'workspaces/ws_1/cycles/cyc_closed'), {
        ...baseCycleDoc('CLOSED'),
        id: 'cyc_closed',
      });
      await setDoc(
        doc(db, 'workspaces/ws_1/transactions/tx_approved'),
        baseTxDoc({ id: 'tx_approved', cycle_id: 'cyc_open', status: 'APPROVED' }),
      );
      await setDoc(
        doc(db, 'workspaces/ws_1/transactions/tx_pending_owner'),
        baseTxDoc({
          id: 'tx_pending_owner',
          cycle_id: 'cyc_open',
          status: 'PENDING',
          created_by_uid: 'uid_owner',
          approved_by_member_id: '',
        }),
      );
    });

    const ownerDb = testEnv
      .authenticatedContext('uid_owner', { email: 'owner@example.com', email_verified: true })
      .firestore();

    // APPROVED transaction cannot be updated or deleted even by OWNER
    await assertFails(
      updateDoc(doc(ownerDb, 'workspaces/ws_1/transactions/tx_approved'), {
        base_amount: 999_000,
      }),
    );
    await assertFails(deleteDoc(doc(ownerDb, 'workspaces/ws_1/transactions/tx_approved')));

    // Cannot post transactions into CLOSED cycle
    await assertFails(
      setDoc(
        doc(ownerDb, 'workspaces/ws_1/transactions/tx_into_closed'),
        baseTxDoc({ id: 'tx_into_closed', cycle_id: 'cyc_closed', status: 'PENDING' }),
      ),
    );

    // Multi-user ORGANIZATION maker-checker: OWNER cannot approve their own PENDING transaction,
    // while another APPROVER can approve it legitimately
    await assertFails(
      updateDoc(doc(ownerDb, 'workspaces/ws_1/transactions/tx_pending_owner'), {
        status: 'APPROVED',
        approved_by_member_id: 'm_owner',
        updated_at: NOW,
      }),
    );

    const approverDb = testEnv
      .authenticatedContext('uid_approver', { email: 'approver@example.com', email_verified: true })
      .firestore();
    // Mục 13: người duyệt không phải Chủ quỹ/Quản trị viên phải ghi nhật ký cùng lần duyệt
    await assertFails(
      updateDoc(doc(approverDb, 'workspaces/ws_1/transactions/tx_pending_owner'), {
        status: 'APPROVED',
        approved_by_member_id: 'm_approver',
        updated_at: NOW,
      }),
    );
    await assertSucceeds(
      reviewTxWithAudit(approverDb, 'ws_1', 'tx_pending_owner', 'uid_approver', {
        status: 'APPROVED',
        approved_by_member_id: 'm_approver',
        updated_at: NOW,
      }),
    );
  });

  it('allows OWNER/ADMIN to create and update public_cycles and allows anonymous get only (no list)', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'workspaces/ws_1'), baseWorkspaceDoc());
      await setDoc(doc(db, 'workspaces/ws_1/cycles/cyc_1'), baseCycleDoc('SETTLING'));
    });

    const ownerDb = testEnv
      .authenticatedContext('uid_owner', { email: 'owner@example.com', email_verified: true })
      .firestore();
    const memberDb = testEnv
      .authenticatedContext('uid_member', { email: 'mem@example.com', email_verified: true })
      .firestore();
    const unauthDb = testEnv.unauthenticatedContext().firestore();

    const projection = {
      public_token: 'pub_tok_123456',
      workspace_id: 'ws_1',
      workspace_name: 'Test Group',
      workspace_mode: 'GROUP',
      cycle_id: 'cyc_1',
      cycle_name: 'Tháng 12/2026',
      cycle_code: 'CK-202612',
      cycle_status: 'SETTLING',
      base_currency: 'VND',
      privacy_masked: false,
      pool_balance: 500000,
      total_contributions: 600000,
      total_expenses: 100000,
      bank_bin: '970436',
      bank_name: 'Vietcombank',
      account_number: '1234567890',
      account_holder: 'NGUYEN VAN A',
      members_summary: [
        {
          member_id: 'm1',
          display_name: 'An',
          member_kind: 'REAL',
          default_weight: 1,
          sponsored_by_member_id: '',
          claim_token_hash: '',
          contributions_paid: 600000,
          p2p_paid: 0,
          expense_shares: 100000,
          unsettled_advances: 0,
          net_position: 500000,
          reference_code: 'CK-202612 M1',
          payment_bank_bin: '',
          payment_bank_name: '',
          payment_account_no: '',
          payment_account_name: '',
        },
      ],
      recent_transactions: [],
      settlement_transfers: [],
      updated_at: NOW,
    };

    // Regular member cannot create public_cycles
    await assertFails(setDoc(doc(memberDb, 'public_cycles/pub_tok_123456'), projection));

    // Owner can create and update public_cycles
    await assertSucceeds(setDoc(doc(ownerDb, 'public_cycles/pub_tok_123456'), projection));
    await assertSucceeds(
      setDoc(doc(ownerDb, 'public_cycles/pub_tok_123456'), {
        ...projection,
        privacy_masked: true,
        updated_at: '2026-12-02T00:00:00.000Z',
      }),
    );

    // Anonymous viewer can get by exact token
    await assertSucceeds(getDoc(doc(unauthDb, 'public_cycles/pub_tok_123456')));
  });

  it('enforces SEC-02/SEC-04/SEC-13/BIZ-04 rules for ORGANIZATION approval, splits[1..N], archived workspaces, and CLOSED privacy toggle', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(
        doc(db, 'workspaces/ws_org'),
        baseWorkspaceDoc({
          id: 'ws_org',
          mode: 'ORGANIZATION',
          member_uids: ['uid_owner', 'uid_admin', 'uid_member'],
          member_roles: {
            uid_owner: 'OWNER',
            uid_admin: 'ADMIN',
            uid_member: 'MEMBER',
          },
        }),
      );
      await setDoc(doc(db, 'workspaces/ws_org/cycles/cyc_open'), baseCycleDoc('OPEN', { id: 'cyc_open', workspace_id: 'ws_org' }));
      await setDoc(
        doc(db, 'workspaces/ws_org/cycles/cyc_closed'),
        baseCycleDoc('CLOSED', { id: 'cyc_closed', workspace_id: 'ws_org', closed_at: NOW }),
      );
      await setDoc(
        doc(db, 'workspaces/ws_arch'),
        baseWorkspaceDoc({ id: 'ws_arch', archived: true }),
      );
      await setDoc(
        doc(db, 'workspaces/ws_arch/cycles/cyc_arch'),
        baseCycleDoc('OPEN', { id: 'cyc_arch', workspace_id: 'ws_arch' }),
      );
    });

    const adminDb = testEnv
      .authenticatedContext('uid_admin', { email: 'admin@example.com', email_verified: true })
      .firestore();
    const ownerDb = testEnv
      .authenticatedContext('uid_owner', { email: 'owner@example.com', email_verified: true })
      .firestore();

    // SEC-02: ADMIN cannot disable approval_required in ORGANIZATION workspace
    await assertFails(
      updateDoc(doc(adminDb, 'workspaces/ws_org'), {
        approval_required: false,
        updated_at: NOW,
      }),
    );

    // SEC-04: splits[1].amount < 0 is rejected
    await assertFails(
      setDoc(
        doc(adminDb, 'workspaces/ws_org/transactions/tx_bad_split'),
        baseTxDoc({
          id: 'tx_bad_split',
          workspace_id: 'ws_org',
          cycle_id: 'cyc_open',
          created_by_uid: 'uid_admin',
          created_by_member_id: 'm_admin',
          approved_by_member_id: 'm_admin',
          splits: [
            { member_id: 'm1', weight: 1, amount: 0 },
            { member_id: 'm2', weight: 1, amount: -50000 },
          ],
        }),
      ),
    );

    // SEC-13: archived workspace blocks new transaction creation
    await assertFails(
      setDoc(
        doc(ownerDb, 'workspaces/ws_arch/transactions/tx_arch_1'),
        baseTxDoc({
          id: 'tx_arch_1',
          workspace_id: 'ws_arch',
          cycle_id: 'cyc_arch',
        }),
      ),
    );

    // BIZ-04: ADMIN can toggle privacy_masked on CLOSED cycle, but cannot reopen CLOSED cycle
    await assertSucceeds(
      updateDoc(doc(adminDb, 'workspaces/ws_org/cycles/cyc_closed'), {
        privacy_masked: true,
      }),
    );
    await assertFails(
      updateDoc(doc(adminDb, 'workspaces/ws_org/cycles/cyc_closed'), {
        status: 'OPEN',
      }),
    );
  });

  it('enforces append-only audit_logs & export_bundles and default-deny catch-all', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'workspaces/ws_1'), baseWorkspaceDoc());
      await setDoc(doc(db, 'workspaces/ws_1/audit_logs/log_1'), {
        id: 'log_1',
        workspace_id: 'ws_1',
        actor_uid: 'uid_owner',
        actor_member_id: 'm_owner',
        actor_name: 'Owner',
        action: 'POST_EXPENSE',
        entity_type: 'TRANSACTION',
        entity_id: 'tx_1',
        old_summary: '',
        new_summary: 'Created',
        created_at: NOW,
      });
      await setDoc(doc(db, 'workspaces/ws_1/export_bundles/exp_1'), {
        id: 'exp_1',
        workspace_id: 'ws_1',
        cycle_id: 'cyc_1',
        bundle_type: 'AUDIT_ZIP',
        filename: 'Audit.zip',
        sha256_hash: 'a'.repeat(64),
        tx_count: 1,
        total_volume: 100_000,
        created_by_name: 'Owner',
        created_at: NOW,
      });
    });

    const ownerDb = testEnv
      .authenticatedContext('uid_owner', { email: 'owner@example.com', email_verified: true })
      .firestore();

    // Attack #1 & #2: Audit log tamper & deletion blocked even for OWNER
    await assertFails(updateDoc(doc(ownerDb, 'workspaces/ws_1/audit_logs/log_1'), { action: 'EDITED' }));
    await assertFails(deleteDoc(doc(ownerDb, 'workspaces/ws_1/audit_logs/log_1')));

    // Export bundles are strictly append-only
    await assertFails(updateDoc(doc(ownerDb, 'workspaces/ws_1/export_bundles/exp_1'), { filename: 'Tampered.zip' }));
    await assertFails(deleteDoc(doc(ownerDb, 'workspaces/ws_1/export_bundles/exp_1')));

    // Default-deny catch-all rejects unknown paths
    await assertFails(getDoc(doc(ownerDb, 'unknown_col/doc1')));
    await assertFails(setDoc(doc(ownerDb, 'unknown_col/doc1'), { id: 'doc1' }));
  });

  it('enforces /users PII isolation and cross-workspace read isolation', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'users/uid_a'), {
        uid: 'uid_a',
        email: 'a@example.com',
        display_name: 'User A',
        preferred_lang: 'vi',
        created_at: NOW,
        updated_at: NOW,
      });
      await setDoc(doc(db, 'workspaces/ws_1'), baseWorkspaceDoc());
      await setDoc(doc(db, 'workspaces/ws_1/transactions/tx_1'), baseTxDoc());
    });

    const userADb = testEnv
      .authenticatedContext('uid_a', { email: 'a@example.com', email_verified: true })
      .firestore();
    const userBDb = testEnv
      .authenticatedContext('uid_b', { email: 'b@example.com', email_verified: true })
      .firestore();

    // User A can read & update own profile, but cannot delete
    await assertSucceeds(getDoc(doc(userADb, 'users/uid_a')));
    await assertSucceeds(updateDoc(doc(userADb, 'users/uid_a'), { display_name: 'User A2', updated_at: NOW }));
    await assertFails(deleteDoc(doc(userADb, 'users/uid_a')));

    // Attack #9: User B cannot read, list, or overwrite User A's profile
    await assertFails(getDoc(doc(userBDb, 'users/uid_a')));
    await assertFails(
      setDoc(doc(userBDb, 'users/uid_a'), {
        uid: 'uid_a',
        email: 'b@example.com',
        display_name: 'Hijacked',
        preferred_lang: 'vi',
        created_at: NOW,
        updated_at: NOW,
      }),
    );
    await assertFails(getDocs(collection(userADb, 'users')));

    // Attack #8: Non-member cannot read another workspace or its transactions
    await assertFails(getDoc(doc(userBDb, 'workspaces/ws_1')));
    await assertFails(getDoc(doc(userBDb, 'workspaces/ws_1/transactions/tx_1')));
  });

  it('blocks shadow field injection, ID poisoning, member overflow (>50), and owner spoofing', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'workspaces/ws_1'), baseWorkspaceDoc());
      await setDoc(doc(db, 'workspaces/ws_1/members/m_owner'), baseMemberDoc('m_owner', 'uid_owner', 'OWNER'));
      await setDoc(doc(db, 'workspaces/ws_1/cycles/cyc_1'), baseCycleDoc('OPEN'));
    });

    const ownerDb = testEnv
      .authenticatedContext('uid_owner', { email: 'owner@example.com', email_verified: true })
      .firestore();
    const attackerDb = testEnv
      .authenticatedContext('uid_attacker', { email: 'atk@example.com', email_verified: true })
      .firestore();

    // Attack #5: Shadow field injection blocked by hasOnly
    await assertFails(
      setDoc(
        doc(ownerDb, 'workspaces/ws_1/transactions/tx_shadow'),
        baseTxDoc({ id: 'tx_shadow', isAdminOverride: true }),
      ),
    );

    // Attack #6: ID poisoning (>128 chars or invalid chars)
    const longId = 'a'.repeat(129);
    await assertFails(
      setDoc(
        doc(ownerDb, `workspaces/ws_1/transactions/${longId}`),
        baseTxDoc({ id: longId }),
      ),
    );
    await assertFails(
      setDoc(
        doc(ownerDb, 'workspaces/ws_1/transactions/bad id!'),
        baseTxDoc({ id: 'bad id!' }),
      ),
    );

    // Attack #11: > 50 member_uids overflow denied
    const overflowUids = ['uid_attacker', ...Array.from({ length: 50 }, (_, i) => `u_extra_${i}`)];
    await assertFails(
      setDoc(
        doc(attackerDb, 'workspaces/ws_overflow'),
        baseWorkspaceDoc({
          id: 'ws_overflow',
          owner_uid: 'uid_attacker',
          member_uids: overflowUids,
          member_roles: { uid_attacker: 'OWNER' },
        }),
      ),
    );

    // Attack #12: Owner spoofing denied
    await assertFails(
      setDoc(
        doc(attackerDb, 'workspaces/ws_spoof'),
        baseWorkspaceDoc({
          id: 'ws_spoof',
          owner_uid: 'uid_victim',
          member_uids: ['uid_victim', 'uid_attacker'],
          member_roles: { uid_victim: 'OWNER', uid_attacker: 'ADMIN' },
        }),
      ),
    );
  });

  it('enforces anti-enumeration (no list) on public_cycles, public_bundle_hashes, and workspace_invites', async () => {
    const validSha = 'b'.repeat(64);
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'workspaces/ws_1'), baseWorkspaceDoc());
      await setDoc(doc(db, 'public_cycles/pub_tok_123456'), {
        public_token: 'pub_tok_123456',
        workspace_id: 'ws_1',
        workspace_name: 'Test Group',
        workspace_mode: 'GROUP',
        cycle_id: 'cyc_1',
        cycle_name: 'Tháng 12/2026',
        cycle_code: 'CK-202612',
        cycle_status: 'OPEN',
        base_currency: 'VND',
        privacy_masked: false,
        pool_balance: 0,
        bank_bin: '',
        bank_name: '',
        account_number: '',
        account_holder: '',
        members_summary: [],
        recent_transactions: [],
        updated_at: NOW,
      });
      await setDoc(doc(db, `public_bundle_hashes/${validSha}`), {
        sha256_hash: validSha,
        workspace_id: 'ws_1',
        workspace_name: 'Test Group',
        cycle_name: 'Tháng 12/2026',
        filename: 'Audit.zip',
        tx_count: 1,
        total_volume: 100_000,
        created_at: NOW,
      });
      await setDoc(doc(db, 'workspace_invites/join_tok_123456'), {
        join_token: 'join_tok_123456',
        workspace_id: 'ws_1',
        workspace_name: 'Test Group',
        workspace_mode: 'GROUP',
        base_currency: 'VND',
        default_role: 'MEMBER',
        inviter_name: 'Owner',
        member_count: 4,
        is_active: true,
        created_at: NOW,
        updated_at: NOW,
      });
    });

    const unauthDb = testEnv.unauthenticatedContext().firestore();
    const ownerDb = testEnv
      .authenticatedContext('uid_owner', { email: 'owner@example.com', email_verified: true })
      .firestore();

    // Attack #10: Collection listing denied on all 3 public registries
    await assertFails(getDocs(collection(unauthDb, 'public_cycles')));
    await assertFails(getDocs(collection(ownerDb, 'public_cycles')));
    await assertFails(getDocs(collection(unauthDb, 'public_bundle_hashes')));
    await assertFails(getDocs(collection(unauthDb, 'workspace_invites')));

    // Exact-ID get allowed; mutation of public_bundle_hashes denied
    await assertSucceeds(getDoc(doc(unauthDb, `public_bundle_hashes/${validSha}`)));
    await assertSucceeds(getDoc(doc(unauthDb, 'workspace_invites/join_tok_123456')));
    await assertFails(updateDoc(doc(ownerDb, `public_bundle_hashes/${validSha}`), { filename: 'Evil.zip' }));
    await assertFails(deleteDoc(doc(ownerDb, `public_bundle_hashes/${validSha}`)));
  });

  it('enforces single-use secret self-claim (Action 3) with atomic member_secrets deletion', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(
        doc(db, 'workspaces/ws_1'),
        baseWorkspaceDoc({
          member_uids: ['uid_owner'],
          member_roles: { uid_owner: 'OWNER' },
        }),
      );
      await setDoc(
        doc(db, 'workspaces/ws_1/members/m_virt'),
        baseMemberDoc('m_virt', '', 'MEMBER', {
          member_kind: 'VIRTUAL_INDIVIDUAL',
          claim_token: '',
        }),
      );
      await setDoc(doc(db, 'workspaces/ws_1/member_secrets/m_virt'), {
        id: 'm_virt',
        workspace_id: 'ws_1',
        claim_token: 'secret_claim_token_123456',
        created_at: NOW,
      });
    });

    const newDb = testEnv
      .authenticatedContext('uid_new', { email: 'new@example.com', email_verified: true })
      .firestore();

    // Attack #14a: Missing / wrong claimed_with_token denied
    const badTokenBatch = writeBatch(newDb);
    badTokenBatch.update(doc(newDb, 'workspaces/ws_1/members/m_virt'), {
      user_id: 'uid_new',
      member_kind: 'REAL',
      claim_token: '',
      claimed_with_token: 'wrong_token_999999',
    });
    badTokenBatch.delete(doc(newDb, 'workspaces/ws_1/member_secrets/m_virt'));
    badTokenBatch.update(doc(newDb, 'workspaces/ws_1'), {
      member_uids: ['uid_owner', 'uid_new'],
      'member_roles.uid_new': 'MEMBER',
      last_claimed_member_id: 'm_virt',
      updated_at: NOW,
    });
    await assertFails(badTokenBatch.commit());

    // Attack #14b: Skipping member_secrets deletion denied
    const noDeleteBatch = writeBatch(newDb);
    noDeleteBatch.update(doc(newDb, 'workspaces/ws_1/members/m_virt'), {
      user_id: 'uid_new',
      member_kind: 'REAL',
      claim_token: '',
      claimed_with_token: 'secret_claim_token_123456',
    });
    noDeleteBatch.update(doc(newDb, 'workspaces/ws_1'), {
      member_uids: ['uid_owner', 'uid_new'],
      'member_roles.uid_new': 'MEMBER',
      last_claimed_member_id: 'm_virt',
      updated_at: NOW,
    });
    await assertFails(noDeleteBatch.commit());

    // Attack #14c: Escalating claimed role to ADMIN denied
    const escalateBatch = writeBatch(newDb);
    escalateBatch.update(doc(newDb, 'workspaces/ws_1/members/m_virt'), {
      user_id: 'uid_new',
      member_kind: 'REAL',
      claim_token: '',
      claimed_with_token: 'secret_claim_token_123456',
    });
    escalateBatch.delete(doc(newDb, 'workspaces/ws_1/member_secrets/m_virt'));
    escalateBatch.update(doc(newDb, 'workspaces/ws_1'), {
      member_uids: ['uid_owner', 'uid_new'],
      'member_roles.uid_new': 'ADMIN',
      last_claimed_member_id: 'm_virt',
      updated_at: NOW,
    });
    await assertFails(escalateBatch.commit());

    // Valid atomic self-claim succeeds
    const validBatch = writeBatch(newDb);
    validBatch.update(doc(newDb, 'workspaces/ws_1/members/m_virt'), {
      user_id: 'uid_new',
      member_kind: 'REAL',
      claim_token: '',
      claimed_with_token: 'secret_claim_token_123456',
    });
    validBatch.delete(doc(newDb, 'workspaces/ws_1/member_secrets/m_virt'));
    validBatch.update(doc(newDb, 'workspaces/ws_1'), {
      member_uids: ['uid_owner', 'uid_new'],
      'member_roles.uid_new': 'MEMBER',
      last_claimed_member_id: 'm_virt',
      updated_at: NOW,
    });
    await assertSucceeds(validBatch.commit());
  });

  it('prevents email auto-link privilege escalation (Action 1c) while allowing valid self-link', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(
        doc(db, 'workspaces/ws_1'),
        baseWorkspaceDoc({
          member_uids: ['uid_owner'],
          member_roles: { uid_owner: 'OWNER' },
          member_emails: ['invited@example.com'],
        }),
      );
      await setDoc(
        doc(db, 'workspaces/ws_1/members/m_email'),
        baseMemberDoc('m_email', '', 'MEMBER', {
          member_kind: 'VIRTUAL_INDIVIDUAL',
          email: 'invited@example.com',
        }),
      );
    });

    const invitedDb = testEnv
      .authenticatedContext('uid_invited', { email: 'invited@example.com', email_verified: true })
      .firestore();

    // Attack #17a: Overwriting owner role in member_roles denied
    await assertFails(
      updateDoc(doc(invitedDb, 'workspaces/ws_1'), {
        member_uids: ['uid_owner', 'uid_invited'],
        'member_roles.uid_invited': 'MEMBER',
        'member_roles.uid_owner': 'VIEWER',
        last_claimed_member_id: 'm_email',
        updated_at: NOW,
      }),
    );

    // Attack #17b: Injecting extra UID into member_uids denied
    await assertFails(
      updateDoc(doc(invitedDb, 'workspaces/ws_1'), {
        member_uids: ['uid_owner', 'uid_invited', 'uid_ghost'],
        'member_roles.uid_invited': 'MEMBER',
        last_claimed_member_id: 'm_email',
        updated_at: NOW,
      }),
    );

    // Attack #17c: Toggling migrated_pending_claim: true denied
    await assertFails(
      updateDoc(doc(invitedDb, 'workspaces/ws_1'), {
        member_uids: ['uid_owner', 'uid_invited'],
        'member_roles.uid_invited': 'MEMBER',
        last_claimed_member_id: 'm_email',
        migrated_pending_claim: true,
        updated_at: NOW,
      }),
    );

    // Valid self-link succeeds
    await assertSucceeds(
      updateDoc(doc(invitedDb, 'workspaces/ws_1'), {
        member_uids: ['uid_owner', 'uid_invited'],
        'member_roles.uid_invited': 'MEMBER',
        last_claimed_member_id: 'm_email',
        updated_at: NOW,
      }),
    );
  });

  it('enforces contribution_requests and settlement_items RBAC (VERIFYING vs PAID)', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'workspaces/ws_1'), baseWorkspaceDoc());
      await setDoc(doc(db, 'workspaces/ws_1/members/m_owner'), baseMemberDoc('m_owner', 'uid_owner', 'OWNER'));
      await setDoc(doc(db, 'workspaces/ws_1/members/m_approver'), baseMemberDoc('m_approver', 'uid_approver', 'APPROVER'));
      await setDoc(doc(db, 'workspaces/ws_1/members/m_member'), baseMemberDoc('m_member', 'uid_member', 'MEMBER'));
      await setDoc(doc(db, 'workspaces/ws_1/contribution_requests/req_1'), {
        id: 'req_1',
        workspace_id: 'ws_1',
        cycle_id: 'cyc_1',
        member_id: 'm_member',
        fund_id: 'f1',
        kind: 'FIXED_QUOTA',
        title: 'Đóng quỹ T12',
        reference_code: 'CK202612-M1',
        expected_amount: 500_000,
        paid_amount: 0,
        prepaid_credit_applied: 0,
        opening_debt_added: 0,
        status: 'UNPAID',
        due_date: '2026-12-15',
        created_at: NOW,
      });
      await setDoc(doc(db, 'workspaces/ws_1/settlement_items/stl_1'), {
        id: 'stl_1',
        workspace_id: 'ws_1',
        cycle_id: 'cyc_1',
        from_member_id: 'm_member',
        to_member_id: 'SYSTEM_POOL',
        amount: 200_000,
        billing_mode: 'SEPARATE',
        algorithm: 'POOL_SETTLEMENT',
        status: 'PENDING',
        reference_code: 'STL-1',
        paid_at: '',
        created_at: NOW,
      });
    });

    const ownerDb = testEnv
      .authenticatedContext('uid_owner', { email: 'owner@example.com', email_verified: true })
      .firestore();
    const memberDb = testEnv
      .authenticatedContext('uid_member', { email: 'mem@example.com', email_verified: true })
      .firestore();

    // Attack #18: MEMBER cannot mark contribution_requests PAID or alter paid_amount / member_id
    await assertFails(
      updateDoc(doc(memberDb, 'workspaces/ws_1/contribution_requests/req_1'), {
        status: 'PAID',
        paid_amount: 500_000,
      }),
    );
    await assertFails(
      updateDoc(doc(memberDb, 'workspaces/ws_1/settlement_items/stl_1'), {
        status: 'PAID',
        paid_at: NOW,
      }),
    );

    const approverDb = testEnv
      .authenticatedContext('uid_approver', { email: 'appr@example.com', email_verified: true })
      .firestore();

    // Another writer cannot report "transfer sent" on someone else's request
    await assertFails(
      updateDoc(doc(approverDb, 'workspaces/ws_1/contribution_requests/req_1'), {
        status: 'VERIFYING',
      }),
    );

    // MEMBER can self-report transfer sent on their own request: UNPAID -> VERIFYING only
    await assertSucceeds(
      updateDoc(doc(memberDb, 'workspaces/ws_1/contribution_requests/req_1'), {
        status: 'VERIFYING',
      }),
    );

    // OWNER can confirm PAID on both contribution_requests and settlement_items
    await assertSucceeds(
      updateDoc(doc(ownerDb, 'workspaces/ws_1/contribution_requests/req_1'), {
        status: 'PAID',
        paid_amount: 500_000,
      }),
    );
    await assertSucceeds(
      updateDoc(doc(ownerDb, 'workspaces/ws_1/settlement_items/stl_1'), {
        status: 'PAID',
        paid_at: NOW,
      }),
    );
  });

  it('enforces einvoice_index, processed_bank_txs, sync_quarantine, and Action 4 Quick Join rules', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(
        doc(db, 'workspaces/ws_1'),
        baseWorkspaceDoc({
          member_uids: ['uid_owner', 'uid_member'],
          member_roles: { uid_owner: 'OWNER', uid_member: 'MEMBER' },
          join_token: 'join_tok_active_123',
        }),
      );
      await setDoc(doc(db, 'workspaces/ws_1/members/m_owner'), baseMemberDoc('m_owner', 'uid_owner', 'OWNER'));
      await setDoc(doc(db, 'workspaces/ws_1/members/m_member'), baseMemberDoc('m_member', 'uid_member', 'MEMBER'));
      await setDoc(doc(db, 'workspaces/ws_1/cycles/cyc_1'), baseCycleDoc('OPEN'));
      await setDoc(
        doc(db, 'workspaces/ws_1/transactions/tx_app'),
        baseTxDoc({ id: 'tx_app', status: 'APPROVED' }),
      );
      await setDoc(
        doc(db, 'workspaces/ws_1/transactions/tx_pend'),
        baseTxDoc({ id: 'tx_pend', status: 'PENDING', created_by_uid: 'uid_member', created_by_member_id: 'm_member', approved_by_member_id: '' }),
      );
      await setDoc(doc(db, 'workspaces/ws_1/einvoice_index/0100_INV1'), {
        id: '0100_INV1',
        workspace_id: 'ws_1',
        tax_code: '0100',
        invoice_number: 'INV1',
        transaction_id: 'tx_app',
        created_at: NOW,
      });
      await setDoc(doc(db, 'workspaces/ws_1/einvoice_index/0100_INV2'), {
        id: '0100_INV2',
        workspace_id: 'ws_1',
        tax_code: '0100',
        invoice_number: 'INV2',
        transaction_id: 'tx_pend',
        created_at: NOW,
      });
      await setDoc(doc(db, 'workspace_invites/join_tok_active_123'), {
        join_token: 'join_tok_active_123',
        workspace_id: 'ws_1',
        workspace_name: 'Test Group',
        workspace_mode: 'GROUP',
        base_currency: 'VND',
        default_role: 'MEMBER',
        inviter_name: 'Owner',
        member_count: 2,
        is_active: true,
        created_at: NOW,
        updated_at: NOW,
      });
      await setDoc(doc(db, 'workspaces/ws_pers'), baseWorkspaceDoc({ id: 'ws_pers', mode: 'PERSONAL', join_token: 'join_tok_pers_12345' }));
      await setDoc(doc(db, 'workspace_invites/join_tok_pers_12345'), {
        join_token: 'join_tok_pers_12345',
        workspace_id: 'ws_pers',
        workspace_name: 'Personal',
        workspace_mode: 'PERSONAL',
        base_currency: 'VND',
        default_role: 'MEMBER',
        inviter_name: 'Owner',
        member_count: 1,
        is_active: true,
        created_at: NOW,
        updated_at: NOW,
      });
    });

    const ownerDb = testEnv
      .authenticatedContext('uid_owner', { email: 'owner@example.com', email_verified: true })
      .firestore();
    const memberDb = testEnv
      .authenticatedContext('uid_member', { email: 'mem@example.com', email_verified: true })
      .firestore();
    const joinerDb = testEnv
      .authenticatedContext('uid_joiner', { email: 'joiner@example.com', email_verified: true })
      .firestore();

    // einvoice_index: create-once (no update); MEMBER cannot delete APPROVED tx lock, can delete PENDING tx lock
    await assertSucceeds(
      setDoc(doc(memberDb, 'workspaces/ws_1/einvoice_index/0100_INV3'), {
        id: '0100_INV3',
        workspace_id: 'ws_1',
        tax_code: '0100',
        invoice_number: 'INV3',
        transaction_id: 'tx_pend',
        created_at: NOW,
      }),
    );
    await assertFails(updateDoc(doc(ownerDb, 'workspaces/ws_1/einvoice_index/0100_INV1'), { invoice_number: 'INV99' }));
    await assertFails(deleteDoc(doc(ownerDb, 'workspaces/ws_1/einvoice_index/0100_INV1')));
    await assertFails(deleteDoc(doc(memberDb, 'workspaces/ws_1/einvoice_index/0100_INV1')));

    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await updateDoc(doc(db, 'workspaces/ws_1'), {
        member_uids: ['uid_owner', 'uid_member', 'uid_member2'],
        member_roles: { uid_owner: 'OWNER', uid_member: 'MEMBER', uid_member2: 'MEMBER' },
      });
      await setDoc(doc(db, 'workspaces/ws_1/members/m_member2'), baseMemberDoc('m_member2', 'uid_member2', 'MEMBER'));
    });
    const member2Db = testEnv
      .authenticatedContext('uid_member2', { email: 'mem2@example.com', email_verified: true })
      .firestore();
    await assertFails(deleteDoc(doc(member2Db, 'workspaces/ws_1/einvoice_index/0100_INV2')));
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await deleteDoc(doc(db, 'workspaces/ws_1/members/m_member2'));
      await updateDoc(doc(db, 'workspaces/ws_1'), {
        member_uids: ['uid_owner', 'uid_member'],
        member_roles: { uid_owner: 'OWNER', uid_member: 'MEMBER' },
      });
    });

    await assertSucceeds(deleteDoc(doc(memberDb, 'workspaces/ws_1/einvoice_index/0100_INV2')));

    // reversal_locks: monotonic approved_amount, total_amount <= parent.base_amount, state-bound decrease/delete
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(
        doc(db, 'workspaces/ws_1/transactions/tx_rev_parent'),
        baseTxDoc({ id: 'tx_rev_parent', status: 'APPROVED', base_amount: 100_000, original_amount: 100_000 }),
      );
      await setDoc(
        doc(db, 'workspaces/ws_1/transactions/tx_rev_parent_app'),
        baseTxDoc({ id: 'tx_rev_parent_app', status: 'APPROVED', base_amount: 100_000, original_amount: 100_000 }),
      );
      await setDoc(
        doc(db, 'workspaces/ws_1/transactions/tx_rev_parent_del'),
        baseTxDoc({ id: 'tx_rev_parent_del', status: 'APPROVED', base_amount: 100_000, original_amount: 100_000 }),
      );
      await setDoc(
        doc(db, 'workspaces/ws_1/transactions/tx_rev_child_app'),
        baseTxDoc({
          id: 'tx_rev_child_app',
          tx_type: 'REFUND',
          status: 'APPROVED',
          parent_transaction_id: 'tx_rev_parent_app',
          parent_tx_type: 'EXPENSE',
          base_amount: 100_000,
          original_amount: 100_000,
        }),
      );
      await setDoc(
        doc(db, 'workspaces/ws_1/transactions/tx_rev_child_pend'),
        baseTxDoc({
          id: 'tx_rev_child_pend',
          tx_type: 'REFUND',
          status: 'PENDING',
          parent_transaction_id: 'tx_rev_parent',
          parent_tx_type: 'EXPENSE',
          base_amount: 40_000,
          original_amount: 40_000,
          created_by_uid: 'uid_member',
          created_by_member_id: 'm_member',
          approved_by_member_id: '',
        }),
      );
      await setDoc(
        doc(db, 'workspaces/ws_1/transactions/tx_rev_child_del'),
        baseTxDoc({
          id: 'tx_rev_child_del',
          tx_type: 'REFUND',
          status: 'PENDING',
          parent_transaction_id: 'tx_rev_parent_del',
          parent_tx_type: 'EXPENSE',
          base_amount: 50_000,
          original_amount: 50_000,
          created_by_uid: 'uid_member',
          created_by_member_id: 'm_member',
          approved_by_member_id: '',
        }),
      );
      await setDoc(doc(db, 'workspaces/ws_1/reversal_locks/tx_rev_parent_app'), {
        id: 'tx_rev_parent_app',
        workspace_id: 'ws_1',
        parent_transaction_id: 'tx_rev_parent_app',
        transaction_id: 'tx_rev_child_app',
        tx_type: 'REFUND',
        total_amount: 100_000,
        approved_amount: 100_000,
        created_at: NOW,
        updated_at: NOW,
      });
      await setDoc(doc(db, 'workspaces/ws_1/reversal_locks/tx_rev_parent_del'), {
        id: 'tx_rev_parent_del',
        workspace_id: 'ws_1',
        parent_transaction_id: 'tx_rev_parent_del',
        transaction_id: 'tx_rev_child_del',
        tx_type: 'REFUND',
        total_amount: 50_000,
        approved_amount: 0,
        created_at: NOW,
        updated_at: NOW,
      });
    });

    // OWNER cannot delete a lock backed by an APPROVED child tx
    await assertFails(deleteDoc(doc(ownerDb, 'workspaces/ws_1/reversal_locks/tx_rev_parent_app')));
    // Create lock exceeding parent.base_amount fails; <= parent.base_amount succeeds
    await assertFails(
      setDoc(doc(memberDb, 'workspaces/ws_1/reversal_locks/tx_rev_parent'), {
        id: 'tx_rev_parent',
        workspace_id: 'ws_1',
        parent_transaction_id: 'tx_rev_parent',
        transaction_id: 'tx_rev_child_pend',
        tx_type: 'REFUND',
        total_amount: 120_000,
        approved_amount: 0,
        created_at: NOW,
        updated_at: NOW,
      }),
    );
    await assertSucceeds(
      setDoc(doc(memberDb, 'workspaces/ws_1/reversal_locks/tx_rev_parent'), {
        id: 'tx_rev_parent',
        workspace_id: 'ws_1',
        parent_transaction_id: 'tx_rev_parent',
        transaction_id: 'tx_rev_child_pend',
        tx_type: 'REFUND',
        total_amount: 40_000,
        approved_amount: 0,
        created_at: NOW,
        updated_at: NOW,
      }),
    );
    // Increase within cap succeeds; above parent cap fails; decreasing approved_amount fails
    await assertSucceeds(
      updateDoc(doc(ownerDb, 'workspaces/ws_1/reversal_locks/tx_rev_parent'), {
        total_amount: 70_000,
        approved_amount: 30_000,
        updated_at: NOW,
      }),
    );
    await assertFails(
      updateDoc(doc(ownerDb, 'workspaces/ws_1/reversal_locks/tx_rev_parent'), {
        total_amount: 110_000,
        updated_at: NOW,
      }),
    );
    await assertFails(
      updateDoc(doc(ownerDb, 'workspaces/ws_1/reversal_locks/tx_rev_parent'), {
        approved_amount: 10_000,
        updated_at: NOW,
      }),
    );
    // Lowering total_amount standalone without paired PENDING -> REJECTED / lower PENDING child fails
    await assertFails(
      updateDoc(doc(ownerDb, 'workspaces/ws_1/reversal_locks/tx_rev_parent'), {
        total_amount: 30_000,
        updated_at: NOW,
      }),
    );
    // Paired batch rejecting the PENDING child allows lowering total_amount or deleting lock when approved_amount == 0
    const rejectUpdateBatch = writeBatch(ownerDb);
    rejectUpdateBatch.update(doc(ownerDb, 'workspaces/ws_1/transactions/tx_rev_child_pend'), {
      status: 'REJECTED',
      approved_by_member_id: 'm_owner',
      updated_at: NOW,
    });
    rejectUpdateBatch.set(
      doc(ownerDb, 'workspaces/ws_1/audit_logs/aud_tx_rev_child_pend_reject'),
      txAuditLogDoc('ws_1', 'tx_rev_child_pend', 'reject', 'uid_owner', 'm_owner'),
    );
    rejectUpdateBatch.update(doc(ownerDb, 'workspaces/ws_1/reversal_locks/tx_rev_parent'), {
      transaction_id: 'tx_rev_child_pend',
      total_amount: 30_000,
      approved_amount: 30_000,
      updated_at: NOW,
    });
    await assertSucceeds(rejectUpdateBatch.commit());

    await assertFails(deleteDoc(doc(ownerDb, 'workspaces/ws_1/reversal_locks/tx_rev_parent_del')));
    const rejectDeleteBatch = writeBatch(ownerDb);
    rejectDeleteBatch.update(doc(ownerDb, 'workspaces/ws_1/transactions/tx_rev_child_del'), {
      status: 'REJECTED',
      approved_by_member_id: 'm_owner',
      updated_at: NOW,
    });
    rejectDeleteBatch.set(
      doc(ownerDb, 'workspaces/ws_1/audit_logs/aud_tx_rev_child_del_reject'),
      txAuditLogDoc('ws_1', 'tx_rev_child_del', 'reject', 'uid_owner', 'm_owner'),
    );
    rejectDeleteBatch.delete(doc(ownerDb, 'workspaces/ws_1/reversal_locks/tx_rev_parent_del'));
    await assertSucceeds(rejectDeleteBatch.commit());

    // processed_bank_txs: create allowed, update & delete forbidden
    await assertSucceeds(
      setDoc(doc(memberDb, 'workspaces/ws_1/processed_bank_txs/sepay_101'), {
        id: 'sepay_101',
        workspace_id: 'ws_1',
        external_tx_id: 'SEPAY-101',
        provider: 'SEPAY',
        matched_request_id: '',
        created_at: NOW,
      }),
    );
    await assertFails(updateDoc(doc(ownerDb, 'workspaces/ws_1/processed_bank_txs/sepay_101'), { matched_request_id: 'req_1' }));
    await assertFails(deleteDoc(doc(ownerDb, 'workspaces/ws_1/processed_bank_txs/sepay_101')));

    // sync_quarantine: MEMBER can create QUARANTINED, only ADMIN/OWNER can resolve status, delete forbidden
    await assertSucceeds(
      setDoc(doc(memberDb, 'workspaces/ws_1/sync_quarantine/q_1'), {
        id: 'q_1',
        workspace_id: 'ws_1',
        target_cycle_id: 'cyc_1',
        client_tx_id: 'cli_1',
        title: 'Offline lunch',
        tx_type: 'EXPENSE',
        base_amount: 50_000,
        payer_member_id: 'SYSTEM_POOL',
        fund_id: 'f1',
        payment_account_id: 'a1',
        reason: 'Cycle closed',
        status: 'QUARANTINED',
        created_at: NOW,
      }),
    );
    await assertFails(updateDoc(doc(memberDb, 'workspaces/ws_1/sync_quarantine/q_1'), { status: 'DISCARDED' }));
    await assertSucceeds(updateDoc(doc(ownerDb, 'workspaces/ws_1/sync_quarantine/q_1'), { status: 'MOVED' }));
    await assertFails(deleteDoc(doc(ownerDb, 'workspaces/ws_1/sync_quarantine/q_1')));

    // Action 4 Quick Join: blocked on PERSONAL workspace, succeeds atomically on active GROUP invite
    const badJoinBatch = writeBatch(joinerDb);
    badJoinBatch.set(
      doc(joinerDb, 'workspaces/ws_pers/members/mem_join_uid_joiner'),
      baseMemberDoc('mem_join_uid_joiner', 'uid_joiner', 'MEMBER', {
        workspace_id: 'ws_pers',
        claimed_with_token: 'join_tok_pers_12345',
      }),
    );
    badJoinBatch.update(doc(joinerDb, 'workspaces/ws_pers'), {
      member_uids: ['uid_owner', 'uid_approver', 'uid_member', 'uid_viewer', 'uid_joiner'],
      'member_roles.uid_joiner': 'MEMBER',
      last_claimed_member_id: 'mem_join_uid_joiner',
      updated_at: NOW,
    });
    await assertFails(badJoinBatch.commit());

    const goodJoinBatch = writeBatch(joinerDb);
    goodJoinBatch.set(
      doc(joinerDb, 'workspaces/ws_1/members/mem_join_uid_joiner'),
      baseMemberDoc('mem_join_uid_joiner', 'uid_joiner', 'MEMBER', {
        claimed_with_token: 'join_tok_active_123',
      }),
    );
    goodJoinBatch.update(doc(joinerDb, 'workspaces/ws_1'), {
      member_uids: ['uid_owner', 'uid_member', 'uid_joiner'],
      'member_roles.uid_joiner': 'MEMBER',
      last_claimed_member_id: 'mem_join_uid_joiner',
      updated_at: NOW,
    });
    await assertSucceeds(goodJoinBatch.commit());
  });

  it('enforces fund_permissions (VIEWER/CONTRIBUTOR/APPROVER) and PENDING draft editing (Action 2)', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'workspaces/ws_1'), baseWorkspaceDoc());
      await setDoc(doc(db, 'workspaces/ws_1/members/m_owner'), baseMemberDoc('m_owner', 'uid_owner', 'OWNER'));
      await setDoc(doc(db, 'workspaces/ws_1/members/m_member'), baseMemberDoc('m_member', 'uid_member', 'MEMBER'));
      await setDoc(doc(db, 'workspaces/ws_1/cycles/cyc_1'), baseCycleDoc('OPEN'));
      await setDoc(doc(db, 'workspaces/ws_1/fund_permissions/f_view_m_member'), {
        id: 'f_view_m_member',
        workspace_id: 'ws_1',
        fund_id: 'f_view',
        member_id: 'm_member',
        role: 'VIEWER',
        created_at: NOW,
      });
      await setDoc(doc(db, 'workspaces/ws_1/fund_permissions/f_contrib_m_member'), {
        id: 'f_contrib_m_member',
        workspace_id: 'ws_1',
        fund_id: 'f_contrib',
        member_id: 'm_member',
        role: 'CONTRIBUTOR',
        created_at: NOW,
      });
      await setDoc(doc(db, 'workspaces/ws_1/fund_permissions/f_app_m_member'), {
        id: 'f_app_m_member',
        workspace_id: 'ws_1',
        fund_id: 'f_app',
        member_id: 'm_member',
        role: 'APPROVER',
        created_at: NOW,
      });
      await setDoc(
        doc(db, 'workspaces/ws_1/transactions/tx_owner_pend'),
        baseTxDoc({
          id: 'tx_owner_pend',
          fund_id: 'f_app',
          status: 'PENDING',
          created_by_uid: 'uid_owner',
          created_by_member_id: 'm_owner',
          approved_by_member_id: '',
        }),
      );
      await setDoc(
        doc(db, 'workspaces/ws_1/transactions/tx_mem_draft'),
        baseTxDoc({
          id: 'tx_mem_draft',
          fund_id: 'f_contrib',
          status: 'PENDING',
          created_by_uid: 'uid_member',
          created_by_member_id: 'm_member',
          approved_by_member_id: '',
        }),
      );
    });

    const memberDb = testEnv
      .authenticatedContext('uid_member', { email: 'mem@example.com', email_verified: true })
      .firestore();

    // Fund VIEWER cannot post on f_view
    await assertFails(
      setDoc(
        doc(memberDb, 'workspaces/ws_1/transactions/tx_fv'),
        baseTxDoc({
          id: 'tx_fv',
          fund_id: 'f_view',
          status: 'PENDING',
          created_by_uid: 'uid_member',
          created_by_member_id: 'm_member',
          approved_by_member_id: '',
        }),
      ),
    );

    // Mục 12: thành viên thường không được ghi giao dịch "không quỹ" để đi vòng qua quyền theo quỹ
    await assertFails(
      setDoc(
        doc(memberDb, 'workspaces/ws_1/transactions/tx_nofund'),
        baseTxDoc({
          id: 'tx_nofund',
          fund_id: '',
          tx_type: 'EXPENSE',
          status: 'PENDING',
          created_by_uid: 'uid_member',
          created_by_member_id: 'm_member',
          approved_by_member_id: '',
        }),
      ),
    );

    // Fund CONTRIBUTOR can post EXPENSE on f_contrib, but cannot post ADVANCE
    await assertSucceeds(
      postTxWithAudit(
        memberDb,
        baseTxDoc({
          id: 'tx_fc_exp',
          fund_id: 'f_contrib',
          tx_type: 'EXPENSE',
          status: 'PENDING',
          created_by_uid: 'uid_member',
          created_by_member_id: 'm_member',
          approved_by_member_id: '',
        }),
      ),
    );
    await assertFails(
      setDoc(
        doc(memberDb, 'workspaces/ws_1/transactions/tx_fc_adv'),
        baseTxDoc({
          id: 'tx_fc_adv',
          fund_id: 'f_contrib',
          tx_type: 'ADVANCE',
          status: 'PENDING',
          created_by_uid: 'uid_member',
          created_by_member_id: 'm_member',
          approved_by_member_id: '',
        }),
      ),
    );

    // Fund APPROVER overrides MEMBER base role to approve PENDING tx on f_app
    await assertSucceeds(
      reviewTxWithAudit(memberDb, 'ws_1', 'tx_owner_pend', 'uid_member', {
        status: 'APPROVED',
        approved_by_member_id: 'm_member',
        updated_at: NOW,
      }),
    );

    // Action 2: Creator can edit PENDING draft title/amount, but cannot mutate server_seq
    await assertSucceeds(
      updateDoc(doc(memberDb, 'workspaces/ws_1/transactions/tx_mem_draft'), {
        title: 'Cafe team updated',
        original_amount: 120_000,
        base_amount: 120_000,
        splits: [{ member_id: 'm1', weight: 1, amount: 120_000 }],
        updated_at: NOW,
      }),
    );
    await assertFails(
      updateDoc(doc(memberDb, 'workspaces/ws_1/transactions/tx_mem_draft'), {
        server_seq: 99,
        updated_at: NOW,
      }),
    );
  });

  it('allows atomic postLedgerTransaction ("Ghi nhanh thu chi") with next_server_seq fast-path and multi-member splits', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'workspaces/ws_1'), baseWorkspaceDoc());
      await setDoc(doc(db, 'workspaces/ws_1/members/m_owner'), baseMemberDoc('m_owner', 'uid_owner', 'OWNER'));
      await setDoc(doc(db, 'workspaces/ws_1/members/m_member'), baseMemberDoc('m_member', 'uid_member', 'MEMBER'));
      await setDoc(doc(db, 'workspaces/ws_1/members/m_viewer'), baseMemberDoc('m_viewer', 'uid_viewer', 'VIEWER'));
      await setDoc(doc(db, 'workspaces/ws_1/cycles/cyc_1'), baseCycleDoc('OPEN'));
      await setDoc(doc(db, 'workspaces/ws_arch'), baseWorkspaceDoc({ id: 'ws_arch', archived: true }));
      await setDoc(doc(db, 'workspaces/ws_arch/cycles/cyc_arch'), baseCycleDoc('OPEN', { id: 'cyc_arch', workspace_id: 'ws_arch' }));
    });

    const ownerDb = testEnv
      .authenticatedContext('uid_owner', { email: 'owner@example.com', email_verified: true })
      .firestore();
    const memberDb = testEnv
      .authenticatedContext('uid_member', { email: 'mem@example.com', email_verified: true })
      .firestore();
    const viewerDb = testEnv
      .authenticatedContext('uid_viewer', { email: 'view@example.com', email_verified: true })
      .firestore();

    const sixSplits = [
      { member_id: 'm1', weight: 1, amount: 20_000 },
      { member_id: 'm2', weight: 1, amount: 20_000 },
      { member_id: 'm3', weight: 1, amount: 20_000 },
      { member_id: 'm4', weight: 1, amount: 20_000 },
      { member_id: 'm5', weight: 1, amount: 20_000 },
      { member_id: 'm6', weight: 1, amount: 20_000 },
    ];

    // OWNER succeeds with atomic APPROVED 6-split EXPENSE + next_server_seq +1
    await assertSucceeds(
      runTransaction(ownerDb, async (tx) => {
        const wsRef = doc(ownerDb, 'workspaces/ws_1');
        const wsSnap = await tx.get(wsRef);
        const seq = wsSnap.data()?.next_server_seq as number;
        tx.set(
          doc(ownerDb, 'workspaces/ws_1/transactions/tx_quick_owner'),
          baseTxDoc({
            id: 'tx_quick_owner',
            server_seq: seq,
            status: 'APPROVED',
            original_amount: 120_000,
            base_amount: 120_000,
            splits: sixSplits,
          }),
        );
        tx.update(wsRef, { next_server_seq: seq + 1, updated_at: NOW });
      }),
    );

    // MEMBER succeeds with atomic PENDING 6-split EXPENSE + next_server_seq +1
    await assertSucceeds(
      runTransaction(memberDb, async (tx) => {
        const wsRef = doc(memberDb, 'workspaces/ws_1');
        const wsSnap = await tx.get(wsRef);
        const seq = wsSnap.data()?.next_server_seq as number;
        tx.set(
          doc(memberDb, 'workspaces/ws_1/transactions/tx_quick_member'),
          baseTxDoc({
            id: 'tx_quick_member',
            server_seq: seq,
            status: 'PENDING',
            original_amount: 120_000,
            base_amount: 120_000,
            splits: sixSplits,
            created_by_uid: 'uid_member',
            created_by_member_id: 'm_member',
            approved_by_member_id: '',
          }),
        );
        tx.set(
          doc(memberDb, 'workspaces/ws_1/audit_logs/aud_tx_quick_member_post'),
          txAuditLogDoc('ws_1', 'tx_quick_member', 'post', 'uid_member', 'm_member'),
        );
        tx.update(wsRef, { next_server_seq: seq + 1, updated_at: NOW });
      }),
    );

    // VIEWER cannot increment next_server_seq or post quick transaction
    await assertFails(
      updateDoc(doc(viewerDb, 'workspaces/ws_1'), {
        next_server_seq: 4,
        updated_at: NOW,
      }),
    );

    // Jumping next_server_seq by +2 fails
    await assertFails(
      updateDoc(doc(memberDb, 'workspaces/ws_1'), {
        next_server_seq: 5,
        updated_at: NOW,
      }),
    );

    // Mutating workspace name alongside next_server_seq by non-admin fails
    await assertFails(
      updateDoc(doc(memberDb, 'workspaces/ws_1'), {
        next_server_seq: 4,
        name: 'Hijacked Group',
        updated_at: NOW,
      }),
    );

    // Posting into archived workspace fails
    await assertFails(
      updateDoc(doc(ownerDb, 'workspaces/ws_arch'), {
        next_server_seq: 2,
        updated_at: NOW,
      }),
    );
  });

  it('keeps transaction create under the 1000-expression rule budget on the heaviest paths without loosening field checks', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'workspaces/ws_1'), baseWorkspaceDoc());
      await setDoc(doc(db, 'workspaces/ws_1/members/m_owner'), baseMemberDoc('m_owner', 'uid_owner', 'OWNER'));
      await setDoc(doc(db, 'workspaces/ws_1/members/m_member'), baseMemberDoc('m_member', 'uid_member', 'MEMBER'));
      await setDoc(doc(db, 'workspaces/ws_1/cycles/cyc_1'), baseCycleDoc('OPEN'));
      await setDoc(doc(db, 'workspaces/ws_1/fund_permissions/f_contrib_m_member'), {
        id: 'f_contrib_m_member',
        workspace_id: 'ws_1',
        fund_id: 'f_contrib',
        member_id: 'm_member',
        role: 'CONTRIBUTOR',
        created_at: NOW,
      });
      await setDoc(
        doc(db, 'workspaces/ws_org'),
        baseWorkspaceDoc({
          id: 'ws_org',
          mode: 'ORGANIZATION',
          member_uids: ['uid_owner'],
          member_roles: { uid_owner: 'OWNER' },
        }),
      );
      await setDoc(doc(db, 'workspaces/ws_org/cycles/cyc_1'), baseCycleDoc('OPEN', { workspace_id: 'ws_org' }));
      await setDoc(doc(db, 'workspaces/ws_set'), baseWorkspaceDoc({ id: 'ws_set' }));
      await setDoc(doc(db, 'workspaces/ws_set/cycles/cyc_1'), baseCycleDoc('SETTLING', { workspace_id: 'ws_set' }));
    });

    const ownerDb = testEnv
      .authenticatedContext('uid_owner', { email: 'owner@example.com', email_verified: true })
      .firestore();
    const memberDb = testEnv
      .authenticatedContext('uid_member', { email: 'mem@example.com', email_verified: true })
      .firestore();

    const splits = Array.from({ length: 6 }, (_, i) => ({ member_id: `m${i + 1}`, weight: 1, amount: 20_000 }));
    const memberTx = (id: string, overrides: Record<string, unknown> = {}) =>
      baseTxDoc({
        id,
        status: 'PENDING',
        fund_id: 'f_contrib',
        original_amount: 120_000,
        base_amount: 120_000,
        splits,
        created_by_uid: 'uid_member',
        created_by_member_id: 'm_member',
        approved_by_member_id: '',
        ...overrides,
      });

    // MEMBER + fund_permissions CONTRIBUTOR lookup + 6 splits (heaviest member path).
    // Mục 13: thành viên ghi giao dịch mà không kèm nhật ký thì bị chặn.
    await assertFails(setDoc(doc(memberDb, 'workspaces/ws_1/transactions/tx_heavy_member'), memberTx('tx_heavy_member')));

    // Mục 13: giao dịch và nhật ký ghi cùng một lần vẫn nằm trong giới hạn của luật
    const heavyBatch = writeBatch(memberDb);
    heavyBatch.set(doc(memberDb, 'workspaces/ws_1/transactions/tx_heavy_audit'), memberTx('tx_heavy_audit'));
    heavyBatch.set(doc(memberDb, 'workspaces/ws_1/audit_logs/aud_tx_heavy_audit_post'), {
      id: 'aud_tx_heavy_audit_post',
      workspace_id: 'ws_1',
      actor_uid: 'uid_member',
      actor_member_id: 'm_member',
      actor_name: 'Member',
      action: 'POST_EXPENSE',
      entity_type: 'TRANSACTION',
      entity_id: 'tx_heavy_audit',
      old_summary: '',
      new_summary: '#1 Cafe team · 120000 VND (PENDING)',
      created_at: NOW,
    });
    await assertSucceeds(heavyBatch.commit());

    // OWNER in single-member ORGANIZATION posting an APPROVED governed EXPENSE with 6 splits
    await assertSucceeds(
      setDoc(
        doc(ownerDb, 'workspaces/ws_org/transactions/tx_heavy_org'),
        baseTxDoc({ id: 'tx_heavy_org', workspace_id: 'ws_org', splits, original_amount: 120_000, base_amount: 120_000 }),
      ),
    );

    // OWNER posting a CARRY_OVER_IN transfer with negative splits into a SETTLING cycle
    await assertSucceeds(
      setDoc(
        doc(ownerDb, 'workspaces/ws_set/transactions/tx_heavy_carry'),
        baseTxDoc({
          id: 'tx_heavy_carry',
          workspace_id: 'ws_set',
          tx_type: 'TRANSFER',
          transfer_tag: 'CARRY_OVER_IN',
          splits: splits.map((sp) => ({ ...sp, amount: -20_000 })),
        }),
      ),
    );

    // The trimmed checks still reject what they used to reject:
    // unknown extra key (with a known key dropped so the count stays 32)
    const { receipt_filename: _dropped, ...withoutReceipt } = memberTx('tx_bad_keys');
    await assertFails(
      setDoc(doc(memberDb, 'workspaces/ws_1/transactions/tx_bad_keys'), { ...withoutReceipt, hacked_field: 'x' }),
    );
    // split item with an extra key, or missing a key
    await assertFails(
      setDoc(
        doc(memberDb, 'workspaces/ws_1/transactions/tx_bad_split_extra'),
        memberTx('tx_bad_split_extra', { splits: [{ member_id: 'm1', weight: 1, amount: 1, note: 'x' }] }),
      ),
    );
    await assertFails(
      setDoc(
        doc(memberDb, 'workspaces/ws_1/transactions/tx_bad_split_missing'),
        memberTx('tx_bad_split_missing', { splits: [{ member_id: 'm1', weight: 1 }] }),
      ),
    );
    // id longer than 128 characters, and id that does not match the document id
    const longId = 'a'.repeat(129);
    await assertFails(setDoc(doc(memberDb, `workspaces/ws_1/transactions/${longId}`), memberTx(longId)));
    await assertFails(setDoc(doc(memberDb, 'workspaces/ws_1/transactions/tx_mismatch'), memberTx('tx_other')));

    // Heaviest valid MEMBER REFUND batch: parent_transaction_id + fund_permissions + 6 splits + audit_logs + next_server_seq increment
    let currentSeq = 1;
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      const wsSnap = await getDoc(doc(db, 'workspaces/ws_1'));
      currentSeq = Number(wsSnap.data()?.next_server_seq ?? 1);
      await setDoc(
        doc(db, 'workspaces/ws_1/transactions/tx_parent_for_refund'),
        baseTxDoc({
          id: 'tx_parent_for_refund',
          fund_id: 'f_contrib',
          original_amount: 500_000,
          base_amount: 500_000,
        }),
      );
    });
    const heavyRefundBatch = writeBatch(memberDb);
    heavyRefundBatch.set(
      doc(memberDb, 'workspaces/ws_1/transactions/tx_heavy_refund'),
      memberTx('tx_heavy_refund', {
        server_seq: currentSeq,
        tx_type: 'REFUND',
        parent_transaction_id: 'tx_parent_for_refund',
        parent_tx_type: 'EXPENSE',
      }),
    );
    heavyRefundBatch.set(
      doc(memberDb, 'workspaces/ws_1/audit_logs/aud_tx_heavy_refund_post'),
      txAuditLogDoc('ws_1', 'tx_heavy_refund', 'post', 'uid_member', 'm_member', {
        action: 'POST_REFUND',
      }),
    );
    heavyRefundBatch.update(doc(memberDb, 'workspaces/ws_1'), {
      next_server_seq: currentSeq + 1,
      updated_at: NOW,
    });
    await assertSucceeds(heavyRefundBatch.commit());
  });

  it('enforces multi-subgroup member updates (sub_group_ids) via canAdminUpdateMember and canSelfUpdateMember without member_secrets', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'workspaces/ws_1'), baseWorkspaceDoc());
      await setDoc(doc(db, 'workspaces/ws_1/members/m_owner'), baseMemberDoc('m_owner', 'uid_owner', 'OWNER'));
      await setDoc(doc(db, 'workspaces/ws_1/members/m_member'), baseMemberDoc('m_member', 'uid_member', 'MEMBER'));
    });

    const ownerDb = testEnv
      .authenticatedContext('uid_owner', { email: 'owner@example.com', email_verified: true })
      .firestore();
    const memberDb = testEnv
      .authenticatedContext('uid_member', { email: 'mem@example.com', email_verified: true })
      .firestore();

    // OWNER can create a member with multi-group tags and update existing member without member_secrets doc
    await assertSucceeds(
      setDoc(
        doc(ownerDb, 'workspaces/ws_1/members/m_tagged'),
        baseMemberDoc('m_tagged', '', 'MEMBER', {
          member_kind: 'VIRTUAL_INDIVIDUAL',
          sub_group_id: 'sg_1',
          sub_group_ids: ['sg_1', 'sg_2'],
        }),
      ),
    );
    await assertSucceeds(
      updateDoc(doc(ownerDb, 'workspaces/ws_1/members/m_member'), {
        sub_group_id: 'sg_1',
        sub_group_ids: ['sg_1', 'sg_2'],
      }),
    );

    // OWNER fails when sub_group_ids exceeds 25 items
    await assertFails(
      updateDoc(doc(ownerDb, 'workspaces/ws_1/members/m_member'), {
        sub_group_id: 'sg_0',
        sub_group_ids: Array.from({ length: 26 }, (_, i) => `sg_${i}`),
      }),
    );

    // MEMBER can update own display_name, but cannot mutate sub_group_ids or base_role
    await assertSucceeds(
      updateDoc(doc(memberDb, 'workspaces/ws_1/members/m_member'), {
        display_name: 'Member Renamed',
      }),
    );
    await assertFails(
      updateDoc(doc(memberDb, 'workspaces/ws_1/members/m_member'), {
        sub_group_id: 'sg_2',
        sub_group_ids: ['sg_2'],
      }),
    );
    await assertFails(
      updateDoc(doc(memberDb, 'workspaces/ws_1/members/m_member'), {
        base_role: 'ADMIN',
      }),
    );
  });

  it('limits receipt_backups to members writing their own Drive pointer for an existing transaction', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(
        doc(db, 'workspaces/ws_1'),
        baseWorkspaceDoc({
          member_uids: ['uid_owner', 'uid_approver', 'uid_member', 'uid_member2', 'uid_viewer'],
          member_roles: {
            uid_owner: 'OWNER',
            uid_approver: 'APPROVER',
            uid_member: 'MEMBER',
            uid_member2: 'MEMBER',
            uid_viewer: 'VIEWER',
          },
        }),
      );
      await setDoc(doc(db, 'workspaces/ws_1/cycles/cyc_1'), baseCycleDoc('OPEN'));
      await setDoc(doc(db, 'workspaces/ws_1/transactions/tx_1'), baseTxDoc({ receipt_filename: 'hoa-don.pdf' }));
    });

    const record = (uid: string, overrides: Record<string, unknown> = {}) => ({
      id: 'tx_1',
      workspace_id: 'ws_1',
      transaction_id: 'tx_1',
      drive_file_id: 'drive_file_abc',
      drive_web_url: 'https://drive.google.com/file/d/drive_file_abc/view',
      file_name: '2026-12-01_100000_Cafe-team_tx_1.pdf',
      uploaded_by_uid: uid,
      uploaded_by_name: 'Lan',
      uploaded_at: NOW,
      ...overrides,
    });
    const ctxFor = (uid: string) =>
      testEnv.authenticatedContext(uid, { email: `${uid}@example.com`, email_verified: true }).firestore();

    const memberDb = ctxFor('uid_member');
    await assertSucceeds(setDoc(doc(memberDb, 'workspaces/ws_1/receipt_backups/tx_1'), record('uid_member')));
    await assertSucceeds(getDoc(doc(ctxFor('uid_viewer'), 'workspaces/ws_1/receipt_backups/tx_1')));

    // Second MEMBER cannot overwrite uid_member's backup, while uid_member and OWNER can update it.
    await assertFails(setDoc(doc(ctxFor('uid_member2'), 'workspaces/ws_1/receipt_backups/tx_1'), record('uid_member2')));
    await assertSucceeds(
      setDoc(
        doc(memberDb, 'workspaces/ws_1/receipt_backups/tx_1'),
        record('uid_member', { file_name: 'updated-by-member.pdf' }),
      ),
    );
    await assertSucceeds(
      setDoc(
        doc(ctxFor('uid_owner'), 'workspaces/ws_1/receipt_backups/tx_1'),
        record('uid_owner', { file_name: 'updated-by-owner.pdf' }),
      ),
    );

    // Cannot claim someone else's upload, write as a viewer, point outside Google Drive, add fields, or delete.
    await assertFails(setDoc(doc(memberDb, 'workspaces/ws_1/receipt_backups/tx_1'), record('uid_owner')));
    await assertFails(
      setDoc(doc(ctxFor('uid_viewer'), 'workspaces/ws_1/receipt_backups/tx_1'), record('uid_viewer')),
    );
    await assertFails(
      setDoc(
        doc(memberDb, 'workspaces/ws_1/receipt_backups/tx_1'),
        record('uid_member', { drive_web_url: 'https://evil.example.com/x' }),
      ),
    );
    await assertFails(
      setDoc(doc(memberDb, 'workspaces/ws_1/receipt_backups/tx_1'), record('uid_member', { extra: 'x' })),
    );
    await assertFails(deleteDoc(doc(memberDb, 'workspaces/ws_1/receipt_backups/tx_1')));

    // No pointer for a transaction that does not exist, and outsiders cannot read.
    await assertFails(
      setDoc(
        doc(memberDb, 'workspaces/ws_1/receipt_backups/tx_missing'),
        record('uid_member', { id: 'tx_missing', transaction_id: 'tx_missing' }),
      ),
    );
    await assertFails(getDoc(doc(ctxFor('uid_stranger'), 'workspaces/ws_1/receipt_backups/tx_1')));
  });

  describe('money bug fixes (12/2026)', () => {
    const ownerCtx = () =>
      testEnv.authenticatedContext('uid_owner', { email: 'owner@example.com', email_verified: true }).firestore();
    const memberCtx = () =>
      testEnv.authenticatedContext('uid_member', { email: 'mem@example.com', email_verified: true }).firestore();

    async function seedApprovalOffWorkspace() {
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        const db = ctx.firestore();
        await setDoc(doc(db, 'workspaces/ws_1'), baseWorkspaceDoc({ approval_required: false }));
        await setDoc(doc(db, 'workspaces/ws_1/members/m_owner'), baseMemberDoc('m_owner', 'uid_owner', 'OWNER'));
        await setDoc(doc(db, 'workspaces/ws_1/members/m_member'), baseMemberDoc('m_member', 'uid_member', 'MEMBER'));
        await setDoc(doc(db, 'workspaces/ws_1/cycles/cyc_1'), baseCycleDoc('OPEN'));
      });
    }

    const memberTx = (id: string, overrides: Record<string, unknown> = {}) =>
      baseTxDoc({
        id,
        tx_type: 'CONTRIBUTION',
        status: 'APPROVED',
        payer_member_id: 'm_member',
        split_mode: 'NONE',
        splits: [],
        created_by_uid: 'uid_member',
        created_by_member_id: 'm_member',
        approved_by_member_id: 'm_member',
        ...overrides,
      });

    it('with approval off, a MEMBER cannot post carry-over or system entries (negative splits) but can still post normal ones', async () => {
      await seedApprovalOffWorkspace();
      const memberDb = memberCtx();
      const ownerDb = ownerCtx();

      // Normal self contribution still works when approval is off
      await assertSucceeds(postTxWithAudit(memberDb, memberTx('tx_ok')));

      // CARRY_OVER_IN with a negative split (wipes another member's debt) is denied
      await assertFails(
        setDoc(
          doc(memberDb, 'workspaces/ws_1/transactions/tx_carry'),
          memberTx('tx_carry', {
            tx_type: 'TRANSFER',
            transfer_tag: 'CARRY_OVER_IN',
            payer_member_id: 'SYSTEM_POOL',
            split_mode: 'EXACT_AMOUNT',
            splits: [{ member_id: 'm_owner', weight: 1, amount: -500_000 }],
          }),
        ),
      );
      // CARRY_OVER_OUT (money leaving the pool) is denied
      await assertFails(
        setDoc(
          doc(memberDb, 'workspaces/ws_1/transactions/tx_out'),
          memberTx('tx_out', { tx_type: 'TRANSFER', transfer_tag: 'CARRY_OVER_OUT', payer_member_id: 'SYSTEM_POOL' }),
        ),
      );
      // A plain-looking entry that claims to be a system entry is denied
      await assertFails(
        setDoc(
          doc(memberDb, 'workspaces/ws_1/transactions/tx_kind'),
          memberTx('tx_kind', { system_kind: 'SETTLEMENT_COLLECT' }),
        ),
      );
      // The owner can still post carry-over entries
      await assertSucceeds(
        setDoc(
          doc(ownerDb, 'workspaces/ws_1/transactions/tx_owner_carry'),
          baseTxDoc({
            id: 'tx_owner_carry',
            tx_type: 'TRANSFER',
            transfer_tag: 'CARRY_OVER_IN',
            system_kind: 'OVERDUE_DEBT_CLEAR',
            split_mode: 'EXACT_AMOUNT',
            splits: [{ member_id: 'm_member', weight: 1, amount: -500_000 }],
          }),
        ),
      );
      // Old 30-field shape (no system_kind / parent_tx_type) is rejected for new writes
      const { system_kind: _k, parent_tx_type: _p, ...legacyShape } = memberTx('tx_legacy');
      await assertFails(setDoc(doc(memberDb, 'workspaces/ws_1/transactions/tx_legacy'), legacyShape));
    });

    it('parent_tx_type must match the real parent transaction', async () => {
      await seedApprovalOffWorkspace();
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(
          doc(ctx.firestore(), 'workspaces/ws_1/transactions/tx_parent_exp'),
          baseTxDoc({ id: 'tx_parent_exp', tx_type: 'EXPENSE' }),
        );
      });
      const memberDb = memberCtx();
      const refund = (id: string, overrides: Record<string, unknown>) =>
        memberTx(id, { tx_type: 'REFUND', payer_member_id: 'SYSTEM_POOL', ...overrides });

      await assertSucceeds(
        postTxWithAudit(
          memberDb,
          refund('tx_refund_ok', { parent_transaction_id: 'tx_parent_exp', parent_tx_type: 'EXPENSE' }),
        ),
      );
      // Claiming the parent was a CONTRIBUTION changes how the refund is booked -> denied
      await assertFails(
        setDoc(
          doc(memberDb, 'workspaces/ws_1/transactions/tx_refund_lie'),
          refund('tx_refund_lie', { parent_transaction_id: 'tx_parent_exp', parent_tx_type: 'CONTRIBUTION' }),
        ),
      );
      // A parent type without any parent is denied
      await assertFails(
        setDoc(
          doc(memberDb, 'workspaces/ws_1/transactions/tx_refund_orphan'),
          refund('tx_refund_orphan', { parent_tx_type: 'CONTRIBUTION' }),
        ),
      );
    });

    it('allows the one-shot atomic cycle rollover for the owner, but not a late carry-out into an already closed cycle', async () => {
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        const db = ctx.firestore();
        await setDoc(doc(db, 'workspaces/ws_1'), baseWorkspaceDoc());
        await setDoc(doc(db, 'workspaces/ws_1/members/m_owner'), baseMemberDoc('m_owner', 'uid_owner', 'OWNER'));
        await setDoc(doc(db, 'workspaces/ws_1/members/m_member'), baseMemberDoc('m_member', 'uid_member', 'MEMBER'));
        await setDoc(doc(db, 'workspaces/ws_1/cycles/cyc_1'), baseCycleDoc('SETTLING'));
        await setDoc(doc(db, 'workspaces/ws_1/cycles/cyc_old'), baseCycleDoc('CLOSED', { id: 'cyc_old' }));
      });
      const ownerDb = ownerCtx();

      await assertSucceeds(
        runTransaction(ownerDb, async (tx) => {
          const wsRef = doc(ownerDb, 'workspaces/ws_1');
          const srcRef = doc(ownerDb, 'workspaces/ws_1/cycles/cyc_1');
          const nextRef = doc(ownerDb, 'workspaces/ws_1/cycles/cyc_1_next');
          const wsSnap = await tx.get(wsRef);
          await tx.get(srcRef);
          await tx.get(nextRef);
          const seq = wsSnap.data()?.next_server_seq as number;
          tx.set(
            doc(ownerDb, 'workspaces/ws_1/transactions/tx_cyc_1_rollout'),
            baseTxDoc({
              id: 'tx_cyc_1_rollout',
              server_seq: seq,
              tx_type: 'TRANSFER',
              transfer_tag: 'CARRY_OVER_OUT',
              system_kind: 'ROLLOVER_OUT',
              split_mode: 'NONE',
              splits: [],
            }),
          );
          tx.set(
            doc(ownerDb, 'workspaces/ws_1/transactions/tx_cyc_1_rollin'),
            baseTxDoc({
              id: 'tx_cyc_1_rollin',
              cycle_id: 'cyc_1_next',
              server_seq: seq,
              tx_type: 'TRANSFER',
              transfer_tag: 'CARRY_OVER_IN',
              system_kind: 'ROLLOVER_IN',
              split_mode: 'NONE',
              splits: [{ member_id: 'm_member', weight: 1, amount: -50_000 }],
            }),
          );
          tx.update(wsRef, { next_server_seq: seq + 1, updated_at: NOW });
          tx.set(nextRef, baseCycleDoc('OPEN', { id: 'cyc_1_next', source_cycle_id: 'cyc_1', opening_pool_balance: 100_000 }));
          tx.set(doc(ownerDb, 'workspaces/ws_1/overdue_debts/dbt_cyc_1_m_x'), {
            id: 'dbt_cyc_1_m_x',
            workspace_id: 'ws_1',
            source_cycle_id: 'cyc_1',
            member_id: 'm_x',
            member_name: 'X',
            amount: 20_000,
            status: 'OPEN',
            settled_at: '',
            created_at: NOW,
          });
          tx.update(srcRef, { status: 'CLOSED', closed_at: NOW, end_date: '2026-12-31' });
        }),
      );

      // A carry-out into a cycle that was already closed before this write is still denied
      await assertFails(
        setDoc(
          doc(ownerDb, 'workspaces/ws_1/transactions/tx_late_rollout'),
          baseTxDoc({
            id: 'tx_late_rollout',
            cycle_id: 'cyc_old',
            tx_type: 'TRANSFER',
            transfer_tag: 'CARRY_OVER_OUT',
            system_kind: 'ROLLOVER_OUT',
            split_mode: 'NONE',
            splits: [],
          }),
        ),
      );
    });

    it('still lets the author edit an old pending transaction saved before the new fields existed', async () => {
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        const db = ctx.firestore();
        await setDoc(doc(db, 'workspaces/ws_1'), baseWorkspaceDoc());
        await setDoc(doc(db, 'workspaces/ws_1/members/m_member'), baseMemberDoc('m_member', 'uid_member', 'MEMBER'));
        await setDoc(doc(db, 'workspaces/ws_1/cycles/cyc_1'), baseCycleDoc('OPEN'));
        const { system_kind: _k, parent_tx_type: _p, ...legacyPending } = memberTx('tx_old_pending', {
          tx_type: 'EXPENSE',
          status: 'PENDING',
          approved_by_member_id: '',
          split_mode: 'EQUAL',
          splits: [{ member_id: 'm_member', weight: 1, amount: 100_000 }],
        });
        await setDoc(doc(db, 'workspaces/ws_1/transactions/tx_old_pending'), legacyPending);
      });
      const memberDb = memberCtx();
      await assertSucceeds(
        updateDoc(doc(memberDb, 'workspaces/ws_1/transactions/tx_old_pending'), { title: 'Cafe sửa', updated_at: NOW }),
      );
      // ...but cannot sneak a system kind onto it
      await assertFails(
        updateDoc(doc(memberDb, 'workspaces/ws_1/transactions/tx_old_pending'), {
          system_kind: 'OVERDUE_DEBT_CLEAR',
          updated_at: NOW,
        }),
      );
    });
  });

  describe('audit log required with each transaction (item 13)', () => {
    async function seed() {
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        const db = ctx.firestore();
        await setDoc(
          doc(db, 'workspaces/ws_1'),
          baseWorkspaceDoc({
            member_uids: ['uid_owner', 'uid_member', 'uid_approver'],
            member_roles: { uid_owner: 'OWNER', uid_member: 'MEMBER', uid_approver: 'APPROVER' },
          }),
        );
        await setDoc(doc(db, 'workspaces/ws_1/members/m_owner'), baseMemberDoc('m_owner', 'uid_owner', 'OWNER'));
        await setDoc(doc(db, 'workspaces/ws_1/members/m_member'), baseMemberDoc('m_member', 'uid_member', 'MEMBER'));
        await setDoc(
          doc(db, 'workspaces/ws_1/members/m_approver'),
          baseMemberDoc('m_approver', 'uid_approver', 'APPROVER'),
        );
        await setDoc(doc(db, 'workspaces/ws_1/cycles/cyc_1'), baseCycleDoc('OPEN'));
        for (const id of ['tx_wait_a', 'tx_wait_b', 'tx_wait_c']) {
          await setDoc(
            doc(db, `workspaces/ws_1/transactions/${id}`),
            baseTxDoc({
              id,
              status: 'PENDING',
              created_by_uid: 'uid_member',
              created_by_member_id: 'm_member',
              approved_by_member_id: '',
            }),
          );
        }
      });
    }
    const ctx = (uid: string, email: string) =>
      testEnv.authenticatedContext(uid, { email, email_verified: true }).firestore();
    const memberTx = (id: string) =>
      baseTxDoc({
        id,
        status: 'PENDING',
        created_by_uid: 'uid_member',
        created_by_member_id: 'm_member',
        approved_by_member_id: '',
      });

    it('a member cannot save a transaction without its audit log, and the log must point to that transaction', async () => {
      await seed();
      const memberDb = ctx('uid_member', 'mem@example.com');

      await assertFails(setDoc(doc(memberDb, 'workspaces/ws_1/transactions/tx_m1'), memberTx('tx_m1')));
      await assertSucceeds(postTxWithAudit(memberDb, memberTx('tx_m1')));

      // A log written under another transaction's name does not count
      const wrongLog = writeBatch(memberDb);
      wrongLog.set(doc(memberDb, 'workspaces/ws_1/transactions/tx_m2'), memberTx('tx_m2'));
      wrongLog.set(
        doc(memberDb, 'workspaces/ws_1/audit_logs/aud_tx_m2_post'),
        txAuditLogDoc('ws_1', 'tx_m2', 'post', 'uid_member', 'm_member', { entity_id: 'tx_other' }),
      );
      await assertFails(wrongLog.commit());

      // A log for a different event does not count either
      const wrongEvent = writeBatch(memberDb);
      wrongEvent.set(doc(memberDb, 'workspaces/ws_1/transactions/tx_m3'), memberTx('tx_m3'));
      wrongEvent.set(
        doc(memberDb, 'workspaces/ws_1/audit_logs/aud_tx_m3_approve'),
        txAuditLogDoc('ws_1', 'tx_m3', 'approve', 'uid_member', 'm_member'),
      );
      await assertFails(wrongEvent.commit());

      // Ordinary logs with random ids still work
      await assertSucceeds(
        setDoc(
          doc(memberDb, 'workspaces/ws_1/audit_logs/aud_Ab3dEf7Hj9'),
          txAuditLogDoc('ws_1', 'tx_m1', 'post', 'uid_member', 'm_member', { id: 'aud_Ab3dEf7Hj9' }),
        ),
      );
    });

    it('an approver must log each approval or rejection; the owner and admins are not held to it', async () => {
      await seed();
      const approverDb = ctx('uid_approver', 'approver@example.com');
      const ownerDb = ctx('uid_owner', 'owner@example.com');
      const approve = { status: 'APPROVED' as const, approved_by_member_id: 'm_approver', updated_at: NOW };
      const reject = { status: 'REJECTED' as const, approved_by_member_id: 'm_approver', updated_at: NOW };

      await assertFails(updateDoc(doc(approverDb, 'workspaces/ws_1/transactions/tx_wait_a'), approve));
      await assertSucceeds(reviewTxWithAudit(approverDb, 'ws_1', 'tx_wait_a', 'uid_approver', approve));

      await assertFails(updateDoc(doc(approverDb, 'workspaces/ws_1/transactions/tx_wait_b'), reject));
      // An approval log does not cover a rejection
      const mismatch = writeBatch(approverDb);
      mismatch.update(doc(approverDb, 'workspaces/ws_1/transactions/tx_wait_b'), reject);
      mismatch.set(
        doc(approverDb, 'workspaces/ws_1/audit_logs/aud_tx_wait_b_approve'),
        txAuditLogDoc('ws_1', 'tx_wait_b', 'approve', 'uid_approver', 'm_approver'),
      );
      await assertFails(mismatch.commit());
      await assertSucceeds(reviewTxWithAudit(approverDb, 'ws_1', 'tx_wait_b', 'uid_approver', reject));

      // Owner bulk paths (import, cycle rollover) write many entries at once and keep working without a log
      await assertSucceeds(
        updateDoc(doc(ownerDb, 'workspaces/ws_1/transactions/tx_wait_c'), {
          status: 'APPROVED',
          approved_by_member_id: 'm_owner',
          updated_at: NOW,
        }),
      );
      await assertSucceeds(setDoc(doc(ownerDb, 'workspaces/ws_1/transactions/tx_owner_plain'), baseTxDoc({ id: 'tx_owner_plain' })));
    });
  });

  describe('AI question counter (/ai_usage)', () => {
    const userDb = (uid = 'uid_ai') =>
      testEnv.authenticatedContext(uid, { email: `${uid}@example.com`, email_verified: true }).firestore();
    const nowDay = () => Math.floor(Date.now() / 86_400_000);
    const nowMinute = () => Math.floor(Date.now() / 60_000);
    const counter = (dayCount: number, minuteCount: number, overrides: Record<string, unknown> = {}) => ({
      day_index: nowDay(),
      day_count: dayCount,
      minute_index: nowMinute(),
      minute_count: minuteCount,
      updated_at: serverTimestamp(),
      ...overrides,
    });

    it('lets a user start and raise only their own counter, one question at a time', async () => {
      const db = userDb();
      await assertFails(setDoc(doc(db, 'ai_usage/uid_ai'), counter(0, 0)));
      await assertFails(setDoc(doc(db, 'ai_usage/uid_ai'), counter(5, 1)));
      await assertFails(setDoc(doc(userDb('uid_other'), 'ai_usage/uid_ai'), counter(1, 1)));
      await assertSucceeds(setDoc(doc(db, 'ai_usage/uid_ai'), counter(1, 1)));
      await assertSucceeds(getDoc(doc(db, 'ai_usage/uid_ai')));
      await assertFails(getDoc(doc(userDb('uid_other'), 'ai_usage/uid_ai')));
      await assertSucceeds(setDoc(doc(db, 'ai_usage/uid_ai'), counter(2, 2)));
      // Không được đặt lại, giảm, nhảy cóc hay xoá bộ đếm.
      await assertFails(setDoc(doc(db, 'ai_usage/uid_ai'), counter(1, 1)));
      await assertFails(setDoc(doc(db, 'ai_usage/uid_ai'), counter(4, 3)));
      await assertFails(setDoc(doc(db, 'ai_usage/uid_ai'), counter(3, 3, { day_index: nowDay() - 5 })));
      await assertFails(setDoc(doc(db, 'ai_usage/uid_ai'), counter(3, 3, { updated_at: NOW })));
      await assertFails(setDoc(doc(db, 'ai_usage/uid_ai'), counter(3, 3, { extra: true })));
      await assertFails(deleteDoc(doc(db, 'ai_usage/uid_ai')));
      await assertSucceeds(setDoc(doc(db, 'ai_usage/uid_ai'), counter(3, 3)));
    });

    it('allows a fresh day to restart at 1 but not jumping far ahead to dodge the limit', async () => {
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), 'ai_usage/uid_ai'), {
          day_index: nowDay() - 1,
          day_count: 25,
          minute_index: nowMinute() - 2,
          minute_count: 6,
          updated_at: NOW,
        });
      });
      const db = userDb();
      await assertFails(setDoc(doc(db, 'ai_usage/uid_ai'), counter(1, 1, { day_index: nowDay() + 5 })));
      await assertFails(setDoc(doc(db, 'ai_usage/uid_ai'), counter(1, 1, { minute_index: nowMinute() + 5 })));
      await assertSucceeds(setDoc(doc(db, 'ai_usage/uid_ai'), counter(1, 1)));
    });

    it('lets system admins read every counter (for /ghost) but never change one', async () => {
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), 'system_admins/uid_ghost'), { active: true });
        await setDoc(doc(ctx.firestore(), 'ai_usage/uid_ai'), {
          day_index: nowDay(),
          day_count: 3,
          minute_index: nowMinute(),
          minute_count: 1,
          updated_at: NOW,
        });
      });
      const adminDb = userDb('uid_ghost');
      await assertSucceeds(getDocs(collection(adminDb, 'ai_usage')));
      await assertSucceeds(getDoc(doc(adminDb, 'ai_usage/uid_ai')));
      await assertFails(setDoc(doc(adminDb, 'ai_usage/uid_ai'), counter(4, 2)));
      await assertFails(deleteDoc(doc(adminDb, 'ai_usage/uid_ai')));

      const userOnly = userDb('uid_plain');
      await assertFails(getDocs(collection(userOnly, 'ai_usage')));
      await assertFails(getDoc(doc(userOnly, 'ai_usage/uid_ai')));
    });
  });

  describe('system_stats (số liệu sử dụng mỗi ngày)', () => {
    it('lets only system admins read daily numbers, and nobody writes them from the app', async () => {
      const stats = { date: '2026-12-10', users_total: 12, computed_at: NOW, source: 'cron' };
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), 'system_admins/uid_ghost'), { active: true });
        await setDoc(doc(ctx.firestore(), 'system_stats/2026-12-10'), stats);
      });
      const adminDb = testEnv.authenticatedContext('uid_ghost', { email: 'uid_ghost@example.com', email_verified: true }).firestore();
      await assertSucceeds(getDocs(collection(adminDb, 'system_stats')));
      await assertSucceeds(getDoc(doc(adminDb, 'system_stats/2026-12-10')));
      await assertFails(setDoc(doc(adminDb, 'system_stats/2026-12-11'), { ...stats, date: '2026-12-11' }));
      await assertFails(deleteDoc(doc(adminDb, 'system_stats/2026-12-10')));

      const userOnly = testEnv.authenticatedContext('uid_plain', { email: 'uid_plain@example.com', email_verified: true }).firestore();
      await assertFails(getDocs(collection(userOnly, 'system_stats')));
      await assertFails(getDoc(doc(userOnly, 'system_stats/2026-12-10')));
      await assertFails(setDoc(doc(userOnly, 'system_stats/2026-12-11'), stats));
    });
  });

  describe('khóa chia sẻ và khóa tài khoản (tính năng G)', () => {
    const userCtx = (uid: string) =>
      testEnv.authenticatedContext(uid, { email: `${uid}@example.com`, email_verified: true }).firestore();
    const projection = {
      public_token: 'pub_tok_lock_1234',
      workspace_id: 'ws_1',
      workspace_name: 'Test Group',
      workspace_mode: 'GROUP',
      cycle_id: 'cyc_1',
      cycle_name: 'Tháng 12/2026',
      cycle_code: 'CK-202612',
      cycle_status: 'SETTLING',
      base_currency: 'VND',
      privacy_masked: true,
      pool_balance: 0,
      total_contributions: 0,
      total_expenses: 0,
      bank_bin: '',
      bank_name: '',
      account_number: '',
      account_holder: '',
      members_summary: [],
      recent_transactions: [],
      settlement_transfers: [],
      updated_at: NOW,
    };
    const invite = (token: string, isActive: boolean) => ({
      join_token: token,
      workspace_id: 'ws_1',
      workspace_name: 'Test Group',
      workspace_mode: 'GROUP',
      base_currency: 'VND',
      default_role: 'MEMBER',
      inviter_name: 'Owner',
      member_count: 2,
      is_active: isActive,
      created_at: NOW,
      updated_at: NOW,
    });
    const seed = async (locked: boolean) => {
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        const db = ctx.firestore();
        await setDoc(doc(db, 'workspaces/ws_1'), baseWorkspaceDoc());
        await setDoc(doc(db, 'workspaces/ws_1/cycles/cyc_1'), baseCycleDoc('SETTLING'));
        await setDoc(doc(db, 'workspace_invites/join_tok_off_1234'), invite('join_tok_off_1234', false));
        await setDoc(doc(db, 'system_admins/uid_ghost'), { active: true });
        if (locked) {
          await setDoc(doc(db, 'workspace_share_locks/ws_1'), { workspace_id: 'ws_1', locked_at: NOW });
        }
      });
    };

    it('still lets the owner publish links and create invites when sharing is not locked', async () => {
      await seed(false);
      const owner = userCtx('uid_owner');
      await assertSucceeds(setDoc(doc(owner, 'public_cycles/pub_tok_lock_1234'), projection));
      // Cùng một lần ghi như khi app tạo mã QR mời: lời mời mới + gắn mã vào quỹ.
      const batch = writeBatch(owner);
      batch.set(doc(owner, 'workspace_invites/join_tok_new_1234'), invite('join_tok_new_1234', true));
      batch.update(doc(owner, 'workspaces/ws_1'), { join_token: 'join_tok_new_1234', updated_at: NOW });
      await assertSucceeds(batch.commit());
      await assertSucceeds(updateDoc(doc(owner, 'workspace_invites/join_tok_off_1234'), { is_active: true }));
    });

    it('blocks new public links and turning invites back on while sharing is locked', async () => {
      await seed(true);
      const owner = userCtx('uid_owner');
      await assertFails(setDoc(doc(owner, 'public_cycles/pub_tok_lock_1234'), projection));
      await assertFails(
        setDoc(doc(owner, 'workspace_invites/join_tok_new_1234'), invite('join_tok_new_1234', true)),
      );
      await assertFails(updateDoc(doc(owner, 'workspace_invites/join_tok_off_1234'), { is_active: true }));
      // Sửa lời mời đang tắt (tên quỹ, số người) vẫn được.
      await assertSucceeds(
        updateDoc(doc(owner, 'workspace_invites/join_tok_off_1234'), { member_count: 3, updated_at: NOW }),
      );
      // Chủ quỹ đọc được dấu khóa để app báo rõ; thành viên thường và người lạ thì không.
      await assertSucceeds(getDoc(doc(owner, 'workspace_share_locks/ws_1')));
      await assertFails(getDoc(doc(userCtx('uid_member'), 'workspace_share_locks/ws_1')));
      await assertFails(getDoc(doc(userCtx('uid_stranger'), 'workspace_share_locks/ws_1')));
      // Không ai tự gỡ dấu khóa từ app.
      await assertFails(deleteDoc(doc(owner, 'workspace_share_locks/ws_1')));
      await assertFails(deleteDoc(doc(userCtx('uid_ghost'), 'workspace_share_locks/ws_1')));
    });

    it('keeps lock records (reason, note) for admins only and writable only by the server', async () => {
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), 'moderation_locks/lock_1'), {
          target_type: 'user', target_id: 'uid_bad', reason: 'SPAM_INVITES', note: 'x', active: true,
        });
        await setDoc(doc(ctx.firestore(), 'system_admins/uid_ghost'), { active: true });
      });
      await assertFails(getDoc(doc(userCtx('uid_bad'), 'moderation_locks/lock_1')));
      await assertFails(getDocs(collection(userCtx('uid_bad'), 'moderation_locks')));
      await assertSucceeds(getDoc(doc(userCtx('uid_ghost'), 'moderation_locks/lock_1')));
      await assertFails(
        setDoc(doc(userCtx('uid_ghost'), 'moderation_locks/lock_2'), { target_type: 'user', target_id: 'u' }),
      );
    });

    it('splits public system_config/global from admin-only system_config/ai_access', async () => {
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), 'system_admins/uid_ghost'), { active: true });
      });
      const admin = userCtx('uid_ghost');
      const regularUser = userCtx('uid_regular');
      const config = {
        ai_enabled: true,
        ai_daily_limit: 25,
        ai_rpm_limit: 6,
        ai_primary_model: '',
        banner_enabled: false,
        banner_text_vi: '',
        banner_text_en: '',
        banner_tone: 'info',
        updated_at: NOW,
        updated_by_uid: 'uid_ghost',
      };
      const globalRef = doc(admin, 'system_config/global');
      await assertSucceeds(setDoc(globalRef, config));
      await assertSucceeds(
        setDoc(globalRef, { ...config, support_email: 'help@example.com' }),
      );
      await assertSucceeds(getDoc(doc(regularUser, 'system_config/global')));
      await assertFails(setDoc(globalRef, { ...config, support_email: 42 }));
      await assertFails(setDoc(globalRef, { ...config, ai_vip_uids: [] }));
      await assertFails(setDoc(globalRef, { ...config, ai_blocked_uids: ['uid_bad'] }));
      await assertFails(setDoc(globalRef, { ...config, something_else: true }));

      const aiAccessRef = doc(admin, 'system_config/ai_access');
      await assertSucceeds(
        setDoc(aiAccessRef, {
          ai_vip_uids: ['uid_vip'],
          ai_blocked_uids: ['uid_bad'],
          updated_at: NOW,
          updated_by_uid: 'uid_ghost',
        }),
      );
      await assertSucceeds(getDoc(aiAccessRef));
      await assertFails(getDoc(doc(regularUser, 'system_config/ai_access')));
      await assertFails(
        setDoc(doc(regularUser, 'system_config/ai_access'), {
          ai_vip_uids: ['uid_regular'],
          ai_blocked_uids: [],
          updated_at: NOW,
          updated_by_uid: 'uid_regular',
        }),
      );
      await assertFails(setDoc(aiAccessRef, { ai_blocked_uids: 'uid_bad' }));
    });
  });

  describe('support_codes (mã hỗ trợ)', () => {
    const userCtx = (uid: string) =>
      testEnv.authenticatedContext(uid, { email: `${uid}@example.com`, email_verified: true }).firestore();
    const inHours = (hours: number) => Timestamp.fromMillis(Date.now() + hours * 3_600_000);
    const validCode = (uid: string, overrides: Record<string, unknown> = {}) => ({
      code: 'K7Q2MX',
      uid,
      created_at: serverTimestamp(),
      expires_at: inHours(24),
      ...overrides,
    });

    it('lets a person create, read, replace and cancel only their own code', async () => {
      const lan = userCtx('uid_lan');
      await assertSucceeds(setDoc(doc(lan, 'support_codes/uid_lan'), validCode('uid_lan')));
      await assertSucceeds(getDoc(doc(lan, 'support_codes/uid_lan')));
      await assertSucceeds(setDoc(doc(lan, 'support_codes/uid_lan'), validCode('uid_lan', { code: 'ABCDEF' })));
      await assertSucceeds(deleteDoc(doc(lan, 'support_codes/uid_lan')));
    });

    it('blocks other people, listing, and searching by code', async () => {
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), 'support_codes/uid_lan'), {
          code: 'K7Q2MX', uid: 'uid_lan', created_at: Timestamp.now(), expires_at: inHours(24),
        });
        await setDoc(doc(ctx.firestore(), 'system_admins/uid_ghost'), { active: true });
      });
      const other = userCtx('uid_other');
      await assertFails(getDoc(doc(other, 'support_codes/uid_lan')));
      await assertFails(deleteDoc(doc(other, 'support_codes/uid_lan')));
      await assertFails(setDoc(doc(other, 'support_codes/uid_lan'), validCode('uid_lan')));
      await assertFails(getDocs(collection(other, 'support_codes')));
      // Kể cả quản trị viên cũng không liệt kê mã từ app; chỉ cổng quản trị tra được.
      await assertFails(getDocs(collection(userCtx('uid_ghost'), 'support_codes')));
      await assertFails(getDoc(doc(testEnv.unauthenticatedContext().firestore(), 'support_codes/uid_lan')));
    });

    it('rejects codes with the wrong shape, extra fields or a long expiry', async () => {
      const lan = userCtx('uid_lan');
      const ref = doc(lan, 'support_codes/uid_lan');
      await assertFails(setDoc(ref, validCode('uid_lan', { code: 'K7Q2M0' })));
      await assertFails(setDoc(ref, validCode('uid_lan', { code: 'k7q2mx' })));
      await assertFails(setDoc(ref, validCode('uid_lan', { code: 'K7Q2MXY' })));
      await assertFails(setDoc(ref, validCode('uid_other')));
      await assertFails(setDoc(ref, validCode('uid_lan', { email: 'lan@example.com' })));
      await assertFails(setDoc(ref, validCode('uid_lan', { expires_at: inHours(26) })));
      await assertFails(setDoc(ref, validCode('uid_lan', { expires_at: inHours(-1) })));
      await assertFails(setDoc(ref, validCode('uid_lan', { created_at: inHours(-48) })));
    });
  });

  describe('push_devices, push_sends, push_daily (thông báo chung)', () => {
    const userCtx = (uid: string) =>
      testEnv.authenticatedContext(uid, { email: `${uid}@example.com`, email_verified: true }).firestore();
    const HASH = 'a'.repeat(40);
    const validDevice = (uid: string, overrides: Record<string, unknown> = {}) => ({
      uid,
      token: 'fcm-token-123',
      platform: 'web',
      lang: 'vi',
      general_opt_in: true,
      updated_at: serverTimestamp(),
      ...overrides,
    });

    it('lets a person register, update, list and remove only their own devices', async () => {
      const lan = userCtx('uid_lan');
      const ref = doc(lan, `push_devices/uid_lan_${HASH}`);
      await assertSucceeds(setDoc(ref, validDevice('uid_lan')));
      await assertSucceeds(updateDoc(ref, { general_opt_in: false, updated_at: serverTimestamp() }));
      await assertSucceeds(getDoc(ref));
      await assertSucceeds(getDocs(query(collection(lan, 'push_devices'), where('uid', '==', 'uid_lan'))));
      await assertSucceeds(deleteDoc(ref));
    });

    it('blocks other people, admins in the app, and bad device records', async () => {
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), `push_devices/uid_lan_${HASH}`), {
          ...validDevice('uid_lan'),
          updated_at: Timestamp.now(),
        });
        await setDoc(doc(ctx.firestore(), 'system_admins/uid_ghost'), { active: true });
      });
      const other = userCtx('uid_other');
      await assertFails(getDoc(doc(other, `push_devices/uid_lan_${HASH}`)));
      await assertFails(deleteDoc(doc(other, `push_devices/uid_lan_${HASH}`)));
      await assertFails(getDocs(collection(other, 'push_devices')));
      await assertFails(getDocs(collection(userCtx('uid_ghost'), 'push_devices')));

      const lan = userCtx('uid_lan');
      const fresh = doc(lan, `push_devices/uid_lan_${'b'.repeat(40)}`);
      await assertFails(setDoc(doc(lan, `push_devices/uid_other_${HASH}`), validDevice('uid_lan')));
      await assertFails(setDoc(doc(lan, 'push_devices/uid_lan_short'), validDevice('uid_lan')));
      await assertFails(setDoc(fresh, validDevice('uid_other')));
      await assertFails(setDoc(fresh, validDevice('uid_lan', { platform: 'ios' })));
      await assertFails(setDoc(fresh, validDevice('uid_lan', { lang: 'fr' })));
      await assertFails(setDoc(fresh, validDevice('uid_lan', { token: '' })));
      await assertFails(setDoc(fresh, validDevice('uid_lan', { email: 'lan@example.com' })));
      await assertFails(setDoc(fresh, validDevice('uid_lan', { updated_at: Timestamp.fromMillis(0) })));
    });

    it('keeps send history admin-read-only and the daily marker closed', async () => {
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), 'system_admins/uid_ghost'), { active: true });
        await setDoc(doc(ctx.firestore(), 'push_sends/p1'), { title_vi: 'Bảo trì' });
        await setDoc(doc(ctx.firestore(), 'push_daily/2026-12-11'), { sent_by_uid: 'uid_ghost' });
      });
      const ghost = userCtx('uid_ghost');
      await assertSucceeds(getDoc(doc(ghost, 'push_sends/p1')));
      await assertFails(setDoc(doc(ghost, 'push_sends/p2'), { title_vi: 'x' }));
      await assertFails(getDoc(doc(ghost, 'push_daily/2026-12-11')));
      await assertFails(deleteDoc(doc(ghost, 'push_daily/2026-12-11')));
      await assertFails(getDoc(doc(userCtx('uid_lan'), 'push_sends/p1')));
    });
  });

  describe('daily limits on user-sent error logs and feedback', () => {
    const day = Math.floor(Date.now() / 86_400_000);
    const errorLog = (id: string, uid: string) => ({
      id,
      uid,
      source: 'Runtime',
      code: '',
      message: 'Boom',
      route: '/',
      created_at: NOW,
    });
    const feedback = (id: string, uid: string) => ({
      id,
      uid,
      category: 'BUG',
      message: 'Nút bị lỗi',
      contact: '',
      diagnostic_summary: '',
      status: 'NEW',
      admin_note: '',
      created_at: NOW,
      updated_at: NOW,
    });

    it('accepts only the caller own slot ids for today and never a slot twice', async () => {
      const db = testEnv
        .authenticatedContext('uid_member', { email: 'mem@example.com', email_verified: true })
        .firestore();
      const errId = (slot: number, d = day, uid = 'uid_member') => `err_${uid}_${d}_${slot}`;

      await assertSucceeds(setDoc(doc(db, `system_error_logs/${errId(0)}`), errorLog(errId(0), 'uid_member')));
      await assertSucceeds(setDoc(doc(db, `system_error_logs/${errId(19)}`), errorLog(errId(19), 'uid_member')));
      // Writing the same slot again is an update, which is never allowed.
      await assertFails(setDoc(doc(db, `system_error_logs/${errId(0)}`), errorLog(errId(0), 'uid_member')));
      await assertFails(setDoc(doc(db, `system_error_logs/${errId(20)}`), errorLog(errId(20), 'uid_member')));
      await assertFails(setDoc(doc(db, `system_error_logs/${errId(1, day - 5)}`), errorLog(errId(1, day - 5), 'uid_member')));
      await assertFails(
        setDoc(doc(db, `system_error_logs/${errId(1, day, 'uid_other')}`), errorLog(errId(1, day, 'uid_other'), 'uid_member')),
      );
      await assertFails(setDoc(doc(db, 'system_error_logs/err_free_id'), errorLog('err_free_id', 'uid_member')));
    });

    it('allows at most five feedback posts per person per day', async () => {
      const db = testEnv
        .authenticatedContext('uid_member', { email: 'mem@example.com', email_verified: true })
        .firestore();
      const fbId = (slot: number) => `fb_uid_member_${day}_${slot}`;
      for (let slot = 0; slot < 5; slot += 1) {
        await assertSucceeds(setDoc(doc(db, `system_feedback/${fbId(slot)}`), feedback(fbId(slot), 'uid_member')));
      }
      await assertFails(setDoc(doc(db, `system_feedback/${fbId(5)}`), feedback(fbId(5), 'uid_member')));
      await assertFails(setDoc(doc(db, `system_feedback/${fbId(0)}`), feedback(fbId(0), 'uid_member')));
      await assertFails(setDoc(doc(db, 'system_feedback/fb_random'), feedback('fb_random', 'uid_member')));
    });
  });

  describe('atomic backup restoring lifecycle', () => {
    it('allows owner to clean up restoring:true draft & subcollections while denying active workspace deletes, non-owners, and restoring:true escalation', async () => {
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        const db = ctx.firestore();
        await setDoc(doc(db, 'workspaces/ws_draft'), {
          ...baseWorkspaceDoc({
            id: 'ws_draft',
            owner_uid: 'uid_owner',
            member_uids: ['uid_owner', 'uid_admin'],
            member_roles: { uid_owner: 'OWNER', uid_admin: 'ADMIN' },
            restoring: true,
          }),
        });
        await setDoc(doc(db, 'workspaces/ws_draft/members/mem_1'), {
          id: 'mem_1',
          workspace_id: 'ws_draft',
          user_id: 'uid_owner',
          display_name: 'Owner',
          member_kind: 'REAL',
          base_role: 'OWNER',
          default_weight: 1,
          sponsored_by_member_id: '',
          sub_group_id: '',
          claim_token: '',
          status: 'ACTIVE',
          merged_into_member_id: '',
          created_at: NOW,
        });
        await setDoc(doc(db, 'workspaces/ws_draft/audit_logs/aud_1'), {
          id: 'aud_1',
          workspace_id: 'ws_draft',
          actor_uid: 'uid_owner',
          actor_member_id: 'mem_1',
          actor_name: 'Owner',
          action: 'LEGACY_IMPORT',
          entity_type: 'WORKSPACE',
          entity_id: 'ws_draft',
          old_summary: '',
          new_summary: 'test',
          created_at: NOW,
        });
        await setDoc(doc(db, 'workspaces/ws_live'), {
          ...baseWorkspaceDoc({
            id: 'ws_live',
            owner_uid: 'uid_owner',
            member_uids: ['uid_owner', 'uid_admin'],
            member_roles: { uid_owner: 'OWNER', uid_admin: 'ADMIN' },
            restoring: false,
          }),
        });
        await setDoc(doc(db, 'workspaces/ws_live/audit_logs/aud_live'), {
          id: 'aud_live',
          workspace_id: 'ws_live',
          actor_uid: 'uid_owner',
          actor_member_id: 'mem_1',
          actor_name: 'Owner',
          action: 'POST_EXPENSE',
          entity_type: 'TRANSACTION',
          entity_id: 'tx_live',
          old_summary: '',
          new_summary: 'live',
          created_at: NOW,
        });
        await setDoc(doc(db, 'workspaces/ws_live/transactions/tx_live'), baseTxDoc({ id: 'tx_live', workspace_id: 'ws_live' }));
        await setDoc(doc(db, 'workspaces/ws_legacy'), {
          ...baseWorkspaceDoc({
            id: 'ws_legacy',
            owner_uid: 'uid_owner',
            member_uids: ['uid_owner', 'uid_admin'],
            member_roles: { uid_owner: 'OWNER', uid_admin: 'ADMIN' },
          }),
        });
      });

      const ownerDb = testEnv
        .authenticatedContext('uid_owner', { email: 'owner@example.com', email_verified: true })
        .firestore();
      const adminDb = testEnv
        .authenticatedContext('uid_admin', { email: 'admin@example.com', email_verified: true })
        .firestore();
      const strangerDb = testEnv
        .authenticatedContext('uid_other', { email: 'other@example.com', email_verified: true })
        .firestore();

      // Creating a restoring:true workspace with >1 member is denied
      await assertFails(
        setDoc(
          doc(ownerDb, 'workspaces/ws_multi_draft'),
          baseWorkspaceDoc({
            id: 'ws_multi_draft',
            owner_uid: 'uid_owner',
            member_uids: ['uid_owner', 'uid_admin'],
            member_roles: { uid_owner: 'OWNER', uid_admin: 'ADMIN' },
            restoring: true,
          }),
        ),
      );

      // Owner CAN create a single-user restoring:true draft and finalize it once (true -> false)
      await assertSucceeds(
        setDoc(
          doc(ownerDb, 'workspaces/ws_new_draft'),
          baseWorkspaceDoc({
            id: 'ws_new_draft',
            owner_uid: 'uid_owner',
            member_uids: ['uid_owner'],
            member_roles: { uid_owner: 'OWNER' },
            restoring: true,
          }),
        ),
      );
      await assertSucceeds(
        updateDoc(doc(ownerDb, 'workspaces/ws_new_draft'), { restoring: false, updated_at: NOW }),
      );
      // Re-enabling restoring:true afterwards is denied
      await assertFails(
        updateDoc(doc(ownerDb, 'workspaces/ws_new_draft'), { restoring: true, updated_at: NOW }),
      );

      // Owner and ADMIN cannot flip restoring:true on active or legacy workspaces to gain delete powers
      await assertFails(
        updateDoc(doc(ownerDb, 'workspaces/ws_live'), { restoring: true, updated_at: NOW }),
      );
      await assertFails(
        updateDoc(doc(ownerDb, 'workspaces/ws_legacy'), { restoring: true, updated_at: NOW }),
      );
      await assertFails(
        updateDoc(doc(adminDb, 'workspaces/ws_live'), { restoring: true, updated_at: NOW }),
      );
      await assertFails(
        updateDoc(doc(adminDb, 'workspaces/ws_draft'), { restoring: false, updated_at: NOW }),
      );
      await assertFails(deleteDoc(doc(ownerDb, 'workspaces/ws_live/audit_logs/aud_live')));
      await assertFails(deleteDoc(doc(ownerDb, 'workspaces/ws_live/transactions/tx_live')));

      // Non-owner cannot delete restoring draft or its logs
      await assertFails(deleteDoc(doc(strangerDb, 'workspaces/ws_draft/audit_logs/aud_1')));
      await assertFails(deleteDoc(doc(strangerDb, 'workspaces/ws_draft')));

      // Owner cannot delete an active (restoring:false) workspace
      await assertFails(deleteDoc(doc(ownerDb, 'workspaces/ws_live')));

      // Owner CAN delete subcollections (including owner member & audit log) then restoring:true draft
      await assertSucceeds(deleteDoc(doc(ownerDb, 'workspaces/ws_draft/audit_logs/aud_1')));
      await assertSucceeds(deleteDoc(doc(ownerDb, 'workspaces/ws_draft/members/mem_1')));
      await assertSucceeds(deleteDoc(doc(ownerDb, 'workspaces/ws_draft')));
    });

    it('allows OWNER to post SETTLEMENT_UNDO REFUND in a SETTLING cycle while denying regular REFUND or MEMBER write', async () => {
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        const db = ctx.firestore();
        await setDoc(doc(db, 'workspaces/ws_settle_undo'), baseWorkspaceDoc({ id: 'ws_settle_undo' }));
        await setDoc(
          doc(db, 'workspaces/ws_settle_undo/cycles/cyc_settle'),
          baseCycleDoc('SETTLING', { id: 'cyc_settle', workspace_id: 'ws_settle_undo' }),
        );
        await setDoc(
          doc(db, 'workspaces/ws_settle_undo/members/m_owner'),
          baseMemberDoc('m_owner', 'uid_owner', 'OWNER', { workspace_id: 'ws_settle_undo' }),
        );
        await setDoc(
          doc(db, 'workspaces/ws_settle_undo/members/m_member'),
          baseMemberDoc('m_member', 'uid_member', 'MEMBER', { workspace_id: 'ws_settle_undo' }),
        );
        await setDoc(
          doc(db, 'workspaces/ws_settle_undo/transactions/tx_contrib_parent'),
          baseTxDoc({
            id: 'tx_contrib_parent',
            workspace_id: 'ws_settle_undo',
            cycle_id: 'cyc_settle',
            tx_type: 'CONTRIBUTION',
            payer_member_id: 'm_member',
            split_mode: 'NONE',
            splits: [],
          }),
        );
      });

      const ownerDb = testEnv
        .authenticatedContext('uid_owner', { email: 'owner@example.com', email_verified: true })
        .firestore();
      const memberDb = testEnv
        .authenticatedContext('uid_member', { email: 'mem@example.com', email_verified: true })
        .firestore();

      await assertSucceeds(
        setDoc(
          doc(ownerDb, 'workspaces/ws_settle_undo/transactions/tx_undo_1'),
          baseTxDoc({
            id: 'tx_undo_1',
            workspace_id: 'ws_settle_undo',
            cycle_id: 'cyc_settle',
            server_seq: 2,
            tx_type: 'REFUND',
            system_kind: 'SETTLEMENT_UNDO',
            parent_transaction_id: 'tx_contrib_parent',
            parent_tx_type: 'CONTRIBUTION',
            payer_member_id: 'm_member',
            split_mode: 'NONE',
            splits: [],
          }),
        ),
      );
      await assertFails(
        setDoc(
          doc(ownerDb, 'workspaces/ws_settle_undo/transactions/tx_reg_refund'),
          baseTxDoc({
            id: 'tx_reg_refund',
            workspace_id: 'ws_settle_undo',
            cycle_id: 'cyc_settle',
            server_seq: 3,
            tx_type: 'REFUND',
            system_kind: '',
            parent_transaction_id: 'tx_contrib_parent',
            parent_tx_type: 'CONTRIBUTION',
            payer_member_id: 'm_member',
            split_mode: 'NONE',
            splits: [],
          }),
        ),
      );
      await assertFails(
        postTxWithAudit(
          memberDb,
          baseTxDoc({
            id: 'tx_mem_undo',
            workspace_id: 'ws_settle_undo',
            cycle_id: 'cyc_settle',
            server_seq: 3,
            tx_type: 'REFUND',
            system_kind: 'SETTLEMENT_UNDO',
            parent_transaction_id: 'tx_contrib_parent',
            parent_tx_type: 'CONTRIBUTION',
            payer_member_id: 'm_member',
            split_mode: 'NONE',
            splits: [],
            status: 'PENDING',
            created_by_uid: 'uid_member',
            created_by_member_id: 'm_member',
            approved_by_member_id: '',
          }),
        ),
      );
    });
  });

  describe('Admin RBAC (isSuperAdmin vs SUPPORT) & extended config validators', () => {
    const userCtx = (uid: string, claims: Record<string, unknown> = {}) =>
      testEnv
        .authenticatedContext(uid, { email: `${uid}@example.com`, email_verified: true, ...claims })
        .firestore();

    const baseGlobalConfig = (updatedByUid: string, overrides: Record<string, unknown> = {}) => ({
      ai_enabled: true,
      ai_daily_limit: 25,
      ai_rpm_limit: 6,
      ai_primary_model: 'llama-3.3-70b-versatile',
      banner_enabled: false,
      banner_text_vi: '',
      banner_text_en: '',
      banner_tone: 'info',
      updated_at: NOW,
      updated_by_uid: updatedByUid,
      ...overrides,
    });

    it('lets SUPPORT read admin collections and triage feedback, while reserving config writes and deletions for SUPER_ADMIN', async () => {
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        const db = ctx.firestore();
        await setDoc(doc(db, 'system_admins/uid_support'), { active: true, role: 'SUPPORT' });
        await setDoc(doc(db, 'system_admins/uid_super_explicit'), { active: true, role: 'SUPER_ADMIN' });
        await setDoc(doc(db, 'system_admins/uid_super_legacy'), { active: true });
        await setDoc(doc(db, 'system_config/ai_access'), {
          ai_vip_uids: [],
          ai_blocked_uids: [],
          locked_account_uids: [],
          updated_at: NOW,
          updated_by_uid: 'uid_super_legacy',
        });
        await setDoc(doc(db, 'system_error_logs/err_1'), {
          id: 'err_1',
          uid: 'uid_user',
          source: 'Runtime',
          code: 'E1',
          message: 'Sample error',
          route: '/home',
          created_at: NOW,
        });
        await setDoc(doc(db, 'system_feedback/fb_1'), {
          id: 'fb_1',
          uid: 'uid_user',
          category: 'BUG',
          message: 'Button issue',
          contact: 'user@example.com',
          diagnostic_summary: '',
          status: 'NEW',
          admin_note: '',
          created_at: NOW,
          updated_at: NOW,
        });
        await setDoc(doc(db, 'system_admin_logs/adm_seed'), {
          id: 'adm_seed',
          actor_uid: 'uid_super_legacy',
          actor_email: 'super@example.com',
          action: 'SEED',
          target_type: 'system_config',
          target_id: 'global',
          summary: 'seed',
          created_at: NOW,
        });
        await setDoc(doc(db, 'public_cycles/pub_rbac_1'), {
          public_token: 'pub_rbac_1',
          workspace_id: 'ws_rbac_1',
          cycle_id: 'cyc_1',
          updated_at: NOW,
        });
        await setDoc(doc(db, 'workspace_invites/join_tok_rbac_1'), {
          join_token: 'join_tok_rbac_1',
          workspace_id: 'ws_rbac_1',
          workspace_name: 'RBAC Fund',
          workspace_mode: 'GROUP',
          base_currency: 'VND',
          default_role: 'MEMBER',
          inviter_name: 'Owner',
          member_count: 2,
          is_active: true,
          created_at: NOW,
          updated_at: NOW,
        });
        await setDoc(
          doc(db, 'workspaces/ws_migrated_rbac'),
          baseWorkspaceDoc({
            id: 'ws_migrated_rbac',
            migrated_pending_claim: true,
            member_emails: ['a@example.com'],
          }),
        );
      });

      const support = userCtx('uid_support');
      await assertSucceeds(getDoc(doc(support, 'system_config/ai_access')));
      await assertSucceeds(getDocs(collection(support, 'system_error_logs')));
      await assertSucceeds(getDocs(collection(support, 'system_feedback')));
      await assertSucceeds(getDocs(collection(support, 'system_admin_logs')));
      await assertSucceeds(
        updateDoc(doc(support, 'system_feedback/fb_1'), {
          status: 'REVIEWED',
          admin_note: 'Triaged by support',
          updated_at: NOW,
        }),
      );
      await assertSucceeds(
        setDoc(doc(support, 'system_admin_logs/adm_sup_1'), {
          id: 'adm_sup_1',
          actor_uid: 'uid_support',
          actor_email: 'uid_support@example.com',
          action: 'UPDATE_FEEDBACK',
          target_type: 'system_feedback',
          target_id: 'fb_1',
          summary: 'Reviewed',
          created_at: NOW,
        }),
      );

      // SUPPORT bị chặn ghi config và các thao tác xoá / quản trị mức cao.
      await assertFails(setDoc(doc(support, 'system_config/global'), baseGlobalConfig('uid_support')));
      await assertFails(
        setDoc(doc(support, 'system_config/ai_access'), {
          ai_vip_uids: [],
          ai_blocked_uids: [],
          updated_at: NOW,
          updated_by_uid: 'uid_support',
        }),
      );
      await assertFails(deleteDoc(doc(support, 'system_error_logs/err_1')));
      await assertFails(deleteDoc(doc(support, 'system_feedback/fb_1')));
      await assertFails(deleteDoc(doc(support, 'public_cycles/pub_rbac_1')));
      await assertFails(
        updateDoc(doc(support, 'workspace_invites/join_tok_rbac_1'), { is_active: false, updated_at: NOW }),
      );
      await assertFails(deleteDoc(doc(support, 'workspace_invites/join_tok_rbac_1')));
      await assertFails(
        updateDoc(doc(support, 'workspaces/ws_migrated_rbac'), {
          archived: false,
          member_emails: ['b@example.com'],
          migrated_pending_claim: true,
          updated_at: NOW,
        }),
      );

      // SUPER_ADMIN (explicit, omitted role, và custom claim admin: true) đều được phép.
      const superExplicit = userCtx('uid_super_explicit');
      const superLegacy = userCtx('uid_super_legacy');
      const claimAdmin = userCtx('uid_claim_admin', { admin: true });

      await assertSucceeds(
        setDoc(doc(superExplicit, 'system_config/global'), baseGlobalConfig('uid_super_explicit')),
      );
      await assertSucceeds(
        setDoc(doc(claimAdmin, 'system_config/ai_access'), {
          ai_vip_uids: ['uid_vip'],
          ai_blocked_uids: [],
          locked_account_uids: ['uid_locked'],
          updated_at: NOW,
          updated_by_uid: 'uid_claim_admin',
        }),
      );
      await assertSucceeds(
        updateDoc(doc(superExplicit, 'workspaces/ws_migrated_rbac'), {
          archived: false,
          member_emails: ['b@example.com'],
          migrated_pending_claim: true,
          updated_at: NOW,
        }),
      );
      await assertSucceeds(
        updateDoc(doc(superLegacy, 'workspace_invites/join_tok_rbac_1'), { is_active: false, updated_at: NOW }),
      );
      await assertSucceeds(deleteDoc(doc(superExplicit, 'public_cycles/pub_rbac_1')));
      await assertSucceeds(deleteDoc(doc(superLegacy, 'workspace_invites/join_tok_rbac_1')));
      await assertSucceeds(deleteDoc(doc(claimAdmin, 'system_error_logs/err_1')));
      await assertSucceeds(deleteDoc(doc(superExplicit, 'system_feedback/fb_1')));
    });

    it('validates ai_fallback_model on system_config/global and locked_account_uids on system_config/ai_access', async () => {
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), 'system_admins/uid_super'), {
          active: true,
          role: 'SUPER_ADMIN',
        });
      });
      const admin = userCtx('uid_super');
      const globalRef = doc(admin, 'system_config/global');
      await assertSucceeds(
        setDoc(globalRef, baseGlobalConfig('uid_super', { ai_fallback_model: 'llama-3.1-8b-instant' })),
      );
      await assertFails(setDoc(globalRef, baseGlobalConfig('uid_super', { ai_fallback_model: 123 })));
      await assertFails(
        setDoc(globalRef, baseGlobalConfig('uid_super', { ai_fallback_model: 'a'.repeat(121) })),
      );

      const aiAccessRef = doc(admin, 'system_config/ai_access');
      await assertSucceeds(
        setDoc(aiAccessRef, {
          ai_vip_uids: [],
          ai_blocked_uids: [],
          locked_account_uids: ['uid_locked_1', 'uid_locked_2'],
          updated_at: NOW,
          updated_by_uid: 'uid_super',
        }),
      );
      await assertFails(
        setDoc(aiAccessRef, {
          locked_account_uids: 'uid_locked_1',
          updated_at: NOW,
          updated_by_uid: 'uid_super',
        }),
      );
    });

    it('denies all client SDK reads and writes to workspace webhook_configs, webhook_deliveries, and webhook_quota', async () => {
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), 'workspaces/ws_1'), baseWorkspaceDoc());
        await setDoc(doc(ctx.firestore(), 'workspaces/ws_1/webhook_configs/whk_1'), {
          id: 'whk_1',
          workspace_id: 'ws_1',
          channel: 'GOOGLE_CHAT',
          encrypted_target: 'v1.iv.cipher',
        });
        await setDoc(doc(ctx.firestore(), 'workspaces/ws_1/webhook_deliveries/whd_1'), {
          id: 'whd_1',
          hook_id: 'whk_1',
          outcome: 'DELIVERED',
        });
        await setDoc(doc(ctx.firestore(), 'workspaces/ws_1/webhook_quota/2026-12-16'), {
          day: '2026-12-16',
          count: 1,
        });
      });

      const ownerDb = userCtx('uid_owner');
      const memberDb = userCtx('uid_member');

      for (const db of [ownerDb, memberDb]) {
        await assertFails(getDoc(doc(db, 'workspaces/ws_1/webhook_configs/whk_1')));
        await assertFails(getDocs(collection(db, 'workspaces/ws_1/webhook_configs')));
        await assertFails(
          setDoc(doc(db, 'workspaces/ws_1/webhook_configs/whk_2'), { id: 'whk_2', channel: 'DISCORD' }),
        );
        await assertFails(deleteDoc(doc(db, 'workspaces/ws_1/webhook_configs/whk_1')));

        await assertFails(getDoc(doc(db, 'workspaces/ws_1/webhook_deliveries/whd_1')));
        await assertFails(
          setDoc(doc(db, 'workspaces/ws_1/webhook_deliveries/whd_2'), { id: 'whd_2', outcome: 'DELIVERED' }),
        );

        await assertFails(getDoc(doc(db, 'workspaces/ws_1/webhook_quota/2026-12-16')));
        await assertFails(
          setDoc(doc(db, 'workspaces/ws_1/webhook_quota/2026-12-16'), { day: '2026-12-16', count: 0 }),
        );
      }
    });

    it('enforces recurring_rules admin RBAC, expanded editable fields, and blocks writes in archived workspaces', async () => {
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        const db = ctx.firestore();
        await setDoc(
          doc(db, 'workspaces/ws_1'),
          baseWorkspaceDoc({
            member_uids: ['uid_owner', 'uid_member'],
            member_roles: { uid_owner: 'OWNER', uid_member: 'MEMBER' },
          }),
        );
        await setDoc(doc(db, 'workspaces/ws_1/members/m_owner'), baseMemberDoc('m_owner', 'uid_owner', 'OWNER'));
        await setDoc(doc(db, 'workspaces/ws_1/members/m_member'), baseMemberDoc('m_member', 'uid_member', 'MEMBER'));
        await setDoc(doc(db, 'workspaces/ws_1/cycles/cyc_1'), baseCycleDoc('OPEN'));
      });

      const ownerDb = userCtx('uid_owner');
      const memberDb = userCtx('uid_member');

      const baseRule = (overrides: Record<string, unknown> = {}) => ({
        id: 'rul_1',
        workspace_id: 'ws_1',
        rule_kind: 'FIXED_EXPENSE',
        title: 'Monthly Court Rent',
        tx_type: 'EXPENSE',
        amount: 300_000,
        currency: 'VND',
        fund_id: 'f_1',
        payment_account_id: 'a_1',
        payer_member_id: 'SYSTEM_POOL',
        split_mode: 'EQUAL',
        cadence: 'MONTHLY',
        day_of_period: 5,
        next_run_at: '2026-12-05',
        last_run_at: '',
        last_run_cycle_id: '',
        is_active: true,
        created_by_member_id: 'm_owner',
        created_at: NOW,
        ...overrides,
      });

      const baseReq = (overrides: Record<string, unknown> = {}) => ({
        id: 'req_1',
        workspace_id: 'ws_1',
        cycle_id: 'cyc_1',
        member_id: 'm_member',
        fund_id: 'f_1',
        kind: 'FIXED_QUOTA',
        title: 'Thu quỹ T12',
        reference_code: 'M02',
        expected_amount: 500_000,
        paid_amount: 0,
        prepaid_credit_applied: 0,
        opening_debt_added: 0,
        status: 'UNPAID',
        due_date: '2026-12-15',
        created_at: NOW,
        ...overrides,
      });

      // Non-admin member cannot create recurring rules
      await assertFails(setDoc(doc(memberDb, 'workspaces/ws_1/recurring_rules/rul_1'), baseRule()));

      // Owner can create and update expanded fields + PER_CYCLE tracking
      await assertSucceeds(setDoc(doc(ownerDb, 'workspaces/ws_1/recurring_rules/rul_1'), baseRule()));
      await assertSucceeds(
        updateDoc(doc(ownerDb, 'workspaces/ws_1/recurring_rules/rul_1'), {
          title: 'Monthly Court Rent v2',
          amount: 450_000,
          fund_id: 'f_2',
          payment_account_id: 'a_2',
          payer_member_id: 'm_member',
          split_mode: 'WEIGHTED',
          cadence: 'PER_CYCLE',
          last_run_at: '2026-12-16',
          last_run_cycle_id: 'cyc_1',
        }),
      );

      // Member still cannot update or delete recurring rules; immutable fields remain locked
      await assertFails(
        updateDoc(doc(memberDb, 'workspaces/ws_1/recurring_rules/rul_1'), { title: 'Hacked' }),
      );
      await assertFails(deleteDoc(doc(memberDb, 'workspaces/ws_1/recurring_rules/rul_1')));
      await assertFails(
        updateDoc(doc(ownerDb, 'workspaces/ws_1/recurring_rules/rul_1'), {
          rule_kind: 'CONTRIBUTION_CALL',
        }),
      );
      await assertSucceeds(setDoc(doc(ownerDb, 'workspaces/ws_1/contribution_requests/req_1'), baseReq()));

      // unmatched_incoming: member can create, only admin/owner can allocate (update)
      const baseUnmatched = (id: string) => ({
        id,
        workspace_id: 'ws_1',
        external_tx_id: `EXT_${id}`,
        provider: 'SEPAY',
        amount: 200_000,
        transfer_content: 'CHUYEN TIEN',
        sender_name: 'TRAN B',
        payment_account_id: 'acc_1',
        status: 'UNMATCHED',
        allocated_at: '',
        created_at: NOW,
      });
      await assertSucceeds(setDoc(doc(memberDb, 'workspaces/ws_1/unmatched_incoming/unm_1'), baseUnmatched('unm_1')));
      await assertFails(
        updateDoc(doc(memberDb, 'workspaces/ws_1/unmatched_incoming/unm_1'), {
          status: 'ALLOCATED',
          allocated_at: NOW,
        }),
      );
      await assertSucceeds(
        updateDoc(doc(ownerDb, 'workspaces/ws_1/unmatched_incoming/unm_1'), {
          status: 'ALLOCATED',
          allocated_at: NOW,
        }),
      );
      await assertSucceeds(setDoc(doc(ownerDb, 'workspaces/ws_1/unmatched_incoming/unm_2'), baseUnmatched('unm_2')));

      // Archiving workspace blocks all recurring_rules, contribution_requests, unmatched_incoming & processed_bank_txs writes even for OWNER
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        await updateDoc(doc(ctx.firestore(), 'workspaces/ws_1'), { archived: true, updated_at: NOW });
      });

      await assertFails(
        setDoc(doc(ownerDb, 'workspaces/ws_1/recurring_rules/rul_2'), baseRule({ id: 'rul_2' })),
      );
      await assertFails(
        updateDoc(doc(ownerDb, 'workspaces/ws_1/recurring_rules/rul_1'), { title: 'After archive' }),
      );
      await assertFails(deleteDoc(doc(ownerDb, 'workspaces/ws_1/recurring_rules/rul_1')));
      await assertFails(
        setDoc(doc(ownerDb, 'workspaces/ws_1/contribution_requests/req_2'), baseReq({ id: 'req_2' })),
      );
      await assertFails(
        updateDoc(doc(ownerDb, 'workspaces/ws_1/contribution_requests/req_1'), { status: 'PAID' }),
      );
      await assertFails(
        setDoc(doc(ownerDb, 'workspaces/ws_1/unmatched_incoming/unm_3'), baseUnmatched('unm_3')),
      );
      await assertFails(
        updateDoc(doc(ownerDb, 'workspaces/ws_1/unmatched_incoming/unm_2'), {
          status: 'ALLOCATED',
          allocated_at: NOW,
        }),
      );
      await assertFails(
        setDoc(doc(ownerDb, 'workspaces/ws_1/processed_bank_txs/ext_archived'), {
          id: 'ext_archived',
          workspace_id: 'ws_1',
          external_tx_id: 'ARCH-1',
          provider: 'SEPAY',
          matched_request_id: '',
          created_at: NOW,
        }),
      );
      await assertFails(
        setDoc(doc(ownerDb, 'workspaces/ws_1/funds/f_arch'), {
          id: 'f_arch',
          workspace_id: 'ws_1',
          name: 'Archived Fund',
          code: 'ARCH',
          budget_cap: 0,
          sub_group_id: '',
          is_active: true,
          created_at: NOW,
        }),
      );
      await assertFails(
        setDoc(doc(ownerDb, 'workspaces/ws_1/fund_permissions/f_1_m_member'), {
          id: 'f_1_m_member',
          workspace_id: 'ws_1',
          fund_id: 'f_1',
          member_id: 'm_member',
          role: 'APPROVER',
          created_at: NOW,
        }),
      );
      await assertFails(
        setDoc(doc(ownerDb, 'workspaces/ws_1/payment_accounts/acc_arch'), {
          id: 'acc_arch',
          workspace_id: 'ws_1',
          name: 'Archived Bank',
          account_type: 'BANK',
          bank_bin: '970436',
          bank_name: 'Vietcombank',
          account_number: '99998888',
          account_holder: 'OWNER',
          opening_balance: 0,
          currency: 'VND',
          created_at: NOW,
        }),
      );
      await assertFails(
        setDoc(doc(ownerDb, 'workspaces/ws_1/sub_groups/sg_arch'), {
          id: 'sg_arch',
          workspace_id: 'ws_1',
          name: 'Archived Dept',
          kind: 'DEPARTMENT',
          leader_member_id: 'm_owner',
          budget_cap: 0,
          created_at: NOW,
        }),
      );
      await assertFails(
        setDoc(doc(ownerDb, 'workspaces/ws_1/cycles/cyc_arch'), {
          id: 'cyc_arch',
          workspace_id: 'ws_1',
          name: 'Archived Cycle',
          code: 'ARC',
          status: 'OPEN',
          settlement_mode: 'POOL_ONLY',
          rollover_mode: 'FULL_ROLLOVER',
          public_token: 'pub_arch_1234567890',
          privacy_masked: false,
          opening_pool_balance: 0,
          source_cycle_id: '',
          start_date: '2026-12-01',
          end_date: '2026-12-31',
          closed_at: '',
          created_at: NOW,
        }),
      );
      await assertFails(
        setDoc(doc(ownerDb, 'workspaces/ws_1/settlement_items/stl_arch'), {
          id: 'stl_arch',
          workspace_id: 'ws_1',
          cycle_id: 'cyc_1',
          from_member_id: 'm_member',
          to_member_id: 'SYSTEM_POOL',
          amount: 100_000,
          billing_mode: 'SEPARATE',
          algorithm: 'POOL_SETTLEMENT',
          status: 'PENDING',
          reference_code: 'QT01',
          paid_at: '',
          created_at: NOW,
        }),
      );
      await assertFails(
        setDoc(doc(ownerDb, 'workspaces/ws_1/overdue_debts/dbt_arch'), {
          id: 'dbt_arch',
          workspace_id: 'ws_1',
          source_cycle_id: 'cyc_1',
          member_id: 'm_member',
          member_name: 'Member',
          amount: 50_000,
          status: 'OPEN',
          settled_at: '',
          created_at: NOW,
        }),
      );
      await assertFails(
        setDoc(doc(ownerDb, 'workspaces/ws_1/sync_quarantine/q_arch'), {
          id: 'q_arch',
          workspace_id: 'ws_1',
          target_cycle_id: 'cyc_1',
          client_tx_id: 'cli_arch',
          title: 'Archived Quarantine',
          tx_type: 'EXPENSE',
          base_amount: 50_000,
          payer_member_id: 'SYSTEM_POOL',
          fund_id: 'f_1',
          payment_account_id: 'acc_1',
          reason: 'Locked',
          status: 'QUARANTINED',
          created_at: NOW,
        }),
      );
      await assertFails(
        setDoc(doc(ownerDb, 'workspaces/ws_1/einvoice_index/0301234567_ARCH'), {
          id: '0301234567_ARCH',
          workspace_id: 'ws_1',
          tax_code: '0301234567',
          invoice_number: 'ARCH',
          transaction_id: 'tx_arch',
          created_at: NOW,
        }),
      );
    });
  });
});
