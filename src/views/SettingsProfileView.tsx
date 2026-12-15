import React, { useEffect, useMemo, useState } from 'react';
import {
  Building2,
  Settings,
  UserCircle,
} from 'lucide-react';
import {
  ContributionRequest,
  Cycle,
  Fund,
  Lang,
  LedgerTransaction,
  OfflineQueuedTx,
  PaymentAccount,
  SettlementItem,
  UserProfile,
  Workspace,
  WorkspaceMember,
} from '../types/ledger.ts';
import { clearWorkspaceSnapshotCache, countCachedWorkspaces } from '../core/offlineDb.ts';
import {
  DEFAULT_USER_PREFERENCES,
  saveUserPreferences,
} from '../core/userPreferences.ts';
import { buildSystemFullJsonExport } from '../core/exportEngine.ts';
import { fetchAllWorkspacesFullSnapshot } from '../services/ledger/offlineAndSharingService.ts';
import { useDict } from '../i18n/translations.ts';
import { useOnlineStatus } from '../hooks/usePWAInstall.ts';
import { PlatformBridge } from '../core/platformBridge.ts';
import { PersonalSettingsTab } from './settings/PersonalSettingsTab.tsx';
import { WorkspaceSettingsTab } from './settings/WorkspaceSettingsTab.tsx';
import { SystemSettingsTab } from './settings/SystemSettingsTab.tsx';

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
  isLocalMode?: boolean;
  signingInGoogle?: boolean;
  onRequestGoogleSignIn?: () => void;
  localSyncCount?: number;
  onOpenLocalSyncModal?: () => void;
  onClearAllLocalData?: () => Promise<void> | void;
  onExitLocalMode?: () => void;
  workspaces: Workspace[];
  workspace: Workspace | undefined;
  cycle: Cycle | undefined;
  cycles: Cycle[];
  members: WorkspaceMember[];
  funds: Fund[];
  accounts: PaymentAccount[];
  transactions: LedgerTransaction[];
  contributionRequests?: ContributionRequest[];
  settlementItems?: SettlementItem[];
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
  onNavigateFunds?: () => void;
  onToggleAdvancedMode: () => void;
  onToggleSimulatedOffline: () => void;
  onOpenImportDbModal?: () => void;
  onOpenShareSheet?: (opts?: { scenario?: 'summary' | 'reminder' | 'member'; memberId?: string }) => void;
  onSignOut: () => Promise<void>;
  onToast: (msg: string) => void;
}

export const SettingsProfileView: React.FC<SettingsProfileViewProps> = ({
  userUid,
  userEmail,
  userPhotoUrl = '',
  userProfile,
  isLocalMode = false,
  signingInGoogle = false,
  onRequestGoogleSignIn,
  localSyncCount = 0,
  onOpenLocalSyncModal,
  onClearAllLocalData,
  onExitLocalMode,
  workspaces,
  workspace,
  cycle,
  cycles,
  members,
  funds,
  accounts,
  transactions,
  contributionRequests,
  settlementItems,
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
  onNavigateFunds,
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

  // --- System Cache & System-Wide Export ---
  const [cachedWsCount, setCachedWsCount] = useState(0);
  const [clearingCache, setClearingCache] = useState(false);
  const [exportingSystem, setExportingSystem] = useState(false);
  const [exportSystemStatus, setExportSystemStatus] = useState('');
  const platform = useMemo(() => PlatformBridge.getPlatformInfo(), []);

  useEffect(() => {
    if (isLocalMode) {
      setCachedWsCount(0);
      return;
    }
    countCachedWorkspaces().then(setCachedWsCount);
  }, [workspaces.length, activeTab, isLocalMode]);

  const handleResetLocalPreferences = () => {
    saveUserPreferences({ ...DEFAULT_USER_PREFERENCES });
    onToast(
      lang === 'vi'
        ? 'Đã khôi phục toàn bộ tùy chọn cá nhân về mặc định.'
        : 'Reset all personal preferences to defaults.',
    );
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
      const fallbackDisplayName =
        userProfile?.display_name ||
        (actorMember?.user_id === userUid ? actorMember.display_name : '') ||
        userEmail;
      const res = buildSystemFullJsonExport({
        account: {
          uid: userUid,
          email: userEmail,
          display_name: fallbackDisplayName,
          preferred_lang: lang,
        },
        items,
      });
      PlatformBridge.triggerBlobDownload(res.blob, res.filename);
      onToast(
        lang === 'vi'
          ? `Đã xuất bản sao lưu (${res.workspaceCount} quỹ · ${res.totalRecords} bản ghi) thành ${res.filename}.`
          : `Exported account backup (${res.workspaceCount} workspaces · ${res.totalRecords} records).`,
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

      {/* TAB 1: CÁ NHÂN */}
      {activeTab === 'personal' && (
        <PersonalSettingsTab
          userUid={userUid}
          userEmail={userEmail}
          userPhotoUrl={userPhotoUrl}
          userProfile={userProfile}
          isLocalMode={isLocalMode}
          signingInGoogle={signingInGoogle}
          onRequestGoogleSignIn={onRequestGoogleSignIn}
          onExitLocalMode={onExitLocalMode}
          workspaces={workspaces}
          workspace={workspace}
          actorMember={actorMember}
          lang={lang}
          onChangeLang={onChangeLang}
          onUserProfileUpdated={onUserProfileUpdated}
          onSelectWorkspace={onSelectWorkspace}
          onSignOut={onSignOut}
          onToast={onToast}
          renderSwitchRow={renderSwitchRow}
        />
      )}

      {/* TAB 2: QUỸ HIỆN TẠI */}
      {activeTab === 'workspace' && workspace && (
        <WorkspaceSettingsTab
          userUid={userUid}
          isLocalMode={isLocalMode}
          workspace={workspace}
          cycle={cycle}
          cycles={cycles}
          members={members}
          funds={funds}
          accounts={accounts}
          transactions={transactions}
          contributionRequests={contributionRequests}
          settlementItems={settlementItems}
          actorMember={actorMember}
          lang={lang}
          onOpenPublicRoute={onOpenPublicRoute}
          onNavigateFunds={onNavigateFunds}
          onOpenShareSheet={onOpenShareSheet}
          onToast={onToast}
        />
      )}

      {/* TAB 3: HỆ THỐNG */}
      {activeTab === 'system' && (
        <SystemSettingsTab
          lang={lang}
          userUid={userUid}
          userEmail={userEmail}
          onToast={onToast}
          isOnline={isOnline}
          isLocalMode={isLocalMode}
          signingInGoogle={signingInGoogle}
          onRequestGoogleSignIn={onRequestGoogleSignIn}
          localSyncCount={localSyncCount}
          onOpenLocalSyncModal={onOpenLocalSyncModal}
          onClearAllLocalData={onClearAllLocalData}
          onlineStatusLabel={t.onlineStatus}
          offlineStatusLabel={t.offlineStatus}
          workspacesCount={workspaces.length}
          workspace={workspace}
          exportSystemStatus={exportSystemStatus}
          exportingSystem={exportingSystem}
          onExportFullSystem={() => void handleExportFullSystem()}
          onOpenImportDbModal={onOpenImportDbModal}
          offlineQueue={offlineQueue}
          cachedWsCount={cachedWsCount}
          clearingCache={clearingCache}
          onOpenOfflineSync={onOpenOfflineSync}
          onClearLocalCache={handleClearLocalCache}
          platform={platform}
          advancedMode={advancedMode}
          simulatedOffline={simulatedOffline}
          onToggleAdvancedMode={onToggleAdvancedMode}
          onToggleSimulatedOffline={onToggleSimulatedOffline}
          onResetLocalPreferences={handleResetLocalPreferences}
          renderSwitchRow={renderSwitchRow}
        />
      )}
    </div>
  );
};
