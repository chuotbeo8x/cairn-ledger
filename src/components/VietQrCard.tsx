import React, { useEffect, useState } from 'react';
import { Check, Copy, Download, Eye, EyeOff, Lock, X } from 'lucide-react';
import { buildVietQrPayload, findBankByBin, isEwalletBin, renderQrDataUrl } from '../core/vietqr.ts';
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
  currency?: string;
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
  currency = 'VND',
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
  const isWallet = isEwalletBin(bankBin);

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
    <div
      className={`@container border border-slate-200 rounded-2xl bg-white overflow-hidden min-w-0 w-full ${
        compact ? 'p-3 sm:p-3.5 space-y-2.5' : 'p-4 space-y-3'
      }`}
    >
      <div className="flex items-center justify-between gap-2 text-xs">
        <div className="min-w-0 flex items-center gap-2">
          <span className="font-semibold text-emerald-700 truncate">
            {lang === 'vi' ? 'Chuyển khoản nhanh · VietQR' : 'Instant Transfer · VietQR'}
          </span>
          {!compact && (
            <span className="text-[11px] text-slate-400 hidden sm:inline">
              ·{' '}
              {isWallet
                ? lang === 'vi'
                  ? 'Quét bằng app ngân hàng hoặc ví'
                  : 'Scan with banking or wallet app'
                : lang === 'vi'
                  ? 'Quét bằng app ngân hàng'
                  : 'Scan with banking app'}
            </span>
          )}
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label={lang === 'vi' ? 'Đóng mã QR' : 'Close QR'}
            className="w-7 h-7 rounded-lg border border-slate-200 text-slate-500 hover:text-slate-900 hover:bg-slate-50 inline-flex items-center justify-center shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      <div
        className={`flex flex-col ${
          compact ? '@[380px]:flex-row @[380px]:items-start gap-3' : '@[420px]:flex-row @[420px]:items-start gap-4'
        } items-center`}
      >
        <div className="shrink-0 flex flex-col items-center gap-1.5">
          <div className="relative bg-white border border-slate-200 rounded-xl p-1.5 overflow-hidden max-w-full shadow-2xs">
            {qrDataUrl ? (
              <>
                <img
                  src={qrDataUrl}
                  alt="VietQR NAPAS 247"
                  className={`${
                    compact ? 'w-28 h-28 @[340px]:w-28 @[340px]:h-28' : 'w-36 h-36'
                  } max-w-full aspect-square object-contain block transition-all duration-200 ${
                    privacyActive && !revealQr ? 'blur-md opacity-40 select-none' : ''
                  }`}
                />
                {privacyActive && !revealQr && (
                  <button
                    type="button"
                    onClick={() => setRevealQr(true)}
                    className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-white/75 text-slate-900 text-[11px] font-semibold hover:bg-white/85 transition-colors p-1.5 text-center"
                  >
                    <Eye className="w-4 h-4" />
                    <span>{lang === 'vi' ? 'Hiện QR' : 'Reveal'}</span>
                  </button>
                )}
                {privacyActive && revealQr && (
                  <button
                    type="button"
                    onClick={() => setRevealQr(false)}
                    className="absolute top-1 right-1 h-6 px-1.5 rounded-md bg-slate-900/80 text-white text-[11px] font-semibold inline-flex items-center gap-1"
                  >
                    <EyeOff className="w-3 h-3" />
                  </button>
                )}
              </>
            ) : (
              <div
                className={`${
                  compact ? 'w-28 h-28' : 'w-36 h-36'
                } flex items-center justify-center text-[11px] text-slate-500 text-center px-2`}
              >
                {lang === 'vi' ? 'Thiếu STK' : 'No account'}
              </div>
            )}
          </div>
          {qrDataUrl && (!privacyActive || revealQr) && (
            <button
              type="button"
              onClick={handleDownloadQr}
              className="h-7 px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-semibold text-slate-700 inline-flex items-center justify-center gap-1 transition-colors w-full"
            >
              {copiedField === 'qr' ? (
                <Check className="w-3 h-3 text-emerald-600" />
              ) : (
                <Download className="w-3 h-3 text-brand" />
              )}
              <span>
                {copiedField === 'qr'
                  ? lang === 'vi'
                    ? 'Đã lưu'
                    : 'Saved'
                  : lang === 'vi'
                    ? 'Lưu QR'
                    : 'Save QR'}
              </span>
            </button>
          )}
        </div>

        <div className="flex-1 w-full min-w-0 divide-y divide-slate-100 text-xs">
          <div className="pb-1.5 min-w-0">
            <div className="font-semibold text-slate-900 break-words">{resolvedBank}</div>
            <div className="text-[11px] text-slate-500 break-words">
              {accountHolder ? maskDisplayName(accountHolder) : '—'}
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 py-1.5">
            <div className="min-w-0 flex-1">
              <div className="text-[11px] text-slate-400">
                {isWallet
                  ? lang === 'vi'
                    ? 'Số ví (SĐT)'
                    : 'Wallet (phone)'
                  : lang === 'vi'
                    ? 'Số tài khoản'
                    : 'Account'}
              </div>
              <div className="font-mono font-bold text-slate-900 break-all">
                {accountNumber ? maskBankAccount(accountNumber) : '—'}
              </div>
            </div>
            {accountNumber && (
              <button
                type="button"
                onClick={() => handleCopy('acc', accountNumber)}
                className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1 shrink-0 whitespace-nowrap"
              >
                {copiedField === 'acc' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                <span>{copiedField === 'acc' ? (lang === 'vi' ? 'Đã chép' : 'Copied') : lang === 'vi' ? 'Chép' : 'Copy'}</span>
              </button>
            )}
          </div>

          {typeof amount === 'number' && amount > 0 && (
            <div className="py-1.5 flex items-center justify-between gap-2 min-w-0">
              <div className="min-w-0 flex-1">
                <div className="text-[11px] text-slate-400">
                  {lang === 'vi' ? 'Số tiền' : 'Amount'}
                </div>
                <div className="font-mono text-sm font-bold text-emerald-700 tabular-nums">
                  {formatCurrency(amount, currency)}
                </div>
              </div>
              <button
                type="button"
                onClick={() => handleCopy('amt', String(Math.round(amount)))}
                aria-label={lang === 'vi' ? 'Chép số tiền' : 'Copy amount'}
                className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1 shrink-0 whitespace-nowrap"
              >
                {copiedField === 'amt' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                <span>{copiedField === 'amt' ? (lang === 'vi' ? 'Đã chép' : 'Copied') : lang === 'vi' ? 'Chép' : 'Copy'}</span>
              </button>
            </div>
          )}

          <div className="flex items-center justify-between gap-2 pt-1.5">
            <div className="min-w-0 flex-1">
              <div className="text-[11px] text-slate-400">{lang === 'vi' ? 'Nội dung CK' : 'Note'}</div>
              <div className="font-mono font-semibold text-slate-900 break-words">{purpose}</div>
            </div>
            <button
              type="button"
              onClick={() => handleCopy('ref', purpose)}
              className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1 shrink-0 whitespace-nowrap"
            >
              {copiedField === 'ref' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
              <span>{copiedField === 'ref' ? (lang === 'vi' ? 'Đã chép' : 'Copied') : lang === 'vi' ? 'Chép' : 'Copy'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

