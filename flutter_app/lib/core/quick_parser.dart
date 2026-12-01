/// Natural-language quick transaction parser (Vietnamese & English).
/// Examples:
///   "50k trà đá" -> EXPENSE, 50_000, "trà đá"
///   "1.5tr tiền nhà" -> EXPENSE, 1_500_000, "tiền nhà"
///   "đóng 500k quỹ tháng 12" -> CONTRIBUTION, 500_000, "quỹ tháng 12"
///   "ứng 200k mua nước" -> ADVANCE, 200_000, "mua nước"
class QuickTxDraft {
  final String txType; // EXPENSE | CONTRIBUTION | ADVANCE | REFUND
  final int amount;
  final String title;

  const QuickTxDraft({
    required this.txType,
    required this.amount,
    required this.title,
  });
}

class QuickTxParser {
  static final RegExp _amountRe = RegExp(
    r'(\d+(?:[.,]\d+)?)\s*(k|nghin|nghìn|ngan|ngàn|tr|trieu|triệu|m|d|đ|vnd)?\b',
    caseSensitive: false,
  );

  static QuickTxDraft? parse(String raw) {
    final text = raw.trim();
    if (text.isEmpty) return null;

    final lower = text.toLowerCase();
    var txType = 'EXPENSE';
    if (RegExp(r'(?:^|\s)(dong|đóng|nop|nộp|thu|gop|góp|nap|nạp|contribution)(?=$|\s)')
        .hasMatch(lower)) {
      txType = 'CONTRIBUTION';
    } else if (RegExp(r'(?:^|\s)(ung|ứng|tam ung|tạm ứng|advance)(?=$|\s)')
        .hasMatch(lower)) {
      txType = 'ADVANCE';
    } else if (RegExp(r'(?:^|\s)(hoan|hoàn|tra lai|trả lại|refund)(?=$|\s)')
        .hasMatch(lower)) {
      txType = 'REFUND';
    }

    final match = _amountRe.firstMatch(text);
    if (match == null) return null;

    final numRaw = match.group(1) ?? '';
    final unit = (match.group(2) ?? '').toLowerCase();
    int amount = 0;

    if (unit == 'tr' || unit == 'trieu' || unit == 'triệu' || unit == 'm') {
      final val = double.tryParse(numRaw.replaceAll(',', '.')) ?? 0;
      amount = (val * 1000000).round();
    } else if (unit == 'k' ||
        unit == 'nghin' ||
        unit == 'nghìn' ||
        unit == 'ngan' ||
        unit == 'ngàn') {
      final val = double.tryParse(numRaw.replaceAll(',', '.')) ?? 0;
      amount = (val * 1000).round();
    } else {
      // Plain integer like 50000 or 50.000
      final digits = numRaw.replaceAll('.', '').replaceAll(',', '');
      amount = int.tryParse(digits) ?? 0;
    }

    if (amount <= 0) return null;

    final cleanedTitle = text
        .replaceFirst(match.group(0)!, ' ')
        .replaceAll(RegExp(r'\s+'), ' ')
        .trim();

    return QuickTxDraft(
      txType: txType,
      amount: amount,
      title: cleanedTitle.isNotEmpty
          ? cleanedTitle[0].toUpperCase() + cleanedTitle.substring(1)
          : (txType == 'CONTRIBUTION'
              ? 'Đóng quỹ'
              : txType == 'ADVANCE'
                  ? 'Tạm ứng'
                  : 'Chi tiêu nhanh'),
    );
  }
}
