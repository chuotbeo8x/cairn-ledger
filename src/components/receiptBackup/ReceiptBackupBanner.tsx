import React, { useState } from 'react';
import { CloudOff } from 'lucide-react';
import type { Lang } from '../../types/ledger.ts';
import { useReceiptBackupState } from '../../hooks/useReceiptBackup.ts';
import {
  connectDrive,
  ensureDriveAccessFromTap,
  retryFailedReceipts,
} from '../../services/receiptBackup/receiptBackupService.ts';

interface ReceiptBackupBannerProps {
  lang: Lang;
}

/** Reminder strip when receipts are waiting on this device and a tap can move them along. */
export const ReceiptBackupBanner: React.FC<ReceiptBackupBannerProps> = ({ lang }) => {
  const backup = useReceiptBackupState();
  const [busy, setBusy] = useState(false);
  const vi = lang === 'vi';

  const waiting = backup.queue.filter((q) => !q.awaiting_transaction);
  const hasFailed = waiting.some((q) => q.status === 'failed');
  const needsTap = !backup.connection || backup.needsAuth || hasFailed;
  if (!backup.configured || waiting.length === 0 || !backup.online || !needsTap || backup.processing) return null;

  const handleTap = () => {
    setBusy(true);
    // Each action opens the Google popup synchronously within this tap when needed.
    const action = !backup.connection ? connectDrive() : hasFailed ? retryFailedReceipts() : ensureDriveAccessFromTap();
    action.catch(() => undefined).finally(() => setBusy(false));
  };

  return (
    <div
      role="status"
      className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5"
      data-testid="receipt-backup-banner"
    >
      <span className="inline-flex items-center gap-2 text-xs font-semibold text-amber-900">
        <CloudOff className="w-4 h-4" aria-hidden="true" />
        <span>
          {vi ? `Còn ${waiting.length} hóa đơn chưa sao lưu` : `${waiting.length} receipts not backed up yet`}
        </span>
      </span>
      <button
        type="button"
        disabled={busy}
        onClick={handleTap}
        className="min-h-[44px] px-3.5 rounded-xl bg-amber-600 text-white text-xs font-semibold hover:bg-amber-700 disabled:opacity-60"
      >
        {!backup.connection
          ? vi
            ? 'Kết nối Google Drive'
            : 'Connect Google Drive'
          : vi
            ? 'Sao lưu ngay'
            : 'Back up now'}
      </button>
    </div>
  );
};
