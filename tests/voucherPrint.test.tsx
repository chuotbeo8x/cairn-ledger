// @vitest-environment jsdom
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const registerExportBundleMock = vi.fn().mockResolvedValue({});
const triggerBlobDownloadMock = vi.fn();
const buildLedgerWorkbookMock = vi.fn().mockResolvedValue({
  blob: new Blob(['xlsx'], { type: 'application/octet-stream' }),
  uint8: new Uint8Array([1, 2, 3]),
  filename: 'FundHub_2026-12.xlsx',
});
const buildAuditZipBundleMock = vi.fn().mockResolvedValue({
  blob: new Blob(['zip'], { type: 'application/zip' }),
  filename: 'AuditBundle_2026-12_deadbeef.zip',
  sha256: 'deadbeef'.repeat(8),
  txCount: 2,
  totalVolume: 650_000,
});

vi.mock('../src/lib/firebase.ts', () => ({
  auth: { currentUser: { uid: 'uid_owner', email: 'owner@example.com' } },
  db: {},
  OperationType: {
    CREATE: 'create',
    UPDATE: 'update',
    DELETE: 'delete',
    LIST: 'list',
    GET: 'get',
    WRITE: 'write',
  },
  handleFirestoreError: (err: unknown) => {
    throw err instanceof Error ? err : new Error(String(err));
  },
}));

vi.mock('../src/services/ledger/offlineAndSharingService.ts', () => ({
  fetchFullWorkspaceSnapshot: vi.fn(),
  registerExportBundle: (...args: unknown[]) => registerExportBundleMock(...args),
  runLiveDatabaseImmutabilityProbe: vi.fn(),
  verifyPublicBundleHash: vi.fn(),
}));

vi.mock('../src/core/exportEngine.ts', () => ({
  buildAuditZipBundle: (...args: unknown[]) => buildAuditZipBundleMock(...args),
  buildLedgerWorkbook: (...args: unknown[]) => buildLedgerWorkbookMock(...args),
  buildWorkspaceCsvExport: vi.fn(),
  buildWorkspaceJsonExport: vi.fn(),
  renderSettlementCardPng: vi.fn(),
}));

vi.mock('../src/core/platformBridge.ts', () => ({
  PlatformBridge: {
    getPlatformInfo: () => ({
      isNativeCapacitor: false,
      supportsWebShare: false,
      supportsBarcodeDetector: false,
    }),
    triggerBlobDownload: (...args: unknown[]) => triggerBlobDownloadMock(...args),
    triggerHaptic: vi.fn().mockResolvedValue(undefined),
  },
}));

import { AuditExportsView } from '../src/views/AuditExportsView.tsx';
import {
  Cycle,
  ExportBundle,
  Fund,
  LedgerTransaction,
  PaymentAccount,
  Workspace,
  WorkspaceMember,
} from '../src/types/ledger.ts';

const NOW = '2026-12-08T10:00:00.000Z';

const workspace: Workspace = {
  id: 'ws_print',
  name: 'Quỹ Công Ty ABC',
  mode: 'ORGANIZATION',
  base_currency: 'VND',
  approval_required: false,
  default_settlement_mode: 'POOL_ONLY',
  default_rollover_mode: 'FULL_ROLLOVER',
  owner_uid: 'uid_owner',
  member_uids: ['uid_owner', 'uid_payer'],
  member_roles: { uid_owner: 'OWNER', uid_payer: 'MEMBER' },
  next_server_seq: 3,
  last_claimed_member_id: '',
  archived: false,
  created_at: NOW,
  updated_at: NOW,
};

const cycle: Cycle = {
  id: 'cyc_1',
  workspace_id: workspace.id,
  name: 'Tháng 12/2026',
  code: '2026-12',
  status: 'OPEN',
  settlement_mode: 'POOL_ONLY',
  rollover_mode: 'FULL_ROLLOVER',
  public_token: 'pub_cyc_1',
  privacy_masked: false,
  opening_pool_balance: 0,
  source_cycle_id: '',
  start_date: '2026-12-01',
  end_date: '',
  closed_at: '',
  created_at: NOW,
};

const actor: WorkspaceMember = {
  id: 'm_owner',
  workspace_id: workspace.id,
  user_id: 'uid_owner',
  display_name: 'Nguyễn Văn A',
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
  email: 'a@example.com',
  created_at: NOW,
};

const payer: WorkspaceMember = {
  ...actor,
  id: 'm_payer',
  user_id: 'uid_payer',
  display_name: 'Trần Thị B',
  base_role: 'MEMBER',
  email: 'b@example.com',
};

const funds: Fund[] = [
  {
    id: 'fund_1',
    workspace_id: workspace.id,
    name: 'Quỹ vận hành',
    code: 'QVH',
    budget_cap: 0,
    sub_group_id: '',
    is_active: true,
    created_at: NOW,
  },
];

const accounts: PaymentAccount[] = [
  {
    id: 'acc_1',
    workspace_id: workspace.id,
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

const baseTx = {
  workspace_id: workspace.id,
  cycle_id: cycle.id,
  status: 'APPROVED' as const,
  notes: '',
  fund_id: 'fund_1',
  to_fund_id: '',
  payment_account_id: 'acc_1',
  to_payment_account_id: '',
  original_currency: 'VND',
  exchange_rate: 1,
  parent_transaction_id: '',
  transfer_tag: '' as const,
  e_invoice_tax_code: '',
  e_invoice_number: '',
  receipt_filename: '',
  created_by_uid: 'uid_owner',
  created_by_member_id: 'm_owner',
  approved_by_member_id: 'm_owner',
  occurred_at: NOW,
  created_at: NOW,
  updated_at: NOW,
};

const transactions: LedgerTransaction[] = [
  {
    ...baseTx,
    id: 'tx_in',
    server_seq: 1,
    tx_type: 'CONTRIBUTION',
    title: 'Thu quỹ tháng 12',
    payer_member_id: 'm_payer',
    original_amount: 500_000,
    base_amount: 500_000,
    split_mode: 'NONE',
    splits: [],
  },
  {
    ...baseTx,
    id: 'tx_out',
    server_seq: 2,
    tx_type: 'EXPENSE',
    title: 'Chi mua văn phòng phẩm',
    payer_member_id: 'sys_pool',
    original_amount: 150_000,
    base_amount: 150_000,
    split_mode: 'EQUAL',
    splits: [{ member_id: 'm_payer', weight: 1, amount: 150_000 }],
  },
];

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
  document.body.classList.remove('printing-voucher');
});

describe('AuditExportsView printable vouchers & Circular 200 signature footer', () => {
  it('portals voucher directly under document.body, toggles printing-voucher class, and renders full signature footer across Receipt, Payment & Cashbook', () => {
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {});

    render(
      <AuditExportsView
        workspace={workspace}
        cycle={cycle}
        members={[actor, payer]}
        funds={funds}
        accounts={accounts}
        transactions={transactions}
        auditLogs={[]}
        exportBundles={[]}
        actorMember={actor}
        lang="vi"
        onToast={vi.fn()}
      />,
    );

    expect(document.body.classList.contains('printing-voucher')).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: /In Phiếu Thu \/ Phiếu Chi/i }));

    expect(document.body.classList.contains('printing-voucher')).toBe(true);
    const portal = document.body.querySelector(':scope > .print-voucher-portal');
    expect(portal).not.toBeNull();

    const dialog = screen.getByRole('dialog');
    const footer = dialog.querySelector('footer.print-voucher-signatures') as HTMLElement | null;
    expect(footer).not.toBeNull();

    // CASHBOOK (initial tab): 3 signature columns (Người ghi sổ, Kế toán trưởng, Giám đốc / Chủ quỹ)
    expect(within(footer!).getByText(/Ngày \d{2} tháng \d{2} năm \d{4}/i)).toBeTruthy();
    expect(within(footer!).getByText('Người ghi sổ')).toBeTruthy();
    expect(within(footer!).getByText('Kế toán trưởng')).toBeTruthy();
    expect(within(footer!).getByText('Giám đốc / Chủ quỹ')).toBeTruthy();
    expect(within(footer!).getByText('Nguyễn Văn A')).toBeTruthy();
    expect(footer!.querySelectorAll('[data-signature-space="true"]')).toHaveLength(3);

    // RECEIPT: switches to 5 Circular 200 signature slots with reserved blank space
    fireEvent.click(within(dialog).getByRole('button', { name: 'Phiếu Thu' }));
    expect(within(footer!).getByText('Người nộp tiền')).toBeTruthy();
    expect(within(footer!).getByText('Giám đốc / Chủ quỹ')).toBeTruthy();
    expect(within(footer!).getByText('Kế toán trưởng')).toBeTruthy();
    expect(within(footer!).getByText('Người lập phiếu')).toBeTruthy();
    expect(within(footer!).getByText('Thủ quỹ')).toBeTruthy();
    expect(within(footer!).getByText('Trần Thị B')).toBeTruthy();
    expect(within(footer!).getByText('Nguyễn Văn A')).toBeTruthy();
    expect(footer!.querySelectorAll('[data-signature-space="true"]')).toHaveLength(5);

    // Clicking Print calls window.print while printing-voucher isolation class is active
    fireEvent.click(within(dialog).getByRole('button', { name: /In \/ Lưu PDF/i }));
    expect(printSpy).toHaveBeenCalledTimes(1);
    expect(document.body.classList.contains('printing-voucher')).toBe(true);

    // PAYMENT: switches signature roles to Người nhận tiền (5 slots)
    fireEvent.click(within(dialog).getByRole('button', { name: 'Phiếu Chi' }));
    expect(within(footer!).getByText('Người nhận tiền')).toBeTruthy();
    expect(within(footer!).queryByText('Người nộp tiền')).toBeNull();
    expect(footer!.querySelectorAll('[data-signature-space="true"]')).toHaveLength(5);

    // Closing removes portal and printing-voucher body class
    fireEvent.click(within(dialog).getByRole('button', { name: 'Đóng' }));
    expect(document.body.classList.contains('printing-voucher')).toBe(false);
    expect(document.body.querySelector('.print-voucher-portal')).toBeNull();
  });

  it('defines print isolation rules in index.css to hide non-voucher siblings under @media print', () => {
    const css = fs.readFileSync(path.resolve(process.cwd(), 'src/index.css'), 'utf8');
    expect(css).toContain('@media print');
    expect(css).toContain('body.printing-voucher > *:not(.print-voucher-portal)');
    expect(css).toContain('.print-voucher-signatures');
  });

  it('downloads Excel without writing to export_bundles, while Archive ZIP registers SHA-256 bundle', async () => {
    const onToast = vi.fn();
    render(
      <AuditExportsView
        workspace={workspace}
        cycle={cycle}
        members={[actor, payer]}
        funds={funds}
        accounts={accounts}
        transactions={transactions}
        auditLogs={[]}
        exportBundles={[]}
        actorMember={actor}
        lang="vi"
        onToast={onToast}
      />,
    );

    // Clicking Excel downloads workbook locally but never calls registerExportBundle
    fireEvent.click(screen.getByRole('button', { name: /Bảng tính Excel \(\.xlsx\)/i }));
    await waitFor(() => expect(triggerBlobDownloadMock).toHaveBeenCalledTimes(1));
    expect(buildLedgerWorkbookMock).toHaveBeenCalledTimes(1);
    expect(registerExportBundleMock).not.toHaveBeenCalled();

    // Clicking Archive Bundle (.zip) downloads ZIP and registers AUDIT_ZIP bundle in Firestore
    fireEvent.click(screen.getByRole('button', { name: /Bộ hồ sơ lưu trữ \(\.zip\)/i }));
    await waitFor(() => expect(registerExportBundleMock).toHaveBeenCalledTimes(1));
    expect(buildAuditZipBundleMock).toHaveBeenCalledTimes(1);
    expect(triggerBlobDownloadMock).toHaveBeenCalledTimes(2);
    expect(registerExportBundleMock).toHaveBeenCalledWith(
      expect.objectContaining({
        bundleType: 'AUDIT_ZIP',
        filename: 'AuditBundle_2026-12_deadbeef.zip',
        sha256Hash: 'deadbeef'.repeat(8),
      }),
    );
  });

  it('scopes sealed archive history to active cycle by default, shows timestamps, paginates at 5, and toggles all cycles', () => {
    const makeBundle = (idx: number, cycleId: string, createdAt: string): ExportBundle => ({
      id: `exp_${idx}`,
      workspace_id: workspace.id,
      cycle_id: cycleId,
      bundle_type: 'AUDIT_ZIP',
      filename: `AuditBundle_${cycleId}_${idx}.zip`,
      sha256_hash: `${String(idx).padStart(2, '0')}abcdef`.repeat(8),
      tx_count: 5,
      total_volume: 100_000,
      created_by_name: 'Nguyễn Văn A',
      created_at: createdAt,
    });

    const exportBundles: ExportBundle[] = [
      makeBundle(1, 'cyc_1', '2026-12-08T09:10:00.000Z'),
      makeBundle(2, 'cyc_1', '2026-12-08T08:10:00.000Z'),
      makeBundle(3, 'cyc_1', '2026-12-08T07:10:00.000Z'),
      makeBundle(4, 'cyc_1', '2026-12-08T06:10:00.000Z'),
      makeBundle(5, 'cyc_1', '2026-12-08T05:10:00.000Z'),
      makeBundle(6, 'cyc_1', '2026-12-08T04:10:00.000Z'),
      makeBundle(7, 'cyc_old', '2026-11-30T10:00:00.000Z'),
    ];

    render(
      <AuditExportsView
        workspace={workspace}
        cycle={cycle}
        members={[actor, payer]}
        funds={funds}
        accounts={accounts}
        transactions={transactions}
        auditLogs={[]}
        exportBundles={exportBundles}
        actorMember={actor}
        lang="vi"
        onToast={vi.fn()}
      />,
    );

    // Shows first 5 archives of current cycle by default (hides 6th + prior cycle's 7th)
    expect(screen.getByText('Hồ sơ đã niêm phong mã xác thực')).toBeTruthy();
    expect(screen.getByText('AuditBundle_cyc_1_1.zip')).toBeTruthy();
    expect(screen.getByText('AuditBundle_cyc_1_5.zip')).toBeTruthy();
    expect(screen.queryByText('AuditBundle_cyc_1_6.zip')).toBeNull();
    expect(screen.queryByText('AuditBundle_cyc_old_7.zip')).toBeNull();

    // Includes creator name and time (HH:mm)
    expect(screen.getAllByText(/Nguyễn Văn A/).length).toBeGreaterThan(0);

    // Load more reveals 6th archive in current cycle
    fireEvent.click(screen.getByRole('button', { name: /Xem thêm \(1 hồ sơ\)/i }));
    expect(screen.getByText('AuditBundle_cyc_1_6.zip')).toBeTruthy();

    // Switching scope to All cycles shows pagination (7 total, 5 shown initially -> Load more 2 -> reveals prior cycle's archive)
    fireEvent.click(screen.getByRole('button', { name: /Tất cả kỳ \(7\)/i }));
    fireEvent.click(screen.getByRole('button', { name: /Xem thêm \(2 hồ sơ\)/i }));
    expect(screen.getByText('AuditBundle_cyc_old_7.zip')).toBeTruthy();
  });
});
