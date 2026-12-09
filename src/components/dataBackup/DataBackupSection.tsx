import React, { useState } from 'react';
import type { Lang } from '../../types/ledger.ts';
import { useBackupClock, useDataBackupState } from '../../hooks/useDataBackup.ts';
import {
  backupNowFromTap,
  getDataBackupFolderUrl,
  listDriveBackupsFromTap,
  setDataBackupEnabledFromTap,
  setDataBackupFrequency,
  type DataBackupRunResult,
} from '../../services/dataBackup/dataBackupService.ts';
import type { DataBackupFrequency } from '../../services/dataBackup/dataBackupSchedule.ts';
import { formatBackupTime, formatCount } from '../../services/dataBackup/dataBackupFormat.ts';
import { DataBackupRestoreSheet, type RestoreListState } from './DataBackupRestoreSheet.tsx';

interface DataBackupSectionProps {
  lang: Lang;
  onToast?: (msg: string) => void;
}

/** Settings block: automatic JSON backup of every workspace to the user's Google Drive. */
export const DataBackupSection: React.FC<DataBackupSectionProps> = ({ lang, onToast }) => {
  const backup = useDataBackupState();
  const vi = lang === 'vi';
  const [restoreList, setRestoreList] = useState<RestoreListState | null>(null);
  const now = useBackupClock(backup);

  const announce = (result: DataBackupRunResult) => {
    if (result === 'uploaded') onToast?.(vi ? 'Đã sao lưu dữ liệu lên Drive.' : 'Data backed up to Drive.');
    if (result === 'unchanged') onToast?.(vi ? 'Không có gì mới để sao lưu.' : 'Nothing new to back up.');
  };

  const handleToggle = () => {
    // Turning on opens the Google window (when needed) inside this tap, then backs up.
    setDataBackupEnabledFromTap(!backup.enabled).then(announce).catch(() => undefined);
  };

  const handleBackupNow = () => {
    backupNowFromTap().then(announce).catch(() => undefined);
  };

  const handleFrequency = (frequency: DataBackupFrequency) => setDataBackupFrequency(frequency);

  const handleOpenRestore = () => {
    setRestoreList({ kind: 'loading' });
    listDriveBackupsFromTap()
      .then((items) => setRestoreList((cur) => (cur ? { kind: 'ready', items } : cur)))
      .catch(() => setRestoreList((cur) => (cur ? { kind: 'error' } : cur)));
  };

  const folderUrl = backup.folderId ? getDataBackupFolderUrl() : '';

  let statusLine = '';
  if (backup.running) {
    statusLine = vi ? 'Đang sao lưu…' : 'Backing up…';
  } else if (backup.error === 'empty') {
    statusLine = vi ? 'Chưa có dữ liệu để sao lưu.' : 'Nothing to back up yet.';
  } else if (backup.lastSuccessAt) {
    const when = formatBackupTime(backup.lastSuccessAt, now, lang);
    const summary = backup.lastSummary
      ? vi
        ? ` · ${formatCount(backup.lastSummary.workspaces, lang)} quỹ · ${formatCount(backup.lastSummary.transactions, lang)} giao dịch`
        : ` · ${formatCount(backup.lastSummary.workspaces, lang)} workspaces · ${formatCount(backup.lastSummary.transactions, lang)} transactions`
      : '';
    statusLine = vi ? `Sao lưu lần cuối: ${when}${summary}` : `Last backup: ${when}${summary}`;
  } else if (backup.enabled) {
    statusLine = vi ? 'Chưa có bản sao lưu nào.' : 'No backup yet.';
  }

  const checkedLine =
    !backup.running && backup.lastSuccessAt && backup.lastCheckedAt - backup.lastSuccessAt > 60_000
      ? vi
        ? `Đã kiểm tra ${formatBackupTime(backup.lastCheckedAt, now, lang)}, không có gì mới.`
        : `Checked ${formatBackupTime(backup.lastCheckedAt, now, lang)}, nothing new.`
      : '';

  let errorLine = '';
  if (!backup.running && backup.error === 'network') {
    errorLine = vi
      ? 'Chưa sao lưu được vì mất mạng. Có mạng lại app sẽ thử tiếp.'
      : 'Backup paused while offline. It will try again when you are back online.';
  } else if (!backup.running && backup.error === 'quota') {
    errorLine = vi ? 'Google Drive đã đầy, chưa sao lưu được.' : 'Google Drive is full, so the backup did not run.';
  } else if (!backup.running && backup.error === 'auth') {
    errorLine = vi
      ? 'Mất kết nối Google Drive. Kết nối lại để tiếp tục sao lưu.'
      : 'Lost access to Google Drive. Reconnect to keep backing up.';
  } else if (!backup.running && backup.error === 'other') {
    errorLine = vi ? 'Chưa sao lưu được. Hãy thử lại sau.' : 'Backup did not finish. Please try again later.';
  }

  if (!backup.supported) {
    return (
      <div className="border-t border-slate-200 pt-3" data-testid="data-backup-section">
        <p className="text-sm font-semibold text-slate-900">{vi ? 'Tự động sao lưu dữ liệu' : 'Automatic data backup'}</p>
        <p className="text-xs text-slate-600 mt-1">
          {vi
            ? 'Tự động sao lưu hiện chỉ có trên bản web. Bạn vẫn có thể Xuất toàn bộ (.json) bằng tay.'
            : 'Automatic backup is only on the web version for now. You can still use Export All (.json).'}
        </p>
      </div>
    );
  }

  const switchDisabled = !backup.connected || backup.running;
  const descriptionText =
    backup.frequency === 'weekly'
      ? vi
        ? 'Mỗi tuần lưu một bản toàn bộ sổ quỹ vào Drive của bạn.'
        : 'Saves a full copy of your ledger to your Drive every week.'
      : vi
        ? 'Mỗi ngày lưu một bản toàn bộ sổ quỹ vào Drive của bạn.'
        : 'Saves a full copy of your ledger to your Drive every day.';

  return (
    <div className="border-t border-slate-200 pt-3 space-y-2.5" data-testid="data-backup-section">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p id="data-backup-switch-label" className="text-sm font-semibold text-slate-900">
            {vi ? 'Tự động sao lưu dữ liệu' : 'Automatic data backup'}
          </p>
          <p className="text-xs text-slate-500 mt-0.5">{descriptionText}</p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={backup.enabled}
          aria-labelledby="data-backup-switch-label"
          disabled={switchDisabled}
          onClick={handleToggle}
          className="min-h-[44px] min-w-[52px] inline-flex items-center justify-center shrink-0 disabled:opacity-50"
        >
          <span
            className={`relative inline-block w-11 h-6 rounded-full transition-colors ${
              backup.enabled ? 'bg-brand' : 'bg-slate-300'
            }`}
          >
            <span
              className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${
                backup.enabled ? 'translate-x-5' : ''
              }`}
            />
          </span>
        </button>
      </div>

      {!backup.connected && (
        <p className="text-xs text-slate-600">
          {vi ? 'Kết nối Google Drive để bật tự sao lưu.' : 'Connect Google Drive to turn on automatic backup.'}
        </p>
      )}

      {backup.connected && backup.enabled && (
        <div className="flex gap-2" role="radiogroup" aria-label={vi ? 'Tần suất' : 'Frequency'}>
          {(['daily', 'weekly'] as const).map((freq) => (
            <button
              key={freq}
              type="button"
              role="radio"
              aria-checked={backup.frequency === freq}
              onClick={() => handleFrequency(freq)}
              className={`min-h-[44px] px-3.5 rounded-xl text-xs font-semibold border ${
                backup.frequency === freq
                  ? 'bg-brand/10 border-brand text-brand'
                  : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
              }`}
            >
              {freq === 'daily' ? (vi ? 'Mỗi ngày' : 'Daily') : vi ? 'Mỗi tuần' : 'Weekly'}
            </button>
          ))}
        </div>
      )}

      {backup.connected && statusLine && (
        <p className="text-xs text-slate-700" aria-live="polite">
          {statusLine}
        </p>
      )}
      {backup.connected && checkedLine && <p className="text-xs text-slate-500">{checkedLine}</p>}
      {backup.connected && errorLine && (
        <p role="alert" className="text-xs text-red-700">
          {errorLine}
        </p>
      )}

      {backup.connected && (
        <div className="flex flex-wrap gap-2">
          {backup.enabled && (
            <button
              type="button"
              disabled={backup.running}
              onClick={handleBackupNow}
              className="min-h-[44px] px-3.5 rounded-xl bg-brand text-white text-xs font-semibold hover:bg-brand-hover disabled:opacity-60"
            >
              {vi ? 'Sao lưu ngay' : 'Back up now'}
            </button>
          )}
          <button
            type="button"
            onClick={handleOpenRestore}
            className="min-h-[44px] px-3.5 rounded-xl bg-white border border-slate-300 text-slate-800 text-xs font-semibold hover:bg-slate-50"
          >
            {vi ? 'Khôi phục từ Drive' : 'Restore from Drive'}
          </button>
          {folderUrl && (
            <a
              href={folderUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[44px] px-3.5 inline-flex items-center rounded-xl bg-white border border-slate-300 text-slate-800 text-xs font-semibold hover:bg-slate-50"
            >
              {vi ? 'Mở thư mục trên Drive' : 'Open folder in Drive'}
            </a>
          )}
        </div>
      )}

      {restoreList && (
        <DataBackupRestoreSheet lang={lang} list={restoreList} onClose={() => setRestoreList(null)} />
      )}
    </div>
  );
};
