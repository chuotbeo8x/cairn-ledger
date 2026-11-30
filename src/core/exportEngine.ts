import JSZip from 'jszip';
import * as XLSX from 'xlsx';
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
import { ComputedTransfer, CycleLedgerMetrics, formatCurrency } from './ledgerMath.ts';
import { buildVietQrPayload, renderQrDataUrl } from './vietqr.ts';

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
 * Generate a 4-sheet dynamic-formula .xlsx Workbook per specification:
 * 1_TongQuan, 2_SoCaiGiaoDich, 3_ViTheThanhVien, 4_QuyetToan
 */
export function buildLedgerWorkbook(params: {
  workspace: Workspace;
  cycle: Cycle;
  members: WorkspaceMember[];
  funds: Fund[];
  accounts: PaymentAccount[];
  transactions: LedgerTransaction[];
  metrics: CycleLedgerMetrics;
  transfers: ComputedTransfer[];
  lang: Lang;
}): { blob: Blob; uint8: Uint8Array; filename: string } {
  const { workspace, cycle, members, funds, accounts, transactions, metrics, transfers } = params;
  const wb = XLSX.utils.book_new();
  const memberName = (id: string) =>
    id === SYSTEM_POOL_ID ? 'Quỹ chung (SYSTEM_POOL)' : members.find((m) => m.id === id)?.display_name ?? id;
  const fundName = (id: string) => funds.find((f) => f.id === id)?.name ?? '';
  const accName = (id: string) => accounts.find((a) => a.id === id)?.name ?? '';

  const cycleTxs = transactions
    .filter((t) => t.cycle_id === cycle.id)
    .sort((a, b) => a.server_seq - b.server_seq);

  // Sheet 1: Tổng quan (with live Excel formulas referencing Sheet 2 & Sheet 3)
  const overviewData: Array<Array<string | number | { f: string }>> = [
    ['FUNDHUB — BÁO CÁO TỔNG QUAN KỲ QUỸ (YOUR FUNDS, ONE PLACE)'],
    ['Không gian làm việc', workspace.name, 'Chế độ', workspace.mode],
    ['Kỳ quỹ', `${cycle.name} (${cycle.code})`, 'Trạng thái', cycle.status],
    ['Tiền tệ gốc', workspace.base_currency, 'Ngày xuất', new Date().toISOString().slice(0, 19).replace('T', ' ')],
    [],
    ['CHỈ TIÊU TÀI CHÍNH', 'SỐ TIỀN (SỐ NGUYÊN)'],
    ['Số dư Quỹ đầu kỳ (Opening Pool)', cycle.opening_pool_balance],
    ['Tổng đóng góp (CONTRIBUTION)', { f: 'SUMIF(2_SoCaiGiaoDich!C2:C500,"CONTRIBUTION",2_SoCaiGiaoDich!I2:I500)' }],
    ['Tổng chi tiêu (EXPENSE)', { f: 'SUMIF(2_SoCaiGiaoDich!C2:C500,"EXPENSE",2_SoCaiGiaoDich!I2:I500)' }],
    ['Số dư Quỹ chung hiện tại (SYSTEM_POOL)', metrics.pool_balance],
    ['Tổng vị thế ròng thành viên (SUM Net_i)', { f: 'SUM(3_ViTheThanhVien!G2:G200)' }],
    ['Kiểm chứng Bất biến kế toán (Phải = 0)', metrics.invariant_diff],
  ];
  const ws1 = XLSX.utils.aoa_to_sheet(overviewData);
  ws1['!cols'] = [{ wch: 38 }, { wch: 24 }, { wch: 16 }, { wch: 24 }];
  XLSX.utils.book_append_sheet(wb, ws1, '1_TongQuan');

  // Sheet 2: Sổ cái Giao dịch
  const txRows: Array<Array<string | number>> = [
    [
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
    ],
    ...cycleTxs.map((t) => [
      t.server_seq,
      t.occurred_at.slice(0, 10),
      t.tx_type,
      t.status,
      t.title,
      memberName(t.payer_member_id),
      fundName(t.fund_id),
      accName(t.payment_account_id),
      t.base_amount,
      `${t.original_amount} ${t.original_currency}`,
      t.exchange_rate,
      t.e_invoice_tax_code,
      t.e_invoice_number,
    ]),
  ];
  const ws2 = XLSX.utils.aoa_to_sheet(txRows);
  ws2['!cols'] = [
    { wch: 6 },
    { wch: 12 },
    { wch: 15 },
    { wch: 12 },
    { wch: 32 },
    { wch: 22 },
    { wch: 18 },
    { wch: 18 },
    { wch: 16 },
    { wch: 16 },
    { wch: 10 },
    { wch: 14 },
    { wch: 14 },
  ];
  XLSX.utils.book_append_sheet(wb, ws2, '2_SoCaiGiaoDich');

  // Sheet 3: Vị thế Thành viên (Dynamic Excel formula for Net_i!)
  const memberRows: Array<Array<string | number | { f: string }>> = [
    [
      'Thành viên',
      'Loại',
      'Trọng số',
      'Đã đóng quỹ',
      'Đã chi ứng P2P',
      'Phần chi phải chịu',
      'Tạm ứng chưa hoàn',
      'Vị thế ròng (Net_i)',
    ],
    ...metrics.member_positions.map((p, idx) => {
      const rowNum = idx + 2;
      return [
        p.display_name,
        p.member_kind,
        p.default_weight,
        p.contributions_paid,
        p.p2p_expenses_paid,
        p.expense_shares,
        p.unsettled_advances,
        { f: `(D${rowNum}+E${rowNum})-(F${rowNum}+G${rowNum})` },
      ];
    }),
  ];
  const ws3 = XLSX.utils.aoa_to_sheet(memberRows);
  ws3['!cols'] = [
    { wch: 26 },
    { wch: 18 },
    { wch: 10 },
    { wch: 16 },
    { wch: 16 },
    { wch: 18 },
    { wch: 18 },
    { wch: 18 },
  ];
  XLSX.utils.book_append_sheet(wb, ws3, '3_ViTheThanhVien');

  // Sheet 4: Phương án Quyết toán
  const settleRows: Array<Array<string | number>> = [
    ['STT', 'Bên chuyển tiền', 'Bên nhận tiền', 'Số tiền', 'Thuật toán', 'Chế độ gộp bảo lãnh', 'Ghi chú'],
    ...transfers.map((tr, idx) => [
      idx + 1,
      memberName(tr.from_member_id),
      memberName(tr.to_member_id),
      tr.amount,
      tr.algorithm,
      tr.billing_mode,
      tr.note,
    ]),
  ];
  const ws4 = XLSX.utils.aoa_to_sheet(settleRows);
  ws4['!cols'] = [{ wch: 6 }, { wch: 24 }, { wch: 24 }, { wch: 16 }, { wch: 18 }, { wch: 16 }, { wch: 30 }];
  XLSX.utils.book_append_sheet(wb, ws4, '4_QuyetToan');

  const outArray = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
  const uint8 = new Uint8Array(outArray);
  const safeCode = cycle.code.replace(/[^a-zA-Z0-9_-]/g, '');
  const filename = `FundHub_${safeCode}_${new Date().toISOString().slice(0, 10)}.xlsx`;
  return {
    blob: new Blob([uint8], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    uint8,
    filename,
  };
}

/**
 * Generate a cryptographically verifiable .zip Audit Bundle:
 * - Excel 4-sheet Ledger (.xlsx)
 * - audit_trail.csv (full append-only log)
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
  const zip = new JSZip();
  const workbook = buildLedgerWorkbook(params);
  zip.file(workbook.filename, workbook.uint8);

  // Build audit_trail.csv (UTF-8 BOM for Vietnamese Excel compatibility)
  const csvEscape = (v: string) => `"${(v ?? '').replace(/"/g, '""')}"`;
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

/**
 * Render a crisp vertical PNG Settlement Summary Card (ideal for Zalo sharing via PlatformBridge).
 */
export async function renderSettlementCardPng(params: {
  workspaceName: string;
  cycleName: string;
  cycleCode: string;
  cycleStatus: string;
  currency: string;
  poolBalance: number;
  totalExpenses: number;
  members: Array<{ name: string; net: number }>;
  transfers: Array<{ from: string; to: string; amount: number }>;
  vietQr?: { bankBin: string; bankName: string; accountNumber: string; accountHolder: string; amount?: number; purpose?: string };
}): Promise<Blob> {
  const width = 760;
  const rowCount = Math.min(params.members.length, 10) + Math.min(params.transfers.length, 8);
  const qrHeight = params.vietQr && params.cycleStatus !== 'CLOSED' ? 270 : 40;
  const height = 390 + rowCount * 42 + qrHeight;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;

  // Background
  ctx.fillStyle = '#F8FAFC';
  ctx.fillRect(0, 0, width, height);

  // Header band (FundHub logo blue gradient)
  const headerGrad = ctx.createLinearGradient(0, 0, width, 152);
  headerGrad.addColorStop(0, '#0058B8');
  headerGrad.addColorStop(0.55, '#007CE8');
  headerGrad.addColorStop(1, '#0094F2');
  ctx.fillStyle = headerGrad;
  ctx.fillRect(0, 0, width, 152);

  ctx.fillStyle = '#9BF6B9';
  ctx.font = '600 16px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('FUNDHUB · YOUR FUNDS, ONE PLACE · QUYẾT TOÁN KỲ', 40, 48);

  ctx.fillStyle = '#FFFFFF';
  ctx.font = '700 30px "Plus Jakarta Sans", sans-serif';
  ctx.fillText(params.workspaceName.slice(0, 36), 40, 92);

  ctx.fillStyle = '#E0F2FE';
  ctx.font = '500 17px "DM Sans", sans-serif';
  ctx.fillText(`${params.cycleName} (${params.cycleCode}) · Trạng thái: ${params.cycleStatus}`, 40, 126);

  // KPI strip
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(36, 174, width - 72, 92);
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 1;
  ctx.strokeRect(36, 174, width - 72, 92);

  ctx.fillStyle = '#64748B';
  ctx.font = '500 14px "DM Sans", sans-serif';
  ctx.fillText('TỔNG CHI TIÊU KỲ', 60, 206);
  ctx.fillText('SỐ DƯ QUỸ CHUNG (POOL)', 400, 206);

  ctx.fillStyle = '#0F172A';
  ctx.font = '700 24px "JetBrains Mono", monospace';
  ctx.fillText(formatCurrency(params.totalExpenses, params.currency, false, { bypassPrivacy: true }), 60, 242);
  ctx.fillStyle = params.poolBalance >= 0 ? '#059669' : '#DC2626';
  ctx.fillText(formatCurrency(params.poolBalance, params.currency, false, { bypassPrivacy: true }), 400, 242);

  // Member net positions
  let y = 304;
  ctx.fillStyle = '#0F172A';
  ctx.font = '700 17px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('Vị thế ròng từng thành viên (Net Position)', 40, y);
  y += 20;

  for (const m of params.members.slice(0, 10)) {
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(36, y, width - 72, 38);
    ctx.strokeStyle = '#E2E8F0';
    ctx.beginPath();
    ctx.moveTo(36, y + 38);
    ctx.lineTo(width - 36, y + 38);
    ctx.stroke();

    ctx.fillStyle = '#0F172A';
    ctx.font = '500 15px "DM Sans", sans-serif';
    ctx.fillText(m.name.slice(0, 34), 52, y + 24);

    ctx.fillStyle = m.net > 0 ? '#059669' : m.net < 0 ? '#DC2626' : '#64748B';
    ctx.font = '600 15px "JetBrains Mono", monospace';
    const amtText = formatCurrency(m.net, params.currency, true, { bypassPrivacy: true });
    const tw = ctx.measureText(amtText).width;
    ctx.fillText(amtText, width - 52 - tw, y + 24);
    y += 40;
  }

  // Transfer plan
  if (params.transfers.length > 0) {
    y += 22;
    ctx.fillStyle = '#0F172A';
    ctx.font = '700 17px "Plus Jakarta Sans", sans-serif';
    ctx.fillText('Lệnh chuyển khoản quyết toán', 40, y);
    y += 18;

    for (const tr of params.transfers.slice(0, 8)) {
      ctx.fillStyle = '#F1F5F9';
      ctx.fillRect(36, y, width - 72, 38);
      ctx.fillStyle = '#0F172A';
      ctx.font = '500 14px "DM Sans", sans-serif';
      ctx.fillText(`${tr.from.slice(0, 20)}  →  ${tr.to.slice(0, 20)}`, 52, y + 24);
      ctx.fillStyle = '#0F172A';
      ctx.font = '700 15px "JetBrains Mono", monospace';
      const amtText = formatCurrency(tr.amount, params.currency, false, { bypassPrivacy: true });
      const tw = ctx.measureText(amtText).width;
      ctx.fillText(amtText, width - 52 - tw, y + 24);
      y += 42;
    }
  }

  // Native VietQR block if active
  if (params.vietQr && params.cycleStatus !== 'CLOSED') {
    const payload = buildVietQrPayload({
      bankBin: params.vietQr.bankBin,
      accountNumber: params.vietQr.accountNumber,
      amount: params.vietQr.amount,
      purpose: params.vietQr.purpose,
    });
    if (payload) {
      const qrDataUrl = await renderQrDataUrl(payload, 200);
      const img = new Image();
      await new Promise<void>((resolve) => {
        img.onload = () => resolve();
        img.onerror = () => resolve();
        img.src = qrDataUrl;
      });
      y += 20;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(36, y, width - 72, 224);
      ctx.strokeStyle = '#E2E8F0';
      ctx.strokeRect(36, y, width - 72, 224);

      ctx.drawImage(img, 56, y + 14, 196, 196);
      ctx.fillStyle = '#059669';
      ctx.font = '700 14px "Plus Jakarta Sans", sans-serif';
      ctx.fillText('VIETQR · NAPAS 247 TỰ ĐỘNG', 278, y + 52);

      ctx.fillStyle = '#0F172A';
      ctx.font = '700 20px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(`${params.vietQr.bankName} · ${params.vietQr.accountNumber}`, 278, y + 88);

      ctx.fillStyle = '#475569';
      ctx.font = '500 15px "DM Sans", sans-serif';
      ctx.fillText(`Chủ TK: ${params.vietQr.accountHolder}`, 278, y + 120);
      if (params.vietQr.purpose) {
        ctx.fillText(`Nội dung CK: ${params.vietQr.purpose}`, 278, y + 150);
      }
      ctx.fillStyle = '#64748B';
      ctx.font = '400 13px "DM Sans", sans-serif';
      ctx.fillText('Quét bằng mọi ứng dụng ngân hàng Việt Nam hoặc Momo / ZaloPay.', 278, y + 186);
    }
  }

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
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'application/xml');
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
    totalAmount: Math.round(Number(rawTotal.replace(/[^\d.]/g, '')) || 0),
    vendorName,
    issueDate,
  };
}

/**
 * Parse CSV or Excel bank statement file into raw row arrays for column mapping & dry-run validation.
 */
export async function parseStatementFile(file: File): Promise<{ headers: string[]; rows: Record<string, string>[] }> {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array' });
  const firstSheet = wb.Sheets[wb.SheetNames[0]];
  const jsonRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(firstSheet, { defval: '' });
  const headers = jsonRows.length > 0 ? Object.keys(jsonRows[0]) : [];
  const rows = jsonRows.map((r) => {
    const clean: Record<string, string> = {};
    for (const h of headers) {
      clean[h] = String(r[h] ?? '').trim();
    }
    return clean;
  });
  return { headers, rows };
}
