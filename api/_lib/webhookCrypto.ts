// Mã hóa AES-256-GCM cho URL/Token webhook lưu trên Firestore và ký HMAC-SHA256 cho Generic Webhook.
import type { WorkspaceWebhookChannel } from '../../src/core/webhookTypes.ts';

const AES_VERSION = 'v1';
const IV_BYTES = 12;

export class WebhookKeyMissingError extends Error {
  constructor() {
    super('WEBHOOK_ENCRYPTION_KEY is missing or invalid.');
    this.name = 'WebhookKeyMissingError';
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(b64, 'base64'));
  }
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

/** Nhận khóa 32 byte dạng 64 ký tự hex hoặc base64 chuẩn. */
export function parseWebhookEncryptionKey(raw: string | undefined): Uint8Array | null {
  const trimmed = (raw || '').trim();
  if (!trimmed) return null;
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return hexToBytes(trimmed);
  }
  try {
    const normalized = trimmed.replace(/-/g, '+').replace(/_/g, '/');
    const decoded = base64ToBytes(normalized);
    if (decoded.byteLength === 32) return decoded;
  } catch {
    return null;
  }
  return null;
}

async function importAesKey(rawKey: string | undefined): Promise<CryptoKey> {
  const keyBytes = parseWebhookEncryptionKey(rawKey);
  if (!keyBytes) throw new WebhookKeyMissingError();
  return crypto.subtle.importKey('raw', toArrayBuffer(keyBytes), { name: 'AES-GCM' }, false, [
    'encrypt',
    'decrypt',
  ]);
}

export async function encryptWebhookJson(
  payload: unknown,
  rawKey: string | undefined,
): Promise<string> {
  const key = await importAesKey(rawKey);
  const iv = new Uint8Array(IV_BYTES);
  crypto.getRandomValues(iv);
  const plaintext = new TextEncoder().encode(JSON.stringify(payload));
  const encrypted = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(iv) },
      key,
      toArrayBuffer(plaintext),
    ),
  );
  return `${AES_VERSION}.${bytesToBase64(iv)}.${bytesToBase64(encrypted)}`;
}

export async function decryptWebhookJson<T>(
  ciphertext: string,
  rawKey: string | undefined,
): Promise<T> {
  const parts = ciphertext.split('.');
  if (parts.length !== 3 || parts[0] !== AES_VERSION) {
    throw new Error('Invalid encrypted webhook payload.');
  }
  const key = await importAesKey(rawKey);
  const iv = base64ToBytes(parts[1]);
  const data = base64ToBytes(parts[2]);
  if (iv.byteLength !== IV_BYTES) {
    throw new Error('Invalid IV length.');
  }
  const decrypted = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv) },
    key,
    toArrayBuffer(data),
  );
  return JSON.parse(new TextDecoder().decode(decrypted)) as T;
}

/** Sinh Signing Secret cho Generic Webhook (chỉ hiển thị 1 lần lúc tạo hoặc xoay khóa). */
export function generateWebhookSigningSecret(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  const b64url = bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `whsec_${b64url}`;
}

/** Ký HMAC-SHA256 theo mẫu `sha256=<hex>` trên chuỗi `${timestampSec}.${rawBody}`. */
export async function signWebhookPayload(
  secret: string,
  timestampSec: number,
  rawBody: string,
): Promise<string> {
  const secretBytes = new TextEncoder().encode(secret);
  const key = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(secretBytes),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const message = new TextEncoder().encode(`${timestampSec}.${rawBody}`);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, toArrayBuffer(message)));
  return `sha256=${bytesToHex(sig)}`;
}

export interface StoredTelegramTarget {
  botToken: string;
  chatId: string;
  threadId?: string;
}

export interface StoredUrlTarget {
  url: string;
  payloadMode?: 'full' | 'text_only' | 'custom_template';
  customTemplate?: string;
}

export type StoredWebhookTarget = StoredTelegramTarget | StoredUrlTarget;

function maskEdge(raw: string, keepStart = 4, keepEnd = 3): string {
  if (raw.length <= keepStart + keepEnd) return '***';
  return `${raw.slice(0, keepStart)}…${raw.slice(-keepEnd)}`;
}

/** Tạo chuỗi hiển thị ẩn toàn bộ bí mật (xóa sạch query string key/token của Google Chat và token path). */
export function maskWebhookTarget(
  channel: WorkspaceWebhookChannel,
  target: StoredWebhookTarget,
): string {
  if (channel === 'TELEGRAM') {
    const tg = target as StoredTelegramTarget;
    const maskedChat = tg.chatId.startsWith('@')
      ? tg.chatId
      : maskEdge(tg.chatId, Math.min(4, tg.chatId.length), 2);
    const topicPart = tg.threadId ? ` · Topic #${tg.threadId}` : '';
    return `Telegram · Chat ${maskedChat}${topicPart}`;
  }
  const url = (target as StoredUrlTarget).url;
  try {
    const parsed = new URL(url);
    if (channel === 'DISCORD') {
      const match = parsed.pathname.match(/^\/api\/webhooks\/(\d+)\//);
      const idPart = match ? maskEdge(match[1], 4, 2) : '***';
      return `Discord · /webhooks/${idPart}/***`;
    }
    if (channel === 'SLACK') {
      const parts = parsed.pathname.split('/').filter(Boolean);
      const teamPart = parts[1] ? `${parts[1].slice(0, 4)}…` : '***';
      return `Slack · /services/${teamPart}/***`;
    }
    if (channel === 'GOOGLE_CHAT') {
      const match = parsed.pathname.match(/^\/v1\/spaces\/([^/]+)\/messages$/);
      const spacePart = match ? maskEdge(match[1], 4, 2) : '***';
      const hasThread = parsed.searchParams.has('threadKey');
      return `Google Chat · spaces/${spacePart}/***${hasThread ? ' (thread)' : ''}`;
    }
    if (channel === 'SOCCHAT') {
      return `SocChat · ${parsed.host}/***`;
    }
    const cleanPath =
      parsed.pathname.length > 24
        ? `${parsed.pathname.slice(0, 16)}…${parsed.pathname.slice(-5)}`
        : parsed.pathname;
    return `${parsed.origin}${cleanPath === '/' ? '' : cleanPath}`;
  } catch {
    return '***';
  }
}
