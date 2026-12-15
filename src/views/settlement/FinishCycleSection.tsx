import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Lock,
  Repeat,
  UserMinus,
  X,
} from 'lucide-react';
import {
  Cycle,
  Lang,
  RolloverMode,
  Workspace,
} from '../../types/ledger.ts';
import { formatCurrency, type MemberNetPosition } from '../../core/ledgerMath.ts';
import { describeRolloverBlocker, type RolloverBlocker } from '../../core/rolloverGuards.ts';
import { useDict } from '../../i18n/translations.ts';
import { AppSelect } from '../../components/AppSelect.tsx';

export interface RolloverSummaryView {
  nextPoolOpening: number;
  carriedMembersCount: number;
  carriedCreditsCount: number;
  carriedCreditsSum: number;
  carriedDebtsCount: number;
  pendingItemsCount: number;
  exitingOverdueCount: number;
  blockers: RolloverBlocker[];
}

export interface FinishCycleSectionProps {
  workspace: Workspace;
  cycle: Cycle;
  lang: Lang;
  isOrg: boolean;
  busy: boolean;
  finishStepNum: 2 | 3;
  totalCycleItems: number;
  pendingItemsCount: number;
  allSettlingPaid: boolean;
  earlyCloseExpanded: boolean;
  setEarlyCloseExpanded: (v: boolean) => void;
  finishAction: 'ROLLOVER' | 'CLOSE_ONLY';
  setFinishAction: (v: 'ROLLOVER' | 'CLOSE_ONLY') => void;
  rolloverSummary: RolloverSummaryView;
  nextCycleName: string;
  setNextCycleName: (v: string) => void;
  initialNextCycleName: string;
  autoNextCycleCode: string;
  rolloverMode: RolloverMode;
  setRolloverMode: (v: RolloverMode) => void;
  collectDebtsOnly: boolean;
  showAdvancedRollover: boolean;
  setShowAdvancedRollover: React.Dispatch<React.SetStateAction<boolean>>;
  memberPositions: MemberNetPosition[];
  exitingIds: string[];
  setExitingIds: (update: string[] | ((prev: string[]) => string[])) => void;
  showExitingPicker: boolean;
  setShowExitingPicker: React.Dispatch<React.SetStateAction<boolean>>;
  canTransitionToSettling: boolean;
  confirmRollover: boolean;
  setConfirmRollover: (v: boolean) => void;
  confirmCloseCycle: boolean;
  setConfirmCloseCycle: (v: boolean) => void;
  onRollover: (e: React.FormEvent) => void;
  onCloseOnly: () => void;
}

export const FinishCycleSection: React.FC<FinishCycleSectionProps> = ({
  workspace,
  cycle,
  lang,
  isOrg,
  busy,
  finishStepNum,
  totalCycleItems,
  pendingItemsCount,
  allSettlingPaid,
  earlyCloseExpanded,
  setEarlyCloseExpanded,
  finishAction,
  setFinishAction,
  rolloverSummary,
  nextCycleName,
  setNextCycleName,
  initialNextCycleName,
  autoNextCycleCode,
  rolloverMode,
  setRolloverMode,
  collectDebtsOnly,
  showAdvancedRollover,
  setShowAdvancedRollover,
  memberPositions,
  exitingIds,
  setExitingIds,
  showExitingPicker,
  setShowExitingPicker,
  canTransitionToSettling,
  confirmRollover,
  setConfirmRollover,
  confirmCloseCycle,
  setConfirmCloseCycle,
  onRollover,
  onCloseOnly,
}) => {
  const t = useDict(lang);

  return (
    <section className="bg-white border border-slate-200/95 shadow-xs rounded-2xl p-4 sm:p-5 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="flex items-center gap-2 min-w-0 flex-wrap">
          <span className="px-2 py-0.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-700 text-[11px] font-bold uppercase tracking-wide shrink-0">
            {lang === 'vi' ? `Bước ${finishStepNum}` : `Step ${finishStepNum}`}
          </span>
          <h3 className="text-sm sm:text-base font-bold text-slate-900">
            {lang === 'vi' ? 'Kết thúc kỳ hiện tại' : 'Finish This Cycle'}
          </h3>
          {cycle.status === 'SETTLING' && pendingItemsCount > 0 && earlyCloseExpanded && (
            <button
              type="button"
              onClick={() => {
                setEarlyCloseExpanded(false);
                setConfirmRollover(false);
                setConfirmCloseCycle(false);
              }}
              className="min-h-[28px] px-2 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] font-semibold text-slate-600"
            >
              {lang === 'vi' ? 'Thu gọn' : 'Collapse'}
            </button>
          )}
        </div>

        <div
          role="tablist"
          aria-label={lang === 'vi' ? 'Cách kết thúc kỳ' : 'Cycle finish action'}
          className="inline-flex rounded-xl bg-slate-100 p-1 self-start sm:self-auto shrink-0"
        >
          <button
            type="button"
            role="tab"
            aria-selected={finishAction === 'ROLLOVER'}
            onClick={() => {
              setFinishAction('ROLLOVER');
              setConfirmCloseCycle(false);
            }}
            className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
              finishAction === 'ROLLOVER'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Repeat className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
            <span>{lang === 'vi' ? 'Chốt kỳ & Mở kỳ mới' : 'Close & Rollover'}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={finishAction === 'CLOSE_ONLY'}
            onClick={() => {
              setFinishAction('CLOSE_ONLY');
              setConfirmRollover(false);
            }}
            className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
              finishAction === 'CLOSE_ONLY'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Lock className="w-3.5 h-3.5 text-slate-500 shrink-0" />
            <span>{lang === 'vi' ? 'Chỉ khóa sổ' : 'Close Only'}</span>
          </button>
        </div>
      </div>

      {cycle.status === 'SETTLING' && allSettlingPaid && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/75 px-3 py-2 flex items-center gap-2 text-xs font-medium text-emerald-900">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>
            {totalCycleItems > 0
              ? lang === 'vi'
                ? 'Đã hoàn tất Bước 2 — sẵn sàng chốt kỳ và mở kỳ mới.'
                : 'Step 2 complete — ready to finish and roll over to the next cycle.'
              : lang === 'vi'
                ? 'Không còn khoản thu/hoàn chờ xử lý — sẵn sàng chốt kỳ và mở kỳ mới.'
                : 'No pending transfers left — ready to finish this cycle.'}
          </span>
        </div>
      )}

      {finishAction === 'ROLLOVER' ? (
        <form onSubmit={onRollover} className="space-y-4">
          {/* Live 3-line summary */}
          <div className="rounded-xl border border-slate-200/90 bg-slate-50/80 p-3.5 space-y-1.5 text-xs text-slate-700">
            <div className="flex items-center justify-between gap-2">
              <span>{lang === 'vi' ? 'Tồn quỹ chuyển sang kỳ mới' : 'Pool carried to next cycle'}:</span>
              <span className="font-mono font-bold text-slate-900 tabular-nums">
                {formatCurrency(rolloverSummary.nextPoolOpening, workspace.base_currency)}
              </span>
            </div>
            <div className="text-slate-700 leading-relaxed">
              {rolloverSummary.carriedMembersCount > 0 ? (
                <>
                  <span className="font-medium">
                    {lang === 'vi'
                      ? `Chuyển ${rolloverSummary.carriedMembersCount} số dư sang kỳ sau: `
                      : `Carrying ${rolloverSummary.carriedMembersCount} member balances: `}
                  </span>
                  <span className="text-slate-600">
                    {[
                      rolloverSummary.carriedCreditsCount > 0
                        ? lang === 'vi'
                          ? `${rolloverSummary.carriedCreditsCount} có tiền dư (${formatCurrency(rolloverSummary.carriedCreditsSum, workspace.base_currency)})`
                          : `${rolloverSummary.carriedCreditsCount} with credit (${formatCurrency(rolloverSummary.carriedCreditsSum, workspace.base_currency)})`
                        : '',
                      rolloverSummary.carriedDebtsCount > 0
                        ? lang === 'vi'
                          ? `${rolloverSummary.carriedDebtsCount} còn thiếu`
                          : `${rolloverSummary.carriedDebtsCount} owing`
                        : '',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </>
              ) : (
                <span className="text-slate-600">
                  {rolloverMode === 'POOL_ONLY_ROLLOVER'
                    ? lang === 'vi'
                      ? 'Chỉ chuyển tồn quỹ chung; không mang công nợ cá nhân sang kỳ mới.'
                      : 'Shared pool only; individual balances stay settled in this cycle.'
                    : lang === 'vi'
                      ? 'Không có công nợ hay tiền dư thành viên cần chuyển sang kỳ sau.'
                      : 'No member credits or debts to carry forward.'}
                </span>
              )}
            </div>
            {(rolloverSummary.pendingItemsCount > 0 || rolloverSummary.exitingOverdueCount > 0) && (
              <div className="pt-1 border-t border-slate-200/80 text-[11px] text-amber-800 flex flex-wrap items-center gap-x-3 gap-y-1">
                {rolloverSummary.pendingItemsCount > 0 && (
                  <span>
                    {lang === 'vi'
                      ? `${rolloverSummary.pendingItemsCount} lệnh quyết toán chưa trả sẽ được chuyển sang kỳ mới.`
                      : `${rolloverSummary.pendingItemsCount} pending settlement item(s) will roll over.`}
                  </span>
                )}
                {rolloverSummary.exitingOverdueCount > 0 && (
                  <span>
                    {isOrg
                      ? lang === 'vi'
                        ? `${rolloverSummary.exitingOverdueCount} nhân sự nghỉ việc còn nợ chuyển sang Quá hạn.`
                        : `${rolloverSummary.exitingOverdueCount} departing staff owing move to Overdue.`
                      : lang === 'vi'
                        ? `${rolloverSummary.exitingOverdueCount} thành viên rời nhóm còn nợ chuyển sang Quá hạn.`
                        : `${rolloverSummary.exitingOverdueCount} leaving member(s) owing move to Overdue.`}
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Next cycle name & auto code */}
          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-semibold text-slate-700">
                {lang === 'vi' ? 'Tên kỳ mới' : 'Next Cycle Name'}
              </label>
              <span className="text-[11px] font-mono text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded-md">
                {autoNextCycleCode}
              </span>
            </div>
            <input
              type="text"
              required
              value={nextCycleName}
              onChange={(e) => setNextCycleName(e.target.value)}
              className="w-full h-10 rounded-xl border border-slate-300 px-3 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand/25 focus:border-brand"
            />
          </div>

          {/* Collapsible Advanced Options */}
          {(() => {
            const baselineRollover = isOrg
              ? workspace.default_rollover_mode === 'PARTIAL_ROLLOVER'
                ? 'POOL_ONLY_ROLLOVER'
                : workspace.default_rollover_mode
              : collectDebtsOnly && workspace.default_rollover_mode === 'POOL_ONLY_ROLLOVER'
                ? 'FULL_ROLLOVER'
                : workspace.default_rollover_mode;
            const isCustomized = rolloverMode !== baselineRollover || exitingIds.length > 0;
            return (
              <div className="rounded-xl border border-slate-200/90 bg-slate-50/50 overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowAdvancedRollover((v) => !v)}
                  aria-expanded={showAdvancedRollover}
                  className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-slate-100/70 transition-colors"
                >
                  <div className="flex items-center gap-2 min-w-0 flex-wrap">
                    <span className="text-xs font-semibold text-slate-700">
                      {lang === 'vi' ? 'Tùy chọn nâng cao' : 'Advanced options'}
                    </span>
                    {isCustomized && (
                      <span className="px-1.5 py-0.5 rounded-md bg-sky-100 text-brand text-[11px] font-semibold shrink-0">
                        {exitingIds.length > 0
                          ? lang === 'vi'
                            ? `${exitingIds.length} rời nhóm`
                            : `${exitingIds.length} leaving`
                          : lang === 'vi'
                            ? 'Đã tùy chỉnh'
                            : 'Customized'}
                      </span>
                    )}
                  </div>
                  <ChevronDown
                    className={`w-4 h-4 text-slate-400 shrink-0 transition-transform duration-150 ${
                      showAdvancedRollover ? 'rotate-180' : ''
                    }`}
                  />
                </button>

                {showAdvancedRollover && (
                  <div className="px-3.5 pb-3.5 pt-2.5 border-t border-slate-200/80 space-y-3 bg-white">
                    <div className="space-y-1.5">
                      <label className="text-xs font-semibold text-slate-700">
                        {lang === 'vi' ? 'Cách chuyển số dư' : 'Rollover Method'}
                      </label>
                      <AppSelect
                        value={rolloverMode}
                        onChange={(val) => setRolloverMode(val as RolloverMode)}
                        className="w-full"
                        options={
                          isOrg
                            ? [
                                {
                                  value: 'POOL_ONLY_ROLLOVER',
                                  label: lang === 'vi' ? 'Chỉ chuyển tồn quỹ chung' : 'Shared Pool Only',
                                },
                                {
                                  value: 'FULL_ROLLOVER',
                                  label:
                                    lang === 'vi'
                                      ? 'Chuyển tồn quỹ & công nợ nhân sự'
                                      : 'Pool & Staff Balances',
                                },
                              ]
                            : [
                                {
                                  value: 'FULL_ROLLOVER',
                                  label:
                                    lang === 'vi'
                                      ? 'Chuyển tồn quỹ & công nợ thành viên'
                                      : 'Pool & Member Balances',
                                },
                                {
                                  value: 'POOL_ONLY_ROLLOVER',
                                  label: lang === 'vi' ? 'Chỉ chuyển tồn quỹ chung' : 'Shared Pool Only',
                                },
                                {
                                  value: 'PARTIAL_ROLLOVER',
                                  label:
                                    lang === 'vi'
                                      ? 'Chốt khách vãng lai, giữ nhóm chính'
                                      : 'Settle Guests, Keep Core',
                                },
                              ]
                        }
                      />
                      <p className="text-[11px] text-slate-500 leading-relaxed">
                        {rolloverMode === 'FULL_ROLLOVER'
                          ? lang === 'vi'
                            ? 'Mang cả tiền dư lẫn nợ còn lại của từng thành viên sang kỳ tiếp theo.'
                            : 'Carries forward both credits and debts for every member into the next cycle.'
                          : rolloverMode === 'POOL_ONLY_ROLLOVER'
                            ? lang === 'vi'
                              ? 'Chỉ giữ tồn quỹ chung; mọi thành viên bắt đầu kỳ mới với số dư 0.'
                              : 'Only carries forward the shared pool; everyone starts the next cycle at 0.'
                            : lang === 'vi'
                              ? 'Giữ số dư thành viên chính thức; các thành viên tạm/khách vãng lai được chốt dứt điểm.'
                              : 'Carries forward core members while finalizing guest/temporary balances.'}
                      </p>
                    </div>

                    {memberPositions.length > 0 && (
                      <div className="rounded-xl border border-slate-200/90 bg-slate-50/50 overflow-hidden">
                        <button
                          type="button"
                          onClick={() => setShowExitingPicker((v) => !v)}
                          aria-expanded={showExitingPicker}
                          className="w-full px-3 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-slate-100/70 transition-colors"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <UserMinus className="w-4 h-4 text-slate-500 shrink-0" />
                            <span className="text-xs font-medium text-slate-700 truncate">
                              {isOrg
                                ? lang === 'vi'
                                  ? 'Đánh dấu nhân sự rời tổ chức (tùy chọn)'
                                  : 'Mark departing staff (optional)'
                                : lang === 'vi'
                                  ? 'Đánh dấu thành viên rời nhóm (tùy chọn)'
                                  : 'Mark leaving members (optional)'}
                            </span>
                            {exitingIds.length > 0 && (
                              <span className="px-1.5 py-0.5 rounded-md bg-rose-100 text-rose-800 text-[11px] font-semibold shrink-0">
                                {lang === 'vi' ? `Đã chọn ${exitingIds.length}` : `${exitingIds.length} selected`}
                              </span>
                            )}
                          </div>
                          <ChevronDown
                            className={`w-4 h-4 text-slate-400 shrink-0 transition-transform duration-150 ${
                              showExitingPicker ? 'rotate-180' : ''
                            }`}
                          />
                        </button>

                        {!showExitingPicker && exitingIds.length > 0 && (
                          <div className="px-3 pb-2.5 flex flex-wrap gap-1.5">
                            {exitingIds.map((id) => {
                              const pos = memberPositions.find((p) => p.member_id === id);
                              if (!pos) return null;
                              return (
                                <button
                                  key={id}
                                  type="button"
                                  onClick={() => setExitingIds((prev) => prev.filter((x) => x !== id))}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-rose-200 bg-rose-50 text-rose-800 text-xs font-medium hover:bg-rose-100 transition-colors"
                                >
                                  <span>
                                    {pos.display_name} ({formatCurrency(pos.net_position, workspace.base_currency, true)})
                                  </span>
                                  <X className="w-3 h-3 shrink-0" />
                                </button>
                              );
                            })}
                          </div>
                        )}

                        {showExitingPicker && (
                          <div className="px-3 pb-3 pt-2 border-t border-slate-200/80 space-y-2.5 bg-white">
                            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                              <span>
                                {isOrg
                                  ? lang === 'vi'
                                    ? 'Nhân sự còn tạm ứng chưa hoàn khi nghỉ sẽ được chuyển vào Danh sách công nợ quá hạn.'
                                    : 'Unsettled advances for departing staff move to Overdue Balances.'
                                  : lang === 'vi'
                                    ? 'Thành viên còn dư nợ khi rời nhóm sẽ được lưu vào Danh sách công nợ quá hạn.'
                                    : 'Unpaid balances for leaving members move to Overdue Balances.'}
                              </span>
                              {exitingIds.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() => setExitingIds([])}
                                  className="font-semibold text-rose-700 hover:underline shrink-0"
                                >
                                  {lang === 'vi' ? 'Bỏ chọn tất cả' : 'Clear all'}
                                </button>
                              )}
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5 max-h-52 overflow-y-auto pr-0.5">
                              {memberPositions.map((pos) => {
                                const selected = exitingIds.includes(pos.member_id);
                                return (
                                  <button
                                    key={pos.member_id}
                                    type="button"
                                    onClick={() =>
                                      setExitingIds((prev) =>
                                        prev.includes(pos.member_id)
                                          ? prev.filter((x) => x !== pos.member_id)
                                          : [...prev, pos.member_id],
                                      )
                                    }
                                    className={`min-h-[38px] px-2.5 py-1.5 rounded-xl border text-xs flex items-center justify-between gap-2 text-left transition-colors ${
                                      selected
                                        ? 'border-rose-300 bg-rose-50 text-rose-900 font-semibold'
                                        : 'border-slate-200 bg-slate-50/60 text-slate-700 hover:bg-slate-100/70'
                                    }`}
                                  >
                                    <span className="truncate">{pos.display_name}</span>
                                    <span
                                      className={`font-mono text-[11px] tabular-nums shrink-0 ${
                                        pos.net_position < 0
                                          ? 'text-rose-700'
                                          : pos.net_position > 0
                                            ? 'text-emerald-700'
                                            : 'text-slate-400'
                                      }`}
                                    >
                                      {formatCurrency(pos.net_position, workspace.base_currency, true)}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })()}

          {rolloverSummary.blockers.length > 0 && (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 p-3 flex items-start gap-2 text-xs text-rose-950"
            >
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <div className="space-y-1">
                {rolloverSummary.blockers.map((b) => (
                  <p key={b.kind}>{describeRolloverBlocker(b, lang, workspace.base_currency)}</p>
                ))}
              </div>
            </div>
          )}

          {confirmRollover ? (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="text-xs text-amber-950 font-medium">
                {lang === 'vi'
                  ? `Xác nhận khóa kỳ "${cycle.name}" và chuyển số dư sang kỳ "${nextCycleName.trim() || initialNextCycleName}"?`
                  : `Confirm locking "${cycle.name}" and rolling balances to "${nextCycleName.trim() || initialNextCycleName}"?`}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setConfirmRollover(false)}
                  className="min-h-[38px] px-3 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="submit"
                  disabled={busy || !canTransitionToSettling || rolloverSummary.blockers.length > 0}
                  className="min-h-[38px] px-4 rounded-lg bg-brand text-white text-xs font-semibold hover:bg-brand-hover disabled:opacity-40"
                >
                  {busy ? '...' : lang === 'vi' ? 'Xác nhận chuyển kỳ' : 'Confirm Rollover'}
                </button>
              </div>
            </div>
          ) : (
            <button
              type="submit"
              disabled={busy || !canTransitionToSettling || rolloverSummary.blockers.length > 0}
              className="min-h-[44px] px-5 rounded-xl bg-brand text-white text-xs font-semibold hover:bg-brand-hover disabled:opacity-40"
            >
              {busy ? '...' : lang === 'vi' ? 'Chốt kỳ & Mở kỳ mới' : 'Close & Start Next Cycle'}
            </button>
          )}
        </form>
      ) : (
        <div className="space-y-4">
          <p className="text-xs text-slate-600 leading-relaxed">
            {lang === 'vi'
              ? 'Khóa sổ hoàn toàn kỳ này mà không tạo kỳ tiếp theo. Mọi giao dịch kỳ này sẽ không thể chỉnh sửa; nếu muốn mở kỳ khác sau này, bạn có thể tạo tại Lịch sử kỳ.'
              : 'Lock this cycle completely without creating a new cycle yet. All transactions in this cycle become read-only.'}
          </p>

          {rolloverSummary.pendingItemsCount > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 flex items-start gap-2 text-xs text-amber-950">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span>
                {lang === 'vi'
                  ? `Hiện còn ${rolloverSummary.pendingItemsCount} lệnh quyết toán chưa xác nhận đã trả. Nếu chỉ khóa sổ mà không mở kỳ mới, các khoản dư còn lại sẽ không tự chuyển sang kỳ tiếp theo.`
                  : `${rolloverSummary.pendingItemsCount} pending settlement item(s) are still unpaid. Closing without rollover will not automatically carry balances forward.`}
              </span>
            </div>
          )}

          {confirmCloseCycle ? (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="text-xs text-rose-950 font-medium">
                {lang === 'vi'
                  ? `Xác nhận khóa sổ vĩnh viễn kỳ "${cycle.name}"?`
                  : `Confirm permanently closing "${cycle.name}"?`}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setConfirmCloseCycle(false)}
                  className="min-h-[38px] px-3 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="button"
                  disabled={busy || !canTransitionToSettling}
                  onClick={onCloseOnly}
                  className="min-h-[38px] px-4 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 disabled:opacity-40"
                >
                  {busy ? '...' : lang === 'vi' ? 'Xác nhận khóa sổ' : 'Confirm Close'}
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              disabled={busy || !canTransitionToSettling}
              onClick={() => setConfirmCloseCycle(true)}
              className="min-h-[44px] px-5 rounded-xl border border-slate-300 bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 disabled:opacity-40"
            >
              {busy ? '...' : lang === 'vi' ? 'Khóa sổ kỳ này' : 'Close This Cycle'}
            </button>
          )}
        </div>
      )}
    </section>
  );
};
