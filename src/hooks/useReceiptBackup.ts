import { useEffect, useSyncExternalStore } from 'react';
import {
  getReceiptBackupState,
  initReceiptBackup,
  subscribeReceiptBackup,
  watchReceiptBackupRecords,
  type ReceiptBackupState,
} from '../services/receiptBackup/receiptBackupService.ts';
import { reportClientError } from '../core/errorTelemetry.ts';

export function useReceiptBackupState(): ReceiptBackupState {
  return useSyncExternalStore(subscribeReceiptBackup, getReceiptBackupState, getReceiptBackupState);
}

/** Mount once in the signed-in shell: loads the device queue and watches the active workspace's records. */
export function useReceiptBackupSync(uid: string, workspaceId: string): void {
  useEffect(() => {
    if (!uid) return;
    initReceiptBackup(uid).catch((err) => reportClientError('Runtime', err, { operationType: 'receipt-backup-init' }));
  }, [uid]);

  useEffect(() => watchReceiptBackupRecords(workspaceId), [workspaceId]);
}
