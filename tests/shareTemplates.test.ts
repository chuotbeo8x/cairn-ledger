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

  it('lists unpaid contribution rounds in personal and group reminder messages (vi & en)', () => {
    const memberWithTwoRounds = makeShareMember('m_2', 0, {
      display_name: 'Bình',
      unpaid_contribution_due: 600_000,
      reference_code: 'T11 D1 M02',
      unpaid_contribution_items: [
        {
          title: 'Quỹ tháng 11',
          remaining_amount: 300_000,
          reference_code: 'T11 D1 M02',
          carried_from_cycle_name: 'Tháng 11',
        },
        {
          title: 'Quỹ tháng 12',
          remaining_amount: 300_000,
          reference_code: 'T12 D1 M02',
        },
      ],
    });

    const personalVi = buildPersonalMemberMessage({
      workspaceName: 'CLB Cầu Lông',
      cycleName: 'Tháng 12/2026',
      cycleStatus: 'OPEN',
      currency: 'VND',
      member: memberWithTwoRounds,
      bank: { bankName: 'VCB', accountNumber: '123456', accountHolder: 'AN' },
      personalUrl: 'https://fundhub.app/p/pub_1',
      lang: 'vi',
    });
    expect(personalVi).toContain('• Cần đóng (đợt thu quỹ): 600.000 ₫');
    expect(personalVi).toContain('  - Quỹ tháng 11: 300.000 ₫ (ND: T11 D1 M02)');
    expect(personalVi).toContain('  - Quỹ tháng 12: 300.000 ₫ (ND: T12 D1 M02)');

    const reminderVi = buildReminderMessage({
      workspaceName: 'CLB Cầu Lông',
      cycleName: 'Tháng 12/2026',
      cycleStatus: 'OPEN',
      currency: 'VND',
      members: [
        memberWithTwoRounds,
        makeShareMember('m_fallback', 0, {
          display_name: 'Chi',
          unpaid_contribution_due: 200_000,
          reference_code: 'T11 D2 M03',
          unpaid_contribution_items: [
            {
              title: 'Quỹ sinh hoạt',
              remaining_amount: 200_000,
              reference_code: 'T11 D2 M03',
              carried_from_cycle_name: 'kỳ trước',
            },
          ],
        }),
      ],
      publicUrl: 'https://fundhub.app/p/pub_1',
      lang: 'vi',
    });
    expect(reminderVi).toContain('NHẮC ĐÓNG QUỸ — CLB Cầu Lông (T12/2026)');
    expect(reminderVi).toContain('1. Bình — 600.000 ₫ (ND: T11 D1 M02)');
    expect(reminderVi).toContain('   - Quỹ tháng 11: 300.000 ₫');
    expect(reminderVi).toContain('   - Quỹ tháng 12: 300.000 ₫');
    expect(reminderVi).toContain('2. Chi — 200.000 ₫ (ND: T11 D2 M03)');
    expect(reminderVi).toContain('   - Quỹ sinh hoạt (nợ kỳ trước): 200.000 ₫');

    const memberEn = makeShareMember('m_2', 0, {
      display_name: 'Binh',
      unpaid_contribution_due: 600_000,
      reference_code: 'T11 D1 M02',
      unpaid_contribution_items: [
        {
          title: 'Nov Fund',
          remaining_amount: 300_000,
          reference_code: 'T11 D1 M02',
          carried_from_cycle_name: 'Nov',
        },
        {
          title: 'Dec Fund',
          remaining_amount: 300_000,
          reference_code: 'T12 D1 M02',
        },
      ],
    });

    const personalEn = buildPersonalMemberMessage({
      workspaceName: 'Badminton Club',
      cycleName: 'Dec 2026',
      cycleStatus: 'OPEN',
      currency: 'VND',
      member: memberEn,
      bank: { bankName: 'VCB', accountNumber: '123456', accountHolder: 'AN' },
      personalUrl: 'https://fundhub.app/p/pub_1',
      lang: 'en',
    });
    expect(personalEn).toContain('• Contribution Due: 600.000 ₫');
    expect(personalEn).toContain('  - Nov Fund: 300.000 ₫ (Ref: T11 D1 M02)');
    expect(personalEn).toContain('  - Dec Fund: 300.000 ₫ (Ref: T12 D1 M02)');

    const reminderEn = buildReminderMessage({
      workspaceName: 'Badminton Club',
      cycleName: 'Dec 2026',
      cycleStatus: 'OPEN',
      currency: 'VND',
      members: [memberEn],
      publicUrl: 'https://fundhub.app/p/pub_1',
      lang: 'en',
    });
    expect(reminderEn).toContain('1. Binh — 600.000 ₫ (Ref: T11 D1 M02)');
    expect(reminderEn).toContain('   - Nov Fund: 300.000 ₫');
    expect(reminderEn).toContain('   - Dec Fund: 300.000 ₫');
  });

  it('avoids redundant ref for single round when bank section matches, and truncates >3 items in group reminder', () => {
    const singleRoundSameRef = makeShareMember('m_1', 0, {
      display_name: 'An',
      unpaid_contribution_due: 500_000,
      reference_code: 'T12 M01',
      unpaid_contribution_items: [
        {
          title: 'Quỹ tháng 12',
          remaining_amount: 500_000,
          reference_code: 'T12 M01',
        },
      ],
    });
    const personalSingleSame = buildPersonalMemberMessage({
      workspaceName: 'Club',
      cycleName: 'T12',
      cycleStatus: 'OPEN',
      currency: 'VND',
      member: singleRoundSameRef,
      bank: { bankName: 'VCB', accountNumber: '123456', accountHolder: 'AN' },
      personalUrl: '',
      lang: 'vi',
    });
    expect(personalSingleSame).toContain('  - Quỹ tháng 12: 500.000 ₫\n');
    expect(personalSingleSame).toContain('• Nội dung CK: T12 M01');

    const singleRoundDiffRef = makeShareMember('m_1b', 0, {
      display_name: 'An',
      unpaid_contribution_due: 500_000,
      reference_code: 'T12 M01',
      unpaid_contribution_items: [
        {
          title: 'Quỹ tháng 12',
          remaining_amount: 500_000,
          reference_code: 'T12 D2 M01',
        },
      ],
    });
    const personalSingleDiff = buildPersonalMemberMessage({
      workspaceName: 'Club',
      cycleName: 'T12',
      cycleStatus: 'OPEN',
      currency: 'VND',
      member: singleRoundDiffRef,
      bank: { bankName: 'VCB', accountNumber: '123456', accountHolder: 'AN' },
      personalUrl: '',
      lang: 'vi',
    });
    expect(personalSingleDiff).toContain('  - Quỹ tháng 12: 500.000 ₫ (ND: T12 D2 M01)');

    const sevenRoundsMember = makeShareMember('m_many', 0, {
      display_name: 'Dũng',
      unpaid_contribution_due: 700_000,
      reference_code: 'T12 M04',
      unpaid_contribution_items: [
        { title: 'Đợt 1', remaining_amount: 100_000, reference_code: 'D1' },
        { title: 'Đợt 2', remaining_amount: 100_000, reference_code: 'D2' },
        { title: 'Đợt 3', remaining_amount: 100_000, reference_code: 'D3' },
        { title: 'Đợt 4', remaining_amount: 100_000, reference_code: 'D4' },
        { title: 'Đợt 5', remaining_amount: 100_000, reference_code: 'D5' },
        { title: 'Đợt 6', remaining_amount: 100_000, reference_code: 'D6' },
        { title: 'Đợt 7', remaining_amount: 100_000, reference_code: 'D7' },
      ],
    });

    const reminderOverflowVi = buildReminderMessage({
      workspaceName: 'Club',
      cycleName: 'T12',
      cycleStatus: 'OPEN',
      currency: 'VND',
      members: [sevenRoundsMember],
      publicUrl: '',
      lang: 'vi',
    });
    expect(reminderOverflowVi).toContain('1. Dũng — 700.000 ₫ (ND: T12 M04)');
    expect(reminderOverflowVi).toContain('   - Đợt 1: 100.000 ₫');
    expect(reminderOverflowVi).toContain('   - Đợt 5: 100.000 ₫');
    expect(reminderOverflowVi).toContain('   - +2 đợt khác: 200.000 ₫');
    expect(reminderOverflowVi).not.toContain('Đợt 6');

    const reminderOverflowEn = buildReminderMessage({
      workspaceName: 'Club',
      cycleName: 'Dec',
      cycleStatus: 'OPEN',
      currency: 'VND',
      members: [sevenRoundsMember],
      publicUrl: '',
      lang: 'en',
    });
    expect(reminderOverflowEn).toContain('1. Dũng — 700.000 ₫ (Ref: T12 M04)');
    expect(reminderOverflowEn).toContain('   - Đợt 1: 100.000 ₫');
    expect(reminderOverflowEn).toContain('   - +2 more: 200.000 ₫');
  });

  it('shows per-member specific rounds cleanly for 5 debtors (deduping month & formatting dates) and indexes at >= 10 debtors', () => {
    const items5 = [
      {
        title: 'Quỹ tháng 1/2027',
        remaining_amount: 1_000_000,
        reference_code: 'R1',
        carried_from_cycle_name: 'Chu kỳ Tháng 01/2027',
      },
      {
        title: 'Đóng quỹ hàng tháng (2026-12-17)',
        remaining_amount: 500_000,
        reference_code: 'R2',
        carried_from_cycle_name: 'Chu kỳ Tháng 12/2026',
      },
      {
        title: 'Đóng quỹ hàng tháng (2026-12-17)',
        remaining_amount: 500_000,
        reference_code: 'R3',
        carried_from_cycle_name: 'Chu kỳ Tháng 01/2027',
      },
      {
        title: 'Đóng quỹ hàng tháng (2026-12-17)',
        remaining_amount: 500_000,
        reference_code: 'R4',
        carried_from_cycle_name: 'Chu kỳ Tháng 01/2027',
      },
      {
        title: 'Thu tuần (2026-12-17)',
        remaining_amount: 500_000,
        reference_code: 'R5',
      },
    ];
    const fiveDebtors = ['Chuột Béo', 'Thành viên 1', 'Thành viên 2', 'Thành viên 3', 'Thành viên 4'].map(
      (name, idx) =>
        makeShareMember(`m_${idx}`, 0, {
          display_name: name,
          unpaid_contribution_due: name === 'Thành viên 3' ? 2_500_000 : 3_000_000,
          reference_code: `2027M03 M0${idx + 1}`,
          unpaid_contribution_items: name === 'Thành viên 3' ? [items5[0], items5[2], items5[3], items5[4]] : items5,
        }),
    );

    const fiveMembersVi = buildReminderMessage({
      workspaceName: 'Quỹ Test',
      cycleName: 'Chu kỳ Tháng 03/2027',
      cycleStatus: 'OPEN',
      currency: 'VND',
      members: fiveDebtors,
      publicUrl: 'https://fundhub.cc/p/test',
      lang: 'vi',
    });
    expect(fiveMembersVi).toContain('NHẮC ĐÓNG QUỸ — Quỹ Test (T03/2027)');
    expect(fiveMembersVi).toContain('1. Chuột Béo — 3.000.000 ₫ (ND: 2027M03 M01)');
    expect(fiveMembersVi).toContain('   - Quỹ tháng 1/2027: 1.000.000 ₫');
    expect(fiveMembersVi).not.toContain('Quỹ tháng 1/2027 (T01/2027)');
    expect(fiveMembersVi).toContain('   - Đóng quỹ hàng tháng (T12/2026): 500.000 ₫');
    expect(fiveMembersVi).toContain('   - Đóng quỹ hàng tháng ×2 (T01/2027): 1.000.000 ₫');
    expect(fiveMembersVi).toContain('   - Thu tuần (17/12/2026): 500.000 ₫');
    expect(fiveMembersVi).toContain('5. Thành viên 3 — 2.500.000 ₫ (ND: 2027M03 M04)');

    // Large group (>= 10 debtors & >= 4 rounds): uses indexed directory (1)(2)... with explicit per-member tags
    const tenDebtors = Array.from({ length: 10 }, (_, idx) =>
      makeShareMember(`m_big_${idx}`, 0, {
        display_name: `TV ${idx + 1}`,
        unpaid_contribution_due: idx === 9 ? 2_500_000 : 3_000_000,
        reference_code: `2027M03 M${String(idx + 1).padStart(2, '0')}`,
        unpaid_contribution_items: idx === 9 ? [items5[0], items5[2], items5[3], items5[4]] : items5,
      }),
    );

    const indexedVi = buildReminderMessage({
      workspaceName: 'Quỹ Test',
      cycleName: 'Chu kỳ Tháng 03/2027',
      cycleStatus: 'OPEN',
      currency: 'VND',
      members: tenDebtors,
      publicUrl: '',
      lang: 'vi',
    });
    expect(indexedVi).toContain('(1) Quỹ tháng 1/2027: 1.000.000 ₫');
    expect(indexedVi).toContain('(2) Đóng quỹ hàng tháng (T12/2026): 500.000 ₫');
    expect(indexedVi).toContain('(3) Đóng quỹ hàng tháng (T01/2027): 500.000 ₫');
    expect(indexedVi).toContain('(4) Thu tuần (17/12/2026): 500.000 ₫');
    expect(indexedVi).toContain('1. TV 1: 3.000.000 ₫ (thiếu (1)(2)(3)×2(4) · ND: 2027M03 M01)');
    expect(indexedVi).toContain('10. TV 10: 2.500.000 ₫ (thiếu (1)(3)×2(4) · ND: 2027M03 M10)');
  });

  it('preserves legacy format when member only has expense debt without contribution items', () => {
    const expenseDebtor = makeShareMember('m_exp', -250_000, {
      display_name: 'Hà',
      reference_code: 'T12 M05',
    });

    const reminderVi = buildReminderMessage({
      workspaceName: 'Club',
      cycleName: 'T12',
      cycleStatus: 'OPEN',
      currency: 'VND',
      members: [expenseDebtor],
      publicUrl: '',
      lang: 'vi',
    });
    expect(reminderVi).toContain('• Hà: 250.000 ₫ (ND: T12 M05)');
    expect(reminderVi).not.toContain('[');

    const personalVi = buildPersonalMemberMessage({
      workspaceName: 'Club',
      cycleName: 'T12',
      cycleStatus: 'OPEN',
      currency: 'VND',
      member: expenseDebtor,
      personalUrl: '',
      lang: 'vi',
    });
    expect(personalVi).toContain('• Cần đóng thêm: 250.000 ₫');
    expect(personalVi).not.toContain('  - ');
  });
});
