import { describe, expect, it } from 'vitest';
import { pickQrAccount } from '../src/core/qrAccount.ts';

describe('pickQrAccount', () => {
  const cash = { id: 'c', account_type: 'CASH', bank_bin: '', account_number: '' };
  const wallet = { id: 'w', account_type: 'EWALLET', bank_bin: '971015', account_number: '0900000001' };
  const bankNoInfo = { id: 'b0', account_type: 'BANK', bank_bin: '', account_number: '' };
  const bank = { id: 'b', account_type: 'BANK', bank_bin: '970436', account_number: '0123456789' };

  it('prefers a bank account with full VietQR info', () => {
    expect(pickQrAccount([cash, wallet, bank])?.id).toBe('b');
  });

  it('falls back to an e-wallet (Ví VNPAY) with QR info before incomplete accounts', () => {
    expect(pickQrAccount([cash, bankNoInfo, wallet])?.id).toBe('w');
  });

  it('keeps legacy behaviour when nothing has QR info', () => {
    expect(pickQrAccount([cash, bankNoInfo])?.id).toBe('b0');
    expect(pickQrAccount([cash])?.id).toBe('c');
    expect(pickQrAccount([])).toBeUndefined();
  });
});
