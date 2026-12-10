export interface ClientErrorRecord {
  id: string;
  timestamp: string;
  source: 'ErrorBoundary' | 'Firestore' | 'UnhandledRejection' | 'Runtime';
  code?: string;
  message: string;
  route: string;
}

const MAX_TELEMETRY_RECORDS = 25;
const STORAGE_KEY = 'fundhub_error_telemetry_v1';
const inMemoryRecords: ClientErrorRecord[] = [];
type CloudErrorSink = (record: ClientErrorRecord) => void;
let activeCloudErrorSink: CloudErrorSink | null = null;

export function registerCloudErrorSink(sink: CloudErrorSink | null): () => void {
  activeCloudErrorSink = sink;
  return () => {
    if (activeCloudErrorSink === sink) {
      activeCloudErrorSink = null;
    }
  };
}

function sanitizeTelemetryMessage(raw: string): string {
  return raw
    // Redact emails, query/hash secrets, public/join routes, phone/account digits, and tokens
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[redacted-email]')
    .replace(/([?&#]m=)[^&\s#]+/gi, '$1[redacted]')
    .replace(/(\/(?:p|public|join)\/)[A-Za-z0-9_-]+/gi, '$1[token]')
    .replace(/\b\d{9,14}\b/g, '[redacted-digits]')
    .replace(/\b(?=[A-Za-z0-9_-]*[A-Za-z])(?=[A-Za-z0-9_-]*\d)[A-Za-z0-9_-]{14,}\b/g, '[redacted-token]')
    .replace(/\b[A-Za-z0-9_-]{24,}\b/g, '[redacted-token]')
    .slice(0, 240);
}

function getSafeRoute(): string {
  if (typeof window === 'undefined') return '/';
  const pathname = window.location.pathname || '/';
  // Preserve route category without leaking secret join/public tokens in path
  if (pathname.startsWith('/p/')) return '/p/[token]';
  if (pathname.startsWith('/public/')) return '/public/[token]';
  if (pathname.startsWith('/join/')) return '/join/[token]';
  return pathname.slice(0, 80);
}

export function clearClientErrorTelemetry(): void {
  inMemoryRecords.length = 0;
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.removeItem(STORAGE_KEY);
    }
  } catch {
    // Non-fatal storage cleanup
  }
}

export function reportClientError(
  source: ClientErrorRecord['source'],
  error: unknown,
  extra?: { code?: string; operationType?: string },
): ClientErrorRecord {
  const rawMessage = error instanceof Error ? error.message : String(error || 'Unknown error');
  const rawCode =
    extra?.code ||
    (error && typeof error === 'object' && 'code' in error ? String((error as { code?: unknown }).code || '') : '');
  const opPrefix = extra?.operationType ? `[${extra.operationType}] ` : '';

  const record: ClientErrorRecord = {
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: new Date().toISOString(),
    source,
    ...(rawCode ? { code: rawCode.slice(0, 64) } : {}),
    message: sanitizeTelemetryMessage(`${opPrefix}${rawMessage}`),
    route: getSafeRoute(),
  };

  inMemoryRecords.push(record);
  if (inMemoryRecords.length > MAX_TELEMETRY_RECORDS) {
    inMemoryRecords.shift();
  }

  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(inMemoryRecords));
    }
  } catch {
    // Non-fatal in private browsing or restricted contexts
  }

  const endpoint = import.meta.env?.VITE_ERROR_TELEMETRY_URL;
  if (
    endpoint &&
    typeof endpoint === 'string' &&
    endpoint.startsWith('https://') &&
    typeof navigator !== 'undefined' &&
    typeof navigator.sendBeacon === 'function'
  ) {
    try {
      navigator.sendBeacon(
        endpoint,
        new Blob([JSON.stringify(record)], { type: 'application/json' }),
      );
    } catch {
      // Non-fatal beacon failure
    }
  }

  if (activeCloudErrorSink) {
    try {
      activeCloudErrorSink(record);
    } catch {
      // Never let cloud sink recursion break client telemetry
    }
  }

  return record;
}

export function getRecentClientErrors(): ClientErrorRecord[] {
  if (inMemoryRecords.length > 0) return [...inMemoryRecords];
  try {
    if (typeof sessionStorage !== 'undefined') {
      const raw = sessionStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed.slice(-MAX_TELEMETRY_RECORDS);
      }
    }
  } catch {
    // Ignore corrupt sessionStorage
  }
  return [];
}
