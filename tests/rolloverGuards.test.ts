import { describe, expect, it } from 'vitest';
import { describeRolloverBlocker, findRolloverBlockers } from '../src/core/rolloverGuards.ts';
import type { MemberNetPosition } from '../src/core/ledgerMath.ts';

function pos(member_id: string, net_position: number, member_kind: MemberNetPosition['member_kind'] = 'REAL'): MemberNetPosition {
  return {
    member_id,
    display_name: member_id,
    member_kind,
    default_weight: 1,
    sponsored_by_member_id: '',
    contributions_paid: 0,
    p2p_expenses_paid: 0,
    expense_shares: 0,
    unsettled_advances: 0,
    net_position,
  };
}

describe('findRolloverBlockers', () => {
  const positions = [pos('An', 50_000), pos('Binh', -30_000), pos('Khach', 20_000, 'VIRTUAL_INDIVIDUAL'), pos('Chi', 0)];

  it('allows a full rollover with a non-negative pool and nobody leaving', () => {
    expect(
      findRolloverBlockers({
        metrics: { pool_balance: 40_000, member_positions: positions },
        rolloverMode: 'FULL_ROLLOVER',
        exitingMemberIds: [],
        workspaceMode: 'GROUP',
      }),
    ).toEqual([]);
  });

  it('blocks a negative pool in every workspace mode', () => {
    for (const workspaceMode of ['PERSONAL', 'GROUP', 'ORGANIZATION'] as const) {
      const blockers = findRolloverBlockers({
        metrics: { pool_balance: -1, member_positions: [] },
        rolloverMode: 'FULL_ROLLOVER',
        exitingMemberIds: [],
        workspaceMode,
      });
      expect(blockers.map((b) => b.kind)).toEqual(['NEGATIVE_POOL']);
    }
  });

  it('blocks leaving members who are owed money, but not leaving debtors (they go to overdue debts)', () => {
    const blockers = findRolloverBlockers({
      metrics: { pool_balance: 40_000, member_positions: positions },
      rolloverMode: 'FULL_ROLLOVER',
      exitingMemberIds: ['An', 'Binh'],
      workspaceMode: 'GROUP',
    });
    expect(blockers).toHaveLength(1);
    expect(blockers[0].kind).toBe('EXITING_CREDIT');
    expect(blockers[0].kind === 'EXITING_CREDIT' && blockers[0].members.map((m) => m.member_id)).toEqual(['An']);
  });

  it('blocks modes that would drop balances of members who stay', () => {
    const poolOnly = findRolloverBlockers({
      metrics: { pool_balance: 40_000, member_positions: positions },
      rolloverMode: 'POOL_ONLY_ROLLOVER',
      exitingMemberIds: [],
      workspaceMode: 'GROUP',
    });
    expect(poolOnly[0].kind === 'DROPPED_BALANCES' && poolOnly[0].members.map((m) => m.member_id)).toEqual([
      'An',
      'Binh',
      'Khach',
    ]);
    const partial = findRolloverBlockers({
      metrics: { pool_balance: 40_000, member_positions: positions },
      rolloverMode: 'PARTIAL_ROLLOVER',
      exitingMemberIds: [],
      workspaceMode: 'ORGANIZATION',
    });
    expect(partial[0].kind === 'DROPPED_BALANCES' && partial[0].members.map((m) => m.member_id)).toEqual(['Khach']);
  });

  it('does not check member balances in a personal fund', () => {
    expect(
      findRolloverBlockers({
        metrics: { pool_balance: 40_000, member_positions: [pos('Me', 40_000)] },
        rolloverMode: 'POOL_ONLY_ROLLOVER',
        exitingMemberIds: [],
        workspaceMode: 'PERSONAL',
      }),
    ).toEqual([]);
  });

  it('explains each blocker in both languages', () => {
    const text = describeRolloverBlocker({ kind: 'NEGATIVE_POOL', amount: -300_000 }, 'vi', 'VND');
    expect(text).toContain('300.000 ₫');
    const en = describeRolloverBlocker({ kind: 'DROPPED_BALANCES', members: [pos('An', 50_000)] }, 'en', 'VND');
    expect(en).toContain('An (+50.000 ₫)');
  });
});
