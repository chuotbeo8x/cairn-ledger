// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const postLedgerMock = vi.fn().mockResolvedValue({ id: 'tx_created', status: 'APPROVED' });
const enqueueOfflineMock = vi.fn().mockResolvedValue(undefined);

vi.mock('../src/services/ledger/transactionService.ts', () => ({
  postLedgerTransaction: (...args: unknown[]) => postLedgerMock(...args),
}));

vi.mock('../src/core/offlineDb.ts', () => ({
  enqueueOfflineTx: (...args: unknown[]) => enqueueOfflineMock(...args),
}));

vi.mock('../src/hooks/usePWAInstall.ts', () => ({
  useOnlineStatus: () => true,
}));

import { QuickTransactionSheet } from '../src/components/QuickTransactionSheet.tsx';
import { ConfirmHost } from '../src/components/ConfirmHost.tsx';
import { Cycle, Fund, PaymentAccount, Workspace, WorkspaceMember } from '../src/types/ledger.ts';

afterEach(() => {
  cleanup();
  postLedgerMock.mockClear();
  enqueueOfflineMock.mockClear();
});

const workspace: Workspace = {
  id: 'ws_1',
  name: 'Nhóm Du Lịch',
  mode: 'GROUP',
  base_currency: 'VND',
  approval_required: false,
  default_settlement_mode: 'POOL_ONLY',
  default_rollover_mode: 'FULL_ROLLOVER',
  owner_uid: 'u1',
  member_uids: ['u1', 'u2'],
  next_server_seq: 1,
  last_claimed_member_id: '',
  archived: false,
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:00.000Z',
};

const cycle: Cycle = {
  id: 'cyc_1',
  workspace_id: 'ws_1',
  name: 'Tháng 12/2026',
  code: 'CK-202612',
  status: 'OPEN',
  settlement_mode: 'POOL_ONLY',
  rollover_mode: 'FULL_ROLLOVER',
  public_token: 'pub_1',
  privacy_masked: false,
  opening_pool_balance: 0,
  source_cycle_id: '',
  start_date: '2026-12-01',
  end_date: '',
  closed_at: '',
  created_at: '2026-12-01T00:00:00.000Z',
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

const accounts: PaymentAccount[] = [
  {
    id: 'a1',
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
  },
];

describe('QuickTransactionSheet end-to-end flow', () => {
  it('parses natural quick text, toggles options icon button, and queues offline tx when simulatedOffline is true', async () => {
    const onOpenChange = vi.fn();
    const onOfflineQueued = vi.fn();
    const onSuccess = vi.fn();

    render(
      <>
      <ConfirmHost />
      <QuickTransactionSheet
        open={false}
        onOpenChange={onOpenChange}
        onExpandToFull={vi.fn()}
        workspace={workspace}
        cycle={cycle}
        actorMember={members[0]}
        members={members}
        funds={funds}
        accounts={accounts}
        lang="vi"
        simulatedOffline={true}
        onSuccess={onSuccess}
        onOfflineQueued={onOfflineQueued}
      />
      </>,
    );

    // Docked bar shows Options icon button with accessible label "Tùy chọn"
    const optionsBtn = screen.getByRole('button', { name: 'Tùy chọn' });
    fireEvent.click(optionsBtn);
    expect(onOpenChange).toHaveBeenCalledWith(true);

    // Enter natural quick entry phrase on docked input and submit offline
    const input = screen.getByPlaceholderText(/Gõ nhanh/i);
    fireEvent.change(input, { target: { value: '50k cafe sáng' } });

    const form = input.closest('form')!;
    fireEvent.submit(form);

    // The shared pool is empty, so paying 50k from it asks first; nothing is saved until confirmed.
    const goAhead = await screen.findByRole('button', { name: 'Vẫn ghi' });
    expect(screen.getByText(/sẽ làm quỹ âm/)).toBeTruthy();
    expect(enqueueOfflineMock).not.toHaveBeenCalled();
    fireEvent.click(goAhead);

    await waitFor(() => {
      expect(enqueueOfflineMock).toHaveBeenCalledTimes(1);
    });
    expect(enqueueOfflineMock.mock.calls[0][0]).toMatchObject({
      workspace_id: 'ws_1',
      cycle_id: 'cyc_1',
      title: 'cafe sáng',
      original_amount: 50_000,
    });
    expect(onOfflineQueued).toHaveBeenCalledTimes(1);
  });

  it('closes the expanded options sheet when pressing Escape', () => {
    const onOpenChange = vi.fn();
    render(
      <QuickTransactionSheet
        open={true}
        onOpenChange={onOpenChange}
        onExpandToFull={vi.fn()}
        workspace={workspace}
        cycle={cycle}
        actorMember={members[0]}
        members={members}
        funds={funds}
        accounts={accounts}
        lang="vi"
        simulatedOffline={false}
        onSuccess={vi.fn()}
        onOfflineQueued={vi.fn()}
      />,
    );

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('renders Quỹ trả, Hôm nay, and Danh mục in a single non-scrolling 3-column row in GROUP mode and toggles each picker', async () => {
    render(
      <QuickTransactionSheet
        open={true}
        onOpenChange={vi.fn()}
        onExpandToFull={vi.fn()}
        workspace={workspace}
        cycle={cycle}
        actorMember={members[0]}
        members={members}
        funds={funds}
        accounts={accounts}
        lang="vi"
        simulatedOffline={false}
        onSuccess={vi.fn()}
        onOfflineQueued={vi.fn()}
      />,
    );

    const payerBtn = screen.getByRole('button', { name: /Quỹ trả/i });
    const dateBtn = screen.getByRole('button', { name: /Hôm nay/i });
    const categoryBtn = screen.getByRole('button', { name: /Danh mục/i });

    const row = payerBtn.parentElement;
    expect(row).not.toBeNull();
    expect(dateBtn.parentElement).toBe(row);
    expect(categoryBtn.parentElement).toBe(row);
    expect(row!.className).toContain('grid');
    expect(row!.className).toContain('grid-cols-3');
    expect(row!.className).not.toContain('flex-wrap');
    expect(row!.className).not.toContain('overflow-x-auto');

    fireEvent.click(payerBtn);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Quỹ chung' })).toBeTruthy();
    });

    fireEvent.click(dateBtn);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Hôm qua' })).toBeTruthy();
    });

    fireEvent.click(categoryBtn);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Ăn uống' })).toBeTruthy();
    });
  });

  it('in a P2P fund with an empty pool, defaults the payer to the recorder and hides the shared pool', async () => {
    const p2pCycle: Cycle = { ...cycle, settlement_mode: 'P2P_ONLY' };
    render(
      <>
      <ConfirmHost />
      <QuickTransactionSheet
        open={true}
        onOpenChange={vi.fn()}
        onExpandToFull={vi.fn()}
        workspace={workspace}
        cycle={p2pCycle}
        actorMember={members[0]}
        members={members}
        funds={funds}
        accounts={accounts}
        lang="vi"
        simulatedOffline={true}
        onSuccess={vi.fn()}
        onOfflineQueued={vi.fn()}
      />
      </>,
    );

    expect(screen.queryByRole('button', { name: /Quỹ trả/i })).toBeNull();
    const payerBtn = screen.getByRole('button', { name: /An \(Tôi\)/ });
    fireEvent.click(payerBtn);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Bình' })).toBeTruthy();
    });
    expect(screen.queryByRole('button', { name: 'Quỹ chung' })).toBeNull();

    // A member pays, so the empty pool is not touched and no overdraft question appears.
    const input = screen.getAllByPlaceholderText(/Gõ nhanh/i)[0];
    fireEvent.change(input, { target: { value: '50k cafe sáng' } });
    fireEvent.submit(input.closest('form')!);
    await waitFor(() => {
      expect(enqueueOfflineMock).toHaveBeenCalledTimes(1);
    });
    expect(screen.queryByRole('button', { name: 'Vẫn ghi' })).toBeNull();
    expect(enqueueOfflineMock.mock.calls[0][0]).toMatchObject({ payer_member_id: 'm1' });
  });

  it('renders Hôm nay and Danh mục in a 2-column row without Quỹ trả in PERSONAL mode', () => {
    render(
      <QuickTransactionSheet
        open={true}
        onOpenChange={vi.fn()}
        onExpandToFull={vi.fn()}
        workspace={{ ...workspace, mode: 'PERSONAL' }}
        cycle={cycle}
        actorMember={members[0]}
        members={[members[0]]}
        funds={funds}
        accounts={accounts}
        lang="vi"
        simulatedOffline={false}
        onSuccess={vi.fn()}
        onOfflineQueued={vi.fn()}
      />,
    );

    expect(screen.queryByRole('button', { name: /Quỹ trả/i })).toBeNull();
    const dateBtn = screen.getByRole('button', { name: /Hôm nay/i });
    const categoryBtn = screen.getByRole('button', { name: /Danh mục/i });

    const row = dateBtn.parentElement;
    expect(row).not.toBeNull();
    expect(categoryBtn.parentElement).toBe(row);
    expect(row!.className).toContain('grid');
    expect(row!.className).toContain('grid-cols-2');
    expect(row!.className).not.toContain('flex-wrap');
    expect(row!.className).not.toContain('overflow-x-auto');
  });

  it('renders nothing and does not lock body scroll or capture Escape when hideDockedBar is true', () => {
    const onOpenChange = vi.fn();
    document.body.style.overflow = '';
    const { container } = render(
      <QuickTransactionSheet
        open={true}
        hideDockedBar={true}
        onOpenChange={onOpenChange}
        onExpandToFull={vi.fn()}
        workspace={workspace}
        cycle={cycle}
        actorMember={members[0]}
        members={members}
        funds={funds}
        accounts={accounts}
        lang="vi"
        simulatedOffline={false}
        onSuccess={vi.fn()}
        onOfflineQueued={vi.fn()}
      />,
    );

    expect(container.innerHTML).toBe('');
    expect(document.body.style.overflow).not.toBe('hidden');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onOpenChange).not.toHaveBeenCalled();
  });
});


