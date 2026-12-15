import React, { useCallback, useEffect, useState } from 'react';
import { BellRing, Send } from 'lucide-react';
import type { Lang } from '../../types/ledger.ts';
import { formatText, useDict, type Dict } from '../../i18n/translations.ts';
import { formatDateTime } from '../../core/ledgerMath.ts';
import {
  normalizePushDraft,
  PUSH_AUDIENCES,
  PUSH_BODY_MAX,
  PUSH_TITLE_MAX,
  type PushAudience,
  type PushDraft,
} from '../../core/pushMessages.ts';
import { AdminGatewayError } from '../../services/systemAdmin/adminGateway.ts';
import {
  fetchPushHistory,
  previewPush,
  sendPush,
  type PushHistoryItem,
} from '../../services/systemAdmin/pushAdmin.ts';
import { useBodyScrollLock } from '../../hooks/useBodyScrollLock.ts';
import { useEscapeKey } from '../../hooks/useEscapeKey.ts';
import { emitToast } from '../ToastHost.tsx';

type PushText = Dict['ghost']['push'];

interface PushSendPanelProps {
  lang: Lang;
  /** Gọi sau khi gửi xong có hiện trên dải thông báo, để khung cấu hình tải lại. */
  onBannerChanged?: () => void;
  /** Chỉ SUPER_ADMIN mới được bấm Gửi thông báo toàn hệ thống. */
  canSendPush?: boolean;
}

type Preview = { draft: PushDraft; deviceCount: number };

const EMPTY_DRAFT: PushDraft = { titleVi: '', bodyVi: '', titleEn: '', bodyEn: '' };
const fieldClass =
  'w-full rounded-xl border border-slate-200 px-3 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-500/30';

function pushErrorMessage(error: unknown, t: PushText): string {
  if (!(error instanceof AdminGatewayError)) return t.error;
  const byCode: Partial<Record<string, string>> = {
    DAILY_LIMIT: t.dailyLimit,
    NO_RECIPIENTS: t.noRecipients,
    SEND_FAILED: t.sendFailed,
    INVALID_MESSAGE: t.invalid,
  };
  return byCode[error.code] ?? t.error;
}

const CharField: React.FC<{
  id: string;
  label: string;
  value: string;
  max: number;
  multiline?: boolean;
  t: PushText;
  onChange: (value: string) => void;
}> = ({ id, label, value, max, multiline, t, onChange }) => (
  <div className="space-y-1">
    <div className="flex items-center justify-between">
      <label htmlFor={id} className="text-[11px] font-semibold text-slate-600">
        {label}
      </label>
      <span className="text-[10px] text-slate-400">{formatText(t.charCount, { used: value.length, max })}</span>
    </div>
    {multiline ? (
      <textarea
        id={id}
        rows={3}
        value={value}
        maxLength={max}
        onChange={(e) => onChange(e.target.value)}
        className={`${fieldClass} py-2`}
      />
    ) : (
      <input
        id={id}
        type="text"
        value={value}
        maxLength={max}
        onChange={(e) => onChange(e.target.value)}
        className={`${fieldClass} h-9`}
      />
    )}
  </div>
);

const ConfirmSendDialog: React.FC<{
  t: PushText;
  message: string;
  sending: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}> = ({ t, message, sending, onCancel, onConfirm }) => {
  useBodyScrollLock(true);
  useEscapeKey(!sending, onCancel);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="push-confirm-title"
        className="w-full max-w-sm bg-white rounded-2xl shadow-xl p-5 space-y-4"
      >
        <h2 id="push-confirm-title" className="text-sm font-bold text-slate-900">
          {t.title}
        </h2>
        <p className="text-xs text-slate-700">{message}</p>
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={sending}
            className="h-9 px-4 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700"
          >
            {t.cancel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={sending}
            className="h-9 px-4 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs font-semibold"
          >
            {sending ? t.sending : t.send}
          </button>
        </div>
      </div>
    </div>
  );
};

const PreviewCard: React.FC<{ heading: string; title: string; body: string }> = ({ heading, title, body }) => (
  <div className="space-y-1">
    <div className="text-[11px] font-semibold text-slate-500">{heading}</div>
    <div className="rounded-xl border border-slate-200 bg-white p-3 flex gap-2">
      <BellRing className="w-4 h-4 text-sky-600 shrink-0 mt-0.5" />
      <div className="min-w-0">
        <div className="text-xs font-bold text-slate-900 break-words">{title}</div>
        <div className="text-xs text-slate-700 break-words">{body}</div>
      </div>
    </div>
  </div>
);

const HistoryList: React.FC<{ t: PushText; items: PushHistoryItem[] | null }> = ({ t, items }) => {
  if (items === null) return null;
  if (items.length === 0) return <p className="text-xs text-slate-500">{t.historyEmpty}</p>;
  return (
    <ul className="divide-y divide-slate-100">
      {items.map((item) => (
        <li key={item.id} className="py-2 space-y-0.5">
          <div className="text-xs font-semibold text-slate-900 break-words">{item.titleVi}</div>
          <div className="text-[11px] text-slate-700 break-words">{item.bodyVi}</div>
          <div className="text-[11px] text-slate-500">
            {formatText(t.historyMeta, {
              time: formatDateTime(item.sentAt),
              email: item.sentByEmail || '—',
              audience: t.audiences[item.audience] ?? item.audience,
            })}
          </div>
          <div className="text-[11px] text-slate-600 flex flex-wrap gap-x-2">
            <span>
              {formatText(t.historyCounts, {
                delivered: item.delivered ?? 0,
                target: item.targetCount ?? 0,
                failed: item.failed ?? 0,
              })}
            </span>
            {item.showBanner && <span className="text-sky-700">{t.bannerTag}</span>}
            {item.status === 'failed' && <span className="text-rose-700">{t.failedTag}</span>}
          </div>
        </li>
      ))}
    </ul>
  );
};

/** Khung "Gửi thông báo" trong mục AI và thông báo của /ghost (tính năng F). */
export const PushSendPanel: React.FC<PushSendPanelProps> = ({
  lang,
  onBannerChanged,
  canSendPush = true,
}) => {
  const ghostDict = useDict(lang).ghost;
  const t = ghostDict.push;
  const portalText = ghostDict.portal;
  const [draft, setDraft] = useState<PushDraft>(EMPTY_DRAFT);
  const [audience, setAudience] = useState<PushAudience>('all');
  const [showBanner, setShowBanner] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState<'idle' | 'preview' | 'send'>('idle');
  const [confirming, setConfirming] = useState(false);
  const [errorText, setErrorText] = useState('');
  const [history, setHistory] = useState<PushHistoryItem[] | null>(null);
  const [sentToday, setSentToday] = useState(false);

  const loadHistory = useCallback(async () => {
    try {
      const result = await fetchPushHistory();
      setHistory(result.items);
      setSentToday(result.sentToday);
    } catch {
      setHistory([]);
    }
  }, []);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  const update = (field: keyof PushDraft) => (value: string) => {
    setDraft((prev) => ({ ...prev, [field]: value }));
    setPreview(null);
  };

  const handlePreview = async () => {
    const normalized = normalizePushDraft(draft);
    if (!normalized) {
      setErrorText(t.invalid);
      return;
    }
    setBusy('preview');
    setErrorText('');
    try {
      const result = await previewPush(audience);
      setSentToday(result.sentToday);
      setPreview({ draft: normalized, deviceCount: result.deviceCount });
    } catch (error) {
      setErrorText(pushErrorMessage(error, t));
    } finally {
      setBusy('idle');
    }
  };

  const handleSend = async () => {
    if (!preview || !canSendPush) return;
    setBusy('send');
    setErrorText('');
    try {
      const result = await sendPush({ ...preview.draft, audience, showBanner });
      emitToast(formatText(t.sentDone, { delivered: result.delivered, target: result.targetCount }));
      setDraft(EMPTY_DRAFT);
      setPreview(null);
      if (showBanner) onBannerChanged?.();
    } catch (error) {
      setErrorText(pushErrorMessage(error, t));
    } finally {
      setBusy('idle');
      setConfirming(false);
      void loadHistory();
    }
  };

  const confirmMessage =
    preview && preview.deviceCount === 0 && showBanner
      ? t.confirmBannerOnly
      : formatText(t.confirm, { count: preview?.deviceCount ?? 0 });
  const canSend =
    canSendPush && Boolean(preview) && !sentToday && busy === 'idle' && (showBanner || (preview?.deviceCount ?? 0) > 0);

  return (
    <section className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs space-y-4" data-testid="push-send-panel">
      <div className="space-y-1">
        <div className="flex items-center gap-2">
          <BellRing className="w-5 h-5 text-sky-600" />
          <h2 className="text-sm font-bold text-slate-900">{t.title}</h2>
        </div>
        <p className="text-[11px] text-slate-500">{t.intro}</p>
      </div>

      {!canSendPush && (
        <p role="status" className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2">
          {portalText.superAdminRequired}
        </p>
      )}

      {sentToday && (
        <p role="status" className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
          {t.dailyLimit}
        </p>
      )}

      <div className="grid gap-3 md:grid-cols-2">
        <div className="space-y-3">
          <CharField id="push-title-vi" label={t.titleVi} value={draft.titleVi} max={PUSH_TITLE_MAX} t={t} onChange={update('titleVi')} />
          <CharField id="push-body-vi" label={t.bodyVi} value={draft.bodyVi} max={PUSH_BODY_MAX} multiline t={t} onChange={update('bodyVi')} />
        </div>
        <div className="space-y-3">
          <CharField id="push-title-en" label={t.titleEn} value={draft.titleEn} max={PUSH_TITLE_MAX} t={t} onChange={update('titleEn')} />
          <CharField id="push-body-en" label={t.bodyEn} value={draft.bodyEn} max={PUSH_BODY_MAX} multiline t={t} onChange={update('bodyEn')} />
          <p className="text-[11px] text-slate-500">{t.enHint}</p>
        </div>
      </div>

      <div className="flex flex-col sm:flex-row sm:items-end gap-3">
        <div className="space-y-1">
          <label htmlFor="push-audience" className="text-[11px] font-semibold text-slate-600">
            {t.audience}
          </label>
          <select
            id="push-audience"
            value={audience}
            onChange={(e) => {
              setAudience(e.target.value as PushAudience);
              setPreview(null);
            }}
            className={`${fieldClass} h-9 bg-white`}
          >
            {PUSH_AUDIENCES.map((a) => (
              <option key={a} value={a}>
                {t.audiences[a]}
              </option>
            ))}
          </select>
        </div>
        <label className="flex items-start gap-2 text-xs text-slate-700">
          <input
            type="checkbox"
            checked={showBanner}
            onChange={(e) => setShowBanner(e.target.checked)}
            className="mt-0.5"
          />
          <span>
            <span className="font-semibold">{t.showBanner}</span>
            <span className="block text-[11px] text-slate-500">{t.showBannerHint}</span>
          </span>
        </label>
      </div>

      {errorText && (
        <p role="alert" className="text-xs text-rose-800 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">
          {errorText}
        </p>
      )}

      {preview && (
        <div className="space-y-3 rounded-xl bg-slate-50 border border-slate-200/80 p-3" data-testid="push-preview">
          <div className="grid gap-3 md:grid-cols-2">
            <PreviewCard heading={t.previewVi} title={preview.draft.titleVi} body={preview.draft.bodyVi} />
            <PreviewCard heading={t.previewEn} title={preview.draft.titleEn} body={preview.draft.bodyEn} />
          </div>
          <p className="text-xs font-semibold text-slate-800">{formatText(t.deviceCount, { count: preview.deviceCount })}</p>
          {preview.deviceCount === 0 && !showBanner && <p className="text-xs text-amber-900">{t.noRecipients}</p>}
        </div>
      )}

      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={() => void handlePreview()}
          disabled={busy !== 'idle'}
          className="h-9 px-4 rounded-xl border border-slate-200 hover:bg-slate-50 disabled:opacity-50 text-xs font-semibold text-slate-700"
        >
          {busy === 'preview' ? t.loading : t.preview}
        </button>
        <button
          type="button"
          onClick={() => setConfirming(true)}
          disabled={!canSend}
          className="h-9 px-4 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5"
        >
          <Send className="w-3.5 h-3.5" />
          <span>{t.send}</span>
        </button>
      </div>

      <div className="pt-3 border-t border-slate-100 space-y-2">
        <h3 className="text-xs font-bold text-slate-900">{t.historyTitle}</h3>
        <HistoryList t={t} items={history} />
      </div>

      {confirming && (
        <ConfirmSendDialog
          t={t}
          message={confirmMessage}
          sending={busy === 'send'}
          onCancel={() => setConfirming(false)}
          onConfirm={() => void handleSend()}
        />
      )}
    </section>
  );
};
