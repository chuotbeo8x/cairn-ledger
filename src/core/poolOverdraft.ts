import { formatText, translations } from '../i18n/translations.ts';
import { SYSTEM_POOL_ID } from '../types/ledger.ts';
import type { Cycle, Lang, LedgerTransaction, TxType, WorkspaceMember } from '../types/ledger.ts';
import { askConfirm } from '../components/ConfirmHost.tsx';
import { computeCycleMetrics, formatCurrency } from './ledgerMath.ts';

/** Khoản lấy tiền ra khỏi Quỹ chung: chi do quỹ trả, hoặc tạm ứng từ quỹ. */
export function takesMoneyFromPool(txType: TxType, payerMemberId: string): boolean {
  if (txType === 'ADVANCE') return true;
  return txType === 'EXPENSE' && payerMemberId === SYSTEM_POOL_ID;
}

/**
 * Số tiền Quỹ chung sẽ bị âm nếu ghi khoản này (0 nếu quỹ vẫn đủ).
 * Chỉ để hỏi lại: việc ghi vẫn được phép, vì có lúc quỹ tạm âm rồi thu bù sau.
 */
export function poolShortfallAfter(params: {
  cycle: Cycle | undefined;
  members: WorkspaceMember[];
  transactions: LedgerTransaction[];
  txType: TxType;
  payerMemberId: string;
  amount: number;
}): { balance: number; shortfall: number } {
  if (!params.cycle || !takesMoneyFromPool(params.txType, params.payerMemberId)) {
    return { balance: 0, shortfall: 0 };
  }
  const balance = computeCycleMetrics(params.cycle, params.members, params.transactions).pool_balance;
  const after = balance - Math.max(0, Math.round(params.amount));
  return { balance, shortfall: after < 0 ? -after : 0 };
}

/** Hỏi lại khi khoản chi làm Quỹ chung âm. Trả về true nếu được ghi tiếp (quỹ đủ thì không hỏi). */
export async function confirmPoolOverdraft(params: {
  cycle: Cycle | undefined;
  members: WorkspaceMember[];
  transactions: LedgerTransaction[];
  txType: TxType;
  payerMemberId: string;
  amount: number;
  currency: string;
  lang: Lang;
}): Promise<boolean> {
  const { balance, shortfall } = poolShortfallAfter(params);
  if (shortfall === 0) return true;
  const dict = translations[params.lang].poolOverdraft;
  const money = (value: number) => formatCurrency(value, params.currency, false, { bypassPrivacy: true });
  const message = formatText(dict.confirm, {
    balance: money(balance),
    amount: money(params.amount),
    shortfall: money(shortfall),
  });
  return askConfirm({ message, lang: params.lang, confirmLabel: dict.confirmAction });
}
