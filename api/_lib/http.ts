// Phần nhận yêu cầu và trả lời dùng chung cho các hàm trong api/.
import { getRuntimeEnv } from './firebaseEnv.ts';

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
  const raw = req.headers?.[name];
  return Array.isArray(raw) ? raw[0] : raw;
}

export async function readNodeRequestBody(req: NodeLikeReq): Promise<unknown> {
  if (req.body !== undefined) {
    if (typeof req.body === 'string') {
      try {
        return JSON.parse(req.body);
      } catch {
        return {};
      }
    }
    return req.body;
  }
  if (typeof req[Symbol.asyncIterator] !== 'function') return {};
  const chunks: string[] = [];
  for await (const chunk of req as AsyncIterable<unknown>) {
    chunks.push(typeof chunk === 'string' ? chunk : String(chunk));
  }
  const raw = chunks.join('').trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

/** Cho phép app chạy ở localhost, trong Android (capacitor) và ở APP_URL gọi tới. */
export function applyCorsHeaders(req: NodeLikeReq, res: NodeLikeRes, methods: string): void {
  const origin = headerValue(req, 'origin');
  const allowedOrigin =
    origin &&
    (/^(https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?|capacitor:\/\/localhost)$/i.test(origin) ||
      origin === getRuntimeEnv().APP_URL)
      ? origin
      : '*';
  res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
  res.setHeader('Access-Control-Allow-Methods', methods);
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Cache-Control', 'no-store');
}
