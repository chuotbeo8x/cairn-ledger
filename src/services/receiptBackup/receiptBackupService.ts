/**
 * Receipt backup orchestrator: keeps receipt files on the device until they reach
 * the uploader's own Google Drive, retries with backoff, and records where each file went.
 *
 * UI reads state through `subscribeReceiptBackup` / `getReceiptBackupState`
 * (see hooks/useReceiptBackup.ts).
 */
import { collection, doc, onSnapshot, query, setDoc, where } from '../../lib/dataStore.ts';
import { db } from '../../lib/firebase.ts';
import { reportClientError } from '../../core/errorTelemetry.ts';
import type { ReceiptBackupRecord } from '../../types/ledger.ts';
import {
  APP_PROPERTY_SHA,
  APP_PROPERTY_TX,
  APP_PROPERTY_WORKSPACE,
  DriveApiError,
  DriveClient,
} from './driveApi.ts';
import {
  clearAccessToken,
  getValidAccessToken,
  isDriveBackupConfigured,
  preloadGoogleIdentity,
  requestDriveAccess,
  revokeDriveAccess,
} from './driveAuth.ts';
import { buildReceiptFileName, buildReceiptFolderPath, guessReceiptMimeType } from './receiptFileNaming.ts';
import {
  getQueuedReceipt,
  listQueuedReceipts,
  putQueuedReceipt,
  removeQueuedReceipt,
  summarizeQueuedReceipt,
  type QueuedReceipt,
  type QueuedReceiptSummary,
  type ReceiptBackupErrorKind,
} from './receiptQueueDb.ts';

export const MAX_UPLOAD_ATTEMPTS = 6;
const MAX_BACKOFF_MS = 64_000;
const CONNECTION_STORAGE_PREFIX = 'cairn_drive_backup_v1:';

export interface DriveConnection {
  email: string;
  connectedAt: string;
}

export interface ReceiptBackupState {
  uid: string;
  configured: boolean;
  connection: DriveConnection | null;
  queue: QueuedReceiptSummary[];
  recordsWorkspaceId: string;
  records: Record<string, ReceiptBackupRecord>;
  needsAuth: boolean;
  processing: boolean;
  online: boolean;
}

interface StoredConnection {
  email: string;
  connected_at: string;
  folders: Record<string, string>;
}

interface ServiceDeps {
  createClient: (token: string) => DriveClient;
  writeRecord: (record: ReceiptBackupRecord) => Promise<void>;
  now: () => number;
  random: () => number;
  schedule: (fn: () => void, delayMs: number) => unknown;
  isOnline: () => boolean;
}

const defaultDeps: ServiceDeps = {
  createClient: (token) => new DriveClient(token),
  writeRecord: (record) =>
    setDoc(doc(db, 'workspaces', record.workspace_id, 'receipt_backups', record.transaction_id), record),
  now: () => Date.now(),
  random: () => Math.random(),
  schedule: (fn, delayMs) => setTimeout(fn, delayMs),
  isOnline: () => (typeof navigator === 'undefined' ? true : navigator.onLine !== false),
};

let deps: ServiceDeps = defaultDeps;

const initialState = (): ReceiptBackupState => ({
  uid: '',
  configured: isDriveBackupConfigured(),
  connection: null,
  queue: [],
  recordsWorkspaceId: '',
  records: {},
  needsAuth: false,
  processing: false,
  online: true,
});

let state: ReceiptBackupState = initialState();
const listeners = new Set<() => void>();
let processing: Promise<void> | null = null;
let rerunRequested = false;
let onlineListenerAttached = false;

function setState(patch: Partial<ReceiptBackupState>): void {
  state = { ...state, ...patch };
  listeners.forEach((listener) => listener());
}

export function subscribeReceiptBackup(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getReceiptBackupState(): ReceiptBackupState {
  return state;
}

// ---------- Connection (device-local, per FundHub user) ----------

function storageKey(uid: string): string {
  return `${CONNECTION_STORAGE_PREFIX}${uid}`;
}

function loadStoredConnection(uid: string): StoredConnection | null {
  if (!uid || typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(storageKey(uid));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredConnection>;
    if (!parsed || typeof parsed.email !== 'string') return null;
    return {
      email: parsed.email,
      connected_at: typeof parsed.connected_at === 'string' ? parsed.connected_at : '',
      folders: parsed.folders && typeof parsed.folders === 'object' ? parsed.folders : {},
    };
  } catch {
    return null;
  }
}

function saveStoredConnection(uid: string, value: StoredConnection | null): void {
  if (!uid || typeof localStorage === 'undefined') return;
  try {
    if (value) localStorage.setItem(storageKey(uid), JSON.stringify(value));
    else localStorage.removeItem(storageKey(uid));
  } catch (err) {
    reportClientError('Runtime', err, { operationType: 'receipt-backup-storage' });
  }
}

function toConnection(stored: StoredConnection | null): DriveConnection | null {
  return stored ? { email: stored.email, connectedAt: stored.connected_at } : null;
}

// ---------- Queue helpers ----------

async function refreshQueue(): Promise<void> {
  if (!state.uid) return;
  try {
    const items = await listQueuedReceipts(state.uid);
    setState({ queue: items.map(summarizeQueuedReceipt) });
  } catch (err) {
    reportClientError('Runtime', err, { operationType: 'receipt-backup-queue' });
  }
}

export function computeBackoffMs(attempts: number, random: () => number = Math.random): number {
  const exponential = 2 ** Math.max(0, attempts) * 1000;
  return Math.min(exponential + Math.floor(random() * 1000), MAX_BACKOFF_MS);
}

function errorKindOf(err: unknown): Exclude<ReceiptBackupErrorKind, ''> {
  return err instanceof DriveApiError ? err.kind : 'other';
}

const RETRYABLE: ReadonlySet<ReceiptBackupErrorKind> = new Set(['rate', 'server', 'network', 'notFound', 'other']);

// ---------- Public API ----------

export function resetReceiptBackupSession(): void {
  clearAccessToken();
  processing = null;
  rerunRequested = false;
  state = initialState();
  listeners.forEach((listener) => listener());
}

export async function initReceiptBackup(uid: string): Promise<void> {
  const stored = loadStoredConnection(uid);
  setState({
    uid,
    configured: isDriveBackupConfigured(),
    connection: toConnection(stored),
    needsAuth: false,
    online: deps.isOnline(),
  });
  if (!onlineListenerAttached && typeof window !== 'undefined') {
    onlineListenerAttached = true;
    window.addEventListener('online', () => {
      setState({ online: true });
      void processReceiptQueue();
    });
    window.addEventListener('offline', () => setState({ online: false }));
  }
  if (stored && isDriveBackupConfigured()) {
    // Load the Google script early so a later tap can open the popup immediately.
    preloadGoogleIdentity().catch((err) => reportClientError('Runtime', err, { operationType: 'receipt-backup-gis' }));
  }
  await refreshQueue();
  await processReceiptQueue();
}

export interface EnqueueReceiptParams {
  data: ArrayBuffer;
  fileName: string;
  mimeType: string;
  sha256: string;
  transactionId: string;
  awaitingTransaction?: boolean;
  workspaceId: string;
  workspaceName: string;
  ownerUid: string;
  uploaderName: string;
  occurredAt: string;
  baseAmount: number;
  title: string;
  taxCode: string;
  invoiceNumber: string;
}

export async function enqueueReceipt(params: EnqueueReceiptParams): Promise<void> {
  const nowIso = new Date(deps.now()).toISOString();
  const item: QueuedReceipt = {
    transaction_id: params.transactionId,
    awaiting_transaction: Boolean(params.awaitingTransaction),
    workspace_id: params.workspaceId,
    workspace_name: params.workspaceName,
    owner_uid: params.ownerUid,
    uploader_name: params.uploaderName,
    file_name: params.fileName,
    mime_type: guessReceiptMimeType(params.fileName, params.mimeType),
    data: params.data,
    size: params.data.byteLength,
    sha256: params.sha256,
    occurred_at: params.occurredAt,
    base_amount: params.baseAmount,
    title: params.title,
    tax_code: params.taxCode,
    invoice_number: params.invoiceNumber,
    status: 'pending',
    attempts: 0,
    last_error: '',
    next_attempt_at: 0,
    queued_at: nowIso,
    updated_at: nowIso,
  };
  await putQueuedReceipt(item);
  await refreshQueue();
  void processReceiptQueue();
}

/** An offline-saved transaction got its real id: move its receipt over and let it upload. */
export async function relinkQueuedReceipt(clientTxId: string, transactionId: string): Promise<void> {
  try {
    const item = await getQueuedReceipt(clientTxId);
    if (!item) return;
    await putQueuedReceipt({
      ...item,
      transaction_id: transactionId,
      awaiting_transaction: false,
      updated_at: new Date(deps.now()).toISOString(),
    });
    if (clientTxId !== transactionId) {
      await removeQueuedReceipt(clientTxId);
    }
  } catch (err) {
    // Never block the offline transaction sync because of the receipt copy.
    reportClientError('Runtime', err, { operationType: 'receipt-backup-relink' });
    return;
  }
  await refreshQueue();
  void processReceiptQueue();
}

export function processReceiptQueue(): Promise<void> {
  if (processing) {
    rerunRequested = true;
    return processing;
  }
  processing = runQueue()
    .catch((err) => {
      reportClientError('Runtime', err, { operationType: 'receipt-backup-process' });
      setState({ processing: false });
    })
    .finally(() => {
      processing = null;
      if (rerunRequested) {
        rerunRequested = false;
        void processReceiptQueue();
      }
    });
  return processing;
}

async function runQueue(): Promise<void> {
  const uid = state.uid;
  if (!uid) return;
  const items = await listQueuedReceipts(uid);
  const now = deps.now();
  const due = items.filter((i) => !i.awaiting_transaction && i.status === 'pending' && i.next_attempt_at <= now);
  if (!state.connection || due.length === 0) {
    setState({ queue: items.map(summarizeQueuedReceipt), needsAuth: false });
    return;
  }
  const online = deps.isOnline();
  if (!online) {
    setState({ online: false, queue: items.map(summarizeQueuedReceipt) });
    return;
  }
  const token = getValidAccessToken(now);
  if (!token) {
    setState({ online: true, needsAuth: true, queue: items.map(summarizeQueuedReceipt) });
    return;
  }

  setState({ online: true, needsAuth: false, processing: true });
  const stored = loadStoredConnection(uid) ?? {
    email: state.connection.email,
    connected_at: state.connection.connectedAt,
    folders: {},
  };
  const client = deps.createClient(token);

  for (const item of due) {
    try {
      await uploadOne(client, item, stored.folders);
      saveStoredConnection(uid, stored);
    } catch (err) {
      const kind = errorKindOf(err);
      if (kind === 'auth') {
        clearAccessToken();
        setState({ needsAuth: true });
        break;
      }
      if (kind === 'notFound') {
        // A folder was deleted in Drive: forget cached ids so the next try recreates them.
        stored.folders = {};
        saveStoredConnection(uid, stored);
      }
      await recordFailure(item, kind);
      if (kind === 'quota') break;
    }
  }

  await refreshQueue();
  setState({ processing: false });
}

async function uploadOne(client: DriveClient, item: QueuedReceipt, folderCache: Record<string, string>): Promise<void> {
  const existing = await client.findReceipt(item.transaction_id, item.sha256);
  const file =
    existing ??
    (await client.uploadFile({
      parentId: await client.ensureFolderPath(
        buildReceiptFolderPath({ workspaceName: item.workspace_name, occurredAt: item.occurred_at }),
        folderCache,
      ),
      name: buildReceiptFileName({
        workspaceName: item.workspace_name,
        transactionId: item.transaction_id,
        occurredAt: item.occurred_at,
        baseAmount: item.base_amount,
        title: item.title,
        taxCode: item.tax_code,
        invoiceNumber: item.invoice_number,
        originalFileName: item.file_name,
      }),
      mimeType: item.mime_type,
      data: item.data,
      appProperties: {
        [APP_PROPERTY_TX]: item.transaction_id,
        [APP_PROPERTY_SHA]: item.sha256,
        [APP_PROPERTY_WORKSPACE]: item.workspace_id,
      },
    }));

  await deps.writeRecord({
    id: item.transaction_id,
    workspace_id: item.workspace_id,
    transaction_id: item.transaction_id,
    drive_file_id: file.id,
    drive_web_url: file.webViewLink || `https://drive.google.com/file/d/${encodeURIComponent(file.id)}/view`,
    file_name: (file.name || item.file_name).slice(0, 200),
    uploaded_by_uid: item.owner_uid,
    uploaded_by_name: item.uploader_name.slice(0, 120),
    uploaded_at: new Date(deps.now()).toISOString(),
  });
  await removeQueuedReceipt(item.transaction_id);
}

async function recordFailure(item: QueuedReceipt, kind: Exclude<ReceiptBackupErrorKind, ''>): Promise<void> {
  const attempts = item.attempts + 1;
  const giveUp = !RETRYABLE.has(kind) || attempts >= MAX_UPLOAD_ATTEMPTS;
  const delay = kind === 'notFound' ? 0 : computeBackoffMs(attempts, deps.random);
  await putQueuedReceipt({
    ...item,
    attempts,
    last_error: kind,
    status: giveUp ? 'failed' : 'pending',
    next_attempt_at: giveUp ? 0 : deps.now() + delay,
    updated_at: new Date(deps.now()).toISOString(),
  });
  if (!giveUp) {
    deps.schedule(() => {
      void processReceiptQueue();
    }, delay);
  }
}

/**
 * Renew Drive permission if it expired. Must run inside a click handler
 * (before any await) so the browser allows the Google popup.
 */
export function ensureDriveAccessFromTap(): Promise<boolean> {
  if (!state.connection || !state.configured) return Promise.resolve(false);
  if (getValidAccessToken(deps.now())) return Promise.resolve(true);
  return requestDriveAccess({ prompt: '', loginHint: state.connection.email })
    .then(() => {
      setState({ needsAuth: false });
      void processReceiptQueue();
      return true;
    })
    .catch((err) => {
      reportClientError('Runtime', err, { operationType: 'receipt-backup-auth' });
      return false;
    });
}

/** Connect Google Drive for the first time. Call from a click handler. */
export function connectDrive(): Promise<DriveConnection> {
  return requestDriveAccess({ prompt: 'consent' }).then(async (token) => {
    const account = await deps.createClient(token).getAccount();
    const previous = loadStoredConnection(state.uid);
    const stored: StoredConnection = {
      email: account.email,
      connected_at: new Date(deps.now()).toISOString(),
      // Keep folder ids only when the same Google account reconnects.
      folders: previous && previous.email === account.email ? previous.folders : {},
    };
    saveStoredConnection(state.uid, stored);
    const connection = toConnection(stored) as DriveConnection;
    setState({ connection, needsAuth: false });
    void processReceiptQueue();
    return connection;
  });
}

export function disconnectDrive(): void {
  revokeDriveAccess();
  saveStoredConnection(state.uid, null);
  setState({ connection: null, needsAuth: false });
}

/** Put failed receipts back in line. Call from a click handler. */
export function retryFailedReceipts(): Promise<void> {
  const access = ensureDriveAccessFromTap();
  return (async () => {
    const items = await listQueuedReceipts(state.uid);
    for (const item of items) {
      if (item.status !== 'failed') continue;
      await putQueuedReceipt({ ...item, status: 'pending', attempts: 0, next_attempt_at: 0, last_error: '' });
    }
    await refreshQueue();
    await access;
    await processReceiptQueue();
  })();
}

// ---------- Records (where each receipt went) ----------

export function watchReceiptBackupRecords(workspaceId: string): () => void {
  if (!workspaceId) {
    setState({ recordsWorkspaceId: '', records: {} });
    return () => {};
  }
  setState({ recordsWorkspaceId: workspaceId, records: {} });
  const q = query(
    collection(db, 'workspaces', workspaceId, 'receipt_backups'),
    where('workspace_id', '==', workspaceId),
  );
  return onSnapshot(
    q,
    (snapshot) => {
      if (state.recordsWorkspaceId !== workspaceId) return;
      const records: Record<string, ReceiptBackupRecord> = {};
      snapshot.docs.forEach((d) => {
        const record = d.data() as ReceiptBackupRecord;
        if (record?.transaction_id) records[record.transaction_id] = record;
      });
      setState({ records });
    },
    (err) => {
      reportClientError('Firestore', err, { operationType: 'receipt-backup-records' });
    },
  );
}

// ---------- Status for one transaction ----------

export type ReceiptStatusKind =
  | 'none'
  | 'backed_up'
  | 'backed_up_by_other'
  | 'uploading'
  | 'waiting_network'
  | 'not_backed_up'
  | 'needs_permission'
  | 'failed'
  | 'drive_full';

export interface ReceiptStatus {
  kind: ReceiptStatusKind;
  record?: ReceiptBackupRecord;
  item?: QueuedReceiptSummary;
}

export function getReceiptStatus(snapshot: ReceiptBackupState, transactionId: string): ReceiptStatus {
  const item = snapshot.queue.find((q) => q.transaction_id === transactionId);
  if (item) {
    if (item.status === 'failed') return { kind: item.last_error === 'quota' ? 'drive_full' : 'failed', item };
    if (!snapshot.connection) return { kind: 'not_backed_up', item };
    if (!snapshot.online) return { kind: 'waiting_network', item };
    if (snapshot.needsAuth) return { kind: 'needs_permission', item };
    return { kind: 'uploading', item };
  }
  const record = snapshot.records[transactionId];
  if (record) {
    return { kind: record.uploaded_by_uid === snapshot.uid ? 'backed_up' : 'backed_up_by_other', record };
  }
  return { kind: 'none' };
}

// ---------- Test hooks ----------

export function configureReceiptBackupForTests(overrides: Partial<ServiceDeps>): void {
  deps = { ...defaultDeps, ...overrides };
}

export function resetReceiptBackupForTests(): void {
  deps = defaultDeps;
  state = initialState();
  processing = null;
  rerunRequested = false;
}
