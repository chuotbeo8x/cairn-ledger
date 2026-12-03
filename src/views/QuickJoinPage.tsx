import React, { useEffect, useState } from 'react';
import { User } from 'firebase/auth';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Landmark,
  Loader2,
  QrCode,
  ShieldCheck,
  UserPlus,
  Users,
} from 'lucide-react';
import { Lang, UserProfile, Workspace, WorkspaceInvite } from '../types/ledger.ts';
import { fetchWorkspaceInvite, joinWorkspaceViaToken } from '../services/ledgerService.ts';
import { signInWithGoogle } from '../lib/firebase.ts';
import { useDict } from '../i18n/translations.ts';
import { LangFlag } from '../components/LangFlag.tsx';

interface QuickJoinPageProps {
  joinToken: string;
  user: User | null;
  userProfile: UserProfile | null;
  workspaces: Workspace[];
  lang: Lang;
  onToggleLang: () => void;
  onJoinedWorkspace: (workspaceId: string) => void;
  onExitToApp: () => void;
}

export const QuickJoinPage: React.FC<QuickJoinPageProps> = ({
  joinToken,
  user,
  userProfile,
  workspaces,
  lang,
  onToggleLang,
  onJoinedWorkspace,
  onExitToApp,
}) => {
  const t = useDict(lang);
  const [invite, setInvite] = useState<WorkspaceInvite | null>(null);
  const [loading, setLoading] = useState(true);
  const [signingIn, setSigningIn] = useState(false);
  const [joining, setJoining] = useState(false);
  const [joinedSuccess, setJoinedSuccess] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [displayName, setDisplayName] = useState('');

  // Inject strict noindex meta for tokenized invite deep-link
  useEffect(() => {
    const meta = document.createElement('meta');
    meta.name = 'robots';
    meta.content = 'noindex, nofollow';
    document.head.appendChild(meta);
    return () => {
      document.head.removeChild(meta);
    };
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setErrorMsg('');
    fetchWorkspaceInvite(joinToken)
      .then((res) => {
        if (active) setInvite(res);
      })
      .catch((err) => {
        if (active) setErrorMsg((err as Error).message || 'Không thể tải lời mời.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [joinToken]);

  useEffect(() => {
    if (!displayName && (userProfile?.display_name || user?.displayName || user?.email)) {
      setDisplayName(
        (userProfile?.display_name || user?.displayName || user?.email?.split('@')[0] || '').slice(
          0,
          120,
        ),
      );
    }
  }, [userProfile?.display_name, user?.displayName, user?.email]);

  const alreadyMember = Boolean(
    user && invite && workspaces.some((w) => w.id === invite.workspace_id),
  );

  const handleSignIn = async () => {
    setSigningIn(true);
    setErrorMsg('');
    try {
      await signInWithGoogle();
    } catch (err) {
      setErrorMsg((err as Error).message || 'Đăng nhập không thành công.');
    } finally {
      setSigningIn(false);
    }
  };

  const handleJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!invite || !user || !displayName.trim()) return;
    setJoining(true);
    setErrorMsg('');
    try {
      const res = await joinWorkspaceViaToken({
        joinToken: invite.join_token,
        displayName,
        email: user.email || undefined,
        avatarUrl: user.photoURL || undefined,
        userProfile,
      });
      setJoinedSuccess(true);
      setTimeout(() => {
        onJoinedWorkspace(res.workspaceId);
      }, 650);
    } catch (err) {
      setErrorMsg((err as Error).message || 'Không thể tham gia quỹ lúc này.');
    } finally {
      setJoining(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#EDF1F7] flex flex-col">
      {/* Compact Brand Header */}
      <header className="px-4 sm:px-6 py-4 flex items-center justify-between max-w-xl w-full mx-auto">
        <button
          type="button"
          onClick={onExitToApp}
          className="inline-flex items-center gap-2 text-xs font-semibold text-slate-600 hover:text-slate-950 transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>{lang === 'vi' ? 'Về FundHub' : 'Back to FundHub'}</span>
        </button>
        <button
          type="button"
          onClick={onToggleLang}
          aria-label={lang === 'vi' ? 'Switch to English' : 'Chuyển sang Tiếng Việt'}
          title={lang === 'vi' ? 'Tiếng Việt (Bấm để chuyển English)' : 'English (Click for Tiếng Việt)'}
          className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 inline-flex items-center justify-center transition-colors"
        >
          <LangFlag lang={lang} className="w-[22px] h-[15px]" />
        </button>
      </header>

      <main className="flex-1 flex items-center justify-center px-4 pb-12 pt-2">
        <div className="w-full max-w-md bg-white border border-slate-200/95 rounded-3xl shadow-sm overflow-hidden">
          {/* Top Brand Strip */}
          <div className="px-6 pt-6 pb-5 border-b border-slate-100 flex items-center gap-3">
            <img
              src="/assets/aistudio/logo-fundhub_9886d8fa.svg"
              alt="FundHub"
              className="w-10 h-10 object-contain shrink-0"
            />
            <div className="min-w-0">
              <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-brand">
                <QrCode className="w-3.5 h-3.5" />
                <span>{lang === 'vi' ? 'Tham gia nhanh qua mã QR' : 'Quick Join via QR'}</span>
              </div>
              <h1 className="text-base font-extrabold text-slate-900 truncate">
                {lang === 'vi' ? 'Lời mời vào sổ quỹ chung' : 'Workspace Invitation'}
              </h1>
            </div>
          </div>

          <div className="p-6 space-y-5">
            {loading ? (
              <div className="py-10 flex flex-col items-center justify-center gap-2.5 text-xs text-slate-500">
                <Loader2 className="w-6 h-6 animate-spin text-brand" />
                <span>{lang === 'vi' ? 'Đang kiểm tra mã mời...' : 'Verifying join token...'}</span>
              </div>
            ) : !invite || !invite.is_active || invite.workspace_mode === 'PERSONAL' ? (
              <div className="space-y-4 text-center py-4">
                <div className="w-12 h-12 rounded-2xl bg-rose-50 border border-rose-200 text-rose-600 flex items-center justify-center mx-auto">
                  <AlertCircle className="w-6 h-6" />
                </div>
                <div className="space-y-1.5">
                  <h2 className="text-base font-bold text-slate-900">
                    {!invite
                      ? lang === 'vi'
                        ? 'Mã mời không tồn tại'
                        : 'Invite link not found'
                      : invite.workspace_mode === 'PERSONAL'
                        ? lang === 'vi'
                          ? 'Quỹ cá nhân không hỗ trợ mời thành viên'
                          : 'Personal funds do not support QR invites'
                        : lang === 'vi'
                          ? 'Mã QR mời tham gia đã bị khóa hoặc đổi mới'
                          : 'This invite QR is paused or revoked'}
                  </h2>
                  <p className="text-xs text-slate-500 leading-relaxed">
                    {invite?.workspace_mode === 'PERSONAL'
                      ? lang === 'vi'
                        ? 'Đây là sổ quỹ cá nhân dùng riêng nên không thể tham gia qua mã QR.'
                        : 'This is a private personal fund and cannot be joined via QR code.'
                      : lang === 'vi'
                        ? 'Hãy nhờ Chủ quỹ hoặc Quản trị viên mở lại mã QR mới nhất để quét lại.'
                        : 'Please ask the fund Owner or Admin to share their latest Quick Join QR code.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onExitToApp}
                  className="w-full min-h-[44px] rounded-xl bg-brand text-white hover:bg-brand-hover text-sm font-semibold transition-colors"
                >
                  {lang === 'vi' ? 'Quay về trang chủ' : 'Return to Home'}
                </button>
              </div>
            ) : (
              <>
                {/* Invited Workspace Summary Card */}
                <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-lg font-extrabold text-slate-900 break-words">
                        {invite.workspace_name}
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5">
                        {lang === 'vi' ? 'Người mời:' : 'Invited by:'}{' '}
                        <span className="font-semibold text-slate-700">{invite.inviter_name}</span>
                      </div>
                    </div>
                    <span className="px-2 py-0.5 rounded-lg bg-white border border-slate-200 text-[11px] font-bold text-slate-700 shrink-0">
                      {t.modes[invite.workspace_mode]}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200/80 text-xs text-slate-600">
                    <span className="inline-flex items-center gap-1">
                      <Users className="w-3.5 h-3.5 text-slate-400" />
                      <strong className="font-mono text-slate-800">{invite.member_count}</strong>{' '}
                      {lang === 'vi' ? 'thành viên' : 'members'}
                    </span>
                    <span className="text-slate-300">·</span>
                    <span className="font-mono font-semibold text-slate-700">
                      {invite.base_currency}
                    </span>
                    <span className="text-slate-300">·</span>
                    <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                      <ShieldCheck className="w-3.5 h-3.5" />
                      {invite.default_role === 'MEMBER'
                        ? lang === 'vi'
                          ? 'Quyền Thành viên'
                          : 'Member role'
                        : lang === 'vi'
                          ? 'Quyền Chỉ xem'
                          : 'Viewer role'}
                    </span>
                  </div>
                </div>

                {errorMsg && (
                  <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-medium text-rose-800">
                    {errorMsg}
                  </div>
                )}

                {joinedSuccess ? (
                  <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-center space-y-2">
                    <CheckCircle2 className="w-8 h-8 text-emerald-600 mx-auto" />
                    <div className="text-sm font-bold text-emerald-900">
                      {lang === 'vi' ? 'Đã tham gia quỹ thành công!' : 'Joined workspace successfully!'}
                    </div>
                    <p className="text-xs text-emerald-800">
                      {lang === 'vi' ? 'Đang mở sổ quỹ cho bạn...' : 'Opening workspace...'}
                    </p>
                  </div>
                ) : alreadyMember ? (
                  <div className="space-y-3">
                    <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center gap-2.5 text-xs font-semibold text-emerald-900">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span>
                        {lang === 'vi'
                          ? 'Tài khoản của bạn đã là thành viên của quỹ này.'
                          : 'Your account is already a member of this workspace.'}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => onJoinedWorkspace(invite.workspace_id)}
                      className="w-full min-h-[46px] rounded-xl bg-brand text-white hover:bg-brand-hover text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors"
                    >
                      <span>{lang === 'vi' ? 'Mở quỹ ngay' : 'Open Workspace'}</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  </div>
                ) : !user ? (
                  <div className="space-y-3">
                    <p className="text-xs text-slate-600 leading-relaxed">
                      {lang === 'vi'
                        ? 'Đăng nhập bằng tài khoản Google để xác nhận danh tính và tham gia ngay vào sổ quỹ này.'
                        : 'Sign in with Google to verify your identity and join this workspace immediately.'}
                    </p>
                    <button
                      type="button"
                      disabled={signingIn}
                      onClick={handleSignIn}
                      className="w-full min-h-[46px] rounded-xl bg-brand text-white hover:bg-brand-hover text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
                    >
                      {signingIn ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <UserPlus className="w-4 h-4" />
                      )}
                      <span>
                        {lang === 'vi'
                          ? 'Đăng nhập Google để tham gia'
                          : 'Sign in with Google to Join'}
                      </span>
                    </button>
                  </div>
                ) : (
                  <form onSubmit={handleJoin} className="space-y-4">
                    <div className="space-y-1.5">
                      <label className="block text-xs font-semibold text-slate-700">
                        {lang === 'vi' ? 'Tên hiển thị của bạn trong quỹ' : 'Your display name in this fund'}
                      </label>
                      <input
                        type="text"
                        required
                        maxLength={120}
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        placeholder={lang === 'vi' ? 'Nhập tên để mọi người dễ nhận ra...' : 'Enter your name...'}
                        className="w-full h-11 rounded-xl border border-slate-300 px-3.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand/30"
                      />
                    </div>

                    {userProfile?.payment_account_no && (
                      <div className="rounded-xl bg-sky-50/70 border border-sky-200/80 px-3 py-2 text-[11px] text-sky-900 flex items-center gap-2">
                        <Landmark className="w-3.5 h-3.5 text-sky-700 shrink-0" />
                        <span>
                          {lang === 'vi'
                            ? 'Tài khoản ngân hàng nhận tiền trong Hồ sơ cá nhân sẽ tự động liên kết vào quỹ này.'
                            : 'Your global payout bank details will automatically link to this fund.'}
                        </span>
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={joining || !displayName.trim()}
                      className="w-full min-h-[46px] rounded-xl bg-brand text-white hover:bg-brand-hover text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
                    >
                      {joining ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <UserPlus className="w-4 h-4" />
                      )}
                      <span>
                        {joining
                          ? lang === 'vi'
                            ? 'Đang tham gia quỹ...'
                            : 'Joining workspace...'
                          : lang === 'vi'
                            ? 'Tham gia quỹ ngay'
                            : 'Join Workspace Now'}
                      </span>
                    </button>
                  </form>
                )}
              </>
            )}
          </div>
        </div>
      </main>
    </div>
  );
};
