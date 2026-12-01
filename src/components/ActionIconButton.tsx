import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

export type ActionIconTone =
  | 'default'
  | 'brand'
  | 'emerald'
  | 'amber'
  | 'rose'
  | 'solid-emerald'
  | 'solid-brand';

interface ActionIconButtonProps {
  icon: React.ReactNode;
  tooltip: string;
  onClick: (e: React.MouseEvent<HTMLButtonElement>) => void;
  disabled?: boolean;
  tone?: ActionIconTone;
  mobileLabel?: string;
  className?: string;
}

const TONE_CLASSES: Record<ActionIconTone, string> = {
  default:
    'border-slate-200 bg-white text-slate-600 hover:text-slate-950 hover:bg-slate-50 hover:border-slate-300',
  brand:
    'border-sky-200 bg-sky-50/90 text-brand hover:bg-sky-100 hover:border-sky-300',
  emerald:
    'border-emerald-200 bg-emerald-50/90 text-emerald-700 hover:bg-emerald-100 hover:border-emerald-300',
  amber:
    'border-slate-200 bg-white text-slate-600 hover:text-amber-700 hover:bg-amber-50 hover:border-amber-200',
  rose:
    'border-rose-200 bg-white text-rose-700 hover:bg-rose-50 hover:border-rose-300',
  'solid-emerald':
    'border-emerald-700 bg-emerald-700 text-white hover:bg-emerald-800',
  'solid-brand':
    'border-brand bg-brand text-white hover:bg-brand-hover',
};

export const ActionIconButton: React.FC<ActionIconButtonProps> = ({
  icon,
  tooltip,
  onClick,
  disabled = false,
  tone = 'default',
  mobileLabel,
  className = '',
}) => {
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const [visible, setVisible] = useState(false);
  const [coords, setCoords] = useState<{ left: number; top: number; placement: 'top' | 'bottom' }>({
    left: 0,
    top: 0,
    placement: 'top',
  });

  const showTooltip = () => {
    const el = btnRef.current;
    if (!el || typeof window === 'undefined') return;
    const rect = el.getBoundingClientRect();
    const viewportW = window.innerWidth;
    const placement: 'top' | 'bottom' = rect.top < 48 ? 'bottom' : 'top';
    const centerX = rect.left + rect.width / 2;
    const clampedLeft = Math.min(Math.max(16, centerX), viewportW - 16);
    setCoords({
      left: clampedLeft,
      top: placement === 'top' ? rect.top - 8 : rect.bottom + 8,
      placement,
    });
    setVisible(true);
  };

  useEffect(() => {
    if (!visible) return;
    const hide = () => setVisible(false);
    window.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);
    return () => {
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('resize', hide);
    };
  }, [visible]);

  const sizeClass = mobileLabel
    ? 'min-h-[40px] px-3 sm:min-h-[34px] sm:h-[34px] sm:w-[34px] sm:px-0 rounded-xl sm:rounded-lg'
    : 'h-8 w-8 rounded-lg';

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        disabled={disabled}
        aria-label={tooltip}
        onMouseEnter={showTooltip}
        onMouseLeave={() => setVisible(false)}
        onFocus={showTooltip}
        onBlur={() => setVisible(false)}
        onClick={(e) => {
          setVisible(false);
          onClick(e);
        }}
        className={`inline-flex items-center justify-center gap-1.5 border text-xs font-semibold transition-colors disabled:opacity-45 disabled:cursor-not-allowed shrink-0 ${sizeClass} ${TONE_CLASSES[tone]} ${className}`}
      >
        <span className="shrink-0 inline-flex items-center justify-center">{icon}</span>
        {mobileLabel && <span className="sm:hidden">{mobileLabel}</span>}
      </button>

      {visible &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="tooltip"
            style={{
              position: 'fixed',
              left: coords.left,
              top: coords.top,
              transform:
                coords.placement === 'top'
                  ? 'translate(-50%, -100%)'
                  : 'translate(-50%, 0)',
            }}
            className="z-[200] pointer-events-none max-w-[260px] rounded-lg bg-slate-900/95 px-2.5 py-1.5 text-[11px] font-medium leading-snug text-white shadow-lg whitespace-nowrap"
          >
            {tooltip}
          </div>,
          document.body,
        )}
    </>
  );
};
