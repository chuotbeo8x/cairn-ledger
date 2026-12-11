import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import type { Lang } from '../types/ledger.ts';
import { useDict } from '../i18n/translations.ts';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock.ts';
import { useEscapeKey } from '../hooks/useEscapeKey.ts';

export interface ConfirmRequest {
  message: string;
  lang: Lang;
  /** Chữ trên nút đồng ý; bỏ trống thì dùng "Xác nhận". */
  confirmLabel?: string;
}

interface PendingConfirm extends ConfirmRequest {
  resolve: (ok: boolean) => void;
}

type ConfirmListener = (request: PendingConfirm) => void;
const listeners: ConfirmListener[] = [];

/**
 * Hỏi lại người dùng bằng hộp xác nhận của app (thay cho window.confirm của trình duyệt).
 * Trả về true khi bấm đồng ý, false khi bấm Hủy, bấm ra ngoài hoặc nhấn Esc.
 * Khi chưa có ConfirmHost nào trên màn hình thì coi như không đồng ý.
 */
export function askConfirm(request: ConfirmRequest): Promise<boolean> {
  // Chỉ hộp gắn sau cùng trả lời, để màn hình có hai ConfirmHost không hiện hai hộp.
  const listener = listeners[listeners.length - 1];
  if (!listener) return Promise.resolve(false);
  return new Promise<boolean>((resolve) => listener({ ...request, resolve }));
}

const ConfirmDialog: React.FC<{ request: PendingConfirm; onAnswer: (ok: boolean) => void }> = ({
  request,
  onAnswer,
}) => {
  const t = useDict(request.lang).common;
  const confirmButtonRef = useRef<HTMLButtonElement>(null);
  useBodyScrollLock(true);
  useEscapeKey(true, () => onAnswer(false));

  useEffect(() => {
    confirmButtonRef.current?.focus();
  }, []);

  return (
    <div
      className="fixed inset-0 z-[150] flex items-center justify-center bg-slate-950/45 p-4 animate-fade-in"
      onClick={(e) => {
        if (e.target === e.currentTarget) onAnswer(false);
      }}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-describedby="confirm-dialog-message"
        className="w-full max-w-sm bg-white rounded-2xl shadow-xl p-5 space-y-4"
      >
        <div className="flex gap-3">
          <span className="h-9 w-9 shrink-0 rounded-xl bg-amber-50 border border-amber-200 text-amber-700 inline-flex items-center justify-center">
            <AlertTriangle className="w-4 h-4" />
          </span>
          <p id="confirm-dialog-message" className="text-sm text-slate-800 leading-relaxed">
            {request.message}
          </p>
        </div>
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={() => onAnswer(false)}
            className="min-h-[40px] px-4 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            {t.cancel}
          </button>
          <button
            ref={confirmButtonRef}
            type="button"
            onClick={() => onAnswer(true)}
            className="min-h-[40px] px-4 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800"
          >
            {request.confirmLabel ?? t.confirm}
          </button>
        </div>
      </div>
    </div>
  );
};

/** Gắn một lần ở gốc màn hình, cạnh ToastHost. */
export const ConfirmHost: React.FC = () => {
  const [pending, setPending] = useState<PendingConfirm | null>(null);
  const pendingRef = useRef<PendingConfirm | null>(null);

  useEffect(() => {
    const listener: ConfirmListener = (request) => {
      // Câu hỏi mới thay câu cũ: câu cũ coi như bấm Hủy.
      pendingRef.current?.resolve(false);
      pendingRef.current = request;
      setPending(request);
    };
    listeners.push(listener);
    return () => {
      const idx = listeners.lastIndexOf(listener);
      if (idx !== -1) listeners.splice(idx, 1);
      pendingRef.current?.resolve(false);
      pendingRef.current = null;
    };
  }, []);

  if (!pending) return null;

  return (
    <ConfirmDialog
      request={pending}
      onAnswer={(ok) => {
        pending.resolve(ok);
        pendingRef.current = null;
        setPending(null);
      }}
    />
  );
};
