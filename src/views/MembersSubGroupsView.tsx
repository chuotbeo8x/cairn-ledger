import React, { useMemo, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  GitMerge,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  UserCircle,
  UserMinus,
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
  onOpenPublicRoute: (publicToken: string, claimToken?: string) => void;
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
  onToast,
}) => {
  const t = useDict(lang);

  // Add member state
  const [displayName, setDisplayName] = useState('');
  const [memberKind, setMemberKind] = useState<MemberKind>('VIRTUAL_INDIVIDUAL');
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
    workspace.mode === 'ORGANIZATION' ? 'DEPARTMENT' : 'FAMILY_UNIT',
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
        onToast={onToast}
      />
    );
  }

  return (
    <div className="space-y-6">
      {/* Members Registry */}
      <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Users className="w-4 h-4 text-emerald-600" />
              <span>{lang === 'vi' ? 'Danh sách Thành viên' : 'Members'}</span>
            </h3>
            <p className="text-xs text-slate-500">
              {lang === 'vi'
                ? 'Bấm vào tên thành viên để xem trang hồ sơ chi tiết, số dư ròng, mã VietQR và lịch sử giao dịch.'
                : 'Click any member to open their profile, net balance, VietQR payout details, and transaction history.'}
            </p>
          </div>
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl self-start sm:self-auto shrink-0">
            <button
              type="button"
              onClick={() => setStatusFilter('ACTIVE')}
              className={`min-h-[32px] px-2.5 rounded-lg text-xs font-semibold whitespace-nowrap ${
                statusFilter === 'ACTIVE'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {lang === 'vi' ? 'Đang hoạt động' : 'Active'} ({members.length - inactiveCount})
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter('INACTIVE')}
              className={`min-h-[32px] px-2.5 rounded-lg text-xs font-semibold whitespace-nowrap ${
                statusFilter === 'INACTIVE'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {lang === 'vi' ? 'Đã rời / Ẩn danh' : 'Former'} ({inactiveCount})
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter('ALL')}
              className={`min-h-[32px] px-2.5 rounded-lg text-xs font-semibold whitespace-nowrap ${
                statusFilter === 'ALL'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.common.all} ({members.length})
            </button>
          </div>
        </div>

        <div className="divide-y divide-slate-100">
          {filteredMembers.map((m) => {
            const sponsor = members.find((x) => x.id === m.sponsored_by_member_id);
            const sg = subGroups.find((s) => s.id === m.sub_group_id);
            const magicUrl =
              cycle && m.claim_token
                ? `${window.location.origin}/p/${cycle.public_token}?m=${m.claim_token}`
                : '';
            const isEditing = editingMemberId === m.id;
            const isConfirmingDelete = confirmDeleteMemberId === m.id;

            if (isEditing) {
              return (
                <div key={m.id} className="px-5 py-4 bg-slate-50/70 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
                    <input
                      type="text"
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      placeholder={lang === 'vi' ? 'Tên hiển thị' : 'Display name'}
                      className="lg:col-span-2 h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs"
                    />
                    <select
                      value={editRole}
                      disabled={m.base_role === 'OWNER'}
                      onChange={(e) => setEditRole(e.target.value as BaseRole)}
                      className="h-9 rounded-lg border border-slate-200 bg-white px-2 text-xs disabled:bg-slate-100"
                    >
                      {m.base_role === 'OWNER' && <option value="OWNER">{t.roles.OWNER}</option>}
                      <option value="ADMIN">{t.roles.ADMIN}</option>
                      <option value="APPROVER">{t.roles.APPROVER}</option>
                      <option value="MEMBER">{t.roles.MEMBER}</option>
                      <option value="VIEWER">{t.roles.VIEWER}</option>
                    </select>
                    <input
                      type="number"
                      step="0.5"
                      min="0.5"
                      max="100"
                      value={editWeight}
                      onChange={(e) => setEditWeight(e.target.value)}
                      placeholder={lang === 'vi' ? 'Trọng số' : 'Weight'}
                      className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-mono"
                    />
                    <select
                      value={editSponsorId}
                      onChange={(e) => setEditSponsorId(e.target.value)}
                      className="h-9 rounded-lg border border-slate-200 bg-white px-2 text-xs"
                    >
                      <option value="">{lang === 'vi' ? 'Không bảo lãnh' : 'No sponsor'}</option>
                      {activeRealMembers
                        .filter((r) => r.id !== m.id)
                        .map((r) => (
                          <option key={r.id} value={r.id}>
                            {lang === 'vi' ? 'Bảo lãnh' : 'Sponsor'}: {r.display_name}
                          </option>
                        ))}
                    </select>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    {subGroups.length > 0 ? (
                      <select
                        value={editSubGroupId}
                        onChange={(e) => setEditSubGroupId(e.target.value)}
                        className="h-9 rounded-lg border border-slate-200 bg-white px-2 text-xs"
                      >
                        <option value="">{lang === 'vi' ? 'Không thuộc nhóm con' : 'No sub-group'}</option>
                        {subGroups.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <span />
                    )}
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setEditingMemberId(null)}
                        className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-600 inline-flex items-center gap-1"
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>{t.common.cancel}</span>
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleSaveMember(m)}
                        className="min-h-[34px] px-3 rounded-lg bg-brand text-white hover:bg-brand-hover text-xs font-semibold inline-flex items-center gap-1"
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

            return (
              <div key={m.id} className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 transition-colors">
                <div className="flex items-center gap-3 min-w-0">
                  <button
                    type="button"
                    onClick={() => setSelectedMemberId(m.id)}
                    className={`w-10 h-10 rounded-xl border text-xs font-bold flex items-center justify-center shrink-0 ${avatarTone}`}
                    title={lang === 'vi' ? 'Xem hồ sơ thành viên' : 'View member profile'}
                  >
                    {avatarLetters}
                  </button>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <button
                        type="button"
                        onClick={() => setSelectedMemberId(m.id)}
                        className="text-sm font-semibold text-slate-900 hover:text-emerald-700 text-left transition-colors"
                      >
                        {shownName}
                      </button>
                      {m.status !== 'ACTIVE' && (
                        <span
                          className={`text-xs font-medium ${
                            m.status === 'EXITED' ? 'text-amber-700' : 'text-slate-500'
                          }`}
                        >
                          · {renderStatusLabel(m.status)}
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      {t.memberKinds[m.member_kind]} · {t.roles[m.base_role]} ·{' '}
                      <span className="font-mono">×{m.default_weight}</span>
                      {sponsor && ` · ${lang === 'vi' ? 'Bảo lãnh' : 'Sponsor'}: ${maskDisplayName(sponsor.display_name)}`}
                      {sg && ` · ${sg.name}`}
                      {m.merged_into_member_id &&
                        ` · → ${maskDisplayName(members.find((x) => x.id === m.merged_into_member_id)?.display_name || m.merged_into_member_id)}`}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setSelectedMemberId(m.id)}
                    className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1"
                  >
                    <UserCircle className="w-3.5 h-3.5 text-slate-500" />
                    <span>{lang === 'vi' ? 'Hồ sơ' : 'Profile'}</span>
                  </button>
                  {m.status === 'ACTIVE' && m.claim_token && cycle && (
                    <>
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
                        className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        <span>{lang === 'vi' ? 'Chép link' : 'Copy Link'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenPublicRoute(cycle.public_token, m.claim_token)}
                        className="min-h-[36px] px-2.5 rounded-lg border border-emerald-200 bg-emerald-50 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 inline-flex items-center gap-1"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>{lang === 'vi' ? 'Xem & Nhận' : 'Open & Claim'}</span>
                      </button>
                    </>
                  )}
                  {(m.status === 'ACTIVE' || m.status === 'EXITED') && (
                    <button
                      type="button"
                      onClick={() => startEditMember(m)}
                      className="min-h-[36px] min-w-[36px] rounded-lg border border-slate-200 flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-50"
                      title={lang === 'vi' ? 'Sửa nhanh thành viên' : 'Quick edit member'}
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                  )}
                  {m.status === 'EXITED' && (
                    <button
                      type="button"
                      onClick={() => handleToggleExit(m, 'ACTIVE')}
                      disabled={busy}
                      className="min-h-[36px] px-2.5 rounded-lg bg-brand text-white text-xs font-semibold hover:bg-brand-hover inline-flex items-center gap-1"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>{lang === 'vi' ? 'Kích hoạt lại' : 'Reactivate'}</span>
                    </button>
                  )}
                  {m.status === 'ACTIVE' && m.base_role !== 'OWNER' && (
                    <>
                      <button
                        type="button"
                        onClick={() => handleToggleExit(m, 'EXITED')}
                        disabled={busy}
                        className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 text-xs text-slate-600 hover:text-amber-700 hover:border-amber-200 inline-flex items-center gap-1"
                        title={
                          lang === 'vi'
                            ? 'Đánh dấu rời nhóm (vẫn giữ nguyên tên trong lịch sử)'
                            : 'Mark exited (keeps name in history)'
                        }
                      >
                        <UserMinus className="w-3.5 h-3.5" />
                        <span>{lang === 'vi' ? 'Rời nhóm' : 'Mark Exited'}</span>
                      </button>
                      {!isConfirmingDelete ? (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteMemberId(m.id)}
                          className="min-h-[36px] min-w-[36px] rounded-lg border border-slate-200 flex items-center justify-center text-slate-500 hover:text-red-600 hover:border-red-200"
                          title={lang === 'vi' ? 'Xóa thành viên (chưa có giao dịch)' : 'Delete member'}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      ) : (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleDeleteMember(m)}
                            className="min-h-[36px] px-2.5 rounded-lg bg-red-600 text-white text-[11px] font-semibold"
                          >
                            {lang === 'vi' ? 'Xóa' : 'Delete'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteMemberId(null)}
                            className="min-h-[36px] px-2 rounded-lg border border-slate-200 text-[11px] text-slate-600"
                          >
                            {lang === 'vi' ? 'Hủy' : 'Cancel'}
                          </button>
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>
            );
          })}
          {filteredMembers.length === 0 && (
            <div className="p-8 text-center text-xs text-slate-500">
              {lang === 'vi'
                ? 'Không có thành viên nào trong bộ lọc này.'
                : 'No members match this filter.'}
            </div>
          )}
        </div>

        {/* Add Member Form */}
        <form onSubmit={handleAddMember} className="p-5 border-t border-slate-200 bg-slate-50/50 space-y-3">
          <div className="text-xs font-semibold text-slate-700">
            {lang === 'vi' ? 'Thêm Thành viên / Khách không dùng app / Hộ gia đình' : 'Add Member / Virtual Guest'}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
            <input
              type="text"
              required
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder={lang === 'vi' ? 'Tên hiển thị...' : 'Display name...'}
              className="lg:col-span-2 h-10 rounded-xl border border-slate-200 bg-white px-3 text-xs"
            />
            <select
              value={memberKind}
              onChange={(e) => setMemberKind(e.target.value as MemberKind)}
              className="h-10 rounded-xl border border-slate-200 bg-white px-2.5 text-xs"
            >
              <option value="VIRTUAL_INDIVIDUAL">{t.memberKinds.VIRTUAL_INDIVIDUAL}</option>
              <option value="VIRTUAL_GROUP">{t.memberKinds.VIRTUAL_GROUP}</option>
              <option value="REAL">{t.memberKinds.REAL}</option>
            </select>
            <select
              value={baseRole}
              onChange={(e) => setBaseRole(e.target.value as BaseRole)}
              className="h-10 rounded-xl border border-slate-200 bg-white px-2.5 text-xs"
            >
              <option value="MEMBER">{t.roles.MEMBER}</option>
              <option value="ADMIN">{t.roles.ADMIN}</option>
              <option value="APPROVER">{t.roles.APPROVER}</option>
              <option value="VIEWER">{t.roles.VIEWER}</option>
            </select>
            <input
              type="number"
              step="0.5"
              min="0.5"
              value={weight}
              onChange={(e) => setWeight(Number(e.target.value) || 1)}
              placeholder={lang === 'vi' ? 'Trọng số' : 'Weight'}
              title={lang === 'vi' ? 'Trọng số mặc định (VD: 2.5 cho gia đình)' : 'Default weight'}
              className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-xs font-mono"
            />
            <select
              value={sponsorId}
              onChange={(e) => setSponsorId(e.target.value)}
              className="h-10 rounded-xl border border-slate-200 bg-white px-2.5 text-xs"
            >
              <option value="">{lang === 'vi' ? 'Không người bảo lãnh' : 'No sponsor'}</option>
              {activeRealMembers.map((r) => (
                <option key={r.id} value={r.id}>
                  {lang === 'vi' ? 'Bảo lãnh' : 'Sponsor'}: {r.display_name}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            {subGroups.length > 0 && (
              <select
                value={subGroupId}
                onChange={(e) => setSubGroupId(e.target.value)}
                className="h-10 rounded-xl border border-slate-200 bg-white px-2.5 text-xs"
              >
                <option value="">{lang === 'vi' ? 'Không thuộc nhóm con' : 'No sub-group'}</option>
                {subGroups.map((sg) => (
                  <option key={sg.id} value={sg.id}>
                    {sg.name}
                  </option>
                ))}
              </select>
            )}
            <button
              type="submit"
              disabled={busy}
              className="min-h-[40px] px-4 rounded-xl bg-brand text-white hover:bg-brand-hover text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{lang === 'vi' ? 'Thêm thành viên' : 'Add Member'}</span>
            </button>
          </div>
        </form>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Atomic Deduplication Merge */}
        <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3.5">
          <div className="flex items-center gap-2">
            <GitMerge className="w-4 h-4 text-emerald-600" />
            <h3 className="text-sm font-bold text-slate-900">
              {lang === 'vi' ? 'Gộp khách trùng vào tài khoản thành viên' : 'Merge Guest into Registered Member'}
            </h3>
          </div>
          <p className="text-xs text-slate-500">
            {lang === 'vi'
              ? 'Khi khách đã được ghi tên trước đó sau này đăng ký tài khoản, bạn có thể gộp lại mà vẫn giữ nguyên toàn bộ lịch sử thu chi.'
              : 'Merge a guest entry into a registered account while keeping all historical transactions intact.'}
          </p>
          <form onSubmit={handleMerge} className="space-y-2.5">
            <select
              value={mergeSourceId}
              onChange={(e) => setMergeSourceId(e.target.value)}
              className="w-full h-10 rounded-xl border border-slate-200 px-3 text-xs bg-white"
            >
              <option value="">{lang === 'vi' ? 'Chọn khách nguồn...' : 'Select source guest...'}</option>
              {activeVirtualMembers.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.display_name} ({t.memberKinds[m.member_kind]})
                </option>
              ))}
            </select>
            <select
              value={mergeTargetId}
              onChange={(e) => setMergeTargetId(e.target.value)}
              className="w-full h-10 rounded-xl border border-slate-200 px-3 text-xs bg-white"
            >
              <option value="">{lang === 'vi' ? 'Chọn thành viên đích...' : 'Select target member...'}</option>
              {activeRealMembers.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.display_name}
                </option>
              ))}
            </select>
            <button
              type="submit"
              disabled={busy || !mergeSourceId || !mergeTargetId}
              className="min-h-[42px] px-4 rounded-xl bg-brand text-white hover:bg-brand-hover text-xs font-semibold disabled:opacity-40"
            >
              {lang === 'vi' ? 'Xác nhận gộp thành viên' : 'Merge Member'}
            </button>
          </form>
        </section>

        {/* Sub-Groups / Departments */}
        <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3.5">
          <h3 className="text-sm font-bold text-slate-900">
            {lang === 'vi' ? 'Phòng ban & Nhóm nhỏ' : 'Sub-Groups & Departments'}
          </h3>
          <div className="divide-y divide-slate-100 text-xs">
            {subGroups.map((sg) => {
              const isEditing = editingSgId === sg.id;
              const isConfirmingDelete = confirmDeleteSgId === sg.id;

              if (isEditing) {
                return (
                  <div key={sg.id} className="py-3 space-y-2 bg-slate-50/70 -mx-2 px-2 rounded-xl">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={editSgName}
                        onChange={(e) => setEditSgName(e.target.value)}
                        className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs"
                      />
                      <input
                        type="number"
                        min={0}
                        value={editSgCap}
                        onChange={(e) => setEditSgCap(Math.max(0, Math.round(Number(e.target.value) || 0)))}
                        placeholder={lang === 'vi' ? 'Hạn mức' : 'Budget cap'}
                        className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-mono"
                      />
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <select
                        value={editSgLeaderId}
                        onChange={(e) => setEditSgLeaderId(e.target.value)}
                        className="h-9 rounded-lg border border-slate-200 bg-white px-2 text-xs flex-1"
                      >
                        <option value="">{lang === 'vi' ? 'Chưa chọn trưởng nhóm' : 'No leader'}</option>
                        {members
                          .filter((m) => m.status === 'ACTIVE')
                          .map((m) => (
                            <option key={m.id} value={m.id}>
                              {lang === 'vi' ? 'Trưởng nhóm' : 'Leader'}: {m.display_name}
                            </option>
                          ))}
                      </select>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setEditingSgId(null)}
                          className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-600"
                        >
                          {t.common.cancel}
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleSaveSubGroup(sg)}
                          className="min-h-[34px] px-3 rounded-lg bg-brand text-white hover:bg-brand-hover text-xs font-semibold"
                        >
                          {lang === 'vi' ? 'Lưu' : 'Save'}
                        </button>
                      </div>
                    </div>
                  </div>
                );
              }

              return (
                <div key={sg.id} className="py-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900 truncate">{sg.name}</div>
                    <div className="text-slate-500">
                      {sg.kind === 'DEPARTMENT'
                        ? lang === 'vi'
                          ? 'Phòng ban'
                          : 'Department'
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
                      className="min-h-[32px] min-w-[32px] rounded-lg border border-slate-200 flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-50"
                      title={lang === 'vi' ? 'Sửa nhóm' : 'Edit sub-group'}
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    {!isConfirmingDelete ? (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteSgId(sg.id)}
                        className="min-h-[32px] min-w-[32px] rounded-lg border border-slate-200 flex items-center justify-center text-slate-500 hover:text-red-600 hover:border-red-200"
                        title={lang === 'vi' ? 'Xóa nhóm' : 'Delete sub-group'}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    ) : (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleDeleteSubGroup(sg)}
                          className="min-h-[32px] px-2 rounded-lg bg-red-600 text-white text-[11px] font-semibold"
                        >
                          {lang === 'vi' ? 'Xóa' : 'Delete'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteSgId(null)}
                          className="min-h-[32px] px-2 rounded-lg border border-slate-200 text-[11px] text-slate-600"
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

          <form onSubmit={handleAddSubGroup} className="pt-2 border-t border-slate-100 space-y-2.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                type="text"
                required
                value={sgName}
                onChange={(e) => setSgName(e.target.value)}
                placeholder={lang === 'vi' ? 'Tên phòng ban / hộ...' : 'Sub-group name...'}
                className="h-10 rounded-xl border border-slate-200 px-3 text-xs"
              />
              <select
                value={sgKind}
                onChange={(e) => setSgKind(e.target.value as SubGroupKind)}
                className="h-10 rounded-xl border border-slate-200 px-2.5 text-xs bg-white"
              >
                <option value="DEPARTMENT">{lang === 'vi' ? 'Phòng ban' : 'Department'}</option>
                <option value="FAMILY_UNIT">{lang === 'vi' ? 'Hộ gia đình' : 'Family Unit'}</option>
              </select>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <select
                value={sgLeaderId}
                onChange={(e) => setSgLeaderId(e.target.value)}
                className="h-10 rounded-xl border border-slate-200 px-2.5 text-xs bg-white"
              >
                {members
                  .filter((m) => m.status === 'ACTIVE')
                  .map((m) => (
                    <option key={m.id} value={m.id}>
                      {lang === 'vi' ? 'Trưởng nhóm' : 'Leader'}: {m.display_name}
                    </option>
                  ))}
              </select>
              <input
                type="number"
                min={0}
                value={sgCap || ''}
                onChange={(e) => setSgCap(Math.max(0, Math.round(Number(e.target.value) || 0)))}
                placeholder={lang === 'vi' ? 'Hạn mức chi (tuỳ chọn)' : 'Budget cap'}
                className="h-10 rounded-xl border border-slate-200 px-3 text-xs font-mono"
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="min-h-[40px] px-4 rounded-xl bg-brand text-white hover:bg-brand-hover text-xs font-semibold"
            >
              {lang === 'vi' ? 'Tạo nhóm con' : 'Create Sub-Group'}
            </button>
          </form>
        </section>
      </div>
    </div>
  );
};
