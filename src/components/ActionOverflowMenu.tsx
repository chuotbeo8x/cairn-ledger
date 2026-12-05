import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { MoreHorizontal } from 'lucide-react';

export interface OverflowMenuItem {
  id: string;
  label: string;
  icon: React.ReactNode;
  onClick: () => void;
  tone?: 'default' | 'amber' | 'danger';
  disabled?: boolean;
  dividerBefore?: boolean;
}

interface ActionOverflowMenuProps {
  items: OverflowMenuItem[];
  ariaLabel: string;
  disabled?: boolean;
  className?: string;
  triggerClassName?: string;
}

export const ActionOverflowMenu: React.FC<ActionOverflowMenuProps> = ({
  items,
  ariaLabel,
  disabled = false,
  className = '',
  triggerClassName,
}) => {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{
    top: number;
    left: number;
    placement: 'bottom' | 'top';
  } | null>(null);

  const updatePosition = React.useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const menuWidth = menuRef.current?.offsetWidth || 224;
    const menuHeight = menuRef.current?.offsetHeight || Math.min(320, items.length * 40 + 16);
    const gap = 6;

    const spaceBelow = window.innerHeight - rect.bottom;
    const placement: 'bottom' | 'top' =
      spaceBelow < menuHeight + gap + 12 && rect.top > menuHeight + gap + 12 ? 'top' : 'bottom';

    const top = placement === 'bottom' ? rect.bottom + gap : rect.top - gap;
    const rawLeft = rect.right - menuWidth;
    const left = Math.max(8, Math.min(window.innerWidth - menuWidth - 8, rawLeft));
    setCoords({ top, left, placement });
  }, [items.length]);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node | null;
      if (
        (triggerRef.current && triggerRef.current.contains(target)) ||
        (menuRef.current && menuRef.current.contains(target))
      ) {
        return;
      }
      setOpen(false);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    const handleScrollOrResize = () => setOpen(false);

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown, { passive: true });
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('scroll', handleScrollOrResize, true);
    window.addEventListener('resize', handleScrollOrResize);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('scroll', handleScrollOrResize, true);
      window.removeEventListener('resize', handleScrollOrResize);
    };
  }, [open]);

  if (items.length === 0) return null;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((prev) => !prev);
        }}
        className={
          triggerClassName
            ? `${triggerClassName} ${className}`.trim()
            : `h-9 w-9 sm:h-[34px] sm:w-[34px] rounded-xl sm:rounded-lg border inline-flex items-center justify-center transition-colors disabled:opacity-45 shrink-0 ${
                open
                  ? 'border-brand/40 bg-brand/5 text-brand'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100 hover:text-slate-900 hover:border-slate-300'
              } ${className}`
        }
      >
        <MoreHorizontal className="w-4 h-4" />
      </button>

      {open &&
        coords &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            aria-label={ariaLabel}
            style={{
              position: 'fixed',
              top: coords.top,
              left: coords.left,
              transform: coords.placement === 'top' ? 'translateY(-100%)' : 'none',
            }}
            className="z-[100] w-56 rounded-xl border border-slate-200/95 bg-white py-1.5 shadow-xl shadow-slate-900/12"
          >
            {items.map((item) => {
              const toneClass =
                item.tone === 'danger'
                  ? 'text-red-600 hover:bg-red-50'
                  : item.tone === 'amber'
                    ? 'text-amber-800 hover:bg-amber-50'
                    : 'text-slate-700 hover:bg-slate-50 hover:text-slate-950';
              return (
                <React.Fragment key={item.id}>
                  {item.dividerBefore && <div className="my-1 border-t border-slate-100" role="separator" />}
                  <button
                    type="button"
                    role="menuitem"
                    disabled={item.disabled}
                    onClick={(e) => {
                      e.stopPropagation();
                      setOpen(false);
                      item.onClick();
                    }}
                    className={`w-full px-3 py-2 text-left text-xs font-medium inline-flex items-center gap-2.5 transition-colors disabled:opacity-40 ${toneClass}`}
                  >
                    <span className="shrink-0 opacity-85">{item.icon}</span>
                    <span className="truncate">{item.label}</span>
                  </button>
                </React.Fragment>
              );
            })}
          </div>,
          document.body,
        )}
    </>
  );
};
