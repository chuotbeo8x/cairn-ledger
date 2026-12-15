// Kiểm tra mã đăng nhập Firebase (ID token) bằng WebCrypto, không cần firebase-admin.
// Dùng chung cho api/chat.ts và api/admin.ts.
import { decodeBase64UrlToBytes, wrapFetch } from './firebaseEnv.ts';

interface JwkCacheEntry {
  keys: Record<string, JsonWebKey>;
  expiresAtMs: number;
}

const FIREBASE_JWKS_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

let jwksCache: JwkCacheEntry | null = null;

export function resetIdTokenCacheForTests(): void {
  jwksCache = null;
}

function decodeBase64UrlJson<T>(input: string): T {
  const bytes = decodeBase64UrlToBytes(input);
  const text = new TextDecoder().decode(bytes);
  return JSON.parse(text) as T;
}

async function fetchFirebasePublicKeys(
  fetchImpl: typeof fetch,
  forceRefresh = false,
  nowMs = Date.now(),
): Promise<Record<string, JsonWebKey>> {
  if (!forceRefresh && jwksCache && jwksCache.expiresAtMs > nowMs) {
    return jwksCache.keys;
  }
  const resp = await fetchImpl(FIREBASE_JWKS_URL, { method: 'GET' });
  if (!resp.ok) {
    throw new Error(`JWKS fetch failed (${resp.status})`);
  }
  const json = (await resp.json()) as {
    keys?: Array<JsonWebKey & { kid?: string }>;
  };
  const map: Record<string, JsonWebKey> = {};
  for (const jwk of json.keys ?? []) {
    if (jwk.kid) {
      map[jwk.kid] = jwk;
    }
  }
  const cacheControl = resp.headers?.get?.('cache-control') ?? '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeSec = maxAgeMatch ? Math.max(60, Number(maxAgeMatch[1])) : 3600;
  jwksCache = {
    keys: map,
    expiresAtMs: nowMs + maxAgeSec * 1000,
  };
  return map;
}

export interface VerifiedFirebaseUser {
  uid: string;
  email: string | null;
  /** Quyền quản trị gắn vào tài khoản (custom claim `admin`). */
  adminClaim: boolean;
}

export async function verifyFirebaseIdToken(
  token: string,
  projectId: string,
  options?: { fetchImpl?: typeof fetch; nowMs?: number },
): Promise<VerifiedFirebaseUser> {
  const cleanToken = token.trim();
  const parts = cleanToken.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed Firebase ID token.');
  }
  const [headerB64, payloadB64, sigB64] = parts;
  const header = decodeBase64UrlJson<{ alg?: string; kid?: string; typ?: string }>(headerB64);
  if (header.alg !== 'RS256' || !header.kid || (header.typ !== undefined && header.typ !== 'JWT')) {
    throw new Error('Unsupported Firebase token header.');
  }

  const fetchImpl = wrapFetch(options?.fetchImpl);
  const nowMs = options?.nowMs ?? Date.now();
  const nowSec = Math.floor(nowMs / 1000);

  let keys = await fetchFirebasePublicKeys(fetchImpl, false, nowMs);
  let jwk = keys[header.kid];
  if (!jwk) {
    keys = await fetchFirebasePublicKeys(fetchImpl, true, nowMs);
    jwk = keys[header.kid];
  }
  if (!jwk) {
    throw new Error('Unknown Firebase signing key.');
  }

  const cryptoKey = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify'],
  );
  const dataBytes = new TextEncoder().encode(`${headerB64}.${payloadB64}`);
  const sigBytes = decodeBase64UrlToBytes(sigB64);
  const verified = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    cryptoKey,
    new Uint8Array(sigBytes).buffer,
    new Uint8Array(dataBytes).buffer,
  );
  if (!verified) {
    throw new Error('Invalid Firebase token signature.');
  }

  const payload = decodeBase64UrlJson<{
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    nbf?: number;
    auth_time?: number;
    email?: string;
    admin?: unknown;
  }>(payloadB64);

  const expectedIssuer = `https://securetoken.google.com/${projectId}`;
  if (payload.aud !== projectId || payload.iss !== expectedIssuer) {
    throw new Error('Token project mismatch.');
  }
  if (typeof payload.sub !== 'string' || payload.sub.length === 0 || payload.sub.length > 128) {
    throw new Error('Invalid token subject.');
  }
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    throw new Error('Firebase token expired.');
  }
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 60) {
    throw new Error('Firebase token issued in the future.');
  }
  if (typeof payload.nbf === 'number' && payload.nbf > nowSec + 60) {
    throw new Error('Firebase token not yet valid.');
  }
  if (typeof payload.auth_time === 'number' && payload.auth_time > nowSec + 60) {
    throw new Error('Firebase auth_time invalid.');
  }

  return {
    uid: payload.sub,
    email: typeof payload.email === 'string' ? payload.email : null,
    adminClaim: payload.admin === true,
  };
}

/** Lấy mã từ tiêu đề "Authorization: Bearer ...". */
export function readBearerToken(authHeader: string | undefined | null): string | null {
  const match = (authHeader || '').trim().match(/^Bearer\s+(.+)$/i);
  return match?.[1] ?? null;
}
