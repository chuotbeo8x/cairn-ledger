import { useEffect } from 'react';

let activeLockCount = 0;

interface SavedBodyLockStyles {
  htmlOverflow: string;
  htmlOverscroll: string;
  bodyOverflow: string;
  bodyOverscroll: string;
  bodyPaddingRight: string;
}

let savedStyles: SavedBodyLockStyles | null = null;

function isScrollableAncestor(target: EventTarget | null): boolean {
  let el = target instanceof HTMLElement ? target : null;
  while (el && el !== document.body && el !== document.documentElement) {
    if (el.tagName === 'TEXTAREA' && el.scrollHeight > el.clientHeight) {
      return true;
    }
    const style = window.getComputedStyle(el);
    const oy = style.overflowY;
    if ((oy === 'auto' || oy === 'scroll') && el.scrollHeight > el.clientHeight) {
      return true;
    }
    el = el.parentElement;
  }
  return false;
}

function handleLockedTouchMove(e: TouchEvent): void {
  if (e.touches.length > 1) return;
  if (isScrollableAncestor(e.target)) return;
  if (e.cancelable) {
    e.preventDefault();
  }
}

function acquireScrollLock(): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  activeLockCount += 1;
  if (activeLockCount > 1) return;

  const html = document.documentElement;
  const body = document.body;

  savedStyles = {
    htmlOverflow: html.style.overflow,
    htmlOverscroll: html.style.overscrollBehavior,
    bodyOverflow: body.style.overflow,
    bodyOverscroll: body.style.overscrollBehavior,
    bodyPaddingRight: body.style.paddingRight,
  };

  const scrollbarWidth = window.innerWidth - html.clientWidth;
  if (scrollbarWidth > 0) {
    const currentPad = parseFloat(window.getComputedStyle(body).paddingRight) || 0;
    body.style.paddingRight = `${currentPad + scrollbarWidth}px`;
  }

  html.style.overflow = 'hidden';
  html.style.overscrollBehavior = 'none';
  body.style.overflow = 'hidden';
  body.style.overscrollBehavior = 'none';

  document.addEventListener('touchmove', handleLockedTouchMove, { passive: false });
}

function releaseScrollLock(): void {
  if (typeof document === 'undefined') return;
  if (activeLockCount <= 0) {
    activeLockCount = 0;
    return;
  }
  activeLockCount -= 1;
  if (activeLockCount > 0) return;

  const html = document.documentElement;
  const body = document.body;

  if (savedStyles) {
    html.style.overflow = savedStyles.htmlOverflow;
    html.style.overscrollBehavior = savedStyles.htmlOverscroll;
    body.style.overflow = savedStyles.bodyOverflow;
    body.style.overscrollBehavior = savedStyles.bodyOverscroll;
    body.style.paddingRight = savedStyles.bodyPaddingRight;
    savedStyles = null;
  }

  document.removeEventListener('touchmove', handleLockedTouchMove);
}

/**
 * Locks background document/body scrolling while any modal or bottom sheet is open.
 * Reference-counted so nested/overlapping modals safely preserve the lock until all close.
 */
export function useBodyScrollLock(locked: boolean): void {
  useEffect(() => {
    if (!locked) return;
    acquireScrollLock();
    return () => {
      releaseScrollLock();
    };
  }, [locked]);
}
