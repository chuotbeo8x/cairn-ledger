class BankDirectoryEntry {
  final String bin;
  final String shortName;
  final String name;

  const BankDirectoryEntry({
    required this.bin,
    required this.shortName,
    required this.name,
  });
}

const List<BankDirectoryEntry> kVietnamBanks = [
  BankDirectoryEntry(bin: '970436', shortName: 'VCB', name: 'Vietcombank'),
  BankDirectoryEntry(bin: '970407', shortName: 'TCB', name: 'Techcombank'),
  BankDirectoryEntry(bin: '970422', shortName: 'MB', name: 'MB Bank'),
  BankDirectoryEntry(bin: '970415', shortName: 'CTG', name: 'VietinBank'),
  BankDirectoryEntry(bin: '970418', shortName: 'BIDV', name: 'BIDV'),
  BankDirectoryEntry(bin: '970416', shortName: 'ACB', name: 'ACB'),
  BankDirectoryEntry(bin: '970432', shortName: 'VPB', name: 'VPBank'),
  BankDirectoryEntry(bin: '970423', shortName: 'TPB', name: 'TPBank'),
  BankDirectoryEntry(bin: '970403', shortName: 'STB', name: 'Sacombank'),
  BankDirectoryEntry(bin: '970441', shortName: 'VIB', name: 'VIB'),
  BankDirectoryEntry(bin: '970437', shortName: 'HDB', name: 'HDBank'),
  BankDirectoryEntry(bin: '970443', shortName: 'SHB', name: 'SHB'),
];

class VietQr {
  static BankDirectoryEntry? findBankByBin(String bin) {
    for (final b in kVietnamBanks) {
      if (b.bin == bin) return b;
    }
    return null;
  }

  static String _tlv(String tag, String value) {
    final len = value.length.toString().padLeft(2, '0');
    return '$tag$len$value';
  }

  static String sanitizeTransferNote(String note) {
    const map = {
      'à': 'a', 'á': 'a', 'ạ': 'a', 'ả': 'a', 'ã': 'a',
      'â': 'a', 'ầ': 'a', 'ấ': 'a', 'ậ': 'a', 'ẩ': 'a', 'ẫ': 'a',
      'ă': 'a', 'ằ': 'a', 'ắ': 'a', 'ặ': 'a', 'ẳ': 'a', 'ẵ': 'a',
      'è': 'e', 'é': 'e', 'ẹ': 'e', 'ẻ': 'e', 'ẽ': 'e',
      'ê': 'e', 'ề': 'e', 'ế': 'e', 'ệ': 'e', 'ể': 'e', 'ễ': 'e',
      'ì': 'i', 'í': 'i', 'ị': 'i', 'ỉ': 'i', 'ĩ': 'i',
      'ò': 'o', 'ó': 'o', 'ọ': 'o', 'ỏ': 'o', 'õ': 'o',
      'ô': 'o', 'ồ': 'o', 'ố': 'o', 'ộ': 'o', 'ổ': 'o', 'ỗ': 'o',
      'ơ': 'o', 'ờ': 'o', 'ớ': 'o', 'ợ': 'o', 'ở': 'o', 'ỡ': 'o',
      'ù': 'u', 'ú': 'u', 'ụ': 'u', 'ủ': 'u', 'ũ': 'u',
      'ư': 'u', 'ừ': 'u', 'ứ': 'u', 'ự': 'u', 'ử': 'u', 'ữ': 'u',
      'ỳ': 'y', 'ý': 'y', 'ỵ': 'y', 'ỷ': 'y', 'ỹ': 'y',
      'đ': 'd',
      'À': 'A', 'Á': 'A', 'Ạ': 'A', 'Ả': 'A', 'Ã': 'A',
      'Â': 'A', 'Ầ': 'A', 'Ấ': 'A', 'Ậ': 'A', 'Ẩ': 'A', 'Ẫ': 'A',
      'Ă': 'A', 'Ằ': 'A', 'Ắ': 'A', 'Ặ': 'A', 'Ẳ': 'A', 'Ẵ': 'A',
      'È': 'E', 'É': 'E', 'Ẹ': 'E', 'Ẻ': 'E', 'Ẽ': 'E',
      'Ê': 'E', 'Ề': 'E', 'Ế': 'E', 'Ệ': 'E', 'Ể': 'E', 'Ễ': 'E',
      'Ì': 'I', 'Í': 'I', 'Ị': 'I', 'Ỉ': 'I', 'Ĩ': 'I',
      'Ò': 'O', 'Ó': 'O', 'Ọ': 'O', 'Ỏ': 'O', 'Õ': 'O',
      'Ô': 'O', 'Ồ': 'O', 'Ố': 'O', 'Ộ': 'O', 'Ổ': 'O', 'Ỗ': 'O',
      'Ơ': 'O', 'Ờ': 'O', 'Ớ': 'O', 'Ợ': 'O', 'Ở': 'O', 'Ỡ': 'O',
      'Ù': 'U', 'Ú': 'U', 'Ụ': 'U', 'Ủ': 'U', 'Ũ': 'U',
      'Ư': 'U', 'Ừ': 'U', 'Ứ': 'U', 'Ự': 'U', 'Ử': 'U', 'Ữ': 'U',
      'Ỳ': 'Y', 'Ý': 'Y', 'Ỵ': 'Y', 'Ỷ': 'Y', 'Ỹ': 'Y',
      'Đ': 'D',
    };
    final buf = StringBuffer();
    for (final ch in note.split('')) {
      buf.write(map[ch] ?? ch);
    }
    final cleaned = buf
        .toString()
        .replaceAll(RegExp(r'[^a-zA-Z0-9 \-_./]'), '')
        .trim();
    return cleaned.length > 50 ? cleaned.substring(0, 50) : cleaned;
  }

  /// CRC-16/CCITT-FALSE (Poly 0x1021, Init 0xFFFF) required by EMVCo Tag 63.
  static String computeCrc16Ccitt(String payload) {
    var crc = 0xFFFF;
    for (var i = 0; i < payload.length; i++) {
      crc ^= payload.codeUnitAt(i) << 8;
      for (var bit = 0; bit < 8; bit++) {
        if ((crc & 0x8000) != 0) {
          crc = ((crc << 1) ^ 0x1021) & 0xFFFF;
        } else {
          crc = (crc << 1) & 0xFFFF;
        }
      }
    }
    return crc.toRadixString(16).toUpperCase().padLeft(4, '0');
  }

  /// Build an offline EMVCo / NAPAS 247 VietQR string.
  static String buildPayload({
    required String bankBin,
    required String accountNumber,
    int? amount,
    String? purpose,
  }) {
    final cleanBin = bankBin.replaceAll(RegExp(r'\D'), '');
    final bin = cleanBin.length > 6 ? cleanBin.substring(0, 6) : cleanBin;
    final cleanAcc = accountNumber.replaceAll(RegExp(r'\s+'), '');
    final acc = cleanAcc.length > 19 ? cleanAcc.substring(0, 19) : cleanAcc;
    if (bin.isEmpty || acc.isEmpty) return '';

    final isDynamic = amount != null && amount > 0;
    final poi = isDynamic ? '12' : '11';

    final beneficiarySub = _tlv('00', bin) + _tlv('01', acc);
    final tag38 =
        _tlv('00', 'A000000727') + _tlv('01', beneficiarySub) + _tlv('02', 'QRIBFTTA');

    final body = StringBuffer()
      ..write(_tlv('00', '01'))
      ..write(_tlv('01', poi))
      ..write(_tlv('38', tag38))
      ..write(_tlv('53', '704'));

    if (isDynamic) {
      body.write(_tlv('54', amount.toString()));
    }
    body.write(_tlv('58', 'VN'));

    final safeNote = purpose != null ? sanitizeTransferNote(purpose) : '';
    if (safeNote.isNotEmpty) {
      body.write(_tlv('62', _tlv('08', safeNote)));
    }

    final withCrcTag = '${body}6304';
    return '$withCrcTag${computeCrc16Ccitt(withCrcTag)}';
  }
}
