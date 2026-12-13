import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, ExternalLink } from 'lucide-react';
import type { Lang } from '../types/ledger';
import { formatText, useDict } from '../i18n/translations';
import { PlatformBridge, type InAppBrowserKind } from '../core/platformBridge';

interface InAppBrowserNoticeProps {
  lang: Lang;
  /** Explicit URL to copy when the current address bar scrubbed query/hash tokens. */
  copyUrl?: string;
  tone?: 'light' | 'dark';
  className?: string;
}

function resolveAppName(kind: InAppBrowserKind, t: ReturnType<typeof useDict>): string {
  switch (kind) {
    case 'zalo':
      return t.inAppBrowser.appZalo;
    case 'messenger':
      return t.inAppBrowser.appMessenger;
    case 'facebook':
      return t.inAppBrowser.appFacebook;
  }
}

export const InAppBrowserNotice: React.FC<InAppBrowserNoticeProps> = ({
  lang,
  copyUrl,
  tone = 'light',
  className = '',
}) => {
  const t = useDict(lang);
  const browserKind = useMemo(() => PlatformBridge.detectInAppBrowser(), []);
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  if (!browserKind) return null;

  const appName = resolveAppName(browserKind, t);
  const message = formatText(t.inAppBrowser.body, { app: appName });

  const handleCopy = async () => {
    const target = copyUrl || (typeof window !== 'undefined' ? window.location.href : '');
    if (!target) return;
    await PlatformBridge.copyText(target);
    setCopied(true);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setCopied(false), 2000);
  };

  const isDark = tone === 'dark';

  return (
    <div
      role="status"
      data-testid="in-app-browser-notice"
      data-browser={browserKind}
      className={`rounded-xl border px-3.5 py-3 text-left ${
        isDark
          ? 'border-amber-300/40 bg-amber-400/15 text-amber-50'
          : 'border-amber-300 bg-amber-50 text-amber-950'
      } ${className}`}
    >
      <div className="flex items-start gap-2.5">
        <ExternalLink
          className={`w-4 h-4 shrink-0 mt-0.5 ${isDark ? 'text-amber-300' : 'text-amber-700'}`}
        />
        <div className="min-w-0 flex-1 space-y-2">
          <p className="text-xs font-bold leading-snug">{t.inAppBrowser.title}</p>
          <p className={`text-xs leading-relaxed ${isDark ? 'text-amber-100/90' : 'text-amber-900'}`}>
            {message}
          </p>
          <button
            type="button"
            onClick={handleCopy}
            className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
              isDark
                ? 'bg-white text-slate-900 hover:bg-amber-50'
                : 'bg-amber-900 text-white hover:bg-amber-950'
            }`}
          >
            {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copied ? t.inAppBrowser.copiedBtn : t.inAppBrowser.copyBtn}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
