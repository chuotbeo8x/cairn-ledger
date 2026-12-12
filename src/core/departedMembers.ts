import { formatText, translations } from '../i18n/translations.ts';
import type { Cycle, Lang, LedgerTransaction, MemberStatus, WorkspaceMember } from '../types/ledger.ts';
import { askConfirm } from '../components/ConfirmHost.tsx';
import { computeCycleMetrics, formatCurrency, type MemberNetPosition } from './ledgerMath.ts';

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
