// Chọn tài khoản thanh toán dùng để tạo VietQR (không phụ thuộc thư viện qrcode để giữ bundle nhẹ).
interface QrCapableAccount {
  account_type: string;
  bank_bin?: string;
  account_number?: string;
}

/**
 * Chọn tài khoản để tạo VietQR: ưu tiên ngân hàng có đủ BIN + số TK, sau đó tới ví điện tử
 * (VD: Ví VNPAY) có đủ thông tin, cuối cùng giữ hành vi cũ (tài khoản ngân hàng đầu tiên / phần tử đầu).
 */
export function pickQrAccount<T extends QrCapableAccount>(accounts: T[]): T | undefined {
  const hasQr = (a: T) => Boolean(a.bank_bin?.trim()) && Boolean(a.account_number?.trim());
  return (
    accounts.find((a) => a.account_type === 'BANK' && hasQr(a)) ||
    accounts.find(hasQr) ||
    accounts.find((a) => a.account_type === 'BANK') ||
    accounts[0]
  );
}
