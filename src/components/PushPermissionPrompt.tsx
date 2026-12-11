import React, { useEffect, useState } from 'react';
import { BellRing, X } from 'lucide-react';
import type { Lang } from '../types/ledger.ts';
import { useDict } from '../i18n/translations.ts';
import { emitToast } from './ToastHost.tsx';
import {
  isPushPromptSnoozed,
  registerPushDevice,
  snoozePushPrompt,
} from '../services/push/pushService.ts';

interface PushPermissionPromptProps {
  lang: Lang;
  uid: string;
  /** Chỉ bật khi đã đăng nhập tài khoản, không ở chế độ trên máy, và app đã mở xong. */
  enabled: boolean;
}

/**
 * Mỗi lần mở app: cập nhật thiết bị nhận thông báo (không hỏi quyền). Nếu chưa từng trả lời
 * thì hiện một thẻ nhỏ mời bật thông báo; bấm "Để sau" thì 14 ngày sau mới hỏi lại (tính năng F).
 */
export const PushPermissionPrompt: React.FC<PushPermissionPromptProps> = ({ lang, uid, enabled }) => {
  const t = useDict(lang).push;
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!enabled || !uid) return;
    let cancelled = false;
    registerPushDevice({ uid, lang, ask: false })
      .then((permission) => {
        if (!cancelled) setVisible(permission === 'prompt' && !isPushPromptSnoozed());
      })
      .catch(() => {
        // Không ghi được thiết bị thì lần mở app sau thử lại; không làm phiền người dùng.
      });
    return () => {
      cancelled = true;
    };
  }, [enabled, uid, lang]);

  if (!visible) return null;

  const handleEnable = async () => {
    setBusy(true);
    try {
      const permission = await registerPushDevice({ uid, lang, ask: true });
      if (permission === 'granted') emitToast(t.enabled);
      else if (permission === 'denied') emitToast(t.blocked);
      else snoozePushPrompt();
    } catch {
      emitToast(t.error);
    } finally {
      setBusy(false);
      setVisible(false);
    }
  };

  const handleLater = () => {
    snoozePushPrompt();
    setVisible(false);
  };

  return (
    // Trên điện thoại, đáy màn hình đã có thanh điều hướng và thanh Ghi nhanh, nên thẻ nằm ngay
    // dưới thanh tiêu đề (cao 3.5rem, có tính vùng tai thỏ). Màn hình rộng không có hai thanh đó
    // nên thẻ vẫn ở dưới.
    <div
      role="dialog"
      aria-labelledby="push-prompt-title"
      data-testid="push-permission-prompt"
      className="fixed inset-x-3 top-[calc(env(safe-area-inset-top)+4rem)] lg:top-auto lg:bottom-6 z-40 mx-auto max-w-sm bg-white border border-slate-200 rounded-2xl shadow-lg p-4 space-y-3 animate-view-in"
    >
      <div className="flex items-start gap-2">
        <BellRing className="w-5 h-5 text-brand shrink-0 mt-0.5" />
        <div className="min-w-0 flex-1">
          <h2 id="push-prompt-title" className="text-sm font-bold text-slate-900">
            {t.promptTitle}
          </h2>
          <p className="text-xs text-slate-600 mt-0.5">{t.promptBody}</p>
        </div>
        <button
          type="button"
          onClick={handleLater}
          aria-label={t.later}
          className="w-8 h-8 -m-1 rounded-lg hover:bg-slate-100 inline-flex items-center justify-center text-slate-500"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={handleLater}
          className="h-9 px-4 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700"
        >
          {t.later}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleEnable()}
          className="h-9 px-4 rounded-xl bg-brand hover:bg-brand-hover disabled:opacity-50 text-white text-xs font-semibold"
        >
          {t.enable}
        </button>
      </div>
    </div>
  );
};
