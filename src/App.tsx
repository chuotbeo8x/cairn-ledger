import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, User } from 'firebase/auth';
import { AnimatePresence, motion, MotionConfig } from 'motion/react';
import {
  BookOpen,
  CalendarClock,
  CheckCircle2,
  Database,
  Eye,
  EyeOff,
  Globe,
  Landmark,
  LayoutDashboard,
  LogOut,
  Menu,
  Plus,
  Receipt,
  Repeat,
  Settings,
  ShieldCheck,
  Sparkles,
  Users,
  Wallet,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import {
  ActiveNavTab,
  Lang,
  LedgerTransaction,
  OfflineQueuedTx,
  UserPreferences,
  UserProfile,
  Workspace,
  WorkspaceMode,
} from './types/ledger.ts';
import {
  auth,
  logoutUser,
  signInWithGoogle,
  testFirestoreConnection,
} from './lib/firebase.ts';
import {
  claimWorkspaceByEmail,
  createWorkspace,
  subscribeUserWorkspaces,
  subscribeWorkspaceAuditData,
  subscribeWorkspaceData,
  subscribeWorkspaceRecurringRules,
  updateUserLang,
  upsertUserProfile,
  WorkspaceHydratedData,
} from './services/ledgerService.ts';
import { seedVietnameseSampleWorkspaces } from './services/seedService.ts';
import {
  clearAllOfflineData,
  listOfflineQueue,
  loadWorkspaceSnapshotCache,
  saveWorkspaceSnapshotCache,
} from './core/offlineDb.ts';
import {
  maskEmailAddress,
  setGlobalPrivacyDisplayMask,
} from './core/ledgerMath.ts';
import {
  clearLastWorkspaceId,
  loadLastWorkspaceId,
  loadUserPreferences,
  saveLastWorkspaceId,
  saveUserPreferences,
  USER_PREFS_EVENT,
} from './core/userPreferences.ts';
import { useDict } from './i18n/translations.ts';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstallButton.tsx';
import { TransactionComposer } from './components/TransactionComposer.tsx';
import { OverviewView } from './views/OverviewView.tsx';
import { LedgerView } from './views/LedgerView.tsx';
import { FundsAccountsView } from './views/FundsAccountsView.tsx';
import { MembersSubGroupsView } from './views/MembersSubGroupsView.tsx';
import { RecurringRulesView } from './views/RecurringRulesView.tsx';
import { CollectionsBankView } from './views/CollectionsBankView.tsx';
import { SettlementRolloverView } from './views/SettlementRolloverView.tsx';
import { GovernanceAdvancesView } from './views/GovernanceAdvancesView.tsx';
import { OfflineSyncView } from './views/OfflineSyncView.tsx';
import { AuditExportsView } from './views/AuditExportsView.tsx';
import { SettingsProfileView, SettingsSubTab } from './views/SettingsProfileView.tsx';
import { PublicCyclePage } from './views/PublicCyclePage.tsx';
import { DatabaseImportModal } from './components/DatabaseImportModal.tsx';
import { WorkspaceCycleSwitcher } from './components/WorkspaceCycleSwitcher.tsx';
import { QuickTransactionSheet, TransactionDraft } from './components/QuickTransactionSheet.tsx';
import { WorkspaceDirectoryView } from './views/WorkspaceDirectoryView.tsx';
import { LegalPageType, LegalPageView } from './views/LegalPageView.tsx';

const EMPTY_DATA: WorkspaceHydratedData = {
  subGroups: [],
  members: [],
  funds: [],
  fundPermissions: [],
  accounts: [],
  cycles: [],
  transactions: [],
  recurringRules: [],
  contributionRequests: [],
  unmatchedIncoming: [],
  settlementItems: [],
  overdueDebts: [],
  syncQuarantine: [],
  auditLogs: [],
  exportBundles: [],
};

function parsePublicRoute(): { publicToken: string; claimToken?: string } | null {
  const path = window.location.pathname;
  const match = path.match(/^\/p\/([A-Za-z0-9_-]+)/);
  if (!match) return null;
  const hashRaw = window.location.hash.replace(/^#/, '');
  const hashParams = new URLSearchParams(hashRaw);
  const queryParams = new URLSearchParams(window.location.search);
  return {
    publicToken: match[1],
    claimToken: hashParams.get('m') || queryParams.get('m') || undefined,
  };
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

  // Client-side routing for unauthenticated /p/:publicToken?m=:claimToken and /privacy, /terms
  const [publicRoute, setPublicRoute] = useState<{ publicToken: string; claimToken?: string } | null>(
    () => parsePublicRoute(),
  );
  const [legalRoute, setLegalRoute] = useState<LegalPageType | null>(() => parseLegalRoute());

  useEffect(() => {
    const onPopState = () => {
      setPublicRoute(parsePublicRoute());
      setLegalRoute(parseLegalRoute());
      const onImport = /^\/import\/?$/.test(window.location.pathname);
      setIsImportRoute(onImport);
      setImportDbModalOpen(onImport);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigateLegal = (path: '/' | '/privacy/' | '/terms/') => {
    window.history.pushState({}, '', path);
    setLegalRoute(parseLegalRoute());
    window.scrollTo(0, 0);
  };

  // Auth & profile
  const [user, setUser] = useState<User | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [signingIn, setSigningIn] = useState(false);

  // Workspaces & hydrated active workspace data
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string>('');
  // True once the last-viewed fund has been restored for the current signed-in session
  const wsRestoreDoneRef = useRef(false);
  const [activeCycleId, setActiveCycleId] = useState<string>('');
  const [wsData, setWsData] = useState<WorkspaceHydratedData>(EMPTY_DATA);

  // Navigation & UI overlays
  const [activeTab, setActiveTab] = useState<ActiveNavTab>('overview');
  const [settingsSubTab, setSettingsSubTab] = useState<SettingsSubTab>('personal_profile');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [composerOpen, setComposerOpen] = useState(false);
  const [quickSheetOpen, setQuickSheetOpen] = useState(false);
  const [composerDraft, setComposerDraft] = useState<TransactionDraft | null>(null);
  const [composerParentTx, setComposerParentTx] = useState<LedgerTransaction | null>(null);
  const [composerEditingTx, setComposerEditingTx] = useState<LedgerTransaction | null>(null);
  const [newWsModalOpen, setNewWsModalOpen] = useState(false);
  const [isImportRoute, setIsImportRoute] = useState(() =>
    /^\/import\/?$/.test(window.location.pathname),
  );
  const [importDbModalOpen, setImportDbModalOpen] = useState(() =>
    /^\/import\/?$/.test(window.location.pathname),
  );
  const [newWsName, setNewWsName] = useState('');
  const [newWsMode, setNewWsMode] = useState<WorkspaceMode>('GROUP');
  const [newWsCurrency, setNewWsCurrency] = useState('VND');
  const [creatingWs, setCreatingWs] = useState(false);
  const [seeding, setSeeding] = useState(false);

  // Offline IndexedDB queue & advanced developer sandbox mode (default OFF for everyday users)
  const [advancedMode, setAdvancedMode] = useState(false);
  const [simulatedOffline, setSimulatedOffline] = useState(false);
  const [offlineQueue, setOfflineQueue] = useState<OfflineQueuedTx[]>([]);

  // Global Privacy Mode preferences (synced with localStorage & SettingsProfileView)
  const [userPrefs, setUserPrefs] = useState<UserPreferences>(() => loadUserPreferences());

  // Synchronously sync global display mask BEFORE child components render
  setGlobalPrivacyDisplayMask(userPrefs.privacyMode, userPrefs.privacyMaskNames);

  // Feedback toast & Firestore error
  const [toast, setToast] = useState('');

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((prev) => (prev === msg ? '' : prev)), 3600);
  }, []);

  const handleTogglePrivacyMode = useCallback(() => {
    const current = loadUserPreferences();
    const next: UserPreferences = { ...current, privacyMode: !current.privacyMode };
    setUserPrefs(next);
    saveUserPreferences(next);
    showToast(
      next.privacyMode
        ? lang === 'vi'
          ? 'Đã bật Chế độ riêng tư — Đang ẩn số tiền, số tài khoản & mã QR.'
          : 'Privacy Mode enabled — Balances, accounts & QR codes are masked.'
        : lang === 'vi'
          ? 'Đã tắt Chế độ riêng tư — Hiển thị lại đầy đủ số liệu.'
          : 'Privacy Mode disabled — Figures are visible again.',
    );
  }, [lang, showToast]);

  // Listen for preference changes from SettingsProfileView & other tabs
  useEffect(() => {
    const onPrefsUpdated = (e: Event) => {
      const detail = (e as CustomEvent<UserPreferences>).detail;
      setUserPrefs(detail || loadUserPreferences());
    };
    const onStorage = () => setUserPrefs(loadUserPreferences());
    window.addEventListener(USER_PREFS_EVENT, onPrefsUpdated);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(USER_PREFS_EVENT, onPrefsUpdated);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  // Keyboard shortcut: Alt + P toggles Privacy Mode instantly
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.key.toLowerCase() !== 'p') return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      e.preventDefault();
      handleTogglePrivacyMode();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleTogglePrivacyMode]);

  // Auto-enable Privacy Mode when switching tabs or backgrounding app (if user enabled it)
  useEffect(() => {
    if (!userPrefs.privacyAutoHideOnSwitch) return;
    const onVisibilityChange = () => {
      if (document.hidden) {
        const current = loadUserPreferences();
        if (!current.privacyMode) {
          const next: UserPreferences = { ...current, privacyMode: true };
          setUserPrefs(next);
          saveUserPreferences(next);
        }
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [userPrefs.privacyAutoHideOnSwitch]);

  // Listen for browser Back/Forward navigation
  useEffect(() => {
    const onPop = () => setPublicRoute(parsePublicRoute());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // Boot Firestore connectivity check
  useEffect(() => {
    testFirestoreConnection();
  }, []);

  // Refresh IndexedDB offline queue (scoped to current authenticated user)
  const refreshOfflineQueue = useCallback(async () => {
    const uid = auth.currentUser?.uid;
    if (!uid) {
      setOfflineQueue([]);
      return;
    }
    const list = await listOfflineQueue(undefined, uid);
    setOfflineQueue(list);
  }, []);

  useEffect(() => {
    refreshOfflineQueue();
  }, [refreshOfflineQueue, user]);

  // Auth listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (u) => {
      setUser(u);
      setAuthLoading(false);
      if (u) {
        try {
          const prof = await upsertUserProfile(u, 'vi');
          setUserProfile(prof);
          if (prof.preferred_lang === 'vi' || prof.preferred_lang === 'en') {
            setLang(prof.preferred_lang);
          }
        } catch {
          // Non-fatal profile sync error
        }
      } else {
        setUserProfile(null);
        setWorkspaces([]);
        setActiveWorkspaceId('');
        setWsData(EMPTY_DATA);
        setOfflineQueue([]);
        void clearAllOfflineData();
      }
    });
    return () => unsub();
  }, []);

  // Subscribe user workspaces
  useEffect(() => {
    if (!user) return;
    wsRestoreDoneRef.current = false;
    const unsub = subscribeUserWorkspaces(
      user.uid,
      (list) => {
        setWorkspaces(list);
        // Restore the last viewed fund exactly once per session (when enabled in Settings).
        // Wait for a non-empty list so an initial empty cache snapshot doesn't consume the restore.
        let restoreId = '';
        if (!wsRestoreDoneRef.current && list.length > 0) {
          wsRestoreDoneRef.current = true;
          if (loadUserPreferences().rememberLastWorkspace) {
            const last = loadLastWorkspaceId(user.uid);
            if (last && list.some((w) => w.id === last)) restoreId = last;
          }
        }
        setActiveWorkspaceId((prev) => {
          if (prev && list.some((w) => w.id === prev)) return prev;
          return restoreId;
        });
        // Auto-link current UID if workspace was matched via member_emails
        if (user.email) {
          for (const w of list) {
            if (!w.member_uids.includes(user.uid)) {
              void claimWorkspaceByEmail(w.id, user.uid, user.email);
            }
          }
        }
      },
      (err) => showToast(err.message),
      user.email || undefined,
    );
    return () => unsub();
  }, [user, showToast]);

  // Persist the last viewed fund ('' = All Funds) so the next launch reopens it
  useEffect(() => {
    if (!user) return;
    if (!userPrefs.rememberLastWorkspace) {
      clearLastWorkspaceId(user.uid);
      return;
    }
    // Don't overwrite the stored value before the initial restore has happened
    if (!wsRestoreDoneRef.current) return;
    saveLastWorkspaceId(user.uid, activeWorkspaceId);
  }, [user, activeWorkspaceId, userPrefs.rememberLastWorkspace]);

  // Subscribe active workspace collections & cache snapshot in IndexedDB
  useEffect(() => {
    if (!activeWorkspaceId) {
      setWsData(EMPTY_DATA);
      return;
    }

    // Hydrate instantly from IndexedDB cache while Firestore syncs
    loadWorkspaceSnapshotCache<WorkspaceHydratedData>(`ws_${activeWorkspaceId}`).then((cached) => {
      if (cached?.payload) {
        setWsData(cached.payload);
      }
    });

    const unsub = subscribeWorkspaceData(
      activeWorkspaceId,
      (partial) => {
        setWsData((prev) => {
          const next = { ...prev, ...partial };
          saveWorkspaceSnapshotCache(`ws_${activeWorkspaceId}`, next);
          return next;
        });
      },
      (err) => showToast(err.message),
    );
    return () => unsub();
  }, [activeWorkspaceId, showToast]);

  // Lazy-subscribe secondary collections only when their tab is active
  useEffect(() => {
    if (!activeWorkspaceId) return;
    if (activeTab !== 'recurring' && activeTab !== 'audit') return;

    const handlePartial = (partial: Partial<WorkspaceHydratedData>) => {
      setWsData((prev) => {
        const next = { ...prev, ...partial };
        saveWorkspaceSnapshotCache(`ws_${activeWorkspaceId}`, next);
        return next;
      });
    };

    if (activeTab === 'recurring') {
      return subscribeWorkspaceRecurringRules(activeWorkspaceId, handlePartial, (err) =>
        showToast(err.message),
      );
    }
    return subscribeWorkspaceAuditData(activeWorkspaceId, handlePartial, (err) =>
      showToast(err.message),
    );
  }, [activeWorkspaceId, activeTab, showToast]);

  // Keep activeCycleId synchronized with active workspace cycles
  useEffect(() => {
    setActiveCycleId((prev) => {
      if (prev && wsData.cycles.some((c) => c.id === prev)) return prev;
      const openOne = wsData.cycles.find((c) => c.status === 'OPEN');
      return openOne?.id || wsData.cycles[0]?.id || '';
    });
  }, [wsData.cycles]);

  const activeWorkspace = useMemo(
    () => workspaces.find((w) => w.id === activeWorkspaceId),
    [workspaces, activeWorkspaceId],
  );
  const activeCycle = useMemo(
    () => wsData.cycles.find((c) => c.id === activeCycleId) || wsData.cycles[0],
    [wsData.cycles, activeCycleId],
  );
  const actorMember = useMemo(() => {
    if (!user) return undefined;
    return (
      wsData.members.find((m) => m.user_id === user.uid && m.status === 'ACTIVE') ||
      wsData.members.find((m) => m.base_role === 'OWNER') ||
      wsData.members[0]
    );
  }, [wsData.members, user]);

  // Progressive Disclosure Navigation items based on Workspace Mode
  const navItems = useMemo(() => {
    const mode = activeWorkspace?.mode || 'GROUP';
    const items: Array<{ id: ActiveNavTab; label: string; icon: React.ReactNode; badge?: number }> = [
      { id: 'overview', label: t.nav.overview, icon: <LayoutDashboard className="w-4 h-4" /> },
      { id: 'ledger', label: t.nav.ledger, icon: <BookOpen className="w-4 h-4" /> },
      { id: 'funds', label: t.nav.funds, icon: <Wallet className="w-4 h-4" /> },
      { id: 'recurring', label: t.nav.recurring, icon: <CalendarClock className="w-4 h-4" /> },
    ];
    if (mode !== 'PERSONAL') {
      items.push(
        { id: 'members', label: t.nav.members, icon: <Users className="w-4 h-4" /> },
        {
          id: 'collections',
          label: t.nav.collections,
          icon: <Landmark className="w-4 h-4" />,
          badge: wsData.unmatchedIncoming.filter((u) => u.status === 'UNMATCHED').length || undefined,
        },
        { id: 'settlement', label: t.nav.settlement, icon: <Repeat className="w-4 h-4" /> },
      );
    }
    if (mode === 'ORGANIZATION' || activeWorkspace?.approval_required) {
      const pendingCount = wsData.transactions.filter(
        (tx) => (!activeCycle || tx.cycle_id === activeCycle.id) && tx.status === 'PENDING',
      ).length;
      items.push({
        id: 'governance',
        label: t.nav.governance,
        icon: <ShieldCheck className="w-4 h-4" />,
        badge: pendingCount || undefined,
      });
    }
    const queueCount =
      offlineQueue.filter((q) => q.workspace_id === activeWorkspaceId).length +
      wsData.syncQuarantine.filter((q) => q.status === 'QUARANTINED').length;
    if (advancedMode || queueCount > 0) {
      items.push({
        id: 'offline',
        label: t.nav.offline,
        icon: <Database className="w-4 h-4" />,
        badge: queueCount || undefined,
      });
    }
    items.push({ id: 'audit', label: t.nav.audit, icon: <Receipt className="w-4 h-4" /> });
    items.push({ id: 'settings', label: t.nav.settings, icon: <Settings className="w-4 h-4" /> });
    return items;
  }, [activeWorkspace, activeCycle, wsData, offlineQueue, activeWorkspaceId, advancedMode, t]);

  const handleChangeLang = async (next: Lang) => {
    setLang(next);
    if (user) {
      try {
        await updateUserLang(user.uid, next);
      } catch {
        // Non-fatal
      }
    }
  };

  const handleToggleLang = async () => {
    await handleChangeLang(lang === 'vi' ? 'en' : 'vi');
  };

  const handleToggleAdvancedMode = () => {
    setAdvancedMode((prev) => {
      const next = !prev;
      if (!next) {
        setSimulatedOffline(false);
        if (
          activeTab === 'offline' &&
          offlineQueue.length === 0 &&
          wsData.syncQuarantine.filter((q) => q.status === 'QUARANTINED').length === 0
        ) {
          setActiveTab('overview');
        }
      }
      return next;
    });
  };

  const handleOpenPublicRoute = (publicToken: string, claimToken?: string) => {
    const url = claimToken ? `/p/${publicToken}#m=${claimToken}` : `/p/${publicToken}`;
    window.history.pushState({}, '', url);
    setPublicRoute({ publicToken, claimToken });
  };

  const handleExitPublicRoute = () => {
    window.history.pushState({}, '', '/');
    setPublicRoute(null);
  };

  const handleSeedDemo = async () => {
    if (!user) return;
    setSeeding(true);
    try {
      const firstWsId = await seedVietnameseSampleWorkspaces(
        user.displayName || user.email?.split('@')[0] || 'Minh Anh',
      );
      setActiveWorkspaceId(firstWsId);
      setActiveTab('overview');
      showToast(
        lang === 'vi'
          ? 'Đã tạo sẵn 3 quỹ mẫu (Cá nhân, Nhóm Đà Nẵng, Tổ chức Kestrel Studio)!'
          : 'Created 3 sample funds!',
      );
    } catch (err) {
      showToast((err as Error).message);
    } finally {
      setSeeding(false);
    }
  };

  const handleCreateWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !newWsName.trim()) return;
    setCreatingWs(true);
    try {
      const created = await createWorkspace({
        name: newWsName.trim(),
        mode: newWsMode,
        baseCurrency: newWsCurrency,
        ownerDisplayName: user.displayName || user.email?.split('@')[0] || 'Chủ quỹ',
      });
      setActiveWorkspaceId(created.id);
      setNewWsName('');
      setNewWsModalOpen(false);
      setActiveTab('overview');
      showToast(lang === 'vi' ? `Đã tạo không gian "${created.name}".` : `Created "${created.name}".`);
    } catch (err) {
      showToast((err as Error).message);
    } finally {
      setCreatingWs(false);
    }
  };

  // 1. Unauthenticated / Zalo Public Route (/p/:publicToken?m=:claimToken)
  if (publicRoute) {
    return (
      <PublicCyclePage
        publicToken={publicRoute.publicToken}
        claimToken={publicRoute.claimToken}
        lang={lang}
        onExitToApp={handleExitPublicRoute}
      />
    );
  }

  // 1b. Public Legal Routes (/privacy/ & /terms/)
  if (legalRoute) {
    return (
      <LegalPageView
        type={legalRoute}
        lang={lang}
        onToggleLang={handleToggleLang}
        onNavigate={navigateLegal}
      />
    );
  }

  // 2. Loading Auth
  if (authLoading) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex flex-col items-center justify-center gap-3 text-sm text-slate-500">
        <img src="/assets/aistudio/logo-fundhub_9886d8fa.svg" alt="FundHub" className="w-10 h-10 object-contain" />
        <span>{lang === 'vi' ? 'Đang kết nối FundHub...' : 'Connecting FundHub...'}</span>
      </div>
    );
  }

  // 3a. Dedicated /import route when NOT signed in: let any Google account sign in to import into their own account
  if (!user && isImportRoute) {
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
              <h1 className="text-lg font-extrabold text-slate-900">
                {lang === 'vi' ? 'Khôi phục Quỹ Cũ' : 'Restore Previous Fund'}
              </h1>
              <p className="text-xs text-slate-500">FundHub — Your Funds, One Place</p>
            </div>
          </div>

          <p className="text-sm text-slate-600 leading-relaxed">
            {lang === 'vi'
              ? 'Đăng nhập bằng tài khoản Google mà bạn muốn nhận quỹ. Ngay sau khi đăng nhập, bạn có thể chọn tệp sao lưu quỹ cũ bất kỳ để chuyển dữ liệu vào tài khoản này.'
              : 'Sign in with the Google account you want to receive the fund. Right after signing in, you can choose any backup file to restore into that account.'}
          </p>

          <button
            type="button"
            disabled={signingIn}
            onClick={async () => {
              setSigningIn(true);
              try {
                await signInWithGoogle();
              } catch (err) {
                showToast((err as Error).message);
              } finally {
                setSigningIn(false);
              }
            }}
            className="w-full min-h-[48px] px-4 rounded-xl bg-brand text-white text-sm font-semibold hover:bg-brand-hover shadow-sm shadow-brand/20 disabled:opacity-50 transition-colors"
          >
            {signingIn
              ? t.signingIn
              : lang === 'vi'
                ? 'Đăng nhập Google để khôi phục quỹ'
                : 'Sign in with Google to Restore'}
          </button>

          <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
            <button
              type="button"
              onClick={() => {
                window.history.replaceState({}, '', '/');
                setIsImportRoute(false);
                setImportDbModalOpen(false);
              }}
              className="hover:text-slate-900 font-medium"
            >
              ← {lang === 'vi' ? 'Về trang chủ' : 'Back to Home'}
            </button>
            <button
              type="button"
              onClick={handleToggleLang}
              className="hover:text-slate-900 font-semibold"
            >
              {lang === 'vi' ? 'VI / EN' : 'EN / VI'}
            </button>
          </div>
        </div>
        {toast && (
          <div className="fixed bottom-5 left-1/2 -translate-x-1/2 bg-slate-900 text-white text-xs px-4 py-2.5 rounded-xl shadow-lg">
            {toast}
          </div>
        )}
      </div>
    );
  }

  // 3. Crisp Fintech Light Sign-In Screen
  if (!user) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex flex-col">
        <header className="px-4 sm:px-6 py-4 flex items-center justify-between gap-2 max-w-6xl w-full mx-auto">
          <div className="flex items-center gap-2.5 min-w-0">
            <img src="/assets/aistudio/logo-fundhub_9886d8fa.svg" alt="FundHub" className="w-9 h-9 object-contain shrink-0" />
            <div className="leading-tight min-w-0">
              <div className="text-base font-extrabold text-slate-900 tracking-tight truncate">{t.brand}</div>
              <div className="hidden sm:block text-[11px] font-medium text-slate-500">{t.tagline}</div>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton lang={lang} />
            <button
              type="button"
              onClick={handleToggleLang}
              className="min-h-[40px] px-2.5 sm:px-3 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Globe className="w-3.5 h-3.5 shrink-0" />
              <span className="sm:hidden">{lang === 'vi' ? 'VI' : 'EN'}</span>
              <span className="hidden sm:inline">{lang === 'vi' ? 'VI / EN' : 'EN / VI'}</span>
            </button>
          </div>
        </header>

        <main className="flex-1 flex items-center justify-center px-6 py-10">
          <div className="max-w-4xl w-full grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
            <div className="lg:col-span-7 space-y-5">
              <div className="text-xs font-semibold text-emerald-700 tracking-wide uppercase">
                {t.tagline}
              </div>
              <h1 className="text-3xl sm:text-4xl font-extrabold text-slate-900 tracking-tight leading-tight">
                {t.loginTitle}
              </h1>
              <p className="text-sm sm:text-base text-slate-600 leading-relaxed">{t.loginSubtitle}</p>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2">
                {[
                  {
                    title: t.modes.PERSONAL,
                    desc: lang === 'vi' ? 'Quản lý quỹ sinh hoạt, thu chi định kỳ đa tiền tệ.' : 'Personal budgets & recurring rules.',
                  },
                  {
                    title: t.modes.GROUP,
                    desc: lang === 'vi' ? 'Chia tiền chính xác, tạo mã VietQR, gửi link nhanh qua Zalo.' : 'Exact splits, VietQR & quick share links.',
                  },
                  {
                    title: t.modes.ORGANIZATION,
                    desc: lang === 'vi' ? 'Duyệt chi, tạm ứng, lưu hóa đơn và xuất báo cáo minh bạch.' : 'Approvals, advances, invoices & verifiable reports.',
                  },
                ].map((card) => (
                  <div key={card.title} className="bg-white border border-slate-200 rounded-2xl p-3.5 space-y-1">
                    <div className="text-xs font-bold text-slate-900">{card.title}</div>
                    <div className="text-xs text-slate-500 leading-snug">{card.desc}</div>
                  </div>
                ))}
              </div>
            </div>

            <div className="lg:col-span-5">
              <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-7 space-y-5">
                <div className="space-y-1">
                  <h2 className="text-lg font-bold text-slate-900">
                    {lang === 'vi' ? 'Bắt đầu với Sổ quỹ của bạn' : 'Sign in to your ledger'}
                  </h2>
                  <p className="text-xs text-slate-500">
                    {lang === 'vi'
                      ? 'Đồng bộ tức thời trên máy tính và điện thoại, dùng mượt ngay cả khi mất mạng.'
                      : 'Real-time sync across desktop and mobile, even while offline.'}
                  </p>
                </div>

                <button
                  type="button"
                  disabled={signingIn}
                  onClick={async () => {
                    setSigningIn(true);
                    try {
                      await signInWithGoogle();
                    } catch (err) {
                      showToast((err as Error).message);
                    } finally {
                      setSigningIn(false);
                    }
                  }}
                  className="w-full min-h-[48px] px-4 rounded-xl bg-brand text-white text-sm font-semibold hover:bg-brand-hover shadow-sm shadow-brand/20 disabled:opacity-50 transition-colors"
                >
                  {signingIn ? t.signingIn : t.signInGoogle}
                </button>

                <div className="pt-3 border-t border-slate-100 space-y-1.5 text-xs text-slate-500">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    <span>{lang === 'vi' ? 'Bảo toàn lịch sử giao dịch, không thể sửa xóa ngầm' : 'Tamper-proof financial history'}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    <span>{lang === 'vi' ? 'Cài đặt thành ứng dụng trực tiếp trên điện thoại & máy tính' : 'Installable app experience on mobile & desktop'}</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </main>

        <footer className="px-6 py-5 border-t border-slate-200/80 bg-white/60">
          <div className="max-w-6xl w-full mx-auto flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-500">
            <div>© 2026 FundHub. All rights reserved.</div>
            <div className="flex items-center gap-4">
              <a
                href="/privacy/"
                onClick={(e) => {
                  e.preventDefault();
                  navigateLegal('/privacy/');
                }}
                className="hover:text-slate-900 transition-colors"
              >
                {lang === 'vi' ? 'Chính sách bảo mật' : 'Privacy Policy'}
              </a>
              <a
                href="/terms/"
                onClick={(e) => {
                  e.preventDefault();
                  navigateLegal('/terms/');
                }}
                className="hover:text-slate-900 transition-colors"
              >
                {lang === 'vi' ? 'Điều khoản dịch vụ' : 'Terms of Service'}
              </a>
            </div>
          </div>
        </footer>

        {toast && (
          <div className="fixed bottom-5 left-1/2 -translate-x-1/2 bg-slate-900 text-white text-xs px-4 py-2.5 rounded-xl shadow-lg">
            {toast}
          </div>
        )}
      </div>
    );
  }

  const currentTabTitle =
    navItems.find((n) => n.id === activeTab)?.label || t.nav.overview;

  return (
    <MotionConfig reducedMotion="user">
    <div className="min-h-screen flex flex-col lg:flex-row">
      {/* DESKTOP SIDEBAR (252px fixed — shown only inside an active workspace) */}
      {activeWorkspace && (
      <aside className="hidden lg:flex lg:flex-col lg:w-[252px] lg:fixed lg:inset-y-0 bg-white/95 backdrop-blur-md border-r border-slate-200/80 z-30">
        {/* Brand */}
        <div className="h-14 px-4 border-b border-slate-200/80 flex items-center justify-between">
          <button
            type="button"
            onClick={() => {
              setActiveWorkspaceId('');
              setActiveTab('overview');
            }}
            className="flex items-center gap-2.5 min-w-0 text-left hover:opacity-80 active:scale-[0.98] transition-all cursor-pointer"
            title={lang === 'vi' ? 'Về Danh sách các Quỹ' : 'All Funds'}
          >
            <img src="/assets/aistudio/logo-fundhub_9886d8fa.svg" alt="FundHub" className="w-8 h-8 object-contain shrink-0" />
            <div className="min-w-0 leading-tight">
              <div className="text-sm font-extrabold text-slate-900 tracking-tight truncate">{t.brand}</div>
              <div className="text-[10px] font-medium text-slate-500 truncate">{t.tagline}</div>
            </div>
          </button>
          <button
            type="button"
            onClick={handleToggleLang}
            className="px-2 py-1 rounded-lg border border-slate-200 text-[11px] font-mono font-semibold text-slate-700 hover:bg-slate-50"
          >
            {lang.toUpperCase()}
          </button>
        </div>

        {/* Workspace Switcher & Cycle Picker */}
        <WorkspaceCycleSwitcher
          variant="sidebar"
          workspaces={workspaces}
          activeWorkspace={activeWorkspace}
          cycles={wsData.cycles}
          activeCycle={activeCycle}
          lang={lang}
          onSelectWorkspace={(wsId) => {
            setActiveWorkspaceId(wsId);
            setActiveTab('overview');
          }}
          onSelectCycle={(cycleId) => setActiveCycleId(cycleId)}
          onViewAllWorkspaces={() => setActiveWorkspaceId('')}
          onOpenImportDb={() => setImportDbModalOpen(true)}
        />

        {/* Progressive Disclosure Navigation with Gliding Active Pill */}
        <nav className="flex-1 overflow-y-auto p-2.5 space-y-0.5">
          {navItems.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`relative w-full min-h-[40px] px-3 rounded-xl text-xs font-semibold flex items-center justify-between gap-2 transition-colors ${
                  active
                    ? 'text-white'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100/80'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="desktop-nav-active"
                    transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                    className="absolute inset-0 rounded-xl bg-brand shadow-sm shadow-brand/25"
                  />
                )}
                <span className="relative z-10 inline-flex items-center gap-2.5 truncate">
                  {item.icon}
                  <span className="truncate">{item.label}</span>
                </span>
                {item.badge !== undefined && (
                  <span
                    className={`relative z-10 font-mono text-[11px] font-bold ${
                      active ? 'text-emerald-200' : 'text-amber-700'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Sidebar Footer: Offline indicator (when testing), PWA Install, Clickable User Profile */}
        <div className="p-3 border-t border-slate-200 space-y-2">
          {advancedMode && simulatedOffline && (
            <button
              type="button"
              onClick={() => setSimulatedOffline(false)}
              className="w-full h-9 px-3 rounded-xl border border-amber-300 bg-amber-50 text-amber-900 text-xs font-semibold flex items-center justify-between"
            >
              <span className="inline-flex items-center gap-1.5">
                <WifiOff className="w-3.5 h-3.5 text-amber-600" />
                <span>{t.offlineStatus}</span>
              </span>
              <span className="text-[10px] font-mono">
                {lang === 'vi' ? 'Bật lại' : 'Go online'}
              </span>
            </button>
          )}

          <PWAInstallButton lang={lang} compact />

          <div className="pt-1 flex items-center justify-between gap-2 text-xs">
            <button
              type="button"
              onClick={() => {
                setSettingsSubTab('personal_profile');
                setActiveTab('settings');
              }}
              className="min-w-0 flex-1 text-left rounded-lg px-2 py-1.5 -mx-1 hover:bg-slate-100 transition-colors"
              title={lang === 'vi' ? 'Mở Hồ sơ cá nhân & Cài đặt' : 'Open Personal Profile & Settings'}
            >
              <div className="font-semibold text-slate-900 truncate">
                {userProfile?.display_name || user.displayName || user.email?.split('@')[0]}
              </div>
              <div className="text-[11px] text-slate-500 truncate">
                {maskEmailAddress(user.email || '')}
              </div>
            </button>
            <button
              type="button"
              onClick={() => logoutUser()}
              className="h-9 w-9 rounded-lg border border-slate-200 flex items-center justify-center text-slate-500 hover:text-red-600 shrink-0"
              title={t.signOut}
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>
      )}

      {/* MAIN CONTENT SHELL */}
      <div className={`flex-1 ${activeWorkspace ? 'lg:pl-[252px]' : ''} flex flex-col min-w-0`}>
        <OfflineIndicator
          lang={lang}
          simulatedOffline={simulatedOffline}
          queuedCount={offlineQueue.length}
        />

        {/* Desktop & Mobile Top Header (Frosted glass native app header) */}
        <header className="sticky top-0 z-20 h-14 bg-white/85 backdrop-blur-md border-b border-slate-200/80 px-4 lg:px-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => {
                setActiveWorkspaceId('');
                setActiveTab('overview');
              }}
              className={`${activeWorkspace ? 'lg:hidden' : 'flex items-center gap-2'} shrink-0 hover:opacity-80 active:scale-95 transition-all`}
              title={lang === 'vi' ? 'Về Danh sách các Quỹ' : 'All Funds'}
            >
              <img src="/assets/aistudio/logo-fundhub_9886d8fa.svg" alt="FundHub" className="w-7 h-7 object-contain" />
              {!activeWorkspace && (
                <span className="hidden lg:inline text-sm font-extrabold text-slate-900 tracking-tight">
                  {t.brand}
                </span>
              )}
            </button>
            <div className="min-w-0">
              <div className="hidden lg:flex items-center gap-1.5 text-xs text-slate-500">
                {activeWorkspace ? (
                  <>
                    <span className="truncate">{activeWorkspace.name}</span>
                    <span>/</span>
                    <span className="font-semibold text-slate-900">{currentTabTitle}</span>
                  </>
                ) : (
                  <span className="font-semibold text-slate-700">
                    {lang === 'vi' ? 'Tổng quan các Quỹ' : 'Funds Overview'}
                  </span>
                )}
              </div>
              <WorkspaceCycleSwitcher
                variant="mobile-header"
                workspaces={workspaces}
                activeWorkspace={activeWorkspace}
                cycles={wsData.cycles}
                activeCycle={activeCycle}
                lang={lang}
                onSelectWorkspace={(wsId) => {
                  setActiveWorkspaceId(wsId);
                  setActiveTab('overview');
                }}
                onSelectCycle={(cycleId) => setActiveCycleId(cycleId)}
                onViewAllWorkspaces={() => setActiveWorkspaceId('')}
                onOpenImportDb={() => setImportDbModalOpen(true)}
              />
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleTogglePrivacyMode}
              aria-pressed={userPrefs.privacyMode}
              aria-label={
                userPrefs.privacyMode
                  ? lang === 'vi'
                    ? 'Tắt chế độ riêng tư (Alt+P)'
                    : 'Disable Privacy Mode (Alt+P)'
                  : lang === 'vi'
                    ? 'Bật chế độ riêng tư để ẩn số tiền (Alt+P)'
                    : 'Enable Privacy Mode to hide amounts (Alt+P)'
              }
              title={
                userPrefs.privacyMode
                  ? lang === 'vi'
                    ? 'Đang bật Chế độ riêng tư — Bấm hoặc nhấn Alt+P để hiện lại số liệu'
                    : 'Privacy Mode is ON — Click or press Alt+P to reveal'
                  : lang === 'vi'
                    ? 'Bật Chế độ riêng tư để ẩn số tiền, STK & QR (Alt+P)'
                    : 'Enable Privacy Mode to mask amounts, accounts & QR (Alt+P)'
              }
              className={`min-h-[40px] px-2.5 lg:px-3.5 rounded-xl border text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                userPrefs.privacyMode
                  ? 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              {userPrefs.privacyMode ? (
                <EyeOff className="w-4 h-4 text-amber-700 shrink-0" />
              ) : (
                <Eye className="w-4 h-4 text-slate-500 shrink-0" />
              )}
              <span className="hidden lg:inline">
                {userPrefs.privacyMode
                  ? lang === 'vi'
                    ? 'Đang ẩn số'
                    : 'Private'
                  : lang === 'vi'
                    ? 'Ẩn số liệu'
                    : 'Privacy'}
              </span>
            </button>
            <button
              type="button"
              onClick={handleToggleLang}
              className={`${activeWorkspace ? 'lg:hidden' : ''} min-h-[40px] px-2.5 rounded-xl border border-slate-200 text-xs font-mono font-semibold text-slate-700 hover:bg-slate-50`}
            >
              {lang.toUpperCase()}
            </button>
            {!activeWorkspace && (
              <div className="hidden lg:flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setSettingsSubTab('personal_profile');
                    setActiveTab('settings');
                  }}
                  className="min-h-[40px] px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5"
                >
                  <Settings className="w-4 h-4 text-slate-500" />
                  <span>{t.nav.settings}</span>
                </button>
                <button
                  type="button"
                  onClick={() => logoutUser()}
                  className="min-h-[40px] w-10 rounded-xl border border-slate-200 bg-white hover:bg-red-50 hover:text-red-600 text-slate-500 inline-flex items-center justify-center"
                  title={t.signOut}
                >
                  <LogOut className="w-4 h-4" />
                </button>
              </div>
            )}
            {activeWorkspace && (
              <button
                type="button"
                onClick={() => {
                  setComposerParentTx(null);
                  setComposerEditingTx(null);
                  setComposerOpen(true);
                }}
                className="hidden lg:inline-flex min-h-[40px] px-4 rounded-xl bg-brand text-white text-xs font-semibold hover:bg-brand-hover shadow-xs shadow-brand/20 items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4" />
                <span>{t.newTransaction}</span>
              </button>
            )}
          </div>
        </header>

        {/* Main Workspace Canvas with Fluid Native-App Page Transitions */}
        <main className="flex-1 p-4 lg:p-6 pb-36 lg:pb-10 max-w-6xl w-full mx-auto">
          <AnimatePresence mode="wait">
          <motion.div
            key={`${activeWorkspaceId || 'none'}-${activeTab}`}
            initial={{ opacity: 0, y: 7 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
          >
          {activeTab === 'settings' ? (
            <SettingsProfileView
              userUid={user.uid}
              userEmail={user.email || ''}
              userProfile={userProfile}
              workspaces={workspaces}
              workspace={activeWorkspace}
              cycle={activeCycle}
              cycles={wsData.cycles}
              members={wsData.members}
              funds={wsData.funds}
              accounts={wsData.accounts}
              transactions={wsData.transactions}
              actorMember={actorMember}
              offlineQueue={offlineQueue}
              lang={lang}
              advancedMode={advancedMode}
              simulatedOffline={simulatedOffline}
              seeding={seeding}
              initialSubTab={settingsSubTab}
              onChangeLang={handleChangeLang}
              onUserProfileUpdated={(newName) =>
                setUserProfile((prev) =>
                  prev
                    ? { ...prev, display_name: newName, updated_at: new Date().toISOString() }
                    : prev,
                )
              }
              onSelectWorkspace={(id) => {
                setActiveWorkspaceId(id);
                showToast(
                  lang === 'vi' ? 'Đã chuyển không gian quỹ đang xem.' : 'Switched active workspace.',
                );
              }}
              onOpenPublicRoute={(token) => handleOpenPublicRoute(token)}
              onToggleAdvancedMode={handleToggleAdvancedMode}
              onToggleSimulatedOffline={() => setSimulatedOffline((v) => !v)}
              onSeedDemo={handleSeedDemo}
              onOpenImportDbModal={() => setImportDbModalOpen(true)}
              onSignOut={() => logoutUser()}
              onToast={showToast}
            />
          ) : !activeWorkspace ? (
            <WorkspaceDirectoryView
              workspaces={workspaces}
              userUid={user.uid}
              lang={lang}
              seeding={seeding}
              onSelectWorkspace={(wsId) => {
                setActiveWorkspaceId(wsId);
                setActiveTab('overview');
              }}
              onCreateWorkspace={() => setNewWsModalOpen(true)}
              onImportDb={() => setImportDbModalOpen(true)}
              onSeedDemo={handleSeedDemo}
            />
          ) : (
            <>
              {activeTab === 'overview' && (
                <OverviewView
                  workspace={activeWorkspace}
                  cycle={activeCycle}
                  members={wsData.members}
                  funds={wsData.funds}
                  accounts={wsData.accounts}
                  transactions={wsData.transactions}
                  contributionRequests={wsData.contributionRequests}
                  actorMember={actorMember}
                  lang={lang}
                  onOpenComposer={() => {
                    setComposerParentTx(null);
                    setComposerEditingTx(null);
                    setComposerOpen(true);
                  }}
                  onNavigate={setActiveTab}
                  onOpenPublicRoute={handleOpenPublicRoute}
                  onSelectCycle={setActiveCycleId}
                  onToast={showToast}
                />
              )}

              {activeTab === 'ledger' && (
                <LedgerView
                  workspace={activeWorkspace}
                  cycle={activeCycle}
                  members={wsData.members}
                  funds={wsData.funds}
                  accounts={wsData.accounts}
                  transactions={wsData.transactions}
                  actorMember={actorMember}
                  lang={lang}
                  onCreateCounterTx={(parentTx) => {
                    setComposerEditingTx(null);
                    setComposerParentTx(parentTx);
                    setComposerOpen(true);
                  }}
                  onEditPendingTx={(pendingTx) => {
                    setComposerParentTx(null);
                    setComposerEditingTx(pendingTx);
                    setComposerOpen(true);
                  }}
                  onOpenComposer={() => {
                    setComposerParentTx(null);
                    setComposerEditingTx(null);
                    setComposerOpen(true);
                  }}
                  onToast={showToast}
                />
              )}

              {activeTab === 'funds' && (
                <FundsAccountsView
                  workspace={activeWorkspace}
                  cycle={activeCycle}
                  funds={wsData.funds}
                  fundPermissions={wsData.fundPermissions}
                  accounts={wsData.accounts}
                  subGroups={wsData.subGroups}
                  members={wsData.members}
                  transactions={wsData.transactions}
                  actorMember={actorMember}
                  lang={lang}
                  advancedMode={advancedMode}
                  onToast={showToast}
                />
              )}

              {activeTab === 'members' && (
                <MembersSubGroupsView
                  workspace={activeWorkspace}
                  cycle={activeCycle}
                  members={wsData.members}
                  subGroups={wsData.subGroups}
                  transactions={wsData.transactions}
                  contributionRequests={wsData.contributionRequests}
                  settlementItems={wsData.settlementItems}
                  actorMember={actorMember}
                  lang={lang}
                  onOpenPublicRoute={handleOpenPublicRoute}
                  onToast={showToast}
                />
              )}

              {activeTab === 'recurring' && (
                <RecurringRulesView
                  workspace={activeWorkspace}
                  cycle={activeCycle}
                  rules={wsData.recurringRules}
                  members={wsData.members}
                  funds={wsData.funds}
                  accounts={wsData.accounts}
                  actorMember={actorMember}
                  lang={lang}
                  onToast={showToast}
                />
              )}

              {activeTab === 'collections' && (
                <CollectionsBankView
                  workspace={activeWorkspace}
                  cycle={activeCycle}
                  cycles={wsData.cycles}
                  members={wsData.members}
                  funds={wsData.funds}
                  accounts={wsData.accounts}
                  transactions={wsData.transactions}
                  contributionRequests={wsData.contributionRequests}
                  unmatchedIncoming={wsData.unmatchedIncoming}
                  actorMember={actorMember}
                  lang={lang}
                  advancedMode={advancedMode}
                  onToast={showToast}
                />
              )}

              {activeTab === 'settlement' && (
                <SettlementRolloverView
                  workspace={activeWorkspace}
                  cycle={activeCycle}
                  cycles={wsData.cycles}
                  members={wsData.members}
                  funds={wsData.funds}
                  accounts={wsData.accounts}
                  transactions={wsData.transactions}
                  unmatchedIncoming={wsData.unmatchedIncoming}
                  settlementItems={wsData.settlementItems}
                  overdueDebts={wsData.overdueDebts}
                  actorMember={actorMember}
                  lang={lang}
                  onNavigate={setActiveTab}
                  onSelectCycle={setActiveCycleId}
                  onToast={showToast}
                />
              )}

              {activeTab === 'governance' && (
                <GovernanceAdvancesView
                  workspace={activeWorkspace}
                  cycle={activeCycle}
                  members={wsData.members}
                  transactions={wsData.transactions}
                  actorMember={actorMember}
                  lang={lang}
                  onSettleAdvance={(adv) => {
                    setComposerEditingTx(null);
                    setComposerParentTx(adv);
                    setComposerOpen(true);
                  }}
                  onEditPendingTx={(pendingTx) => {
                    setComposerParentTx(null);
                    setComposerEditingTx(pendingTx);
                    setComposerOpen(true);
                  }}
                  onToast={showToast}
                />
              )}

              {activeTab === 'offline' && (
                <OfflineSyncView
                  workspace={activeWorkspace}
                  cycles={wsData.cycles}
                  members={wsData.members}
                  offlineQueue={offlineQueue}
                  syncQuarantine={wsData.syncQuarantine}
                  actorMember={actorMember}
                  simulatedOffline={simulatedOffline}
                  onToggleSimulatedOffline={() => setSimulatedOffline((v) => !v)}
                  onRefreshQueue={refreshOfflineQueue}
                  onOpenComposer={() => {
                    setComposerParentTx(null);
                    setComposerEditingTx(null);
                    setComposerOpen(true);
                  }}
                  lang={lang}
                  advancedMode={advancedMode}
                  onToast={showToast}
                />
              )}

              {activeTab === 'audit' && (
                <AuditExportsView
                  workspace={activeWorkspace}
                  cycle={activeCycle}
                  members={wsData.members}
                  funds={wsData.funds}
                  accounts={wsData.accounts}
                  transactions={wsData.transactions}
                  auditLogs={wsData.auditLogs}
                  exportBundles={wsData.exportBundles}
                  actorMember={actorMember}
                  lang={lang}
                  advancedMode={advancedMode}
                  onToast={showToast}
                />
              )}
            </>
          )}
          </motion.div>
          </AnimatePresence>
        </main>
      </div>

      {/* MOBILE FIXED 3-DESTINATION BOTTOM TAB BAR (< lg, frosted glass, pb-safe, hitboxes >= 44x44px) */}
      <nav className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white/90 backdrop-blur-md border-t border-slate-200/85 shadow-[0_-4px_20px_-6px_rgba(15,23,42,0.08)] pb-safe">
        <div className="grid grid-cols-3 h-16 max-w-lg mx-auto">
          {activeWorkspace ? (
            <>
              <button
                type="button"
                onClick={() => setActiveTab('overview')}
                className={`relative flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold ${
                  activeTab === 'overview' ? 'text-brand' : 'text-slate-500'
                }`}
              >
                {activeTab === 'overview' && (
                  <motion.span
                    layoutId="mobile-tab-indicator"
                    transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                    className="absolute top-0 w-8 h-0.5 rounded-full bg-brand"
                  />
                )}
                <LayoutDashboard className="w-5 h-5" />
                <span>{t.nav.overview}</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('ledger')}
                className={`relative flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold ${
                  activeTab === 'ledger' ? 'text-brand' : 'text-slate-500'
                }`}
              >
                {activeTab === 'ledger' && (
                  <motion.span
                    layoutId="mobile-tab-indicator"
                    transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                    className="absolute top-0 w-8 h-0.5 rounded-full bg-brand"
                  />
                )}
                <BookOpen className="w-5 h-5" />
                <span>{lang === 'vi' ? 'Sổ thu chi' : 'Transactions'}</span>
              </button>

              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                className={`relative flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold ${
                  activeTab !== 'overview' && activeTab !== 'ledger' ? 'text-brand' : 'text-slate-500'
                }`}
              >
                {activeTab !== 'overview' && activeTab !== 'ledger' && (
                  <motion.span
                    layoutId="mobile-tab-indicator"
                    transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                    className="absolute top-0 w-8 h-0.5 rounded-full bg-brand"
                  />
                )}
                <Menu className="w-5 h-5" />
                <span>{lang === 'vi' ? 'Chức năng' : 'More'}</span>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setActiveTab('overview')}
                className={`relative flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold ${
                  activeTab !== 'settings' ? 'text-brand' : 'text-slate-500'
                }`}
              >
                {activeTab !== 'settings' && (
                  <motion.span
                    layoutId="mobile-tab-indicator"
                    transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                    className="absolute top-0 w-8 h-0.5 rounded-full bg-brand"
                  />
                )}
                <LayoutDashboard className="w-5 h-5" />
                <span>{lang === 'vi' ? 'Tất cả quỹ' : 'All Funds'}</span>
              </button>

              <button
                type="button"
                onClick={() => setNewWsModalOpen(true)}
                className="relative flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold text-slate-500"
              >
                <Plus className="w-5 h-5" />
                <span>{lang === 'vi' ? 'Tạo quỹ' : 'New Fund'}</span>
              </button>

              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                className={`relative flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold ${
                  activeTab === 'settings' ? 'text-brand' : 'text-slate-500'
                }`}
              >
                {activeTab === 'settings' && (
                  <motion.span
                    layoutId="mobile-tab-indicator"
                    transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                    className="absolute top-0 w-8 h-0.5 rounded-full bg-brand"
                  />
                )}
                <Menu className="w-5 h-5" />
                <span>{lang === 'vi' ? 'Menu' : 'Menu'}</span>
              </button>
            </>
          )}
        </div>
      </nav>

      {/* MOBILE BOTTOM SHEET MENU */}
      <AnimatePresence>
      {mobileMenuOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onClick={(e) => {
            if (e.target === e.currentTarget) setMobileMenuOpen(false);
          }}
          className="lg:hidden fixed inset-0 z-50 bg-slate-950/45 backdrop-blur-xs flex items-end"
        >
          <motion.div
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            transition={{ type: 'spring', stiffness: 380, damping: 36 }}
            className="w-full bg-white rounded-t-3xl border-t border-slate-200 max-h-[85vh] flex flex-col pb-safe shadow-2xl"
          >
            <div className="pt-3 pb-1">
              <div className="w-10 h-1.5 bg-slate-200 rounded-full mx-auto" />
            </div>
            <div className="px-5 py-3 border-b border-slate-200 flex items-center justify-between">
              <span className="text-sm font-bold text-slate-900">
                {activeWorkspace
                  ? lang === 'vi'
                    ? 'Danh mục & Cấu hình'
                    : 'Modules & Settings'
                  : lang === 'vi'
                    ? 'Menu & Cài đặt'
                    : 'Menu & Settings'}
              </span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-500"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              {activeWorkspace ? (
                <>
                  {wsData.cycles.length > 0 && (
                    <div className="space-y-1.5">
                      <label className="text-xs font-medium text-slate-500">{lang === 'vi' ? 'Kỳ quỹ đang xem' : 'Active Cycle'}</label>
                      <div className="flex items-center gap-2 overflow-x-auto pb-1">
                        {wsData.cycles.map((c) => {
                          const active = c.id === activeCycle?.id;
                          return (
                            <button
                              key={c.id}
                              type="button"
                              onClick={() => {
                                setActiveCycleId(c.id);
                                setMobileMenuOpen(false);
                              }}
                              className={`px-3 py-2 rounded-xl border text-xs font-semibold whitespace-nowrap shrink-0 flex items-center gap-1.5 transition-all ${
                                active
                                  ? 'border-brand bg-sky-50 text-brand shadow-xs'
                                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                              }`}
                            >
                              <span className={`w-1.5 h-1.5 rounded-full ${c.status === 'OPEN' ? 'bg-emerald-500' : 'bg-slate-400'}`} />
                              <span>{c.name}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-2">
                    {navItems.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setActiveTab(item.id);
                          setMobileMenuOpen(false);
                        }}
                        className={`min-h-[48px] px-3 rounded-xl border text-xs font-semibold flex items-center gap-2 ${
                          activeTab === item.id
                            ? 'border-brand bg-brand text-white'
                            : 'border-slate-200 bg-white text-slate-800'
                        }`}
                      >
                        {item.icon}
                        <span className="truncate">{item.label}</span>
                      </button>
                    ))}
                  </div>
                </>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab('overview');
                      setMobileMenuOpen(false);
                    }}
                    className={`min-h-[48px] px-3 rounded-xl border text-xs font-semibold flex items-center gap-2 ${
                      activeTab !== 'settings'
                        ? 'border-brand bg-brand text-white'
                        : 'border-slate-200 bg-white text-slate-800'
                    }`}
                  >
                    <LayoutDashboard className="w-4 h-4 shrink-0" />
                    <span className="truncate">{lang === 'vi' ? 'Tất cả các Quỹ' : 'All Funds'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      setNewWsModalOpen(true);
                    }}
                    className="min-h-[48px] px-3 rounded-xl border border-slate-200 bg-white text-slate-800 text-xs font-semibold flex items-center gap-2"
                  >
                    <Plus className="w-4 h-4 shrink-0 text-brand" />
                    <span className="truncate">{lang === 'vi' ? 'Tạo quỹ mới' : 'Create Fund'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      setImportDbModalOpen(true);
                    }}
                    className="min-h-[48px] px-3 rounded-xl border border-slate-200 bg-white text-slate-800 text-xs font-semibold flex items-center gap-2"
                  >
                    <Database className="w-4 h-4 shrink-0 text-slate-500" />
                    <span className="truncate">{lang === 'vi' ? 'Khôi phục quỹ cũ' : 'Restore Backup'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSettingsSubTab('personal_profile');
                      setActiveTab('settings');
                      setMobileMenuOpen(false);
                    }}
                    className={`min-h-[48px] px-3 rounded-xl border text-xs font-semibold flex items-center gap-2 ${
                      activeTab === 'settings'
                        ? 'border-brand bg-brand text-white'
                        : 'border-slate-200 bg-white text-slate-800'
                    }`}
                  >
                    <Settings className="w-4 h-4 shrink-0" />
                    <span className="truncate">{lang === 'vi' ? 'Hồ sơ cá nhân' : 'Profile'}</span>
                  </button>
                </div>
              )}

              <div className="pt-3 border-t border-slate-100 space-y-2">
                <button
                  type="button"
                  onClick={handleTogglePrivacyMode}
                  className={`w-full min-h-[44px] px-3.5 rounded-xl border text-xs font-semibold flex items-center justify-between transition-colors ${
                    userPrefs.privacyMode
                      ? 'border-amber-300 bg-amber-50 text-amber-900'
                      : 'border-slate-200 bg-white text-slate-800'
                  }`}
                >
                  <span className="inline-flex items-center gap-2">
                    {userPrefs.privacyMode ? (
                      <EyeOff className="w-4 h-4 text-amber-700" />
                    ) : (
                      <Eye className="w-4 h-4 text-slate-500" />
                    )}
                    <span>
                      {lang === 'vi' ? 'Chế độ riêng tư (Ẩn số liệu)' : 'Privacy Mode'}
                    </span>
                  </span>
                  <span className="font-mono text-[11px]">
                    {userPrefs.privacyMode
                      ? lang === 'vi'
                        ? 'Đang bật'
                        : 'ON'
                      : lang === 'vi'
                        ? 'Đang tắt'
                        : 'OFF'}
                  </span>
                </button>

                <div className="flex items-center gap-2">
                  <PWAInstallButton lang={lang} compact />
                  <button
                    type="button"
                    onClick={() => {
                      setSettingsSubTab('system_settings');
                      setActiveTab('settings');
                      setMobileMenuOpen(false);
                    }}
                    className="flex-1 min-h-[44px] px-3 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 inline-flex items-center justify-center gap-1.5"
                  >
                    <Settings className="w-4 h-4" />
                    <span>{lang === 'vi' ? 'Cài đặt hệ thống' : 'System Settings'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => logoutUser()}
                    className="min-h-[44px] px-3 rounded-xl border border-slate-200 text-xs font-semibold text-red-600"
                  >
                    {t.signOut}
                  </button>
                </div>
                {advancedMode && simulatedOffline && (
                  <button
                    type="button"
                    onClick={() => setSimulatedOffline(false)}
                    className="w-full min-h-[44px] px-3 rounded-xl border border-amber-200 bg-amber-50 text-xs font-semibold text-amber-900 inline-flex items-center justify-center gap-1.5"
                  >
                    <Wifi className="w-4 h-4 text-amber-700" />
                    <span>{lang === 'vi' ? 'Tắt chế độ thử mất mạng' : 'Exit Offline Test'}</span>
                  </button>
                )}
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
      </AnimatePresence>

      {/* CREATE WORKSPACE MODAL */}
      <AnimatePresence>
      {newWsModalOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.15 }}
          onClick={(e) => {
            if (e.target === e.currentTarget) setNewWsModalOpen(false);
          }}
          className="fixed inset-0 z-50 bg-slate-950/45 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <motion.form
            initial={{ opacity: 0, scale: 0.96, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={{ type: 'spring', stiffness: 420, damping: 32 }}
            onSubmit={handleCreateWorkspace}
            className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-6 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">{t.createWorkspace}</h3>
              <button
                type="button"
                onClick={() => setNewWsModalOpen(false)}
                className="min-h-[36px] min-w-[36px] rounded-lg hover:bg-slate-100 flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-600">
                {lang === 'vi' ? 'Tên quỹ' : 'Fund Name'}
              </label>
              <input
                type="text"
                required
                value={newWsName}
                onChange={(e) => setNewWsName(e.target.value)}
                placeholder={lang === 'vi' ? 'VD: Quỹ Đội Bóng Thứ 5, Công ty ABC...' : 'e.g. Weekend Trip Fund'}
                className="w-full h-11 rounded-xl border border-slate-200 px-3 text-sm"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-600">{lang === 'vi' ? 'Loại quỹ' : 'Fund Type'}</label>
                <select
                  value={newWsMode}
                  onChange={(e) => setNewWsMode(e.target.value as WorkspaceMode)}
                  className="w-full h-11 rounded-xl border border-slate-200 px-3 text-xs font-semibold bg-white"
                >
                  <option value="PERSONAL">{t.modes.PERSONAL}</option>
                  <option value="GROUP">{t.modes.GROUP}</option>
                  <option value="ORGANIZATION">{t.modes.ORGANIZATION}</option>
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-600">{lang === 'vi' ? 'Đơn vị tiền tệ' : 'Currency'}</label>
                <select
                  value={newWsCurrency}
                  onChange={(e) => setNewWsCurrency(e.target.value)}
                  className="w-full h-11 rounded-xl border border-slate-200 px-3 text-xs font-mono font-semibold bg-white"
                >
                  <option value="VND">VND</option>
                  <option value="USD">USD</option>
                  <option value="EUR">EUR</option>
                  <option value="SGD">SGD</option>
                </select>
              </div>
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-slate-100 gap-2">
              <button
                type="button"
                disabled={seeding}
                onClick={() => {
                  setNewWsModalOpen(false);
                  handleSeedDemo();
                }}
                className="text-xs font-semibold text-emerald-700 hover:underline"
              >
                {lang === 'vi' ? 'Hoặc tạo thử 3 quỹ mẫu' : 'Or create 3 sample funds'}
              </button>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setNewWsModalOpen(false)}
                  className="h-10 px-4 rounded-xl border border-slate-200 text-xs font-semibold"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="submit"
                  disabled={creatingWs}
                  className="h-10 px-5 rounded-xl bg-brand hover:bg-brand-hover text-white text-xs font-semibold"
                >
                  {creatingWs ? '...' : t.common.confirm}
                </button>
              </div>
            </div>
          </motion.form>
        </motion.div>
      )}
      </AnimatePresence>

      {/* MOBILE DOCKED QUICK-INPUT BAR & SLIDE-UP SHEET */}
      {activeWorkspace && (
        <QuickTransactionSheet
          key={`quick-${activeWorkspace.id}`}
          open={quickSheetOpen}
          hideDockedBar={activeTab !== 'overview' || composerOpen || mobileMenuOpen || importDbModalOpen}
          onOpenChange={setQuickSheetOpen}
          onExpandToFull={(draft) => {
            setQuickSheetOpen(false);
            setComposerParentTx(null);
            setComposerEditingTx(null);
            setComposerDraft(draft);
            setComposerOpen(true);
          }}
          workspace={activeWorkspace}
          cycle={activeCycle}
          actorMember={actorMember}
          members={wsData.members}
          funds={wsData.funds}
          accounts={wsData.accounts}
          recentTransactions={wsData.transactions}
          lang={lang}
          simulatedOffline={simulatedOffline}
          onSuccess={showToast}
          onOfflineQueued={refreshOfflineQueue}
        />
      )}

      {/* TRANSACTION COMPOSER (Desktop Slide-over / Mobile Bottom Sheet) */}
      {activeWorkspace && composerOpen && (
        <TransactionComposer
          key={composerEditingTx?.id || composerParentTx?.id || (composerDraft ? 'from-quick' : 'new')}
          open={composerOpen}
          onClose={() => {
            setComposerOpen(false);
            setComposerParentTx(null);
            setComposerEditingTx(null);
            setComposerDraft(null);
          }}
          workspace={activeWorkspace}
          cycle={activeCycle}
          actorMember={actorMember}
          members={wsData.members}
          funds={wsData.funds}
          accounts={wsData.accounts}
          lang={lang}
          simulatedOffline={simulatedOffline}
          initialDraft={composerDraft}
          parentTx={composerParentTx}
          editingTx={composerEditingTx}
          onSuccess={showToast}
          onOfflineQueued={refreshOfflineQueue}
        />
      )}

      {/* DATABASE IMPORT MODAL */}
      {user && (
        <DatabaseImportModal
          isOpen={importDbModalOpen}
          userUid={user.uid}
          userEmail={user.email || ''}
          userProfile={userProfile}
          activeWorkspace={activeWorkspace}
          activeMembers={wsData.members}
          lang={lang}
          onClose={() => {
            setImportDbModalOpen(false);
            setIsImportRoute(false);
            if (/^\/import\/?$/.test(window.location.pathname)) {
              window.history.replaceState({}, '', '/');
            }
          }}
          onSelectWorkspace={(newWsId) => {
            setActiveWorkspaceId(newWsId);
            setActiveTab('overview');
          }}
          onToast={showToast}
        />
      )}

      {/* TOAST */}
      <AnimatePresence>
      {toast && (
        <motion.div
          key={toast}
          initial={{ opacity: 0, y: 14, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 10, scale: 0.96 }}
          transition={{ type: 'spring', stiffness: 420, damping: 32 }}
          className="fixed bottom-20 lg:bottom-6 right-4 lg:right-6 z-50 max-w-sm bg-slate-900/95 backdrop-blur-md text-white text-xs font-medium px-4 py-3 rounded-2xl shadow-xl border border-slate-700/80"
        >
          {toast}
        </motion.div>
      )}
      </AnimatePresence>
    </div>
    </MotionConfig>
  );
}
