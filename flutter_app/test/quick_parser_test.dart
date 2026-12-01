import 'package:flutter_test/flutter_test.dart';
import 'package:fundhub_flutter/core/quick_parser.dart';

void main() {
  test('QuickTxParser parses Vietnamese expense shorthand', () {
    final d = QuickTxParser.parse('50k trà đá');
    expect(d, isNotNull);
    expect(d!.txType, 'EXPENSE');
    expect(d.amount, 50000);
    expect(d.title, 'Trà đá');
  });

  test('QuickTxParser parses triệu and contribution keyword', () {
    final d = QuickTxParser.parse('đóng 1.5tr quỹ tháng 12');
    expect(d, isNotNull);
    expect(d!.txType, 'CONTRIBUTION');
    expect(d.amount, 1500000);
  });

  test('QuickTxParser parses advance keyword', () {
    final d = QuickTxParser.parse('tạm ứng 200k mua nước');
    expect(d, isNotNull);
    expect(d!.txType, 'ADVANCE');
    expect(d.amount, 200000);
  });
}
