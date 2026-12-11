import {
  buildAiSystemPrompt,
  callGroqChatWithAutoFallback,
  GROQ_DEFAULT_MODEL,
  GROQ_FALLBACK_MODEL_DEFAULT,
  resetGroqModelCacheForTests,
} from '../src/core/aiPrompt.ts';
import { decideAiUsage, type AiUsageCounter, type AiUsageDecision } from '../src/core/aiUsageLimit.ts';
import type { Lang } from '../src/types/ledger.ts';

export interface AiChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface HandleAiChatParams {
  method?: string;
  authHeader?: string;
  body?: unknown;
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  nowMs?: number;
  enableRemoteConfig?: boolean;
  /** Đếm lượt hỏi ở Firestore (dùng chung mọi máy chủ). Mặc định bật cùng lúc với cấu hình từ xa. */
  enableSharedRateLimit?: boolean;
}

export interface HandleAiChatResult {
  status: number;
  body: Record<string, unknown>;
}

interface JwkCacheEntry {
  keys: Record<string, JsonWebKey>;
  expiresAtMs: number;
}

const FIREBASE_JWKS_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const DEFAULT_RPM_LIMIT = 6;
const DEFAULT_DAILY_LIMIT = 25;
const MAX_MESSAGES = 12;
const MAX_MESSAGE_CHARS = 1200;
const MAX_CONTEXT_CHARS = 6000;
/** Trần đếm cho người không giới hạn; khớp trần 100000 của luật /ai_usage. */
const VIP_COUNT_LIMIT = 100_000;

interface RemoteAiConfig {
  aiEnabled: boolean;
  dailyLimit: number;
  rpmLimit: number;
  primaryModel: string;
  vipUids: string[];
}

interface RemoteConfigCacheEntry {
  value: RemoteAiConfig | null;
  expiresAtMs: number;
}

let jwksCache: JwkCacheEntry | null = null;
let remoteConfigCache: RemoteConfigCacheEntry | null = null;
const rateLimitMap = new Map<string, AiUsageCounter>();

function getRuntimeEnv(explicit?: Record<string, string | undefined>): Record<string, string | undefined> {
  if (explicit) return explicit;
  const g = globalThis as { process?: { env?: Record<string, string | undefined> } };
  return g.process?.env ?? {};
}

export function resetAiProxyCachesForTests(): void {
  jwksCache = null;
  remoteConfigCache = null;
  rateLimitMap.clear();
  resetGroqModelCacheForTests();
}

interface FirestoreFieldValue {
  booleanValue?: boolean;
  integerValue?: string | number;
  stringValue?: string;
  arrayValue?: { values?: Array<{ stringValue?: string }> };
}

async function fetchRemoteAiConfig(params: {
  projectId: string;
  databaseId: string;
  idToken: string;
  fetchImpl: typeof fetch;
  nowMs: number;
}): Promise<RemoteAiConfig | null> {
  if (remoteConfigCache && remoteConfigCache.expiresAtMs > params.nowMs) {
    return remoteConfigCache.value;
  }
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    params.projectId,
  )}/databases/${encodeURIComponent(params.databaseId)}/documents/system_config/global`;
  try {
    const resp = await params.fetchImpl(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${params.idToken}` },
    });
    if (!resp.ok) {
      remoteConfigCache = { value: null, expiresAtMs: params.nowMs + 30_000 };
      return null;
    }
    const docJson = (await resp.json()) as { fields?: Record<string, FirestoreFieldValue> };
    const fields = docJson.fields;
    if (!fields) {
      remoteConfigCache = { value: null, expiresAtMs: params.nowMs + 30_000 };
      return null;
    }
    const parsedDaily = Number(fields.ai_daily_limit?.integerValue);
    const parsedRpm = Number(fields.ai_rpm_limit?.integerValue);
    const vipValues = fields.ai_vip_uids?.arrayValue?.values ?? [];
    const value: RemoteAiConfig = {
      aiEnabled: fields.ai_enabled?.booleanValue !== false,
      dailyLimit: Number.isFinite(parsedDaily) && parsedDaily > 0 ? Math.floor(parsedDaily) : DEFAULT_DAILY_LIMIT,
      rpmLimit: Number.isFinite(parsedRpm) && parsedRpm > 0 ? Math.floor(parsedRpm) : DEFAULT_RPM_LIMIT,
      primaryModel: (fields.ai_primary_model?.stringValue || '').trim(),
      vipUids: vipValues
        .map((v) => (v.stringValue || '').trim())
        .filter(Boolean),
    };
    remoteConfigCache = { value, expiresAtMs: params.nowMs + 60_000 };
    return value;
  } catch {
    remoteConfigCache = { value: null, expiresAtMs: params.nowMs + 30_000 };
    return null;
  }
}

function decodeBase64UrlToBytes(input: string): Uint8Array {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(input.length / 4) * 4, '=');
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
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

export async function verifyFirebaseIdToken(
  token: string,
  projectId: string,
  options?: { fetchImpl?: typeof fetch; nowMs?: number },
): Promise<{ uid: string }> {
  const cleanToken = token.trim();
  const parts = cleanToken.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed Firebase ID token.');
  }
  const [headerB64, payloadB64, sigB64] = parts;
  const header = decodeBase64UrlJson<{ alg?: string; kid?: string }>(headerB64);
  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Unsupported Firebase token header.');
  }

  const customFetch = options?.fetchImpl;
  const fetchImpl: typeof fetch = (input, init) =>
    customFetch ? customFetch(input, init) : globalThis.fetch(input, init);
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
    auth_time?: number;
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
  if (typeof payload.auth_time === 'number' && payload.auth_time > nowSec + 60) {
    throw new Error('Firebase auth_time invalid.');
  }

  return { uid: payload.sub };
}

type RateDecision = Omit<AiUsageDecision, 'next'>;

function stripNext(decision: AiUsageDecision): RateDecision {
  const { next: _next, ...rest } = decision;
  return rest;
}

// Bộ đếm dự phòng trong bộ nhớ của một máy chủ. Chỉ dùng khi không đọc/ghi được bộ đếm ở Firestore.
export function checkAndConsumeRateLimit(
  uid: string,
  nowMs = Date.now(),
  limits?: { rpm?: number; daily?: number },
): RateDecision {
  const decision = decideAiUsage(rateLimitMap.get(uid) ?? null, nowMs, {
    rpm: limits?.rpm ?? DEFAULT_RPM_LIMIT,
    daily: limits?.daily ?? DEFAULT_DAILY_LIMIT,
  });
  if (decision.next) {
    rateLimitMap.set(uid, decision.next);
  }
  return stripNext(decision);
}

const AI_USAGE_COLLECTION = 'ai_usage';
const AI_USAGE_MAX_ATTEMPTS = 3;

function readIntField(field: FirestoreFieldValue | undefined): number {
  const parsed = Number(field?.integerValue);
  return Number.isFinite(parsed) ? Math.floor(parsed) : 0;
}

function intValue(n: number): { integerValue: string } {
  return { integerValue: String(Math.floor(n)) };
}

/**
 * Đếm lượt hỏi ở Firestore, tài liệu /ai_usage/{uid}, ghi bằng chính token của người hỏi.
 * Luật Firestore chỉ cho bộ đếm tăng lên, nên người dùng không tự xoá hay đặt lại được.
 * Ghi có điều kiện (đúng phiên bản vừa đọc) để hai lượt hỏi song song không ghi đè nhau.
 * Trả về null khi không dùng được Firestore (chưa có luật, lỗi mạng): khi đó dùng bộ đếm dự phòng.
 */
export async function checkAndConsumeSharedRateLimit(params: {
  uid: string;
  idToken: string;
  projectId: string;
  databaseId: string;
  fetchImpl: typeof fetch;
  nowMs: number;
  limits: { rpm: number; daily: number };
}): Promise<RateDecision | null> {
  const dbPath = `projects/${encodeURIComponent(params.projectId)}/databases/${encodeURIComponent(
    params.databaseId,
  )}/documents`;
  const docName = `${dbPath}/${AI_USAGE_COLLECTION}/${encodeURIComponent(params.uid)}`;
  const base = 'https://firestore.googleapis.com/v1';
  const headers = {
    Authorization: `Bearer ${params.idToken}`,
    'Content-Type': 'application/json',
  };

  try {
    for (let attempt = 0; attempt < AI_USAGE_MAX_ATTEMPTS; attempt++) {
      const getResp = await params.fetchImpl(`${base}/${docName}`, { method: 'GET', headers });
      let stored: AiUsageCounter | null = null;
      let updateTime: string | null = null;
      if (getResp.ok) {
        const json = (await getResp.json()) as {
          fields?: Record<string, FirestoreFieldValue>;
          updateTime?: string;
        };
        const f = json.fields ?? {};
        stored = {
          dayIndex: readIntField(f.day_index),
          dayCount: readIntField(f.day_count),
          minuteIndex: readIntField(f.minute_index),
          minuteCount: readIntField(f.minute_count),
        };
        updateTime = json.updateTime ?? null;
        if (!updateTime) return null;
      } else if (getResp.status !== 404) {
        console.warn(`[ai-usage] Không đọc được bộ đếm (${getResp.status}), dùng bộ đếm dự phòng.`);
        return null;
      }

      const decision = decideAiUsage(stored, params.nowMs, params.limits);
      if (!decision.next) {
        return stripNext(decision);
      }

      const commitResp = await params.fetchImpl(`${base}/${dbPath}:commit`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          writes: [
            {
              update: {
                name: docName,
                fields: {
                  day_index: intValue(decision.next.dayIndex),
                  day_count: intValue(decision.next.dayCount),
                  minute_index: intValue(decision.next.minuteIndex),
                  minute_count: intValue(decision.next.minuteCount),
                },
              },
              updateTransforms: [{ fieldPath: 'updated_at', setToServerValue: 'REQUEST_TIME' }],
              currentDocument: updateTime ? { updateTime } : { exists: false },
            },
          ],
        }),
      });
      if (commitResp.ok) {
        return stripNext(decision);
      }
      const errText = await commitResp.text().catch(() => '');
      const isConflict =
        commitResp.status === 409 ||
        (commitResp.status === 400 && /FAILED_PRECONDITION|ALREADY_EXISTS/.test(errText));
      if (!isConflict) {
        console.warn(`[ai-usage] Không ghi được bộ đếm (${commitResp.status}), dùng bộ đếm dự phòng.`);
        return null;
      }
      // Có lượt hỏi khác vừa ghi trước: đọc lại và đếm tiếp.
    }
  } catch {
    console.warn('[ai-usage] Lỗi mạng khi đếm lượt hỏi, dùng bộ đếm dự phòng.');
    return null;
  }

  // Nhiều lượt hỏi giành nhau liên tục: tạm chặn vài giây thay vì cho qua mà không đếm.
  return {
    allowed: false,
    remainingToday: 1,
    dailyLimit: Math.max(1, Math.floor(params.limits.daily)),
    retryAfterSeconds: 2,
  };
}

function parsePositiveIntEnv(raw: string | undefined, fallback: number): number {
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

export async function handleAiChatCore(params: HandleAiChatParams): Promise<HandleAiChatResult> {
  const method = (params.method || 'POST').toUpperCase();
  if (method === 'OPTIONS') {
    return { status: 204, body: {} };
  }
  if (method !== 'POST') {
    return { status: 405, body: { error: 'Method not allowed.', code: 'METHOD_NOT_ALLOWED' } };
  }

  const env = getRuntimeEnv(params.env);
  const apiKey = (env.GROQ_API_KEY || '').trim();
  if (!apiKey) {
    return {
      status: 503,
      body: {
        error: 'Chưa cấu hình GROQ_API_KEY trên máy chủ.',
        code: 'MISSING_API_KEY',
      },
    };
  }

  const authHeader = (params.authHeader || '').trim();
  const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!bearerMatch?.[1]) {
    return {
      status: 401,
      body: { error: 'Thiếu mã xác thực phiên đăng nhập.', code: 'UNAUTHORIZED' },
    };
  }

  const customFetch = params.fetchImpl;
  const fetchImpl: typeof fetch = (input, init) =>
    customFetch ? customFetch(input, init) : globalThis.fetch(input, init);
  const nowMs = params.nowMs ?? Date.now();
  const projectId = (env.FIREBASE_PROJECT_ID || env.VITE_FIREBASE_PROJECT_ID || 'battrace').trim();

  let uid: string;
  try {
    const verified = await verifyFirebaseIdToken(bearerMatch[1], projectId, { fetchImpl, nowMs });
    uid = verified.uid;
  } catch {
    return {
      status: 401,
      body: { error: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn.', code: 'UNAUTHORIZED' },
    };
  }

  const payload = (params.body && typeof params.body === 'object' ? params.body : {}) as {
    messages?: unknown;
    contextSummary?: unknown;
    lang?: unknown;
  };
  const lang: Lang = payload.lang === 'en' ? 'en' : 'vi';

  const shouldUseRemoteConfig = params.enableRemoteConfig ?? !params.fetchImpl;
  const defaultDatabaseId =
    projectId === 'fundhubcc' ? 'fundhubdb' : 'ai-studio-2f8a6eaa-5551-42d9-b63d-59c8fe30c218';
  const databaseId = (
    env.FIREBASE_DATABASE_ID ||
    env.VITE_FIREBASE_DATABASE_ID ||
    defaultDatabaseId
  ).trim();
  const remoteConfig = shouldUseRemoteConfig
    ? await fetchRemoteAiConfig({
        projectId,
        databaseId,
        idToken: bearerMatch[1],
        fetchImpl,
        nowMs,
      })
    : null;

  const rpmLimit = remoteConfig?.rpmLimit ?? parsePositiveIntEnv(env.AI_RPM_LIMIT, DEFAULT_RPM_LIMIT);
  const dailyLimit =
    remoteConfig?.dailyLimit ?? parsePositiveIntEnv(env.AI_DAILY_LIMIT, DEFAULT_DAILY_LIMIT);

  if (remoteConfig?.aiEnabled === false) {
    return {
      status: 429,
      body: {
        error:
          lang === 'en'
            ? 'The AI accountant is taking a short maintenance break right now. Please check back in a little while!'
            : 'Trợ lý kế toán AI đang tạm nghỉ bảo trì một chút theo cấu hình hệ thống. Bạn quay lại sau nhé!',
        code: 'AI_DISABLED',
        remainingToday: 0,
        dailyLimit,
      },
    };
  }

  const isVip = Boolean(remoteConfig?.vipUids.includes(uid));
  const shouldUseSharedRateLimit = params.enableSharedRateLimit ?? shouldUseRemoteConfig;
  let rate: RateDecision;
  if (isVip) {
    // Người không giới hạn vẫn được đếm (trần rất cao) để /ghost thấy ai hỏi nhiều; kết quả đếm không chặn họ.
    if (shouldUseSharedRateLimit) {
      await checkAndConsumeSharedRateLimit({
        uid,
        idToken: bearerMatch[1],
        projectId,
        databaseId,
        fetchImpl,
        nowMs,
        limits: { rpm: VIP_COUNT_LIMIT, daily: VIP_COUNT_LIMIT },
      });
    }
    rate = { allowed: true, remainingToday: 999, dailyLimit: 999, retryAfterSeconds: 0 };
  } else {
    const shared = shouldUseSharedRateLimit
      ? await checkAndConsumeSharedRateLimit({
          uid,
          idToken: bearerMatch[1],
          projectId,
          databaseId,
          fetchImpl,
          nowMs,
          limits: { rpm: rpmLimit, daily: dailyLimit },
        })
      : null;
    rate = shared ?? checkAndConsumeRateLimit(uid, nowMs, { rpm: rpmLimit, daily: dailyLimit });
  }
  if (!rate.allowed) {
    const dailyQuipsVi = [
      `Hôm nay tôi gõ máy tính sổ quỹ đủ ${rate.dailyLimit} lượt rồi, xin phép cất bàn phím đi pha ly cà phê nghỉ tay chút nha. Mai mình tính tiếp nhé!`,
      `Chú kế toán AI đã hết ${rate.dailyLimit} lượt tăng ca hôm nay rồi — mắt hơi hoa vì toàn số với quỹ! Hẹn bạn ngày mai tươi tỉnh trả lời tiếp nha.`,
      `Đủ KPI ${rate.dailyLimit} lượt hỏi hôm nay rồi! Cho tôi nghỉ giải lao giữ sức, mai gặp lại là tính sổ cái rẹt nhé.`,
    ];
    const burstQuipsVi = [
      `Từ từ thôi bạn ơi, cho tôi thở ${rate.retryAfterSeconds} giây đọc lại sổ sách kẻo bấm nhầm số mất!`,
      `Bạn hỏi nhanh quá tôi ghi sổ không kịp luôn! Đợi ${rate.retryAfterSeconds} giây nhé.`,
    ];
    const dailyReply =
      lang === 'en'
        ? `Whew — I've hit my ${rate.dailyLimit} chats for today and need a quick coffee break from crunching numbers. Catch you tomorrow!`
        : dailyQuipsVi[nowMs % dailyQuipsVi.length];
    const burstReply =
      lang === 'en'
        ? `Whoa, fast typer! Give me ${rate.retryAfterSeconds}s to catch my breath before the next question.`
        : burstQuipsVi[rate.retryAfterSeconds % burstQuipsVi.length];

    return {
      status: 429,
      body: {
        error: rate.remainingToday === 0 ? dailyReply : burstReply,
        code: 'RATE_LIMITED',
        remainingToday: rate.remainingToday,
        dailyLimit: rate.dailyLimit,
        retryAfterSeconds: rate.retryAfterSeconds,
      },
    };
  }
  const contextSummary =
    typeof payload.contextSummary === 'string' ? payload.contextSummary.slice(0, MAX_CONTEXT_CHARS) : '';

  const rawMessages = Array.isArray(payload.messages) ? payload.messages : [];
  const sanitizedTurns: AiChatTurn[] = rawMessages
    .slice(-MAX_MESSAGES)
    .filter((m): m is { role: unknown; content: unknown } => Boolean(m && typeof m === 'object'))
    .map((m): AiChatTurn | null => {
      const role = m.role === 'assistant' ? 'assistant' : m.role === 'user' ? 'user' : null;
      const content = typeof m.content === 'string' ? m.content.trim().slice(0, MAX_MESSAGE_CHARS) : '';
      return role && content ? { role, content } : null;
    })
    .filter((m): m is AiChatTurn => m !== null);

  if (!sanitizedTurns.some((m) => m.role === 'user')) {
    return {
      status: 400,
      body: { error: 'Nội dung câu hỏi không hợp lệ.', code: 'BAD_REQUEST' },
    };
  }

  const primaryModel = (remoteConfig?.primaryModel || env.GROQ_MODEL || GROQ_DEFAULT_MODEL).trim();
  const fallbackModel = (env.GROQ_FALLBACK_MODEL || GROQ_FALLBACK_MODEL_DEFAULT).trim();
  const systemPrompt = buildAiSystemPrompt(lang, contextSummary);
  const fullMessages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
    { role: 'system', content: systemPrompt },
    ...sanitizedTurns,
  ];

  try {
    const result = await callGroqChatWithAutoFallback({
      apiKey,
      primaryModel,
      fallbackModel,
      messages: fullMessages,
      fetchFn: fetchImpl,
    });

    if (!result.ok) {
      const status = result.status === 429 ? 429 : result.status === 401 || result.status === 403 ? 502 : 502;
      return {
        status,
        body: {
          error:
            result.status === 429
              ? lang === 'en'
                ? 'My AI calculator is super busy right now with lots of folks chatting. Give it a few seconds and ask again!'
                : 'Quầy kế toán AI giờ này đang đông khách quá, bạn đợi vài giây rồi hỏi lại tôi nhé!'
              : lang === 'en'
                ? 'Unable to reach the AI service right now.'
                : 'Không thể kết nối tới dịch vụ AI lúc này.',
          code: result.status === 429 ? 'UPSTREAM_RATE_LIMIT' : 'UPSTREAM_ERROR',
          remainingToday: rate.remainingToday,
          dailyLimit: rate.dailyLimit,
        },
      };
    }

    return {
      status: 200,
      body: {
        reply: result.reply,
        model: result.model,
        remainingToday: rate.remainingToday,
        dailyLimit: rate.dailyLimit,
      },
    };
  } catch {
    return {
      status: 502,
      body: {
        error: 'Lỗi mạng khi gọi trợ lý AI. Vui lòng thử lại.',
        code: 'UPSTREAM_ERROR',
        remainingToday: rate.remainingToday,
        dailyLimit: rate.dailyLimit,
      },
    };
  }
}

interface NodeLikeReq {
  method?: string;
  headers?: Record<string, string | string[] | undefined>;
  body?: unknown;
  [Symbol.asyncIterator]?: () => AsyncIterator<unknown>;
}

interface NodeLikeRes {
  status: (code: number) => NodeLikeRes;
  setHeader: (name: string, value: string) => void;
  json: (payload: unknown) => void;
  end: (chunk?: string) => void;
}

async function readNodeRequestBody(req: NodeLikeReq): Promise<unknown> {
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

export default async function handler(req: NodeLikeReq, res: NodeLikeRes): Promise<void> {
  const originHeader = req.headers?.origin;
  const origin = Array.isArray(originHeader) ? originHeader[0] : originHeader;
  const allowedOrigin =
    origin &&
    (/^(https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?|capacitor:\/\/localhost)$/i.test(origin) ||
      origin === getRuntimeEnv().APP_URL)
      ? origin
      : '*';

  res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Cache-Control', 'no-store');

  const rawAuth = req.headers?.authorization;
  const authHeader = Array.isArray(rawAuth) ? rawAuth[0] : rawAuth;
  const body = (req.method || '').toUpperCase() === 'POST' ? await readNodeRequestBody(req) : undefined;

  const result = await handleAiChatCore({
    method: req.method,
    authHeader,
    body,
  });

  if (result.status === 204) {
    res.status(204).end();
    return;
  }
  res.status(result.status).json(result.body);
}
