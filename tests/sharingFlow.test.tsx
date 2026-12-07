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
import { VietQrCard } from '../src/components/VietQrCard.tsx';
import { PublicCyclePage } from '../src/views/PublicCyclePage.tsx';
import { PlatformBridge } from '../src/core/platformBridge.ts';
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

  it('omits redundant top picker, provides diacritic-insensitive member search (> 6), Reset/toggle selection, avoids 0 ₫, and exposes Copy Amount', async () => {
    const copySpy = vi.spyOn(PlatformBridge, 'copyText').mockResolvedValue(true);
    const largeMembers = Array.from({ length: 10 }, (_, idx) => ({
      member_id: `m_${idx + 1}`,
      display_name: idx === 9 ? 'Mr Quý' : `Member ${idx + 1}`,
      member_kind: 'VIRTUAL_INDIVIDUAL' as const,
      default_weight: 1,
      sponsored_by_member_id: '',
      contributions_paid: idx === 0 ? 50 : idx === 9 ? 125 : 100,
      p2p_paid: 0,
      expense_shares: 100,
      unsettled_advances: 0,
      net_position: idx === 0 ? -50 : idx === 9 ? 25 : 0,
      reference_code: `T12 M${idx + 1}`,
      claim_token_hash: '',
      claim_role: 'MEMBER' as const,
    }));

    const usdProjection: PublicCycleProjection = {
      public_token: 'pub_usd_123',
      workspace_id: 'ws_usd',
      workspace_name: 'Team Trip USD',
      workspace_mode: 'GROUP',
      cycle_id: 'cyc_usd',
      cycle_name: 'Q4',
      cycle_code: 'Q4',
      cycle_status: 'OPEN',
      base_currency: 'USD',
      privacy_masked: false,
      pool_balance: 975,
      total_contributions: 975,
      total_expenses: 0,
      bank_bin: '970436',
      bank_name: 'Vietcombank',
      account_number: '9988776655',
      account_holder: 'NGUYEN VAN AN',
      members_summary: largeMembers,
      recent_transactions: [],
      settlement_transfers: [],
      updated_at: '2026-12-04T06:00:00.000Z',
    };

    fetchPublicCycleMock.mockResolvedValueOnce(usdProjection);

    render(
      <PublicCyclePage
        publicToken="pub_usd_123"
        initialMemberId="m_1"
        lang="vi"
        onExitToApp={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Team Trip USD')).toBeTruthy();
    });

    // Redundant top member-picker card is removed
    expect(screen.queryByText(/Chạm tên bạn để xem phần mình/i)).toBeNull();

    // Personal Summary Card renders selected member and "Xem chung" reset button
    expect(screen.getByText('Chi tiết phần của bạn')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Xem chung/i })).toBeTruthy();

    // Never renders hardcoded '0 ₫' when currency is USD
    expect(screen.queryByText('0 ₫')).toBeNull();

    // 1-tap Copy Amount works in Personal Summary Card & VietQrCard
    const copyAmtButtons = screen.getAllByRole('button', { name: /Chép số tiền/i });
    expect(copyAmtButtons.length).toBeGreaterThanOrEqual(1);
    fireEvent.click(copyAmtButtons[0]);
    expect(copySpy).toHaveBeenCalledWith('50');

    // Inline member search box appears when > 6 members and bypasses 6-row pagination
    expect(screen.queryByText('Mr Quý')).toBeNull();
    expect(screen.getByRole('button', { name: /Xem thêm \(4 người\)/i })).toBeTruthy();
    const searchInput = screen.getByRole('searchbox', { name: /Tìm nhanh tên thành viên/i });
    fireEvent.change(searchInput, { target: { value: 'quy' } });
    expect(screen.getByText('Mr Quý')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Xem thêm/i })).toBeNull();

    // Clear search restores normal pagination
    fireEvent.click(screen.getByRole('button', { name: /Xóa tìm kiếm/i }));
    expect(screen.queryByText('Mr Quý')).toBeNull();
    expect(screen.getByRole('button', { name: /Xem thêm \(4 người\)/i })).toBeTruthy();

    // Clicking "Xem chung" resets to general view
    fireEvent.click(screen.getByRole('button', { name: /Xem chung/i }));
    expect(screen.queryByText('Chi tiết phần của bạn')).toBeNull();

    // Clicking a member row selects it, and clicking the already-selected row toggles off
    const member1Row = screen.getByRole('button', { name: /Member 1/i });
    fireEvent.click(member1Row);
    expect(screen.getByText('Chi tiết phần của bạn')).toBeTruthy();
    expect(member1Row.getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(member1Row);
    expect(screen.queryByText('Chi tiết phần của bạn')).toBeNull();
    expect(member1Row.getAttribute('aria-pressed')).toBe('false');
  });
});

describe('VietQrCard currency & copy amount', () => {
  it('formats amount with provided currency prop and copies exact amount on click', () => {
    const copySpy = vi.spyOn(PlatformBridge, 'copyText').mockResolvedValue(true);
    render(
      <VietQrCard
        bankBin="970436"
        bankName="Vietcombank"
        accountNumber="1234567890"
        accountHolder="NGUYEN VAN AN"
        amount={125}
        currency="USD"
        purpose="T12 M1"
        cycleStatus="OPEN"
        lang="en"
      />,
    );

    expect(screen.getByText('125 USD')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Copy amount' }));
    expect(copySpy).toHaveBeenCalledWith('125');
  });
});
