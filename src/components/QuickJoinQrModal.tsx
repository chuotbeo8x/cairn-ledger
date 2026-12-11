import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  CloudUpload,
  Copy,
  Download,
  ExternalLink,
  Loader2,
  PauseCircle,
  PlayCircle,
  QrCode,
  RefreshCw,
  Share2,
  ShieldCheck,
  X,
} from 'lucide-react';
import { Lang, Workspace, WorkspaceInvite, WorkspaceMember } from '../types/ledger.ts';
import {
  buildWorkspaceJoinUrl,
  ensureWorkspaceJoinInvite,
  fetchWorkspaceInvite,
  rotateWorkspaceJoinToken,
  updateWorkspaceJoinInvite,
} from '../services/ledger/offlineAndSharingService.ts';
import { sharingErrorText } from '../services/ledger/sharingLockError.ts';
import { renderQrDataUrl } from '../core/vietqr.ts';
import { PlatformBridge } from '../core/platformBridge.ts';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock.ts';
import { useEscapeKey } from '../hooks/useEscapeKey.ts';

interface QuickJoinQrModalProps {
  workspace: Workspace;
  activeMemberCount: number;
  actorMember: WorkspaceMember;
  lang: Lang;
  isLocalMode?: boolean;
  onRequestGoogleSignIn?: () => void;
  onClose: () => void;
  onPreviewJoinLink: (joinToken: string) => void;
  onToast: (msg: string) => void;
}

export const QuickJoinQrModal: React.FC<QuickJoinQrModalProps> = ({
  workspace,
  activeMemberCount,
  actorMember,
  lang,
  isLocalMode = false,
  onRequestGoogleSignIn,
  onClose,
  onPreviewJoinLink,
  onToast,
}) => {
  const isAdmin = actorMember.base_role === 'OWNER' || actorMember.base_role === 'ADMIN';
  const [invite, setInvite] = useState<WorkspaceInvite | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [copied, setCopied] = useState(false);
  useBodyScrollLock(true);
  useEscapeKey(true, onClose);

  const inviteDepsRef = useRef({ workspace, activeMemberCount, actorMember, lang });
  useEffect(() => {
    inviteDepsRef.current = { workspace, activeMemberCount, actorMember, lang };
  });

  useEffect(() => {
    let active = true;
    if (isLocalMode) {
      setLoading(false);
      setInvite(null);
      setErrorMsg('');
      return;
    }
    setLoading(true);
    setErrorMsg('');
    const {
      workspace: currentWs,
      activeMemberCount: count,
      actorMember: currentActor,
      lang: currentLang,
    } = inviteDepsRef.current;

    const loadInvite = isAdmin
      ? ensureWorkspaceJoinInvite({
          workspace: currentWs,
          activeMemberCount: count,
          actor: currentActor,
        })
      : workspace.join_token
        ? fetchWorkspaceInvite(workspace.join_token)
        : Promise.resolve(null);

    loadInvite
      .then((res) => {
        if (!active) return;
        if (!res) {
          setErrorMsg(
            currentLang === 'vi'
              ? 'Chủ quỹ hoặc Quản trị viên chưa kích hoạt mã QR mời tham gia cho quỹ này.'
              : 'The fund Owner or Admin has not activated a Quick Join QR code yet.',
          );
          setInvite(null);
        } else {
          setInvite(res);
        }
      })
      .catch((err) => {
        if (active) setErrorMsg(sharingErrorText(err, currentLang, 'Không thể tải mã QR mời tham gia.'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [workspace.id, workspace.join_token, isAdmin, isLocalMode]);

  const joinUrl = invite ? buildWorkspaceJoinUrl(invite.join_token) : '';

  useEffect(() => {
    let active = true;
    if (!joinUrl) {
      setQrDataUrl('');
      return;
    }
    renderQrDataUrl(joinUrl, 240)
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl('');
      });
    return () => {
      active = false;
    };
  }, [joinUrl]);

  const handleCopyLink = async () => {
    if (!joinUrl) return;
    await PlatformBridge.copyText(joinUrl);
    setCopied(true);
    onToast(
      lang === 'vi'
        ? 'Đã chép link tham gia nhanh vào bộ nhớ tạm.'
        : 'Copied quick-join link to clipboard.',
    );
    setTimeout(() => setCopied(false), 1800);
  };

  const handleNativeShare = async () => {
    if (!joinUrl || !invite) return;
    const text =
      lang === 'vi'
        ? `Quét mã QR hoặc mở link để tham gia nhanh quỹ "${workspace.name}" trên FundHub:`
        : `Scan or open this link to quick-join "${workspace.name}" on FundHub:`;
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: workspace.name,
          text,
          url: joinUrl,
        });
        return;
      } catch {
        // Fallback to copy
      }
    }
    await handleCopyLink();
  };

  const handleDownloadQr = () => {
    if (!qrDataUrl || !invite) return;
    const link = document.createElement('a');
    link.href = qrDataUrl;
    const safeSlug = workspace.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/gi, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 32);
    link.download = `fundhub-join-${safeSlug || 'qr'}.png`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    onToast(lang === 'vi' ? 'Đã tải ảnh mã QR mời tham gia.' : 'Downloaded invite QR PNG.');
  };

  const handleChangeRole = async (nextRole: 'MEMBER' | 'VIEWER') => {
    if (!invite || !isAdmin || invite.default_role === nextRole) return;
    setBusy(true);
    try {
      await updateWorkspaceJoinInvite({
        joinToken: invite.join_token,
        defaultRole: nextRole,
      });
      setInvite((prev) => (prev ? { ...prev, default_role: nextRole } : prev));
      onToast(
        lang === 'vi'
          ? `Thành viên mới quét QR sẽ nhận quyền: ${nextRole === 'MEMBER' ? 'Thành viên' : 'Chỉ xem'}.`
          : `New QR joiners will receive role: ${nextRole}.`,
      );
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleToggleActive = async () => {
    if (!invite || !isAdmin) return;
    const nextActive = !invite.is_active;
    setBusy(true);
    try {
      await updateWorkspaceJoinInvite({
        joinToken: invite.join_token,
        workspaceId: workspace.id,
        isActive: nextActive,
      });
      setInvite((prev) => (prev ? { ...prev, is_active: nextActive } : prev));
      onToast(
        nextActive
          ? lang === 'vi'
            ? 'Đã bật lại mã QR mời tham gia.'
            : 'Re-enabled quick-join QR.'
          : lang === 'vi'
            ? 'Đã tạm khóa mã QR mời tham gia.'
            : 'Paused quick-join QR.',
      );
    } catch (err) {
      onToast(sharingErrorText(err, lang, ''));
    } finally {
      setBusy(false);
    }
  };

  const handleRotateToken = async () => {
    if (!invite || !isAdmin) return;
    setBusy(true);
    try {
      const nextInvite = await rotateWorkspaceJoinToken({
        workspace,
        oldToken: invite.join_token,
        defaultRole: invite.default_role,
        activeMemberCount,
        actor: actorMember,
      });
      setInvite(nextInvite);
      onToast(
        lang === 'vi'
          ? 'Đã tạo mã QR mới. Mã QR cũ đã bị vô hiệu hóa.'
          : 'Generated a new QR token. Previous QR links are revoked.',
      );
    } catch (err) {
      onToast(sharingErrorText(err, lang, ''));
    } finally {
      setBusy(false);
    }
  };

  const modalContent = (
    <div
      className="fixed inset-0 z-[90] bg-slate-950/50 flex items-center justify-center p-3 sm:p-4 animate-fade-in"
      role="dialog"
      aria-modal="true"
      aria-label={lang === 'vi' ? 'Mời nhanh bằng mã QR' : 'Quick Join via QR Code'}
      onClick={onClose}
    >
      <div
        className="w-full max-w-[390px] sm:max-w-md max-h-[calc(100dvh-1.5rem)] overflow-y-auto bg-white border border-slate-200 rounded-2xl sm:rounded-3xl shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Compact Header */}
        <div className="px-4 py-3 sm:px-5 sm:py-3.5 border-b border-slate-100 flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-brand/10 text-brand flex items-center justify-center shrink-0">
              <QrCode className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-slate-900 truncate leading-tight">
                {lang === 'vi' ? 'Mời nhanh bằng mã QR' : 'Quick Join via QR'}
              </h2>
              <p className="text-[11px] text-slate-500 truncate mt-0.5">{workspace.name}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={lang === 'vi' ? 'Đóng' : 'Close'}
            className="w-8 h-8 rounded-xl text-slate-500 hover:bg-slate-100 hover:text-slate-900 flex items-center justify-center shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-3.5 sm:p-5 space-y-3 sm:space-y-3.5">
          {isLocalMode ? (
            <div className="p-4 rounded-2xl bg-sky-50 border border-sky-200 text-sky-950 space-y-3">
              <div className="space-y-1">
                <p className="text-sm font-bold">
                  {lang === 'vi'
                    ? 'Mã mời QR cần đồng bộ Cloud'
                    : 'Quick Join QR requires Cloud Sync'}
                </p>
                <p className="text-xs text-sky-800 leading-relaxed">
                  {lang === 'vi'
                    ? 'Quỹ này đang lưu trực tiếp trên máy của bạn. Hãy đăng nhập Google để đưa quỹ lên Cloud, tạo mã QR mời thành viên và cho phép mọi người dùng trên thiết bị khác.'
                    : 'This fund is stored locally on your device. Sign in with Google to sync it to the Cloud and generate invite QR codes for members on other devices.'}
                </p>
              </div>
              {onRequestGoogleSignIn && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onRequestGoogleSignIn();
                  }}
                  className="w-full min-h-[42px] px-4 py-2.5 rounded-xl bg-brand hover:bg-brand-dark text-white text-xs font-semibold inline-flex items-center justify-center gap-2 shadow-sm transition-colors"
                >
                  <CloudUpload className="w-4 h-4" />
                  <span>
                    {lang === 'vi'
                      ? 'Đăng nhập Google & đồng bộ Cloud'
                      : 'Sign in with Google & Sync to Cloud'}
                  </span>
                </button>
              )}
            </div>
          ) : loading ? (
            <div className="py-10 flex flex-col items-center justify-center gap-2 text-xs text-slate-500">
              <Loader2 className="w-6 h-6 animate-spin text-brand" />
              <span>{lang === 'vi' ? 'Đang tạo mã QR tham gia nhanh...' : 'Preparing Quick Join QR...'}</span>
            </div>
          ) : errorMsg || !invite ? (
            <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-xs text-rose-800 space-y-1.5">
              <p className="font-semibold">
                {lang === 'vi' ? 'Không thể tạo mã mời' : 'Unable to load invite QR'}
              </p>
              <p>{errorMsg}</p>
            </div>
          ) : (
            <>
              {/* Compact QR Display Area (Fits comfortably on mobile without scrolling) */}
              <div className="rounded-2xl bg-slate-50/80 border border-slate-200/80 px-3 py-3 sm:p-4 flex flex-col items-center text-center gap-2">
                <div className="relative bg-white p-2 sm:p-2.5 rounded-2xl border border-slate-200 shadow-2xs">
                  {qrDataUrl ? (
                    <img
                      src={qrDataUrl}
                      alt={`QR Quick Join ${workspace.name}`}
                      className={`w-40 h-40 sm:w-48 sm:h-48 object-contain transition-opacity ${
                        invite.is_active ? 'opacity-100' : 'opacity-25'
                      }`}
                    />
                  ) : (
                    <div className="w-40 h-40 sm:w-48 sm:h-48 flex items-center justify-center text-slate-400">
                      <Loader2 className="w-6 h-6 animate-spin" />
                    </div>
                  )}
                  {!invite.is_active && (
                    <div className="absolute inset-0 flex items-center justify-center">
                      <span className="px-2.5 py-1 rounded-lg bg-slate-900/90 text-white text-[11px] font-semibold shadow">
                        {lang === 'vi' ? 'Đang tạm khóa' : 'Paused'}
                      </span>
                    </div>
                  )}
                </div>

                <div className="text-[11px] text-slate-600 leading-snug">
                  <span className="font-semibold text-slate-800">
                    {lang === 'vi'
                      ? 'Quét bằng camera hoặc Zalo để vào quỹ'
                      : 'Scan with camera to join instantly'}
                  </span>
                  <span aria-hidden="true" className="mx-1.5 text-slate-300">·</span>
                  <span className="font-medium text-brand">
                    {invite.default_role === 'MEMBER'
                      ? lang === 'vi'
                        ? 'Quyền: Thành viên'
                        : 'Role: Member'
                      : lang === 'vi'
                        ? 'Quyền: Chỉ xem'
                        : 'Role: Viewer'}
                  </span>
                </div>
              </div>

              {/* Deep-link Bar + 3 Primary Actions */}
              <div className="space-y-2">
                <div className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50/90 px-2.5 py-1.5">
                  <span className="font-mono text-[11px] text-slate-700 truncate flex-1 select-all">
                    {joinUrl}
                  </span>
                  <button
                    type="button"
                    onClick={handleCopyLink}
                    className="h-7 px-2.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-[11px] font-semibold text-slate-700 inline-flex items-center gap-1 shrink-0"
                  >
                    {copied ? (
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>{copied ? (lang === 'vi' ? 'Đã chép' : 'Copied') : lang === 'vi' ? 'Chép' : 'Copy'}</span>
                  </button>
                </div>

                <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
                  <button
                    type="button"
                    onClick={handleNativeShare}
                    className="h-9 sm:min-h-[38px] px-2 rounded-xl bg-brand text-white hover:bg-brand-hover text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
                  >
                    <Share2 className="w-3.5 h-3.5 shrink-0" />
                    <span>{lang === 'vi' ? 'Chia sẻ' : 'Share'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadQr}
                    disabled={!qrDataUrl}
                    className="h-9 sm:min-h-[38px] px-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center justify-center gap-1.5 transition-colors disabled:opacity-45 whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5 shrink-0" />
                    <span>{lang === 'vi' ? 'Tải QR' : 'Save QR'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onPreviewJoinLink(invite.join_token);
                    }}
                    className="h-9 sm:min-h-[38px] px-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
                  >
                    <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                    <span>{lang === 'vi' ? 'Xem thử' : 'Preview'}</span>
                  </button>
                </div>
              </div>

              {/* Compact Admin Controls */}
              {isAdmin && (
                <div className="pt-2.5 border-t border-slate-100 space-y-2">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-slate-700 inline-flex items-center gap-1.5 min-w-0">
                      <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      <span className="truncate">{lang === 'vi' ? 'Quyền người mới' : 'New joiner role'}</span>
                    </span>
                    <div className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 border border-slate-200 shrink-0">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleChangeRole('MEMBER')}
                        className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap ${
                          invite.default_role === 'MEMBER'
                            ? 'bg-white text-slate-900 shadow-2xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {lang === 'vi' ? 'Thành viên' : 'Member'}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleChangeRole('VIEWER')}
                        className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap ${
                          invite.default_role === 'VIEWER'
                            ? 'bg-white text-slate-900 shadow-2xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {lang === 'vi' ? 'Chỉ xem' : 'Viewer'}
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5 sm:gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleToggleActive}
                      className={`h-9 px-2.5 rounded-xl border text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors disabled:opacity-45 whitespace-nowrap ${
                        invite.is_active
                          ? 'border-amber-200 bg-amber-50/70 text-amber-900 hover:bg-amber-50'
                          : 'border-emerald-200 bg-emerald-50/70 text-emerald-800 hover:bg-emerald-50'
                      }`}
                    >
                      {invite.is_active ? (
                        <>
                          <PauseCircle className="w-3.5 h-3.5 shrink-0" />
                          <span>{lang === 'vi' ? 'Tạm khóa mã' : 'Pause QR'}</span>
                        </>
                      ) : (
                        <>
                          <PlayCircle className="w-3.5 h-3.5 shrink-0" />
                          <span>{lang === 'vi' ? 'Bật lại mã' : 'Resume QR'}</span>
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleRotateToken}
                      className="h-9 px-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center justify-center gap-1.5 transition-colors disabled:opacity-45 whitespace-nowrap"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${busy ? 'animate-spin' : ''}`} />
                      <span>{lang === 'vi' ? 'Đổi mã mới' : 'Rotate QR'}</span>
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );

  if (typeof document === 'undefined') return modalContent;
  return createPortal(modalContent, document.body);
};
