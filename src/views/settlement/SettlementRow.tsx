import React from 'react';
import { ArrowDownLeft, ArrowLeftRight, ArrowRight, ArrowUpRight } from 'lucide-react';
import { Lang } from '../../types/ledger.ts';
import { formatCurrency } from '../../core/ledgerMath.ts';

export type SettlementDirection = 'TO_POOL' | 'FROM_POOL' | 'P2P';

export interface SettlementRowProps {
  from: string;
  to: string;
  direction: SettlementDirection;
  amount: number;
  currency: string;
  lang: Lang;
  paid?: boolean;
  rolledOver?: boolean;
  preview?: boolean;
  meta?: string;
  actions?: React.ReactNode;
}

export const SettlementRow: React.FC<SettlementRowProps> = ({
  from,
  to,
  direction,
  amount,
  currency,
  lang,
  paid,
  rolledOver,
  preview,
  meta,
  actions,
}) => {
  const rowTone =
    direction === 'TO_POOL'
      ? 'border-l-[3px] border-l-emerald-500 bg-white hover:bg-emerald-50/25'
      : direction === 'FROM_POOL'
        ? 'border-l-[3px] border-l-amber-500 bg-white hover:bg-amber-50/25'
        : 'border-l-[3px] border-l-sky-500 bg-white hover:bg-sky-50/25';

  const iconTone =
    direction === 'TO_POOL'
      ? 'bg-emerald-50 border-emerald-200/80 text-emerald-700'
      : direction === 'FROM_POOL'
        ? 'bg-amber-50 border-amber-200/80 text-amber-700'
        : 'bg-sky-50 border-sky-200/80 text-brand';

  const arrowTone =
    direction === 'TO_POOL'
      ? 'text-emerald-600'
      : direction === 'FROM_POOL'
        ? 'text-amber-600'
        : 'text-sky-600';

  const amountTone =
    direction === 'TO_POOL'
      ? 'text-emerald-700'
      : direction === 'FROM_POOL'
        ? 'text-amber-700'
        : 'text-brand';

  const directionLabel =
    direction === 'TO_POOL'
      ? lang === 'vi'
        ? 'Thu về quỹ'
        : 'To Pool'
      : direction === 'FROM_POOL'
        ? lang === 'vi'
          ? 'Quỹ hoàn trả'
          : 'Payout'
        : lang === 'vi'
          ? 'Trực tiếp'
          : 'Direct';

  const renderStatusText = (displayClass: string) => {
    if (preview) return null;
    if (paid) {
      return (
        <span className={`${displayClass} items-center gap-1 text-emerald-700 text-[11px] font-semibold shrink-0`}>
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
          {lang === 'vi' ? 'Đã trả' : 'Paid'}
        </span>
      );
    }
    if (rolledOver) {
      return (
        <span className={`${displayClass} items-center gap-1 text-sky-700 text-[11px] font-semibold shrink-0`}>
          <span className="w-1.5 h-1.5 rounded-full bg-sky-500" />
          {lang === 'vi' ? 'Kết chuyển' : 'Carried'}
        </span>
      );
    }
    return (
      <span className={`${displayClass} items-center gap-1 text-amber-700 text-[11px] font-semibold shrink-0`}>
        <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
        {lang === 'vi' ? 'Chờ trả' : 'Pending'}
      </span>
    );
  };

  const directionIcon =
    direction === 'TO_POOL' ? (
      <ArrowDownLeft className="w-4 h-4" />
    ) : direction === 'FROM_POOL' ? (
      <ArrowUpRight className="w-4 h-4" />
    ) : (
      <ArrowLeftRight className="w-4 h-4" />
    );

  return (
    <div className={`px-3.5 py-3 sm:py-2.5 flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-3 transition-colors ${rowTone}`}>
      {/* Mobile Header Row: Icon + subtle label + status dot | Amount */}
      <div className="flex sm:hidden items-center justify-between gap-2 w-full">
        <div className="flex items-center gap-2 min-w-0">
          <span className={`w-7 h-7 rounded-lg border flex items-center justify-center shrink-0 ${iconTone}`}>
            {directionIcon}
          </span>
          <span className={`text-xs font-semibold ${amountTone}`}>{directionLabel}</span>
          {renderStatusText('inline-flex')}
        </div>
        <div className={`text-sm font-bold font-mono tabular-nums shrink-0 ${amountTone}`}>
          {formatCurrency(amount, currency)}
        </div>
      </div>

      {/* Desktop Icon + Main Text Content (Full-width on mobile, zero text cutoff) */}
      <div className="flex items-center gap-3 min-w-0 flex-1">
        <span className={`hidden sm:flex w-8 h-8 rounded-xl border items-center justify-center shrink-0 ${iconTone}`}>
          {directionIcon}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5 text-sm font-semibold text-slate-900 min-w-0 leading-snug">
            <span className="break-words">{from}</span>
            <ArrowRight className={`w-3.5 h-3.5 shrink-0 ${arrowTone}`} />
            <span className="break-words">{to}</span>
            {renderStatusText('hidden sm:inline-flex ml-1')}
          </div>
          {meta && <div className="text-[11px] text-slate-500 leading-relaxed break-words mt-0.5">{meta}</div>}
        </div>
      </div>

      {/* Desktop Amount + Actions */}
      <div className="hidden sm:flex items-center gap-2 shrink-0 ml-auto">
        <div className={`text-sm font-bold font-mono tabular-nums ${amountTone}`}>
          {formatCurrency(amount, currency)}
        </div>
        {actions && <div className="flex items-center gap-1.5 shrink-0">{actions}</div>}
      </div>

      {/* Mobile Actions Row */}
      {actions && (
        <div className="flex sm:hidden flex-wrap items-center justify-end gap-1.5 w-full pt-1 border-t border-slate-200/50">
          {actions}
        </div>
      )}
    </div>
  );
};
