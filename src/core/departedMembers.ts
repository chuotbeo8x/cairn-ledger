import { formatText, translations } from '../i18n/translations.ts';
import type { Cycle, Lang, LedgerTransaction, MemberStatus, Workspace, WorkspaceMember } from '../types/ledger.ts';
import { askConfirm } from '../components/ConfirmHost.tsx';
import { fetchWorkspaceInvite, rotateWorkspaceJoinToken } from '../services/ledger/offlineAndSharingService.ts';
import { computeCycleMetrics, formatCurrency, getEffectiveWorkspaceRole, type MemberNetPosition } from './ledgerMath.ts';

/** Người đã rời quỹ: tự rời hoặc đã ẩn danh. Người đã gộp thì số được tính vào người nhận gộp. */
export function isDepartedStatus(status: MemberStatus | undefined): boolean {
  return status === 'EXITED' || status === 'ANONYMIZED';
}

/**
 * Chia bảng công nợ thành hai nhóm: người còn trong quỹ, và người đã rời nhưng vẫn còn số dư.
 * Người đã rời mà số đã về 0 thì không hiện nữa, vì không còn gì phải trả hay nhận.
 */
export function splitPositionsByStanding(
  positions: MemberNetPosition[],
  members: WorkspaceMember[],
): { current: MemberNetPosition[]; departed: MemberNetPosition[] } {
  const statusById = new Map(members.map((m) => [m.id, m.status]));
  const current: MemberNetPosition[] = [];
  const departed: MemberNetPosition[] = [];
  for (const pos of positions) {
    if (!isDepartedStatus(statusById.get(pos.member_id))) {
      current.push(pos);
    } else if (pos.net_position !== 0) {
      departed.push(pos);
    }
  }
  return { current, departed };
}

/** Mã những người đã rời mà còn số dư, để chọn sẵn ở bước "rời nhóm" khi đóng kỳ. */
export function departedWithBalanceIds(
  positions: MemberNetPosition[],
  members: WorkspaceMember[],
): string[] {
  return splitPositionsByStanding(positions, members).departed.map((p) => p.member_id);
}

/**
 * Hỏi lại trước khi cho một người rời quỹ mà họ còn nợ hoặc còn được hoàn trong kỳ đang mở.
 * Trả về true nếu được phép tiếp tục (số dư bằng 0 thì không hỏi).
 */
export async function confirmMemberExit(params: {
  member: WorkspaceMember;
  cycle: Cycle | undefined;
  members: WorkspaceMember[];
  transactions: LedgerTransaction[];
  currency: string;
  lang: Lang;
}): Promise<boolean> {
  if (!params.cycle) return true;
  const metrics = computeCycleMetrics(params.cycle, params.members, params.transactions);
  const net = metrics.member_positions.find((p) => p.member_id === params.member.id)?.net_position ?? 0;
  if (net === 0) return true;
  const dict = translations[params.lang].memberExit;
  const message = formatText(net < 0 ? dict.confirmOwes : dict.confirmOwed, {
    name: params.member.display_name,
    amount: formatCurrency(Math.abs(net), params.currency, false, { bypassPrivacy: true }),
  });
  return askConfirm({ message, lang: params.lang, confirmLabel: dict.confirmAction });
}

export function isQrJoinedMember(member: Pick<WorkspaceMember, 'id'>): boolean {
  return member.id.startsWith('mem_join_');
}

/**
 * When a member who joined via QR leaves or is removed, asks the fund Owner/Admin
 * if they want to rotate the invite QR code so the old code immediately stops working.
 */
export async function maybeRotateQrAfterMemberExit(params: {
  workspace: Workspace;
  exitedMember: WorkspaceMember;
  actorMember: WorkspaceMember;
  members: WorkspaceMember[];
  lang: Lang;
  onToast?: (msg: string) => void;
}): Promise<boolean> {
  const { workspace, exitedMember, actorMember, members, lang, onToast } = params;
  if (!isQrJoinedMember(exitedMember)) return false;
  if (!workspace.join_token || workspace.archived || workspace.mode === 'PERSONAL') return false;
  if (exitedMember.id === actorMember.id) return false;
  const actorRole = getEffectiveWorkspaceRole(workspace, actorMember);
  if (actorRole !== 'OWNER' && actorRole !== 'ADMIN') return false;

  const dict = translations[lang].memberExit;
  const confirmed = await askConfirm({
    message: formatText(dict.rotateQrConfirm, { name: exitedMember.display_name }),
    lang,
    confirmLabel: dict.rotateQrAction,
  });
  if (!confirmed) return false;

  try {
    const oldInvite = await fetchWorkspaceInvite(workspace.join_token).catch(() => null);
    const defaultRole = oldInvite?.default_role === 'VIEWER' ? 'VIEWER' : 'MEMBER';
    const remainingCount = Math.max(
      1,
      members.filter((m) => m.id !== exitedMember.id && m.status !== 'MERGED' && m.status !== 'EXITED').length,
    );
    await rotateWorkspaceJoinToken({
      workspace,
      oldToken: workspace.join_token,
      defaultRole,
      activeMemberCount: remainingCount,
      actor: actorMember,
    });
    onToast?.(dict.rotateQrDone);
    return true;
  } catch (err) {
    onToast?.(formatText(dict.rotateQrFailed, { msg: (err as Error).message }));
    return false;
  }
}
