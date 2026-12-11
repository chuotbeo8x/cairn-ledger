// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { JoinedSubGroupsBadge, SubGroupMultiSelect } from '../src/components/SubGroupDropdowns.tsx';
import { SubGroup } from '../src/types/ledger.ts';

afterEach(() => {
  cleanup();
});

const subGroups: SubGroup[] = [
  {
    id: 'sg_1',
    workspace_id: 'ws_1',
    name: 'Crabbike',
    kind: 'DEPARTMENT',
    leader_member_id: '',
    budget_cap: 0,
    created_at: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'sg_2',
    workspace_id: 'ws_1',
    name: 'The 18th Place',
    kind: 'DEPARTMENT',
    leader_member_id: '',
    budget_cap: 0,
    created_at: '2026-01-01T00:00:00.000Z',
  },
];

describe('JoinedSubGroupsBadge', () => {
  it('renders single group inline and collapses 2+ groups into an interactive dropdown', () => {
    const { rerender } = render(
      <JoinedSubGroupsBadge subGroups={[subGroups[0]]} lang="vi" />,
    );
    expect(screen.getByText('Crabbike')).toBeTruthy();

    const onSelectGroup = vi.fn();
    rerender(
      <JoinedSubGroupsBadge subGroups={subGroups} lang="vi" onSelectGroup={onSelectGroup} />,
    );

    const trigger = screen.getByRole('button', { name: /2 nhóm/i });
    fireEvent.click(trigger);

    expect(screen.getByRole('menuitem', { name: /Crabbike/i })).toBeTruthy();
    const secondItem = screen.getByRole('menuitem', { name: /The 18th Place/i });
    fireEvent.click(secondItem);
    expect(onSelectGroup).toHaveBeenCalledWith('sg_2');
  });
});

describe('SubGroupMultiSelect', () => {
  it('toggles multiple sub-groups and supports clearing selection', () => {
    const onChange = vi.fn();
    render(
      <SubGroupMultiSelect
        subGroups={subGroups}
        selectedIds={['sg_1']}
        onChange={onChange}
        lang="vi"
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Crabbike/i }));
    fireEvent.click(screen.getByRole('option', { name: /The 18th Place/i }));
    expect(onChange).toHaveBeenCalledWith(['sg_1', 'sg_2']);

    fireEvent.click(screen.getByRole('button', { name: 'Bỏ chọn' }));
    expect(onChange).toHaveBeenCalledWith([]);
  });
});
