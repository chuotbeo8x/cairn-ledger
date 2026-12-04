// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemberSplitGrid } from '../src/components/composer/MemberSplitGrid.tsx';
import { SplitMode, SYSTEM_POOL_ID, WorkspaceMember } from '../src/types/ledger.ts';

afterEach(() => {
  cleanup();
});

const members: WorkspaceMember[] = [
  {
    id: 'm1',
    workspace_id: 'ws_1',
    user_id: 'u1',
    display_name: 'An Nguyễn',
    member_kind: 'REAL',
    base_role: 'OWNER',
    default_weight: 1,
    sponsored_by_member_id: '',
    sub_group_id: 'sg1',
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
    display_name: 'Bình Trần',
    member_kind: 'REAL',
    base_role: 'MEMBER',
    default_weight: 2,
    sponsored_by_member_id: '',
    sub_group_id: 'sg2',
    claim_token: '',
    status: 'ACTIVE',
    merged_into_member_id: '',
    payment_bank_bin: '',
    payment_account_no: '',
    payment_account_name: '',
    created_at: '2026-01-01T00:00:00.000Z',
  },
];

describe('MemberSplitGrid UI interactions', () => {
  it('merges Select All / Unselect All into a single toggle button and switches split modes', () => {
    const onChangeSelected = vi.fn();
    const onChangeSplitMode = vi.fn();
    const subGroupNameById = new Map<string, string>([
      ['sg1', 'Nhóm A'],
      ['sg2', 'Nhóm B'],
    ]);

    const { rerender } = render(
      <MemberSplitGrid
        txType="EXPENSE"
        lang="vi"
        baseCurrency="VND"
        activeMembers={members}
        splitMode="EQUAL"
        onChangeSplitMode={onChangeSplitMode}
        selectedBeneficiaries={['m1', 'm2']}
        onChangeSelectedBeneficiaries={onChangeSelected}
        onToggleBeneficiary={vi.fn()}
        onQuickSelectGroup={vi.fn()}
        subGroupBuckets={[
          { id: 'sg1', name: 'Nhóm A', memberIds: ['m1'] },
          { id: 'sg2', name: 'Nhóm B', memberIds: ['m2'] },
        ]}
        subGroupNameById={subGroupNameById}
        weightMap={{ m1: '1', m2: '2' }}
        onChangeWeightMap={vi.fn()}
        exactMap={{}}
        onChangeExactMap={vi.fn()}
        pctMap={{}}
        onChangePctMap={vi.fn()}
        splitPreview={{
          splits: [
            { member_id: 'm1', weight: 1, amount: 50_000 },
            { member_id: 'm2', weight: 1, amount: 50_000 },
          ],
          remainderAssignedTo: null,
          remainderAmount: 0,
          error: null,
        }}
        memberName={(id) => (id === SYSTEM_POOL_ID ? 'Quỹ chung' : id)}
      />,
    );

    // No standalone "Bỏ chọn" button exists; single "Tất cả (2)" button toggles unselect all
    expect(screen.queryByText('Bỏ chọn')).toBeNull();
    const toggleAllBtn = screen.getByRole('button', { name: /Tất cả \(2\)/i });
    fireEvent.click(toggleAllBtn);
    expect(onChangeSelected).toHaveBeenCalledWith([]);

    // Switch split mode to WEIGHTED -> click "Số suất"
    fireEvent.click(screen.getByRole('button', { name: 'Số suất' }));
    expect(onChangeSplitMode).toHaveBeenCalledWith('WEIGHTED' satisfies SplitMode);

    // Rerender in WEIGHTED mode with m1 selected and verify share input is present
    rerender(
      <MemberSplitGrid
        txType="EXPENSE"
        lang="vi"
        baseCurrency="VND"
        activeMembers={members}
        splitMode="WEIGHTED"
        onChangeSplitMode={onChangeSplitMode}
        selectedBeneficiaries={['m1']}
        onChangeSelectedBeneficiaries={onChangeSelected}
        onToggleBeneficiary={vi.fn()}
        onQuickSelectGroup={vi.fn()}
        subGroupBuckets={[]}
        subGroupNameById={subGroupNameById}
        weightMap={{ m1: '1.5', m2: '2' }}
        onChangeWeightMap={vi.fn()}
        exactMap={{}}
        onChangeExactMap={vi.fn()}
        pctMap={{}}
        onChangePctMap={vi.fn()}
        splitPreview={{
          splits: [{ member_id: 'm1', weight: 1.5, amount: 100_000 }],
          remainderAssignedTo: null,
          remainderAmount: 0,
          error: null,
        }}
        memberName={(id) => id}
      />,
    );

    expect(screen.getByLabelText('Số suất của An Nguyễn')).toBeTruthy();
    expect(screen.queryByLabelText('Số suất của Bình Trần')).toBeNull();
  });
});
