import { translations } from '../i18n/translations.ts';
import type { Lang, RolloverMode, WorkspaceMode } from '../types/ledger.ts';
import { formatCurrency, type CycleLedgerMetrics, type MemberNetPosition } from './ledgerMath.ts';

/**
 * Lý do không cho chuyển kỳ, để không có khoản tiền nào bị mất khỏi sổ khi sang kỳ mới:
 * - quỹ chung đang âm (trước đây bị làm tròn về 0),
 * - người rời quỹ còn được nhận lại tiền (người còn nợ đã có sổ nợ quá hạn),
 * - cách chuyển kỳ đang chọn bỏ qua số dư của người ở lại.
 */
export type RolloverBlocker =
  | { kind: 'NEGATIVE_POOL'; amount: number }
  | { kind: 'EXITING_CREDIT'; members: MemberNetPosition[] }
  | { kind: 'DROPPED_BALANCES'; members: MemberNetPosition[] };

export function willCarryMemberBalance(
  pos: MemberNetPosition,
  rolloverMode: RolloverMode,
  isExiting: boolean,
): boolean {
  if (isExiting || pos.net_position === 0) return false;
  if (rolloverMode === 'FULL_ROLLOVER') return true;
  if (rolloverMode === 'PARTIAL_ROLLOVER') return pos.member_kind === 'REAL';
  return false;
}

export function findRolloverBlockers(params: {
  metrics: Pick<CycleLedgerMetrics, 'pool_balance' | 'member_positions'>;
  rolloverMode: RolloverMode;
  exitingMemberIds: string[];
  workspaceMode: WorkspaceMode;
}): RolloverBlocker[] {
  const blockers: RolloverBlocker[] = [];
  if (params.metrics.pool_balance < 0) {
    blockers.push({ kind: 'NEGATIVE_POOL', amount: params.metrics.pool_balance });
  }
  // Quỹ cá nhân chỉ có một người, số dư thành viên không mang nghĩa nợ/có giữa các người.
  if (params.workspaceMode === 'PERSONAL') return blockers;

  const exiting = new Set(params.exitingMemberIds);
  const exitingCredit: MemberNetPosition[] = [];
  const dropped: MemberNetPosition[] = [];
  for (const pos of params.metrics.member_positions) {
    const isExiting = exiting.has(pos.member_id);
    if (isExiting) {
      if (pos.net_position > 0) exitingCredit.push(pos);
      continue;
    }
    if (pos.net_position !== 0 && !willCarryMemberBalance(pos, params.rolloverMode, false)) {
      dropped.push(pos);
    }
  }
  if (exitingCredit.length > 0) blockers.push({ kind: 'EXITING_CREDIT', members: exitingCredit });
  if (dropped.length > 0) blockers.push({ kind: 'DROPPED_BALANCES', members: dropped });
  return blockers;
}

function listMembers(members: MemberNetPosition[], currency: string): string {
  return members
    .map((m) => `${m.display_name} (${formatCurrency(m.net_position, currency, true, { bypassPrivacy: true })})`)
    .join(', ');
}

export function describeRolloverBlocker(blocker: RolloverBlocker, lang: Lang, currency: string): string {
  const dict = translations[lang].rolloverBlock;
  switch (blocker.kind) {
    case 'NEGATIVE_POOL':
      return dict.negativePool.replace(
        '{amount}',
        formatCurrency(Math.abs(blocker.amount), currency, false, { bypassPrivacy: true }),
      );
    case 'EXITING_CREDIT':
      return dict.exitingCredit.replace('{names}', listMembers(blocker.members, currency));
    case 'DROPPED_BALANCES':
      return dict.droppedBalances.replace('{names}', listMembers(blocker.members, currency));
  }
}
