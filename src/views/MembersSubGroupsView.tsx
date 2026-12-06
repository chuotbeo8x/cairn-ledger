import React, { useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  Copy,
  ExternalLink,
  GitMerge,
  Pencil,
  Plus,
  QrCode,
  RotateCcw,
  Search,
  Share2,
  Trash2,
  UserCircle,
  UserMinus,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  BaseRole,
  ContributionRequest,
  Cycle,
  Lang,
  LedgerTransaction,
  MemberKind,
  SettlementItem,
  SubGroup,
  SubGroupKind,
  Workspace,
  WorkspaceMember,
} from '../types/ledger.ts';
import {
  computeCycleMetrics,
  formatCurrency,
  getEffectiveWorkspaceRole,
  getMemberSubGroupIds,
  maskDisplayName,
} from '../core/ledgerMath.ts';
import { normalizeSearchText } from '../core/searchText.ts';
import { PlatformBridge } from '../core/platformBridge.ts';
import {
  addSubGroup,
  addWorkspaceMember,
  assignSubGroupMembers,
  deleteSubGroup,
  deleteWorkspaceMember,
  mergeVirtualMemberIntoReal,
  setMemberLifecycleStatus,
  updateSubGroup,
  updateWorkspaceMember,
} from '../services/ledger/memberAndSubGroupService.ts';
import { useDict } from '../i18n/translations.ts';
import { MemberProfilePanel } from '../components/MemberProfilePanel.tsx';
import { AppSelect } from '../components/AppSelect.tsx';
import { ActionIconButton } from '../components/ActionIconButton.tsx';
import { ActionOverflowMenu, OverflowMenuItem } from '../components/ActionOverflowMenu.tsx';
import { QuickJoinQrModal } from '../components/QuickJoinQrModal.tsx';

interface MembersSubGroupsViewProps {
  workspace: Workspace;
  cycle: Cycle | undefined;
  members: WorkspaceMember[];
  subGroups: SubGroup[];
  transactions: LedgerTransaction[];
  contributionRequests: ContributionRequest[];
  settlementItems: SettlementItem[];
  actorMember: WorkspaceMember | undefined;
  lang: Lang;
  isLocalMode?: boolean;
  onRequestGoogleSignIn?: () => void;
  onOpenPublicRoute: (publicToken: string, claimToken?: string, memberId?: string) => void;
  onOpenJoinRoute?: (joinToken: string) => void;
  onOpenShareSheet?: (opts?: { scenario?: 'summary' | 'reminder' | 'member'; memberId?: string }) => void;
  onToast: (msg: string) => void;
}

export const MembersSubGroupsView: React.FC<MembersSubGroupsViewProps> = ({
  workspace,
  cycle,
  members,
  subGroups,
  transactions,
  contributionRequests,
  settlementItems,
  actorMember,
  lang,
  isLocalMode = false,
  onRequestGoogleSignIn,
  onOpenPublicRoute,
  onOpenJoinRoute,
  onOpenShareSheet,
  onToast,
}) => {
  const t = useDict(lang);

  // Add member state
  const [displayName, setDisplayName] = useState('');
  const [memberKind, setMemberKind] = useState<MemberKind>('VIRTUAL_INDIVIDUAL');
  const [visibleMemberCount, setVisibleMemberCount] = useState(20);
  const [baseRole, setBaseRole] = useState<BaseRole>('MEMBER');
  const [weight, setWeight] = useState<number>(1);
  const [sponsorId, setSponsorId] = useState('');
  const [subGroupIds, setSubGroupIds] = useState<string[]>([]);

  // Edit / Delete member state
  const [editingMemberId, setEditingMemberId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editRole, setEditRole] = useState<BaseRole>('MEMBER');
  const [editWeight, setEditWeight] = useState<string>('1');
  const [editSponsorId, setEditSponsorId] = useState('');
  const [editSubGroupIds, setEditSubGroupIds] = useState<string[]>([]);
  const [confirmDeleteMemberId, setConfirmDeleteMemberId] = useState<string | null>(null);

  // Add sub-group state
  const [showAddSubGroup, setShowAddSubGroup] = useState(false);
  const [sgName, setSgName] = useState('');
  const [sgKind, setSgKind] = useState<SubGroupKind>(
    workspace.mode === 'ORGANIZATION' ? 'DEPARTMENT' : workspace.mode === 'GROUP' ? 'GROUP' : 'FAMILY_UNIT',
  );
  const [sgLeaderId, setSgLeaderId] = useState(members[0]?.id || '');
  const [sgCap, setSgCap] = useState(0);
  const [sgMemberIds, setSgMemberIds] = useState<string[]>([]);
  const [sgMemberSearch, setSgMemberSearch] = useState('');

  // Unified Edit (details + members) / Delete sub-group state
  const [editingSgId, setEditingSgId] = useState<string | null>(null);
  const [editSgName, setEditSgName] = useState('');
  const [editSgLeaderId, setEditSgLeaderId] = useState('');
  const [editSgCap, setEditSgCap] = useState(0);
  const [editSgMemberIds, setEditSgMemberIds] = useState<string[]>([]);
  const [editSgMemberSearch, setEditSgMemberSearch] = useState('');
  const [confirmDeleteSgId, setConfirmDeleteSgId] = useState<string | null>(null);

  const [selectedMemberId, setSelectedMemberId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'ACTIVE' | 'INACTIVE' | 'ALL'>('ACTIVE');
  const [subGroupFilterId, setSubGroupFilterId] = useState('');
  const [memberQuery, setMemberQuery] = useState('');
  const [showAddMember, setShowAddMember] = useState(false);
  const [showAddAdvanced, setShowAddAdvanced] = useState(false);
  const [showQuickJoinModal, setShowQuickJoinModal] = useState(false);
  const [failedAvatarIds, setFailedAvatarIds] = useState<Record<string, boolean>>({});

  // Merge state
  const [mergeSourceId, setMergeSourceId] = useState('');
  const [mergeTargetId, setMergeTargetId] = useState('');
  const [busy, setBusy] = useState(false);

  const effectiveRole = getEffectiveWorkspaceRole(workspace, actorMember);
  const isAdmin = effectiveRole === 'OWNER' || effectiveRole === 'ADMIN';
  const canManage = isAdmin && !workspace.archived;
  const canOpenQuickJoin = Boolean(
    workspace.mode !== 'PERSONAL' &&
      actorMember &&
      !workspace.archived &&
      (isAdmin || Boolean(workspace.join_token)),
  );
  const activeMembers = useMemo(() => members.filter((m) => m.status === 'ACTIVE'), [members]);
  const activeRealMembers = members.filter((m) => m.status === 'ACTIVE' && m.member_kind === 'REAL');
  const activeVirtualMembers = members.filter((m) => m.status === 'ACTIVE' && m.member_kind !== 'REAL');
  const inactiveCount = members.filter((m) => m.status !== 'ACTIVE').length;

  const cycleMetrics = useMemo(
    () => computeCycleMetrics(cycle, members, transactions),
    [cycle, members, transactions],
  );
  const netByMemberId = useMemo(
    () => new Map(cycleMetrics.member_positions.map((pos) => [pos.member_id, pos.net_position])),
    [cycleMetrics.member_positions],
  );

  const subGroupFilterCounts = useMemo(() => {
    const validSet = new Set(subGroups.map((s) => s.id));
    const counts = new Map<string, number>();
    let unassignedCount = 0;
    for (const m of members) {
      if (statusFilter === 'ACTIVE' && m.status !== 'ACTIVE') continue;
      if (statusFilter === 'INACTIVE' && m.status === 'ACTIVE') continue;
      const gids = getMemberSubGroupIds(m).filter((gid) => validSet.has(gid));
      if (gids.length === 0) {
        unassignedCount += 1;
      } else {
        for (const gid of gids) {
          counts.set(gid, (counts.get(gid) || 0) + 1);
        }
      }
    }
    return { counts, unassignedCount };
  }, [members, subGroups, statusFilter]);

  const filteredMembers = useMemo(() => {
    const q = normalizeSearchText(memberQuery);
    const validSet = new Set(subGroups.map((s) => s.id));
    return members.filter((m) => {
      if (statusFilter === 'ACTIVE' && m.status !== 'ACTIVE') return false;
      if (statusFilter === 'INACTIVE' && m.status === 'ACTIVE') return false;
      if (subGroupFilterId) {
        const gids = getMemberSubGroupIds(m).filter((gid) => validSet.has(gid));
        if (subGroupFilterId === '__unassigned__') {
          if (gids.length > 0) return false;
        } else if (!gids.includes(subGroupFilterId)) {
          return false;
        }
      }
      if (q && !normalizeSearchText(m.display_name).includes(q)) return false;
      return true;
    });
  }, [members, subGroups, statusFilter, subGroupFilterId, memberQuery]);

  const selectedMember = useMemo(
    () => (selectedMemberId ? members.find((m) => m.id === selectedMemberId) ?? null : null),
    [selectedMemberId, members],
  );

  const isMemberUsedInLedger = (memberId: string) =>
    transactions.some(
      (tx) => tx.payer_member_id === memberId || tx.splits.some((s) => s.member_id === memberId),
    ) ||
    contributionRequests.some((cr) => cr.member_id === memberId) ||
    settlementItems.some((st) => st.from_member_id === memberId || st.to_member_id === memberId);

  const handleAddMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actorMember || !canManage || !displayName.trim()) return;
    setBusy(true);
    try {
      await addWorkspaceMember({
        workspaceId: workspace.id,
        displayName,
        memberKind,
        baseRole,
        defaultWeight: weight,
        sponsoredByMemberId: sponsorId,
        subGroupIds,
        actor: actorMember,
      });
      setDisplayName('');
      setWeight(1);
      setSubGroupIds([]);
      setShowAddAdvanced(false);
      setShowAddMember(false);
      onToast(lang === 'vi' ? 'Đã thêm thành viên vào sổ quỹ.' : 'Member added.');
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const startEditMember = (m: WorkspaceMember) => {
    setEditingMemberId(m.id);
    setEditName(m.display_name);
    setEditRole(m.base_role);
    setEditWeight(String(m.default_weight));
    setEditSponsorId(m.sponsored_by_member_id || '');
    setEditSubGroupIds(getMemberSubGroupIds(m));
    setConfirmDeleteMemberId(null);
  };

  const handleSaveMember = async (m: WorkspaceMember) => {
    if (!actorMember || !editName.trim()) return;
    setBusy(true);
    try {
      await updateWorkspaceMember({
        workspaceId: workspace.id,
        member: m,
        displayName: editName,
        baseRole: editRole,
        defaultWeight: Number(editWeight) || 1,
        sponsoredByMemberId: editSponsorId,
        subGroupIds: editSubGroupIds,
        actor: actorMember,
      });
      setEditingMemberId(null);
      onToast(lang === 'vi' ? `Đã cập nhật thành viên "${editName}".` : `Updated "${editName}".`);
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteMember = async (m: WorkspaceMember) => {
    if (!actorMember) return;
    if (isMemberUsedInLedger(m.id)) {
      onToast(
        lang === 'vi'
          ? 'Thành viên này đã có lịch sử thu chi nên không thể xóa. Hãy dùng nút "Rời nhóm" (giữ tên lịch sử) hoặc vào Hồ sơ để Ẩn danh.'
          : 'Cannot delete a member with ledger history. Use "Mark Exited" (keeps name) or open Profile to Anonymize.',
      );
      setConfirmDeleteMemberId(null);
      return;
    }
    setBusy(true);
    try {
      await deleteWorkspaceMember({ workspaceId: workspace.id, member: m, actor: actorMember });
      setConfirmDeleteMemberId(null);
      onToast(lang === 'vi' ? `Đã xóa thành viên "${m.display_name}".` : `Deleted "${m.display_name}".`);
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleAddSubGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actorMember || !sgName.trim()) return;
    setBusy(true);
    try {
      await addSubGroup({
        workspaceId: workspace.id,
        name: sgName,
        kind: sgKind,
        leaderMemberId: sgLeaderId,
        budgetCap: sgCap,
        memberIds: sgMemberIds,
        allMembers: members,
        actor: actorMember,
      });
      const assignedCount = sgMemberIds.length;
      setSgName('');
      setSgCap(0);
      setSgMemberIds([]);
      setSgMemberSearch('');
      setShowAddSubGroup(false);
      onToast(
        assignedCount > 0
          ? lang === 'vi'
            ? `Đã tạo nhóm và thêm nhanh ${assignedCount} thành viên.`
            : `Sub-group created with ${assignedCount} members.`
          : lang === 'vi'
            ? 'Đã tạo nhóm con / phòng ban.'
            : 'Sub-group created.',
      );
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const startEditSubGroup = (sg: SubGroup) => {
    setEditingSgId(sg.id);
    setEditSgName(sg.name);
    setEditSgLeaderId(sg.leader_member_id || '');
    setEditSgCap(sg.budget_cap);
    setEditSgMemberIds(
      activeMembers
        .filter((m) => getMemberSubGroupIds(m).includes(sg.id))
        .map((m) => m.id),
    );
    setEditSgMemberSearch('');
    setConfirmDeleteSgId(null);
    setShowAddSubGroup(false);
  };

  const handleSaveSubGroup = async (sg: SubGroup) => {
    if (!actorMember || !editSgName.trim()) return;
    setBusy(true);
    try {
      await updateSubGroup({
        workspaceId: workspace.id,
        subGroup: sg,
        name: editSgName,
        leaderMemberId: editSgLeaderId,
        budgetCap: editSgCap,
        actor: actorMember,
      });
      await assignSubGroupMembers({
        workspaceId: workspace.id,
        subGroup: { ...sg, name: editSgName.trim() },
        memberIds: editSgMemberIds,
        allMembers: members,
        actor: actorMember,
      });
      setEditingSgId(null);
      onToast(
        lang === 'vi'
          ? `Đã cập nhật nhóm "${editSgName.trim()}" (${editSgMemberIds.length} thành viên).`
          : `Updated "${editSgName.trim()}" (${editSgMemberIds.length} members).`,
      );
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteSubGroup = async (sg: SubGroup) => {
    if (!actorMember) return;
    setBusy(true);
    try {
      await deleteSubGroup({ workspaceId: workspace.id, subGroup: sg, actor: actorMember });
      setConfirmDeleteSgId(null);
      onToast(lang === 'vi' ? `Đã xóa nhóm "${sg.name}".` : `Deleted "${sg.name}".`);
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleMerge = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actorMember || !mergeSourceId || !mergeTargetId) return;
    const src = members.find((m) => m.id === mergeSourceId);
    const tgt = members.find((m) => m.id === mergeTargetId);
    if (!src || !tgt) return;
    setBusy(true);
    try {
      await mergeVirtualMemberIntoReal({
        workspaceId: workspace.id,
        sourceMember: src,
        targetMember: tgt,
        contributionRequests,
        settlementItems,
        actor: actorMember,
      });
      setMergeSourceId('');
      setMergeTargetId('');
      onToast(
        lang === 'vi'
          ? `Đã gộp ${src.display_name} vào ${tgt.display_name} (giữ nguyên lịch sử sổ quỹ).`
          : `Merged ${src.display_name} into ${tgt.display_name}.`,
      );
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleToggleExit = async (m: WorkspaceMember, nextStatus: 'ACTIVE' | 'EXITED') => {
    if (!actorMember) return;
    setBusy(true);
    try {
      await setMemberLifecycleStatus({
        workspaceId: workspace.id,
        member: m,
        status: nextStatus,
        actor: actorMember,
      });
      onToast(
        nextStatus === 'EXITED'
          ? lang === 'vi'
            ? `Đã đánh dấu "${m.display_name}" rời nhóm (giữ nguyên tên trong lịch sử).`
            : `Marked "${m.display_name}" as exited (name kept in history).`
          : lang === 'vi'
            ? `Đã kích hoạt lại thành viên "${m.display_name}".`
            : `Reactivated "${m.display_name}".`,
      );
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const renderStatusLabel = (status: WorkspaceMember['status']) => {
    if (status === 'EXITED') return lang === 'vi' ? 'Đã rời nhóm' : 'Exited';
    if (status === 'ANONYMIZED') return lang === 'vi' ? 'Đã ẩn danh' : 'Anonymized';
    if (status === 'MERGED') return lang === 'vi' ? 'Đã gộp' : 'Merged';
    return '';
  };

  if (selectedMember) {
    return (
      <MemberProfilePanel
        workspace={workspace}
        cycle={cycle}
        member={selectedMember}
        members={members}
        subGroups={subGroups}
        transactions={transactions}
        contributionRequests={contributionRequests}
        settlementItems={settlementItems}
        actorMember={actorMember}
        lang={lang}
        isLocalMode={isLocalMode}
        onRequestGoogleSignIn={onRequestGoogleSignIn}
        onBack={() => setSelectedMemberId(null)}
        onOpenPublicRoute={onOpenPublicRoute}
        onOpenShareSheet={onOpenShareSheet}
        onToast={onToast}
      />
    );
  }

  return (
    <div className="space-y-5 sm:space-y-6">
      {/* Members Registry */}
      <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden min-w-0">
        <div className="px-4 sm:px-5 py-4 border-b border-slate-200 space-y-3">
          <div className="space-y-2 sm:space-y-0 sm:flex sm:items-start sm:justify-between sm:gap-3">
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2 min-w-0">
                  <Users className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span className="sm:hidden truncate">{lang === 'vi' ? 'Thành viên' : 'Members'}</span>
                  <span className="hidden sm:inline truncate">{lang === 'vi' ? 'Danh sách Thành viên' : 'Members'}</span>
                </h3>
                <div className="flex sm:hidden items-center gap-1.5 shrink-0">
                  {canOpenQuickJoin && (
                    <button
                      type="button"
                      onClick={() => setShowQuickJoinModal(true)}
                      className="min-h-[40px] px-2.5 rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 text-xs font-semibold inline-flex items-center gap-1 shrink-0 transition-colors"
                    >
                      <QrCode className="w-3.5 h-3.5 text-brand shrink-0" />
                      <span>QR</span>
                    </button>
                  )}
                  {canManage && (
                    <button
                      type="button"
                      onClick={() => setShowAddMember((v) => !v)}
                      className={`min-h-[40px] px-3 rounded-xl text-xs font-semibold inline-flex items-center gap-1 shrink-0 transition-colors ${
                        showAddMember
                          ? 'border border-slate-200 bg-slate-100 text-slate-700 hover:bg-slate-200'
                          : 'bg-brand text-white hover:bg-brand-hover'
                      }`}
                    >
                      {showAddMember ? (
                        <>
                          <X className="w-3.5 h-3.5 shrink-0" />
                          <span>{t.common.cancel}</span>
                        </>
                      ) : (
                        <>
                          <UserPlus className="w-3.5 h-3.5 shrink-0" />
                          <span>{lang === 'vi' ? 'Thêm' : 'Add'}</span>
                        </>
                      )}
                    </button>
                  )}
                </div>
              </div>
              <p className="text-xs text-slate-500 leading-relaxed">
                {lang === 'vi'
                  ? 'Chạm vào thành viên để xem hồ sơ, chênh lệch thu chi, mã VietQR và lịch sử giao dịch.'
                  : 'Tap any member to open their profile, balance, VietQR payout details, and history.'}
              </p>
            </div>
            <div className="hidden sm:flex items-center gap-2 shrink-0">
              {canOpenQuickJoin && (
                <button
                  type="button"
                  onClick={() => setShowQuickJoinModal(true)}
                  className="min-h-[40px] px-3.5 rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 hover:border-slate-300 text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 transition-colors"
                >
                  <QrCode className="w-4 h-4 text-brand shrink-0" />
                  <span>{lang === 'vi' ? 'Mời bằng QR' : 'QR Invite'}</span>
                </button>
              )}
              {canManage && (
                <button
                  type="button"
                  onClick={() => setShowAddMember((v) => !v)}
                  className={`min-h-[40px] px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 transition-colors ${
                    showAddMember
                      ? 'border border-slate-200 bg-slate-100 text-slate-700 hover:bg-slate-200'
                      : 'bg-brand text-white hover:bg-brand-hover'
                  }`}
                >
                  {showAddMember ? (
                    <>
                      <X className="w-4 h-4 shrink-0" />
                      <span>{t.common.cancel}</span>
                    </>
                  ) : (
                    <>
                      <UserPlus className="w-4 h-4 shrink-0" />
                      <span>{lang === 'vi' ? 'Thêm' : 'Add'}</span>
                    </>
                  )}
                </button>
              )}
            </div>
          </div>

          {/* Overflow-free segmented status filter + Search */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex sm:inline-flex items-center gap-1 p-1 bg-slate-100 rounded-xl w-full sm:w-auto">
              <button
                type="button"
                onClick={() => setStatusFilter('ACTIVE')}
                className={`flex-auto min-h-[38px] sm:min-h-[34px] px-2 sm:px-3 rounded-lg text-[11px] sm:text-xs font-semibold text-center whitespace-nowrap transition-colors ${
                  statusFilter === 'ACTIVE'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <span className="sm:hidden">{lang === 'vi' ? 'Hoạt động' : 'Active'}</span>
                <span className="hidden sm:inline">{lang === 'vi' ? 'Đang hoạt động' : 'Active'}</span>{' '}
                <span className="font-mono">({members.length - inactiveCount})</span>
              </button>
              <button
                type="button"
                onClick={() => setStatusFilter('INACTIVE')}
                className={`flex-auto min-h-[38px] sm:min-h-[34px] px-2 sm:px-3 rounded-lg text-[11px] sm:text-xs font-semibold text-center whitespace-nowrap transition-colors ${
                  statusFilter === 'INACTIVE'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <span className="sm:hidden">{lang === 'vi' ? 'Đã rời' : 'Former'}</span>
                <span className="hidden sm:inline">{lang === 'vi' ? 'Đã rời / Ẩn danh' : 'Former'}</span>{' '}
                <span className="font-mono">({inactiveCount})</span>
              </button>
              <button
                type="button"
                onClick={() => setStatusFilter('ALL')}
                className={`flex-auto min-h-[38px] sm:min-h-[34px] px-2 sm:px-3 rounded-lg text-[11px] sm:text-xs font-semibold text-center whitespace-nowrap transition-colors ${
                  statusFilter === 'ALL'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t.common.all} <span className="font-mono">({members.length})</span>
              </button>
            </div>
            <div className="relative w-full sm:w-64">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={memberQuery}
                onChange={(e) => setMemberQuery(e.target.value)}
                placeholder={lang === 'vi' ? 'Tìm thành viên...' : 'Search member...'}
                className="w-full h-10 rounded-xl border border-slate-200 bg-slate-50/70 pl-8 pr-8 text-xs text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand/25"
              />
              {memberQuery && (
                <button
                  type="button"
                  onClick={() => setMemberQuery('')}
                  aria-label={lang === 'vi' ? 'Xóa tìm kiếm' : 'Clear search'}
                  className="absolute right-2 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-700"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {subGroups.length > 0 && (
            <div
              className="flex flex-wrap items-center gap-1.5 pt-0.5"
              role="group"
              aria-label={lang === 'vi' ? 'Lọc nhanh theo nhóm / tag' : 'Filter by sub-group tags'}
            >
              <button
                type="button"
                aria-pressed={subGroupFilterId === ''}
                onClick={() => setSubGroupFilterId('')}
                className={`min-h-[32px] px-2.5 py-1 rounded-lg border text-xs font-semibold transition-colors ${
                  subGroupFilterId === ''
                    ? 'border-brand bg-brand text-white'
                    : 'border-slate-200 bg-slate-50/70 text-slate-600 hover:bg-slate-100'
                }`}
              >
                {lang === 'vi' ? 'Tất cả nhóm' : 'All groups'}
              </button>
              {subGroups.map((sg) => {
                const isSelected = subGroupFilterId === sg.id;
                const count = subGroupFilterCounts.counts.get(sg.id) || 0;
                return (
                  <button
                    key={sg.id}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => setSubGroupFilterId(isSelected ? '' : sg.id)}
                    className={`min-h-[32px] px-2.5 py-1 rounded-lg border text-xs font-semibold inline-flex items-center gap-1 transition-colors ${
                      isSelected
                        ? 'border-brand bg-brand text-white'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <span>{sg.name}</span>
                    <span
                      className={`font-mono text-[11px] ${
                        isSelected ? 'text-sky-100' : 'text-slate-400'
                      }`}
                    >
                      ({count})
                    </span>
                  </button>
                );
              })}
              {subGroupFilterCounts.unassignedCount > 0 && (
                <button
                  type="button"
                  aria-pressed={subGroupFilterId === '__unassigned__'}
                  onClick={() =>
                    setSubGroupFilterId(
                      subGroupFilterId === '__unassigned__' ? '' : '__unassigned__',
                    )
                  }
                  className={`min-h-[32px] px-2.5 py-1 rounded-lg border text-xs font-semibold inline-flex items-center gap-1 transition-colors ${
                    subGroupFilterId === '__unassigned__'
                      ? 'border-brand bg-brand text-white'
                      : 'border-slate-200 bg-slate-50/70 text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  <span>{lang === 'vi' ? 'Chưa gắn nhóm' : 'Unassigned'}</span>
                  <span
                    className={`font-mono text-[11px] ${
                      subGroupFilterId === '__unassigned__' ? 'text-sky-100' : 'text-slate-400'
                    }`}
                  >
                    ({subGroupFilterCounts.unassignedCount})
                  </span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* Collapsible Add Member Form (1-field quick add + optional advanced fields) */}
        {canManage && showAddMember && (
          <form onSubmit={handleAddMember} className="p-4 sm:p-5 border-b border-slate-200 bg-sky-50/40 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-semibold text-slate-800">
                {lang === 'vi' ? 'Thêm Thành viên / Khách không dùng app' : 'Add Member / Guest'}
              </div>
              <button
                type="button"
                onClick={() => setShowAddAdvanced((v) => !v)}
                className="min-h-[32px] px-2.5 rounded-lg text-[11px] font-semibold text-brand hover:bg-white/70 inline-flex items-center gap-1"
              >
                <span>{lang === 'vi' ? 'Tùy chọn nâng cao' : 'Advanced options'}</span>
                <ChevronDown className={`w-3.5 h-3.5 transition-transform ${showAddAdvanced ? 'rotate-180' : ''}`} />
              </button>
            </div>
            <div className="flex flex-col sm:flex-row gap-2.5">
              <input
                type="text"
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder={lang === 'vi' ? 'Tên hiển thị...' : 'Display name...'}
                className="flex-1 h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm"
              />
              <button
                type="submit"
                disabled={busy}
                className="w-full sm:w-auto min-h-[44px] px-5 rounded-xl bg-brand text-white hover:bg-brand-hover text-sm font-semibold inline-flex items-center justify-center gap-1.5 shrink-0"
              >
                <Plus className="w-4 h-4" />
                <span>{lang === 'vi' ? 'Lưu thành viên mới' : 'Save New Member'}</span>
              </button>
            </div>
            {showAddAdvanced && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 pt-1">
                <AppSelect
                  value={memberKind}
                  onChange={(val) => setMemberKind(val as MemberKind)}
                  className="h-11 rounded-xl"
                  options={[
                    { value: 'VIRTUAL_INDIVIDUAL', label: t.memberKinds.VIRTUAL_INDIVIDUAL },
                    { value: 'VIRTUAL_GROUP', label: t.memberKinds.VIRTUAL_GROUP },
                    { value: 'REAL', label: t.memberKinds.REAL },
                  ]}
                />
                <AppSelect
                  value={baseRole}
                  onChange={(val) => setBaseRole(val as BaseRole)}
                  className="h-11 rounded-xl"
                  options={[
                    { value: 'MEMBER', label: t.roles.MEMBER },
                    { value: 'ADMIN', label: t.roles.ADMIN },
                    { value: 'APPROVER', label: t.roles.APPROVER },
                    { value: 'VIEWER', label: t.roles.VIEWER },
                  ]}
                />
                <input
                  type="number"
                  step="0.5"
                  min="0.5"
                  value={weight}
                  onChange={(e) => setWeight(Number(e.target.value) || 1)}
                  placeholder={lang === 'vi' ? 'Số suất chia (VD: 1)' : 'Shares'}
                  title={lang === 'vi' ? 'Số suất chia mặc định (VD: 2.5 cho gia đình)' : 'Default shares'}
                  className="h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm font-mono"
                />
                <AppSelect
                  value={sponsorId}
                  onChange={setSponsorId}
                  className="h-11 rounded-xl"
                  options={[
                    { value: '', label: lang === 'vi' ? 'Không người bảo lãnh' : 'No sponsor' },
                    ...activeRealMembers.map((r) => ({
                      value: r.id,
                      label: `${lang === 'vi' ? 'Bảo lãnh' : 'Sponsor'}: ${r.display_name}`,
                    })),
                  ]}
                />
                {subGroups.length > 0 && (
                  <div className="sm:col-span-2 lg:col-span-5 space-y-1.5 pt-0.5">
                    <div className="text-[11px] font-semibold text-slate-600">
                      {lang === 'vi' ? 'Nhóm / Tag (chọn nhiều)' : 'Sub-Groups / Tags'}
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {subGroups.map((sg) => {
                        const selected = subGroupIds.includes(sg.id);
                        return (
                          <button
                            key={sg.id}
                            type="button"
                            aria-pressed={selected}
                            onClick={() =>
                              setSubGroupIds((prev) =>
                                prev.includes(sg.id)
                                  ? prev.filter((id) => id !== sg.id)
                                  : [...prev, sg.id],
                              )
                            }
                            className={`min-h-[34px] px-2.5 py-1 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                              selected
                                ? 'border-brand bg-sky-50 text-brand'
                                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            {selected && <Check className="w-3 h-3 stroke-[2.5]" />}
                            <span>{sg.name}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}
          </form>
        )}

        {/* Member Cards: 1-column mobile / 2-column grid on desktop */}
        <div className="p-3 sm:p-4 grid grid-cols-1 md:grid-cols-2 gap-2.5 bg-slate-50/40">
          {filteredMembers.slice(0, visibleMemberCount).map((m) => {
            const sponsor = members.find((x) => x.id === m.sponsored_by_member_id);
            const memberSubGroups = getMemberSubGroupIds(m)
              .map((gid) => subGroups.find((s) => s.id === gid))
              .filter((s): s is SubGroup => Boolean(s));
            const magicUrl =
              !isLocalMode && isAdmin && cycle && m.claim_token
                ? `${window.location.origin}/p/${cycle.public_token}#m=${m.claim_token}`
                : '';
            const isEditing = editingMemberId === m.id;
            const isConfirmingDelete = confirmDeleteMemberId === m.id;

            if (isEditing) {
              return (
                <div
                  key={m.id}
                  className="md:col-span-2 rounded-2xl border border-brand/30 bg-white p-4 sm:px-5 sm:py-4 space-y-3 shadow-2xs"
                >
                  <div className="text-xs font-semibold text-slate-800">
                    {lang === 'vi' ? 'Chỉnh sửa thông tin thành viên' : 'Edit Member'}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
                    <input
                      type="text"
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      placeholder={lang === 'vi' ? 'Tên hiển thị' : 'Display name'}
                      className="lg:col-span-2 h-11 sm:h-9 rounded-xl sm:rounded-lg border border-slate-200 bg-white px-3 sm:px-2.5 text-sm sm:text-xs"
                    />
                    <AppSelect
                      value={editRole}
                      disabled={m.base_role === 'OWNER'}
                      onChange={(val) => setEditRole(val as BaseRole)}
                      className="h-11 sm:h-9 rounded-xl sm:rounded-lg"
                      options={[
                        ...(m.base_role === 'OWNER' ? [{ value: 'OWNER', label: t.roles.OWNER }] : []),
                        { value: 'ADMIN', label: t.roles.ADMIN },
                        { value: 'APPROVER', label: t.roles.APPROVER },
                        { value: 'MEMBER', label: t.roles.MEMBER },
                        { value: 'VIEWER', label: t.roles.VIEWER },
                      ]}
                    />
                    <input
                      type="number"
                      step="0.5"
                      min="0.5"
                      max="100"
                      value={editWeight}
                      onChange={(e) => setEditWeight(e.target.value)}
                      placeholder={lang === 'vi' ? 'Số suất chia' : 'Shares'}
                      className="h-11 sm:h-9 rounded-xl sm:rounded-lg border border-slate-200 bg-white px-3 sm:px-2.5 text-sm sm:text-xs font-mono"
                    />
                    <AppSelect
                      value={editSponsorId}
                      onChange={setEditSponsorId}
                      className="h-11 sm:h-9 rounded-xl sm:rounded-lg"
                      options={[
                        { value: '', label: lang === 'vi' ? 'Không bảo lãnh' : 'No sponsor' },
                        ...activeRealMembers
                          .filter((r) => r.id !== m.id)
                          .map((r) => ({
                            value: r.id,
                            label: `${lang === 'vi' ? 'Bảo lãnh' : 'Sponsor'}: ${r.display_name}`,
                          })),
                      ]}
                    />
                  </div>

                  <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2.5">
                    {subGroups.length > 0 ? (
                      <div className="space-y-1.5 flex-1">
                        <div className="text-[11px] font-semibold text-slate-600">
                          {lang === 'vi' ? 'Nhóm / Tag (chọn nhiều)' : 'Sub-Groups / Tags'}
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {subGroups.map((s) => {
                            const selected = editSubGroupIds.includes(s.id);
                            return (
                              <button
                                key={s.id}
                                type="button"
                                aria-pressed={selected}
                                onClick={() =>
                                  setEditSubGroupIds((prev) =>
                                    prev.includes(s.id)
                                      ? prev.filter((id) => id !== s.id)
                                      : [...prev, s.id],
                                  )
                                }
                                className={`min-h-[34px] px-2.5 py-1 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                                  selected
                                    ? 'border-brand bg-sky-50 text-brand'
                                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                                }`}
                              >
                                {selected && <Check className="w-3 h-3 stroke-[2.5]" />}
                                <span>{s.name}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ) : (
                      <span className="hidden sm:inline" />
                    )}
                    <div className="grid grid-cols-2 sm:flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingMemberId(null)}
                        className="min-h-[44px] sm:min-h-[34px] px-3 rounded-xl sm:rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-600 inline-flex items-center justify-center gap-1"
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>{t.common.cancel}</span>
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleSaveMember(m)}
                        className="min-h-[44px] sm:min-h-[34px] px-3.5 rounded-xl sm:rounded-lg bg-brand text-white hover:bg-brand-hover text-xs font-semibold inline-flex items-center justify-center gap-1"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>{lang === 'vi' ? 'Lưu' : 'Save'}</span>
                      </button>
                    </div>
                  </div>
                </div>
              );
            }

            const shownName = maskDisplayName(m.display_name);
            const nameParts = shownName.trim().split(/\s+/).filter(Boolean);
            const avatarLetters =
              nameParts.length >= 2
                ? (nameParts[0][0] + nameParts[nameParts.length - 1][0]).toUpperCase()
                : (nameParts[0]?.slice(0, 2) || 'TV').toUpperCase();
            const tonePalette = [
              'bg-emerald-50 text-emerald-800 border-emerald-200/70',
              'bg-sky-50 text-sky-800 border-sky-200/70',
              'bg-amber-50 text-amber-800 border-amber-200/70',
              'bg-indigo-50 text-indigo-800 border-indigo-200/70',
              'bg-rose-50 text-rose-800 border-rose-200/70',
              'bg-teal-50 text-teal-800 border-teal-200/70',
            ];
            let toneHash = 0;
            for (let i = 0; i < m.id.length; i++) toneHash = (toneHash * 31 + m.id.charCodeAt(i)) >>> 0;
            const avatarTone =
              m.status === 'ACTIVE'
                ? tonePalette[toneHash % tonePalette.length]
                : 'bg-slate-100 text-slate-500 border-slate-200';

            const hasMagicLink =
              !isLocalMode && isAdmin && m.status === 'ACTIVE' && Boolean(m.claim_token) && Boolean(cycle);
            const rawAvatarUrl = m.avatar_url;
            const avatarUrl =
              rawAvatarUrl && /^https:\/\//i.test(rawAvatarUrl) && !failedAvatarIds[m.id]
                ? rawAvatarUrl
                : '';
            const cycleNet = cycle ? (netByMemberId.get(m.id) ?? 0) : null;

            return (
              <article
                key={m.id}
                className={`rounded-2xl border border-slate-200/90 bg-white p-3 sm:px-4 sm:py-3 shadow-2xs flex ${
                  isConfirmingDelete
                    ? 'flex-col sm:flex-row sm:items-center md:col-span-2'
                    : 'flex-row items-center'
                } justify-between gap-2.5 sm:gap-3 hover:border-slate-300/90 hover:bg-slate-50/50 transition-colors min-w-0`}
              >
                {/* Identity Header: whole left block tappable on mobile to open profile */}
                <button
                  type="button"
                  onClick={() => setSelectedMemberId(m.id)}
                  className="flex items-center gap-2.5 sm:gap-3 min-w-0 text-left flex-1 group"
                >
                  {avatarUrl ? (
                    <img
                      src={avatarUrl}
                      alt={shownName}
                      referrerPolicy="no-referrer"
                      onError={() =>
                        setFailedAvatarIds((prev) => ({ ...prev, [m.id]: true }))
                      }
                      className="w-10 h-10 rounded-xl border border-slate-200 object-cover shrink-0"
                    />
                  ) : (
                    <div
                      className={`w-10 h-10 rounded-xl border text-xs font-semibold flex items-center justify-center shrink-0 ${avatarTone}`}
                    >
                      {avatarLetters}
                    </div>
                  )}
                  <div className="min-w-0 space-y-0.5 sm:space-y-1">
                    <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
                      <span className="text-sm font-bold sm:font-semibold text-slate-900 group-hover:text-brand transition-colors break-words">
                        {shownName}
                      </span>
                      {m.status !== 'ACTIVE' && (
                        <span
                          className={`px-1.5 sm:px-2 py-0.5 rounded-md text-[11px] font-semibold shrink-0 ${
                            m.status === 'EXITED'
                              ? 'bg-amber-50 text-amber-800 border border-amber-200'
                              : 'bg-slate-100 text-slate-600 border border-slate-200'
                          }`}
                        >
                          {renderStatusLabel(m.status)}
                        </span>
                      )}
                      {cycleNet !== null && m.status === 'ACTIVE' && (
                        <span
                          className={`px-1.5 py-0.5 rounded-md text-[11px] font-mono font-semibold tabular-nums shrink-0 ${
                            cycleNet > 0
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/80'
                              : cycleNet < 0
                                ? 'bg-rose-50 text-rose-700 border border-rose-200/80'
                                : 'bg-slate-100 text-slate-500 border border-slate-200/80'
                          }`}
                        >
                          {formatCurrency(cycleNet, workspace.base_currency, true)}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-slate-600 leading-snug">
                      {m.base_role !== 'MEMBER' ? (
                        <>
                          <span
                            className={`inline-flex items-center px-1.5 py-0.5 rounded-md border text-[11px] font-semibold ${
                              m.base_role === 'OWNER'
                                ? 'bg-amber-50 border-amber-200/90 text-amber-800'
                                : m.base_role === 'VIEWER'
                                  ? 'bg-slate-100 border-slate-200 text-slate-700'
                                  : 'bg-sky-50 border-sky-200/80 text-brand'
                            }`}
                          >
                            {t.roles[m.base_role]}
                          </span>
                          {m.member_kind !== 'REAL' && (
                            <>
                              <span aria-hidden="true" className="text-slate-300">·</span>
                              <span className="text-slate-500">{t.memberKinds[m.member_kind]}</span>
                            </>
                          )}
                        </>
                      ) : (
                        <span className={m.member_kind === 'REAL' ? 'font-medium text-slate-600' : 'text-slate-500'}>
                          {t.memberKinds[m.member_kind]}
                        </span>
                      )}
                      {m.default_weight !== 1 && (
                        <>
                          <span aria-hidden="true" className="text-slate-300">·</span>
                          <span className="font-mono font-semibold text-slate-700">
                            {m.default_weight} {lang === 'vi' ? 'suất' : 'shares'}
                          </span>
                        </>
                      )}
                      {sponsor && (
                        <>
                          <span aria-hidden="true" className="text-slate-300">·</span>
                          <span className="break-words">
                            {lang === 'vi' ? 'Bảo lãnh' : 'Sponsor'}: {maskDisplayName(sponsor.display_name)}
                          </span>
                        </>
                      )}
                      {memberSubGroups.map((sgItem) => (
                        <React.Fragment key={sgItem.id}>
                          <span aria-hidden="true" className="text-slate-300">·</span>
                          <span className="px-1.5 py-0.5 rounded-md bg-sky-50 border border-sky-200/80 text-brand text-[11px] font-semibold">
                            {sgItem.name}
                          </span>
                        </React.Fragment>
                      ))}
                      {m.merged_into_member_id && (
                        <>
                          <span aria-hidden="true" className="text-slate-300">·</span>
                          <span>
                            → {maskDisplayName(members.find((x) => x.id === m.merged_into_member_id)?.display_name || m.merged_into_member_id)}
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                </button>

                {/* Primary Action + Overflow Dropdown Menu */}
                {(() => {
                  const primaryKind: 'share' | 'copy' | 'reactivate' | 'profile' =
                    m.status === 'ACTIVE' && cycle && onOpenShareSheet
                      ? 'share'
                      : m.status === 'ACTIVE' && hasMagicLink
                        ? 'copy'
                        : m.status === 'EXITED'
                          ? 'reactivate'
                          : 'profile';

                  const overflowItems: OverflowMenuItem[] = [];
                  if (primaryKind !== 'profile') {
                    overflowItems.push({
                      id: 'profile',
                      label: lang === 'vi' ? 'Xem hồ sơ & chi tiết' : 'View profile & details',
                      icon: <UserCircle className="w-4 h-4" />,
                      onClick: () => setSelectedMemberId(m.id),
                    });
                  }
                  if (hasMagicLink && cycle) {
                    overflowItems.push({
                      id: 'open-claim',
                      label:
                        lang === 'vi'
                          ? 'Mở trang cá nhân & Nhận tài khoản'
                          : 'Open personal page & claim',
                      icon: <ExternalLink className="w-4 h-4" />,
                      onClick: () => onOpenPublicRoute(cycle.public_token, m.claim_token),
                    });
                    if (primaryKind !== 'copy') {
                      overflowItems.push({
                        id: 'copy-link',
                        label: lang === 'vi' ? 'Chép link chia sẻ riêng' : 'Copy personal link',
                        icon: <Copy className="w-4 h-4" />,
                        onClick: async () => {
                          await PlatformBridge.copyText(magicUrl);
                          onToast(
                            lang === 'vi'
                              ? `Đã chép link chia sẻ riêng cho ${m.display_name}`
                              : 'Copied share link.',
                          );
                        },
                      });
                    }
                  }
                  if (canManage && (m.status === 'ACTIVE' || m.status === 'EXITED')) {
                    overflowItems.push({
                      id: 'edit',
                      label: lang === 'vi' ? 'Sửa thông tin thành viên' : 'Edit member',
                      icon: <Pencil className="w-4 h-4" />,
                      onClick: () => startEditMember(m),
                    });
                  }
                  if (canManage && m.status === 'ACTIVE' && m.base_role !== 'OWNER') {
                    overflowItems.push({
                      id: 'exit',
                      label: lang === 'vi' ? 'Đánh dấu rời nhóm' : 'Mark as exited',
                      icon: <UserMinus className="w-4 h-4" />,
                      tone: 'amber',
                      disabled: busy,
                      dividerBefore: overflowItems.length > 0,
                      onClick: () => handleToggleExit(m, 'EXITED'),
                    });
                    overflowItems.push({
                      id: 'delete',
                      label: lang === 'vi' ? 'Xóa thành viên' : 'Delete member',
                      icon: <Trash2 className="w-4 h-4" />,
                      tone: 'danger',
                      disabled: busy,
                      onClick: () => setConfirmDeleteMemberId(m.id),
                    });
                  }

                  return (
                    <div
                      className={`${
                        isConfirmingDelete
                          ? 'pt-2 border-t border-slate-200/80 sm:pt-0 sm:border-0 w-full sm:w-auto'
                          : ''
                      } flex items-center justify-end gap-1.5 sm:gap-2 shrink-0`}
                    >
                      {isConfirmingDelete ? (
                        <div className="flex items-center gap-1.5 w-full sm:w-auto justify-end">
                          <span className="text-xs text-red-700 font-medium mr-1 hidden sm:inline">
                            {lang === 'vi' ? 'Xác nhận xóa?' : 'Confirm delete?'}
                          </span>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleDeleteMember(m)}
                            className="flex-1 sm:flex-initial min-h-[38px] sm:min-h-[34px] px-3 rounded-xl sm:rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold transition-colors"
                          >
                            {lang === 'vi' ? 'Xóa' : 'Delete'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteMemberId(null)}
                            className="flex-1 sm:flex-initial min-h-[38px] sm:min-h-[34px] px-3 rounded-xl sm:rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-600 transition-colors"
                          >
                            {lang === 'vi' ? 'Hủy' : 'Cancel'}
                          </button>
                        </div>
                      ) : (
                        <>
                          {primaryKind === 'share' && onOpenShareSheet && (
                            <button
                              type="button"
                              onClick={() => onOpenShareSheet({ scenario: 'member', memberId: m.id })}
                              aria-label={lang === 'vi' ? 'Gửi riêng' : 'Share'}
                              title={lang === 'vi' ? 'Gửi riêng' : 'Share'}
                              className="w-10 h-10 sm:w-auto sm:min-h-[36px] sm:px-3 md:w-10 md:h-10 md:px-0 xl:w-auto xl:min-h-[36px] xl:px-3 rounded-xl sm:rounded-lg border border-brand/25 bg-brand/5 hover:bg-brand/10 text-brand text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors"
                            >
                              <Share2 className="w-3.5 h-3.5 shrink-0" />
                              <span className="hidden sm:inline md:hidden xl:inline">{lang === 'vi' ? 'Gửi riêng' : 'Share'}</span>
                            </button>
                          )}
                          {primaryKind === 'copy' && (
                            <button
                              type="button"
                              onClick={async () => {
                                await PlatformBridge.copyText(magicUrl);
                                onToast(
                                  lang === 'vi'
                                    ? `Đã chép link chia sẻ riêng cho ${m.display_name}`
                                    : 'Copied share link.',
                                );
                              }}
                              aria-label={lang === 'vi' ? 'Chép link' : 'Copy link'}
                              title={lang === 'vi' ? 'Chép link' : 'Copy link'}
                              className="w-10 h-10 sm:w-auto sm:min-h-[36px] sm:px-3 md:w-10 md:h-10 md:px-0 xl:w-auto xl:min-h-[36px] xl:px-3 rounded-xl sm:rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors"
                            >
                              <Copy className="w-3.5 h-3.5 shrink-0" />
                              <span className="hidden sm:inline md:hidden xl:inline">{lang === 'vi' ? 'Chép link' : 'Copy link'}</span>
                            </button>
                          )}
                          {primaryKind === 'reactivate' && canManage && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleToggleExit(m, 'ACTIVE')}
                              aria-label={lang === 'vi' ? 'Kích hoạt lại' : 'Reactivate'}
                              title={lang === 'vi' ? 'Kích hoạt lại' : 'Reactivate'}
                              className="w-10 h-10 sm:w-auto sm:min-h-[36px] sm:px-3 md:w-10 md:h-10 md:px-0 xl:w-auto xl:min-h-[36px] xl:px-3 rounded-xl sm:rounded-lg bg-brand text-white hover:bg-brand-hover text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors disabled:opacity-45"
                            >
                              <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                              <span className="hidden sm:inline md:hidden xl:inline">{lang === 'vi' ? 'Kích hoạt lại' : 'Reactivate'}</span>
                            </button>
                          )}
                          {primaryKind === 'profile' && (
                            <button
                              type="button"
                              onClick={() => setSelectedMemberId(m.id)}
                              aria-label={lang === 'vi' ? 'Hồ sơ' : 'Profile'}
                              title={lang === 'vi' ? 'Hồ sơ' : 'Profile'}
                              className="w-10 h-10 sm:w-auto sm:min-h-[36px] sm:px-3 md:w-10 md:h-10 md:px-0 xl:w-auto xl:min-h-[36px] xl:px-3 rounded-xl sm:rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors"
                            >
                              <UserCircle className="w-3.5 h-3.5 shrink-0" />
                              <span className="hidden sm:inline md:hidden xl:inline">{lang === 'vi' ? 'Hồ sơ' : 'Profile'}</span>
                            </button>
                          )}

                          <ActionOverflowMenu
                            items={overflowItems}
                            ariaLabel={
                              lang === 'vi'
                                ? `Thao tác khác cho ${shownName}`
                                : `More actions for ${shownName}`
                            }
                          />
                        </>
                      )}
                    </div>
                  );
                })()}
              </article>
            );
          })}
          {filteredMembers.length === 0 && (
            <div className="md:col-span-2 p-8 text-center text-xs text-slate-500">
              {lang === 'vi'
                ? 'Không có thành viên nào trong bộ lọc này.'
                : 'No members match this filter.'}
            </div>
          )}
          {filteredMembers.length > visibleMemberCount && (
            <div className="md:col-span-2 pt-1 sm:p-3 text-center sm:bg-slate-50/50">
              <button
                type="button"
                onClick={() => setVisibleMemberCount((c) => c + 20)}
                className="w-full sm:w-auto min-h-[44px] sm:min-h-[36px] px-4 rounded-xl sm:rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
              >
                {lang === 'vi'
                  ? `Xem thêm ${Math.min(20, filteredMembers.length - visibleMemberCount)} thành viên (còn ${filteredMembers.length - visibleMemberCount})`
                  : `Load more (${filteredMembers.length - visibleMemberCount} remaining)`}
              </button>
            </div>
          )}
        </div>
      </section>

      {/* Sub-Groups / Departments (Full-width primary section) */}
      {(() => {
        const renderSubGroupMemberPicker = (opts: {
          title: string;
          selectedIds: string[];
          setSelectedIds: React.Dispatch<React.SetStateAction<string[]>>;
          searchValue: string;
          setSearchValue: (val: string) => void;
          currentSubGroupId?: string;
        }) => {
          if (activeMembers.length === 0) return null;
          const q = normalizeSearchText(opts.searchValue);
          const filteredList = activeMembers.filter(
            (m) => !q || normalizeSearchText(m.display_name).includes(q),
          );
          return (
            <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2 flex-wrap text-xs">
                <span className="font-semibold text-slate-800">
                  {opts.title}
                  <span className="ml-1.5 px-1.5 py-0.5 rounded-md bg-brand/10 text-brand font-mono font-semibold text-[11px]">
                    {opts.selectedIds.length}
                  </span>
                </span>
                <div className="flex items-center gap-2 text-[11px] font-semibold">
                  <button
                    type="button"
                    onClick={() =>
                      opts.setSelectedIds(
                        activeMembers
                          .filter((m) => {
                            const gids = getMemberSubGroupIds(m);
                            return (
                              gids.length === 0 ||
                              Boolean(opts.currentSubGroupId && gids.includes(opts.currentSubGroupId))
                            );
                          })
                          .map((m) => m.id),
                      )
                    }
                    className="text-brand hover:underline"
                  >
                    {lang === 'vi' ? 'Chưa có nhóm' : 'Unassigned'}
                  </button>
                  <span className="text-slate-300">·</span>
                  <button
                    type="button"
                    onClick={() => opts.setSelectedIds(activeMembers.map((m) => m.id))}
                    className="text-slate-600 hover:text-slate-900 hover:underline"
                  >
                    {lang === 'vi' ? 'Tất cả' : 'All'}
                  </button>
                  {opts.selectedIds.length > 0 && (
                    <>
                      <span className="text-slate-300">·</span>
                      <button
                        type="button"
                        onClick={() => opts.setSelectedIds([])}
                        className="text-slate-500 hover:text-slate-800 hover:underline"
                      >
                        {lang === 'vi' ? 'Bỏ chọn' : 'Clear'}
                      </button>
                    </>
                  )}
                </div>
              </div>

              <p className="text-[11px] text-slate-500">
                {lang === 'vi'
                  ? '1 thành viên có thể thuộc nhiều nhóm cùng lúc để lọc nhanh khi chia tiền.'
                  : 'Members can belong to multiple groups as quick filter tags.'}
              </p>

              {activeMembers.length > 6 && (
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={opts.searchValue}
                    onChange={(e) => opts.setSearchValue(e.target.value)}
                    placeholder={lang === 'vi' ? 'Tìm nhanh thành viên...' : 'Filter members...'}
                    className="w-full h-9 pl-8 pr-2.5 rounded-lg border border-slate-200 bg-slate-50/60 text-xs text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand/25"
                  />
                </div>
              )}

              <div className="max-h-48 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5 pr-0.5 text-xs">
                {filteredList.map((m) => {
                  const checked = opts.selectedIds.includes(m.id);
                  const otherGroupNames = getMemberSubGroupIds(m)
                    .filter((gid) => gid !== opts.currentSubGroupId)
                    .map((gid) => subGroups.find((g) => g.id === gid)?.name)
                    .filter((name): name is string => Boolean(name));
                  const otherGroupLabel =
                    otherGroupNames.length <= 1
                      ? otherGroupNames[0] || ''
                      : `${otherGroupNames[0]} +${otherGroupNames.length - 1}`;
                  return (
                    <label
                      key={m.id}
                      className={`flex items-center gap-2 px-2.5 py-2 rounded-lg border cursor-pointer transition-colors ${
                        checked
                          ? 'bg-brand/5 border-brand/35 text-slate-900'
                          : 'bg-slate-50/40 border-slate-200 text-slate-700 hover:bg-white hover:border-slate-300'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          opts.setSelectedIds((prev) =>
                            prev.includes(m.id)
                              ? prev.filter((id) => id !== m.id)
                              : [...prev, m.id],
                          )
                        }
                        className="rounded border-slate-300 text-brand focus:ring-brand/30"
                      />
                      <span className="truncate font-medium flex-1">
                        {maskDisplayName(m.display_name)}
                      </span>
                      {otherGroupLabel && (
                        <span
                          className="text-[11px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200/80 truncate max-w-[104px]"
                          title={otherGroupNames.join(', ')}
                        >
                          {otherGroupLabel}
                        </span>
                      )}
                    </label>
                  );
                })}
              </div>
            </div>
          );
        };

        return (
          <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden min-w-0">
            <div className="px-4 sm:px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-start justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <h3 className="text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2 flex-wrap">
                  <Users className="w-4 h-4 text-brand shrink-0" />
                  <span>{lang === 'vi' ? 'Phòng ban & Nhóm nhỏ' : 'Sub-Groups & Departments'}</span>
                  <span className="px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-xs font-mono font-semibold text-slate-700">
                    {subGroups.length}
                  </span>
                </h3>
                <p className="text-xs text-slate-500 leading-relaxed">
                  {lang === 'vi'
                    ? 'Gom thành viên theo phòng ban, hộ gia đình hoặc nhóm nhỏ để quản lý hạn mức và lọc nhanh khi chia tiền.'
                    : 'Group members into departments, family units, or sub-teams for clearer tracking and budget caps.'}
                </p>
              </div>
              {canManage && (
                <button
                  type="button"
                  onClick={() => {
                    setShowAddSubGroup((v) => !v);
                    setEditingSgId(null);
                    setConfirmDeleteSgId(null);
                  }}
                  className={`w-full sm:w-auto min-h-[40px] px-3.5 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 shrink-0 transition-colors ${
                    showAddSubGroup
                      ? 'border border-slate-200 bg-slate-100 text-slate-700 hover:bg-slate-200'
                      : 'bg-brand text-white hover:bg-brand-hover'
                  }`}
                >
                  {showAddSubGroup ? (
                    <>
                      <X className="w-4 h-4 shrink-0" />
                      <span>{t.common.cancel}</span>
                    </>
                  ) : (
                    <>
                      <Plus className="w-4 h-4 shrink-0" />
                      <span>{lang === 'vi' ? 'Tạo nhóm' : 'New Group'}</span>
                    </>
                  )}
                </button>
              )}
            </div>

            {/* Collapsible Create Sub-Group Form */}
            {canManage && showAddSubGroup && (
              <form
                onSubmit={handleAddSubGroup}
                className="p-4 sm:p-5 border-b border-slate-200 bg-sky-50/40 space-y-3"
              >
                <div className="text-xs font-semibold text-slate-800">
                  {lang === 'vi' ? 'Tạo phòng ban / nhóm nhỏ mới' : 'Create New Sub-Group'}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                  <input
                    type="text"
                    required
                    value={sgName}
                    onChange={(e) => setSgName(e.target.value)}
                    placeholder={lang === 'vi' ? 'Tên phòng ban / hộ / nhóm...' : 'Sub-group name...'}
                    className="h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm"
                  />
                  <AppSelect
                    value={sgKind}
                    onChange={(val) => setSgKind(val as SubGroupKind)}
                    className="h-11 rounded-xl"
                    options={[
                      { value: 'DEPARTMENT', label: lang === 'vi' ? 'Phòng ban' : 'Department' },
                      { value: 'FAMILY_UNIT', label: lang === 'vi' ? 'Hộ gia đình' : 'Family Unit' },
                      { value: 'GROUP', label: lang === 'vi' ? 'Nhóm' : 'Group' },
                    ]}
                  />
                  <AppSelect
                    value={sgLeaderId}
                    onChange={(val) => {
                      setSgLeaderId(val);
                      if (val && !sgMemberIds.includes(val)) {
                        setSgMemberIds((prev) => [...prev, val]);
                      }
                    }}
                    className="h-11 rounded-xl"
                    options={[
                      { value: '', label: lang === 'vi' ? 'Chưa chọn trưởng nhóm' : 'No leader' },
                      ...activeMembers.map((m) => ({
                        value: m.id,
                        label: `${lang === 'vi' ? 'Trưởng nhóm' : 'Leader'}: ${m.display_name}`,
                      })),
                    ]}
                  />
                  <input
                    type="number"
                    min={0}
                    value={sgCap || ''}
                    onChange={(e) => setSgCap(Math.max(0, Math.round(Number(e.target.value) || 0)))}
                    placeholder={lang === 'vi' ? 'Hạn mức chi (tuỳ chọn)' : 'Budget cap (optional)'}
                    className="h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm font-mono"
                  />
                </div>

                {renderSubGroupMemberPicker({
                  title: lang === 'vi' ? 'Thêm nhanh thành viên vào nhóm' : 'Quick-add members',
                  selectedIds: sgMemberIds,
                  setSelectedIds: setSgMemberIds,
                  searchValue: sgMemberSearch,
                  setSearchValue: setSgMemberSearch,
                })}

                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowAddSubGroup(false)}
                    className="min-h-[40px] px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-600"
                  >
                    {t.common.cancel}
                  </button>
                  <button
                    type="submit"
                    disabled={busy}
                    className="min-h-[40px] px-5 rounded-xl bg-brand text-white hover:bg-brand-hover text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-45"
                  >
                    <Plus className="w-4 h-4" />
                    <span>
                      {sgMemberIds.length > 0
                        ? lang === 'vi'
                          ? `Lưu nhóm (${sgMemberIds.length} thành viên)`
                          : `Create Group (${sgMemberIds.length} members)`
                        : lang === 'vi'
                          ? 'Lưu nhóm mới'
                          : 'Create Group'}
                    </span>
                  </button>
                </div>
              </form>
            )}

            {/* Existing Sub-Groups Grid */}
            <div className="p-4 sm:p-5">
              {subGroups.length > 0 ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                  {subGroups.map((sg) => {
                    const isEditing = editingSgId === sg.id;
                    const isConfirmingDelete = confirmDeleteSgId === sg.id;
                    const sgMembers = activeMembers.filter((m) =>
                      getMemberSubGroupIds(m).includes(sg.id),
                    );
                    const kindLabel =
                      sg.kind === 'DEPARTMENT'
                        ? lang === 'vi'
                          ? 'Phòng ban'
                          : 'Department'
                        : sg.kind === 'GROUP'
                          ? lang === 'vi'
                            ? 'Nhóm'
                            : 'Group'
                          : lang === 'vi'
                            ? 'Hộ gia đình'
                            : 'Family Unit';

                    if (isEditing) {
                      return (
                        <div
                          key={sg.id}
                          className="md:col-span-2 p-4 rounded-2xl border border-brand/30 bg-slate-50/80 space-y-3"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-slate-900">
                              {lang === 'vi'
                                ? `Chỉnh sửa nhóm & thành viên — ${sg.name}`
                                : `Edit group & members — ${sg.name}`}
                            </span>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                            <input
                              type="text"
                              value={editSgName}
                              onChange={(e) => setEditSgName(e.target.value)}
                              placeholder={lang === 'vi' ? 'Tên nhóm' : 'Group name'}
                              className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-xs font-medium"
                            />
                            <AppSelect
                              value={editSgLeaderId}
                              onChange={(val) => {
                                setEditSgLeaderId(val);
                                if (val && !editSgMemberIds.includes(val)) {
                                  setEditSgMemberIds((prev) => [...prev, val]);
                                }
                              }}
                              className="h-10 rounded-xl"
                              options={[
                                { value: '', label: lang === 'vi' ? 'Chưa chọn trưởng nhóm' : 'No leader' },
                                ...activeMembers.map((m) => ({
                                  value: m.id,
                                  label: `${lang === 'vi' ? 'Trưởng nhóm' : 'Leader'}: ${m.display_name}`,
                                })),
                              ]}
                            />
                            <input
                              type="number"
                              min={0}
                              value={editSgCap || ''}
                              onChange={(e) =>
                                setEditSgCap(Math.max(0, Math.round(Number(e.target.value) || 0)))
                              }
                              placeholder={lang === 'vi' ? 'Hạn mức chi (0 = không giới hạn)' : 'Budget cap'}
                              className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-xs font-mono"
                            />
                          </div>

                          {renderSubGroupMemberPicker({
                            title:
                              lang === 'vi'
                                ? 'Thành viên trong nhóm (tích để thêm / bỏ tích để gỡ)'
                                : 'Members in this group',
                            selectedIds: editSgMemberIds,
                            setSelectedIds: setEditSgMemberIds,
                            searchValue: editSgMemberSearch,
                            setSearchValue: setEditSgMemberSearch,
                            currentSubGroupId: sg.id,
                          })}

                          <div className="flex items-center justify-end gap-2 pt-0.5">
                            <button
                              type="button"
                              onClick={() => setEditingSgId(null)}
                              className="min-h-[38px] px-3.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-600 inline-flex items-center gap-1"
                            >
                              <X className="w-3.5 h-3.5" />
                              <span>{t.common.cancel}</span>
                            </button>
                            <button
                              type="button"
                              disabled={busy || !editSgName.trim()}
                              onClick={() => handleSaveSubGroup(sg)}
                              className="min-h-[38px] px-4 rounded-xl bg-brand text-white hover:bg-brand-hover text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-45"
                            >
                              <Check className="w-3.5 h-3.5" />
                              <span>{lang === 'vi' ? 'Lưu thay đổi' : 'Save Changes'}</span>
                            </button>
                          </div>
                        </div>
                      );
                    }

                    return (
                      <div
                        key={sg.id}
                        className="rounded-xl border border-slate-200/90 bg-slate-50/40 hover:bg-white p-3.5 flex flex-col justify-between gap-2.5 transition-colors"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 space-y-1">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-bold text-sm text-slate-900 truncate">
                                {sg.name}
                              </span>
                              <span className="px-1.5 py-0.5 rounded-md bg-white border border-slate-200 text-[11px] font-medium text-slate-600">
                                {kindLabel}
                              </span>
                              <span className="px-1.5 py-0.5 rounded-md bg-brand/10 text-brand text-[11px] font-mono font-semibold">
                                {sgMembers.length} {lang === 'vi' ? 'người' : 'members'}
                              </span>
                            </div>
                            <div className="text-slate-500 leading-snug">
                              {lang === 'vi' ? 'Trưởng nhóm' : 'Leader'}:{' '}
                              <span className="font-medium text-slate-700">
                                {members.find((m) => m.id === sg.leader_member_id)?.display_name || '—'}
                              </span>
                              {sg.budget_cap > 0 && (
                                <>
                                  {' · '}
                                  <span className="font-mono font-semibold text-slate-700">
                                    {formatCurrency(sg.budget_cap, workspace.base_currency)}
                                  </span>
                                </>
                              )}
                            </div>
                          </div>

                          {canManage && (
                            <div className="flex items-center gap-1.5 shrink-0">
                              {!isConfirmingDelete ? (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => startEditSubGroup(sg)}
                                    className="min-h-[38px] px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 hover:border-slate-300 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5 transition-colors"
                                  >
                                    <Pencil className="w-3.5 h-3.5 text-slate-500" />
                                    <span>{lang === 'vi' ? 'Sửa' : 'Edit'}</span>
                                  </button>
                                  <ActionIconButton
                                    icon={<Trash2 className="w-3.5 h-3.5" />}
                                    tooltip={lang === 'vi' ? 'Xóa nhóm' : 'Delete sub-group'}
                                    tone="rose"
                                    onClick={() => setConfirmDeleteSgId(sg.id)}
                                    className="h-[38px] w-[38px] text-slate-500 border-slate-200 hover:text-red-600 hover:border-red-200"
                                  />
                                </>
                              ) : (
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => handleDeleteSubGroup(sg)}
                                    className="min-h-[38px] px-2.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold"
                                  >
                                    {lang === 'vi' ? 'Xóa' : 'Delete'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteSgId(null)}
                                    className="min-h-[38px] px-2.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-600"
                                  >
                                    {lang === 'vi' ? 'Hủy' : 'Cancel'}
                                  </button>
                                </div>
                              )}
                            </div>
                          )}
                        </div>

                        {sgMembers.length > 0 ? (
                          <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-200/70">
                            {sgMembers.slice(0, 5).map((m) => (
                              <span
                                key={m.id}
                                className="px-2 py-0.5 rounded-md bg-white border border-slate-200/90 text-[11px] font-medium text-slate-700"
                              >
                                {maskDisplayName(m.display_name)}
                              </span>
                            ))}
                            {sgMembers.length > 5 && (
                              <span className="px-2 py-0.5 rounded-md bg-slate-100 text-[11px] font-mono font-semibold text-slate-600">
                                +{sgMembers.length - 5}
                              </span>
                            )}
                          </div>
                        ) : (
                          <div className="pt-2 border-t border-slate-200/70 flex items-center justify-between gap-2 text-[11px] text-slate-500">
                            <span>{lang === 'vi' ? 'Chưa có thành viên nào.' : 'No members assigned yet.'}</span>
                            {canManage && (
                              <button
                                type="button"
                                onClick={() => startEditSubGroup(sg)}
                                className="font-semibold text-brand hover:underline"
                              >
                                {lang === 'vi' ? '+ Thêm thành viên' : '+ Add members'}
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                !showAddSubGroup && (
                  <div className="py-6 text-center space-y-2.5">
                    <p className="text-xs text-slate-500">
                      {lang === 'vi'
                        ? 'Chưa có phòng ban hay nhóm nhỏ nào. Bạn có thể tạo nhóm và chọn hàng loạt thành viên cùng lúc.'
                        : 'No sub-groups yet. Create a group and assign multiple members at once.'}
                    </p>
                    {canManage && (
                      <button
                        type="button"
                        onClick={() => setShowAddSubGroup(true)}
                        className="min-h-[40px] px-4 rounded-xl border border-brand/30 bg-brand/5 hover:bg-brand/10 text-brand text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>{lang === 'vi' ? 'Tạo nhóm đầu tiên' : 'Create First Group'}</span>
                      </button>
                    )}
                  </div>
                )
              )}
            </div>
          </section>
        );
      })()}

      {/* Compact Utility Bar: Atomic Deduplication Merge (only when virtual guests exist) */}
      {canManage && activeVirtualMembers.length > 0 && (
        <section className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-3 min-w-0">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
          <div className="flex items-center gap-2">
            <GitMerge className="w-4 h-4 text-emerald-600 shrink-0" />
            <h3 className="text-sm font-bold text-slate-900">
              {lang === 'vi' ? 'Gộp khách trùng vào tài khoản thành viên' : 'Merge Guest into Registered Member'}
            </h3>
          </div>
          <span className="text-[11px] text-slate-500">
            {lang === 'vi'
              ? 'Giữ nguyên toàn bộ lịch sử thu chi khi khách đăng ký tài khoản'
              : 'Preserves full ledger history when a guest registers'}
          </span>
        </div>

        <form onSubmit={handleMerge} className="grid grid-cols-1 md:grid-cols-[1fr_1fr_auto] gap-2.5 items-center">
          <AppSelect
            value={mergeSourceId}
            onChange={setMergeSourceId}
            className="w-full h-11 rounded-xl"
            options={[
              {
                value: '',
                label:
                  activeVirtualMembers.length === 0
                    ? lang === 'vi'
                      ? 'Không có khách chưa có tài khoản'
                      : 'No guest entries available'
                    : lang === 'vi'
                      ? 'Chọn khách nguồn cần gộp...'
                      : 'Select source guest...',
              },
              ...activeVirtualMembers.map((m) => ({
                value: m.id,
                label: `${m.display_name} (${t.memberKinds[m.member_kind]})`,
              })),
            ]}
          />
          <AppSelect
            value={mergeTargetId}
            onChange={setMergeTargetId}
            className="w-full h-11 rounded-xl"
            options={[
              { value: '', label: lang === 'vi' ? 'Chọn tài khoản đích...' : 'Select target account...' },
              ...activeRealMembers.map((m) => ({
                value: m.id,
                label: m.display_name,
              })),
            ]}
          />
          <button
            type="submit"
            disabled={busy || !mergeSourceId || !mergeTargetId}
            className="w-full md:w-auto min-h-[44px] px-5 rounded-xl bg-brand text-white hover:bg-brand-hover text-xs font-semibold whitespace-nowrap disabled:opacity-40 transition-colors"
          >
            {lang === 'vi' ? 'Xác nhận gộp' : 'Merge Member'}
          </button>
        </form>
      </section>
      )}

      {showQuickJoinModal && canOpenQuickJoin && actorMember && (
        <QuickJoinQrModal
          workspace={workspace}
          activeMemberCount={activeMembers.length}
          actorMember={actorMember}
          lang={lang}
          isLocalMode={isLocalMode}
          onRequestGoogleSignIn={onRequestGoogleSignIn}
          onClose={() => setShowQuickJoinModal(false)}
          onPreviewJoinLink={(joinToken) => {
            setShowQuickJoinModal(false);
            onOpenJoinRoute?.(joinToken);
          }}
          onToast={onToast}
        />
      )}
    </div>
  );
};
