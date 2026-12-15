/**
 * On-device waiting room for receipt files that have not reached Google Drive yet.
 * Uses its own IndexedDB database so the existing offline queue schema stays untouched.
 */

const DB_NAME = 'cairn_receipt_backup_v1';
const DB_VERSION = 1;
const STORE_RECEIPTS = 'receipt_queue';

export type ReceiptQueueStatus = 'pending' | 'failed';

export type ReceiptBackupErrorKind =
  | ''
  | 'auth'
  | 'rate'
  | 'quota'
  | 'notFound'
  | 'network'
  | 'server'
  | 'forbidden'
  | 'other';

export interface QueuedReceipt {
  /** Transaction id, or the offline client id while the transaction itself is still queued. */
  transaction_id: string;
  awaiting_transaction: boolean;
  workspace_id: string;
  workspace_name: string;
  owner_uid: string;
  uploader_name: string;
  file_name: string;
  mime_type: string;
  data: ArrayBuffer;
  size: number;
  sha256: string;
  occurred_at: string;
  base_amount: number;
  title: string;
  tax_code: string;
  invoice_number: string;
  status: ReceiptQueueStatus;
  attempts: number;
  last_error: ReceiptBackupErrorKind;
  next_attempt_at: number;
  queued_at: string;
  updated_at: string;
}

export type QueuedReceiptSummary = Omit<QueuedReceipt, 'data'>;

let cachedDbPromise: Promise<IDBDatabase> | null = null;

function openReceiptDb(): Promise<IDBDatabase> {
  if (cachedDbPromise) return cachedDbPromise;
  cachedDbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      cachedDbPromise = null;
      reject(new Error('IndexedDB is unavailable in this environment'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_RECEIPTS)) {
        const store = db.createObjectStore(STORE_RECEIPTS, { keyPath: 'transaction_id' });
        store.createIndex('by_owner', 'owner_uid', { unique: false });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onclose = () => {
        cachedDbPromise = null;
      };
      db.onversionchange = () => {
        db.close();
        cachedDbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      cachedDbPromise = null;
      reject(req.error ?? new Error('Failed to open receipt queue'));
    };
    req.onblocked = () => {
      cachedDbPromise = null;
      reject(new Error('Receipt queue blocked by another tab'));
    };
  });
  return cachedDbPromise;
}

function runWrite(work: (store: IDBObjectStore) => void): Promise<void> {
  return openReceiptDb().then(
    (db) =>
      new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_RECEIPTS, 'readwrite');
        work(tx.objectStore(STORE_RECEIPTS));
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('Receipt queue write failed'));
        tx.onabort = () => reject(tx.error ?? new Error('Receipt queue write aborted'));
      }),
  );
}

export function putQueuedReceipt(item: QueuedReceipt): Promise<void> {
  return runWrite((store) => {
    store.put(item);
  });
}

export function removeQueuedReceipt(transactionId: string): Promise<void> {
  return runWrite((store) => {
    store.delete(transactionId);
  });
}

export async function clearAllQueuedReceipts(): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  await runWrite((store) => {
    store.clear();
  });
}

export async function getQueuedReceipt(transactionId: string): Promise<QueuedReceipt | null> {
  const db = await openReceiptDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_RECEIPTS, 'readonly');
    const req = tx.objectStore(STORE_RECEIPTS).get(transactionId);
    req.onsuccess = () => resolve((req.result as QueuedReceipt | undefined) ?? null);
    req.onerror = () => reject(req.error ?? new Error('Receipt queue read failed'));
  });
}

export async function listQueuedReceipts(ownerUid: string): Promise<QueuedReceipt[]> {
  const db = await openReceiptDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_RECEIPTS, 'readonly');
    const req = tx.objectStore(STORE_RECEIPTS).index('by_owner').getAll(ownerUid);
    req.onsuccess = () => {
      const items = ((req.result as QueuedReceipt[]) || []).slice();
      items.sort((a, b) => a.queued_at.localeCompare(b.queued_at));
      resolve(items);
    };
    req.onerror = () => reject(req.error ?? new Error('Receipt queue read failed'));
  });
}

export function summarizeQueuedReceipt(item: QueuedReceipt): QueuedReceiptSummary {
  const { data: _data, ...rest } = item;
  return rest;
}

/** Test-only: drop the cached connection so a fresh fake IndexedDB can be used. */
export function resetReceiptQueueDbForTests(): void {
  cachedDbPromise = null;
}
