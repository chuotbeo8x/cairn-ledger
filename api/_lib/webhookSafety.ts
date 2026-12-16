// Kiểm tra URL/đích webhook chống SSRF, DNS rebinding, redirect và giới hạn phản hồi.
import { lookup as dnsLookupPromise } from 'node:dns/promises';
import {
  MAX_WEBHOOK_URL_LEN,
  type WorkspaceWebhookChannel,
} from '../../src/core/webhookTypes.ts';
import type { StoredTelegramTarget, StoredUrlTarget, StoredWebhookTarget } from './webhookCrypto.ts';

export const WORKSPACE_WEBHOOK_TIMEOUT_MS = 4500;
const MAX_ERROR_BODY_BYTES = 2048;

export type DnsLookupFn = (hostname: string) => Promise<string[]>;

export async function defaultDnsLookup(hostname: string): Promise<string[]> {
  const results = await dnsLookupPromise(hostname, { all: true, verbatim: true });
  return results.map((entry) => entry.address);
}

function parseIpv4(raw: string): [number, number, number, number] | null {
  const parts = raw.split('.');
  if (parts.length !== 4) return null;
  const nums: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    if (part.length > 1 && part.startsWith('0')) return null;
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    nums.push(n);
  }
  return [nums[0], nums[1], nums[2], nums[3]];
}

function isPrivateIpv4Octets(a: number, b: number, c: number, d: number): boolean {
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24 TEST-NET-1
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmark
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 TEST-NET-3
  if (a >= 224) return true; // Multicast & reserved (>= 224.0.0.0, including 255.255.255.255)
  if (a === 255 && b === 255 && c === 255 && d === 255) return true;
  return false;
}

/** Chặn toàn bộ IP nội bộ/loopback/metadata cho cả IPv4, IPv6 và IPv4-mapped IPv6. */
export function isPrivateOrReservedIp(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, '').split('%')[0];
  if (!ip) return true;

  const v4 = parseIpv4(ip);
  if (v4) {
    return isPrivateIpv4Octets(v4[0], v4[1], v4[2], v4[3]);
  }

  // IPv4-mapped IPv6 dạng ::ffff:127.0.0.1 hoặc 0:0:0:0:0:ffff:127.0.0.1
  const mappedDotted = ip.match(/^(?:::(?:ffff:)?|(?:0+:){5}ffff:)(\d+\.\d+\.\d+\.\d+)$/);
  if (mappedDotted) {
    const mappedV4 = parseIpv4(mappedDotted[1]);
    return mappedV4 ? isPrivateIpv4Octets(mappedV4[0], mappedV4[1], mappedV4[2], mappedV4[3]) : true;
  }

  // IPv4-mapped IPv6 dạng hex ::ffff:7f00:1 hoặc ::ffff:7f00:0001
  const mappedHex = ip.match(/^(?:::(?:ffff:)?|(?:0+:){5}ffff:)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (mappedHex) {
    const hi = Number.parseInt(mappedHex[1], 16);
    const lo = Number.parseInt(mappedHex[2], 16);
    return isPrivateIpv4Octets((hi >> 8) & 0xff, hi & 0xff, (lo >> 8) & 0xff, lo & 0xff);
  }

  if (ip === '::' || ip === '::1') return true;
  if (/^(?:0+:){7}0*[01]$/.test(ip)) return true;
  if (/^(?:fc|fd)[0-9a-f]{2}:/.test(ip)) return true; // ULA fc00::/7
  if (/^fe[89ab][0-9a-f]:/.test(ip)) return true; // Link-local fe80::/10
  if (/^ff[0-9a-f]{2}:/.test(ip)) return true; // Multicast ff00::/8
  if (/^2001:0?db8:/i.test(ip)) return true; // Documentation 2001:db8::/32
  if (ip.startsWith('64:ff9b::')) return true; // NAT64 well-known prefix

  // Nếu không phải định dạng IPv6 hợp lệ (có dấu :) thì không phải IP công khai hợp lệ
  if (!ip.includes(':')) return true;
  return false;
}

export function isDisallowedHostname(rawHost: string): boolean {
  const host = rawHost.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || !host.includes('.')) return true;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.home.arpa')
  ) {
    return true;
  }
  // Từ chối IP literal dạng số (kể cả số nguyên decimal/hex/octal)
  if (/^\d+$/.test(host) || /^0x[0-9a-f]+$/i.test(host)) return true;
  if (host.includes(':')) return isPrivateOrReservedIp(host);
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) return isPrivateOrReservedIp(host);
  return false;
}

export interface WebhookTargetInput {
  url?: unknown;
  botToken?: unknown;
  chatId?: unknown;
  threadId?: unknown;
  payloadMode?: unknown;
}

export type ValidateTargetResult =
  | { ok: true; target: StoredWebhookTarget }
  | { ok: false; reason: string };

function str(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function validateBasicHttpsUrl(raw: string): URL | null {
  if (!raw || raw.length > MAX_WEBHOOK_URL_LEN) return null;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  if (parsed.username || parsed.password) return null;
  if (parsed.port && parsed.port !== '443') return null;
  if (parsed.hash) return null;
  return parsed;
}

/** Xác thực đích webhook theo từng loại kênh (whitelist chặt cho 4 preset + HTTPS an toàn cho Generic). */
export function validateWebhookTarget(
  channel: WorkspaceWebhookChannel,
  input: WebhookTargetInput,
): ValidateTargetResult {
  if (channel === 'TELEGRAM') {
    const botToken = str(input.botToken);
    const chatId = str(input.chatId);
    const threadId = str(input.threadId);
    if (!/^\d{5,16}:[A-Za-z0-9_-]{20,100}$/.test(botToken)) {
      return { ok: false, reason: 'INVALID_TELEGRAM_TOKEN' };
    }
    if (!/^(?:-?\d{4,20}|@[A-Za-z0-9_]{5,64})$/.test(chatId)) {
      return { ok: false, reason: 'INVALID_TELEGRAM_CHAT_ID' };
    }
    if (threadId && !/^\d{1,12}$/.test(threadId)) {
      return { ok: false, reason: 'INVALID_TELEGRAM_THREAD_ID' };
    }
    const target: StoredTelegramTarget = {
      botToken,
      chatId,
      ...(threadId ? { threadId } : {}),
    };
    return { ok: true, target };
  }

  const rawUrl = str(input.url);
  const parsed = validateBasicHttpsUrl(rawUrl);
  if (!parsed) return { ok: false, reason: 'INVALID_URL' };
  const host = parsed.hostname.toLowerCase();

  if (channel === 'DISCORD') {
    if (host !== 'discord.com' && host !== 'discordapp.com') {
      return { ok: false, reason: 'INVALID_DISCORD_HOST' };
    }
    if (!/^\/api\/webhooks\/\d{10,32}\/[A-Za-z0-9_-]{20,120}$/.test(parsed.pathname)) {
      return { ok: false, reason: 'INVALID_DISCORD_PATH' };
    }
    const allowedQuery = new URLSearchParams();
    const threadId = parsed.searchParams.get('thread_id');
    if (threadId) {
      if (!/^\d{10,32}$/.test(threadId)) return { ok: false, reason: 'INVALID_DISCORD_THREAD' };
      allowedQuery.set('thread_id', threadId);
    }
    const cleanUrl = `https://discord.com${parsed.pathname}${allowedQuery.size ? `?${allowedQuery.toString()}` : ''}`;
    return { ok: true, target: { url: cleanUrl } satisfies StoredUrlTarget };
  }

  if (channel === 'SLACK') {
    if (host !== 'hooks.slack.com') {
      return { ok: false, reason: 'INVALID_SLACK_HOST' };
    }
    if (!/^\/services\/[A-Za-z0-9]{6,24}\/[A-Za-z0-9]{6,24}\/[A-Za-z0-9]{16,64}$/.test(parsed.pathname)) {
      return { ok: false, reason: 'INVALID_SLACK_PATH' };
    }
    if (parsed.search) {
      return { ok: false, reason: 'INVALID_SLACK_QUERY' };
    }
    return { ok: true, target: { url: `https://hooks.slack.com${parsed.pathname}` } };
  }

  if (channel === 'GOOGLE_CHAT') {
    if (host !== 'chat.googleapis.com') {
      return { ok: false, reason: 'INVALID_GOOGLE_CHAT_HOST' };
    }
    if (!/^\/v1\/spaces\/[A-Za-z0-9_-]{3,80}\/messages$/.test(parsed.pathname)) {
      return { ok: false, reason: 'INVALID_GOOGLE_CHAT_PATH' };
    }
    const key = parsed.searchParams.get('key')?.trim() ?? '';
    const token = parsed.searchParams.get('token')?.trim() ?? '';
    if (!key || !token) {
      return { ok: false, reason: 'MISSING_GOOGLE_CHAT_CREDENTIALS' };
    }
    const cleanQuery = new URLSearchParams();
    cleanQuery.set('key', key);
    cleanQuery.set('token', token);
    const threadKey = parsed.searchParams.get('threadKey')?.trim();
    if (threadKey && threadKey.length <= 128) {
      cleanQuery.set('threadKey', threadKey);
      const replyOpt = parsed.searchParams.get('messageReplyOption')?.trim();
      cleanQuery.set(
        'messageReplyOption',
        replyOpt === 'REPLY_MESSAGE_OR_FAIL'
          ? 'REPLY_MESSAGE_OR_FAIL'
          : 'REPLY_MESSAGE_FALLBACK_TO_NEW_THREAD',
      );
    }
    return {
      ok: true,
      target: { url: `https://chat.googleapis.com${parsed.pathname}?${cleanQuery.toString()}` },
    };
  }

  if (channel === 'SOCCHAT') {
    // SocChat (VNPAY) – URL webhook nhóm, ví dụ https://webhook-socchat.vnpay.vn/api/v2/...
    if (isDisallowedHostname(host)) {
      return { ok: false, reason: 'DISALLOWED_HOST' };
    }
    return { ok: true, target: { url: parsed.toString() } };
  }

  // GENERIC HTTPS
  if (isDisallowedHostname(host)) {
    return { ok: false, reason: 'DISALLOWED_HOST' };
  }
  const payloadMode =
    input.payloadMode === 'text_only'
      ? 'text_only'
      : input.payloadMode === 'custom_template'
        ? 'custom_template'
        : 'full';
  return { ok: true, target: { url: parsed.toString(), payloadMode } };
}

function measureJsonDepth(node: unknown, depth = 0): number {
  if (depth > 6) return depth;
  if (Array.isArray(node)) {
    let max = depth + 1;
    for (const item of node) {
      max = Math.max(max, measureJsonDepth(item, depth + 1));
    }
    return max;
  }
  if (node && typeof node === 'object') {
    let max = depth + 1;
    for (const val of Object.values(node as Record<string, unknown>)) {
      max = Math.max(max, measureJsonDepth(val, depth + 1));
    }
    return max;
  }
  return depth;
}

/** Xác thực mẫu JSON tùy chỉnh cho kênh Generic (object JSON hợp lệ, <= 1500 ký tự, sâu <= 5 tầng). */
export function validateCustomJsonTemplate(
  raw: unknown,
  maxLen = 1500,
): { ok: true; template: string } | { ok: false; reason: string } {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!text || text.length > maxLen) {
    return { ok: false, reason: 'INVALID_TEMPLATE_LENGTH' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, reason: 'INVALID_JSON' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, reason: 'TEMPLATE_MUST_BE_OBJECT' };
  }
  if (measureJsonDepth(parsed) > 5) {
    return { ok: false, reason: 'TEMPLATE_TOO_DEEP' };
  }
  return { ok: true, template: text };
}

/** Kiểm tra phân giải DNS của host Generic không trỏ về bất kỳ IP nội bộ nào (chống DNS rebinding). */
export async function assertSafePublicHostname(
  hostname: string,
  dnsLookup: DnsLookupFn = defaultDnsLookup,
): Promise<{ ok: true } | { ok: false; errorCode: string }> {
  if (isDisallowedHostname(hostname)) {
    return { ok: false, errorCode: 'DISALLOWED_HOST' };
  }
  let addresses: string[];
  try {
    addresses = await dnsLookup(hostname);
  } catch {
    return { ok: false, errorCode: 'DNS_FAILED' };
  }
  if (!Array.isArray(addresses) || addresses.length === 0) {
    return { ok: false, errorCode: 'DNS_FAILED' };
  }
  for (const addr of addresses) {
    if (isPrivateOrReservedIp(addr)) {
      return { ok: false, errorCode: 'PRIVATE_IP_BLOCKED' };
    }
  }
  return { ok: true };
}

export interface SafeWebhookFetchResult {
  ok: boolean;
  httpStatus: number | null;
  latencyMs: number;
  errorCode: string;
  errorDetail?: string;
}

function sanitizeErrorSnippet(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    const errObj =
      parsed && typeof parsed.error === 'object' && parsed.error !== null
        ? (parsed.error as Record<string, unknown>)
        : parsed;
    if (errObj && ('details' in errObj || 'message' in errObj || 'code' in errObj)) {
      const parts: string[] = [];
      if (typeof errObj.code === 'string' && errObj.code) parts.push(errObj.code);
      if (typeof errObj.message === 'string' && errObj.message) parts.push(errObj.message);
      if (errObj.details !== undefined && errObj.details !== null) {
        parts.push(`details: ${JSON.stringify(errObj.details)}`);
      }
      if (parts.length > 0) {
        return parts.join(' | ').slice(0, 500);
      }
    }
  } catch {
    // Non-JSON response body: fallback to cleaned text
  }
  const compact = trimmed
    .replace(/<[^>]+>/g, ' ')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return compact.slice(0, 500);
}

async function readBoundedText(resp: Response, maxBytes: number): Promise<string> {
  try {
    if (!resp.body) {
      const text = await resp.text();
      return text.slice(0, maxBytes);
    }
    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let out = '';
    let readBytes = 0;
    while (readBytes < maxBytes) {
      const chunk = await reader.read();
      if (chunk.done) break;
      const bytes = chunk.value;
      const remaining = maxBytes - readBytes;
      const slice = bytes.byteLength > remaining ? bytes.subarray(0, remaining) : bytes;
      readBytes += slice.byteLength;
      out += decoder.decode(slice, { stream: true });
      if (readBytes >= maxBytes) {
        await reader.cancel().catch(() => undefined);
        break;
      }
    }
    out += decoder.decode();
    return out;
  } catch {
    return '';
  }
}

export async function safeWebhookFetch(params: {
  url: string;
  headers: Record<string, string>;
  body: string;
  fetchImpl: typeof fetch;
  dnsLookup?: DnsLookupFn;
  skipDnsCheck?: boolean;
  timeoutMs?: number;
  nowMs?: () => number;
}): Promise<SafeWebhookFetchResult> {
  const clock = params.nowMs ?? (() => Date.now());
  const startedAt = clock();
  const parsed = validateBasicHttpsUrl(params.url);
  if (!parsed) {
    return { ok: false, httpStatus: null, latencyMs: 0, errorCode: 'INVALID_URL' };
  }

  if (!params.skipDnsCheck) {
    const dnsCheck = await assertSafePublicHostname(parsed.hostname, params.dnsLookup);
    if (!dnsCheck.ok) {
      return {
        ok: false,
        httpStatus: null,
        latencyMs: Math.max(0, clock() - startedAt),
        errorCode: dnsCheck.errorCode,
      };
    }
  }

  const timeoutMs = params.timeoutMs ?? WORKSPACE_WEBHOOK_TIMEOUT_MS;
  const signal =
    typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
      ? AbortSignal.timeout(timeoutMs)
      : undefined;

  try {
    const resp = await params.fetchImpl(params.url, {
      method: 'POST',
      headers: params.headers,
      body: params.body,
      redirect: 'manual',
      ...(signal ? { signal } : {}),
    });
    const latencyMs = Math.max(0, clock() - startedAt);

    if (resp.status >= 300 && resp.status < 400) {
      return { ok: false, httpStatus: resp.status, latencyMs, errorCode: 'REDIRECT_NOT_ALLOWED' };
    }
    if (!resp.ok) {
      const rawBody = await readBoundedText(resp, MAX_ERROR_BODY_BYTES);
      const errorDetail = sanitizeErrorSnippet(rawBody);
      return {
        ok: false,
        httpStatus: resp.status,
        latencyMs,
        errorCode: `HTTP_${resp.status}`,
        ...(errorDetail ? { errorDetail } : {}),
      };
    }
    return { ok: true, httpStatus: resp.status, latencyMs, errorCode: '' };
  } catch (err) {
    const latencyMs = Math.max(0, clock() - startedAt);
    const isAbort =
      err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
    return {
      ok: false,
      httpStatus: null,
      latencyMs,
      errorCode: isAbort ? 'TIMEOUT' : 'NETWORK_ERROR',
    };
  }
}
