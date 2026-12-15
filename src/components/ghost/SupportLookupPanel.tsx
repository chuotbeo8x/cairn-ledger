import React, { useCallback, useEffect, useState } from 'react';
import { Bot, LifeBuoy, Lock, Search, Unlock } from 'lucide-react';
import type { BaseRole, Lang } from '../../types/ledger.ts';
import { formatText, useDict, type Dict } from '../../i18n/translations.ts';
import { formatDate, formatDateTime } from '../../core/ledgerMath.ts';
import { AdminGatewayError } from '../../services/systemAdmin/adminGateway.ts';
import {
  lookupSupportUser,
  type SupportAccount,
  type SupportLookupInput,
  type SupportLookupResult,
  type SupportWorkspaceRow,
} from '../../services/systemAdmin/supportLookup.ts';
import {
  blockAiForUser,
  lockAccount,
  lockWorkspaceSharing,
  unblockAiForUser,
  unlockAccount,
  unlockWorkspaceSharing,
} from '../../services/systemAdmin/moderation.ts';
import { emitToast } from '../ToastHost.tsx';
import { ModerationDialog, type ModerationDialogAction } from './ModerationDialog.tsx';
import { LockedListSection, type UnlockRequest } from './LockedListSection.tsx';

interface SupportLookupPanelProps {
  lang: Lang;
  /** Quản trị viên đang dùng /ghost: không hiện nút khóa trên tài khoản của chính họ. */
  currentUid: string;
  /** Mục Hỗ trợ người dùng đang mở. Danh sách Đang khóa chỉ tải khi mở. */
  active?: boolean;
  /** Mở từ nút "Xem người gửi" của một góp ý. key đổi mỗi lần bấm để tra lại. */
  feedbackRequest?: { feedbackId: string; key: number };
  /** Chỉ SUPER_ADMIN mới được tra không cần mã và thực hiện khóa/mở khóa. */
  canMutate?: boolean;
}

type LookupState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; data: SupportLookupResult };

type SupportText = Dict['ghost']['support'];
type ModerationText = Dict['ghost']['moderation'];

/** Một hộp xác nhận đang mở. */
type DialogSpec = { title: string; message?: string; warning?: string } & ModerationDialogAction;

/** Các việc khóa trên kết quả tra cứu, do khung ngoài mở hộp xác nhận. */
interface ModerationHandlers {
  lockAccount: (account: SupportAccount, ownedCount: number) => void;
  blockAi: (account: SupportAccount) => void;
  lockSharing: (ws: SupportWorkspaceRow) => void;
  unlock: (request: UnlockRequest) => void;
}

function errorMessage(error: unknown, t: SupportText): string {
  if (!(error instanceof AdminGatewayError)) return t.error;
  switch (error.code) {
    case 'INVALID_CODE':
      return t.invalidCode;
    case 'LOCKED':
      return t.locked;
    case 'USER_NOT_FOUND':
      return t.notFound;
    case 'REASON_REQUIRED':
      return t.reasonRequired;
    case 'MISSING_TARGET':
      return t.missingTarget;
    default:
      return t.error;
  }
}

const inputClass =
  'w-full h-9 px-2.5 rounded-xl border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-sky-500/25';

/** Mục "Hỗ trợ người dùng" của /ghost (tính năng E). Chỉ xem, không sửa, không có số tiền. */
export const SupportLookupPanel: React.FC<SupportLookupPanelProps> = ({
  lang,
  currentUid,
  active = true,
  feedbackRequest,
  canMutate = true,
}) => {
  const dict = useDict(lang);
  const t = dict.ghost.support;
  const m = dict.ghost.moderation;
  const [dialog, setDialog] = useState<DialogSpec | null>(null);
  const [locksReloadKey, setLocksReloadKey] = useState(0);
  const [code, setCode] = useState('');
  const [showNoCode, setShowNoCode] = useState(false);
  const [emailOrUid, setEmailOrUid] = useState('');
  const [reason, setReason] = useState('');
  const [state, setState] = useState<LookupState>({ status: 'idle' });
  const [lockedUntilMs, setLockedUntilMs] = useState(0);
  const [nowMs, setNowMs] = useState(0);

  const runLookup = useCallback(
    async (input: SupportLookupInput) => {
      setState({ status: 'loading' });
      try {
        setState({ status: 'ready', data: await lookupSupportUser(input) });
      } catch (error) {
        if (error instanceof AdminGatewayError && error.code === 'LOCKED') {
          const now = Date.now();
          setNowMs(now);
          setLockedUntilMs(now + (error.retryAfterSec ?? 600) * 1000);
        }
        setState({ status: 'error', message: errorMessage(error, t) });
      }
    },
    [t],
  );

  const feedbackId = feedbackRequest?.feedbackId;
  const feedbackKey = feedbackRequest?.key;
  useEffect(() => {
    if (feedbackId) void runLookup({ feedbackId });
  }, [feedbackId, feedbackKey, runLookup]);

  // Hết thời gian khoá thì mở lại ô nhập mà không cần tải lại trang.
  useEffect(() => {
    if (lockedUntilMs <= nowMs) return;
    const timer = setTimeout(() => setNowMs(Date.now()), lockedUntilMs - nowMs);
    return () => clearTimeout(timer);
  }, [lockedUntilMs, nowMs]);

  const patchResult = useCallback(
    (uid: string | null, accountPatch: Partial<SupportAccount>, workspaceId?: string, wsPatch?: Partial<SupportWorkspaceRow>) => {
      setState((prev) => {
        if (prev.status !== 'ready') return prev;
        const data = prev.data;
        const account = uid && data.account.uid === uid ? { ...data.account, ...accountPatch } : data.account;
        const workspaces = data.workspaces.map((w) => (w.id === workspaceId ? { ...w, ...wsPatch } : w));
        return { status: 'ready', data: { ...data, account, workspaces } };
      });
    },
    [],
  );

  /** Chạy việc khóa hoặc mở, báo kết quả, tải lại danh sách Đang khóa. */
  const finish = useCallback((message: string) => {
    setDialog(null);
    setLocksReloadKey((k) => k + 1);
    emitToast(message);
  }, []);

  const handlers: ModerationHandlers = {
    lockAccount: (account, ownedCount) =>
      setDialog({
        mode: 'lock',
        title: m.lockAccount,
        message: m.lockAccountConfirm,
        warning: ownedCount > 0 ? formatText(m.ownerWarning, { count: ownedCount }) : undefined,
        onConfirm: async (input) => {
          await lockAccount(account.uid, input);
          patchResult(account.uid, { disabled: true });
          finish(m.lockedDone);
        },
      }),
    blockAi: (account) =>
      setDialog({
        mode: 'lock',
        title: m.blockAi,
        message: m.blockAiConfirm,
        onConfirm: async (input) => {
          await blockAiForUser(account.uid, input);
          patchResult(account.uid, { aiBlocked: true });
          finish(m.aiBlockedDone);
        },
      }),
    lockSharing: (ws) =>
      setDialog({
        mode: 'lock',
        title: m.lockSharing,
        message: formatText(m.lockSharingConfirm, { name: ws.name || t.noName }),
        onConfirm: async (input) => {
          const result = await lockWorkspaceSharing(ws.id, input);
          patchResult(null, {}, ws.id, { sharingLocked: true, hasPublicLink: false, hasActiveInvite: false });
          finish(formatText(m.sharingLockedDone, { links: result.removedLinks, invites: result.disabledInvites }));
        },
      }),
    unlock: (request) => setDialog(unlockDialog(request, m, patchResult, finish)),
  };

  const locked = lockedUntilMs > nowMs;
  const loading = state.status === 'loading';

  const submitCode = (e: React.FormEvent) => {
    e.preventDefault();
    if (code.trim()) void runLookup({ code });
  };

  const submitNoCode = (e: React.FormEvent) => {
    e.preventDefault();
    void runLookup({ emailOrUid, reason });
  };

  return (
    <div className="space-y-4">
      <section className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs space-y-4">
        <div className="flex items-center gap-2">
          <LifeBuoy className="w-5 h-5 text-sky-600" />
          <h2 className="text-sm font-bold text-slate-900">{t.tab}</h2>
        </div>

        <form onSubmit={submitCode} className="flex flex-col sm:flex-row sm:items-end gap-2">
          <label className="flex-1 space-y-1">
            <span className="text-[11px] font-semibold text-slate-600">{t.codeLabel}</span>
            <input
              type="text"
              value={code}
              maxLength={12}
              autoComplete="off"
              disabled={locked}
              onChange={(e) => setCode(e.target.value)}
              placeholder={t.codePlaceholder}
              className={`${inputClass} font-mono uppercase tracking-widest disabled:bg-slate-50`}
            />
          </label>
          <button
            type="submit"
            disabled={locked || loading || !code.trim()}
            className="h-9 px-4 rounded-xl bg-brand hover:bg-brand-hover disabled:opacity-50 text-white text-xs font-semibold shadow-xs inline-flex items-center justify-center gap-1.5"
          >
            <Search className="w-3.5 h-3.5" />
            <span>{loading ? t.looking : t.lookup}</span>
          </button>
        </form>

        {canMutate && (
          <>
            <button
              type="button"
              onClick={() => setShowNoCode((v) => !v)}
              aria-expanded={showNoCode}
              className="text-xs font-semibold text-sky-700 hover:underline"
            >
              {t.noCodeToggle}
            </button>

            {showNoCode && (
              <form onSubmit={submitNoCode} className="space-y-2 p-3 rounded-xl bg-slate-50 border border-slate-200/80">
                <p className="text-[11px] text-slate-600">{t.noCodeHint}</p>
                <label className="block space-y-1">
                  <span className="text-[11px] font-semibold text-slate-600">{t.emailOrUidLabel}</span>
                  <input
                    type="text"
                    value={emailOrUid}
                    maxLength={200}
                    onChange={(e) => setEmailOrUid(e.target.value)}
                    className={inputClass}
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] font-semibold text-slate-600">{t.reasonLabel}</span>
                  <input
                    type="text"
                    value={reason}
                    maxLength={300}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder={t.reasonPlaceholder}
                    className={inputClass}
                  />
                </label>
                <button
                  type="submit"
                  disabled={loading || !emailOrUid.trim() || reason.trim().length < 3}
                  className="h-9 px-4 rounded-xl bg-brand hover:bg-brand-hover disabled:opacity-50 text-white text-xs font-semibold shadow-xs inline-flex items-center gap-1.5"
                >
                  <Search className="w-3.5 h-3.5" />
                  <span>{loading ? t.looking : t.lookup}</span>
                </button>
              </form>
            )}
          </>
        )}

        {state.status === 'error' && (
          <p role="alert" className="text-xs text-rose-800 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">
            {state.message}
          </p>
        )}
      </section>

      {state.status === 'ready' && (
        <SupportLookupResultView
          data={state.data}
          t={t}
          m={m}
          roles={dict.roles}
          currentUid={currentUid}
          canMutate={canMutate}
          handlers={handlers}
        />
      )}

      <LockedListSection lang={lang} active={active} reloadKey={locksReloadKey} canUnlock={canMutate} onUnlock={handlers.unlock} />

      {dialog && <ModerationDialog lang={lang} {...dialog} onClose={() => setDialog(null)} />}
    </div>
  );
};

function unlockDialog(
  request: UnlockRequest,
  m: ModerationText,
  patchResult: (
    uid: string | null,
    accountPatch: Partial<SupportAccount>,
    workspaceId?: string,
    wsPatch?: Partial<SupportWorkspaceRow>,
  ) => void,
  finish: (message: string) => void,
): DialogSpec {
  if (request.kind === 'sharing') {
    return {
      mode: 'unlock',
      title: `${m.unlockSharing}: ${request.label}`,
      onConfirm: async (note) => {
        await unlockWorkspaceSharing(request.workspaceId, note);
        patchResult(null, {}, request.workspaceId, { sharingLocked: false });
        finish(m.sharingUnlockedDone);
      },
    };
  }
  if (request.kind === 'ai') {
    return {
      mode: 'unlock',
      title: `${m.unblockAi}: ${request.label}`,
      onConfirm: async (note) => {
        await unblockAiForUser(request.uid, note);
        patchResult(request.uid, { aiBlocked: false });
        finish(m.aiUnblockedDone);
      },
    };
  }
  return {
    mode: 'unlock',
    title: `${m.unlockAccount}: ${request.label}`,
    onConfirm: async (note) => {
      await unlockAccount(request.uid, note);
      patchResult(request.uid, { disabled: false });
      finish(m.unlockedDone);
    },
  };
}

const actionButton =
  'h-8 px-3 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5';

const SupportLookupResultView: React.FC<{
  data: SupportLookupResult;
  t: SupportText;
  m: ModerationText;
  roles: Record<BaseRole, string>;
  currentUid: string;
  canMutate: boolean;
  handlers: ModerationHandlers;
}> = ({ data, t, m, roles, currentUid, canMutate, handlers }) => {
  const { account } = data;
  const accountLabel = account.email || account.uid;
  const ownedCount = data.workspaces.filter((w) => w.role === 'OWNER' && !w.archived).length;
  const protectedNote = account.uid === currentUid ? m.selfNote : account.isAdmin ? m.adminNote : '';
  const accountRows: Array<[string, string]> = [
    [t.displayName, account.displayName || t.noName],
    [t.email, account.email || '—'],
    [t.uid, account.uid],
    [t.createdAt, formatDateTime(account.createdAt)],
    [t.lastActive, formatDateTime(account.lastActiveAt)],
    [t.status, account.disabled ? t.statusDisabled : t.statusActive],
    ...(account.aiBlocked ? [[m.typeAi, m.aiBlockedBadge] as [string, string]] : []),
    [t.aiToday, String(data.aiToday)],
  ];

  return (
    <div className="space-y-4" data-testid="support-lookup-result">
      <p className="text-[11px] text-slate-500">{t.noMoneyNote}</p>

      <section className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs space-y-3">
        <h3 className="text-sm font-bold text-slate-900">{t.accountTitle}</h3>
        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2">
          {accountRows.map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="text-[11px] text-slate-500">{label}</dt>
              <dd className="text-xs text-slate-900 break-all">{value}</dd>
            </div>
          ))}
        </dl>
        {protectedNote ? (
          <p className="text-[11px] text-slate-500">{protectedNote}</p>
        ) : canMutate ? (
          <div className="flex flex-wrap gap-2 pt-1">
            {account.disabled ? (
              <button
                type="button"
                onClick={() => handlers.unlock({ kind: 'account', uid: account.uid, label: accountLabel })}
                className={`${actionButton} border-slate-200 hover:bg-slate-50 text-slate-700`}
              >
                <Unlock className="w-3.5 h-3.5" />
                <span>{m.unlockAccount}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => handlers.lockAccount(account, ownedCount)}
                className={`${actionButton} border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700`}
              >
                <Lock className="w-3.5 h-3.5" />
                <span>{m.lockAccount}</span>
              </button>
            )}
            {account.aiBlocked ? (
              <button
                type="button"
                onClick={() => handlers.unlock({ kind: 'ai', uid: account.uid, label: accountLabel })}
                className={`${actionButton} border-slate-200 hover:bg-slate-50 text-slate-700`}
              >
                <Bot className="w-3.5 h-3.5" />
                <span>{m.unblockAi}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => handlers.blockAi(account)}
                className={`${actionButton} border-amber-200 bg-amber-50 hover:bg-amber-100 text-amber-800`}
              >
                <Bot className="w-3.5 h-3.5" />
                <span>{m.blockAi}</span>
              </button>
            )}
          </div>
        ) : null}
        <p className="text-[11px] text-slate-500" data-testid="account-lock-delay-note">
          {m.accountLockDelayNote}
        </p>
      </section>

      <section className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs space-y-3">
        <h3 className="text-sm font-bold text-slate-900">
          {formatText(t.workspacesTitle, { count: data.workspaces.length })}
        </h3>
        {data.workspaces.length === 0 ? (
          <p className="text-xs text-slate-500">{t.workspacesEmpty}</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {data.workspaces.map((ws) => (
              <li key={ws.id} className="py-2 space-y-1">
                <div className="flex items-start justify-between gap-3">
                  <div className="text-xs font-semibold text-slate-900">{ws.name || t.noName}</div>
                  {canMutate && (ws.sharingLocked ? (
                    <button
                      type="button"
                      onClick={() =>
                        handlers.unlock({ kind: 'sharing', workspaceId: ws.id, label: ws.name || t.noName })
                      }
                      className={`${actionButton} shrink-0 border-slate-200 hover:bg-slate-50 text-slate-700`}
                    >
                      {m.unlockSharing}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handlers.lockSharing(ws)}
                      className={`${actionButton} shrink-0 border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700`}
                    >
                      {m.lockSharing}
                    </button>
                  ))}
                </div>
                <div className="text-[11px] text-slate-600 flex flex-wrap gap-x-3 gap-y-1">
                  <span>{roles[ws.role as BaseRole] ?? ws.role}</span>
                  <span>{formatText(t.members, { count: ws.memberCount })}</span>
                  <span>{formatText(t.createdOn, { date: formatDate(ws.createdAt) })}</span>
                  {ws.archived && <span className="text-slate-500">{t.archived}</span>}
                  {ws.hasPublicLink && <span className="text-amber-700">{t.publicLinkOn}</span>}
                  {ws.hasActiveInvite && <span className="text-sky-700">{t.inviteOn}</span>}
                  {ws.sharingLocked && <span className="text-rose-700">{m.sharingLockedBadge}</span>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs space-y-3">
        <h3 className="text-sm font-bold text-slate-900">{t.errorsTitle}</h3>
        {data.errors.length === 0 ? (
          <p className="text-xs text-slate-500">{t.errorsEmpty}</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {data.errors.map((err) => (
              <li key={err.id} className="py-2 space-y-0.5">
                <div className="text-[11px] text-slate-500 font-mono">
                  {formatDateTime(err.created_at)} · {err.source} · {err.code} · {err.route}
                </div>
                <div className="text-xs text-slate-800 font-mono break-words">{err.message}</div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs space-y-3">
        <h3 className="text-sm font-bold text-slate-900">{t.feedbackTitle}</h3>
        {data.feedback.length === 0 ? (
          <p className="text-xs text-slate-500">{t.feedbackEmpty}</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {data.feedback.map((fb) => (
              <li key={fb.id} className="py-2 space-y-0.5">
                <div className="text-[11px] text-slate-500">
                  {formatDateTime(fb.created_at)} · {fb.category} · {fb.status}
                </div>
                <div className="text-xs text-slate-800 whitespace-pre-wrap break-words">{fb.message}</div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
};
