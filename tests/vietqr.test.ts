import { describe, expect, it } from 'vitest';
import {
  buildVietQrPayload,
  computeCrc16Ccitt,
  findBankByBin,
  isEwalletBin,
  parseVietQrPayload,
  renderQrDataUrl,
  renderQrSvg,
  sanitizeTransferNote,
} from '../src/core/vietqr.ts';

describe('vietqr core (EMVCo / NAPAS 247)', () => {
  it('computes standard CRC-16/CCITT-FALSE checksums accurately', () => {
    expect(computeCrc16Ccitt('123456789')).toBe('29B1');
    const crc = computeCrc16Ccitt('0002010102116304');
    expect(crc).toMatch(/^[0-9A-F]{4}$/);
  });

  it('sanitizes Vietnamese diacritics and enforces 50-char ASCII transfer notes', () => {
    expect(sanitizeTransferNote('Đóng quỹ T12 - Nguyễn Văn Đạt!@#')).toBe(
      'Dong quy T12 - Nguyen Van Dat',
    );
    const longNote = 'A'.repeat(70);
    expect(sanitizeTransferNote(longNote)).toHaveLength(50);
  });

  it('looks up supported Vietnam bank BIN codes cleanly', () => {
    expect(findBankByBin('970436')?.name).toBe('Vietcombank');
    expect(findBankByBin('970422')?.shortName).toBe('MB');
    expect(findBankByBin('000000')).toBeUndefined();
  });

  it('builds and round-trips static (11) and dynamic (12) VietQR payloads and detects CRC tampering', () => {
    expect(buildVietQrPayload({ bankBin: '', accountNumber: '123456' })).toBe('');
    expect(buildVietQrPayload({ bankBin: '970436', accountNumber: '' })).toBe('');

    const staticPayload = buildVietQrPayload({
      bankBin: '970436',
      accountNumber: '1020304050',
    });
    expect(staticPayload.startsWith('000201010211')).toBe(true);
    const parsedStatic = parseVietQrPayload(staticPayload);
    expect(parsedStatic.valid).toBe(true);
    expect(parsedStatic.crcOk).toBe(true);
    expect(parsedStatic.bankBin).toBe('970436');
    expect(parsedStatic.bankName).toBe('Vietcombank');
    expect(parsedStatic.accountNumber).toBe('1020304050');
    expect(parsedStatic.amount).toBe(0);

    const dynamicPayload = buildVietQrPayload({
      bankBin: '970422',
      accountNumber: '8888 9999 00',
      amount: 250_000,
      purpose: 'Đóng quỹ T12 - Nguyễn An',
    });
    expect(dynamicPayload.startsWith('000201010212')).toBe(true);
    const parsedDynamic = parseVietQrPayload(dynamicPayload);
    expect(parsedDynamic.valid).toBe(true);
    expect(parsedDynamic.crcOk).toBe(true);
    expect(parsedDynamic.bankBin).toBe('970422');
    expect(parsedDynamic.bankName).toBe('MB Bank');
    expect(parsedDynamic.accountNumber).toBe('8888999900');
    expect(parsedDynamic.amount).toBe(250_000);
    expect(parsedDynamic.purpose).toBe('Dong quy T12 - Nguyen An');

    // Tamper last hex char of CRC
    const lastChar = dynamicPayload.slice(-1);
    const tampered = `${dynamicPayload.slice(0, -1)}${lastChar === '0' ? '1' : '0'}`;
    const parsedTampered = parseVietQrPayload(tampered);
    expect(parsedTampered.valid).toBe(true);
    expect(parsedTampered.crcOk).toBe(false);

    // Malformed / short strings
    expect(parseVietQrPayload('invalid')).toMatchObject({ valid: false, crcOk: false });
  });

  it('renders offline QR SVG and PNG data URLs', async () => {
    expect(await renderQrSvg('')).toBe('');
    expect(await renderQrDataUrl('')).toBe('');

    const payload = buildVietQrPayload({
      bankBin: '970436',
      accountNumber: '1020304050',
      amount: 50_000,
      purpose: 'CK202612 M1',
    });
    const svg = await renderQrSvg(payload);
    expect(svg).toContain('<svg');
    const dataUrl = await renderQrDataUrl(payload, 200);
    expect(dataUrl.startsWith('data:image/png;base64,')).toBe(true);
  });

  it('supports Ví VNPAY (BIN 971015, phone number as account) like the app receive QR', () => {
    const wallet = findBankByBin('971015');
    expect(wallet?.name).toBe('Ví VNPAY');
    expect(isEwalletBin('971015')).toBe(true);
    expect(isEwalletBin('970436')).toBe(false);

    // Số điện thoại tổng hợp, không dùng dữ liệu thật.
    const payload = buildVietQrPayload({ bankBin: '971015', accountNumber: '0900000001', amount: 500000 });
    expect(payload).toContain('0010A000000727');
    expect(payload).toContain('01240006971015011009000000010208QRIBFTTA');
    expect(payload).toContain('5406500000');
    expect(payload.slice(-4)).toBe(computeCrc16Ccitt(payload.slice(0, -4)));

    const parsed = parseVietQrPayload(payload);
    expect(parsed.bankBin).toBe('971015');
    expect(parsed.accountNumber).toBe('0900000001');
  });
});
