import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';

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

  return (
    <AnimatePresence>
      {toast && (
        <motion.div
          key={toast}
          initial={{ opacity: 0, y: 12, scale: 0.97 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 8, scale: 0.97 }}
          transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
          className="fixed bottom-20 lg:bottom-6 right-4 lg:right-6 z-50 max-w-sm bg-slate-900/96 text-white text-xs font-medium px-4 py-3 rounded-2xl shadow-xl border border-slate-700/80 will-change-transform transform-gpu"
        >
          {toast}
        </motion.div>
      )}
    </AnimatePresence>
  );
};
