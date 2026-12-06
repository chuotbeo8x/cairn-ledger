import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, Smartphone, WifiOff, X } from 'lucide-react';
import { usePWAInstall, useOnlineStatus } from '../hooks/usePWAInstall.ts';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock.ts';
import { useEscapeKey } from '../hooks/useEscapeKey.ts';
import { Lang } from '../types/ledger.ts';
import { useDict } from '../i18n/translations.ts';

export const PWAInstallButton: React.FC<{
  lang: Lang;
  compact?: boolean;
  onlyWhenInstallable?: boolean;
  className?: string;
}> = ({ lang, compact, onlyWhenInstallable, className = '' }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  useBodyScrollLock(showGuide);
  useEscapeKey(showGuide, () => setShowGuide(false));
  const t = useDict(lang);

  if (isInstalled) return null;
  if (onlyWhenInstallable && !isInstallable) return null;

  if (isInstallable) {
    return (
      <button
        onClick={install}
        className={`inline-flex items-center justify-center gap-2 min-h-[36px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 ${className}`}
      >
        <Download className="w-3.5 h-3.5 text-emerald-600" />
        <span>{compact ? (lang === 'vi' ? 'Cài app' : 'Install App') : t.installApp}</span>
      </button>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setShowGuide(true)}
        className={`inline-flex items-center justify-center gap-2 min-h-[36px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 ${className}`}
      >
        {isIOS ? <Smartphone className="w-3.5 h-3.5 text-emerald-600" /> : <Download className="w-3.5 h-3.5 text-emerald-600" />}
        <span>{compact ? (lang === 'vi' ? 'Cài app' : 'Install App') : (isIOS ? t.installIOS : t.installApp)}</span>
      </button>

      {showGuide &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            onClick={() => setShowGuide(false)}
            className="fixed inset-0 z-[120] flex items-end sm:items-center justify-center bg-slate-950/45 p-0 sm:p-4 animate-fade-in"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-2xl border border-slate-200 p-6 space-y-4 shadow-2xl"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-base font-bold text-slate-900">
                  {lang === 'vi' ? 'Cài đặt FundHub lên màn hình chính' : 'Install FundHub to Home Screen'}
                </h3>
                <button
                  onClick={() => setShowGuide(false)}
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
                  aria-label="Close"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="space-y-3 text-sm text-slate-600 leading-relaxed">
                <p>
                  {lang === 'vi'
                    ? 'Cài FundHub ra màn hình chính để mở nhanh như ứng dụng và vẫn ghi thu chi được khi mất mạng:'
                    : 'Add FundHub to your home screen for quick app-like access and offline recording:'}
                </p>
                <ol className="list-decimal list-inside space-y-1.5 text-slate-700">
                  <li>
                    {lang === 'vi'
                      ? 'Trên iPhone (Safari): Chạm biểu tượng Chia sẻ ở thanh dưới, sau đó chọn "Thêm vào MH chính".'
                      : 'iPhone (Safari): Tap Share in the bottom bar, then select "Add to Home Screen".'}
                  </li>
                  <li>
                    {lang === 'vi'
                      ? 'Trên Android (Chrome): Mở menu trình duyệt (⋮) và chọn "Cài đặt ứng dụng".'
                      : 'Android (Chrome): Open the browser menu (⋮) and tap "Install app".'}
                  </li>
                </ol>
              </div>
              <button
                onClick={() => setShowGuide(false)}
                className="w-full h-11 rounded-xl bg-brand text-white text-sm font-semibold hover:bg-brand-hover transition-colors"
              >
                {t.common.close}
              </button>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
};

export const OfflineIndicator: React.FC<{
  lang: Lang;
  simulatedOffline: boolean;
  queuedCount: number;
  isLocalMode?: boolean;
}> = ({ lang, simulatedOffline, queuedCount, isLocalMode = false }) => {
  const browserOnline = useOnlineStatus();
  const isOffline = (!isLocalMode && !browserOnline) || simulatedOffline;
  const t = useDict(lang);

  if (!isOffline) return null;

  return (
    <div className="bg-amber-600 text-white px-4 py-2 text-xs font-medium flex items-center justify-between gap-3">
      <div className="flex items-center gap-2 min-w-0">
        <WifiOff className="w-4 h-4 shrink-0" />
        <span className="truncate">{t.offlineBanner}</span>
      </div>
      {queuedCount > 0 && (
        <span className="font-mono tabular-nums whitespace-nowrap shrink-0">
          {queuedCount} {lang === 'vi' ? 'chờ đồng bộ' : 'queued'}
        </span>
      )}
    </div>
  );
};
