// Mã hỗ trợ: 6 ký tự người dùng gửi cho quản trị viên để được xem tài khoản.
// Dùng chung cho app (tạo mã) và cổng quản trị (tra mã).

/** Bỏ các ký tự dễ nhầm: 0 và O, 1 và I. Đủ 32 ký tự nên chọn ngẫu nhiên không lệch. */
export const SUPPORT_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const SUPPORT_CODE_LENGTH = 6;
export const SUPPORT_CODE_TTL_MS = 24 * 60 * 60 * 1000;
export const SUPPORT_CODES_COLLECTION = 'support_codes';

export function generateSupportCode(
  randomBytes: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n)),
): string {
  const bytes = randomBytes(SUPPORT_CODE_LENGTH);
  let code = '';
  for (let i = 0; i < SUPPORT_CODE_LENGTH; i++) {
    code += SUPPORT_CODE_ALPHABET[bytes[i] % SUPPORT_CODE_ALPHABET.length];
  }
  return code;
}

/** Chuẩn hoá mã người dùng dán vào: viết hoa, bỏ khoảng trắng và gạch. Trả null nếu sai dạng. */
export function normalizeSupportCode(input: string): string | null {
  const cleaned = input.toUpperCase().replace(/[\s-]/g, '');
  if (cleaned.length !== SUPPORT_CODE_LENGTH) return null;
  for (const ch of cleaned) {
    if (!SUPPORT_CODE_ALPHABET.includes(ch)) return null;
  }
  return cleaned;
}
