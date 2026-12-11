import React, { useCallback, useEffect, useState } from 'react';
import { BellRing } from 'lucide-react';
import type { Lang } from '../../types/ledger.ts';
import { useDict } from '../../i18n/translations.ts';
import {
  getPushPermission,
  readGeneralOptIn,
  registerPushDevice,
  setGeneralOptIn,
  type PushPermission,
} from '../../services/push/pushService.ts';

interface PushSettingsCardProps {
  lang: Lang;
  userUid: string;
  isLocalMode: boolean;
  onToast?: (msg: string) => void;
}

/** Mục "Thông báo" trong Cài đặt: bật thông báo và tắt/bật tin chung từ fundhub (tính năng F). */
export const PushSettingsCard: React.FC<PushSettingsCardProps> = ({ lang, userUid, isLocalMode, onToast }) => {
  const t = useDict(lang).push;
  const canUse = Boolean(userUid) && !isLocalMode;
  const [permission, setPermission] = useState<PushPermission | null>(null);
  const [optIn, setOptIn] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!canUse) return;
    let cancelled = false;
    (async () => {
      const current = await getPushPermission();
      const enabled = current === 'granted' ? await readGeneralOptIn(userUid) : true;
      if (cancelled) return;
      setPermission(current);
      setOptIn(enabled);
    })().catch(() => {
      if (!cancelled) setPermission('unsupported');
    });
    return () => {
      cancelled = true;
    };
  }, [canUse, userUid]);

  const handleEnable = useCallback(async () => {
    setBusy(true);
    try {
      const result = await registerPushDevice({ uid: userUid, lang, ask: true });
      setPermission(result);
      if (result === 'granted') onToast?.(t.enabled);
      else if (result === 'denied') onToast?.(t.blocked);
    } catch {
      onToast?.(t.error);
    } finally {
      setBusy(false);
    }
  }, [lang, onToast, t.blocked, t.enabled, t.error, userUid]);

  const handleToggle = useCallback(
    async (enabled: boolean) => {
      setBusy(true);
      try {
        await setGeneralOptIn(userUid, enabled);
        setOptIn(enabled);
        onToast?.(t.saved);
      } catch {
        onToast?.(t.error);
      } finally {
        setBusy(false);
      }
    },
    [onToast, t.error, t.saved, userUid],
  );

  if (!canUse || permission === null) return null;

  return (
    <section className="bg-white border border-slate-200/95 rounded-2xl p-4 space-y-3 shadow-xs" data-testid="push-settings-card">
      <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
        <BellRing className="w-4 h-4 text-brand" />
        <h3>{t.settingsTitle}</h3>
      </div>

      {permission === 'unsupported' && <p className="text-xs text-slate-600">{t.unsupported}</p>}
      {permission === 'denied' && <p className="text-xs text-slate-600">{t.blocked}</p>}
      {permission === 'prompt' && (
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleEnable()}
          className="h-9 px-4 rounded-xl bg-brand hover:bg-brand-hover disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5"
        >
          <BellRing className="w-3.5 h-3.5" />
          <span>{t.enable}</span>
        </button>
      )}
      {permission === 'granted' && (
        <label className="flex items-start gap-2 text-xs text-slate-700">
          <input
            type="checkbox"
            checked={optIn}
            disabled={busy}
            onChange={(e) => void handleToggle(e.target.checked)}
            className="mt-0.5"
          />
          <span>
            <span className="font-semibold">{t.generalLabel}</span>
            <span className="block text-[11px] text-slate-500">{t.generalHint}</span>
          </span>
        </label>
      )}
    </section>
  );
};
