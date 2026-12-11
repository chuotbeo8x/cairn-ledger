import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Users } from 'lucide-react';
import { Lang, SubGroup } from '../types/ledger.ts';
import { useEscapeKey } from '../hooks/useEscapeKey.ts';

function usePopoverMenu(minWidth: number) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; width: number }>({
    top: 0,
    left: 0,
    width: minWidth,
  });
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEscapeKey(open, () => {
    setOpen(false);
    triggerRef.current?.focus();
  });

  const updatePos = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const width = Math.max(minWidth, rect.width);
    const maxLeft = Math.max(12, window.innerWidth - width - 12);
    setPos({
      top: rect.bottom + 6,
      left: Math.min(Math.max(12, rect.left), maxLeft),
      width,
    });
  }, [minWidth]);

  useEffect(() => {
    if (!open) return;
    updatePos();

    const onOutside = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node | null;
      if (
        target &&
        !triggerRef.current?.contains(target) &&
        !menuRef.current?.contains(target)
      ) {
        setOpen(false);
      }
    };
    const onScrollOrResize = () => updatePos();

    document.addEventListener('mousedown', onOutside);
    document.addEventListener('touchstart', onOutside, { passive: true });
    window.addEventListener('resize', onScrollOrResize);
    window.addEventListener('scroll', onScrollOrResize, true);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('touchstart', onOutside);
      window.removeEventListener('resize', onScrollOrResize);
      window.removeEventListener('scroll', onScrollOrResize, true);
    };
  }, [open, updatePos]);

  return { open, setOpen, pos, triggerRef, menuRef };
}

interface JoinedSubGroupsBadgeProps {
  subGroups: SubGroup[];
  lang: Lang;
  onSelectGroup?: (subGroupId: string) => void;
}

/**
 * Compact display for a member's joined sub-groups.
 * Shows the name directly for 1 group, or collapses 2+ groups into a sleek dropdown pill.
 */
export const JoinedSubGroupsBadge: React.FC<JoinedSubGroupsBadgeProps> = ({
  subGroups,
  lang,
  onSelectGroup,
}) => {
  const { open, setOpen, pos, triggerRef, menuRef } = usePopoverMenu(180);

  if (subGroups.length === 0) return null;

  if (subGroups.length === 1) {
    const sg = subGroups[0];
    return (
      <span
        title={sg.name}
        className="inline-flex items-center px-1.5 py-0.5 rounded-md bg-sky-50 border border-sky-200/80 text-brand text-[11px] font-semibold max-w-[140px] truncate"
      >
        {sg.name}
      </span>
    );
  }

  const allNames = subGroups.map((s) => s.name).join(', ');

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-expanded={open}
        aria-haspopup="menu"
        title={allNames}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-semibold transition-colors ${
          open
            ? 'bg-brand text-white border-brand shadow-2xs'
            : 'bg-sky-50 hover:bg-sky-100/80 border-sky-200/90 text-brand-hover'
        }`}
      >
        <Users className="w-3 h-3 shrink-0" />
        <span>
          {lang === 'vi' ? `${subGroups.length} nhóm` : `${subGroups.length} groups`}
        </span>
        <ChevronDown
          className={`w-3 h-3 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            onClick={(e) => e.stopPropagation()}
            style={{
              position: 'fixed',
              top: pos.top,
              left: pos.left,
              minWidth: pos.width,
            }}
            className="z-[110] max-w-[260px] rounded-xl border border-slate-200 bg-white shadow-xl p-1.5 space-y-0.5 animate-fade-in"
          >
            <div className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
              {lang === 'vi' ? 'Nhóm đang tham gia' : 'Joined groups'}
            </div>
            {subGroups.map((sg) =>
              onSelectGroup ? (
                <button
                  key={sg.id}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpen(false);
                    onSelectGroup(sg.id);
                  }}
                  className="w-full px-2.5 py-1.5 rounded-lg text-left text-xs font-semibold text-slate-700 hover:bg-sky-50 hover:text-brand-hover flex items-center justify-between gap-2 transition-colors"
                >
                  <span className="truncate">{sg.name}</span>
                  <span className="text-[10px] font-normal text-slate-400 shrink-0">
                    {lang === 'vi' ? 'Lọc' : 'Filter'}
                  </span>
                </button>
              ) : (
                <div
                  key={sg.id}
                  className="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-slate-700 flex items-center gap-2"
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-brand shrink-0" />
                  <span className="truncate">{sg.name}</span>
                </div>
              ),
            )}
          </div>,
          document.body,
        )}
    </>
  );
};

interface SubGroupMultiSelectProps {
  subGroups: SubGroup[];
  selectedIds: string[];
  onChange: (nextIds: string[]) => void;
  lang: Lang;
  className?: string;
}

/**
 * Compact multi-select dropdown for assigning a member to multiple sub-groups.
 */
export const SubGroupMultiSelect: React.FC<SubGroupMultiSelectProps> = ({
  subGroups,
  selectedIds,
  onChange,
  lang,
  className = '',
}) => {
  const { open, setOpen, pos, triggerRef, menuRef } = usePopoverMenu(220);

  if (subGroups.length === 0) return null;

  const selectedNames = subGroups
    .filter((sg) => selectedIds.includes(sg.id))
    .map((sg) => sg.name);

  const summaryLabel =
    selectedNames.length === 0
      ? lang === 'vi'
        ? 'Chưa gắn nhóm'
        : 'No groups'
      : selectedNames.length === 1
        ? selectedNames[0]
        : lang === 'vi'
          ? `${selectedNames.length} nhóm (${selectedNames[0]} +${selectedNames.length - 1})`
          : `${selectedNames.length} groups (${selectedNames[0]} +${selectedNames.length - 1})`;

  const toggleId = (id: string) => {
    onChange(
      selectedIds.includes(id)
        ? selectedIds.filter((item) => item !== id)
        : [...selectedIds, id],
    );
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-expanded={open}
        aria-haspopup="listbox"
        onClick={() => setOpen((v) => !v)}
        className={`w-full h-10 sm:h-9 rounded-xl sm:rounded-lg border border-slate-200 bg-white hover:bg-slate-50 px-3 text-left text-xs font-semibold flex items-center justify-between gap-2 transition-colors ${
          open ? 'ring-2 ring-brand/25 border-brand/50' : ''
        } ${className}`}
      >
        <span
          className={`truncate ${
            selectedNames.length === 0 ? 'text-slate-500 font-normal' : 'text-slate-800'
          }`}
        >
          {summaryLabel}
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={menuRef}
            role="listbox"
            aria-multiselectable="true"
            style={{
              position: 'fixed',
              top: pos.top,
              left: pos.left,
              width: pos.width,
            }}
            className="z-[110] rounded-xl border border-slate-200 bg-white shadow-xl p-1.5 space-y-0.5 max-h-60 overflow-y-auto animate-fade-in"
          >
            <div className="px-2 py-1 flex items-center justify-between gap-2 text-[10px] font-bold uppercase tracking-wider text-slate-400">
              <span>{lang === 'vi' ? 'Chọn nhiều nhóm' : 'Select groups'}</span>
              {selectedIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => onChange([])}
                  className="text-[11px] font-semibold normal-case text-brand hover:underline"
                >
                  {lang === 'vi' ? 'Bỏ chọn' : 'Clear'}
                </button>
              )}
            </div>
            {subGroups.map((sg) => {
              const selected = selectedIds.includes(sg.id);
              return (
                <button
                  key={sg.id}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onClick={() => toggleId(sg.id)}
                  className={`w-full px-2.5 py-2 rounded-lg text-left text-xs font-semibold flex items-center justify-between gap-2 transition-colors ${
                    selected
                      ? 'bg-sky-50 text-brand-hover'
                      : 'text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <span className="truncate">{sg.name}</span>
                  <span
                    className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                      selected
                        ? 'bg-brand border-brand text-white'
                        : 'border-slate-300 bg-white'
                    }`}
                  >
                    {selected && <Check className="w-3 h-3 stroke-[2.5]" />}
                  </span>
                </button>
              );
            })}
          </div>,
          document.body,
        )}
    </>
  );
};
