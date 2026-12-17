// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MembersSubGroupsView } from '../../src/views/MembersSubGroupsView.tsx';
import { FundsAccountsView } from '../../src/views/FundsAccountsView.tsx';
import { CycleHistoryView } from '../../src/views/CycleHistoryView.tsx';
import { resetMatrixStore, seedWorkspaceScenario } from './matrixHarness.ts';

vi.mock('firebase/firestore', async () => {
  const harness = await import('./matrixHarness.ts');
  return harness.createFirestoreMockExports();
});

vi.mock('../../src/lib/firebase.ts', async () => {
  const harness = await import('./matrixHarness.ts');
  return harness.createFirebaseLibMockExports();
});

beforeEach(() => {
  resetMatrixStore();
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('Matrix Chain 6: Workspace Switch Reset & Archived Isolation across Views', () => {
  it('clears search/forms and enforces archived read-only across Members, Funds, and CycleHistory when switching workspaces', () => {
    const wsA = seedWorkspaceScenario({
      workspaceId: 'ws_org_active',
      mode: 'ORGANIZATION',
      archived: false,
    });
    const wsB = seedWorkspaceScenario({
      workspaceId: 'ws_personal_archived',
      mode: 'PERSONAL',
      archived: true,
      cycleStatus: 'CLOSED',
    });

    // 1. MembersSubGroupsView: dirty search + open AddMemberSheet on wsA -> switch to archived wsB
    const membersRender = render(
      <MembersSubGroupsView
        workspace={wsA.workspace}
        cycle={wsA.cycle}
        members={wsA.allMembers}
        subGroups={[]}
        transactions={[]}
        contributionRequests={[]}
        settlementItems={[]}
        actorMember={wsA.owner}
        lang="vi"
        onOpenPublicRoute={() => {}}
        onToast={() => {}}
      />,
    );

    const memberSearch = screen.getByPlaceholderText('Tìm thành viên...') as HTMLInputElement;
    fireEvent.change(memberSearch, { target: { value: 'Dũng' } });
    expect(memberSearch.value).toBe('Dũng');

    fireEvent.click(screen.getAllByRole('button', { name: 'Thêm' })[0]);
    expect(screen.getByRole('dialog', { name: 'Thêm thành viên' })).toBeTruthy();

    membersRender.rerender(
      <MembersSubGroupsView
        workspace={wsB.workspace}
        cycle={wsB.cycle}
        members={wsB.allMembers}
        subGroups={[]}
        transactions={[]}
        contributionRequests={[]}
        settlementItems={[]}
        actorMember={wsB.owner}
        lang="vi"
        onOpenPublicRoute={() => {}}
        onToast={() => {}}
      />,
    );

    expect((screen.getByPlaceholderText('Tìm thành viên...') as HTMLInputElement).value).toBe('');
    expect(screen.queryByRole('dialog', { name: 'Thêm thành viên' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Thêm' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Tạo nhóm' })).toBeNull();
    expect(screen.getByRole('status').textContent).toContain('lưu trữ');
    cleanup();

    // 2. FundsAccountsView: open Add Fund form on wsA -> switch to archived wsB
    const fundsRender = render(
      <FundsAccountsView
        workspace={wsA.workspace}
        cycle={wsA.cycle}
        cycles={[wsA.cycle]}
        funds={[wsA.fund]}
        fundPermissions={[]}
        accounts={[wsA.account]}
        subGroups={[]}
        members={wsA.allMembers}
        transactions={[]}
        actorMember={wsA.owner}
        lang="vi"
        onToast={() => {}}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Thêm quỹ con' }));
    const fundNameInput = screen.getByPlaceholderText(/Tên quỹ con/) as HTMLInputElement;
    fireEvent.change(fundNameInput, { target: { value: 'Quỹ Nháp' } });
    expect(fundNameInput.value).toBe('Quỹ Nháp');

    fundsRender.rerender(
      <FundsAccountsView
        workspace={wsB.workspace}
        cycle={wsB.cycle}
        cycles={[wsB.cycle]}
        funds={[wsB.fund]}
        fundPermissions={[]}
        accounts={[wsB.account]}
        subGroups={[]}
        members={wsB.allMembers}
        transactions={[]}
        actorMember={wsB.owner}
        lang="vi"
        onToast={() => {}}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Thêm quỹ con' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Thêm tài khoản' })).toBeNull();
    expect(screen.queryByPlaceholderText(/Tên quỹ con/)).toBeNull();
    cleanup();

    // 3. CycleHistoryView: dirty search filter on wsA -> switch to archived wsB
    const cycleRender = render(
      <CycleHistoryView
        workspace={wsA.workspace}
        cycles={[wsA.cycle]}
        activeCycle={wsA.cycle}
        members={wsA.allMembers}
        funds={[wsA.fund]}
        accounts={[wsA.account]}
        transactions={[]}
        actorMember={wsA.owner}
        lang="vi"
        onSelectCycle={() => {}}
        onToast={() => {}}
      />,
    );

    const cycleSearch = screen.getByPlaceholderText(/Tìm theo tên kỳ|Tìm kỳ/i) as HTMLInputElement;
    fireEvent.change(cycleSearch, { target: { value: 'CK202612' } });
    expect(cycleSearch.value).toBe('CK202612');

    cycleRender.rerender(
      <CycleHistoryView
        workspace={wsB.workspace}
        cycles={[wsB.cycle]}
        activeCycle={wsB.cycle}
        members={wsB.allMembers}
        funds={[wsB.fund]}
        accounts={[wsB.account]}
        transactions={[]}
        actorMember={wsB.owner}
        lang="vi"
        onSelectCycle={() => {}}
        onToast={() => {}}
      />,
    );
    expect((screen.getByPlaceholderText(/Tìm theo tên kỳ|Tìm kỳ/i) as HTMLInputElement).value).toBe(
      '',
    );
    expect(screen.queryByRole('button', { name: /Tạo kỳ mới|Mở kỳ mới/i })).toBeNull();
  });
});
