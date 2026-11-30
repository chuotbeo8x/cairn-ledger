import React, { useEffect, useState } from 'react';
import { Check, Copy, Download, Eye, EyeOff, Lock, X } from 'lucide-react';
import { buildVietQrPayload, findBankByBin, renderQrDataUrl } from '../core/vietqr.ts';
import {
  formatCurrency,
  isGlobalPrivacyDisplayMaskEnabled,
  maskBankAccount,
  maskDisplayName,
} from '../core/ledgerMath.ts';
import { PlatformBridge } from '../core/platformBridge.ts';
import { CycleStatus, Lang } from '../types/ledger.ts';

interface VietQrCardProps {
  bankBin: string;
  bankName?: string;
  accountNumber: string;
  accountHolder: string;
  amount?: number;
  purpose: string;
  cycleStatus: CycleStatus;
  lang: Lang;
  compact?: boolean;
  onClose?: () => void;
}

export const VietQrCard: React.FC<VietQrCardProps> = ({
  bankBin,
  bankName,
  accountNumber,
  accountHolder,
  amount,
  purpose,
  cycleStatus,
  lang,
  compact,
  onClose,
}) => {
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copiedField, setCopiedField] = useState<string>('');
  const [revealQr, setRevealQr] = useState(false);
  const privacyActive = isGlobalPrivacyDisplayMaskEnabled();
  const isInvalidated = cycleStatus === 'CLOSED';

  useEffect(() => {
    if (!privacyActive) setRevealQr(false);
  }, [privacyActive]);

  const payload = isInvalidated
    ? ''
    : buildVietQrPayload({
        bankBin,
        accountNumber,
        amount,
        purpose,
      });

  const bank = findBankByBin(bankBin);
  const resolvedBank = bankName || bank?.name || bankBin;

  useEffect(() => {
    let active = true;
    if (!payload) {
      setQrDataUrl('');
      return;
    }
    renderQrDataUrl(payload, compact ? 200 : 240).then((url) => {
      if (active) setQrDataUrl(url);
    });
    return () => {
      active = false;
    };
  }, [payload, compact]);

  const handleCopy = async (key: string, value: string) => {
    await PlatformBridge.copyText(value);
    setCopiedField(key);
    setTimeout(() => setCopiedField(''), 1800);
  };

  const handleDownloadQr = async () => {
    if (!qrDataUrl) return;
    try {
      const res = await fetch(qrDataUrl);
      const blob = await res.blob();
      const safeRef = (purpose || 'VietQR').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 32);
      PlatformBridge.triggerBlobDownload(blob, `VietQR_${safeRef}.png`);
      setCopiedField('qr');
      setTimeout(() => setCopiedField(''), 1800);
    } catch {
      // Non-fatal download fallback
    }
  };

  if (isInvalidated) {
    return (
      <div className="border border-slate-200 rounded-2xl bg-slate-50 p-5 text-center space-y-2 overflow-hidden min-w-0">
        <Lock className="w-6 h-6 text-slate-400 mx-auto" />
        <p className="text-sm font-semibold text-slate-800">
          {lang === 'vi' ? 'Mã VietQR đã hết hiệu lực (Kỳ quỹ đã khóa sổ)' : 'VietQR Invalidated (Cycle Closed)'}
        </p>
        <p className="text-xs text-slate-500">
          {lang === 'vi'
            ? 'Không thực hiện chuyển khoản vào mã cũ sau khi kỳ đã đóng.'
            : 'Transfers to closed cycle QR codes are disabled.'}
        </p>
      </div>
    );
  }

  return (
    <div className="border border-slate-200 rounded-2xl bg-white p-4 sm:p-5 space-y-4 overflow-hidden min-w-0 w-full">
      <div className="flex items-center justify-between gap-2 text-xs text-slate-500 flex-wrap">
        <span className="font-semibold text-emerald-700">
          {lang === 'vi' ? 'Chuyển khoản nhanh · VietQR' : 'Instant Transfer · VietQR'}
        </span>
        <div className="flex items-center gap-2 shrink-0">
          <span className="text-slate-400">
            {lang === 'vi' ? 'Quét bằng app ngân hàng' : 'Scan with banking app'}
          </span>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label={lang === 'vi' ? 'Đóng mã QR' : 'Close QR'}
              className="w-8 h-8 rounded-lg border border-slate-200 text-slate-500 hover:text-slate-900 hover:bg-slate-50 inline-flex items-center justify-center"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      <div className={`flex flex-col sm:flex-row items-center sm:items-start ${compact ? 'gap-4' : 'gap-5'}`}>
        <div className="shrink-0 flex flex-col items-center gap-2 max-w-full">
          <div className="relative bg-white border border-slate-200 rounded-2xl p-2.5 overflow-hidden max-w-full shadow-2xs">
            {qrDataUrl ? (
              <>
                <img
                  src={qrDataUrl}
                  alt="VietQR NAPAS 247"
                  className={`${
                    compact ? 'w-44 h-44 sm:w-36 sm:h-36' : 'w-48 h-48'
                  } max-w-full aspect-square object-contain block transition-all duration-200 ${
                    privacyActive && !revealQr ? 'blur-md opacity-40 select-none' : ''
                  }`}
                />
                {privacyActive && !revealQr && (
                  <button
                    type="button"
                    onClick={() => setRevealQr(true)}
                    className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-white/70 text-slate-900 text-xs font-semibold hover:bg-white/80 transition-colors p-2 text-center"
                  >
                    <Eye className="w-4 h-4" />
                    <span>{lang === 'vi' ? 'Bấm để hiện QR' : 'Tap to reveal QR'}</span>
                  </button>
                )}
                {privacyActive && revealQr && (
                  <button
                    type="button"
                    onClick={() => setRevealQr(false)}
                    className="absolute top-1.5 right-1.5 h-7 px-2 rounded-lg bg-slate-900/80 text-white text-[10px] font-semibold inline-flex items-center gap-1"
                  >
                    <EyeOff className="w-3 h-3" />
                    <span>{lang === 'vi' ? 'Ẩn' : 'Hide'}</span>
                  </button>
                )}
              </>
            ) : (
              <div
                className={`${
                  compact ? 'w-44 h-44 sm:w-36 sm:h-36' : 'w-48 h-48'
                } flex items-center justify-center text-xs text-slate-500 text-center px-3`}
              >
                {lang === 'vi' ? 'Thiếu STK ngân hàng' : 'Missing bank account'}
              </div>
            )}
          </div>
          {qrDataUrl && (!privacyActive || revealQr) && (
            <button
              type="button"
              onClick={handleDownloadQr}
              className="min-h-[38px] px-3.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-800 inline-flex items-center justify-center gap-1.5 transition-colors w-full"
            >
              {copiedField === 'qr' ? (
                <Check className="w-3.5 h-3.5 text-emerald-600" />
              ) : (
                <Download className="w-3.5 h-3.5 text-brand" />
              )}
              <span>
                {copiedField === 'qr'
                  ? lang === 'vi'
                    ? 'Đã lưu ảnh QR'
                    : 'QR Saved'
                  : lang === 'vi'
                    ? 'Lưu ảnh QR'
                    : 'Save QR'}
              </span>
            </button>
          )}
        </div>

        <div className="flex-1 w-full min-w-0 space-y-2.5 text-sm">
          <div className="min-w-0">
            <div className="text-xs text-slate-500">{lang === 'vi' ? 'Ngân hàng nhận' : 'Recipient Bank'}</div>
            <div className="font-semibold text-slate-900 break-words">
              {resolvedBank}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 py-2 border-t border-slate-100">
            <div className="min-w-0 flex-1">
              <div className="text-xs text-slate-500">{lang === 'vi' ? 'Số tài khoản' : 'Account Number'}</div>
              <div className="font-mono font-semibold text-slate-900 break-all">
                {accountNumber ? maskBankAccount(accountNumber) : '—'}
              </div>
            </div>
            {accountNumber && (
              <button
                type="button"
                onClick={() => handleCopy('acc', accountNumber)}
                className="min-h-[40px] px-3 rounded-xl border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 shrink-0"
              >
                {copiedField === 'acc' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedField === 'acc' ? (lang === 'vi' ? 'Đã chép' : 'Copied') : lang === 'vi' ? 'Chép STK' : 'Copy'}</span>
              </button>
            )}
          </div>

          <div className="py-2 border-t border-slate-100 min-w-0">
            <div className="text-xs text-slate-500">{lang === 'vi' ? 'Chủ tài khoản' : 'Account Holder'}</div>
            <div className="font-medium text-slate-800 break-words">
              {accountHolder ? maskDisplayName(accountHolder) : '—'}
            </div>
          </div>

          {typeof amount === 'number' && amount > 0 && (
            <div className="py-2 border-t border-slate-100 min-w-0">
              <div className="text-xs text-slate-500">{lang === 'vi' ? 'Số tiền cần chuyển' : 'Amount to Transfer'}</div>
              <div className="font-mono text-lg font-bold text-emerald-700 tabular-nums">
                {formatCurrency(amount, 'VND')}
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 py-2 border-t border-slate-100">
            <div className="min-w-0 flex-1">
              <div className="text-xs text-slate-500">{lang === 'vi' ? 'Nội dung chuyển khoản' : 'Transfer Note'}</div>
              <div className="font-mono font-semibold text-slate-900 break-all">{purpose}</div>
            </div>
            <button
              type="button"
              onClick={() => handleCopy('ref', purpose)}
              className="min-h-[40px] px-3 rounded-xl border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 shrink-0"
            >
              {copiedField === 'ref' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedField === 'ref' ? (lang === 'vi' ? 'Đã chép' : 'Copied') : lang === 'vi' ? 'Chép mã' : 'Copy'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

