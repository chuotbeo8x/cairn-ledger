import React, { useCallback, useEffect, useState } from 'react';
import { Copy, LifeBuoy, X } from 'lucide-react';
import type { Lang } from '../../types/ledger.ts';
import { formatText, useDict } from '../../i18n/translations.ts';
import { formatDateTime } from '../../core/ledgerMath.ts';
import { copyText } from '../../core/platformBridge.ts';
import {
  cancelMySupportCode,
  createMySupportCode,
  fetchMySupportCode,
  type ActiveSupportCode,
} from '../../services/supportCodeService.ts';

interface SupportCodeCardProps {
  lang: Lang;
  userUid: string;
  isLocalMode: boolean;
  onToast?: (msg: string) => void;
}

/** Mục "Lấy mã hỗ trợ" trong Cài đặt (tính năng E). */
export const SupportCodeCard: React.FC<SupportCodeCardProps> = ({ lang, userUid, isLocalMode, onToast }) => {
  const t = useDict(lang).supportCode;
  const canUse = Boolean(userUid) && !isLocalMode;
  const [active, setActive] = useState<ActiveSupportCode | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!canUse) return;
    let cancelled = false;
    fetchMySupportCode(userUid)
      .then((found) => {
        if (!cancelled) setActive(found);
      })
      .catch(() => {
        // Không đọc được thì coi như chưa có mã; người dùng vẫn bấm lấy mã mới được.
      });
    return () => {
      cancelled = true;
    };
  }, [canUse, userUid]);

  const run = useCallback(
    async (work: () => Promise<void>) => {
      setBusy(true);
      try {
        await work();
      } catch {
        onToast?.(t.error);
      } finally {
        setBusy(false);
      }
    },
    [onToast, t.error],
  );

  const handleGet = () =>
    run(async () => {
      setActive(await createMySupportCode(userUid));
    });

  const handleCancel = () =>
    run(async () => {
      await cancelMySupportCode(userUid);
      setActive(null);
      onToast?.(t.canceled);
    });

  const handleCopy = async () => {
    if (!active) return;
    const ok = await copyText(active.code);
    onToast?.(ok ? t.copied : t.error);
  };

  return (
    <section className="bg-white border border-slate-200/95 rounded-2xl p-4 space-y-3 shadow-xs">
      <div>
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
          <LifeBuoy className="w-4 h-4 text-brand" />
          <h3>{t.title}</h3>
        </div>
        <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">{t.hint}</p>
        <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">{t.privacy}</p>
      </div>

      {!canUse ? (
        <p className="text-xs text-slate-600">{t.signInFirst}</p>
      ) : active ? (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2 p-3 rounded-xl bg-slate-50 border border-slate-200/80">
            <span
              data-testid="support-code-value"
              className="font-mono text-lg font-bold tracking-[0.3em] text-slate-900"
            >
              {active.code}
            </span>
            <span className="text-[11px] text-slate-500">
              {formatText(t.expiresAt, { time: formatDateTime(new Date(active.expiresAtMs)) })}
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="h-9 px-3 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>{t.copy}</span>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleCancel()}
              className="h-9 px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <X className="w-3.5 h-3.5" />
              <span>{t.cancel}</span>
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleGet()}
          className="h-9 px-4 rounded-xl bg-brand hover:bg-brand-hover disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5"
        >
          <LifeBuoy className="w-3.5 h-3.5" />
          <span>{busy ? t.getting : t.get}</span>
        </button>
      )}
    </section>
  );
};
