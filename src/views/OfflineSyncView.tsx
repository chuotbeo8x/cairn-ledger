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
import { formatCurrency } from '../core/ledgerMath.ts';
import { removeOfflineTx } from '../core/offlineDb.ts';
import { PlatformBridge } from '../core/platformBridge.ts';
import {
  flushOfflineQueueToServer,
  resolveQuarantinedItem,
  transitionCycleState,
} from '../services/ledgerService.ts';
import { useDict } from '../i18n/translations.ts';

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
  const platform = PlatformBridge.getPlatformInfo();

  const workspaceQueue = offlineQueue.filter((q) => q.workspace_id === workspace.id);
  const activeQuarantine = syncQuarantine.filter((q) => q.status === 'QUARANTINED');
  const openCycles = cycles.filter((c) => c.status === 'OPEN');

  const handleFlush = async () => {
    if (!actorMember || workspaceQueue.length === 0) return;
    if (simulatedOffline) {
      onToast(
        lang === 'vi'
          ? 'Hãy tắt "Giả lập mất mạng" trước khi đồng bộ lên máy chủ.'
          : 'Turn off Simulated Offline before syncing to server.',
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
      onRefreshQueue();
      onToast(
        lang === 'vi'
          ? `Đồng bộ hoàn tất: ${res.synced} ghi sổ thành công · ${res.quarantined} cách ly SYNC_CONFLICT.`
          : `Sync complete: ${res.synced} posted, ${res.quarantined} quarantined.`,
      );
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setSyncing(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Offline Simulator & IndexedDB Status */}
      <section className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          {advancedMode && (
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <Database className="w-4 h-4 text-emerald-600" />
              <span className="font-semibold text-slate-900">IndexedDB (`cairn_ledger_offline_v1`)</span>
              <span>·</span>
              <span>{lang === 'vi' ? platform.labelVi : platform.labelEn}</span>
            </div>
          )}
          <h3 className="text-base font-bold text-slate-900">
            {lang === 'vi' ? 'Đồng bộ Giao dịch Ngoại tuyến' : 'Offline Transaction Sync'}
          </h3>
          <p className="text-xs text-slate-500">
            {advancedMode
              ? lang === 'vi'
                ? 'Bật chế độ giả lập mất mạng → Ghi giao dịch (lưu thật vào IndexedDB) → Khóa kỳ → Đồng bộ lại để kiểm chứng cơ chế cách ly.'
                : 'Toggle offline simulator, queue entries in IndexedDB, then flush to test conflict quarantine.'
              : lang === 'vi'
                ? 'Các giao dịch ghi khi mất mạng được lưu an toàn trên thiết bị này và tự động gửi lên khi bạn bấm Đồng bộ.'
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
                    ? 'Đang giả lập Mất mạng (Nhấn để nối mạng)'
                    : 'Simulated Offline (Go Online)'
                  : t.offlineModeSim}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={onOpenComposer}
            className="min-h-[44px] px-3.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            {lang === 'vi' ? '+ Ghi giao dịch' : '+ Record Entry'}
          </button>

          <button
            type="button"
            onClick={handleFlush}
            disabled={syncing || workspaceQueue.length === 0 || simulatedOffline}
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
                  <div className="text-xs text-slate-500 font-mono">
                    {item.client_tx_id} · {t.txTypes[item.tx_type]} ·{' '}
                    {targetCycle ? `${targetCycle.name} (${targetCycle.status})` : item.cycle_id}
                    {willConflict && (
                      <span className="text-amber-700 font-semibold"> · Dự báo SYNC_CONFLICT</span>
                    )}
                  </div>
                  <div className="text-sm font-semibold text-slate-900 mt-0.5">{item.title}</div>
                  <div className="text-xs text-slate-500">
                    {lang === 'vi' ? 'Lưu lúc' : 'Queued'}: {item.queued_at.slice(0, 19).replace('T', ' ')}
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
                      onRefreshQueue();
                      onToast(lang === 'vi' ? 'Đã xóa khỏi hàng đợi IndexedDB.' : 'Removed from offline queue.');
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
                ? 'Hàng đợi IndexedDB đang trống. Bật "Giả lập mất mạng" và ghi thử một khoản chi để kiểm tra.'
                : 'IndexedDB queue is empty. Enable Simulate Offline and log a transaction to test.'}
            </div>
          )}
        </div>
      </section>

      {/* SYNC_CONFLICT Quarantine */}
      <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <h4 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-600" />
            <span>{lang === 'vi' ? 'Khu vực Cách ly Xung đột (SYNC_CONFLICT Quarantine)' : 'SYNC_CONFLICT Quarantine'}</span>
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
                      disabled={busyId === q.id}
                      onClick={async () => {
                        if (!actorMember) return;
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

                  {origCycle && origCycle.status === 'SETTLING' && (
                    <button
                      type="button"
                      disabled={busyId === q.id}
                      onClick={async () => {
                        if (!actorMember) return;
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
                        } finally {
                          setBusyId('');
                        }
                      }}
                      className="min-h-[38px] px-3.5 rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-800 text-xs font-semibold inline-flex items-center gap-1"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>{lang === 'vi' ? 'Mở lại Kỳ N & Ghi sổ' : 'Reopen & Post'}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={busyId === q.id}
                    onClick={async () => {
                      if (!actorMember) return;
                      setBusyId(q.id);
                      try {
                        await resolveQuarantinedItem({
                          workspace,
                          quarantined: q,
                          action: 'DISCARD',
                          members,
                          actor: actorMember,
                        });
                        onToast(lang === 'vi' ? 'Đã hủy bản ghi cách ly.' : 'Discarded quarantined entry.');
                      } finally {
                        setBusyId('');
                      }
                    }}
                    className="min-h-[38px] px-3 rounded-xl border border-slate-200 text-xs text-slate-600 hover:text-red-600"
                  >
                    {lang === 'vi' ? 'Hủy bản ghi' : 'Discard'}
                  </button>
                </div>
              </div>
            );
          })}
          {activeQuarantine.length === 0 && (
            <div className="p-8 text-center text-xs text-slate-500">
              {lang === 'vi' ? 'Không có bản ghi xung đột nào bị cách ly.' : 'No quarantined sync conflicts.'}
            </div>
          )}
        </div>
      </section>

      {/* PlatformBridge Single-Codebase Readiness Card (Advanced Mode Only) */}
      {advancedMode && (
        <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-2">
          <h4 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <Smartphone className="w-4 h-4 text-emerald-600" />
            <span>{lang === 'vi' ? 'Trạng thái Cầu nối Đa nền tảng (PWA + Capacitor Bridge)' : 'PlatformBridge Runtime Capabilities'}</span>
          </h4>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs pt-1">
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl">
              <div className="text-slate-500">{lang === 'vi' ? 'Môi trường chạy' : 'Runtime'}</div>
              <div className="font-semibold text-slate-900 mt-0.5">{lang === 'vi' ? platform.labelVi : platform.labelEn}</div>
            </div>
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl">
              <div className="text-slate-500">Share Bridge</div>
              <div className="font-semibold text-slate-900 mt-0.5">
                {platform.isNativeCapacitor
                  ? 'Capacitor Native Share'
                  : platform.supportsWebShare
                    ? 'Web Share API Level 2'
                    : 'PNG Download + Clipboard'}
              </div>
            </div>
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl">
              <div className="text-slate-500">Camera QR Bridge</div>
              <div className="font-semibold text-slate-900 mt-0.5">
                {platform.isNativeCapacitor
                  ? 'Capacitor BarcodeScanner'
                  : platform.supportsBarcodeDetector
                    ? 'Web Camera + BarcodeDetector'
                    : 'Web Camera + EMVCo Parser'}
              </div>
            </div>
          </div>
        </section>
      )}
    </div>
  );
};
