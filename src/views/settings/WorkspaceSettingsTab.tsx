import React, { useEffect, useMemo, useState } from 'react';
import {
  Archive,
  Copy,
  ExternalLink,
  Save,
  Share2,
  UserCog,
} from 'lucide-react';
import {
  ContributionRequest,
  Cycle,
  Fund,
  Lang,
  LedgerTransaction,
  PaymentAccount,
  RolloverMode,
  SettlementItem,
  SettlementMode,
  Workspace,
  WorkspaceMember,
} from '../../types/ledger.ts';
import {
  computeCycleMetrics,
  formatCurrency,
  formatDate,
} from '../../core/ledgerMath.ts';
import { updateCycleDetails } from '../../services/ledger/cycleAndSettlementService.ts';
import { publishPublicCycleProjection } from '../../services/ledger/offlineAndSharingService.ts';
import {
  transferWorkspaceOwnership,
  updateWorkspaceSettings,
} from '../../services/ledger/userAndWorkspaceService.ts';
import { formatText, useDict } from '../../i18n/translations.ts';
import { getSettlementModeOptions, p2pPoolDeficit } from '../../core/expenseSource.ts';
import { PlatformBridge } from '../../core/platformBridge.ts';
import { AppSelect } from '../../components/AppSelect.tsx';
import { WorkspaceWebhooksCard } from '../../components/settings/WorkspaceWebhooksCard.tsx';

export interface WorkspaceSettingsTabProps {
  userUid: string;
  isLocalMode?: boolean;
  workspace: Workspace;
  cycle: Cycle | undefined;
  cycles: Cycle[];
  members: WorkspaceMember[];
  funds: Fund[];
  accounts: PaymentAccount[];
  transactions: LedgerTransaction[];
  contributionRequests?: ContributionRequest[];
  settlementItems?: SettlementItem[];
  actorMember: WorkspaceMember | undefined;
  lang: Lang;
  onOpenPublicRoute: (publicToken: string) => void;
  onNavigateFunds?: () => void;
  onOpenShareSheet?: (opts?: { scenario?: 'summary' | 'reminder' | 'member'; memberId?: string }) => void;
  onToast: (msg: string) => void;
}

export const WorkspaceSettingsTab: React.FC<WorkspaceSettingsTabProps> = ({
  userUid,
  isLocalMode = false,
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
  lang,
  onOpenPublicRoute,
  onNavigateFunds,
  onOpenShareSheet,
  onToast,
}) => {
  const t = useDict(lang);

  const [wsName, setWsName] = useState(workspace.name);
  const [savingWsProfile, setSavingWsProfile] = useState(false);

  const [cycleName, setCycleName] = useState(cycle?.name || '');
  const [cycleEndDate, setCycleEndDate] = useState(cycle?.end_date?.slice(0, 10) || '');
  const [cycleSettlementMode, setCycleSettlementMode] = useState<SettlementMode>(
    cycle?.settlement_mode || 'POOL_ONLY',
  );
  const [cycleRolloverMode, setCycleRolloverMode] = useState<RolloverMode>(
    cycle?.rollover_mode || 'FULL_ROLLOVER',
  );
  const [savingCycle, setSavingCycle] = useState(false);
  const cyclePoolBalance = useMemo(
    () => (cycle && workspace.mode === 'GROUP' ? computeCycleMetrics(cycle, members, transactions).pool_balance : 0),
    [cycle, workspace.mode, members, transactions],
  );
  const cycleP2pDeficit = p2pPoolDeficit(cycleSettlementMode, cyclePoolBalance);

  useEffect(() => {
    setWsName(workspace.name);
  }, [workspace.id, workspace.name]);

  useEffect(() => {
    if (!cycle) return;
    setCycleName(cycle.name);
    setCycleEndDate(cycle.end_date ? cycle.end_date.slice(0, 10) : '');
    setCycleSettlementMode(cycle.settlement_mode);
    setCycleRolloverMode(cycle.rollover_mode);
  }, [cycle]);

  const [approvalRequired, setApprovalRequired] = useState(workspace.approval_required);
  const [settlementMode, setSettlementMode] = useState<SettlementMode>(
    workspace.default_settlement_mode || 'POOL_ONLY',
  );
  const [rolloverMode, setRolloverMode] = useState<RolloverMode>(
    workspace.default_rollover_mode || 'FULL_ROLLOVER',
  );
  const [savingWsSettings, setSavingWsSettings] = useState(false);
  const [transferTargetId, setTransferTargetId] = useState('');
  const [confirmTransferStep, setConfirmTransferStep] = useState(false);
  const [confirmArchiveStep, setConfirmArchiveStep] = useState(false);
  const [transferring, setTransferring] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [syncingPublicLink, setSyncingPublicLink] = useState(false);

  useEffect(() => {
    setConfirmArchiveStep(false);
  }, [workspace.id, workspace.archived]);

  useEffect(() => {
    setApprovalRequired(workspace.approval_required);
    setSettlementMode(workspace.default_settlement_mode);
    setRolloverMode(workspace.default_rollover_mode);
    setTransferTargetId('');
    setConfirmTransferStep(false);
  }, [workspace]);

  const isOwner = workspace.owner_uid === userUid;
  const canManageWorkspace =
    isOwner || actorMember?.base_role === 'OWNER' || actorMember?.base_role === 'ADMIN';
  const isArchivedWorkspace = Boolean(workspace.archived);
  const canEditWorkspace = canManageWorkspace && !isArchivedWorkspace;
  const isPersonalWorkspace = workspace.mode === 'PERSONAL';
  const isOrgWorkspace = workspace.mode === 'ORGANIZATION';
  const isGroupWorkspace = workspace.mode === 'GROUP';

  const transferableMembers = useMemo(
    () =>
      members.filter(
        (m) =>
          m.status === 'ACTIVE' &&
          m.member_kind === 'REAL' &&
          m.user_id &&
          m.user_id !== workspace.owner_uid,
      ),
    [members, workspace.owner_uid],
  );

  const handleSaveWorkspaceProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actorMember || !canEditWorkspace || !wsName.trim()) return;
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
    if (!cycle) return;
    if (isLocalMode) {
      onToast(
        lang === 'vi'
          ? 'Chế độ lưu trên máy chưa hỗ trợ trang chia sẻ công khai. Hãy đăng nhập Google để đồng bộ Cloud.'
          : 'Public share pages require Cloud Sync. Sign in with Google to sync.',
      );
      return;
    }
    if (!canManageWorkspace) {
      onOpenPublicRoute(cycle.public_token);
      return;
    }
    setSyncingPublicLink(true);
    try {
      await publishPublicCycleProjection({
        workspace,
        cycle,
        members,
        accounts,
        transactions,
        contributionRequests,
        settlementItems,
        privacyMasked: cycle.privacy_masked,
        persistCyclePrivacy: false,
      });
      onOpenPublicRoute(cycle.public_token);
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setSyncingPublicLink(false);
    }
  };

  const handleSaveCycle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cycle || !actorMember || !canEditWorkspace || cycle.status === 'CLOSED') return;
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
    if (!actorMember || !canEditWorkspace) return;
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

  const handleTransferOwnership = async () => {
    if (!actorMember || !transferTargetId) return;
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
    if (!actorMember) return;
    setArchiving(true);
    try {
      await updateWorkspaceSettings(
        workspace.id,
        { archived: !workspace.archived },
        { id: actorMember.id, name: actorMember.display_name },
      );
      setConfirmArchiveStep(false);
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

  return (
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
                  ) : !isLocalMode ? (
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
                  ) : null}
                  {!isLocalMode && (
                    <button
                      type="button"
                      disabled={syncingPublicLink}
                      onClick={() => void handleOpenSyncedPublicLink()}
                      className="h-8 px-2.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 inline-flex items-center gap-1"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>{syncingPublicLink ? '...' : t.common.publicLink}</span>
                    </button>
                  )}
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
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    {lang === 'vi' ? 'Kỳ quỹ hiện tại' : 'Active Cycle'}
                  </h3>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    {lang === 'vi'
                      ? `Chỉ áp dụng cho kỳ "${cycle.name}" đang mở`
                      : `Applies only to active cycle "${cycle.name}"`}
                  </p>
                </div>
                <span className="text-[11px] font-semibold text-emerald-700 shrink-0">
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
                        options={getSettlementModeOptions(t.settlementModes, isOrgWorkspace)}
                      />
                      {!isOrgWorkspace && cycleP2pDeficit > 0 && (
                        <p className="text-[11px] leading-snug text-amber-700">
                          {formatText(t.expenseSource.p2pPoolDeficit, {
                            amount: formatCurrency(cycleP2pDeficit, workspace.base_currency || 'VND', false, {
                              bypassPrivacy: true,
                            }),
                          })}
                        </p>
                      )}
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
              <div>
                <div className="text-xs font-semibold text-slate-900">
                  {lang === 'vi' ? 'Quy tắc mặc định cho kỳ mới' : 'Default Workspace Rules'}
                </div>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {lang === 'vi'
                    ? 'Tự động áp dụng sẵn khi bạn tạo các kỳ quỹ tiếp theo'
                    : 'Pre-filled automatically when creating future cycles'}
                </p>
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
                      : t.approvalPolicy.groupSelfApprove}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={!isGroupWorkspace || !canEditWorkspace}
                  onClick={() => setApprovalRequired((v) => !v)}
                  className={`min-h-[38px] px-3 rounded-lg border text-xs font-semibold shrink-0 disabled:opacity-60 ${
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
                    options={getSettlementModeOptions(t.settlementModes, isOrgWorkspace)}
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
          {/* Purpose Funds Summary -> deep-link to Funds & Accounts */}
          <div className="bg-white border border-slate-200/95 rounded-2xl p-4 space-y-3 shadow-xs">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900">
                {lang === 'vi' ? `Quỹ mục đích (${funds.length})` : `Purpose Funds (${funds.length})`}
              </h3>
              {onNavigateFunds && (
                <button
                  type="button"
                  onClick={onNavigateFunds}
                  className="min-h-[38px] px-3 rounded-lg border border-brand/30 bg-brand/5 hover:bg-brand/10 text-brand text-xs font-semibold inline-flex items-center gap-1.5 shrink-0"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>{lang === 'vi' ? 'Quản lý Quỹ & Tài khoản' : 'Manage Funds & Accounts'}</span>
                </button>
              )}
            </div>
            {funds.length === 0 ? (
              <p className="text-xs text-slate-500">{lang === 'vi' ? 'Chưa có quỹ mục đích.' : 'No funds.'}</p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {funds.map((f) => (
                  <span
                    key={f.id}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs ${
                      f.is_active
                        ? 'bg-slate-50 border-slate-200 text-slate-800'
                        : 'bg-slate-50/50 border-slate-200/70 text-slate-400'
                    }`}
                  >
                    <span className="font-semibold">{f.name}</span>
                    <span className="font-mono text-[11px] text-slate-400">[{f.code}]</span>
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* Manual Webhook Notifications (Group & Organization, Owner/Admin only) */}
          <WorkspaceWebhooksCard
            workspace={workspace}
            canManage={canManageWorkspace}
            isLocalMode={isLocalMode}
            lang={lang}
            onToast={onToast}
          />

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
                      className="w-full min-h-[38px] rounded-lg border border-amber-300 bg-amber-50 text-amber-900 text-xs font-semibold hover:bg-amber-100"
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
                          className="flex-1 min-h-[38px] rounded-lg bg-rose-600 text-white text-xs font-semibold"
                        >
                          {transferring ? '...' : lang === 'vi' ? 'Xác nhận' : 'Confirm'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmTransferStep(false)}
                          className="min-h-[38px] px-3 rounded-lg border border-slate-200 bg-white text-xs text-slate-700"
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

          {/* Archive with 2-step confirmation */}
          <div className="bg-white border border-slate-200/95 rounded-2xl p-4 space-y-2.5 shadow-xs">
            <div className="flex items-center justify-between gap-3">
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
              {workspace.archived ? (
                <button
                  type="button"
                  disabled={!canManageWorkspace || archiving}
                  onClick={handleToggleArchive}
                  className="min-h-[38px] px-3 rounded-lg border border-emerald-300 bg-emerald-50 text-emerald-800 text-xs font-semibold shrink-0 disabled:opacity-50"
                >
                  {archiving ? '...' : lang === 'vi' ? 'Khôi phục' : 'Restore'}
                </button>
              ) : (
                !confirmArchiveStep && (
                  <button
                    type="button"
                    disabled={!canManageWorkspace || archiving}
                    onClick={() => setConfirmArchiveStep(true)}
                    className="min-h-[38px] px-3 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-semibold shrink-0 disabled:opacity-50"
                  >
                    {lang === 'vi' ? 'Lưu trữ' : 'Archive'}
                  </button>
                )
              )}
            </div>
            {!workspace.archived && confirmArchiveStep && (
              <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 space-y-2">
                <p className="text-[11px] font-medium text-amber-900">
                  {lang === 'vi'
                    ? `Lưu trữ quỹ "${workspace.name}"? Quỹ sẽ chuyển sang chế độ chỉ xem.`
                    : `Archive "${workspace.name}"? The workspace will become read-only.`}
                </p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={archiving}
                    onClick={handleToggleArchive}
                    className="flex-1 min-h-[38px] rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold"
                  >
                    {archiving ? '...' : lang === 'vi' ? 'Xác nhận lưu trữ' : 'Confirm Archive'}
                  </button>
                  <button
                    type="button"
                    disabled={archiving}
                    onClick={() => setConfirmArchiveStep(false)}
                    className="min-h-[38px] px-3 rounded-lg border border-slate-200 bg-white text-xs text-slate-700"
                  >
                    {t.common.cancel}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
