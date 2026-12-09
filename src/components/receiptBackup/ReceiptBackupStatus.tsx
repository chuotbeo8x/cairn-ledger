import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, Cloud, CloudOff, ExternalLink, RefreshCw } from 'lucide-react';
import type { Lang } from '../../types/ledger.ts';
import { useReceiptBackupState } from '../../hooks/useReceiptBackup.ts';
import {
  ensureDriveAccessFromTap,
  getReceiptStatus,
  retryFailedReceipts,
} from '../../services/receiptBackup/receiptBackupService.ts';

interface ReceiptBackupStatusProps {
  transactionId: string;
  lang: Lang;
}

/** Shows where a transaction's receipt stands: backed up, waiting, or needs a tap. */
export const ReceiptBackupStatus: React.FC<ReceiptBackupStatusProps> = ({ transactionId, lang }) => {
  const backup = useReceiptBackupState();
  const [busy, setBusy] = useState(false);
  const status = getReceiptStatus(backup, transactionId);
  const vi = lang === 'vi';

  if (status.kind === 'none') return null;

  const openLink = status.record ? (
    <a
      href={status.record.drive_web_url}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center gap-1 min-h-[32px] font-semibold text-brand hover:underline"
    >
      <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
      <span>{vi ? 'Mở trên Drive' : 'Open in Drive'}</span>
    </a>
  ) : null;

  const runTap = (action: () => Promise<unknown>) => {
    setBusy(true);
    // Started synchronously inside the tap so the Google popup is allowed.
    action().finally(() => setBusy(false));
  };

  const actionButton = (label: string, onClick: () => void) => (
    <button
      type="button"
      disabled={busy}
      onClick={onClick}
      className="inline-flex items-center gap-1 min-h-[32px] px-2.5 rounded-lg border border-slate-300 bg-white text-slate-800 font-semibold hover:bg-slate-50 disabled:opacity-60"
    >
      <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} aria-hidden="true" />
      <span>{label}</span>
    </button>
  );

  let icon: React.ReactNode;
  let text: string;
  let tone: string;
  let extra: React.ReactNode = null;

  switch (status.kind) {
    case 'backed_up':
      icon = <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />;
      text = vi ? 'Đã sao lưu' : 'Backed up';
      tone = 'text-emerald-700';
      extra = openLink;
      break;
    case 'backed_up_by_other':
      icon = <Cloud className="w-3.5 h-3.5" aria-hidden="true" />;
      text = vi
        ? `Hóa đơn nằm trong Drive của ${status.record?.uploaded_by_name || 'thành viên khác'}`
        : `Receipt is in ${status.record?.uploaded_by_name || 'another member'}'s Drive`;
      tone = 'text-slate-600';
      extra = openLink;
      break;
    case 'uploading':
      icon = <RefreshCw className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />;
      text = vi ? 'Đang sao lưu' : 'Backing up';
      tone = 'text-slate-600';
      break;
    case 'waiting_network':
      icon = <CloudOff className="w-3.5 h-3.5" aria-hidden="true" />;
      text = vi ? 'Đang chờ mạng' : 'Waiting for connection';
      tone = 'text-amber-800';
      break;
    case 'needs_permission':
      icon = <CloudOff className="w-3.5 h-3.5" aria-hidden="true" />;
      text = vi ? 'Chưa sao lưu' : 'Not backed up';
      tone = 'text-amber-800';
      extra = actionButton(vi ? 'Sao lưu ngay' : 'Back up now', () => runTap(ensureDriveAccessFromTap));
      break;
    case 'not_backed_up':
      icon = <CloudOff className="w-3.5 h-3.5" aria-hidden="true" />;
      text = vi
        ? 'Chưa sao lưu. Kết nối Google Drive trong Cài đặt để cất hóa đơn an toàn.'
        : 'Not backed up. Connect Google Drive in Settings to keep receipts safe.';
      tone = 'text-amber-800';
      break;
    case 'drive_full':
      icon = <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />;
      text = vi
        ? 'Google Drive của bạn đã đầy. Dọn bớt rồi bấm Thử lại.'
        : 'Your Google Drive is full. Free up space, then tap Try again.';
      tone = 'text-red-700';
      extra = actionButton(vi ? 'Thử lại' : 'Try again', () => runTap(retryFailedReceipts));
      break;
    case 'failed':
    default:
      icon = <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />;
      text = vi ? 'Chưa sao lưu được' : 'Could not back up';
      tone = 'text-red-700';
      extra = actionButton(vi ? 'Thử lại' : 'Try again', () => runTap(retryFailedReceipts));
      break;
  }

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs" data-testid="receipt-backup-status">
      <span className={`inline-flex items-center gap-1.5 font-medium ${tone}`}>
        {icon}
        <span>{text}</span>
      </span>
      {extra}
    </div>
  );
};
