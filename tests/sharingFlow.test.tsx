// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
import { ConfirmHost } from '../src/components/ConfirmHost.tsx';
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

  it('asks in the app (not the browser) before showing real names, and Cancel keeps names hidden', async () => {
    const browserConfirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    publishMock.mockClear();
    render(
      <>
        <ShareSheetModal
          open={true}
          onClose={vi.fn()}
          workspace={workspace}
          cycle={{ ...cycle, privacy_masked: true }}
          actorMember={ownerMember}
          members={[ownerMember, regularMember]}
          accounts={accounts}
          transactions={[]}
          contributionRequests={[]}
          settlementItems={settlementItems}
          lang="vi"
          onOpenPublicRoute={vi.fn()}
          onToast={vi.fn()}
        />
        <ConfirmHost />
      </>,
    );
    await waitFor(() => expect(publishMock).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole('button', { name: /Đang ẩn tên/i }));
    const dialog = await screen.findByRole('alertdialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Hủy' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(screen.getByRole('button', { name: /Đang ẩn tên/i })).toBeTruthy();
    expect(publishMock).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /Đang ẩn tên/i }));
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Xác nhận' }));
    await waitFor(() => expect(publishMock).toHaveBeenCalledTimes(2));
    expect(publishMock.mock.calls[1][0]).toMatchObject({ privacyMasked: false, persistCyclePrivacy: true });
    expect(browserConfirm).not.toHaveBeenCalled();
    browserConfirm.mockRestore();
  });

  it('uses searchable AppSelect for 1-on-1 member selection and updates the message', () => {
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
        initialScenario="member"
        initialMemberId="m1"
        onOpenPublicRoute={vi.fn()}
        onToast={vi.fn()}
      />,
    );

    const recipientSelect = screen.getByRole('button', { name: 'Chọn thành viên muốn gửi' });
    expect(recipientSelect.textContent).toContain('Nguyễn Văn An');

    fireEvent.click(recipientSelect);
    const searchInput = screen.getByPlaceholderText('Tìm nhanh thành viên...');
    fireEvent.change(searchInput, { target: { value: 'binh' } });

    const optionBinh = screen.getByRole('option', { name: /Trần Thị Bình/ });
    expect(screen.queryByRole('option', { name: /Nguyễn Văn An/ })).toBeNull();
    fireEvent.click(optionBinh);

    expect(screen.getByRole('button', { name: 'Chọn thành viên muốn gửi' }).textContent).toContain(
      'Trần Thị Bình',
    );
    const textarea = screen.getByRole('textbox') as HTMLTextAreaElement;
    expect(textarea.value).toContain('Chào Trần Thị Bình');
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

  it('omits redundant top picker, prioritizes refund recipients ahead of settled members, provides diacritic-insensitive member search (> 6), Reset/toggle selection, avoids 0 ₫, and exposes Copy Amount', async () => {
    const copySpy = vi.spyOn(PlatformBridge, 'copyText').mockResolvedValue(true);
    const largeMembers = Array.from({ length: 10 }, (_, idx) => ({
      member_id: `m_${idx + 1}`,
      display_name: idx === 9 ? 'Mr Quý' : idx === 8 ? 'Trần Thị Quỳnh' : `Member ${idx + 1}`,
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

    // Personal Summary Card renders selected member on the same top row beside Hero Card
    expect(screen.getByText('Chi tiết phần của bạn')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Xem chung/i })).toBeTruthy();
    const heroSection = screen
      .getByRole('heading', { level: 1, name: 'Team Trip USD' })
      .closest('section') as HTMLElement;
    const personalSection = screen.getByText('Chi tiết phần của bạn').closest('section') as HTMLElement;
    const fundBalanceTile = screen.getByText('Tiền quỹ hiện có').parentElement as HTMLElement;
    const metricsGrid = fundBalanceTile.parentElement as HTMLElement;
    expect(heroSection.className).toContain('lg:col-span-6');
    expect(personalSection.className).toContain('lg:col-span-6');
    expect(heroSection.parentElement).toBe(personalSection.parentElement);
    expect(metricsGrid.className).toContain('lg:grid-cols-2');
    expect(fundBalanceTile.className).toContain('lg:col-span-2');

    // Never renders hardcoded '0 ₫' when currency is USD
    expect(screen.queryByText('0 ₫')).toBeNull();

    // 1-tap Copy Amount & Copy Ref Code work in Personal Summary Card
    const copyAmtButtons = screen.getAllByRole('button', { name: /Chép số tiền/i });
    expect(copyAmtButtons.length).toBeGreaterThanOrEqual(1);
    fireEvent.click(copyAmtButtons[0]);
    expect(copySpy).toHaveBeenCalledWith('50');

    fireEvent.click(screen.getByRole('button', { name: 'Chép nội dung CK' }));
    expect(copySpy).toHaveBeenCalledWith('T12 M1');

    // Refund recipient (Mr Quý, +25 USD) prioritizes into initial visible list ahead of 0 USD members,
    // while settled member Trần Thị Quỳnh remains paginated until searched
    expect(screen.getByText('Mr Quý')).toBeTruthy();
    expect(screen.queryByText('Trần Thị Quỳnh')).toBeNull();
    expect(screen.getByRole('button', { name: /Xem thêm \(4 người\)/i })).toBeTruthy();

    // Inline diacritic-insensitive member search bypasses 6-row pagination
    const searchInput = screen.getByRole('searchbox', { name: /Tìm nhanh tên thành viên/i });
    fireEvent.change(searchInput, { target: { value: 'quynh' } });
    expect(screen.getByText('Trần Thị Quỳnh')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Xem thêm/i })).toBeNull();

    // Clear search restores normal pagination
    fireEvent.click(screen.getByRole('button', { name: /Xóa tìm kiếm/i }));
    expect(screen.queryByText('Trần Thị Quỳnh')).toBeNull();
    expect(screen.getByRole('button', { name: /Xem thêm \(4 người\)/i })).toBeTruthy();

    // "Xem chung" closes the personal card, resets to general view and scrolls to member list
    fireEvent.click(screen.getByRole('button', { name: /Xem chung/i }));
    expect(screen.queryByText('Chi tiết phần của bạn')).toBeNull();
    expect(heroSection.className).toContain('lg:col-span-12');
    expect(metricsGrid.className).not.toContain('lg:grid-cols-2');
    expect(fundBalanceTile.className).not.toContain('lg:col-span-2');

    // Clicking a member row selects it, and clicking the already-selected row toggles off
    const member1Row = screen.getByRole('button', { name: /Member 1/i });
    fireEvent.click(member1Row);
    expect(screen.getByText('Chi tiết phần của bạn')).toBeTruthy();
    expect(member1Row.getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(member1Row);
    expect(screen.queryByText('Chi tiết phần của bạn')).toBeNull();
    expect(member1Row.getAttribute('aria-pressed')).toBe('false');
  });

  it('merges settlement transfers inline into member rows and allows switching multi-P2P QR targets in Personal Summary', async () => {
    const mergedProjection: PublicCycleProjection = {
      public_token: 'pub_merged_123',
      workspace_id: 'ws_merged',
      workspace_name: 'Chuyến Đi Đà Lạt',
      workspace_mode: 'GROUP',
      cycle_id: 'cyc_merged',
      cycle_name: 'Đợt 1',
      cycle_code: 'DL1',
      cycle_status: 'SETTLING',
      base_currency: 'VND',
      privacy_masked: false,
      pool_balance: 150000,
      total_contributions: 1000000,
      total_expenses: 850000,
      bank_bin: '970436',
      bank_name: 'Vietcombank',
      account_number: '9988776655',
      account_holder: 'NGUYEN VAN AN',
      members_summary: [
        {
          member_id: 'm_paid',
          display_name: 'Ngọc Đã Xong',
          member_kind: 'VIRTUAL_INDIVIDUAL',
          default_weight: 1,
          sponsored_by_member_id: '',
          contributions_paid: 100000,
          p2p_paid: 0,
          expense_shares: 100000,
          unsettled_advances: 0,
          net_position: 0,
          reference_code: 'DL1 NGOC',
          claim_token_hash: '',
          claim_role: 'MEMBER',
        },
        {
          member_id: 'm_p2p_payer',
          display_name: 'Bình P2P',
          member_kind: 'VIRTUAL_INDIVIDUAL',
          default_weight: 1,
          sponsored_by_member_id: '',
          contributions_paid: 0,
          p2p_paid: 0,
          expense_shares: 300000,
          unsettled_advances: 0,
          net_position: -300000,
          reference_code: 'DL1 BINH',
          claim_token_hash: '',
          claim_role: 'MEMBER',
        },
        {
          member_id: 'm_pool_payer',
          display_name: 'Chi Quỹ',
          member_kind: 'VIRTUAL_INDIVIDUAL',
          default_weight: 1,
          sponsored_by_member_id: '',
          contributions_paid: 0,
          p2p_paid: 0,
          expense_shares: 150000,
          unsettled_advances: 0,
          net_position: -150000,
          reference_code: 'DL1 CHI',
          claim_token_hash: '',
          claim_role: 'MEMBER',
        },
        {
          member_id: 'm_refund_pool',
          display_name: 'Dương Hoàn',
          member_kind: 'VIRTUAL_INDIVIDUAL',
          default_weight: 1,
          sponsored_by_member_id: '',
          contributions_paid: 300000,
          p2p_paid: 0,
          expense_shares: 150000,
          unsettled_advances: 0,
          net_position: 150000,
          reference_code: 'DL1 DUONG',
          claim_token_hash: '',
          claim_role: 'MEMBER',
        },
        {
          member_id: 'm_recv_a',
          display_name: 'Receiver A',
          member_kind: 'VIRTUAL_INDIVIDUAL',
          default_weight: 1,
          sponsored_by_member_id: '',
          contributions_paid: 350000,
          p2p_paid: 0,
          expense_shares: 150000,
          unsettled_advances: 0,
          net_position: 200000,
          payment_bank_bin: '970436',
          payment_bank_name: 'Vietcombank',
          payment_account_no: '11112222',
          payment_account_name: 'RECEIVER A',
          reference_code: 'DL1 RECVA',
          claim_token_hash: '',
          claim_role: 'MEMBER',
        },
        {
          member_id: 'm_recv_b',
          display_name: 'Receiver B',
          member_kind: 'VIRTUAL_INDIVIDUAL',
          default_weight: 1,
          sponsored_by_member_id: '',
          contributions_paid: 250000,
          p2p_paid: 0,
          expense_shares: 150000,
          unsettled_advances: 0,
          net_position: 100000,
          payment_bank_bin: '970407',
          payment_bank_name: 'Techcombank',
          payment_account_no: '33334444',
          payment_account_name: 'RECEIVER B',
          reference_code: 'DL1 RECVB',
          claim_token_hash: '',
          claim_role: 'MEMBER',
        },
      ],
      recent_transactions: [],
      settlement_transfers: [
        {
          from_member_id: 'm_pool_payer',
          to_member_id: 'SYSTEM_POOL',
          from_name: 'Chi Quỹ',
          to_name: 'Quỹ chung',
          amount: 150000,
          status: 'PENDING',
        },
        {
          from_member_id: 'SYSTEM_POOL',
          to_member_id: 'm_refund_pool',
          from_name: 'Quỹ chung',
          to_name: 'Dương Hoàn',
          amount: 150000,
          status: 'PENDING',
        },
        {
          from_member_id: 'm_p2p_payer',
          to_member_id: 'm_recv_b',
          from_name: 'Bình P2P',
          to_name: 'Receiver B',
          amount: 100000,
          status: 'PENDING',
        },
        {
          from_member_id: 'm_p2p_payer',
          to_member_id: 'm_recv_a',
          from_name: 'Bình P2P',
          to_name: 'Receiver A',
          amount: 200000,
          status: 'PENDING',
        },
        {
          from_member_id: 'm_paid',
          to_member_id: 'SYSTEM_POOL',
          from_name: 'Ngọc Đã Xong',
          to_name: 'Quỹ chung',
          amount: 100000,
          status: 'PAID',
        },
      ],
      updated_at: '2026-12-06T12:00:00.000Z',
    };

    fetchPublicCycleMock.mockResolvedValueOnce(mergedProjection);

    render(
      <PublicCyclePage
        publicToken="pub_merged_123"
        lang="vi"
        onExitToApp={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Chuyến Đi Đà Lạt')).toBeTruthy();
    });

    // Standalone Settlement Plan section is removed
    expect(screen.queryByText(/^Lệnh quyết toán/)).toBeNull();

    // Each involved member row displays its single inline transfer line
    expect(screen.getByText('Chuyển Receiver A · 200.000 ₫ (+1 lệnh)')).toBeTruthy();
    expect(screen.getByText('Chuyển Quỹ chung')).toBeTruthy();
    expect(screen.getByText('Quỹ chung hoàn')).toBeTruthy();
    expect(screen.getByText('Đã chuyển Quỹ chung · 100.000 ₫')).toBeTruthy();

    // Action-priority sort places debtors & refund recipients ahead of settled 0 ₫ members
    const memberRows = screen
      .getAllByRole('button')
      .filter((btn) => btn.getAttribute('aria-pressed') !== null);
    expect(memberRows.map((btn) => btn.textContent)).toEqual([
      expect.stringContaining('Bình P2P'),
      expect.stringContaining('Chi Quỹ'),
      expect.stringContaining('Receiver A'),
      expect.stringContaining('Dương Hoàn'),
      expect.stringContaining('Receiver B'),
      expect.stringContaining('Ngọc Đã Xong'),
    ]);

    // Selecting multi-P2P member opens Personal Summary with both transfers & switches VietQR target
    fireEvent.click(memberRows[0]);
    expect(screen.getByText('Lệnh quyết toán liên quan')).toBeTruthy();
    expect(screen.getByText('Tài khoản nhận trực tiếp của Receiver A')).toBeTruthy();
    expect(screen.getByText('11112222')).toBeTruthy();

    const p2pSecondBtn = screen.getByRole('button', { name: /Bình P2P.*Receiver B/i });
    fireEvent.click(p2pSecondBtn);
    expect(screen.getByText('Tài khoản nhận trực tiếp của Receiver B')).toBeTruthy();
    expect(screen.getByText('33334444')).toBeTruthy();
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
