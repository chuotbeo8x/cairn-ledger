import React, { useEffect, useMemo, useState } from 'react';
import {
  Archive,
  Building2,
  Check,
  Copy,
  Database,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Globe,
  HardDrive,
  LogOut,
  QrCode,
  RefreshCw,
  RotateCcw,
  Save,
  Settings,
  Share2,
  ShieldAlert,
  Smartphone,
  Trash2,
  UploadCloud,
  UserCircle,
  UserCog,
  Wifi,
  WifiOff,
} from 'lucide-react';
import {
  ContributionRequest,
  Cycle,
  Fund,
  Lang,
  LedgerTransaction,
  OfflineQueuedTx,
  PaymentAccount,
  RolloverMode,
  SettlementMode,
  UserPreferences,
  UserProfile,
  Workspace,
  WorkspaceMember,
} from '../types/ledger.ts';
import {
  formatCurrency,
  formatDate,
  isGlobalPrivacyDisplayMaskEnabled,
  maskBankAccount,
  maskDisplayName,
  maskEmailAddress,
} from '../core/ledgerMath.ts';
import { buildVietQrPayload, findBankByBin, renderQrDataUrl, VIETNAM_BANKS } from '../core/vietqr.ts';
import { clearWorkspaceSnapshotCache, countCachedWorkspaces } from '../core/offlineDb.ts';
import {
  DEFAULT_USER_PREFERENCES,
  loadUserPreferences,
  saveUserPreferences,
  USER_PREFS_EVENT,
} from '../core/userPreferences.ts';
import { buildSystemFullJsonExport } from '../core/exportEngine.ts';
import {
  anonymizeMemberAccount,
  buildAnonymizedMemberLabel,
  fetchAllWorkspacesFullSnapshot,
  publishPublicCycleProjection,
  syncUserProfileToWorkspaces,
  transferWorkspaceOwnership,
  updateCycleDetails,
  updateFundProfile,
  updateMemberProfile,
  updateUserProfileDetails,
  updateWorkspaceSettings,
} from '../services/ledgerService.ts';
import { useDict } from '../i18n/translations.ts';
import { useOnlineStatus } from '../hooks/usePWAInstall.ts';
import { PWAInstallButton } from '../components/PWAInstallButton.tsx';
import { PlatformBridge } from '../core/platformBridge.ts';
import { AppSelect } from '../components/AppSelect.tsx';
import { QrScannerModal } from '../components/QrScannerModal.tsx';
import { LangFlag } from '../components/LangFlag.tsx';

export type SettingsSubTab =
  | 'personal_profile'
  | 'workspace_profile'
  | 'personal_settings'
  | 'workspace_settings'
  | 'system_settings';

type GroupedTab = 'personal' | 'workspace' | 'system';

function mapInitialTab(subTab: SettingsSubTab, hasWorkspace: boolean): GroupedTab {
  if ((subTab === 'workspace_profile' || subTab === 'workspace_settings') && hasWorkspace) {
    return 'workspace';
  }
  if (subTab === 'system_settings') {
    return 'system';
  }
  return 'personal';
}

interface SettingsProfileViewProps {
  userUid: string;
  userEmail: string;
  userPhotoUrl?: string;
  userProfile: UserProfile | null;
  workspaces: Workspace[];
  workspace: Workspace | undefined;
  cycle: Cycle | undefined;
  cycles: Cycle[];
  members: WorkspaceMember[];
  funds: Fund[];
  accounts: PaymentAccount[];
  transactions: LedgerTransaction[];
  contributionRequests?: ContributionRequest[];
  actorMember: WorkspaceMember | undefined;
  offlineQueue: OfflineQueuedTx[];
  lang: Lang;
  advancedMode: boolean;
  simulatedOffline: boolean;
  initialSubTab?: SettingsSubTab;
  onChangeLang: (next: Lang) => Promise<void>;
  onUserProfileUpdated: (patch: {
    display_name: string;
    payment_bank_bin: string;
    payment_account_no: string;
    payment_account_name: string;
    updated_at: string;
  }) => void;
  onSelectWorkspace: (workspaceId: string) => void;
  onOpenPublicRoute: (publicToken: string) => void;
  onOpenOfflineSync?: () => void;
  onToggleAdvancedMode: () => void;
  onToggleSimulatedOffline: () => void;
  onOpenImportDbModal?: () => void;
  onOpenShareSheet?: (opts?: { scenario?: 'summary' | 'reminder' | 'member'; memberId?: string }) => void;
  onSignOut: () => Promise<void>;
  onToast: (msg: string) => void;
}

const CURRENCIES = ['VND', 'USD', 'EUR', 'SGD', 'JPY'];

export const SettingsProfileView: React.FC<SettingsProfileViewProps> = ({
  userUid,
  userEmail,
  userPhotoUrl = '',
  userProfile,
  workspaces,
  workspace,
  cycle,
  cycles,
  members,
  funds,
  accounts,
  transactions,
  contributionRequests = [],
  actorMember,
  offlineQueue,
  lang,
  advancedMode,
  simulatedOffline,
  initialSubTab = 'personal_profile',
  onChangeLang,
  onUserProfileUpdated,
  onSelectWorkspace,
  onOpenPublicRoute,
  onOpenOfflineSync,
  onToggleAdvancedMode,
  onToggleSimulatedOffline,
  onOpenImportDbModal,
  onOpenShareSheet,
  onSignOut,
  onToast,
}) => {
  const t = useDict(lang);
  const browserOnline = useOnlineStatus();
  const isOnline = browserOnline && !simulatedOffline;

  const [activeTab, setActiveTab] = useState<GroupedTab>(() =>
    mapInitialTab(initialSubTab, Boolean(workspace)),
  );

  useEffect(() => {
    setActiveTab(mapInitialTab(initialSubTab, Boolean(workspace)));
  }, [initialSubTab, workspace]);

  // --- 1. Personal Profile & Bank (global UserProfile is primary source of truth) ---
  const ownMember = actorMember && actorMember.user_id === userUid ? actorMember : undefined;
  const [displayName, setDisplayName] = useState(
    userProfile?.display_name || ownMember?.display_name || userEmail.split('@')[0] || '',
  );
  const [memberWeight, setMemberWeight] = useState<string>(String(actorMember?.default_weight ?? 1));
  const [bankBin, setBankBin] = useState(
    userProfile?.payment_bank_bin || ownMember?.payment_bank_bin || '970436',
  );
  const [bankAccountNo, setBankAccountNo] = useState(
    userProfile?.payment_account_no || ownMember?.payment_account_no || '',
  );
  const [bankAccountName, setBankAccountName] = useState(
    userProfile?.payment_account_name || ownMember?.payment_account_name || '',
  );
  const [savingProfile, setSavingProfile] = useState(false);
  const [personalQrUrl, setPersonalQrUrl] = useState('');
  const [revealPersonalQr, setRevealPersonalQr] = useState(false);
  const [bankQrOpen, setBankQrOpen] = useState(false);
  const [confirmAnonymize, setConfirmAnonymize] = useState(false);
  const [showAllWs, setShowAllWs] = useState(false);
  const privacyActive = isGlobalPrivacyDisplayMaskEnabled();

  useEffect(() => {
    if (!privacyActive) setRevealPersonalQr(false);
  }, [privacyActive]);

  useEffect(() => {
    setDisplayName(userProfile?.display_name || ownMember?.display_name || userEmail.split('@')[0] || '');
  }, [userProfile?.display_name, ownMember?.display_name, userEmail]);

  useEffect(() => {
    setMemberWeight(String(actorMember?.default_weight ?? 1));
    setBankBin(userProfile?.payment_bank_bin || ownMember?.payment_bank_bin || '970436');
    setBankAccountNo(userProfile?.payment_account_no || ownMember?.payment_account_no || '');
    setBankAccountName(userProfile?.payment_account_name || ownMember?.payment_account_name || '');
  }, [
    actorMember?.id,
    actorMember?.default_weight,
    userProfile?.payment_bank_bin,
    userProfile?.payment_account_no,
    userProfile?.payment_account_name,
    ownMember?.payment_bank_bin,
    ownMember?.payment_account_no,
    ownMember?.payment_account_name,
  ]);

  useEffect(() => {
    const cleanAcc = bankAccountNo.trim();
    if (!bankBin || !cleanAcc) {
      setPersonalQrUrl('');
      return;
    }
    let cancelled = false;
    const payload = buildVietQrPayload({
      bankBin,
      accountNumber: cleanAcc,
      amount: 0,
      purpose: `Chuyen khoan ${displayName || 'thanh vien'}`,
    });
    renderQrDataUrl(payload, 152)
      .then((url) => {
        if (!cancelled) setPersonalQrUrl(url);
      })
      .catch(() => {
        if (!cancelled) setPersonalQrUrl('');
      });
    return () => {
      cancelled = true;
    };
  }, [bankBin, bankAccountNo, displayName]);

  // --- 2. Workspace, Cycle & Purpose Funds ---
  const [wsName, setWsName] = useState(workspace?.name || '');
  const [savingWsProfile, setSavingWsProfile] = useState(false);
  const [editingFundId, setEditingFundId] = useState<string | null>(null);
  const [fundEditName, setFundEditName] = useState('');
  const [fundEditCode, setFundEditCode] = useState('');
  const [fundEditCap, setFundEditCap] = useState<number>(0);
  const [fundEditActive, setFundEditActive] = useState(true);
  const [savingFund, setSavingFund] = useState(false);

  const [cycleName, setCycleName] = useState(cycle?.name || '');
  const [cycleEndDate, setCycleEndDate] = useState(cycle?.end_date?.slice(0, 10) || '');
  const [cycleSettlementMode, setCycleSettlementMode] = useState<SettlementMode>(
    cycle?.settlement_mode || 'POOL_ONLY',
  );
  const [cycleRolloverMode, setCycleRolloverMode] = useState<RolloverMode>(
    cycle?.rollover_mode || 'FULL_ROLLOVER',
  );
  const [savingCycle, setSavingCycle] = useState(false);

  useEffect(() => {
    setWsName(workspace?.name || '');
  }, [workspace?.id, workspace?.name]);

  useEffect(() => {
    if (!cycle) return;
    setCycleName(cycle.name);
    setCycleEndDate(cycle.end_date ? cycle.end_date.slice(0, 10) : '');
    setCycleSettlementMode(cycle.settlement_mode);
    setCycleRolloverMode(cycle.rollover_mode);
  }, [cycle?.id, cycle?.name, cycle?.end_date, cycle?.settlement_mode, cycle?.rollover_mode]);

  // --- 3. Personal Preferences ---
  const [prefs, setPrefs] = useState<UserPreferences>(() => loadUserPreferences());

  useEffect(() => {
    const onPrefsUpdated = (e: Event) => {
      const detail = (e as CustomEvent<UserPreferences>).detail;
      setPrefs(detail || loadUserPreferences());
    };
    window.addEventListener(USER_PREFS_EVENT, onPrefsUpdated);
    return () => window.removeEventListener(USER_PREFS_EVENT, onPrefsUpdated);
  }, []);

  const updatePref = <K extends keyof UserPreferences>(key: K, value: UserPreferences[K]) => {
    const next = { ...prefs, [key]: value };
    setPrefs(next);
    saveUserPreferences(next);
    onToast(lang === 'vi' ? 'Đã lưu cài đặt cá nhân.' : 'Personal preference saved.');
  };

  // --- 4. Workspace Governance ---
  const [approvalRequired, setApprovalRequired] = useState(workspace?.approval_required ?? false);
  const [settlementMode, setSettlementMode] = useState<SettlementMode>(
    workspace?.default_settlement_mode || 'POOL_ONLY',
  );
  const [rolloverMode, setRolloverMode] = useState<RolloverMode>(
    workspace?.default_rollover_mode || 'FULL_ROLLOVER',
  );
  const [savingWsSettings, setSavingWsSettings] = useState(false);
  const [transferTargetId, setTransferTargetId] = useState('');
  const [confirmTransferStep, setConfirmTransferStep] = useState(false);
  const [transferring, setTransferring] = useState(false);
  const [archiving, setArchiving] = useState(false);

  useEffect(() => {
    if (!workspace) return;
    setApprovalRequired(workspace.approval_required);
    setSettlementMode(workspace.default_settlement_mode);
    setRolloverMode(workspace.default_rollover_mode);
    setTransferTargetId('');
    setConfirmTransferStep(false);
  }, [workspace]);

  // --- 5. System Cache & System-Wide Export ---
  const [cachedWsCount, setCachedWsCount] = useState(0);
  const [clearingCache, setClearingCache] = useState(false);
  const [exportingSystem, setExportingSystem] = useState(false);
  const [exportSystemStatus, setExportSystemStatus] = useState('');
  const [syncingPublicLink, setSyncingPublicLink] = useState(false);
  const platform = useMemo(() => PlatformBridge.getPlatformInfo(), []);

  useEffect(() => {
    countCachedWorkspaces().then(setCachedWsCount);
  }, [workspaces.length, activeTab]);

  const isOwner = Boolean(workspace && workspace.owner_uid === userUid);
  const canManageWorkspace =
    isOwner || actorMember?.base_role === 'OWNER' || actorMember?.base_role === 'ADMIN';
  const isArchivedWorkspace = Boolean(workspace?.archived);
  const canEditWorkspace = canManageWorkspace && !isArchivedWorkspace;
  const isPersonalWorkspace = workspace?.mode === 'PERSONAL';
  const isOrgWorkspace = workspace?.mode === 'ORGANIZATION';
  const isGroupWorkspace = workspace?.mode === 'GROUP';

  const transferableMembers = useMemo(
    () =>
      members.filter(
        (m) =>
          m.status === 'ACTIVE' &&
          m.member_kind === 'REAL' &&
          m.user_id &&
          m.user_id !== workspace?.owner_uid,
      ),
    [members, workspace?.owner_uid],
  );

  const userAvatarUrl = useMemo(() => {
    const raw = actorMember?.avatar_url || userPhotoUrl || '';
    return /^https:\/\//i.test(raw) ? raw : '';
  }, [actorMember?.avatar_url, userPhotoUrl]);

  const userInitials = useMemo(() => {
    const parts = (displayName || userEmail || 'U').trim().split(/\s+/).filter(Boolean);
    if (parts.length >= 2) return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
    return (parts[0]?.slice(0, 2) || 'U').toUpperCase();
  }, [displayName, userEmail]);

  const renderUserAvatar = (sizeClass: string) =>
    userAvatarUrl ? (
      <img
        src={userAvatarUrl}
        alt={displayName || userEmail}
        referrerPolicy="no-referrer"
        className={`${sizeClass} rounded-xl border border-slate-200 object-cover shrink-0`}
      />
    ) : (
      <div
        className={`${sizeClass} rounded-xl bg-sky-50 border border-sky-200 text-brand text-sm font-bold flex items-center justify-center shrink-0`}
      >
        {userInitials}
      </div>
    );

  const handleSavePersonalProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!displayName.trim()) {
      onToast(lang === 'vi' ? 'Vui lòng nhập tên hiển thị.' : 'Display name is required.');
      return;
    }
    setSavingProfile(true);
    try {
      const saved = await updateUserProfileDetails(userUid, {
        displayName,
        paymentBankBin: bankBin,
        paymentAccountNo: bankAccountNo,
        paymentAccountName: bankAccountName,
      });
      onUserProfileUpdated(saved);

      let syncedCount = 0;
      const canUpdateCurrentMember = Boolean(workspace && actorMember && actorMember.user_id === userUid);
      if (canUpdateCurrentMember && workspace && actorMember) {
        await updateMemberProfile({
          workspaceId: workspace.id,
          member: actorMember,
          displayName: saved.display_name,
          defaultWeight: Number(memberWeight) || 1,
          paymentBankBin: saved.payment_bank_bin,
          paymentAccountNo: saved.payment_account_no,
          paymentAccountName: saved.payment_account_name,
          actor: actorMember,
        });
        syncedCount += 1;
      }

      const otherSynced = await syncUserProfileToWorkspaces({
        uid: userUid,
        workspaces,
        displayName: saved.display_name,
        paymentBankBin: saved.payment_bank_bin,
        paymentAccountNo: saved.payment_account_no,
        paymentAccountName: saved.payment_account_name,
        skipWorkspaceId: canUpdateCurrentMember && workspace ? workspace.id : undefined,
      });
      syncedCount += otherSynced;

      onToast(
        syncedCount > 0
          ? lang === 'vi'
            ? `Đã lưu hồ sơ cá nhân & đồng bộ tài khoản nhận tiền sang ${syncedCount} quỹ.`
            : `Saved profile & synced payout account across ${syncedCount} funds.`
          : lang === 'vi'
            ? 'Đã lưu hồ sơ cá nhân & tài khoản nhận tiền.'
            : 'Personal profile and payout account saved.',
      );
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setSavingProfile(false);
    }
  };

  const handleSelfAnonymize = async () => {
    if (!workspace || !actorMember) return;
    try {
      const codeLabel = await anonymizeMemberAccount({
        workspaceId: workspace.id,
        member: actorMember,
        actor: actorMember,
      });
      setConfirmAnonymize(false);
      onToast(
        lang === 'vi'
          ? `Đã ẩn danh thông tin cá nhân thành "${codeLabel}".`
          : `Scrubbed personal info to "${codeLabel}".`,
      );
    } catch (err) {
      onToast((err as Error).message);
    }
  };

  const handleSaveWorkspaceProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!workspace || !actorMember || !canEditWorkspace || !wsName.trim()) return;
    setSavingWsProfile(true);
    try {
      await updateWorkspaceSettings(
        workspace.id,
        { name: wsName.trim() },
        { id: actorMember.id, name: actorMember.display_name },
      );
      onToast(lang === 'vi' ? 'Đã cập nhật tên quỹ.' : 'Workspace profile updated.');
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setSavingWsProfile(false);
    }
  };

  const handleOpenSyncedPublicLink = async () => {
    if (!workspace || !cycle) return;
    setSyncingPublicLink(true);
    try {
      await publishPublicCycleProjection({
        workspace,
        cycle,
        members,
        accounts,
        transactions,
        contributionRequests,
        privacyMasked: cycle.privacy_masked,
      });
      onOpenPublicRoute(cycle.public_token);
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setSyncingPublicLink(false);
    }
  };

  const startEditFund = (f: Fund) => {
    if (!canEditWorkspace) return;
    setEditingFundId(f.id);
    setFundEditName(f.name);
    setFundEditCode(f.code);
    setFundEditCap(f.budget_cap);
    setFundEditActive(f.is_active);
  };

  const handleSaveFund = async (fund: Fund) => {
    if (!workspace || !actorMember || !canEditWorkspace) return;
    setSavingFund(true);
    try {
      await updateFundProfile({
        workspaceId: workspace.id,
        fund,
        name: fundEditName,
        code: fundEditCode,
        budgetCap: fundEditCap,
        isActive: fundEditActive,
        actor: actorMember,
      });
      setEditingFundId(null);
      onToast(lang === 'vi' ? `Đã cập nhật quỹ "${fundEditName}".` : `Updated fund "${fundEditName}".`);
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setSavingFund(false);
    }
  };

  const handleSaveCycle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!workspace || !cycle || !actorMember || !canEditWorkspace || cycle.status === 'CLOSED') return;
    setSavingCycle(true);
    try {
      const effectiveSettlement: SettlementMode =
        workspace.mode === 'GROUP' ? cycleSettlementMode : 'POOL_ONLY';
      const effectiveRollover: RolloverMode =
        workspace.mode === 'PERSONAL'
          ? 'POOL_ONLY_ROLLOVER'
          : workspace.mode === 'ORGANIZATION' && cycleRolloverMode === 'PARTIAL_ROLLOVER'
            ? 'POOL_ONLY_ROLLOVER'
            : cycleRolloverMode;
      await updateCycleDetails({
        workspaceId: workspace.id,
        cycle,
        name: cycleName,
        endDate: cycleEndDate,
        settlementMode: effectiveSettlement,
        rolloverMode: effectiveRollover,
        actor: actorMember,
      });
      onToast(lang === 'vi' ? 'Đã cập nhật kỳ quỹ hiện tại.' : 'Active cycle updated.');
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setSavingCycle(false);
    }
  };

  const handleSaveWorkspaceSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!workspace || !actorMember || !canEditWorkspace) return;
    setSavingWsSettings(true);
    try {
      const effectiveApproval =
        workspace.mode === 'ORGANIZATION'
          ? true
          : workspace.mode === 'PERSONAL'
            ? false
            : approvalRequired;
      const effectiveSettlement: SettlementMode =
        workspace.mode === 'GROUP' ? settlementMode : 'POOL_ONLY';
      const effectiveRollover: RolloverMode =
        workspace.mode === 'PERSONAL'
          ? 'POOL_ONLY_ROLLOVER'
          : workspace.mode === 'ORGANIZATION' && rolloverMode === 'PARTIAL_ROLLOVER'
            ? 'POOL_ONLY_ROLLOVER'
            : rolloverMode;
      await updateWorkspaceSettings(
        workspace.id,
        {
          approval_required: effectiveApproval,
          default_settlement_mode: effectiveSettlement,
          default_rollover_mode: effectiveRollover,
        },
        { id: actorMember.id, name: actorMember.display_name },
      );
      onToast(lang === 'vi' ? 'Đã lưu quy tắc vận hành.' : 'Workspace settings saved.');
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setSavingWsSettings(false);
    }
  };

  const handleResetLocalPreferences = () => {
    const defaults = { ...DEFAULT_USER_PREFERENCES };
    setPrefs(defaults);
    saveUserPreferences(defaults);
    onToast(
      lang === 'vi'
        ? 'Đã khôi phục toàn bộ tùy chọn cá nhân về mặc định.'
        : 'Reset all personal preferences to defaults.',
    );
  };

  const handleTransferOwnership = async () => {
    if (!workspace || !actorMember || !transferTargetId) return;
    const target = transferableMembers.find((m) => m.id === transferTargetId);
    if (!target) return;
    setTransferring(true);
    try {
      await transferWorkspaceOwnership({
        workspace,
        currentOwnerMember: actorMember,
        targetMember: target,
      });
      setConfirmTransferStep(false);
      setTransferTargetId('');
      onToast(
        lang === 'vi'
          ? `Đã chuyển quyền Chủ quỹ sang ${target.display_name}.`
          : `Transferred ownership to ${target.display_name}.`,
      );
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setTransferring(false);
    }
  };

  const handleToggleArchive = async () => {
    if (!workspace || !actorMember) return;
    setArchiving(true);
    try {
      await updateWorkspaceSettings(
        workspace.id,
        { archived: !workspace.archived },
        { id: actorMember.id, name: actorMember.display_name },
      );
      onToast(
        !workspace.archived
          ? lang === 'vi'
            ? 'Đã lưu trữ không gian quỹ.'
            : 'Workspace archived.'
          : lang === 'vi'
            ? 'Đã khôi phục không gian quỹ.'
            : 'Workspace restored.',
      );
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setArchiving(false);
    }
  };

  const handleClearLocalCache = async () => {
    setClearingCache(true);
    try {
      await clearWorkspaceSnapshotCache();
      setCachedWsCount(0);
      onToast(
        lang === 'vi'
          ? 'Đã xóa bộ nhớ đệm cục bộ.'
          : 'Cleared local cache.',
      );
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setClearingCache(false);
    }
  };

  const handleExportFullSystem = async () => {
    if (workspaces.length === 0) {
      onToast(lang === 'vi' ? 'Chưa có quỹ nào để xuất.' : 'No workspaces available to export.');
      return;
    }
    setExportingSystem(true);
    setExportSystemStatus(
      lang === 'vi'
        ? `Đang chuẩn bị xuất ${workspaces.length} quỹ...`
        : `Preparing export of ${workspaces.length} workspaces...`,
    );
    try {
      const items = await fetchAllWorkspacesFullSnapshot(workspaces, (done, total, currentName) => {
        setExportSystemStatus(
          lang === 'vi'
            ? `Đang gom dữ liệu (${done}/${total}): ${currentName}`
            : `Collecting (${done}/${total}): ${currentName}`,
        );
      });
      const res = buildSystemFullJsonExport({
        account: {
          uid: userUid,
          email: userEmail,
          display_name: userProfile?.display_name || displayName || userEmail,
          preferred_lang: lang,
        },
        items,
      });
      PlatformBridge.triggerBlobDownload(res.blob, res.filename);
      onToast(
        lang === 'vi'
          ? `Đã xuất toàn hệ thống (${res.workspaceCount} quỹ · ${res.totalRecords} bản ghi) thành ${res.filename}.`
          : `Exported full system backup (${res.workspaceCount} workspaces · ${res.totalRecords} records).`,
      );
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setExportingSystem(false);
      setExportSystemStatus('');
    }
  };

  const tabs: Array<{ id: GroupedTab; label: string; icon: React.ReactNode }> = [
    {
      id: 'personal',
      label: lang === 'vi' ? 'Cá nhân' : 'Personal',
      icon: <UserCircle className="w-3.5 h-3.5" />,
    },
    ...(workspace
      ? [
          {
            id: 'workspace' as const,
            label: workspace.name,
            icon: <Building2 className="w-3.5 h-3.5" />,
          },
        ]
      : []),
    {
      id: 'system',
      label: lang === 'vi' ? 'Hệ thống' : 'System',
      icon: <Settings className="w-3.5 h-3.5" />,
    },
  ];

  const activeBank = findBankByBin(bankBin);
  const visibleWorkspaces = showAllWs ? workspaces : workspaces.slice(0, 5);

  const renderSwitchRow = (opts: {
    label: string;
    hint?: string;
    checked: boolean;
    onToggle: () => void;
    amber?: boolean;
    dimmed?: boolean;
  }) => (
    <div className={`py-2.5 flex items-center justify-between gap-3 ${opts.dimmed ? 'opacity-70' : ''}`}>
      <div className="min-w-0">
        <div className="text-xs font-semibold text-slate-900">{opts.label}</div>
        {opts.hint && <div className="text-[11px] text-slate-500 mt-0.5">{opts.hint}</div>}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={opts.checked}
        onClick={opts.onToggle}
        className={`h-7 px-3 rounded-lg border text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors ${
          opts.checked
            ? opts.amber
              ? 'border-amber-300 bg-amber-50 text-amber-900'
              : 'border-brand bg-brand text-white'
            : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
        }`}
      >
        {opts.checked ? (lang === 'vi' ? 'Bật' : 'On') : lang === 'vi' ? 'Tắt' : 'Off'}
      </button>
    </div>
  );

  return (
    <div className="space-y-4">
      {/* Compact Header & 3-Tab Segmented Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900 tracking-tight">
            {lang === 'vi' ? 'Hồ sơ & Cài đặt' : 'Profile & Settings'}
          </h1>
          <p className="text-xs text-slate-500">
            {lang === 'vi'
              ? 'Thông tin tài khoản, tùy chọn sử dụng và cấu hình quỹ.'
              : 'Account profile, preferences, and fund configuration.'}
          </p>
        </div>

        <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-xl max-w-full overflow-x-auto">
          {tabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`h-9 px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 max-w-[180px] ${
                  active ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.icon}
                <span className="truncate">{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* ================================================================= */}
      {/* TAB 1: CÁ NHÂN (Hồ sơ + Ngân hàng + Tùy chọn + Phiên đăng nhập)    */}
      {/* ================================================================= */}
      {activeTab === 'personal' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Left Column */}
          <div className="lg:col-span-7 space-y-4">
            <form
              onSubmit={handleSavePersonalProfile}
              className="bg-white border border-slate-200/95 rounded-2xl p-4 sm:p-5 space-y-4 shadow-xs"
            >
              <div className="flex items-center gap-3 pb-3 border-b border-slate-100">
                {renderUserAvatar('w-12 h-12')}
                <div className="min-w-0">
                  <div className="text-sm font-bold text-slate-900 truncate">
                    {displayName || userEmail}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500 mt-0.5">
                    <span className="truncate">{maskEmailAddress(userEmail)}</span>
                    {actorMember && (
                      <>
                        <span>·</span>
                        <span className="font-semibold text-emerald-700">
                          {t.roles[actorMember.base_role]}
                        </span>
                      </>
                    )}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                <div className={`${actorMember && isGroupWorkspace ? 'sm:col-span-8' : 'sm:col-span-12'} space-y-1`}>
                  <label className="text-xs font-medium text-slate-600">
                    {lang === 'vi' ? 'Tên hiển thị' : 'Display Name'}
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={120}
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    className="w-full h-10 rounded-xl border border-slate-200 px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand/30"
                  />
                </div>
                {actorMember && isGroupWorkspace && (
                  <div className="sm:col-span-4 space-y-1">
                    <label className="text-xs font-medium text-slate-600">
                      {lang === 'vi' ? 'Suất chia mặc định' : 'Default Shares'}
                    </label>
                    <input
                      type="number"
                      step="0.5"
                      min="0.5"
                      max="100"
                      disabled={!canEditWorkspace}
                      value={memberWeight}
                      onChange={(e) => setMemberWeight(e.target.value)}
                      className="w-full h-10 rounded-xl border border-slate-200 px-3 text-sm font-mono tabular-nums text-slate-900 disabled:bg-slate-50 disabled:text-slate-500"
                    />
                    {!canManageWorkspace && (
                      <p className="text-[11px] text-slate-500">
                        {lang === 'vi' ? 'Do quản trị quỹ điều chỉnh' : 'Managed by fund admin'}
                      </p>
                    )}
                  </div>
                )}
              </div>

              <div className="pt-3 border-t border-slate-100 space-y-2.5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900">
                      {lang === 'vi' ? 'Tài khoản nhận hoàn tiền (VietQR)' : 'Payout Bank Account (VietQR)'}
                    </div>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      {lang === 'vi'
                        ? 'Lưu trong hồ sơ cá nhân — tự động áp dụng khi tạo quỹ mới và đồng bộ sang các quỹ bạn tham gia.'
                        : 'Saved on your account profile — automatically inherited by new funds and synced across your funds.'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setBankQrOpen(true)}
                    className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-semibold text-slate-700 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <QrCode className="w-3.5 h-3.5 text-emerald-600" />
                    <span>{lang === 'vi' ? 'Quét QR điền nhanh' : 'Scan Bank QR'}</span>
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <AppSelect
                    value={bankBin}
                    onChange={setBankBin}
                    searchable
                    className="w-full h-10 text-xs"
                    options={VIETNAM_BANKS.map((b) => ({
                      value: b.bin,
                      label: `${b.shortName} — ${b.name}`,
                    }))}
                  />
                  <input
                    type="text"
                    maxLength={32}
                    value={bankAccountNo}
                    onChange={(e) => setBankAccountNo(e.target.value)}
                    placeholder={lang === 'vi' ? 'Số tài khoản' : 'Account number'}
                    className="w-full h-10 rounded-xl border border-slate-200 px-3 text-xs font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-brand/30"
                  />
                  <input
                    type="text"
                    maxLength={120}
                    value={bankAccountName}
                    onChange={(e) => setBankAccountName(e.target.value)}
                    placeholder={lang === 'vi' ? 'Tên chủ TK (IN HOA)' : 'Account holder'}
                    className="w-full h-10 rounded-xl border border-slate-200 px-3 text-xs uppercase focus:outline-none focus:ring-2 focus:ring-brand/30"
                  />
                </div>
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={savingProfile}
                  className="h-9 px-4 rounded-xl bg-brand text-white text-xs font-semibold hover:bg-brand-hover disabled:opacity-50 inline-flex items-center gap-1.5"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{savingProfile ? '...' : lang === 'vi' ? 'Lưu hồ sơ' : 'Save Profile'}</span>
                </button>
              </div>
            </form>

            {/* Preferences & Privacy */}
            <div className="bg-white border border-slate-200/95 rounded-2xl p-4 sm:p-5 space-y-4 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
                <div className="text-xs font-semibold text-slate-900">
                  {lang === 'vi' ? 'Ngôn ngữ & Mặc định ghi sổ' : 'Language & Quick Defaults'}
                </div>
                <div className="inline-flex items-center gap-1 p-0.5 bg-slate-100 rounded-lg">
                  <button
                    type="button"
                    onClick={() => onChangeLang('vi')}
                    className={`h-7 px-2.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 ${
                      lang === 'vi' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600'
                    }`}
                  >
                    <LangFlag lang="vi" className="w-4 h-3" />
                    <span>Tiếng Việt</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeLang('en')}
                    className={`h-7 px-2.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 ${
                      lang === 'en' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600'
                    }`}
                  >
                    <LangFlag lang="en" className="w-4 h-3" />
                    <span>English</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-slate-500">
                    {lang === 'vi' ? 'Tiền tệ mặc định' : 'Default Currency'}
                  </label>
                  <AppSelect
                    value={prefs.defaultCurrency}
                    onChange={(val) => updatePref('defaultCurrency', val)}
                    className="w-full h-9 font-mono text-xs"
                    options={CURRENCIES.map((c) => ({ value: c, label: c }))}
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-slate-500">
                    {lang === 'vi' ? 'Kiểu chia tiền mặc định (Quỹ Nhóm)' : 'Default Split Method (Group)'}
                  </label>
                  <AppSelect
                    value={prefs.defaultSplitMode}
                    onChange={(val) =>
                      updatePref('defaultSplitMode', val as UserPreferences['defaultSplitMode'])
                    }
                    className="w-full h-9 text-xs"
                    options={[
                      { value: 'EQUAL', label: lang === 'vi' ? 'Chia đều' : 'Equal Split' },
                      { value: 'WEIGHTED', label: lang === 'vi' ? 'Theo số suất' : 'By Shares' },
                      { value: 'EXACT_AMOUNT', label: lang === 'vi' ? 'Số tiền cụ thể' : 'Exact' },
                      { value: 'PERCENTAGE', label: lang === 'vi' ? 'Phần trăm (%)' : '%' },
                    ]}
                  />
                </div>
              </div>

              <div className="divide-y divide-slate-100 border-t border-slate-100 pt-1">
                {renderSwitchRow({
                  label: lang === 'vi' ? 'Ẩn số liệu trên màn hình (Alt + P)' : 'Privacy Mode (Alt + P)',
                  hint: lang === 'vi' ? 'Che số dư, STK và làm mờ mã QR.' : 'Mask amounts, accounts & blur QR.',
                  checked: prefs.privacyMode,
                  amber: true,
                  onToggle: () => updatePref('privacyMode', !prefs.privacyMode),
                })}
                {renderSwitchRow({
                  label: lang === 'vi' ? 'Ẩn cả tên thành viên khi riêng tư' : 'Also mask member names',
                  hint: !prefs.privacyMode
                    ? lang === 'vi'
                      ? 'Sẽ áp dụng ngay khi bạn bật Chế độ riêng tư.'
                      : 'Applies whenever Privacy Mode is turned on.'
                    : undefined,
                  checked: prefs.privacyMaskNames,
                  dimmed: !prefs.privacyMode,
                  onToggle: () => updatePref('privacyMaskNames', !prefs.privacyMaskNames),
                })}
                {renderSwitchRow({
                  label: lang === 'vi' ? 'Tự ẩn số liệu khi chuyển tab' : 'Auto-hide when switching tabs',
                  hint: lang === 'vi'
                    ? 'Tự động bật lại Chế độ riêng tư khi rời khỏi tab trình duyệt.'
                    : 'Automatically enables Privacy Mode when you leave this tab.',
                  checked: prefs.privacyAutoHideOnSwitch,
                  onToggle: () => updatePref('privacyAutoHideOnSwitch', !prefs.privacyAutoHideOnSwitch),
                })}
                {renderSwitchRow({
                  label: lang === 'vi' ? 'Mở lại quỹ xem lần cuối' : 'Reopen last viewed fund',
                  checked: prefs.rememberLastWorkspace,
                  onToggle: () => updatePref('rememberLastWorkspace', !prefs.rememberLastWorkspace),
                })}
                {renderSwitchRow({
                  label: lang === 'vi' ? 'Bảng dữ liệu gọn' : 'Compact table density',
                  hint: lang === 'vi'
                    ? 'Thu gọn khoảng cách dòng trong các bảng trên máy tính.'
                    : 'Tighter row padding in desktop data tables.',
                  checked: prefs.compactTables,
                  onToggle: () => updatePref('compactTables', !prefs.compactTables),
                })}
                {renderSwitchRow({
                  label: lang === 'vi' ? 'Rung phản hồi trên điện thoại' : 'Mobile haptic feedback',
                  checked: prefs.hapticFeedback,
                  onToggle: () => updatePref('hapticFeedback', !prefs.hapticFeedback),
                })}
              </div>
            </div>
          </div>

          {/* Right Column */}
          <div className="lg:col-span-5 space-y-4">
            {/* Personal VietQR Preview */}
            <div className="bg-white border border-slate-200/95 rounded-2xl p-4 space-y-2.5 shadow-xs">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900">
                  {lang === 'vi' ? 'Mã VietQR cá nhân' : 'Personal VietQR'}
                </h3>
                <QrCode className="w-4 h-4 text-slate-400" />
              </div>
              {personalQrUrl ? (
                <div className="flex items-center gap-3">
                  <div className="relative rounded-xl border border-slate-100 p-1 bg-white overflow-hidden shrink-0">
                    <img
                      src={personalQrUrl}
                      alt="VietQR cá nhân"
                      className={`w-28 h-28 transition-all duration-200 ${
                        privacyActive && !revealPersonalQr ? 'blur-md opacity-40 select-none' : ''
                      }`}
                    />
                    {privacyActive && !revealPersonalQr && (
                      <button
                        type="button"
                        onClick={() => setRevealPersonalQr(true)}
                        className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-white/70 text-slate-900 text-[11px] font-semibold"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>{lang === 'vi' ? 'Hiện QR' : 'Reveal'}</span>
                      </button>
                    )}
                    {privacyActive && revealPersonalQr && (
                      <button
                        type="button"
                        onClick={() => setRevealPersonalQr(false)}
                        className="absolute top-1 right-1 h-5 px-1.5 rounded bg-slate-900/80 text-white text-[11px]"
                      >
                        <EyeOff className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                  <div className="min-w-0 text-xs space-y-1">
                    <div className="font-semibold text-slate-900 break-words">
                      {activeBank?.name || bankBin}
                    </div>
                    <div className="font-mono font-bold text-slate-800 break-all">
                      {maskBankAccount(bankAccountNo)}
                    </div>
                    {bankAccountName && (
                      <div className="text-[11px] text-slate-500 break-words">
                        {maskDisplayName(bankAccountName)}
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <p className="text-xs text-slate-500">
                  {lang === 'vi'
                    ? 'Nhập số tài khoản bên cạnh để tạo mã VietQR nhận hoàn tiền.'
                    : 'Enter your bank account to preview your payout VietQR.'}
                </p>
              )}
            </div>

            {/* Workspaces Quick Switch */}
            <div className="bg-white border border-slate-200/95 rounded-2xl p-4 space-y-2.5 shadow-xs">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900">
                  {lang === 'vi' ? `Không gian quỹ (${workspaces.length})` : `Workspaces (${workspaces.length})`}
                </h3>
                {workspaces.length > 5 && (
                  <button
                    type="button"
                    onClick={() => setShowAllWs((v) => !v)}
                    className="text-[11px] font-semibold text-brand hover:underline"
                  >
                    {showAllWs ? (lang === 'vi' ? 'Thu gọn' : 'Less') : lang === 'vi' ? 'Tất cả' : 'All'}
                  </button>
                )}
              </div>
              {workspaces.length === 0 ? (
                <p className="text-xs text-slate-500">
                  {lang === 'vi' ? 'Chưa tham gia quỹ nào.' : 'No workspaces yet.'}
                </p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {visibleWorkspaces.map((ws) => (
                    <div key={ws.id} className="py-2 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900 truncate">{ws.name}</div>
                        <div className="text-[11px] text-slate-500">
                          {t.modes[ws.mode]} · {ws.base_currency}
                          {ws.archived && (lang === 'vi' ? ' · Lưu trữ' : ' · Archived')}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onSelectWorkspace(ws.id)}
                        disabled={ws.id === workspace?.id}
                        className={`h-7 px-2.5 rounded-lg text-[11px] font-semibold shrink-0 ${
                          ws.id === workspace?.id
                            ? 'text-emerald-700 bg-emerald-50 cursor-default'
                            : 'border border-slate-200 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {ws.id === workspace?.id
                          ? lang === 'vi'
                            ? 'Đang mở'
                            : 'Active'
                          : lang === 'vi'
                            ? 'Mở'
                            : 'Open'}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Session & Optional Anonymize */}
            <div className="bg-white border border-slate-200/95 rounded-2xl p-4 space-y-3 shadow-xs">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0 text-xs">
                  <Globe className="w-4 h-4 text-slate-400 shrink-0" />
                  <span className="font-semibold text-slate-800 truncate">{maskEmailAddress(userEmail)}</span>
                </div>
                <button
                  type="button"
                  onClick={onSignOut}
                  className="h-8 px-3 rounded-lg border border-red-200 text-red-700 text-xs font-semibold hover:bg-red-50 inline-flex items-center gap-1.5 shrink-0"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>{t.signOut}</span>
                </button>
              </div>

              {workspace && !isPersonalWorkspace && actorMember && actorMember.status === 'ACTIVE' && (() => {
                const previewAnonCode = buildAnonymizedMemberLabel(actorMember.id);
                const isMemberOwner = actorMember.base_role === 'OWNER';
                const canSelfAnonymize = !isMemberOwner && actorMember.base_role === 'ADMIN' && !isArchivedWorkspace;
                return (
                  <div className="pt-3 border-t border-slate-100 space-y-2.5">
                    <div className="space-y-1">
                      <div className="text-xs font-semibold text-slate-900">
                        {lang === 'vi'
                          ? `Rời quỹ & xóa thông tin cá nhân (${workspace.name})`
                          : `Leave & remove personal info (${workspace.name})`}
                      </div>
                      <p className="text-[11px] text-slate-500 leading-relaxed">
                        {lang === 'vi'
                          ? `Dùng khi bạn không còn tham gia quỹ này và muốn xóa tên thật cùng số tài khoản khỏi sổ quỹ. Số liệu thu chi cũ vẫn được giữ nguyên dưới tên "${previewAnonCode}" để không làm lệch quỹ (không ảnh hưởng đến tài khoản hay các quỹ khác của bạn).`
                          : `Use if you are leaving this fund and want your real name and bank details removed. Past transaction totals remain intact under "${previewAnonCode}" without affecting your account or other funds.`}
                      </p>
                    </div>

                    {isMemberOwner ? (
                      <div className="rounded-xl bg-amber-50/80 border border-amber-200/80 px-3 py-2 text-[11px] text-amber-900 leading-relaxed">
                        {lang === 'vi'
                          ? 'Bạn đang là Chủ quỹ nên chưa thể tự ẩn danh. Hãy chuyển quyền Chủ quỹ cho thành viên khác ở tab quỹ trước khi thực hiện.'
                          : 'You are the fund Owner and cannot anonymize yourself yet. Transfer ownership to another member in the fund tab first.'}
                      </div>
                    ) : !canSelfAnonymize ? (
                      <div className="rounded-xl bg-slate-50 border border-slate-200/80 px-3 py-2 text-[11px] text-slate-600 leading-relaxed">
                        {isArchivedWorkspace
                          ? lang === 'vi'
                            ? 'Quỹ đang ở chế độ lưu trữ nên tạm khóa thay đổi hồ sơ thành viên.'
                            : 'This fund is archived and member records are read-only.'
                          : lang === 'vi'
                            ? 'Để đảm bảo toàn vẹn sổ quỹ, hãy nhắn Chủ quỹ hoặc Quản trị viên thực hiện ẩn danh hồ sơ của bạn trong mục Thành viên.'
                            : 'To preserve ledger governance, please ask the fund Owner or Admin to anonymize your member record from the Members tab.'}
                      </div>
                    ) : !confirmAnonymize ? (
                      <button
                        type="button"
                        onClick={() => setConfirmAnonymize(true)}
                        className="min-h-[34px] px-3 rounded-lg border border-rose-200 bg-rose-50/50 hover:bg-rose-50 text-xs font-semibold text-rose-700 transition-colors"
                      >
                        {lang === 'vi'
                          ? 'Xóa tên & STK của tôi khỏi quỹ này'
                          : 'Remove my name & bank info from this fund'}
                      </button>
                    ) : (
                      <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 space-y-2.5">
                        <div className="text-xs font-semibold text-rose-900">
                          {lang === 'vi'
                            ? 'Xác nhận ẩn danh? Thao tác này không thể hoàn tác:'
                            : 'Confirm anonymization? This cannot be undone:'}
                        </div>
                        <ul className="list-disc pl-4 space-y-1 text-[11px] text-rose-800 leading-relaxed">
                          <li>
                            {lang === 'vi'
                              ? `Tên của bạn trong quỹ "${workspace.name}" sẽ đổi thành "${previewAnonCode}".`
                              : `Your name in "${workspace.name}" will change to "${previewAnonCode}".`}
                          </li>
                          <li>
                            {lang === 'vi'
                              ? 'Số tài khoản ngân hàng và liên kết đăng nhập của bạn trong quỹ này sẽ bị gỡ bỏ.'
                              : 'Your bank details and login link in this fund will be removed.'}
                          </li>
                          <li>
                            {lang === 'vi'
                              ? 'Các khoản thu chi trước đây vẫn giữ nguyên số tiền; hồ sơ và các quỹ khác không bị ảnh hưởng.'
                              : 'Past ledger amounts stay intact; your profile and other funds are unaffected.'}
                          </li>
                        </ul>
                        <div className="flex items-center gap-2 pt-0.5">
                          <button
                            type="button"
                            onClick={handleSelfAnonymize}
                            className="h-8 px-3 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-semibold transition-colors"
                          >
                            {lang === 'vi' ? 'Xác nhận xóa & ẩn danh' : 'Confirm anonymize'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmAnonymize(false)}
                            className="h-8 px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-semibold text-slate-600 transition-colors"
                          >
                            {t.common.cancel}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 2: QUỸ HIỆN TẠI (Hồ sơ quỹ + Kỳ quỹ + Vận hành + Quản trị)     */}
      {/* ================================================================= */}
      {activeTab === 'workspace' && workspace && (
        <div className="space-y-4">
          {isArchivedWorkspace && (
            <div className="rounded-2xl bg-amber-50 border border-amber-200 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900">
              <span>
                {lang === 'vi'
                  ? 'Không gian quỹ này đang ở trạng thái Lưu trữ (chỉ xem). Hãy khôi phục nếu bạn muốn tiếp tục chỉnh sửa cấu hình.'
                  : 'This workspace is archived (read-only). Restore it to make changes.'}
              </span>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Left Column */}
          <div className="lg:col-span-7 space-y-4">
            {/* Workspace Name & Summary */}
            <form
              onSubmit={handleSaveWorkspaceProfile}
              className="bg-white border border-slate-200/95 rounded-2xl p-4 sm:p-5 space-y-4 shadow-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
                <div className="min-w-0">
                  <div className="text-sm font-bold text-slate-900 truncate">{workspace.name}</div>
                  <div className="text-[11px] text-slate-500 mt-0.5 flex flex-wrap items-center gap-1.5">
                    <span>{t.modes[workspace.mode]}</span>
                    <span>·</span>
                    <span className="font-mono">{workspace.base_currency}</span>
                    <span>·</span>
                    <span className="font-mono">{formatDate(workspace.created_at)}</span>
                  </div>
                </div>
                {cycle && !isPersonalWorkspace && (
                  <div className="flex items-center gap-1.5 shrink-0">
                    {onOpenShareSheet ? (
                      <button
                        type="button"
                        onClick={() => onOpenShareSheet({ scenario: 'summary' })}
                        className="h-8 px-3 rounded-lg bg-brand text-white hover:bg-brand-hover text-xs font-semibold inline-flex items-center gap-1"
                      >
                        <Share2 className="w-3.5 h-3.5" />
                        <span>{lang === 'vi' ? 'Chia sẻ' : 'Share'}</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={async () => {
                          await PlatformBridge.copyText(`${window.location.origin}/p/${cycle.public_token}`);
                          onToast(lang === 'vi' ? 'Đã chép link chia sẻ.' : 'Copied link.');
                        }}
                        className="h-8 px-2.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        <span>{t.common.copyPublicLink}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={syncingPublicLink}
                      onClick={() => void handleOpenSyncedPublicLink()}
                      className="h-8 px-2.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 inline-flex items-center gap-1"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>{syncingPublicLink ? '...' : t.common.publicLink}</span>
                    </button>
                  </div>
                )}
              </div>

              <div
                className={`grid ${isPersonalWorkspace ? 'grid-cols-3' : 'grid-cols-4'} gap-2 text-center bg-slate-50/80 border border-slate-100 rounded-xl py-2 px-1`}
              >
                {!isPersonalWorkspace && (
                  <div>
                    <div className="text-[11px] text-slate-500">{lang === 'vi' ? 'Thành viên' : 'Members'}</div>
                    <div className="text-sm font-bold font-mono text-slate-900">
                      {members.filter((m) => m.status === 'ACTIVE').length}
                    </div>
                  </div>
                )}
                <div>
                  <div className="text-[11px] text-slate-500">
                    {isPersonalWorkspace
                      ? lang === 'vi'
                        ? 'Quỹ mục đích'
                        : 'Funds'
                      : lang === 'vi'
                        ? 'Quỹ con'
                        : 'Funds'}
                  </div>
                  <div className="text-sm font-bold font-mono text-slate-900">{funds.length}</div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">
                    {isPersonalWorkspace ? (lang === 'vi' ? 'Tài khoản / Ví' : 'Wallets') : lang === 'vi' ? 'Tài khoản' : 'Accounts'}
                  </div>
                  <div className="text-sm font-bold font-mono text-slate-900">{accounts.length}</div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">{lang === 'vi' ? 'GD / Kỳ' : 'Tx / Cycles'}</div>
                  <div className="text-sm font-bold font-mono text-slate-900">
                    {transactions.length}/{cycles.length}
                  </div>
                </div>
              </div>

              <div className="flex items-end gap-2">
                <div className="flex-1 space-y-1">
                  <label className="text-xs font-medium text-slate-600">
                    {lang === 'vi' ? 'Tên không gian quỹ' : 'Workspace Name'}
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={120}
                    disabled={!canEditWorkspace}
                    value={wsName}
                    onChange={(e) => setWsName(e.target.value)}
                    className="w-full h-10 rounded-xl border border-slate-200 px-3 text-sm disabled:bg-slate-50"
                  />
                </div>
                <button
                  type="submit"
                  disabled={savingWsProfile || !canEditWorkspace}
                  className="h-10 px-4 rounded-xl bg-brand text-white text-xs font-semibold hover:bg-brand-hover disabled:opacity-50 inline-flex items-center gap-1.5 shrink-0"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{lang === 'vi' ? 'Đổi tên' : 'Save'}</span>
                </button>
              </div>
            </form>

            {/* Active Cycle Edit */}
            {cycle && cycle.status !== 'CLOSED' && (
              <form
                onSubmit={handleSaveCycle}
                className="bg-white border border-slate-200/95 rounded-2xl p-4 sm:p-5 space-y-3 shadow-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-slate-900">
                    {lang === 'vi' ? 'Kỳ quỹ hiện tại' : 'Active Cycle'}
                  </h3>
                  <span className="text-[11px] font-semibold text-emerald-700">
                    {t.cycleStatuses[cycle.status]}
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <label className="text-[11px] font-medium text-slate-500">
                      {lang === 'vi' ? 'Tên kỳ quỹ' : 'Cycle Name'}
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={120}
                      disabled={!canEditWorkspace}
                      value={cycleName}
                      onChange={(e) => setCycleName(e.target.value)}
                      placeholder={lang === 'vi' ? 'Tên kỳ quỹ' : 'Cycle Name'}
                      className="w-full h-9 rounded-lg border border-slate-200 px-3 text-xs disabled:bg-slate-50"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-medium text-slate-500">
                      {lang === 'vi' ? 'Ngày kết thúc dự kiến' : 'Target End Date'}
                    </label>
                    <input
                      type="date"
                      disabled={!canEditWorkspace}
                      value={cycleEndDate}
                      onChange={(e) => setCycleEndDate(e.target.value)}
                      className="w-full h-9 rounded-lg border border-slate-200 px-3 text-xs font-mono disabled:bg-slate-50"
                    />
                  </div>

                  {!isPersonalWorkspace && (
                    <>
                      <div className="space-y-1">
                        <label className="text-[11px] font-medium text-slate-500">
                          {lang === 'vi' ? 'Cơ chế quyết toán' : 'Settlement Mode'}
                        </label>
                        <AppSelect
                          disabled={!canEditWorkspace || isOrgWorkspace}
                          value={isOrgWorkspace ? 'POOL_ONLY' : cycleSettlementMode}
                          onChange={(val) => setCycleSettlementMode(val as SettlementMode)}
                          className="w-full h-9 text-xs"
                          options={[
                            { value: 'POOL_ONLY', label: lang === 'vi' ? 'Qua Quỹ chung' : 'Pool Only' },
                            ...(!isOrgWorkspace
                              ? [
                                  { value: 'P2P_ONLY', label: lang === 'vi' ? 'P2P giữa thành viên' : 'Direct P2P' },
                                  { value: 'HYBRID', label: lang === 'vi' ? 'Kết hợp Quỹ & P2P' : 'Hybrid' },
                                ]
                              : []),
                          ]}
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-[11px] font-medium text-slate-500">
                          {lang === 'vi' ? 'Kết chuyển cuối kỳ' : 'End-of-Cycle Rollover'}
                        </label>
                        <AppSelect
                          disabled={!canEditWorkspace}
                          value={
                            isOrgWorkspace && cycleRolloverMode === 'PARTIAL_ROLLOVER'
                              ? 'POOL_ONLY_ROLLOVER'
                              : cycleRolloverMode
                          }
                          onChange={(val) => setCycleRolloverMode(val as RolloverMode)}
                          className="w-full h-9 text-xs"
                          options={
                            isOrgWorkspace
                              ? [
                                  { value: 'POOL_ONLY_ROLLOVER', label: lang === 'vi' ? 'Chỉ chuyển tồn Quỹ chung' : 'Pool Only' },
                                  { value: 'FULL_ROLLOVER', label: lang === 'vi' ? 'Chuyển Quỹ chung & công nợ nhân sự' : 'Pool & Staff Balances' },
                                ]
                              : [
                                  { value: 'FULL_ROLLOVER', label: lang === 'vi' ? 'Chuyển toàn bộ sang kỳ mới' : 'Full Rollover' },
                                  { value: 'POOL_ONLY_ROLLOVER', label: lang === 'vi' ? 'Chỉ chuyển Quỹ chung' : 'Pool Only' },
                                  { value: 'PARTIAL_ROLLOVER', label: lang === 'vi' ? 'Giữ nhóm chính, chốt lẻ' : 'Partial' },
                                ]
                          }
                        />
                      </div>
                    </>
                  )}
                </div>
                {canEditWorkspace && (
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={savingCycle}
                      className="h-9 px-4 rounded-lg bg-brand text-white text-xs font-semibold hover:bg-brand-hover disabled:opacity-50 inline-flex items-center gap-1.5"
                    >
                      <Save className="w-3.5 h-3.5" />
                      <span>{savingCycle ? '...' : lang === 'vi' ? 'Lưu kỳ quỹ' : 'Save Cycle'}</span>
                    </button>
                  </div>
                )}
              </form>
            )}

            {/* Operational Rules (Hidden for Personal mode — single-user auto-approve & pool-only) */}
            {!isPersonalWorkspace && (
              <form
                onSubmit={handleSaveWorkspaceSettings}
                className="bg-white border border-slate-200/95 rounded-2xl p-4 sm:p-5 space-y-3 shadow-xs"
              >
                <div className="text-xs font-semibold text-slate-900">
                  {lang === 'vi' ? 'Quy tắc mặc định cho kỳ mới' : 'Default Workspace Rules'}
                </div>

                <div className="flex items-center justify-between gap-3 py-1">
                  <div>
                    <div className="text-xs font-semibold text-slate-800">
                      {lang === 'vi' ? 'Duyệt chi trước khi ghi sổ' : 'Require Expense Approval'}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {isOrgWorkspace
                        ? lang === 'vi'
                          ? 'Bắt buộc ở chế độ Tổ chức để đảm bảo kiểm soát 2 người.'
                          : 'Mandatory in Organization mode for maker-checker control.'
                        : lang === 'vi'
                          ? 'Bật để thủ quỹ/duyệt viên xác nhận trước khi chốt sổ.'
                          : 'Expenses wait in Pending until approved.'}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={!isGroupWorkspace || !canEditWorkspace}
                    onClick={() => setApprovalRequired((v) => !v)}
                    className={`h-8 px-3 rounded-lg border text-xs font-semibold shrink-0 disabled:opacity-60 ${
                      isOrgWorkspace || approvalRequired
                        ? 'border-brand bg-brand text-white'
                        : 'border-slate-200 bg-white text-slate-700'
                    }`}
                  >
                    {isOrgWorkspace || approvalRequired
                      ? lang === 'vi'
                        ? 'Đang bật'
                        : 'On'
                      : lang === 'vi'
                        ? 'Tự duyệt'
                        : 'Auto'}
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <label className="text-[11px] font-medium text-slate-500">
                      {lang === 'vi' ? 'Quyết toán mặc định' : 'Default Settlement'}
                    </label>
                    <AppSelect
                      value={isOrgWorkspace ? 'POOL_ONLY' : settlementMode}
                      disabled={isOrgWorkspace || !canEditWorkspace}
                      onChange={(val) => setSettlementMode(val as SettlementMode)}
                      className="w-full h-9 text-xs"
                      options={[
                        { value: 'POOL_ONLY', label: lang === 'vi' ? 'Qua Quỹ chung' : 'Pool Only' },
                        ...(!isOrgWorkspace
                          ? [
                              { value: 'P2P_ONLY', label: lang === 'vi' ? 'Trực tiếp P2P' : 'Direct P2P' },
                              { value: 'HYBRID', label: lang === 'vi' ? 'Kết hợp Quỹ & P2P' : 'Hybrid' },
                            ]
                          : []),
                      ]}
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-medium text-slate-500">
                      {lang === 'vi' ? 'Kết chuyển mặc định' : 'Default Rollover'}
                    </label>
                    <AppSelect
                      value={
                        isOrgWorkspace && rolloverMode === 'PARTIAL_ROLLOVER'
                          ? 'POOL_ONLY_ROLLOVER'
                          : rolloverMode
                      }
                      disabled={!canEditWorkspace}
                      onChange={(val) => setRolloverMode(val as RolloverMode)}
                      className="w-full h-9 text-xs"
                      options={
                        isOrgWorkspace
                          ? [
                              { value: 'POOL_ONLY_ROLLOVER', label: lang === 'vi' ? 'Chỉ chuyển Quỹ chung' : 'Pool Only' },
                              { value: 'FULL_ROLLOVER', label: lang === 'vi' ? 'Chuyển Quỹ & công nợ nhân sự' : 'Pool & Staff Balances' },
                            ]
                          : [
                              { value: 'FULL_ROLLOVER', label: lang === 'vi' ? 'Chuyển toàn bộ' : 'Full Rollover' },
                              { value: 'POOL_ONLY_ROLLOVER', label: lang === 'vi' ? 'Chỉ Quỹ chung' : 'Pool Only' },
                              { value: 'PARTIAL_ROLLOVER', label: lang === 'vi' ? 'Giữ nhóm chính, chốt lẻ' : 'Partial' },
                            ]
                      }
                    />
                  </div>
                </div>

                {canEditWorkspace && (
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={savingWsSettings}
                      className="h-9 px-4 rounded-lg bg-brand text-white text-xs font-semibold hover:bg-brand-hover disabled:opacity-50 inline-flex items-center gap-1.5"
                    >
                      <Save className="w-3.5 h-3.5" />
                      <span>{savingWsSettings ? '...' : lang === 'vi' ? 'Lưu quy tắc' : 'Save Rules'}</span>
                    </button>
                  </div>
                )}
              </form>
            )}
          </div>

          {/* Right Column */}
          <div className="lg:col-span-5 space-y-4">
            {/* Purpose Funds */}
            <div className="bg-white border border-slate-200/95 rounded-2xl p-4 space-y-2.5 shadow-xs">
              <h3 className="text-sm font-bold text-slate-900">
                {lang === 'vi' ? `Quỹ mục đích (${funds.length})` : `Purpose Funds (${funds.length})`}
              </h3>
              {funds.length === 0 ? (
                <p className="text-xs text-slate-500">{lang === 'vi' ? 'Chưa có quỹ mục đích.' : 'No funds.'}</p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {funds.map((f) =>
                    editingFundId === f.id && canEditWorkspace ? (
                      <div key={f.id} className="py-2.5 space-y-2">
                        <div className="grid grid-cols-2 gap-2">
                          <label className="col-span-2 space-y-0.5 block">
                            <span className="text-[11px] font-medium text-slate-500">
                              {lang === 'vi' ? 'Tên quỹ mục đích' : 'Fund Name'}
                            </span>
                            <input
                              type="text"
                              maxLength={120}
                              value={fundEditName}
                              onChange={(e) => setFundEditName(e.target.value)}
                              placeholder={lang === 'vi' ? 'vd: Sinh hoạt chung' : 'e.g. Living'}
                              className="w-full h-8 rounded-lg border border-slate-200 px-2.5 text-xs"
                            />
                          </label>
                          <label className="space-y-0.5 block">
                            <span className="text-[11px] font-medium text-slate-500">
                              {lang === 'vi' ? 'Mã quỹ' : 'Code'}
                            </span>
                            <input
                              type="text"
                              maxLength={24}
                              value={fundEditCode}
                              onChange={(e) => setFundEditCode(e.target.value)}
                              placeholder="MAIN"
                              className="w-full h-8 rounded-lg border border-slate-200 px-2.5 text-xs font-mono uppercase"
                            />
                          </label>
                          <label className="space-y-0.5 block">
                            <span className="text-[11px] font-medium text-slate-500">
                              {lang === 'vi' ? `Hạn mức (${workspace.base_currency})` : `Budget Cap (${workspace.base_currency})`}
                            </span>
                            <input
                              type="number"
                              min={0}
                              value={fundEditCap}
                              onChange={(e) => setFundEditCap(Math.max(0, Math.round(Number(e.target.value) || 0)))}
                              placeholder="0"
                              className="w-full h-8 rounded-lg border border-slate-200 px-2.5 text-xs font-mono tabular-nums"
                            />
                          </label>
                        </div>
                        <div className="flex items-center justify-between gap-2 pt-0.5">
                          <AppSelect
                            value={fundEditActive ? 'active' : 'paused'}
                            onChange={(val) => setFundEditActive(val === 'active')}
                            className="h-8 rounded-lg text-xs"
                            options={[
                              { value: 'active', label: lang === 'vi' ? 'Đang dùng' : 'Active' },
                              { value: 'paused', label: lang === 'vi' ? 'Tạm ngưng' : 'Paused' },
                            ]}
                          />
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setEditingFundId(null)}
                              className="h-7 px-2.5 rounded-lg border border-slate-200 text-xs text-slate-600"
                            >
                              {t.common.cancel}
                            </button>
                            <button
                              type="button"
                              disabled={savingFund}
                              onClick={() => handleSaveFund(f)}
                              className="h-7 px-3 rounded-lg bg-brand text-white text-xs font-semibold"
                            >
                              {lang === 'vi' ? 'Lưu' : 'Save'}
                            </button>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div key={f.id} className="py-2 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-900 truncate">
                            {f.name}
                            {!f.is_active && (
                              <span className="ml-1.5 text-[11px] font-medium text-slate-400">
                                ({lang === 'vi' ? 'Tạm ngưng' : 'Paused'})
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 font-mono">
                            {f.code} · {f.budget_cap > 0 ? formatCurrency(f.budget_cap, workspace.base_currency) : lang === 'vi' ? 'Không hạn mức' : 'No cap'}
                          </div>
                        </div>
                        {canEditWorkspace && (
                          <button
                            type="button"
                            onClick={() => startEditFund(f)}
                            className="h-7 px-2.5 rounded-lg border border-slate-200 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 shrink-0"
                          >
                            {lang === 'vi' ? 'Sửa' : 'Edit'}
                          </button>
                        )}
                      </div>
                    ),
                  )}
                </div>
              )}
            </div>

            {/* Ownership Transfer (Group & Organization only) */}
            {!isPersonalWorkspace && (
              <div className="bg-white border border-slate-200/95 rounded-2xl p-4 space-y-2.5 shadow-xs">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                  <UserCog className="w-4 h-4 text-slate-500" />
                  <span>{lang === 'vi' ? 'Chuyển quyền Chủ quỹ' : 'Transfer Ownership'}</span>
                </div>
                {!isOwner ? (
                  <p className="text-xs text-amber-700">
                    {lang === 'vi' ? 'Chỉ Chủ quỹ mới có quyền này.' : 'Owner only.'}
                  </p>
                ) : isArchivedWorkspace ? (
                  <p className="text-xs text-slate-500">
                    {lang === 'vi' ? 'Khôi phục quỹ trước khi chuyển quyền Chủ quỹ.' : 'Restore workspace before transferring ownership.'}
                  </p>
                ) : transferableMembers.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    {lang === 'vi' ? 'Chưa có thành viên nào đã liên kết tài khoản.' : 'No eligible registered members.'}
                  </p>
                ) : (
                  <div className="space-y-2">
                    <AppSelect
                      value={transferTargetId}
                      onChange={(val) => {
                        setTransferTargetId(val);
                        setConfirmTransferStep(false);
                      }}
                      className="w-full h-9 text-xs"
                      options={[
                        { value: '', label: lang === 'vi' ? '-- Chọn chủ quỹ mới --' : '-- Select member --' },
                        ...transferableMembers.map((m) => ({
                          value: m.id,
                          label: `${m.display_name} (${t.roles[m.base_role]})`,
                        })),
                      ]}
                    />
                    {transferTargetId && !confirmTransferStep && (
                      <button
                        type="button"
                        onClick={() => setConfirmTransferStep(true)}
                        className="w-full h-8 rounded-lg border border-amber-300 bg-amber-50 text-amber-900 text-xs font-semibold hover:bg-amber-100"
                      >
                        {lang === 'vi' ? 'Tiếp tục chuyển quyền' : 'Proceed to Transfer'}
                      </button>
                    )}
                    {transferTargetId && confirmTransferStep && (
                      <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 space-y-2">
                        <p className="text-[11px] font-medium text-rose-800">
                          {lang === 'vi'
                            ? 'Xác nhận bàn giao quyền Chủ quỹ? Bạn sẽ chuyển sang vai trò Thủ quỹ.'
                            : 'Confirm transfer? Your role will become Treasurer.'}
                        </p>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            disabled={transferring}
                            onClick={handleTransferOwnership}
                            className="flex-1 h-8 rounded-lg bg-rose-600 text-white text-xs font-semibold"
                          >
                            {transferring ? '...' : lang === 'vi' ? 'Xác nhận' : 'Confirm'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmTransferStep(false)}
                            className="h-8 px-3 rounded-lg border border-slate-200 bg-white text-xs text-slate-700"
                          >
                            {t.common.cancel}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Archive */}
            <div className="bg-white border border-slate-200/95 rounded-2xl p-4 flex items-center justify-between gap-3 shadow-xs">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                  <Archive className="w-4 h-4 text-slate-500 shrink-0" />
                  <span>
                    {workspace.archived
                      ? lang === 'vi'
                        ? 'Khôi phục quỹ'
                        : 'Restore'
                      : lang === 'vi'
                        ? 'Lưu trữ quỹ'
                        : 'Archive'}
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {lang === 'vi' ? 'Giữ lịch sử để xem lại.' : 'Keep history read-only.'}
                </p>
              </div>
              <button
                type="button"
                disabled={!canManageWorkspace || archiving}
                onClick={handleToggleArchive}
                className={`h-8 px-3 rounded-lg border text-xs font-semibold shrink-0 disabled:opacity-50 ${
                  workspace.archived
                    ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                    : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                {archiving ? '...' : workspace.archived ? (lang === 'vi' ? 'Khôi phục' : 'Restore') : lang === 'vi' ? 'Lưu trữ' : 'Archive'}
              </button>
            </div>
          </div>
        </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 3: HỆ THỐNG (Kết nối + PWA + Cache + Công cụ thử nghiệm)      */}
      {/* ================================================================= */}
      {activeTab === 'system' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          <div className="lg:col-span-7 space-y-4">
            <div className="bg-white border border-slate-200/95 rounded-2xl p-4 sm:p-5 space-y-3 shadow-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-bold text-slate-900">
                  {lang === 'vi' ? 'Ứng dụng & Đồng bộ' : 'App & Cloud Sync'}
                </span>
                <span
                  className={`text-xs font-semibold inline-flex items-center gap-1.5 ${
                    isOnline ? 'text-emerald-700' : 'text-amber-700'
                  }`}
                >
                  {isOnline ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
                  <span>{isOnline ? t.onlineStatus : t.offlineStatus}</span>
                </span>
              </div>
              <PWAInstallButton lang={lang} />
            </div>

            {/* System-Wide Backup & Restore (All Active + Archived Workspaces) */}
            <div className="bg-white border border-slate-200/95 rounded-2xl p-4 sm:p-5 space-y-3.5 shadow-xs">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                    <Database className="w-4 h-4 text-brand" />
                    <span>
                      {lang === 'vi'
                        ? 'Sao lưu & Khôi phục toàn hệ thống'
                        : 'System-Wide Export & Import'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 mt-1">
                    {lang === 'vi'
                      ? `Xuất toàn bộ ${workspaces.length} quỹ (bao gồm cả quỹ đang hoạt động và quỹ đã lưu trữ) ra 1 tệp JSON duy nhất, hoặc nhập lại tệp sao lưu bất kỳ.`
                      : `Export all ${workspaces.length} workspaces (active & archived) into a single JSON backup, or restore from any FundHub/legacy JSON file.`}
                  </p>
                </div>
              </div>

              {exportSystemStatus && (
                <div className="text-xs text-brand bg-sky-50 border border-sky-200/80 rounded-xl px-3 py-2 font-medium">
                  {exportSystemStatus}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  disabled={exportingSystem || workspaces.length === 0}
                  onClick={() => void handleExportFullSystem()}
                  className="min-h-[42px] px-4 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors"
                >
                  <Download className="w-4 h-4" />
                  <span>
                    {exportingSystem
                      ? lang === 'vi'
                        ? 'Đang xuất toàn hệ thống...'
                        : 'Exporting system...'
                      : lang === 'vi'
                        ? `Xuất toàn bộ (${workspaces.length} quỹ · .json)`
                        : `Export All (${workspaces.length} funds · .json)`}
                  </span>
                </button>

                {onOpenImportDbModal && (
                  <button
                    type="button"
                    disabled={exportingSystem}
                    onClick={onOpenImportDbModal}
                    className="min-h-[42px] px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors"
                  >
                    <UploadCloud className="w-4 h-4 text-brand" />
                    <span>
                      {lang === 'vi' ? 'Nhập / Khôi phục (.json)' : 'Import / Restore (.json)'}
                    </span>
                  </button>
                )}
              </div>
            </div>

            <div className="bg-white border border-slate-200/95 rounded-2xl p-4 sm:p-5 space-y-3 shadow-xs">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                  <HardDrive className="w-4 h-4 text-slate-500" />
                  <span>{lang === 'vi' ? 'Bộ nhớ cục bộ' : 'Local Cache'}</span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {offlineQueue.length > 0 && workspace && onOpenOfflineSync && (
                    <button
                      type="button"
                      onClick={onOpenOfflineSync}
                      className="h-8 px-3 rounded-lg bg-brand/10 text-brand hover:bg-brand/15 text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      <span>{lang === 'vi' ? 'Mở hàng đợi' : 'Open Queue'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={clearingCache}
                    onClick={handleClearLocalCache}
                    className="h-8 px-3 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>{clearingCache ? '...' : lang === 'vi' ? 'Xóa đệm' : 'Clear Cache'}</span>
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
                  <div className="text-slate-500">{lang === 'vi' ? 'Chờ đồng bộ' : 'Offline Queue'}</div>
                  <div className="text-base font-bold font-mono text-slate-900 mt-0.5">{offlineQueue.length}</div>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
                  <div className="text-slate-500">{lang === 'vi' ? 'Quỹ đã lưu đệm' : 'Cached Funds'}</div>
                  <div className="text-base font-bold font-mono text-slate-900 mt-0.5">{cachedWsCount}</div>
                </div>
              </div>
              <p className="text-[11px] text-slate-500 leading-relaxed">
                {lang === 'vi'
                  ? 'Thao tác "Xóa đệm" chỉ xóa bản lưu tạm giúp tải lại dữ liệu mới từ đám mây, không xóa các giao dịch đang nằm trong hàng đợi Chờ đồng bộ.'
                  : '"Clear Cache" only removes local read snapshots for a fresh reload and never deletes pending offline queue entries.'}
              </p>
            </div>
          </div>

          <div className="lg:col-span-5 space-y-4">
            <div className="bg-white border border-slate-200/95 rounded-2xl p-4 space-y-3 shadow-xs">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                <Smartphone className="w-4 h-4 text-emerald-600" />
                <span>{lang === 'vi' ? 'Thiết bị & Tính minh bạch' : 'Device & Integrity'}</span>
              </div>
              <dl className="divide-y divide-slate-100 text-xs">
                <div className="py-2 flex items-center justify-between gap-2">
                  <dt className="text-slate-500">{lang === 'vi' ? 'Nền tảng' : 'Platform'}</dt>
                  <dd className="font-semibold text-slate-800">
                    {platform.isNativeCapacitor
                      ? lang === 'vi'
                        ? 'Ứng dụng di động'
                        : 'Mobile App'
                      : lang === 'vi'
                        ? 'Trình duyệt web'
                        : 'Web Browser'}
                  </dd>
                </div>
                <div className="py-2 flex items-center justify-between gap-2">
                  <dt className="text-slate-500">{lang === 'vi' ? 'Chia sẻ trực tiếp' : 'Native Share'}</dt>
                  <dd className="font-semibold text-slate-800">
                    {platform.isNativeCapacitor || platform.supportsWebShare
                      ? lang === 'vi'
                        ? 'Có hỗ trợ'
                        : 'Supported'
                      : lang === 'vi'
                        ? 'Tải ảnh & chép link'
                        : 'Download & Copy'}
                  </dd>
                </div>
                <div className="py-2 flex items-center justify-between gap-2">
                  <dt className="text-slate-500">{lang === 'vi' ? 'Quét mã QR' : 'QR Scanner'}</dt>
                  <dd className="font-semibold text-slate-800">
                    {platform.isNativeCapacitor || platform.supportsBarcodeDetector
                      ? lang === 'vi'
                        ? 'Camera trực tiếp'
                        : 'Live Camera'
                      : lang === 'vi'
                        ? 'Dán chuỗi VietQR'
                        : 'Paste VietQR'}
                  </dd>
                </div>
              </dl>
              <div className="pt-2 border-t border-slate-100 flex items-start gap-1.5 text-[11px] text-slate-600 leading-relaxed">
                <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                <span>
                  {lang === 'vi'
                    ? 'Giao dịch đã duyệt không sửa/xóa ngầm; điều chỉnh luôn ghi nhận bút toán hoàn tác.'
                    : 'Confirmed entries cannot be silently altered; adjustments always log reversals.'}
                </span>
              </div>
            </div>

            <div className="bg-white border border-slate-200/95 rounded-2xl p-4 space-y-2.5 shadow-xs">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                <ShieldAlert className="w-4 h-4 text-slate-500" />
                <span>{lang === 'vi' ? 'Công cụ nâng cao & Tùy chọn máy' : 'Advanced & Device Defaults'}</span>
              </div>
              <div className="divide-y divide-slate-100">
                {renderSwitchRow({
                  label: lang === 'vi' ? 'Bật công cụ nâng cao' : 'Enable Advanced Tools',
                  hint: lang === 'vi' ? 'Hiện thêm mục thử webhook & chế độ offline.' : 'Enable testing & webhook tools.',
                  checked: advancedMode,
                  onToggle: onToggleAdvancedMode,
                })}
                {advancedMode && (
                  <div className="py-2.5 flex items-center justify-between gap-3">
                    <span className="text-xs font-semibold text-slate-800">
                      {lang === 'vi' ? 'Giả lập mất mạng' : 'Simulate Offline'}
                    </span>
                    <button
                      type="button"
                      onClick={onToggleSimulatedOffline}
                      className={`h-7 px-3 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1 ${
                        simulatedOffline
                          ? 'border-amber-300 bg-amber-50 text-amber-900'
                          : 'border-slate-200 bg-white text-slate-700'
                      }`}
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>{simulatedOffline ? t.offlineStatus : lang === 'vi' ? 'Trực tuyến' : 'Online'}</span>
                    </button>
                  </div>
                )}
                <div className="pt-2.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900">
                      {lang === 'vi' ? 'Khôi phục tùy chọn mặc định' : 'Reset Default Preferences'}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      {lang === 'vi'
                        ? 'Đặt lại tiền tệ, mật độ bảng & chế độ riêng tư trên máy này.'
                        : 'Reset currency, table density & privacy toggles on this device.'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleResetLocalPreferences}
                    className="h-7 px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-semibold text-slate-700 inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>{lang === 'vi' ? 'Đặt lại' : 'Reset'}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      <QrScannerModal
        open={bankQrOpen}
        onClose={() => setBankQrOpen(false)}
        lang={lang}
        onDecoded={(parsed) => {
          const matchedBank = findBankByBin(parsed.bankBin);
          if (matchedBank) setBankBin(matchedBank.bin);
          if (parsed.accountNumber) setBankAccountNo(parsed.accountNumber);
          if (parsed.accountName && !bankAccountName.trim()) {
            setBankAccountName(parsed.accountName.toUpperCase());
          }
          onToast(
            lang === 'vi'
              ? `Đã điền ${matchedBank ? matchedBank.name : `BIN ${parsed.bankBin}`} · STK ${parsed.accountNumber}. Kiểm tra và bấm Lưu hồ sơ.`
              : `Filled ${matchedBank ? matchedBank.name : `BIN ${parsed.bankBin}`} · ${parsed.accountNumber}. Review and save profile.`,
          );
        }}
      />
    </div>
  );
};
