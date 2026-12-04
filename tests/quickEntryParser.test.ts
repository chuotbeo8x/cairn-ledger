import { describe, expect, it } from 'vitest';
import { parseQuickEntry } from '../src/core/quickEntryParser.ts';

describe('parseQuickEntry Vietnamese NLP & shorthand parser', () => {
  it('parses spoken Vietnamese amounts and shorthands accurately', () => {
    expect(parseQuickEntry('chi 50k trà đá')).toEqual({
      amount: 50_000,
      title: 'chi trà đá',
      detectedType: 'EXPENSE',
    });

    expect(parseQuickEntry('nửa triệu ăn lẩu')).toEqual({
      amount: 500_000,
      title: 'ăn lẩu',
      detectedType: undefined,
    });

    expect(parseQuickEntry('1tr5 tiền nhà')).toEqual({
      amount: 1_500_000,
      title: 'tiền nhà',
      detectedType: undefined,
    });

    expect(parseQuickEntry('đóng quỹ 200 nghìn')).toEqual({
      amount: 200_000,
      title: 'đóng quỹ',
      detectedType: 'CONTRIBUTION',
    });

    expect(parseQuickEntry('hai trăm rưỡi nghìn cơm trưa')).toEqual({
      amount: 250_000,
      title: 'cơm trưa',
      detectedType: undefined,
    });
  });

  it('handles bare VND integers and titles without amount gracefully', () => {
    expect(parseQuickEntry('cà phê sáng 45.000')).toEqual({
      amount: 45_000,
      title: 'cà phê sáng',
      detectedType: undefined,
    });

    expect(parseQuickEntry('mua văn phòng phẩm')).toEqual({
      amount: null,
      title: 'mua văn phòng phẩm',
      detectedType: 'EXPENSE',
    });
  });
});
