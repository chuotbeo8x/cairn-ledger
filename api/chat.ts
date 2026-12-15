import {
  buildAiSystemPrompt,
  callGroqChatWithAutoFallback,
  GROQ_DEFAULT_MODEL,
  GROQ_FALLBACK_MODEL_DEFAULT,
  resetGroqModelCacheForTests,
} from '../src/core/aiPrompt.ts';
import { decideAiUsage, type AiUsageCounter, type AiUsageDecision } from '../src/core/aiUsageLimit.ts';
import { normalizeSupportEmail } from '../src/core/moderation.ts';
import { formatText, translations } from '../src/i18n/translations.ts';
import type { Lang } from '../src/types/ledger.ts';
import { getRuntimeEnv, resolveFirebaseTarget, wrapFetch } from './_lib/firebaseEnv.ts';
import { resetIdTokenCacheForTests, verifyFirebaseIdToken } from './_lib/firebaseIdToken.ts';
import {
  getGoogleAccessToken,
  readServiceAccount,
  resetGoogleAuthCacheForTests,
} from './_lib/googleAuth.ts';
import {
  applyCorsHeaders,
  headerValue,
  PayloadTooLargeError,
  readNodeRequestBody,
  type NodeLikeReq,
  type NodeLikeRes,
} from './_lib/http.ts';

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
}

export interface HandleAiChatResult {
  status: number;
  body: Record<string, unknown>;
}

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
  fallbackModel: string;
  vipUids: string[];
  /** Người bị quản trị viên tắt trợ lý AI. */
  blockedUids: string[];
  /** Tài khoản bị khóa hoàn toàn — chặn gọi AI ngay cả trước khi ID token hết hạn. */
  lockedAccountUids: string[];
  supportEmail: string;
}

interface RemoteConfigCacheEntry {
  value: RemoteAiConfig | null;
  expiresAtMs: number;
}

let remoteConfigCache: RemoteConfigCacheEntry | null = null;

export function resetAiProxyCachesForTests(): void {
  resetIdTokenCacheForTests();
  resetGoogleAuthCacheForTests();
  remoteConfigCache = null;
  resetGroqModelCacheForTests();
}

interface FirestoreFieldValue {
  booleanValue?: boolean;
  integerValue?: string | number;
  stringValue?: string;
  arrayValue?: { values?: Array<{ stringValue?: string }> };
}

async function readFirestoreDocFields(
  url: string,
  bearerToken: string,
  fetchImpl: typeof fetch,
): Promise<{ ok: boolean; status: number; fields: Record<string, FirestoreFieldValue> | null }> {
  try {
    const resp = await fetchImpl(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${bearerToken}` },
    });
    if (!resp.ok) {
      return { ok: false, status: resp.status, fields: null };
    }
    const docJson = (await resp.json()) as { fields?: Record<string, FirestoreFieldValue> };
    return { ok: true, status: resp.status, fields: docJson.fields ?? null };
  } catch {
    return { ok: false, status: 0, fields: null };
  }
}

async function fetchRemoteAiConfig(params: {
  projectId: string;
  databaseId: string;
  idToken: string;
  env: Record<string, string | undefined>;
  fetchImpl: typeof fetch;
  nowMs: number;
  defaultDailyLimit: number;
  defaultRpmLimit: number;
}): Promise<RemoteAiConfig | null> {
  if (remoteConfigCache && remoteConfigCache.value && remoteConfigCache.expiresAtMs > params.nowMs) {
    return remoteConfigCache.value;
  }
  const docBase = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    params.projectId,
  )}/databases/${encodeURIComponent(params.databaseId)}/documents`;

  let serviceToken: string | null = null;
  if ((params.env.FIREBASE_SERVICE_ACCOUNT || '').trim()) {
    try {
      const account = readServiceAccount(params.env);
      serviceToken = await getGoogleAccessToken(account, params.fetchImpl, params.nowMs);
    } catch {
      remoteConfigCache = null;
      return null;
    }
  }

  const readToken = serviceToken ?? params.idToken;
  const globalDoc = await readFirestoreDocFields(
    `${docBase}/system_config/global`,
    readToken,
    params.fetchImpl,
  );
  const fields = globalDoc.fields;
  if (!globalDoc.ok || !fields) {
    remoteConfigCache = null;
    return null;
  }

  let aiAccessFields: Record<string, FirestoreFieldValue> | null = null;
  if (serviceToken) {
    const aiAccessDoc = await readFirestoreDocFields(
      `${docBase}/system_config/ai_access`,
      serviceToken,
      params.fetchImpl,
    );
    if (aiAccessDoc.ok && aiAccessDoc.fields) {
      aiAccessFields = aiAccessDoc.fields;
    } else if (aiAccessDoc.status !== 404) {
      remoteConfigCache = null;
      return null;
    }
  }

  const parsedDaily = Number(fields.ai_daily_limit?.integerValue);
  const parsedRpm = Number(fields.ai_rpm_limit?.integerValue);
  const vipValues =
    aiAccessFields && 'ai_vip_uids' in aiAccessFields
      ? (aiAccessFields.ai_vip_uids?.arrayValue?.values ?? [])
      : (fields.ai_vip_uids?.arrayValue?.values ?? []);
  const blockedValues =
    aiAccessFields && 'ai_blocked_uids' in aiAccessFields
      ? (aiAccessFields.ai_blocked_uids?.arrayValue?.values ?? [])
      : (fields.ai_blocked_uids?.arrayValue?.values ?? []);
  const lockedAccountValues =
    aiAccessFields && 'locked_account_uids' in aiAccessFields
      ? (aiAccessFields.locked_account_uids?.arrayValue?.values ?? [])
      : [];
  const value: RemoteAiConfig = {
    aiEnabled: fields.ai_enabled?.booleanValue !== false,
    dailyLimit:
      Number.isFinite(parsedDaily) && parsedDaily > 0
        ? Math.floor(parsedDaily)
        : params.defaultDailyLimit,
    rpmLimit:
      Number.isFinite(parsedRpm) && parsedRpm > 0
        ? Math.floor(parsedRpm)
        : params.defaultRpmLimit,
    primaryModel: (fields.ai_primary_model?.stringValue || '').trim(),
    fallbackModel: (fields.ai_fallback_model?.stringValue || '').trim(),
    vipUids: vipValues
      .map((v) => (v.stringValue || '').trim())
      .filter(Boolean),
    blockedUids: blockedValues.map((v) => (v.stringValue || '').trim()).filter(Boolean),
    lockedAccountUids: lockedAccountValues.map((v) => (v.stringValue || '').trim()).filter(Boolean),
    supportEmail: normalizeSupportEmail(fields.support_email?.stringValue),
  };
  remoteConfigCache = { value, expiresAtMs: params.nowMs + 60_000 };
  return value;
}

export { verifyFirebaseIdToken };

type RateDecision = Omit<AiUsageDecision, 'next'>;

function stripNext(decision: AiUsageDecision): RateDecision {
  const { next: _next, ...rest } = decision;
  return rest;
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

  const fetchImpl = wrapFetch(params.fetchImpl);
  const nowMs = params.nowMs ?? Date.now();
  const { projectId, databaseId } = resolveFirebaseTarget(env);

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

  const envRpmLimit = parsePositiveIntEnv(env.AI_RPM_LIMIT, DEFAULT_RPM_LIMIT);
  const envDailyLimit = parsePositiveIntEnv(env.AI_DAILY_LIMIT, DEFAULT_DAILY_LIMIT);

  const remoteConfig = await fetchRemoteAiConfig({
    projectId,
    databaseId,
    idToken: bearerMatch[1],
    env,
    fetchImpl,
    nowMs,
    defaultDailyLimit: envDailyLimit,
    defaultRpmLimit: envRpmLimit,
  });

  if (!remoteConfig) {
    return {
      status: 503,
      body: {
        error: translations[lang].aiProxy.serviceUnavailable,
        code: 'AI_SERVICE_UNAVAILABLE',
      },
    };
  }

  const rpmLimit = remoteConfig.rpmLimit;
  const dailyLimit = remoteConfig.dailyLimit;

  if (remoteConfig.lockedAccountUids.includes(uid)) {
    return {
      status: 403,
      body: {
        error: formatText(translations[lang].moderation.accountLocked, { email: remoteConfig.supportEmail }),
        code: 'ACCOUNT_LOCKED',
        remainingToday: 0,
        dailyLimit,
      },
    };
  }

  if (!remoteConfig.aiEnabled) {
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

  if (remoteConfig.blockedUids.includes(uid)) {
    return {
      status: 403,
      body: {
        error: formatText(translations[lang].moderation.aiBlocked, { email: remoteConfig.supportEmail }),
        code: 'AI_BLOCKED',
        remainingToday: 0,
        dailyLimit,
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

  const isVip = remoteConfig.vipUids.includes(uid);
  const shared = await checkAndConsumeSharedRateLimit({
    uid,
    idToken: bearerMatch[1],
    projectId,
    databaseId,
    fetchImpl,
    nowMs,
    limits: isVip
      ? { rpm: VIP_COUNT_LIMIT, daily: VIP_COUNT_LIMIT }
      : { rpm: rpmLimit, daily: dailyLimit },
  });
  if (!shared) {
    return {
      status: 503,
      body: {
        error: translations[lang].aiProxy.serviceUnavailable,
        code: 'AI_SERVICE_UNAVAILABLE',
      },
    };
  }
  const rate: RateDecision = isVip
    ? { allowed: true, remainingToday: 999, dailyLimit: 999, retryAfterSeconds: 0 }
    : shared;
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

  const primaryModel = (remoteConfig?.primaryModel || env.GROQ_MODEL || GROQ_DEFAULT_MODEL).trim();
  const fallbackModel = (remoteConfig?.fallbackModel || env.GROQ_FALLBACK_MODEL || GROQ_FALLBACK_MODEL_DEFAULT).trim();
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

export default async function handler(req: NodeLikeReq, res: NodeLikeRes): Promise<void> {
  applyCorsHeaders(req, res, 'POST, OPTIONS');
  const authHeader = headerValue(req, 'authorization');
  let body: unknown;
  if ((req.method || '').toUpperCase() === 'POST') {
    try {
      body = await readNodeRequestBody(req);
    } catch (err) {
      if (err instanceof PayloadTooLargeError) {
        res.status(413).json({ error: 'Payload too large.', code: 'PAYLOAD_TOO_LARGE' });
        return;
      }
      throw err;
    }
  }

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
