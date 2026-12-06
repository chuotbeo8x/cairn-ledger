import React, { useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import {
  Lang,
  SplitMode,
  SYSTEM_POOL_ID,
  TransactionSplit,
  TxType,
  WorkspaceMember,
} from '../../types/ledger.ts';
import { formatCurrency, getMemberSubGroupIds } from '../../core/ledgerMath.ts';

export interface MemberSplitGridProps {
  txType: TxType;
  lang: Lang;
  baseCurrency: string;
  baseAmount?: number;
  activeMembers: WorkspaceMember[];
  splitMode: SplitMode;
  onChangeSplitMode: (mode: SplitMode) => void;
  selectedBeneficiaries: string[];
  onChangeSelectedBeneficiaries: (ids: string[]) => void;
  onToggleBeneficiary: (id: string) => void;
  onQuickSelectGroup: (groupMemberIds: string[]) => void;
  subGroupBuckets: Array<{ id: string; name: string; memberIds: string[] }>;
  subGroupNameById: Map<string, string>;
  weightMap: Record<string, string>;
  onChangeWeightMap: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  exactMap: Record<string, number>;
  onChangeExactMap: React.Dispatch<React.SetStateAction<Record<string, number>>>;
  pctMap: Record<string, number>;
  onChangePctMap: React.Dispatch<React.SetStateAction<Record<string, number>>>;
  splitPreview: {
    splits: TransactionSplit[];
    remainderAssignedTo: string | null;
    remainderAmount: number;
    error: string | null;
  };
  memberName: (id: string) => string;
}

export const MemberSplitGrid: React.FC<MemberSplitGridProps> = ({
  txType,
  lang,
  baseCurrency,
  baseAmount = 0,
  activeMembers,
  splitMode,
  onChangeSplitMode,
  selectedBeneficiaries,
  onChangeSelectedBeneficiaries,
  onToggleBeneficiary,
  onQuickSelectGroup,
  subGroupBuckets,
  subGroupNameById,
  weightMap,
  onChangeWeightMap,
  exactMap,
  onChangeExactMap,
  pctMap,
  onChangePctMap,
  splitPreview,
  memberName,
}) => {
  const isAllSelected =
    activeMembers.length > 0 && selectedBeneficiaries.length === activeMembers.length;
  const shouldCollapseLargeEqual =
    activeMembers.length > 6 && splitMode === 'EQUAL' && isAllSelected && txType !== 'ADVANCE';
  const [largeEqualExpanded, setLargeEqualExpanded] = useState(false);

  const exactAssignedSum = selectedBeneficiaries.reduce(
    (sum, id) => sum + Math.max(0, Math.round(exactMap[id] ?? 0)),
    0,
  );
  const exactRemaining = Math.round(baseAmount) - exactAssignedSum;

  const pctAssignedSum =
    Math.round(
      selectedBeneficiaries.reduce((sum, id) => sum + Math.max(0, Number(pctMap[id] ?? 0)), 0) * 100,
    ) / 100;
  const pctRemaining = Math.round((100 - pctAssignedSum) * 100) / 100;

  const handleAutoFillExactRemainder = () => {
    if (selectedBeneficiaries.length === 0 || baseAmount <= 0 || exactRemaining === 0) return;
    const targetId =
      selectedBeneficiaries.find((id) => (exactMap[id] ?? 0) === 0) ||
      selectedBeneficiaries[selectedBeneficiaries.length - 1];
    const nextVal = Math.max(0, Math.round((exactMap[targetId] ?? 0) + exactRemaining));
    onChangeExactMap((prev) => ({ ...prev, [targetId]: nextVal }));
  };

  const handleAutoFillPctRemainder = () => {
    if (selectedBeneficiaries.length === 0 || pctRemaining === 0) return;
    const targetId =
      selectedBeneficiaries.find((id) => (pctMap[id] ?? 0) === 0) ||
      selectedBeneficiaries[selectedBeneficiaries.length - 1];
    const nextVal = Math.max(0, Math.round(((pctMap[targetId] ?? 0) + pctRemaining) * 100) / 100);
    onChangePctMap((prev) => ({ ...prev, [targetId]: nextVal }));
  };

  return (
    <div className="border border-slate-200 rounded-xl p-3.5 space-y-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <span className="text-xs font-semibold text-slate-900">
          {txType === 'ADVANCE'
            ? lang === 'vi'
              ? 'Nhân viên nhận tạm ứng'
              : 'Advance Recipient'
            : lang === 'vi'
              ? 'Chia tiền cho thành viên'
              : 'Split Among Members'}
        </span>
        {txType !== 'ADVANCE' && (
          <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-lg">
            {(['EQUAL', 'WEIGHTED', 'EXACT_AMOUNT', 'PERCENTAGE'] as SplitMode[]).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => onChangeSplitMode(mode)}
                className={`min-h-[36px] px-2.5 text-xs font-semibold rounded-md whitespace-nowrap ${
                  splitMode === mode ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600'
                }`}
              >
                {mode === 'EQUAL'
                  ? lang === 'vi'
                    ? 'Chia đều'
                    : 'Equal'
                  : mode === 'WEIGHTED'
                    ? lang === 'vi'
                      ? 'Số suất'
                      : 'Shares'
                    : mode === 'EXACT_AMOUNT'
                      ? lang === 'vi'
                        ? 'Số tiền'
                        : 'Exact'
                      : '%'}
              </button>
            ))}
          </div>
        )}
      </div>

      {txType !== 'ADVANCE' && (
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() =>
              onChangeSelectedBeneficiaries(
                isAllSelected ? [] : activeMembers.map((m) => m.id),
              )
            }
            title={
              isAllSelected
                ? lang === 'vi'
                  ? 'Bấm để bỏ chọn tất cả'
                  : 'Unselect all'
                : lang === 'vi'
                  ? 'Bấm để chọn tất cả'
                  : 'Select all'
            }
            className={`min-h-[36px] px-3 rounded-lg border text-xs font-semibold transition-colors inline-flex items-center gap-1 ${
              isAllSelected
                ? 'border-brand bg-brand text-white'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            {isAllSelected && <Check className="w-3 h-3 stroke-[2.5]" />}
            <span>
              {lang === 'vi'
                ? `Tất cả (${activeMembers.length})`
                : `All (${activeMembers.length})`}
            </span>
          </button>
          {subGroupBuckets.map((sg) => {
            const selectedCount = sg.memberIds.filter((id) =>
              selectedBeneficiaries.includes(id),
            ).length;
            const allInGroup = selectedCount === sg.memberIds.length;
            const isIsolatedGroupActive =
              allInGroup && (!isAllSelected || subGroupBuckets.length === 1);
            const partialInGroup = selectedCount > 0 && !allInGroup;
            return (
              <button
                key={sg.id}
                type="button"
                onClick={() => onQuickSelectGroup(sg.memberIds)}
                title={
                  isAllSelected
                    ? lang === 'vi'
                      ? `Chỉ chọn nhóm ${sg.name}`
                      : `Select only ${sg.name}`
                    : undefined
                }
                className={`min-h-[36px] px-3 rounded-lg border text-xs font-semibold transition-colors inline-flex items-center gap-1 ${
                  isIsolatedGroupActive
                    ? 'border-brand bg-brand text-white'
                    : partialInGroup
                      ? 'border-sky-300 bg-sky-50 text-brand'
                      : 'border-slate-200 bg-slate-50/70 text-slate-700 hover:bg-slate-100 hover:border-slate-300'
                }`}
              >
                <span>{sg.name}</span>
                <span
                  className={`font-mono text-[11px] ${
                    isIsolatedGroupActive ? 'text-sky-100' : 'text-slate-500'
                  }`}
                >
                  {selectedCount > 0 && !allInGroup
                    ? `${selectedCount}/${sg.memberIds.length}`
                    : `(${sg.memberIds.length})`}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {shouldCollapseLargeEqual && !largeEqualExpanded ? (
        <button
          type="button"
          onClick={() => setLargeEqualExpanded(true)}
          className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-sky-50/70 border border-brand/25 text-xs font-semibold text-slate-800 flex items-center justify-between gap-2 hover:bg-sky-50 transition-colors"
        >
          <span>
            {lang === 'vi'
              ? `Đang chia đều cho tất cả ${activeMembers.length} thành viên`
              : `Splitting equally among all ${activeMembers.length} members`}
          </span>
          <span className="inline-flex items-center gap-1 text-brand shrink-0">
            <span>{lang === 'vi' ? 'Tùy chỉnh' : 'Customize'}</span>
            <ChevronDown className="w-3.5 h-3.5" />
          </span>
        </button>
      ) : (
      <div className="grid grid-cols-2 md:grid-cols-3 gap-1.5">
        {activeMembers.map((m) => {
          const checked = selectedBeneficiaries.includes(m.id);
          const computed = splitPreview.splits.find((s) => s.member_id === m.id);
          const sgNames = getMemberSubGroupIds(m)
            .map((gid) => subGroupNameById.get(gid))
            .filter((n): n is string => Boolean(n));
          const sgLabel =
            sgNames.length <= 1 ? sgNames[0] || '' : `${sgNames[0]} +${sgNames.length - 1}`;
          const isAdvance = txType === 'ADVANCE';
          const hasEditableInput =
            checked &&
            !isAdvance &&
            (splitMode === 'WEIGHTED' ||
              splitMode === 'EXACT_AMOUNT' ||
              splitMode === 'PERCENTAGE');
          const toggleMember = () => {
            if (isAdvance) onChangeSelectedBeneficiaries([m.id]);
            else onToggleBeneficiary(m.id);
          };
          const cardTone = checked
            ? 'border-brand/40 bg-sky-50/80'
            : 'border-slate-200 bg-white hover:bg-slate-50';

          const headerContent = (
            <div className="flex items-center gap-1.5 min-w-0 w-full">
              {isAdvance ? (
                <span
                  className={`w-3.5 h-3.5 rounded-full border flex items-center justify-center shrink-0 ${
                    checked ? 'border-brand bg-brand' : 'border-slate-300 bg-white'
                  }`}
                >
                  {checked && <span className="w-1.5 h-1.5 rounded-full bg-white" />}
                </span>
              ) : (
                <span
                  className={`w-3.5 h-3.5 rounded border flex items-center justify-center shrink-0 transition-colors ${
                    checked
                      ? 'border-brand bg-brand text-white'
                      : 'border-slate-300 bg-white text-transparent'
                  }`}
                >
                  <Check className="w-2.5 h-2.5 stroke-[3]" />
                </span>
              )}
              <span
                className={`truncate text-xs font-semibold ${
                  checked ? 'text-slate-900' : 'text-slate-500'
                }`}
              >
                {m.display_name}
              </span>
            </div>
          );

          if (!hasEditableInput) {
            return (
              <button
                key={m.id}
                type="button"
                onClick={toggleMember}
                className={`px-2 sm:px-2.5 py-1.5 rounded-xl border text-left transition-all flex flex-col justify-between gap-1 min-w-0 ${cardTone}`}
              >
                {headerContent}
                <div className="flex items-center justify-between gap-1 w-full min-w-0">
                  <span
                    title={sgNames.length > 0 ? sgNames.join(', ') : undefined}
                    className="text-[10px] text-slate-400 truncate"
                  >
                    {sgLabel ||
                      (m.default_weight !== 1 && splitMode !== 'WEIGHTED'
                        ? `×${m.default_weight}`
                        : '')}
                  </span>
                  <span
                    className={`font-mono tabular-nums text-[11px] font-semibold shrink-0 ${
                      checked ? 'text-brand' : 'text-slate-300'
                    }`}
                  >
                    {checked
                      ? formatCurrency(computed?.amount ?? 0, baseCurrency, false, {
                          bypassPrivacy: true,
                        })
                      : '—'}
                  </span>
                </div>
              </button>
            );
          }

          return (
            <div
              key={m.id}
              className={`px-2 sm:px-2.5 py-1.5 rounded-xl border transition-all flex flex-col justify-between gap-1.5 min-w-0 ${cardTone}`}
            >
              <button
                type="button"
                onClick={toggleMember}
                className="w-full text-left flex items-center justify-between gap-1 min-w-0"
              >
                {headerContent}
                {sgLabel && (
                  <span
                    title={sgNames.join(', ')}
                    className="text-[10px] text-slate-400 truncate shrink-0 max-w-[42%]"
                  >
                    {sgLabel}
                  </span>
                )}
              </button>

              {splitMode === 'WEIGHTED' ? (
                <div className="flex items-center justify-between gap-1 min-w-0">
                  <div className="flex items-center gap-1 shrink-0">
                    <span className="text-[11px] text-slate-400 font-mono">×</span>
                    <input
                      type="number"
                      inputMode="decimal"
                      min={0}
                      step="0.5"
                      value={weightMap[m.id] ?? String(m.default_weight ?? 1)}
                      onChange={(e) =>
                        onChangeWeightMap((prev) => ({ ...prev, [m.id]: e.target.value }))
                      }
                      aria-label={
                        lang === 'vi'
                          ? `Số suất của ${m.display_name}`
                          : `Shares for ${m.display_name}`
                      }
                      className="w-11 sm:w-14 h-9 rounded-lg border border-slate-200 bg-white px-1.5 text-center text-xs font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-brand/30"
                    />
                  </div>
                  <span className="font-mono tabular-nums text-[10px] sm:text-[11px] font-semibold text-slate-900 truncate text-right">
                    {formatCurrency(computed?.amount ?? 0, baseCurrency, false, {
                      bypassPrivacy: true,
                    })}
                  </span>
                </div>
              ) : splitMode === 'EXACT_AMOUNT' ? (
                <input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  placeholder="0"
                  value={exactMap[m.id] ?? ''}
                  onChange={(e) =>
                    onChangeExactMap((prev) => ({
                      ...prev,
                      [m.id]: Math.round(Number(e.target.value) || 0),
                    }))
                  }
                  aria-label={
                    lang === 'vi'
                      ? `Số tiền của ${m.display_name}`
                      : `Amount for ${m.display_name}`
                  }
                  className="w-full h-9 rounded-lg border border-slate-200 bg-white px-2 text-right text-xs font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-brand/30"
                />
              ) : (
                <div className="flex items-center justify-between gap-1 min-w-0">
                  <div className="flex items-center gap-1 shrink-0">
                    <input
                      type="number"
                      inputMode="decimal"
                      min={0}
                      max={100}
                      placeholder="0"
                      value={pctMap[m.id] ?? ''}
                      onChange={(e) =>
                        onChangePctMap((prev) => ({
                          ...prev,
                          [m.id]: Number(e.target.value) || 0,
                        }))
                      }
                      aria-label={
                        lang === 'vi'
                          ? `Phần trăm của ${m.display_name}`
                          : `Percentage for ${m.display_name}`
                      }
                      className="w-12 sm:w-14 h-9 rounded-lg border border-slate-200 bg-white px-1.5 text-right text-xs font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-brand/30"
                    />
                    <span className="text-[11px] text-slate-500">%</span>
                  </div>
                  <span className="font-mono tabular-nums text-[10px] sm:text-[11px] font-semibold text-slate-900 truncate text-right">
                    {formatCurrency(computed?.amount ?? 0, baseCurrency, false, {
                      bypassPrivacy: true,
                    })}
                  </span>
                </div>
              )}
            </div>
          );
        })}
      </div>
      )}

      {splitMode === 'EXACT_AMOUNT' && txType !== 'ADVANCE' && baseAmount > 0 && (
        <div className="flex items-center justify-between gap-2 pt-1 text-[11px]">
          <span
            className={`font-mono tabular-nums font-semibold ${
              exactRemaining === 0 ? 'text-emerald-700' : 'text-amber-700'
            }`}
          >
            {exactRemaining === 0
              ? lang === 'vi'
                ? 'Khớp 100% số tiền'
                : 'Exact match'
              : exactRemaining > 0
                ? `${lang === 'vi' ? 'Còn thiếu:' : 'Remaining:'} ${formatCurrency(exactRemaining, baseCurrency, false, { bypassPrivacy: true })}`
                : `${lang === 'vi' ? 'Vượt:' : 'Excess:'} ${formatCurrency(Math.abs(exactRemaining), baseCurrency, false, { bypassPrivacy: true })}`}
          </span>
          {exactRemaining !== 0 && selectedBeneficiaries.length > 0 && (
            <button
              type="button"
              onClick={handleAutoFillExactRemainder}
              className="text-brand hover:underline font-semibold"
            >
              {lang === 'vi' ? 'Điền phần dư' : 'Auto-fill remainder'}
            </button>
          )}
        </div>
      )}

      {splitMode === 'PERCENTAGE' && txType !== 'ADVANCE' && (
        <div className="flex items-center justify-between gap-2 pt-1 text-[11px]">
          <span
            className={`font-mono tabular-nums font-semibold ${
              Math.abs(pctRemaining) <= 0.01 ? 'text-emerald-700' : 'text-amber-700'
            }`}
          >
            {Math.abs(pctRemaining) <= 0.01
              ? lang === 'vi'
                ? 'Tổng khớp 100%'
                : 'Total 100%'
              : pctRemaining > 0
                ? `${lang === 'vi' ? 'Còn thiếu:' : 'Remaining:'} ${pctRemaining}%`
                : `${lang === 'vi' ? 'Vượt:' : 'Excess:'} ${Math.abs(pctRemaining)}%`}
          </span>
          {Math.abs(pctRemaining) > 0.01 && selectedBeneficiaries.length > 0 && (
            <button
              type="button"
              onClick={handleAutoFillPctRemainder}
              className="text-brand hover:underline font-semibold"
            >
              {lang === 'vi' ? 'Điền phần dư' : 'Auto-fill remainder'}
            </button>
          )}
        </div>
      )}

      {splitMode === 'WEIGHTED' && txType !== 'ADVANCE' && (
        <div className="flex items-center justify-between gap-2 pt-1 text-[11px] text-slate-500">
          <span className="font-mono tabular-nums">
            {lang === 'vi' ? 'Tổng số suất:' : 'Total shares:'}{' '}
            <strong className="text-slate-800">
              {Math.round(
                splitPreview.splits.reduce((acc, s) => acc + s.weight, 0) * 100,
              ) / 100}
            </strong>{' '}
            {lang === 'vi' ? 'suất' : 'shares'}
          </span>
          <button
            type="button"
            onClick={() => {
              const reset: Record<string, string> = {};
              for (const m of activeMembers) reset[m.id] = String(m.default_weight ?? 1);
              onChangeWeightMap(reset);
            }}
            className="text-emerald-700 hover:underline font-medium"
          >
            {lang === 'vi' ? 'Dùng mặc định' : 'Reset defaults'}
          </button>
        </div>
      )}

      {splitPreview.remainderAmount !== 0 && splitPreview.remainderAssignedTo && (
        <p className="text-[11px] text-emerald-700">
          {splitPreview.remainderAssignedTo === SYSTEM_POOL_ID
            ? lang === 'vi'
              ? `Đã làm tròn lên đều cho mọi người; phần dư +${formatCurrency(splitPreview.remainderAmount, baseCurrency)} giữ vào Quỹ chung.`
              : `Rounded up equally; +${formatCurrency(splitPreview.remainderAmount, baseCurrency)} surplus is kept in the Shared Pool.`
            : lang === 'vi'
              ? `Tiền lẻ +${formatCurrency(splitPreview.remainderAmount, baseCurrency)} đã tự cộng cho ${memberName(splitPreview.remainderAssignedTo)} để tổng chia vừa tròn.`
              : `Rounding remainder +${formatCurrency(splitPreview.remainderAmount, baseCurrency)} added to ${memberName(splitPreview.remainderAssignedTo)} so the total matches evenly.`}
        </p>
      )}
      {splitPreview.error && (
        <p className="text-xs text-red-600 font-medium">{splitPreview.error}</p>
      )}
    </div>
  );
};
