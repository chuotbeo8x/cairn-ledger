/**
 * Minimal Google Drive v3 REST client used for receipt backup.
 * Works only with files FundHub created itself (scope drive.file).
 */
import type { ReceiptBackupErrorKind } from './receiptQueueDb.ts';

const DRIVE_API = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER_MIME = 'application/vnd.google-apps.folder';

export const APP_PROPERTY_TX = 'fundhub_tx';
export const APP_PROPERTY_SHA = 'fundhub_sha';
export const APP_PROPERTY_WORKSPACE = 'fundhub_ws';

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export class DriveApiError extends Error {
  readonly kind: Exclude<ReceiptBackupErrorKind, ''>;
  readonly status: number;

  constructor(kind: Exclude<ReceiptBackupErrorKind, ''>, status: number, message: string) {
    super(message);
    this.name = 'DriveApiError';
    this.kind = kind;
    this.status = status;
  }
}

export interface DriveFileRef {
  id: string;
  name: string;
  webViewLink: string;
}

export interface DriveFileListing {
  id: string;
  name: string;
  size: number;
  modifiedTime: string;
  appProperties: Record<string, string>;
}

export interface DriveAccount {
  email: string;
  displayName: string;
}

const RATE_LIMIT_REASONS = new Set(['userRateLimitExceeded', 'rateLimitExceeded', 'sharingRateLimitExceeded']);
const QUOTA_REASONS = new Set(['storageQuotaExceeded', 'quotaExceeded']);
const AUTH_REASONS = new Set(['authError', 'insufficientPermissions', 'insufficientFilePermissions']);

export function classifyDriveError(status: number, reason: string): Exclude<ReceiptBackupErrorKind, ''> {
  if (status === 401) return 'auth';
  if (status === 429) return 'rate';
  if (status === 404) return 'notFound';
  if (status >= 500) return 'server';
  if (status === 403) {
    if (QUOTA_REASONS.has(reason)) return 'quota';
    if (RATE_LIMIT_REASONS.has(reason)) return 'rate';
    if (AUTH_REASONS.has(reason)) return 'auth';
    return 'forbidden';
  }
  return 'other';
}

async function readErrorReason(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: { errors?: Array<{ reason?: string }>; status?: string } };
    return body.error?.errors?.[0]?.reason || body.error?.status || '';
  } catch {
    return '';
  }
}

/** Drive query strings wrap values in single quotes; escape backslash and quote. */
export function escapeDriveQueryValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

export class DriveClient {
  private readonly token: string;
  private readonly fetchImpl: FetchLike;

  constructor(token: string, fetchImpl: FetchLike = (input, init) => fetch(input, init)) {
    this.token = token;
    this.fetchImpl = fetchImpl;
  }

  private async request<T>(url: string, init: RequestInit = {}): Promise<T> {
    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        ...init,
        headers: { Authorization: `Bearer ${this.token}`, ...init.headers },
      });
    } catch (err) {
      throw new DriveApiError('network', 0, (err as Error)?.message || 'Network error');
    }
    if (!res.ok) {
      const reason = await readErrorReason(res);
      throw new DriveApiError(classifyDriveError(res.status, reason), res.status, reason || `HTTP ${res.status}`);
    }
    return (await res.json()) as T;
  }

  async getAccount(): Promise<DriveAccount> {
    const data = await this.request<{ user?: { emailAddress?: string; displayName?: string } }>(
      `${DRIVE_API}/about?fields=user(emailAddress,displayName)`,
    );
    return { email: data.user?.emailAddress || '', displayName: data.user?.displayName || '' };
  }

  async findFolder(name: string, parentId: string): Promise<string | null> {
    const q = [
      `mimeType='${FOLDER_MIME}'`,
      `name='${escapeDriveQueryValue(name)}'`,
      `'${escapeDriveQueryValue(parentId)}' in parents`,
      'trashed=false',
    ].join(' and ');
    const data = await this.request<{ files?: Array<{ id: string }> }>(
      `${DRIVE_API}/files?q=${encodeURIComponent(q)}&fields=files(id)&pageSize=1&spaces=drive`,
    );
    return data.files?.[0]?.id ?? null;
  }

  async createFolder(name: string, parentId: string): Promise<string> {
    const data = await this.request<{ id: string }>(`${DRIVE_API}/files?fields=id`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, mimeType: FOLDER_MIME, parents: [parentId] }),
    });
    return data.id;
  }

  /**
   * Resolves (creating when missing) each folder of the path and returns the last folder id.
   * `cache` maps "A/B/C" to a folder id and is updated in place.
   */
  async ensureFolderPath(parts: string[], cache: Record<string, string>): Promise<string> {
    let parentId = 'root';
    for (let i = 0; i < parts.length; i += 1) {
      const key = parts.slice(0, i + 1).join('/');
      const cached = cache[key];
      if (cached) {
        parentId = cached;
        continue;
      }
      const existingId = await this.findFolder(parts[i], parentId);
      const folderId = existingId ?? (await this.createFolder(parts[i], parentId));
      cache[key] = folderId;
      parentId = folderId;
    }
    return parentId;
  }

  async findReceipt(transactionId: string, sha256: string): Promise<DriveFileRef | null> {
    const q = [
      `appProperties has { key='${APP_PROPERTY_TX}' and value='${escapeDriveQueryValue(transactionId)}' }`,
      `appProperties has { key='${APP_PROPERTY_SHA}' and value='${escapeDriveQueryValue(sha256)}' }`,
      'trashed=false',
    ].join(' and ');
    const data = await this.request<{ files?: DriveFileRef[] }>(
      `${DRIVE_API}/files?q=${encodeURIComponent(q)}&fields=files(id,name,webViewLink)&pageSize=1&spaces=drive`,
    );
    return data.files?.[0] ?? null;
  }

  async uploadFile(params: {
    parentId: string;
    name: string;
    mimeType: string;
    data: ArrayBuffer;
    appProperties: Record<string, string>;
  }): Promise<DriveFileRef> {
    const boundary = `fundhub_${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
    const metadata = {
      name: params.name,
      parents: [params.parentId],
      mimeType: params.mimeType,
      appProperties: params.appProperties,
    };
    const body = new Blob([
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n`,
      `--${boundary}\r\nContent-Type: ${params.mimeType}\r\n\r\n`,
      params.data,
      `\r\n--${boundary}--`,
    ]);
    return this.request<DriveFileRef>(
      `${DRIVE_UPLOAD_API}/files?uploadType=multipart&fields=id,name,webViewLink`,
      {
        method: 'POST',
        headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
        body,
      },
    );
  }

  /** Files FundHub created whose appProperties contain every given key/value pair. */
  async listFilesByAppProperties(match: Record<string, string>, pageSize = 100): Promise<DriveFileListing[]> {
    const q = [
      ...Object.entries(match).map(
        ([key, value]) =>
          `appProperties has { key='${escapeDriveQueryValue(key)}' and value='${escapeDriveQueryValue(value)}' }`,
      ),
      'trashed=false',
    ].join(' and ');
    const data = await this.request<{
      files?: Array<{ id: string; name: string; size?: string; modifiedTime?: string; appProperties?: Record<string, string> }>;
    }>(
      `${DRIVE_API}/files?q=${encodeURIComponent(q)}&fields=files(id,name,size,modifiedTime,appProperties)` +
        `&orderBy=modifiedTime desc&pageSize=${pageSize}&spaces=drive`,
    );
    return (data.files ?? []).map((f) => ({
      id: f.id,
      name: f.name,
      size: Number(f.size) || 0,
      modifiedTime: f.modifiedTime || '',
      appProperties: f.appProperties ?? {},
    }));
  }

  /**
   * Upload with Google's resumable protocol (required above 5 MB): one request opens the
   * session with the metadata, a second sends the content. Pass fileId to replace a file's
   * content, or parentId + name to create one.
   */
  async uploadResumable(params: {
    fileId?: string;
    parentId?: string;
    name?: string;
    mimeType: string;
    data: ArrayBuffer;
    appProperties: Record<string, string>;
  }): Promise<DriveFileRef> {
    const metadata = params.fileId
      ? { appProperties: params.appProperties }
      : { name: params.name, parents: [params.parentId], mimeType: params.mimeType, appProperties: params.appProperties };
    const startUrl = params.fileId
      ? `${DRIVE_UPLOAD_API}/files/${encodeURIComponent(params.fileId)}?uploadType=resumable&fields=id,name,webViewLink`
      : `${DRIVE_UPLOAD_API}/files?uploadType=resumable&fields=id,name,webViewLink`;

    let start: Response;
    try {
      start = await this.fetchImpl(startUrl, {
        method: params.fileId ? 'PATCH' : 'POST',
        headers: {
          Authorization: `Bearer ${this.token}`,
          'Content-Type': 'application/json; charset=UTF-8',
          'X-Upload-Content-Type': params.mimeType,
          'X-Upload-Content-Length': String(params.data.byteLength),
        },
        body: JSON.stringify(metadata),
      });
    } catch (err) {
      throw new DriveApiError('network', 0, (err as Error)?.message || 'Network error');
    }
    if (!start.ok) {
      const reason = await readErrorReason(start);
      throw new DriveApiError(classifyDriveError(start.status, reason), start.status, reason || `HTTP ${start.status}`);
    }
    const sessionUrl = start.headers.get('Location');
    if (!sessionUrl) throw new DriveApiError('other', start.status, 'Missing upload session');

    // The whole file in one request: the range covers every byte.
    const size = params.data.byteLength;
    return this.request<DriveFileRef>(sessionUrl, {
      method: 'PUT',
      headers: {
        'Content-Type': params.mimeType,
        ...(size > 0 ? { 'Content-Range': `bytes 0-${size - 1}/${size}` } : {}),
      },
      body: params.data,
    });
  }

  /** Permanently delete a file FundHub created. A file that is already gone counts as deleted. */
  async deleteFile(fileId: string): Promise<void> {
    let res: Response;
    try {
      res = await this.fetchImpl(`${DRIVE_API}/files/${encodeURIComponent(fileId)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${this.token}` },
      });
    } catch (err) {
      throw new DriveApiError('network', 0, (err as Error)?.message || 'Network error');
    }
    if (res.ok || res.status === 404) return;
    const reason = await readErrorReason(res);
    throw new DriveApiError(classifyDriveError(res.status, reason), res.status, reason || `HTTP ${res.status}`);
  }

  async downloadFile(fileId: string): Promise<ArrayBuffer> {
    let res: Response;
    try {
      res = await this.fetchImpl(`${DRIVE_API}/files/${encodeURIComponent(fileId)}?alt=media`, {
        headers: { Authorization: `Bearer ${this.token}` },
      });
    } catch (err) {
      throw new DriveApiError('network', 0, (err as Error)?.message || 'Network error');
    }
    if (!res.ok) {
      const reason = await readErrorReason(res);
      throw new DriveApiError(classifyDriveError(res.status, reason), res.status, reason || `HTTP ${res.status}`);
    }
    return res.arrayBuffer();
  }
}
