// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/services/ledger/transactionService.ts', () => ({
  doesTransactionRequireApproval: () => false,
  postLedgerTransaction: vi.fn().mockResolvedValue({ id: 'tx_1', status: 'APPROVED' }),
  updatePendingTransaction: vi.fn().mockResolvedValue({ id: 'tx_1', status: 'PENDING' }),
}));

vi.mock('../src/core/offlineDb.ts', () => ({
  enqueueOfflineTx: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../src/hooks/usePWAInstall.ts', () => ({
  useOnlineStatus: () => true,
}));

vi.mock('../src/lib/firebase.ts', () => ({
  auth: { currentUser: { uid: 'u1', email: 'an@example.com' } },
  db: {},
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

import { normalizeSearchText } from '../src/core/searchText.ts';
import { useVisualViewport } from '../src/hooks/useVisualViewport.ts';
import { useEscapeKey } from '../src/hooks/useEscapeKey.ts';
import { WorkspaceCycleSwitcher } from '../src/components/WorkspaceCycleSwitcher.tsx';
import { AppSelect } from '../src/components/AppSelect.tsx';
import { CreateWorkspaceModal } from '../src/components/CreateWorkspaceModal.tsx';
import { TransactionComposer } from '../src/components/TransactionComposer.tsx';
import { ReverseTransactionModal } from '../src/components/ReverseTransactionModal.tsx';
import {
  Cycle,
  Fund,
  LedgerTransaction,
  PaymentAccount,
  SYSTEM_POOL_ID,
  Workspace,
  WorkspaceMember,
} from '../src/types/ledger.ts';

type MockVisualViewport = {
  height: number;
  width: number;
  offsetTop: number;
  offsetLeft: number;
  scale: number;
  addEventListener: (type: string, cb: EventListener) => void;
  removeEventListener: (type: string, cb: EventListener) => void;
  dispatch: (type: string) => void;
};

let mockVv: MockVisualViewport;

function setWindowSize(width: number, height: number) {
  Object.defineProperty(window, 'innerWidth', {
    configurable: true,
    writable: true,
    value: width,
  });
  Object.defineProperty(window, 'innerHeight', {
    configurable: true,
    writable: true,
    value: height,
  });
}

function updateMockVisualViewport(patch: Partial<Pick<MockVisualViewport, 'height' | 'width' | 'offsetTop' | 'offsetLeft' | 'scale'>>) {
  Object.assign(mockVv, patch);
  act(() => {
    mockVv.dispatch('resize');
    mockVv.dispatch('scroll');
  });
}

beforeEach(() => {
  setWindowSize(390, 800);
  const listeners = new Map<string, Set<EventListener>>();
  mockVv = {
    height: 800,
    width: 390,
    offsetTop: 0,
    offsetLeft: 0,
    scale: 1,
    addEventListener(type: string, cb: EventListener) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(cb);
    },
    removeEventListener(type: string, cb: EventListener) {
      listeners.get(type)?.delete(cb);
    },
    dispatch(type: string) {
      for (const cb of listeners.get(type) || []) {
        cb(new Event(type));
      }
    },
  };
  Object.defineProperty(window, 'visualViewport', {
    configurable: true,
    value: mockVv,
  });
  Object.defineProperty(window, 'requestAnimationFrame', {
    configurable: true,
    value: (cb: FrameRequestCallback) => {
      cb(0);
      return 1;
    },
  });
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  document.body.style.overflow = '';
  vi.clearAllMocks();
});

const NOW = '2026-11-01T00:00:00.000Z';

function makeWorkspace(id: string, name: string): Workspace {
  return {
    id,
    name,
    mode: 'GROUP',
    base_currency: 'VND',
    approval_required: false,
    default_settlement_mode: 'POOL_ONLY',
    default_rollover_mode: 'FULL_ROLLOVER',
    owner_uid: 'u1',
    member_uids: ['u1'],
    next_server_seq: 1,
    last_claimed_member_id: '',
    archived: false,
    created_at: NOW,
    updated_at: NOW,
  };
}

const sampleWorkspaces: Workspace[] = [
  makeWorkspace('ws_1', 'Đồng Khói'),
  makeWorkspace('ws_2', 'Quỹ Gia Đình'),
  makeWorkspace('ws_3', 'Cà Phê Sáng'),
  makeWorkspace('ws_4', 'Du Lịch Đà Nẵng'),
  makeWorkspace('ws_5', 'Đội Bóng Thứ Năm'),
];

const sampleCycles: Cycle[] = [
  {
    id: 'cyc_1',
    workspace_id: 'ws_1',
    name: 'Chu kỳ Tháng 11/2026',
    code: 'CK-202611',
    status: 'OPEN',
    settlement_mode: 'POOL_ONLY',
    rollover_mode: 'FULL_ROLLOVER',
    public_token: 'pub_1',
    privacy_masked: false,
    opening_pool_balance: 0,
    source_cycle_id: '',
    start_date: '2026-11-01',
    end_date: '',
    closed_at: '',
    created_at: NOW,
  },
];

const sampleMembers: WorkspaceMember[] = [
  {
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
    payment_bank_bin: '',
    payment_account_no: '',
    payment_account_name: '',
    created_at: NOW,
  },
];

const sampleFunds: Fund[] = [
  {
    id: 'f1',
    workspace_id: 'ws_1',
    name: 'Quỹ chung',
    code: 'GEN',
    budget_cap: 0,
    sub_group_id: '',
    is_active: true,
    created_at: NOW,
  },
];

const sampleAccounts: PaymentAccount[] = [
  {
    id: 'a1',
    workspace_id: 'ws_1',
    name: 'Tiền mặt',
    account_type: 'CASH',
    bank_bin: '',
    bank_name: '',
    account_number: '',
    account_holder: '',
    opening_balance: 0,
    currency: 'VND',
    created_at: NOW,
  },
];

const sampleTx: LedgerTransaction = {
  id: 'tx_1',
  workspace_id: 'ws_1',
  cycle_id: 'cyc_1',
  server_seq: 1,
  tx_type: 'EXPENSE',
  status: 'APPROVED',
  title: 'Ăn trưa nhóm',
  notes: '',
  payer_member_id: SYSTEM_POOL_ID,
  fund_id: 'f1',
  to_fund_id: '',
  payment_account_id: 'a1',
  to_payment_account_id: '',
  original_amount: 100_000,
  original_currency: 'VND',
  exchange_rate: 1,
  base_amount: 100_000,
  split_mode: 'EQUAL',
  splits: [{ member_id: 'm1', amount: 100_000, weight: 1 }],
  parent_transaction_id: '',
  transfer_tag: '',
  e_invoice_tax_code: '',
  e_invoice_number: '',
  receipt_filename: '',
  created_by_uid: 'u1',
  created_by_member_id: 'm1',
  approved_by_member_id: 'm1',
  occurred_at: '2026-11-10',
  created_at: NOW,
  updated_at: NOW,
};

function ViewportHarness({ active }: { active: boolean }) {
  const vp = useVisualViewport(active);
  return (
    <div
      data-testid="vp-state"
      data-visible-height={vp.visibleHeight}
      data-visible-top={vp.visibleTop}
      data-keyboard-inset={vp.keyboardInset}
      data-keyboard-open={String(vp.isKeyboardOpen)}
    />
  );
}

describe('normalizeSearchText', () => {
  it('strips Vietnamese diacritics and normalizes đ/Đ to d', () => {
    expect(normalizeSearchText('  Đồng Khói  ')).toBe('dong khoi');
    expect(normalizeSearchText('Ngân hàng Đà Nẵng')).toBe('ngan hang da nang');
    expect(normalizeSearchText('Chu kỳ Tháng 11')).toBe('chu ky thang 11');
  });
});

describe('useVisualViewport', () => {
  it('handles Android Chrome resizes-visual, iOS offsetTop, pinch-zoom ignore, and reset on keyboard dismiss', () => {
    render(<ViewportHarness active={true} />);
    const el = screen.getByTestId('vp-state');

    expect(el.getAttribute('data-keyboard-inset')).toBe('0');
    expect(el.getAttribute('data-keyboard-open')).toBe('false');

    // Android Chrome soft keyboard opens (resizes-visual)
    updateMockVisualViewport({ height: 460, offsetTop: 0, scale: 1 });
    expect(el.getAttribute('data-visible-height')).toBe('460');
    expect(el.getAttribute('data-keyboard-inset')).toBe('340');
    expect(el.getAttribute('data-keyboard-open')).toBe('true');

    // iOS Safari scrolled visualViewport with offsetTop
    updateMockVisualViewport({ height: 460, offsetTop: 24, scale: 1 });
    expect(el.getAttribute('data-visible-top')).toBe('24');
    expect(el.getAttribute('data-keyboard-inset')).toBe('316');
    expect(el.getAttribute('data-keyboard-open')).toBe('true');

    // Pinch-zoom should NOT be treated as a virtual keyboard
    updateMockVisualViewport({ height: 460, offsetTop: 0, scale: 1.5 });
    expect(el.getAttribute('data-keyboard-inset')).toBe('0');
    expect(el.getAttribute('data-keyboard-open')).toBe('false');

    // Keyboard closes
    updateMockVisualViewport({ height: 800, offsetTop: 0, scale: 1 });
    expect(el.getAttribute('data-keyboard-inset')).toBe('0');
    expect(el.getAttribute('data-keyboard-open')).toBe('false');
  });
});

describe('WorkspaceCycleSwitcher mobile search bottom sheet', () => {
  it('repositions above keyboard, pins search bar, hides secondary chrome while searching, matches Vietnamese without diacritics, and resets on close', async () => {
    const onSelectWorkspace = vi.fn();
    render(
      <WorkspaceCycleSwitcher
        variant="mobile-header"
        workspaces={sampleWorkspaces}
        activeWorkspace={sampleWorkspaces[0]}
        cycles={sampleCycles}
        activeCycle={sampleCycles[0]}
        lang="vi"
        onSelectWorkspace={onSelectWorkspace}
        onSelectCycle={vi.fn()}
        onOpenCycleHistory={vi.fn()}
        onViewAllWorkspaces={vi.fn()}
        onCreateWorkspace={vi.fn()}
      />,
    );

    // Open mobile switcher sheet
    fireEvent.click(screen.getByTitle(/Đồng Khói/));
    const dialog = await screen.findByRole('dialog', { name: 'Chuyển Quỹ' });

    // Closed keyboard: Active Cycle card, search bar, top 3 + Show all, and footer buttons visible
    expect(screen.getByText(/Kỳ quỹ đang xem/)).toBeTruthy();
    expect(screen.getByPlaceholderText('Tìm nhanh tên quỹ...')).toBeTruthy();
    expect(screen.getByText('Xem tất cả (5 quỹ)')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Tất cả Quỹ' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Tạo quỹ mới' })).toBeTruthy();

    // Soft keyboard opens (Android Chrome resizes-visual: 800 -> 460)
    const searchInput = screen.getByPlaceholderText('Tìm nhanh tên quỹ...');
    fireEvent.focus(searchInput);
    updateMockVisualViewport({ height: 460, offsetTop: 0, scale: 1 });

    // Sheet sits above keyboard with constrained height/maxHeight, and hides Active Cycle + footer
    expect(dialog.style.bottom).toBe('340px');
    expect(dialog.style.height).toContain('460px');
    expect(dialog.style.maxHeight).toContain('460px');
    expect(screen.queryByText(/Kỳ quỹ đang xem/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Tất cả Quỹ' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Tạo quỹ mới' })).toBeNull();

    // Unaccented Vietnamese query matches "Du Lịch Đà Nẵng" and "Đồng Khói"
    fireEvent.change(searchInput, { target: { value: 'da nang' } });
    expect(within(dialog).getByText('Du Lịch Đà Nẵng')).toBeTruthy();
    expect(within(dialog).queryByText('Đồng Khói')).toBeNull();

    fireEvent.change(searchInput, { target: { value: 'dong khoi' } });
    expect(within(dialog).getByText('Đồng Khói')).toBeTruthy();
    // Sheet height remains stable even when filtered to 1 item
    expect(dialog.style.height).toContain('460px');

    // Dismissing keyboard while query is cleared restores Active Cycle + footer
    fireEvent.change(searchInput, { target: { value: '' } });
    updateMockVisualViewport({ height: 800, offsetTop: 0, scale: 1 });
    expect(within(dialog).getByText(/Kỳ quỹ đang xem/)).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Tất cả Quỹ' })).toBeTruthy();

    // Typing query then closing via Escape resets wsQuery on next open
    fireEvent.change(within(dialog).getByPlaceholderText('Tìm nhanh tên quỹ...'), {
      target: { value: 'da nang' },
    });
    expect(within(dialog).queryByText('Đồng Khói')).toBeNull();
    fireEvent.keyDown(window, { key: 'Escape' });

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Chuyển Quỹ' })).toBeNull();
    });

    fireEvent.click(screen.getByTitle(/Đồng Khói/));
    const reopenedDialog = await screen.findByRole('dialog', { name: 'Chuyển Quỹ' });
    expect(
      (within(reopenedDialog).getByPlaceholderText('Tìm nhanh tên quỹ...') as HTMLInputElement)
        .value,
    ).toBe('');
    expect(within(reopenedDialog).getByText('Đồng Khói')).toBeTruthy();
  });
});

describe('AppSelect mobile bottom sheet and desktop popover', () => {
  const options = [
    { value: '1', label: 'Ngân hàng Đồng Khói' },
    { value: '2', label: 'Quỹ Từ Thiện Đà Nẵng' },
    { value: '3', label: 'Vietcombank' },
    { value: '4', label: 'Techcombank' },
    { value: '5', label: 'BIDV' },
    { value: '6', label: 'VietinBank' },
    { value: '7', label: 'MB Bank' },
    { value: '8', label: 'ACB' },
    { value: '9', label: 'TPBank' },
    { value: '10', label: 'VPBank' },
    { value: '11', label: 'Sacombank' },
    { value: '12', label: 'Agribank' },
  ];

  it('opens a keyboard-aware mobile bottom sheet without auto-focusing search, supports Vietnamese diacritic-free search, and closes LIFO on Escape', async () => {
    setWindowSize(390, 800);
    const onParentClose = vi.fn();
    const onChange = vi.fn();

    function OuterModalHarness() {
      useEscapeKey(true, onParentClose);
      return (
        <AppSelect
          value="1"
          onChange={onChange}
          options={options}
          ariaLabel="Chọn ngân hàng"
        />
      );
    }

    render(<OuterModalHarness />);

    fireEvent.click(screen.getByRole('button', { name: 'Chọn ngân hàng' }));

    const sheet = await screen.findByRole('dialog', { name: 'Chọn ngân hàng' });
    const searchInput = screen.getByPlaceholderText('Tìm nhanh...') as HTMLInputElement;

    // Does NOT auto-focus search input on mobile open
    expect(document.activeElement).not.toBe(searchInput);

    // Keyboard opens -> sheet moves above keyboard
    fireEvent.focus(searchInput);
    updateMockVisualViewport({ height: 460, offsetTop: 0, scale: 1 });
    expect(sheet.style.bottom).toBe('340px');
    expect(sheet.style.height).toContain('460px');

    // Search without Vietnamese diacritics
    fireEvent.change(searchInput, { target: { value: 'da nang' } });
    expect(screen.getByRole('option', { name: 'Quỹ Từ Thiện Đà Nẵng' })).toBeTruthy();
    expect(screen.queryByRole('option', { name: 'Ngân hàng Đồng Khói' })).toBeNull();

    // First Escape closes only AppSelect sheet (LIFO), not parent modal
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Chọn ngân hàng' })).toBeNull();
    expect(onParentClose).not.toHaveBeenCalled();

    // Second Escape closes parent modal
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onParentClose).toHaveBeenCalledTimes(1);
  });

  it('opens floating listbox on desktop, auto-focuses search, and supports Vietnamese search', async () => {
    setWindowSize(1280, 800);
    updateMockVisualViewport({ width: 1280, height: 800, offsetTop: 0, scale: 1 });
    const onChange = vi.fn();

    render(
      <AppSelect
        value="1"
        onChange={onChange}
        options={options}
        ariaLabel="Chọn ngân hàng"
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Chọn ngân hàng' }));

    const listbox = await screen.findByRole('listbox');
    expect(screen.queryByRole('dialog')).toBeNull();

    const searchInput = screen.getByPlaceholderText('Tìm nhanh...') as HTMLInputElement;
    expect(document.activeElement).toBe(searchInput);

    fireEvent.change(searchInput, { target: { value: 'dong khoi' } });
    const opt = screen.getByRole('option', { name: 'Ngân hàng Đồng Khói' });
    fireEvent.click(opt);
    expect(onChange).toHaveBeenCalledWith('1');
    expect(listbox.isConnected).toBe(false);
  });
});

describe('Mobile bottom sheets adjust overlay and maxHeight when keyboard opens', () => {
  it('adjusts CreateWorkspaceModal overlay paddingBottom and form maxHeight on keyboard open', async () => {
    render(
      <CreateWorkspaceModal
        open={true}
        lang="vi"
        creating={false}
        onClose={vi.fn()}
        onSubmit={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    const input = await screen.findByLabelText('2. Tên quỹ');
    const form = input.closest('form')!;
    const shell = form.parentElement!;

    fireEvent.focus(input);
    updateMockVisualViewport({ height: 460, offsetTop: 0, scale: 1 });

    expect(shell.style.paddingBottom).toBe('340px');
    expect(form.style.maxHeight).toContain('460px');
  });

  it('adjusts ReverseTransactionModal overlay paddingBottom and dialog maxHeight on keyboard open', async () => {
    render(
      <ReverseTransactionModal
        open={true}
        onClose={vi.fn()}
        workspace={sampleWorkspaces[0]}
        cycle={sampleCycles[0]}
        actorMember={sampleMembers[0]}
        members={sampleMembers}
        funds={sampleFunds}
        accounts={sampleAccounts}
        transactions={[sampleTx]}
        parentTx={sampleTx}
        lang="vi"
        simulatedOffline={false}
        onSuccess={vi.fn()}
      />,
    );

    const dialog = await screen.findByRole('dialog');
    const overlay = dialog.parentElement!;

    updateMockVisualViewport({ height: 460, offsetTop: 0, scale: 1 });

    expect(overlay.style.paddingBottom).toBe('340px');
    expect(dialog.style.maxHeight).toContain('460px');
  });

  it('adjusts TransactionComposer overlay paddingBottom and form maxHeight on keyboard open', async () => {
    render(
      <TransactionComposer
        open={true}
        onClose={vi.fn()}
        workspace={sampleWorkspaces[0]}
        cycle={sampleCycles[0]}
        actorMember={sampleMembers[0]}
        members={sampleMembers}
        funds={sampleFunds}
        accounts={sampleAccounts}
        lang="vi"
        simulatedOffline={false}
        onSuccess={vi.fn()}
        onOfflineQueued={vi.fn()}
      />,
    );

    const quickInput = await screen.findByPlaceholderText(/Gõ nhanh:/);
    const form = quickInput.closest('form')!;
    const overlay = form.parentElement!;

    updateMockVisualViewport({ height: 460, offsetTop: 0, scale: 1 });

    expect(overlay.style.paddingBottom).toBe('340px');
    expect(form.style.maxHeight).toContain('460px');
  });
});
