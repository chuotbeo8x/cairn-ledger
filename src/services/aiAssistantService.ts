import {
  buildAiSystemPrompt,
  callGroqChatWithAutoFallback,
  GROQ_DEFAULT_MODEL,
} from '../core/aiPrompt.ts';
import {
  computeCycleMetrics,
  computeSettlementPlan,
  formatCurrency,
  formatDate,
  getLocalTodayIso,
} from '../core/ledgerMath.ts';
import { normalizeSearchText } from '../core/searchText.ts';
import { auth } from '../lib/firebase.ts';
import type { TransactionDraft } from '../components/QuickTransactionSheet.tsx';
import {
  Cycle,
  Fund,
  Lang,
  LedgerTransaction,
  SYSTEM_POOL_ID,
  TxType,
  Workspace,
  WorkspaceMember,
} from '../types/ledger.ts';

const GROQ_BYOK_STORAGE_KEY = 'cairn_groq_byok_v1';

export interface AiChatMessageInput {
  role: 'user' | 'assistant';
  content: string;
}

export interface AiChatResponse {
  reply: string;
  model: string;
  remainingToday?: number;
  dailyLimit?: number;
  usingByok: boolean;
  isRateLimited?: boolean;
}

export interface AiDraftPreview {
  draft: TransactionDraft;
  summary: string;
}

export function getStoredGroqByokKey(): string {
  try {
    if (typeof localStorage === 'undefined') return '';
    return (localStorage.getItem(GROQ_BYOK_STORAGE_KEY) || '').trim();
  } catch {
    return '';
  }
}

export function setStoredGroqByokKey(key: string): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const clean = key.trim();
    if (!clean) {
      localStorage.removeItem(GROQ_BYOK_STORAGE_KEY);
    } else {
      localStorage.setItem(GROQ_BYOK_STORAGE_KEY, clean);
    }
  } catch {
    // ignore storage errors
  }
}

export function clearStoredGroqByokKey(): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.removeItem(GROQ_BYOK_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

/**
 * Builds a pre-computed, PII-free accounting context summary for the AI assistant.
 * Strictly excludes emails, user UIDs, bank account numbers, claim tokens, and tax codes.
 */
export function buildSanitizedWorkspaceContext(params: {
  workspace: Workspace;
  cycle: Cycle | undefined;
  members: WorkspaceMember[];
  funds: Fund[];
  transactions: LedgerTransaction[];
  lang: Lang;
}): string {
  const { workspace, cycle, members, funds, transactions, lang } = params;
  const cur = workspace.base_currency;
  const fmt = (amount: number) =>
    formatCurrency(amount, cur, false, { bypassPrivacy: true });

  const memberNameMap = new Map<string, string>();
  members.forEach((m) => memberNameMap.set(m.id, m.display_name));
  const resolveMember = (id: string) =>
    id === SYSTEM_POOL_ID ? (lang === 'vi' ? 'Quỹ chung' : 'Shared Pool') : memberNameMap.get(id) || id;

  const fundNameMap = new Map<string, string>();
  funds.forEach((f) => fundNameMap.set(f.id, f.name));

  const metrics = computeCycleMetrics(cycle, members, transactions);
  const settlementPlan = computeSettlementPlan({
    positions: metrics.member_positions,
    poolBalance: metrics.pool_balance,
    algorithm:
      workspace.mode === 'ORGANIZATION' || cycle?.settlement_mode !== 'P2P_ONLY'
        ? 'POOL_SETTLEMENT'
        : 'P2P_MIN_TRANSFERS',
    billingMode: 'SEPARATE',
    members,
  });

  const cycleTxs = transactions
    .filter((tx) => (!cycle || tx.cycle_id === cycle.id) && tx.status !== 'REJECTED')
    .sort((a, b) => b.occurred_at.localeCompare(a.occurred_at) || b.server_seq - a.server_seq);

  const approvedCount = cycleTxs.filter((tx) => tx.status === 'APPROVED').length;
  const lines: string[] = [
    `Workspace: ${workspace.name} | Mode: ${workspace.mode} | Base Currency: ${cur}`,
    cycle
      ? `Active Cycle: ${cycle.name} (${cycle.code}) | Status: ${cycle.status} | Start: ${cycle.start_date}`
      : 'Active Cycle: None',
    `Pool Summary: Opening=${fmt(metrics.opening_pool_balance)}, TotalIn=${fmt(metrics.total_contributions)}, TotalOut=${fmt(metrics.total_expenses)}, PoolBalance=${fmt(metrics.pool_balance)}, UnsettledAdvances=${fmt(metrics.total_advances_outstanding)} (${metrics.unsettled_advance_txs.length} items), ApprovedTx=${approvedCount}, PendingTx=${metrics.pending_txs.length}`,
    `Active Funds: ${funds.filter((f) => f.is_active).map((f) => f.name).join(', ') || 'Default'}`,
    '',
    'Member Net Positions (Positive = Credit/Refund due, Negative = Owes pool):',
  ];

  if (metrics.member_positions.length === 0) {
    lines.push('- (No members)');
  } else {
    for (const p of metrics.member_positions) {
      lines.push(
        `- ${p.display_name}: Net=${fmt(p.net_position)} (Contributed=${fmt(p.contributions_paid)}, OutOfPocket=${fmt(p.p2p_expenses_paid)}, Share=${fmt(p.expense_shares)}, Advances=${fmt(p.unsettled_advances)})`,
      );
    }
  }

  lines.push('', 'Suggested End-of-Cycle Settlement Plan:');
  if (settlementPlan.length === 0) {
    lines.push('- (All settled / No transfers needed)');
  } else {
    for (const tr of settlementPlan) {
      lines.push(
        `- ${resolveMember(tr.from_member_id)} -> ${resolveMember(tr.to_member_id)}: ${fmt(tr.amount)}`,
      );
    }
  }

  lines.push('', 'Recent Cycle Transactions (up to 25):');
  if (cycleTxs.length === 0) {
    lines.push('- (No transactions yet)');
  } else {
    for (const tx of cycleTxs.slice(0, 25)) {
      const fName = tx.fund_id ? fundNameMap.get(tx.fund_id) || '' : '';
      lines.push(
        `- #${tx.server_seq} [${formatDate(tx.occurred_at)}] ${tx.tx_type} (${tx.status}) "${tx.title}" ${fmt(tx.base_amount)} | Payer: ${resolveMember(tx.payer_member_id)}${fName ? ` | Fund: ${fName}` : ''}`,
      );
    }
  }

  return lines.join('\n').slice(0, 6000);
}

function matchMemberByName(name: string, members: WorkspaceMember[]): string | undefined {
  const norm = normalizeSearchText(name);
  if (!norm) return undefined;
  if (
    norm === 'quy chung' ||
    norm === 'shared pool' ||
    norm === 'pool' ||
    norm === 'quy' ||
    norm.includes('quy chung')
  ) {
    return SYSTEM_POOL_ID;
  }
  const active = members.filter((m) => m.status === 'ACTIVE');
  const exact = active.find((m) => normalizeSearchText(m.display_name) === norm);
  if (exact) return exact.id;
  const partial = active.find((m) => {
    const dn = normalizeSearchText(m.display_name);
    return dn.includes(norm) || norm.includes(dn);
  });
  return partial?.id;
}

export function extractDraftFromAiReply(params: {
  rawReply: string;
  members: WorkspaceMember[];
  funds: Fund[];
  workspace: Workspace;
  lang: Lang;
}): { cleanReply: string; draftPreview: AiDraftPreview | null } {
  const { rawReply, members, funds, workspace, lang } = params;
  const draftRegex = /```json:draft\s*([\s\S]*?)```/i;
  const match = rawReply.match(draftRegex);
  if (!match) {
    return { cleanReply: rawReply.trim(), draftPreview: null };
  }

  const cleanReply = rawReply.replace(draftRegex, '').trim();
  try {
    const parsed = JSON.parse(match[1].trim()) as {
      txType?: string;
      title?: string;
      originalAmount?: number | string;
      payerName?: string;
      splitMemberNames?: string[];
      fundName?: string;
      occurredAt?: string;
      notes?: string;
    };

    const allowedTypes: TxType[] = ['CONTRIBUTION', 'EXPENSE', 'ADVANCE', 'TRANSFER'];
    const rawType = typeof parsed.txType === 'string' ? parsed.txType.toUpperCase() : 'EXPENSE';
    const txType: TxType = allowedTypes.includes(rawType as TxType)
      ? (rawType as TxType)
      : 'EXPENSE';

    const rawAmount = Number(parsed.originalAmount);
    const originalAmount = Number.isFinite(rawAmount) && rawAmount > 0 ? Math.round(rawAmount) : undefined;
    const title = typeof parsed.title === 'string' ? parsed.title.trim().slice(0, 120) : '';

    const payerMemberId =
      typeof parsed.payerName === 'string'
        ? matchMemberByName(parsed.payerName, members)
        : undefined;

    const selectedSplitMemberIds = Array.isArray(parsed.splitMemberNames)
      ? Array.from(
          new Set(
            parsed.splitMemberNames
              .map((n) => (typeof n === 'string' ? matchMemberByName(n, members) : undefined))
              .filter((id): id is string => Boolean(id && id !== SYSTEM_POOL_ID)),
          ),
        )
      : undefined;

    const matchedFund =
      typeof parsed.fundName === 'string' && parsed.fundName.trim()
        ? funds.find(
            (f) => normalizeSearchText(f.name) === normalizeSearchText(parsed.fundName!),
          )
        : undefined;

    const occurredAt =
      typeof parsed.occurredAt === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(parsed.occurredAt.trim())
        ? parsed.occurredAt.trim()
        : undefined;

    const notes = typeof parsed.notes === 'string' ? parsed.notes.trim().slice(0, 400) : undefined;

    if (!title && !originalAmount) {
      return { cleanReply, draftPreview: null };
    }

    const draft: TransactionDraft = {
      txType,
      ...(title ? { title } : {}),
      ...(originalAmount ? { originalAmount } : {}),
      ...(payerMemberId ? { payerMemberId } : {}),
      ...(selectedSplitMemberIds && selectedSplitMemberIds.length > 0
        ? { selectedSplitMemberIds }
        : {}),
      ...(matchedFund ? { fundId: matchedFund.id } : {}),
      ...(occurredAt ? { occurredAt } : {}),
      ...(notes ? { notes } : {}),
    };

    const typeLabels: Record<TxType, string> =
      lang === 'vi'
        ? {
            CONTRIBUTION: 'Thu quỹ',
            EXPENSE: 'Chi tiêu',
            ADVANCE: 'Tạm ứng',
            SETTLE_ADVANCE: 'Hoàn ứng',
            REFUND: 'Hoàn tiền',
            TRANSFER: 'Chuyển quỹ',
          }
        : {
            CONTRIBUTION: 'Contribution',
            EXPENSE: 'Expense',
            ADVANCE: 'Advance',
            SETTLE_ADVANCE: 'Settle Advance',
            REFUND: 'Refund',
            TRANSFER: 'Transfer',
          };

    const amountPart = originalAmount
      ? formatCurrency(originalAmount, workspace.base_currency, false, { bypassPrivacy: true })
      : '';
    const summary = [typeLabels[txType], title, amountPart].filter(Boolean).join(' · ');

    return { cleanReply, draftPreview: { draft, summary } };
  } catch {
    return { cleanReply, draftPreview: null };
  }
}

async function callGroqDirectWithByok(params: {
  apiKey: string;
  messages: AiChatMessageInput[];
  contextSummary: string;
  lang: Lang;
  fetchImpl?: typeof fetch;
}): Promise<AiChatResponse> {
  const systemPrompt = buildAiSystemPrompt(params.lang, params.contextSummary);
  const result = await callGroqChatWithAutoFallback({
    apiKey: params.apiKey,
    messages: [{ role: 'system', content: systemPrompt }, ...params.messages.slice(-12)],
    fetchFn: params.fetchImpl,
  });

  if (!result.ok) {
    throw new Error(
      result.status === 401
        ? params.lang === 'vi'
          ? 'Groq API Key cá nhân không hợp lệ.'
          : 'Invalid personal Groq API Key.'
        : result.message || 'Không thể kết nối Groq API.',
    );
  }

  return { reply: result.reply, model: result.model, usingByok: true };
}

export async function sendAiChatMessage(params: {
  messages: AiChatMessageInput[];
  contextSummary: string;
  lang: Lang;
  isLocalMode: boolean;
  fetchImpl?: typeof fetch;
}): Promise<AiChatResponse> {
  const customFetch = params.fetchImpl;
  const runFetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> =>
    customFetch ? customFetch(input, init) : globalThis.fetch(input, init);
  const byokKey = getStoredGroqByokKey();

  if (byokKey) {
    return await callGroqDirectWithByok({
      apiKey: byokKey,
      messages: params.messages,
      contextSummary: params.contextSummary,
      lang: params.lang,
      fetchImpl: runFetch,
    });
  }

  if (params.isLocalMode || !auth.currentUser) {
    throw new Error(
      params.lang === 'vi'
        ? 'Trợ lý AI yêu cầu đăng nhập tài khoản Google để sử dụng.'
        : 'AI Assistant requires signing in with Google.',
    );
  }

  const idToken = await auth.currentUser.getIdToken();
  const baseUrl = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '');
  const resp = await runFetch(`${baseUrl}/api/chat`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({
      messages: params.messages.slice(-12),
      contextSummary: params.contextSummary,
      lang: params.lang,
    }),
  });

  const data = (await resp.json().catch(() => ({}))) as {
    reply?: string;
    model?: string;
    remainingToday?: number;
    dailyLimit?: number;
    error?: string;
    code?: string;
  };

  if (!resp.ok) {
    if (resp.status === 429 || data.code === 'RATE_LIMITED' || data.code === 'UPSTREAM_RATE_LIMIT') {
      const playfulFallback =
        params.lang === 'en'
          ? 'My AI desk is taking a quick coffee break — please try again in a moment!'
          : 'Hôm nay tôi tính sổ hơi nhiều nên xin phép nghỉ giải lao uống cà phê chút nha. Hẹn bạn lát nữa hoặc ngày mai nhé!';
      return {
        reply: data.error || playfulFallback,
        model: GROQ_DEFAULT_MODEL,
        remainingToday: data.remainingToday,
        dailyLimit: data.dailyLimit,
        usingByok: false,
        isRateLimited: true,
      };
    }
    if (data.code === 'MISSING_API_KEY') {
      throw new Error(
        params.lang === 'vi'
          ? 'Trợ lý AI hiện chưa được kích hoạt trên máy chủ.'
          : 'AI Assistant is not activated on the server yet.',
      );
    }
    throw new Error(
      data.error ||
        (params.lang === 'vi'
          ? `Không thể gọi Trợ lý AI (${resp.status}).`
          : `AI Assistant request failed (${resp.status}).`),
    );
  }

  if (!data.reply) {
    throw new Error(
      params.lang === 'vi' ? 'Trợ lý AI không trả về nội dung.' : 'AI Assistant returned an empty reply.',
    );
  }

  return {
    reply: data.reply,
    model: data.model || GROQ_DEFAULT_MODEL,
    remainingToday: data.remainingToday,
    dailyLimit: data.dailyLimit,
    usingByok: false,
  };
}

export type QuickVoiceIntent = 'SIMPLE_TX' | 'COMPLEX_TX' | 'QUESTION';

const QUESTION_INTENT_RE =
  /(\?|bao nhiêu|ai (?:còn )?(?:thiếu|nợ|dư|được hoàn)|tổng kết|tóm tắt|còn (?:lại|bao nhiêu)|soạn tin|thống kê|chi nhiều nhất|tình hình quỹ|how much|who owes|summary|summarize|report|balance)/i;

const COMPLEX_TX_CUE_RE =
  /\b(hôm qua|hôm kia|tuần trước|ngày \d+|chia (?:cho|riêng|đều|với)|trả hộ|chi hộ|trả thay|ứng cho|tạm ứng|trừ (?:bạn|anh|chị|em)?|không tính|cho mọi người|yesterday|split (?:with|for|between)|paid by|reimburse)\b/i;

export function classifyQuickVoiceUtterance(
  transcript: string,
  localParsedAmount: number,
): QuickVoiceIntent {
  const clean = (transcript || '').trim();
  if (!clean) return 'SIMPLE_TX';

  if (localParsedAmount <= 0 && QUESTION_INTENT_RE.test(clean)) {
    return 'QUESTION';
  }

  if (COMPLEX_TX_CUE_RE.test(clean)) {
    return 'COMPLEX_TX';
  }

  const wordCount = clean.split(/\s+/).filter(Boolean).length;
  if (localParsedAmount <= 0 && wordCount >= 5) {
    return 'COMPLEX_TX';
  }

  return 'SIMPLE_TX';
}

export async function parseSpokenEntryWithAi(params: {
  transcript: string;
  workspace: Workspace;
  cycle: Cycle | undefined;
  members: WorkspaceMember[];
  funds: Fund[];
  transactions: LedgerTransaction[];
  lang: Lang;
  isLocalMode: boolean;
  fetchImpl?: typeof fetch;
}): Promise<{ draft: TransactionDraft | null; note: string }> {
  const contextSummary = buildSanitizedWorkspaceContext({
    workspace: params.workspace,
    cycle: params.cycle,
    members: params.members,
    funds: params.funds,
    transactions: params.transactions,
    lang: params.lang,
  });

  const todayIso = getLocalTodayIso();
  const prompt =
    params.lang === 'en'
      ? `Today is ${todayIso}. Extract a single fund transaction draft from this spoken note and include the \`\`\`json:draft block: "${params.transcript.trim()}"`
      : `Hôm nay là ngày ${todayIso}. Hãy bóc tách câu nói sau thành 1 phiếu thu/chi và nhớ chèn khối \`\`\`json:draft ở cuối: "${params.transcript.trim()}"`;

  const res = await sendAiChatMessage({
    messages: [{ role: 'user', content: prompt }],
    contextSummary,
    lang: params.lang,
    isLocalMode: params.isLocalMode,
    fetchImpl: params.fetchImpl,
  });

  if (res.isRateLimited) {
    return { draft: null, note: res.reply };
  }

  const { cleanReply, draftPreview } = extractDraftFromAiReply({
    rawReply: res.reply,
    members: params.members,
    funds: params.funds,
    workspace: params.workspace,
    lang: params.lang,
  });

  return {
    draft: draftPreview?.draft ?? null,
    note: cleanReply,
  };
}
