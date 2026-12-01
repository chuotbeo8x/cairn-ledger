import React, { useEffect, useMemo, useState } from 'react';
import {
  Archive,
  Building2,
  Check,
  Copy,
  Database,
  ExternalLink,
  Eye,
  EyeOff,
  Globe,
  HardDrive,
  LogOut,
  QrCode,
  RefreshCw,
  Save,
  Settings,
  Share2,
  Shield,
  ShieldAlert,
  SlidersHorizontal,
  Trash2,
  UserCircle,
  UserCog,
  Wifi,
  WifiOff,
} from 'lucide-react';
import {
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
  loadUserPreferences,
  saveUserPreferences,
  USER_PREFS_EVENT,
} from '../core/userPreferences.ts';
import {
  anonymizeMemberAccount,
  transferWorkspaceOwnership,
  updateCycleDetails,
  updateFundProfile,
  updateMemberProfile,
  updateUserDisplayName,
  updateWorkspaceSettings,
} from '../services/ledgerService.ts';
import { useDict } from '../i18n/translations.ts';
import { useOnlineStatus } from '../hooks/usePWAInstall.ts';
import { PWAInstallButton } from '../components/PWAInstallButton.tsx';
import { PlatformBridge } from '../core/platformBridge.ts';
import { AppSelect } from '../components/AppSelect.tsx';

export type SettingsSubTab =
  | 'personal_profile'
  | 'workspace_profile'
  | 'personal_settings'
  | 'workspace_settings'
  | 'system_settings';

interface SettingsProfileViewProps {
  userUid: string;
  userEmail: string;
  userProfile: UserProfile | null;
  workspaces: Workspace[];
  workspace: Workspace | undefined;
  cycle: Cycle | undefined;
  cycles: Cycle[];
  members: WorkspaceMember[];
  funds: Fund[];
  accounts: PaymentAccount[];
  transactions: LedgerTransaction[];
  actorMember: WorkspaceMember | undefined;
  offlineQueue: OfflineQueuedTx[];
  lang: Lang;
  advancedMode: boolean;
  simulatedOffline: boolean;
  initialSubTab?: SettingsSubTab;
  onChangeLang: (next: Lang) => Promise<void>;
  onUserProfileUpdated: (displayName: string) => void;
  onSelectWorkspace: (workspaceId: string) => void;
  onOpenPublicRoute: (publicToken: string) => void;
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
  userProfile,
  workspaces,
  workspace,
  cycle,
  cycles,
  members,
  funds,
  accounts,
  transactions,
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

  const [subTab, setSubTab] = useState<SettingsSubTab>(initialSubTab);

  // Sync subTab when parent triggers a specific initialSubTab (e.g., clicking profile vs settings)
  useEffect(() => {
    setSubTab(initialSubTab);
  }, [initialSubTab]);

  // --- 1. Personal Profile state ---
  const [displayName, setDisplayName] = useState(
    userProfile?.display_name || actorMember?.display_name || userEmail.split('@')[0] || '',
  );
  const [memberWeight, setMemberWeight] = useState<string>(String(actorMember?.default_weight ?? 1));
  const [bankBin, setBankBin] = useState(actorMember?.payment_bank_bin || '970436');
  const [bankAccountNo, setBankAccountNo] = useState(actorMember?.payment_account_no || '');
  const [bankAccountName, setBankAccountName] = useState(actorMember?.payment_account_name || '');
  const [savingProfile, setSavingProfile] = useState(false);
  const [personalQrUrl, setPersonalQrUrl] = useState('');
  const [revealPersonalQr, setRevealPersonalQr] = useState(false);
  const [confirmAnonymize, setConfirmAnonymize] = useState(false);
  const privacyActive = isGlobalPrivacyDisplayMaskEnabled();

  useEffect(() => {
    if (!privacyActive) setRevealPersonalQr(false);
  }, [privacyActive]);

  useEffect(() => {
    setDisplayName(userProfile?.display_name || actorMember?.display_name || userEmail.split('@')[0] || '');
  }, [userProfile?.display_name, actorMember?.display_name, userEmail]);

  useEffect(() => {
    setMemberWeight(String(actorMember?.default_weight ?? 1));
    setBankBin(actorMember?.payment_bank_bin || '970436');
    setBankAccountNo(actorMember?.payment_account_no || '');
    setBankAccountName(actorMember?.payment_account_name || '');
  }, [actorMember?.id, actorMember?.default_weight, actorMember?.payment_bank_bin, actorMember?.payment_account_no, actorMember?.payment_account_name]);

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
    renderQrDataUrl(payload, 168)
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

  // --- 2. Workspace & Fund Profile state ---
  const [wsName, setWsName] = useState(workspace?.name || '');
  const [savingWsProfile, setSavingWsProfile] = useState(false);
  const [editingFundId, setEditingFundId] = useState<string | null>(null);
  const [fundEditName, setFundEditName] = useState('');
  const [fundEditCode, setFundEditCode] = useState('');
  const [fundEditCap, setFundEditCap] = useState<number>(0);
  const [fundEditActive, setFundEditActive] = useState(true);
  const [savingFund, setSavingFund] = useState(false);

  // Active cycle editing state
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

  // --- 3. Personal Settings state ---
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

  // --- 4. Workspace Settings state ---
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

  // --- 5. System Settings state ---
  const [cachedWsCount, setCachedWsCount] = useState(0);
  const [clearingCache, setClearingCache] = useState(false);

  useEffect(() => {
    countCachedWorkspaces().then(setCachedWsCount);
  }, [workspaces.length, subTab]);

  const isOwner = Boolean(workspace && workspace.owner_uid === userUid);
  const canManageWorkspace =
    isOwner || actorMember?.base_role === 'OWNER' || actorMember?.base_role === 'ADMIN';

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

  const initials = useMemo(() => {
    const parts = (displayName || userEmail || 'U').trim().split(/\s+/);
    if (parts.length >= 2) return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
    return (parts[0]?.slice(0, 2) || 'U').toUpperCase();
  }, [displayName, userEmail]);

  const handleSavePersonalProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!displayName.trim()) {
      onToast(lang === 'vi' ? 'Vui lòng nhập tên hiển thị.' : 'Display name is required.');
      return;
    }
    setSavingProfile(true);
    try {
      const cleanName = await updateUserDisplayName(userUid, displayName);
      onUserProfileUpdated(cleanName);
      if (workspace && actorMember) {
        await updateMemberProfile({
          workspaceId: workspace.id,
          member: actorMember,
          displayName: cleanName,
          defaultWeight: Number(memberWeight) || 1,
          paymentBankBin: bankBin,
          paymentAccountNo: bankAccountNo,
          paymentAccountName: bankAccountName,
          actor: actorMember,
        });
      }
      onToast(
        lang === 'vi'
          ? 'Đã cập nhật hồ sơ cá nhân & tài khoản nhận tiền.'
          : 'Personal profile and payout account updated.',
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
          ? `Đã ẩn danh thông tin cá nhân thành "${codeLabel}" (lịch sử giao dịch được giữ nguyên).`
          : `Scrubbed personal info to "${codeLabel}" while preserving ledger history.`,
      );
    } catch (err) {
      onToast((err as Error).message);
    }
  };

  const handleSaveWorkspaceProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!workspace || !actorMember || !wsName.trim()) return;
    setSavingWsProfile(true);
    try {
      await updateWorkspaceSettings(
        workspace.id,
        { name: wsName.trim() },
        { id: actorMember.id, name: actorMember.display_name },
      );
      onToast(lang === 'vi' ? 'Đã cập nhật tên hồ sơ quỹ.' : 'Workspace profile updated.');
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setSavingWsProfile(false);
    }
  };

  const startEditFund = (f: Fund) => {
    setEditingFundId(f.id);
    setFundEditName(f.name);
    setFundEditCode(f.code);
    setFundEditCap(f.budget_cap);
    setFundEditActive(f.is_active);
  };

  const handleSaveFund = async (fund: Fund) => {
    if (!workspace || !actorMember) return;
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
      onToast(
        lang === 'vi' ? `Đã cập nhật quỹ "${fundEditName}".` : `Updated fund "${fundEditName}".`,
      );
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setSavingFund(false);
    }
  };

  const handleSaveCycle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!workspace || !cycle || !actorMember || cycle.status === 'CLOSED') return;
    setSavingCycle(true);
    try {
      const effectiveSettlement: SettlementMode =
        workspace.mode === 'ORGANIZATION' ? 'POOL_ONLY' : cycleSettlementMode;
      await updateCycleDetails({
        workspaceId: workspace.id,
        cycle,
        name: cycleName,
        endDate: cycleEndDate,
        settlementMode: effectiveSettlement,
        rolloverMode: cycleRolloverMode,
        actor: actorMember,
      });
      onToast(lang === 'vi' ? 'Đã cập nhật thông tin kỳ quỹ hiện tại.' : 'Active cycle updated.');
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setSavingCycle(false);
    }
  };

  const handleSaveWorkspaceSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!workspace || !actorMember) return;
    setSavingWsSettings(true);
    try {
      const effectiveApproval =
        workspace.mode === 'ORGANIZATION'
          ? true
          : workspace.mode === 'PERSONAL'
            ? false
            : approvalRequired;
      const effectiveSettlement: SettlementMode =
        workspace.mode === 'ORGANIZATION' ? 'POOL_ONLY' : settlementMode;
      await updateWorkspaceSettings(
        workspace.id,
        {
          approval_required: effectiveApproval,
          default_settlement_mode: effectiveSettlement,
          default_rollover_mode: rolloverMode,
        },
        { id: actorMember.id, name: actorMember.display_name },
      );
      onToast(lang === 'vi' ? 'Đã lưu cài đặt vận hành quỹ.' : 'Workspace settings saved.');
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setSavingWsSettings(false);
    }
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
            ? 'Đã đưa không gian quỹ vào trạng thái lưu trữ.'
            : 'Workspace archived.'
          : lang === 'vi'
            ? 'Đã khôi phục không gian quỹ hoạt động.'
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
          ? 'Đã xóa bộ nhớ đệm cục bộ. Dữ liệu trên máy chủ vẫn an toàn.'
          : 'Cleared local cache. Cloud data remains untouched.',
      );
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setClearingCache(false);
    }
  };

  const tabs: Array<{ id: SettingsSubTab; label: string; icon: React.ReactNode }> = [
    {
      id: 'personal_profile',
      label: lang === 'vi' ? 'Hồ sơ cá nhân' : 'Personal Profile',
      icon: <UserCircle className="w-4 h-4" />,
    },
    {
      id: 'workspace_profile',
      label: lang === 'vi' ? 'Hồ sơ quỹ' : 'Workspace Profile',
      icon: <Building2 className="w-4 h-4" />,
    },
    {
      id: 'personal_settings',
      label: lang === 'vi' ? 'Cài đặt cá nhân' : 'Personal Settings',
      icon: <SlidersHorizontal className="w-4 h-4" />,
    },
    {
      id: 'workspace_settings',
      label: lang === 'vi' ? 'Cài đặt quỹ' : 'Workspace Settings',
      icon: <Shield className="w-4 h-4" />,
    },
    {
      id: 'system_settings',
      label: lang === 'vi' ? 'Cài đặt hệ thống' : 'System Settings',
      icon: <Settings className="w-4 h-4" />,
    },
  ];

  const activeBank = findBankByBin(bankBin);

  return (
    <div className="space-y-6">
      {/* Page Title & 5-Section Segmented Control */}
      <div className="space-y-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 tracking-tight">
            {lang === 'vi' ? 'Hồ sơ & Cài đặt' : 'Profile & Settings'}
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            {lang === 'vi'
              ? 'Quản lý thông tin cá nhân, hồ sơ quỹ, quy tắc vận hành và cấu hình hệ thống.'
              : 'Manage your personal profile, workspace identity, governance rules, and system preferences.'}
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl overflow-x-auto">
          {tabs.map((tab) => {
            const active = subTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSubTab(tab.id)}
                className={`min-h-[40px] px-3.5 py-2 rounded-lg text-xs font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.icon}
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* ================================================================= */}
      {/* 1. HỒ SƠ CÁ NHÂN (PERSONAL PROFILE)                               */}
      {/* ================================================================= */}
      {subTab === 'personal_profile' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <form
            onSubmit={handleSavePersonalProfile}
            className="lg:col-span-8 bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-6"
          >
            {/* Identity Header */}
            <div className="flex items-center gap-4 pb-5 border-b border-slate-100">
              <div className="w-14 h-14 rounded-2xl bg-brand text-white hover:bg-brand-hover font-bold text-lg flex items-center justify-center shrink-0">
                {initials}
              </div>
              <div className="min-w-0">
                <h2 className="text-base font-bold text-slate-900 truncate">
                  {displayName || userEmail}
                </h2>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 mt-0.5">
                  <span className="truncate">{maskEmailAddress(userEmail)}</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {workspaces.length} {lang === 'vi' ? 'không gian quỹ' : 'workspaces'}
                  </span>
                  {actorMember && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-medium text-emerald-700">
                        {t.roles[actorMember.base_role]}
                      </span>
                    </>
                  )}
                </div>
              </div>
            </div>

            {/* Basic Identity Inputs */}
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-4">
              <div className="sm:col-span-8 space-y-1.5">
                <label className="text-xs font-medium text-slate-600">
                  {lang === 'vi' ? 'Tên hiển thị' : 'Display Name'}
                </label>
                <input
                  type="text"
                  required
                  maxLength={120}
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="w-full h-11 rounded-xl border border-slate-200 px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand/30"
                />
              </div>
              <div className="sm:col-span-4 space-y-1.5">
                <label className="text-xs font-medium text-slate-600">
                  {lang === 'vi' ? 'Số suất chia mặc định' : 'Default Shares'}
                </label>
                <input
                  type="number"
                  step="0.5"
                  min="0.5"
                  max="100"
                  disabled={!actorMember}
                  value={memberWeight}
                  onChange={(e) => setMemberWeight(e.target.value)}
                  className="w-full h-11 rounded-xl border border-slate-200 px-3 text-sm font-mono tabular-nums text-slate-900 disabled:bg-slate-50"
                />
              </div>
            </div>

            {/* Personal Bank Account for Payouts / VietQR */}
            <div className="pt-4 border-t border-slate-100 space-y-4">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  {lang === 'vi'
                    ? 'Tài khoản nhận tiền cá nhân (VietQR)'
                    : 'Personal Payout Account (VietQR)'}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {lang === 'vi'
                    ? 'Dùng để nhận tiền hoàn ứng, chia tiền dư hoặc chuyển khoản quyết toán từ các thành viên khác.'
                    : 'Used to receive reimbursements and settlement payouts from other members.'}
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-slate-600">
                    {lang === 'vi' ? 'Ngân hàng' : 'Bank'}
                  </label>
                  <AppSelect
                    value={bankBin}
                    onChange={setBankBin}
                    disabled={!actorMember}
                    searchable
                    className="w-full h-11 text-sm"
                    options={VIETNAM_BANKS.map((b) => ({
                      value: b.bin,
                      label: `${b.shortName} — ${b.name}`,
                    }))}
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-slate-600">
                    {lang === 'vi' ? 'Số tài khoản' : 'Account Number'}
                  </label>
                  <input
                    type="text"
                    maxLength={32}
                    disabled={!actorMember}
                    value={bankAccountNo}
                    onChange={(e) => setBankAccountNo(e.target.value)}
                    placeholder="VD: 19036888999"
                    className="w-full h-11 rounded-xl border border-slate-200 px-3 text-sm font-mono tabular-nums disabled:bg-slate-50"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-slate-600">
                    {lang === 'vi' ? 'Tên chủ tài khoản' : 'Account Holder'}
                  </label>
                  <input
                    type="text"
                    maxLength={120}
                    disabled={!actorMember}
                    value={bankAccountName}
                    onChange={(e) => setBankAccountName(e.target.value)}
                    placeholder="VD: NGUYEN MINH ANH"
                    className="w-full h-11 rounded-xl border border-slate-200 px-3 text-sm uppercase disabled:bg-slate-50"
                  />
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="submit"
                disabled={savingProfile}
                className="min-h-[42px] px-5 rounded-xl bg-brand text-white text-xs font-semibold hover:bg-brand-hover disabled:opacity-50 inline-flex items-center gap-2 whitespace-nowrap"
              >
                <Save className="w-4 h-4" />
                <span>
                  {savingProfile
                    ? lang === 'vi'
                      ? 'Đang lưu...'
                      : 'Saving...'
                    : lang === 'vi'
                      ? 'Lưu hồ sơ cá nhân'
                      : 'Save Personal Profile'}
                </span>
              </button>
            </div>
          </form>

          {/* Right Column: VietQR Preview + Joined Workspaces + Privacy */}
          <div className="lg:col-span-4 space-y-5">
            {/* Personal VietQR Preview */}
            <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900">
                  {lang === 'vi' ? 'Mã VietQR nhận tiền' : 'Personal VietQR'}
                </h3>
                <QrCode className="w-4 h-4 text-slate-400" />
              </div>
              {personalQrUrl ? (
                <div className="flex flex-col items-center text-center space-y-2 pt-1">
                  <div className="relative rounded-xl border border-slate-100 p-1.5 bg-white overflow-hidden">
                    <img
                      src={personalQrUrl}
                      alt="VietQR cá nhân"
                      className={`w-40 h-40 transition-all duration-200 ${
                        privacyActive && !revealPersonalQr ? 'blur-md opacity-40 select-none' : ''
                      }`}
                    />
                    {privacyActive && !revealPersonalQr && (
                      <button
                        type="button"
                        onClick={() => setRevealPersonalQr(true)}
                        className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-white/60 text-slate-900 text-xs font-semibold hover:bg-white/75"
                      >
                        <Eye className="w-4 h-4" />
                        <span>{lang === 'vi' ? 'Hiện QR' : 'Reveal QR'}</span>
                      </button>
                    )}
                    {privacyActive && revealPersonalQr && (
                      <button
                        type="button"
                        onClick={() => setRevealPersonalQr(false)}
                        className="absolute top-1.5 right-1.5 h-6 px-1.5 rounded-md bg-slate-900/80 text-white text-[10px] font-semibold inline-flex items-center"
                      >
                        <EyeOff className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                  <div className="text-xs font-semibold text-slate-900">
                    {activeBank?.name || bankBin}
                  </div>
                  <div className="text-xs font-mono tabular-nums text-slate-600">
                    {maskBankAccount(bankAccountNo)}{' '}
                    {bankAccountName ? `· ${maskDisplayName(bankAccountName)}` : ''}
                  </div>
                </div>
              ) : (
                <p className="text-xs text-slate-500 leading-relaxed">
                  {lang === 'vi'
                    ? 'Nhập số tài khoản ngân hàng bên cạnh để tạo sẵn mã VietQR nhận tiền hoàn hoặc quyết toán.'
                    : 'Enter your bank account number to generate your personal VietQR payout code.'}
                </p>
              )}
            </div>

            {/* Joined Workspaces Quick Switch */}
            <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
              <h3 className="text-sm font-bold text-slate-900">
                {lang === 'vi' ? 'Không gian quỹ đang tham gia' : 'Your Workspaces'}
              </h3>
              {workspaces.length === 0 ? (
                <p className="text-xs text-slate-500">
                  {lang === 'vi' ? 'Chưa tham gia không gian quỹ nào.' : 'No workspaces joined yet.'}
                </p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {workspaces.map((ws) => (
                    <div key={ws.id} className="py-2.5 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900 truncate">
                          {ws.name}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {t.modes[ws.mode]} · {ws.base_currency}
                          {ws.archived && (lang === 'vi' ? ' · Đã lưu trữ' : ' · Archived')}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onSelectWorkspace(ws.id)}
                        disabled={ws.id === workspace?.id}
                        className={`min-h-[32px] px-2.5 rounded-lg text-[11px] font-semibold whitespace-nowrap shrink-0 ${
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
                            ? 'Chuyển sang'
                            : 'Switch'}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Privacy / Account Anonymization */}
            {workspace && actorMember && actorMember.status === 'ACTIVE' && (
              <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
                <h3 className="text-sm font-bold text-slate-900">
                  {lang === 'vi' ? 'Quyền riêng tư trên sổ quỹ' : 'Ledger Privacy'}
                </h3>
                <p className="text-xs text-slate-500 leading-relaxed">
                  {lang === 'vi'
                    ? 'Nếu rời khỏi quỹ này và muốn xóa danh tính, bạn có thể ẩn danh tên và số tài khoản thành mã riêng "Cựu thành viên #XXXX" mà vẫn giữ toàn vẹn số liệu kế toán lịch sử.'
                    : 'Scrub your name and payout info in this workspace to a unique code "Former Member #XXXX" while preserving immutable historical entries.'}
                </p>
                {!confirmAnonymize ? (
                  <button
                    type="button"
                    onClick={() => setConfirmAnonymize(true)}
                    className="min-h-[38px] px-3.5 rounded-xl border border-red-200 text-xs font-semibold text-red-700 hover:bg-red-50 whitespace-nowrap"
                  >
                    {lang === 'vi' ? 'Ẩn danh hồ sơ trong quỹ này' : 'Anonymize in This Workspace'}
                  </button>
                ) : (
                  <div className="space-y-2 pt-1">
                    <p className="text-xs font-medium text-red-700">
                      {lang === 'vi'
                        ? 'Xác nhận xóa thông tin cá nhân và đổi tên thành "Cựu thành viên"?'
                        : 'Confirm scrubbing personal info to "Former Member"?'}
                    </p>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleSelfAnonymize}
                        className="min-h-[36px] px-3 rounded-lg bg-red-600 text-white text-xs font-semibold hover:bg-red-700"
                      >
                        {t.common.confirm}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmAnonymize(false)}
                        className="min-h-[36px] px-3 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600"
                      >
                        {t.common.cancel}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* 2. HỒ SƠ QUỸ (WORKSPACE & PURPOSE FUNDS PROFILE)                  */}
      {/* ================================================================= */}
      {subTab === 'workspace_profile' && (
        <div className="space-y-5">
          {!workspace ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-6 text-sm text-slate-500">
              {lang === 'vi'
                ? 'Chưa chọn không gian quỹ nào.'
                : 'No active workspace selected.'}
            </div>
          ) : (
            <>
              {/* Workspace Identity Card */}
              <form
                onSubmit={handleSaveWorkspaceProfile}
                className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-5"
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-4 border-b border-slate-100">
                  <div>
                    <h2 className="text-base font-bold text-slate-900">{workspace.name}</h2>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 mt-1">
                      <span>
                        {lang === 'vi' ? 'Mô hình:' : 'Mode:'}{' '}
                        <strong className="text-slate-700">{t.modes[workspace.mode]}</strong>
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {lang === 'vi' ? 'Tiền tệ gốc:' : 'Currency:'}{' '}
                        <strong className="font-mono text-slate-700">{workspace.base_currency}</strong>
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {lang === 'vi' ? 'Tạo ngày:' : 'Created:'}{' '}
                        <span className="font-mono tabular-nums">{formatDate(workspace.created_at)}</span>
                      </span>
                      {workspace.archived && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-semibold text-amber-700">
                            {lang === 'vi' ? 'Đang lưu trữ' : 'Archived'}
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  {cycle && (
                    <div className="flex items-center gap-2 shrink-0 flex-wrap">
                      {onOpenShareSheet ? (
                        <button
                          type="button"
                          onClick={() => onOpenShareSheet({ scenario: 'summary' })}
                          className="min-h-[38px] px-3.5 rounded-xl bg-brand text-white hover:bg-brand-hover text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shadow-xs"
                        >
                          <Share2 className="w-3.5 h-3.5" />
                          <span>{lang === 'vi' ? 'Chia sẻ & Thu quỹ' : 'Share & Collect'}</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={async () => {
                            const url = `${window.location.origin}/p/${cycle.public_token}`;
                            await PlatformBridge.copyText(url);
                            onToast(
                              lang === 'vi'
                                ? 'Đã sao chép link trang chia sẻ công khai.'
                                : 'Copied public share link.',
                            );
                          }}
                          className="min-h-[38px] px-3 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 whitespace-nowrap"
                        >
                          <Copy className="w-3.5 h-3.5" />
                          <span>{t.common.copyPublicLink}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onOpenPublicRoute(cycle.public_token)}
                        className="min-h-[38px] px-3 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>{t.common.publicLink}</span>
                      </button>
                    </div>
                  )}
                </div>

                {/* Key Workspace Counters */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                  <div className="space-y-0.5">
                    <div className="text-xs text-slate-500">
                      {lang === 'vi' ? 'Thành viên hoạt động' : 'Active Members'}
                    </div>
                    <div className="text-lg font-bold font-mono tabular-nums text-slate-900">
                      {members.filter((m) => m.status === 'ACTIVE').length}
                    </div>
                  </div>
                  <div className="space-y-0.5">
                    <div className="text-xs text-slate-500">
                      {lang === 'vi' ? 'Quỹ mục đích' : 'Purpose Funds'}
                    </div>
                    <div className="text-lg font-bold font-mono tabular-nums text-slate-900">
                      {funds.length}
                    </div>
                  </div>
                  <div className="space-y-0.5">
                    <div className="text-xs text-slate-500">
                      {lang === 'vi' ? 'Tài khoản tiền' : 'Payment Accounts'}
                    </div>
                    <div className="text-lg font-bold font-mono tabular-nums text-slate-900">
                      {accounts.length}
                    </div>
                  </div>
                  <div className="space-y-0.5">
                    <div className="text-xs text-slate-500">
                      {lang === 'vi' ? 'Tổng giao dịch / Kỳ quỹ' : 'Entries / Cycles'}
                    </div>
                    <div className="text-lg font-bold font-mono tabular-nums text-slate-900">
                      {transactions.length} / {cycles.length}
                    </div>
                  </div>
                </div>

                {/* Editable Workspace Name */}
                <div className="pt-4 border-t border-slate-100 flex flex-col sm:flex-row sm:items-end gap-3">
                  <div className="flex-1 space-y-1.5">
                    <label className="text-xs font-medium text-slate-600">
                      {lang === 'vi' ? 'Tên hiển thị của không gian quỹ' : 'Workspace Name'}
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={120}
                      disabled={!canManageWorkspace}
                      value={wsName}
                      onChange={(e) => setWsName(e.target.value)}
                      className="w-full h-11 rounded-xl border border-slate-200 px-3 text-sm text-slate-900 disabled:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-brand/30"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={savingWsProfile || !canManageWorkspace}
                    className="min-h-[44px] px-5 rounded-xl bg-brand text-white text-xs font-semibold hover:bg-brand-hover disabled:opacity-50 inline-flex items-center justify-center gap-2 whitespace-nowrap"
                  >
                    <Save className="w-4 h-4" />
                    <span>{lang === 'vi' ? 'Cập nhật tên quỹ' : 'Save Name'}</span>
                  </button>
                </div>
              </form>

              {/* Purpose Funds Directory (Editable Fund Profiles) */}
              <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    {lang === 'vi'
                      ? 'Hồ sơ từng Quỹ mục đích trong không gian này'
                      : 'Purpose Fund Profiles'}
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {lang === 'vi'
                      ? 'Chỉnh sửa tên quỹ, mã viết tắt, hạn mức ngân sách và trạng thái hoạt động.'
                      : 'Edit each fund name, short code, budget limit, and active status.'}
                  </p>
                </div>

                {funds.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    {lang === 'vi' ? 'Chưa có quỹ mục đích nào.' : 'No funds created yet.'}
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {funds.map((f) => {
                      const isEditing = editingFundId === f.id;
                      if (isEditing) {
                        return (
                          <div key={f.id} className="py-3.5 space-y-3">
                            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                              <div className="sm:col-span-5 space-y-1">
                                <label className="text-[11px] font-medium text-slate-500">
                                  {lang === 'vi' ? 'Tên quỹ' : 'Fund Name'}
                                </label>
                                <input
                                  type="text"
                                  maxLength={120}
                                  value={fundEditName}
                                  onChange={(e) => setFundEditName(e.target.value)}
                                  className="w-full h-10 rounded-lg border border-slate-200 px-3 text-xs"
                                />
                              </div>
                              <div className="sm:col-span-2 space-y-1">
                                <label className="text-[11px] font-medium text-slate-500">
                                  {lang === 'vi' ? 'Mã quỹ' : 'Code'}
                                </label>
                                <input
                                  type="text"
                                  maxLength={24}
                                  value={fundEditCode}
                                  onChange={(e) => setFundEditCode(e.target.value)}
                                  className="w-full h-10 rounded-lg border border-slate-200 px-3 text-xs font-mono uppercase"
                                />
                              </div>
                              <div className="sm:col-span-3 space-y-1">
                                <label className="text-[11px] font-medium text-slate-500">
                                  {lang === 'vi' ? 'Hạn mức ngân sách' : 'Budget Cap'}
                                </label>
                                <input
                                  type="number"
                                  min={0}
                                  value={fundEditCap}
                                  onChange={(e) =>
                                    setFundEditCap(Math.max(0, Math.round(Number(e.target.value) || 0)))
                                  }
                                  className="w-full h-10 rounded-lg border border-slate-200 px-3 text-xs font-mono tabular-nums"
                                />
                              </div>
                              <div className="sm:col-span-2 space-y-1">
                                <label className="text-[11px] font-medium text-slate-500">
                                  {lang === 'vi' ? 'Trạng thái' : 'Status'}
                                </label>
                                <AppSelect
                                  value={fundEditActive ? 'active' : 'paused'}
                                  onChange={(val) => setFundEditActive(val === 'active')}
                                  className="w-full rounded-lg"
                                  options={[
                                    { value: 'active', label: lang === 'vi' ? 'Đang dùng' : 'Active' },
                                    { value: 'paused', label: lang === 'vi' ? 'Tạm ngưng' : 'Paused' },
                                  ]}
                                />
                              </div>
                            </div>
                            <div className="flex items-center justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => setEditingFundId(null)}
                                className="min-h-[36px] px-3 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600"
                              >
                                {t.common.cancel}
                              </button>
                              <button
                                type="button"
                                disabled={savingFund}
                                onClick={() => handleSaveFund(f)}
                                className="min-h-[36px] px-4 rounded-lg bg-brand text-white hover:bg-brand-hover text-xs font-semibold disabled:opacity-50"
                              >
                                {savingFund ? '...' : lang === 'vi' ? 'Lưu thay đổi' : 'Save'}
                              </button>
                            </div>
                          </div>
                        );
                      }

                      return (
                        <div
                          key={f.id}
                          className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <div className="text-sm font-semibold text-slate-900 truncate">
                              {f.name}
                            </div>
                            <div className="flex flex-wrap items-center gap-x-2 text-xs text-slate-500 mt-0.5">
                              <span className="font-mono">{f.code}</span>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums">
                                {f.budget_cap > 0
                                  ? `${lang === 'vi' ? 'Hạn mức' : 'Cap'}: ${formatCurrency(f.budget_cap, workspace.base_currency)}`
                                  : lang === 'vi'
                                    ? 'Không giới hạn hạn mức'
                                    : 'No budget cap'}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span className={f.is_active ? 'text-emerald-700 font-medium' : 'text-amber-700 font-medium'}>
                                {f.is_active
                                  ? lang === 'vi'
                                    ? 'Đang hoạt động'
                                    : 'Active'
                                  : lang === 'vi'
                                    ? 'Tạm ngưng'
                                    : 'Paused'}
                              </span>
                            </div>
                          </div>
                          {canManageWorkspace && (
                            <button
                              type="button"
                              onClick={() => startEditFund(f)}
                              className="min-h-[36px] px-3 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 self-start sm:self-auto whitespace-nowrap"
                            >
                              {lang === 'vi' ? 'Chỉnh sửa' : 'Edit'}
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Active Cycle Edit Card */}
              {cycle && cycle.status !== 'CLOSED' && (
                <form
                  onSubmit={handleSaveCycle}
                  className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-100">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900">
                        {lang === 'vi' ? 'Chỉnh sửa kỳ quỹ hiện tại' : 'Edit Active Cycle'}
                      </h3>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {lang === 'vi'
                          ? 'Cập nhật tên kỳ, ngày kết thúc dự kiến và chế độ quyết toán / chuyển số dư trước khi chốt sổ.'
                          : 'Update cycle name, target end date, settlement, and rollover rules before closing.'}
                      </p>
                    </div>
                    <span className="text-xs font-semibold text-emerald-700 shrink-0">
                      {t.cycleStatuses[cycle.status]}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    <div className="space-y-1.5">
                      <label className="text-xs font-medium text-slate-600">
                        {lang === 'vi' ? 'Tên kỳ quỹ' : 'Cycle Name'}
                      </label>
                      <input
                        type="text"
                        required
                        maxLength={120}
                        disabled={!canManageWorkspace}
                        value={cycleName}
                        onChange={(e) => setCycleName(e.target.value)}
                        className="w-full h-11 rounded-xl border border-slate-200 px-3 text-sm text-slate-900 disabled:bg-slate-50"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label className="text-xs font-medium text-slate-600">
                        {lang === 'vi' ? 'Ngày kết thúc dự kiến' : 'Target End Date'}
                      </label>
                      <input
                        type="date"
                        disabled={!canManageWorkspace}
                        value={cycleEndDate}
                        onChange={(e) => setCycleEndDate(e.target.value)}
                        className="w-full h-11 rounded-xl border border-slate-200 px-3 text-sm font-mono text-slate-900 disabled:bg-slate-50"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label className="text-xs font-medium text-slate-600">
                        {lang === 'vi' ? 'Cơ chế quyết toán' : 'Settlement Mode'}
                      </label>
                      <AppSelect
                        disabled={!canManageWorkspace || workspace.mode === 'ORGANIZATION'}
                        value={workspace.mode === 'ORGANIZATION' ? 'POOL_ONLY' : cycleSettlementMode}
                        onChange={(val) => setCycleSettlementMode(val as SettlementMode)}
                        className="w-full h-11 text-sm"
                        options={[
                          { value: 'POOL_ONLY', label: lang === 'vi' ? 'Thanh toán qua Quỹ chung' : 'Pool Only' },
                          ...(workspace.mode !== 'ORGANIZATION'
                            ? [
                                { value: 'P2P_ONLY', label: lang === 'vi' ? 'Chuyển trực tiếp giữa thành viên' : 'Direct P2P' },
                                { value: 'HYBRID', label: lang === 'vi' ? 'Kết hợp Quỹ chung & Ứng chi' : 'Hybrid (Pool + P2P)' },
                              ]
                            : []),
                        ]}
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label className="text-xs font-medium text-slate-600">
                        {lang === 'vi' ? 'Xử lý số dư cuối kỳ' : 'Rollover Mode'}
                      </label>
                      <AppSelect
                        disabled={!canManageWorkspace}
                        value={cycleRolloverMode}
                        onChange={(val) => setCycleRolloverMode(val as RolloverMode)}
                        className="w-full h-11 text-sm"
                        options={[
                          { value: 'FULL_ROLLOVER', label: lang === 'vi' ? 'Chuyển toàn bộ sang kỳ mới' : 'Full Rollover' },
                          { value: 'POOL_ONLY_ROLLOVER', label: lang === 'vi' ? 'Chỉ kết chuyển Quỹ chung' : 'Pool Only Rollover' },
                          { value: 'PARTIAL_ROLLOVER', label: lang === 'vi' ? 'Chốt khách vãng lai, giữ nhóm chính' : 'Partial Rollover' },
                        ]}
                      />
                    </div>
                  </div>

                  {canManageWorkspace && (
                    <div className="flex justify-end pt-1">
                      <button
                        type="submit"
                        disabled={savingCycle}
                        className="min-h-[42px] px-5 rounded-xl bg-brand text-white text-xs font-semibold hover:bg-brand-hover disabled:opacity-50 inline-flex items-center gap-2 whitespace-nowrap"
                      >
                        <Save className="w-4 h-4" />
                        <span>
                          {savingCycle
                            ? lang === 'vi'
                              ? 'Đang lưu...'
                              : 'Saving...'
                            : lang === 'vi'
                              ? 'Lưu kỳ quỹ'
                              : 'Save Cycle'}
                        </span>
                      </button>
                    </div>
                  )}
                </form>
              )}
            </>
          )}
        </div>
      )}

      {/* ================================================================= */}
      {/* 3. CÀI ĐẶT CÁ NHÂN (PERSONAL SETTINGS)                            */}
      {/* ================================================================= */}
      {subTab === 'personal_settings' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-8 bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-6">
            {/* Language */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-5 border-b border-slate-100">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  {lang === 'vi' ? 'Ngôn ngữ hiển thị' : 'Display Language'}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {lang === 'vi'
                    ? 'Đồng bộ tự động theo tài khoản trên mọi thiết bị của bạn.'
                    : 'Synced to your account across desktop and mobile devices.'}
                </p>
              </div>
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl self-start sm:self-auto">
                <button
                  type="button"
                  onClick={() => onChangeLang('vi')}
                  className={`min-h-[36px] px-3.5 rounded-lg text-xs font-semibold whitespace-nowrap ${
                    lang === 'vi' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600'
                  }`}
                >
                  Tiếng Việt
                </button>
                <button
                  type="button"
                  onClick={() => onChangeLang('en')}
                  className={`min-h-[36px] px-3.5 rounded-lg text-xs font-semibold whitespace-nowrap ${
                    lang === 'en' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600'
                  }`}
                >
                  English
                </button>
              </div>
            </div>

            {/* Default Quick Entry Settings */}
            <div className="space-y-4 pb-5 border-b border-slate-100">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  {lang === 'vi' ? 'Mặc định khi ghi Thu / Chi nhanh' : 'Quick Entry Defaults'}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {lang === 'vi'
                    ? 'Tự động điền sẵn tiền tệ và kiểu chia tiền mỗi khi bạn mở phiếu nhập mới.'
                    : 'Pre-select currency and split method whenever you open the transaction composer.'}
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-slate-600">
                    {lang === 'vi' ? 'Tiền tệ mặc định' : 'Default Currency'}
                  </label>
                  <AppSelect
                    value={prefs.defaultCurrency}
                    onChange={(val) => updatePref('defaultCurrency', val)}
                    className="w-full h-11 font-mono text-sm"
                    options={CURRENCIES.map((c) => ({ value: c, label: c }))}
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-slate-600">
                    {lang === 'vi' ? 'Kiểu chia tiền mặc định' : 'Default Split Method'}
                  </label>
                  <AppSelect
                    value={prefs.defaultSplitMode}
                    onChange={(val) =>
                      updatePref(
                        'defaultSplitMode',
                        val as UserPreferences['defaultSplitMode'],
                      )
                    }
                    className="w-full h-11 text-sm"
                    options={[
                      { value: 'EQUAL', label: lang === 'vi' ? 'Chia đều' : 'Equal Split' },
                      { value: 'WEIGHTED', label: lang === 'vi' ? 'Chia theo số suất' : 'By Shares' },
                      { value: 'EXACT_AMOUNT', label: lang === 'vi' ? 'Nhập số tiền cụ thể' : 'Exact Amounts' },
                      { value: 'PERCENTAGE', label: lang === 'vi' ? 'Chia theo phần trăm (%)' : 'Percentage (%)' },
                    ]}
                  />
                </div>
              </div>
            </div>

            {/* Privacy Mode Settings */}
            <div className="space-y-4 pb-5 border-b border-slate-100">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                    <EyeOff className="w-4 h-4 text-slate-500" />
                    <span>{lang === 'vi' ? 'Chế độ riêng tư' : 'Privacy Mode'}</span>
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {lang === 'vi'
                      ? 'Che số dư, số tiền giao dịch, số tài khoản ngân hàng, email và làm mờ mã QR khi mở app ở nơi công cộng hoặc chia sẻ màn hình. Phím tắt nhanh: Alt + P.'
                      : 'Mask balances, amounts, bank account numbers, email, and blur QR codes when presenting or using the app in public. Shortcut: Alt + P.'}
                  </p>
                </div>
              </div>

              <div className="space-y-3.5">
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <div className="text-sm font-semibold text-slate-900">
                      {lang === 'vi' ? 'Ẩn số dư & số tiền trên màn hình' : 'Mask Balances & Amounts'}
                    </div>
                    <div className="text-xs text-slate-500">
                      {lang === 'vi'
                        ? 'Hiển thị •••••• ₫ trên toàn bộ màn hình. Xuất file Excel/ZIP và ô nhập phiếu vẫn dùng số liệu thật.'
                        : 'Display •••••• across all screens. Exports and transaction entry forms remain exact.'}
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={prefs.privacyMode}
                    onClick={() => updatePref('privacyMode', !prefs.privacyMode)}
                    className={`min-h-[36px] px-3.5 rounded-xl border text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                      prefs.privacyMode
                        ? 'border-amber-300 bg-amber-50 text-amber-900'
                        : 'border-slate-200 bg-white text-slate-600'
                    }`}
                  >
                    {prefs.privacyMode
                      ? lang === 'vi'
                        ? 'Đang bật'
                        : 'On'
                      : lang === 'vi'
                        ? 'Đã tắt'
                        : 'Off'}
                  </button>
                </div>

                <div className="flex items-center justify-between gap-4">
                  <div>
                    <div className="text-sm font-semibold text-slate-900">
                      {lang === 'vi'
                        ? 'Ẩn thêm tên thành viên khi bật chế độ riêng tư'
                        : 'Also Mask Member Names'}
                    </div>
                    <div className="text-xs text-slate-500">
                      {lang === 'vi'
                        ? 'Rút gọn tên thành viên thành dạng chữ cái đầu (VD: N••• A••) trên tổng quan, sổ thu chi và danh sách.'
                        : 'Mask member names into initials (e.g. N••• A••) on overview, transactions, and directory views.'}
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={prefs.privacyMaskNames}
                    onClick={() => updatePref('privacyMaskNames', !prefs.privacyMaskNames)}
                    className={`min-h-[36px] px-3.5 rounded-xl border text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                      prefs.privacyMaskNames
                        ? 'border-brand bg-brand text-white'
                        : 'border-slate-200 bg-white text-slate-600'
                    }`}
                  >
                    {prefs.privacyMaskNames
                      ? lang === 'vi'
                        ? 'Đang bật'
                        : 'On'
                      : lang === 'vi'
                        ? 'Đã tắt'
                        : 'Off'}
                  </button>
                </div>

                <div className="flex items-center justify-between gap-4">
                  <div>
                    <div className="text-sm font-semibold text-slate-900">
                      {lang === 'vi'
                        ? 'Tự động ẩn số liệu khi rời tab / ẩn ứng dụng'
                        : 'Auto-Enable on Tab Switch'}
                    </div>
                    <div className="text-xs text-slate-500">
                      {lang === 'vi'
                        ? 'Tự động kích hoạt Chế độ riêng tư mỗi khi bạn chuyển tab khác hoặc tắt màn hình điện thoại.'
                        : 'Automatically activate Privacy Mode whenever you switch browser tabs or background the app.'}
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={prefs.privacyAutoHideOnSwitch}
                    onClick={() =>
                      updatePref('privacyAutoHideOnSwitch', !prefs.privacyAutoHideOnSwitch)
                    }
                    className={`min-h-[36px] px-3.5 rounded-xl border text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                      prefs.privacyAutoHideOnSwitch
                        ? 'border-brand bg-brand text-white'
                        : 'border-slate-200 bg-white text-slate-600'
                    }`}
                  >
                    {prefs.privacyAutoHideOnSwitch
                      ? lang === 'vi'
                        ? 'Đang bật'
                        : 'On'
                      : lang === 'vi'
                        ? 'Đã tắt'
                        : 'Off'}
                  </button>
                </div>
              </div>
            </div>

            {/* Experience Toggles */}
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-semibold text-slate-900">
                    {lang === 'vi' ? 'Phản hồi rung trên điện thoại' : 'Mobile Haptic Feedback'}
                  </div>
                  <div className="text-xs text-slate-500">
                    {lang === 'vi'
                      ? 'Rung nhẹ xác nhận khi bấm nút nhập tiền nhanh hoặc lưu giao dịch.'
                      : 'Subtle vibration feedback when tapping quick amount buttons or saving.'}
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={prefs.hapticFeedback}
                  onClick={() => updatePref('hapticFeedback', !prefs.hapticFeedback)}
                  className={`min-h-[36px] px-3.5 rounded-xl border text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                    prefs.hapticFeedback
                      ? 'border-brand bg-brand text-white'
                      : 'border-slate-200 bg-white text-slate-600'
                  }`}
                >
                  {prefs.hapticFeedback ? (lang === 'vi' ? 'Đang bật' : 'On') : (lang === 'vi' ? 'Đã tắt' : 'Off')}
                </button>
              </div>

              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-semibold text-slate-900">
                    {lang === 'vi' ? 'Hiển thị bảng dữ liệu gọn' : 'Compact Table Density'}
                  </div>
                  <div className="text-xs text-slate-500">
                    {lang === 'vi'
                      ? 'Ưu tiên hiển thị nhiều dòng giao dịch hơn trên màn hình máy tính.'
                      : 'Fit more ledger rows per screen on desktop monitors.'}
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={prefs.compactTables}
                  onClick={() => updatePref('compactTables', !prefs.compactTables)}
                  className={`min-h-[36px] px-3.5 rounded-xl border text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                    prefs.compactTables
                      ? 'border-brand bg-brand text-white'
                      : 'border-slate-200 bg-white text-slate-600'
                  }`}
                >
                  {prefs.compactTables ? (lang === 'vi' ? 'Đang bật' : 'On') : (lang === 'vi' ? 'Đã tắt' : 'Off')}
                </button>
              </div>

              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-semibold text-slate-900">
                    {lang === 'vi' ? 'Mở lại quỹ xem lần cuối' : 'Reopen Last Viewed Fund'}
                  </div>
                  <div className="text-xs text-slate-500">
                    {lang === 'vi'
                      ? 'Lần sau mở ứng dụng sẽ vào thẳng quỹ bạn đang xem lần trước. Tắt để luôn bắt đầu ở trang Tất cả các quỹ.'
                      : 'Jump straight back into the fund you viewed last time. Turn off to always start at All Funds.'}
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={prefs.rememberLastWorkspace}
                  onClick={() => updatePref('rememberLastWorkspace', !prefs.rememberLastWorkspace)}
                  className={`min-h-[36px] px-3.5 rounded-xl border text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                    prefs.rememberLastWorkspace
                      ? 'border-brand bg-brand text-white'
                      : 'border-slate-200 bg-white text-slate-600'
                  }`}
                >
                  {prefs.rememberLastWorkspace ? (lang === 'vi' ? 'Đang bật' : 'On') : (lang === 'vi' ? 'Đã tắt' : 'Off')}
                </button>
              </div>
            </div>
          </div>

          {/* Account Session Card */}
          <div className="lg:col-span-4 space-y-5">
            <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
              <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <Globe className="w-4 h-4 text-slate-500" />
                <span>{lang === 'vi' ? 'Phiên đăng nhập' : 'Account Session'}</span>
              </div>
              <div className="text-xs text-slate-600 space-y-1">
                <div>
                  {lang === 'vi' ? 'Tài khoản Google:' : 'Google Account:'}{' '}
                  <strong className="text-slate-900">{maskEmailAddress(userEmail)}</strong>
                </div>
                <div>
                  {lang === 'vi' ? 'Trạng thái:' : 'Status:'}{' '}
                  <span className="text-emerald-700 font-medium">
                    {lang === 'vi' ? 'Đã xác thực' : 'Verified'}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={onSignOut}
                className="w-full min-h-[42px] px-4 rounded-xl border border-red-200 text-red-700 text-xs font-semibold hover:bg-red-50 inline-flex items-center justify-center gap-2"
              >
                <LogOut className="w-4 h-4" />
                <span>{t.signOut}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* 4. CÀI ĐẶT QUỸ (WORKSPACE GOVERNANCE & OPERATIONAL SETTINGS)      */}
      {/* ================================================================= */}
      {subTab === 'workspace_settings' && (
        <div className="space-y-5">
          {!workspace ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-6 text-sm text-slate-500">
              {lang === 'vi' ? 'Chưa chọn không gian quỹ nào.' : 'No workspace selected.'}
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              {/* Operational Rules Form */}
              <form
                onSubmit={handleSaveWorkspaceSettings}
                className="lg:col-span-8 bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-6"
              >
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    {lang === 'vi' ? 'Quy tắc vận hành quỹ' : 'Workspace Operational Rules'}
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {lang === 'vi'
                      ? `Áp dụng cho "${workspace.name}" (${t.modes[workspace.mode]}).`
                      : `Applies to "${workspace.name}" (${t.modes[workspace.mode]}).`}
                  </p>
                </div>

                {/* Approval Workflow */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-5 border-b border-slate-100">
                  <div>
                    <div className="text-sm font-semibold text-slate-900">
                      {lang === 'vi' ? 'Quy trình duyệt chi trước khi ghi sổ' : 'Expense Approval Workflow'}
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      {workspace.mode === 'ORGANIZATION'
                        ? lang === 'vi'
                          ? 'Chế độ Tổ chức bắt buộc duyệt chi đối với các khoản chi tiêu mới.'
                          : 'Organization mode enforces mandatory approval for new expenses.'
                        : workspace.mode === 'PERSONAL'
                          ? lang === 'vi'
                            ? 'Chế độ Cá nhân tự động ghi sổ ngay lập tức, không cần duyệt.'
                            : 'Personal mode auto-approves all entries.'
                          : lang === 'vi'
                            ? 'Khi bật, khoản chi mới sẽ ở trạng thái Chờ duyệt cho đến khi Chủ quỹ / Người duyệt xác nhận.'
                            : 'When enabled, new expenses stay Pending until approved by Owner or Approver.'}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={workspace.mode !== 'GROUP' || !canManageWorkspace}
                    onClick={() => setApprovalRequired((v) => !v)}
                    className={`min-h-[38px] px-4 rounded-xl border text-xs font-semibold whitespace-nowrap shrink-0 disabled:opacity-60 ${
                      (workspace.mode === 'ORGANIZATION' || approvalRequired) && workspace.mode !== 'PERSONAL'
                        ? 'border-brand bg-brand text-white'
                        : 'border-slate-200 bg-white text-slate-700'
                    }`}
                  >
                    {workspace.mode === 'ORGANIZATION'
                      ? lang === 'vi'
                        ? 'Bắt buộc (Bật)'
                        : 'Mandatory (On)'
                      : workspace.mode === 'PERSONAL'
                        ? lang === 'vi'
                          ? 'Tự động duyệt'
                          : 'Auto-approved'
                        : approvalRequired
                          ? lang === 'vi'
                            ? 'Đang bật duyệt chi'
                            : 'Approval On'
                          : lang === 'vi'
                            ? 'Tắt (Tự duyệt)'
                            : 'Off (Auto)'}
                  </button>
                </div>

                {/* Settlement Mechanism */}
                <div className="space-y-2 pb-5 border-b border-slate-100">
                  <label className="text-sm font-semibold text-slate-900 block">
                    {lang === 'vi' ? 'Cơ chế quyết toán mặc định cho kỳ mới' : 'Default Settlement Mechanism'}
                  </label>
                  <AppSelect
                    value={workspace.mode === 'ORGANIZATION' ? 'POOL_ONLY' : settlementMode}
                    disabled={workspace.mode === 'ORGANIZATION' || !canManageWorkspace}
                    onChange={(val) => setSettlementMode(val as SettlementMode)}
                    className="w-full h-11 text-sm"
                    options={[
                      {
                        value: 'POOL_ONLY',
                        label:
                          lang === 'vi'
                            ? 'Quỹ chung tập trung — Thành viên nộp/nhận trực tiếp với Thủ quỹ'
                            : 'Centralized Pool Only — Settle directly with shared pool',
                      },
                      {
                        value: 'P2P_ONLY',
                        label:
                          lang === 'vi'
                            ? 'Chia trực tiếp giữa thành viên — Tối giản số lệnh chuyển khoản'
                            : 'Direct Peer-to-Peer — Minimize transfers between members',
                      },
                      {
                        value: 'HYBRID',
                        label:
                          lang === 'vi'
                            ? 'Kết hợp Quỹ chung & Ứng chi cá nhân — Tự động bù trừ'
                            : 'Hybrid — Combine shared pool and member out-of-pocket expenses',
                      },
                    ]}
                  />
                </div>

                {/* Inter-Cycle Rollover */}
                <div className="space-y-2">
                  <label className="text-sm font-semibold text-slate-900 block">
                    {lang === 'vi' ? 'Quy tắc kết chuyển khi khóa kỳ' : 'Default Inter-Cycle Rollover'}
                  </label>
                  <AppSelect
                    value={rolloverMode}
                    disabled={!canManageWorkspace}
                    onChange={(val) => setRolloverMode(val as RolloverMode)}
                    className="w-full h-11 text-sm"
                    options={[
                      {
                        value: 'FULL_ROLLOVER',
                        label:
                          lang === 'vi'
                            ? 'Kết chuyển toàn bộ — Mang cả số dư Quỹ chung và phần dư/nợ từng thành viên sang kỳ mới'
                            : 'Full Rollover — Carry forward pool balance and individual member balances',
                      },
                      {
                        value: 'POOL_ONLY_ROLLOVER',
                        label:
                          lang === 'vi'
                            ? 'Chỉ kết chuyển Quỹ chung — Khóa công nợ cá nhân về 0 khi kết thúc kỳ'
                            : 'Pool Only Rollover — Carry forward shared pool only',
                      },
                      {
                        value: 'PARTIAL_ROLLOVER',
                        label:
                          lang === 'vi'
                            ? 'Kết chuyển một phần — Giữ lại khoản dự phòng và tất toán phần chênh lệch'
                            : 'Partial Rollover — Retain reserve and settle remaining balance',
                      },
                    ]}
                  />
                </div>

                <div className="flex items-center justify-end pt-2">
                  <button
                    type="submit"
                    disabled={savingWsSettings || !canManageWorkspace}
                    className="min-h-[42px] px-5 rounded-xl bg-brand text-white text-xs font-semibold hover:bg-brand-hover disabled:opacity-50 inline-flex items-center gap-2 whitespace-nowrap"
                  >
                    <Save className="w-4 h-4" />
                    <span>
                      {savingWsSettings
                        ? lang === 'vi'
                          ? 'Đang lưu...'
                          : 'Saving...'
                        : lang === 'vi'
                          ? 'Lưu cài đặt quỹ'
                          : 'Save Workspace Settings'}
                    </span>
                  </button>
                </div>
              </form>

              {/* Right Column: Owner Governance (Ownership Transfer + Archive) */}
              <div className="lg:col-span-4 space-y-5">
                {/* Ownership Transfer (2-Step Confirmation) */}
                <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3.5">
                  <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                    <UserCog className="w-4 h-4 text-slate-500" />
                    <span>{lang === 'vi' ? 'Chuyển quyền Chủ quỹ' : 'Transfer Ownership'}</span>
                  </div>
                  <p className="text-xs text-slate-500 leading-relaxed">
                    {lang === 'vi'
                      ? 'Bàn giao toàn quyền quản trị không gian này cho một thành viên đã đăng ký tài khoản (xác nhận 2 bước).'
                      : 'Hand over workspace ownership to another registered member with 2-step confirmation.'}
                  </p>

                  {!isOwner ? (
                    <p className="text-xs text-amber-700 font-medium">
                      {lang === 'vi'
                        ? 'Chỉ Chủ quỹ hiện tại mới thực hiện được thao tác này.'
                        : 'Only the current Owner can transfer ownership.'}
                    </p>
                  ) : transferableMembers.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      {lang === 'vi'
                        ? 'Chưa có thành viên nào khác đã liên kết tài khoản để chuyển quyền.'
                        : 'No other registered members available to receive ownership.'}
                    </p>
                  ) : (
                    <div className="space-y-3">
                      <AppSelect
                        value={transferTargetId}
                        onChange={(val) => {
                          setTransferTargetId(val);
                          setConfirmTransferStep(false);
                        }}
                        className="w-full"
                        options={[
                          {
                            value: '',
                            label: lang === 'vi' ? '-- Chọn thành viên nhận quyền --' : '-- Select new owner --',
                          },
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
                          className="w-full min-h-[40px] px-3 rounded-xl border border-amber-300 bg-amber-50 text-amber-900 text-xs font-semibold hover:bg-amber-100"
                        >
                          {lang === 'vi' ? 'Bước 1: Tiếp tục chuyển quyền' : 'Step 1: Proceed to Transfer'}
                        </button>
                      )}

                      {transferTargetId && confirmTransferStep && (
                        <div className="space-y-2 p-3 rounded-xl bg-red-50 border border-red-200">
                          <p className="text-xs font-medium text-red-800">
                            {lang === 'vi'
                              ? 'Bước 2: Sau khi xác nhận, vai trò của bạn sẽ chuyển thành Thủ quỹ. Bạn chắc chắn muốn tiếp tục?'
                              : 'Step 2: Your role will change to Treasurer. Confirm transfer?'}
                          </p>
                          <div className="flex gap-2">
                            <button
                              type="button"
                              disabled={transferring}
                              onClick={handleTransferOwnership}
                              className="flex-1 min-h-[36px] px-3 rounded-lg bg-red-600 text-white text-xs font-semibold hover:bg-red-700 disabled:opacity-50"
                            >
                              {transferring ? '...' : lang === 'vi' ? 'Xác nhận chuyển' : 'Confirm Transfer'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmTransferStep(false)}
                              className="min-h-[36px] px-3 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700"
                            >
                              {t.common.cancel}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Archive / Restore Workspace */}
                <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
                  <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                    <Archive className="w-4 h-4 text-slate-500" />
                    <span>
                      {workspace.archived
                        ? lang === 'vi'
                          ? 'Khôi phục không gian quỹ'
                          : 'Restore Workspace'
                        : lang === 'vi'
                          ? 'Lưu trữ không gian quỹ'
                          : 'Archive Workspace'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 leading-relaxed">
                    {workspace.archived
                      ? lang === 'vi'
                        ? 'Không gian này đang ở trạng thái lưu trữ. Bạn có thể mở lại bất kỳ lúc nào.'
                        : 'This workspace is currently archived. You can restore it anytime.'
                      : lang === 'vi'
                        ? 'Đánh dấu lưu trữ khi chuyến đi hoặc dự án đã kết thúc. Toàn bộ lịch sử sổ thu chi vẫn được giữ nguyên để xem lại.'
                        : 'Archive completed trips or projects while keeping full read-only history.'}
                  </p>
                  <button
                    type="button"
                    disabled={!canManageWorkspace || archiving}
                    onClick={handleToggleArchive}
                    className={`w-full min-h-[40px] px-4 rounded-xl border text-xs font-semibold disabled:opacity-50 ${
                      workspace.archived
                        ? 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                        : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {archiving
                      ? '...'
                      : workspace.archived
                        ? lang === 'vi'
                          ? 'Khôi phục hoạt động'
                          : 'Restore Workspace'
                        : lang === 'vi'
                          ? 'Chuyển vào lưu trữ'
                          : 'Archive Workspace'}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ================================================================= */}
      {/* 5. CÀI ĐẶT HỆ THỐNG (SYSTEM SETTINGS)                             */}
      {/* ================================================================= */}
      {subTab === 'system_settings' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-7 space-y-5">
            {/* App Platform & Connectivity */}
            <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    {lang === 'vi' ? 'Ứng dụng & Kết nối đồng bộ' : 'App & Cloud Synchronization'}
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {lang === 'vi'
                      ? 'Trạng thái kết nối dữ liệu thời gian thực và cài đặt lên điện thoại / máy tính.'
                      : 'Real-time cloud sync status and device installation.'}
                  </p>
                </div>
                <span
                  className={`text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap ${
                    isOnline ? 'text-emerald-700' : 'text-amber-700'
                  }`}
                >
                  {isOnline ? <Wifi className="w-4 h-4" /> : <WifiOff className="w-4 h-4" />}
                  <span>{isOnline ? t.onlineStatus : t.offlineStatus}</span>
                </span>
              </div>

              <div className="grid grid-cols-2 gap-4 pt-3 border-t border-slate-100 text-xs">
                <div>
                  <div className="text-slate-500">{lang === 'vi' ? 'Nền tảng' : 'Platform'}</div>
                  <div className="font-semibold text-slate-900 mt-0.5">
                    {lang === 'vi' ? 'Web & Ứng dụng di động (iOS / Android)' : 'Web & Mobile App (iOS / Android)'}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">{lang === 'vi' ? 'Đồng bộ dữ liệu' : 'Data Sync'}</div>
                  <div className="font-semibold text-slate-900 mt-0.5">
                    {lang === 'vi' ? 'Tự động theo thời gian thực' : 'Automatic Real-time Sync'}
                  </div>
                </div>
              </div>

              <div className="pt-2">
                <PWAInstallButton lang={lang} />
              </div>
            </div>

            {/* Local Storage & Sample Data */}
            <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4">
              <div className="flex items-center gap-2">
                <HardDrive className="w-4 h-4 text-slate-500" />
                <h3 className="text-sm font-bold text-slate-900">
                  {lang === 'vi' ? 'Bộ nhớ cục bộ & Dữ liệu mẫu' : 'Local Storage & Sample Data'}
                </h3>
              </div>

              <div className="grid grid-cols-2 gap-4 text-xs">
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="text-slate-500">
                    {lang === 'vi' ? 'Giao dịch chờ đồng bộ' : 'Pending Offline Entries'}
                  </div>
                  <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-1">
                    {offlineQueue.length}
                  </div>
                </div>
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="text-slate-500">
                    {lang === 'vi' ? 'Không gian lưu đệm' : 'Cached Workspaces'}
                  </div>
                  <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-1">
                    {cachedWsCount}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                <button
                  type="button"
                  disabled={clearingCache}
                  onClick={handleClearLocalCache}
                  className="min-h-[40px] px-4 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>
                    {clearingCache
                      ? '...'
                      : lang === 'vi'
                        ? 'Xóa bộ nhớ đệm cục bộ'
                        : 'Clear Local Cache'}
                  </span>
                </button>
              </div>
            </div>
          </div>

          {/* Right Column: Data Integrity & Testing Tools */}
          <div className="lg:col-span-5 space-y-5">
            {/* Immutable Ledger Policy */}
            <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
              <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <Database className="w-4 h-4 text-emerald-600" />
                <span>{lang === 'vi' ? 'Bảo vệ tính minh bạch sổ quỹ' : 'Transparency & Data Protection'}</span>
              </div>
              <ul className="space-y-2 text-xs text-slate-600">
                <li className="flex items-start gap-2">
                  <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                  <span>
                    {lang === 'vi'
                      ? 'Giao dịch đã xác nhận không thể bị sửa số tiền hoặc xóa ngầm; mọi điều chỉnh đều tạo giao dịch hoàn tiền hoặc điều chỉnh có ghi nhận rõ ràng.'
                      : 'Confirmed transactions cannot be silently altered or deleted; adjustments always record linked refund or correction entries.'}
                  </span>
                </li>
                <li className="flex items-start gap-2">
                  <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                  <span>
                    {lang === 'vi'
                      ? 'Lịch sử hoạt động luôn được lưu giữ đầy đủ, giúp mọi người dễ dàng kiểm tra lại.'
                      : 'Activity history is always preserved so everyone can review changes clearly.'}
                  </span>
                </li>
              </ul>
            </div>

            {/* Testing / Advanced Sandbox Mode (Safely isolated inside System Settings) */}
            <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
              <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <ShieldAlert className="w-4 h-4 text-slate-500" />
                <span>
                  {lang === 'vi'
                    ? 'Công cụ nâng cao & Thử nghiệm'
                    : 'Advanced & Testing Tools'}
                </span>
              </div>
              <p className="text-xs text-slate-500 leading-relaxed">
                {lang === 'vi'
                  ? 'Chỉ bật khi bạn muốn dùng thêm các tính năng nâng cao như thử chế độ mất mạng hoặc nhập sao kê ngân hàng mẫu. Tắt để giữ giao diện gọn gàng khi sử dụng hàng ngày.'
                  : 'Enable only when trying advanced tools like offline simulation or sample bank statements. Keep off for everyday use.'}
              </p>

              <div className="space-y-2.5 pt-1">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-xs font-semibold text-slate-800">
                    {lang === 'vi' ? 'Bật công cụ nâng cao' : 'Enable Advanced Tools'}
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={advancedMode}
                    onClick={onToggleAdvancedMode}
                    className={`min-h-[36px] px-3.5 rounded-xl border text-xs font-semibold whitespace-nowrap transition-colors ${
                      advancedMode
                        ? 'border-brand bg-brand text-white'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    {advancedMode ? (lang === 'vi' ? 'ĐANG BẬT' : 'ON') : (lang === 'vi' ? 'ĐANG TẮT' : 'OFF')}
                  </button>
                </div>

                {advancedMode && (
                  <div className="flex items-center justify-between gap-3 pt-2 border-t border-slate-100">
                    <span className="text-xs font-semibold text-slate-800">
                      {lang === 'vi' ? 'Giả lập mất kết nối mạng' : 'Simulate Offline Mode'}
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={simulatedOffline}
                      onClick={onToggleSimulatedOffline}
                      className={`min-h-[36px] px-3.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap ${
                        simulatedOffline
                          ? 'border-amber-300 bg-amber-50 text-amber-900'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>
                        {simulatedOffline ? t.offlineStatus : lang === 'vi' ? 'Đang trực tuyến' : 'Online'}
                      </span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
