import React, { useState } from 'react';
import {
  AlertTriangle,
  CloudUpload,
  Database,
  RefreshCw,
  Smartphone,
  Trash2,
  Wifi,
  WifiOff,
} from 'lucide-react';
import {
  Cycle,
  Lang,
  OfflineQueuedTx,
  SyncQuarantine,
  Workspace,
  WorkspaceMember,
} from '../types/ledger.ts';
import { formatCurrency, formatDateTime, getEffectiveWorkspaceRole } from '../core/ledgerMath.ts';
import { removeOfflineTx } from '../core/offlineDb.ts';
import { PlatformBridge } from '../core/platformBridge.ts';
import { transitionCycleState } from '../services/ledger/cycleAndSettlementService.ts';
import {
  flushOfflineQueueToServer,
  type OfflineQueueFailure,
  resolveQuarantinedItem,
} from '../services/ledger/offlineAndSharingService.ts';
import { formatText, useDict } from '../i18n/translations.ts';

interface OfflineSyncViewProps {
  workspace: Workspace;
  cycles: Cycle[];
  members: WorkspaceMember[];
  offlineQueue: OfflineQueuedTx[];
  syncQuarantine: SyncQuarantine[];
  actorMember: WorkspaceMember | undefined;
  simulatedOffline: boolean;
  onToggleSimulatedOffline: () => void;
  onRefreshQueue: () => void;
  onOpenComposer: () => void;
  lang: Lang;
  advancedMode?: boolean;
  onToast: (msg: string) => void;
}

export const OfflineSyncView: React.FC<OfflineSyncViewProps> = ({
  workspace,
  cycles,
  members,
  offlineQueue,
  syncQuarantine,
  actorMember,
  simulatedOffline,
  onToggleSimulatedOffline,
  onRefreshQueue,
  onOpenComposer,
  lang,
  advancedMode,
  onToast,
}) => {
  const t = useDict(lang);
  const [syncing, setSyncing] = useState(false);
  const [busyId, setBusyId] = useState('');
  const [failedItems, setFailedItems] = useState<OfflineQueueFailure[]>([]);
  const platform = PlatformBridge.getPlatformInfo();
  const effectiveRole = getEffectiveWorkspaceRole(workspace, actorMember);
  const isAdminRole = effectiveRole === 'OWNER' || effectiveRole === 'ADMIN';
  const isArchived = Boolean(workspace.archived);

  const workspaceQueue = offlineQueue.filter((q) => q.workspace_id === workspace.id);
  const activeQuarantine = syncQuarantine.filter((q) => q.status === 'QUARANTINED');
  const openCycles = cycles.filter((c) => c.status === 'OPEN');

  const handleFlush = async () => {
    if (syncing || isArchived || !actorMember || workspaceQueue.length === 0) return;
    if (simulatedOffline) {
      onToast(
        lang === 'vi'
          ? 'Hãy tắt chế độ thử mất mạng trước khi đồng bộ lên hệ thống.'
          : 'Turn off offline test mode before syncing.',
      );
      return;
    }
    setSyncing(true);
    try {
      const res = await flushOfflineQueueToServer({
        workspace,
        cycles,
        queue: workspaceQueue,
        actor: actorMember,
      });
      const failedList = Array.isArray(res.failed) ? res.failed : [];
      setFailedItems(failedList);
      onToast(
        failedList.length > 0
          ? formatText(t.offlineSync.syncPartialFailed, {
              synced: res.synced,
              quarantined: res.quarantined,
              failed: failedList.length,
            })
          : formatText(t.offlineSync.syncDone, {
              synced: res.synced,
              quarantined: res.quarantined,
            }),
      );
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      onRefreshQueue();
      setSyncing(false);
    }
  };

  return (
    <div className="space-y-6">
      {isArchived && (
        <div
          role="status"
          className="px-4 py-3 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-900 font-medium"
        >
          {lang === 'vi'
            ? 'Quỹ này đã được lưu trữ (chỉ đọc). Không thể ghi, đồng bộ hay xử lý hàng chờ ngoại tuyến.'
            : 'This workspace is archived (read-only). Recording, syncing, or resolving offline entries is disabled.'}
        </div>
      )}
      {/* Offline Mode & Local Queue */}
      <section className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          {advancedMode && (
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <Database className="w-4 h-4 text-emerald-600" />
              <span className="font-semibold text-slate-900">
                {lang === 'vi' ? 'Bộ nhớ tạm trên thiết bị' : 'On-device Local Storage'}
              </span>
            </div>
          )}
          <h3 className="text-sm sm:text-base font-bold text-slate-900">
            {lang === 'vi' ? 'Giao dịch lưu tạm khi mất mạng' : 'Offline Saved Transactions'}
          </h3>
          <p className="text-xs text-slate-500">
            {advancedMode
              ? lang === 'vi'
                ? 'Bật thử mất mạng → Ghi thử giao dịch → Khóa kỳ → Bật mạng lại để xem cách xử lý giao dịch lệch kỳ.'
                : 'Enable offline test mode, record an entry, then sync back to test off-cycle handling.'
              : lang === 'vi'
                ? 'Các giao dịch ghi lúc mất mạng được lưu an toàn ngay trên máy này và tự gửi lên khi bạn bấm Đồng bộ.'
                : 'Entries recorded while offline are stored safely on this device until synced.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {advancedMode && (
            <button
              type="button"
              onClick={onToggleSimulatedOffline}
              className={`min-h-[44px] px-4 rounded-xl border text-xs font-semibold inline-flex items-center gap-2 ${
                simulatedOffline
                  ? 'border-amber-300 bg-amber-50 text-amber-900'
                  : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-50'
              }`}
            >
              {simulatedOffline ? <WifiOff className="w-4 h-4 text-amber-600" /> : <Wifi className="w-4 h-4 text-emerald-600" />}
              <span>
                {simulatedOffline
                  ? lang === 'vi'
                    ? 'Đang thử mất mạng (Bấm để nối mạng lại)'
                    : 'Offline Test Active (Go Online)'
                  : t.offlineModeSim}
              </span>
            </button>
          )}

          {!isArchived && (
            <button
              type="button"
              onClick={onOpenComposer}
              className="min-h-[44px] px-3.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              {lang === 'vi' ? '+ Ghi giao dịch' : '+ Record Entry'}
            </button>
          )}

          <button
            type="button"
            onClick={handleFlush}
            disabled={syncing || isArchived || workspaceQueue.length === 0 || simulatedOffline}
            className="min-h-[44px] px-4 rounded-xl bg-brand text-white text-xs font-semibold hover:bg-brand-hover disabled:opacity-40 inline-flex items-center gap-1.5"
          >
            <CloudUpload className="w-4 h-4" />
            <span>
              {syncing
                ? '...'
                : lang === 'vi'
                  ? `Đồng bộ ngay (${workspaceQueue.length})`
                  : `Sync Queue (${workspaceQueue.length})`}
            </span>
          </button>
        </div>
      </section>

      {/* IndexedDB Queued Items */}
      {failedItems.length > 0 && (
        <section
          data-testid="offline-sync-failures"
          className="bg-rose-50 border border-rose-200 rounded-2xl p-4 space-y-2"
        >
          <div className="flex items-center gap-2 text-xs font-bold text-rose-900">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>{formatText(t.offlineSync.failedBannerTitle, { count: failedItems.length })}</span>
          </div>
          <p className="text-xs text-rose-800">{t.offlineSync.failedBannerBody}</p>
          <ul className="space-y-1 text-xs text-rose-900 list-disc pl-5">
            {failedItems.map((f) => (
              <li key={f.client_tx_id}>
                <strong>{f.title}:</strong> {f.error}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <h4 className="text-sm font-bold text-slate-900">
            {lang === 'vi' ? 'Giao dịch đang chờ đồng bộ' : 'Pending Offline Entries'}
          </h4>
          <span className="font-mono text-xs text-slate-500">{workspaceQueue.length}</span>
        </div>

        <div className="divide-y divide-slate-100">
          {workspaceQueue.map((item) => {
            const targetCycle = cycles.find((c) => c.id === item.cycle_id);
            const willConflict = !targetCycle || targetCycle.status !== 'OPEN';
            return (
              <div key={item.client_tx_id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <div className="text-xs text-slate-500">
                    {t.txTypes[item.tx_type]} ·{' '}
                    {targetCycle ? `${targetCycle.name} (${t.cycleStatuses[targetCycle.status]})` : ''}
                    {willConflict && (
                      <span className="text-amber-700 font-semibold">
                        {' '}
                        · {lang === 'vi' ? 'Kỳ này đã khóa, cần chuyển sang kỳ mở khi đồng bộ' : 'Cycle locked — needs reassignment'}
                      </span>
                    )}
                  </div>
                  <div className="text-sm font-semibold text-slate-900 mt-0.5">{item.title}</div>
                  <div className="text-xs text-slate-500">
                    {lang === 'vi' ? 'Lưu lúc' : 'Saved'}: <span className="font-mono tabular-nums">{formatDateTime(item.queued_at)}</span>
                  </div>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <span className="font-mono text-sm font-bold text-slate-900">
                    {formatCurrency(item.base_amount, workspace.base_currency)}
                  </span>
                  <button
                    type="button"
                    onClick={async () => {
                      await removeOfflineTx(item.client_tx_id);
                      setFailedItems((prev) => prev.filter((f) => f.client_tx_id !== item.client_tx_id));
                      onRefreshQueue();
                      onToast(lang === 'vi' ? 'Đã xóa khỏi danh sách chờ trên máy.' : 'Removed from offline queue.');
                    }}
                    className="min-h-[38px] min-w-[38px] rounded-lg border border-slate-200 flex items-center justify-center text-slate-500 hover:text-red-600"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            );
          })}
          {workspaceQueue.length === 0 && (
            <div className="p-8 text-center text-xs text-slate-500">
              {lang === 'vi'
                ? 'Chưa có giao dịch nào đang chờ đồng bộ trên máy.'
                : 'No offline entries waiting to sync.'}
            </div>
          )}
        </div>
      </section>

      {/* Off-Cycle Held Entries */}
      <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <h4 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-600" />
            <span>{lang === 'vi' ? 'Giao dịch cần xử lý (kỳ đã khóa)' : 'Entries Needing Review (Locked Cycle)'}</span>
          </h4>
          <span className="font-mono text-xs text-amber-700 font-semibold">{activeQuarantine.length}</span>
        </div>

        <div className="divide-y divide-slate-100">
          {activeQuarantine.map((q) => {
            const origCycle = cycles.find((c) => c.id === q.target_cycle_id);
            return (
              <div key={q.id} className="p-4 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                  <div>
                    <div className="text-sm font-semibold text-slate-900">{q.title}</div>
                    <div className="text-xs text-amber-800 mt-0.5">{q.reason}</div>
                  </div>
                  <span className="font-mono text-sm font-bold text-slate-900 shrink-0">
                    {formatCurrency(q.base_amount, workspace.base_currency)}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {openCycles[0] && (
                    <button
                      type="button"
                      disabled={busyId === q.id || isArchived}
                      onClick={async () => {
                        if (busyId || isArchived || !actorMember) return;
                        setBusyId(q.id);
                        try {
                          await resolveQuarantinedItem({
                            workspace,
                            quarantined: q,
                            action: 'MOVE_TO_CYCLE',
                            targetOpenCycle: openCycles[0],
                            members,
                            actor: actorMember,
                          });
                          onToast(
                            lang === 'vi'
                              ? `Đã chuyển giao dịch sang kỳ đang mở: ${openCycles[0].name}`
                              : `Moved to ${openCycles[0].name}.`,
                          );
                        } catch (err) {
                          onToast((err as Error).message);
                        } finally {
                          setBusyId('');
                        }
                      }}
                      className="min-h-[38px] px-3.5 rounded-xl bg-brand text-white hover:bg-brand-hover text-xs font-semibold"
                    >
                      {lang === 'vi'
                        ? `Chuyển sang ${openCycles[0].name}`
                        : `Move to ${openCycles[0].name}`}
                    </button>
                  )}

                  {isAdminRole && origCycle && origCycle.status === 'SETTLING' && (
                    <button
                      type="button"
                      disabled={busyId === q.id || isArchived}
                      onClick={async () => {
                        if (busyId || isArchived || !actorMember) return;
                        setBusyId(q.id);
                        try {
                          await transitionCycleState({
                            workspace,
                            cycle: origCycle,
                            targetStatus: 'OPEN',
                            actor: actorMember,
                          });
                          await resolveQuarantinedItem({
                            workspace,
                            quarantined: q,
                            action: 'MOVE_TO_CYCLE',
                            targetOpenCycle: { ...origCycle, status: 'OPEN' },
                            members,
                            actor: actorMember,
                          });
                          onToast(lang === 'vi' ? 'Đã mở lại kỳ gốc và ghi sổ.' : 'Reopened cycle & posted.');
                        } catch (err) {
                          onToast((err as Error).message);
                        } finally {
                          setBusyId('');
                        }
                      }}
                      className="min-h-[38px] px-3.5 rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-800 text-xs font-semibold inline-flex items-center gap-1"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>{lang === 'vi' ? 'Mở lại kỳ cũ & Lưu giao dịch' : 'Reopen & Save'}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={busyId === q.id || isArchived}
                    onClick={async () => {
                      if (busyId || isArchived || !actorMember) return;
                      setBusyId(q.id);
                      try {
                        await resolveQuarantinedItem({
                          workspace,
                          quarantined: q,
                          action: 'DISCARD',
                          members,
                          actor: actorMember,
                        });
                        onToast(lang === 'vi' ? 'Đã hủy giao dịch lưu tạm.' : 'Discarded saved entry.');
                      } catch (err) {
                        onToast((err as Error).message);
                      } finally {
                        setBusyId('');
                      }
                    }}
                    className="min-h-[38px] px-3 rounded-xl border border-slate-200 text-xs text-slate-600 hover:text-red-600"
                  >
                    {lang === 'vi' ? 'Hủy bỏ' : 'Discard'}
                  </button>
                </div>
              </div>
            );
          })}
          {activeQuarantine.length === 0 && (
            <div className="p-8 text-center text-xs text-slate-500">
              {lang === 'vi' ? 'Không có giao dịch nào bị lệch kỳ cần xử lý.' : 'No off-cycle entries needing review.'}
            </div>
          )}
        </div>
      </section>

      {/* Device Capabilities Card (Advanced Mode Only) */}
      {advancedMode && (
        <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-2">
          <h4 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <Smartphone className="w-4 h-4 text-emerald-600" />
            <span>{lang === 'vi' ? 'Thiết bị & Tính năng hỗ trợ' : 'Device & Supported Features'}</span>
          </h4>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs pt-1">
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl">
              <div className="text-slate-500">{lang === 'vi' ? 'Đang dùng trên' : 'Platform'}</div>
              <div className="font-semibold text-slate-900 mt-0.5">
                {platform.isNativeCapacitor
                  ? lang === 'vi'
                    ? 'Ứng dụng di động'
                    : 'Mobile App'
                  : lang === 'vi'
                    ? 'Trình duyệt web'
                    : 'Web Browser'}
              </div>
            </div>
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl">
              <div className="text-slate-500">{lang === 'vi' ? 'Chia sẻ ảnh & link' : 'Share Photos & Links'}</div>
              <div className="font-semibold text-slate-900 mt-0.5">
                {platform.isNativeCapacitor || platform.supportsWebShare
                  ? lang === 'vi'
                    ? 'Chia sẻ trực tiếp trên máy'
                    : 'Direct Device Sharing'
                  : lang === 'vi'
                    ? 'Tải ảnh & chép link'
                    : 'Download & Copy Link'}
              </div>
            </div>
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl">
              <div className="text-slate-500">{lang === 'vi' ? 'Quét mã QR' : 'QR Scanner'}</div>
              <div className="font-semibold text-slate-900 mt-0.5">
                {platform.isNativeCapacitor || platform.supportsBarcodeDetector
                  ? lang === 'vi'
                    ? 'Hỗ trợ quét trực tiếp bằng camera'
                    : 'Live Camera Scan Supported'
                  : lang === 'vi'
                    ? 'Hỗ trợ dán mã VietQR'
                    : 'Paste VietQR Supported'}
              </div>
            </div>
          </div>
        </section>
      )}
    </div>
  );
};
