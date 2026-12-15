// Phần nhận yêu cầu và trả lời dùng chung cho các hàm trong api/.
import { getRuntimeEnv, type RuntimeEnv } from './firebaseEnv.ts';

export const MAX_REQUEST_BODY_BYTES = 256 * 1024;

export class PayloadTooLargeError extends Error {
  constructor(message = 'Request body too large.') {
    super(message);
    this.name = 'PayloadTooLargeError';
  }
}

export interface NodeLikeReq {
  method?: string;
  url?: string;
  headers?: Record<string, string | string[] | undefined>;
  body?: unknown;
  query?: Record<string, string | string[] | undefined>;
  [Symbol.asyncIterator]?: () => AsyncIterator<unknown>;
}

export interface NodeLikeRes {
  status: (code: number) => NodeLikeRes;
  setHeader: (name: string, value: string) => void;
  json: (payload: unknown) => void;
  end: (chunk?: string) => void;
}

export function headerValue(req: NodeLikeReq, name: string): string | undefined {
  const headers = req.headers;
  if (!headers) return undefined;
  const direct = headers[name];
  if (direct !== undefined) return Array.isArray(direct) ? direct[0] : direct;
  const target = name.toLowerCase();
  for (const [k, val] of Object.entries(headers)) {
    if (k.toLowerCase() === target) {
      return Array.isArray(val) ? val[0] : val;
    }
  }
  return undefined;
}

export async function readNodeRequestBody(
  req: NodeLikeReq,
  maxBytes = MAX_REQUEST_BODY_BYTES,
): Promise<unknown> {
  const rawLength = headerValue(req, 'content-length');
  if (rawLength !== undefined) {
    const contentLength = Number(rawLength);
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      throw new PayloadTooLargeError();
    }
  }

  const encoder = new TextEncoder();
  const decoder = new TextDecoder();

  if (req.body !== undefined) {
    if (typeof req.body === 'string') {
      if (encoder.encode(req.body).byteLength > maxBytes) {
        throw new PayloadTooLargeError();
      }
      try {
        return JSON.parse(req.body);
      } catch {
        return {};
      }
    }
    if (req.body instanceof Uint8Array) {
      if (req.body.byteLength > maxBytes) {
        throw new PayloadTooLargeError();
      }
      try {
        return JSON.parse(decoder.decode(req.body));
      } catch {
        return {};
      }
    }
    return req.body;
  }

  if (typeof req[Symbol.asyncIterator] !== 'function') return {};
  const chunks: string[] = [];
  let totalBytes = 0;
  for await (const chunk of req as AsyncIterable<unknown>) {
    if (chunk instanceof Uint8Array) {
      totalBytes += chunk.byteLength;
      if (totalBytes > maxBytes) {
        throw new PayloadTooLargeError();
      }
      chunks.push(decoder.decode(chunk, { stream: true }));
    } else {
      const str = typeof chunk === 'string' ? chunk : String(chunk);
      totalBytes += encoder.encode(str).byteLength;
      if (totalBytes > maxBytes) {
        throw new PayloadTooLargeError();
      }
      chunks.push(str);
    }
  }
  const trailing = decoder.decode();
  if (trailing) chunks.push(trailing);
  const raw = chunks.join('').trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

function parseAllowedOrigin(raw: string | undefined): string | null {
  const trimmed = (raw || '').trim();
  if (!trimmed) return null;
  try {
    return new URL(trimmed).origin;
  } catch {
    return null;
  }
}

function isOriginAllowed(origin: string, env: RuntimeEnv): boolean {
  if (/^(https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?|capacitor:\/\/localhost)$/i.test(origin)) {
    return true;
  }
  const allowed = new Set<string>();
  const appOrigin = parseAllowedOrigin(env.APP_URL);
  if (appOrigin) allowed.add(appOrigin);
  for (const item of (env.ALLOWED_ORIGINS || '').split(',')) {
    const parsed = parseAllowedOrigin(item);
    if (parsed) allowed.add(parsed);
  }
  const vercelUrl = (env.VERCEL_URL || '').trim();
  if (vercelUrl) {
    const withScheme = /^https?:\/\//i.test(vercelUrl) ? vercelUrl : `https://${vercelUrl}`;
    const vercelOrigin = parseAllowedOrigin(withScheme);
    if (vercelOrigin) allowed.add(vercelOrigin);
  }
  return allowed.has(origin);
}

/** Chỉ cấp quyền CORS cho localhost, Capacitor (Android) và các domain được cấu hình rõ ràng. */
export function applyCorsHeaders(
  req: NodeLikeReq,
  res: NodeLikeRes,
  methods: string,
  explicitEnv?: RuntimeEnv,
): void {
  const origin = (headerValue(req, 'origin') || '').trim();
  const env = getRuntimeEnv(explicitEnv);
  res.setHeader('Vary', 'Origin');
  if (origin && isOriginAllowed(origin, env)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
  }
  res.setHeader('Access-Control-Allow-Methods', methods);
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Cache-Control', 'no-store');
}
