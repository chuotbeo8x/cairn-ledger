import React, { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { HardDrive, RefreshCw, X } from 'lucide-react';
import { onAuthStateChanged, User } from 'firebase/auth';
import { auth, signInWithGoogle } from './lib/firebaseAuth.ts';
import {
  type AppSessionUser,
  createLocalAuthUser,
  isLocalModePreferred,
  setActiveStorageMode,
  setLocalModePreferred,
} from './lib/localMode.ts';
import { countLocalWorkspaces } from './lib/localDocumentDb.ts';
import { Lang } from './types/ledger.ts';
import { useDict } from './i18n/translations.ts';
import { AppShellSkeleton, ViewChunkSkeleton } from './components/LoadingSkeletons.tsx';
import {
  getSavedSessionWorkspaceHint,
  loadLastWorkspaceId,
  loadUserPreferences,
} from './core/userPreferences.ts';
import { useServiceWorkerUpdate } from './hooks/usePWAInstall.ts';
import { LangFlag } from './components/LangFlag.tsx';
import { GoogleSignInButton } from './components/GoogleSignInButton.tsx';
import { emitToast, ToastHost } from './components/ToastHost.tsx';
import type { LegalPageType } from './views/LegalPageView.tsx';

const LandingPageView = lazy(() =>
  import('./views/LandingPageView.tsx').then((m) => ({ default: m.LandingPageView })),
);
const PublicCyclePage = lazy(() =>
  import('./views/PublicCyclePage.tsx').then((m) => ({ default: m.PublicCyclePage })),
);
const QuickJoinPage = lazy(() =>
  import('./views/QuickJoinPage.tsx').then((m) => ({ default: m.QuickJoinPage })),
);
const LegalPageView = lazy(() =>
  import('./views/LegalPageView.tsx').then((m) => ({ default: m.LegalPageView })),
);
const AuthenticatedApp = lazy(() =>
  import('./AuthenticatedApp.tsx').then((m) => ({ default: m.AuthenticatedApp })),
);

function parsePublicRoute(): { publicToken: string; claimToken?: string; memberId?: string } | null {
  const path = window.location.pathname;
  const match = path.match(/^\/p\/([A-Za-z0-9_-]+)/);
  if (!match) return null;
  const hashRaw = window.location.hash.replace(/^#/, '');
  const hashParams = new URLSearchParams(hashRaw);
  const queryParams = new URLSearchParams(window.location.search);
  return {
    publicToken: match[1],
    claimToken: hashParams.get('m') || queryParams.get('m') || undefined,
    memberId: hashParams.get('u') || queryParams.get('u') || undefined,
  };
}

function parseJoinRoute(): string | null {
  const path = window.location.pathname;
  const match = path.match(/^\/join\/([A-Za-z0-9_-]+)/);
  if (match) return match[1];
  const queryToken = new URLSearchParams(window.location.search).get('join');
  if (queryToken && /^[A-Za-z0-9_-]{8,128}$/.test(queryToken)) return queryToken;
  return null;
}

function parseLegalRoute(): LegalPageType | null {
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  if (path === '/privacy') return 'privacy';
  if (path === '/terms') return 'terms';
  return null;
}

export default function App() {
  const [lang, setLang] = useState<Lang>('vi');
  const t = useDict(lang);

  const [publicRoute, setPublicRoute] = useState<{
    publicToken: string;
    claimToken?: string;
    memberId?: string;
  } | null>(() => parsePublicRoute());
  const [joinTokenRoute, setJoinTokenRoute] = useState<string | null>(() => parseJoinRoute());
  const [legalRoute, setLegalRoute] = useState<LegalPageType | null>(() => parseLegalRoute());
  const [isImportRoute, setIsImportRoute] = useState(() =>
    /^\/import\/?$/.test(window.location.pathname),
  );

  const [user, setUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [signingIn, setSigningIn] = useState(false);
  const [localMode, setLocalMode] = useState<boolean>(() => isLocalModePreferred());
  const [localBootReady, setLocalBootReady] = useState<boolean>(() => !isLocalModePreferred());
  const [localFundCount, setLocalFundCount] = useState<number>(0);
  const localUser = useMemo<AppSessionUser>(() => createLocalAuthUser('vi'), []);
  const { updateAvailable, applyUpdate, dismissUpdate } = useServiceWorkerUpdate();

  const pwaUpdateBanner = updateAvailable ? (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-20 lg:bottom-6 left-4 lg:left-6 z-[60] max-w-[calc(100vw-2rem)] sm:max-w-sm bg-slate-900 text-white text-xs px-3.5 py-2.5 rounded-2xl shadow-xl border border-slate-700/80 flex items-center gap-2.5 animate-fade-in"
    >
      <RefreshCw className="w-3.5 h-3.5 text-sky-400 shrink-0" />
      <span className="font-medium truncate">
        {lang === 'vi' ? 'Đã có phiên bản FundHub mới' : 'A new FundHub version is ready'}
      </span>
      <button
        type="button"
        onClick={applyUpdate}
        className="px-2.5 py-1 rounded-lg bg-brand hover:bg-brand-hover text-white font-semibold shrink-0 transition-colors"
      >
        {lang === 'vi' ? 'Tải lại' : 'Reload'}
      </button>
      <button
        type="button"
        onClick={dismissUpdate}
        aria-label={lang === 'vi' ? 'Đóng thông báo cập nhật' : 'Dismiss update notice'}
        className="w-6 h-6 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 inline-flex items-center justify-center shrink-0 transition-colors"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  ) : null;

  useEffect(() => {
    const onPopState = () => {
      setPublicRoute(parsePublicRoute());
      setJoinTokenRoute(parseJoinRoute());
      setLegalRoute(parseLegalRoute());
      setIsImportRoute(/^\/import\/?$/.test(window.location.pathname));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    let hadUser = false;
    const unsub = onAuthStateChanged(auth, (u) => {
      if (u) {
        hadUser = true;
        setActiveStorageMode('cloud');
        setLocalModePreferred(false);
        setLocalMode(false);
      } else if (hadUser) {
        hadUser = false;
        setActiveStorageMode(isLocalModePreferred() ? 'local' : 'cloud');
        void import('./lib/firebase.ts').then((m) => m.purgeClientSessionCaches());
      }
      setUser(u);
      setAuthLoading(false);
    });
    return () => unsub();
  }, []);

  // Ensure an offline Local Mode user is never blocked if Firebase Auth takes long to resolve
  useEffect(() => {
    if (!authLoading || !localMode) return;
    const timer = setTimeout(() => {
      setAuthLoading(false);
    }, 1500);
    return () => clearTimeout(timer);
  }, [authLoading, localMode]);

  // Only keep persisted auto-entry into Local Mode if at least 1 local fund exists in IndexedDB
  useEffect(() => {
    if (localBootReady) return;
    let cancelled = false;
    void countLocalWorkspaces()
      .then((count) => {
        if (cancelled) return;
        setLocalFundCount(count);
        if (count === 0) {
          setLocalModePreferred(false);
          setActiveStorageMode('cloud');
          setLocalMode(false);
        }
      })
      .finally(() => {
        if (!cancelled) setLocalBootReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, [localBootReady]);

  // Refresh count of locally saved funds while on landing / unauthenticated routes
  useEffect(() => {
    if (user || localMode) return;
    let cancelled = false;
    void countLocalWorkspaces().then((count) => {
      if (!cancelled) setLocalFundCount(count);
    });
    return () => {
      cancelled = true;
    };
  }, [user, localMode]);

  const handleToggleLang = useCallback(() => {
    setLang((prev) => (prev === 'vi' ? 'en' : 'vi'));
  }, []);

  const navigateLegal = useCallback((path: '/' | '/privacy/' | '/terms/') => {
    window.history.pushState({}, '', path);
    setLegalRoute(parseLegalRoute());
    window.scrollTo(0, 0);
  }, []);

  const handleOpenPublicRoute = useCallback(
    (publicToken: string, claimToken?: string, memberId?: string) => {
      const url = claimToken
        ? `/p/${publicToken}#m=${encodeURIComponent(claimToken)}`
        : memberId
          ? `/p/${publicToken}#u=${encodeURIComponent(memberId)}`
          : `/p/${publicToken}`;
      window.history.pushState({}, '', url);
      setPublicRoute({ publicToken, claimToken, memberId });
    },
    [],
  );

  const handleExitPublicRoute = useCallback(() => {
    window.history.pushState({}, '', '/');
    setPublicRoute(null);
  }, []);

  const handleOpenJoinRoute = useCallback((joinToken: string) => {
    window.history.pushState({}, '', `/join/${encodeURIComponent(joinToken)}`);
    setJoinTokenRoute(joinToken);
  }, []);

  const handleExitJoinRoute = useCallback(() => {
    window.history.pushState({}, '', '/');
    setJoinTokenRoute(null);
  }, []);

  const handleClearImportRoute = useCallback(() => {
    setIsImportRoute(false);
    if (/^\/import\/?$/.test(window.location.pathname)) {
      window.history.replaceState({}, '', '/');
    }
  }, []);

  const handleEnterLocalMode = useCallback(
    (openImport = false) => {
      if (localFundCount > 0) {
        setLocalModePreferred(true);
      }
      setActiveStorageMode('local');
      setLocalBootReady(true);
      setLocalMode(true);
      if (openImport) {
        setIsImportRoute(true);
      }
    },
    [localFundCount],
  );

  const handleExitLocalMode = useCallback(() => {
    setLocalModePreferred(false);
    setActiveStorageMode('cloud');
    setLocalMode(false);
    void countLocalWorkspaces().then(setLocalFundCount);
  }, []);

  const handleSignInWithGoogle = useCallback(async () => {
    setSigningIn(true);
    try {
      await signInWithGoogle();
    } catch (err) {
      emitToast((err as Error).message);
    } finally {
      setSigningIn(false);
    }
  }, []);

  // 1. Unauthenticated / Zalo Public Route (/p/:publicToken?m=:claimToken)
  if (publicRoute) {
    return (
      <Suspense
        fallback={
          <div className="min-h-screen bg-[#EDF1F7] p-6 max-w-2xl mx-auto">
            <ViewChunkSkeleton />
          </div>
        }
      >
        <PublicCyclePage
          publicToken={publicRoute.publicToken}
          claimToken={publicRoute.claimToken}
          initialMemberId={publicRoute.memberId}
          lang={lang}
          onExitToApp={handleExitPublicRoute}
        />
      </Suspense>
    );
  }

  // 1b. Public Legal Routes (/privacy/ & /terms/)
  if (legalRoute) {
    return (
      <Suspense
        fallback={
          <div className="min-h-screen bg-[#EDF1F7] p-6 max-w-3xl mx-auto">
            <ViewChunkSkeleton />
          </div>
        }
      >
        <LegalPageView
          type={legalRoute}
          lang={lang}
          onToggleLang={handleToggleLang}
          onNavigate={navigateLegal}
        />
      </Suspense>
    );
  }

  // 2. Loading Auth / Local Mode Check
  if (authLoading || !localBootReady) {
    const sessionHint = getSavedSessionWorkspaceHint();
    if (!joinTokenRoute && !isImportRoute && sessionHint.hasSavedSession) {
      return (
        <>
          <AppShellSkeleton hasWorkspaceHint={sessionHint.hasWorkspace} />
          {pwaUpdateBanner}
        </>
      );
    }
    return (
      <>
        <div className="min-h-screen bg-white flex flex-col items-center justify-center gap-3 text-sm text-slate-500">
          <img
            src="/assets/aistudio/logo-fundhub_9886d8fa.svg"
            alt="FundHub"
            className="w-12 h-12 object-contain"
          />
          <span>{lang === 'vi' ? 'Đang kết nối FundHub...' : 'Connecting FundHub...'}</span>
        </div>
        {pwaUpdateBanner}
      </>
    );
  }

  // 2b. Unauthenticated Quick Join QR Deep-Link Route (/join/:joinToken)
  if (!user && joinTokenRoute) {
    return (
      <Suspense
        fallback={
          <div className="min-h-screen bg-[#EDF1F7] p-6 max-w-md mx-auto">
            <ViewChunkSkeleton />
          </div>
        }
      >
        <QuickJoinPage
          joinToken={joinTokenRoute}
          user={null}
          userProfile={null}
          workspaces={[]}
          lang={lang}
          onToggleLang={handleToggleLang}
          onJoinedWorkspace={handleExitJoinRoute}
          onExitToApp={handleExitJoinRoute}
        />
      </Suspense>
    );
  }

  // 3a. Dedicated /import route when NOT signed in and NOT in local mode
  if (!user && !localMode && isImportRoute) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex flex-col items-center justify-center px-6 py-10">
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-3xl p-6 sm:p-8 shadow-sm space-y-5">
          <div className="flex items-center gap-3">
            <img
              src="/assets/aistudio/logo-fundhub_9886d8fa.svg"
              alt="FundHub"
              className="w-10 h-10 object-contain shrink-0"
            />
            <div>
              <h1 className="text-lg font-bold text-slate-900">
                {lang === 'vi' ? 'Khôi phục Quỹ Cũ' : 'Restore Previous Fund'}
              </h1>
              <p className="text-xs text-slate-500">FundHub — Your Funds, One Place</p>
            </div>
          </div>

          <p className="text-sm text-slate-600 leading-relaxed">
            {lang === 'vi'
              ? 'Đăng nhập bằng tài khoản Google để đồng bộ quỹ cũ lên đám mây, hoặc khôi phục trực tiếp vào bộ nhớ thiết bị này mà không cần đăng nhập.'
              : 'Sign in with Google to restore into your cloud account, or restore directly into local device storage without signing in.'}
          </p>

          <div className="space-y-2.5">
            <GoogleSignInButton
              lang={lang}
              variant="signin"
              size="md"
              fullWidth
              loading={signingIn}
              loadingText={t.signingIn}
              onClick={handleSignInWithGoogle}
              className="min-h-[48px]"
            />

            <button
              type="button"
              disabled={signingIn}
              onClick={() => handleEnterLocalMode(true)}
              className="w-full min-h-[46px] px-4 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-800 inline-flex items-center justify-center gap-2 transition-colors"
            >
              <HardDrive className="w-4 h-4 text-brand shrink-0" />
              <span>
                {lang === 'vi'
                  ? 'Khôi phục vào bộ nhớ máy (không cần đăng nhập)'
                  : 'Restore to Local Device Storage (No Sign-in)'}
              </span>
            </button>
          </div>

          <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
            <button
              type="button"
              onClick={handleClearImportRoute}
              className="hover:text-slate-900 font-medium"
            >
              ← {lang === 'vi' ? 'Về trang chủ' : 'Back to Home'}
            </button>
            <button
              type="button"
              onClick={handleToggleLang}
              aria-label={lang === 'vi' ? 'Chuyển sang tiếng Anh' : 'Switch to Vietnamese'}
              title={lang === 'vi' ? 'Chuyển sang tiếng Anh' : 'Switch to Vietnamese'}
              className="inline-flex items-center gap-1.5 hover:text-slate-900 font-semibold"
            >
              <LangFlag lang={lang} className="w-4 h-3" />
              <span>{lang === 'vi' ? 'Tiếng Việt' : 'English'}</span>
            </button>
          </div>
        </div>
        <ToastHost />
      </div>
    );
  }

  // 3b. Landing & Sign-In Experience (zero Firestore SDK preloaded)
  if (!user && !localMode) {
    return (
      <>
        <Suspense
          fallback={
            <div className="min-h-screen bg-[#F5F8FC] flex items-center justify-center">
              <div className="w-8 h-8 border-2 border-brand border-t-transparent rounded-full animate-spin" />
            </div>
          }
        >
          <LandingPageView
            lang={lang}
            signingIn={signingIn}
            toast=""
            localFundCount={localFundCount}
            onSignIn={handleSignInWithGoogle}
            onUseLocalMode={() => handleEnterLocalMode(false)}
            onToggleLang={handleToggleLang}
            onNavigateLegal={navigateLegal}
          />
        </Suspense>
        <ToastHost />
        {pwaUpdateBanner}
      </>
    );
  }

  // 4. Lazy-loaded Workspace App (Cloud Firestore OR Local IndexedDB)
  const isUsingLocal = !user && localMode;
  setActiveStorageMode(isUsingLocal ? 'local' : 'cloud');
  const sessionUser: AppSessionUser = isUsingLocal ? localUser : user!;
  const hasWorkspaceHint = Boolean(
    loadUserPreferences().rememberLastWorkspace && loadLastWorkspaceId(sessionUser.uid),
  );

  return (
    <>
      <Suspense fallback={<AppShellSkeleton hasWorkspaceHint={hasWorkspaceHint} />}>
        <AuthenticatedApp
          key={isUsingLocal ? 'local' : sessionUser.uid}
          user={sessionUser}
          isLocalMode={isUsingLocal}
          signingInGoogle={signingIn}
          onRequestGoogleSignIn={handleSignInWithGoogle}
          onExitLocalMode={handleExitLocalMode}
          lang={lang}
          onChangeLang={setLang}
          joinTokenRoute={joinTokenRoute}
          onClearJoinRoute={handleExitJoinRoute}
          onOpenJoinRoute={handleOpenJoinRoute}
          onOpenPublicRoute={handleOpenPublicRoute}
          initialImportOpen={isImportRoute}
          onClearImportRoute={handleClearImportRoute}
        />
      </Suspense>
      {pwaUpdateBanner}
    </>
  );
}
