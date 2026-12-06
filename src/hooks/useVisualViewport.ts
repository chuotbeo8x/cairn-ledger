import { CSSProperties, useCallback, useEffect, useRef, useState } from 'react';

export interface VisualViewportState {
  visibleHeight: number;
  visibleTop: number;
  visibleWidth: number;
  visibleLeft: number;
  keyboardInset: number;
  isKeyboardOpen: boolean;
  scheduleSync: () => void;
}

interface ViewportMetrics {
  visibleHeight: number;
  visibleTop: number;
  visibleWidth: number;
  visibleLeft: number;
  keyboardInset: number;
  isKeyboardOpen: boolean;
}

const NON_KEYBOARD_INPUT_TYPES = new Set([
  'checkbox',
  'radio',
  'range',
  'file',
  'color',
  'button',
  'submit',
  'reset',
  'hidden',
]);

function hasFocusedEditable(): boolean {
  if (typeof document === 'undefined') return false;
  const active = document.activeElement;
  if (!(active instanceof HTMLElement)) return false;
  if (active.tagName === 'TEXTAREA') return true;
  if (active.isContentEditable) return true;
  if (active.tagName === 'INPUT') {
    const input = active as HTMLInputElement;
    return !NON_KEYBOARD_INPUT_TYPES.has((input.type || 'text').toLowerCase());
  }
  return false;
}

function readDefaultMetrics(): ViewportMetrics {
  if (typeof window === 'undefined') {
    return {
      visibleHeight: 0,
      visibleTop: 0,
      visibleWidth: 0,
      visibleLeft: 0,
      keyboardInset: 0,
      isKeyboardOpen: false,
    };
  }
  const vv = window.visualViewport;
  return {
    visibleHeight: Math.round(vv?.height || window.innerHeight || 0),
    visibleTop: Math.max(0, Math.round(vv?.offsetTop || 0)),
    visibleWidth: Math.round(vv?.width || window.innerWidth || 0),
    visibleLeft: Math.max(0, Math.round(vv?.offsetLeft || 0)),
    keyboardInset: 0,
    isKeyboardOpen: false,
  };
}

/**
 * Tracks window.visualViewport geometry while an interactive overlay/sheet is active
 * so mobile bottom sheets and popovers stay cleanly above the on-screen keyboard
 * on Android Chrome (resizes-visual), iOS Safari, and Android WebView (adjustResize).
 */
export function useVisualViewport(active: boolean): VisualViewportState {
  const [metrics, setMetrics] = useState<ViewportMetrics>(() => readDefaultMetrics());
  const baselineRef = useRef({ width: 0, maxHeight: 0 });
  const timersRef = useRef<number[]>([]);

  const readMetrics = useCallback((): ViewportMetrics => {
    if (typeof window === 'undefined') return readDefaultMetrics();

    const innerH = window.innerHeight || 0;
    const innerW = window.innerWidth || 0;
    const vv = window.visualViewport;
    const scale = vv?.scale ?? 1;
    const isPinchZoomed = scale > 1.05;

    const visibleHeight = vv ? Math.round(vv.height) : innerH;
    const visibleTop = vv ? Math.max(0, Math.round(vv.offsetTop)) : 0;
    const visibleWidth = vv ? Math.round(vv.width) : innerW;
    const visibleLeft = vv ? Math.max(0, Math.round(vv.offsetLeft)) : 0;

    const rawInset = Math.round(innerH - (visibleHeight + visibleTop));
    const keyboardInset = !isPinchZoomed && rawInset > 40 ? rawInset : 0;

    if (
      baselineRef.current.maxHeight === 0 ||
      Math.abs(visibleWidth - baselineRef.current.width) > 40
    ) {
      baselineRef.current = {
        width: visibleWidth,
        maxHeight: Math.max(innerH, visibleHeight),
      };
    } else if (!isPinchZoomed) {
      const candidateMax = Math.max(innerH, visibleHeight);
      if (candidateMax > baselineRef.current.maxHeight) {
        baselineRef.current.maxHeight = candidateMax;
      }
    }

    const isTouchOrNarrow =
      innerW < 1024 ||
      (typeof window.matchMedia === 'function' &&
        window.matchMedia('(pointer: coarse)').matches);
    const layoutCompressed =
      !isPinchZoomed &&
      isTouchOrNarrow &&
      hasFocusedEditable() &&
      baselineRef.current.maxHeight > 0 &&
      baselineRef.current.maxHeight - visibleHeight > 120;

    const isKeyboardOpen = keyboardInset > 0 || layoutCompressed;

    return {
      visibleHeight,
      visibleTop,
      visibleWidth,
      visibleLeft,
      keyboardInset,
      isKeyboardOpen,
    };
  }, []);

  const sync = useCallback(() => {
    const next = readMetrics();
    setMetrics((prev) => {
      if (
        prev.visibleHeight === next.visibleHeight &&
        prev.visibleTop === next.visibleTop &&
        prev.visibleWidth === next.visibleWidth &&
        prev.visibleLeft === next.visibleLeft &&
        prev.keyboardInset === next.keyboardInset &&
        prev.isKeyboardOpen === next.isKeyboardOpen
      ) {
        return prev;
      }
      return next;
    });
  }, [readMetrics]);

  const clearTimers = useCallback(() => {
    if (typeof window === 'undefined') return;
    timersRef.current.forEach((id) => window.clearTimeout(id));
    timersRef.current = [];
  }, []);

  const scheduleSync = useCallback(() => {
    sync();
    if (typeof window === 'undefined') return;
    clearTimers();
    timersRef.current = [
      window.setTimeout(sync, 120),
      window.setTimeout(sync, 300),
      window.setTimeout(sync, 520),
    ];
  }, [clearTimers, sync]);

  useEffect(() => {
    if (!active || typeof window === 'undefined') {
      clearTimers();
      baselineRef.current = { width: 0, maxHeight: 0 };
      setMetrics(readDefaultMetrics());
      return;
    }

    sync();
    const vv = window.visualViewport;
    vv?.addEventListener('resize', sync);
    vv?.addEventListener('scroll', sync);
    window.addEventListener('resize', sync);
    document.addEventListener('focusin', scheduleSync);
    document.addEventListener('focusout', scheduleSync);

    return () => {
      vv?.removeEventListener('resize', sync);
      vv?.removeEventListener('scroll', sync);
      window.removeEventListener('resize', sync);
      document.removeEventListener('focusin', scheduleSync);
      document.removeEventListener('focusout', scheduleSync);
      clearTimers();
    };
  }, [active, clearTimers, scheduleSync, sync]);

  return {
    ...metrics,
    scheduleSync,
  };
}

/**
 * Returns padding offsets for a `fixed inset-0 flex items-end ...` backdrop/shell
 * so any anchored bottom sheet rises above the soft keyboard and clears visualViewport.offsetTop.
 */
export function getBottomSheetOverlayStyle(
  vp: Pick<VisualViewportState, 'keyboardInset' | 'visibleTop'>,
): CSSProperties | undefined {
  if (vp.keyboardInset <= 0 && vp.visibleTop <= 0) return undefined;
  return {
    ...(vp.keyboardInset > 0 ? { paddingBottom: `${vp.keyboardInset}px` } : {}),
    ...(vp.visibleTop > 0 ? { paddingTop: `${vp.visibleTop}px` } : {}),
  };
}

/**
 * Returns a constrained maxHeight fitting inside the currently visible viewport height
 * when the soft keyboard is open (accounting for iOS safe-area top inset or minimum top gap).
 */
export function getBottomSheetPanelMaxHeight(
  vp: Pick<VisualViewportState, 'isKeyboardOpen' | 'visibleHeight'>,
  topGapPx = 16,
): string | undefined {
  if (!vp.isKeyboardOpen || vp.visibleHeight <= 0) return undefined;
  return `calc(${Math.max(200, vp.visibleHeight)}px - max(${topGapPx}px, env(safe-area-inset-top)))`;
}
