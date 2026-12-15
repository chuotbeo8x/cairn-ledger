import React, { useCallback, useEffect, useState } from 'react';
import { Lock } from 'lucide-react';
import type { Lang } from '../../types/ledger.ts';
import { formatText, useDict } from '../../i18n/translations.ts';
import { formatDateTime } from '../../core/ledgerMath.ts';
import { isModerationReason } from '../../core/moderation.ts';
import { fetchLocks, type LocksList } from '../../services/systemAdmin/moderation.ts';
import { moderationErrorMessage } from './ModerationDialog.tsx';

export type UnlockRequest =
  | { kind: 'account'; uid: string; label: string }
  | { kind: 'ai'; uid: string; label: string }
  | { kind: 'sharing'; workspaceId: string; label: string };

interface LockedListSectionProps {
  lang: Lang;
  /** Chỉ tải khi mục Hỗ trợ người dùng đang mở. */
  active: boolean;
  /** Đổi giá trị để tải lại sau mỗi lần khóa hoặc mở. */
  reloadKey: number;
  onUnlock: (request: UnlockRequest) => void;
  /** Chỉ SUPER_ADMIN được thao tác mở khóa/bật lại AI. */
  canUnlock?: boolean;
}

/** Danh sách Đang khóa, để không quên mở khóa (tính năng G). */
export const LockedListSection: React.FC<LockedListSectionProps> = ({
  lang,
  active,
  reloadKey,
  onUnlock,
  canUnlock = true,
}) => {
  const t = useDict(lang).ghost.moderation;
  const [list, setList] = useState<LocksList | null>(null);
  const [errorText, setErrorText] = useState('');

  const load = useCallback(async () => {
    try {
      setList(await fetchLocks());
      setErrorText('');
    } catch (error) {
      setErrorText(moderationErrorMessage(error, t));
    }
  }, [t]);

  useEffect(() => {
    if (active) void load();
  }, [active, reloadKey, load]);

  const empty = list !== null && list.items.length === 0 && list.aiBlocked.length === 0;

  return (
    <section className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs space-y-3" data-testid="locked-list">
      <div className="space-y-1">
        <div className="flex items-center gap-2">
          <Lock className="w-4 h-4 text-rose-600" />
          <h3 className="text-sm font-bold text-slate-900">{t.lockedListTitle}</h3>
        </div>
        <p className="text-[11px] text-slate-500" data-testid="locked-list-delay-note">
          {t.accountLockDelayNote}
        </p>
      </div>
      {errorText && (
        <p role="alert" className="text-xs text-rose-800">
          {errorText}
        </p>
      )}
      {empty && <p className="text-xs text-slate-500">{t.lockedListEmpty}</p>}
      {list && !empty && (
        <ul className="divide-y divide-slate-100">
          {list.items.map((item) => {
            const isUser = item.targetType === 'user';
            const label = item.label || item.targetId;
            return (
              <li key={`${item.targetType}_${item.targetId}`} className="py-2 flex items-start justify-between gap-3">
                <div className="min-w-0 space-y-0.5">
                  <div className="text-xs font-semibold text-slate-900 break-all">
                    {isUser ? t.typeUser : t.typeWorkspace}: {label}
                  </div>
                  <div className="text-[11px] text-slate-600">
                    {t.reasonLabel}: {isModerationReason(item.reason) ? t.reasons[item.reason] : item.reason}
                    {item.note ? ` · ${item.note}` : ''}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {formatText(t.lockedAtBy, { time: formatDateTime(item.lockedAt), email: item.lockedByEmail || '—' })}
                  </div>
                </div>
                {canUnlock && (
                  <button
                    type="button"
                    onClick={() =>
                      onUnlock(
                        isUser
                          ? { kind: 'account', uid: item.targetId, label }
                          : { kind: 'sharing', workspaceId: item.targetId, label },
                      )
                    }
                    className="h-8 px-3 shrink-0 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700"
                  >
                    {isUser ? t.unlockAccount : t.unlockSharing}
                  </button>
                )}
              </li>
            );
          })}
          {list.aiBlocked.map((row) => (
            <li key={`ai_${row.uid}`} className="py-2 flex items-start justify-between gap-3">
              <div className="text-xs font-semibold text-slate-900 break-all min-w-0">
                {t.typeAi}: {row.label || row.uid}
              </div>
              {canUnlock && (
                <button
                  type="button"
                  onClick={() => onUnlock({ kind: 'ai', uid: row.uid, label: row.label || row.uid })}
                  className="h-8 px-3 shrink-0 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700"
                >
                  {t.unblockAi}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};
