// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const publishMock = vi.fn().mockResolvedValue({});
const fetchPublicCycleMock = vi.fn();
const claimMock = vi.fn().mockResolvedValue(undefined);

vi.mock('../src/services/ledger/offlineAndSharingService.ts', () => ({
  publishPublicCycleProjection: (...args: unknown[]) => publishMock(...args),
  fetchPublicCycle: (...args: unknown[]) => fetchPublicCycleMock(...args),
  claimVirtualMemberViaMagicLink: (...args: unknown[]) => claimMock(...args),
}));

vi.mock('../src/services/ledger/shared.ts', () => ({
  hashClaimToken: async (token: string) => `hash_${token}`,
}));

vi.mock('../src/lib/firebaseAuth.ts', () => ({
  auth: { currentUser: null },
  signInWithGoogle: vi.fn(),
}));

import { ShareSheetModal } from '../src/components/ShareSheetModal.tsx';
import { PublicCyclePage } from '../src/views/PublicCyclePage.tsx';
import {
  Cycle,
  PaymentAccount,
  PublicCycleProjection,
  SettlementItem,
  Workspace,
  WorkspaceMember,
} from '../src/types/ledger.ts';

afterEach(() => {
  cleanup();
  publishMock.mockClear();
  fetchPublicCycleMock.mockReset();
  claimMock.mockClear();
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
  name: 'Tháng 12',
  code: 'T12',
  status: 'SETTLING',
  settlement_mode: 'POOL_ONLY',
  rollover_mode: 'FULL_ROLLOVER',
  public_token: 'pub_token_123456',
  privacy_masked: false,
  opening_pool_balance: 0,
  source_cycle_id: '',
  start_date: '2026-12-01T00:00:00.000Z',
  end_date: '',
  closed_at: '',
  created_at: '2026-12-01T00:00:00.000Z',
};

const ownerMember: WorkspaceMember = {
  id: 'm1',
  workspace_id: 'ws_1',
  user_id: 'u1',
  display_name: 'Nguyễn Văn An',
  member_kind: 'REAL',
  base_role: 'OWNER',
  default_weight: 1,
  sponsored_by_member_id: '',
  sub_group_id: '',
  claim_token: '',
  status: 'ACTIVE',
  merged_into_member_id: '',
  payment_bank_bin: '970436',
  payment_account_no: '1234567890',
  payment_account_name: 'NGUYEN VAN AN',
  created_at: '2026-01-01T00:00:00.000Z',
};

const regularMember: WorkspaceMember = {
  ...ownerMember,
  id: 'm2',
  user_id: 'u2',
  display_name: 'Trần Thị Bình',
  base_role: 'MEMBER',
};

const accounts: PaymentAccount[] = [
  {
    id: 'acc_1',
    workspace_id: 'ws_1',
    name: 'Vietcombank',
    account_type: 'BANK',
    bank_bin: '970436',
    bank_name: 'Vietcombank',
    account_number: '9988776655',
    account_holder: 'NGUYEN VAN AN',
    opening_balance: 0,
    currency: 'VND',
    created_at: '2026-01-01T00:00:00.000Z',
  },
];

const settlementItems: SettlementItem[] = [
  {
    id: 'st_1',
    workspace_id: 'ws_1',
    cycle_id: 'cyc_1',
    billing_mode: 'SEPARATE',
    algorithm: 'POOL_SETTLEMENT',
    from_member_id: 'm2',
    to_member_id: 'SYSTEM_POOL',
    amount: 100000,
    reference_code: 'T12 M2',
    status: 'PAID',
    paid_at: '2026-12-03T00:00:00.000Z',
    created_at: '2026-12-03T00:00:00.000Z',
  },
];

describe('ShareSheetModal permissions & privacy masking', () => {
  it('skips Firestore public_cycles write for non-admin MEMBER and masks bank account holder in Zalo message when privacyMasked is enabled', () => {
    render(
      <ShareSheetModal
        open={true}
        onClose={vi.fn()}
        workspace={workspace}
        cycle={cycle}
        actorMember={regularMember}
        members={[ownerMember, regularMember]}
        accounts={accounts}
        transactions={[]}
        contributionRequests={[]}
        settlementItems={settlementItems}
        lang="vi"
        onOpenPublicRoute={vi.fn()}
        onToast={vi.fn()}
      />,
    );

    expect(publishMock).not.toHaveBeenCalled();
    expect(screen.getByText('Chỉ chia sẻ (xem)')).toBeTruthy();

    const textarea = screen.getByRole('textbox') as HTMLTextAreaElement;
    expect(textarea.value).toContain('NGUYEN VAN AN');

    fireEvent.click(screen.getByRole('button', { name: /Hiện đầy đủ tên/i }));
    expect(textarea.value).not.toContain('NGUYEN VAN AN');
    expect(publishMock).not.toHaveBeenCalled();
  });

  it('publishes projection with settlementItems for OWNER and persists privacy_masked only when explicitly toggled', async () => {
    render(
      <ShareSheetModal
        open={true}
        onClose={vi.fn()}
        workspace={workspace}
        cycle={cycle}
        actorMember={ownerMember}
        members={[ownerMember, regularMember]}
        accounts={accounts}
        transactions={[]}
        contributionRequests={[]}
        settlementItems={settlementItems}
        lang="vi"
        onOpenPublicRoute={vi.fn()}
        onToast={vi.fn()}
      />,
    );

    await waitFor(() => expect(publishMock).toHaveBeenCalledTimes(1));
    expect(publishMock.mock.calls[0][0]).toMatchObject({
      settlementItems,
      privacyMasked: false,
      persistCyclePrivacy: false,
    });

    fireEvent.click(screen.getByRole('button', { name: /Hiện đầy đủ tên/i }));
    await waitFor(() => expect(publishMock).toHaveBeenCalledTimes(2));
    expect(publishMock.mock.calls[1][0]).toMatchObject({
      privacyMasked: true,
      persistCyclePrivacy: true,
    });
  });
});

describe('PublicCyclePage error recovery & manual refresh', () => {
  it('shows network retry state on fetch failure and loads snapshot on Retry', async () => {
    const sampleProjection: PublicCycleProjection = {
      public_token: 'pub_token_123456',
      workspace_id: 'ws_1',
      workspace_name: 'Nhóm Du Lịch',
      workspace_mode: 'GROUP',
      cycle_id: 'cyc_1',
      cycle_name: 'Tháng 12',
      cycle_code: 'T12',
      cycle_status: 'OPEN',
      base_currency: 'VND',
      privacy_masked: false,
      pool_balance: 500000,
      total_contributions: 500000,
      total_expenses: 0,
      bank_bin: '970436',
      bank_name: 'Vietcombank',
      account_number: '9988776655',
      account_holder: 'NGUYEN VAN AN',
      members_summary: [],
      recent_transactions: [],
      settlement_transfers: [],
      updated_at: '2026-12-04T06:00:00.000Z',
    };

    fetchPublicCycleMock
      .mockRejectedValueOnce(new Error('Mất kết nối mạng'))
      .mockResolvedValueOnce(sampleProjection);

    render(
      <PublicCyclePage
        publicToken="pub_token_123456"
        lang="vi"
        onExitToApp={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Không thể tải trang chia sẻ')).toBeTruthy();
    });
    expect(screen.getByText('Mất kết nối mạng')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Thử lại/i }));
    await waitFor(() => {
      expect(screen.getByText('Nhóm Du Lịch')).toBeTruthy();
    });
    expect(screen.getByRole('button', { name: 'Tải lại số liệu mới nhất' })).toBeTruthy();
  });
});
