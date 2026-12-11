// Đọc biến môi trường và xác định dự án/cơ sở dữ liệu Firebase cho các hàm máy chủ trong api/.
// Dùng chung cho trợ lý AI (api/chat.ts) và cổng quản trị (api/admin.ts).

export type RuntimeEnv = Record<string, string | undefined>;

export function getRuntimeEnv(explicit?: RuntimeEnv): RuntimeEnv {
  if (explicit) return explicit;
  const g = globalThis as { process?: { env?: RuntimeEnv } };
  return g.process?.env ?? {};
}

export interface FirebaseTarget {
  projectId: string;
  databaseId: string;
}

const STAGING_DATABASE_ID = 'ai-studio-2f8a6eaa-5551-42d9-b63d-59c8fe30c218';

export function resolveFirebaseTarget(env: RuntimeEnv): FirebaseTarget {
  const projectId = (env.FIREBASE_PROJECT_ID || env.VITE_FIREBASE_PROJECT_ID || 'battrace').trim();
  const defaultDatabaseId = projectId === 'fundhubcc' ? 'fundhubdb' : STAGING_DATABASE_ID;
  const databaseId = (env.FIREBASE_DATABASE_ID || env.VITE_FIREBASE_DATABASE_ID || defaultDatabaseId).trim();
  return { projectId, databaseId };
}

export function wrapFetch(custom?: typeof fetch): typeof fetch {
  return (input, init) => (custom ? custom(input, init) : globalThis.fetch(input, init));
}

/** Mã hoá chuỗi base64url (không đệm) — dùng cho JWT. */
export function toBase64Url(input: Uint8Array | string): string {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decodeBase64UrlToBytes(input: string): Uint8Array {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(input.length / 4) * 4, '=');
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}
