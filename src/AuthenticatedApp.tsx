import React, { lazy, startTransition, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useReceiptBackupSync } from './hooks/useReceiptBackup.ts';
import { resetReceiptBackupSession } from './services/receiptBackup/receiptBackupService.ts';
import { ReceiptBackupBanner } from './components/receiptBackup/ReceiptBackupBanner.tsx';
import { DataBackupBanner } from './components/dataBackup/DataBackupBanner.tsx';
import { useDataBackupSync } from './hooks/useDataBackup.ts';
import { subscribeRestoreRequest, takeRestoreRequest } from './services/dataBackup/dataBackupService.ts';
import type { User } from 'firebase/auth';
import { AnimatePresence, motion, MotionConfig } from 'motion/react';
import {
  Archive,
  BookOpen,
  Calendar,
  CalendarClock,
  CloudUpload,
  Database,
  Eye,
  EyeOff,
  HardDrive,
  Landmark,
  LayoutDashboard,
  LogOut,
  Megaphone,
  Plus,
  Receipt,
  Repeat,
  RotateCcw,
  Settings,
  ShieldCheck,
  Sparkles,
  Terminal,
  Users,
  Wallet,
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
  logoutUser,
} from './lib/firebase.ts';
import {
  type AppSessionUser,
  clearAllLocalSyncRecords,
  LOCAL_USER_UID,
  setLocalModePreferred,
} from './lib/localMode.ts';
import { clearAllLocalDocuments } from './lib/localDocumentDb.ts';
import type { LocalWorkspaceSyncCandidate } from './services/localSyncService.ts';
import {
  OptionalWorkspaceCollectionKey,
  WorkspaceHydratedData,
} from './services/ledger/shared.ts';
import {
  clearCycleTransactionsCache,
  migrateLegacyMemberSecrets,
  subscribeAllWorkspaceTransactions,
  subscribeCycleTransactions,
  subscribeOptionalWorkspaceCollection,
  subscribeWorkspaceData,
  subscribeWorkspaceMemberSecrets,
} from './services/ledger/subscriptionService.ts';
import {
  claimWorkspaceByEmail,
  createWorkspace,
  subscribeUserWorkspaces,
  syncUserProfileToWorkspaces,
  updateUserLang,
  updateWorkspaceSettings,
  upsertUserProfile,
} from './services/ledger/userAndWorkspaceService.ts';
import {
  deleteWorkspaceSnapshotCache,
  flushWorkspaceSnapshotCache,
  listOfflineQueue,
  loadWorkspaceSnapshotCache,
  scheduleWorkspaceSnapshotCache,
} from './core/offlineDb.ts';
import {
  getEffectiveWorkspaceRole,
  getLocalTodayIso,
  isRecurringRuleDue,
  maskEmailAddress,
  setGlobalPrivacyDisplayMask,
} from './core/ledgerMath.ts';
import {
  clearLastCycleId,
  clearLastWorkspaceId,
  loadLastCycleId,
  loadLastWorkspaceId,
  loadUserPreferences,
  saveLastCycleId,
  saveLastWorkspaceId,
  savePinnedWorkspaceIds,
  saveUserPreferences,
  USER_PREFS_EVENT,
} from './core/userPreferences.ts';
import { formatText, useDict } from './i18n/translations.ts';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstallButton.tsx';
import { WorkspaceCycleSwitcher } from './components/WorkspaceCycleSwitcher.tsx';
import type { TransactionDraft } from './components/QuickTransactionSheet.tsx';
import {
  AppShellSkeleton,
  ViewChunkSkeleton,
  WorkspaceOverviewSkeleton,
} from './components/LoadingSkeletons.tsx';
import { MobileNavAndMenu } from './components/MobileNavAndMenu.tsx';
import { LangFlag } from './components/LangFlag.tsx';
import { emitToast, ToastHost } from './components/ToastHost.tsx';
import { askConfirm, ConfirmHost } from './components/ConfirmHost.tsx';
import { PushPermissionPrompt } from './components/PushPermissionPrompt.tsx';
import { forgetPushDevice } from './services/push/pushService.ts';
import type { SettingsSubTab } from './views/SettingsProfileView.tsx';
import type { ShareScenario } from './components/ShareSheetModal.tsx';
import type { SystemGlobalConfig } from './services/systemAdminService.ts';

// Code-split workspace views & heavy modals so initial workspace load stays lean
const loadWorkspaceDirectoryView = () => import('./views/WorkspaceDirectoryView.tsx');
const loadOverviewView = () => import('./views/OverviewView.tsx');
const loadLedgerView = () => import('./views/LedgerView.tsx');
const loadFundsAccountsView = () => import('./views/FundsAccountsView.tsx');
const loadCycleHistoryView = () => import('./views/CycleHistoryView.tsx');
const loadMembersSubGroupsView = () => import('./views/MembersSubGroupsView.tsx');
const loadRecurringRulesView = () => import('./views/RecurringRulesView.tsx');
const loadCollectionsBankView = () => import('./views/CollectionsBankView.tsx');
const loadSettlementRolloverView = () => import('./views/SettlementRolloverView.tsx');
const loadGovernanceAdvancesView = () => import('./views/GovernanceAdvancesView.tsx');
const loadOfflineSyncView = () => import('./views/OfflineSyncView.tsx');
const loadAuditExportsView = () => import('./views/AuditExportsView.tsx');
const loadSettingsProfileView = () => import('./views/SettingsProfileView.tsx');
const loadQuickJoinPage = () => import('./views/QuickJoinPage.tsx');
const loadCreateWorkspaceModal = () => import('./components/CreateWorkspaceModal.tsx');
const loadQuickTransactionSheet = () => import('./components/QuickTransactionSheet.tsx');
const loadTransactionComposer = () => import('./components/TransactionComposer.tsx');
const loadReverseTransactionModal = () => import('./components/ReverseTransactionModal.tsx');
const loadDatabaseImportModal = () => import('./components/DatabaseImportModal.tsx');
const loadShareSheetModal = () => import('./components/ShareSheetModal.tsx');
const loadLocalSyncMigrationModal = () => import('./components/LocalSyncMigrationModal.tsx');
const loadAiAssistantSheet = () => import('./components/AiAssistantSheet.tsx');

const WorkspaceDirectoryView = lazy(() => loadWorkspaceDirectoryView().then((m) => ({ default: m.WorkspaceDirectoryView })));
const OverviewView = lazy(() => loadOverviewView().then((m) => ({ default: m.OverviewView })));
const LedgerView = lazy(() => loadLedgerView().then((m) => ({ default: m.LedgerView })));
const FundsAccountsView = lazy(() => loadFundsAccountsView().then((m) => ({ default: m.FundsAccountsView })));
const CycleHistoryView = lazy(() => loadCycleHistoryView().then((m) => ({ default: m.CycleHistoryView })));
const MembersSubGroupsView = lazy(() => loadMembersSubGroupsView().then((m) => ({ default: m.MembersSubGroupsView })));
const RecurringRulesView = lazy(() => loadRecurringRulesView().then((m) => ({ default: m.RecurringRulesView })));
const CollectionsBankView = lazy(() => loadCollectionsBankView().then((m) => ({ default: m.CollectionsBankView })));
const SettlementRolloverView = lazy(() => loadSettlementRolloverView().then((m) => ({ default: m.SettlementRolloverView })));
const GovernanceAdvancesView = lazy(() => loadGovernanceAdvancesView().then((m) => ({ default: m.GovernanceAdvancesView })));
const OfflineSyncView = lazy(() => loadOfflineSyncView().then((m) => ({ default: m.OfflineSyncView })));
const AuditExportsView = lazy(() => loadAuditExportsView().then((m) => ({ default: m.AuditExportsView })));
const SettingsProfileView = lazy(() => loadSettingsProfileView().then((m) => ({ default: m.SettingsProfileView })));
const QuickJoinPage = lazy(() => loadQuickJoinPage().then((m) => ({ default: m.QuickJoinPage })));
const CreateWorkspaceModal = lazy(() => loadCreateWorkspaceModal().then((m) => ({ default: m.CreateWorkspaceModal })));
const QuickTransactionSheet = lazy(() => loadQuickTransactionSheet().then((m) => ({ default: m.QuickTransactionSheet })));
const TransactionComposer = lazy(() => loadTransactionComposer().then((m) => ({ default: m.TransactionComposer })));
const ReverseTransactionModal = lazy(() =>
  loadReverseTransactionModal().then((m) => ({ default: m.ReverseTransactionModal })),
);
const DatabaseImportModal = lazy(() => loadDatabaseImportModal().then((m) => ({ default: m.DatabaseImportModal })));
const ShareSheetModal = lazy(() => loadShareSheetModal().then((m) => ({ default: m.ShareSheetModal })));
const LocalSyncMigrationModal = lazy(() =>
  loadLocalSyncMigrationModal().then((m) => ({ default: m.LocalSyncMigrationModal })),
);
const AiAssistantSheet = lazy(() =>
  loadAiAssistantSheet().then((m) => ({ default: m.AiAssistantSheet })),
);

const PRELOADERS: Partial<Record<ActiveNavTab, () => Promise<unknown>>> = {
  overview: loadOverviewView,
  ledger: loadLedgerView,
  funds: loadFundsAccountsView,
  cycles: loadCycleHistoryView,
  members: loadMembersSubGroupsView,
  recurring: loadRecurringRulesView,
  collections: loadCollectionsBankView,
  settlement: loadSettlementRolloverView,
  governance: loadGovernanceAdvancesView,
  offline: loadOfflineSyncView,
  audit: loadAuditExportsView,
  settings: loadSettingsProfileView,
};

function preloadTabChunk(tab: ActiveNavTab) {
  PRELOADERS[tab]?.();
}

function scheduleIdleTask(fn: () => void, fallbackMs = 450): () => void {
  if (typeof window === 'undefined') {
    fn();
    return () => {};
  }
  const win = window as Window & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
    cancelIdleCallback?: (handle: number) => void;
  };
  if (typeof win.requestIdleCallback === 'function') {
    const id = win.requestIdleCallback(fn, { timeout: Math.max(fallbackMs, 1000) });
    return () => win.cancelIdleCallback?.(id);
  }
  const timer = window.setTimeout(fn, fallbackMs);
  return () => window.clearTimeout(timer);
}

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

export interface AuthenticatedAppProps {
  user: AppSessionUser;
  lang: Lang;
  onChangeLang: (next: Lang) => void;
  isLocalMode?: boolean;
  signingInGoogle?: boolean;
  onRequestGoogleSignIn?: () => Promise<void>;
  onExitLocalMode?: () => void;
  joinTokenRoute: string | null;
  onClearJoinRoute: () => void;
  onOpenJoinRoute: (joinToken: string) => void;
  onOpenPublicRoute: (publicToken: string, claimToken?: string, memberId?: string) => void;
  onOpenGhostRoute?: () => void;
}

export function AuthenticatedApp({
  user,
  lang,
  onChangeLang,
  isLocalMode = false,
  signingInGoogle = false,
  onRequestGoogleSignIn,
  onExitLocalMode,
  joinTokenRoute,
  onClearJoinRoute,
  onOpenJoinRoute,
  onOpenPublicRoute,
  onOpenGhostRoute,
}: AuthenticatedAppProps) {
  const t = useDict(lang);

  // User profile
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);

  // Workspaces & hydrated active workspace data (with instant in-memory LRU cache)
  const initialSavedWsId = useMemo(
    () => (loadUserPreferences().rememberLastWorkspace ? loadLastWorkspaceId(user.uid) || '' : ''),
    [user.uid],
  );
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [restoringWorkspaces, setRestoringWorkspaces] = useState<Workspace[]>([]);
  const [resumeRestoreWs, setResumeRestoreWs] = useState<Workspace | null>(null);
  const [workspacesLoading, setWorkspacesLoading] = useState<boolean>(true);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string>(() => initialSavedWsId);
  // Holds workspace skeleton until the remembered last-viewed fund resolves so All Funds never flashes
  const [isRestoringLastWorkspace, setIsRestoringLastWorkspace] = useState<boolean>(() =>
    Boolean(initialSavedWsId),
  );
  // True once the last-viewed fund has been restored for the current signed-in session
  const wsRestoreDoneRef = useRef(false);
  const [optimisticSavedWsId, setOptimisticSavedWsId] = useState<string>(() => initialSavedWsId);
  const pendingJoinWorkspaceIdRef = useRef('');
  const [pendingJoinWorkspaceId, setPendingJoinWorkspaceId] = useState<string>('');
  const confirmedWorkspaceIdsRef = useRef<Set<string>>(new Set());
  const [confirmedWorkspaceSet, setConfirmedWorkspaceSet] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [workspacesConfirmedTick, setWorkspacesConfirmedTick] = useState(0);
  const wsListUnsubRef = useRef<(() => void) | null>(null);
  const wsDataUnsubRef = useRef<(() => void) | null>(null);
  const wsTxUnsubRef = useRef<(() => void) | null>(null);
  const wsMemberSecretsUnsubRef = useRef<(() => void) | null>(null);
  const migratedLegacySecretsRef = useRef<Set<string>>(new Set());
  const wsOptionalUnsubsRef = useRef<Map<OptionalWorkspaceCollectionKey, () => void>>(new Map());
  const wsOptionalWsIdRef = useRef<string>('');
  const attemptedClaimWsIdsRef = useRef<Set<string>>(new Set());
  const signingOutRef = useRef(false);
  const wsMemoryCacheRef = useRef<Map<string, WorkspaceHydratedData>>(new Map());
  const [activeCycleId, setActiveCycleId] = useState<string>(() =>
    initialSavedWsId ? loadLastCycleId(initialSavedWsId) || '' : '',
  );
  const [bootIdleReady, setBootIdleReady] = useState(false);
  const [systemConfig, setSystemConfig] = useState<SystemGlobalConfig | null>(null);
  const [bannerDismissedText, setBannerDismissedText] = useState('');
  const [isSystemAdmin, setIsSystemAdmin] = useState(false);
  const [collectionsNeedsAllHistory, setCollectionsNeedsAllHistory] = useState(false);
  const [rawWsData, setWsData] = useState<WorkspaceHydratedData>(EMPTY_DATA);
  const [memberSecrets, setMemberSecrets] = useState<Record<string, string>>({});
  const [wsDataLoading, setWsDataLoading] = useState<boolean>(false);

  // Navigation & UI overlays
  const [activeTab, setActiveTab] = useState<ActiveNavTab>('overview');
  const [settingsSubTab, setSettingsSubTab] = useState<SettingsSubTab>('personal_profile');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [composerOpen, setComposerOpen] = useState(false);
  const [quickSheetOpen, setQuickSheetOpen] = useState(false);
  const [aiSheetOpen, setAiSheetOpen] = useState(false);
  const [aiInitialPrompt, setAiInitialPrompt] = useState('');
  const [shareSheetState, setShareSheetState] = useState<{
    open: boolean;
    scenario: ShareScenario;
    memberId?: string;
  }>({ open: false, scenario: 'summary' });
  const [composerDraft, setComposerDraft] = useState<TransactionDraft | null>(null);
  const [composerParentTx, setComposerParentTx] = useState<LedgerTransaction | null>(null);
  const [composerCounterIntent, setComposerCounterIntent] = useState<'reverse' | 'refund' | undefined>(
    undefined,
  );
  const [reverseModalState, setReverseModalState] = useState<{
    parentTx: LedgerTransaction;
    intent: 'reverse' | 'refund';
  } | null>(null);
  const [composerEditingTx, setComposerEditingTx] = useState<LedgerTransaction | null>(null);
  const [ledgerPresetFilter, setLedgerPresetFilter] = useState<{
    memberId?: string;
    expandedTxId?: string;
    nonce: number;
  } | null>(null);

  useEffect(() => {
    setCollectionsNeedsAllHistory(false);
    setLedgerPresetFilter(null);
    setAiSheetOpen(false);
    setAiInitialPrompt('');
  }, [activeWorkspaceId]);
  const [pendingDirAction, setPendingDirAction] = useState<{
    workspaceId: string;
    action: 'new_tx' | 'share';
  } | null>(null);
  const [newWsModalOpen, setNewWsModalOpen] = useState(false);
  const [createWsInitialMode, setCreateWsInitialMode] = useState<WorkspaceMode>('GROUP');
  const openCreateWorkspaceModal = useCallback((presetMode: WorkspaceMode = 'GROUP') => {
    setCreateWsInitialMode(presetMode);
    void loadCreateWorkspaceModal();
    setNewWsModalOpen(true);
  }, []);
  const [importDbModalOpen, setImportDbModalOpen] = useState(false);
  const [creatingWs, setCreatingWs] = useState(false);
  const [restoringWs, setRestoringWs] = useState(false);

  // Offline IndexedDB queue & advanced developer sandbox mode (default OFF for everyday users)
  const [advancedMode, setAdvancedMode] = useState(false);
  const [simulatedOffline, setSimulatedOffline] = useState(false);
  const [offlineQueue, setOfflineQueue] = useState<OfflineQueuedTx[]>([]);

  // Global Privacy Mode preferences (synced with localStorage & SettingsProfileView)
  const [userPrefs, setUserPrefs] = useState<UserPreferences>(() => loadUserPreferences());

  // Synchronously sync global display mask BEFORE child components render
  setGlobalPrivacyDisplayMask(userPrefs.privacyMode, userPrefs.privacyMaskNames);

  // Sync compact table density preference to root html attribute
  useEffect(() => {
    document.documentElement.dataset.compactTables = userPrefs.compactTables ? 'true' : 'false';
  }, [userPrefs.compactTables]);

  // Isolated toast feedback emitter (never re-renders App tree)
  const showToast = emitToast;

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

  const [localSyncCandidates, setLocalSyncCandidates] = useState<LocalWorkspaceSyncCandidate[]>([]);
  const [localSyncModalOpen, setLocalSyncModalOpen] = useState(false);
  const localSyncPromptedUidRef = useRef<string>('');
  const pendingLocalSyncCount = useMemo(
    () => localSyncCandidates.filter((c) => !c.alreadySyncedRecord).length,
    [localSyncCandidates],
  );

  const refreshLocalSyncCandidates = useCallback(async () => {
    if (isLocalMode || !user.uid) {
      setLocalSyncCandidates([]);
      return [];
    }
    try {
      const { inspectLocalWorkspacesForSync } = await import('./services/localSyncService.ts');
      const list = await inspectLocalWorkspacesForSync(user.uid);
      setLocalSyncCandidates(list);
      return list;
    } catch {
      return [];
    }
  }, [isLocalMode, user.uid]);

  useEffect(() => {
    if (activeWorkspaceId) {
      void loadOverviewView();
    } else {
      void loadWorkspaceDirectoryView();
    }
    return scheduleIdleTask(() => setBootIdleReady(true), 1200);
    // Run once on mount to preload primary view and defer non-critical background backup checks.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!bootIdleReady || isLocalMode || !user.uid) return;
    let cancelled = false;
    let cleanupSink: (() => void) | undefined;

    void Promise.all([
      import('./core/errorTelemetry.ts'),
      import('./services/systemAdminService.ts'),
    ])
      .then(([telemetryMod, adminMod]) => {
        if (cancelled) return;
        cleanupSink = telemetryMod.registerCloudErrorSink((rec) => {
          void adminMod.pushClientErrorToFirestore(user.uid, rec);
        });
        void adminMod.fetchSystemGlobalConfig().then((cfg) => {
          if (!cancelled) setSystemConfig(cfg);
        });
        void adminMod.checkIsSystemAdmin(user).then((rec) => {
          if (!cancelled) setIsSystemAdmin(Boolean(rec));
        });
      })
      .catch(() => {
        // Non-fatal global config / admin probe
      });

    return () => {
      cancelled = true;
      cleanupSink?.();
    };
  }, [bootIdleReady, isLocalMode, user]);

  useEffect(() => {
    if (isLocalMode || !user.uid) {
      setLocalSyncCandidates([]);
      return;
    }
    let cancelled = false;
    const cancelIdle = scheduleIdleTask(() => {
      if (cancelled) return;
      void refreshLocalSyncCandidates().then((list) => {
        if (cancelled) return;
        const hasPending = list.some((c) => !c.alreadySyncedRecord);
        if (
          hasPending &&
          localSyncPromptedUidRef.current !== user.uid &&
          !joinTokenRoute
        ) {
          localSyncPromptedUidRef.current = user.uid;
          void loadLocalSyncMigrationModal();
          setLocalSyncModalOpen(true);
        }
      });
    }, 600);
    return () => {
      cancelled = true;
      cancelIdle();
    };
  }, [isLocalMode, user.uid, joinTokenRoute, refreshLocalSyncCandidates]);

  // Refresh IndexedDB offline queue (scoped to current active user) after initial paint
  const refreshOfflineQueue = useCallback(async () => {
    if (isLocalMode || !user.uid) {
      setOfflineQueue([]);
      return;
    }
    const list = await listOfflineQueue(undefined, user.uid);
    setOfflineQueue(list);
  }, [isLocalMode, user.uid]);

  useEffect(() => {
    return scheduleIdleTask(() => {
      void refreshOfflineQueue();
    }, 350);
  }, [refreshOfflineQueue, user]);

  // Instant in-memory LRU cache helpers (zero-flash workspace switching + hover prefetch)
  const putMemoryCache = useCallback((wsId: string, data: WorkspaceHydratedData) => {
    const cache = wsMemoryCacheRef.current;
    if (cache.has(wsId)) cache.delete(wsId);
    cache.set(wsId, data);
    if (cache.size > 12) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey) cache.delete(oldestKey);
    }
  }, []);

  const getMemoryCachedData = useCallback((wsId: string) => {
    return wsMemoryCacheRef.current.get(wsId);
  }, []);

  const prefetchWorkspaceCache = useCallback(
    (wsId: string) => {
      if (isLocalMode || !wsId || wsMemoryCacheRef.current.has(wsId)) return;
      void loadWorkspaceSnapshotCache<WorkspaceHydratedData>(`ws_${wsId}`).then((cached) => {
        if (cached?.payload && !wsMemoryCacheRef.current.has(wsId)) {
          putMemoryCache(wsId, cached.payload);
        }
      });
    },
    [putMemoryCache, isLocalMode],
  );

  const navigateTab = useCallback((nextTab: ActiveNavTab) => {
    preloadTabChunk(nextTab);
    if (nextTab !== 'overview') {
      setQuickSheetOpen(false);
    }
    startTransition(() => setActiveTab(nextTab));
  }, []);

  const selectWorkspaceSmooth = useCallback((wsId: string, resetToOverview = false) => {
    wsRestoreDoneRef.current = true;
    setIsRestoringLastWorkspace(false);
    startTransition(() => {
      setActiveWorkspaceId(wsId);
      if (resetToOverview) setActiveTab('overview');
    });
  }, []);

  // Hydrate authenticated user's profile after initial workspace paint
  useEffect(() => {
    let cancelled = false;
    const cancelIdle = scheduleIdleTask(() => {
      if (cancelled) return;
      void upsertUserProfile(user, 'vi')
        .then((prof) => {
          if (cancelled) return;
          setUserProfile(prof);
          if (prof.preferred_lang === 'vi' || prof.preferred_lang === 'en') {
            onChangeLang(prof.preferred_lang);
          }
        })
        .catch(() => {
          // Non-fatal profile sync error
        });
    }, 350);
    return () => {
      cancelled = true;
      cancelIdle();
    };
  }, [user, onChangeLang]);

  // Subscribe user workspaces (with instant IndexedDB hydration so directory never flashes empty)
  useEffect(() => {
    if (!user) {
      confirmedWorkspaceIdsRef.current.clear();
      setConfirmedWorkspaceSet(new Set());
      setOptimisticSavedWsId('');
      return;
    }
    let cancelled = false;
    wsRestoreDoneRef.current = false;
    confirmedWorkspaceIdsRef.current.clear();
    setConfirmedWorkspaceSet(new Set());
    setWorkspacesLoading(true);
    const savedLastId = loadUserPreferences().rememberLastWorkspace
      ? loadLastWorkspaceId(user.uid) || ''
      : '';
    setOptimisticSavedWsId(savedLastId);
    setIsRestoringLastWorkspace(Boolean(savedLastId));

    const applyWorkspaceList = (list: Workspace[], fromCache: boolean) => {
      if (cancelled) return;
      setWorkspaces(list);
      if (!fromCache) {
        const nextConfirmed = new Set(list.map((w) => w.id));
        confirmedWorkspaceIdsRef.current = nextConfirmed;
        setConfirmedWorkspaceSet(nextConfirmed);
        setOptimisticSavedWsId('');
        setWorkspacesConfirmedTick((n) => n + 1);
      }
      if (!fromCache || list.length > 0) {
        setWorkspacesLoading(false);
      }
      const pendingJoinId = pendingJoinWorkspaceIdRef.current;
      if (pendingJoinId && list.some((w) => w.id === pendingJoinId)) {
        pendingJoinWorkspaceIdRef.current = '';
        setPendingJoinWorkspaceId('');
        wsRestoreDoneRef.current = true;
        setIsRestoringLastWorkspace(false);
        confirmedWorkspaceIdsRef.current.add(pendingJoinId);
        setConfirmedWorkspaceSet(new Set(confirmedWorkspaceIdsRef.current));
        setActiveWorkspaceId(pendingJoinId);
        return;
      }
      // On cached hydration, keep the remembered workspace selected (if present & unarchived)
      // so the UI hydrates straight into the workspace without flashing All Funds,
      // while live Firestore subcollection listeners remain gated on confirmedWorkspaceIdsRef.
      if (fromCache) {
        if (!wsRestoreDoneRef.current && savedLastId && list.some((w) => w.id === savedLastId && !w.archived)) {
          setActiveWorkspaceId((prev) => prev || savedLastId);
        }
        return;
      }

      const wasRestorePending = !wsRestoreDoneRef.current;
      wsRestoreDoneRef.current = true;
      setIsRestoringLastWorkspace(false);

      if (wasRestorePending) {
        let restoreId = '';
        if (loadUserPreferences().rememberLastWorkspace) {
          const last = loadLastWorkspaceId(user.uid);
          if (last && list.some((w) => w.id === last && !w.archived)) {
            restoreId = last;
          } else if (last) {
            clearLastWorkspaceId(user.uid);
          }
        }
        setActiveWorkspaceId((prev) => {
          if (prev && pendingJoinWorkspaceIdRef.current === prev) return prev;
          if (prev && list.some((w) => w.id === prev && !w.archived)) return prev;
          return restoreId;
        });
      } else {
        setActiveWorkspaceId((prev) => {
          if (prev && list.some((w) => w.id === prev)) return prev;
          if (prev && pendingJoinWorkspaceIdRef.current === prev) return prev;
          return '';
        });
      }
    };

    // Hydrate workspace list immediately from local IndexedDB cache (cloud mode only)
    if (!isLocalMode) {
      void loadWorkspaceSnapshotCache<Workspace[]>(`ws_list_${user.uid}`).then((cached) => {
        if (!cancelled && cached?.payload && cached.payload.length > 0) {
          applyWorkspaceList(cached.payload, true);
        }
      });
    }

    const unsub = subscribeUserWorkspaces(
      user.uid,
      (list) => {
        applyWorkspaceList(list, false);
        if (!isLocalMode) {
          scheduleWorkspaceSnapshotCache(`ws_list_${user.uid}`, list, 350);
        }
        // Auto-link current UID, role & migrated ownership if workspace matched via member_emails
        if (!isLocalMode && user.email) {
          const cleanEmail = user.email.trim().toLowerCase();
          for (const w of list) {
            if (attemptedClaimWsIdsRef.current.has(w.id)) continue;
            if (w.member_uids.length >= 50 && !w.member_uids.includes(user.uid)) continue;
            const needsClaim =
              !w.member_uids.includes(user.uid) ||
              !w.member_roles?.[user.uid] ||
              (w.migrated_pending_claim && (w.member_emails || []).includes(cleanEmail));
            if (needsClaim) {
              attemptedClaimWsIdsRef.current.add(w.id);
              void claimWorkspaceByEmail(w.id, user.uid, user.email);
            }
          }
        }
      },
      (err) => {
        if (!cancelled) {
          setWorkspacesLoading(false);
          setIsRestoringLastWorkspace(false);
        }
        showToast(err.message);
      },
      isLocalMode ? undefined : user.email || undefined,
      (restoring) => {
        if (!cancelled) setRestoringWorkspaces(restoring);
      },
    );
    wsListUnsubRef.current = unsub;
    return () => {
      cancelled = true;
      if (wsListUnsubRef.current === unsub) wsListUnsubRef.current = null;
      unsub();
    };
  }, [user, isLocalMode, showToast]);

  // Persist auto-entry into Local Mode only while at least 1 local fund exists
  useEffect(() => {
    if (!isLocalMode || workspacesLoading) return;
    setLocalModePreferred(workspaces.length > 0);
  }, [isLocalMode, workspacesLoading, workspaces.length]);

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

  const disposeAllOptionalListeners = useCallback(() => {
    for (const unsub of wsOptionalUnsubsRef.current.values()) {
      try {
        unsub();
      } catch {
        // Ignore teardown errors
      }
    }
    wsOptionalUnsubsRef.current.clear();
    wsOptionalWsIdRef.current = '';
  }, []);

  const handleWorkspacePermissionDenied = useCallback(
    (deniedWorkspaceId: string) => {
      if (signingOutRef.current) return;
      disposeAllOptionalListeners();
      confirmedWorkspaceIdsRef.current.delete(deniedWorkspaceId);
      setConfirmedWorkspaceSet(new Set(confirmedWorkspaceIdsRef.current));
      setOptimisticSavedWsId((prev) => (prev === deniedWorkspaceId ? '' : prev));
      wsMemoryCacheRef.current.delete(deniedWorkspaceId);
      clearCycleTransactionsCache(deniedWorkspaceId);
      clearLastCycleId(deniedWorkspaceId);
      void deleteWorkspaceSnapshotCache(`ws_${deniedWorkspaceId}`);
      if (user) {
        const last = loadLastWorkspaceId(user.uid);
        if (last === deniedWorkspaceId) clearLastWorkspaceId(user.uid);
      }
      setIsRestoringLastWorkspace(false);
      setActiveWorkspaceId((prev) => (prev === deniedWorkspaceId ? '' : prev));
      setWsData(EMPTY_DATA);
      setWsDataLoading(false);
      showToast(
        lang === 'vi'
          ? 'Bạn không còn quyền truy cập quỹ này hoặc quỹ không tồn tại.'
          : 'You no longer have access to this workspace.',
      );
    },
    [user, lang, showToast, disposeAllOptionalListeners],
  );

  const activeTabRef = useRef(activeTab);
  useEffect(() => {
    activeTabRef.current = activeTab;
  });

  const isConfirmedActiveWorkspace = Boolean(
    activeWorkspaceId &&
      (confirmedWorkspaceSet.has(activeWorkspaceId) ||
        pendingJoinWorkspaceId === activeWorkspaceId),
  );
  // Allow the remembered last workspace to attach core listeners in parallel with subscribeUserWorkspaces
  // instead of waiting for a serial round-trip; permission-denied callbacks still fall back safely.
  const canAttachCoreWorkspaceListeners = Boolean(
    activeWorkspaceId &&
      (isConfirmedActiveWorkspace || optimisticSavedWsId === activeWorkspaceId),
  );

  // Subscribe active workspace collections with 2-tier progressive hydration, memory cache & debounced IDB writes
  useEffect(() => {
    if (!user || !activeWorkspaceId || signingOutRef.current) {
      setWsData(EMPTY_DATA);
      setWsDataLoading(false);
      return;
    }

    let cancelled = false;
    const cacheKey = `ws_${activeWorkspaceId}`;
    const liveKeys = new Set<keyof WorkspaceHydratedData>();

    // 1. Instant synchronous memory-cache hit (0ms workspace switching, zero 0 ₫ flicker)
    const memCached = wsMemoryCacheRef.current.get(activeWorkspaceId);
    if (memCached) {
      setWsData(memCached);
      setWsDataLoading(false);
    } else {
      setWsData(EMPTY_DATA);
      setWsDataLoading(true);
      // 2. Fast local IndexedDB cache hydration (cloud mode only)
      if (!isLocalMode) {
        void loadWorkspaceSnapshotCache<WorkspaceHydratedData>(cacheKey).then((cached) => {
          if (cancelled) return;
          if (cached?.payload) {
            putMemoryCache(activeWorkspaceId, cached.payload);
            setWsData((prev) => {
              if (prev === EMPTY_DATA) return cached.payload;
              const merged = { ...cached.payload } as Record<string, unknown>;
              const prevRec = prev as unknown as Record<string, unknown>;
              for (const key of liveKeys) {
                merged[key] = prevRec[key];
              }
              return merged as unknown as WorkspaceHydratedData;
            });
            setWsDataLoading(false);
          }
        });
      }
    }

    if (!canAttachCoreWorkspaceListeners) {
      return () => {
        cancelled = true;
      };
    }

    const unsub = subscribeWorkspaceData(
      activeWorkspaceId,
      (partial) => {
        if (cancelled) return;
        for (const k of Object.keys(partial) as Array<keyof WorkspaceHydratedData>) {
          liveKeys.add(k);
        }
        if ('cycles' in partial) {
          setWsDataLoading(false);
        }
        setWsData((prev) => {
          const next = { ...prev, ...partial };
          putMemoryCache(activeWorkspaceId, next);
          if (!isLocalMode) {
            scheduleWorkspaceSnapshotCache(cacheKey, next, 450);
          }
          return next;
        });
      },
      (err) => {
        if (!cancelled) setWsDataLoading(false);
        showToast(err.message);
      },
      {
        eagerSecondary: activeTabRef.current !== 'overview' && activeTabRef.current !== 'ledger',
        onCoreReady: () => {
          if (!cancelled) setWsDataLoading(false);
        },
        onPermissionDenied: () => {
          if (!cancelled) handleWorkspacePermissionDenied(activeWorkspaceId);
        },
      },
    );
    wsDataUnsubRef.current = unsub;
    return () => {
      cancelled = true;
      if (wsDataUnsubRef.current === unsub) wsDataUnsubRef.current = null;
      if (!isLocalMode) {
        flushWorkspaceSnapshotCache(cacheKey);
      }
      unsub();
    };
  }, [
    user,
    isLocalMode,
    activeWorkspaceId,
    canAttachCoreWorkspaceListeners,
    putMemoryCache,
    showToast,
    handleWorkspacePermissionDenied,
  ]);

  const activeWorkspace = useMemo(
    () => workspaces.find((w) => w.id === activeWorkspaceId),
    [workspaces, activeWorkspaceId],
  );
  const activeWorkspaceMode = activeWorkspace?.mode;
  useReceiptBackupSync(user.uid, isConfirmedActiveWorkspace ? activeWorkspaceId || '' : '');
  useDataBackupSync({
    uid: user.uid,
    email: user.email || '',
    displayName: userProfile?.display_name || user.displayName || '',
    lang,
    workspaces,
    ready: !workspacesLoading && !wsDataLoading && bootIdleReady,
  });
  const [importInitialData, setImportInitialData] = useState<Record<string, unknown> | null>(null);
  useEffect(
    () =>
      subscribeRestoreRequest(() => {
        const data = takeRestoreRequest();
        if (!data) return;
        setImportInitialData(data);
        setImportDbModalOpen(true);
      }),
    [],
  );
  const isActiveWorkspaceAdmin = useMemo(() => {
    if (!user || !activeWorkspace) return false;
    return (
      activeWorkspace.owner_uid === user.uid ||
      activeWorkspace.member_roles?.[user.uid] === 'OWNER' ||
      activeWorkspace.member_roles?.[user.uid] === 'ADMIN'
    );
  }, [user, activeWorkspace]);

  // Admin-only subscription to /member_secrets/{memberId} so claim_tokens stay isolated from non-admins & IndexedDB cache
  useEffect(() => {
    if (!user || !activeWorkspaceId || !isActiveWorkspaceAdmin || signingOutRef.current) {
      setMemberSecrets({});
      return;
    }
    const isVerifiedMember =
      confirmedWorkspaceIdsRef.current.has(activeWorkspaceId) ||
      pendingJoinWorkspaceIdRef.current === activeWorkspaceId;
    if (!isVerifiedMember) {
      setMemberSecrets({});
      return;
    }
    const unsub = subscribeWorkspaceMemberSecrets(activeWorkspaceId, setMemberSecrets);
    wsMemberSecretsUnsubRef.current = unsub;
    return () => {
      if (wsMemberSecretsUnsubRef.current === unsub) wsMemberSecretsUnsubRef.current = null;
      unsub();
    };
  }, [user, activeWorkspaceId, isActiveWorkspaceAdmin, workspacesConfirmedTick]);

  // Silent one-time admin migration moving legacy plaintext members/{id}.claim_token -> admin-only member_secrets/{id}
  useEffect(() => {
    if (!user || !activeWorkspaceId || !isActiveWorkspaceAdmin || signingOutRef.current) return;
    if (!confirmedWorkspaceIdsRef.current.has(activeWorkspaceId)) return;
    const legacyMembers = rawWsData.members.filter((m) => (m.claim_token || '').trim().length > 0);
    if (legacyMembers.length === 0) return;

    const batchKey = `${activeWorkspaceId}:${legacyMembers.map((m) => m.id).sort().join(',')}`;
    if (migratedLegacySecretsRef.current.has(batchKey)) return;
    migratedLegacySecretsRef.current.add(batchKey);

    void migrateLegacyMemberSecrets(activeWorkspaceId, legacyMembers, Object.keys(memberSecrets));
  }, [user, activeWorkspaceId, isActiveWorkspaceAdmin, rawWsData.members, memberSecrets, workspacesConfirmedTick]);

  // Hydrate admin-only claim_token secrets in memory without writing them into IndexedDB snapshot cache
  const wsData = useMemo<WorkspaceHydratedData>(() => {
    if (!isActiveWorkspaceAdmin || Object.keys(memberSecrets).length === 0) return rawWsData;
    return {
      ...rawWsData,
      members: rawWsData.members.map((m) =>
        memberSecrets[m.id] ? { ...m, claim_token: memberSecrets[m.id] } : m,
      ),
    };
  }, [rawWsData, memberSecrets, isActiveWorkspaceAdmin]);

  // Compute ONLY the optional collections required by the active tab, open modals, and workspace mode.
  // PERSONAL workspaces skip all group-only collections (contribution_requests, sub_groups,
  // fund_permissions, unmatched_incoming, settlement_items, overdue_debts).
  const activeCycleStatus = (wsData.cycles.find((c) => c.id === activeCycleId) || wsData.cycles[0])
    ?.status;

  const hasSettlementItemsSubscribed =
    Boolean(activeWorkspaceId) &&
    activeWorkspaceMode !== 'PERSONAL' &&
    (activeTab === 'settlement' ||
      activeTab === 'members' ||
      shareSheetState.open ||
      (activeTab === 'overview' && Boolean(activeCycleStatus) && activeCycleStatus !== 'OPEN'));

  const hasContributionRequestsSubscribed =
    Boolean(activeWorkspaceId) &&
    activeWorkspaceMode !== 'PERSONAL' &&
    (activeTab === 'overview' ||
      activeTab === 'collections' ||
      activeTab === 'members' ||
      activeTab === 'recurring' ||
      activeTab === 'settlement' ||
      shareSheetState.open);

  const requiredOptionalKeys = useMemo<OptionalWorkspaceCollectionKey[]>(() => {
    if (!activeWorkspaceId) return [];
    const keys = new Set<OptionalWorkspaceCollectionKey>();
    const isPersonal = activeWorkspaceMode === 'PERSONAL';

    if (!isPersonal) {
      if (hasContributionRequestsSubscribed) {
        keys.add('contributionRequests');
      }
      if (activeTab === 'collections' || activeTab === 'settlement') {
        keys.add('unmatchedIncoming');
      }
      if (hasSettlementItemsSubscribed) {
        keys.add('settlementItems');
      }
      if (activeTab === 'settlement') {
        keys.add('overdueDebts');
      }
      if (activeTab === 'members' || activeTab === 'funds' || composerOpen) {
        keys.add('subGroups');
      }
      if (
        activeTab === 'overview' ||
        activeTab === 'ledger' ||
        activeTab === 'funds' ||
        activeTab === 'governance' ||
        composerOpen ||
        quickSheetOpen
      ) {
        keys.add('fundPermissions');
      }
    }

    if (activeTab === 'recurring' || (activeTab === 'overview' && isActiveWorkspaceAdmin)) {
      keys.add('recurringRules');
    }
    if (activeTab === 'audit') {
      keys.add('auditData');
    }
    if (
      activeTab === 'offline' ||
      advancedMode ||
      isActiveWorkspaceAdmin ||
      !isPersonal
    ) {
      keys.add('syncQuarantine');
    }

    return Array.from(keys).sort();
  }, [
    activeWorkspaceId,
    activeWorkspaceMode,
    activeTab,
    hasContributionRequestsSubscribed,
    hasSettlementItemsSubscribed,
    composerOpen,
    quickSheetOpen,
    advancedMode,
    isActiveWorkspaceAdmin,
  ]);

  // Key-diffed optional collection listener manager:
  // keeps shared collections alive across tab switches and tears down unused ones immediately.
  useEffect(() => {
    const isVerified =
      Boolean(user && activeWorkspaceId && !signingOutRef.current) &&
      (confirmedWorkspaceIdsRef.current.has(activeWorkspaceId) ||
        pendingJoinWorkspaceIdRef.current === activeWorkspaceId);

    if (!isVerified) {
      disposeAllOptionalListeners();
      return;
    }

    if (wsOptionalWsIdRef.current && wsOptionalWsIdRef.current !== activeWorkspaceId) {
      disposeAllOptionalListeners();
    }
    wsOptionalWsIdRef.current = activeWorkspaceId;

    const needed = new Set<OptionalWorkspaceCollectionKey>(requiredOptionalKeys);
    const activeMap = wsOptionalUnsubsRef.current;

    const unsubscribedKeys: OptionalWorkspaceCollectionKey[] = [];
    for (const [k, unsub] of Array.from(activeMap.entries())) {
      if (!needed.has(k)) {
        try {
          unsub();
        } catch {
          // Ignore teardown errors
        }
        activeMap.delete(k);
        unsubscribedKeys.push(k);
      }
    }

    if (unsubscribedKeys.length > 0) {
      setWsData((prev) => {
        const patch: Partial<WorkspaceHydratedData> = {};
        for (const k of unsubscribedKeys) {
          if (k === 'contributionRequests') patch.contributionRequests = [];
          else if (k === 'unmatchedIncoming') patch.unmatchedIncoming = [];
          else if (k === 'settlementItems') patch.settlementItems = [];
          else if (k === 'overdueDebts') patch.overdueDebts = [];
          else if (k === 'subGroups') patch.subGroups = [];
          else if (k === 'fundPermissions') patch.fundPermissions = [];
          else if (k === 'recurringRules') patch.recurringRules = [];
          else if (k === 'auditData') {
            patch.auditLogs = [];
            patch.exportBundles = [];
          } else if (k === 'syncQuarantine') {
            patch.syncQuarantine = [];
          }
        }
        return { ...prev, ...patch };
      });
    }

    const cacheKey = `ws_${activeWorkspaceId}`;
    const handlePartial = (partial: Partial<WorkspaceHydratedData>) => {
      if (wsOptionalWsIdRef.current !== activeWorkspaceId) return;
      setWsData((prev) => {
        const next = { ...prev, ...partial };
        putMemoryCache(activeWorkspaceId, next);
        if (!isLocalMode) {
          scheduleWorkspaceSnapshotCache(cacheKey, next, 450);
        }
        return next;
      });
    };

    const onPermDenied = () => {
      if (wsOptionalWsIdRef.current === activeWorkspaceId) {
        handleWorkspacePermissionDenied(activeWorkspaceId);
      }
    };

    for (const key of requiredOptionalKeys) {
      if (activeMap.has(key)) continue;
      const unsub = subscribeOptionalWorkspaceCollection(
        activeWorkspaceId,
        key,
        handlePartial,
        (err) => showToast(err.message),
        onPermDenied,
      );
      activeMap.set(key, unsub);
    }
  }, [
    user,
    isLocalMode,
    activeWorkspaceId,
    requiredOptionalKeys,
    workspacesConfirmedTick,
    putMemoryCache,
    showToast,
    handleWorkspacePermissionDenied,
    disposeAllOptionalListeners,
  ]);

  // Clean up all optional listeners on App unmount
  useEffect(() => disposeAllOptionalListeners, [disposeAllOptionalListeners]);

  // Keep activeCycleId synchronized with active workspace cycles (and persisted fallback on cold boot)
  useEffect(() => {
    setActiveCycleId((prev) => {
      if (wsData.cycles.length === 0) {
        return activeWorkspaceId ? loadLastCycleId(activeWorkspaceId) || '' : '';
      }
      if (prev && wsData.cycles.some((c) => c.id === prev)) return prev;
      const saved = activeWorkspaceId ? loadLastCycleId(activeWorkspaceId) : '';
      if (saved && wsData.cycles.some((c) => c.id === saved)) return saved;
      const openOne = wsData.cycles.find((c) => c.status === 'OPEN');
      return openOne?.id || wsData.cycles[0]?.id || '';
    });
  }, [wsData.cycles, activeWorkspaceId]);

  useEffect(() => {
    if (!activeWorkspaceId || !activeCycleId) return;
    if (!wsData.cycles.some((c) => c.id === activeCycleId)) return;
    saveLastCycleId(activeWorkspaceId, activeCycleId);
  }, [activeWorkspaceId, activeCycleId, wsData.cycles]);

  const resolvedTxCycleId = useMemo(
    () =>
      activeCycleId && wsData.cycles.some((c) => c.id === activeCycleId)
        ? activeCycleId
        : wsData.cycles.find((c) => c.status === 'OPEN')?.id || wsData.cycles[0]?.id || '',
    [activeCycleId, wsData.cycles],
  );

  // Determine whether Funds & Accounts can compute exact cumulative balances purely from
  // closed_summary deltas + active cycle's live transactions (O(active_cycle) instead of O(all_history)).
  const canRollupFundsFromSummaries = useMemo(() => {
    if (wsData.cycles.length === 0) return false;
    const nonClosed = wsData.cycles.filter((c) => c.status !== 'CLOSED');
    if (nonClosed.length > 1) return false;
    if (nonClosed.length === 1 && nonClosed[0].id !== resolvedTxCycleId) return false;
    return wsData.cycles.every(
      (c) =>
        c.status !== 'CLOSED' ||
        Boolean(c.closed_summary?.fund_deltas && c.closed_summary?.account_deltas),
    );
  }, [wsData.cycles, resolvedTxCycleId]);

  const resolvedTxCycle = useMemo(
    () => wsData.cycles.find((c) => c.id === resolvedTxCycleId),
    [wsData.cycles, resolvedTxCycleId],
  );
  const isResolvedTxCycleClosed = resolvedTxCycle?.status === 'CLOSED';
  const effectiveTxCycleId =
    resolvedTxCycleId ||
    (activeWorkspaceId && canAttachCoreWorkspaceListeners ? activeCycleId : '');

  const needsAllHistoryTx =
    (activeTab === 'collections' && collectionsNeedsAllHistory) ||
    (activeTab === 'funds' && !canRollupFundsFromSummaries);

  // Cycle-scoped real-time transactions subscription (O(cycle_size) Firestore reads).
  // Starts immediately for remembered workspace+cycle in parallel with core subscriptions.
  useEffect(() => {
    if (!user || !activeWorkspaceId || signingOutRef.current) return;
    if (!canAttachCoreWorkspaceListeners) return;

    if (!needsAllHistoryTx && !effectiveTxCycleId) return;

    let cancelled = false;
    const cacheKey = `ws_${activeWorkspaceId}`;

    const handleTransactions = (txs: LedgerTransaction[]) => {
      if (cancelled) return;
      setWsData((prev) => {
        const next = { ...prev, transactions: txs };
        putMemoryCache(activeWorkspaceId, next);
        if (!isLocalMode) {
          scheduleWorkspaceSnapshotCache(cacheKey, next, 450);
        }
        return next;
      });
    };

    const onPermDenied = () => {
      if (!cancelled) handleWorkspacePermissionDenied(activeWorkspaceId);
    };

    const unsub = needsAllHistoryTx
      ? subscribeAllWorkspaceTransactions(
          activeWorkspaceId,
          handleTransactions,
          (err) => showToast(err.message),
          onPermDenied,
        )
      : subscribeCycleTransactions(
          activeWorkspaceId,
          effectiveTxCycleId,
          handleTransactions,
          (err) => showToast(err.message),
          {
            onPermissionDenied: onPermDenied,
            isClosed: isResolvedTxCycleClosed,
          },
        );

    wsTxUnsubRef.current = unsub;
    return () => {
      cancelled = true;
      if (wsTxUnsubRef.current === unsub) wsTxUnsubRef.current = null;
      unsub();
    };
  }, [
    user,
    isLocalMode,
    activeWorkspaceId,
    effectiveTxCycleId,
    isResolvedTxCycleClosed,
    needsAllHistoryTx,
    canAttachCoreWorkspaceListeners,
    putMemoryCache,
    showToast,
    handleWorkspacePermissionDenied,
  ]);

  // Execute queued 1-tap directory actions (Quick Add Transaction / Share) once workspace hydrates
  useEffect(() => {
    if (!pendingDirAction) return;
    if (activeWorkspaceId !== pendingDirAction.workspaceId) return;
    if (wsDataLoading && wsData.cycles.length === 0) return;

    const action = pendingDirAction.action;
    setPendingDirAction(null);
    if (action === 'new_tx') {
      if (typeof window !== 'undefined' && window.innerWidth < 1024) {
        setQuickSheetOpen(true);
      } else {
        void loadTransactionComposer();
        setComposerParentTx(null);
        setComposerEditingTx(null);
        setComposerOpen(true);
      }
    } else if (action === 'share') {
      void loadShareSheetModal();
      setShareSheetState({ open: true, scenario: 'summary' });
    }
  }, [pendingDirAction, activeWorkspaceId, wsDataLoading, wsData.cycles.length]);
  const switcherWorkspaces = useMemo(
    () => workspaces.filter((w) => !w.archived || w.id === activeWorkspaceId),
    [workspaces, activeWorkspaceId],
  );
  const activeCycle = useMemo(
    () => wsData.cycles.find((c) => c.id === activeCycleId) || wsData.cycles[0],
    [wsData.cycles, activeCycleId],
  );
  const openCycle = useMemo(
    () => wsData.cycles.find((c) => c.status === 'OPEN'),
    [wsData.cycles],
  );
  const actorMember = useMemo(() => {
    if (!user) return undefined;
    const cleanEmail = (user.email || '').trim().toLowerCase();
    return (
      wsData.members.find((m) => m.user_id === user.uid && m.status === 'ACTIVE') ||
      (cleanEmail
        ? wsData.members.find(
            (m) => (m.email || '').trim().toLowerCase() === cleanEmail && m.status === 'ACTIVE',
          )
        : undefined) ||
      (activeWorkspace?.owner_uid === user.uid
        ? wsData.members.find((m) => m.base_role === 'OWNER') || wsData.members[0]
        : undefined)
    );
  }, [wsData.members, user, activeWorkspace?.owner_uid]);

  // Auto-inherit personal payout bank info from UserProfile into any workspace where user's member record has none yet
  const autoSyncedPayoutWsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!user || !activeWorkspace || !actorMember) return;
    if (actorMember.user_id !== user.uid || actorMember.status !== 'ACTIVE') return;
    if (!userProfile?.payment_account_no || actorMember.payment_account_no) return;
    const key = `${activeWorkspace.id}:${actorMember.id}:${userProfile.payment_account_no}`;
    if (autoSyncedPayoutWsRef.current.has(key)) return;
    autoSyncedPayoutWsRef.current.add(key);
    void syncUserProfileToWorkspaces({
      uid: user.uid,
      workspaces: [activeWorkspace],
      paymentBankBin: userProfile.payment_bank_bin || '',
      paymentAccountNo: userProfile.payment_account_no,
      paymentAccountName: userProfile.payment_account_name || userProfile.display_name || '',
    });
  }, [
    user,
    activeWorkspace,
    actorMember,
    userProfile?.payment_bank_bin,
    userProfile?.payment_account_no,
    userProfile?.payment_account_name,
    userProfile?.display_name,
  ]);

  const dueRecurringCount = useMemo(() => {
    if (!isActiveWorkspaceAdmin) return 0;
    const today = getLocalTodayIso();
    return wsData.recurringRules.filter((r) => isRecurringRuleDue(r, today, activeCycle)).length;
  }, [isActiveWorkspaceAdmin, wsData.recurringRules, activeCycle]);

  const unpaidReqCount = useMemo(() => {
    if (!activeCycle || activeCycle.status === 'CLOSED') return 0;
    return wsData.contributionRequests.filter(
      (r) => r.cycle_id === activeCycle.id && r.status !== 'PAID' && r.expected_amount > r.paid_amount,
    ).length;
  }, [activeCycle, wsData.contributionRequests]);

  // Progressive Disclosure Navigation items based on Workspace Mode (with section grouping)
  const navItems = useMemo(() => {
    const mode = activeWorkspace?.mode || 'GROUP';
    const items: Array<{
      id: ActiveNavTab;
      group: 'core' | 'group_ops' | 'system';
      label: string;
      icon: React.ReactNode;
      badge?: number;
    }> = [
      { id: 'overview', group: 'core', label: t.nav.overview, icon: <LayoutDashboard className="w-4 h-4" /> },
      { id: 'ledger', group: 'core', label: t.nav.ledger, icon: <BookOpen className="w-4 h-4" /> },
      { id: 'funds', group: 'core', label: t.nav.funds, icon: <Wallet className="w-4 h-4" /> },
      {
        id: 'recurring',
        group: 'core',
        label: t.nav.recurring,
        icon: <CalendarClock className="w-4 h-4" />,
        badge: dueRecurringCount > 0 ? dueRecurringCount : undefined,
      },
    ];
    if (mode !== 'PERSONAL') {
      const unmatchedCount = wsData.unmatchedIncoming.filter((u) => u.status === 'UNMATCHED').length;
      items.push(
        { id: 'members', group: 'group_ops', label: t.nav.members, icon: <Users className="w-4 h-4" /> },
        {
          id: 'collections',
          group: 'group_ops',
          label: t.nav.collections,
          icon: <Landmark className="w-4 h-4" />,
          badge: unpaidReqCount + unmatchedCount || undefined,
        },
        { id: 'settlement', group: 'group_ops', label: t.nav.settlement, icon: <Repeat className="w-4 h-4" /> },
      );
    }
    if (mode === 'ORGANIZATION' || activeWorkspace?.approval_required) {
      const pendingCount = wsData.transactions.filter(
        (tx) => (!activeCycle || tx.cycle_id === activeCycle.id) && tx.status === 'PENDING',
      ).length;
      items.push({
        id: 'governance',
        group: 'group_ops',
        label: t.nav.governance,
        icon: <ShieldCheck className="w-4 h-4" />,
        badge: pendingCount || undefined,
      });
    }
    const queueCount =
      offlineQueue.filter((q) => q.workspace_id === activeWorkspaceId).length +
      wsData.syncQuarantine.filter((q) => q.status === 'QUARANTINED').length;
    if (advancedMode || (!isLocalMode && queueCount > 0)) {
      items.push({
        id: 'offline',
        group: 'system',
        label: t.nav.offline,
        icon: <Database className="w-4 h-4" />,
        badge: queueCount || undefined,
      });
    }
    items.push({ id: 'audit', group: 'system', label: t.nav.audit, icon: <Receipt className="w-4 h-4" /> });
    items.push({ id: 'settings', group: 'system', label: t.nav.settings, icon: <Settings className="w-4 h-4" /> });
    return items;
  }, [
    activeWorkspace,
    activeCycle,
    wsData,
    offlineQueue,
    activeWorkspaceId,
    advancedMode,
    isLocalMode,
    dueRecurringCount,
    unpaidReqCount,
    t,
  ]);

  const desktopNavGroups = useMemo(() => {
    return [
      {
        key: 'core',
        title: lang === 'vi' ? 'Quản lý & Ghi chép' : 'Core & Ledger',
        items: navItems.filter((n) => n.group === 'core'),
      },
      {
        key: 'group_ops',
        title: lang === 'vi' ? 'Thành viên & Thu quỹ' : 'Members & Collections',
        items: navItems.filter((n) => n.group === 'group_ops'),
      },
      {
        key: 'system',
        title: lang === 'vi' ? 'Báo cáo & Cài đặt' : 'Reports & Settings',
        items: navItems.filter((n) => n.group === 'system'),
      },
    ].filter((g) => g.items.length > 0);
  }, [navItems, lang]);

  const handleChangeLang = async (next: Lang) => {
    onChangeLang(next);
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

  const handleOpenPublicRoute = onOpenPublicRoute;
  const handleOpenJoinRoute = onOpenJoinRoute;
  const handleExitJoinRoute = onClearJoinRoute;

  const openShareSheet = useCallback(
    (opts?: { scenario?: ShareScenario; memberId?: string }) => {
      void loadShareSheetModal();
      setShareSheetState({
        open: true,
        scenario: opts?.scenario || 'summary',
        memberId: opts?.memberId,
      });
    },
    [],
  );

  const handleOpenNewComposer = useCallback(() => {
    void loadTransactionComposer();
    setComposerDraft(null);
    setComposerParentTx(null);
    setComposerCounterIntent(undefined);
    setComposerEditingTx(null);
    setComposerOpen(true);
  }, []);

  const handleCreateCounterTx = useCallback(
    (parentTx: LedgerTransaction, intent?: 'reverse' | 'refund') => {
      if (parentTx.tx_type === 'ADVANCE') {
        setComposerEditingTx(null);
        setComposerParentTx(parentTx);
        setComposerCounterIntent(intent);
        setComposerOpen(true);
      } else {
        void loadReverseTransactionModal();
        setReverseModalState({
          parentTx,
          intent: intent || 'reverse',
        });
      }
    },
    [],
  );

  const handleEditPendingTx = useCallback((pendingTx: LedgerTransaction) => {
    setComposerParentTx(null);
    setComposerCounterIntent(undefined);
    setComposerEditingTx(pendingTx);
    setComposerOpen(true);
  }, []);

  const privacyVersion = `${userPrefs.privacyMode ? '1' : '0'}:${userPrefs.privacyMaskNames ? '1' : '0'}`;

  const handleRequestGoogleSignIn = useCallback(() => {
    void onRequestGoogleSignIn?.();
  }, [onRequestGoogleSignIn]);

  const handleSignOut = useCallback(async () => {
    signingOutRef.current = true;
    try {
      // Detach every active listener BEFORE signing out / resetting state
      wsDataUnsubRef.current?.();
      wsDataUnsubRef.current = null;
      wsTxUnsubRef.current?.();
      wsTxUnsubRef.current = null;
      wsMemberSecretsUnsubRef.current?.();
      wsMemberSecretsUnsubRef.current = null;
      disposeAllOptionalListeners();
      clearCycleTransactionsCache();
      wsListUnsubRef.current?.();
      wsListUnsubRef.current = null;

      confirmedWorkspaceIdsRef.current.clear();
      setConfirmedWorkspaceSet(new Set());
      pendingJoinWorkspaceIdRef.current = '';
      setPendingJoinWorkspaceId('');
      wsMemoryCacheRef.current.clear();
      setMemberSecrets({});
      setActiveWorkspaceId('');
      setWsData(EMPTY_DATA);
      setWorkspaces([]);
      if (isLocalMode) {
        onExitLocalMode?.();
        return;
      }
      try {
        // Máy này thôi nhận thông báo của tài khoản vừa đăng xuất.
        await forgetPushDevice(user.uid);
      } catch {
        // Không xoá được (mất mạng): máy chủ tự bỏ mã khi gửi lỗi, vẫn cho đăng xuất.
      }
      resetReceiptBackupSession();
      await logoutUser();
      // Hard reload ensures a fresh Firestore client instance after terminate() + clearIndexedDbPersistence()
      window.location.replace('/');
    } finally {
      signingOutRef.current = false;
    }
  }, [disposeAllOptionalListeners, isLocalMode, onExitLocalMode, user.uid]);

  const handleClearAllLocalData = useCallback(async () => {
    if (!isLocalMode) return;
    wsDataUnsubRef.current?.();
    wsDataUnsubRef.current = null;
    wsTxUnsubRef.current?.();
    wsTxUnsubRef.current = null;
    wsMemberSecretsUnsubRef.current?.();
    wsMemberSecretsUnsubRef.current = null;
    disposeAllOptionalListeners();
    clearCycleTransactionsCache();
    confirmedWorkspaceIdsRef.current.clear();
    setConfirmedWorkspaceSet(new Set());
    pendingJoinWorkspaceIdRef.current = '';
    setPendingJoinWorkspaceId('');
    wsMemoryCacheRef.current.clear();

    await clearAllLocalDocuments();
    clearAllLocalSyncRecords();
    setLocalModePreferred(false);
    clearLastWorkspaceId(LOCAL_USER_UID);
    savePinnedWorkspaceIds(LOCAL_USER_UID, []);

    setMemberSecrets({});
    setActiveWorkspaceId('');
    setWsData(EMPTY_DATA);
    setWorkspaces([]);
    setUserProfile(null);
    setActiveTab('overview');
    showToast(
      lang === 'vi'
        ? 'Đã xóa toàn bộ dữ liệu lưu trên máy.'
        : 'Erased all local device data.',
    );
  }, [isLocalMode, disposeAllOptionalListeners, lang, showToast]);

  const handleJoinedWorkspace = (workspaceId: string) => {
    onClearJoinRoute();
    pendingJoinWorkspaceIdRef.current = workspaceId;
    setPendingJoinWorkspaceId(workspaceId);
    confirmedWorkspaceIdsRef.current.add(workspaceId);
    setConfirmedWorkspaceSet(new Set(confirmedWorkspaceIdsRef.current));
    setWorkspacesConfirmedTick((n) => n + 1);
    wsRestoreDoneRef.current = true;
    if (user && userPrefs.rememberLastWorkspace) {
      saveLastWorkspaceId(user.uid, workspaceId);
    }
    setActiveWorkspaceId(workspaceId);
    setActiveTab('overview');
    showToast(
      lang === 'vi'
        ? 'Chào mừng bạn đã tham gia sổ quỹ!'
        : 'Welcome! You have joined the workspace.',
    );
  };

  const handleCreateWorkspace = async (payload: {
    name: string;
    mode: WorkspaceMode;
    baseCurrency: string;
  }) => {
    if (!user || !payload.name.trim()) return;
    setCreatingWs(true);
    try {
      const created = await createWorkspace({
        name: payload.name.trim(),
        mode: payload.mode,
        baseCurrency: payload.baseCurrency,
        ownerDisplayName:
          userProfile?.display_name || user.displayName || user.email?.split('@')[0] || 'Chủ quỹ',
        ownerPaymentBankBin: userProfile?.payment_bank_bin,
        ownerPaymentAccountNo: userProfile?.payment_account_no,
        ownerPaymentAccountName: userProfile?.payment_account_name,
      });
      confirmedWorkspaceIdsRef.current.add(created.id);
      setConfirmedWorkspaceSet(new Set(confirmedWorkspaceIdsRef.current));
      setWorkspacesConfirmedTick((n) => n + 1);
      setActiveWorkspaceId(created.id);
      setNewWsModalOpen(false);
      setActiveTab('overview');
      showToast(lang === 'vi' ? `Đã tạo quỹ "${created.name}".` : `Created "${created.name}".`);
    } catch (err) {
      showToast((err as Error).message);
    } finally {
      setCreatingWs(false);
    }
  };

  const handleRestoreWorkspace = useCallback(
    async (ws: Workspace) => {
      if (!user || restoringWs) return;
      setRestoringWs(true);
      try {
        await updateWorkspaceSettings(
          ws.id,
          { archived: false },
          {
            id: actorMember?.id || user.uid,
            name:
              userProfile?.display_name ||
              user.displayName ||
              user.email?.split('@')[0] ||
              'Owner',
          },
        );
        showToast(
          lang === 'vi'
            ? `Đã khôi phục quỹ "${ws.name}" về trạng thái hoạt động.`
            : `Restored "${ws.name}" to active status.`,
        );
      } catch (err) {
        showToast((err as Error).message);
      } finally {
        setRestoringWs(false);
      }
    },
    [user, restoringWs, actorMember?.id, userProfile?.display_name, lang, showToast],
  );

  // Desktop keyboard shortcuts:
  // - Alt + P: Toggle Privacy Mode
  // - Alt + N: New Transaction (inside workspace) or Create Workspace (in directory)
  // - Alt + 1 / 2 / 3: Jump between primary tabs (Overview / Ledger / Funds or Members)
  useEffect(() => {
    const anyOverlayOpen =
      composerOpen ||
      quickSheetOpen ||
      newWsModalOpen ||
      shareSheetState.open ||
      importDbModalOpen ||
      Boolean(reverseModalState) ||
      mobileMenuOpen;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || !e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) {
        return;
      }

      const keyLower = e.key.toLowerCase();
      if (e.code === 'KeyP' || keyLower === 'p') {
        e.preventDefault();
        handleTogglePrivacyMode();
        return;
      }

      if (joinTokenRoute || anyOverlayOpen) return;

      if (e.code === 'KeyN' || keyLower === 'n') {
        e.preventDefault();
        if (activeWorkspace) {
          const role = getEffectiveWorkspaceRole(activeWorkspace, actorMember);
          if (!activeWorkspace.archived && role !== 'VIEWER' && activeCycle?.status === 'OPEN') {
            handleOpenNewComposer();
          }
        } else {
          openCreateWorkspaceModal();
        }
        return;
      }

      if (!activeWorkspace) return;
      if (e.code === 'Digit1') {
        e.preventDefault();
        navigateTab('overview');
      } else if (e.code === 'Digit2') {
        e.preventDefault();
        navigateTab('ledger');
      } else if (e.code === 'Digit3') {
        e.preventDefault();
        navigateTab(activeWorkspace.mode === 'PERSONAL' ? 'funds' : 'members');
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeCycle?.status,
    activeWorkspace,
    actorMember,
    composerOpen,
    handleOpenNewComposer,
    handleTogglePrivacyMode,
    importDbModalOpen,
    joinTokenRoute,
    mobileMenuOpen,
    navigateTab,
    newWsModalOpen,
    openCreateWorkspaceModal,
    quickSheetOpen,
    reverseModalState,
    shareSheetState.open,
  ]);

  // Keep already-published public cycle links fresh in the background when Admin updates data
  const publicSyncFingerprint = useMemo(() => {
    if (!activeCycle || !activeWorkspace || activeWorkspace.mode === 'PERSONAL') return '';
    let approvedSum = 0;
    let approvedCount = 0;
    let pendingCount = 0;
    let maxTxUpdated = '';
    for (const tx of wsData.transactions) {
      if (tx.cycle_id !== activeCycle.id) continue;
      if (tx.status === 'APPROVED') {
        approvedCount++;
        approvedSum += tx.base_amount;
      } else if (tx.status === 'PENDING') {
        pendingCount++;
      }
      if (tx.updated_at > maxTxUpdated) maxTxUpdated = tx.updated_at;
    }
    const membersHash = wsData.members
      .map((m) => `${m.id}:${m.display_name}:${m.status}:${m.payment_account_no}:${m.claim_token ? 1 : 0}`)
      .join(',');
    const accountsHash = wsData.accounts
      .map((a) => `${a.id}:${a.name}:${a.account_number}:${a.account_holder}`)
      .join(',');
    return [
      activeWorkspace.id,
      activeWorkspace.name,
      activeCycle.id,
      activeCycle.status,
      activeCycle.privacy_masked ? '1' : '0',
      wsData.transactions.length,
      approvedCount,
      pendingCount,
      approvedSum,
      maxTxUpdated,
      membersHash,
      accountsHash,
      wsData.settlementItems.filter((s) => s.status === 'PAID').length,
      wsData.contributionRequests.length,
    ].join('|');
  }, [
    activeWorkspace,
    activeCycle,
    wsData.transactions,
    wsData.members,
    wsData.accounts,
    wsData.settlementItems,
    wsData.contributionRequests.length,
  ]);

  const lastPublicSyncFingerprintRef = useRef<string>('');
  useEffect(() => {
    if (
      isLocalMode ||
      !isActiveWorkspaceAdmin ||
      !activeWorkspace ||
      activeWorkspace.mode === 'PERSONAL' ||
      !activeCycle ||
      wsDataLoading ||
      shareSheetState.open ||
      !publicSyncFingerprint
    ) {
      return;
    }
    if (lastPublicSyncFingerprintRef.current === publicSyncFingerprint) return;

    const timer = setTimeout(() => {
      lastPublicSyncFingerprintRef.current = publicSyncFingerprint;
      void import('./services/ledger/offlineAndSharingService.ts')
        .then(({ refreshPublicCycleIfPublished }) =>
          refreshPublicCycleIfPublished({
            workspace: activeWorkspace,
            cycle: activeCycle,
            members: wsData.members,
            accounts: wsData.accounts,
            transactions: wsData.transactions,
            contributionRequests: hasContributionRequestsSubscribed
              ? wsData.contributionRequests
              : undefined,
            settlementItems: hasSettlementItemsSubscribed ? wsData.settlementItems : undefined,
          }),
        )
        .catch(() => {
          // Non-fatal background refresh
        });
    }, 1500);

    return () => clearTimeout(timer);
  }, [
    isLocalMode,
    isActiveWorkspaceAdmin,
    activeWorkspace,
    activeCycle,
    wsDataLoading,
    shareSheetState.open,
    publicSyncFingerprint,
    wsData.members,
    wsData.accounts,
    wsData.transactions,
    wsData.contributionRequests,
    wsData.settlementItems,
    hasContributionRequestsSubscribed,
    hasSettlementItemsSubscribed,
  ]);

  // Quick Join QR Deep-Link Route (/join/:joinToken or ?join=:joinToken)
  if (joinTokenRoute) {
    return (
      <Suspense fallback={<div className="min-h-screen bg-[#EDF1F7] p-6 max-w-md mx-auto"><ViewChunkSkeleton /></div>}>
        <QuickJoinPage
          joinToken={joinTokenRoute}
          user={isLocalMode ? null : (user as User)}
          userProfile={userProfile}
          workspaces={workspaces}
          lang={lang}
          onToggleLang={handleToggleLang}
          onJoinedWorkspace={handleJoinedWorkspace}
          onExitToApp={handleExitJoinRoute}
        />
      </Suspense>
    );
  }

  const currentTabTitle =
    activeTab === 'cycles'
      ? t.nav.cycles
      : navItems.find((n) => n.id === activeTab)?.label || t.nav.overview;
  const userDisplayName =
    userProfile?.display_name || user.displayName || user.email?.split('@')[0] || 'User';
  const rawUserAvatar =
    actorMember?.avatar_url || user.photoURL || user.providerData?.[0]?.photoURL || '';
  const userAvatarUrl = /^https:\/\//i.test(rawUserAvatar) ? rawUserAvatar : '';
  const userInitials =
    userDisplayName
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .slice(-2)
      .map((p) => p[0])
      .join('')
      .toUpperCase() || 'U';
  const renderUserAvatar = (sizeClass: string) =>
    userAvatarUrl && !isLocalMode ? (
      <img
        src={userAvatarUrl}
        alt={userDisplayName}
        referrerPolicy="no-referrer"
        className={`${sizeClass} rounded-lg border border-slate-200 object-cover shrink-0`}
      />
    ) : (
      <div
        className={`${sizeClass} rounded-lg bg-sky-50 border border-sky-200 text-brand text-[11px] font-semibold flex items-center justify-center shrink-0`}
      >
        {isLocalMode ? <HardDrive className="w-4 h-4" /> : userInitials}
      </div>
    );

  // Hold workspace skeleton seamlessly while restoring the remembered last-viewed fund
  // so the All Funds directory never flashes before jumping into the workspace.
  if (!activeWorkspace && isRestoringLastWorkspace && activeTab !== 'settings' && !importDbModalOpen) {
    return (
      <>
        <AppShellSkeleton hasWorkspaceHint />
        <ToastHost />
      </>
    );
  }

  const canShowQuickBar = Boolean(
    activeWorkspace &&
      !activeWorkspace.archived &&
      getEffectiveWorkspaceRole(activeWorkspace, actorMember) !== 'VIEWER' &&
      activeCycle?.status === 'OPEN',
  );
  const showMobileQuickBar = canShowQuickBar && activeTab === 'overview';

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
            onClick={() => selectWorkspaceSmooth('', true)}
            className="flex items-center gap-2.5 min-w-0 text-left hover:opacity-80 active:scale-[0.98] transition-all cursor-pointer"
            title={lang === 'vi' ? 'Về Danh sách các Quỹ' : 'All Funds'}
          >
            <img src="/assets/aistudio/logo-fundhub_9886d8fa.svg" alt="FundHub" className="w-8 h-8 object-contain shrink-0" />
            <div className="min-w-0 leading-tight">
              <div className="text-sm font-bold text-slate-900 tracking-tight truncate">{t.brand}</div>
              <div className="text-[11px] font-medium text-slate-500 truncate">{t.tagline}</div>
            </div>
          </button>
          <button
            type="button"
            onClick={handleToggleLang}
            aria-label={lang === 'vi' ? 'Chuyển sang tiếng Anh' : 'Switch to Vietnamese'}
            title={lang === 'vi' ? 'Tiếng Việt (Bấm để chuyển English)' : 'English (Click for Tiếng Việt)'}
            className="h-8 px-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 inline-flex items-center justify-center shrink-0 transition-colors"
          >
            <LangFlag lang={lang} className="w-[22px] h-[15px]" />
          </button>
        </div>

        {/* Workspace Switcher & Active Cycle Button */}
        <WorkspaceCycleSwitcher
          variant="sidebar"
          workspaces={switcherWorkspaces}
          activeWorkspace={activeWorkspace}
          cycles={wsData.cycles}
          activeCycle={activeCycle}
          isCyclePageActive={activeTab === 'cycles'}
          lang={lang}
          onSelectWorkspace={(wsId) => selectWorkspaceSmooth(wsId, true)}
          onSelectCycle={(cycleId) => setActiveCycleId(cycleId)}
          onOpenCycleHistory={() => navigateTab('cycles')}
          onViewAllWorkspaces={() => selectWorkspaceSmooth('')}
          onCreateWorkspace={() => openCreateWorkspaceModal()}
          onOpenImportDb={() => {
            void loadDatabaseImportModal();
            setImportDbModalOpen(true);
          }}
        />

        {/* Grouped Progressive Disclosure Navigation with Gliding Active Pill */}
        <nav className="flex-1 overflow-y-auto p-2.5 space-y-4">
          {desktopNavGroups.map((group) => (
            <div key={group.key} className="space-y-0.5">
              <div className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                {group.title}
              </div>
              {group.items.map((item) => {
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onMouseEnter={() => preloadTabChunk(item.id)}
                    onFocus={() => preloadTabChunk(item.id)}
                    onClick={() => navigateTab(item.id)}
                    className={`relative w-full min-h-[38px] px-3 rounded-xl text-xs font-semibold flex items-center justify-between gap-2 transition-colors ${
                      active
                        ? 'text-white'
                        : 'text-slate-700 hover:text-slate-950 hover:bg-slate-100'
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
                        className={`relative z-10 font-mono text-[11px] font-semibold ${
                          active
                            ? 'text-white bg-white/20 px-1.5 py-0.5 rounded-md leading-none'
                            : 'text-amber-800 bg-amber-100/90 px-1.5 py-0.5 rounded-md leading-none'
                        }`}
                      >
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        {/* Sidebar Footer: Offline indicator (when testing), Installable PWA button, Compact User Profile */}
        <div className="p-2.5 border-t border-slate-200/90 space-y-2">
          {advancedMode && simulatedOffline && (
            <button
              type="button"
              onClick={() => setSimulatedOffline(false)}
              className="w-full h-8 px-2.5 rounded-lg border border-amber-300 bg-amber-50 text-amber-900 text-xs font-semibold flex items-center justify-between"
            >
              <span className="inline-flex items-center gap-1.5">
                <WifiOff className="w-3.5 h-3.5 text-amber-600" />
                <span>{t.offlineStatus}</span>
              </span>
              <span className="text-[11px] font-mono">
                {lang === 'vi' ? 'Bật lại' : 'Go online'}
              </span>
            </button>
          )}

          <PWAInstallButton lang={lang} compact onlyWhenInstallable className="w-full" />

          {isLocalMode && onRequestGoogleSignIn && (
            <button
              type="button"
              disabled={signingInGoogle}
              onClick={handleRequestGoogleSignIn}
              className="w-full min-h-[36px] px-2.5 rounded-xl bg-brand hover:bg-brand-hover disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 shadow-2xs transition-colors"
            >
              <CloudUpload className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">
                {signingInGoogle
                  ? lang === 'vi'
                    ? 'Đang mở Google...'
                    : 'Opening Google...'
                  : lang === 'vi'
                    ? 'Đăng nhập Google & đồng bộ'
                    : 'Sign in Google & Sync'}
              </span>
            </button>
          )}

          {!isLocalMode && pendingLocalSyncCount > 0 && (
            <button
              type="button"
              onClick={() => {
                void loadLocalSyncMigrationModal();
                setLocalSyncModalOpen(true);
              }}
              className="w-full min-h-[36px] px-2.5 rounded-xl border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors"
            >
              <CloudUpload className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">
                {lang === 'vi'
                  ? `Đồng bộ ${pendingLocalSyncCount} quỹ trên máy`
                  : `Sync ${pendingLocalSyncCount} local fund(s)`}
              </span>
            </button>
          )}

          <div className="flex items-center gap-2 text-xs">
            <button
              type="button"
              onClick={() => {
                setSettingsSubTab('personal_profile');
                setActiveTab('settings');
              }}
              className="min-w-0 flex-1 flex items-center gap-2.5 text-left rounded-xl p-1.5 hover:bg-slate-100/90 transition-colors"
              title={lang === 'vi' ? 'Mở Hồ sơ cá nhân & Cài đặt' : 'Open Personal Profile & Settings'}
            >
              {renderUserAvatar('w-8 h-8')}
              <div className="min-w-0 flex-1">
                <div className="font-semibold text-slate-900 truncate leading-tight">
                  {userDisplayName}
                </div>
                <div className="text-[11px] text-slate-500 truncate mt-0.5">
                  {isLocalMode
                    ? lang === 'vi'
                      ? 'Đang lưu trên máy'
                      : 'Stored on device'
                    : maskEmailAddress(user.email || '')}
                </div>
              </div>
            </button>
            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="w-8 h-8 rounded-lg border border-slate-200/80 bg-white flex items-center justify-center text-slate-400 hover:text-rose-600 hover:border-rose-200 hover:bg-rose-50 transition-colors shrink-0"
              title={isLocalMode ? (lang === 'vi' ? 'Về trang chủ' : 'Back to Home') : t.signOut}
              aria-label={isLocalMode ? (lang === 'vi' ? 'Về trang chủ' : 'Back to Home') : t.signOut}
            >
              <LogOut className="w-3.5 h-3.5" />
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
          isLocalMode={isLocalMode}
        />

        {/* Desktop & Mobile Top Header (Frosted glass native app header with subtle mode identity accent) */}
        <header
          className={`sticky top-0 z-20 h-14 bg-white/98 lg:bg-white/95 lg:backdrop-blur-md border-b border-slate-200/95 shadow-[0_1px_2px_rgba(15,23,42,0.04)] px-3.5 sm:px-4 lg:px-6 flex items-center ${
            activeWorkspace?.mode === 'PERSONAL'
              ? 'border-t-2 border-t-violet-500'
              : activeWorkspace?.mode === 'ORGANIZATION'
                ? 'border-t-2 border-t-amber-500'
                : activeWorkspace
                  ? 'border-t-2 border-t-[#0080EE]'
                  : ''
          }`}
        >
          <div className={`w-full flex items-center justify-between gap-2 lg:gap-3 ${!activeWorkspace ? 'max-w-6xl mx-auto' : ''}`}>
          <div className="flex items-center gap-2 min-w-0 flex-1 lg:flex-initial">
            <button
              type="button"
              onClick={() => selectWorkspaceSmooth('', true)}
              className={`${activeWorkspace ? 'lg:hidden' : 'flex items-center gap-2'} shrink-0 hover:opacity-80 active:scale-95 transition-all`}
              title={lang === 'vi' ? 'Về Danh sách các Quỹ' : 'All Funds'}
            >
              <img src="/assets/aistudio/logo-fundhub_9886d8fa.svg" alt="FundHub" className="w-7 h-7 object-contain" />
              {!activeWorkspace && (
                <span className="text-sm font-bold text-slate-900 tracking-tight">
                  {t.brand}
                </span>
              )}
            </button>
            <div className="min-w-0 flex-1 lg:flex-initial">
              <div className={`${activeWorkspace ? 'hidden lg:flex' : 'flex'} items-center gap-1.5 text-xs text-slate-500 min-w-0`}>
                {activeWorkspace ? (
                  <>
                    <span
                      title={t.modes[activeWorkspace.mode]}
                      className={`min-w-0 max-w-[240px] inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-xs font-semibold ${
                        activeWorkspace.mode === 'PERSONAL'
                          ? 'bg-violet-50 border-violet-200/90 text-violet-700'
                          : activeWorkspace.mode === 'ORGANIZATION'
                            ? 'bg-amber-50 border-amber-300/80 text-amber-800'
                            : 'bg-sky-50 border-sky-200/90 text-[#0066CC]'
                      }`}
                    >
                      <span
                        className={`shrink-0 w-1.5 h-1.5 rounded-full ${
                          activeWorkspace.mode === 'PERSONAL'
                            ? 'bg-violet-500'
                            : activeWorkspace.mode === 'ORGANIZATION'
                              ? 'bg-amber-500'
                              : 'bg-[#0080EE]'
                        }`}
                      />
                      <span className="truncate">{activeWorkspace.name}</span>
                    </span>
                    {activeWorkspace.archived && (
                      <span className="shrink-0 px-1.5 py-0.5 rounded-md bg-amber-100 border border-amber-200 text-[11px] font-semibold text-amber-800">
                        {lang === 'vi' ? 'Lưu trữ' : 'Archived'}
                      </span>
                    )}
                    <span className="shrink-0 text-slate-400">/</span>
                    <span className="shrink-0 font-bold text-slate-900">{currentTabTitle}</span>
                  </>
                ) : (
                  <>
                    <span className="hidden sm:inline text-slate-300">/</span>
                    <span className="hidden sm:inline text-[11px] font-medium text-slate-500 truncate">Your Funds, One Place</span>
                  </>
                )}
              </div>
              {activeWorkspace && (
                <WorkspaceCycleSwitcher
                  variant="mobile-header"
                  workspaces={switcherWorkspaces}
                  activeWorkspace={activeWorkspace}
                  cycles={wsData.cycles}
                  activeCycle={activeCycle}
                  isCyclePageActive={activeTab === 'cycles'}
                  lang={lang}
                  onSelectWorkspace={(wsId) => selectWorkspaceSmooth(wsId, true)}
                  onSelectCycle={(cycleId) => setActiveCycleId(cycleId)}
                  onOpenCycleHistory={() => navigateTab('cycles')}
                  onViewAllWorkspaces={() => selectWorkspaceSmooth('')}
                  onCreateWorkspace={() => openCreateWorkspaceModal()}
                  onOpenImportDb={() => setImportDbModalOpen(true)}
                />
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {isLocalMode && onRequestGoogleSignIn && (
              <button
                type="button"
                disabled={signingInGoogle}
                onClick={handleRequestGoogleSignIn}
                className="h-9 px-2.5 sm:px-3 rounded-xl border border-sky-200 bg-sky-50 hover:bg-sky-100 disabled:opacity-60 text-brand text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                title={
                  lang === 'vi'
                    ? 'Đăng nhập Google để đồng bộ dữ liệu lên Cloud'
                    : 'Sign in with Google to sync data to Cloud'
                }
              >
                <CloudUpload className="w-3.5 h-3.5 shrink-0" />
                {!activeWorkspace && (
                  <span className="sm:hidden">
                    {signingInGoogle ? '...' : lang === 'vi' ? 'Đồng bộ' : 'Sync'}
                  </span>
                )}
                <span className="hidden sm:inline">
                  {signingInGoogle
                    ? lang === 'vi'
                      ? 'Đang mở Google...'
                      : 'Signing in...'
                    : lang === 'vi'
                      ? 'Đồng bộ Google'
                      : 'Google Sync'}
                </span>
              </button>
            )}
            {!isLocalMode && pendingLocalSyncCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  void loadLocalSyncMigrationModal();
                  setLocalSyncModalOpen(true);
                }}
                className="h-9 px-2.5 sm:px-3 rounded-xl border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                title={
                  lang === 'vi'
                    ? `Đồng bộ ${pendingLocalSyncCount} quỹ lưu trên máy lên Cloud`
                    : `Sync ${pendingLocalSyncCount} local fund(s) to Cloud`
                }
              >
                <CloudUpload className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden sm:inline">
                  {lang === 'vi' ? 'Đồng bộ' : 'Sync'} ({pendingLocalSyncCount})
                </span>
                <span className="sm:hidden font-mono">{pendingLocalSyncCount}</span>
              </button>
            )}
            {activeWorkspace && systemConfig?.ai_enabled !== false && (
              <button
                type="button"
                onMouseEnter={() => void loadAiAssistantSheet()}
                onFocus={() => void loadAiAssistantSheet()}
                onClick={() => {
                  void loadAiAssistantSheet();
                  setAiSheetOpen(true);
                }}
                aria-label={lang === 'vi' ? 'Mở Trợ lý Quỹ AI' : 'Open AI Fund Assistant'}
                title={lang === 'vi' ? 'Trợ lý Quỹ AI (Groq)' : 'AI Fund Assistant (Groq)'}
                className={`h-9 w-9 lg:w-auto lg:px-3 rounded-xl border text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                  aiSheetOpen
                    ? 'border-brand/50 bg-sky-50 text-brand'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Sparkles className="w-4 h-4 text-brand shrink-0" />
                <span className="hidden lg:inline">
                  {lang === 'vi' ? 'Trợ lý AI' : 'AI Chat'}
                </span>
              </button>
            )}
            {isSystemAdmin && onOpenGhostRoute && !isLocalMode && (
              <button
                type="button"
                onClick={onOpenGhostRoute}
                aria-label="Ghost Admin Console"
                title="Ghost Admin Console (/ghost)"
                className="h-9 w-9 rounded-xl border border-sky-200 bg-sky-50 hover:bg-sky-100 text-brand-hover inline-flex items-center justify-center shrink-0 transition-colors"
              >
                <Terminal className="w-4 h-4" />
              </button>
            )}
            {(activeWorkspace || workspaces.length > 0) && (
            <motion.button
              type="button"
              whileTap={{ scale: 0.92 }}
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
              className={`h-9 w-9 lg:w-auto lg:px-3 rounded-xl border text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                userPrefs.privacyMode
                  ? 'border-amber-400 bg-amber-50 text-amber-950 hover:bg-amber-100'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <AnimatePresence mode="wait" initial={false}>
                <motion.span
                  key={userPrefs.privacyMode ? 'off' : 'on'}
                  initial={{ scale: 0.65, opacity: 0, rotate: -16 }}
                  animate={{ scale: 1, opacity: 1, rotate: 0 }}
                  exit={{ scale: 0.65, opacity: 0, rotate: 16 }}
                  transition={{ duration: 0.14 }}
                  className="inline-flex items-center justify-center shrink-0"
                >
                  {userPrefs.privacyMode ? (
                    <EyeOff className="w-4 h-4 text-amber-700" />
                  ) : (
                    <Eye className="w-4 h-4 text-slate-600" />
                  )}
                </motion.span>
              </AnimatePresence>
              <span className="hidden lg:inline">
                {userPrefs.privacyMode
                  ? lang === 'vi'
                    ? 'Đang ẩn số'
                    : 'Private'
                  : lang === 'vi'
                    ? 'Ẩn số liệu'
                    : 'Privacy'}
              </span>
            </motion.button>
            )}
            <motion.button
              type="button"
              whileTap={{ scale: 0.92 }}
              onClick={handleToggleLang}
              aria-label={lang === 'vi' ? 'Chuyển sang tiếng Anh' : 'Switch to Vietnamese'}
              title={lang === 'vi' ? 'Tiếng Việt (Bấm để chuyển English)' : 'English (Click for Tiếng Việt)'}
              className={`${activeWorkspace ? 'lg:hidden' : ''} h-9 w-9 lg:w-auto lg:px-2.5 rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 inline-flex items-center justify-center shrink-0 transition-colors`}
            >
              <AnimatePresence mode="wait" initial={false}>
                <motion.span
                  key={lang}
                  initial={{ scale: 0.8, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  exit={{ scale: 0.8, opacity: 0 }}
                  transition={{ duration: 0.12 }}
                  className="inline-flex items-center justify-center"
                >
                  <LangFlag lang={lang} className="w-[22px] h-[15px]" />
                </motion.span>
              </AnimatePresence>
            </motion.button>
            {!activeWorkspace && (
              <div className="hidden lg:flex items-center gap-1.5 pl-1.5 border-l border-slate-200">
                <button
                  type="button"
                  onClick={() => {
                    setSettingsSubTab('personal_profile');
                    setActiveTab('settings');
                  }}
                  className={`h-9 pl-1.5 pr-3 rounded-xl border text-xs font-semibold inline-flex items-center gap-2 transition-colors ${
                    activeTab === 'settings'
                      ? 'border-brand/40 bg-sky-50 text-brand'
                      : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-800'
                  }`}
                  title={lang === 'vi' ? 'Mở Hồ sơ cá nhân & Cài đặt' : 'Open Personal Profile & Settings'}
                >
                  {renderUserAvatar('w-6 h-6')}
                  <span className="max-w-[120px] truncate">{userDisplayName}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleSignOut()}
                  className="h-9 w-9 rounded-xl border border-slate-200 bg-white hover:bg-rose-50 hover:border-rose-200 hover:text-rose-600 text-slate-400 inline-flex items-center justify-center transition-colors"
                  title={isLocalMode ? (lang === 'vi' ? 'Về trang chủ' : 'Back to Home') : t.signOut}
                  aria-label={isLocalMode ? (lang === 'vi' ? 'Về trang chủ' : 'Back to Home') : t.signOut}
                >
                  <LogOut className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
            {activeWorkspace && (
              <button
                type="button"
                onMouseEnter={() => void loadTransactionComposer()}
                onFocus={() => void loadTransactionComposer()}
                onClick={handleOpenNewComposer}
                title={`${t.newTransaction} (Alt+N)`}
                className="hidden lg:inline-flex min-h-[40px] px-4 rounded-xl bg-brand text-white text-xs font-semibold hover:bg-brand-hover shadow-xs shadow-brand/20 items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4" />
                <span>{t.newTransaction}</span>
              </button>
            )}
          </div>
          </div>
        </header>

        {/* Main Workspace Canvas with Lightweight CSS Fade (preserves position:sticky & 120fps) */}
        <main
          className={`flex-1 p-4 lg:p-6 ${
            showMobileQuickBar
              ? 'pb-[calc(11rem+env(safe-area-inset-bottom))]'
              : 'pb-[calc(5.5rem+env(safe-area-inset-bottom))]'
          } lg:pb-10 max-w-6xl w-full mx-auto`}
        >
          <div
            key={`${activeWorkspaceId || 'none'}-${activeTab}`}
            className="animate-view-in"
          >
          {(() => {
            if (!systemConfig?.banner_enabled) return null;
            const bannerMsg =
              lang === 'en' && systemConfig.banner_text_en.trim()
                ? systemConfig.banner_text_en.trim()
                : systemConfig.banner_text_vi.trim() || systemConfig.banner_text_en.trim();
            if (!bannerMsg || bannerDismissedText === bannerMsg) return null;
            const toneClass =
              systemConfig.banner_tone === 'warning'
                ? 'bg-amber-50 border-amber-200 text-amber-950'
                : systemConfig.banner_tone === 'emerald'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                  : 'bg-sky-50 border-sky-200 text-sky-950';
            return (
              <div
                role="status"
                className={`mb-4 rounded-2xl border px-4 py-2.5 flex items-center justify-between gap-3 text-xs ${toneClass}`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Megaphone className="w-4 h-4 shrink-0 opacity-80" />
                  <span className="font-medium break-words">{bannerMsg}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setBannerDismissedText(bannerMsg)}
                  aria-label={lang === 'vi' ? 'Đóng thông báo' : 'Dismiss banner'}
                  className="w-7 h-7 rounded-lg hover:bg-black/5 inline-flex items-center justify-center shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })()}
          <ReceiptBackupBanner lang={lang} />
          <DataBackupBanner lang={lang} />
          <Suspense fallback={<ViewChunkSkeleton />}>
          {activeTab === 'settings' ? (
            <SettingsProfileView
              userUid={user.uid}
              userEmail={user.email || ''}
              userPhotoUrl={userAvatarUrl}
              userProfile={userProfile}
              isLocalMode={isLocalMode}
              signingInGoogle={signingInGoogle}
              onRequestGoogleSignIn={onRequestGoogleSignIn ? handleRequestGoogleSignIn : undefined}
              localSyncCount={pendingLocalSyncCount}
              onOpenLocalSyncModal={() => {
                void loadLocalSyncMigrationModal();
                setLocalSyncModalOpen(true);
              }}
              onClearAllLocalData={isLocalMode ? handleClearAllLocalData : undefined}
              onExitLocalMode={onExitLocalMode}
              workspaces={workspaces}
              workspace={activeWorkspace}
              cycle={activeCycle}
              cycles={wsData.cycles}
              members={wsData.members}
              funds={wsData.funds}
              accounts={wsData.accounts}
              transactions={wsData.transactions}
              contributionRequests={
                hasContributionRequestsSubscribed ? wsData.contributionRequests : undefined
              }
              settlementItems={hasSettlementItemsSubscribed ? wsData.settlementItems : undefined}
              actorMember={actorMember}
              offlineQueue={offlineQueue}
              lang={lang}
              advancedMode={advancedMode}
              simulatedOffline={simulatedOffline}
              initialSubTab={settingsSubTab}
              onChangeLang={handleChangeLang}
              onUserProfileUpdated={(patch) =>
                setUserProfile((prev) =>
                  prev
                    ? { ...prev, ...patch }
                    : prev,
                )
              }
              onSelectWorkspace={(id) => {
                selectWorkspaceSmooth(id);
                showToast(
                  lang === 'vi' ? 'Đã chuyển không gian quỹ đang xem.' : 'Switched active workspace.',
                );
              }}
              onOpenPublicRoute={(token) => handleOpenPublicRoute(token)}
              onOpenOfflineSync={() => navigateTab('offline')}
              onNavigateFunds={() => navigateTab('funds')}
              onToggleAdvancedMode={handleToggleAdvancedMode}
              onToggleSimulatedOffline={() => setSimulatedOffline((v) => !v)}
              onOpenImportDbModal={() => {
                void loadDatabaseImportModal();
                setImportDbModalOpen(true);
              }}
              onOpenShareSheet={openShareSheet}
              onSignOut={handleSignOut}
              onToast={showToast}
            />
          ) : !activeWorkspace ? (
            <WorkspaceDirectoryView
              workspaces={workspaces}
              userUid={user.uid}
              lang={lang}
              loading={workspacesLoading}
              isLocalMode={isLocalMode}
              signingInGoogle={signingInGoogle}
              onRequestGoogleSignIn={onRequestGoogleSignIn ? handleRequestGoogleSignIn : undefined}
              onExitLocalMode={isLocalMode ? onExitLocalMode : undefined}
              pendingLocalSyncCount={pendingLocalSyncCount}
              restoringWorkspaces={restoringWorkspaces}
              onOpenLocalSyncModal={() => {
                void loadLocalSyncMigrationModal();
                setLocalSyncModalOpen(true);
              }}
              onResumeRestoringWorkspace={(ws) => {
                void (async () => {
                  if (!isLocalMode) {
                    const { getPendingLocalRestoreLinks } = await import('./services/localSyncService.ts');
                    const links = getPendingLocalRestoreLinks();
                    if (links[ws.id]) {
                      void loadLocalSyncMigrationModal();
                      setLocalSyncModalOpen(true);
                      return;
                    }
                  }
                  setResumeRestoreWs(ws);
                  void loadDatabaseImportModal();
                  setImportDbModalOpen(true);
                })();
              }}
              onDeleteRestoringWorkspace={async (ws) => {
                const confirmed = await askConfirm({
                  message: formatText(t.restore.deleteConfirm, { name: ws.name }),
                  lang,
                  confirmLabel: t.restore.deleteBtn,
                });
                if (!confirmed) return;
                try {
                  const { deleteIncompleteRestoringWorkspace } = await import('./services/importService.ts');
                  await deleteIncompleteRestoringWorkspace(ws.id);
                  if (!isLocalMode) {
                    const { clearPendingLocalRestoreLink } = await import('./services/localSyncService.ts');
                    clearPendingLocalRestoreLink(ws.id);
                  }
                  showToast(formatText(t.restore.deletedToast, { name: ws.name }));
                } catch (err) {
                  showToast(formatText(t.restore.deleteFailed, { msg: (err as Error).message }));
                }
              }}
              getMemoryCachedData={getMemoryCachedData}
              onSelectWorkspace={(wsId) => selectWorkspaceSmooth(wsId, true)}
              onQuickAddTransaction={(wsId) => {
                void loadTransactionComposer();
                setPendingDirAction({ workspaceId: wsId, action: 'new_tx' });
                selectWorkspaceSmooth(wsId, true);
              }}
              onQuickShareWorkspace={(wsId) => {
                void loadShareSheetModal();
                setPendingDirAction({ workspaceId: wsId, action: 'share' });
                selectWorkspaceSmooth(wsId, true);
              }}
              onPrefetchWorkspace={prefetchWorkspaceCache}
              onCreateWorkspace={(mode) => openCreateWorkspaceModal(mode)}
              onImportDb={() => {
                void loadDatabaseImportModal();
                setImportDbModalOpen(true);
              }}
              onOpenSystemBackup={() => {
                setSettingsSubTab('system_settings');
                navigateTab('settings');
              }}
              onRestoreWorkspace={handleRestoreWorkspace}
              onToast={showToast}
            />
          ) : (
            <>
              {activeWorkspace.archived && (
                <div className="mb-4 rounded-2xl bg-amber-50 border border-amber-200 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <Archive className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                    <div className="text-xs text-amber-950 leading-relaxed">
                      <span className="font-bold">
                        {lang === 'vi' ? 'Quỹ này đang ở trạng thái Lưu trữ. ' : 'This fund is archived. '}
                      </span>
                      <span className="text-amber-900/90">
                        {lang === 'vi'
                          ? 'Bạn đang xem lại toàn bộ dữ liệu và lịch sử giao dịch. Khôi phục quỹ để tiếp tục sử dụng thường xuyên.'
                          : 'You are viewing its full history. Restore the fund to bring it back to your active list.'}
                      </span>
                    </div>
                  </div>
                  {(activeWorkspace.owner_uid === user.uid ||
                    activeWorkspace.member_roles?.[user.uid] === 'OWNER' ||
                    activeWorkspace.member_roles?.[user.uid] === 'ADMIN') && (
                    <button
                      type="button"
                      disabled={restoringWs}
                      onClick={() => void handleRestoreWorkspace(activeWorkspace)}
                      className="min-h-[36px] px-3.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 shrink-0 disabled:opacity-50 transition-colors"
                    >
                      <RotateCcw className={`w-3.5 h-3.5 ${restoringWs ? 'animate-spin' : ''}`} />
                      <span>
                        {restoringWs
                          ? lang === 'vi'
                            ? 'Đang khôi phục...'
                            : 'Restoring...'
                          : lang === 'vi'
                            ? 'Khôi phục quỹ'
                            : 'Restore Fund'}
                      </span>
                    </button>
                  )}
                </div>
              )}
              {activeCycle &&
                activeCycle.status === 'CLOSED' &&
                openCycle &&
                openCycle.id !== activeCycle.id &&
                activeTab !== 'cycles' && (
                  <div className="mb-4 rounded-2xl bg-slate-100/90 border border-slate-200 px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                    <div className="flex items-center gap-2 min-w-0 text-xs text-slate-700">
                      <Calendar className="w-4 h-4 text-slate-500 shrink-0" />
                      <span className="truncate">
                        {lang === 'vi' ? 'Bạn đang xem kỳ đã khóa: ' : 'Viewing closed cycle: '}
                        <strong className="text-slate-900">{activeCycle.name}</strong>
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => navigateTab('cycles')}
                        className="min-h-[34px] px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition-colors whitespace-nowrap"
                      >
                        {lang === 'vi' ? 'Lịch sử kỳ' : 'All cycles'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveCycleId(openCycle.id);
                          showToast(
                            lang === 'vi'
                              ? `Đã chuyển về kỳ đang mở: ${openCycle.name}`
                              : `Switched to open cycle: ${openCycle.name}`,
                          );
                        }}
                        className="min-h-[34px] px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>
                          {lang === 'vi' ? `Về ${openCycle.name}` : `Back to ${openCycle.name}`}
                        </span>
                      </button>
                    </div>
                  </div>
                )}
              {activeTab === 'overview' && (
                wsDataLoading && wsData.cycles.length === 0 && wsData.transactions.length === 0 ? (
                  <WorkspaceOverviewSkeleton />
                ) : (
                <OverviewView
                  workspace={activeWorkspace}
                  cycle={activeCycle}
                  members={wsData.members}
                  funds={wsData.funds}
                  accounts={wsData.accounts}
                  transactions={wsData.transactions}
                  cycles={wsData.cycles}
                  contributionRequests={wsData.contributionRequests}
                  settlementItems={hasSettlementItemsSubscribed ? wsData.settlementItems : undefined}
                  dueRecurringCount={dueRecurringCount}
                  actorMember={actorMember}
                  lang={lang}
                  privacyVersion={privacyVersion}
                  isLocalMode={isLocalMode}
                  onRequestGoogleSignIn={onRequestGoogleSignIn ? handleRequestGoogleSignIn : undefined}
                  onOpenComposer={handleOpenNewComposer}
                  onNavigate={navigateTab}
                  onOpenPublicRoute={handleOpenPublicRoute}
                  onOpenJoinRoute={handleOpenJoinRoute}
                  onOpenShareSheet={openShareSheet}
                  onSelectCycle={setActiveCycleId}
                  onInspectMember={(memberId) => {
                    setLedgerPresetFilter({ memberId, nonce: Date.now() });
                    navigateTab('ledger');
                  }}
                  onInspectTransaction={(txId) => {
                    setLedgerPresetFilter({ expandedTxId: txId, nonce: Date.now() });
                    navigateTab('ledger');
                  }}
                  onToast={showToast}
                />
                )
              )}

              {activeTab === 'ledger' && (
                <LedgerView
                  workspace={activeWorkspace}
                  cycle={activeCycle}
                  members={wsData.members}
                  funds={wsData.funds}
                  fundPermissions={wsData.fundPermissions}
                  accounts={wsData.accounts}
                  transactions={wsData.transactions}
                  actorMember={actorMember}
                  lang={lang}
                  privacyVersion={privacyVersion}
                  presetFocus={ledgerPresetFilter}
                  onCreateCounterTx={handleCreateCounterTx}
                  onEditPendingTx={handleEditPendingTx}
                  onOpenComposer={handleOpenNewComposer}
                  onToast={showToast}
                />
              )}

              {activeTab === 'funds' && (
                <FundsAccountsView
                  workspace={activeWorkspace}
                  cycle={activeCycle}
                  cycles={wsData.cycles}
                  funds={wsData.funds}
                  fundPermissions={wsData.fundPermissions}
                  accounts={wsData.accounts}
                  subGroups={wsData.subGroups}
                  members={wsData.members}
                  transactions={wsData.transactions}
                  hasAllHistoryTxs={needsAllHistoryTx}
                  actorMember={actorMember}
                  lang={lang}
                  advancedMode={advancedMode}
                  onToast={showToast}
                />
              )}

              {activeTab === 'cycles' && (
                <CycleHistoryView
                  workspace={activeWorkspace}
                  cycles={wsData.cycles}
                  activeCycle={activeCycle}
                  members={wsData.members}
                  funds={wsData.funds}
                  accounts={wsData.accounts}
                  transactions={wsData.transactions}
                  actorMember={actorMember}
                  lang={lang}
                  onSelectCycle={(cycleId, nextTab) => {
                    setActiveCycleId(cycleId);
                    if (nextTab) {
                      navigateTab(nextTab);
                    }
                  }}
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
                  isLocalMode={isLocalMode}
                  onRequestGoogleSignIn={onRequestGoogleSignIn ? handleRequestGoogleSignIn : undefined}
                  onOpenPublicRoute={handleOpenPublicRoute}
                  onOpenJoinRoute={handleOpenJoinRoute}
                  onOpenShareSheet={openShareSheet}
                  onToast={showToast}
                />
              )}

              {activeTab === 'recurring' && (
                <RecurringRulesView
                  key={activeWorkspace.id}
                  workspace={activeWorkspace}
                  cycle={activeCycle}
                  rules={wsData.recurringRules}
                  members={wsData.members}
                  funds={wsData.funds}
                  accounts={wsData.accounts}
                  transactions={wsData.transactions}
                  contributionRequests={wsData.contributionRequests}
                  actorMember={actorMember}
                  lang={lang}
                  onNavigate={navigateTab}
                  onOpenShareSheet={openShareSheet}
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
                  onOpenShareSheet={openShareSheet}
                  onRequestAllHistory={setCollectionsNeedsAllHistory}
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
                  contributionRequests={wsData.contributionRequests}
                  unmatchedIncoming={wsData.unmatchedIncoming}
                  settlementItems={wsData.settlementItems}
                  overdueDebts={wsData.overdueDebts}
                  offlineQueueCount={offlineQueue.filter((q) => q.workspace_id === activeWorkspace.id).length}
                  quarantineCount={wsData.syncQuarantine.filter((q) => q.status === 'QUARANTINED').length}
                  actorMember={actorMember}
                  lang={lang}
                  onNavigate={navigateTab}
                  onSelectCycle={setActiveCycleId}
                  onOpenShareSheet={openShareSheet}
                  onToast={showToast}
                />
              )}

              {activeTab === 'governance' && (
                <GovernanceAdvancesView
                  workspace={activeWorkspace}
                  cycle={activeCycle}
                  members={wsData.members}
                  transactions={wsData.transactions}
                  fundPermissions={wsData.fundPermissions}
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
                  workspaceData={wsData}
                  actorMember={actorMember}
                  lang={lang}
                  advancedMode={advancedMode}
                  onToast={showToast}
                />
              )}
            </>
          )}
          </Suspense>
          </div>
        </main>
      </div>

      {/* REDESIGNED MOBILE BOTTOM TAB BAR & GROUPED MENU DRAWER */}
      <MobileNavAndMenu
        activeWorkspace={activeWorkspace}
        cycles={wsData.cycles}
        activeCycle={activeCycle}
        activeTab={activeTab}
        navItems={navItems}
        menuOpen={mobileMenuOpen}
        lang={lang}
        privacyMode={userPrefs.privacyMode}
        advancedMode={advancedMode}
        simulatedOffline={simulatedOffline}
        isLocalMode={isLocalMode}
        signingInGoogle={signingInGoogle}
        onRequestGoogleSignIn={onRequestGoogleSignIn ? handleRequestGoogleSignIn : undefined}
        onExitLocalMode={onExitLocalMode}
        userDisplayName={
          userProfile?.display_name || user.displayName || user.email?.split('@')[0] || 'FundHub'
        }
        userEmail={user.email || ''}
        userAvatarUrl={userAvatarUrl}
        onSetMenuOpen={setMobileMenuOpen}
        onNavigateTab={navigateTab}
        onPreloadTab={preloadTabChunk}
        onSelectCycle={(cycleId) => setActiveCycleId(cycleId)}
        onViewAllWorkspaces={() => selectWorkspaceSmooth('')}
        onOpenCreateWorkspace={() => openCreateWorkspaceModal()}
        onOpenImportDb={() => {
          void loadDatabaseImportModal();
          setImportDbModalOpen(true);
        }}
        onOpenShareSheet={() => openShareSheet({ scenario: 'summary' })}
        onOpenSettings={(subTab) => {
          setSettingsSubTab(subTab);
          navigateTab('settings');
        }}
        onTogglePrivacyMode={handleTogglePrivacyMode}
        onToggleLang={handleToggleLang}
        onExitSimulatedOffline={() => setSimulatedOffline(false)}
        onSignOut={() => void handleSignOut()}
      />

      {/* REDESIGNED CREATE WORKSPACE MODAL */}
      {newWsModalOpen && (
        <Suspense fallback={null}>
          <CreateWorkspaceModal
            open={newWsModalOpen}
            lang={lang}
            creating={creatingWs}
            initialMode={createWsInitialMode}
            onClose={() => setNewWsModalOpen(false)}
            onSubmit={handleCreateWorkspace}
          />
        </Suspense>
      )}

      {/* MOBILE DOCKED QUICK-INPUT BAR & SLIDE-UP SHEET */}
      {canShowQuickBar && activeWorkspace && (
        <Suspense fallback={null}>
          <QuickTransactionSheet
            key={`quick-${activeWorkspace.id}`}
            open={quickSheetOpen && activeTab === 'overview'}
            hideDockedBar={
              activeTab !== 'overview' ||
              composerOpen ||
              mobileMenuOpen ||
              newWsModalOpen ||
              importDbModalOpen ||
              localSyncModalOpen ||
              shareSheetState.open ||
              aiSheetOpen ||
              Boolean(reverseModalState)
            }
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
            fundPermissions={wsData.fundPermissions}
            accounts={wsData.accounts}
            recentTransactions={wsData.transactions}
            lang={lang}
            simulatedOffline={simulatedOffline}
            isLocalMode={isLocalMode}
            onAskAi={(prompt) => {
              setQuickSheetOpen(false);
              void loadAiAssistantSheet();
              setAiInitialPrompt(prompt);
              setAiSheetOpen(true);
            }}
            onSuccess={showToast}
            onOfflineQueued={refreshOfflineQueue}
          />
        </Suspense>
      )}

      {/* TRANSACTION COMPOSER (Desktop Slide-over / Mobile Bottom Sheet) */}
      {activeWorkspace && composerOpen && (
        <Suspense fallback={null}>
          <TransactionComposer
            key={`${composerEditingTx?.id || composerParentTx?.id || (composerDraft ? 'from-quick' : 'new')}-${composerCounterIntent || ''}`}
            open={composerOpen}
            onClose={() => {
              setComposerOpen(false);
              setComposerParentTx(null);
              setComposerCounterIntent(undefined);
              setComposerEditingTx(null);
              setComposerDraft(null);
            }}
            workspace={activeWorkspace}
            cycle={activeCycle}
            actorMember={actorMember}
            members={wsData.members}
            transactions={wsData.transactions}
            subGroups={wsData.subGroups}
            funds={wsData.funds}
            fundPermissions={wsData.fundPermissions}
            accounts={wsData.accounts}
            lang={lang}
            simulatedOffline={simulatedOffline}
            initialDraft={composerDraft}
            parentTx={composerParentTx}
            counterIntent={composerCounterIntent}
            editingTx={composerEditingTx}
            onSuccess={showToast}
            onOfflineQueued={refreshOfflineQueue}
          />
        </Suspense>
      )}

      {/* DEDICATED REVERSAL & REFUND CONFIRMATION MODAL */}
      {activeWorkspace && reverseModalState && (
        <Suspense fallback={null}>
          <ReverseTransactionModal
            key={`${reverseModalState.parentTx.id}-${reverseModalState.intent}`}
            open={true}
            onClose={() => setReverseModalState(null)}
            workspace={activeWorkspace}
            cycle={activeCycle}
            actorMember={actorMember}
            members={wsData.members}
            funds={wsData.funds}
            accounts={wsData.accounts}
            transactions={wsData.transactions}
            parentTx={reverseModalState.parentTx}
            intent={reverseModalState.intent}
            lang={lang}
            simulatedOffline={simulatedOffline}
            onSuccess={showToast}
          />
        </Suspense>
      )}

      {/* UNIFIED SHARE & COLLECT MODAL */}
      {activeWorkspace && shareSheetState.open && (
        <Suspense fallback={null}>
          <ShareSheetModal
            open={shareSheetState.open}
            onClose={() => setShareSheetState((prev) => ({ ...prev, open: false }))}
            workspace={activeWorkspace}
            cycle={activeCycle}
            cycles={wsData.cycles}
            actorMember={actorMember}
            members={wsData.members}
            accounts={wsData.accounts}
            transactions={wsData.transactions}
            contributionRequests={wsData.contributionRequests}
            settlementItems={wsData.settlementItems}
            lang={lang}
            initialScenario={shareSheetState.scenario}
            initialMemberId={shareSheetState.memberId}
            isLocalMode={isLocalMode}
            onRequestGoogleSignIn={onRequestGoogleSignIn ? handleRequestGoogleSignIn : undefined}
            onOpenPublicRoute={handleOpenPublicRoute}
            onToast={showToast}
          />
        </Suspense>
      )}

      {/* DATABASE IMPORT MODAL */}
      {user && importDbModalOpen && (
        <Suspense fallback={null}>
          <DatabaseImportModal
            isOpen={importDbModalOpen}
            userUid={user.uid}
            userEmail={user.email || ''}
            userProfile={userProfile}
            activeWorkspace={activeWorkspace}
            activeMembers={wsData.members}
            isLocalMode={isLocalMode}
            allowLegacyImport={false}
            lang={lang}
            initialBackupData={importInitialData}
            resumeWorkspace={resumeRestoreWs}
            onClose={() => {
              setImportDbModalOpen(false);
              setImportInitialData(null);
              setResumeRestoreWs(null);
            }}
            onSelectWorkspace={(newWsId) => {
              setResumeRestoreWs(null);
              confirmedWorkspaceIdsRef.current.add(newWsId);
              setConfirmedWorkspaceSet(new Set(confirmedWorkspaceIdsRef.current));
              setWorkspacesConfirmedTick((n) => n + 1);
              selectWorkspaceSmooth(newWsId, true);
            }}
            onToast={showToast}
          />
        </Suspense>
      )}

      {/* LOCAL-TO-CLOUD SYNC MIGRATION MODAL */}
      {!isLocalMode && localSyncModalOpen && (
        <Suspense fallback={null}>
          <LocalSyncMigrationModal
            open={localSyncModalOpen}
            cloudUid={user.uid}
            cloudEmail={user.email || ''}
            cloudDisplayName={userDisplayName}
            cloudProfile={userProfile}
            candidates={localSyncCandidates}
            lang={lang}
            onClose={() => setLocalSyncModalOpen(false)}
            onSynced={(result) => {
              for (const item of result.synced) {
                confirmedWorkspaceIdsRef.current.add(item.cloudWorkspaceId);
              }
              if (result.synced.length > 0) {
                setConfirmedWorkspaceSet(new Set(confirmedWorkspaceIdsRef.current));
                setWorkspacesConfirmedTick((n) => n + 1);
              }
              void refreshLocalSyncCandidates();
            }}
            onSelectCloudWorkspace={(cloudWorkspaceId) => {
              confirmedWorkspaceIdsRef.current.add(cloudWorkspaceId);
              setConfirmedWorkspaceSet(new Set(confirmedWorkspaceIdsRef.current));
              setWorkspacesConfirmedTick((n) => n + 1);
              setLocalSyncModalOpen(false);
              selectWorkspaceSmooth(cloudWorkspaceId, true);
            }}
            onToast={showToast}
          />
        </Suspense>
      )}

      {/* AI ASSISTANT SHEET (Groq Free Proxy) */}
      {activeWorkspace && aiSheetOpen && (
        <Suspense fallback={null}>
          <AiAssistantSheet
            open={aiSheetOpen}
            onClose={() => {
              setAiSheetOpen(false);
              setAiInitialPrompt('');
            }}
            workspace={activeWorkspace}
            cycle={activeCycle}
            members={wsData.members}
            funds={wsData.funds}
            transactions={wsData.transactions}
            lang={lang}
            isLocalMode={isLocalMode}
            canWrite={canShowQuickBar}
            initialPrompt={aiInitialPrompt}
            onInitialPromptConsumed={() => setAiInitialPrompt('')}
            onApplyDraft={(draft) => {
              setAiSheetOpen(false);
              void loadTransactionComposer();
              setComposerParentTx(null);
              setComposerEditingTx(null);
              setComposerDraft(draft);
              setComposerOpen(true);
            }}
            onToast={showToast}
          />
        </Suspense>
      )}

      <PushPermissionPrompt lang={lang} uid={user.uid} enabled={bootIdleReady && !isLocalMode} />

      {/* ISOLATED TOAST HOST */}
      <ToastHost />
      <ConfirmHost />
    </div>
    </MotionConfig>
  );
}
