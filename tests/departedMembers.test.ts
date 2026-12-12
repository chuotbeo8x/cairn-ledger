import { describe, expect, it } from 'vitest';
import {
  departedWithBalanceIds,
  isDepartedStatus,
  splitPositionsByStanding,
} from '../src/core/departedMembers.ts';
import type { MemberNetPosition } from '../src/core/ledgerMath.ts';
import type { MemberStatus, WorkspaceMember } from '../src/types/ledger.ts';

function pos(member_id: string, net_position: number): MemberNetPosition {
  return {
    member_id,
    display_name: member_id,
    member_kind: 'REAL',
    default_weight: 1,
    sponsored_by_member_id: '',
    contributions_paid: 0,
    p2p_expenses_paid: 0,
    expense_shares: 0,
    unsettled_advances: 0,
    net_position,
  };
}

function member(id: string, status: MemberStatus): WorkspaceMember {
  return { id, status } as WorkspaceMember;
}

describe('departed members in the balance table', () => {
  const members = [
    member('An', 'ACTIVE'),
    member('Binh', 'ACTIVE'),
    member('Cuong', 'EXITED'),
    member('Dung', 'EXITED'),
    member('Em', 'ANONYMIZED'),
  ];
  const positions = [pos('An', 20_000), pos('Binh', 0), pos('Cuong', -30_000), pos('Dung', 0), pos('Em', 10_000)];

  it('treats exited and anonymized members as departed', () => {
    expect(isDepartedStatus('EXITED')).toBe(true);
    expect(isDepartedStatus('ANONYMIZED')).toBe(true);
    expect(isDepartedStatus('ACTIVE')).toBe(false);
    expect(isDepartedStatus(undefined)).toBe(false);
  });

  it('keeps current members, even at zero, and lists only departed members with money still open', () => {
    const { current, departed } = splitPositionsByStanding(positions, members);
    expect(current.map((p) => p.member_id)).toEqual(['An', 'Binh']);
    expect(departed.map((p) => p.member_id)).toEqual(['Cuong', 'Em']);
  });

  it('pre-selects departed members with a balance for closing the cycle', () => {
    expect(departedWithBalanceIds(positions, members)).toEqual(['Cuong', 'Em']);
  });
});
