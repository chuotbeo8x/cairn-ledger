import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Pencil,
  QrCode,
  RotateCcw,
  Save,
  Search,
  Share2,
  ShieldAlert,
  Trash2,
  UserMinus,
  X,
} from 'lucide-react';
import {
  BaseRole,
  ContributionRequest,
  Cycle,
  Lang,
  LedgerTransaction,
  SettlementItem,
  SubGroup,
  SYSTEM_POOL_ID,
  TxType,
  Workspace,
  WorkspaceMember,
} from '../types/ledger.ts';
import {
  computeCycleMetrics,
  createMemberIdResolver,
  formatCurrency,
  formatDate,
  getEffectiveWorkspaceRole,
  getMemberSubGroupIds,
  isGlobalPrivacyDisplayMaskEnabled,
  maskBankAccount,
  maskDisplayName,
} from '../core/ledgerMath.ts';
import { buildVietQrPayload, findBankByBin, renderQrDataUrl, VIETNAM_BANKS } from '../core/vietqr.ts';
import { normalizeSearchText } from '../core/searchText.ts';
import { PlatformBridge } from '../core/platformBridge.ts';
import { AppSelect } from './AppSelect.tsx';
import { QrScannerModal } from './QrScannerModal.tsx';
import { JoinedSubGroupsBadge, SubGroupMultiSelect } from './SubGroupDropdowns.tsx';
import {
  anonymizeMemberAccount,
  buildAnonymizedMemberLabel,
  deleteWorkspaceMember,
  setMemberLifecycleStatus,
  updateWorkspaceMember,
} from '../services/ledger/memberAndSubGroupService.ts';
import { useDict } from '../i18n/translations.ts';
import { confirmMemberExit, maybeRotateQrAfterMemberExit } from '../core/departedMembers.ts';

interface MemberProfilePanelProps {
  workspace: Workspace;
  cycle: Cycle | undefined;
  member: WorkspaceMember;
  members: WorkspaceMember[];
  subGroups: SubGroup[];
  transactions: LedgerTransaction[];
  contributionRequests: ContributionRequest[];
  settlementItems: SettlementItem[];
  actorMember: WorkspaceMember | undefined;
  lang: Lang;
  isLocalMode?: boolean;
  onRequestGoogleSignIn?: () => void;
  onBack: () => void;
  onOpenPublicRoute: (publicToken: string, claimToken?: string, memberId?: string) => void;
  onOpenShareSheet?: (opts?: { scenario?: 'summary' | 'reminder' | 'member'; memberId?: string }) => void;
  onToast: (msg: string) => void;
}

export const MemberProfilePanel: React.FC<MemberProfilePanelProps> = ({
  workspace,
  cycle,
  member,
  members,
  subGroups,
  transactions,
  contributionRequests,
  settlementItems,
  actorMember,
  lang,
  isLocalMode = false,
  onRequestGoogleSignIn: _onRequestGoogleSignIn,
  onBack,
  onOpenPublicRoute,
  onOpenShareSheet,
  onToast,
}) => {
  const t = useDict(lang);
  const [scope, setScope] = useState<'cycle' | 'all'>('cycle');
  const [txFilter, setTxFilter] = useState<'ALL' | 'CONTRIBUTION' | 'EXPENSE' | 'REFUND'>('ALL');
  const [search, setSearch] = useState('');

  // Edit profile state
  const [editing, setEditing] = useState(false);
  const [editName, setEditName] = useState(member.display_name);
  const [editRole, setEditRole] = useState<BaseRole>(member.base_role);
  const [editWeight, setEditWeight] = useState(String(member.default_weight));
  const memberSubGroupIdsKey = getMemberSubGroupIds(member).join('\n');
  const [editSponsorId, setEditSponsorId] = useState(member.sponsored_by_member_id || '');
  const [editSubGroupIds, setEditSubGroupIds] = useState<string[]>(() =>
    memberSubGroupIdsKey ? memberSubGroupIdsKey.split('\n') : [],
  );
  const [editBankBin, setEditBankBin] = useState(member.payment_bank_bin || '970436');
  const [editAccountNo, setEditAccountNo] = useState(member.payment_account_no || '');
  const [editAccountName, setEditAccountName] = useState(member.payment_account_name || '');

  // Confirmation & busy states
  const [confirmAnonymize, setConfirmAnonymize] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [qrUrl, setQrUrl] = useState('');
  const [revealQr, setRevealQr] = useState(false);
  const privacyActive = isGlobalPrivacyDisplayMaskEnabled();
  const editFormRef = useRef<HTMLFormElement | null>(null);

  useEffect(() => {
    if (editing && typeof editFormRef.current?.scrollIntoView === 'function') {
      editFormRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [editing]);

  useEffect(() => {
    if (!privacyActive) setRevealQr(false);
  }, [privacyActive]);

  useEffect(() => {
    setEditName(member.display_name);
    setEditRole(member.base_role);
    setEditWeight(String(member.default_weight));
    setEditSponsorId(member.sponsored_by_member_id || '');
    setEditSubGroupIds(memberSubGroupIdsKey ? memberSubGroupIdsKey.split('\n') : []);
    setEditBankBin(member.payment_bank_bin || '970436');
    setEditAccountNo(member.payment_account_no || '');
    setEditAccountName(member.payment_account_name || '');
    setEditing(false);
    setConfirmAnonymize(false);
    setConfirmDelete(false);
  }, [
    member.id,
    member.display_name,
    member.status,
    member.base_role,
    member.default_weight,
    member.sponsored_by_member_id,
    memberSubGroupIdsKey,
    member.payment_bank_bin,
    member.payment_account_no,
    member.payment_account_name,
  ]);
  const [bankQrOpen, setBankQrOpen] = useState(false);

  useEffect(() => {
    const cleanAcc = member.payment_account_no.trim();
    if (!member.payment_bank_bin || !cleanAcc) {
      setQrUrl('');
      return;
    }
    let cancelled = false;
    const payload = buildVietQrPayload({
      bankBin: member.payment_bank_bin,
      accountNumber: cleanAcc,
      amount: 0,
      purpose: `Chuyen khoan ${member.display_name}`,
    });
    renderQrDataUrl(payload, 160)
      .then((url) => {
        if (!cancelled) setQrUrl(url);
      })
      .catch(() => {
        if (!cancelled) setQrUrl('');
      });
    return () => {
      cancelled = true;
    };
  }, [member.payment_bank_bin, member.payment_account_no, member.display_name]);

  const resolveMember = useMemo(() => createMemberIdResolver(members), [members]);

  const targetResolvedId = resolveMember(member.id);

  const metrics = useMemo(
    () => computeCycleMetrics(scope === 'cycle' ? cycle : undefined, members, transactions),
    [scope, cycle, members, transactions],
  );

  const memberPosition = useMemo(
    () => metrics.member_positions.find((p) => p.member_id === targetResolvedId),
    [metrics.member_positions, targetResolvedId],
  );

  const txById = useMemo(
    () => new Map(transactions.map((item) => [item.id, item])),
    [transactions],
  );

  const relatedTransactions = useMemo(() => {
    const q = normalizeSearchText(search);
    return transactions.filter((tx) => {
      if (scope === 'cycle' && cycle && tx.cycle_id !== cycle.id) return false;
      const payerResolved = resolveMember(tx.payer_member_id);
      const isPayer = tx.payer_member_id === member.id || payerResolved === targetResolvedId;
      const isBeneficiary = tx.splits.some(
        (s) => s.member_id === member.id || resolveMember(s.member_id) === targetResolvedId,
      );
      if (!isPayer && !isBeneficiary) return false;
      if (txFilter !== 'ALL' && tx.tx_type !== (txFilter as TxType)) return false;
      if (!q) return true;
      return (
        normalizeSearchText(tx.title).includes(q) ||
        normalizeSearchText(tx.notes).includes(q) ||
        `#${tx.server_seq}`.includes(q)
      );
    });
  }, [transactions, scope, cycle, resolveMember, member.id, targetResolvedId, txFilter, search]);

  const memberRequests = useMemo(
    () =>
      contributionRequests.filter(
        (cr) =>
          (scope === 'all' || !cycle || cr.cycle_id === cycle.id) &&
          (cr.member_id === member.id || resolveMember(cr.member_id) === targetResolvedId),
      ),
    [contributionRequests, scope, cycle, member.id, resolveMember, targetResolvedId],
  );

  const memberSettlements = useMemo(
    () =>
      settlementItems.filter(
        (st) =>
          (scope === 'all' || !cycle || st.cycle_id === cycle.id) &&
          (st.from_member_id === member.id ||
            st.to_member_id === member.id ||
            resolveMember(st.from_member_id) === targetResolvedId ||
            resolveMember(st.to_member_id) === targetResolvedId),
      ),
    [settlementItems, scope, cycle, member.id, resolveMember, targetResolvedId],
  );

  const hasAnyLedgerHistory = useMemo(
    () =>
      transactions.some(
        (tx) => tx.payer_member_id === member.id || tx.splits.some((s) => s.member_id === member.id),
      ) ||
      contributionRequests.some((cr) => cr.member_id === member.id) ||
      settlementItems.some((st) => st.from_member_id === member.id || st.to_member_id === member.id),
    [transactions, contributionRequests, settlementItems, member.id],
  );

  const activeRealMembers = useMemo(
    () => members.filter((m) => m.status === 'ACTIVE' && m.member_kind === 'REAL' && m.id !== member.id),
    [members, member.id],
  );

  const sponsor = members.find((x) => x.id === member.sponsored_by_member_id);
  const memberSubGroups = useMemo(
    () =>
      getMemberSubGroupIds(member)
        .map((gid) => subGroups.find((s) => s.id === gid))
        .filter((s): s is SubGroup => Boolean(s)),
    [member, subGroups],
  );
  const mergedTarget = member.merged_into_member_id
    ? members.find((x) => x.id === member.merged_into_member_id)
    : undefined;
  const effectiveRole = getEffectiveWorkspaceRole(workspace, actorMember);
  const isAdmin = effectiveRole === 'OWNER' || effectiveRole === 'ADMIN';
  const canManage = isAdmin && !workspace.archived;
  const bankInfo = findBankByBin(member.payment_bank_bin);
  const magicUrl =
    !isLocalMode && isAdmin && cycle && member.claim_token
      ? `${window.location.origin}/p/${cycle.public_token}#m=${member.claim_token}`
      : '';

  const initials = useMemo(() => {
    const parts = member.display_name.trim().split(/\s+/);
    if (parts.length >= 2) return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
    return (parts[0]?.slice(0, 2) || 'TV').toUpperCase();
  }, [member.display_name]);

  const statusMeta = useMemo(() => {
    if (member.status === 'ACTIVE') {
      return {
        label: lang === 'vi' ? 'Đang hoạt động' : 'Active',
        color: 'text-emerald-700',
      };
    }
    if (member.status === 'EXITED') {
      return {
        label: lang === 'vi' ? 'Đã rời nhóm (giữ tên lịch sử)' : 'Exited (name kept)',
        color: 'text-amber-700',
      };
    }
    if (member.status === 'ANONYMIZED') {
      return {
        label: lang === 'vi' ? 'Đã ẩn danh quyền riêng tư' : 'Anonymized',
        color: 'text-slate-500',
      };
    }
    return {
      label: lang === 'vi' ? 'Đã gộp tài khoản' : 'Merged',
      color: 'text-slate-500',
    };
  }, [member.status, lang]);

  const memberName = (id: string) =>
    id === SYSTEM_POOL_ID ? t.common.pool : members.find((m) => m.id === id)?.display_name ?? id;

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actorMember || !editName.trim()) return;
    setBusy(true);
    try {
      await updateWorkspaceMember({
        workspaceId: workspace.id,
        member,
        displayName: editName,
        baseRole: editRole,
        defaultWeight: Number(editWeight) || 1,
        sponsoredByMemberId: editSponsorId,
        subGroupIds: editSubGroupIds,
        paymentBankBin: editBankBin,
        paymentAccountNo: editAccountNo,
        paymentAccountName: editAccountName,
        actor: actorMember,
      });
      setEditing(false);
      onToast(
        lang === 'vi'
          ? `Đã cập nhật hồ sơ thành viên "${editName}".`
          : `Updated member profile "${editName}".`,
      );
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleToggleExit = async (nextStatus: 'ACTIVE' | 'EXITED') => {
    if (!actorMember) return;
    if (
      nextStatus === 'EXITED' &&
      !(await confirmMemberExit({
        member,
        cycle,
        members,
        transactions,
        currency: workspace.base_currency,
        lang,
      }))
    ) {
      return;
    }
    setBusy(true);
    try {
      await setMemberLifecycleStatus({
        workspaceId: workspace.id,
        member,
        status: nextStatus,
        actor: actorMember,
      });
      onToast(
        nextStatus === 'EXITED'
          ? lang === 'vi'
            ? `Đã đánh dấu "${member.display_name}" rời nhóm (tên vẫn được giữ trong lịch sử).`
            : `Marked "${member.display_name}" as exited (history preserved).`
          : lang === 'vi'
            ? `Đã kích hoạt lại thành viên "${member.display_name}".`
            : `Reactivated "${member.display_name}".`,
      );
      if (nextStatus === 'EXITED') {
        await maybeRotateQrAfterMemberExit({
          workspace,
          exitedMember: member,
          actorMember,
          members,
          lang,
          onToast,
        });
      }
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleAnonymize = async () => {
    if (!actorMember) return;
    setBusy(true);
    try {
      const codeLabel = await anonymizeMemberAccount({
        workspaceId: workspace.id,
        member,
        actor: actorMember,
      });
      setConfirmAnonymize(false);
      onToast(
        lang === 'vi'
          ? `Đã ẩn danh thành "${codeLabel}" (lịch sử sổ quỹ vẫn bảo toàn).`
          : `Anonymized as "${codeLabel}".`,
      );
      await maybeRotateQrAfterMemberExit({
        workspace,
        exitedMember: member,
        actorMember,
        members,
        lang,
        onToast,
      });
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!actorMember) return;
    if (hasAnyLedgerHistory) {
      onToast(
        lang === 'vi'
          ? 'Thành viên đã có lịch sử thu chi nên không thể xóa. Hãy dùng "Cho rời nhóm" để giữ tên hoặc "Ẩn danh".'
          : 'Member has ledger history and cannot be deleted. Use "Mark Exited" or "Anonymize".',
      );
      setConfirmDelete(false);
      return;
    }
    setBusy(true);
    try {
      await deleteWorkspaceMember({
        workspaceId: workspace.id,
        member,
        actor: actorMember,
      });
      onToast(lang === 'vi' ? `Đã xóa thành viên "${member.display_name}".` : `Deleted "${member.display_name}".`);
      await maybeRotateQrAfterMemberExit({
        workspace,
        exitedMember: member,
        actorMember,
        members,
        lang,
        onToast,
      });
      onBack();
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const previewAnonCode = buildAnonymizedMemberLabel(member.id);

  return (
    <div className="space-y-5">
      {/* Top Back Bar & Scope Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="min-h-[40px] px-3 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 whitespace-nowrap"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>{lang === 'vi' ? 'Quay lại danh sách thành viên' : 'Back to Members'}</span>
        </button>

        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl">
          <button
            type="button"
            onClick={() => setScope('cycle')}
            className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
              scope === 'cycle' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {lang === 'vi' ? 'Kỳ hiện tại' : 'Current Cycle'}
          </button>
          <button
            type="button"
            onClick={() => setScope('all')}
            className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
              scope === 'all' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {lang === 'vi' ? 'Toàn bộ lịch sử' : 'All-Time History'}
          </button>
        </div>
      </div>

      {/* Member Profile Header Card */}
      <section className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-center gap-4 min-w-0">
            {member.avatar_url && /^https:\/\//i.test(member.avatar_url) ? (
              <img
                src={member.avatar_url}
                alt={member.display_name}
                referrerPolicy="no-referrer"
                className="w-14 h-14 rounded-2xl border border-slate-200 object-cover shrink-0 shadow-xs"
              />
            ) : (
              <div
                className={`w-14 h-14 rounded-2xl font-bold text-lg flex items-center justify-center shrink-0 ${
                  member.status === 'ACTIVE'
                    ? 'bg-brand text-white hover:bg-brand-hover'
                    : 'bg-slate-200 text-slate-600'
                }`}
              >
                {initials}
              </div>
            )}
            <div className="min-w-0">
              <h2 className="text-lg font-bold text-slate-900 truncate">
                {maskDisplayName(member.display_name)}
              </h2>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 mt-1">
                <span className={`font-semibold ${statusMeta.color}`}>{statusMeta.label}</span>
                <span aria-hidden="true">·</span>
                <span>{t.memberKinds[member.member_kind]}</span>
                {member.base_role !== 'MEMBER' && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{t.roles[member.base_role]}</span>
                  </>
                )}
                {member.default_weight !== 1 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono">×{member.default_weight}</span>
                  </>
                )}
                {memberSubGroups.length > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <JoinedSubGroupsBadge subGroups={memberSubGroups} lang={lang} />
                  </>
                )}
                {sponsor && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>
                      {lang === 'vi' ? 'Bảo lãnh' : 'Sponsor'}: {maskDisplayName(sponsor.display_name)}
                    </span>
                  </>
                )}
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  {lang === 'vi' ? 'Tham gia' : 'Joined'} {formatDate(member.created_at)}
                </span>
              </div>
              {mergedTarget && (
                <p className="text-xs text-slate-600 mt-1">
                  {lang === 'vi' ? 'Đã gộp dữ liệu vào tài khoản:' : 'Merged into:'}{' '}
                  <strong>{maskDisplayName(mergedTarget.display_name)}</strong>
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {member.status === 'ACTIVE' && cycle && (
              <>
                {onOpenShareSheet ? (
                  <button
                    type="button"
                    onClick={() => onOpenShareSheet({ scenario: 'member', memberId: member.id })}
                    className="min-h-[40px] px-3.5 rounded-xl bg-brand text-white hover:bg-brand-hover text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shadow-xs"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    <span>{lang === 'vi' ? 'Gửi riêng & QR' : 'Share Personal'}</span>
                  </button>
                ) : (
                  !isLocalMode &&
                  isAdmin &&
                  member.claim_token && (
                    <button
                      type="button"
                      onClick={async () => {
                        await PlatformBridge.copyText(magicUrl);
                        onToast(
                          lang === 'vi'
                            ? `Đã chép link chia sẻ riêng cho ${member.display_name}`
                            : 'Copied share link.',
                        );
                      }}
                      className="min-h-[40px] px-3 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      <span>{lang === 'vi' ? 'Chép link' : 'Copy Link'}</span>
                    </button>
                  )
                )}
                {!isLocalMode && isAdmin && member.claim_token && (
                  <button
                    type="button"
                    onClick={() => onOpenPublicRoute(cycle.public_token, member.claim_token)}
                    className="min-h-[40px] px-3 rounded-xl border border-emerald-200 bg-emerald-50 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>{lang === 'vi' ? 'Xem & Nhận' : 'Open & Claim'}</span>
                  </button>
                )}
              </>
            )}

            {canManage && (member.status === 'ACTIVE' || member.status === 'EXITED') && (
              <button
                type="button"
                onClick={() => setEditing((v) => !v)}
                className="min-h-[40px] px-3 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <Pencil className="w-3.5 h-3.5" />
                <span>{editing ? t.common.cancel : lang === 'vi' ? 'Sửa hồ sơ' : 'Edit Profile'}</span>
              </button>
            )}

            {canManage && member.status === 'EXITED' && (
              <button
                type="button"
                disabled={busy}
                onClick={() => handleToggleExit('ACTIVE')}
                className="min-h-[40px] px-3.5 rounded-xl bg-brand text-white text-xs font-semibold hover:bg-brand-hover disabled:opacity-50 inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>{lang === 'vi' ? 'Kích hoạt lại' : 'Reactivate'}</span>
              </button>
            )}
          </div>
        </div>

        {/* 4-Column Financial KPI Strip */}
        <div className="pt-5 border-t border-slate-100 grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="space-y-0.5">
            <div className="text-xs text-slate-500">
              {lang === 'vi' ? 'Tổng đã đóng quỹ' : 'Contributions Paid'}
            </div>
            <div className="text-lg font-bold font-mono tabular-nums text-emerald-700">
              {formatCurrency(memberPosition?.contributions_paid ?? 0, workspace.base_currency)}
            </div>
          </div>
          <div className="space-y-0.5">
            <div className="text-xs text-slate-500">
              {lang === 'vi' ? 'Đã ứng tiền chi hộ' : 'Paid Out-of-Pocket'}
            </div>
            <div className="text-lg font-bold font-mono tabular-nums text-slate-900">
              {formatCurrency(memberPosition?.p2p_expenses_paid ?? 0, workspace.base_currency)}
            </div>
          </div>
          <div className="space-y-0.5">
            <div className="text-xs text-slate-500">
              {lang === 'vi' ? 'Phần chi tiêu được chia' : 'Expense Share'}
            </div>
            <div className="text-lg font-bold font-mono tabular-nums text-slate-900">
              {formatCurrency(memberPosition?.expense_shares ?? 0, workspace.base_currency)}
            </div>
          </div>
          <div className="space-y-0.5">
            <div className="text-xs text-slate-500">
              {lang === 'vi' ? 'Chênh lệch hiện tại' : 'Current Balance'}
            </div>
            <div
              className={`text-lg font-bold font-mono tabular-nums ${
                (memberPosition?.net_position ?? 0) > 0
                  ? 'text-emerald-700'
                  : (memberPosition?.net_position ?? 0) < 0
                    ? 'text-red-600'
                    : 'text-slate-900'
              }`}
            >
              {formatCurrency(memberPosition?.net_position ?? 0, workspace.base_currency, true)}
            </div>
            {(memberPosition?.unsettled_advances ?? 0) > 0 && (
              <div className="text-[11px] font-mono tabular-nums text-amber-700">
                {lang === 'vi' ? 'Đang tạm ứng:' : 'Unsettled advance:'}{' '}
                {formatCurrency(memberPosition?.unsettled_advances ?? 0, workspace.base_currency)}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Main 2-Column Content */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* LEFT COLUMN: Ledger History + Contribution Requests & Settlements */}
        <div className="lg:col-span-8 space-y-5">
          {/* Member Transactions */}
          <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
            <div className="px-3.5 py-3.5 sm:px-5 sm:py-4 border-b border-slate-200 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900">
                  {lang === 'vi' ? 'Lịch sử giao dịch liên quan' : 'Member Transaction History'}
                </h3>
                <span className="font-mono text-xs text-slate-500 shrink-0 whitespace-nowrap">
                  {relatedTransactions.length} {lang === 'vi' ? 'giao dịch' : 'entries'}
                </span>
              </div>

              <div className="flex flex-col sm:flex-row gap-2.5">
                <div className="relative flex-1">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder={lang === 'vi' ? 'Tìm theo nội dung hoặc mã #...' : 'Search entries...'}
                    className="w-full h-10 sm:h-9 pl-8 pr-8 rounded-xl border border-slate-200 text-base sm:text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand/30"
                  />
                  {search && (
                    <button
                      type="button"
                      onClick={() => setSearch('')}
                      aria-label={lang === 'vi' ? 'Xóa tìm kiếm' : 'Clear search'}
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 w-7 h-7 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 inline-flex items-center justify-center"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-4 sm:flex sm:items-center gap-1 p-1 bg-slate-100 rounded-xl shrink-0">
                  {(['ALL', 'CONTRIBUTION', 'EXPENSE', 'REFUND'] as const).map((opt) => (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => setTxFilter(opt)}
                      className={`min-h-[36px] sm:min-h-[34px] px-1.5 sm:px-3 rounded-lg text-[11px] sm:text-xs font-semibold truncate text-center whitespace-nowrap transition-colors ${
                        txFilter === opt
                          ? 'bg-white text-slate-900 shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {opt === 'ALL' ? t.common.all : t.txTypes[opt]}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {relatedTransactions.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                {lang === 'vi'
                  ? 'Chưa có giao dịch nào liên quan tới thành viên này trong phạm vi đang chọn.'
                  : 'No transactions found for this member in the selected scope.'}
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {relatedTransactions.map((tx) => {
                  const payerResolved = resolveMember(tx.payer_member_id);
                  const isPayer = tx.payer_member_id === member.id || payerResolved === targetResolvedId;
                  const split = tx.splits.find(
                    (s) => s.member_id === member.id || resolveMember(s.member_id) === targetResolvedId,
                  );
                  const parentTx = tx.parent_transaction_id ? txById.get(tx.parent_transaction_id) : undefined;
                  const isInflow =
                    tx.tx_type === 'CONTRIBUTION' ||
                    (tx.tx_type === 'REFUND' && parentTx?.tx_type !== 'CONTRIBUTION');

                  const roleHints: string[] = [];
                  if (isPayer) {
                    roleHints.push(
                      tx.tx_type === 'CONTRIBUTION'
                        ? lang === 'vi'
                          ? 'Người đóng quỹ'
                          : 'Contributor'
                        : lang === 'vi'
                          ? 'Người trực tiếp chi'
                          : 'Payer',
                    );
                  }
                  if (split) {
                    roleHints.push(
                      `${lang === 'vi' ? 'Phần chia' : 'Share'}: ${formatCurrency(split.amount, workspace.base_currency)}`,
                    );
                  }

                  return (
                    <div
                      key={tx.id}
                      className="px-3.5 py-3 sm:px-5 sm:py-3 space-y-1.5 hover:bg-slate-50/60"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 flex-1 text-sm font-semibold text-slate-900 leading-snug line-clamp-2 sm:truncate">
                          {tx.title}
                        </div>
                        <div
                          className={`shrink-0 text-right font-mono text-sm font-bold tabular-nums whitespace-nowrap ${
                            isInflow ? 'text-emerald-700' : 'text-slate-900'
                          }`}
                        >
                          {isInflow ? '+' : '-'}
                          {formatCurrency(tx.base_amount, workspace.base_currency)}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                        <div className="flex flex-wrap items-center gap-x-1.5 text-xs text-slate-500">
                          <span className="font-mono">#{tx.server_seq}</span>
                          <span aria-hidden="true">·</span>
                          <span>{t.txTypes[tx.tx_type]}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">{formatDate(tx.occurred_at)}</span>
                        </div>
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold whitespace-nowrap ${
                            tx.status === 'APPROVED'
                              ? 'bg-emerald-50 text-emerald-700'
                              : tx.status === 'PENDING'
                                ? 'bg-amber-50 text-amber-700'
                                : 'bg-red-50 text-red-600'
                          }`}
                        >
                          {tx.status === 'APPROVED'
                            ? t.common.approved
                            : tx.status === 'PENDING'
                              ? t.common.pendingApproval
                              : t.common.rejected}
                        </span>
                      </div>
                      {roleHints.length > 0 && (
                        <div className="text-xs text-slate-600 tabular-nums">
                          {roleHints.join(' · ')}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Contribution Requests & Settlements */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-bold text-slate-900">
                  {lang === 'vi' ? 'Đợt đóng quỹ' : 'Contribution Requests'}
                </h4>
                <span className="font-mono text-xs text-slate-500">{memberRequests.length}</span>
              </div>
              {memberRequests.length === 0 ? (
                <p className="text-xs text-slate-500">
                  {lang === 'vi' ? 'Chưa có đợt thu quỹ nào.' : 'No contribution requests.'}
                </p>
              ) : (
                <div className="divide-y divide-slate-100 text-xs">
                  {memberRequests.map((cr) => (
                    <div key={cr.id} className="py-2.5 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 truncate">{cr.title}</div>
                        <div className="text-slate-500">
                          <span className="font-mono">{cr.reference_code}</span> ·{' '}
                          {cr.status === 'PAID'
                            ? lang === 'vi'
                              ? 'Đã đóng'
                              : 'Paid'
                            : cr.status === 'VERIFYING'
                              ? lang === 'vi'
                                ? 'Chờ xác nhận'
                                : 'Verifying'
                              : cr.status === 'PARTIAL'
                                ? lang === 'vi'
                                  ? 'Đóng một phần'
                                  : 'Partial'
                                : lang === 'vi'
                                  ? 'Chưa đóng'
                                  : 'Unpaid'}
                        </div>
                      </div>
                      <div className="text-right font-mono tabular-nums shrink-0">
                        <div className="font-semibold text-slate-900">
                          {formatCurrency(cr.paid_amount, workspace.base_currency)}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          / {formatCurrency(cr.expected_amount, workspace.base_currency)}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-bold text-slate-900">
                  {lang === 'vi' ? 'Lệnh quyết toán' : 'Settlement Items'}
                </h4>
                <span className="font-mono text-xs text-slate-500">{memberSettlements.length}</span>
              </div>
              {memberSettlements.length === 0 ? (
                <p className="text-xs text-slate-500">
                  {lang === 'vi' ? 'Chưa có lệnh quyết toán nào.' : 'No settlement items.'}
                </p>
              ) : (
                <div className="divide-y divide-slate-100 text-xs">
                  {memberSettlements.map((st) => (
                    <div key={st.id} className="py-2.5 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 truncate">
                          {memberName(st.from_member_id)} → {memberName(st.to_member_id)}
                        </div>
                        <div className="text-slate-500">
                          <span className="font-mono">{st.reference_code}</span> ·{' '}
                          {st.status === 'PAID'
                            ? lang === 'vi'
                              ? 'Đã thanh toán'
                              : 'Paid'
                            : lang === 'vi'
                              ? 'Chờ thanh toán'
                              : 'Pending'}
                        </div>
                      </div>
                      <span className="font-mono font-semibold text-slate-900 tabular-nums shrink-0">
                        {formatCurrency(st.amount, workspace.base_currency)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </div>

        {/* RIGHT COLUMN: Edit Form / Payout VietQR + Lifecycle & Privacy Controls */}
        <div className={`lg:col-span-4 space-y-5 ${editing ? 'order-first lg:order-none' : ''}`}>
          {editing ? (
            <form
              ref={editFormRef}
              onSubmit={handleSaveProfile}
              className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3.5 scroll-mt-16"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900">
                  {lang === 'vi' ? 'Chỉnh sửa hồ sơ thành viên' : 'Edit Member Profile'}
                </h3>
                <button
                  type="button"
                  onClick={() => setEditing(false)}
                  className="text-slate-400 hover:text-slate-700"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-600">
                  {lang === 'vi' ? 'Tên hiển thị' : 'Display Name'}
                </label>
                <input
                  type="text"
                  required
                  maxLength={120}
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full h-10 rounded-xl border border-slate-200 px-3 text-xs text-slate-900"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-600">
                    {lang === 'vi' ? 'Vai trò' : 'Role'}
                  </label>
                  <AppSelect
                    value={editRole}
                    disabled={member.base_role === 'OWNER'}
                    onChange={(val) => setEditRole(val as BaseRole)}
                    className="w-full"
                    options={[
                      ...(member.base_role === 'OWNER' ? [{ value: 'OWNER', label: t.roles.OWNER }] : []),
                      { value: 'ADMIN', label: t.roles.ADMIN },
                      { value: 'APPROVER', label: t.roles.APPROVER },
                      { value: 'MEMBER', label: t.roles.MEMBER },
                      { value: 'VIEWER', label: t.roles.VIEWER },
                    ]}
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-600">
                    {lang === 'vi' ? 'Số suất chia' : 'Shares'}
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    min="0.5"
                    max="100"
                    value={editWeight}
                    onChange={(e) => setEditWeight(e.target.value)}
                    className="w-full h-10 rounded-xl border border-slate-200 px-3 text-xs font-mono"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-600">
                  {lang === 'vi' ? 'Người bảo lãnh' : 'Sponsor'}
                </label>
                <AppSelect
                  value={editSponsorId}
                  onChange={setEditSponsorId}
                  className="w-full"
                  options={[
                    { value: '', label: lang === 'vi' ? 'Không bảo lãnh' : 'No sponsor' },
                    ...activeRealMembers.map((r) => ({ value: r.id, label: r.display_name })),
                  ]}
                />
              </div>

              {subGroups.length > 0 && (
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-600">
                    {lang === 'vi' ? 'Nhóm tham gia' : 'Joined groups'}
                  </label>
                  <SubGroupMultiSelect
                    subGroups={subGroups}
                    selectedIds={editSubGroupIds}
                    onChange={setEditSubGroupIds}
                    lang={lang}
                    className="h-10 sm:h-10"
                  />
                </div>
              )}

              <div className="pt-2 border-t border-slate-100 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-slate-800">
                    {lang === 'vi' ? 'Tài khoản nhận tiền (VietQR)' : 'Payout Account (VietQR)'}
                  </div>
                  <button
                    type="button"
                    onClick={() => setBankQrOpen(true)}
                    className="min-h-[38px] px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <QrCode className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    <span className="sm:hidden">{lang === 'vi' ? 'Quét QR' : 'Scan QR'}</span>
                    <span className="hidden sm:inline">{lang === 'vi' ? 'Quét QR điền nhanh' : 'Scan Bank QR'}</span>
                  </button>
                </div>
                <AppSelect
                  value={editBankBin}
                  onChange={setEditBankBin}
                  searchable
                  className="w-full"
                  options={VIETNAM_BANKS.map((b) => ({
                    value: b.bin,
                    label: `${b.shortName} — ${b.name}`,
                  }))}
                />
                <input
                  type="text"
                  maxLength={32}
                  value={editAccountNo}
                  onChange={(e) => setEditAccountNo(e.target.value)}
                  placeholder={lang === 'vi' ? 'Số tài khoản ngân hàng' : 'Account number'}
                  className="w-full h-10 rounded-xl border border-slate-200 px-3 text-xs font-mono"
                />
                <input
                  type="text"
                  maxLength={120}
                  value={editAccountName}
                  onChange={(e) => setEditAccountName(e.target.value)}
                  placeholder={lang === 'vi' ? 'Tên chủ tài khoản (không dấu)' : 'Account holder name'}
                  className="w-full h-10 rounded-xl border border-slate-200 px-3 text-xs uppercase"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditing(false)}
                  className="min-h-[38px] px-3 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="min-h-[38px] px-4 rounded-xl bg-brand text-white hover:bg-brand-hover text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{busy ? '...' : lang === 'vi' ? 'Lưu hồ sơ' : 'Save'}</span>
                </button>
              </div>
            </form>
          ) : (
            /* Payout Account & VietQR Card */
            <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900">
                  {lang === 'vi' ? 'Tài khoản nhận tiền (VietQR)' : 'Payout Account (VietQR)'}
                </h3>
                <QrCode className="w-4 h-4 text-slate-400" />
              </div>

              {member.payment_account_no ? (
                <div className="flex flex-col items-center text-center space-y-2 pt-1">
                  {qrUrl && (
                    <div className="relative rounded-xl border border-slate-100 p-1.5 bg-white overflow-hidden">
                      <img
                        src={qrUrl}
                        alt={`VietQR ${member.display_name}`}
                        className={`w-40 h-40 transition-all duration-200 ${
                          privacyActive && !revealQr ? 'blur-md opacity-40 select-none' : ''
                        }`}
                      />
                      {privacyActive && !revealQr && (
                        <button
                          type="button"
                          onClick={() => setRevealQr(true)}
                          className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-white/60 text-slate-900 text-xs font-semibold hover:bg-white/75"
                        >
                          <Eye className="w-4 h-4" />
                          <span>{lang === 'vi' ? 'Hiện QR' : 'Reveal QR'}</span>
                        </button>
                      )}
                      {privacyActive && revealQr && (
                        <button
                          type="button"
                          onClick={() => setRevealQr(false)}
                          className="absolute top-1.5 right-1.5 h-6 px-1.5 rounded-md bg-slate-900/80 text-white text-[11px] font-semibold inline-flex items-center gap-1"
                        >
                          <EyeOff className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  )}
                  <div className="text-xs font-semibold text-slate-900">
                    {bankInfo?.name || member.payment_bank_bin}
                  </div>
                  <div className="text-xs font-mono tabular-nums text-slate-600">
                    {maskBankAccount(member.payment_account_no)}
                    {member.payment_account_name ? ` · ${maskDisplayName(member.payment_account_name)}` : ''}
                  </div>
                </div>
              ) : (
                <p className="text-xs text-slate-500 leading-relaxed">
                  {lang === 'vi'
                    ? 'Thành viên này chưa cập nhật số tài khoản nhận hoàn tiền hoặc quyết toán.'
                    : 'No payout bank account configured for this member yet.'}
                </p>
              )}
            </section>
          )}

          {/* Lifecycle & Privacy Management Card */}
          {canManage && member.base_role !== 'OWNER' && member.status !== 'MERGED' && (
            <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
              <div className="flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-amber-600" />
                <h3 className="text-sm font-bold text-slate-900">
                  {lang === 'vi' ? 'Quản lý trạng thái & Quyền riêng tư' : 'Lifecycle & Privacy'}
                </h3>
              </div>

              {/* 1. Mark Exited / Reactivate (Preserves Real Name!) */}
              {member.status === 'ACTIVE' && (
                <div className="space-y-2 pb-4 border-b border-slate-100">
                  <div className="text-xs font-semibold text-slate-900">
                    {lang === 'vi' ? 'Cho rời nhóm (giữ nguyên tên lịch sử)' : 'Mark as Exited (keep name)'}
                  </div>
                  <p className="text-xs text-slate-500 leading-relaxed">
                    {lang === 'vi'
                      ? 'Khuyên dùng khi thành viên nghỉ tham gia: tên thật vẫn hiển thị rõ trong lịch sử sổ thu chi để đối chiếu, chỉ ẩn khỏi các khoản chia mới và có thể kích hoạt lại.'
                      : 'Recommended when leaving: keeps their real name readable in past transactions, hides them from new splits, and can be reactivated anytime.'}
                  </p>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleToggleExit('EXITED')}
                    className="min-h-[38px] px-3.5 rounded-xl border border-amber-200 bg-amber-50 text-amber-900 text-xs font-semibold hover:bg-amber-100 inline-flex items-center gap-1.5"
                  >
                    <UserMinus className="w-3.5 h-3.5" />
                    <span>{lang === 'vi' ? 'Đánh dấu đã rời nhóm' : 'Mark as Exited'}</span>
                  </button>
                </div>
              )}

              {member.status === 'EXITED' && (
                <div className="space-y-2 pb-4 border-b border-slate-100">
                  <div className="text-xs font-semibold text-slate-900">
                    {lang === 'vi' ? 'Thành viên đang ở trạng thái Đã rời nhóm' : 'Member is currently Exited'}
                  </div>
                  <p className="text-xs text-slate-500 leading-relaxed">
                    {lang === 'vi'
                      ? 'Tên của thành viên vẫn được giữ nguyên trong sổ lịch sử. Bạn có thể kích hoạt lại nếu họ quay trở lại nhóm.'
                      : 'Their name remains visible in past records. Reactivate if they rejoin.'}
                  </p>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleToggleExit('ACTIVE')}
                    className="min-h-[38px] px-3.5 rounded-xl bg-brand text-white text-xs font-semibold hover:bg-brand-hover inline-flex items-center gap-1.5"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>{lang === 'vi' ? 'Kích hoạt lại thành viên' : 'Reactivate Member'}</span>
                  </button>
                </div>
              )}

              {/* 2. Permanent Privacy Anonymization (Unique Code #XXXX) */}
              {member.status !== 'ANONYMIZED' && (
                <div className="space-y-2 pb-4 border-b border-slate-100">
                  <div className="text-xs font-semibold text-slate-900">
                    {lang === 'vi' ? 'Ẩn danh quyền riêng tư (không thể hoàn tác)' : 'Privacy Anonymization (irreversible)'}
                  </div>
                  <p className="text-xs text-slate-500 leading-relaxed">
                    {lang === 'vi'
                      ? `Chỉ dùng khi thành viên yêu cầu xóa tên thật & số tài khoản. Hệ thống sẽ đổi thành "${previewAnonCode}" để vẫn phân biệt được giữa các cựu thành viên khi kiểm tra lịch sử.`
                      : `Use only when personal data removal is requested. Name will become "${previewAnonCode}" so distinct former members remain distinguishable in ledger history.`}
                  </p>
                  {!confirmAnonymize ? (
                    <button
                      type="button"
                      onClick={() => setConfirmAnonymize(true)}
                      className="min-h-[38px] px-3.5 rounded-xl border border-red-200 text-red-700 text-xs font-semibold hover:bg-red-50"
                    >
                      {lang === 'vi' ? `Ẩn danh thành ${previewAnonCode}` : `Anonymize as ${previewAnonCode}`}
                    </button>
                  ) : (
                    <div className="space-y-2 pt-1">
                      <p className="text-xs font-medium text-red-700">
                        {lang === 'vi'
                          ? `Xác nhận xóa tên "${member.display_name}" và đổi thành "${previewAnonCode}"?`
                          : `Confirm scrubbing "${member.display_name}" to "${previewAnonCode}"?`}
                      </p>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={handleAnonymize}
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

              {/* 3. Delete Member (Only if zero ledger history) */}
              <div className="space-y-2">
                <div className="text-xs font-semibold text-slate-900">
                  {lang === 'vi' ? 'Xóa khỏi sổ quỹ' : 'Delete from Workspace'}
                </div>
                {hasAnyLedgerHistory ? (
                  <p className="text-xs text-slate-500">
                    {lang === 'vi'
                      ? 'Thành viên này đã phát sinh lịch sử thu chi nên không thể xóa hẳn khỏi cơ sở dữ liệu.'
                      : 'This member already has ledger history and cannot be permanently deleted.'}
                  </p>
                ) : !confirmDelete ? (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    className="min-h-[38px] px-3.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:text-red-600 hover:border-red-200 inline-flex items-center gap-1.5"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>{lang === 'vi' ? 'Xóa thành viên này' : 'Delete Member'}</span>
                  </button>
                ) : (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleDelete}
                      className="min-h-[36px] px-3 rounded-lg bg-red-600 text-white text-xs font-semibold"
                    >
                      {lang === 'vi' ? 'Xác nhận xóa' : 'Confirm Delete'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      className="min-h-[36px] px-3 rounded-lg border border-slate-200 text-xs text-slate-600"
                    >
                      {t.common.cancel}
                    </button>
                  </div>
                )}
              </div>
            </section>
          )}
        </div>
      </div>

      <QrScannerModal
        open={bankQrOpen}
        onClose={() => setBankQrOpen(false)}
        lang={lang}
        onDecoded={(parsed) => {
          const matchedBank = findBankByBin(parsed.bankBin);
          if (matchedBank) setEditBankBin(matchedBank.bin);
          if (parsed.accountNumber) setEditAccountNo(parsed.accountNumber);
          if (parsed.accountName && !editAccountName.trim()) {
            setEditAccountName(parsed.accountName.toUpperCase());
          }
          onToast(
            lang === 'vi'
              ? `Đã điền ${matchedBank ? matchedBank.name : `BIN ${parsed.bankBin}`} · STK ${parsed.accountNumber}. Kiểm tra và bấm Lưu hồ sơ.`
              : `Filled ${matchedBank ? matchedBank.name : `BIN ${parsed.bankBin}`} · ${parsed.accountNumber}. Review and save.`,
          );
        }}
      />
    </div>
  );
};
