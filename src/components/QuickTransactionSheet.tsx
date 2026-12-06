import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock.ts';
import { useEscapeKey } from '../hooks/useEscapeKey.ts';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Calendar,
  Check,
  ChevronDown,
  Maximize2,
  Mic,
  MicOff,
  RotateCcw,
  SlidersHorizontal,
  Tag,
  Users,
  Wallet,
  WifiOff,
  X,
} from 'lucide-react';
import {
  Cycle,
  Fund,
  FundPermission,
  Lang,
  LedgerTransaction,
  OfflineQueuedTx,
  PaymentAccount,
  SYSTEM_POOL_ID,
  TxType,
  Workspace,
  WorkspaceMember,
} from '../types/ledger.ts';
import {
  calculateSplits,
  formatCurrency,
  formatDate,
  generateId,
  getEffectiveWorkspaceRole,
  getLocalTodayIso,
  parseLocalizedAmount,
} from '../core/ledgerMath.ts';
import { parseQuickEntry } from '../core/quickEntryParser.ts';
import { enqueueOfflineTx } from '../core/offlineDb.ts';
import { postLedgerTransaction } from '../services/ledger/transactionService.ts';
import { useOnlineStatus } from '../hooks/usePWAInstall.ts';
import { isLocalStorageMode } from '../lib/localMode.ts';

export interface TransactionDraft {
  txType?: TxType;
  title?: string;
  originalAmount?: number;
  payerMemberId?: string;
  selectedSplitMemberIds?: string[];
  occurredAt?: string;
  notes?: string;
  fundId?: string;
  accountId?: string;
}

interface QuickTransactionSheetProps {
  open: boolean;
  hideDockedBar?: boolean;
  onOpenChange: (open: boolean) => void;
  onExpandToFull: (draft: TransactionDraft) => void;
  workspace: Workspace;
  cycle: Cycle | undefined;
  actorMember: WorkspaceMember | undefined;
  members: WorkspaceMember[];
  funds: Fund[];
  fundPermissions?: FundPermission[];
  accounts: PaymentAccount[];
  recentTransactions?: LedgerTransaction[];
  lang: Lang;
  simulatedOffline: boolean;
  onSuccess: (msg: string) => void;
  onOfflineQueued: () => void;
}

export const QuickTransactionSheet: React.FC<QuickTransactionSheetProps> = ({
  open,
  hideDockedBar = false,
  onOpenChange,
  onExpandToFull,
  workspace,
  cycle,
  actorMember,
  members,
  funds,
  fundPermissions = [],
  accounts,
  recentTransactions = [],
  lang,
  simulatedOffline,
  onSuccess,
  onOfflineQueued,
}) => {
  const browserOnline = useOnlineStatus();
  const isSheetEffectivelyOpen = open && !hideDockedBar;
  useBodyScrollLock(isSheetEffectivelyOpen);
  useEscapeKey(isSheetEffectivelyOpen, () => onOpenChange(false));
  const isOffline = !isLocalStorageMode() && (!browserOnline || simulatedOffline);

  const activeMembers = useMemo(() => members.filter((m) => m.status === 'ACTIVE'), [members]);

  const isPersonal = workspace.mode === 'PERSONAL';
  const isOrg = workspace.mode === 'ORGANIZATION';
  const isGroup = workspace.mode === 'GROUP';

  const [txType, setTxType] = useState<'EXPENSE' | 'CONTRIBUTION'>('EXPENSE');
  const [smartInput, setSmartInput] = useState<string>('');
  const [amountInput, setAmountInput] = useState<string>('');
  const [title, setTitle] = useState<string>('');
  const [payerId, setPayerId] = useState<string>(SYSTEM_POOL_ID);
  const [contribMemberId, setContribMemberId] = useState<string>(
    isOrg ? SYSTEM_POOL_ID : actorMember?.id || activeMembers[0]?.id || '',
  );
  const [selectedSplitIds, setSelectedSplitIds] = useState<string[]>(() =>
    activeMembers.map((m) => m.id),
  );
  const [showPayerPicker, setShowPayerPicker] = useState(false);
  const [showSplitPicker, setShowSplitPicker] = useState(false);

  const activeMembersRef = useRef(activeMembers);
  useEffect(() => {
    activeMembersRef.current = activeMembers;
  });

  useEffect(() => {
    const currentMembers = activeMembersRef.current;
    setPayerId(SYSTEM_POOL_ID);
    setContribMemberId(
      workspace.mode === 'ORGANIZATION'
        ? SYSTEM_POOL_ID
        : actorMember?.id || currentMembers[0]?.id || '',
    );
    setSelectedSplitIds(currentMembers.map((m) => m.id));
    setShowPayerPicker(false);
    setShowSplitPicker(false);
  }, [workspace.id, workspace.mode, actorMember?.id]);
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [showCategoryPicker, setShowCategoryPicker] = useState(false);
  const [showBucketPicker, setShowBucketPicker] = useState(false);
  const [selectedDate, setSelectedDate] = useState<string>(() => getLocalTodayIso());
  const [category, setCategory] = useState<string>('');
  const roleForDefaults = getEffectiveWorkspaceRole(workspace, actorMember);
  const isAdminActorForDefaults = roleForDefaults === 'OWNER' || roleForDefaults === 'ADMIN';
  const writableFunds = useMemo(() => {
    if (isAdminActorForDefaults || !actorMember || fundPermissions.length === 0) return funds;
    const filtered = funds.filter((f) => {
      const fp = fundPermissions.find((p) => p.fund_id === f.id && p.member_id === actorMember.id);
      return !fp || fp.role !== 'VIEWER';
    });
    return filtered.length > 0 ? filtered : funds;
  }, [funds, fundPermissions, actorMember, isAdminActorForDefaults]);
  const [selectedFundId, setSelectedFundId] = useState<string>(() => writableFunds[0]?.id || '');
  const [selectedAccountId, setSelectedAccountId] = useState<string>(() => accounts[0]?.id || '');
  const effectiveFundId = writableFunds.some((f) => f.id === selectedFundId)
    ? selectedFundId
    : writableFunds[0]?.id || '';
  const effectiveAccountId = accounts.some((a) => a.id === selectedAccountId)
    ? selectedAccountId
    : accounts[0]?.id || '';
  const showBucketChip = writableFunds.length > 1 || accounts.length > 1;
  const [reusedTxId, setReusedTxId] = useState<string>('');
  const [voiceState, setVoiceState] = useState<'idle' | 'starting' | 'listening'>('idle');
  const [voiceInterim, setVoiceInterim] = useState<string>('');
  const [voiceError, setVoiceError] = useState<string>('');
  const recognitionRef = useRef<{ stop: () => void; abort: () => void } | null>(null);
  const manualStopRef = useRef(false);
  const gotVoiceResultRef = useRef(false);
  const hadVoiceErrorRef = useRef(false);
  const listening = voiceState !== 'idle';
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [inputFocused, setInputFocused] = useState(false);
  const [keyboardInset, setKeyboardInset] = useState(0);
  const [visibleHeight, setVisibleHeight] = useState<number>(() =>
    typeof window !== 'undefined' ? Math.round(window.visualViewport?.height || window.innerHeight) : 0,
  );
  const viewportTimersRef = useRef<number[]>([]);

  const syncVisualViewport = () => {
    if (typeof window === 'undefined') return;
    const vv = window.visualViewport;
    if (!vv) {
      setKeyboardInset(0);
      setVisibleHeight(window.innerHeight);
      return;
    }
    const rawInset = Math.round(window.innerHeight - (vv.height + vv.offsetTop));
    setKeyboardInset(rawInset > 40 ? rawInset : 0);
    setVisibleHeight(Math.round(vv.height));
  };

  const scheduleViewportSync = () => {
    syncVisualViewport();
    if (typeof window === 'undefined') return;
    viewportTimersRef.current.forEach((id) => window.clearTimeout(id));
    viewportTimersRef.current = [
      window.setTimeout(syncVisualViewport, 120),
      window.setTimeout(syncVisualViewport, 300),
      window.setTimeout(syncVisualViewport, 520),
    ];
  };

  useEffect(() => {
    if (typeof window === 'undefined') return;
    syncVisualViewport();
    const vv = window.visualViewport;
    vv?.addEventListener('resize', syncVisualViewport);
    vv?.addEventListener('scroll', syncVisualViewport);
    window.addEventListener('resize', syncVisualViewport);
    return () => {
      vv?.removeEventListener('resize', syncVisualViewport);
      vv?.removeEventListener('scroll', syncVisualViewport);
      window.removeEventListener('resize', syncVisualViewport);
      viewportTimersRef.current.forEach((id) => window.clearTimeout(id));
      viewportTimersRef.current = [];
    };
  }, []);

  useEffect(() => {
    if (open) {
      scheduleViewportSync();
    }
  }, [open]);

  useEffect(() => {
    if (hideDockedBar && recognitionRef.current) {
      manualStopRef.current = true;
      try {
        recognitionRef.current.abort();
      } catch {
        // ignore cleanup abort errors
      }
      recognitionRef.current = null;
      setVoiceState('idle');
      setVoiceInterim('');
    }
  }, [hideDockedBar]);

  useEffect(() => {
    return () => {
      if (recognitionRef.current) {
        manualStopRef.current = true;
        try {
          recognitionRef.current.abort();
        } catch {
          // ignore unmount abort errors
        }
        recognitionRef.current = null;
      }
    };
  }, []);

  const handleToggleVoice = () => {
    if (voiceState !== 'idle' && recognitionRef.current) {
      manualStopRef.current = true;
      try {
        recognitionRef.current.stop();
      } catch {
        recognitionRef.current = null;
        setVoiceState('idle');
      }
      return;
    }

    if (typeof window !== 'undefined' && !window.isSecureContext) {
      setVoiceError(
        lang === 'vi'
          ? 'Nhập giọng nói yêu cầu kết nối bảo mật (HTTPS).'
          : 'Voice input requires a secure HTTPS connection.',
      );
      return;
    }

    interface SpeechRecognitionEventLike {
      results: ArrayLike<{
        isFinal?: boolean;
        0?: { transcript?: string };
      }>;
    }

    interface SpeechRecognitionErrorEventLike {
      error?: string;
      message?: string;
    }

    type SpeechRecognitionCtor = new () => {
      lang: string;
      continuous: boolean;
      interimResults: boolean;
      maxAlternatives: number;
      onstart: (() => void) | null;
      onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
      onerror: ((ev: SpeechRecognitionErrorEventLike) => void) | null;
      onend: (() => void) | null;
      start: () => void;
      stop: () => void;
      abort: () => void;
    };

    const win = window as unknown as {
      SpeechRecognition?: SpeechRecognitionCtor;
      webkitSpeechRecognition?: SpeechRecognitionCtor;
    };
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;

    if (!SpeechRec) {
      setVoiceError(
        lang === 'vi'
          ? 'Trình duyệt này chưa hỗ trợ ghi âm giọng nói. Hãy dùng Chrome, Edge hoặc Safari.'
          : 'Voice input is not supported on this browser. Try Chrome, Edge, or Safari.',
      );
      return;
    }

    try {
      const rec = new SpeechRec();
      rec.lang = lang === 'vi' ? 'vi-VN' : 'en-US';
      rec.continuous = false;
      rec.interimResults = true;
      rec.maxAlternatives = 1;

      manualStopRef.current = false;
      gotVoiceResultRef.current = false;
      hadVoiceErrorRef.current = false;

      rec.onstart = () => {
        setVoiceState('listening');
        setVoiceError('');
      };

      rec.onresult = (event) => {
        let combined = '';
        let hasFinal = false;
        for (let i = 0; i < event.results.length; i += 1) {
          const res = event.results[i];
          const text = res?.[0]?.transcript || '';
          combined += text;
          if (res?.isFinal) hasFinal = true;
        }
        const transcript = combined.trim();
        if (transcript) {
          gotVoiceResultRef.current = true;
          setVoiceInterim(transcript);
          handleSmartInputChange(transcript, true);
          if (hasFinal && !open) {
            onOpenChange(true);
          }
        }
      };

      rec.onerror = (ev) => {
        const code = ev?.error || '';
        hadVoiceErrorRef.current = true;
        setVoiceState('idle');
        setVoiceInterim('');
        recognitionRef.current = null;

        if (code === 'aborted' && manualStopRef.current) {
          return;
        }
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          const inIframe = (() => {
            try {
              return window.self !== window.top;
            } catch {
              return true;
            }
          })();
          setVoiceError(
            inIframe
              ? lang === 'vi'
                ? 'Khung xem trước đang chặn quyền micro. Hãy mở ứng dụng ở tab mới để dùng giọng nói.'
                : 'Microphone is restricted inside this embedded preview. Open the app in a new tab to use voice input.'
              : lang === 'vi'
                ? 'Chưa được cấp quyền micro. Hãy cho phép Micro trong cài đặt trình duyệt rồi bấm lại.'
                : 'Microphone permission was blocked. Allow microphone access in browser settings and try again.',
          );
        } else if (code === 'audio-capture') {
          setVoiceError(
            lang === 'vi'
              ? 'Không tìm thấy micro trên thiết bị này.'
              : 'No microphone found on this device.',
          );
        } else if (code === 'no-speech') {
          setVoiceError(
            lang === 'vi'
              ? 'Chưa nghe thấy giọng nói. Bấm mic và nói gần hơn VD: "50 nghìn trà đá".'
              : 'No speech heard. Tap the mic and speak clearly, e.g. "50k coffee".',
          );
        } else if (code === 'network') {
          setVoiceError(
            lang === 'vi'
              ? 'Không kết nối được dịch vụ nhận diện giọng nói. Hãy kiểm tra mạng hoặc thử Chrome/Safari.'
              : 'Speech service network error. Check your internet or try Chrome/Safari.',
          );
        } else {
          setVoiceError(
            lang === 'vi'
              ? `Không thể kích hoạt micro (${code || 'lỗi không xác định'}). Hãy thử lại.`
              : `Could not start voice input (${code || 'unknown error'}). Please try again.`,
          );
        }
      };

      rec.onend = () => {
        const hadResult = gotVoiceResultRef.current;
        const wasManual = manualStopRef.current;
        const hadErr = hadVoiceErrorRef.current;
        setVoiceState('idle');
        setVoiceInterim('');
        recognitionRef.current = null;
        if (hadResult) {
          if (!open) onOpenChange(true);
        } else if (!wasManual && !hadErr) {
          setVoiceError(
            lang === 'vi'
              ? 'Chưa nghe rõ giọng nói. Bấm lại micro và nói VD: "50 nghìn trà đá".'
              : 'Could not catch speech. Tap mic again and say e.g. "50k coffee".',
          );
        }
      };

      recognitionRef.current = rec;
      setVoiceState('starting');
      setVoiceInterim('');
      setVoiceError('');
      setError('');
      rec.start();
    } catch (err) {
      setVoiceState('idle');
      setVoiceInterim('');
      recognitionRef.current = null;
      setVoiceError(
        lang === 'vi'
          ? `Không thể bật micro: ${(err as Error)?.message || 'Hãy thử lại.'}`
          : `Could not start microphone: ${(err as Error)?.message || 'Please try again.'}`,
      );
    }
  };

  const QUICK_CATEGORIES = ['Ăn uống', 'Di chuyển', 'Mua sắm', 'Giải trí', 'Sinh hoạt', 'Khác'];

  const dateLabel = useMemo(() => {
    const today = getLocalTodayIso();
    const yesterday = getLocalTodayIso(-1);
    if (selectedDate === today) return lang === 'vi' ? 'Hôm nay' : 'Today';
    if (selectedDate === yesterday) return lang === 'vi' ? 'Hôm qua' : 'Yesterday';
    return formatDate(selectedDate);
  }, [selectedDate, lang]);

  const splitSummaryText = useMemo(() => {
    const selected = activeMembers.filter((m) => selectedSplitIds.includes(m.id));
    if (selected.length === 0) {
      return lang === 'vi' ? 'Chưa chọn người chia' : 'None selected';
    }
    if (selected.length === activeMembers.length && activeMembers.length > 3) {
      return lang === 'vi' ? `Tất cả (${activeMembers.length} người)` : `All (${activeMembers.length})`;
    }
    if (selected.length <= 3) {
      return selected.map((m) => m.display_name).join(', ');
    }
    return `${selected.slice(0, 2).map((m) => m.display_name).join(', ')} +${selected.length - 2}`;
  }, [activeMembers, selectedSplitIds, lang]);

  const reusableTxs = useMemo(() => {
    const seen = new Set<string>();
    const list: LedgerTransaction[] = [];
    const sorted = [...recentTransactions].sort((a, b) =>
      b.occurred_at.localeCompare(a.occurred_at) || b.server_seq - a.server_seq,
    );
    for (const tx of sorted) {
      if (tx.status !== 'APPROVED') continue;
      if (tx.tx_type !== 'EXPENSE' && tx.tx_type !== 'CONTRIBUTION') continue;
      const key = `${tx.tx_type}|${tx.title}|${tx.base_amount}|${tx.payer_member_id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      list.push(tx);
      if (list.length >= 3) break;
    }
    return list;
  }, [recentTransactions]);

  const payerLabel = useMemo(() => {
    if (payerId === SYSTEM_POOL_ID) {
      return isOrg
        ? lang === 'vi'
          ? 'Quỹ chung tổ chức'
          : 'Org Pool'
        : lang === 'vi'
          ? 'Quỹ chung'
          : 'Shared Pool';
    }
    const m = activeMembers.find((x) => x.id === payerId);
    if (!m) return lang === 'vi' ? 'Quỹ chung' : 'Shared Pool';
    return m.id === actorMember?.id ? `${m.display_name} (Tôi)` : m.display_name;
  }, [payerId, activeMembers, actorMember, lang, isOrg]);

  const contribLabel = useMemo(() => {
    if (isOrg && contribMemberId === SYSTEM_POOL_ID) {
      return lang === 'vi' ? 'Ngân sách / Doanh thu tổ chức' : 'Organization Budget / Revenue';
    }
    const m = activeMembers.find((x) => x.id === contribMemberId);
    return m?.display_name || (lang === 'vi' ? 'Chọn thành viên' : 'Select member');
  }, [contribMemberId, activeMembers, lang, isOrg]);

  const handleSmartInputChange = (val: string, fromVoice = false) => {
    setSmartInput(val);
    setReusedTxId('');
    const trimmed = val.trim();
    const hasContribPrefix = trimmed.startsWith('+');
    const cleanForParse = hasContribPrefix ? trimmed.slice(1).trim() : val;
    const parsed = parseQuickEntry(cleanForParse);
    if (hasContribPrefix) {
      setTxType('CONTRIBUTION');
    } else if (parsed.detectedType) {
      setTxType(parsed.detectedType);
    }
    if (parsed.amount !== null) {
      setAmountInput(String(parsed.amount));
    } else if (!trimmed) {
      setAmountInput('');
    }
    setTitle(parsed.title);
    setError('');
    if (!fromVoice) setVoiceError('');
  };

  const formatCompactAmt = (amt: number) =>
    amt >= 1000000
      ? `${+(amt / 1000000).toFixed(2)}tr`
      : amt >= 1000 && amt % 1000 === 0
        ? `${amt / 1000}k`
        : `${amt}`;

  const handleReuseTx = (tx: LedgerTransaction) => {
    setReusedTxId(tx.id);
    const nextType = tx.tx_type === 'CONTRIBUTION' ? 'CONTRIBUTION' : 'EXPENSE';
    setTxType(nextType);
    const amt = Math.round(tx.original_amount || tx.base_amount);
    setAmountInput(String(amt));
    setTitle(tx.title);
    setSmartInput(`${formatCompactAmt(amt)} ${tx.title}`.trim());
    if (nextType === 'CONTRIBUTION') {
      if (activeMembers.some((m) => m.id === tx.payer_member_id)) {
        setContribMemberId(tx.payer_member_id);
      }
    } else {
      setPayerId(tx.payer_member_id || SYSTEM_POOL_ID);
      if (tx.splits.length > 0) {
        const validIds = tx.splits
          .map((s) => s.member_id)
          .filter((id) => activeMembers.some((m) => m.id === id));
        if (validIds.length > 0) {
          setSelectedSplitIds(validIds);
        }
      }
    }
    setError('');
  };

  const numericAmount = useMemo(() => {
    return Math.round(parseLocalizedAmount(amountInput));
  }, [amountInput]);

  const effectivePayerId =
    txType === 'CONTRIBUTION'
      ? isPersonal
        ? actorMember?.id || activeMembers[0]?.id || SYSTEM_POOL_ID
        : isOrg
          ? contribMemberId || SYSTEM_POOL_ID
          : contribMemberId || actorMember?.id || activeMembers[0]?.id || SYSTEM_POOL_ID
      : isPersonal
        ? SYSTEM_POOL_ID
        : payerId;

  const perPersonShare = useMemo(() => {
    if (txType !== 'EXPENSE' || numericAmount <= 0 || selectedSplitIds.length === 0) return 0;
    return Math.ceil(numericAmount / selectedSplitIds.length);
  }, [txType, numericAmount, selectedSplitIds.length]);

  const toggleSplitMember = (id: string) => {
    setSelectedSplitIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
    setError('');
  };

  const handleExpand = () => {
    onExpandToFull({
      txType,
      title: title.trim(),
      originalAmount: numericAmount,
      payerMemberId: effectivePayerId,
      selectedSplitMemberIds: txType === 'EXPENSE' ? selectedSplitIds : undefined,
      occurredAt: selectedDate,
      notes: txType === 'EXPENSE' && category ? `[${category}]` : '',
      fundId: effectiveFundId,
      accountId: effectiveAccountId,
    });
  };

  const handleQuickSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    if (!cycle) {
      setError(lang === 'vi' ? 'Chưa có chu kỳ mở.' : 'No open cycle.');
      return;
    }
    if (numericAmount <= 0) {
      setError(lang === 'vi' ? 'Vui lòng nhập số tiền lớn hơn 0.' : 'Enter an amount > 0.');
      return;
    }
    if (txType === 'EXPENSE' && isGroup && selectedSplitIds.length === 0) {
      setError(
        lang === 'vi'
          ? 'Vui lòng chọn ít nhất 1 thành viên để chia tiền.'
          : 'Please select at least 1 member to split.',
      );
      setShowSplitPicker(true);
      return;
    }

    const finalTitle =
      title.trim() ||
      (txType === 'CONTRIBUTION'
        ? isPersonal
          ? lang === 'vi'
            ? 'Thu nhập / Nạp tiền'
            : 'Income'
          : isOrg
            ? lang === 'vi'
              ? 'Thu ngân sách'
              : 'Budget Inflow'
            : lang === 'vi'
              ? 'Đóng quỹ'
              : 'Contribution'
        : lang === 'vi'
          ? 'Chi tiêu nhanh'
          : 'Quick expense');

    const defaultFundId = effectiveFundId;
    const defaultAccountId = effectiveAccountId;

    const ownerId = actorMember?.id || activeMembers[0]?.id;
    const splitResult =
      txType === 'EXPENSE'
        ? isOrg
          ? { splits: [], error: null }
          : isPersonal
            ? {
                splits: ownerId ? [{ member_id: ownerId, weight: 1, amount: numericAmount }] : [],
                error: null,
              }
            : calculateSplits({
                baseAmount: numericAmount,
                mode: 'EQUAL',
                payerMemberId: effectivePayerId,
                beneficiaries: activeMembers
                  .filter((m) => selectedSplitIds.includes(m.id))
                  .map((m) => ({ member_id: m.id, weight: m.default_weight || 1 })),
              })
        : { splits: [], error: null };

    if (splitResult.error) {
      setError(splitResult.error);
      return;
    }
    const splits = splitResult.splits;
    const effectiveSplitMode =
      txType === 'EXPENSE' && !isOrg && splits.length > 0 ? 'EQUAL' : 'NONE';

    const finalNotes = txType === 'EXPENSE' && category ? `[${category}]` : '';
    const todayIsoDate = getLocalTodayIso();
    const occurredAtIso =
      selectedDate === todayIsoDate ? new Date().toISOString() : `${selectedDate}T12:00:00.000Z`;

    setSubmitting(true);
    setError('');

    try {
      if (isOffline) {
        if (cycle.status !== 'OPEN') {
          setError(
            lang === 'vi'
              ? `Kỳ quỹ "${cycle.name}" không còn ở trạng thái Đang mở nên không thể lưu ngoại tuyến.`
              : `Cycle "${cycle.name}" is no longer OPEN for offline queueing.`,
          );
          return;
        }
        const queued: OfflineQueuedTx = {
          client_tx_id: generateId('off'),
          owner_uid: actorMember?.user_id || '',
          workspace_id: workspace.id,
          cycle_id: cycle.id,
          tx_type: txType,
          title: finalTitle,
          notes: finalNotes,
          payer_member_id: effectivePayerId,
          fund_id: defaultFundId,
          payment_account_id: defaultAccountId,
          original_amount: numericAmount,
          original_currency: workspace.base_currency,
          exchange_rate: 1,
          base_amount: numericAmount,
          split_mode: effectiveSplitMode,
          splits,
          e_invoice_tax_code: '',
          e_invoice_number: '',
          receipt_filename: '',
          occurred_at: occurredAtIso,
          queued_at: new Date().toISOString(),
        };
        await enqueueOfflineTx(queued);
        onOfflineQueued();
        onSuccess(lang === 'vi' ? 'Đã lưu tạm trên máy.' : 'Saved locally on device.');
        resetAndClose();
        return;
      }

      if (!actorMember) {
        throw new Error(
          lang === 'vi' ? 'Chưa tìm thấy thông tin thành viên của bạn.' : 'Could not identify your member profile.',
        );
      }

      await postLedgerTransaction({
        workspace,
        cycle,
        actorMember,
        txType,
        title: finalTitle,
        notes: finalNotes,
        payerMemberId: effectivePayerId,
        fundId: defaultFundId,
        paymentAccountId: defaultAccountId,
        originalAmount: numericAmount,
        originalCurrency: workspace.base_currency,
        exchangeRate: 1,
        baseAmount: numericAmount,
        splitMode: effectiveSplitMode,
        splits,
        occurredAt: occurredAtIso,
        fundPermissions,
      });

      onSuccess(
        txType === 'CONTRIBUTION'
          ? isPersonal
            ? lang === 'vi'
              ? `Đã ghi thu nhập ${formatCurrency(numericAmount, workspace.base_currency)}`
              : `Recorded income ${formatCurrency(numericAmount, workspace.base_currency)}`
            : isOrg
              ? lang === 'vi'
                ? `Đã ghi thu ngân sách ${formatCurrency(numericAmount, workspace.base_currency)}`
                : `Recorded budget inflow ${formatCurrency(numericAmount, workspace.base_currency)}`
              : lang === 'vi'
                ? `Đã ghi thu quỹ ${formatCurrency(numericAmount, workspace.base_currency)}`
                : `Recorded contribution ${formatCurrency(numericAmount, workspace.base_currency)}`
          : lang === 'vi'
            ? `Đã ghi chi ${formatCurrency(numericAmount, workspace.base_currency)}`
            : `Recorded expense ${formatCurrency(numericAmount, workspace.base_currency)}`,
      );
      resetAndClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  function resetAndClose() {
    setSmartInput('');
    setAmountInput('');
    setTitle('');
    setReusedTxId('');
    setShowPayerPicker(false);
    setShowSplitPicker(false);
    setShowDatePicker(false);
    setShowCategoryPicker(false);
    setShowBucketPicker(false);
    onOpenChange(false);
  }

  if (hideDockedBar) return null;

  return (
    <>
      {/* Backdrop when options drawer is open (tap to collapse without losing draft) */}
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16, ease: 'easeOut' }}
            onClick={() => onOpenChange(false)}
            className="lg:hidden fixed inset-0 z-40 bg-slate-950/40 will-change-[opacity]"
          />
        )}
      </AnimatePresence>

      {/* UNIFIED PERSISTENT INPUT BAR + SLIDE-UP OPTIONS DRAWER (Zero Focus Loss) */}
      <form
        onSubmit={handleQuickSubmit}
        style={
          keyboardInset > 0
            ? { bottom: `${keyboardInset + 10}px` }
            : undefined
        }
        className={`lg:hidden fixed inset-x-3 z-50 ${
          keyboardInset > 0
            ? ''
            : open || inputFocused
              ? 'bottom-[calc(0.75rem+env(safe-area-inset-bottom))]'
              : 'bottom-[calc(5.25rem+env(safe-area-inset-bottom))]'
        }`}
      >
        <div
          className={`bg-white rounded-2xl border-2 overflow-hidden flex flex-col transition-shadow ${
            txType === 'CONTRIBUTION'
              ? 'border-emerald-600/85 shadow-[0_14px_34px_-6px_rgba(5,150,105,0.28)] ring-4 ring-emerald-600/10'
              : isPersonal
                ? 'border-violet-600/85 shadow-[0_14px_34px_-6px_rgba(109,40,217,0.24)] ring-4 ring-violet-600/10'
                : isOrg
                  ? 'border-slate-800/85 shadow-[0_14px_34px_-6px_rgba(15,23,42,0.26)] ring-4 ring-amber-500/12'
                  : 'border-brand/85 shadow-[0_14px_34px_-6px_rgba(0,98,204,0.28)] ring-4 ring-brand/10'
          }`}
        >
          {/* SLIDE-UP OPTIONS DRAWER (appears smoothly above the persistent input when typing) */}
          <AnimatePresence>
            {open && (
              <motion.div
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.18, ease: [0.32, 0.72, 0, 1] }}
                className="overflow-hidden border-b border-slate-200"
              >
                {/* Compact Fund Context Indicator so user never records to the wrong fund */}
                <div
                  className={`px-3.5 py-1.5 border-b flex items-center justify-between gap-2 text-[11px] font-semibold ${
                    isPersonal
                      ? 'bg-violet-50/75 border-violet-100 text-violet-800'
                      : isOrg
                        ? 'bg-amber-50/75 border-amber-200/70 text-amber-900'
                        : 'bg-sky-50/75 border-sky-100 text-[#0066CC]'
                  }`}
                >
                  <span className="inline-flex items-center gap-1.5 min-w-0">
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        isPersonal ? 'bg-violet-500' : isOrg ? 'bg-amber-500' : 'bg-[#0080EE]'
                      }`}
                    />
                    <span className="truncate">
                      {isPersonal
                        ? lang === 'vi'
                          ? 'Cá nhân'
                          : 'Personal'
                        : isOrg
                          ? lang === 'vi'
                            ? 'Tổ chức'
                            : 'Organization'
                          : lang === 'vi'
                            ? 'Nhóm'
                            : 'Group'}
                      {' · '}
                      {workspace.name}
                    </span>
                  </span>
                  {cycle && <span className="font-mono text-[11px] opacity-80 shrink-0">{cycle.code}</span>}
                </div>

                {/* Top Controls: Chi tiêu / Thu quỹ + Chi tiết + Close */}
                <div className="px-3 py-2.5 border-b border-slate-200 flex items-center justify-between gap-1.5">
                  <div className="flex items-center bg-slate-100 p-0.5 rounded-xl gap-0.5 border border-slate-200/80 min-w-0">
                    <button
                      type="button"
                      onClick={() => setTxType('EXPENSE')}
                      className={`min-h-[36px] px-2 sm:px-2.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-all ${
                        txType === 'EXPENSE'
                          ? 'bg-white text-rose-700 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <ArrowUpRight className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        {isOrg
                          ? lang === 'vi'
                            ? 'Chi từ quỹ'
                            : 'Expense'
                          : lang === 'vi'
                            ? 'Chi tiêu'
                            : 'Expense'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setTxType('CONTRIBUTION')}
                      className={`min-h-[36px] px-2 sm:px-2.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-all ${
                        txType === 'CONTRIBUTION'
                          ? 'bg-white text-emerald-700 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <ArrowDownLeft className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        {isPersonal ? (
                          lang === 'vi' ? 'Thu nhập' : 'Income'
                        ) : isOrg ? (
                          lang === 'vi' ? (
                            <>
                              <span className="sm:hidden">Thu quỹ</span>
                              <span className="hidden sm:inline">Thu ngân sách</span>
                            </>
                          ) : (
                            'Budget Inflow'
                          )
                        ) : lang === 'vi' ? (
                          'Thu quỹ'
                        ) : (
                          'Contribute'
                        )}
                      </span>
                    </button>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={handleExpand}
                      className="min-h-[36px] px-2 sm:px-2.5 rounded-xl bg-sky-50 border border-sky-200 hover:bg-sky-100 text-brand text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors"
                    >
                      <Maximize2 className="w-3.5 h-3.5 shrink-0" />
                      <span>{lang === 'vi' ? 'Chi tiết' : 'Details'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenChange(false)}
                      aria-label={lang === 'vi' ? 'Đóng' : 'Close'}
                      className="w-9 h-9 rounded-full bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-700 shrink-0"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Scrollable Options Body */}
                <div
                  style={
                    visibleHeight > 0
                      ? {
                          maxHeight: `${Math.max(140, Math.min(Math.round(visibleHeight * 0.55), visibleHeight - 136))}px`,
                        }
                      : undefined
                  }
                  className="max-h-[55dvh] overflow-y-auto px-3.5 py-3 space-y-3"
                >
                  {isOffline && (
                    <div className="px-3 py-2 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-xs font-medium flex items-center gap-2">
                      <WifiOff className="w-4 h-4 shrink-0" />
                      <span>
                        {lang === 'vi' ? 'Đang mất mạng — sẽ lưu tạm trên máy.' : 'Offline — will save locally.'}
                      </span>
                    </div>
                  )}

                  {/* Reuse Previous Entry Strip */}
                  {reusableTxs.length > 0 && (
                    <div className="space-y-1">
                      <div className="text-[11px] font-semibold text-slate-500 flex items-center gap-1">
                        <RotateCcw className="w-3 h-3" />
                        <span>{lang === 'vi' ? 'Dùng lại gần đây' : 'Reuse recent'}</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {reusableTxs.map((tx) => {
                          const active = reusedTxId === tx.id;
                          const amtLabel =
                            tx.base_amount >= 1000000
                              ? `${+(tx.base_amount / 1000000).toFixed(1)}tr`
                              : tx.base_amount >= 1000
                                ? `${Math.round(tx.base_amount / 1000)}k`
                                : `${tx.base_amount}`;
                          return (
                            <button
                              key={tx.id}
                              type="button"
                              onClick={() => handleReuseTx(tx)}
                              className={`px-2.5 py-1 rounded-xl border text-xs min-w-0 max-w-full inline-flex items-center gap-1.5 transition-all ${
                                active
                                  ? 'border-brand bg-sky-50 text-brand font-bold shadow-xs'
                                  : 'border-slate-200 bg-slate-50/80 text-slate-700 hover:bg-slate-100'
                              }`}
                            >
                              <span className="max-w-[130px] truncate font-medium">{tx.title}</span>
                              <span className={`font-mono text-[11px] font-semibold shrink-0 ${tx.tx_type === 'CONTRIBUTION' ? 'text-emerald-600' : 'text-slate-500'}`}>
                                {amtLabel}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

              {/* Collapsible Mockup-Style Controls: Chia cho (full width) + Quỹ trả / Hôm nay / Danh mục pills */}
              {txType === 'EXPENSE' ? (
                <div className="space-y-2.5 pt-1">
                  {isGroup && (
                    <>
                      {/* Full-width Chia cho bar */}
                      <button
                        type="button"
                        onClick={() => {
                          setShowPayerPicker(false);
                          setShowDatePicker(false);
                          setShowCategoryPicker(false);
                          setShowSplitPicker((v) => !v);
                        }}
                        className={`w-full px-3.5 py-2.5 rounded-2xl border flex items-center justify-between gap-2 text-left transition-all ${
                          showSplitPicker
                            ? 'border-indigo-400 bg-indigo-50/40 ring-2 ring-indigo-500/10'
                            : 'border-slate-200 bg-white hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <Users className="w-4 h-4 text-indigo-500 shrink-0" />
                          <span className="text-xs font-semibold text-slate-700 truncate">
                            {lang === 'vi' ? 'Chia cho:' : 'Split:'}{' '}
                            <span className="text-slate-900">{splitSummaryText}</span>
                          </span>
                        </div>
                        <ChevronDown
                          className={`w-4 h-4 text-slate-400 shrink-0 transition-transform duration-150 ${
                            showSplitPicker ? 'rotate-180 text-indigo-600' : ''
                          }`}
                        />
                      </button>

                      {/* Expandable Split Beneficiaries Picker */}
                      <AnimatePresence>
                        {showSplitPicker && (
                          <motion.div
                            initial={{ opacity: 0, height: 0 }}
                            animate={{ opacity: 1, height: 'auto' }}
                            exit={{ opacity: 0, height: 0 }}
                            transition={{ duration: 0.16 }}
                            className="overflow-hidden"
                          >
                            <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/80 space-y-2">
                              <div className="flex items-center justify-between text-[11px] text-slate-500">
                                <span>
                                  {lang === 'vi' ? 'Chọn người chia đều khoản này:' : 'Select members to split:'}
                                </span>
                                {perPersonShare > 0 && (
                                  <span className="font-mono font-bold text-slate-700">
                                    {formatCurrency(perPersonShare, workspace.base_currency)}/người
                                    {perPersonShare * selectedSplitIds.length > numericAmount && (
                                      <span className="font-normal text-emerald-700 ml-1">
                                        (+{formatCurrency(perPersonShare * selectedSplitIds.length - numericAmount, workspace.base_currency)} {lang === 'vi' ? 'vào quỹ' : 'to pool'})
                                      </span>
                                    )}
                                  </span>
                                )}
                              </div>
                              <div className="flex flex-wrap gap-1.5">
                                {(() => {
                                  const allSelected =
                                    activeMembers.length > 0 &&
                                    selectedSplitIds.length === activeMembers.length;
                                  return (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setSelectedSplitIds(
                                          allSelected ? [] : activeMembers.map((m) => m.id),
                                        );
                                        setError('');
                                      }}
                                      title={
                                        allSelected
                                          ? lang === 'vi'
                                            ? 'Bấm để bỏ chọn tất cả'
                                            : 'Unselect all'
                                          : lang === 'vi'
                                            ? 'Bấm để chọn tất cả'
                                            : 'Select all'
                                      }
                                      className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1 transition-colors ${
                                        allSelected
                                          ? 'border-slate-800 bg-slate-800 text-white'
                                          : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100'
                                      }`}
                                    >
                                      {allSelected && <Check className="w-3 h-3 stroke-[2.5]" />}
                                      <span>{lang === 'vi' ? 'Tất cả' : 'All'}</span>
                                    </button>
                                  );
                                })()}
                                {activeMembers.map((m) => {
                                  const selected = selectedSplitIds.includes(m.id);
                                  return (
                                    <button
                                      key={m.id}
                                      type="button"
                                      onClick={() => toggleSplitMember(m.id)}
                                      className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1 transition-all ${
                                        selected
                                          ? 'border-brand/40 bg-sky-50 text-brand'
                                          : 'border-slate-200 bg-white text-slate-400'
                                      }`}
                                    >
                                      {selected && <Check className="w-3 h-3 stroke-[2.5]" />}
                                      <span>{m.display_name}</span>
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </>
                  )}

                  {/* Compact Pill Row: [Quỹ trả] [Hôm nay] [Danh mục] on 1 row */}
                  <div
                    className={`grid ${workspace.mode !== 'PERSONAL' ? 'grid-cols-3' : 'grid-cols-2'} gap-1.5 sm:gap-2 min-w-0`}
                  >
                    {workspace.mode !== 'PERSONAL' && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowSplitPicker(false);
                          setShowDatePicker(false);
                          setShowCategoryPicker(false);
                          setShowBucketPicker(false);
                          setShowPayerPicker((v) => !v);
                        }}
                        className={`w-full min-w-0 min-h-[38px] px-1.5 sm:px-3 rounded-full border text-[11px] sm:text-xs font-semibold inline-flex items-center justify-center gap-1 sm:gap-1.5 transition-all ${
                          showPayerPicker
                            ? 'border-brand bg-sky-50 text-brand'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <Wallet className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                        <span className="truncate">{payerId === SYSTEM_POOL_ID ? (lang === 'vi' ? 'Quỹ trả' : 'Pool') : payerLabel}</span>
                        <ChevronDown className={`hidden sm:block w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform ${showPayerPicker ? 'rotate-180' : ''}`} />
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        setShowSplitPicker(false);
                        setShowPayerPicker(false);
                        setShowCategoryPicker(false);
                        setShowBucketPicker(false);
                        setShowDatePicker((v) => !v);
                      }}
                      className={`w-full min-w-0 min-h-[38px] px-1.5 sm:px-3 rounded-full border text-[11px] sm:text-xs font-semibold inline-flex items-center justify-center gap-1 sm:gap-1.5 transition-all ${
                        showDatePicker
                          ? 'border-brand bg-sky-50 text-brand'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <Calendar className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                      <span className="truncate">{dateLabel}</span>
                      <ChevronDown className={`hidden sm:block w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform ${showDatePicker ? 'rotate-180' : ''}`} />
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setShowSplitPicker(false);
                        setShowPayerPicker(false);
                        setShowDatePicker(false);
                        setShowBucketPicker(false);
                        setShowCategoryPicker((v) => !v);
                      }}
                      className={`w-full min-w-0 min-h-[38px] px-1.5 sm:px-3 rounded-full border text-[11px] sm:text-xs font-semibold inline-flex items-center justify-center gap-1 sm:gap-1.5 transition-all ${
                        showCategoryPicker || category
                          ? 'border-brand bg-sky-50 text-brand'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <Tag className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                      <span className="truncate">{category || (lang === 'vi' ? 'Danh mục' : 'Category')}</span>
                      <ChevronDown className={`hidden sm:block w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform ${showCategoryPicker ? 'rotate-180' : ''}`} />
                    </button>
                  </div>

                  {showBucketChip && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowSplitPicker(false);
                        setShowPayerPicker(false);
                        setShowDatePicker(false);
                        setShowCategoryPicker(false);
                        setShowBucketPicker((v) => !v);
                      }}
                      className={`w-full min-w-0 min-h-[36px] px-3 rounded-full border text-xs font-semibold flex items-center justify-between gap-2 transition-all ${
                        showBucketPicker
                          ? 'border-brand bg-sky-50 text-brand'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <span className="truncate">
                        {writableFunds.find((f) => f.id === effectiveFundId)?.name || ''}
                        {accounts.length > 1
                          ? ` · ${accounts.find((a) => a.id === effectiveAccountId)?.name || ''}`
                          : ''}
                      </span>
                      <ChevronDown className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform ${showBucketPicker ? 'rotate-180' : ''}`} />
                    </button>
                  )}

                  {/* Expandable Source / Payer Picker */}
                  <AnimatePresence>
                    {showPayerPicker && workspace.mode !== 'PERSONAL' && (
                      <motion.div
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: 'auto' }}
                        exit={{ opacity: 0, height: 0 }}
                        transition={{ duration: 0.16 }}
                        className="overflow-hidden"
                      >
                        <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/80 flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setPayerId(SYSTEM_POOL_ID);
                              setShowPayerPicker(false);
                            }}
                            className={`px-3 py-1.5 rounded-xl border text-xs font-semibold transition-all ${
                              payerId === SYSTEM_POOL_ID
                                ? 'border-brand bg-white text-brand shadow-xs'
                                : 'border-slate-200 bg-white text-slate-600'
                            }`}
                          >
                            {lang === 'vi' ? 'Quỹ chung' : 'Shared Pool'}
                          </button>
                          {activeMembers.map((m) => (
                            <button
                              key={m.id}
                              type="button"
                              onClick={() => {
                                setPayerId(m.id);
                                setShowPayerPicker(false);
                              }}
                              className={`px-3 py-1.5 rounded-xl border text-xs font-semibold transition-all ${
                                payerId === m.id
                                  ? 'border-brand bg-white text-brand shadow-xs'
                                  : 'border-slate-200 bg-white text-slate-600'
                              }`}
                            >
                              {m.id === actorMember?.id ? `${m.display_name} (Tôi)` : m.display_name}
                            </button>
                          ))}
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>

                  {/* Expandable Date Picker */}
                  <AnimatePresence>
                    {showDatePicker && (
                      <motion.div
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: 'auto' }}
                        exit={{ opacity: 0, height: 0 }}
                        transition={{ duration: 0.16 }}
                        className="overflow-hidden"
                      >
                        <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/80 flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedDate(getLocalTodayIso());
                              setShowDatePicker(false);
                            }}
                            className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-100"
                          >
                            {lang === 'vi' ? 'Hôm nay' : 'Today'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedDate(getLocalTodayIso(-1));
                              setShowDatePicker(false);
                            }}
                            className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-100"
                          >
                            {lang === 'vi' ? 'Hôm qua' : 'Yesterday'}
                          </button>
                          <input
                            type="date"
                            value={selectedDate}
                            onChange={(e) => {
                              if (e.target.value) {
                                setSelectedDate(e.target.value);
                                setShowDatePicker(false);
                              }
                            }}
                            className="h-8 px-2.5 rounded-xl border border-slate-200 bg-white text-xs font-mono text-slate-700"
                          />
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>

                  {/* Expandable Category Picker */}
                  <AnimatePresence>
                    {showCategoryPicker && (
                      <motion.div
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: 'auto' }}
                        exit={{ opacity: 0, height: 0 }}
                        transition={{ duration: 0.16 }}
                        className="overflow-hidden"
                      >
                        <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/80 flex flex-wrap gap-1.5">
                          {QUICK_CATEGORIES.map((cat) => (
                            <button
                              key={cat}
                              type="button"
                              onClick={() => {
                                setCategory((prev) => (prev === cat ? '' : cat));
                                setShowCategoryPicker(false);
                              }}
                              className={`min-h-[36px] px-3 py-1.5 rounded-xl border text-xs font-semibold transition-all ${
                                category === cat
                                  ? 'border-brand bg-white text-brand shadow-xs'
                                  : 'border-slate-200 bg-white text-slate-600'
                              }`}
                            >
                              {cat}
                            </button>
                          ))}
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>

                  {/* Expandable Fund & Account Picker */}
                  <AnimatePresence>
                    {showBucketPicker && showBucketChip && (
                      <motion.div
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: 'auto' }}
                        exit={{ opacity: 0, height: 0 }}
                        transition={{ duration: 0.16 }}
                        className="overflow-hidden"
                      >
                        <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/80 space-y-2">
                          {writableFunds.length > 1 && (
                            <div className="flex flex-wrap gap-1.5">
                              {writableFunds.map((f) => (
                                <button
                                  key={f.id}
                                  type="button"
                                  onClick={() => {
                                    setSelectedFundId(f.id);
                                    if (accounts.length <= 1) setShowBucketPicker(false);
                                  }}
                                  className={`min-h-[36px] px-3 rounded-xl border text-xs font-semibold ${
                                    effectiveFundId === f.id
                                      ? 'border-brand bg-white text-brand shadow-xs'
                                      : 'border-slate-200 bg-white text-slate-600'
                                  }`}
                                >
                                  {f.name}
                                </button>
                              ))}
                            </div>
                          )}
                          {accounts.length > 1 && (
                            <div className="flex flex-wrap gap-1.5">
                              {accounts.map((a) => (
                                <button
                                  key={a.id}
                                  type="button"
                                  onClick={() => {
                                    setSelectedAccountId(a.id);
                                    setShowBucketPicker(false);
                                  }}
                                  className={`min-h-[36px] px-3 rounded-xl border text-xs font-semibold ${
                                    effectiveAccountId === a.id
                                      ? 'border-brand bg-white text-brand shadow-xs'
                                      : 'border-slate-200 bg-white text-slate-600'
                                  }`}
                                >
                                  {a.name}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              ) : isPersonal ? (
                <div className="space-y-2 pt-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setShowDatePicker((v) => !v)}
                      className={`px-3 py-2 rounded-full border text-xs font-semibold inline-flex items-center gap-1.5 transition-all ${
                        showDatePicker
                          ? 'border-emerald-500 bg-emerald-50 text-emerald-700'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <Calendar className="w-3.5 h-3.5 text-slate-500" />
                      <span>{dateLabel}</span>
                      <ChevronDown className={`w-3.5 h-3.5 text-slate-400 transition-transform ${showDatePicker ? 'rotate-180' : ''}`} />
                    </button>
                  </div>
                  <AnimatePresence>
                    {showDatePicker && (
                      <motion.div
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: 'auto' }}
                        exit={{ opacity: 0, height: 0 }}
                        transition={{ duration: 0.16 }}
                        className="overflow-hidden"
                      >
                        <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/80 flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedDate(getLocalTodayIso());
                              setShowDatePicker(false);
                            }}
                            className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-100"
                          >
                            {lang === 'vi' ? 'Hôm nay' : 'Today'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedDate(getLocalTodayIso(-1));
                              setShowDatePicker(false);
                            }}
                            className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-100"
                          >
                            {lang === 'vi' ? 'Hôm qua' : 'Yesterday'}
                          </button>
                          <input
                            type="date"
                            value={selectedDate}
                            onChange={(e) => {
                              if (e.target.value) {
                                setSelectedDate(e.target.value);
                                setShowDatePicker(false);
                              }
                            }}
                            className="h-8 px-2.5 rounded-xl border border-slate-200 bg-white text-xs font-mono text-slate-700"
                          />
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              ) : (
                <div className="space-y-2 pt-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setShowDatePicker(false);
                        setShowPayerPicker((v) => !v);
                      }}
                      className={`flex-1 min-w-[160px] px-3 py-2.5 rounded-xl border text-left flex items-center justify-between gap-2 transition-all ${
                        showPayerPicker
                          ? 'border-emerald-500 bg-emerald-50/50 ring-2 ring-emerald-500/15'
                          : 'border-slate-200 bg-slate-50/70 hover:bg-slate-100/70'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-[11px] font-medium text-slate-500">
                          {isOrg
                            ? lang === 'vi'
                              ? 'Nguồn tiền / Người nộp'
                              : 'Source / Contributor'
                            : lang === 'vi'
                              ? 'Thành viên nộp quỹ'
                              : 'Contributor'}
                        </div>
                        <div className="text-xs font-semibold text-slate-900 truncate mt-0.5">
                          {contribLabel}
                        </div>
                      </div>
                      <ChevronDown
                        className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform duration-150 ${
                          showPayerPicker ? 'rotate-180 text-emerald-600' : ''
                        }`}
                      />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowPayerPicker(false);
                        setShowDatePicker((v) => !v);
                      }}
                      className={`min-h-[42px] px-3 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 transition-all ${
                        showDatePicker
                          ? 'border-emerald-500 bg-emerald-50 text-emerald-700'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <Calendar className="w-3.5 h-3.5 text-slate-500" />
                      <span>{dateLabel}</span>
                    </button>
                  </div>

                  <AnimatePresence>
                    {showDatePicker && (
                      <motion.div
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: 'auto' }}
                        exit={{ opacity: 0, height: 0 }}
                        transition={{ duration: 0.16 }}
                        className="overflow-hidden"
                      >
                        <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/80 flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedDate(getLocalTodayIso());
                              setShowDatePicker(false);
                            }}
                            className="min-h-[36px] px-3 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-100"
                          >
                            {lang === 'vi' ? 'Hôm nay' : 'Today'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedDate(getLocalTodayIso(-1));
                              setShowDatePicker(false);
                            }}
                            className="min-h-[36px] px-3 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-100"
                          >
                            {lang === 'vi' ? 'Hôm qua' : 'Yesterday'}
                          </button>
                          <input
                            type="date"
                            value={selectedDate}
                            onChange={(e) => {
                              if (e.target.value) {
                                setSelectedDate(e.target.value);
                                setShowDatePicker(false);
                              }
                            }}
                            className="h-9 px-2.5 rounded-xl border border-slate-200 bg-white text-xs font-mono text-slate-700"
                          />
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>

                  <AnimatePresence>
                    {showPayerPicker && (
                      <motion.div
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: 'auto' }}
                        exit={{ opacity: 0, height: 0 }}
                        transition={{ duration: 0.16 }}
                        className="overflow-hidden"
                      >
                        <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/80 flex flex-wrap gap-1.5">
                          {isOrg && (
                            <button
                              type="button"
                              onClick={() => {
                                setContribMemberId(SYSTEM_POOL_ID);
                                setShowPayerPicker(false);
                              }}
                              className={`px-3 py-1.5 rounded-xl border text-xs font-semibold transition-all ${
                                contribMemberId === SYSTEM_POOL_ID
                                  ? 'border-emerald-500 bg-white text-emerald-700 shadow-xs'
                                  : 'border-slate-200 bg-white text-slate-600'
                              }`}
                            >
                              {lang === 'vi' ? 'Ngân sách / Doanh thu tổ chức' : 'Org Budget / Revenue'}
                            </button>
                          )}
                          {activeMembers.map((m) => (
                            <button
                              key={m.id}
                              type="button"
                              onClick={() => {
                                setContribMemberId(m.id);
                                setShowPayerPicker(false);
                              }}
                              className={`px-3 py-1.5 rounded-xl border text-xs font-semibold transition-all ${
                                contribMemberId === m.id
                                  ? 'border-emerald-500 bg-white text-emerald-700 shadow-xs'
                                  : 'border-slate-200 bg-white text-slate-600'
                              }`}
                            >
                              {m.display_name}
                            </button>
                          ))}
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              )}

              {error && (
                <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 font-medium">
                  {error}
                </div>
              )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* LIVE VOICE STATUS / ERROR STRIP (Always visible even when sheet is collapsed) */}
          <AnimatePresence>
            {(listening || voiceError) && (
              <motion.div
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.16 }}
                className="overflow-hidden border-b border-slate-200/80"
              >
                {listening ? (
                  <div className="px-3.5 py-2 bg-rose-50/90 text-rose-800 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="flex items-end gap-0.5 h-3.5 shrink-0" aria-hidden="true">
                        <span className="w-0.5 h-2 rounded-full bg-rose-500 animate-bounce [animation-delay:0ms]" />
                        <span className="w-0.5 h-3.5 rounded-full bg-rose-600 animate-bounce [animation-delay:120ms]" />
                        <span className="w-0.5 h-2.5 rounded-full bg-rose-500 animate-bounce [animation-delay:240ms]" />
                      </span>
                      <span className="text-xs font-semibold truncate">
                        {voiceInterim
                          ? `"${voiceInterim}"`
                          : voiceState === 'starting'
                            ? lang === 'vi'
                              ? 'Đang bật micro...'
                              : 'Starting microphone...'
                            : lang === 'vi'
                              ? 'Đang nghe... hãy nói VD: "50 nghìn trà đá"'
                              : 'Listening... say e.g. "50k coffee"'}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={handleToggleVoice}
                      className="px-2 py-0.5 rounded-lg bg-rose-600 text-white text-[11px] font-semibold shrink-0 hover:bg-rose-700"
                    >
                      {lang === 'vi' ? 'Dừng' : 'Stop'}
                    </button>
                  </div>
                ) : (
                  <div className="px-3.5 py-2 bg-amber-50/95 text-amber-900 flex items-center justify-between gap-2">
                    <span className="text-xs font-medium leading-snug">{voiceError}</span>
                    <button
                      type="button"
                      onClick={() => setVoiceError('')}
                      aria-label={lang === 'vi' ? 'Đóng thông báo' : 'Dismiss'}
                      className="w-6 h-6 rounded-lg hover:bg-amber-200/60 flex items-center justify-center shrink-0 text-amber-800"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </motion.div>
            )}
          </AnimatePresence>

          {/* PERSISTENT SINGLE INPUT BAR (Never unmounts -> Zero cursor/keyboard focus loss) */}
          <div
            className={`px-3 py-2.5 flex items-center gap-2 ${
              txType === 'CONTRIBUTION'
                ? 'bg-gradient-to-r from-emerald-50/75 via-white to-white'
                : isPersonal
                  ? 'bg-gradient-to-r from-violet-50/70 via-white to-white'
                  : isOrg
                    ? 'bg-gradient-to-r from-amber-50/65 via-white to-white'
                    : 'bg-gradient-to-r from-sky-50/75 via-white to-white'
            }`}
          >
            <button
              type="button"
              onClick={handleToggleVoice}
              aria-label={lang === 'vi' ? 'Nhập bằng giọng nói' : 'Voice input'}
              title={
                listening
                  ? lang === 'vi'
                    ? 'Đang nghe... bấm để dừng'
                    : 'Listening... tap to stop'
                  : lang === 'vi'
                    ? 'Nói nhanh (VD: 50 nghìn trà đá)'
                    : 'Voice input'
              }
              className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 transition-all ${
                listening
                  ? 'bg-rose-500 text-white animate-pulse shadow-sm shadow-rose-500/30'
                  : txType === 'CONTRIBUTION'
                    ? 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs'
                    : 'bg-brand hover:bg-brand-hover text-white shadow-xs'
              }`}
            >
              {listening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
            </button>
            <input
              type="text"
              spellCheck={false}
              value={smartInput}
              onFocus={() => {
                setInputFocused(true);
                scheduleViewportSync();
              }}
              onBlur={() => {
                setInputFocused(false);
                scheduleViewportSync();
              }}
              onChange={(e) => {
                const val = e.target.value;
                handleSmartInputChange(val);
                if (val.trim().length > 0 && !open) {
                  onOpenChange(true);
                }
              }}
              placeholder={
                listening
                  ? lang === 'vi'
                    ? 'Đang nghe... hãy nói VD: "50 nghìn trà đá"'
                    : 'Listening...'
                  : txType === 'CONTRIBUTION'
                    ? isPersonal
                      ? lang === 'vi'
                        ? 'VD: 15tr lương tháng, 2tr thưởng...'
                        : 'e.g. 2000 salary, 200 bonus...'
                      : isOrg
                        ? lang === 'vi'
                          ? 'VD: 50tr nạp ngân sách quý...'
                          : 'e.g. 50m budget top-up...'
                        : lang === 'vi'
                          ? 'VD: 500k đóng quỹ tháng...'
                          : 'e.g. 500k monthly fund...'
                    : lang === 'vi'
                      ? 'Gõ nhanh: 50k trà đá, 1tr2...'
                      : 'Quick type: 50k coffee...'
              }
              className="flex-1 min-w-0 bg-transparent text-sm font-semibold text-slate-950 placeholder:text-slate-600 placeholder:font-medium focus:outline-none"
            />
            {numericAmount > 0 && (
              <span
                className={`px-2 sm:px-2.5 py-1 max-w-[108px] sm:max-w-none truncate rounded-xl border text-xs font-semibold font-mono whitespace-nowrap shrink-0 ${
                  txType === 'CONTRIBUTION'
                    ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                    : 'bg-rose-50 border-rose-300 text-rose-700'
                }`}
              >
                {formatCurrency(numericAmount, workspace.base_currency)}
              </span>
            )}
            {numericAmount > 0 ? (
              <button
                type="submit"
                disabled={submitting}
                className={`h-10 px-3.5 rounded-xl text-white text-xs font-bold shrink-0 shadow-xs disabled:opacity-50 transition-colors ${
                  txType === 'CONTRIBUTION'
                    ? 'bg-emerald-700 hover:bg-emerald-800'
                    : 'bg-brand hover:bg-brand-hover'
                }`}
              >
                {submitting ? '...' : lang === 'vi' ? 'Lưu' : 'Save'}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onOpenChange(!open)}
                aria-label={open ? (lang === 'vi' ? 'Thu gọn' : 'Hide') : lang === 'vi' ? 'Tùy chọn' : 'Options'}
                title={open ? (lang === 'vi' ? 'Thu gọn' : 'Hide') : lang === 'vi' ? 'Tùy chọn' : 'Options'}
                className={`w-10 h-10 rounded-xl border shrink-0 inline-flex items-center justify-center transition-colors ${
                  open
                    ? 'bg-slate-100 hover:bg-slate-200 border-slate-200 text-slate-600'
                    : 'bg-sky-50 hover:bg-sky-100 border-sky-300 text-brand'
                }`}
              >
                {open ? (
                  <ChevronDown className="w-4 h-4" />
                ) : (
                  <SlidersHorizontal className="w-4 h-4" />
                )}
              </button>
            )}
          </div>
        </div>
      </form>
    </>
  );
};
