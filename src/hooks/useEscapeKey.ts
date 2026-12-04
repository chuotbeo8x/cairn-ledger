import { useEffect, useRef } from 'react';

type EscapeHandlerRef = { current: () => void };

const escapeStack: EscapeHandlerRef[] = [];

function handleGlobalEscape(e: KeyboardEvent): void {
  if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return;
  const topHandler = escapeStack[escapeStack.length - 1];
  if (!topHandler) return;
  e.preventDefault();
  topHandler.current();
}

function detachIfEmpty(): void {
  if (typeof window !== 'undefined' && escapeStack.length === 0) {
    window.removeEventListener('keydown', handleGlobalEscape);
  }
}

/**
 * Registers an Escape-key close callback in a LIFO stack so nested modals or
 * drawers dismiss one layer at a time (topmost first).
 */
export function useEscapeKey(enabled: boolean, onEscape: () => void): void {
  const handlerRef = useRef<() => void>(onEscape);
  useEffect(() => {
    handlerRef.current = onEscape;
  });

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;
    if (escapeStack.length === 0) {
      window.addEventListener('keydown', handleGlobalEscape);
    }
    escapeStack.push(handlerRef);
    return () => {
      const idx = escapeStack.lastIndexOf(handlerRef);
      if (idx !== -1) {
        escapeStack.splice(idx, 1);
      }
      detachIfEmpty();
    };
  }, [enabled]);
}
