import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  ChevronDown,
  Plus,
  QrCode,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  BaseRole,
  Lang,
  MemberKind,
  SubGroup,
  Workspace,
  WorkspaceMember,
} from '../types/ledger.ts';
import { addWorkspaceMember } from '../services/ledger/memberAndSubGroupService.ts';
import { useDict } from '../i18n/translations.ts';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock.ts';
import { useEscapeKey } from '../hooks/useEscapeKey.ts';
import {
  getBottomSheetOverlayStyle,
  getBottomSheetPanelMaxHeight,
  useVisualViewport,
} from '../hooks/useVisualViewport.ts';
import { AppSelect } from './AppSelect.tsx';

export interface AddMemberSheetProps {
  open: boolean;
  workspace: Workspace;
  actorMember: WorkspaceMember;
  activeRealMembers: WorkspaceMember[];
  existingMembers: WorkspaceMember[];
  subGroups: SubGroup[];
  lang: Lang;
  canOpenQuickJoin?: boolean;
  onOpenQuickJoin?: () => void;
  onClose: () => void;
  onToast: (msg: string) => void;
}

type AddMode = 'single' | 'bulk';

const WEIGHT_PRESETS = [0.5, 1, 1.5, 2, 3];

export function parseBulkMemberNames(raw: string): string[] {
  const parts = raw
    .split(/[\n,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const seen = new Set<string>();
  const result: string[] = [];
  for (const name of parts) {
    const key = name.toLocaleLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(name);
    }
  }
  return result;
}

export const AddMemberSheet: React.FC<AddMemberSheetProps> = ({
  open,
  workspace,
  actorMember,
  activeRealMembers,
  existingMembers,
  subGroups,
  lang,
  canOpenQuickJoin = false,
  onOpenQuickJoin,
  onClose,
  onToast,
}) => {
  const t = useDict(lang);
  const [mode, setMode] = useState<AddMode>('single');
  const [displayName, setDisplayName] = useState('');
  const [bulkText, setBulkText] = useState('');
  const [memberKind, setMemberKind] = useState<MemberKind>('VIRTUAL_INDIVIDUAL');
  const [baseRole, setBaseRole] = useState<BaseRole>('MEMBER');
  const [weight, setWeight] = useState<number>(1);
  const [sponsorId, setSponsorId] = useState('');
  const [subGroupIds, setSubGroupIds] = useState<string[]>([]);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [sessionAddedNames, setSessionAddedNames] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const bulkInputRef = useRef<HTMLTextAreaElement | null>(null);

  useBodyScrollLock(open);
  useEscapeKey(open && !busy, onClose);
  const vp = useVisualViewport(open);

  useEffect(() => {
    if (!open) {
      setMode('single');
      setDisplayName('');
      setBulkText('');
      setMemberKind('VIRTUAL_INDIVIDUAL');
      setBaseRole('MEMBER');
      setWeight(1);
      setSponsorId('');
      setSubGroupIds([]);
      setShowAdvanced(false);
      setSessionAddedNames([]);
      return;
    }
    const timer = window.setTimeout(() => {
      nameInputRef.current?.focus();
    }, 60);
    return () => window.clearTimeout(timer);
  }, [open, workspace.id]);

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => {
      if (mode === 'single') {
        nameInputRef.current?.focus();
      } else {
        bulkInputRef.current?.focus();
      }
      vp.scheduleSync();
    }, 40);
    return () => window.clearTimeout(timer);
    // Only focus when switching tabs while open
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  const parsedBulkNames = useMemo(() => parseBulkMemberNames(bulkText), [bulkText]);

  const activeNameSet = useMemo(() => {
    const set = new Set<string>();
    for (const m of existingMembers) {
      if (m.status === 'ACTIVE') {
        set.add(m.display_name.trim().toLocaleLowerCase());
      }
    }
    for (const n of sessionAddedNames) {
      set.add(n.trim().toLocaleLowerCase());
    }
    return set;
  }, [existingMembers, sessionAddedNames]);

  const duplicateBulkNames = useMemo(
    () => parsedBulkNames.filter((n) => activeNameSet.has(n.toLocaleLowerCase())),
    [parsedBulkNames, activeNameSet],
  );

  const singleDuplicateMatch = useMemo(() => {
    const trimmed = displayName.trim().toLocaleLowerCase();
    return Boolean(trimmed) && activeNameSet.has(trimmed);
  }, [displayName, activeNameSet]);

  if (!open) return null;

  const toggleSubGroupId = (id: string) => {
    setSubGroupIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const submitSingle = async (keepOpen: boolean) => {
    const trimmed = displayName.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    try {
      await addWorkspaceMember({
        workspaceId: workspace.id,
        workspace,
        displayName: trimmed,
        memberKind,
        baseRole,
        defaultWeight: weight,
        sponsoredByMemberId: sponsorId,
        subGroupIds,
        actor: actorMember,
      });
      onToast(
        lang === 'vi'
          ? `Đã thêm "${trimmed}" vào sổ quỹ.`
          : `Added "${trimmed}" to workspace.`,
      );
      if (keepOpen) {
        setSessionAddedNames((prev) => [...prev, trimmed]);
        setDisplayName('');
        window.setTimeout(() => {
          nameInputRef.current?.focus();
        }, 20);
      } else {
        onClose();
      }
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleBulkSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (parsedBulkNames.length === 0 || busy) return;
    setBusy(true);
    let addedCount = 0;
    try {
      for (const name of parsedBulkNames) {
        await addWorkspaceMember({
          workspaceId: workspace.id,
          workspace,
          displayName: name,
          memberKind: 'VIRTUAL_INDIVIDUAL',
          baseRole: 'MEMBER',
          defaultWeight: weight,
          sponsoredByMemberId: '',
          subGroupIds,
          actor: actorMember,
        });
        addedCount += 1;
      }
      onToast(
        lang === 'vi'
          ? `Đã thêm ${addedCount} thành viên vào sổ quỹ.`
          : `Added ${addedCount} members to workspace.`,
      );
      onClose();
    } catch (err) {
      const msg = (err as Error).message;
      onToast(
        addedCount > 0
          ? lang === 'vi'
            ? `Đã thêm ${addedCount}/${parsedBulkNames.length} thành viên. Lỗi: ${msg}`
            : `Added ${addedCount}/${parsedBulkNames.length} members. Error: ${msg}`
          : msg,
      );
    } finally {
      setBusy(false);
    }
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (mode === 'single') {
      void submitSingle(false);
    } else {
      void handleBulkSubmit(e);
    }
  };

  const overlayStyle = getBottomSheetOverlayStyle(vp);
  const panelMaxHeight = getBottomSheetPanelMaxHeight(vp, 16);

  const subGroupPills = subGroups.length > 0 && (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-slate-700">
          {lang === 'vi' ? 'Gán vào nhóm (chạm để chọn)' : 'Assign to groups (tap to toggle)'}
        </span>
        {subGroupIds.length > 0 && (
          <button
            type="button"
            onClick={() => setSubGroupIds([])}
            className="text-[11px] font-semibold text-slate-500 hover:text-slate-800"
          >
            {lang === 'vi' ? 'Bỏ chọn' : 'Clear'}
          </button>
        )}
      </div>
      <div className="flex flex-wrap gap-1.5">
        {subGroups.map((sg) => {
          const selected = subGroupIds.includes(sg.id);
          return (
            <button
              key={sg.id}
              type="button"
              onClick={() => toggleSubGroupId(sg.id)}
              aria-pressed={selected}
              className={`min-h-[36px] px-3 py-1.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 border transition-colors ${
                selected
                  ? 'bg-brand/10 border-brand text-brand'
                  : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
              }`}
            >
              {selected && <Check className="w-3.5 h-3.5 shrink-0" />}
              <span className="truncate max-w-[180px]">{sg.name}</span>
            </button>
          );
        })}
      </div>
    </div>
  );

  const modalContent = (
    <div
      style={overlayStyle}
      className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[2px] flex items-end sm:items-center justify-center sm:p-4 animate-fade-in"
      onClick={() => {
        if (!busy) onClose();
      }}
    >
      <form
        onSubmit={handleFormSubmit}
        role="dialog"
        aria-modal="true"
        aria-label={lang === 'vi' ? 'Thêm thành viên' : 'Add Member'}
        style={panelMaxHeight ? { maxHeight: panelMaxHeight } : undefined}
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-lg bg-white rounded-t-2xl sm:rounded-2xl shadow-2xl border border-slate-200 flex flex-col max-h-[90dvh] overflow-hidden"
      >
        {/* Mobile drag handle */}
        <div className="sm:hidden flex justify-center pt-2 pb-1 shrink-0">
          <span className="w-10 h-1 rounded-full bg-slate-300" aria-hidden="true" />
        </div>

        {/* Sticky Header */}
        <div className="px-4 py-3 sm:px-5 sm:py-3.5 border-b border-slate-100 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-brand/10 text-brand flex items-center justify-center shrink-0">
              <UserPlus className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-bold text-slate-900 truncate">
                {lang === 'vi' ? 'Thêm thành viên' : 'Add Member'}
              </h2>
              <p className="text-[11px] text-slate-500 truncate">
                {lang === 'vi'
                  ? 'Thêm khách không dùng app hoặc nhiều người cùng lúc'
                  : 'Add offline guests or multiple people at once'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {canOpenQuickJoin && onOpenQuickJoin && (
              <button
                type="button"
                disabled={busy}
                onClick={onOpenQuickJoin}
                className="min-h-[36px] px-2.5 rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 text-xs font-semibold inline-flex items-center gap-1"
              >
                <QrCode className="w-3.5 h-3.5 text-brand shrink-0" />
                <span>{lang === 'vi' ? 'Mời bằng QR' : 'Invite QR'}</span>
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={onClose}
              aria-label={t.common.close}
              className="w-9 h-9 rounded-xl text-slate-500 hover:bg-slate-100 hover:text-slate-900 inline-flex items-center justify-center"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-5 space-y-4">
          {/* Segmented Mode Tabs */}
          <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-xl" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'single'}
              onClick={() => setMode('single')}
              className={`min-h-[38px] px-3 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors ${
                mode === 'single'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <UserPlus className="w-3.5 h-3.5 shrink-0" />
              <span>{lang === 'vi' ? 'Thêm từng người' : 'Single'}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'bulk'}
              onClick={() => setMode('bulk')}
              className={`min-h-[38px] px-3 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors ${
                mode === 'bulk'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Users className="w-3.5 h-3.5 shrink-0" />
              <span>{lang === 'vi' ? 'Thêm nhiều người' : 'Bulk Add'}</span>
            </button>
          </div>

          {sessionAddedNames.length > 0 && (
            <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200/80 space-y-1.5">
              <div className="text-[11px] font-semibold text-emerald-800">
                {lang === 'vi'
                  ? `Đã thêm (${sessionAddedNames.length})`
                  : `Added (${sessionAddedNames.length})`}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {sessionAddedNames.map((name, idx) => (
                  <span
                    key={`${name}-${idx}`}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white border border-emerald-200 text-[11px] font-medium text-emerald-900"
                  >
                    <Check className="w-3 h-3 text-emerald-600 shrink-0" />
                    <span>{name}</span>
                  </span>
                ))}
              </div>
            </div>
          )}

          {mode === 'single' ? (
            <div className="space-y-4">
              {/* Name Input */}
              <div className="space-y-1.5">
                <label
                  htmlFor="add-member-name-input"
                  className="block text-xs font-semibold text-slate-700"
                >
                  {lang === 'vi' ? 'Tên hiển thị' : 'Display name'}
                </label>
                <div className="relative">
                  <input
                    id="add-member-name-input"
                    ref={nameInputRef}
                    type="text"
                    required
                    autoComplete="off"
                    enterKeyHint="done"
                    value={displayName}
                    onFocus={() => vp.scheduleSync()}
                    onBlur={() => vp.scheduleSync()}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder={
                      lang === 'vi' ? 'VD: Anh Minh, Chị Lan...' : 'e.g. Alex, Sam...'
                    }
                    className="w-full h-12 sm:h-11 rounded-xl border border-slate-200 bg-white pl-3.5 pr-10 text-base sm:text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-brand/25 focus:border-brand"
                  />
                  {displayName && (
                    <button
                      type="button"
                      onClick={() => {
                        setDisplayName('');
                        nameInputRef.current?.focus();
                      }}
                      aria-label={lang === 'vi' ? 'Xóa tên' : 'Clear name'}
                      className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 inline-flex items-center justify-center"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>
                {singleDuplicateMatch && (
                  <p className="text-[11px] text-amber-700 font-medium">
                    {lang === 'vi'
                      ? 'Lưu ý: Tên này đã tồn tại trong danh sách thành viên đang hoạt động.'
                      : 'Note: This name already exists among active members.'}
                  </p>
                )}
              </div>

              {subGroupPills}

              {/* Expandable Advanced Options */}
              <div className="border-t border-slate-100 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAdvanced((v) => !v)}
                  aria-expanded={showAdvanced}
                  className="min-h-[38px] px-2 -mx-2 rounded-lg text-xs font-semibold text-brand hover:bg-sky-50/70 inline-flex items-center gap-1"
                >
                  <span>{lang === 'vi' ? 'Tùy chọn nâng cao' : 'Advanced options'}</span>
                  <ChevronDown
                    className={`w-4 h-4 transition-transform ${showAdvanced ? 'rotate-180' : ''}`}
                  />
                </button>

                {showAdvanced && (
                  <div className="mt-3 space-y-3.5 bg-slate-50/70 border border-slate-200/80 rounded-xl p-3">
                    {/* Default Weight with quick presets */}
                    <div className="space-y-1.5">
                      <label
                        htmlFor="add-member-weight-input"
                        className="block text-[11px] font-semibold text-slate-700"
                      >
                        {lang === 'vi' ? 'Số suất chia mặc định' : 'Default shares'}
                      </label>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {WEIGHT_PRESETS.map((preset) => {
                          const active = weight === preset;
                          return (
                            <button
                              key={preset}
                              type="button"
                              onClick={() => setWeight(preset)}
                              className={`min-h-[36px] min-w-[42px] px-2.5 rounded-lg text-xs font-mono font-semibold border transition-colors ${
                                active
                                  ? 'bg-brand text-white border-brand'
                                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                              }`}
                            >
                              {preset}
                            </button>
                          );
                        })}
                        <input
                          id="add-member-weight-input"
                          type="number"
                          inputMode="decimal"
                          step="0.5"
                          min="0.5"
                          value={weight}
                          onFocus={() => vp.scheduleSync()}
                          onBlur={() => vp.scheduleSync()}
                          onChange={(e) => setWeight(Number(e.target.value) || 1)}
                          aria-label={lang === 'vi' ? 'Số suất chia tùy chỉnh' : 'Custom shares'}
                          className="w-20 h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-base sm:text-sm font-mono text-slate-900"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <label className="block text-[11px] font-semibold text-slate-700">
                          {lang === 'vi' ? 'Loại thành viên' : 'Member type'}
                        </label>
                        <AppSelect
                          ariaLabel={lang === 'vi' ? 'Loại thành viên' : 'Member type'}
                          value={memberKind}
                          onChange={(val) => setMemberKind(val as MemberKind)}
                          className="h-11 rounded-xl"
                          options={[
                            { value: 'VIRTUAL_INDIVIDUAL', label: t.memberKinds.VIRTUAL_INDIVIDUAL },
                            { value: 'VIRTUAL_GROUP', label: t.memberKinds.VIRTUAL_GROUP },
                            { value: 'REAL', label: t.memberKinds.REAL },
                          ]}
                        />
                      </div>

                      <div className="space-y-1">
                        <label className="block text-[11px] font-semibold text-slate-700">
                          {lang === 'vi' ? 'Vai trò' : 'Role'}
                        </label>
                        <AppSelect
                          ariaLabel={lang === 'vi' ? 'Vai trò' : 'Role'}
                          value={baseRole}
                          onChange={(val) => setBaseRole(val as BaseRole)}
                          className="h-11 rounded-xl"
                          options={[
                            { value: 'MEMBER', label: t.roles.MEMBER },
                            { value: 'ADMIN', label: t.roles.ADMIN },
                            { value: 'APPROVER', label: t.roles.APPROVER },
                            { value: 'VIEWER', label: t.roles.VIEWER },
                          ]}
                        />
                      </div>
                    </div>

                    <div className="space-y-1">
                      <label className="block text-[11px] font-semibold text-slate-700">
                        {lang === 'vi' ? 'Người bảo lãnh' : 'Sponsor'}
                      </label>
                      <AppSelect
                        ariaLabel={lang === 'vi' ? 'Người bảo lãnh' : 'Sponsor'}
                        value={sponsorId}
                        onChange={setSponsorId}
                        className="h-11 rounded-xl"
                        options={[
                          { value: '', label: lang === 'vi' ? 'Không người bảo lãnh' : 'No sponsor' },
                          ...activeRealMembers.map((r) => ({
                            value: r.id,
                            label: `${lang === 'vi' ? 'Bảo lãnh' : 'Sponsor'}: ${r.display_name}`,
                          })),
                        ]}
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="add-member-bulk-textarea"
                    className="block text-xs font-semibold text-slate-700"
                  >
                    {lang === 'vi' ? 'Danh sách tên' : 'Member names'}
                  </label>
                  <span className="shrink-0 whitespace-nowrap px-2 py-0.5 rounded-full bg-brand/10 text-brand text-[11px] font-semibold">
                    {lang === 'vi'
                      ? `${parsedBulkNames.length} tên hợp lệ`
                      : `${parsedBulkNames.length} valid`}
                  </span>
                </div>
                <p className="text-[11px] text-slate-500">
                  {lang === 'vi'
                    ? 'Mỗi dòng 1 người hoặc cách nhau bằng dấu phẩy'
                    : 'One name per line or separated by commas'}
                </p>
                <textarea
                  id="add-member-bulk-textarea"
                  ref={bulkInputRef}
                  rows={5}
                  value={bulkText}
                  onFocus={() => vp.scheduleSync()}
                  onBlur={() => vp.scheduleSync()}
                  onChange={(e) => setBulkText(e.target.value)}
                  placeholder={
                    lang === 'vi'
                      ? 'Minh\nLan, Hùng\nThảo'
                      : 'Alex\nSam, Jordan\nTaylor'
                  }
                  className="w-full rounded-xl border border-slate-200 bg-white p-3 text-base sm:text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-brand/25 focus:border-brand resize-y"
                />
                {duplicateBulkNames.length > 0 && (
                  <p className="text-[11px] text-amber-700 font-medium">
                    {lang === 'vi'
                      ? `Trùng tên đang hoạt động: ${duplicateBulkNames.join(', ')} (vẫn thêm nếu bạn giữ lại).`
                      : `Matches active member(s): ${duplicateBulkNames.join(', ')} (will still be added if kept).`}
                  </p>
                )}
              </div>

              {subGroupPills}
            </div>
          )}
        </div>

        {/* Sticky Footer */}
        <div className="px-4 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:px-5 sm:pb-4 border-t border-slate-100 bg-slate-50/80 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 shrink-0">
          {mode === 'single' ? (
            <>
              <button
                type="button"
                disabled={busy || !displayName.trim()}
                onClick={() => {
                  void submitSingle(true);
                }}
                className="w-full sm:w-auto min-h-[44px] px-4 rounded-xl border border-slate-300 bg-white text-slate-800 hover:bg-slate-100 text-sm font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-40 transition-colors"
              >
                <Plus className="w-4 h-4 shrink-0" />
                <span>{lang === 'vi' ? 'Lưu & thêm tiếp' : 'Save & Add Another'}</span>
              </button>
              <button
                type="submit"
                disabled={busy || !displayName.trim()}
                className="w-full sm:w-auto min-h-[44px] px-5 rounded-xl bg-brand text-white hover:bg-brand-hover text-sm font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-40 transition-colors"
              >
                <Check className="w-4 h-4 shrink-0" />
                <span>{lang === 'vi' ? 'Lưu' : 'Save'}</span>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={onClose}
                className="w-full sm:w-auto min-h-[44px] px-4 rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 text-sm font-semibold inline-flex items-center justify-center transition-colors"
              >
                {t.common.cancel}
              </button>
              <button
                type="submit"
                disabled={busy || parsedBulkNames.length === 0}
                className="w-full sm:w-auto min-h-[44px] px-5 rounded-xl bg-brand text-white hover:bg-brand-hover text-sm font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-40 transition-colors"
              >
                <Plus className="w-4 h-4 shrink-0" />
                <span>
                  {lang === 'vi'
                    ? `Thêm ${parsedBulkNames.length} thành viên`
                    : `Add ${parsedBulkNames.length} members`}
                </span>
              </button>
            </>
          )}
        </div>
      </form>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
};
