import React, { useState } from 'react';
import { FileJson, X } from 'lucide-react';
import type { Lang } from '../../types/ledger.ts';
import { useBodyScrollLock } from '../../hooks/useBodyScrollLock.ts';
import { useEscapeKey } from '../../hooks/useEscapeKey.ts';
import { useBackupClock } from '../../hooks/useDataBackup.ts';
import {
  downloadDriveBackup,
  requestRestoreFromBackup,
  UnreadableBackupError,
  type DriveBackupListItem,
} from '../../services/dataBackup/dataBackupService.ts';
import { formatBackupTime, formatCount, formatFileSize } from '../../services/dataBackup/dataBackupFormat.ts';

export type RestoreListState =
  | { kind: 'loading' }
  | { kind: 'ready'; items: DriveBackupListItem[] }
  | { kind: 'error' };

interface DataBackupRestoreSheetProps {
  lang: Lang;
  list: RestoreListState;
  onClose: () => void;
}

/** "Chọn bản sao lưu": pick one Drive backup, then the import screen takes over. */
export const DataBackupRestoreSheet: React.FC<DataBackupRestoreSheetProps> = ({ lang, list, onClose }) => {
  const vi = lang === 'vi';
  const [openingId, setOpeningId] = useState('');
  const [error, setError] = useState('');
  useBodyScrollLock(true);
  useEscapeKey(!openingId, onClose);

  const handlePick = (item: DriveBackupListItem) => {
    setError('');
    setOpeningId(item.id);
    downloadDriveBackup(item.id)
      .then((data) => {
        requestRestoreFromBackup(data);
        onClose();
      })
      .catch((err) => {
        setError(
          err instanceof UnreadableBackupError
            ? vi
              ? 'Tệp này không đọc được. Hãy chọn bản khác.'
              : 'This file cannot be read. Please pick another one.'
            : vi
              ? 'Chưa tải được bản sao lưu. Kiểm tra mạng rồi thử lại.'
              : 'Could not download the backup. Check your connection and try again.',
        );
      })
      .finally(() => setOpeningId(''));
  };

  const now = useBackupClock(list);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/50 animate-fade-in"
      role="dialog"
      aria-modal="true"
      aria-labelledby="data-backup-restore-title"
      data-testid="data-backup-restore-sheet"
    >
      <div className="bg-white rounded-t-2xl sm:rounded-2xl shadow-2xl border border-slate-200 w-full max-w-lg max-h-[85dvh] flex flex-col overflow-hidden animate-sheet-in">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
          <h2 id="data-backup-restore-title" className="text-base font-bold text-slate-900">
            {vi ? 'Chọn bản sao lưu' : 'Choose a backup'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            disabled={Boolean(openingId)}
            aria-label={vi ? 'Đóng' : 'Close'}
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        <div className="px-5 py-4 overflow-y-auto space-y-2.5">
          <p className="text-xs text-slate-500">
            {vi
              ? 'Quỹ được khôi phục thành quỹ mới. Quỹ đang dùng không bị thay đổi.'
              : 'Workspaces are restored as new copies. Your current workspaces stay unchanged.'}
          </p>

          {list.kind === 'loading' && (
            <p className="text-sm text-slate-600 py-6 text-center">{vi ? 'Đang tải danh sách…' : 'Loading…'}</p>
          )}
          {list.kind === 'error' && (
            <p role="alert" className="text-sm text-red-700 py-6 text-center">
              {vi
                ? 'Chưa mở được Google Drive. Kiểm tra mạng rồi thử lại.'
                : 'Could not open Google Drive. Check your connection and try again.'}
            </p>
          )}
          {list.kind === 'ready' && list.items.length === 0 && (
            <p className="text-sm text-slate-600 py-6 text-center">
              {vi ? 'Chưa có bản sao lưu nào trên Drive này.' : 'No backups in this Drive yet.'}
            </p>
          )}
          {list.kind === 'ready' &&
            list.items.map((item) => {
              const when = item.modifiedTime ? Date.parse(item.modifiedTime) : 0;
              return (
                <button
                  key={item.id}
                  type="button"
                  disabled={Boolean(openingId)}
                  onClick={() => handlePick(item)}
                  className="w-full min-h-[56px] flex items-center gap-3 text-left rounded-xl border border-slate-200 px-3.5 py-3 hover:bg-slate-50 disabled:opacity-60"
                >
                  <FileJson className="w-5 h-5 text-brand shrink-0" aria-hidden="true" />
                  <span className="flex-1 min-w-0">
                    <span className="block text-sm font-semibold text-slate-900">
                      {when ? formatBackupTime(when, now, lang) : item.date}
                    </span>
                    <span className="block text-xs text-slate-500">
                      {vi
                        ? `${formatCount(item.workspaces, lang)} quỹ · ${formatCount(item.transactions, lang)} giao dịch · ${formatFileSize(item.size)}`
                        : `${formatCount(item.workspaces, lang)} workspaces · ${formatCount(item.transactions, lang)} transactions · ${formatFileSize(item.size)}`}
                    </span>
                  </span>
                  {openingId === item.id && (
                    <span className="text-xs text-slate-500">{vi ? 'Đang mở…' : 'Opening…'}</span>
                  )}
                </button>
              );
            })}

          {error && (
            <p role="alert" className="text-xs text-red-700">
              {error}
            </p>
          )}
        </div>
      </div>
    </div>
  );
};
