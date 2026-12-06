import { describe, expect, it } from 'vitest';
import {
  buildGroupReportMessage,
  buildPersonalMemberMessage,
  buildPublicShareUrl,
  buildReminderMessage,
  formatCycleStatusFriendly,
  ShareMemberItem,
} from '../src/core/shareTemplates.ts';

function makeShareMember(id: string, netPosition: number, extra: Partial<ShareMemberItem> = {}): ShareMemberItem {
  return {
    member_id: id,
    display_name: `Member ${id}`,
    contributions_paid: netPosition >= 0 ? netPosition : 0,
    p2p_paid: 0,
    expense_shares: netPosition < 0 ? Math.abs(netPosition) : 0,
    net_position: netPosition,
    reference_code: `CK202612 ${id.toUpperCase()}`,
    ...extra,
  };
}

describe('shareTemplates Zalo/Messenger sharing helpers', () => {
  it('builds public URLs with base, claim (#m=), and member (#u=) fragments', () => {
    expect(buildPublicShareUrl({ publicToken: 'pub_123' })).toBe('/p/pub_123');
    expect(buildPublicShareUrl({ publicToken: 'pub_123', claimToken: 'tok/a b' })).toBe(
      '/p/pub_123#m=tok%2Fa%20b',
    );
    expect(buildPublicShareUrl({ publicToken: 'pub_123', memberId: 'mem_1' })).toBe(
      '/p/pub_123#u=mem_1',
    );
  });

  it('formats cycle statuses in Vietnamese and English', () => {
    expect(formatCycleStatusFriendly('OPEN', 'vi')).toBe('Đang hoạt động');
    expect(formatCycleStatusFriendly('SETTLING', 'vi')).toBe('Đang quyết toán');
    expect(formatCycleStatusFriendly('CLOSED', 'vi')).toBe('Đã khóa sổ');
    expect(formatCycleStatusFriendly('OPEN', 'en')).toBe('Active');
    expect(formatCycleStatusFriendly('SETTLING', 'en')).toBe('Settling');
    expect(formatCycleStatusFriendly('CLOSED', 'en')).toBe('Closed');
  });

  it('builds group report messages with sorted debtors, >15 overflow summary, and hides bank info when CLOSED', () => {
    const manyDebtors = Array.from({ length: 17 }, (_, i) =>
      makeShareMember(`d${i + 1}`, -(i + 1) * 10_000),
    );
    const msgVi = buildGroupReportMessage({
      workspaceName: 'Team Badminton',
      cycleName: 'Tháng 12/2026',
      cycleCode: 'CK-202612',
      cycleStatus: 'OPEN',
      currency: 'VND',
      poolBalance: 500_000,
      totalContributions: 1_000_000,
      totalExpenses: 500_000,
      members: manyDebtors,
      transfers: [
        {
          from_member_id: 'd17',
          to_member_id: 'SYSTEM_POOL',
          from_name: 'Member d17',
          to_name: 'Quỹ chung',
          amount: 170_000,
        },
      ],
      bank: {
        bankName: 'Vietcombank',
        accountNumber: '1234567890',
        accountHolder: 'NGUYEN VAN A',
      },
      publicUrl: 'https://fundhub.app/p/pub_123',
      lang: 'vi',
    });

    expect(msgVi).toContain('BÁO CÁO QUỸ: TEAM BADMINTON');
    expect(msgVi).toContain('Cần đóng thêm (17 thành viên)');
    expect(msgVi).toContain('...và 2 thành viên khác');
    expect(msgVi).toContain('Gợi ý chuyển khoản quyết toán:');
    expect(msgVi).toContain('STK: 1234567890');
    // Largest debtor appears first
    expect(msgVi.indexOf('Member d17')).toBeLessThan(msgVi.indexOf('Member d16'));

    // CLOSED cycle omits bank transfer info and shows settled message when 0 debtors
    const msgClosedEn = buildGroupReportMessage({
      workspaceName: 'Team Badminton',
      cycleName: 'Dec 2026',
      cycleCode: 'CK-202612',
      cycleStatus: 'CLOSED',
      currency: 'USD',
      poolBalance: 0,
      totalContributions: 100,
      totalExpenses: 100,
      members: [makeShareMember('m1', 0)],
      transfers: [],
      bank: {
        bankName: 'VCB',
        accountNumber: '1234567890',
        accountHolder: 'AN',
      },
      publicUrl: 'https://fundhub.app/p/pub_123',
      lang: 'en',
    });
    expect(msgClosedEn).toContain('All 1 members are settled for this cycle.');
    expect(msgClosedEn).not.toContain('1234567890');
  });

  it('builds reminder and personal messages across debtor, creditor, settled, virtual-claim, and CLOSED cases', () => {
    const settledReminder = buildReminderMessage({
      workspaceName: 'Hội Cà Phê',
      cycleName: 'T12',
      cycleStatus: 'OPEN',
      currency: 'VND',
      members: [makeShareMember('m1', 0)],
      publicUrl: 'https://fundhub.app/p/pub_123',
      lang: 'vi',
    });
    expect(settledReminder).toContain('Tất cả thành viên đã đóng đủ quỹ kỳ này.');

    const activeReminderEn = buildReminderMessage({
      workspaceName: 'Coffee Club',
      cycleName: 'Dec',
      cycleStatus: 'SETTLING',
      currency: 'USD',
      members: [makeShareMember('m1', -50), makeShareMember('m2', -20)],
      bank: { bankName: 'ACB', accountNumber: '998877', accountHolder: 'HOST' },
      publicUrl: 'https://fundhub.app/p/pub_123',
      lang: 'en',
    });
    expect(activeReminderEn).toContain('2 member(s) remaining');
    expect(activeReminderEn).toContain('998877');

    // Personal debtor + virtual claimable member
    const virtualDebtorMsg = buildPersonalMemberMessage({
      workspaceName: 'Nhóm Du Lịch',
      cycleName: 'T12',
      cycleStatus: 'OPEN',
      currency: 'VND',
      member: makeShareMember('m_virt', -150_000, {
        claim_token: 'claim_tok_123456',
        member_kind: 'VIRTUAL_INDIVIDUAL',
      }),
      bank: { bankName: 'MB Bank', accountNumber: '777888', accountHolder: 'THU QUY' },
      personalUrl: 'https://fundhub.app/p/pub_123#m=claim_tok_123456',
      lang: 'vi',
    });
    expect(virtualDebtorMsg).toContain('Cần đóng thêm:');
    expect(virtualDebtorMsg).toContain('777888');
    expect(virtualDebtorMsg).toContain('Nhận tài khoản');

    // Personal creditor + CLOSED cycle (should omit bank account)
    const creditorClosedMsg = buildPersonalMemberMessage({
      workspaceName: 'Trip',
      cycleName: 'Dec',
      cycleStatus: 'CLOSED',
      currency: 'USD',
      member: makeShareMember('m_cred', 80),
      bank: { bankName: 'MB', accountNumber: '777888', accountHolder: 'HOST' },
      personalUrl: 'https://fundhub.app/p/pub_123#u=m_cred',
      lang: 'en',
    });
    expect(creditorClosedMsg).toContain('Credit / Refundable:');
    expect(creditorClosedMsg).not.toContain('777888');
  });
});
