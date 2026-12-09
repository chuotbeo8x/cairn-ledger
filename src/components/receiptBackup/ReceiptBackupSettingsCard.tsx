import React, { useState } from 'react';
import { Cloud, CloudOff } from 'lucide-react';
import type { Lang } from '../../types/ledger.ts';
import { useReceiptBackupState } from '../../hooks/useReceiptBackup.ts';
import { connectDrive, disconnectDrive } from '../../services/receiptBackup/receiptBackupService.ts';
import { DriveAuthError } from '../../services/receiptBackup/driveAuth.ts';
import { DataBackupSection } from '../dataBackup/DataBackupSection.tsx';

interface ReceiptBackupSettingsCardProps {
  lang: Lang;
  onToast?: (msg: string) => void;
}

/**
 * Settings > "Sao lưu lên Google Drive": connect the member's own Drive, which then keeps
 * receipts and (when turned on) an automatic JSON backup of all data.
 */
export const ReceiptBackupSettingsCard: React.FC<ReceiptBackupSettingsCardProps> = ({ lang, onToast }) => {
  const backup = useReceiptBackupState();
  const [busy, setBusy] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [error, setError] = useState('');
  const vi = lang === 'vi';
  const waitingCount = backup.queue.filter((q) => !q.awaiting_transaction).length;

  const handleConnect = () => {
    setError('');
    setBusy(true);
    // connectDrive opens the Google popup synchronously inside this tap.
    connectDrive()
      .then(() => onToast?.(vi ? 'Đã kết nối Google Drive' : 'Google Drive connected'))
      .catch((err) => {
        if (err instanceof DriveAuthError && err.reason === 'popup_closed') return;
        setError(
          vi
            ? 'Chưa kết nối được Google Drive. Kiểm tra mạng rồi thử lại.'
            : 'Could not connect Google Drive. Check your connection and try again.',
        );
      })
      .finally(() => setBusy(false));
  };

  const handleDisconnect = () => {
    disconnectDrive();
    setConfirmDisconnect(false);
    onToast?.(vi ? 'Đã ngắt kết nối Google Drive' : 'Google Drive disconnected');
  };

  return (
    <div
      className="bg-white border border-slate-200/95 rounded-2xl p-4 sm:p-5 space-y-3 shadow-xs"
      data-testid="receipt-backup-settings"
    >
      <div>
        <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
          {backup.connection ? (
            <Cloud className="w-4 h-4 text-brand" aria-hidden="true" />
          ) : (
            <CloudOff className="w-4 h-4 text-slate-500" aria-hidden="true" />
          )}
          <span>{vi ? 'Sao lưu lên Google Drive' : 'Back up to Google Drive'}</span>
        </div>
        <p className="text-xs text-slate-500 mt-1">
          {vi
            ? 'Hóa đơn bạn đính kèm sẽ tự cất vào Google Drive của bạn. Bạn cũng có thể bật tự động sao lưu dữ liệu ở dưới.'
            : 'Receipts you attach are saved to your own Google Drive. You can also turn on automatic data backup below.'}
        </p>
      </div>

      {!backup.configured ? (
        <p className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2">
          {vi ? 'Bản này chưa bật sao lưu lên Google Drive.' : 'Google Drive backup is not enabled in this build.'}
        </p>
      ) : backup.connection ? (
        <div className="space-y-2.5">
          <p className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2 font-medium">
            {vi ? `Đã kết nối với ${backup.connection.email}` : `Connected as ${backup.connection.email}`}
          </p>
          {waitingCount > 0 && (
            <p className="text-xs text-amber-800">
              {vi ? `Còn ${waitingCount} hóa đơn chưa sao lưu` : `${waitingCount} receipts not backed up yet`}
            </p>
          )}
          {confirmDisconnect ? (
            <div className="border border-red-200 bg-red-50 rounded-xl p-3 space-y-2">
              <p className="text-xs text-red-900">
                {vi
                  ? 'Ngắt kết nối Google Drive? Hóa đơn đã cất vẫn nằm trên Drive của bạn.'
                  : 'Disconnect Google Drive? Receipts already saved stay in your Drive.'}
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={handleDisconnect}
                  className="min-h-[44px] px-3.5 rounded-xl bg-red-600 text-white text-xs font-semibold hover:bg-red-700"
                >
                  {vi ? 'Ngắt kết nối' : 'Disconnect'}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDisconnect(false)}
                  className="min-h-[44px] px-3.5 rounded-xl bg-white border border-slate-300 text-slate-800 text-xs font-semibold"
                >
                  {vi ? 'Giữ kết nối' : 'Keep connected'}
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmDisconnect(true)}
              className="min-h-[44px] px-3.5 rounded-xl bg-white border border-slate-300 text-slate-800 text-xs font-semibold hover:bg-slate-50"
            >
              {vi ? 'Ngắt kết nối' : 'Disconnect'}
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-2">
          {waitingCount > 0 && (
            <p className="text-xs text-amber-800">
              {vi ? `Còn ${waitingCount} hóa đơn chưa sao lưu` : `${waitingCount} receipts not backed up yet`}
            </p>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={handleConnect}
            className="min-h-[44px] px-4 rounded-xl bg-brand text-white text-xs font-semibold hover:bg-brand-hover disabled:opacity-60"
          >
            {vi ? 'Kết nối Google Drive' : 'Connect Google Drive'}
          </button>
          <p className="text-xs text-slate-500">
            {vi
              ? 'FundHub chỉ thấy các tệp do chính app tạo trong Drive của bạn. '
              : 'FundHub can only see files it creates in your Drive. '}
            <a
              href="/privacy/"
              target="_blank"
              rel="noopener noreferrer"
              className="text-brand underline underline-offset-2 hover:text-brand-hover"
            >
              {vi ? 'Xem Chính sách bảo mật' : 'See Privacy Policy'}
            </a>
          </p>
        </div>
      )}

      {error && (
        <p role="alert" className="text-xs text-red-700">
          {error}
        </p>
      )}

      {backup.configured && <DataBackupSection lang={lang} onToast={onToast} />}
    </div>
  );
};
