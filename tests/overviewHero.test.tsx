// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const publishMock = vi.fn().mockResolvedValue({});

vi.mock('../src/services/ledger/offlineAndSharingService.ts', () => ({
  publishPublicCycleProjection: (...args: unknown[]) => publishMock(...args),
}));

vi.mock('../src/core/vietqr.ts', async () => {
  const actual = await vi.importActual<typeof import('../src/core/vietqr.ts')>('../src/core/vietqr.ts');
  return {
    ...actual,
    renderQrDataUrl: vi.fn().mockResolvedValue('data:image/png;base64,iVBORw0KGgo='),
  };
});

import { OverviewView } from '../src/views/OverviewView.tsx';
import {
  Cycle,
  Fund,
  LedgerTransaction,
  PaymentAccount,
  SYSTEM_POOL_ID,
  Workspace,
  WorkspaceMember,
} from '../src/types/ledger.ts';

afterEach(() => {
  cleanup();
  publishMock.mockClear();
});

const baseWorkspace: Workspace = {
  id: 'ws_1',
  name: 'Đồng Khói',
  mode: 'GROUP',
  base_currency: 'VND',
  approval_required: false,
  default_settlement_mode: 'POOL_ONLY',
  default_rollover_mode: 'FULL_ROLLOVER',
  owner_uid: 'u1',
  member_uids: ['u1', 'u2'],
  join_token: 'join_tok_123456',
  next_server_seq: 1,
  last_claimed_member_id: '',
  archived: false,
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:00.000Z',
};

const openCycle: Cycle = {
  id: 'cyc_1',
  workspace_id: 'ws_1',
  name: 'Tháng 11/2026',
  code: 'CK-202611',
  status: 'OPEN',
  settlement_mode: 'POOL_ONLY',
  rollover_mode: 'FULL_ROLLOVER',
  public_token: 'pub_tok_1',
  privacy_masked: false,
  opening_pool_balance: 0,
  source_cycle_id: '',
  start_date: '2026-11-01',
  end_date: '',
  closed_at: '',
  created_at: '2026-11-01T00:00:00.000Z',
};

const members: WorkspaceMember[] = [
  {
    id: 'm1',
    workspace_id: 'ws_1',
    user_id: 'u1',
    display_name: 'An',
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
    created_at: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'm2',
    workspace_id: 'ws_1',
    user_id: 'u2',
    display_name: 'Bình',
    member_kind: 'REAL',
    base_role: 'MEMBER',
    default_weight: 1,
    sponsored_by_member_id: '',
    sub_group_id: '',
    claim_token: '',
    status: 'ACTIVE',
    merged_into_member_id: '',
    payment_bank_bin: '',
    payment_account_no: '',
    payment_account_name: '',
    created_at: '2026-01-01T00:00:00.000Z',
  },
];

const funds: Fund[] = [
  {
    id: 'f1',
    workspace_id: 'ws_1',
    name: 'Quỹ chung',
    code: 'GEN',
    budget_cap: 0,
    sub_group_id: '',
    is_active: true,
    created_at: '2026-01-01T00:00:00.000Z',
  },
];

const cashAccount: PaymentAccount = {
  id: 'acc_cash',
  workspace_id: 'ws_1',
  name: 'Tiền mặt',
  account_type: 'CASH',
  bank_bin: '',
  bank_name: '',
  account_number: '',
  account_holder: '',
  opening_balance: 0,
  currency: 'VND',
  created_at: '2026-01-01T00:00:00.000Z',
};

const bankAccount: PaymentAccount = {
  id: 'acc_bank',
  workspace_id: 'ws_1',
  name: 'Vietcombank Quỹ',
  account_type: 'BANK',
  bank_bin: '970436',
  bank_name: 'Vietcombank',
  account_number: '0123456789',
  account_holder: 'NGUYEN VAN A',
  opening_balance: 0,
  currency: 'VND',
  created_at: '2026-01-01T00:00:00.000Z',
};

const debtorTransactions: LedgerTransaction[] = [
  {
    id: 'tx_in_1',
    workspace_id: 'ws_1',
    cycle_id: 'cyc_1',
    server_seq: 1,
    tx_type: 'CONTRIBUTION',
    status: 'APPROVED',
    title: 'An đóng quỹ',
    notes: '',
    payer_member_id: 'm1',
    fund_id: 'f1',
    to_fund_id: '',
    payment_account_id: 'acc_bank',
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
    created_by_uid: 'u1',
    created_by_member_id: 'm1',
    approved_by_member_id: 'm1',
    occurred_at: '2026-11-10T00:00:00.000Z',
    created_at: '2026-11-10T00:00:00.000Z',
    updated_at: '2026-11-10T00:00:00.000Z',
  },
  {
    id: 'tx_exp_1',
    workspace_id: 'ws_1',
    cycle_id: 'cyc_1',
    server_seq: 2,
    tx_type: 'EXPENSE',
    status: 'APPROVED',
    title: 'Ăn trưa',
    notes: '',
    payer_member_id: SYSTEM_POOL_ID,
    fund_id: 'f1',
    to_fund_id: '',
    payment_account_id: 'acc_bank',
    to_payment_account_id: '',
    original_amount: 100_000,
    original_currency: 'VND',
    exchange_rate: 1,
    base_amount: 100_000,
    split_mode: 'EQUAL',
    splits: [
      { member_id: 'm1', weight: 1, amount: 50_000 },
      { member_id: 'm2', weight: 1, amount: 50_000 },
    ],
    parent_transaction_id: '',
    transfer_tag: '',
    e_invoice_tax_code: '',
    e_invoice_number: '',
    receipt_filename: '',
    created_by_uid: 'u1',
    created_by_member_id: 'm1',
    approved_by_member_id: 'm1',
    occurred_at: '2026-11-11T00:00:00.000Z',
    created_at: '2026-11-11T00:00:00.000Z',
    updated_at: '2026-11-11T00:00:00.000Z',
  },
];

function renderOverview(overrides?: Partial<React.ComponentProps<typeof OverviewView>>) {
  return render(
    <OverviewView
      workspace={baseWorkspace}
      cycle={openCycle}
      members={members}
      funds={funds}
      accounts={[bankAccount]}
      transactions={debtorTransactions}
      contributionRequests={[]}
      settlementItems={[]}
      actorMember={members[0]}
      lang="vi"
      onOpenComposer={vi.fn()}
      onNavigate={vi.fn()}
      onOpenPublicRoute={vi.fn()}
      onOpenJoinRoute={vi.fn()}
      onOpenShareSheet={vi.fn()}
      onSelectCycle={vi.fn()}
      onToast={vi.fn()}
      {...overrides}
    />,
  );
}

describe('OverviewView Hero Card layout and Fund VietQR', () => {
  it('shows icon-only Fund QR button across GROUP, PERSONAL, and ORGANIZATION modes when bank account is set, hides when cash-only or CLOSED, and opens VietQR modal', async () => {
    for (const mode of ['GROUP', 'PERSONAL', 'ORGANIZATION'] as const) {
      const { unmount } = renderOverview({
        workspace: { ...baseWorkspace, mode },
        members: mode === 'PERSONAL' ? [members[0]] : members,
        transactions: mode === 'PERSONAL' ? [] : debtorTransactions,
      });
      const qrBtn = screen.getByRole('button', { name: 'Mở mã VietQR quỹ' });
      expect(qrBtn.textContent?.trim()).toBe('');

      fireEvent.click(qrBtn);
      await waitFor(() => {
        expect(screen.getByRole('dialog', { name: 'Mã VietQR của quỹ' })).toBeTruthy();
      });
      expect(screen.getByText(/Chuyển khoản nhanh · VietQR/i)).toBeTruthy();
      expect(screen.getByText('0123456789')).toBeTruthy();
      unmount();
    }

    const { rerender } = renderOverview({ accounts: [cashAccount] });
    expect(screen.queryByRole('button', { name: 'Mở mã VietQR quỹ' })).toBeNull();

    rerender(
      <OverviewView
        workspace={baseWorkspace}
        cycle={{ ...openCycle, status: 'CLOSED' }}
        members={members}
        funds={funds}
        accounts={[bankAccount]}
        transactions={debtorTransactions}
        contributionRequests={[]}
        settlementItems={[]}
        actorMember={members[0]}
        lang="vi"
        onOpenComposer={vi.fn()}
        onNavigate={vi.fn()}
        onOpenPublicRoute={vi.fn()}
        onOpenJoinRoute={vi.fn()}
        onOpenShareSheet={vi.fn()}
        onSelectCycle={vi.fn()}
        onToast={vi.fn()}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Mở mã VietQR quỹ' })).toBeNull();
  });

  it('renders single non-wrapping bottom row with Share, Remind (1), and overflow menu in GROUP mode with debtors', async () => {
    renderOverview();

    const shareBtn = screen.getByRole('button', { name: /Chia sẻ & Thu/i });
    const remindBtn = screen.getByRole('button', { name: /Nhắc đóng \(1\)/i });
    const moreBtn = screen.getByRole('button', { name: 'Thao tác khác' });

    const actionBar = shareBtn.parentElement;
    expect(actionBar).not.toBeNull();
    expect(remindBtn.parentElement).toBe(actionBar);
    expect(moreBtn.parentElement).toBe(actionBar);
    expect(actionBar!.className).toContain('flex');
    expect(actionBar!.className).toContain('items-center');
    expect(actionBar!.className).not.toContain('grid-cols-2');
    expect(actionBar!.className).not.toContain('flex-wrap');

    fireEvent.click(moreBtn);
    await waitFor(() => {
      expect(screen.getByRole('menuitem', { name: 'Mời thành viên (QR)' })).toBeTruthy();
      expect(screen.getByRole('menuitem', { name: 'Xem trang chia sẻ' })).toBeTruthy();
    });
  });

  it('hides departed members at zero and groups departed members with money still open at the bottom', () => {
    const departedMembers: WorkspaceMember[] = [
      ...members,
      { ...members[1], id: 'm3', user_id: '', display_name: 'Cường', status: 'EXITED' },
      { ...members[1], id: 'm4', user_id: '', display_name: 'Dũng', status: 'EXITED' },
    ];
    const departedShare: LedgerTransaction = {
      ...debtorTransactions[1],
      id: 'tx_exp_2',
      server_seq: 3,
      title: 'Nước uống',
      original_amount: 30_000,
      base_amount: 30_000,
      splits: [{ member_id: 'm3', weight: 1, amount: 30_000 }],
    };
    renderOverview({ members: departedMembers, transactions: [...debtorTransactions, departedShare] });

    expect(screen.getAllByText('Đã rời nhóm, còn số dư').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Cường').length).toBeGreaterThan(0);
    expect(screen.queryByText('Dũng')).toBeNull();
  });

  it('shows Trang chia sẻ as Button 2 and only Mời thành viên (QR) in overflow when there are 0 debtors', async () => {
    renderOverview({ transactions: [] });

    const shareBtn = screen.getByRole('button', { name: /Chia sẻ & Thu/i });
    const publicBtn = screen.getByRole('button', { name: 'Xem trang chia sẻ' });
    const moreBtn = screen.getByRole('button', { name: 'Thao tác khác' });

    expect(screen.queryByRole('button', { name: /Nhắc đóng/i })).toBeNull();
    expect(publicBtn.parentElement).toBe(shareBtn.parentElement);

    fireEvent.click(moreBtn);
    await waitFor(() => {
      expect(screen.getByRole('menuitem', { name: 'Mời thành viên (QR)' })).toBeTruthy();
    });
    expect(screen.queryByRole('menuitem', { name: 'Xem trang chia sẻ' })).toBeNull();
  });
});

describe('OverviewView cumulative balances', () => {
  it('adds closed cycles from closed_summary so account balances are not limited to the current cycle', () => {
    const closedCycle: Cycle = {
      ...openCycle,
      id: 'cyc_0',
      name: 'Tháng 10/2026',
      status: 'CLOSED',
      closed_at: '2026-10-31T00:00:00.000Z',
      closed_summary: {
        total_contributions: 700_000,
        total_expenses: 0,
        pool_balance: 700_000,
        approved_tx_count: 1,
        pending_tx_count: 0,
        fund_deltas: { f1: { inflow: 700_000, outflow: 0, balance: 700_000 } },
        account_deltas: { acc_bank: 700_000 },
        computed_at: '2026-10-31T00:00:00.000Z',
      },
    };
    renderOverview({
      workspace: { ...baseWorkspace, mode: 'PERSONAL' },
      members: [members[0]],
      cycles: [closedCycle, openCycle],
    });
    const accountButton = screen.getByText('Vietcombank Quỹ').closest('button');
    expect(accountButton?.textContent).toContain('700.000');
  });
});
