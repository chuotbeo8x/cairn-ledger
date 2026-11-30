import 'package:flutter_test/flutter_test.dart';
import 'package:fundhub_flutter/core/ledger_math.dart';
import 'package:fundhub_flutter/core/vietqr.dart';

void main() {
  test('calculateSplits allocates penny-safe remainder deterministically', () {
    final res = LedgerMath.calculateSplits(
      baseAmount: 100000,
      mode: 'EQUAL',
      payerMemberId: 'm2',
      beneficiaries: const [
        SplitBeneficiaryInput(memberId: 'm1'),
        SplitBeneficiaryInput(memberId: 'm2'),
        SplitBeneficiaryInput(memberId: 'm3'),
      ],
    );
    expect(res.error, isNull);
    final sum = res.splits.fold<int>(0, (acc, s) => acc + s.amount);
    expect(sum, 100000);
    expect(res.remainderAssignedTo, 'm2');
    expect(res.remainderAmount, 1);
  });

  test('VietQr generates valid EMVCo payload with CRC-16', () {
    final payload = VietQr.buildPayload(
      bankBin: '970436',
      accountNumber: '0123456789',
      amount: 250000,
      purpose: 'Dong quy thang 5',
    );
    expect(payload.startsWith('000201010212'), isTrue);
    expect(payload.contains('970436'), isTrue);
    expect(payload.contains('0123456789'), isTrue);
    expect(payload.contains('6304'), isTrue);
    final crcIdx = payload.lastIndexOf('6304');
    final expectedCrc =
        VietQr.computeCrc16Ccitt(payload.substring(0, crcIdx + 4));
    expect(payload.substring(crcIdx + 4), expectedCrc);
  });
}
