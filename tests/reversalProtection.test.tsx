// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import {
  Cycle,
  Fund,
  LedgerTransaction,
  PaymentAccount,
  SYSTEM_POOL_ID,
  Workspace,
  WorkspaceMember,
} from '../src/types/ledger.ts';
import {
  assertWithinParentCap,
  isCappedParentChild,
} from '../src/services/ledger/transactionService.ts';
import { ReverseTransactionModal } from '../src/components/ReverseTransactionModal.tsx';
import { LedgerView } from '../src/views/LedgerView.tsx';

vi.mock('../src/services/ledger/transactionService.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/services/ledger/transactionService.ts')>();
  return {
    ...actual,
    postLedgerTransaction: vi.fn(),
    reviewPendingTransaction: vi.fn(),
  };
});

afterEach(() => {
  cleanup();
});

const NOW = '2026-12-13T00:00:00.000Z';

const workspace: Workspace = {
  id: 'ws_rev_1',
  name: 'Quỹ Test Hoàn Tác',
  mode: 'GROUP',
  base_currency: 'VND',
  approval_required: false,
  default_settlement_mode: 'POOL_ONLY',
  default_rollover_mode: 'FULL_ROLLOVER',
  owner_uid: 'uid_owner',
  member_uids: ['uid_owner', 'uid_viewer'],
  member_roles: { uid_owner: 'OWNER', uid_viewer: 'VIEWER' },
  next_server_seq: 10,
  last_claimed_member_id: '',
  archived: false,
  created_at: NOW,
  updated_at: NOW,
};

const openCycle: Cycle = {
  id: 'cyc_1',
  workspace_id: workspace.id,
  name: 'Tháng 12/2026',
  code: 'CK202612',
  status: 'OPEN',
  settlement_mode: 'POOL_ONLY',
  rollover_mode: 'FULL_ROLLOVER',
  public_token: 'pub_tok_rev',
  privacy_masked: false,
  opening_pool_balance: 0,
  source_cycle_id: '',
  start_date: '2026-12-01',
  end_date: '',
  closed_at: '',
  created_at: NOW,
};

const ownerMember: WorkspaceMember = {
  id: 'm_owner',
  workspace_id: workspace.id,
  user_id: 'uid_owner',
  display_name: 'Chủ Quỹ',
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
  created_at: NOW,
};

const viewerMember: WorkspaceMember = {
  ...ownerMember,
  id: 'm_viewer',
  user_id: 'uid_viewer',
  display_name: 'Người Xem',
  base_role: 'VIEWER',
};

const funds: Fund[] = [
  { id: 'f1', workspace_id: workspace.id, name: 'Quỹ Chính', code: 'MAIN', budget_cap: 0, sub_group_id: '', is_active: true, created_at: NOW },
  { id: 'f2', workspace_id: workspace.id, name: 'Quỹ Phụ', code: 'SUB', budget_cap: 0, sub_group_id: '', is_active: true, created_at: NOW },
];

const accounts: PaymentAccount[] = [
  {
    id: 'a1',
    workspace_id: workspace.id,
    name: 'VCB',
    account_type: 'BANK',
    bank_bin: '970436',
    bank_name: 'Vietcombank',
    account_number: '1234',
    account_holder: 'CHU QUY',
    opening_balance: 0,
    currency: 'VND',
    created_at: NOW,
  },
];

function makeTx(overrides: Partial<LedgerTransaction> & { id: string; tx_type: LedgerTransaction['tx_type'] }): LedgerTransaction {
  return {
    workspace_id: workspace.id,
    cycle_id: openCycle.id,
    server_seq: 1,
    status: 'APPROVED',
    title: 'Giao dịch mẫu',
    notes: '',
    payer_member_id: SYSTEM_POOL_ID,
    fund_id: 'f1',
    to_fund_id: '',
    payment_account_id: 'a1',
    to_payment_account_id: '',
    original_amount: 100_000,
    original_currency: 'VND',
    exchange_rate: 1,
    base_amount: 100_000,
    split_mode: 'NONE',
    splits: [],
    parent_transaction_id: '',
    transfer_tag: '',
    e_invoice_tax_code: '',
    e_invoice_number: '',
    receipt_filename: '',
    created_by_uid: 'uid_owner',
    created_by_member_id: 'm_owner',
    approved_by_member_id: 'm_owner',
    occurred_at: '2026-12-10',
    created_at: NOW,
    updated_at: NOW,
    ...overrides,
  };
}

describe('Reversal & Settlement double-action protection', () => {
  it('caps REFUND, SETTLE_ADVANCE, and parent-linked TRANSFER in transactionService helpers', () => {
    expect(isCappedParentChild('REFUND', 'tx_1')).toBe(true);
    expect(isCappedParentChild('SETTLE_ADVANCE', 'tx_1')).toBe(true);
    expect(isCappedParentChild('TRANSFER', 'tx_1')).toBe(true);
    expect(isCappedParentChild('TRANSFER', '')).toBe(false);
    expect(isCappedParentChild('EXPENSE', 'tx_1')).toBe(false);

    expect(() =>
      assertWithinParentCap({
        txType: 'TRANSFER',
        parentAmount: 500_000,
        priorTotal: 500_000,
        amount: 500_000,
      }),
    ).toThrow(/Tổng số tiền hoàn tác chuyển quỹ/);
  });

  it('disables submit button in ReverseTransactionModal when a TRANSFER was already reversed', () => {
    const parentTransfer = makeTx({
      id: 'tx_trf_1',
      server_seq: 1,
      tx_type: 'TRANSFER',
      title: 'Chuyển quỹ nội bộ',
      to_fund_id: 'f2',
      to_payment_account_id: 'a1',
      transfer_tag: 'INTERNAL',
      original_amount: 300_000,
      base_amount: 300_000,
    });
    const transferReversal = makeTx({
      id: 'tx_trf_rev_1',
      server_seq: 2,
      tx_type: 'TRANSFER',
      title: 'Hoàn tác chuyển quỹ: Chuyển quỹ nội bộ',
      fund_id: 'f2',
      to_fund_id: 'f1',
      to_payment_account_id: 'a1',
      transfer_tag: 'INTERNAL',
      parent_transaction_id: 'tx_trf_1',
      original_amount: 300_000,
      base_amount: 300_000,
    });

    render(
      <ReverseTransactionModal
        open={true}
        onClose={vi.fn()}
        workspace={workspace}
        cycle={openCycle}
        actorMember={ownerMember}
        members={[ownerMember, viewerMember]}
        funds={funds}
        accounts={accounts}
        transactions={[parentTransfer, transferReversal]}
        parentTx={parentTransfer}
        intent="reverse"
        lang="vi"
        simulatedOffline={false}
        onSuccess={vi.fn()}
      />,
    );

    const submitBtn = screen.getByRole('button', { name: /Xác nhận hoàn tác/ }) as HTMLButtonElement;
    expect(submitBtn.disabled).toBe(true);
  });

  it('hides reversal and settle-advance actions once 100% reversed/settled or pending full reversal', () => {
    const expenseFullReversed = makeTx({
      id: 'tx_exp_full',
      server_seq: 1,
      tx_type: 'EXPENSE',
      title: 'Chi mua đồ sai',
      base_amount: 200_000,
      original_amount: 200_000,
    });
    const expenseFullReversal = makeTx({
      id: 'tx_exp_full_rev',
      server_seq: 2,
      tx_type: 'REFUND',
      title: 'Hoàn tác: Chi mua đồ sai',
      parent_transaction_id: 'tx_exp_full',
      base_amount: 200_000,
      original_amount: 200_000,
    });
    const contribPendingRev = makeTx({
      id: 'tx_contrib_1',
      server_seq: 3,
      tx_type: 'CONTRIBUTION',
      title: 'Thu quỹ tháng 12',
      base_amount: 150_000,
      original_amount: 150_000,
    });
    const contribPendingRevChild = makeTx({
      id: 'tx_contrib_rev_1',
      server_seq: 4,
      tx_type: 'REFUND',
      status: 'PENDING',
      title: 'Hoàn tác thu quỹ: Thu quỹ tháng 12',
      parent_transaction_id: 'tx_contrib_1',
      base_amount: 150_000,
      original_amount: 150_000,
    });
    const advanceFullSettled = makeTx({
      id: 'tx_adv_1',
      server_seq: 5,
      tx_type: 'ADVANCE',
      title: 'Tạm ứng mua nước',
      base_amount: 100_000,
      original_amount: 100_000,
    });
    const advanceSettlement = makeTx({
      id: 'tx_adv_settle_1',
      server_seq: 6,
      tx_type: 'SETTLE_ADVANCE',
      title: 'Hoàn ứng mua nước',
      parent_transaction_id: 'tx_adv_1',
      base_amount: 100_000,
      original_amount: 100_000,
    });

    render(
      <LedgerView
        workspace={workspace}
        cycle={openCycle}
        members={[ownerMember, viewerMember]}
        funds={funds}
        fundPermissions={[]}
        accounts={accounts}
        transactions={[
          expenseFullReversed,
          expenseFullReversal,
          contribPendingRev,
          contribPendingRevChild,
          advanceFullSettled,
          advanceSettlement,
        ]}
        actorMember={ownerMember}
        lang="vi"
        onCreateCounterTx={vi.fn()}
        onOpenComposer={vi.fn()}
        onToast={vi.fn()}
      />,
    );

    expect(screen.getByText(/Đã hoàn tác/)).toBeTruthy();
    expect(screen.getByText(/Chờ duyệt hoàn tác/)).toBeTruthy();
    expect(screen.getByText(/Đã hoàn ứng/)).toBeTruthy();

    // No reverse, refund, or settle-advance action buttons should remain on these 100% handled entries
    expect(screen.queryByRole('button', { name: /Hoàn tác giao dịch/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Hoàn tác khoản thu quỹ/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Hoàn tác lệnh chuyển quỹ/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Ghi nhận hoàn tiền/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Hoàn ứng$/ })).toBeNull();
  });

  it('hides reversal actions for VIEWER members', () => {
    const openExpense = makeTx({
      id: 'tx_exp_open',
      server_seq: 1,
      tx_type: 'EXPENSE',
      title: 'Chi điện nước',
      base_amount: 100_000,
      original_amount: 100_000,
    });

    render(
      <LedgerView
        workspace={workspace}
        cycle={openCycle}
        members={[ownerMember, viewerMember]}
        funds={funds}
        fundPermissions={[]}
        accounts={accounts}
        transactions={[openExpense]}
        actorMember={viewerMember}
        lang="vi"
        onCreateCounterTx={vi.fn()}
        onOpenComposer={vi.fn()}
        onToast={vi.fn()}
      />,
    );

    expect(screen.queryByRole('button', { name: /Hoàn tác/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Ghi hoàn tiền/ })).toBeNull();
  });
});
