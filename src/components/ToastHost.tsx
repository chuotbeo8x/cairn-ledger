import React, { useEffect, useState } from 'react';

type ToastListener = (msg: string) => void;
const listeners = new Set<ToastListener>();

/**
 * Emit a global feedback toast without causing App-level state updates or view tree re-renders.
 */
export function emitToast(msg: string): void {
  for (const listener of listeners) {
    listener(msg);
  }
}

export const ToastHost: React.FC = () => {
  const [toast, setToast] = useState('');

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const handleToast: ToastListener = (msg) => {
      setToast(msg);
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        setToast((prev) => (prev === msg ? '' : prev));
        timer = null;
      }, 3600);
    };
    listeners.add(handleToast);
    return () => {
      listeners.delete(handleToast);
      if (timer) clearTimeout(timer);
    };
  }, []);

  if (!toast) return null;

  return (
    <div
      key={toast}
      role="status"
      aria-live="polite"
      className="fixed bottom-20 lg:bottom-6 right-4 lg:right-6 z-50 max-w-sm bg-slate-900/96 text-white text-xs font-medium px-4 py-3 rounded-2xl shadow-xl border border-slate-700/80 animate-view-in"
    >
      {toast}
    </div>
  );
};
