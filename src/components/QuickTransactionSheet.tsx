import React, { useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Calendar,
  Check,
  ChevronDown,
  Maximize2,
  Mic,
  MicOff,
  QrCode,
  RotateCcw,
  Sparkles,
  Tag,
  Users,
  Wallet,
  WifiOff,
  X,
} from 'lucide-react';
import {
  Cycle,
  Fund,
  Lang,
  LedgerTransaction,
  OfflineQueuedTx,
  PaymentAccount,
  SYSTEM_POOL_ID,
  TxType,
  Workspace,
  WorkspaceMember,
} from '../types/ledger.ts';
import { calculateSplits, formatCurrency, generateId } from '../core/ledgerMath.ts';
import { enqueueOfflineTx } from '../core/offlineDb.ts';
import { postLedgerTransaction } from '../services/ledgerService.ts';
import { useOnlineStatus } from '../hooks/usePWAInstall.ts';
import { QrScannerModal } from './QrScannerModal.tsx';

export interface TransactionDraft {
  txType?: TxType;
  title?: string;
  originalAmount?: number;
  payerMemberId?: string;
  selectedSplitMemberIds?: string[];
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
  accounts: PaymentAccount[];
  recentTransactions?: LedgerTransaction[];
  lang: Lang;
  simulatedOffline: boolean;
  onSuccess: (msg: string) => void;
  onOfflineQueued: () => void;
}

const QUICK_AMOUNTS = [20000, 50000, 100000, 200000, 500000];
const QUICK_TITLES_EXPENSE = ['Trà đá', 'Cà phê', 'Ăn trưa', 'Ăn nhậu', 'Mua đồ'];
const QUICK_TITLES_CONTRIB = ['Đóng quỹ tháng', 'Nộp bổ sung', 'Quyết toán quỹ'];

function parseAmountToken(rawToken: string): number | null {
  const s = rawToken.trim().toLowerCase().replace(/\s*(?:đồng|đ)$/, '');

  // Case 1: 1tr5 / 1m5 / 2tr25
  const trSplit = s.match(/^(\d+)\s*(?:tr|triệu|m)\s*(\d+)$/);
  if (trSplit) {
    const major = parseInt(trSplit[1], 10);
    const minorStr = trSplit[2];
    const minor = parseInt(minorStr, 10) * Math.pow(10, Math.max(0, 6 - minorStr.length));
    return major * 1_000_000 + minor;
  }

  // Case 2: Number with unit (50k, 1.5tr, 2,5m, 500ng, ...)
  const unitMatch = s.match(/^(\d+(?:[.,]\d+)?)\s*(k|ng|nghìn|ngàn|tr|triệu|m|củ)$/);
  if (unitMatch) {
    const numStr = unitMatch[1];
    const unit = unitMatch[2];
    const mult = unit === 'tr' || unit === 'triệu' || unit === 'm' || unit === 'củ' ? 1_000_000 : 1_000;
    // If formatted like 50.000k (unlikely) or 1.5tr
    const normalized = /^\d{1,3}(?:[.,]\d{3})+$/.test(numStr)
      ? parseInt(numStr.replace(/[.,]/g, ''), 10)
      : parseFloat(numStr.replace(',', '.'));
    return Math.round(normalized * mult);
  }

  // Case 3: Bare number >= 1000 (e.g. 50000, 50.000, 1.200.000)
  if (/^\d{1,3}(?:[.,]\d{3})+$/.test(s) || /^\d{4,}$/.test(s)) {
    const val = parseInt(s.replace(/[.,]/g, ''), 10);
    return val >= 1000 ? val : null;
  }

  return null;
}

export function parseQuickEntry(input: string): { amount: number | null; title: string } {
  const trimmed = input.trim();
  if (!trimmed) return { amount: null, title: '' };

  // Try matching amount token at start or end of string
  const tokenPattern =
    '(?:\\d+\\s*(?:tr|triệu|m)\\s*\\d+(?:\\s*(?:đồng|đ))?|\\d+(?:[.,]\\d+)?\\s*(?:k|ng|nghìn|ngàn|tr|triệu|m|củ)(?:\\s*(?:đồng|đ))?|\\d{1,3}(?:[.,]\\d{3})+(?:\\s*(?:đồng|đ))?|\\d{4,}(?:\\s*(?:đồng|đ))?)';

  const startRegex = new RegExp(`^(${tokenPattern})(?:\\s+(.*))?$`, 'i');
  const startMatch = trimmed.match(startRegex);
  if (startMatch) {
    const amt = parseAmountToken(startMatch[1]);
    if (amt !== null) {
      return { amount: amt, title: (startMatch[2] || '').trim() };
    }
  }

  const endRegex = new RegExp(`^(.*?)\\s+(${tokenPattern})$`, 'i');
  const endMatch = trimmed.match(endRegex);
  if (endMatch) {
    const amt = parseAmountToken(endMatch[2]);
    if (amt !== null) {
      return { amount: amt, title: (endMatch[1] || '').trim() };
    }
  }

  return { amount: null, title: trimmed };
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
  accounts,
  recentTransactions = [],
  lang,
  simulatedOffline,
  onSuccess,
  onOfflineQueued,
}) => {
  const browserOnline = useOnlineStatus();
  const isOffline = !browserOnline || simulatedOffline;

  const activeMembers = useMemo(() => members.filter((m) => m.status === 'ACTIVE'), [members]);

  const [txType, setTxType] = useState<'EXPENSE' | 'CONTRIBUTION'>('EXPENSE');
  const [smartInput, setSmartInput] = useState<string>('');
  const [amountInput, setAmountInput] = useState<string>('');
  const [title, setTitle] = useState<string>('');
  const [payerId, setPayerId] = useState<string>(
    workspace.mode === 'PERSONAL' ? (actorMember?.id || activeMembers[0]?.id || SYSTEM_POOL_ID) : SYSTEM_POOL_ID,
  );
  const [contribMemberId, setContribMemberId] = useState<string>(
    actorMember?.id || activeMembers[0]?.id || '',
  );
  const [selectedSplitIds, setSelectedSplitIds] = useState<string[]>(() =>
    activeMembers.map((m) => m.id),
  );
  const [showPayerPicker, setShowPayerPicker] = useState(false);
  const [showSplitPicker, setShowSplitPicker] = useState(false);
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [showCategoryPicker, setShowCategoryPicker] = useState(false);
  const [selectedDate, setSelectedDate] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [category, setCategory] = useState<string>('Ăn uống');
  const [reusedTxId, setReusedTxId] = useState<string>('');
  const [listening, setListening] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);
  const recognitionRef = useRef<{ stop: () => void } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const handleToggleVoice = () => {
    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }

    type SpeechRecognitionCtor = new () => {
      lang: string;
      interimResults: boolean;
      maxAlternatives: number;
      onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
      onerror: (() => void) | null;
      onend: (() => void) | null;
      start: () => void;
      stop: () => void;
    };

    const win = window as unknown as {
      SpeechRecognition?: SpeechRecognitionCtor;
      webkitSpeechRecognition?: SpeechRecognitionCtor;
    };
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;

    if (!SpeechRec) {
      setError(
        lang === 'vi'
          ? 'Trình duyệt trên thiết bị này chưa hỗ trợ nhập giọng nói.'
          : 'Voice input is not supported on this browser.',
      );
      if (!open) onOpenChange(true);
      return;
    }

    try {
      const rec = new SpeechRec();
      rec.lang = lang === 'vi' ? 'vi-VN' : 'en-US';
      rec.interimResults = false;
      rec.maxAlternatives = 1;

      rec.onresult = (event) => {
        const transcript = event.results?.[0]?.[0]?.transcript?.trim() || '';
        if (transcript) {
          handleSmartInputChange(transcript);
          if (!open) onOpenChange(true);
        }
      };
      rec.onerror = () => {
        setListening(false);
      };
      rec.onend = () => {
        setListening(false);
        recognitionRef.current = null;
      };

      recognitionRef.current = rec;
      setListening(true);
      setError('');
      rec.start();
    } catch {
      setListening(false);
    }
  };

  const QUICK_CATEGORIES = ['Ăn uống', 'Di chuyển', 'Mua sắm', 'Giải trí', 'Sinh hoạt', 'Khác'];

  const dateLabel = useMemo(() => {
    const today = new Date().toISOString().slice(0, 10);
    const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    if (selectedDate === today) return lang === 'vi' ? 'Hôm nay' : 'Today';
    if (selectedDate === yesterday) return lang === 'vi' ? 'Hôm qua' : 'Yesterday';
    const parts = selectedDate.split('-');
    return parts.length === 3 ? `${parts[2]}/${parts[1]}` : selectedDate;
  }, [selectedDate, lang]);

  const splitSummaryText = useMemo(() => {
    const selected = activeMembers.filter((m) => selectedSplitIds.includes(m.id));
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
      if (list.length >= 6) break;
    }
    return list;
  }, [recentTransactions]);

  const payerLabel = useMemo(() => {
    if (payerId === SYSTEM_POOL_ID) return lang === 'vi' ? 'Quỹ chung' : 'Shared Pool';
    const m = activeMembers.find((x) => x.id === payerId);
    if (!m) return lang === 'vi' ? 'Quỹ chung' : 'Shared Pool';
    return m.id === actorMember?.id ? `${m.display_name} (Tôi)` : m.display_name;
  }, [payerId, activeMembers, actorMember, lang]);

  const contribLabel = useMemo(() => {
    const m = activeMembers.find((x) => x.id === contribMemberId);
    return m?.display_name || (lang === 'vi' ? 'Chọn thành viên' : 'Select member');
  }, [contribMemberId, activeMembers, lang]);

  const handleSmartInputChange = (val: string) => {
    setSmartInput(val);
    setReusedTxId('');
    const parsed = parseQuickEntry(val);
    if (parsed.amount !== null) {
      setAmountInput(String(parsed.amount));
    } else if (!val.trim()) {
      setAmountInput('');
    }
    setTitle(parsed.title);
    setError('');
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
    const digits = amountInput.replace(/[^\d]/g, '');
    return digits ? parseInt(digits, 10) : 0;
  }, [amountInput]);

  const formattedAmountDisplay = useMemo(() => {
    if (!numericAmount) return '';
    return new Intl.NumberFormat('vi-VN').format(numericAmount);
  }, [numericAmount]);

  const effectivePayerId = txType === 'CONTRIBUTION'
    ? (contribMemberId || actorMember?.id || activeMembers[0]?.id || SYSTEM_POOL_ID)
    : payerId;

  const perPersonShare = useMemo(() => {
    if (txType !== 'EXPENSE' || numericAmount <= 0 || selectedSplitIds.length === 0) return 0;
    return Math.round(numericAmount / selectedSplitIds.length);
  }, [txType, numericAmount, selectedSplitIds.length]);

  const handleAmountChange = (val: string) => {
    const digits = val.replace(/[^\d]/g, '');
    setAmountInput(digits);
    setError('');
  };

  const toggleSplitMember = (id: string) => {
    setSelectedSplitIds((prev) => {
      if (prev.includes(id)) {
        if (prev.length === 1) return prev; // Keep at least 1 member
        return prev.filter((x) => x !== id);
      }
      return [...prev, id];
    });
  };

  const handleExpand = () => {
    onExpandToFull({
      txType,
      title: title.trim(),
      originalAmount: numericAmount,
      payerMemberId: effectivePayerId,
      selectedSplitMemberIds: txType === 'EXPENSE' ? selectedSplitIds : undefined,
    });
  };

  const handleQuickSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cycle) {
      setError(lang === 'vi' ? 'Chưa có chu kỳ mở.' : 'No open cycle.');
      return;
    }
    if (numericAmount <= 0) {
      setError(lang === 'vi' ? 'Vui lòng nhập số tiền lớn hơn 0.' : 'Enter an amount > 0.');
      return;
    }

    const finalTitle =
      title.trim() ||
      (txType === 'CONTRIBUTION'
        ? lang === 'vi'
          ? 'Đóng quỹ'
          : 'Contribution'
        : lang === 'vi'
          ? 'Chi tiêu nhanh'
          : 'Quick expense');

    const defaultFundId = funds[0]?.id || '';
    const defaultAccountId = accounts[0]?.id || '';

    const splitResult =
      txType === 'EXPENSE'
        ? calculateSplits({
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

    const finalNotes = txType === 'EXPENSE' && category ? `[${category}]` : '';
    const todayIsoDate = new Date().toISOString().slice(0, 10);
    const occurredAtIso =
      selectedDate === todayIsoDate ? new Date().toISOString() : `${selectedDate}T12:00:00.000Z`;

    setSubmitting(true);
    setError('');

    try {
      if (isOffline) {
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
          split_mode: txType === 'EXPENSE' ? 'EQUAL' : 'NONE',
          splits,
          e_invoice_tax_code: '',
          e_invoice_number: '',
          receipt_filename: '',
          occurred_at: occurredAtIso,
          queued_at: new Date().toISOString(),
        };
        await enqueueOfflineTx(queued);
        onOfflineQueued();
        onSuccess(lang === 'vi' ? 'Đã lưu nháp ngoại tuyến.' : 'Saved offline draft.');
        resetAndClose();
        return;
      }

      if (!actorMember) {
        throw new Error(lang === 'vi' ? 'Không xác định được thành viên thao tác.' : 'Actor member not found.');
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
        splitMode: txType === 'EXPENSE' ? 'EQUAL' : 'NONE',
        splits,
        occurredAt: occurredAtIso,
      });

      onSuccess(
        txType === 'CONTRIBUTION'
          ? lang === 'vi'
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
    onOpenChange(false);
  }

  const quickTitles = txType === 'CONTRIBUTION' ? QUICK_TITLES_CONTRIB : QUICK_TITLES_EXPENSE;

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
            transition={{ duration: 0.16 }}
            onClick={() => onOpenChange(false)}
            className="lg:hidden fixed inset-0 z-40 bg-slate-950/40 backdrop-blur-xs"
          />
        )}
      </AnimatePresence>

      {/* UNIFIED PERSISTENT INPUT BAR + SLIDE-UP OPTIONS DRAWER (Zero Focus Loss) */}
      <form
        onSubmit={handleQuickSubmit}
        className={`lg:hidden fixed inset-x-3 z-50 transition-all ${
          open
            ? 'bottom-[calc(0.75rem+env(safe-area-inset-bottom))]'
            : 'bottom-[calc(5.25rem+env(safe-area-inset-bottom))]'
        }`}
      >
        <div
          className={`bg-white backdrop-blur-md rounded-2xl border-2 overflow-hidden flex flex-col transition-shadow ${
            txType === 'CONTRIBUTION'
              ? 'border-emerald-500/80 shadow-[0_12px_32px_-6px_rgba(16,185,129,0.3)] ring-4 ring-emerald-500/10'
              : 'border-brand/80 shadow-[0_12px_32px_-6px_rgba(0,128,238,0.3)] ring-4 ring-brand/10'
          }`}
        >
          {/* SLIDE-UP OPTIONS DRAWER (appears smoothly above the persistent input when typing) */}
          <AnimatePresence>
            {open && (
              <motion.div
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
                className="overflow-hidden border-b border-slate-100"
              >
                {/* Top Controls: Chi tiêu / Thu quỹ + Chi tiết + Close */}
                <div className="px-3.5 pt-3 pb-2.5 border-b border-slate-100 flex items-center justify-between gap-2">
                  <div className="flex bg-slate-100 p-1 rounded-xl gap-1">
                    <button
                      type="button"
                      onClick={() => setTxType('EXPENSE')}
                      className={`px-2.5 py-1 rounded-lg text-xs font-bold inline-flex items-center gap-1 transition-all ${
                        txType === 'EXPENSE'
                          ? 'bg-white text-rose-600 shadow-xs'
                          : 'text-slate-500 hover:text-slate-700'
                      }`}
                    >
                      <ArrowUpRight className="w-3.5 h-3.5" />
                      <span>{lang === 'vi' ? 'Chi tiêu' : 'Expense'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setTxType('CONTRIBUTION')}
                      className={`px-2.5 py-1 rounded-lg text-xs font-bold inline-flex items-center gap-1 transition-all ${
                        txType === 'CONTRIBUTION'
                          ? 'bg-white text-emerald-600 shadow-xs'
                          : 'text-slate-500 hover:text-slate-700'
                      }`}
                    >
                      <ArrowDownLeft className="w-3.5 h-3.5" />
                      <span>{lang === 'vi' ? 'Thu quỹ' : 'Contribute'}</span>
                    </button>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleExpand}
                      className="px-2.5 py-1.5 rounded-xl bg-sky-50 hover:bg-sky-100 text-brand text-xs font-semibold inline-flex items-center gap-1 transition-colors"
                    >
                      <Maximize2 className="w-3.5 h-3.5" />
                      <span>{lang === 'vi' ? 'Chi tiết' : 'Details'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenChange(false)}
                      className="w-7 h-7 rounded-full bg-slate-100 flex items-center justify-center text-slate-500"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Scrollable Options Body */}
                <div className="max-h-[55vh] overflow-y-auto px-3.5 py-3 space-y-3">
                  {isOffline && (
                    <div className="px-3 py-2 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-xs font-medium flex items-center gap-2">
                      <WifiOff className="w-4 h-4 shrink-0" />
                      <span>{lang === 'vi' ? 'Đang ngoại tuyến — xếp hàng đợi.' : 'Offline — queued.'}</span>
                    </div>
                  )}

                  {/* Reuse Previous Entry Strip */}
                  {reusableTxs.length > 0 && (
                    <div className="space-y-1">
                      <div className="text-[11px] font-semibold text-slate-500 flex items-center gap-1">
                        <RotateCcw className="w-3 h-3" />
                        <span>{lang === 'vi' ? 'Dùng lại lần ghi gần đây' : 'Reuse recent'}</span>
                      </div>
                      <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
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
                              className={`px-2.5 py-1 rounded-xl border text-xs whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 transition-all ${
                                active
                                  ? 'border-brand bg-sky-50 text-brand font-bold shadow-xs'
                                  : 'border-slate-200 bg-slate-50/80 text-slate-700 hover:bg-slate-100'
                              }`}
                            >
                              <span className="max-w-[100px] truncate font-medium">{tx.title}</span>
                              <span className={`font-mono text-[11px] font-bold ${tx.tx_type === 'CONTRIBUTION' ? 'text-emerald-600' : 'text-slate-500'}`}>
                                {amtLabel}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Quick Amount + Title Chips */}
                  <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                    {QUICK_AMOUNTS.map((amt) => (
                      <button
                        key={amt}
                        type="button"
                        onClick={() => {
                          setAmountInput(String(amt));
                          setSmartInput(`${formatCompactAmt(amt)} ${title}`.trim());
                          setError('');
                        }}
                        className={`px-2.5 py-1 rounded-lg border text-xs font-mono font-semibold whitespace-nowrap shrink-0 transition-colors ${
                          numericAmount === amt
                            ? 'border-brand bg-sky-50 text-brand'
                            : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        {amt >= 1000000 ? `${amt / 1000000}tr` : `${amt / 1000}k`}
                      </button>
                    ))}
                    <span className="text-slate-300 px-0.5">|</span>
                    {quickTitles.map((qt) => (
                      <button
                        key={qt}
                        type="button"
                        onClick={() => {
                          setTitle(qt);
                          setSmartInput(numericAmount > 0 ? `${formatCompactAmt(numericAmount)} ${qt}` : qt);
                        }}
                        className={`px-2.5 py-1 rounded-full border text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                          title === qt
                            ? 'border-brand bg-sky-50 text-brand font-semibold'
                            : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                        }`}
                      >
                        {qt}
                      </button>
                    ))}
                  </div>

              {/* Collapsible Mockup-Style Controls: Chia cho (full width) + Quỹ trả / Hôm nay / Danh mục pills */}
              {txType === 'EXPENSE' ? (
                <div className="space-y-2.5 pt-1">
                  {workspace.mode !== 'PERSONAL' && (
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
                                    ~{formatCurrency(perPersonShare, workspace.base_currency)}/người
                                  </span>
                                )}
                              </div>
                              <div className="flex flex-wrap gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setSelectedSplitIds(activeMembers.map((m) => m.id))}
                                  className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-colors ${
                                    selectedSplitIds.length === activeMembers.length
                                      ? 'border-slate-800 bg-slate-800 text-white'
                                      : 'border-slate-200 bg-white text-slate-600'
                                  }`}
                                >
                                  {lang === 'vi' ? 'Tất cả' : 'All'}
                                </button>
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

                  {/* Compact Pill Row: [Quỹ trả v] [Hôm nay v] [Ăn uống v] */}
                  <div className="flex flex-wrap items-center gap-2">
                    {workspace.mode !== 'PERSONAL' && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowSplitPicker(false);
                          setShowDatePicker(false);
                          setShowCategoryPicker(false);
                          setShowPayerPicker((v) => !v);
                        }}
                        className={`px-3 py-2 rounded-full border text-xs font-semibold inline-flex items-center gap-1.5 transition-all ${
                          showPayerPicker
                            ? 'border-brand bg-sky-50 text-brand'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <Wallet className="w-3.5 h-3.5 text-slate-500" />
                        <span>{payerId === SYSTEM_POOL_ID ? (lang === 'vi' ? 'Quỹ trả' : 'Pool') : payerLabel}</span>
                        <ChevronDown className={`w-3.5 h-3.5 text-slate-400 transition-transform ${showPayerPicker ? 'rotate-180' : ''}`} />
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        setShowSplitPicker(false);
                        setShowPayerPicker(false);
                        setShowCategoryPicker(false);
                        setShowDatePicker((v) => !v);
                      }}
                      className={`px-3 py-2 rounded-full border text-xs font-semibold inline-flex items-center gap-1.5 transition-all ${
                        showDatePicker
                          ? 'border-brand bg-sky-50 text-brand'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <Calendar className="w-3.5 h-3.5 text-slate-500" />
                      <span>{dateLabel}</span>
                      <ChevronDown className={`w-3.5 h-3.5 text-slate-400 transition-transform ${showDatePicker ? 'rotate-180' : ''}`} />
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setShowSplitPicker(false);
                        setShowPayerPicker(false);
                        setShowDatePicker(false);
                        setShowCategoryPicker((v) => !v);
                      }}
                      className={`px-3 py-2 rounded-full border text-xs font-semibold inline-flex items-center gap-1.5 transition-all ${
                        showCategoryPicker
                          ? 'border-brand bg-sky-50 text-brand'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <Tag className="w-3.5 h-3.5 text-slate-500" />
                      <span>{category}</span>
                      <ChevronDown className={`w-3.5 h-3.5 text-slate-400 transition-transform ${showCategoryPicker ? 'rotate-180' : ''}`} />
                    </button>
                  </div>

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
                              setSelectedDate(new Date().toISOString().slice(0, 10));
                              setShowDatePicker(false);
                            }}
                            className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-100"
                          >
                            {lang === 'vi' ? 'Hôm nay' : 'Today'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedDate(new Date(Date.now() - 86400000).toISOString().slice(0, 10));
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
                                setCategory(cat);
                                setShowCategoryPicker(false);
                              }}
                              className={`px-3 py-1.5 rounded-xl border text-xs font-semibold transition-all ${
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
                </div>
              ) : (
                <div className="space-y-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setShowPayerPicker((v) => !v)}
                    className={`w-full px-3 py-2.5 rounded-xl border text-left flex items-center justify-between gap-2 transition-all ${
                      showPayerPicker
                        ? 'border-emerald-500 bg-emerald-50/50 ring-2 ring-emerald-500/15'
                        : 'border-slate-200 bg-slate-50/70 hover:bg-slate-100/70'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-[10px] font-medium text-slate-500">
                        {lang === 'vi' ? 'Thành viên nộp quỹ' : 'Contributor'}
                      </div>
                      <div className="text-xs font-bold text-slate-900 truncate mt-0.5">
                        {contribLabel}
                      </div>
                    </div>
                    <ChevronDown
                      className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform duration-150 ${
                        showPayerPicker ? 'rotate-180 text-emerald-600' : ''
                      }`}
                    />
                  </button>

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

          {/* PERSISTENT SINGLE INPUT BAR (Never unmounts -> Zero cursor/keyboard focus loss) */}
          <div
            className={`px-3 py-2.5 flex items-center gap-2 ${
              txType === 'CONTRIBUTION'
                ? 'bg-gradient-to-r from-emerald-50/75 via-white to-white'
                : 'bg-gradient-to-r from-sky-50/75 via-white to-white'
            }`}
          >
            <span
              className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 shadow-xs ${
                txType === 'CONTRIBUTION' ? 'bg-emerald-600 text-white' : 'bg-brand text-white'
              }`}
            >
              <Sparkles className="w-4 h-4" />
            </span>
            <input
              type="text"
              spellCheck={false}
              value={smartInput}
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
                    ? lang === 'vi'
                      ? 'VD: 500k đóng quỹ tháng...'
                      : 'e.g. 500k monthly fund...'
                    : lang === 'vi'
                      ? 'Gõ nhanh: 50k trà đá, 1tr2...'
                      : 'Quick type: 50k coffee...'
              }
              className="flex-1 min-w-0 bg-transparent text-sm font-semibold text-slate-900 placeholder:text-slate-500 placeholder:font-medium focus:outline-none"
            />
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
              className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 transition-all ${
                listening
                  ? 'bg-rose-500 text-white animate-pulse shadow-sm shadow-rose-500/30'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {listening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => setQrOpen(true)}
              aria-label={lang === 'vi' ? 'Quét mã VietQR' : 'Scan VietQR'}
              title={lang === 'vi' ? 'Quét mã VietQR' : 'Scan VietQR'}
              className="w-8 h-8 rounded-xl bg-slate-100 text-emerald-600 hover:bg-emerald-50 flex items-center justify-center shrink-0 transition-all"
            >
              <QrCode className="w-4 h-4" />
            </button>
            {numericAmount > 0 && (
              <span
                className={`px-2.5 py-1 rounded-xl border text-xs font-extrabold font-mono whitespace-nowrap shrink-0 ${
                  txType === 'CONTRIBUTION'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                    : 'bg-rose-50 border-rose-200 text-rose-600'
                }`}
              >
                {formatCurrency(numericAmount, workspace.base_currency)}
              </span>
            )}
            {numericAmount > 0 ? (
              <button
                type="submit"
                disabled={submitting}
                className={`px-3.5 py-1.5 rounded-xl text-white text-xs font-bold shrink-0 shadow-xs disabled:opacity-50 transition-colors ${
                  txType === 'CONTRIBUTION'
                    ? 'bg-emerald-600 hover:bg-emerald-700'
                    : 'bg-brand hover:bg-brand-hover'
                }`}
              >
                {submitting ? '...' : lang === 'vi' ? 'Lưu' : 'Save'}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onOpenChange(!open)}
                className="px-2.5 py-1.5 rounded-xl bg-sky-100 hover:bg-sky-200 border border-sky-200 text-brand text-[11px] font-bold shrink-0 inline-flex items-center gap-1"
              >
                <span>{open ? (lang === 'vi' ? 'Thu gọn' : 'Hide') : lang === 'vi' ? 'Tùy chọn' : 'Options'}</span>
              </button>
            )}
          </div>
        </div>
      </form>

      <QrScannerModal
        open={qrOpen}
        onClose={() => setQrOpen(false)}
        lang={lang}
        onDecoded={(parsed) => {
          const amtText = parsed.amount > 0 ? `${parsed.amount}` : '';
          const titleText = parsed.purpose || `${parsed.bankName} ${parsed.accountNumber}`.trim();
          const combined = [amtText, titleText].filter(Boolean).join(' ');
          if (combined) {
            handleSmartInputChange(combined);
          }
          if (parsed.amount > 0) setAmountInput(String(parsed.amount));
          if (titleText) setTitle(titleText);
          if (!open) onOpenChange(true);
        }}
      />
    </>
  );
};
