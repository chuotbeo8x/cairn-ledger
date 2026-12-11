import React, { useState } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import type { Lang } from '../../types/ledger.ts';
import { useDict, type Dict } from '../../i18n/translations.ts';
import {
  MODERATION_NOTE_MAX,
  MODERATION_REASONS,
  UNLOCK_NOTE_MIN,
  isModerationReason,
  type ModerationReason,
} from '../../core/moderation.ts';
import { AdminGatewayError } from '../../services/systemAdmin/adminGateway.ts';
import { useEscapeKey } from '../../hooks/useEscapeKey.ts';
import { useBodyScrollLock } from '../../hooks/useBodyScrollLock.ts';

type ModerationText = Dict['ghost']['moderation'];

export function moderationErrorMessage(error: unknown, t: ModerationText): string {
  if (!(error instanceof AdminGatewayError)) return t.error;
  switch (error.code) {
    case 'CANNOT_TARGET_SELF':
      return t.cannotSelf;
    case 'CANNOT_TARGET_ADMIN':
      return t.cannotAdmin;
    case 'NOTE_TOO_LONG':
      return t.noteTooLong;
    case 'REASON_REQUIRED':
      return t.reasonRequired;
    case 'WORKSPACE_NOT_FOUND':
      return t.workspaceNotFound;
    case 'LIST_FULL':
      return t.listFull;
    default:
      return t.error;
  }
}

/** lock: chọn lý do + ghi chú tùy chọn. unlock: ghi lý do mở lại, bắt buộc. */
export type ModerationDialogAction =
  | { mode: 'lock'; onConfirm: (input: { reason: ModerationReason; note: string }) => Promise<void> }
  | { mode: 'unlock'; onConfirm: (note: string) => Promise<void> };

export type ModerationDialogProps = ModerationDialogAction & {
  lang: Lang;
  title: string;
  message?: string;
  warning?: string;
  onClose: () => void;
};

const fieldClass =
  'w-full px-2.5 rounded-xl border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-sky-500/25';

/** Hộp xác nhận khi khóa hoặc mở khóa trong /ghost (tính năng G). */
export const ModerationDialog: React.FC<ModerationDialogProps> = (props) => {
  const { lang, mode, title, message, warning, onClose } = props;
  const t = useDict(lang).ghost.moderation;
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorText, setErrorText] = useState('');
  useBodyScrollLock(true);
  useEscapeKey(!submitting, onClose);

  const canSubmit =
    !submitting && (mode === 'lock' ? isModerationReason(reason) : note.trim().length >= UNLOCK_NOTE_MIN);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    setSubmitting(true);
    setErrorText('');
    try {
      const trimmed = note.trim();
      if (props.mode === 'unlock') await props.onConfirm(trimmed);
      else if (isModerationReason(reason)) await props.onConfirm({ reason, note: trimmed });
    } catch (error) {
      setErrorText(moderationErrorMessage(error, t));
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="moderation-dialog-title"
        onSubmit={submit}
        className="w-full max-w-md bg-white rounded-2xl shadow-xl p-5 space-y-3"
      >
        <div className="flex items-start justify-between gap-3">
          <h2 id="moderation-dialog-title" className="text-sm font-bold text-slate-900">
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            aria-label={t.cancel}
            className="h-7 w-7 rounded-lg hover:bg-slate-100 inline-flex items-center justify-center text-slate-500"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {message && <p className="text-xs text-slate-700">{message}</p>}
        {warning && (
          <p className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2 flex gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{warning}</span>
          </p>
        )}

        {mode === 'lock' ? (
          <>
            <label className="block space-y-1">
              <span className="text-[11px] font-semibold text-slate-600">{t.reasonLabel}</span>
              <select value={reason} onChange={(e) => setReason(e.target.value)} className={`${fieldClass} h-9 bg-white`}>
                <option value="">{t.reasonPick}</option>
                {MODERATION_REASONS.map((r) => (
                  <option key={r} value={r}>
                    {t.reasons[r]}
                  </option>
                ))}
              </select>
            </label>
            <label className="block space-y-1">
              <span className="text-[11px] font-semibold text-slate-600">{t.noteLabel}</span>
              <textarea
                rows={2}
                value={note}
                maxLength={MODERATION_NOTE_MAX}
                onChange={(e) => setNote(e.target.value)}
                className={`${fieldClass} py-2`}
              />
            </label>
          </>
        ) : (
          <label className="block space-y-1">
            <span className="text-[11px] font-semibold text-slate-600">{t.unlockNoteLabel}</span>
            <input
              type="text"
              value={note}
              maxLength={MODERATION_NOTE_MAX}
              onChange={(e) => setNote(e.target.value)}
              placeholder={t.unlockNotePlaceholder}
              className={`${fieldClass} h-9`}
            />
          </label>
        )}

        {errorText && (
          <p role="alert" className="text-xs text-rose-800 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">
            {errorText}
          </p>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="h-9 px-4 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700"
          >
            {t.cancel}
          </button>
          <button
            type="submit"
            disabled={!canSubmit}
            className={`h-9 px-4 rounded-xl text-white text-xs font-semibold shadow-xs disabled:opacity-50 ${
              mode === 'lock' ? 'bg-rose-600 hover:bg-rose-700' : 'bg-brand hover:bg-brand-hover'
            }`}
          >
            {submitting ? t.working : mode === 'lock' ? t.confirmLock : t.confirmUnlock}
          </button>
        </div>
      </form>
    </div>
  );
};
