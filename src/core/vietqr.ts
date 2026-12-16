import QRCode from 'qrcode';

export interface BankDirectoryEntry {
  bin: string;
  shortName: string;
  name: string;
}

export const VIETNAM_BANKS: BankDirectoryEntry[] = [
  { bin: '970436', shortName: 'VCB', name: 'Vietcombank' },
  { bin: '970407', shortName: 'TCB', name: 'Techcombank' },
  { bin: '970422', shortName: 'MB', name: 'MB Bank' },
  { bin: '970415', shortName: 'CTG', name: 'VietinBank' },
  { bin: '970418', shortName: 'BIDV', name: 'BIDV' },
  { bin: '970416', shortName: 'ACB', name: 'ACB' },
  { bin: '970432', shortName: 'VPB', name: 'VPBank' },
  { bin: '970423', shortName: 'TPB', name: 'TPBank' },
  { bin: '970403', shortName: 'STB', name: 'Sacombank' },
  { bin: '970441', shortName: 'VIB', name: 'VIB' },
  { bin: '970437', shortName: 'HDB', name: 'HDBank' },
  { bin: '970443', shortName: 'SHB', name: 'SHB' },
  { bin: '970405', shortName: 'VBA', name: 'Agribank' },
  { bin: '970448', shortName: 'OCB', name: 'OCB' },
  { bin: '970426', shortName: 'MSB', name: 'MSB' },
  { bin: '970431', shortName: 'EIB', name: 'Eximbank' },
  { bin: '970440', shortName: 'SEAB', name: 'SeABank' },
  { bin: '970449', shortName: 'LPB', name: 'LPBank' },
  { bin: '970428', shortName: 'NAB', name: 'Nam A Bank' },
  { bin: '970454', shortName: 'BVB', name: 'BVBank' },
  { bin: '970425', shortName: 'ABB', name: 'ABBANK' },
  { bin: '970409', shortName: 'BAB', name: 'Bac A Bank' },
  { bin: '970427', shortName: 'VAB', name: 'VietABank' },
  { bin: '970433', shortName: 'VIETBANK', name: 'Vietbank' },
  { bin: '970452', shortName: 'KLB', name: 'KienlongBank' },
  { bin: '970430', shortName: 'PGB', name: 'PGBank' },
  { bin: '970414', shortName: 'OCEANBANK', name: 'MBV (OceanBank)' },
  { bin: '970419', shortName: 'NCB', name: 'NCB' },
  { bin: '970400', shortName: 'SGICB', name: 'Saigonbank' },
  { bin: '546034', shortName: 'CAKE', name: 'CAKE by VPBank' },
  { bin: '546035', shortName: 'UBANK', name: 'Ubank by VPBank' },
  { bin: '963388', shortName: 'TIMO', name: 'Timo Digital Bank' },
  { bin: '970424', shortName: 'SHBVN', name: 'Shinhan Bank' },
  { bin: '970457', shortName: 'WVN', name: 'Woori Bank' },
  { bin: '458761', shortName: 'HSBC', name: 'HSBC Vietnam' },
  { bin: '970410', shortName: 'SCVN', name: 'Standard Chartered' },
  { bin: '970458', shortName: 'UOB', name: 'UOB Vietnam' },
];

/**
 * Ví điện tử có mã "QR nhận tiền" theo chuẩn VietQR / NAPAS 247 (Tag 38 GUID A000000727, QRIBFTTA).
 * Ví VNPAY: BIN 971015, số tài khoản thụ hưởng chính là số điện thoại đăng ký ví.
 */
export const VIETNAM_EWALLETS: BankDirectoryEntry[] = [
  { bin: '971015', shortName: 'VNPAY', name: 'Ví VNPAY' },
];

export const DEFAULT_BANK_BIN = '970436';
export const DEFAULT_EWALLET_BIN = '971015';

export function isEwalletBin(bin: string | undefined | null): boolean {
  return !!bin && VIETNAM_EWALLETS.some((w) => w.bin === bin);
}

export function findBankByBin(bin: string): BankDirectoryEntry | undefined {
  return VIETNAM_BANKS.find((b) => b.bin === bin) ?? VIETNAM_EWALLETS.find((w) => w.bin === bin);
}

function tlv(tag: string, value: string): string {
  const len = value.length.toString().padStart(2, '0');
  return `${tag}${len}${value}`;
}

/**
 * Remove Vietnamese diacritics and restrict to ASCII safe chars for NAPAS 247 EMVCo field 62.08
 */
export function sanitizeTransferNote(note: string): string {
  return note
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[^a-zA-Z0-9 \-_./]/g, '')
    .trim()
    .slice(0, 50);
}

/**
 * CRC-16/CCITT-FALSE (Polynomial 0x1021, Init 0xFFFF) required by EMVCo Tag 63.
 */
export function computeCrc16Ccitt(payload: string): string {
  let crc = 0xffff;
  for (let i = 0; i < payload.length; i++) {
    crc ^= payload.charCodeAt(i) << 8;
    for (let bit = 0; bit < 8; bit++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

export interface VietQrParams {
  bankBin: string;
  accountNumber: string;
  amount?: number;
  purpose?: string;
}

/**
 * Build a spec-compliant EMVCo / NAPAS 247 VietQR TLV payload natively offline.
 */
export function buildVietQrPayload(params: VietQrParams): string {
  const cleanBin = params.bankBin.replace(/\D/g, '').slice(0, 6);
  const cleanAcc = params.accountNumber.replace(/\s+/g, '').slice(0, 19);
  if (!cleanBin || !cleanAcc) return '';

  const isDynamic = typeof params.amount === 'number' && Math.round(params.amount) > 0;
  const pointOfInitiation = isDynamic ? '12' : '11';

  // Tag 38: NAPAS GUID + Beneficiary org (BIN + Account) + Service Code QRIBFTTA
  const beneficiarySub = tlv('00', cleanBin) + tlv('01', cleanAcc);
  const tag38Content =
    tlv('00', 'A000000727') +
    tlv('01', beneficiarySub) +
    tlv('02', 'QRIBFTTA');

  let body = '';
  body += tlv('00', '01'); // Payload Format Indicator
  body += tlv('01', pointOfInitiation);
  body += tlv('38', tag38Content);
  body += tlv('53', '704'); // VND ISO 4217 numeric

  if (isDynamic && params.amount) {
    body += tlv('54', String(Math.round(params.amount)));
  }

  body += tlv('58', 'VN');

  const safeNote = params.purpose ? sanitizeTransferNote(params.purpose) : '';
  if (safeNote) {
    body += tlv('62', tlv('08', safeNote));
  }

  const withCrcTag = `${body}6304`;
  const crc = computeCrc16Ccitt(withCrcTag);
  return `${withCrcTag}${crc}`;
}

export interface ParsedVietQr {
  valid: boolean;
  crcOk: boolean;
  bankBin: string;
  bankName: string;
  accountNumber: string;
  accountName: string;
  amount: number;
  purpose: string;
  raw: string;
}

function parseTlvMap(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  let idx = 0;
  while (idx + 4 <= raw.length) {
    const tag = raw.slice(idx, idx + 2);
    const len = parseInt(raw.slice(idx + 2, idx + 4), 10);
    if (Number.isNaN(len) || len < 0 || idx + 4 + len > raw.length) break;
    out[tag] = raw.slice(idx + 4, idx + 4 + len);
    idx += 4 + len;
  }
  return out;
}

/**
 * Decode an EMVCo / NAPAS 247 VietQR string (used by PlatformBridge QR scanner).
 */
export function parseVietQrPayload(raw: string): ParsedVietQr {
  const trimmed = raw.trim();
  const empty: ParsedVietQr = {
    valid: false,
    crcOk: false,
    bankBin: '',
    bankName: '',
    accountNumber: '',
    accountName: '',
    amount: 0,
    purpose: '',
    raw: trimmed,
  };
  if (trimmed.length < 24 || !trimmed.startsWith('000201')) return empty;

  const crcIdx = trimmed.lastIndexOf('6304');
  let crcOk = false;
  if (crcIdx > 0 && crcIdx + 8 === trimmed.length) {
    const expected = computeCrc16Ccitt(trimmed.slice(0, crcIdx + 4));
    crcOk = expected === trimmed.slice(crcIdx + 4).toUpperCase();
  }

  const root = parseTlvMap(trimmed);
  const tag38 = root['38'] ? parseTlvMap(root['38']) : {};
  const tag3801 = tag38['01'] ? parseTlvMap(tag38['01']) : {};
  const bankBin = tag3801['00'] || '';
  const accountNumber = tag3801['01'] || '';
  const accountName = (root['59'] || '').trim();
  const amount = root['54'] ? Math.round(Number(root['54'])) || 0 : 0;
  const tag62 = root['62'] ? parseTlvMap(root['62']) : {};
  const purpose = tag62['08'] || '';
  const bank = findBankByBin(bankBin);

  return {
    valid: Boolean(bankBin && accountNumber),
    crcOk,
    bankBin,
    bankName: bank ? bank.name : bankBin,
    accountNumber,
    accountName,
    amount,
    purpose,
    raw: trimmed,
  };
}

/**
 * Render an offline SVG string for any QR payload without external APIs.
 */
export async function renderQrSvg(payload: string): Promise<string> {
  if (!payload) return '';
  return QRCode.toString(payload, {
    type: 'svg',
    margin: 1,
    errorCorrectionLevel: 'M',
    color: {
      dark: '#0F172A',
      light: '#FFFFFF',
    },
  });
}

export async function renderQrDataUrl(payload: string, width = 260): Promise<string> {
  if (!payload) return '';
  return QRCode.toDataURL(payload, {
    width,
    margin: 1,
    errorCorrectionLevel: 'M',
    color: {
      dark: '#0F172A',
      light: '#FFFFFF',
    },
  });
}
