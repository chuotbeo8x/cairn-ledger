import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, updateDoc, deleteDoc } from 'firebase/firestore';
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

beforeAll(async () => {
  const rules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { host, port, rules },
  });
});

beforeEach(async () => {
  await testEnv.clearFirestore();
});

afterAll(async () => {
  await testEnv.cleanup();
});

describe('Firestore Security Rules invariants', () => {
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
        baseTxDoc({ id: 'tx_viewer', status: 'PENDING', created_by_uid: 'uid_viewer' }),
      ),
    );

    // Regular MEMBER cannot self-approve a transaction when approval_required is true
    await assertFails(
      setDoc(
        doc(memberDb, 'workspaces/ws_1/transactions/tx_mem_approved'),
        baseTxDoc({ id: 'tx_mem_approved', status: 'APPROVED', created_by_uid: 'uid_member' }),
      ),
    );
    await assertSucceeds(
      setDoc(
        doc(memberDb, 'workspaces/ws_1/transactions/tx_mem_pending'),
        baseTxDoc({
          id: 'tx_mem_pending',
          status: 'PENDING',
          created_by_uid: 'uid_member',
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
    await assertSucceeds(
      updateDoc(doc(approverDb, 'workspaces/ws_1/transactions/tx_pending_owner'), {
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
});
