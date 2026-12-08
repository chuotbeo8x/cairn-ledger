import type { Lang } from '../types/ledger.ts';

export const GROQ_API_URL = 'https://api.groq.com/openai/v1/chat/completions';
export const GROQ_MODELS_URL = 'https://api.groq.com/openai/v1/models';
export const GROQ_DEFAULT_MODEL = 'llama-3.3-70b-versatile';
export const GROQ_FALLBACK_MODEL_DEFAULT = 'llama-3.1-8b-instant';
export const GROQ_CANDIDATE_MODELS = [
  'llama-3.3-70b-versatile',
  'openai/gpt-oss-120b',
  'openai/gpt-oss-20b',
  'llama-3.1-8b-instant',
];

const workingModelByKeyPrefix = new Map<string, string>();

export function resetGroqModelCacheForTests(): void {
  workingModelByKeyPrefix.clear();
}

export function stripThinkingBlocks(text: string): string {
  return (text || '').replace(/<think>[\s\S]*?<\/think>\s*/gi, '').trim();
}

export function isGroqModelUnavailableError(status: number, message: string): boolean {
  if (status === 404) return true;
  if (status === 400) {
    return /\b(model|exist|access|decommission|deprecated|not found|unsupported)\b/i.test(
      message || '',
    );
  }
  return false;
}

const NON_CHAT_MODEL_RE =
  /(whisper|tts|playai|guard|embed|rerank|moderation|orpheus|audio|speech|compound)/i;

function scoreGroqChatModel(id: string): number {
  const lower = id.toLowerCase();
  if (lower.includes('llama-3.3-70b')) return 1;
  if (lower.includes('gpt-oss-120b')) return 2;
  if (lower.includes('qwen')) return 3;
  if (lower.includes('gpt-oss-20b')) return 4;
  if (lower.includes('llama-4')) return 5;
  if (lower === 'llama-3.1-8b-instant') return 6;
  return 10;
}

export async function discoverGroqChatModels(
  apiKey: string,
  fetchFn?: typeof fetch,
): Promise<string[]> {
  const runFetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> =>
    fetchFn ? fetchFn(input, init) : globalThis.fetch(input, init);
  try {
    const resp = await runFetch(GROQ_MODELS_URL, {
      method: 'GET',
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    if (!resp.ok) return [];
    const data = (await resp.json()) as {
      data?: Array<{ id?: string; active?: boolean }>;
    };
    const candidates = (data.data ?? [])
      .filter(
        (m): m is { id: string; active?: boolean } =>
          typeof m.id === 'string' &&
          m.id.length > 0 &&
          m.active !== false &&
          !NON_CHAT_MODEL_RE.test(m.id),
      )
      .map((m) => m.id);
    return Array.from(new Set(candidates)).sort(
      (a, b) => scoreGroqChatModel(a) - scoreGroqChatModel(b) || a.localeCompare(b),
    );
  } catch {
    return [];
  }
}

export async function callGroqChatWithAutoFallback(params: {
  apiKey: string;
  primaryModel?: string;
  fallbackModel?: string;
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
  fetchFn?: typeof fetch;
}): Promise<{ ok: true; reply: string; model: string } | { ok: false; status: number; message: string }> {
  const customFetch = params.fetchFn;
  const runFetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> =>
    customFetch ? customFetch(input, init) : globalThis.fetch(input, init);

  const keySlot = params.apiKey.slice(0, 14);
  const cachedModel = workingModelByKeyPrefix.get(keySlot);
  const queue: string[] = [];
  const tried = new Set<string>();
  const enqueue = (modelId: string | undefined, front = false) => {
    const clean = (modelId || '').trim();
    if (!clean || tried.has(clean) || queue.includes(clean)) return;
    if (front) queue.unshift(clean);
    else queue.push(clean);
  };

  enqueue(cachedModel);
  enqueue(params.primaryModel || GROQ_DEFAULT_MODEL);
  enqueue(params.fallbackModel || GROQ_FALLBACK_MODEL_DEFAULT);
  for (const cand of GROQ_CANDIDATE_MODELS) {
    enqueue(cand);
  }

  let discoveredModels = false;
  let lastStatus = 502;
  let lastMessage = 'Empty response from Groq.';

  while (queue.length > 0) {
    const model = queue.shift()!;
    tried.add(model);

    const resp = await runFetch(GROQ_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${params.apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages: params.messages,
        temperature: 0.25,
        max_tokens: 700,
      }),
    });

    if (resp.ok) {
      const data = (await resp.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
        model?: string;
      };
      const rawReply = data.choices?.[0]?.message?.content ?? '';
      const reply = stripThinkingBlocks(rawReply);
      if (!reply) {
        lastStatus = 502;
        lastMessage = 'Empty response from Groq.';
        continue;
      }
      const resolvedModel = data.model || model;
      workingModelByKeyPrefix.set(keySlot, resolvedModel);
      return { ok: true, reply, model: resolvedModel };
    }

    let errText = `Groq HTTP ${resp.status}`;
    try {
      const errJson = (await resp.json()) as { error?: { message?: string } };
      if (errJson?.error?.message) {
        errText = errJson.error.message;
      }
    } catch {
      // ignore non-json error bodies
    }

    lastStatus = resp.status;
    lastMessage = errText;

    if (resp.status === 401 || resp.status === 403) {
      return { ok: false, status: resp.status, message: errText };
    }

    if (isGroqModelUnavailableError(resp.status, errText)) {
      if (cachedModel === model) {
        workingModelByKeyPrefix.delete(keySlot);
      }
      if (!discoveredModels) {
        discoveredModels = true;
        const activeModels = await discoverGroqChatModels(params.apiKey, runFetch);
        for (let i = activeModels.length - 1; i >= 0; i--) {
          enqueue(activeModels[i], true);
        }
      }
      continue;
    }

    if (resp.status === 429 || resp.status === 503) {
      continue;
    }

    return { ok: false, status: resp.status, message: errText };
  }

  return { ok: false, status: lastStatus, message: lastMessage };
}

export function buildAiSystemPrompt(lang: Lang, contextSummary: string): string {
  const safeContext = (contextSummary || '').trim().slice(0, 6000);

  if (lang === 'en') {
    return [
      'You are FundHub AI Assistant — a concise, accurate accounting & fund operations helper for Personal, Group, and Organization funds.',
      'Strict rules:',
      '1. Use ONLY numbers, member names, funds, and transactions present in the Context block below. NEVER invent figures or guess missing data.',
      '2. Do not re-calculate or contradict pre-computed metrics (Net Position, Pool Balance, Suggested Settlements). If asked something not in the context, clearly say you do not have that data.',
      '3. Keep replies concise, scannable (short bullets), and ready to copy to chat when asked for a summary or payment reminder.',
      '4. If (and ONLY if) the user asks to record/create a transaction (e.g. "add expense 200k lunch split equally"), explain the parsed draft briefly AND append exactly one fenced block at the very end using this exact tag and JSON keys:',
      '```json:draft',
      '{"txType":"EXPENSE","title":"Lunch","originalAmount":200000,"payerName":"Shared Pool","splitMemberNames":["An","Binh"],"occurredAt":"YYYY-MM-DD","notes":""}',
      '```',
      'Valid txType values: "CONTRIBUTION", "EXPENSE", "ADVANCE", "TRANSFER". Use "Shared Pool" for payerName when paid from the common pool, or an exact member display name from the context. Omit unknown optional keys.',
      '',
      '=== CONTEXT ===',
      safeContext || '(No active cycle context provided)',
    ].join('\n');
  }

  return [
    'Bạn là Trợ lý AI của FundHub — hỗ trợ hỏi đáp sổ quỹ, tổng kết gửi Zalo và gợi ý ghi thu chi minh bạch bằng tiếng Việt tự nhiên, ngắn gọn.',
    'Quy tắc bắt buộc:',
    '1. CHỈ sử dụng đúng số liệu, tên thành viên, tên quỹ và giao dịch có trong phần DỮ LIỆU KỲ QUỸ bên dưới. Tuyệt đối KHÔNG tự bịa số liệu hay tự cộng trừ sai lệch với số đã tính sẵn.',
    '2. Nếu người dùng hỏi thông tin không có trong dữ liệu (ví dụ: kỳ khác chưa tải hoặc dữ liệu nhạy cảm đã ẩn), hãy nói rõ là hiện chưa có dữ liệu đó.',
    '3. Trả lời súc tích, dễ đọc (gạch đầu dòng rõ ràng), tiện copy gửi nhóm Zalo khi được nhờ tóm tắt hoặc nhắc đóng tiền.',
    '4. CHỈ khi người dùng yêu cầu ghi/tạo giao dịch mới (ví dụ: "chi tiền sân 350k Bình trả chia đều cho An, Bình"), hãy tóm tắt ngắn gọn và chèn DUY NHẤT 1 khối code ở cuối câu trả lời theo đúng định dạng sau để hệ thống đổ sẵn vào phiếu ghi sổ (không tự ghi vào sổ):',
    '```json:draft',
    '{"txType":"EXPENSE","title":"Tiền sân","originalAmount":350000,"payerName":"Bình","splitMemberNames":["An","Bình"],"occurredAt":"YYYY-MM-DD","notes":""}',
    '```',
    'Giá trị hợp lệ của txType: "CONTRIBUTION" (thu/đóng quỹ), "EXPENSE" (chi tiêu), "ADVANCE" (tạm ứng), "TRANSFER" (chuyển quỹ). Nếu chi từ quỹ chung thì ghi payerName là "Quỹ chung"; nếu chia tất cả thì có thể để splitMemberNames là mảng rỗng []. Bỏ qua các khóa không rõ.',
    '',
    '=== DỮ LIỆU KỲ QUỸ ===',
    safeContext || '(Chưa có dữ liệu kỳ quỹ)',
  ].join('\n');
}
