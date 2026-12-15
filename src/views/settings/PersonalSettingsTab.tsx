import React, { useEffect, useMemo, useState } from 'react';
import {
  CloudUpload,
  Eye,
  EyeOff,
  Globe,
  HardDrive,
  LogOut,
  QrCode,
  Save,
} from 'lucide-react';
import {
  Lang,
  UserPreferences,
  UserProfile,
  Workspace,
  WorkspaceMember,
} from '../../types/ledger.ts';
import {
  isGlobalPrivacyDisplayMaskEnabled,
  maskBankAccount,
  maskDisplayName,
  maskEmailAddress,
} from '../../core/ledgerMath.ts';
import { buildVietQrPayload, findBankByBin, renderQrDataUrl, VIETNAM_BANKS } from '../../core/vietqr.ts';
import {
  loadUserPreferences,
  saveUserPreferences,
  USER_PREFS_EVENT,
} from '../../core/userPreferences.ts';
import {
  anonymizeMemberAccount,
  buildAnonymizedMemberLabel,
  updateMemberProfile,
} from '../../services/ledger/memberAndSubGroupService.ts';
import {
  syncUserProfileToWorkspaces,
  updateUserProfileDetails,
} from '../../services/ledger/userAndWorkspaceService.ts';
import { useDict } from '../../i18n/translations.ts';
import { AppSelect } from '../../components/AppSelect.tsx';
import { QrScannerModal } from '../../components/QrScannerModal.tsx';
import { LangFlag } from '../../components/LangFlag.tsx';

const CURRENCIES = ['VND', 'USD', 'EUR', 'SGD', 'JPY'];

export interface PersonalSettingsTabProps {
  userUid: string;
  userEmail: string;
  userPhotoUrl?: string;
  userProfile: UserProfile | null;
  isLocalMode?: boolean;
  signingInGoogle?: boolean;
  onRequestGoogleSignIn?: () => void;
  onExitLocalMode?: () => void;
  workspaces: Workspace[];
  workspace: Workspace | undefined;
  actorMember: WorkspaceMember | undefined;
  lang: Lang;
  onChangeLang: (next: Lang) => Promise<void>;
  onUserProfileUpdated: (patch: {
    display_name: string;
    payment_bank_bin: string;
    payment_account_no: string;
    payment_account_name: string;
    updated_at: string;
  }) => void;
  onSelectWorkspace: (workspaceId: string) => void;
  onSignOut: () => Promise<void>;
  onToast: (msg: string) => void;
  renderSwitchRow: (opts: {
    label: string;
    hint?: string;
    checked: boolean;
    onToggle: () => void;
    amber?: boolean;
    dimmed?: boolean;
  }) => React.ReactNode;
}

export const PersonalSettingsTab: React.FC<PersonalSettingsTabProps> = ({
  userUid,
  userEmail,
  userPhotoUrl = '',
  userProfile,
  isLocalMode = false,
  signingInGoogle = false,
  onRequestGoogleSignIn,
  onExitLocalMode,
  workspaces,
  workspace,
  actorMember,
  lang,
  onChangeLang,
  onUserProfileUpdated,
  onSelectWorkspace,
  onSignOut,
  onToast,
  renderSwitchRow,
}) => {
  const t = useDict(lang);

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

  const isOwner = Boolean(workspace && workspace.owner_uid === userUid);
  const canManageWorkspace =
    isOwner || actorMember?.base_role === 'OWNER' || actorMember?.base_role === 'ADMIN';
  const isArchivedWorkspace = Boolean(workspace?.archived);
  const canEditWorkspace = canManageWorkspace && !isArchivedWorkspace;
  const isPersonalWorkspace = workspace?.mode === 'PERSONAL';
  const isGroupWorkspace = workspace?.mode === 'GROUP';

  const activeBank = findBankByBin(bankBin);
  const activeWorkspaceId = workspace?.id;
  const sortedWorkspaces = useMemo(() => {
    if (!activeWorkspaceId) return workspaces;
    return [...workspaces].sort((a, b) =>
      a.id === activeWorkspaceId ? -1 : b.id === activeWorkspaceId ? 1 : 0,
    );
  }, [workspaces, activeWorkspaceId]);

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

  return (
    <>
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
                  {displayName || (isLocalMode ? (lang === 'vi' ? 'Người dùng trên máy' : 'Local Device User') : userEmail)}
                </div>
                <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500 mt-0.5">
                  <span className="truncate">
                    {isLocalMode
                      ? lang === 'vi'
                        ? 'Đang lưu trên máy (IndexedDB)'
                        : 'Saved locally (IndexedDB)'
                      : maskEmailAddress(userEmail)}
                  </span>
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

            <div className="pt-4 border-t border-slate-100 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold text-slate-900">
                    {lang === 'vi' ? 'Tài khoản nhận hoàn tiền (VietQR)' : 'Payout Bank Account (VietQR)'}
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
                    {lang === 'vi'
                      ? 'Lưu trong hồ sơ cá nhân — tự động áp dụng khi tạo quỹ mới và đồng bộ sang các quỹ bạn tham gia.'
                      : 'Saved on your account profile — automatically inherited by new funds and synced across your funds.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setBankQrOpen(true)}
                  className="min-h-[36px] px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 self-start sm:self-center shadow-2xs transition-colors"
                >
                  <QrCode className="w-3.5 h-3.5 text-emerald-600" />
                  <span>{lang === 'vi' ? 'Quét QR điền nhanh' : 'Scan Bank QR'}</span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                <div className="sm:col-span-4 space-y-1">
                  <label className="block text-xs font-medium text-slate-600">
                    {lang === 'vi' ? 'Ngân hàng' : 'Bank'}
                  </label>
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
                </div>
                <div className="sm:col-span-4 space-y-1">
                  <label className="block text-xs font-medium text-slate-600">
                    {lang === 'vi' ? 'Số tài khoản' : 'Account Number'}
                  </label>
                  <input
                    type="text"
                    maxLength={32}
                    value={bankAccountNo}
                    onChange={(e) => setBankAccountNo(e.target.value)}
                    placeholder={lang === 'vi' ? 'VD: 0983229231' : 'Account number'}
                    className="w-full h-10 rounded-xl border border-slate-200 px-3 text-xs font-mono tabular-nums text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand/30"
                  />
                </div>
                <div className="sm:col-span-4 space-y-1">
                  <label className="block text-xs font-medium text-slate-600">
                    {lang === 'vi' ? 'Tên chủ tài khoản' : 'Account Holder'}
                  </label>
                  <input
                    type="text"
                    maxLength={120}
                    value={bankAccountName}
                    onChange={(e) => setBankAccountName(e.target.value)}
                    placeholder={lang === 'vi' ? 'NGUYEN VAN A' : 'Account holder'}
                    className="w-full h-10 rounded-xl border border-slate-200 px-3 text-xs uppercase text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand/30"
                  />
                </div>
              </div>
              {personalQrUrl && (
                <div className="lg:hidden rounded-xl border border-slate-200 bg-slate-50/70 p-3 flex items-center gap-3">
                  <div className="relative rounded-lg border border-slate-200 p-1 bg-white overflow-hidden shrink-0">
                    <img
                      src={personalQrUrl}
                      alt="VietQR cá nhân"
                      className={`w-20 h-20 transition-all duration-200 ${
                        privacyActive && !revealPersonalQr ? 'blur-md opacity-40 select-none' : ''
                      }`}
                    />
                    {privacyActive && !revealPersonalQr && (
                      <button
                        type="button"
                        onClick={() => setRevealPersonalQr(true)}
                        className="absolute inset-0 flex flex-col items-center justify-center gap-0.5 bg-white/75 text-slate-900 text-[11px] font-semibold"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>{lang === 'vi' ? 'Hiện QR' : 'Reveal'}</span>
                      </button>
                    )}
                    {privacyActive && revealPersonalQr && (
                      <button
                        type="button"
                        onClick={() => setRevealPersonalQr(false)}
                        className="absolute top-1 right-1 h-5 px-1 rounded bg-slate-900/80 text-white text-[11px]"
                      >
                        <EyeOff className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                  <div className="min-w-0 text-xs space-y-0.5">
                    <div className="text-[11px] font-semibold text-slate-500">
                      {lang === 'vi' ? 'Xem trước mã VietQR cá nhân' : 'Personal VietQR Preview'}
                    </div>
                    <div className="font-semibold text-slate-900 truncate">
                      {activeBank?.name || bankBin}
                    </div>
                    <div className="font-mono font-bold text-slate-800 break-all">
                      {maskBankAccount(bankAccountNo)}
                    </div>
                    {bankAccountName && (
                      <div className="text-[11px] text-slate-500 truncate">
                        {maskDisplayName(bankAccountName)}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            <div className="pt-2 border-t border-slate-100 flex justify-end">
              <button
                type="submit"
                disabled={savingProfile}
                className="w-full sm:w-auto min-h-[40px] px-4 rounded-xl bg-brand text-white text-xs font-semibold hover:bg-brand-hover shadow-xs disabled:opacity-50 inline-flex items-center justify-center gap-1.5"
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
                  className={`min-h-[36px] px-2.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 ${
                    lang === 'vi' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600'
                  }`}
                >
                  <LangFlag lang="vi" className="w-4 h-3" />
                  <span>Tiếng Việt</span>
                </button>
                <button
                  type="button"
                  onClick={() => onChangeLang('en')}
                  className={`min-h-[36px] px-2.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 ${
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
          {/* Personal VietQR Preview (Desktop sidebar; on mobile rendered inside Personal Profile right under bank inputs) */}
          <div className="hidden lg:block bg-white border border-slate-200/95 rounded-2xl p-4 space-y-2.5 shadow-xs">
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
          <div className="bg-white border border-slate-200/95 rounded-2xl p-4 space-y-3 shadow-xs">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900">
                {lang === 'vi' ? `Không gian quỹ (${workspaces.length})` : `Workspaces (${workspaces.length})`}
              </h3>
              {workspaces.length > 1 && (
                <button
                  type="button"
                  onClick={() => setShowAllWs((v) => !v)}
                  className="text-[11px] font-semibold text-brand hover:underline shrink-0"
                >
                  {showAllWs
                    ? lang === 'vi'
                      ? 'Thu gọn'
                      : 'Collapse'
                    : lang === 'vi'
                      ? `Danh sách (${workspaces.length})`
                      : `View all (${workspaces.length})`}
                </button>
              )}
            </div>
            {workspaces.length === 0 ? (
              <p className="text-xs text-slate-500">
                {lang === 'vi' ? 'Chưa tham gia quỹ nào.' : 'No workspaces yet.'}
              </p>
            ) : (
              <>
                {workspaces.length > 1 && (
                  <AppSelect
                    value={workspace?.id || ''}
                    onChange={(nextWsId) => {
                      if (nextWsId && nextWsId !== workspace?.id) {
                        onSelectWorkspace(nextWsId);
                      }
                    }}
                    searchable={workspaces.length > 5}
                    placeholder={lang === 'vi' ? 'Chuyển nhanh sang quỹ khác...' : 'Switch workspace...'}
                    ariaLabel={lang === 'vi' ? 'Chuyển nhanh không gian quỹ' : 'Switch workspace'}
                    className="w-full h-10 text-xs"
                    options={sortedWorkspaces.map((ws) => ({
                      value: ws.id,
                      label: ws.name,
                      hint: `${t.modes[ws.mode]} · ${ws.base_currency}${ws.archived ? (lang === 'vi' ? ' · Lưu trữ' : ' · Archived') : ''}`,
                    }))}
                  />
                )}
                {(showAllWs || workspaces.length === 1) && (
                  <div className="divide-y divide-slate-100 max-h-64 overflow-y-auto pr-0.5">
                    {sortedWorkspaces.map((ws) => (
                      <div key={ws.id} className="py-2 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-900 truncate">{ws.name}</div>
                          <div className="text-[11px] text-slate-500 flex items-center gap-1.5 mt-0.5">
                            <span
                              className={`px-1.5 py-0.2 rounded border text-[10px] font-semibold ${
                                ws.mode === 'PERSONAL'
                                  ? 'bg-violet-50 border-violet-200/80 text-violet-700'
                                  : ws.mode === 'ORGANIZATION'
                                    ? 'bg-amber-50 border-amber-200/80 text-amber-800'
                                    : 'bg-sky-50 border-sky-200/80 text-brand-hover'
                              }`}
                            >
                              {t.modes[ws.mode]}
                            </span>
                            <span className="font-mono">{ws.base_currency}</span>
                            {ws.archived && (
                              <span>{lang === 'vi' ? '· Lưu trữ' : '· Archived'}</span>
                            )}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => onSelectWorkspace(ws.id)}
                          disabled={ws.id === workspace?.id}
                          className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold shrink-0 ${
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
              </>
            )}
          </div>

          {/* Session & Optional Anonymize */}
          <div className="bg-white border border-slate-200/95 rounded-2xl p-4 space-y-3 shadow-xs">
            {isLocalMode ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0 text-xs">
                    <HardDrive className="w-4 h-4 text-brand shrink-0" />
                    <span className="font-semibold text-slate-800 truncate">
                      {lang === 'vi'
                        ? 'Đang lưu trên máy (chưa đăng nhập Google)'
                        : 'Stored on device (Not signed in to Google)'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void (onExitLocalMode ? onExitLocalMode() : onSignOut())}
                    className="h-8 px-3 rounded-lg border border-slate-200 text-slate-700 text-xs font-semibold hover:bg-slate-50 inline-flex items-center gap-1.5 shrink-0"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>{lang === 'vi' ? 'Về trang chủ' : 'Back to Home'}</span>
                  </button>
                </div>
                {onRequestGoogleSignIn && (
                  <button
                    type="button"
                    disabled={signingInGoogle}
                    onClick={onRequestGoogleSignIn}
                    className="w-full min-h-[40px] px-3.5 rounded-xl bg-brand hover:bg-brand-hover disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center justify-center gap-2 shadow-2xs"
                  >
                    <CloudUpload className="w-4 h-4" />
                    <span>
                      {signingInGoogle
                        ? lang === 'vi'
                          ? 'Đang kết nối Google...'
                          : 'Signing in...'
                        : lang === 'vi'
                          ? 'Đăng nhập Google & đồng bộ toàn bộ lên Cloud'
                          : 'Sign in with Google & Sync to Cloud'}
                    </span>
                  </button>
                )}
              </div>
            ) : (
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
            )}

            {!isLocalMode && workspace && !isPersonalWorkspace && actorMember && actorMember.status === 'ACTIVE' && (() => {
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
    </>
  );
};
