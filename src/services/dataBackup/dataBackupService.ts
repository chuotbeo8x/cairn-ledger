/**
 * Automatic backup of the whole ledger (every workspace the user can see) as one JSON
 * file in the user's own Google Drive, reusing the receipt backup's Drive connection.
 *
 * On the web, Drive permission lasts about an hour and renewing it needs a tap, so:
 * - when a backup is due and a permission is still live, it runs on its own;
 * - otherwise the UI shows a one-tap reminder (`needsTap`).
 *
 * UI reads state through `subscribeDataBackup` / `getDataBackupState`
 * (see hooks/useDataBackup.ts).
 */
import { reportClientError } from '../../core/errorTelemetry.ts';
import { getPlatformInfo } from '../../core/platformBridge.ts';
import type { SystemFullJsonParams, SystemFullJsonPayload } from '../../core/exportEngine.ts';
import { DriveApiError, DriveClient, type DriveFileListing } from '../receiptBackup/driveApi.ts';
import {
  clearAccessToken,
  getValidAccessToken,
  isDriveBackupConfigured,
  requestDriveAccess,
} from '../receiptBackup/driveAuth.ts';
import { getReceiptBackupState, subscribeReceiptBackup } from '../receiptBackup/receiptBackupService.ts';
import {
  buildDataBackupFileName,
  DATA_BACKUP_FOLDER_PATH,
  fingerprintBackup,
  isBackupDue,
  localDateKey,
  pickBackupsToDelete,
  type DataBackupFrequency,
} from './dataBackupSchedule.ts';

const STORAGE_PREFIX = 'cairn_data_backup_v1:';
const JSON_MIME = 'application/json';
const MAX_BACKUP_BYTES = 20 * 1024 * 1024;
// After a failed automatic run, wait before gathering all workspaces again (each try reads every workspace).
const AUTO_RETRY_COOLDOWN_MS = 60 * 60 * 1000;

export const DATA_BACKUP_KIND = 'data_backup';
const PROP_KIND = 'fundhub_kind';
const PROP_UID = 'fundhub_uid';
const PROP_DATE = 'fundhub_date';
const PROP_SHA = 'fundhub_sha';
const PROP_WORKSPACES = 'fundhub_ws_count';
const PROP_TRANSACTIONS = 'fundhub_tx_count';

export type DataBackupError = '' | 'quota' | 'auth' | 'network' | 'empty' | 'other';
export type DataBackupRunResult = 'uploaded' | 'unchanged' | 'empty' | 'needsTap' | 'skipped' | 'failed';

export interface DataBackupSummary {
  workspaces: number;
  transactions: number;
}

export interface DataBackupState {
  uid: string;
  /** false on the Android/iOS app: Drive permission there needs native Google sign-in. */
  supported: boolean;
  configured: boolean;
  connected: boolean;
  enabled: boolean;
  frequency: DataBackupFrequency;
  lastSuccessAt: number;
  lastCheckedAt: number;
  lastSummary: DataBackupSummary | null;
  folderId: string;
  /** A backup is due and has new data, but Drive permission expired: show the one-tap reminder. */
  needsTap: boolean;
  running: boolean;
  error: DataBackupError;
  online: boolean;
}

interface StoredSettings {
  enabled: boolean;
  frequency: DataBackupFrequency;
  last_success_at: number;
  last_checked_at: number;
  last_fingerprint: string;
  last_summary: DataBackupSummary | null;
  folder_id: string;
  drive_email: string;
}

/** Gathers everything to back up. Returns null while the workspace list is still loading. */
export type DataBackupSource = () => Promise<SystemFullJsonParams | null>;

interface ServiceDeps {
  createClient: (token: string) => DriveClient;
  now: () => number;
  isOnline: () => boolean;
  isNative: () => boolean;
}

const defaultDeps: ServiceDeps = {
  createClient: (token) => new DriveClient(token),
  now: () => Date.now(),
  isOnline: () => (typeof navigator === 'undefined' ? true : navigator.onLine !== false),
  isNative: () => {
    try {
      return getPlatformInfo().isNativeCapacitor;
    } catch {
      return false;
    }
  },
};

let deps: ServiceDeps = defaultDeps;

const defaultStored = (): StoredSettings => ({
  enabled: false,
  frequency: 'daily',
  last_success_at: 0,
  last_checked_at: 0,
  last_fingerprint: '',
  last_summary: null,
  folder_id: '',
  drive_email: '',
});

const initialState = (): DataBackupState => ({
  uid: '',
  supported: true,
  configured: isDriveBackupConfigured(),
  connected: false,
  enabled: false,
  frequency: 'daily',
  lastSuccessAt: 0,
  lastCheckedAt: 0,
  lastSummary: null,
  folderId: '',
  needsTap: false,
  running: false,
  error: '',
  online: true,
});

let state: DataBackupState = initialState();
let stored: StoredSettings = defaultStored();
let source: DataBackupSource | null = null;
let running: Promise<DataBackupRunResult> | null = null;
let pendingPayload: { payload: SystemFullJsonPayload; fingerprint: string } | null = null;
let restoreRequest: unknown = null;
let lastAutoFailureAt = 0;
const listeners = new Set<() => void>();
const restoreListeners = new Set<() => void>();
let unsubscribeReceipt: (() => void) | null = null;
let windowListenersAttached = false;

function setState(patch: Partial<DataBackupState>): void {
  state = { ...state, ...patch };
  listeners.forEach((listener) => listener());
}

export function subscribeDataBackup(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getDataBackupState(): DataBackupState {
  return state;
}

// ---------- Settings kept on this device ----------

function storageKey(uid: string): string {
  return `${STORAGE_PREFIX}${uid}`;
}

function loadStored(uid: string): StoredSettings {
  if (!uid || typeof localStorage === 'undefined') return defaultStored();
  try {
    const raw = localStorage.getItem(storageKey(uid));
    if (!raw) return defaultStored();
    const parsed = JSON.parse(raw) as Partial<StoredSettings>;
    const base = defaultStored();
    return {
      enabled: parsed.enabled === true,
      frequency: parsed.frequency === 'weekly' ? 'weekly' : 'daily',
      last_success_at: Number(parsed.last_success_at) || 0,
      last_checked_at: Number(parsed.last_checked_at) || 0,
      last_fingerprint: typeof parsed.last_fingerprint === 'string' ? parsed.last_fingerprint : '',
      last_summary:
        parsed.last_summary && typeof parsed.last_summary === 'object'
          ? {
              workspaces: Number(parsed.last_summary.workspaces) || 0,
              transactions: Number(parsed.last_summary.transactions) || 0,
            }
          : base.last_summary,
      folder_id: typeof parsed.folder_id === 'string' ? parsed.folder_id : '',
      drive_email: typeof parsed.drive_email === 'string' ? parsed.drive_email : '',
    };
  } catch {
    return defaultStored();
  }
}

function saveStored(patch: Partial<StoredSettings>): void {
  stored = { ...stored, ...patch };
  setState({
    enabled: stored.enabled,
    frequency: stored.frequency,
    lastSuccessAt: stored.last_success_at,
    lastCheckedAt: stored.last_checked_at,
    lastSummary: stored.last_summary,
    folderId: stored.folder_id,
  });
  if (!state.uid || typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(storageKey(state.uid), JSON.stringify(stored));
  } catch (err) {
    reportClientError('Runtime', err, { operationType: 'data-backup-storage' });
  }
}

function driveEmail(): string {
  return getReceiptBackupState().connection?.email ?? '';
}

function syncConnection(): void {
  const email = driveEmail();
  const connected = Boolean(email);
  if (connected !== state.connected) setState({ connected });
  // A different Google account has its own folder and none of the earlier backups:
  // forget what was uploaded so the next run backs up to the new Drive.
  if (email && stored.drive_email && stored.drive_email !== email) {
    pendingPayload = null;
    saveStored({
      folder_id: '',
      drive_email: email,
      last_success_at: 0,
      last_checked_at: 0,
      last_fingerprint: '',
      last_summary: null,
    });
  }
}

// ---------- Lifecycle ----------

export function initDataBackup(uid: string): void {
  stored = loadStored(uid);
  setState({
    uid,
    supported: !deps.isNative(),
    configured: isDriveBackupConfigured(),
    connected: Boolean(driveEmail()),
    enabled: stored.enabled,
    frequency: stored.frequency,
    lastSuccessAt: stored.last_success_at,
    lastCheckedAt: stored.last_checked_at,
    lastSummary: stored.last_summary,
    folderId: stored.folder_id,
    needsTap: false,
    error: '',
    online: deps.isOnline(),
  });
  pendingPayload = null;

  unsubscribeReceipt?.();
  unsubscribeReceipt = subscribeReceiptBackup(() => {
    syncConnection();
    // The receipt flow may just have renewed Drive permission: use it while it lasts.
    if (state.needsTap && getValidAccessToken(deps.now())) void maybeAutoBackup();
  });

  if (!windowListenersAttached && typeof window !== 'undefined') {
    windowListenersAttached = true;
    window.addEventListener('online', () => {
      setState({ online: true });
      lastAutoFailureAt = 0;
      void maybeAutoBackup();
    });
    window.addEventListener('offline', () => setState({ online: false }));
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') void maybeAutoBackup();
    });
  }
}

/** Registers how to gather the data. Pass null while workspaces are still loading. */
export function setDataBackupSource(next: DataBackupSource | null): void {
  source = next;
  if (next) void maybeAutoBackup();
}

function canRun(): boolean {
  return Boolean(state.uid && state.supported && state.configured && state.connected && state.enabled && source);
}

async function gather(): Promise<{ payload: SystemFullJsonPayload; fingerprint: string } | null> {
  if (!source) return null;
  const params = await source();
  if (!params) return null;
  const { buildSystemFullJsonPayload } = await import('../../core/exportEngine.ts');
  const payload = buildSystemFullJsonPayload({ ...params, exportedAt: new Date(deps.now()).toISOString() });
  const fingerprint = await fingerprintBackup(payload);
  return { payload, fingerprint };
}

function summaryOf(payload: SystemFullJsonPayload): DataBackupSummary {
  return { workspaces: payload.summary.workspaces_count, transactions: payload.summary.total_transactions };
}

function errorOf(err: unknown): DataBackupError {
  if (!(err instanceof DriveApiError)) return 'other';
  if (err.kind === 'quota') return 'quota';
  if (err.kind === 'auth' || err.kind === 'forbidden') return 'auth';
  if (err.kind === 'network') return 'network';
  return 'other';
}

/**
 * Runs once per period when the app opens or comes back to the foreground.
 * Never opens a Google window: without live permission it only raises `needsTap`.
 */
export function maybeAutoBackup(): Promise<DataBackupRunResult> {
  if (running) return running;
  if (!canRun()) return Promise.resolve('skipped');
  if (!deps.isOnline()) {
    setState({ online: false });
    return Promise.resolve('skipped');
  }
  if (!isBackupDue(stored.last_checked_at, stored.frequency, deps.now())) return Promise.resolve('skipped');
  // Already waiting for a tap: don't gather the data again until permission is back.
  if (state.needsTap && pendingPayload && !getValidAccessToken(deps.now())) return Promise.resolve('needsTap');
  if (lastAutoFailureAt && deps.now() - lastAutoFailureAt < AUTO_RETRY_COOLDOWN_MS) return Promise.resolve('skipped');
  return track(runBackup({ allowPopup: false })).then((result) => {
    lastAutoFailureAt = result === 'failed' ? deps.now() : 0;
    return result;
  });
}

/**
 * "Sao lưu ngay" and the reminder button. Must be called straight from a tap:
 * the Google window, when needed, opens before any await.
 */
export function backupNowFromTap(): Promise<DataBackupRunResult> {
  if (!state.connected || !state.configured || !source) return Promise.resolve('skipped');
  const access = getValidAccessToken(deps.now())
    ? Promise.resolve(true)
    : requestDriveAccess({ prompt: '', loginHint: driveEmail() }).then(() => true);
  if (running) return running;
  return track(
    access.then(
      () => runBackup({ allowPopup: true }),
      (err) => {
        reportClientError('Runtime', err, { operationType: 'data-backup-auth' });
        // Permission was declined or the Google window closed: keep the reminder visible.
        if (state.enabled) setState({ needsTap: true });
        return 'needsTap' as const;
      },
    ),
  );
}

function track(job: Promise<DataBackupRunResult>): Promise<DataBackupRunResult> {
  setState({ running: true });
  running = job
    .catch((err) => {
      reportClientError('Runtime', err, { operationType: 'data-backup-run' });
      setState({ error: errorOf(err) });
      return 'failed' as const;
    })
    .finally(() => {
      running = null;
      setState({ running: false });
    });
  return running;
}

async function runBackup(options: { allowPopup: boolean }): Promise<DataBackupRunResult> {
  const gathered = await gather();
  if (!gathered) return 'skipped';
  const now = deps.now();

  if (gathered.payload.summary.workspaces_count === 0) {
    setState({ error: 'empty', needsTap: false });
    return 'empty';
  }

  if (stored.last_success_at && gathered.fingerprint === stored.last_fingerprint) {
    pendingPayload = null;
    saveStored({ last_checked_at: now });
    setState({ needsTap: false, error: '' });
    return 'unchanged';
  }

  const token = getValidAccessToken(now);
  if (!token) {
    pendingPayload = gathered;
    setState({ needsTap: true });
    return 'needsTap';
  }

  try {
    await upload(deps.createClient(token), gathered.payload, gathered.fingerprint);
  } catch (err) {
    const kind = errorOf(err);
    if (kind === 'auth') {
      clearAccessToken();
      pendingPayload = gathered;
      setState({ needsTap: true, error: options.allowPopup ? 'auth' : '' });
      return 'needsTap';
    }
    setState({ error: kind });
    return 'failed';
  }

  pendingPayload = null;
  setState({ needsTap: false, error: '' });
  return 'uploaded';
}

async function ensureFolder(client: DriveClient): Promise<string> {
  if (stored.folder_id) return stored.folder_id;
  const folderId = await client.ensureFolderPath(DATA_BACKUP_FOLDER_PATH, {});
  saveStored({ folder_id: folderId, drive_email: driveEmail() });
  return folderId;
}

async function upload(client: DriveClient, payload: SystemFullJsonPayload, fingerprint: string): Promise<void> {
  const now = deps.now();
  const accountAtStart = driveEmail();
  const dateKey = localDateKey(now);
  const summary = summaryOf(payload);
  const data = new TextEncoder().encode(JSON.stringify(payload)).buffer as ArrayBuffer;
  const appProperties = {
    [PROP_KIND]: DATA_BACKUP_KIND,
    [PROP_UID]: state.uid,
    [PROP_DATE]: dateKey,
    [PROP_SHA]: fingerprint,
    [PROP_WORKSPACES]: String(summary.workspaces),
    [PROP_TRANSACTIONS]: String(summary.transactions),
  };

  const existing = await client.listFilesByAppProperties({ [PROP_KIND]: DATA_BACKUP_KIND, [PROP_UID]: state.uid });
  const today = existing.find((f) => f.appProperties[PROP_DATE] === dateKey);

  // Resumable uploads: a ledger backup can grow past the 5 MB multipart limit.
  let uploadedId: string;
  if (today) {
    // One backup per day: replace today's content instead of adding a file.
    uploadedId = (await client.uploadResumable({ fileId: today.id, mimeType: JSON_MIME, data, appProperties })).id;
  } else {
    const name = buildDataBackupFileName(dateKey);
    let parentId = await ensureFolder(client);
    try {
      uploadedId = (await client.uploadResumable({ parentId, name, mimeType: JSON_MIME, data, appProperties })).id;
    } catch (err) {
      if (!(err instanceof DriveApiError) || err.kind !== 'notFound') throw err;
      // The folder was deleted in Drive: make it again once.
      saveStored({ folder_id: '' });
      parentId = await ensureFolder(client);
      uploadedId = (await client.uploadResumable({ parentId, name, mimeType: JSON_MIME, data, appProperties })).id;
    }
  }

  // The Google account changed while uploading: this file went to the old Drive,
  // so leave the new account's "never backed up" state alone.
  if (driveEmail() !== accountAtStart) return;

  saveStored({
    last_success_at: now,
    last_checked_at: now,
    last_fingerprint: fingerprint,
    last_summary: summary,
    drive_email: accountAtStart,
  });

  // Old backups are removed only after the new one is safely in Drive.
  const files = [
    ...existing
      .filter((f: DriveFileListing) => f.id !== uploadedId)
      .map((f) => ({ id: f.id, date: f.appProperties[PROP_DATE] || f.modifiedTime.slice(0, 10) })),
    { id: uploadedId, date: dateKey },
  ];
  const toDelete = pickBackupsToDelete(files, now);
  for (const id of toDelete) {
    try {
      await client.deleteFile(id);
    } catch (err) {
      // Cleanup can wait for the next backup; the new file is already saved.
      reportClientError('Runtime', err, { operationType: 'data-backup-cleanup' });
    }
  }
}

// ---------- Settings actions ----------

/** Turning it on backs up right away, so call this from the switch's tap. */
export function setDataBackupEnabledFromTap(enabled: boolean): Promise<DataBackupRunResult> {
  saveStored({ enabled });
  if (!enabled) {
    pendingPayload = null;
    setState({ needsTap: false, error: '' });
    return Promise.resolve('skipped');
  }
  return backupNowFromTap();
}

export function setDataBackupFrequency(frequency: DataBackupFrequency): void {
  saveStored({ frequency });
}

export function getDataBackupFolderUrl(): string {
  return stored.folder_id ? `https://drive.google.com/drive/folders/${encodeURIComponent(stored.folder_id)}` : '';
}

// ---------- Restore from Drive ----------

export interface DriveBackupListItem {
  id: string;
  name: string;
  date: string;
  modifiedTime: string;
  size: number;
  workspaces: number;
  transactions: number;
}

/** Lists this account's data backups in the connected Drive, newest first. Call from a tap. */
export function listDriveBackupsFromTap(): Promise<DriveBackupListItem[]> {
  const access = getValidAccessToken(deps.now())
    ? Promise.resolve(getValidAccessToken(deps.now()) as string)
    : requestDriveAccess({ prompt: '', loginHint: driveEmail() });
  return access.then(async (token) => {
    // Only this FundHub account's backups: one Drive can hold backups of several accounts.
    const files = await deps
      .createClient(token)
      .listFilesByAppProperties({ [PROP_KIND]: DATA_BACKUP_KIND, [PROP_UID]: state.uid });
    return files
      .map((f) => ({
        id: f.id,
        name: f.name,
        date: f.appProperties[PROP_DATE] || f.modifiedTime.slice(0, 10),
        modifiedTime: f.modifiedTime,
        size: f.size,
        workspaces: Number(f.appProperties[PROP_WORKSPACES]) || 0,
        transactions: Number(f.appProperties[PROP_TRANSACTIONS]) || 0,
      }))
      .sort((a, b) => b.modifiedTime.localeCompare(a.modifiedTime));
  });
}

export class UnreadableBackupError extends Error {
  constructor() {
    super('Unreadable backup file');
    this.name = 'UnreadableBackupError';
  }
}

/** Downloads one backup and checks it is a FundHub backup the import screen can read. */
export async function downloadDriveBackup(fileId: string): Promise<Record<string, unknown>> {
  const token = getValidAccessToken(deps.now());
  if (!token) throw new DriveApiError('auth', 401, 'Drive permission expired');
  const client = deps.createClient(token);
  const owned = await client.listFilesByAppProperties({ [PROP_KIND]: DATA_BACKUP_KIND, [PROP_UID]: state.uid });
  if (!owned.some((f) => f.id === fileId)) throw new UnreadableBackupError();
  const bytes = await client.downloadFile(fileId);
  if (bytes.byteLength > MAX_BACKUP_BYTES) throw new UnreadableBackupError();
  let data: unknown;
  try {
    data = JSON.parse(new TextDecoder().decode(bytes), (key, value) =>
      key === '__proto__' || key === 'constructor' || key === 'prototype' ? undefined : value,
    );
  } catch {
    throw new UnreadableBackupError();
  }
  const { isFundHubNativeBackup } = await import('../import/nativeBackupService.ts');
  if (!isFundHubNativeBackup(data)) throw new UnreadableBackupError();
  return data as Record<string, unknown>;
}

/** Hands a downloaded backup to the import screen (opened by the app shell). */
export function requestRestoreFromBackup(data: Record<string, unknown>): void {
  restoreRequest = data;
  restoreListeners.forEach((listener) => listener());
}

export function subscribeRestoreRequest(listener: () => void): () => void {
  restoreListeners.add(listener);
  return () => {
    restoreListeners.delete(listener);
  };
}

export function takeRestoreRequest(): Record<string, unknown> | null {
  const value = restoreRequest as Record<string, unknown> | null;
  restoreRequest = null;
  return value;
}

// ---------- Tests ----------

export function configureDataBackupForTests(overrides: Partial<ServiceDeps>): void {
  deps = { ...defaultDeps, ...overrides };
}

export function resetDataBackupForTests(): void {
  deps = defaultDeps;
  state = initialState();
  stored = defaultStored();
  source = null;
  running = null;
  pendingPayload = null;
  restoreRequest = null;
  lastAutoFailureAt = 0;
  unsubscribeReceipt?.();
  unsubscribeReceipt = null;
}
