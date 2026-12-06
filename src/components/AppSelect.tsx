import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Search, X } from 'lucide-react';
import { normalizeSearchText } from '../core/searchText.ts';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock.ts';
import { useEscapeKey } from '../hooks/useEscapeKey.ts';
import {
  getBottomSheetPanelMaxHeight,
  useVisualViewport,
} from '../hooks/useVisualViewport.ts';

export interface AppSelectOption {
  value: string;
  label: string;
  hint?: string;
  disabled?: boolean;
}

interface AppSelectProps {
  value: string;
  onChange: (value: string) => void;
  options: AppSelectOption[];
  placeholder?: string;
  disabled?: boolean;
  searchable?: boolean;
  searchPlaceholder?: string;
  className?: string;
  emptyText?: string;
  ariaLabel?: string;
  leadingIcon?: React.ReactNode;
}

export const AppSelect: React.FC<AppSelectProps> = ({
  value,
  onChange,
  options,
  placeholder = 'Chọn...',
  disabled = false,
  searchable,
  searchPlaceholder = 'Tìm nhanh...',
  className = '',
  emptyText = 'Không có lựa chọn phù hợp',
  ariaLabel,
  leadingIcon,
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlightIndex, setHighlightIndex] = useState(0);
  const [menuStyle, setMenuStyle] = useState<React.CSSProperties>({});
  const [listMaxHeight, setListMaxHeight] = useState<number>(240);
  const [isNarrowViewport, setIsNarrowViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 640 : false,
  );

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);

  const selectedOption = useMemo(
    () => options.find((opt) => opt.value === value),
    [options, value],
  );

  const showSearch = searchable ?? options.length >= 10;
  const useMobileSheet = showSearch && isNarrowViewport;

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncNarrow = () => setIsNarrowViewport(window.innerWidth < 640);
    syncNarrow();
    window.addEventListener('resize', syncNarrow);
    return () => window.removeEventListener('resize', syncNarrow);
  }, []);

  const closeMenu = useCallback((restoreFocus = false) => {
    setOpen(false);
    if (restoreFocus) {
      triggerRef.current?.focus();
    }
  }, []);

  useBodyScrollLock(open && useMobileSheet);
  useEscapeKey(open, () => closeMenu(true));
  const vp = useVisualViewport(open && useMobileSheet);

  const filteredOptions = useMemo(() => {
    const q = normalizeSearchText(query);
    if (!q) return options;
    return options.filter(
      (opt) =>
        normalizeSearchText(opt.label).includes(q) ||
        (opt.hint ? normalizeSearchText(opt.hint).includes(q) : false),
    );
  }, [options, query]);

  const updatePosition = useCallback(() => {
    const el = triggerRef.current;
    if (!el || typeof window === 'undefined') return;
    const rect = el.getBoundingClientRect();
    const vv = window.visualViewport;
    const innerH = window.innerHeight || 0;
    const innerW = window.innerWidth || 0;
    const vvHeight = Math.round(vv?.height || innerH);
    const vvTop = Math.max(0, Math.round(vv?.offsetTop || 0));
    const vvWidth = Math.round(vv?.width || innerW);
    const vvLeft = Math.max(0, Math.round(vv?.offsetLeft || 0));

    const estimatedH = Math.min(280, options.length * 36 + (showSearch ? 48 : 16));
    const spaceBelow = vvTop + vvHeight - rect.bottom - 12;
    const spaceAbove = rect.top - vvTop - 12;
    const openUpward = spaceBelow < estimatedH && spaceAbove > spaceBelow;

    const width = Math.max(rect.width, 160);
    const minLeft = vvLeft + 8;
    const maxLeft = Math.max(minLeft, vvLeft + vvWidth - width - 8);
    const left = Math.min(Math.max(minLeft, rect.left), maxLeft);

    const availableSpace = Math.max(120, openUpward ? spaceAbove : spaceBelow);
    setListMaxHeight(Math.max(110, Math.min(240, availableSpace - (showSearch ? 52 : 16))));

    const keyboardBottomFloor = Math.max(8, innerH - (vvTop + vvHeight) + 8);

    if (openUpward) {
      setMenuStyle({
        position: 'fixed',
        left,
        bottom: Math.max(keyboardBottomFloor, innerH - rect.top + 6),
        minWidth: rect.width,
        maxWidth: Math.min(360, Math.max(180, vvWidth - 16)),
      });
    } else {
      setMenuStyle({
        position: 'fixed',
        left,
        top: Math.min(
          Math.max(vvTop + 8, rect.bottom + 6),
          Math.max(vvTop + 8, vvTop + vvHeight - 140),
        ),
        minWidth: rect.width,
        maxWidth: Math.min(360, Math.max(180, vvWidth - 16)),
      });
    }
  }, [options.length, showSearch]);

  const initialSelectionRef = useRef({ options, value });
  useEffect(() => {
    initialSelectionRef.current = { options, value };
  });

  useEffect(() => {
    if (!open) {
      setQuery('');
      return;
    }
    if (typeof window !== 'undefined') {
      setIsNarrowViewport(window.innerWidth < 640);
    }
    const { options: currentOptions, value: currentValue } = initialSelectionRef.current;
    const selectedIdx = Math.max(
      0,
      currentOptions.findIndex((o) => o.value === currentValue && !o.disabled),
    );
    setHighlightIndex(selectedIdx);

    if (showSearch && !useMobileSheet) {
      requestAnimationFrame(() => searchRef.current?.focus());
    }
  }, [open, showSearch, useMobileSheet]);

  useEffect(() => {
    if (!open) return;

    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setHighlightIndex((i) => Math.max(0, Math.min(filteredOptions.length - 1, i + 1)));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setHighlightIndex((i) => Math.max(0, i - 1));
      } else if (e.key === 'Enter') {
        const opt = filteredOptions[highlightIndex];
        if (opt && !opt.disabled) {
          e.preventDefault();
          onChange(opt.value);
          closeMenu(false);
        }
      }
    };

    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('keydown', handleKey);
    };
  }, [open, filteredOptions, highlightIndex, onChange, closeMenu]);

  useEffect(() => {
    if (!open || useMobileSheet) return;
    updatePosition();

    const handleOutside = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node | null;
      if (
        target &&
        !triggerRef.current?.contains(target) &&
        !menuRef.current?.contains(target)
      ) {
        setOpen(false);
      }
    };

    const handleReposition = (e?: Event) => {
      if (e?.type === 'scroll' && e.target instanceof Node && menuRef.current?.contains(e.target)) {
        return;
      }
      updatePosition();
    };

    const vv = window.visualViewport;
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside);
    window.addEventListener('resize', handleReposition);
    window.addEventListener('scroll', handleReposition, true);
    vv?.addEventListener('resize', handleReposition);
    vv?.addEventListener('scroll', handleReposition);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
      window.removeEventListener('resize', handleReposition);
      window.removeEventListener('scroll', handleReposition, true);
      vv?.removeEventListener('resize', handleReposition);
      vv?.removeEventListener('scroll', handleReposition);
    };
  }, [open, useMobileSheet, updatePosition]);

  const sheetMaxHeight = useMobileSheet ? getBottomSheetPanelMaxHeight(vp, 16) : undefined;
  const mobileSheetStyle: React.CSSProperties = {
    ...(vp.keyboardInset > 0 ? { bottom: `${vp.keyboardInset}px` } : {}),
    ...(sheetMaxHeight ? { height: sheetMaxHeight, maxHeight: sheetMaxHeight } : {}),
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        onClick={() => !disabled && setOpen((v) => !v)}
        className={`h-10 rounded-xl border border-slate-200 bg-white px-3 text-xs font-medium text-slate-800 inline-flex items-center justify-between gap-2 text-left transition-all hover:border-slate-300 focus:outline-none focus:ring-2 focus:ring-brand/25 focus:border-brand disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed ${
          open ? 'border-brand ring-2 ring-brand/20' : ''
        } ${className}`}
      >
        <span className="inline-flex items-center gap-1.5 min-w-0">
          {leadingIcon && <span className="shrink-0 inline-flex items-center">{leadingIcon}</span>}
          <span className={`truncate ${selectedOption ? 'text-slate-900' : 'text-slate-400'}`}>
            {selectedOption ? selectedOption.label : placeholder}
          </span>
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform duration-150 ${
            open ? 'rotate-180 text-brand' : ''
          }`}
        />
      </button>

      {open &&
        typeof document !== 'undefined' &&
        useMobileSheet &&
        createPortal(
          <>
            <div
              aria-hidden="true"
              onClick={() => closeMenu(false)}
              className="fixed inset-0 z-[140] bg-slate-950/45 animate-fade-in"
            />
            <div
              ref={menuRef}
              role="dialog"
              aria-modal="true"
              aria-label={ariaLabel || placeholder}
              style={mobileSheetStyle}
              className="fixed inset-x-0 bottom-0 z-[140] w-full bg-white rounded-t-3xl border-t border-slate-200 shadow-2xl max-h-[82dvh] flex flex-col overflow-hidden animate-sheet-in"
            >
              {/* Drag handle + Header */}
              <div className="pt-2.5 pb-3 px-4 border-b border-slate-100 shrink-0">
                <div className="w-10 h-1 rounded-full bg-slate-200 mx-auto mb-2.5" />
                <div className="flex items-center justify-between gap-2">
                  <div className="text-sm font-bold text-slate-900 truncate">
                    {ariaLabel || placeholder}
                  </div>
                  <button
                    type="button"
                    onClick={() => closeMenu(false)}
                    aria-label="Đóng"
                    className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200/80 flex items-center justify-center text-slate-500 shrink-0 transition-colors"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Pinned Search Bar */}
              <div className="px-4 pt-3 pb-2 border-b border-slate-100/80 bg-white shrink-0">
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    ref={searchRef}
                    type="text"
                    enterKeyHint="search"
                    autoComplete="off"
                    autoCorrect="off"
                    spellCheck={false}
                    value={query}
                    onFocus={() => vp.scheduleSync()}
                    onBlur={() => vp.scheduleSync()}
                    onChange={(e) => {
                      setQuery(e.target.value);
                      setHighlightIndex(0);
                    }}
                    placeholder={searchPlaceholder}
                    className="w-full h-10 pl-9 pr-9 rounded-xl bg-slate-50 border border-slate-200/90 text-xs font-medium text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand/25 focus:border-brand"
                  />
                  {query && (
                    <button
                      type="button"
                      onClick={() => {
                        setQuery('');
                        setHighlightIndex(0);
                        searchRef.current?.focus();
                      }}
                      aria-label="Xóa tìm kiếm"
                      className="absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 inline-flex items-center justify-center"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* Scrollable Options List */}
              <div
                role="listbox"
                aria-label={ariaLabel || placeholder}
                className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-2 pb-[max(1rem,env(safe-area-inset-bottom))] space-y-0.5"
              >
                {filteredOptions.length === 0 ? (
                  <div className="px-3 py-6 text-center text-xs text-slate-400">{emptyText}</div>
                ) : (
                  filteredOptions.map((opt, idx) => {
                    const isSelected = opt.value === value;
                    const isHighlighted = idx === highlightIndex;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        disabled={opt.disabled}
                        onMouseEnter={() => setHighlightIndex(idx)}
                        onClick={() => {
                          if (opt.disabled) return;
                          onChange(opt.value);
                          closeMenu(false);
                        }}
                        className={`w-full min-h-[44px] px-3 py-2 rounded-xl text-xs flex items-center justify-between gap-2 text-left transition-colors ${
                          opt.disabled
                            ? 'text-slate-300 cursor-not-allowed'
                            : isSelected
                              ? 'bg-brand/10 text-brand font-semibold'
                              : isHighlighted
                                ? 'bg-slate-100 text-slate-900'
                                : 'text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="truncate">{opt.label}</div>
                          {opt.hint && (
                            <div className="text-[11px] text-slate-400 truncate mt-0.5">{opt.hint}</div>
                          )}
                        </div>
                        {isSelected && <Check className="w-4 h-4 text-brand shrink-0" />}
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          </>,
          document.body,
        )}

      {open &&
        typeof document !== 'undefined' &&
        !useMobileSheet &&
        createPortal(
          <div
            ref={menuRef}
            role="listbox"
            style={menuStyle}
            className="z-[140] rounded-2xl border border-slate-200/90 bg-white shadow-xl shadow-slate-900/10 py-1.5 overflow-hidden animate-in fade-in zoom-in-95 duration-100"
          >
            {showSearch && (
              <div className="px-2 pb-1.5 pt-0.5 border-b border-slate-100">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    ref={searchRef}
                    type="text"
                    enterKeyHint="search"
                    autoComplete="off"
                    autoCorrect="off"
                    spellCheck={false}
                    value={query}
                    onChange={(e) => {
                      setQuery(e.target.value);
                      setHighlightIndex(0);
                    }}
                    placeholder={searchPlaceholder}
                    className="w-full h-8 pl-8 pr-7 rounded-lg bg-slate-50 border border-slate-200/80 text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-brand"
                  />
                  {query && (
                    <button
                      type="button"
                      onClick={() => {
                        setQuery('');
                        setHighlightIndex(0);
                        searchRef.current?.focus();
                      }}
                      aria-label="Xóa tìm kiếm"
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 w-5 h-5 rounded text-slate-400 hover:text-slate-600 inline-flex items-center justify-center"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </div>
            )}

            <div style={{ maxHeight: listMaxHeight }} className="overflow-y-auto overscroll-contain py-0.5">
              {filteredOptions.length === 0 ? (
                <div className="px-3 py-3 text-center text-xs text-slate-400">{emptyText}</div>
              ) : (
                filteredOptions.map((opt, idx) => {
                  const isSelected = opt.value === value;
                  const isHighlighted = idx === highlightIndex;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      disabled={opt.disabled}
                      onMouseEnter={() => setHighlightIndex(idx)}
                      onClick={() => {
                        if (opt.disabled) return;
                        onChange(opt.value);
                        closeMenu(false);
                      }}
                      className={`w-[calc(100%-8px)] mx-1 px-2.5 py-2 rounded-xl text-xs flex items-center justify-between gap-2 text-left transition-colors ${
                        opt.disabled
                          ? 'text-slate-300 cursor-not-allowed'
                          : isSelected
                            ? 'bg-brand/10 text-brand font-semibold'
                            : isHighlighted
                              ? 'bg-slate-100 text-slate-900'
                              : 'text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="truncate">{opt.label}</div>
                        {opt.hint && (
                          <div className="text-[11px] text-slate-400 truncate mt-0.5">{opt.hint}</div>
                        )}
                      </div>
                      {isSelected && <Check className="w-3.5 h-3.5 text-brand shrink-0" />}
                    </button>
                  );
                })
              )}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
};
