import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  FilePlus2,
  Mic,
  MicOff,
  RotateCcw,
  Send,
  Sparkles,
  WifiOff,
  X,
} from 'lucide-react';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock.ts';
import { useEscapeKey } from '../hooks/useEscapeKey.ts';
import { useOnlineStatus } from '../hooks/usePWAInstall.ts';
import { useSpeechInput } from '../hooks/useSpeechInput.ts';
import {
  getBottomSheetPanelMaxHeight,
  useVisualViewport,
} from '../hooks/useVisualViewport.ts';
import {
  AiChatMessageInput,
  AiDraftPreview,
  buildSanitizedWorkspaceContext,
  extractDraftFromAiReply,
  sendAiChatMessage,
} from '../services/aiAssistantService.ts';
import type { TransactionDraft } from './QuickTransactionSheet.tsx';
import {
  Cycle,
  Fund,
  Lang,
  LedgerTransaction,
  Workspace,
  WorkspaceMember,
} from '../types/ledger.ts';

interface ChatUiMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  draftPreview?: AiDraftPreview | null;
  isNotice?: boolean;
  error?: boolean;
}

interface AiAssistantSheetProps {
  open: boolean;
  onClose: () => void;
  workspace: Workspace;
  cycle: Cycle | undefined;
  members: WorkspaceMember[];
  funds: Fund[];
  transactions: LedgerTransaction[];
  lang: Lang;
  isLocalMode: boolean;
  canWrite: boolean;
  initialPrompt?: string;
  onInitialPromptConsumed?: () => void;
  onApplyDraft: (draft: TransactionDraft) => void;
  onToast: (msg: string) => void;
}

export const AiAssistantSheet: React.FC<AiAssistantSheetProps> = ({
  open,
  onClose,
  workspace,
  cycle,
  members,
  funds,
  transactions,
  lang,
  isLocalMode,
  canWrite,
  initialPrompt,
  onInitialPromptConsumed,
  onApplyDraft,
  onToast,
}) => {
  useBodyScrollLock(open);
  useEscapeKey(open, onClose);
  const vp = useVisualViewport(open);
  const isOnline = useOnlineStatus();

  const [messages, setMessages] = useState<ChatUiMessage[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [quotaInfo, setQuotaInfo] = useState<{ remainingToday: number; dailyLimit: number } | null>(
    null,
  );
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const listEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  // Reset conversation cleanly when switching workspaces
  useEffect(() => {
    setMessages([]);
    setQuotaInfo(null);
  }, [workspace.id]);

  useEffect(() => {
    if (!open) return;
    listEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [open, messages.length, sending]);

  const contextSummary = useMemo(
    () =>
      buildSanitizedWorkspaceContext({
        workspace,
        cycle,
        members,
        funds,
        transactions,
        lang,
      }),
    [workspace, cycle, members, funds, transactions, lang],
  );

  const starterPrompts = useMemo(() => {
    if (lang === 'en') {
      if (workspace.mode === 'PERSONAL') {
        return [
          'Summarize my spending and balance in this cycle',
          'Which expenses took the most budget?',
          'Draft a quick coffee expense 45000 VND today',
          'Check any pending or unusual entries',
        ];
      }
      if (workspace.mode === 'ORGANIZATION') {
        return [
          'Summarize organization pool, cash flow & pending approvals',
          'List unsettled employee advances in this cycle',
          'Draft an operational expense 500000 VND from pool',
          'Write a brief cycle status update for the team',
        ];
      }
      return [
        'Who still owes money and how much should they transfer?',
        'Write a friendly Zalo summary & payment reminder for the group',
        'Analyze total spending and top expenses this cycle',
        'Record dinner expense 300000 VND paid from pool split equally',
      ];
    }

    if (workspace.mode === 'PERSONAL') {
      return [
        'Tóm tắt thu chi và số dư kỳ này của tôi',
        'Khoản nào đang chi nhiều nhất trong kỳ?',
        'Gợi ý phiếu chi ăn trưa 65.000 đ hôm nay',
        'Kiểm tra xem có mục nào bất thường không',
      ];
    }
    if (workspace.mode === 'ORGANIZATION') {
      return [
        'Tóm tắt tồn quỹ, thu chi và phiếu chờ duyệt kỳ này',
        'Còn khoản tạm ứng nhân viên nào chưa hoàn ứng?',
        'Soạn báo cáo ngắn tiến độ quỹ kỳ này gửi nhóm',
        'Gợi ý ghi phiếu chi văn phòng phẩm 450.000 đ từ quỹ chung',
      ];
    }
    return [
      'Kỳ này ai còn thiếu tiền và cần chuyển bao nhiêu?',
      'Soạn tin nhắn tổng kết & nhắc đóng tiền gửi nhóm Zalo',
      'Phân tích chi tiêu kỳ này theo từng khoản',
      'Ghi giúp khoản chi 300k tiền ăn từ quỹ chung chia đều',
    ];
  }, [lang, workspace.mode]);

  const submitPrompt = async (rawText: string) => {
    const trimmed = rawText.trim();
    if (!trimmed || sending) return;
    if (!isOnline) {
      onToast(
        lang === 'vi'
          ? 'Thiết bị đang ngoại tuyến — Trợ lý AI cần kết nối mạng.'
          : 'Device is offline — AI Assistant requires internet.',
      );
      return;
    }

    const userMsg: ChatUiMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      text: trimmed,
    };
    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setInput('');
    setSending(true);

    try {
      const apiMessages: AiChatMessageInput[] = nextHistory
        .filter((m) => !m.error && !m.isNotice)
        .slice(-12)
        .map((m) => ({ role: m.role, content: m.text }));

      const res = await sendAiChatMessage({
        messages: apiMessages,
        contextSummary,
        lang,
        isLocalMode,
      });

      if (
        !res.usingByok &&
        typeof res.remainingToday === 'number' &&
        typeof res.dailyLimit === 'number'
      ) {
        setQuotaInfo({ remainingToday: res.remainingToday, dailyLimit: res.dailyLimit });
      }

      if (res.isRateLimited) {
        setMessages((prev) => [
          ...prev,
          {
            id: `n_${Date.now()}`,
            role: 'assistant',
            text: res.reply,
            isNotice: true,
          },
        ]);
        return;
      }

      const { cleanReply, draftPreview } = extractDraftFromAiReply({
        rawReply: res.reply,
        members,
        funds,
        workspace,
        lang,
      });

      setMessages((prev) => [
        ...prev,
        {
          id: `a_${Date.now()}`,
          role: 'assistant',
          text: cleanReply || res.reply,
          draftPreview,
        },
      ]);
    } catch (err) {
      const errMsg = (err as Error).message;
      setMessages((prev) => [
        ...prev,
        {
          id: `e_${Date.now()}`,
          role: 'assistant',
          text: errMsg,
          error: true,
        },
      ]);
    } finally {
      setSending(false);
    }
  };

  const submitPromptRef = useRef(submitPrompt);
  useEffect(() => {
    submitPromptRef.current = submitPrompt;
  });

  const lastHandledInitialPromptRef = useRef('');
  useEffect(() => {
    const clean = (initialPrompt || '').trim();
    if (!open || !clean) {
      if (!clean) lastHandledInitialPromptRef.current = '';
      return;
    }
    if (lastHandledInitialPromptRef.current === clean) return;
    lastHandledInitialPromptRef.current = clean;
    onInitialPromptConsumed?.();
    void submitPromptRef.current(clean);
  }, [open, initialPrompt, onInitialPromptConsumed]);

  const {
    voiceState,
    listening,
    voiceInterim,
    voiceError,
    clearVoiceError,
    toggleVoice,
  } = useSpeechInput({
    lang,
    disabled: !open,
    noSpeechHintVi: 'Chưa nghe thấy giọng nói. Bấm mic và nói câu hỏi của bạn.',
    noSpeechHintEn: 'No speech heard. Tap mic and ask your question.',
    onInterim: (transcript) => {
      setInput(transcript);
    },
    onFinal: (transcript) => {
      void submitPromptRef.current(transcript);
    },
  });

  if (!open) return null;

  const handleCopy = async (id: string, text: string) => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        setCopiedId(id);
        setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 1800);
        onToast(lang === 'vi' ? 'Đã sao chép nội dung.' : 'Copied to clipboard.');
      }
    } catch {
      onToast(lang === 'vi' ? 'Không thể sao chép tự động.' : 'Unable to copy automatically.');
    }
  };

  const panelMaxH = getBottomSheetPanelMaxHeight(vp, 12);
  const mobileSheetStyle: React.CSSProperties =
    typeof window !== 'undefined' && window.innerWidth < 640
      ? {
          ...(vp.keyboardInset > 0 ? { bottom: `${vp.keyboardInset}px` } : {}),
          ...(panelMaxH ? { maxHeight: panelMaxH } : {}),
        }
      : {};

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-stretch sm:justify-end bg-slate-950/45 animate-fade-in">
      <div
        aria-hidden="true"
        onClick={onClose}
        className="absolute inset-0"
      />
      <section
        role="dialog"
        aria-modal="true"
        aria-label={lang === 'vi' ? 'Trợ lý Quỹ AI' : 'AI Fund Assistant'}
        style={mobileSheetStyle}
        className="relative z-10 w-full sm:max-w-md h-[86dvh] sm:h-full bg-white rounded-t-3xl sm:rounded-none sm:rounded-l-2xl border-t sm:border-t-0 sm:border-l border-slate-200 shadow-2xl flex flex-col overflow-hidden animate-sheet-in"
      >
        {/* Mobile grab bar */}
        <div className="pt-2 pb-1 sm:hidden shrink-0">
          <div className="w-10 h-1 rounded-full bg-slate-200 mx-auto" />
        </div>

        {/* Header */}
        <header className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-sky-50 border border-sky-200 text-brand flex items-center justify-center shrink-0">
              <Sparkles className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-slate-900 truncate">
                {lang === 'vi' ? 'Trợ lý Quỹ AI' : 'AI Fund Assistant'}
              </h2>
              <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
                <span className="truncate">{workspace.name}</span>
                {quotaInfo && (
                  <>
                    <span>·</span>
                    <span className="shrink-0">
                      {lang === 'vi'
                        ? `Còn ${quotaInfo.remainingToday}/${quotaInfo.dailyLimit} lượt`
                        : `${quotaInfo.remainingToday}/${quotaInfo.dailyLimit} left today`}
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {messages.length > 0 && (
              <button
                type="button"
                onClick={() => setMessages([])}
                aria-label={lang === 'vi' ? 'Cuộc trò chuyện mới' : 'New chat'}
                title={lang === 'vi' ? 'Xóa đoạn chat' : 'Clear chat'}
                className="w-9 h-9 rounded-xl border border-slate-200 text-slate-500 hover:bg-slate-50 inline-flex items-center justify-center transition-colors"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label={lang === 'vi' ? 'Đóng' : 'Close'}
              className="w-9 h-9 rounded-xl hover:bg-slate-100 text-slate-500 inline-flex items-center justify-center transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Messages body */}
        <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3 bg-slate-50/50">
          {!isOnline && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 flex items-center gap-2">
              <WifiOff className="w-4 h-4 shrink-0" />
              <span>
                {lang === 'vi'
                  ? 'Đang ngoại tuyến — cần mạng để hỏi Trợ lý AI.'
                  : 'Offline — internet connection required for AI chat.'}
              </span>
            </div>
          )}

          {messages.length === 0 ? (
            <div className="space-y-4 py-2">
              <div className="rounded-2xl border border-slate-200/90 bg-white p-4 space-y-1.5">
                <div className="text-xs font-bold text-slate-900">
                  {lang === 'vi'
                    ? `Xin chào! Tôi đã đọc số liệu kỳ "${cycle?.name || workspace.name}"`
                    : `Hi! I have the live numbers for "${cycle?.name || workspace.name}"`}
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  {lang === 'vi'
                    ? 'Số liệu được tính chuẩn từ sổ cái (không gửi STK, email hay MST). Bạn có thể hỏi công nợ, nhờ soạn tin gửi Zalo, hoặc nhờ gợi ý tạo phiếu thu chi.'
                    : 'All metrics are pre-computed from the ledger (bank numbers, emails, and tax IDs stay private). Ask about balances, Zalo summaries, or draft an entry.'}
                </p>
              </div>

              <div className="space-y-2">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 px-1">
                  {lang === 'vi' ? 'Gợi ý nhanh 1 chạm' : 'Quick prompts'}
                </div>
                <div className="grid grid-cols-1 gap-2">
                  {starterPrompts.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      disabled={sending}
                      onClick={() => void submitPrompt(prompt)}
                      className="p-3 rounded-xl border border-slate-200 bg-white hover:border-brand/50 hover:bg-sky-50/50 text-left text-xs font-medium text-slate-800 transition-colors"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            messages.map((msg) => (
              <div
                key={msg.id}
                className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[90%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-wrap ${
                    msg.role === 'user'
                      ? 'bg-brand text-white rounded-br-md'
                      : msg.error
                        ? 'bg-rose-50 border border-rose-200 text-rose-800 rounded-bl-md'
                        : 'bg-white border border-slate-200 text-slate-800 rounded-bl-md shadow-2xs'
                  }`}
                >
                  {msg.text}
                </div>

                {msg.role === 'assistant' && !msg.error && !msg.isNotice && (
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5 max-w-[90%]">
                    <button
                      type="button"
                      onClick={() => void handleCopy(msg.id, msg.text)}
                      className="min-h-[28px] px-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-semibold text-slate-600 inline-flex items-center gap-1"
                    >
                      {copiedId === msg.id ? (
                        <Check className="w-3 h-3 text-emerald-600" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                      <span>{lang === 'vi' ? 'Sao chép' : 'Copy'}</span>
                    </button>

                    {msg.draftPreview && canWrite && (
                      <button
                        type="button"
                        onClick={() => onApplyDraft(msg.draftPreview!.draft)}
                        className="min-h-[28px] px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold inline-flex items-center gap-1"
                      >
                        <FilePlus2 className="w-3 h-3" />
                        <span>
                          {lang === 'vi' ? 'Mở phiếu ghi sổ' : 'Open Entry Form'}
                          {msg.draftPreview.summary ? ` · ${msg.draftPreview.summary}` : ''}
                        </span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            ))
          )}

          {sending && (
            <div className="flex items-start">
              <div className="rounded-2xl rounded-bl-md bg-white border border-slate-200 px-3.5 py-2.5 text-xs text-slate-500">
                {lang === 'vi' ? 'Đang phân tích sổ quỹ...' : 'Thinking...'}
              </div>
            </div>
          )}

          <div ref={listEndRef} />
        </div>

        {/* Live voice status / error strip */}
        {(listening || voiceError) && (
          <div
            className={`px-3.5 py-2 border-t text-xs flex items-center justify-between gap-2 shrink-0 ${
              listening
                ? 'bg-rose-50 border-rose-200 text-rose-800'
                : 'bg-amber-50 border-amber-200 text-amber-900'
            }`}
          >
            {listening ? (
              <>
                <span className="font-semibold truncate">
                  {voiceInterim
                    ? `"${voiceInterim}"`
                    : voiceState === 'starting'
                      ? lang === 'vi'
                        ? 'Đang bật micro...'
                        : 'Starting microphone...'
                      : lang === 'vi'
                        ? 'Đang nghe... hãy nói câu hỏi của bạn'
                        : 'Listening... speak your question'}
                </span>
                <button
                  type="button"
                  onClick={toggleVoice}
                  className="px-2 py-0.5 rounded-lg bg-rose-600 text-white text-[11px] font-semibold shrink-0 hover:bg-rose-700"
                >
                  {lang === 'vi' ? 'Dừng' : 'Stop'}
                </button>
              </>
            ) : (
              <>
                <span className="font-medium leading-snug">{voiceError}</span>
                <button
                  type="button"
                  onClick={clearVoiceError}
                  aria-label={lang === 'vi' ? 'Đóng thông báo' : 'Dismiss'}
                  className="w-6 h-6 rounded-lg hover:bg-amber-200/60 flex items-center justify-center shrink-0 text-amber-800"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </>
            )}
          </div>
        )}

        {/* Input footer */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submitPrompt(input);
          }}
          className="p-3 border-t border-slate-200 bg-white pb-safe shrink-0"
        >
          <div className="flex items-end gap-2">
            <button
              type="button"
              disabled={sending || !isOnline}
              onClick={toggleVoice}
              aria-label={lang === 'vi' ? 'Nói bằng micro' : 'Voice input'}
              title={
                listening
                  ? lang === 'vi'
                    ? 'Đang nghe... bấm để dừng & gửi'
                    : 'Listening... tap to stop'
                  : lang === 'vi'
                    ? 'Hỏi hoặc ra lệnh bằng giọng nói'
                    : 'Ask with voice'
              }
              className={`h-[42px] w-[42px] rounded-xl inline-flex items-center justify-center shrink-0 transition-all disabled:opacity-45 ${
                listening
                  ? 'bg-rose-500 text-white animate-pulse shadow-sm shadow-rose-500/30'
                  : 'border border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100 hover:text-brand'
              }`}
            >
              {listening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
            </button>
            <textarea
              ref={inputRef}
              rows={2}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void submitPrompt(input);
                }
              }}
              placeholder={
                listening
                  ? lang === 'vi'
                    ? 'Đang nghe giọng nói...'
                    : 'Listening...'
                  : lang === 'vi'
                    ? 'Hỏi số dư, soạn tin Zalo, hoặc gõ giao dịch cần ghi...'
                    : 'Ask balances, draft Zalo summary, or describe an entry...'
              }
              className="flex-1 min-h-[42px] max-h-28 resize-none rounded-xl border border-slate-200 bg-slate-50/70 focus:bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand/25 focus:border-brand"
            />
            <button
              type="submit"
              disabled={sending || !input.trim() || !isOnline}
              aria-label={lang === 'vi' ? 'Gửi câu hỏi' : 'Send message'}
              className="h-[42px] w-[42px] rounded-xl bg-brand text-white hover:bg-brand-hover disabled:opacity-45 inline-flex items-center justify-center shrink-0 transition-colors"
            >
              <Send className="w-4 h-4" />
            </button>
          </div>
        </form>
      </section>
    </div>
  );
};
