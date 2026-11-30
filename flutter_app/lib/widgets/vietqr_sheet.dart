import 'dart:ui';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:provider/provider.dart';
import 'package:qr_flutter/qr_flutter.dart';

import '../core/vietqr.dart';
import '../state/app_controller.dart';
import '../theme/fundhub_theme.dart';

Future<void> showVietQrSheet({
  required BuildContext context,
  required String bankBin,
  required String bankName,
  required String accountNumber,
  required String accountHolder,
  int? amount,
  String? purpose,
}) {
  return showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    backgroundColor: Colors.white,
    shape: const RoundedRectangleBorder(
      borderRadius: BorderRadius.vertical(top: Radius.circular(28)),
    ),
    builder: (_) => _VietQrSheetBody(
      bankBin: bankBin,
      bankName: bankName,
      accountNumber: accountNumber,
      accountHolder: accountHolder,
      amount: amount,
      purpose: purpose,
    ),
  );
}

class _VietQrSheetBody extends StatefulWidget {
  final String bankBin;
  final String bankName;
  final String accountNumber;
  final String accountHolder;
  final int? amount;
  final String? purpose;

  const _VietQrSheetBody({
    required this.bankBin,
    required this.bankName,
    required this.accountNumber,
    required this.accountHolder,
    this.amount,
    this.purpose,
  });

  @override
  State<_VietQrSheetBody> createState() => _VietQrSheetBodyState();
}

class _VietQrSheetBodyState extends State<_VietQrSheetBody> {
  bool _temporaryReveal = false;

  @override
  Widget build(BuildContext context) {
    final ctrl = context.watch<AppController>();
    final isVi = ctrl.lang == 'vi';
    final payload = VietQr.buildPayload(
      bankBin: widget.bankBin,
      accountNumber: widget.accountNumber,
      amount: widget.amount,
      purpose: widget.purpose,
    );
    final blurQr = ctrl.privacyMode && !_temporaryReveal;

    return SafeArea(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(20, 12, 20, 24),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(
              width: 40,
              height: 4,
              decoration: BoxDecoration(
                color: FundHubColors.border,
                borderRadius: BorderRadius.circular(99),
              ),
            ),
            const SizedBox(height: 16),
            Text(
              isVi ? 'Mã VietQR Chuyển Khoản Nhanh' : 'Offline VietQR Payment',
              style: Theme.of(context).textTheme.titleMedium,
            ),
            const SizedBox(height: 4),
            Text(
              '${widget.bankName} · ${widget.accountHolder}',
              style: const TextStyle(
                fontSize: 12,
                color: FundHubColors.inkSecondary,
              ),
            ),
            const SizedBox(height: 18),
            GestureDetector(
              onTap: () {
                if (ctrl.privacyMode) {
                  HapticFeedback.lightImpact();
                  setState(() => _temporaryReveal = !_temporaryReveal);
                }
              },
              child: Container(
                padding: const EdgeInsets.all(16),
                decoration: BoxDecoration(
                  color: Colors.white,
                  borderRadius: BorderRadius.circular(20),
                  border: Border.all(color: FundHubColors.border),
                ),
                child: Stack(
                  alignment: Alignment.center,
                  children: [
                    ImageFiltered(
                      imageFilter: ImageFilter.blur(
                        sigmaX: blurQr ? 9 : 0,
                        sigmaY: blurQr ? 9 : 0,
                      ),
                      child: QrImageView(
                        data: payload.isNotEmpty ? payload : 'INVALID',
                        version: QrVersions.auto,
                        size: 210,
                        eyeStyle: const QrEyeStyle(
                          eyeShape: QrEyeShape.square,
                          color: FundHubColors.inkPrimary,
                        ),
                        dataModuleStyle: const QrDataModuleStyle(
                          dataModuleShape: QrDataModuleShape.square,
                          color: FundHubColors.inkPrimary,
                        ),
                      ),
                    ),
                    if (blurQr)
                      Container(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 14,
                          vertical: 8,
                        ),
                        decoration: BoxDecoration(
                          color: FundHubColors.inkPrimary.withValues(alpha: 0.85),
                          borderRadius: BorderRadius.circular(12),
                        ),
                        child: Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            const Icon(Icons.visibility_outlined,
                                color: Colors.white, size: 16),
                            const SizedBox(width: 6),
                            Text(
                              isVi ? 'Chạm để hiện QR' : 'Tap to reveal QR',
                              style: const TextStyle(
                                color: Colors.white,
                                fontSize: 12,
                                fontWeight: FontWeight.w600,
                              ),
                            ),
                          ],
                        ),
                      ),
                  ],
                ),
              ),
            ),
            const SizedBox(height: 16),
            Container(
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(
                color: FundHubColors.canvas,
                borderRadius: BorderRadius.circular(16),
                border: Border.all(color: FundHubColors.border),
              ),
              child: Column(
                children: [
                  _infoRow(
                    isVi ? 'Số tài khoản' : 'Account No.',
                    blurQr
                        ? ctrl.fmtAccountNo(widget.accountNumber)
                        : widget.accountNumber,
                    mono: true,
                    onCopy: () {
                      Clipboard.setData(
                          ClipboardData(text: widget.accountNumber));
                      ScaffoldMessenger.of(context).showSnackBar(
                        SnackBar(
                          content: Text(
                            isVi ? 'Đã chép số tài khoản' : 'Account copied',
                          ),
                        ),
                      );
                    },
                  ),
                  if (widget.amount != null && widget.amount! > 0) ...[
                    const Divider(height: 16),
                    _infoRow(
                      isVi ? 'Số tiền' : 'Amount',
                      ctrl.fmtMoney(
                        widget.amount!,
                        bypassPrivacy: _temporaryReveal,
                      ),
                      mono: true,
                    ),
                  ],
                  if (widget.purpose != null && widget.purpose!.isNotEmpty) ...[
                    const Divider(height: 16),
                    _infoRow(
                      isVi ? 'Nội dung CK' : 'Reference',
                      VietQr.sanitizeTransferNote(widget.purpose!),
                      mono: true,
                      onCopy: () {
                        Clipboard.setData(ClipboardData(
                          text: VietQr.sanitizeTransferNote(widget.purpose!),
                        ));
                      },
                    ),
                  ],
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _infoRow(
    String label,
    String value, {
    bool mono = false,
    VoidCallback? onCopy,
  }) {
    return Row(
      children: [
        Text(
          label,
          style: const TextStyle(fontSize: 12, color: FundHubColors.inkMuted),
        ),
        const Spacer(),
        Flexible(
          child: Text(
            value,
            textAlign: TextAlign.right,
            style: mono
                ? FundHubTheme.mono(fontSize: 13, fontWeight: FontWeight.w700)
                : const TextStyle(fontSize: 13, fontWeight: FontWeight.w600),
          ),
        ),
        if (onCopy != null) ...[
          const SizedBox(width: 6),
          InkWell(
            onTap: onCopy,
            borderRadius: BorderRadius.circular(8),
            child: const Padding(
              padding: EdgeInsets.all(4),
              child: Icon(Icons.copy_rounded,
                  size: 16, color: FundHubColors.brand),
            ),
          ),
        ],
      ],
    );
  }
}
