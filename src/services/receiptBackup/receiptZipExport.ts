/**
 * "Tải tất cả hóa đơn (ZIP)": receipts still waiting on this device plus the ones this
 * member already saved to their own Drive, for one workspace.
 */
import { buildReceiptFileName } from './receiptFileNaming.ts';
import { DriveClient } from './driveApi.ts';
import { getValidAccessToken } from './driveAuth.ts';
import { listQueuedReceipts } from './receiptQueueDb.ts';
import type { ReceiptBackupRecord } from '../../types/ledger.ts';

export interface ReceiptZipResult {
  blob: Blob | null;
  fileCount: number;
  /** Drive files that could not be fetched (no permission yet, or a download error). */
  skippedCount: number;
}

function uniqueName(name: string, used: Set<string>): string {
  if (!used.has(name)) {
    used.add(name);
    return name;
  }
  const dot = name.lastIndexOf('.');
  const base = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  let i = 2;
  while (used.has(`${base}-${i}${ext}`)) i += 1;
  const next = `${base}-${i}${ext}`;
  used.add(next);
  return next;
}

export async function buildReceiptZip(params: {
  uid: string;
  workspaceId: string;
  workspaceName: string;
  records: ReceiptBackupRecord[];
  createClient?: (token: string) => DriveClient;
}): Promise<ReceiptZipResult> {
  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();
  const used = new Set<string>();
  let fileCount = 0;
  let skippedCount = 0;

  const queued = (await listQueuedReceipts(params.uid)).filter(
    (q) => q.workspace_id === params.workspaceId && !q.awaiting_transaction,
  );
  const queuedIds = new Set(queued.map((q) => q.transaction_id));
  for (const item of queued) {
    const name = buildReceiptFileName({
      workspaceName: item.workspace_name,
      transactionId: item.transaction_id,
      occurredAt: item.occurred_at,
      baseAmount: item.base_amount,
      title: item.title,
      taxCode: item.tax_code,
      invoiceNumber: item.invoice_number,
      originalFileName: item.file_name,
    });
    zip.file(uniqueName(name, used), item.data);
    fileCount += 1;
  }

  const mine = params.records.filter(
    (r) => r.uploaded_by_uid === params.uid && r.workspace_id === params.workspaceId && !queuedIds.has(r.transaction_id),
  );
  const token = getValidAccessToken();
  if (mine.length > 0 && !token) {
    skippedCount += mine.length;
  } else if (token) {
    const client = (params.createClient ?? ((t: string) => new DriveClient(t)))(token);
    for (const record of mine) {
      try {
        const data = await client.downloadFile(record.drive_file_id);
        zip.file(uniqueName(record.file_name, used), data);
        fileCount += 1;
      } catch {
        skippedCount += 1;
      }
    }
  }

  if (fileCount === 0) return { blob: null, fileCount, skippedCount };
  const blob = await zip.generateAsync({ type: 'blob' });
  return { blob, fileCount, skippedCount };
}
