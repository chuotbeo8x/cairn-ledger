/**
 * Pure helpers that decide where a receipt lands in Google Drive and what it is called.
 * Layout: FundHub / <workspace name> / <YYYY> / <MM-YYYY> / <date>_<amount>_<label>_<tx6>.<ext>
 */

export const DRIVE_ROOT_FOLDER_NAME = 'FundHub';
const MAX_LABEL_LENGTH = 60;
const MAX_FOLDER_NAME_LENGTH = 100;
const TX_SUFFIX_LENGTH = 6;

export interface ReceiptNamingInput {
  workspaceName: string;
  transactionId: string;
  occurredAt: string;
  baseAmount: number;
  title: string;
  taxCode: string;
  invoiceNumber: string;
  originalFileName: string;
}

/** Strips Vietnamese accents and anything unsafe in a file name. */
export function toAsciiSlug(value: string, maxLength = MAX_LABEL_LENGTH): string {
  return value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, maxLength)
    .replace(/-+$/g, '');
}

function sanitizeFolderName(name: string): string {
  const cleaned = name.replace(/[\\/]+/g, '-').replace(/\s+/g, ' ').trim();
  return cleaned.slice(0, MAX_FOLDER_NAME_LENGTH) || 'Quy';
}

function resolveDateParts(occurredAt: string): { iso: string; year: string; month: string } {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(occurredAt);
  if (match) {
    return { iso: `${match[1]}-${match[2]}-${match[3]}`, year: match[1], month: match[2] };
  }
  const now = new Date();
  const year = String(now.getFullYear());
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return { iso: `${year}-${month}-${day}`, year, month };
}

export function getFileExtension(fileName: string): string {
  const match = /\.([a-zA-Z0-9]{1,8})$/.exec(fileName.trim());
  return match ? match[1].toLowerCase() : '';
}

export function buildReceiptFolderPath(input: Pick<ReceiptNamingInput, 'workspaceName' | 'occurredAt'>): string[] {
  const { year, month } = resolveDateParts(input.occurredAt);
  return [DRIVE_ROOT_FOLDER_NAME, sanitizeFolderName(input.workspaceName), year, `${month}-${year}`];
}

export function buildReceiptFileName(input: ReceiptNamingInput): string {
  const { iso } = resolveDateParts(input.occurredAt);
  const amount = Number.isFinite(input.baseAmount) ? String(Math.max(0, Math.round(input.baseAmount))) : '0';
  const invoice = toAsciiSlug(input.invoiceNumber, 32);
  const tax = toAsciiSlug(input.taxCode, 20);
  const label = invoice
    ? [`HD-${invoice}`, tax ? `MST-${tax}` : ''].filter(Boolean).join('_')
    : toAsciiSlug(input.title) || 'Hoa-don';
  const txSuffix = toAsciiSlug(input.transactionId, 128).slice(-TX_SUFFIX_LENGTH) || 'tx';
  const ext = getFileExtension(input.originalFileName);
  const base = `${iso}_${amount}_${label}_${txSuffix}`;
  return ext ? `${base}.${ext}` : base;
}

export function guessReceiptMimeType(fileName: string, fallback = ''): string {
  if (fallback) return fallback;
  switch (getFileExtension(fileName)) {
    case 'pdf':
      return 'application/pdf';
    case 'xml':
      return 'application/xml';
    case 'png':
      return 'image/png';
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    default:
      return 'application/octet-stream';
  }
}
