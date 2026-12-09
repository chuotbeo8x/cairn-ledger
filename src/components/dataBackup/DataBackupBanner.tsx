import React, { useState } from 'react';
import { CloudOff } from 'lucide-react';
import type { Lang } from '../../types/ledger.ts';
import { useBackupClock, useDataBackupState } from '../../hooks/useDataBackup.ts';
import { backupNowFromTap } from '../../services/dataBackup/dataBackupService.ts';
import { daysSince } from '../../services/dataBackup/dataBackupSchedule.ts';

interface DataBackupBannerProps {
  lang: Lang;
}

/** One-tap reminder when the data backup is due but Drive permission has expired, or Drive is full. */
export const DataBackupBanner: React.FC<DataBackupBannerProps> = ({ lang }) => {
  const backup = useDataBackupState();
  const [busy, setBusy] = useState(false);
  const now = useBackupClock(backup);
  const vi = lang === 'vi';

  if (!backup.supported || !backup.configured || !backup.connected || !backup.enabled) return null;
  if (!backup.online || backup.running) return null;
  const isQuota = backup.error === 'quota';
  if (!isQuota && !backup.needsTap) return null;

  const days = daysSince(backup.lastSuccessAt, now);
  let message: string;
  if (isQuota) {
    message = vi
      ? 'Google Drive đã đầy, chưa sao lưu được. Hãy dọn bớt Drive rồi bấm Sao lưu ngay.'
      : 'Google Drive is full, so the backup did not run. Free up space, then tap Back up now.';
  } else if (backup.error === 'auth') {
    message = vi
      ? 'Mất kết nối Google Drive. Kết nối lại để tiếp tục sao lưu.'
      : 'Lost access to Google Drive. Reconnect to keep backing up.';
  } else if (!backup.lastSuccessAt) {
    message = vi ? 'Chưa sao lưu dữ liệu lên Drive.' : 'Your data is not backed up to Drive yet.';
  } else if (days >= 1) {
    message = vi ? `Đã ${days} ngày chưa sao lưu dữ liệu.` : `Data not backed up for ${days} days.`;
  } else {
    message = vi ? 'Có dữ liệu mới chưa sao lưu.' : 'New data is not backed up yet.';
  }

  const handleTap = () => {
    setBusy(true);
    // Opens the Google window synchronously inside this tap when permission expired.
    backupNowFromTap()
      .catch(() => undefined)
      .finally(() => setBusy(false));
  };

  return (
    <div
      role="status"
      className={`mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 ${
        isQuota ? 'border-red-200 bg-red-50' : 'border-amber-200 bg-amber-50'
      }`}
      data-testid="data-backup-banner"
    >
      <span
        className={`inline-flex items-center gap-2 text-xs font-semibold ${isQuota ? 'text-red-900' : 'text-amber-900'}`}
      >
        <CloudOff className="w-4 h-4 shrink-0" aria-hidden="true" />
        <span>{message}</span>
      </span>
      <button
        type="button"
        disabled={busy}
        onClick={handleTap}
        className={`min-h-[44px] px-3.5 rounded-xl text-white text-xs font-semibold disabled:opacity-60 ${
          isQuota ? 'bg-red-600 hover:bg-red-700' : 'bg-amber-600 hover:bg-amber-700'
        }`}
      >
        {vi ? 'Sao lưu ngay' : 'Back up now'}
      </button>
    </div>
  );
};
