import type ExcelJS from 'exceljs';
import {
  AuditLog,
  Cycle,
  Fund,
  Lang,
  LedgerTransaction,
  PaymentAccount,
  SYSTEM_POOL_ID,
  Workspace,
  WorkspaceMember,
} from '../types/ledger.ts';
import {
  ComputedTransfer,
  CycleLedgerMetrics,
  formatCurrency,
  getLocalTodayIso,
  getRefundParentType,
  parseLocalizedAmount,
} from './ledgerMath.ts';
import { isCountableTransaction } from './splitIntegrity.ts';
import { buildVietQrPayload, renderQrDataUrl } from './vietqr.ts';

/**
 * Neutralize spreadsheet formula injection (CSV / Excel Injection) on user-controlled strings.
 * Prefixes a leading single quote if the value begins with =, +, -, @, tab, newline, CR, or whitespace before a formula char.
 */
export function sanitizeSpreadsheetText(value: string): string {
  const str = String(value ?? '');
  if (!str) return '';
  if (/^[\t\r\n=+\-@]/.test(str) || /^\s+[=+\-@]/.test(str)) {
    return `'${str}`;
  }
  return str;
}

/**
 * Compute real SHA-256 hex digest using Web Crypto API.
 */
export async function computeSha256Hex(buffer: ArrayBuffer | Uint8Array): Promise<string> {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const hashBuffer = await crypto.subtle.digest('SHA-256', bytes as BufferSource);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Generate a 4-sheet dynamic-formula .xlsx Workbook using ExcelJS (mitigating SheetJS CVEs & formula injection):
 * 1_TongQuan, 2_SoCaiGiaoDich, 3_ViTheThanhVien, 4_QuyetToan
 */
export async function buildLedgerWorkbook(params: {
  workspace: Workspace;
  cycle: Cycle;
  members: WorkspaceMember[];
  funds: Fund[];
  accounts: PaymentAccount[];
  transactions: LedgerTransaction[];
  metrics: CycleLedgerMetrics;
  transfers: ComputedTransfer[];
  lang: Lang;
}): Promise<{ blob: Blob; uint8: Uint8Array; filename: string }> {
  const { workspace, cycle, members, funds, accounts, transactions, metrics, transfers } = params;
  const { default: ExcelJSMod } = await import('exceljs');
  const wb = new ExcelJSMod.Workbook();
  wb.creator = 'FundHub';
  wb.created = new Date();

  const s = sanitizeSpreadsheetText;
  const memberName = (id: string) =>
    id === SYSTEM_POOL_ID ? 'Quỹ chung (SYSTEM_POOL)' : s(members.find((m) => m.id === id)?.display_name ?? id);
  const fundName = (id: string) => s(funds.find((f) => f.id === id)?.name ?? '');
  const accName = (id: string) => s(accounts.find((a) => a.id === id)?.name ?? '');

  const approvedById = new Map(
    transactions
      .filter((t) => t.status === 'APPROVED' && isCountableTransaction(t))
      .map((t) => [t.id, t]),
  );

  const cycleTxs = transactions
    .filter((t) => t.cycle_id === cycle.id)
    .sort((a, b) => a.server_seq - b.server_seq);

  // Sheet 1: Tổng quan (with live Excel formulas referencing Sheet 2 & Sheet 3)
  const ws1 = wb.addWorksheet('1_TongQuan');
  ws1.columns = [{ width: 38 }, { width: 24 }, { width: 16 }, { width: 24 }];
  const txEndRow = Math.max(2, cycleTxs.length + 1);
  const memEndRow = Math.max(2, metrics.member_positions.length + 1);
  ws1.addRows([
    ['FUNDHUB — BÁO CÁO TỔNG QUAN KỲ QUỸ (YOUR FUNDS, ONE PLACE)'],
    ['Không gian làm việc', s(workspace.name), 'Chế độ', workspace.mode],
    ['Kỳ quỹ', s(`${cycle.name} (${cycle.code})`), 'Trạng thái', cycle.status],
    ['Tiền tệ gốc', s(workspace.base_currency), 'Ngày xuất', new Date().toISOString().slice(0, 19).replace('T', ' ')],
    [],
    ['CHỈ TIÊU TÀI CHÍNH', 'SỐ TIỀN (SỐ NGUYÊN)'],
    ['Số dư Quỹ đầu kỳ (Opening Pool)', cycle.opening_pool_balance],
    [
      'Tổng đóng góp (thuần, APPROVED)',
      {
        formula: `SUMIFS(2_SoCaiGiaoDich!I2:I${txEndRow},2_SoCaiGiaoDich!D2:D${txEndRow},"APPROVED",2_SoCaiGiaoDich!N2:N${txEndRow},"CONTRIBUTION")-SUMIFS(2_SoCaiGiaoDich!I2:I${txEndRow},2_SoCaiGiaoDich!D2:D${txEndRow},"APPROVED",2_SoCaiGiaoDich!N2:N${txEndRow},"CONTRIBUTION_REFUND")`,
      },
    ],
    [
      'Tổng chi tiêu (thuần, APPROVED)',
      {
        formula: `SUMIFS(2_SoCaiGiaoDich!I2:I${txEndRow},2_SoCaiGiaoDich!D2:D${txEndRow},"APPROVED",2_SoCaiGiaoDich!N2:N${txEndRow},"EXPENSE")+SUMIFS(2_SoCaiGiaoDich!I2:I${txEndRow},2_SoCaiGiaoDich!D2:D${txEndRow},"APPROVED",2_SoCaiGiaoDich!N2:N${txEndRow},"SETTLE_ADVANCE")-SUMIFS(2_SoCaiGiaoDich!I2:I${txEndRow},2_SoCaiGiaoDich!D2:D${txEndRow},"APPROVED",2_SoCaiGiaoDich!N2:N${txEndRow},"EXPENSE_REFUND")`,
      },
    ],
    ['Số dư Quỹ chung hiện tại (SYSTEM_POOL)', metrics.pool_balance],
    ['Tổng vị thế ròng thành viên (SUM Net_i)', { formula: `SUM(3_ViTheThanhVien!H2:H${memEndRow})` }],
    ['Kiểm chứng Bất biến kế toán (Phải = 0)', metrics.invariant_diff],
  ]);

  // Sheet 2: Sổ cái Giao dịch
  const ws2 = wb.addWorksheet('2_SoCaiGiaoDich');
  ws2.columns = [
    { width: 6 },
    { width: 12 },
    { width: 15 },
    { width: 12 },
    { width: 32 },
    { width: 22 },
    { width: 18 },
    { width: 18 },
    { width: 16 },
    { width: 16 },
    { width: 10 },
    { width: 14 },
    { width: 14 },
    { width: 22 },
  ];
  ws2.addRow([
    'Seq',
    'Ngày',
    'Loại GD',
    'Trạng thái',
    'Diễn giải',
    'Người chi / Nguồn',
    'Quỹ mục đích',
    'Tài khoản',
    'Số tiền gốc (Base)',
    'Nguyên tệ',
    'Tỷ giá',
    'MST HĐĐT',
    'Số HĐĐT',
    'Nhóm hạch toán',
  ]);
  for (const t of cycleTxs) {
    let ledgerGroup: string = t.tx_type;
    if (!isCountableTransaction(t)) {
      ledgerGroup = 'EXCLUDED';
    } else if (t.tx_type === 'REFUND') {
      const parentType = getRefundParentType(t, approvedById);
      ledgerGroup =
        parentType === 'CONTRIBUTION'
          ? 'CONTRIBUTION_REFUND'
          : parentType === 'ADVANCE'
            ? 'ADVANCE_REFUND'
            : 'EXPENSE_REFUND';
    }
    ws2.addRow([
      t.server_seq,
      s(t.occurred_at.slice(0, 10)),
      t.tx_type,
      t.status,
      s(t.title),
      memberName(t.payer_member_id),
      fundName(t.fund_id),
      accName(t.payment_account_id),
      t.base_amount,
      s(`${t.original_amount} ${t.original_currency}`),
      t.exchange_rate,
      s(t.e_invoice_tax_code),
      s(t.e_invoice_number),
      ledgerGroup,
    ]);
  }

  // Sheet 3: Vị thế Thành viên (Dynamic Excel formula for Net_i!)
  const ws3 = wb.addWorksheet('3_ViTheThanhVien');
  ws3.columns = [
    { width: 26 },
    { width: 18 },
    { width: 10 },
    { width: 16 },
    { width: 16 },
    { width: 18 },
    { width: 18 },
    { width: 18 },
  ];
  ws3.addRow([
    'Thành viên',
    'Loại',
    'Trọng số',
    'Đã đóng quỹ',
    'Đã chi ứng P2P',
    'Phần chi phải chịu',
    'Tạm ứng chưa hoàn',
    'Vị thế ròng (Net_i)',
  ]);
  metrics.member_positions.forEach((p, idx) => {
    const rowNum = idx + 2;
    ws3.addRow([
      s(p.display_name),
      p.member_kind,
      p.default_weight,
      p.contributions_paid,
      p.p2p_expenses_paid,
      p.expense_shares,
      p.unsettled_advances,
      { formula: `(D${rowNum}+E${rowNum})-(F${rowNum}+G${rowNum})` },
    ]);
  });

  // Sheet 4: Phương án Quyết toán
  const ws4 = wb.addWorksheet('4_QuyetToan');
  ws4.columns = [{ width: 6 }, { width: 24 }, { width: 24 }, { width: 16 }, { width: 18 }, { width: 16 }, { width: 30 }];
  ws4.addRow(['STT', 'Bên chuyển tiền', 'Bên nhận tiền', 'Số tiền', 'Thuật toán', 'Chế độ gộp bảo lãnh', 'Ghi chú']);
  transfers.forEach((tr, idx) => {
    ws4.addRow([
      idx + 1,
      memberName(tr.from_member_id),
      memberName(tr.to_member_id),
      tr.amount,
      tr.algorithm,
      tr.billing_mode,
      s(tr.note),
    ]);
  });

  const outBuffer = await wb.xlsx.writeBuffer();
  const uint8 = new Uint8Array(outBuffer);
  const safeCode = cycle.code.replace(/[^a-zA-Z0-9_-]/g, '');
  const filename = `FundHub_${safeCode}_${getLocalTodayIso()}.xlsx`;
  return {
    blob: new Blob([uint8], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    uint8,
    filename,
  };
}

/**
 * Generate a cryptographically verifiable .zip Audit Bundle:
 * - Excel 4-sheet Ledger (.xlsx)
 * - audit_trail.csv (full append-only log, protected against CSV Formula Injection)
 * - receipts/ folder with 1-to-1 renamed receipt/e-invoice reference files
 * - MANIFEST_SHA256.txt
 * Returns the zip Blob and its real SHA-256 hex digest.
 */
export async function buildAuditZipBundle(params: {
  workspace: Workspace;
  cycle: Cycle;
  members: WorkspaceMember[];
  funds: Fund[];
  accounts: PaymentAccount[];
  transactions: LedgerTransaction[];
  auditLogs: AuditLog[];
  metrics: CycleLedgerMetrics;
  transfers: ComputedTransfer[];
  lang: Lang;
}): Promise<{ blob: Blob; filename: string; sha256: string; txCount: number; totalVolume: number }> {
  const { default: JSZipMod } = await import('jszip');
  const zip = new JSZipMod();
  const workbook = await buildLedgerWorkbook(params);
  zip.file(workbook.filename, workbook.uint8);

  // Build audit_trail.csv (UTF-8 BOM for Vietnamese Excel compatibility + Formula Injection protection)
  const csvEscape = (v: string) => `"${sanitizeSpreadsheetText(v ?? '').replace(/"/g, '""')}"`;
  const auditHeader = 'id,created_at,actor_name,action,entity_type,entity_id,old_summary,new_summary\n';
  const auditBody = params.auditLogs
    .map((l) =>
      [
        l.id,
        l.created_at,
        l.actor_name,
        l.action,
        l.entity_type,
        l.entity_id,
        l.old_summary,
        l.new_summary,
      ]
        .map(csvEscape)
        .join(','),
    )
    .join('\n');
  zip.file('audit_trail.csv', `\uFEFF${auditHeader}${auditBody}`);

  // 1-to-1 renamed receipt/e-invoice records inside receipts/
  const receiptsFolder = zip.folder('receipts');
  const cycleTxs = params.transactions.filter((t) => t.cycle_id === params.cycle.id && t.status === 'APPROVED');
  for (const tx of cycleTxs) {
    const receiptLabel = `${String(tx.server_seq).padStart(4, '0')}_${tx.tx_type}_${tx.id}.txt`;
    const content = [
      `CHỨNG TỪ SỔ CÁI FUNDHUB`,
      `Số thứ tự đơn điệu (server_seq): #${tx.server_seq}`,
      `Mã giao dịch: ${tx.id}`,
      `Loại: ${tx.tx_type} | Trạng thái: ${tx.status}`,
      `Diễn giải: ${tx.title}`,
      `Số tiền gốc: ${formatCurrency(tx.base_amount, params.workspace.base_currency, false, { bypassPrivacy: true })}`,
      `Nguyên tệ: ${tx.original_amount} ${tx.original_currency} (Tỷ giá: ${tx.exchange_rate})`,
      `Hóa đơn điện tử: MST=${tx.e_invoice_tax_code || 'N/A'} | Số HĐ=${tx.e_invoice_number || 'N/A'}`,
      `Tệp đính kèm: ${tx.receipt_filename || 'Không có'}`,
      `Ngày phát sinh: ${tx.occurred_at}`,
    ].join('\n');
    receiptsFolder?.file(receiptLabel, content);
  }

  const totalVolume = cycleTxs.reduce((s, t) => s + t.base_amount, 0);
  const workbookHash = await computeSha256Hex(workbook.uint8);
  const manifestText = [
    `FUNDHUB — AUDIT BUNDLE MANIFEST (YOUR FUNDS, ONE PLACE)`,
    `Workspace: ${params.workspace.name} (${params.workspace.mode})`,
    `Cycle: ${params.cycle.name} (${params.cycle.code}) [${params.cycle.status}]`,
    `Generated At (UTC): ${new Date().toISOString()}`,
    `Approved Transactions: ${cycleTxs.length}`,
    `Total Ledger Volume: ${formatCurrency(totalVolume, params.workspace.base_currency, false, { bypassPrivacy: true })}`,
    `Invariant Check (SUM Net_i - PoolDelta): ${params.metrics.invariant_diff}`,
    `Workbook SHA-256: ${workbookHash}`,
  ].join('\n');
  zip.file('MANIFEST_SHA256.txt', manifestText);

  const zipUint8 = await zip.generateAsync({ type: 'uint8array' });
  const sha256 = await computeSha256Hex(zipUint8);
  const safeCode = params.cycle.code.replace(/[^a-zA-Z0-9_-]/g, '');
  const filename = `AuditBundle_${safeCode}_${sha256.slice(0, 8)}.zip`;

  return {
    blob: new Blob([zipUint8 as BlobPart], { type: 'application/zip' }),
    filename,
    sha256,
    txCount: cycleTxs.length,
    totalVolume,
  };
}

function slugifyWorkspaceFilename(name: string): string {
  const normalized = (name || 'Workspace')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
  return normalized || 'Workspace';
}

export interface FullWorkspaceExportData {
  subGroups: unknown[];
  members: WorkspaceMember[];
  funds: Fund[];
  fundPermissions: unknown[];
  accounts: PaymentAccount[];
  cycles: Cycle[];
  transactions: LedgerTransaction[];
  recurringRules: unknown[];
  contributionRequests: unknown[];
  unmatchedIncoming: unknown[];
  settlementItems: unknown[];
  overdueDebts: unknown[];
  syncQuarantine: unknown[];
  auditLogs: AuditLog[];
  exportBundles: unknown[];
}

/**
 * Build a complete local JSON backup of the workspace and all of its subcollections.
 * Strips sensitive invite/claim tokens when `stripSecrets` is true (non-admin exports).
 */
export function buildWorkspaceJsonExport(params: {
  workspace: Workspace;
  data: FullWorkspaceExportData;
  stripSecrets?: boolean;
}): { blob: Blob; filename: string; recordCount: number } {
  const { workspace, data, stripSecrets = false } = params;
  const safeWorkspace: Workspace = stripSecrets
    ? { ...workspace, join_token: '' }
    : workspace;
  const safeMembers: WorkspaceMember[] = stripSecrets
    ? data.members.map((m) => ({ ...m, claim_token: '' }))
    : data.members;
  const exportedAt = new Date().toISOString();
  const payload = {
    schema: 'fundhub.workspace.backup.v1',
    exported_at: exportedAt,
    workspace: safeWorkspace,
    summary: {
      cycles: data.cycles.length,
      members: safeMembers.length,
      sub_groups: data.subGroups.length,
      funds: data.funds.length,
      payment_accounts: data.accounts.length,
      transactions: data.transactions.length,
      recurring_rules: data.recurringRules.length,
      contribution_requests: data.contributionRequests.length,
      unmatched_incoming: data.unmatchedIncoming.length,
      settlement_items: data.settlementItems.length,
      overdue_debts: data.overdueDebts.length,
      sync_quarantine: data.syncQuarantine.length,
      audit_logs: data.auditLogs.length,
      export_bundles: data.exportBundles.length,
    },
    data: {
      cycles: data.cycles,
      sub_groups: data.subGroups,
      members: safeMembers,
      funds: data.funds,
      fund_permissions: data.fundPermissions,
      payment_accounts: data.accounts,
      transactions: [...data.transactions].sort((a, b) => a.server_seq - b.server_seq),
      recurring_rules: data.recurringRules,
      contribution_requests: data.contributionRequests,
      unmatched_incoming: data.unmatchedIncoming,
      settlement_items: data.settlementItems,
      overdue_debts: data.overdueDebts,
      sync_quarantine: data.syncQuarantine,
      audit_logs: data.auditLogs,
      export_bundles: data.exportBundles,
    },
  };

  const recordCount =
    data.cycles.length +
    data.members.length +
    data.subGroups.length +
    data.funds.length +
    data.accounts.length +
    data.transactions.length +
    data.recurringRules.length +
    data.contributionRequests.length +
    data.unmatchedIncoming.length +
    data.settlementItems.length +
    data.overdueDebts.length +
    data.syncQuarantine.length +
    data.auditLogs.length +
    data.exportBundles.length;

  const json = JSON.stringify(payload, null, 2);
  const safeName = slugifyWorkspaceFilename(workspace.name);
  const dateStamp = exportedAt.slice(0, 10);
  return {
    blob: new Blob([json], { type: 'application/json;charset=utf-8' }),
    filename: `FundHub_${safeName}_Backup_${dateStamp}.json`,
    recordCount,
  };
}

/**
 * Build a complete system-wide JSON backup containing every workspace (active & archived)
 * and all of their subcollections.
 */
export interface SystemFullJsonParams {
  account: {
    uid: string;
    email: string;
    display_name: string;
    preferred_lang: Lang;
  };
  items: Array<{ workspace: Workspace; data: FullWorkspaceExportData }>;
  exportedAt?: string;
}

export interface SystemFullJsonPayload {
  schema: 'fundhub.system.backup.v1';
  exported_at: string;
  account: SystemFullJsonParams['account'];
  summary: {
    workspaces_count: number;
    active_workspaces: number;
    archived_workspaces: number;
    total_cycles: number;
    total_members: number;
    total_transactions: number;
    total_records: number;
  };
  workspaces: unknown[];
}

/** Account-wide backup payload (every workspace), shared by the manual export and the Drive auto backup. */
export function buildSystemFullJsonPayload(params: SystemFullJsonParams): SystemFullJsonPayload {
  const exportedAt = params.exportedAt ?? new Date().toISOString();
  let totalCycles = 0;
  let totalMembers = 0;
  let totalTransactions = 0;
  let totalRecords = 0;
  let archivedCount = 0;

  const workspacesPayload = params.items.map(({ workspace, data }) => {
    const isAdminForWs =
      workspace.owner_uid === params.account.uid ||
      workspace.member_roles?.[params.account.uid] === 'OWNER' ||
      workspace.member_roles?.[params.account.uid] === 'ADMIN';
    const safeWorkspace: Workspace = isAdminForWs ? workspace : { ...workspace, join_token: '' };
    const safeMembers: WorkspaceMember[] = isAdminForWs
      ? data.members
      : data.members.map((m) => ({ ...m, claim_token: '' }));

    if (workspace.archived) archivedCount++;
    totalCycles += data.cycles.length;
    totalMembers += safeMembers.length;
    totalTransactions += data.transactions.length;

    const wsRecords =
      data.cycles.length +
      safeMembers.length +
      data.subGroups.length +
      data.funds.length +
      data.fundPermissions.length +
      data.accounts.length +
      data.transactions.length +
      data.recurringRules.length +
      data.contributionRequests.length +
      data.unmatchedIncoming.length +
      data.settlementItems.length +
      data.overdueDebts.length +
      data.syncQuarantine.length +
      data.auditLogs.length +
      data.exportBundles.length;
    totalRecords += wsRecords;

    return {
      workspace: safeWorkspace,
      summary: {
        cycles: data.cycles.length,
        members: safeMembers.length,
        funds: data.funds.length,
        payment_accounts: data.accounts.length,
        transactions: data.transactions.length,
        audit_logs: data.auditLogs.length,
      },
      data: {
        cycles: data.cycles,
        sub_groups: data.subGroups,
        members: safeMembers,
        funds: data.funds,
        fund_permissions: data.fundPermissions,
        payment_accounts: data.accounts,
        transactions: [...data.transactions].sort((a, b) => a.server_seq - b.server_seq),
        recurring_rules: data.recurringRules,
        contribution_requests: data.contributionRequests,
        unmatched_incoming: data.unmatchedIncoming,
        settlement_items: data.settlementItems,
        overdue_debts: data.overdueDebts,
        sync_quarantine: data.syncQuarantine,
        audit_logs: data.auditLogs,
        export_bundles: data.exportBundles,
      },
    };
  });

  return {
    schema: 'fundhub.system.backup.v1',
    exported_at: exportedAt,
    account: params.account,
    summary: {
      workspaces_count: params.items.length,
      active_workspaces: params.items.length - archivedCount,
      archived_workspaces: archivedCount,
      total_cycles: totalCycles,
      total_members: totalMembers,
      total_transactions: totalTransactions,
      total_records: totalRecords,
    },
    workspaces: workspacesPayload,
  };
}

export function buildSystemFullJsonExport(
  params: SystemFullJsonParams,
): { blob: Blob; filename: string; workspaceCount: number; totalRecords: number } {
  const payload = buildSystemFullJsonPayload(params);
  const json = JSON.stringify(payload, null, 2);
  const dateStamp = payload.exported_at.slice(0, 10);
  return {
    blob: new Blob([json], { type: 'application/json;charset=utf-8' }),
    filename: `FundHub_FullSystem_Backup_${dateStamp}.json`,
    workspaceCount: params.items.length,
    totalRecords: payload.summary.total_records,
  };
}

/**
 * Build a UTF-8 BOM CSV export of all workspace transactions across all cycles,
 * protected against spreadsheet formula injection.
 */
export function buildWorkspaceCsvExport(params: {
  workspace: Workspace;
  data: Pick<FullWorkspaceExportData, 'cycles' | 'members' | 'funds' | 'accounts' | 'transactions'>;
}): { blob: Blob; filename: string; rowCount: number } {
  const { workspace, data } = params;
  const cycleById = new Map(data.cycles.map((c) => [c.id, c]));
  const memberById = new Map(data.members.map((m) => [m.id, m.display_name]));
  const fundById = new Map(data.funds.map((f) => [f.id, f.name]));
  const accById = new Map(data.accounts.map((a) => [a.id, a.name]));

  const resolveMember = (id: string) => {
    if (!id) return '';
    if (id === SYSTEM_POOL_ID) return 'SYSTEM_POOL';
    return memberById.get(id) ?? id;
  };

  const csvCell = (value: string | number | boolean | null | undefined) => {
    if (typeof value === 'number' || typeof value === 'boolean') {
      return String(value);
    }
    return `"${sanitizeSpreadsheetText(String(value ?? '')).replace(/"/g, '""')}"`;
  };

  const headers = [
    'server_seq',
    'transaction_id',
    'cycle_code',
    'cycle_name',
    'cycle_status',
    'occurred_at',
    'tx_type',
    'status',
    'title',
    'payer',
    'fund',
    'to_fund',
    'payment_account',
    'to_payment_account',
    'base_amount',
    'base_currency',
    'original_amount',
    'original_currency',
    'exchange_rate',
    'split_mode',
    'splits_breakdown',
    'transfer_tag',
    'e_invoice_tax_code',
    'e_invoice_number',
    'receipt_filename',
    'notes',
    'created_at',
  ];

  const sortedTxs = [...data.transactions].sort((a, b) => a.server_seq - b.server_seq);
  const rows = sortedTxs.map((tx) => {
    const cyc = cycleById.get(tx.cycle_id);
    const splitsSummary = (tx.splits || [])
      .map((sp) => `${resolveMember(sp.member_id)}:${sp.amount}`)
      .join(' | ');
    return [
      tx.server_seq,
      tx.id,
      cyc?.code ?? '',
      cyc?.name ?? '',
      cyc?.status ?? '',
      tx.occurred_at,
      tx.tx_type,
      tx.status,
      tx.title,
      resolveMember(tx.payer_member_id),
      fundById.get(tx.fund_id) ?? '',
      fundById.get(tx.to_fund_id) ?? '',
      accById.get(tx.payment_account_id) ?? '',
      accById.get(tx.to_payment_account_id) ?? '',
      tx.base_amount,
      workspace.base_currency,
      tx.original_amount,
      tx.original_currency,
      tx.exchange_rate,
      tx.split_mode,
      splitsSummary,
      tx.transfer_tag,
      tx.e_invoice_tax_code,
      tx.e_invoice_number,
      tx.receipt_filename,
      tx.notes,
      tx.created_at,
    ]
      .map(csvCell)
      .join(',');
  });

  const csvContent = `\uFEFF${headers.join(',')}\n${rows.join('\n')}`;
  const safeName = slugifyWorkspaceFilename(workspace.name);
  const dateStamp = getLocalTodayIso();
  return {
    blob: new Blob([csvContent], { type: 'text/csv;charset=utf-8' }),
    filename: `FundHub_${safeName}_Transactions_${dateStamp}.csv`,
    rowCount: sortedTxs.length,
  };
}

/**
 * Render a crisp vertical PNG Summary Card (ideal for Zalo/Messenger sharing).
 */
export async function renderSettlementCardPng(params: {
  workspaceName: string;
  cycleName: string;
  cycleCode: string;
  cycleStatus: string;
  currency: string;
  poolBalance: number;
  totalContributions?: number;
  totalExpenses: number;
  headerSubtitle?: string;
  sectionTitle?: string;
  members: Array<{ name: string; net: number }>;
  transfers: Array<{ from: string; to: string; amount: number }>;
  vietQr?: { bankBin: string; bankName: string; accountNumber: string; accountHolder: string; amount?: number; purpose?: string };
}): Promise<Blob> {
  const width = 760;
  const shownMembers = params.members.slice(0, 12);
  const shownTransfers = params.transfers.slice(0, 8);
  const hasQr = Boolean(params.vietQr && params.vietQr.accountNumber && params.cycleStatus !== 'CLOSED');
  const membersBlockHeight = shownMembers.length > 0 ? 48 + shownMembers.length * 42 : 0;
  const transfersBlockHeight = shownTransfers.length > 0 ? 54 + shownTransfers.length * 44 : 0;
  const qrHeight = hasQr ? 264 : 24;
  const height = 312 + membersBlockHeight + transfersBlockHeight + qrHeight + 48;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;

  const drawRoundRect = (x: number, y: number, w: number, h: number, r: number) => {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
  };

  // Background
  ctx.fillStyle = '#F1F5F9';
  ctx.fillRect(0, 0, width, height);

  // Header band (FundHub signature blue gradient)
  const headerGrad = ctx.createLinearGradient(0, 0, width, 160);
  headerGrad.addColorStop(0, '#0054B4');
  headerGrad.addColorStop(0.55, '#0080EE');
  headerGrad.addColorStop(1, '#0EA5E9');
  ctx.fillStyle = headerGrad;
  ctx.fillRect(0, 0, width, 160);

  const statusText =
    params.cycleStatus === 'OPEN'
      ? 'Đang hoạt động'
      : params.cycleStatus === 'SETTLING'
        ? 'Đang quyết toán'
        : 'Đã khóa sổ';

  ctx.fillStyle = '#BAE6FD';
  ctx.font = '600 14px "Plus Jakarta Sans", "Google Sans", sans-serif';
  ctx.fillText(params.headerSubtitle || 'FUNDHUB · BÁO CÁO QUỸ MINH BẠCH', 40, 46);

  ctx.fillStyle = '#FFFFFF';
  ctx.font = '700 30px "Plus Jakarta Sans", "Google Sans", sans-serif';
  ctx.fillText(params.workspaceName.slice(0, 34), 40, 92);

  ctx.fillStyle = '#E0F2FE';
  ctx.font = '500 16px "Plus Jakarta Sans", "Google Sans", sans-serif';
  ctx.fillText(`${params.cycleName} · ${statusText}`, 40, 128);

  // KPI strip
  const hasContributions = typeof params.totalContributions === 'number';
  drawRoundRect(36, 180, width - 72, 96, 16);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 1;
  ctx.stroke();

  if (hasContributions) {
    const colW = (width - 72) / 3;
    const cols = [
      {
        label: 'TỔNG THU',
        val: formatCurrency(params.totalContributions!, params.currency, false, { bypassPrivacy: true }),
        color: '#047857',
      },
      {
        label: 'TỔNG CHI',
        val: formatCurrency(params.totalExpenses, params.currency, false, { bypassPrivacy: true }),
        color: '#0F172A',
      },
      {
        label: 'SỐ DƯ QUỸ CHUNG',
        val: formatCurrency(params.poolBalance, params.currency, false, { bypassPrivacy: true }),
        color: params.poolBalance >= 0 ? '#0068C9' : '#DC2626',
      },
    ];
    cols.forEach((c, idx) => {
      const cx = 36 + idx * colW + 22;
      if (idx > 0) {
        ctx.strokeStyle = '#E2E8F0';
        ctx.beginPath();
        ctx.moveTo(36 + idx * colW, 196);
        ctx.lineTo(36 + idx * colW, 260);
        ctx.stroke();
      }
      ctx.fillStyle = '#475569';
      ctx.font = '600 12px "Plus Jakarta Sans", "Google Sans", sans-serif';
      ctx.fillText(c.label, cx, 212);
      ctx.fillStyle = c.color;
      ctx.font = '700 21px "JetBrains Mono", monospace';
      ctx.fillText(c.val, cx, 248);
    });
  } else {
    ctx.fillStyle = '#475569';
    ctx.font = '600 13px "Plus Jakarta Sans", "Google Sans", sans-serif';
    ctx.fillText('TỔNG CHI TIÊU KỲ', 60, 212);
    ctx.fillText('SỐ DƯ QUỸ CHUNG', 400, 212);

    ctx.fillStyle = '#0F172A';
    ctx.font = '700 24px "JetBrains Mono", monospace';
    ctx.fillText(formatCurrency(params.totalExpenses, params.currency, false, { bypassPrivacy: true }), 60, 248);
    ctx.fillStyle = params.poolBalance >= 0 ? '#0068C9' : '#DC2626';
    ctx.fillText(formatCurrency(params.poolBalance, params.currency, false, { bypassPrivacy: true }), 400, 248);
  }

  let y = 310;

  // Member balances
  if (shownMembers.length > 0) {
    ctx.fillStyle = '#0F172A';
    ctx.font = '700 16px "Plus Jakarta Sans", "Google Sans", sans-serif';
    ctx.fillText(params.sectionTitle || 'Tình trạng đóng góp từng thành viên', 40, y);
    y += 16;

    const cardH = shownMembers.length * 42;
    drawRoundRect(36, y, width - 72, cardH, 14);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.strokeStyle = '#CBD5E1';
    ctx.stroke();

    shownMembers.forEach((m, idx) => {
      const rowY = y + idx * 42;
      if (idx > 0) {
        ctx.strokeStyle = '#E2E8F0';
        ctx.beginPath();
        ctx.moveTo(52, rowY);
        ctx.lineTo(width - 52, rowY);
        ctx.stroke();
      }

      ctx.fillStyle = '#0F172A';
      ctx.font = '600 15px "Plus Jakarta Sans", "Google Sans", sans-serif';
      ctx.fillText(m.name.slice(0, 32), 54, rowY + 26);

      const statusHint = m.net < 0 ? 'Cần đóng' : m.net > 0 ? 'Dư quỹ' : 'Đã đủ';
      ctx.fillStyle = m.net > 0 ? '#047857' : m.net < 0 ? '#DC2626' : '#64748B';
      ctx.font = '700 15px "JetBrains Mono", monospace';
      const amtText =
        m.net === 0
          ? '0 ₫'
          : formatCurrency(m.net, params.currency, true, { bypassPrivacy: true });
      const fullRight = `${statusHint} · ${amtText}`;
      const tw = ctx.measureText(fullRight).width;
      ctx.fillText(fullRight, width - 54 - tw, rowY + 26);
    });
    y += cardH + 26;
  }

  // Transfer plan
  if (shownTransfers.length > 0) {
    ctx.fillStyle = '#0F172A';
    ctx.font = '700 16px "Plus Jakarta Sans", "Google Sans", sans-serif';
    ctx.fillText('Lệnh chuyển khoản quyết toán', 40, y);
    y += 16;

    for (const tr of shownTransfers) {
      drawRoundRect(36, y, width - 72, 38, 10);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
      ctx.strokeStyle = '#CBD5E1';
      ctx.stroke();

      ctx.fillStyle = '#0F172A';
      ctx.font = '600 14px "Plus Jakarta Sans", "Google Sans", sans-serif';
      ctx.fillText(`${tr.from.slice(0, 22)}  →  ${tr.to.slice(0, 22)}`, 54, y + 24);
      ctx.fillStyle = '#0068C9';
      ctx.font = '700 15px "JetBrains Mono", monospace';
      const amtText = formatCurrency(tr.amount, params.currency, false, { bypassPrivacy: true });
      const tw = ctx.measureText(amtText).width;
      ctx.fillText(amtText, width - 54 - tw, y + 24);
      y += 44;
    }
    y += 12;
  }

  // Native VietQR block if active
  if (hasQr && params.vietQr) {
    const payload = buildVietQrPayload({
      bankBin: params.vietQr.bankBin,
      accountNumber: params.vietQr.accountNumber,
      amount: params.vietQr.amount,
      purpose: params.vietQr.purpose,
    });
    if (payload) {
      const qrDataUrl = await renderQrDataUrl(payload, 210);
      const img = new Image();
      await new Promise<void>((resolve) => {
        img.onload = () => resolve();
        img.onerror = () => resolve();
        img.src = qrDataUrl;
      });
      drawRoundRect(36, y, width - 72, 232, 16);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
      ctx.strokeStyle = '#CBD5E1';
      ctx.stroke();

      ctx.drawImage(img, 54, y + 18, 196, 196);
      ctx.fillStyle = '#047857';
      ctx.font = '700 13px "Plus Jakarta Sans", "Google Sans", sans-serif';
      ctx.fillText('QUÉT MÃ VIETQR ĐỂ CHUYỂN KHOẢN NHANH', 274, y + 48);

      ctx.fillStyle = '#0F172A';
      ctx.font = '700 20px "Plus Jakarta Sans", "Google Sans", sans-serif';
      ctx.fillText(`${params.vietQr.bankName} · ${params.vietQr.accountNumber}`, 274, y + 84);

      ctx.fillStyle = '#334155';
      ctx.font = '600 15px "Plus Jakarta Sans", "Google Sans", sans-serif';
      ctx.fillText(`Chủ TK: ${params.vietQr.accountHolder}`, 274, y + 116);

      if (typeof params.vietQr.amount === 'number' && params.vietQr.amount > 0) {
        ctx.fillStyle = '#0068C9';
        ctx.font = '700 19px "JetBrains Mono", monospace';
        ctx.fillText(
          `Số tiền: ${formatCurrency(params.vietQr.amount, params.currency, false, { bypassPrivacy: true })}`,
          274,
          y + 150,
        );
      }

      if (params.vietQr.purpose) {
        ctx.fillStyle = '#334155';
        ctx.font = '600 15px "JetBrains Mono", monospace';
        ctx.fillText(
          `Nội dung: ${params.vietQr.purpose}`,
          274,
          typeof params.vietQr.amount === 'number' && params.vietQr.amount > 0 ? y + 180 : y + 150,
        );
      }
      ctx.fillStyle = '#64748B';
      ctx.font = '500 13px "Plus Jakarta Sans", "Google Sans", sans-serif';
      ctx.fillText('Quét bằng mọi app ngân hàng Việt Nam hoặc VNPAY / MoMo / ZaloPay.', 274, y + 210);
      y += 248;
    }
  }

  // Subtle timestamp footer
  const now = new Date();
  const stamp = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')} · ${String(now.getDate()).padStart(2, '0')}/${String(now.getMonth() + 1).padStart(2, '0')}/${now.getFullYear()}`;
  ctx.fillStyle = '#64748B';
  ctx.font = '500 12px "Plus Jakarta Sans", "Google Sans", sans-serif';
  ctx.fillText(`Tạo bởi FundHub lúc ${stamp}`, 40, height - 18);

  return await new Promise<Blob>((resolve) => {
    canvas.toBlob((blob) => resolve(blob ?? new Blob()), 'image/png');
  });
}

/**
 * Parse Vietnamese E-Invoice XML (Thông tư 78 / Nghị định 123 standard tags).
 */
export function parseVietnameseEInvoiceXml(xmlText: string): {
  taxCode: string;
  invoiceNumber: string;
  totalAmount: number;
  vendorName: string;
  issueDate: string;
} {
  if (xmlText.length > 5 * 1024 * 1024) {
    throw new Error('Tệp XML hóa đơn điện tử vượt quá giới hạn 5 MB.');
  }
  if (/<!(?:DOCTYPE|ENTITY)\b/i.test(xmlText)) {
    throw new Error('Tệp XML không hợp lệ: chứa khai báo DOCTYPE hoặc ENTITY không được phép.');
  }
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length > 0) {
    throw new Error('Tệp XML hóa đơn điện tử không đúng cú pháp.');
  }
  const getTag = (names: string[]): string => {
    for (const n of names) {
      const el = doc.getElementsByTagName(n)[0];
      if (el?.textContent?.trim()) return el.textContent.trim();
    }
    return '';
  };

  // Seller (NBan) MST preferred over buyer MST
  const nban = doc.getElementsByTagName('NBan')[0];
  const taxCode =
    nban?.getElementsByTagName('MST')[0]?.textContent?.trim() ||
    getTag(['MST', 'SellerTaxCode', 'TaxCode']);
  const vendorName =
    nban?.getElementsByTagName('Ten')[0]?.textContent?.trim() ||
    getTag(['Ten', 'SellerName']);
  const invoiceNumber = getTag(['SHDon', 'InvoiceNumber', 'SoHoaDon']);
  const rawTotal = getTag(['TgTTTBSo', 'TotalAmount', 'TongTienThanhToan']);
  const issueDate = getTag(['NLap', 'IssueDate', 'NgayLap']);

  return {
    taxCode,
    invoiceNumber,
    totalAmount: Math.round(parseLocalizedAmount(rawTotal)),
    vendorName,
    issueDate,
  };
}

const FORBIDDEN_HEADER_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function sanitizeHeaderKey(raw: string, fallbackIndex: number): string {
  const trimmed = raw.replace(/^\uFEFF/, '').trim();
  if (!trimmed || FORBIDDEN_HEADER_KEYS.has(trimmed)) {
    return `col_${fallbackIndex + 1}`;
  }
  return trimmed;
}

function parseCsvMatrix(csvText: string, maxRows = 5000): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i++) {
    const ch = csvText[i];
    if (inQuotes) {
      if (ch === '"') {
        if (csvText[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && csvText[i + 1] === '\n') i++;
      row.push(field.trim());
      field = '';
      if (row.some((cell) => cell !== '')) {
        rows.push(row);
        if (rows.length >= maxRows + 1) break;
      }
      row = [];
    } else {
      field += ch;
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field.trim());
    if (row.some((cell) => cell !== '') && rows.length < maxRows + 1) {
      rows.push(row);
    }
  }
  return rows;
}

function stringifyExcelCellValue(val: ExcelJS.CellValue): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
    return String(val).trim();
  }
  if (val instanceof Date) {
    return val.toISOString().slice(0, 10);
  }
  if (typeof val === 'object') {
    if ('result' in val && val.result !== undefined && val.result !== null) {
      return String(val.result).trim();
    }
    if ('text' in val && typeof val.text === 'string') {
      return val.text.trim();
    }
    if ('richText' in val && Array.isArray(val.richText)) {
      return val.richText.map((part) => part.text || '').join('').trim();
    }
  }
  return '';
}

/**
 * Parse CSV or .XLSX bank statement file into raw row arrays for column mapping & dry-run validation.
 * Uses ExcelJS (mitigating SheetJS CVEs) + safe RFC-4180 CSV parser with size & row caps.
 */
export async function parseStatementFile(file: File): Promise<{ headers: string[]; rows: Record<string, string>[] }> {
  const MAX_STATEMENT_BYTES = 10 * 1024 * 1024;
  const MAX_ROWS = 5000;
  if (file.size > MAX_STATEMENT_BYTES) {
    throw new Error('Tệp sao kê vượt quá giới hạn tối đa 10 MB.');
  }

  const lowerName = file.name.toLowerCase();
  if (lowerName.endsWith('.csv') || file.type === 'text/csv') {
    const text = await file.text();
    const matrix = parseCsvMatrix(text, MAX_ROWS);
    if (matrix.length === 0) return { headers: [], rows: [] };
    const headers = matrix[0].map((h, idx) => sanitizeHeaderKey(h, idx));
    const rows = matrix.slice(1).map((cells) => {
      const clean: Record<string, string> = Object.create(null);
      for (let i = 0; i < headers.length; i++) {
        clean[headers[i]] = (cells[i] ?? '').trim();
      }
      return clean;
    });
    return { headers, rows };
  }

  if (lowerName.endsWith('.xls')) {
    throw new Error('Định dạng .xls cũ không còn được hỗ trợ vì lý do bảo mật. Vui lòng lưu lại dưới dạng .xlsx hoặc .csv.');
  }

  const [buf, { default: ExcelJSMod }] = await Promise.all([
    file.arrayBuffer(),
    import('exceljs'),
  ]);
  const wb = new ExcelJSMod.Workbook();
  await wb.xlsx.load(buf);
  const firstSheet = wb.worksheets[0];
  if (!firstSheet) return { headers: [], rows: [] };

  const headers: string[] = [];
  const rows: Record<string, string>[] = [];

  firstSheet.eachRow((row, rowNumber) => {
    if (rowNumber > MAX_ROWS + 1) return;
    if (rowNumber === 1) {
      row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
        headers[colNumber - 1] = sanitizeHeaderKey(stringifyExcelCellValue(cell.value), colNumber - 1);
      });
      return;
    }
    const clean: Record<string, string> = Object.create(null);
    let hasValue = false;
    for (let i = 0; i < headers.length; i++) {
      const key = headers[i];
      if (!key) continue;
      const strVal = stringifyExcelCellValue(row.getCell(i + 1).value);
      if (strVal) hasValue = true;
      clean[key] = strVal;
    }
    if (hasValue) rows.push(clean);
  });

  return { headers: headers.filter(Boolean), rows };
}
