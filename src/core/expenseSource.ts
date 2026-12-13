import { SYSTEM_POOL_ID } from '../types/ledger.ts';
import type { Cycle, SettlementMode, Workspace } from '../types/ledger.ts';

/**
 * Cơ chế quyết toán đang áp dụng cho kỳ. Chỉ quỹ Nhóm được chọn cơ chế;
 * quỹ Tổ chức và Cá nhân luôn đi qua Quỹ chung.
 */
export function getEffectiveSettlementMode(
  workspace: Pick<Workspace, 'mode' | 'default_settlement_mode'>,
  cycle: Pick<Cycle, 'settlement_mode'> | undefined,
): SettlementMode {
  if (workspace.mode !== 'GROUP') return 'POOL_ONLY';
  return cycle?.settlement_mode || workspace.default_settlement_mode || 'POOL_ONLY';
}

export interface ExpenseSourcePolicy {
  /** Có cho chọn Quỹ chung làm nguồn chi không. */
  showPool: boolean;
  /** Nguồn chi mặc định cho khoản chi mới (SYSTEM_POOL_ID hoặc mã thành viên). */
  defaultPayerId: string;
  /** Thành viên trả thay quỹ và được quỹ hoàn lại khi chốt kỳ. */
  memberIsReimbursed: boolean;
}

/**
 * Nguồn chi nào được hiện và mặc định là gì, theo cơ chế quyết toán của quỹ.
 * Mọi chỗ ghi khoản chi (form đầy đủ, Ghi nhanh, chi định kỳ, bản nháp trợ lý) dùng chung hàm này.
 *
 * - Qua Quỹ chung: mặc định Quỹ chung; thành viên trả thì là chi hộ, quỹ hoàn lại.
 * - P2P: mặc định người đang ghi; Quỹ chung chỉ hiện khi quỹ còn tiền.
 * - Kết hợp: hiện cả hai; mặc định Quỹ chung nếu quỹ còn tiền, không thì người đang ghi.
 *
 * `keepPayerId` là nguồn chi đang có (khi sửa khoản cũ): luôn được giữ trong danh sách.
 */
export function getExpenseSourcePolicy(params: {
  settlementMode: SettlementMode;
  poolBalance: number;
  recorderId: string;
  keepPayerId?: string;
}): ExpenseSourcePolicy {
  const poolHasMoney = params.poolBalance > 0;
  const recorder = params.recorderId || SYSTEM_POOL_ID;
  const keepsPool = params.keepPayerId === SYSTEM_POOL_ID;

  switch (params.settlementMode) {
    case 'P2P_ONLY': {
      const showPool = poolHasMoney || keepsPool || !params.recorderId;
      return { showPool, defaultPayerId: recorder, memberIsReimbursed: false };
    }
    case 'HYBRID':
      return {
        showPool: true,
        defaultPayerId: poolHasMoney ? SYSTEM_POOL_ID : recorder,
        memberIsReimbursed: false,
      };
    case 'POOL_ONLY':
    default:
      return { showPool: true, defaultPayerId: SYSTEM_POOL_ID, memberIsReimbursed: true };
  }
}

/** Đổi nguồn chi về mặc định nếu nguồn đang chọn không còn được phép (ví dụ Quỹ chung ở quỹ P2P hết tiền). */
export function coerceExpensePayer(payerId: string, policy: ExpenseSourcePolicy): string {
  if (!payerId) return policy.defaultPayerId;
  if (payerId === SYSTEM_POOL_ID && !policy.showPool) return policy.defaultPayerId;
  return payerId;
}

/**
 * Nguồn chi mặc định cho quy tắc chi cố định định kỳ. Không dựa vào số dư hôm nay vì quy tắc chạy về sau:
 * quỹ P2P thì người tạo quy tắc trả, các cơ chế khác thì Quỹ chung trả.
 */
export function getRecurringExpensePayerId(settlementMode: SettlementMode, creatorId: string): string {
  return settlementMode === 'P2P_ONLY' && creatorId ? creatorId : SYSTEM_POOL_ID;
}

/**
 * Kỳ đang theo P2P mà Quỹ chung đang âm: các khoản chi ghi từ Quỹ chung nhiều hơn số tiền quỹ có.
 * Trả về số tiền âm (số dương) để nhắc người dùng đổi nguồn chi các khoản đó; 0 nếu không sao.
 */
export function p2pPoolDeficit(settlementMode: SettlementMode, poolBalance: number): number {
  return settlementMode === 'P2P_ONLY' && poolBalance < 0 ? -poolBalance : 0;
}

const SETTLEMENT_MODE_ORDER: readonly SettlementMode[] = ['POOL_ONLY', 'P2P_ONLY', 'HYBRID'];

/** Lựa chọn cơ chế quyết toán cho ô chọn. `poolOnly` = chỉ cho Qua Quỹ chung (quỹ Tổ chức). */
export function getSettlementModeOptions(
  labels: Record<SettlementMode, string>,
  poolOnly = false,
): { value: SettlementMode; label: string }[] {
  const modes = poolOnly ? (['POOL_ONLY'] as const) : SETTLEMENT_MODE_ORDER;
  return modes.map((value) => ({ value, label: labels[value] }));
}
