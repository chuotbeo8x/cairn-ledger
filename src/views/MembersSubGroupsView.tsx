import React, { useMemo, useState } from 'react';
import {
  Check,
  ChevronRight,
  Copy,
  ExternalLink,
  GitMerge,
  Pencil,
  Plus,
  RotateCcw,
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
import { formatCurrency, maskDisplayName } from '../core/ledgerMath.ts';
import { PlatformBridge } from '../core/platformBridge.ts';
import {
  addSubGroup,
  addWorkspaceMember,
  deleteSubGroup,
  deleteWorkspaceMember,
  mergeVirtualMemberIntoReal,
  setMemberLifecycleStatus,
  updateSubGroup,
  updateWorkspaceMember,
} from '../services/ledgerService.ts';
import { useDict } from '../i18n/translations.ts';
import { MemberProfilePanel } from '../components/MemberProfilePanel.tsx';
import { AppSelect } from '../components/AppSelect.tsx';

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
  onOpenPublicRoute: (publicToken: string, claimToken?: string, memberId?: string) => void;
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
  onOpenPublicRoute,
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
  const [subGroupId, setSubGroupId] = useState('');

  // Edit / Delete member state
  const [editingMemberId, setEditingMemberId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editRole, setEditRole] = useState<BaseRole>('MEMBER');
  const [editWeight, setEditWeight] = useState<string>('1');
  const [editSponsorId, setEditSponsorId] = useState('');
  const [editSubGroupId, setEditSubGroupId] = useState('');
  const [confirmDeleteMemberId, setConfirmDeleteMemberId] = useState<string | null>(null);

  // Add sub-group state
  const [sgName, setSgName] = useState('');
  const [sgKind, setSgKind] = useState<SubGroupKind>(
    workspace.mode === 'ORGANIZATION' ? 'DEPARTMENT' : workspace.mode === 'GROUP' ? 'GROUP' : 'FAMILY_UNIT',
  );
  const [sgLeaderId, setSgLeaderId] = useState(members[0]?.id || '');
  const [sgCap, setSgCap] = useState(0);

  // Edit / Delete sub-group state
  const [editingSgId, setEditingSgId] = useState<string | null>(null);
  const [editSgName, setEditSgName] = useState('');
  const [editSgLeaderId, setEditSgLeaderId] = useState('');
  const [editSgCap, setEditSgCap] = useState(0);
  const [confirmDeleteSgId, setConfirmDeleteSgId] = useState<string | null>(null);

  const [selectedMemberId, setSelectedMemberId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'ACTIVE' | 'INACTIVE' | 'ALL'>('ACTIVE');
  const [showAddMember, setShowAddMember] = useState(false);
  const [failedAvatarIds, setFailedAvatarIds] = useState<Record<string, boolean>>({});

  // Merge state
  const [mergeSourceId, setMergeSourceId] = useState('');
  const [mergeTargetId, setMergeTargetId] = useState('');
  const [busy, setBusy] = useState(false);

  const activeRealMembers = members.filter((m) => m.status === 'ACTIVE' && m.member_kind === 'REAL');
  const activeVirtualMembers = members.filter((m) => m.status === 'ACTIVE' && m.member_kind !== 'REAL');
  const inactiveCount = members.filter((m) => m.status !== 'ACTIVE').length;

  const filteredMembers = useMemo(() => {
    if (statusFilter === 'ACTIVE') return members.filter((m) => m.status === 'ACTIVE');
    if (statusFilter === 'INACTIVE') return members.filter((m) => m.status !== 'ACTIVE');
    return members;
  }, [members, statusFilter]);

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
    if (!actorMember || !displayName.trim()) return;
    setBusy(true);
    try {
      await addWorkspaceMember({
        workspaceId: workspace.id,
        displayName,
        memberKind,
        baseRole,
        defaultWeight: weight,
        sponsoredByMemberId: sponsorId,
        subGroupId,
        actor: actorMember,
      });
      setDisplayName('');
      setWeight(1);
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
    setEditSubGroupId(m.sub_group_id || '');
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
        subGroupId: editSubGroupId,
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
        actor: actorMember,
      });
      setSgName('');
      setSgCap(0);
      onToast(lang === 'vi' ? 'Đã tạo nhóm con / phòng ban.' : 'Sub-group created.');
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
    setConfirmDeleteSgId(null);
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
      setEditingSgId(null);
      onToast(lang === 'vi' ? `Đã cập nhật nhóm "${editSgName}".` : `Updated "${editSgName}".`);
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
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 space-y-0.5">
              <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Users className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>{lang === 'vi' ? 'Danh sách Thành viên' : 'Members'}</span>
              </h3>
              <p className="text-xs text-slate-500 leading-relaxed">
                {lang === 'vi'
                  ? 'Chạm vào thành viên để xem hồ sơ, chênh lệch thu chi, mã VietQR và lịch sử giao dịch.'
                  : 'Tap any member to open their profile, balance, VietQR payout details, and history.'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowAddMember((v) => !v)}
              className={`min-h-[40px] px-3 sm:px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 transition-colors ${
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
          </div>

          {/* Overflow-free segmented status filter */}
          <div className="grid grid-cols-3 sm:inline-flex items-center gap-1 p-1 bg-slate-100 rounded-xl w-full sm:w-auto">
            <button
              type="button"
              onClick={() => setStatusFilter('ACTIVE')}
              className={`min-h-[38px] sm:min-h-[34px] px-2 sm:px-3 rounded-lg text-xs font-semibold text-center transition-colors ${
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
              className={`min-h-[38px] sm:min-h-[34px] px-2 sm:px-3 rounded-lg text-xs font-semibold text-center transition-colors ${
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
              className={`min-h-[38px] sm:min-h-[34px] px-2 sm:px-3 rounded-lg text-xs font-semibold text-center transition-colors ${
                statusFilter === 'ALL'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.common.all} <span className="font-mono">({members.length})</span>
            </button>
          </div>
        </div>

        {/* Collapsible Add Member Form (accessible right at top on mobile) */}
        {showAddMember && (
          <form onSubmit={handleAddMember} className="p-4 sm:p-5 border-b border-slate-200 bg-sky-50/40 space-y-3">
            <div className="text-xs font-bold text-slate-800">
              {lang === 'vi' ? 'Thêm Thành viên / Khách không dùng app / Hộ gia đình' : 'Add Member / Guest'}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
              <input
                type="text"
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder={lang === 'vi' ? 'Tên hiển thị...' : 'Display name...'}
                className="lg:col-span-2 h-11 rounded-xl border border-slate-200 bg-white px-3 text-sm"
              />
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
            </div>
            <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
              {subGroups.length > 0 && (
                <AppSelect
                  value={subGroupId}
                  onChange={setSubGroupId}
                  className="h-11 rounded-xl w-full sm:w-auto"
                  options={[
                    { value: '', label: lang === 'vi' ? 'Không thuộc nhóm con' : 'No sub-group' },
                    ...subGroups.map((sg) => ({ value: sg.id, label: sg.name })),
                  ]}
                />
              )}
              <button
                type="submit"
                disabled={busy}
                className="w-full sm:w-auto min-h-[44px] px-5 rounded-xl bg-brand text-white hover:bg-brand-hover text-sm font-semibold inline-flex items-center justify-center gap-1.5"
              >
                <Plus className="w-4 h-4" />
                <span>{lang === 'vi' ? 'Lưu thành viên mới' : 'Save New Member'}</span>
              </button>
            </div>
          </form>
        )}

        {/* Member Cards (mobile) / Compact Rows (sm+) */}
        <div className="p-3 sm:p-0 space-y-2.5 sm:space-y-0 sm:divide-y sm:divide-slate-100 bg-slate-50/40 sm:bg-white">
          {filteredMembers.slice(0, visibleMemberCount).map((m) => {
            const sponsor = members.find((x) => x.id === m.sponsored_by_member_id);
            const sg = subGroups.find((s) => s.id === m.sub_group_id);
            const magicUrl =
              cycle && m.claim_token
                ? `${window.location.origin}/p/${cycle.public_token}#m=${m.claim_token}`
                : '';
            const isEditing = editingMemberId === m.id;
            const isConfirmingDelete = confirmDeleteMemberId === m.id;

            if (isEditing) {
              return (
                <div
                  key={m.id}
                  className="rounded-2xl sm:rounded-none border border-brand/30 sm:border-0 bg-white sm:bg-slate-50/70 p-4 sm:px-5 sm:py-4 space-y-3"
                >
                  <div className="text-xs font-bold text-slate-800">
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

                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                    {subGroups.length > 0 ? (
                      <AppSelect
                        value={editSubGroupId}
                        onChange={setEditSubGroupId}
                        className="h-11 sm:h-9 rounded-xl sm:rounded-lg w-full sm:w-auto"
                        options={[
                          { value: '', label: lang === 'vi' ? 'Không thuộc nhóm con' : 'No sub-group' },
                          ...subGroups.map((s) => ({ value: s.id, label: s.name })),
                        ]}
                      />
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

            const hasMagicLink = m.status === 'ACTIVE' && Boolean(m.claim_token) && Boolean(cycle);
            const rawAvatarUrl = m.avatar_url;
            const avatarUrl =
              rawAvatarUrl && /^https:\/\//i.test(rawAvatarUrl) && !failedAvatarIds[m.id]
                ? rawAvatarUrl
                : '';

            return (
              <article
                key={m.id}
                className="rounded-2xl sm:rounded-none border border-slate-200/90 sm:border-0 bg-white p-3.5 sm:px-5 sm:py-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3 hover:bg-slate-50/70 transition-colors min-w-0"
              >
                {/* Identity Header: whole row tappable on mobile to open profile */}
                <button
                  type="button"
                  onClick={() => setSelectedMemberId(m.id)}
                  className="flex items-center justify-between gap-3 min-w-0 text-left flex-1 group"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    {avatarUrl ? (
                      <img
                        src={avatarUrl}
                        alt={shownName}
                        referrerPolicy="no-referrer"
                        onError={() =>
                          setFailedAvatarIds((prev) => ({ ...prev, [m.id]: true }))
                        }
                        className="w-11 h-11 sm:w-10 sm:h-10 rounded-xl border border-slate-200 object-cover shrink-0"
                      />
                    ) : (
                      <div
                        className={`w-11 h-11 sm:w-10 sm:h-10 rounded-xl border text-xs font-bold flex items-center justify-center shrink-0 ${avatarTone}`}
                      >
                        {avatarLetters}
                      </div>
                    )}
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-base sm:text-sm font-bold sm:font-semibold text-slate-900 group-hover:text-brand transition-colors break-words">
                          {shownName}
                        </span>
                        {m.status !== 'ACTIVE' && (
                          <span
                            className={`px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                              m.status === 'EXITED'
                                ? 'bg-amber-50 text-amber-800 border border-amber-200'
                                : 'bg-slate-100 text-slate-600 border border-slate-200'
                            }`}
                          >
                            {renderStatusLabel(m.status)}
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
                        <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-slate-800 font-semibold">
                          {t.roles[m.base_role]}
                        </span>
                        <span>{t.memberKinds[m.member_kind]}</span>
                        <span aria-hidden="true" className="text-slate-400">·</span>
                        <span className="font-mono font-bold text-slate-800">×{m.default_weight}</span>
                        {sponsor && (
                          <>
                            <span aria-hidden="true" className="text-slate-400">·</span>
                            <span>
                              {lang === 'vi' ? 'Bảo lãnh' : 'Sponsor'}: {maskDisplayName(sponsor.display_name)}
                            </span>
                          </>
                        )}
                        {sg && (
                          <>
                            <span aria-hidden="true" className="text-slate-400">·</span>
                            <span className="text-brand font-semibold">{sg.name}</span>
                          </>
                        )}
                        {m.merged_into_member_id && (
                          <>
                            <span aria-hidden="true" className="text-slate-400">·</span>
                            <span>
                              → {maskDisplayName(members.find((x) => x.id === m.merged_into_member_id)?.display_name || m.merged_into_member_id)}
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                  <ChevronRight className="w-5 h-5 text-slate-500 group-hover:text-slate-800 shrink-0 sm:hidden" />
                </button>

                {/* Organized Action Strip: crisp mobile grid, compact desktop inline */}
                <div className="pt-2.5 sm:pt-0 border-t border-slate-200/80 sm:border-0 flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2 sm:gap-1.5 shrink-0">
                  {/* Primary Actions Row */}
                  {m.status === 'ACTIVE' && cycle && (
                    <div className="grid grid-cols-2 sm:flex items-center gap-2 sm:gap-1.5">
                      {onOpenShareSheet ? (
                        <button
                          type="button"
                          onClick={() => onOpenShareSheet({ scenario: 'member', memberId: m.id })}
                          className={`${hasMagicLink ? '' : 'col-span-2 sm:col-span-1'} min-h-[42px] sm:min-h-[36px] px-3 sm:px-2.5 rounded-xl sm:rounded-lg border border-sky-200 bg-sky-50 text-xs font-semibold text-brand hover:bg-sky-100 inline-flex items-center justify-center gap-1.5`}
                        >
                          <Share2 className="w-3.5 h-3.5 shrink-0" />
                          <span>{lang === 'vi' ? 'Gửi riêng' : 'Share'}</span>
                        </button>
                      ) : (
                        hasMagicLink && (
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
                            className="min-h-[42px] sm:min-h-[36px] px-3 sm:px-2.5 rounded-xl sm:rounded-lg border border-slate-200 bg-white text-xs font-semibold sm:font-medium text-slate-700 hover:bg-slate-50 inline-flex items-center justify-center gap-1.5"
                          >
                            <Copy className="w-3.5 h-3.5 shrink-0" />
                            <span>{lang === 'vi' ? 'Chép link' : 'Copy Link'}</span>
                          </button>
                        )
                      )}
                      {hasMagicLink && (
                        <button
                          type="button"
                          onClick={() => onOpenPublicRoute(cycle.public_token, m.claim_token)}
                          className="min-h-[42px] sm:min-h-[36px] px-3 sm:px-2.5 rounded-xl sm:rounded-lg border border-emerald-200 bg-emerald-50 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 inline-flex items-center justify-center gap-1.5"
                        >
                          <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                          <span>{lang === 'vi' ? 'Xem & Nhận' : 'Open & Claim'}</span>
                        </button>
                      )}
                    </div>
                  )}

                  {/* Secondary Management Actions Row */}
                  <div className="flex items-center justify-between sm:justify-start gap-1.5">
                    <button
                      type="button"
                      onClick={() => setSelectedMemberId(m.id)}
                      className="hidden sm:inline-flex min-h-[36px] px-2.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 items-center gap-1"
                    >
                      <UserCircle className="w-3.5 h-3.5 text-slate-500" />
                      <span>{lang === 'vi' ? 'Hồ sơ' : 'Profile'}</span>
                    </button>

                    <div className="flex items-center gap-1.5 flex-1 sm:flex-initial">
                      {(m.status === 'ACTIVE' || m.status === 'EXITED') && (
                        <button
                          type="button"
                          onClick={() => startEditMember(m)}
                          className="min-h-[40px] sm:min-h-[36px] px-3 sm:px-0 sm:min-w-[36px] rounded-xl sm:rounded-lg border border-slate-200 bg-white flex items-center justify-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-50"
                          title={lang === 'vi' ? 'Sửa nhanh thành viên' : 'Quick edit member'}
                        >
                          <Pencil className="w-3.5 h-3.5 shrink-0" />
                          <span className="sm:hidden">{lang === 'vi' ? 'Sửa' : 'Edit'}</span>
                        </button>
                      )}
                      {m.status === 'EXITED' && (
                        <button
                          type="button"
                          onClick={() => handleToggleExit(m, 'ACTIVE')}
                          disabled={busy}
                          className="flex-1 sm:flex-initial min-h-[40px] sm:min-h-[36px] px-3 rounded-xl sm:rounded-lg bg-brand text-white text-xs font-semibold hover:bg-brand-hover inline-flex items-center justify-center gap-1.5"
                        >
                          <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                          <span>{lang === 'vi' ? 'Kích hoạt lại' : 'Reactivate'}</span>
                        </button>
                      )}
                      {m.status === 'ACTIVE' && m.base_role !== 'OWNER' && (
                        <button
                          type="button"
                          onClick={() => handleToggleExit(m, 'EXITED')}
                          disabled={busy}
                          className="flex-1 sm:flex-initial min-h-[40px] sm:min-h-[36px] px-3 sm:px-2.5 rounded-xl sm:rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-600 hover:text-amber-700 hover:border-amber-200 inline-flex items-center justify-center gap-1.5"
                          title={
                            lang === 'vi'
                              ? 'Đánh dấu rời nhóm (vẫn giữ nguyên tên trong lịch sử)'
                              : 'Mark exited (keeps name in history)'
                          }
                        >
                          <UserMinus className="w-3.5 h-3.5 shrink-0" />
                          <span>{lang === 'vi' ? 'Rời nhóm' : 'Mark Exited'}</span>
                        </button>
                      )}
                    </div>

                    {m.status === 'ACTIVE' && m.base_role !== 'OWNER' && (
                      !isConfirmingDelete ? (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteMemberId(m.id)}
                          className="min-h-[40px] min-w-[40px] sm:min-h-[36px] sm:min-w-[36px] rounded-xl sm:rounded-lg border border-slate-200 bg-white flex items-center justify-center text-slate-500 hover:text-red-600 hover:border-red-200 shrink-0"
                          title={lang === 'vi' ? 'Xóa thành viên (chưa có giao dịch)' : 'Delete member'}
                        >
                          <Trash2 className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                        </button>
                      ) : (
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleDeleteMember(m)}
                            className="min-h-[40px] sm:min-h-[36px] px-3 rounded-xl sm:rounded-lg bg-red-600 text-white text-xs font-semibold"
                          >
                            {lang === 'vi' ? 'Xóa' : 'Delete'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteMemberId(null)}
                            className="min-h-[40px] sm:min-h-[36px] px-2.5 rounded-xl sm:rounded-lg border border-slate-200 bg-white text-xs text-slate-600"
                          >
                            {lang === 'vi' ? 'Hủy' : 'Cancel'}
                          </button>
                        </div>
                      )
                    )}
                  </div>
                </div>
              </article>
            );
          })}
          {filteredMembers.length === 0 && (
            <div className="p-8 text-center text-xs text-slate-500">
              {lang === 'vi'
                ? 'Không có thành viên nào trong bộ lọc này.'
                : 'No members match this filter.'}
            </div>
          )}
          {filteredMembers.length > visibleMemberCount && (
            <div className="pt-1 sm:p-3 text-center sm:bg-slate-50/50">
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

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 sm:gap-6">
        {/* Atomic Deduplication Merge */}
        <section className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-3.5 min-w-0">
          <div className="flex items-center gap-2">
            <GitMerge className="w-4 h-4 text-emerald-600 shrink-0" />
            <h3 className="text-sm font-bold text-slate-900">
              {lang === 'vi' ? 'Gộp khách trùng vào tài khoản thành viên' : 'Merge Guest into Registered Member'}
            </h3>
          </div>
          <p className="text-xs text-slate-500 leading-relaxed">
            {lang === 'vi'
              ? 'Khi khách đã được ghi tên trước đó sau này đăng ký tài khoản, bạn có thể gộp lại mà vẫn giữ nguyên toàn bộ lịch sử thu chi.'
              : 'Merge a guest entry into a registered account while keeping all historical transactions intact.'}
          </p>
          <form onSubmit={handleMerge} className="space-y-2.5">
            <AppSelect
              value={mergeSourceId}
              onChange={setMergeSourceId}
              className="w-full h-11 rounded-xl"
              options={[
                { value: '', label: lang === 'vi' ? 'Chọn khách nguồn...' : 'Select source guest...' },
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
                { value: '', label: lang === 'vi' ? 'Chọn thành viên đích...' : 'Select target member...' },
                ...activeRealMembers.map((m) => ({
                  value: m.id,
                  label: m.display_name,
                })),
              ]}
            />
            <button
              type="submit"
              disabled={busy || !mergeSourceId || !mergeTargetId}
              className="w-full sm:w-auto min-h-[44px] px-5 rounded-xl bg-brand text-white hover:bg-brand-hover text-xs font-semibold disabled:opacity-40"
            >
              {lang === 'vi' ? 'Xác nhận gộp thành viên' : 'Merge Member'}
            </button>
          </form>
        </section>

        {/* Sub-Groups / Departments */}
        <section className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-3.5 min-w-0">
          <h3 className="text-sm font-bold text-slate-900">
            {lang === 'vi' ? 'Phòng ban & Nhóm nhỏ' : 'Sub-Groups & Departments'}
          </h3>
          <div className="space-y-2 sm:space-y-0 sm:divide-y sm:divide-slate-100 text-xs">
            {subGroups.map((sg) => {
              const isEditing = editingSgId === sg.id;
              const isConfirmingDelete = confirmDeleteSgId === sg.id;

              if (isEditing) {
                return (
                  <div key={sg.id} className="p-3 sm:py-3 space-y-2.5 bg-slate-50/80 border border-slate-200 sm:border-0 rounded-xl">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={editSgName}
                        onChange={(e) => setEditSgName(e.target.value)}
                        className="h-11 sm:h-9 rounded-xl sm:rounded-lg border border-slate-200 bg-white px-3 sm:px-2.5 text-sm sm:text-xs"
                      />
                      <input
                        type="number"
                        min={0}
                        value={editSgCap}
                        onChange={(e) => setEditSgCap(Math.max(0, Math.round(Number(e.target.value) || 0)))}
                        placeholder={lang === 'vi' ? 'Hạn mức' : 'Budget cap'}
                        className="h-11 sm:h-9 rounded-xl sm:rounded-lg border border-slate-200 bg-white px-3 sm:px-2.5 text-sm sm:text-xs font-mono"
                      />
                    </div>
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <AppSelect
                        value={editSgLeaderId}
                        onChange={setEditSgLeaderId}
                        className="h-11 sm:h-9 rounded-xl sm:rounded-lg w-full sm:flex-1"
                        options={[
                          { value: '', label: lang === 'vi' ? 'Chưa chọn trưởng nhóm' : 'No leader' },
                          ...members
                            .filter((m) => m.status === 'ACTIVE')
                            .map((m) => ({
                              value: m.id,
                              label: `${lang === 'vi' ? 'Trưởng nhóm' : 'Leader'}: ${m.display_name}`,
                            })),
                        ]}
                      />
                      <div className="grid grid-cols-2 sm:flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setEditingSgId(null)}
                          className="min-h-[42px] sm:min-h-[34px] px-3 rounded-xl sm:rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-600"
                        >
                          {t.common.cancel}
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleSaveSubGroup(sg)}
                          className="min-h-[42px] sm:min-h-[34px] px-3 rounded-xl sm:rounded-lg bg-brand text-white hover:bg-brand-hover text-xs font-semibold"
                        >
                          {lang === 'vi' ? 'Lưu' : 'Save'}
                        </button>
                      </div>
                    </div>
                  </div>
                );
              }

              return (
                <div
                  key={sg.id}
                  className="rounded-xl sm:rounded-none border border-slate-200/80 sm:border-0 bg-slate-50/40 sm:bg-transparent p-3 sm:px-0 sm:py-2.5 flex items-center justify-between gap-2.5"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-sm sm:text-xs text-slate-900 truncate">{sg.name}</div>
                    <div className="text-slate-500 mt-0.5 leading-snug">
                      {sg.kind === 'DEPARTMENT'
                        ? lang === 'vi'
                          ? 'Phòng ban'
                          : 'Department'
                        : sg.kind === 'GROUP'
                          ? lang === 'vi'
                            ? 'Nhóm'
                            : 'Group'
                          : lang === 'vi'
                            ? 'Hộ gia đình'
                            : 'Family Unit'}{' '}
                      · {lang === 'vi' ? 'Trưởng nhóm' : 'Leader'}:{' '}
                      {members.find((m) => m.id === sg.leader_member_id)?.display_name || '—'}
                      {sg.budget_cap > 0 && ` · ${formatCurrency(sg.budget_cap, workspace.base_currency)}`}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => startEditSubGroup(sg)}
                      className="min-h-[40px] min-w-[40px] sm:min-h-[32px] sm:min-w-[32px] rounded-xl sm:rounded-lg border border-slate-200 bg-white flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-50"
                      title={lang === 'vi' ? 'Sửa nhóm' : 'Edit sub-group'}
                    >
                      <Pencil className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                    </button>
                    {!isConfirmingDelete ? (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteSgId(sg.id)}
                        className="min-h-[40px] min-w-[40px] sm:min-h-[32px] sm:min-w-[32px] rounded-xl sm:rounded-lg border border-slate-200 bg-white flex items-center justify-center text-slate-500 hover:text-red-600 hover:border-red-200"
                        title={lang === 'vi' ? 'Xóa nhóm' : 'Delete sub-group'}
                      >
                        <Trash2 className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                      </button>
                    ) : (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleDeleteSubGroup(sg)}
                          className="min-h-[40px] sm:min-h-[32px] px-2.5 rounded-xl sm:rounded-lg bg-red-600 text-white text-xs font-semibold"
                        >
                          {lang === 'vi' ? 'Xóa' : 'Delete'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteSgId(null)}
                          className="min-h-[40px] sm:min-h-[32px] px-2.5 rounded-xl sm:rounded-lg border border-slate-200 bg-white text-xs text-slate-600"
                        >
                          {lang === 'vi' ? 'Hủy' : 'Cancel'}
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
            {subGroups.length === 0 && (
              <p className="py-3 text-slate-500">{lang === 'vi' ? 'Chưa có nhóm con.' : 'No sub-groups yet.'}</p>
            )}
          </div>

          <form onSubmit={handleAddSubGroup} className="pt-3 border-t border-slate-100 space-y-2.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                type="text"
                required
                value={sgName}
                onChange={(e) => setSgName(e.target.value)}
                placeholder={lang === 'vi' ? 'Tên phòng ban / hộ...' : 'Sub-group name...'}
                className="h-11 rounded-xl border border-slate-200 px-3 text-sm"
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
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <AppSelect
                value={sgLeaderId}
                onChange={setSgLeaderId}
                className="h-11 rounded-xl"
                options={members
                  .filter((m) => m.status === 'ACTIVE')
                  .map((m) => ({
                    value: m.id,
                    label: `${lang === 'vi' ? 'Trưởng nhóm' : 'Leader'}: ${m.display_name}`,
                  }))}
              />
              <input
                type="number"
                min={0}
                value={sgCap || ''}
                onChange={(e) => setSgCap(Math.max(0, Math.round(Number(e.target.value) || 0)))}
                placeholder={lang === 'vi' ? 'Hạn mức chi (tuỳ chọn)' : 'Budget cap'}
                className="h-11 rounded-xl border border-slate-200 px-3 text-sm font-mono"
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="w-full sm:w-auto min-h-[44px] px-5 rounded-xl bg-brand text-white hover:bg-brand-hover text-xs font-semibold"
            >
              {lang === 'vi' ? 'Tạo nhóm con' : 'Create Sub-Group'}
            </button>
          </form>
        </section>
      </div>
    </div>
  );
};
