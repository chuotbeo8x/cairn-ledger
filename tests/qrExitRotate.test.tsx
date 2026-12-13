// @vitest-environment jsdom
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Cycle, Workspace, WorkspaceMember } from '../src/types/ledger';

const {
  askConfirmMock,
  rotateMock,
  fetchInviteMock,
  setLifecycleMock,
} = vi.hoisted(() => ({
  askConfirmMock: vi.fn(),
  rotateMock: vi.fn(),
  fetchInviteMock: vi.fn(),
  setLifecycleMock: vi.fn(),
}));

vi.mock('../src/components/ConfirmHost.tsx', () => ({
  askConfirm: (req: unknown) => askConfirmMock(req),
}));

vi.mock('../src/services/ledger/offlineAndSharingService.ts', () => ({
  fetchWorkspaceInvite: (token: string) => fetchInviteMock(token),
  rotateWorkspaceJoinToken: (params: unknown) => rotateMock(params),
}));

vi.mock('../src/services/ledger/memberAndSubGroupService.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/services/ledger/memberAndSubGroupService.ts')>();
  return {
    ...actual,
    setMemberLifecycleStatus: (params: unknown) => setLifecycleMock(params),
  };
});

import { isQrJoinedMember, maybeRotateQrAfterMemberExit } from '../src/core/departedMembers';
import { MemberProfilePanel } from '../src/components/MemberProfilePanel';

const ws: Workspace = {
  id: 'ws_qr_1',
  name: 'Quỹ Đội Bóng',
  mode: 'GROUP',
  base_currency: 'VND',
  approval_required: false,
  default_settlement_mode: 'POOL_ONLY',
  default_rollover_mode: 'FULL_ROLLOVER',
  owner_uid: 'uid_owner',
  member_uids: ['uid_owner', 'uid_qr_joiner'],
  member_roles: { uid_owner: 'OWNER', uid_qr_joiner: 'MEMBER' },
  join_token: 'tok_old_qr_12345',
  next_server_seq: 1,
  last_claimed_member_id: 'mem_join_uid_qr_joiner',
  archived: false,
  created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-01T00:00:00Z',
};

const cycle: Cycle = {
  id: 'cyc_1',
  workspace_id: ws.id,
  name: 'Tháng 12',
  code: 'T12',
  status: 'OPEN',
  settlement_mode: 'POOL_ONLY',
  rollover_mode: 'FULL_ROLLOVER',
  public_token: 'pub_1',
  privacy_masked: false,
  opening_pool_balance: 0,
  source_cycle_id: '',
  start_date: '2026-12-01',
  end_date: '',
  closed_at: '',
  created_at: '2026-12-01T00:00:00Z',
};

const owner: WorkspaceMember = {
  id: 'mem_owner',
  workspace_id: ws.id,
  user_id: 'uid_owner',
  display_name: 'Chủ quỹ',
  member_kind: 'REAL',
  base_role: 'OWNER',
  default_weight: 1,
  sponsored_by_member_id: '',
  sub_group_id: '',
  claim_token: '',
  status: 'ACTIVE',
  merged_into_member_id: '',
  payment_bank_bin: '',
  payment_account_no: '',
  payment_account_name: '',
  created_at: '2026-12-01T00:00:00Z',
};

const qrMember: WorkspaceMember = {
  id: 'mem_join_uid_qr_joiner',
  workspace_id: ws.id,
  user_id: 'uid_qr_joiner',
  display_name: 'Bạn Quét QR',
  member_kind: 'REAL',
  base_role: 'MEMBER',
  default_weight: 1,
  sponsored_by_member_id: '',
  sub_group_id: '',
  claim_token: '',
  claimed_with_token: 'tok_old_qr_12345',
  status: 'ACTIVE',
  merged_into_member_id: '',
  payment_bank_bin: '',
  payment_account_no: '',
  payment_account_name: '',
  created_at: '2026-12-02T00:00:00Z',
};

const manualMember: WorkspaceMember = {
  ...owner,
  id: 'mem_manual_2',
  user_id: '',
  display_name: 'Thành viên thủ công',
  member_kind: 'VIRTUAL_INDIVIDUAL',
  base_role: 'MEMBER',
};

describe('QR-joined member exit prompts owner to rotate QR code', () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
    setLifecycleMock.mockResolvedValue(undefined);
    fetchInviteMock.mockResolvedValue({
      join_token: 'tok_old_qr_12345',
      default_role: 'VIEWER',
      is_active: true,
    });
    rotateMock.mockResolvedValue({
      join_token: 'tok_new_qr_67890',
      default_role: 'VIEWER',
      is_active: true,
    });
  });

  it('asks owner and rotates join token when confirmed, skips when declined or non-QR member', async () => {
    expect(isQrJoinedMember(qrMember)).toBe(true);
    expect(isQrJoinedMember(manualMember)).toBe(false);

    // Non-QR member never triggers QR rotation prompt
    const toastSpy = vi.fn();
    await maybeRotateQrAfterMemberExit({
      workspace: ws,
      exitedMember: manualMember,
      actorMember: owner,
      members: [owner, qrMember, manualMember],
      lang: 'vi',
      onToast: toastSpy,
    });
    expect(askConfirmMock).not.toHaveBeenCalled();

    // Owner declines QR rotation -> does not rotate
    askConfirmMock.mockResolvedValueOnce(false);
    const declined = await maybeRotateQrAfterMemberExit({
      workspace: ws,
      exitedMember: qrMember,
      actorMember: owner,
      members: [owner, qrMember],
      lang: 'vi',
      onToast: toastSpy,
    });
    expect(declined).toBe(false);
    expect(rotateMock).not.toHaveBeenCalled();

    // Owner confirms QR rotation -> calls rotateWorkspaceJoinToken keeping old defaultRole
    askConfirmMock.mockResolvedValueOnce(true);
    const rotated = await maybeRotateQrAfterMemberExit({
      workspace: ws,
      exitedMember: qrMember,
      actorMember: owner,
      members: [owner, qrMember],
      lang: 'vi',
      onToast: toastSpy,
    });
    expect(rotated).toBe(true);
    expect(rotateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        workspace: ws,
        oldToken: 'tok_old_qr_12345',
        defaultRole: 'VIEWER',
        actor: owner,
      }),
    );
    expect(toastSpy).toHaveBeenCalledWith(expect.stringContaining('Mã QR cũ đã hết hiệu lực'));
  });

  it('MemberProfilePanel prompts owner to rotate QR when marking a QR-joined member EXITED', async () => {
    const toastSpy = vi.fn();
    askConfirmMock.mockResolvedValueOnce(true);

    render(
      <MemberProfilePanel
        workspace={ws}
        cycle={cycle}
        member={qrMember}
        members={[owner, qrMember]}
        subGroups={[]}
        transactions={[]}
        contributionRequests={[]}
        settlementItems={[]}
        actorMember={owner}
        lang="vi"
        onBack={vi.fn()}
        onOpenPublicRoute={vi.fn()}
        onToast={toastSpy}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Đánh dấu đã rời nhóm/i }));

    await waitFor(() => {
      expect(setLifecycleMock).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'EXITED', member: qrMember }),
      );
      expect(rotateMock).toHaveBeenCalledTimes(1);
    });
  });
});
