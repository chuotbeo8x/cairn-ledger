// Lấy mã truy cập Google từ khoá dịch vụ Firebase (biến môi trường FIREBASE_SERVICE_ACCOUNT trên Vercel).
// Ký JWT bằng WebCrypto nên không cần cài firebase-admin. Khoá chỉ nằm trên máy chủ Vercel,
// không bao giờ nằm trong app hay trong repo.
import { toBase64Url, type RuntimeEnv } from './firebaseEnv.ts';

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/cloud-platform';
/** Làm mới sớm 5 phút trước khi mã hết hạn. */
const EARLY_REFRESH_MS = 5 * 60 * 1000;

export interface ServiceAccount {
  clientEmail: string;
  privateKeyPem: string;
  projectId: string | null;
}

export class ServiceAccountMissingError extends Error {
  constructor() {
    super('FIREBASE_SERVICE_ACCOUNT is not configured.');
    this.name = 'ServiceAccountMissingError';
  }
}

let tokenCache: { token: string; expiresAtMs: number; clientEmail: string } | null = null;

export function resetGoogleAuthCacheForTests(): void {
  tokenCache = null;
}

export function readServiceAccount(env: RuntimeEnv): ServiceAccount {
  const raw = (env.FIREBASE_SERVICE_ACCOUNT || '').trim();
  if (!raw) throw new ServiceAccountMissingError();
  let parsed: { client_email?: unknown; private_key?: unknown; project_id?: unknown };
  try {
    parsed = JSON.parse(raw) as typeof parsed;
  } catch {
    throw new ServiceAccountMissingError();
  }
  if (typeof parsed.client_email !== 'string' || typeof parsed.private_key !== 'string') {
    throw new ServiceAccountMissingError();
  }
  return {
    clientEmail: parsed.client_email,
    // Khi dán vào Vercel, xuống dòng đôi khi thành chuỗi "\n".
    privateKeyPem: parsed.private_key.replace(/\\n/g, '\n'),
    projectId: typeof parsed.project_id === 'string' ? parsed.project_id : null,
  };
}

function pemToPkcs8(pem: string): ArrayBuffer {
  const body = pem
    .replace(/-----BEGIN PRIVATE KEY-----/, '')
    .replace(/-----END PRIVATE KEY-----/, '')
    .replace(/\s+/g, '');
  const binary = atob(body);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

async function signAssertion(account: ServiceAccount, nowMs: number): Promise<string> {
  const nowSec = Math.floor(nowMs / 1000);
  const header = toBase64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = toBase64Url(
    JSON.stringify({
      iss: account.clientEmail,
      scope: SCOPE,
      aud: TOKEN_URL,
      iat: nowSec,
      exp: nowSec + 3600,
    }),
  );
  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToPkcs8(account.privateKeyPem),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    key,
    new TextEncoder().encode(`${header}.${claims}`),
  );
  return `${header}.${claims}.${toBase64Url(new Uint8Array(signature))}`;
}

export async function getGoogleAccessToken(
  account: ServiceAccount,
  fetchImpl: typeof fetch,
  nowMs: number,
): Promise<string> {
  if (
    tokenCache &&
    tokenCache.clientEmail === account.clientEmail &&
    tokenCache.expiresAtMs - EARLY_REFRESH_MS > nowMs
  ) {
    return tokenCache.token;
  }
  const assertion = await signAssertion(account, nowMs);
  const resp = await fetchImpl(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }).toString(),
  });
  if (!resp.ok) {
    throw new Error(`Google token request failed (${resp.status})`);
  }
  const json = (await resp.json()) as { access_token?: string; expires_in?: number };
  if (!json.access_token) {
    throw new Error('Google token response had no access_token.');
  }
  tokenCache = {
    token: json.access_token,
    expiresAtMs: nowMs + (json.expires_in ?? 3600) * 1000,
    clientEmail: account.clientEmail,
  };
  return json.access_token;
}
