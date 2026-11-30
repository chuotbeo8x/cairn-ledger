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
import { ComputedTransfer, CycleLedgerMetrics, formatCurrency } from './ledgerMath.ts';
import { buildVietQrPayload, renderQrDataUrl } from './vietqr.ts';

/**
 * Neutralize spreadsheet formula injection (CSV / Excel Injection) on user-controlled strings.
 * Prefixes a leading single quote if the value begins with =, +, -, @, tab, or carriage return.
 */
export function sanitizeSpreadsheetText(value: string): string {
  const str = String(value ?? '');
  if (!str) return '';
  if (/^[\t\r=+\-@]/.test(str)) {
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
    ['Tiền tệ gốc', workspace.base_currency, 'Ngày xuất', new Date().toISOString().slice(0, 19).replace('T', ' ')],
    [],
    ['CHỈ TIÊU TÀI CHÍNH', 'SỐ TIỀN (SỐ NGUYÊN)'],
    ['Số dư Quỹ đầu kỳ (Opening Pool)', cycle.opening_pool_balance],
    ['Tổng đóng góp (CONTRIBUTION)', { formula: `SUMIF(2_SoCaiGiaoDich!C2:C${txEndRow},"CONTRIBUTION",2_SoCaiGiaoDich!I2:I${txEndRow})` }],
    ['Tổng chi tiêu (EXPENSE)', { formula: `SUMIF(2_SoCaiGiaoDich!C2:C${txEndRow},"EXPENSE",2_SoCaiGiaoDich!I2:I${txEndRow})` }],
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
  ]);
  for (const t of cycleTxs) {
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
      ctx.fillText('Quét bằng mọi app ngân hàng Việt Nam hoặc Momo / ZaloPay.', 274, y + 210);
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
    totalAmount: Math.round(Number(rawTotal.replace(/[^\d.]/g, '')) || 0),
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
