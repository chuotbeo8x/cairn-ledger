import React, { useEffect, useState } from 'react';
import { Check, Copy, Eye, EyeOff, Lock } from 'lucide-react';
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
    renderQrDataUrl(payload, compact ? 180 : 240).then((url) => {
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

  if (isInvalidated) {
    return (
      <div className="border border-slate-200 rounded-2xl bg-slate-50 p-5 text-center space-y-2">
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
    <div className="border border-slate-200 rounded-2xl bg-white p-4 sm:p-5 space-y-4">
      <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
        <span className="font-semibold text-emerald-700">VietQR · NAPAS 247</span>
        <span className="font-mono">EMVCo CRC16</span>
      </div>

      <div className={`flex ${compact ? 'flex-row items-center gap-4' : 'flex-col sm:flex-row items-center gap-5'}`}>
        <div className="shrink-0 relative bg-white border border-slate-200 rounded-xl p-2 overflow-hidden">
          {qrDataUrl ? (
            <>
              <img
                src={qrDataUrl}
                alt="VietQR NAPAS 247"
                className={`${compact ? 'w-32 h-32' : 'w-48 h-48'} transition-all duration-200 ${
                  privacyActive && !revealQr ? 'blur-md opacity-40 select-none' : ''
                }`}
              />
              {privacyActive && !revealQr && (
                <button
                  type="button"
                  onClick={() => setRevealQr(true)}
                  className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-white/60 text-slate-900 text-xs font-semibold hover:bg-white/75 transition-colors"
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
            <div className={`${compact ? 'w-32 h-32' : 'w-48 h-48'} flex items-center justify-center text-xs text-slate-400`}>
              {lang === 'vi' ? 'Thiếu STK ngân hàng' : 'Missing bank account'}
            </div>
          )}
        </div>

        <div className="flex-1 w-full space-y-2.5 text-sm">
          <div>
            <div className="text-xs text-slate-500">{lang === 'vi' ? 'Ngân hàng thụ hưởng' : 'Beneficiary Bank'}</div>
            <div className="font-semibold text-slate-900">
              {resolvedBank} <span className="text-slate-400 font-mono text-xs">({bankBin})</span>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 py-1.5 border-t border-slate-100">
            <div className="min-w-0">
              <div className="text-xs text-slate-500">{lang === 'vi' ? 'Số tài khoản' : 'Account Number'}</div>
              <div className="font-mono font-semibold text-slate-900 truncate">
                {accountNumber ? maskBankAccount(accountNumber) : '—'}
              </div>
            </div>
            {accountNumber && (
              <button
                type="button"
                onClick={() => handleCopy('acc', accountNumber)}
                className="min-h-[40px] px-3 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 shrink-0"
              >
                {copiedField === 'acc' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedField === 'acc' ? (lang === 'vi' ? 'Đã chép' : 'Copied') : lang === 'vi' ? 'Chép STK' : 'Copy'}</span>
              </button>
            )}
          </div>

          <div className="py-1.5 border-t border-slate-100">
            <div className="text-xs text-slate-500">{lang === 'vi' ? 'Chủ tài khoản' : 'Account Holder'}</div>
            <div className="font-medium text-slate-800">{accountHolder ? maskDisplayName(accountHolder) : '—'}</div>
          </div>

          {typeof amount === 'number' && amount > 0 && (
            <div className="py-1.5 border-t border-slate-100">
              <div className="text-xs text-slate-500">{lang === 'vi' ? 'Số tiền chính xác' : 'Exact Amount'}</div>
              <div className="font-mono text-base font-bold text-emerald-700 tabular-nums">
                {formatCurrency(amount, 'VND')}
              </div>
            </div>
          )}

          <div className="flex items-center justify-between gap-2 py-1.5 border-t border-slate-100">
            <div className="min-w-0">
              <div className="text-xs text-slate-500">{lang === 'vi' ? 'Nội dung chuyển khoản (Đối soát)' : 'Reference Code'}</div>
              <div className="font-mono font-semibold text-slate-900 truncate">{purpose}</div>
            </div>
            <button
              type="button"
              onClick={() => handleCopy('ref', purpose)}
              className="min-h-[40px] px-3 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 shrink-0"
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
