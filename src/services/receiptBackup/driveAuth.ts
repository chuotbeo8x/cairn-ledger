/**
 * Google Drive permission via Google Identity Services (token model).
 * The access token lives only in memory (about 1 hour) and is never persisted.
 * Requesting a token opens a Google popup, so it must start from a user tap.
 */

export const DRIVE_FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const GIS_SCRIPT_SRC = 'https://accounts.google.com/gsi/client';
const EXPIRY_SAFETY_MS = 60_000;

interface GisTokenResponse {
  access_token?: string;
  expires_in?: number | string;
  scope?: string;
  error?: string;
  error_description?: string;
}

interface GisTokenClient {
  requestAccessToken: (overrides?: { prompt?: string; login_hint?: string }) => void;
}

interface GisOauth2 {
  initTokenClient: (config: {
    client_id: string;
    scope: string;
    callback: (response: GisTokenResponse) => void;
    error_callback?: (error: { type?: string; message?: string }) => void;
  }) => GisTokenClient;
  hasGrantedAllScopes?: (response: GisTokenResponse, ...scopes: string[]) => boolean;
  revoke: (token: string, done?: () => void) => void;
}

type GisWindow = Window & { google?: { accounts?: { oauth2?: GisOauth2 } } };

export class DriveAuthError extends Error {
  readonly reason: 'not_configured' | 'unavailable' | 'denied' | 'popup_closed';

  constructor(reason: DriveAuthError['reason'], message: string) {
    super(message);
    this.name = 'DriveAuthError';
    this.reason = reason;
  }
}

let accessToken: { value: string; expiresAt: number } | null = null;
let scriptPromise: Promise<void> | null = null;

export function getDriveClientId(): string {
  const raw = (import.meta.env.VITE_GOOGLE_DRIVE_CLIENT_ID as string | undefined) ?? '';
  return raw.trim();
}

export function isDriveBackupConfigured(): boolean {
  return getDriveClientId().length > 0;
}

function getOauth2(): GisOauth2 | null {
  if (typeof window === 'undefined') return null;
  return (window as GisWindow).google?.accounts?.oauth2 ?? null;
}

/** Loads the Google script ahead of time so a later tap can open the popup without waiting. */
export function preloadGoogleIdentity(): Promise<void> {
  if (getOauth2()) return Promise.resolve();
  if (scriptPromise) return scriptPromise;
  if (typeof document === 'undefined') {
    return Promise.reject(new DriveAuthError('unavailable', 'No document'));
  }
  scriptPromise = new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = GIS_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      scriptPromise = null;
      reject(new DriveAuthError('unavailable', 'Google Identity script failed to load'));
    };
    document.head.appendChild(script);
  });
  return scriptPromise;
}

export function getValidAccessToken(now = Date.now()): string | null {
  if (!accessToken) return null;
  if (accessToken.expiresAt - EXPIRY_SAFETY_MS <= now) {
    accessToken = null;
    return null;
  }
  return accessToken.value;
}

export function clearAccessToken(): void {
  accessToken = null;
}

/** Test-only hook to simulate a granted token. */
export function setAccessTokenForTests(value: string | null, expiresInMs = 3_600_000): void {
  accessToken = value ? { value, expiresAt: Date.now() + expiresInMs } : null;
}

function openTokenPopup(oauth2: GisOauth2, options: { prompt: string; loginHint?: string }): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const client = oauth2.initTokenClient({
      client_id: getDriveClientId(),
      scope: DRIVE_FILE_SCOPE,
      callback: (response) => {
        if (response.error || !response.access_token) {
          reject(new DriveAuthError('denied', response.error_description || response.error || 'Access denied'));
          return;
        }
        const granted = oauth2.hasGrantedAllScopes
          ? oauth2.hasGrantedAllScopes(response, DRIVE_FILE_SCOPE)
          : true;
        if (!granted) {
          reject(new DriveAuthError('denied', 'Drive permission not granted'));
          return;
        }
        const seconds = Number(response.expires_in) || 3600;
        accessToken = { value: response.access_token, expiresAt: Date.now() + seconds * 1000 };
        resolve(response.access_token);
      },
      error_callback: (error) => {
        const reason = error?.type === 'popup_closed' ? 'popup_closed' : 'denied';
        reject(new DriveAuthError(reason, error?.message || error?.type || 'Popup failed'));
      },
    });
    // Called synchronously when the script is ready, so the browser still sees the user's tap.
    client.requestAccessToken({
      prompt: options.prompt,
      ...(options.loginHint ? { login_hint: options.loginHint } : {}),
    });
  });
}

/**
 * Ask Google for a Drive token. Call directly from a click handler.
 * `prompt: 'consent'` for the first connection, '' to renew silently-ish.
 */
export function requestDriveAccess(options: { prompt?: '' | 'consent'; loginHint?: string } = {}): Promise<string> {
  if (!isDriveBackupConfigured()) {
    return Promise.reject(new DriveAuthError('not_configured', 'VITE_GOOGLE_DRIVE_CLIENT_ID is not set'));
  }
  const prompt = options.prompt ?? '';
  const ready = getOauth2();
  if (ready) return openTokenPopup(ready, { prompt, loginHint: options.loginHint });
  return preloadGoogleIdentity().then(() => {
    const oauth2 = getOauth2();
    if (!oauth2) throw new DriveAuthError('unavailable', 'Google Identity unavailable');
    return openTokenPopup(oauth2, { prompt, loginHint: options.loginHint });
  });
}

export function revokeDriveAccess(): void {
  const token = accessToken?.value;
  accessToken = null;
  const oauth2 = getOauth2();
  if (token && oauth2) {
    try {
      oauth2.revoke(token);
    } catch {
      // Revocation is best effort: the local connection is already cleared.
    }
  }
}
