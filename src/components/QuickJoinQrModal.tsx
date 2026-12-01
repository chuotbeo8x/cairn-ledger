import React, { useEffect, useState } from 'react';
import {
  Check,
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
} from '../services/ledgerService.ts';
import { renderQrDataUrl } from '../core/vietqr.ts';
import { PlatformBridge } from '../core/platformBridge.ts';

interface QuickJoinQrModalProps {
  workspace: Workspace;
  activeMemberCount: number;
  actorMember: WorkspaceMember;
  lang: Lang;
  onClose: () => void;
  onPreviewJoinLink: (joinToken: string) => void;
  onToast: (msg: string) => void;
}

export const QuickJoinQrModal: React.FC<QuickJoinQrModalProps> = ({
  workspace,
  activeMemberCount,
  actorMember,
  lang,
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

  useEffect(() => {
    let active = true;
    setLoading(true);
    setErrorMsg('');

    const loadInvite = isAdmin
      ? ensureWorkspaceJoinInvite({
          workspace,
          activeMemberCount,
          actor: actorMember,
        })
      : workspace.join_token
        ? fetchWorkspaceInvite(workspace.join_token)
        : Promise.resolve(null);

    loadInvite
      .then((res) => {
        if (!active) return;
        if (!res) {
          setErrorMsg(
            lang === 'vi'
              ? 'Chủ quỹ hoặc Quản trị viên chưa kích hoạt mã QR mời tham gia cho quỹ này.'
              : 'The fund Owner or Admin has not activated a Quick Join QR code yet.',
          );
          setInvite(null);
        } else {
          setInvite(res);
        }
      })
      .catch((err) => {
        if (active) setErrorMsg((err as Error).message || 'Không thể tải mã QR mời tham gia.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [workspace.id, workspace.join_token, isAdmin]);

  const joinUrl = invite ? buildWorkspaceJoinUrl(invite.join_token) : '';

  useEffect(() => {
    let active = true;
    if (!joinUrl) {
      setQrDataUrl('');
      return;
    }
    renderQrDataUrl(joinUrl, 280)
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
      onToast((err as Error).message);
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
      onToast((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[2px] flex items-center justify-center p-4 overflow-y-auto"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md bg-white border border-slate-200 rounded-3xl shadow-2xl overflow-hidden my-auto"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-brand/10 text-brand flex items-center justify-center shrink-0">
              <QrCode className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-slate-900 truncate">
                {lang === 'vi' ? 'Mời nhanh bằng mã QR' : 'Quick Join via QR Code'}
              </h2>
              <p className="text-xs text-slate-500 truncate">{workspace.name}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={lang === 'vi' ? 'Đóng' : 'Close'}
            className="w-8 h-8 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 flex items-center justify-center shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {loading ? (
            <div className="py-12 flex flex-col items-center justify-center gap-2.5 text-xs text-slate-500">
              <Loader2 className="w-6 h-6 animate-spin text-brand" />
              <span>{lang === 'vi' ? 'Đang tạo mã QR tham gia nhanh...' : 'Preparing Quick Join QR...'}</span>
            </div>
          ) : errorMsg || !invite ? (
            <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-xs text-rose-800 space-y-2">
              <p className="font-semibold">
                {lang === 'vi' ? 'Không thể tạo mã mời' : 'Unable to load invite QR'}
              </p>
              <p>{errorMsg}</p>
            </div>
          ) : (
            <>
              {/* QR Card */}
              <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 flex flex-col items-center text-center space-y-3">
                <div className="relative bg-white p-3 rounded-2xl border border-slate-200 shadow-xs">
                  {qrDataUrl ? (
                    <img
                      src={qrDataUrl}
                      alt={`QR Quick Join ${workspace.name}`}
                      className={`w-52 h-52 object-contain transition-opacity ${
                        invite.is_active ? 'opacity-100' : 'opacity-25'
                      }`}
                    />
                  ) : (
                    <div className="w-52 h-52 flex items-center justify-center text-slate-400">
                      <Loader2 className="w-6 h-6 animate-spin" />
                    </div>
                  )}
                  {!invite.is_active && (
                    <div className="absolute inset-0 flex items-center justify-center">
                      <span className="px-3 py-1.5 rounded-xl bg-slate-900/90 text-white text-xs font-bold shadow">
                        {lang === 'vi' ? 'Đang tạm khóa' : 'Paused'}
                      </span>
                    </div>
                  )}
                </div>

                <div className="space-y-1 max-w-xs">
                  <p className="text-xs font-semibold text-slate-800">
                    {lang === 'vi'
                      ? 'Thành viên quét mã bằng camera hoặc Zalo để mở link tham gia ngay'
                      : 'Scan with phone camera to open the deep-link and join instantly'}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {lang === 'vi'
                      ? `Quyền khi tham gia: ${invite.default_role === 'MEMBER' ? 'Thành viên' : 'Chỉ xem'}`
                      : `Default role: ${invite.default_role === 'MEMBER' ? 'Member' : 'Viewer'}`}
                  </p>
                </div>
              </div>

              {/* Deep-link box */}
              <div className="space-y-2">
                <div className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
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
                    <span>{copied ? (lang === 'vi' ? 'Đã chép' : 'Copied') : (lang === 'vi' ? 'Chép' : 'Copy')}</span>
                  </button>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={handleNativeShare}
                    className="min-h-[38px] px-2.5 rounded-xl bg-brand text-white hover:bg-brand-hover text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <Share2 className="w-3.5 h-3.5 shrink-0" />
                    <span>{lang === 'vi' ? 'Chia sẻ' : 'Share'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadQr}
                    disabled={!qrDataUrl}
                    className="min-h-[38px] px-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center justify-center gap-1.5 transition-colors disabled:opacity-45"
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
                    className="min-h-[38px] px-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                    <span>{lang === 'vi' ? 'Xem thử' : 'Preview'}</span>
                  </button>
                </div>
              </div>

              {/* Admin Controls: Default Role + Pause + Rotate Token */}
              {isAdmin && (
                <div className="pt-3 border-t border-slate-200/90 space-y-3">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-slate-700 inline-flex items-center gap-1.5">
                      <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                      <span>{lang === 'vi' ? 'Quyền cho người mới' : 'Role for new joiners'}</span>
                    </span>
                    <div className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 border border-slate-200">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleChangeRole('MEMBER')}
                        className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors ${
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
                        className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors ${
                          invite.default_role === 'VIEWER'
                            ? 'bg-white text-slate-900 shadow-2xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {lang === 'vi' ? 'Chỉ xem' : 'Viewer'}
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleToggleActive}
                      className={`min-h-[36px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors disabled:opacity-45 ${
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
                      className="min-h-[36px] px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center justify-center gap-1.5 transition-colors disabled:opacity-45"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${busy ? 'animate-spin' : ''}`} />
                      <span>{lang === 'vi' ? 'Đổi mã QR mới' : 'Rotate QR'}</span>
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
};
