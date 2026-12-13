import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  ArrowRight,
  Building2,
  Check,
  CheckCircle2,
  CloudUpload,
  HardDrive,
  Loader2,
  RotateCcw,
  Trash2,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import type { Lang, UserProfile, WorkspaceMode } from '../types/ledger.ts';
import type { ImportProgress } from '../services/import/shared.ts';
import { deleteIncompleteRestoringWorkspace } from '../services/import/nativeBackupService.ts';
import {
  clearPendingLocalRestoreLink,
  getPendingLocalRestoreLinks,
  type LocalWorkspaceSyncCandidate,
  syncLocalWorkspacesToCloud,
  type SyncLocalWorkspacesResult,
} from '../services/localSyncService.ts';
import { formatCurrency } from '../core/ledgerMath.ts';
import { formatText, useDict } from '../i18n/translations.ts';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock.ts';
import { useEscapeKey } from '../hooks/useEscapeKey.ts';

export interface LocalSyncMigrationModalProps {
  open: boolean;
  cloudUid: string;
  cloudEmail: string;
  cloudDisplayName: string;
  cloudProfile: UserProfile | null;
  candidates: LocalWorkspaceSyncCandidate[];
  lang: Lang;
  onClose: () => void;
  onSynced: (result: SyncLocalWorkspacesResult) => void;
  onSelectCloudWorkspace: (cloudWorkspaceId: string) => void;
  onToast: (msg: string) => void;
}

function ModeIcon({ mode }: { mode: WorkspaceMode }) {
  if (mode === 'PERSONAL') return <Wallet className="w-4 h-4 text-violet-600" />;
  if (mode === 'ORGANIZATION') return <Building2 className="w-4 h-4 text-amber-700" />;
  return <Users className="w-4 h-4 text-brand" />;
}

export const LocalSyncMigrationModal: React.FC<LocalSyncMigrationModalProps> = ({
  open,
  cloudUid,
  cloudEmail,
  cloudDisplayName,
  cloudProfile,
  candidates,
  lang,
  onClose,
  onSynced,
  onSelectCloudWorkspace,
  onToast,
}) => {
  const t = useDict(lang);
  const [syncing, setSyncing] = useState(false);
  const [deletingDraftId, setDeletingDraftId] = useState<string>('');
  const [partialCloudByLocalId, setPartialCloudByLocalId] = useState<Record<string, string>>({});
  const [result, setResult] = useState<SyncLocalWorkspacesResult | null>(null);
  const [removeLocalAfterSync, setRemoveLocalAfterSync] = useState(true);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [progressInfo, setProgressInfo] = useState<{
    currentIndex: number;
    totalCount: number;
    currentWorkspaceName: string;
    phaseProgress: ImportProgress;
  } | null>(null);

  useBodyScrollLock(open);
  useEscapeKey(open && !syncing, onClose);

  useEffect(() => {
    if (!open) return;
    setSyncing(false);
    setDeletingDraftId('');
    setResult(null);
    setProgressInfo(null);
    const links = getPendingLocalRestoreLinks();
    const reversed: Record<string, string> = {};
    for (const [cloudId, localId] of Object.entries(links)) {
      if (localId && cloudId) reversed[localId] = cloudId;
    }
    setPartialCloudByLocalId(reversed);
    const unsyncedIds = candidates
      .filter((c) => !c.alreadySyncedRecord)
      .map((c) => c.localWorkspaceId);
    setSelectedIds(unsyncedIds);
  }, [open, candidates]);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const unsyncedCount = useMemo(
    () => candidates.filter((c) => !c.alreadySyncedRecord).length,
    [candidates],
  );

  if (!open || typeof document === 'undefined') return null;

  const toggleCandidate = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const handleStartSync = async (overrideIds?: string[]) => {
    const idsToSync = overrideIds || selectedIds;
    if (syncing || idsToSync.length === 0) return;
    setSyncing(true);
    setResult(null);
    try {
      const res = await syncLocalWorkspacesToCloud({
        cloudUid,
        cloudEmail,
        cloudDisplayName,
        cloudProfile,
        workspaceIds: idsToSync,
        removeLocalAfterSync,
        resumeWorkspaceIds: partialCloudByLocalId,
        onProgress: (info) => setProgressInfo(info),
      });
      setPartialCloudByLocalId((prev) => {
        const next = { ...prev };
        for (const s of res.synced) delete next[s.localWorkspaceId];
        for (const f of res.failed) {
          if (f.partialCloudWorkspaceId) next[f.localWorkspaceId] = f.partialCloudWorkspaceId;
        }
        return next;
      });
      setResult(res);
      onSynced(res);
      if (res.synced.length > 0 && res.failed.length === 0) {
        onToast(
          lang === 'vi'
            ? `Đã đồng bộ ${res.synced.length} quỹ lên tài khoản Google.`
            : `Synced ${res.synced.length} fund(s) to your Google account.`,
        );
      } else if (res.failed.length > 0) {
        onToast(
          lang === 'vi'
            ? `Đồng bộ xong ${res.synced.length} quỹ, ${res.failed.length} quỹ gặp lỗi.`
            : `Synced ${res.synced.length} fund(s), ${res.failed.length} failed.`,
        );
      }
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setSyncing(false);
    }
  };

  const handleDeletePartialDraft = async (failedItem: SyncLocalWorkspacesResult['failed'][number]) => {
    const cloudId = failedItem.partialCloudWorkspaceId;
    if (!cloudId || deletingDraftId) return;
    setDeletingDraftId(cloudId);
    try {
      await deleteIncompleteRestoringWorkspace(cloudId);
      clearPendingLocalRestoreLink(cloudId);
      setPartialCloudByLocalId((prev) => {
        const next = { ...prev };
        delete next[failedItem.localWorkspaceId];
        return next;
      });
      setResult((prev) =>
        prev
          ? {
              ...prev,
              failed: prev.failed.map((f) =>
                f.localWorkspaceId === failedItem.localWorkspaceId
                  ? { ...f, partialCloudWorkspaceId: undefined }
                  : f,
              ),
            }
          : prev,
      );
      onToast(formatText(t.restore.deletedToast, { name: failedItem.name }));
    } catch (err) {
      onToast(formatText(t.restore.deleteFailed, { msg: (err as Error).message }));
    } finally {
      setDeletingDraftId('');
    }
  };

  const overallPercent = progressInfo
    ? Math.min(
        100,
        Math.round(
          ((Math.max(0, progressInfo.currentIndex - 1) +
            (progressInfo.phaseProgress.percent || 0) / 100) /
            Math.max(1, progressInfo.totalCount)) *
            100,
        ),
      )
    : 0;

  return createPortal(
    <div
      className="fixed inset-0 z-[130] bg-slate-950/55 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4 animate-fade-in"
      onClick={(e) => {
        if (!syncing && e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={
          lang === 'vi'
            ? 'Đồng bộ quỹ trên máy lên Google'
            : 'Sync local funds to Google'
        }
        className="w-full sm:max-w-xl bg-white rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-2xl overflow-hidden flex flex-col max-h-[90dvh] animate-sheet-in"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200/80 flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-sky-50 border border-sky-200 text-brand flex items-center justify-center shrink-0">
              <CloudUpload className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-bold text-slate-900 leading-tight">
                {lang === 'vi'
                  ? 'Đồng bộ quỹ trên máy lên Google'
                  : 'Sync Local Funds to Google'}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5 truncate">
                {lang === 'vi'
                  ? `Tài khoản nhận: ${cloudEmail || cloudDisplayName}`
                  : `Target account: ${cloudEmail || cloudDisplayName}`}
              </p>
            </div>
          </div>
          {!syncing && (
            <button
              type="button"
              onClick={onClose}
              aria-label={t.common.close}
              className="w-8 h-8 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 inline-flex items-center justify-center shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {!syncing && !result && (
            <>
              <div className="rounded-xl bg-sky-50/70 border border-sky-200/70 px-3.5 py-2.5 text-xs text-slate-700 leading-relaxed flex items-start gap-2.5">
                <HardDrive className="w-4 h-4 text-brand shrink-0 mt-0.5" />
                <span>
                  {unsyncedCount > 0
                    ? lang === 'vi'
                      ? `Phát hiện ${candidates.length} quỹ đang lưu trên thiết bị này (${unsyncedCount} quỹ chưa đồng bộ). Chọn các quỹ bạn muốn tải lên tài khoản Google để dùng trên nhiều thiết bị và chia sẻ link Zalo.`
                      : `Found ${candidates.length} fund(s) saved locally on this device (${unsyncedCount} unsynced). Select funds to upload to your Google account for multi-device sync.`
                    : lang === 'vi'
                      ? `Các quỹ trên máy này đều đã được đồng bộ trước đó. Bạn vẫn có thể chọn lại để tạo bản sao mới trên đám mây.`
                      : `All local funds on this device have already been synced. You can still select any fund to upload another cloud copy.`}
                </span>
              </div>

              <div className="space-y-2">
                {candidates.map((item) => {
                  const checked = selectedSet.has(item.localWorkspaceId);
                  return (
                    <button
                      key={item.localWorkspaceId}
                      type="button"
                      onClick={() => toggleCandidate(item.localWorkspaceId)}
                      className={`w-full text-left p-3.5 rounded-2xl border transition-colors flex items-start gap-3 ${
                        checked
                          ? 'border-brand bg-sky-50/40'
                          : 'border-slate-200 bg-white hover:bg-slate-50'
                      }`}
                    >
                      <span
                        className={`mt-0.5 w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                          checked
                            ? 'bg-brand border-brand text-white'
                            : 'bg-white border-slate-300'
                        }`}
                      >
                        {checked && <Check className="w-3.5 h-3.5 stroke-[2.5]" />}
                      </span>
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <ModeIcon mode={item.workspace.mode} />
                            <span className="text-sm font-bold text-slate-900 truncate">
                              {item.workspace.name}
                            </span>
                          </div>
                          {item.alreadySyncedRecord && (
                            <span className="px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-[11px] font-semibold text-emerald-700 whitespace-nowrap shrink-0">
                              {lang === 'vi' ? 'Đã đồng bộ trước đó' : 'Previously synced'}
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-500 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span>{t.modes[item.workspace.mode]}</span>
                          <span>·</span>
                          <span>
                            {item.transactionCount}{' '}
                            {lang === 'vi' ? 'giao dịch' : 'entries'}
                          </span>
                          <span>·</span>
                          <span>
                            {item.cycleCount} {lang === 'vi' ? 'kỳ' : 'cycles'}
                          </span>
                          <span>·</span>
                          <span>
                            {item.memberCount} {lang === 'vi' ? 'thành viên' : 'members'}
                          </span>
                          {item.totalExpenseAmount > 0 && (
                            <>
                              <span>·</span>
                              <span className="font-mono text-slate-700">
                                {formatCurrency(
                                  item.totalExpenseAmount,
                                  item.workspace.base_currency,
                                )}
                              </span>
                            </>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>

              <label className="flex items-start gap-2.5 p-3 rounded-xl border border-slate-200/80 bg-slate-50/70 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={removeLocalAfterSync}
                  onChange={(e) => setRemoveLocalAfterSync(e.target.checked)}
                  className="mt-0.5 w-4 h-4 rounded border-slate-300 text-brand focus:ring-brand/30"
                />
                <div className="text-xs leading-relaxed">
                  <div className="font-semibold text-slate-800">
                    {lang === 'vi'
                      ? 'Xóa bản lưu cục bộ trên máy sau khi đồng bộ thành công'
                      : 'Remove local copy from this device after successful sync'}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {lang === 'vi'
                      ? 'Khuyên bật để tránh trùng lặp dữ liệu; quỹ luôn được giữ nguyên nếu đồng bộ gặp lỗi.'
                      : 'Recommended to avoid duplicates; local data is always preserved if sync fails.'}
                  </div>
                </div>
              </label>
            </>
          )}

          {syncing && (
            <div className="py-6 space-y-4">
              <div className="flex items-center gap-3">
                <Loader2 className="w-5 h-5 text-brand animate-spin shrink-0" />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-bold text-slate-900 truncate">
                    {progressInfo
                      ? `(${progressInfo.currentIndex}/${progressInfo.totalCount}) ${progressInfo.currentWorkspaceName}`
                      : lang === 'vi'
                        ? 'Đang chuẩn bị đồng bộ...'
                        : 'Preparing sync...'}
                  </div>
                  <div className="text-xs text-slate-500 mt-0.5 truncate">
                    {progressInfo?.phaseProgress.message ||
                      (lang === 'vi' ? 'Đang tải dữ liệu lên đám mây...' : 'Uploading data to cloud...')}
                  </div>
                </div>
                <span className="font-mono text-xs font-bold text-brand shrink-0">
                  {overallPercent}%
                </span>
              </div>

              <div className="w-full h-2.5 rounded-full bg-slate-100 overflow-hidden">
                <div
                  className="h-full bg-brand transition-all duration-200 rounded-full"
                  style={{ width: `${Math.max(5, overallPercent)}%` }}
                />
              </div>
            </div>
          )}

          {result && (
            <div className="space-y-3">
              {result.synced.length > 0 && (
                <div className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-4 space-y-2">
                  <div className="flex items-center gap-2 text-sm font-bold text-emerald-900">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>
                      {lang === 'vi'
                        ? `Đã đồng bộ thành công ${result.synced.length} quỹ lên Google`
                        : `Successfully synced ${result.synced.length} fund(s)`}
                    </span>
                  </div>
                  <ul className="space-y-1 text-xs text-emerald-900/90">
                    {result.synced.map((item) => (
                      <li key={item.cloudWorkspaceId} className="flex items-center justify-between gap-2">
                        <span className="font-semibold truncate">{item.workspaceName}</span>
                        <span className="font-mono text-[11px] shrink-0">
                          {item.transactionCount} {lang === 'vi' ? 'GD' : 'txs'}
                        </span>
                      </li>
                    ))}
                  </ul>
                  {result.profileBankCarriedOver && (
                    <div className="text-[11px] text-emerald-800 pt-1 border-t border-emerald-200/70">
                      {lang === 'vi'
                        ? 'Đã tự động chuyển thông tin ngân hàng VietQR cá nhân sang hồ sơ Google của bạn.'
                        : 'Your local VietQR payout bank details were copied to your Google profile.'}
                    </div>
                  )}
                </div>
              )}

              {result.failed.length > 0 && (
                <div className="rounded-2xl border border-rose-200 bg-rose-50/70 p-4 space-y-3">
                  <div className="flex items-center gap-2 text-sm font-bold text-rose-900">
                    <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                    <span>
                      {lang === 'vi'
                        ? `${result.failed.length} quỹ chưa đồng bộ được (vẫn an toàn trên máy)`
                        : `${result.failed.length} fund(s) failed (still safely stored locally)`}
                    </span>
                  </div>
                  {result.failed.some((f) => Boolean(f.partialCloudWorkspaceId)) && (
                    <p className="text-xs text-rose-900/90 leading-relaxed">
                      {t.restore.localSyncFailedHint}
                    </p>
                  )}
                  <ul className="space-y-2 text-xs text-rose-800">
                    {result.failed.map((f) => (
                      <li key={f.localWorkspaceId} className="space-y-1.5">
                        <div>
                          <strong>{f.name}:</strong> {f.error}
                        </div>
                        {f.partialCloudWorkspaceId && (
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              disabled={Boolean(deletingDraftId)}
                              onClick={() => void handleStartSync([f.localWorkspaceId])}
                              className="min-h-[34px] px-3 rounded-lg bg-brand hover:bg-brand-hover text-white text-xs font-semibold inline-flex items-center gap-1.5"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              <span>{t.restore.continueBtn}</span>
                            </button>
                            <button
                              type="button"
                              disabled={Boolean(deletingDraftId)}
                              onClick={() => void handleDeletePartialDraft(f)}
                              className="min-h-[34px] px-3 rounded-lg border border-rose-300 bg-white hover:bg-rose-50 text-rose-700 text-xs font-semibold inline-flex items-center gap-1.5"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>
                                {deletingDraftId === f.partialCloudWorkspaceId
                                  ? t.restore.deletingBtn
                                  : t.restore.deleteBtn}
                              </span>
                            </button>
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200/80 bg-slate-50/60 flex items-center justify-end gap-2.5 pb-safe">
          {!syncing && !result && (
            <>
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
              >
                {lang === 'vi' ? 'Để sau' : 'Later'}
              </button>
              <button
                type="button"
                disabled={selectedIds.length === 0}
                onClick={() => void handleStartSync()}
                className="min-h-[44px] px-5 rounded-xl bg-brand hover:bg-brand-hover disabled:opacity-40 text-white text-xs font-bold inline-flex items-center gap-2 shadow-xs"
              >
                <CloudUpload className="w-4 h-4" />
                <span>
                  {lang === 'vi'
                    ? `Đồng bộ ${selectedIds.length} quỹ lên Google`
                    : `Sync ${selectedIds.length} Fund(s) to Google`}
                </span>
              </button>
            </>
          )}

          {result && (
            <>
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
              >
                {t.common.close}
              </button>
              {result.synced[0] && (
                <button
                  type="button"
                  onClick={() => {
                    onSelectCloudWorkspace(result.synced[0].cloudWorkspaceId);
                    onClose();
                  }}
                  className="min-h-[44px] px-5 rounded-xl bg-brand hover:bg-brand-hover text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-xs"
                >
                  <span>{lang === 'vi' ? 'Mở quỹ ngay' : 'Open Fund Now'}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
};
