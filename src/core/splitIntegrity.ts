import type { LedgerTransaction, TransactionSplit } from '../types/ledger.ts';

/** Mỗi giao dịch chia cho tối đa 50 người (khớp luật Firestore). */
export const MAX_SPLITS_PER_TRANSACTION = 50;

/**
 * Vấn đề của các dòng chia tiền:
 * - TOO_MANY: quá 50 dòng.
 * - BAD_SHAPE: một dòng không đúng dạng (thiếu người, số tiền không phải số).
 * - NEGATIVE: số âm ở giao dịch không phải chuyển số dư kỳ trước.
 * - OVER_ALLOCATED: tổng các dòng chia lớn hơn số tiền giao dịch quá mức làm tròn cho phép.
 */
export type SplitProblem = 'TOO_MANY' | 'BAD_SHAPE' | 'NEGATIVE' | 'OVER_ALLOCATED';

function isWellShapedSplit(value: unknown): value is TransactionSplit {
  if (typeof value !== 'object' || value === null) return false;
  const sp = value as Record<string, unknown>;
  return (
    typeof sp.member_id === 'string' &&
    sp.member_id.length > 0 &&
    typeof sp.amount === 'number' &&
    Number.isFinite(sp.amount) &&
    (sp.weight === undefined || (typeof sp.weight === 'number' && Number.isFinite(sp.weight)))
  );
}

/**
 * Kiểm tra dạng của các dòng chia. Dùng chung cho lúc ghi (chặn) và lúc tính số dư (bỏ qua giao dịch sai),
 * vì luật Firestore chỉ kiểm được vài dòng đầu và cuối.
 */
export function findSplitShapeProblem(splits: unknown, transferTag?: string): SplitProblem | null {
  if (!Array.isArray(splits)) return 'BAD_SHAPE';
  if (splits.length > MAX_SPLITS_PER_TRANSACTION) return 'TOO_MANY';
  for (const sp of splits) {
    if (!isWellShapedSplit(sp)) return 'BAD_SHAPE';
    if (transferTag !== 'CARRY_OVER_IN' && Math.round(sp.amount) < 0) return 'NEGATIVE';
  }
  return null;
}

/**
 * Tổng các dòng chia được phép vượt số tiền tối đa (số dòng) đồng: dữ liệu cũ chia đều theo cách làm tròn lên.
 * Chuyển số dư kỳ trước (CARRY_OVER_IN) không theo tổng này.
 */
export function isSplitSumWithinAmount(baseAmount: number, splits: TransactionSplit[], transferTag?: string): boolean {
  if (splits.length === 0 || transferTag === 'CARRY_OVER_IN') return true;
  const sum = splits.reduce((acc, s) => acc + Math.round(s.amount), 0);
  return sum <= baseAmount + splits.length;
}

/**
 * Giao dịch có được tính vào số dư không. Giao dịch do app ghi luôn đạt; giao dịch không đạt chỉ có thể
 * đến từ dữ liệu ai đó gửi thẳng lên ngoài app, nên bỏ qua để không làm sai số dư của cả quỹ.
 */
export function isCountableTransaction(tx: LedgerTransaction): boolean {
  if (typeof tx.base_amount !== 'number' || !Number.isFinite(tx.base_amount) || tx.base_amount < 0) return false;
  if (findSplitShapeProblem(tx.splits, tx.transfer_tag) !== null) return false;
  return isSplitSumWithinAmount(Math.round(tx.base_amount), tx.splits, tx.transfer_tag);
}

/** Tách giao dịch thành phần được tính và phần bị bỏ qua (để báo cho chủ quỹ). */
export function partitionCountableTransactions(transactions: LedgerTransaction[]): {
  countable: LedgerTransaction[];
  excluded: LedgerTransaction[];
} {
  const countable: LedgerTransaction[] = [];
  const excluded: LedgerTransaction[] = [];
  for (const tx of transactions) {
    if (isCountableTransaction(tx)) {
      countable.push(tx);
    } else {
      excluded.push(tx);
    }
  }
  return { countable, excluded };
}
