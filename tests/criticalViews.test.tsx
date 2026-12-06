// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { User } from 'firebase/auth';
import { afterEach, describe, expect, it, vi } from 'vitest';

const postLedgerTransactionMock = vi.fn();
const fetchWorkspaceInviteMock = vi.fn();
const joinWorkspaceViaTokenMock = vi.fn();
const flushOfflineQueueMock = vi.fn();
const resolveQuarantinedItemMock = vi.fn();
const transitionCycleStateMock = vi.fn();
const removeOfflineTxMock = vi.fn().mockResolvedValue(undefined);
const signInWithGoogleMock = vi.fn().mockResolvedValue(undefined);

vi.mock('../src/services/ledger/transactionService.ts', async () => {
  const actual = await vi.importActual<typeof import('../src/services/ledger/transactionService.ts')>(
    '../src/services/ledger/transactionService.ts',
  );
  return {
    ...actual,
    postLedgerTransaction: (...args: unknown[]) => postLedgerTransactionMock(...args),
  };
});

vi.mock('../src/services/ledger/offlineAndSharingService.ts', () => ({
  fetchWorkspaceInvite: (...args: unknown[]) => fetchWorkspaceInviteMock(...args),
  joinWorkspaceViaToken: (...args: unknown[]) => joinWorkspaceViaTokenMock(...args),
  flushOfflineQueueToServer: (...args: unknown[]) => flushOfflineQueueMock(...args),
  resolveQuarantinedItem: (...args: unknown[]) => resolveQuarantinedItemMock(...args),
}));

vi.mock('../src/services/ledger/cycleAndSettlementService.ts', () => ({
  transitionCycleState: (...args: unknown[]) => transitionCycleStateMock(...args),
}));

vi.mock('../src/core/offlineDb.ts', () => ({
  removeOfflineTx: (...args: unknown[]) => removeOfflineTxMock(...args),
}));

vi.mock('../src/lib/firebase.ts', () => ({
  auth: { currentUser: { uid: 'uid_1', email: 'an@example.com' } },
  db: {},
  signInWithGoogle: (...args: unknown[]) => signInWithGoogleMock(...args),
  OperationType: { CREATE: 'create', UPDATE: 'update', DELETE: 'delete', LIST: 'list', GET: 'get', WRITE: 'write' },
  handleFirestoreError: (err: unknown) => {
    throw err instanceof Error ? err : new Error(String(err));
  },
}));

vi.mock('../src/core/platformBridge.ts', () => ({
  PlatformBridge: {
    getPlatformInfo: () => ({
      isNativeCapacitor: false,
      supportsWebShare: false,
      supportsBarcodeDetector: false,
    }),
    triggerHaptic: vi.fn().mockResolvedValue(undefined),
  },
}));

import { ReverseTransactionModal } from '../src/components/ReverseTransactionModal.tsx';
import { OfflineSyncView } from '../src/views/OfflineSyncView.tsx';
import { QuickJoinPage } from '../src/views/QuickJoinPage.tsx';
import {
  Cycle,
  Fund,
  LedgerTransaction,
  OfflineQueuedTx,
  PaymentAccount,
  SyncQuarantine,
  SYSTEM_POOL_ID,
  Workspace,
  WorkspaceInvite,
  WorkspaceMember,
} from '../src/types/ledger.ts';

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const NOW = '2026-12-01T00:00:00.000Z';

const baseWs: Workspace = {
  id: 'ws_1',
  name: 'Team Du Lịch',
  mode: 'GROUP',
  base_currency: 'VND',
  approval_required: false,
  default_settlement_mode: 'POOL_ONLY',
  default_rollover_mode: 'FULL_ROLLOVER',
  owner_uid: 'uid_owner',
  member_uids: ['uid_owner', 'uid_mem'],
  member_roles: { uid_owner: 'OWNER', uid_mem: 'MEMBER' },
  next_server_seq: 3,
  last_claimed_member_id: '',
  archived: false,
  created_at: NOW,
  updated_at: NOW,
};

const openCycle: Cycle = {
  id: 'cyc_open',
  workspace_id: 'ws_1',
  name: 'Tháng 12/2026',
  code: 'CK202612',
  status: 'OPEN',
  settlement_mode: 'POOL_ONLY',
  rollover_mode: 'FULL_ROLLOVER',
  public_token: 'pub_tok_123456',
  privacy_masked: false,
  opening_pool_balance: 0,
  source_cycle_id: '',
  start_date: '2026-12-01',
  end_date: '',
  closed_at: '',
  created_at: NOW,
};

const settlingCycle: Cycle = {
  ...openCycle,
  id: 'cyc_settling',
  name: 'Tháng 11/2026',
  code: 'CK202611',
  status: 'SETTLING',
};

const ownerMember: WorkspaceMember = {
  id: 'm_owner',
  workspace_id: 'ws_1',
  user_id: 'uid_owner',
  display_name: 'An',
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
  created_at: NOW,
};

const regularMember: WorkspaceMember = {
  ...ownerMember,
  id: 'm_mem',
  user_id: 'uid_mem',
  display_name: 'Bình',
  base_role: 'MEMBER',
};

const funds: Fund[] = [
  { id: 'f1', workspace_id: 'ws_1', name: 'Quỹ chung', code: 'MAIN', budget_cap: 0, sub_group_id: '', is_active: true, created_at: NOW },
];

const accounts: PaymentAccount[] = [
  { id: 'a1', workspace_id: 'ws_1', name: 'VCB', account_type: 'BANK', bank_bin: '970436', bank_name: 'Vietcombank', account_number: '1234', account_holder: 'AN', opening_balance: 0, currency: 'VND', created_at: NOW },
];

describe('Critical views & modals UI workflows', () => {
  it('ReverseTransactionModal calculates remaining refundable balance, blocks offline reversal, and submits REFUND', async () => {
    const parentTx: LedgerTransaction = {
      id: 'tx_exp',
      workspace_id: 'ws_1',
      cycle_id: 'cyc_open',
      server_seq: 1,
      tx_type: 'EXPENSE',
      status: 'APPROVED',
      title: 'Đặt phòng khách sạn',
      notes: '',
      payer_member_id: SYSTEM_POOL_ID,
      fund_id: 'f1',
      to_fund_id: '',
      payment_account_id: 'a1',
      to_payment_account_id: '',
      original_amount: 200_000,
      original_currency: 'VND',
      exchange_rate: 1,
      base_amount: 200_000,
      split_mode: 'EQUAL',
      splits: [
        { member_id: 'm_owner', weight: 1, amount: 100_000 },
        { member_id: 'm_mem', weight: 1, amount: 100_000 },
      ],
      parent_transaction_id: '',
      transfer_tag: '',
      e_invoice_tax_code: '',
      e_invoice_number: '',
      receipt_filename: '',
      created_by_uid: 'uid_owner',
      created_by_member_id: 'm_owner',
      approved_by_member_id: 'm_owner',
      occurred_at: '2026-12-01',
      created_at: NOW,
      updated_at: NOW,
    };
    const priorRefund: LedgerTransaction = {
      ...parentTx,
      id: 'tx_ref_1',
      server_seq: 2,
      tx_type: 'REFUND',
      original_amount: 50_000,
      base_amount: 50_000,
      splits: [
        { member_id: 'm_owner', weight: 1, amount: 25_000 },
        { member_id: 'm_mem', weight: 1, amount: 25_000 },
      ],
      parent_transaction_id: 'tx_exp',
    };

    const onClose = vi.fn();
    const onSuccess = vi.fn();

    const { rerender } = render(
      <ReverseTransactionModal
        open={true}
        onClose={onClose}
        workspace={baseWs}
        cycle={openCycle}
        actorMember={ownerMember}
        members={[ownerMember, regularMember]}
        funds={funds}
        accounts={accounts}
        transactions={[parentTx, priorRefund]}
        parentTx={parentTx}
        intent="refund"
        lang="vi"
        simulatedOffline={true}
        onSuccess={onSuccess}
      />,
    );

    const amountInput = screen.getByRole('spinbutton') as HTMLInputElement;
    expect(amountInput.value).toBe('150000');
    expect(screen.getByText(/Bạn đang ngoại tuyến/)).toBeTruthy();
    const offlineSubmitBtn = screen.getByRole('button', { name: /Xác nhận hoàn tiền/ }) as HTMLButtonElement;
    expect(offlineSubmitBtn.disabled).toBe(true);

    postLedgerTransactionMock.mockResolvedValueOnce({
      ...priorRefund,
      id: 'tx_ref_2',
      server_seq: 3,
      original_amount: 150_000,
      base_amount: 150_000,
    });

    rerender(
      <ReverseTransactionModal
        open={true}
        onClose={onClose}
        workspace={baseWs}
        cycle={openCycle}
        actorMember={ownerMember}
        members={[ownerMember, regularMember]}
        funds={funds}
        accounts={accounts}
        transactions={[parentTx, priorRefund]}
        parentTx={parentTx}
        intent="refund"
        lang="vi"
        simulatedOffline={false}
        onSuccess={onSuccess}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Xác nhận hoàn tiền/ }));

    await waitFor(() => {
      expect(postLedgerTransactionMock).toHaveBeenCalledWith(
        expect.objectContaining({
          txType: 'REFUND',
          parentTransactionId: 'tx_exp',
          baseAmount: 150_000,
        }),
      );
      expect(onSuccess).toHaveBeenCalledTimes(1);
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  it('QuickJoinPage manages noindex meta, handles missing/inactive invites, unauth sign-in, already-member, and join submit', async () => {
    const invite: WorkspaceInvite = {
      join_token: 'join_tok_active_123',
      workspace_id: 'ws_1',
      workspace_name: 'Team Du Lịch',
      workspace_mode: 'GROUP',
      base_currency: 'VND',
      default_role: 'MEMBER',
      inviter_name: 'An',
      member_count: 3,
      is_active: true,
      created_at: NOW,
      updated_at: NOW,
    };

    // 1. Missing invite
    fetchWorkspaceInviteMock.mockResolvedValueOnce(null);
    const { unmount } = render(
      <QuickJoinPage
        joinToken="join_tok_missing_123"
        user={null}
        userProfile={null}
        workspaces={[]}
        lang="vi"
        onToggleLang={vi.fn()}
        onJoinedWorkspace={vi.fn()}
        onExitToApp={vi.fn()}
      />,
    );
    expect(document.head.querySelector('meta[name="robots"]')?.getAttribute('content')).toBe('noindex, nofollow');
    await waitFor(() => {
      expect(screen.getByText('Mã mời không tồn tại')).toBeTruthy();
    });
    unmount();
    expect(document.head.querySelector('meta[name="robots"]')).toBeNull();

    // 2. Inactive invite
    fetchWorkspaceInviteMock.mockResolvedValueOnce({ ...invite, is_active: false });
    const view2 = render(
      <QuickJoinPage
        joinToken={invite.join_token}
        user={null}
        userProfile={null}
        workspaces={[]}
        lang="vi"
        onToggleLang={vi.fn()}
        onJoinedWorkspace={vi.fn()}
        onExitToApp={vi.fn()}
      />,
    );
    await waitFor(() => {
      expect(screen.getByText('Mã QR mời tham gia đã bị khóa hoặc đổi mới')).toBeTruthy();
    });
    view2.unmount();

    // 3. Active invite + signed-in user already a member
    fetchWorkspaceInviteMock.mockResolvedValueOnce(invite);
    const mockUser = { uid: 'uid_owner', displayName: 'An', email: 'an@example.com' } as unknown as User;
    const view3 = render(
      <QuickJoinPage
        joinToken={invite.join_token}
        user={mockUser}
        userProfile={null}
        workspaces={[baseWs]}
        lang="vi"
        onToggleLang={vi.fn()}
        onJoinedWorkspace={vi.fn()}
        onExitToApp={vi.fn()}
      />,
    );
    await waitFor(() => {
      expect(screen.getByText('Tài khoản của bạn đã là thành viên của quỹ này.')).toBeTruthy();
    });
    view3.unmount();

    // 4. Active invite + signed-in non-member -> submit joins workspace
    fetchWorkspaceInviteMock.mockResolvedValueOnce(invite);
    joinWorkspaceViaTokenMock.mockResolvedValueOnce({ workspaceId: 'ws_1', memberId: 'mem_join_uid_new', role: 'MEMBER' });
    const onJoinedWorkspace = vi.fn();
    render(
      <QuickJoinPage
        joinToken={invite.join_token}
        user={{ uid: 'uid_new', displayName: 'Chi', email: 'chi@example.com' } as unknown as User}
        userProfile={null}
        workspaces={[]}
        lang="vi"
        onToggleLang={vi.fn()}
        onJoinedWorkspace={onJoinedWorkspace}
        onExitToApp={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Tham gia quỹ ngay/ })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: /Tham gia quỹ ngay/ }));

    await waitFor(
      () => {
        expect(joinWorkspaceViaTokenMock).toHaveBeenCalledWith(
          expect.objectContaining({ joinToken: invite.join_token, displayName: 'Chi' }),
        );
        expect(onJoinedWorkspace).toHaveBeenCalledWith('ws_1');
      },
      { timeout: 2000 },
    );
  });

  it('OfflineSyncView disables sync when simulatedOffline is active, flushes online, and gates admin quarantine actions', async () => {
    const queuedItem: OfflineQueuedTx = {
      client_tx_id: 'cli_1',
      owner_uid: 'uid_owner',
      workspace_id: 'ws_1',
      cycle_id: 'cyc_open',
      tx_type: 'EXPENSE',
      title: 'Cà phê offline',
      notes: '',
      payer_member_id: SYSTEM_POOL_ID,
      fund_id: 'f1',
      payment_account_id: 'a1',
      original_amount: 50_000,
      original_currency: 'VND',
      exchange_rate: 1,
      base_amount: 50_000,
      split_mode: 'NONE',
      splits: [],
      e_invoice_tax_code: '',
      e_invoice_number: '',
      receipt_filename: '',
      occurred_at: '2026-12-01',
      queued_at: NOW,
    };

    const quarantinedItem: SyncQuarantine = {
      id: 'q_1',
      workspace_id: 'ws_1',
      target_cycle_id: 'cyc_settling',
      client_tx_id: 'cli_old',
      title: 'Giao dịch kẹt kỳ',
      tx_type: 'EXPENSE',
      base_amount: 80_000,
      payer_member_id: SYSTEM_POOL_ID,
      fund_id: 'f1',
      payment_account_id: 'a1',
      reason: 'Kỳ quỹ đang quyết toán',
      status: 'QUARANTINED',
      created_at: NOW,
    };

    const onRefreshQueue = vi.fn();
    const onToast = vi.fn();

    const { rerender } = render(
      <OfflineSyncView
        workspace={baseWs}
        cycles={[openCycle, settlingCycle]}
        members={[ownerMember, regularMember]}
        offlineQueue={[queuedItem]}
        syncQuarantine={[quarantinedItem]}
        actorMember={regularMember}
        simulatedOffline={true}
        onToggleSimulatedOffline={vi.fn()}
        onRefreshQueue={onRefreshQueue}
        onOpenComposer={vi.fn()}
        lang="vi"
        advancedMode={true}
        onToast={onToast}
      />,
    );

    const syncBtnDisabled = screen.getByRole('button', { name: /Đồng bộ ngay \(1\)/ }) as HTMLButtonElement;
    expect(syncBtnDisabled.disabled).toBe(true);
    // Regular member does not see admin-only reopen cycle action
    expect(screen.queryByRole('button', { name: /Mở lại kỳ cũ/ })).toBeNull();

    flushOfflineQueueMock.mockResolvedValueOnce({ synced: 1, quarantined: 0 });
    resolveQuarantinedItemMock.mockResolvedValueOnce(undefined);

    rerender(
      <OfflineSyncView
        workspace={baseWs}
        cycles={[openCycle, settlingCycle]}
        members={[ownerMember, regularMember]}
        offlineQueue={[queuedItem]}
        syncQuarantine={[quarantinedItem]}
        actorMember={ownerMember}
        simulatedOffline={false}
        onToggleSimulatedOffline={vi.fn()}
        onRefreshQueue={onRefreshQueue}
        onOpenComposer={vi.fn()}
        lang="vi"
        advancedMode={true}
        onToast={onToast}
      />,
    );

    // Owner sees admin-only reopen action when original cycle is SETTLING
    expect(screen.getByRole('button', { name: /Mở lại kỳ cũ/ })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Đồng bộ ngay \(1\)/ }));
    await waitFor(() => {
      expect(flushOfflineQueueMock).toHaveBeenCalledTimes(1);
      expect(onRefreshQueue).toHaveBeenCalledTimes(1);
      expect(onToast).toHaveBeenCalledWith(expect.stringContaining('Đồng bộ xong: 1 đã lưu'));
    });

    fireEvent.click(screen.getByRole('button', { name: /Chuyển sang Tháng 12\/2026/ }));
    await waitFor(() => {
      expect(resolveQuarantinedItemMock).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'MOVE_TO_CYCLE',
          quarantined: quarantinedItem,
          targetOpenCycle: openCycle,
        }),
      );
    });
  });
});
