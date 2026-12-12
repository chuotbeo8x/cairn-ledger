import React from 'react';
import { AlertTriangle } from 'lucide-react';
import type { Lang, LedgerTransaction } from '../types/ledger.ts';
import { formatCurrency } from '../core/ledgerMath.ts';
import { formatText, useDict } from '../i18n/translations.ts';

const MAX_LISTED = 5;

/**
 * Báo chủ quỹ những giao dịch không được tính vào số dư vì phần chia tiền sai
 * (xem splitIntegrity). Không có giao dịch nào như vậy thì không hiện gì.
 */
export const ExcludedTransactionsNotice: React.FC<{
  transactions: LedgerTransaction[];
  currency: string;
  lang: Lang;
}> = ({ transactions, currency, lang }) => {
  const dict = useDict(lang).splitIntegrity;
  if (transactions.length === 0) return null;
  const listed = transactions.slice(0, MAX_LISTED);
  const hiddenCount = transactions.length - listed.length;
  return (
    <section
      role="alert"
      className="rounded-2xl border border-amber-300 bg-amber-50 text-amber-900 px-4 py-3 space-y-1.5"
    >
      <p className="flex items-center gap-2 text-sm font-semibold">
        <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
        {formatText(dict.bannerTitle, { count: transactions.length })}
      </p>
      <p className="text-xs leading-relaxed">{dict.bannerBody}</p>
      <ul className="text-xs font-mono space-y-0.5">
        {listed.map((tx) => (
          <li key={tx.id} className="break-words">
            {formatText(dict.itemLine, {
              seq: tx.server_seq,
              title: typeof tx.title === 'string' ? tx.title : '',
              amount:
                typeof tx.base_amount === 'number' && Number.isFinite(tx.base_amount)
                  ? formatCurrency(tx.base_amount, currency)
                  : '?',
            })}
          </li>
        ))}
        {hiddenCount > 0 && <li>{formatText(dict.more, { count: hiddenCount })}</li>}
      </ul>
    </section>
  );
};
