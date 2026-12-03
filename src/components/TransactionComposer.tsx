import React, { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { ChevronDown, Clock, FileCode2, SlidersHorizontal, WifiOff, X } from 'lucide-react';
import {
  Cycle,
  Fund,
  Lang,
  LedgerTransaction,
  OfflineQueuedTx,
  PaymentAccount,
  SplitMode,
  SubGroup,
  SYSTEM_POOL_ID,
  TxType,
  Workspace,
  WorkspaceMember,
} from '../types/ledger.ts';
import {
  calculateSplits,
  computeBaseAmount,
  formatCurrency,
  generateId,
  getLocalTodayIso,
  toLocalDateKey,
} from '../core/ledgerMath.ts';
import { parseVietnameseEInvoiceXml } from '../core/exportEngine.ts';
import { enqueueOfflineTx } from '../core/offlineDb.ts';
import {
  doesTransactionRequireApproval,
  postLedgerTransaction,
  updatePendingTransaction,
} from '../services/ledgerService.ts';
import { useDict } from '../i18n/translations.ts';
import { useOnlineStatus } from '../hooks/usePWAInstall.ts';
import { PlatformBridge } from '../core/platformBridge.ts';
import { loadUserPreferences } from '../core/userPreferences.ts';
import { TransactionDraft, parseQuickEntry } from './QuickTransactionSheet.tsx';
import { AppSelect } from './AppSelect.tsx';

interface TransactionComposerProps {
  open: boolean;
  onClose: () => void;
  workspace: Workspace;
  cycle: Cycle | undefined;
  actorMember: WorkspaceMember | undefined;
  members: WorkspaceMember[];
  subGroups?: SubGroup[];
  funds: Fund[];
  accounts: PaymentAccount[];
  lang: Lang;
  simulatedOffline: boolean;
  initialTxType?: TxType;
  initialDraft?: TransactionDraft | null;
  parentTx?: LedgerTransaction | null;
  counterIntent?: 'reverse' | 'refund';
  editingTx?: LedgerTransaction | null;
  onSuccess: (msg: string) => void;
  onOfflineQueued: () => void;
}

const CURRENCIES = ['VND', 'USD', 'EUR', 'SGD', 'JPY'];

export const TransactionComposer: React.FC<TransactionComposerProps> = ({
  open,
  onClose,
  workspace,
  cycle,
  actorMember,
  members,
  subGroups = [],
  funds,
  accounts,
  lang,
  simulatedOffline,
  initialTxType,
  initialDraft,
  parentTx,
  counterIntent,
  editingTx,
  onSuccess,
  onOfflineQueued,
}) => {
  const t = useDict(lang);
  const browserOnline = useOnlineStatus();
  const isOffline = !browserOnline || simulatedOffline;

  const activeMembers = useMemo(() => members.filter((m) => m.status === 'ACTIVE'), [members]);
  const sourceTx = editingTx || parentTx || null;

  const isPersonal = workspace.mode === 'PERSONAL';
  const isOrg = workspace.mode === 'ORGANIZATION';
  const hasMultipleBuckets = funds.length > 1 || accounts.length > 1;

  const getTxTypeLabel = (type: TxType): string => {
    if (isPersonal) {
      if (type === 'CONTRIBUTION') return lang === 'vi' ? 'Thu nhập / Nạp tiền' : 'Income / Top-up';
      if (type === 'TRANSFER') return lang === 'vi' ? 'Chuyển ví / quỹ' : 'Transfer';
    }
    if (isOrg) {
      if (type === 'CONTRIBUTION') return lang === 'vi' ? 'Thu ngân sách' : 'Budget Inflow';
      if (type === 'EXPENSE') return lang === 'vi' ? 'Chi từ quỹ' : 'Expense';
    }
    return t.txTypes[type];
  };

  // Allowed transaction types by Workspace Mode (Progressive Disclosure)
  const allowedTxTypes: TxType[] = useMemo(() => {
    if (editingTx) return [editingTx.tx_type];
    if (parentTx?.tx_type === 'ADVANCE') return ['SETTLE_ADVANCE'];
    if (parentTx?.tx_type === 'EXPENSE' || parentTx?.tx_type === 'CONTRIBUTION') return ['REFUND'];
    if (parentTx?.tx_type === 'TRANSFER') return ['TRANSFER'];
    if (isPersonal) {
      return hasMultipleBuckets ? ['EXPENSE', 'CONTRIBUTION', 'TRANSFER'] : ['EXPENSE', 'CONTRIBUTION'];
    }
    if (workspace.mode === 'GROUP') return ['EXPENSE', 'CONTRIBUTION', 'REFUND', 'TRANSFER'];
    return ['EXPENSE', 'CONTRIBUTION', 'ADVANCE', 'SETTLE_ADVANCE', 'REFUND', 'TRANSFER'];
  }, [workspace.mode, isPersonal, hasMultipleBuckets, parentTx, editingTx]);

  const [txType, setTxType] = useState<TxType>(
    editingTx
      ? editingTx.tx_type
      : parentTx?.tx_type === 'ADVANCE'
        ? 'SETTLE_ADVANCE'
        : parentTx?.tx_type === 'EXPENSE' || parentTx?.tx_type === 'CONTRIBUTION'
          ? 'REFUND'
          : parentTx?.tx_type === 'TRANSFER'
            ? 'TRANSFER'
            : initialDraft?.txType || initialTxType || 'EXPENSE',
  );
  const [title, setTitle] = useState(
    editingTx
      ? editingTx.title
      : parentTx?.tx_type === 'ADVANCE'
        ? `Hoàn ứng: ${parentTx.title}`
        : parentTx?.tx_type === 'EXPENSE'
          ? counterIntent === 'refund'
            ? `Hoàn tiền: ${parentTx.title}`
            : counterIntent === 'reverse'
              ? `Hoàn tác: ${parentTx.title}`
              : `Hoàn tác / Hoàn tiền: ${parentTx.title}`
          : parentTx?.tx_type === 'CONTRIBUTION'
            ? `Hoàn tác thu quỹ: ${parentTx.title}`
            : parentTx?.tx_type === 'TRANSFER'
              ? `Hoàn tác chuyển quỹ: ${parentTx.title}`
              : initialDraft?.title || '',
  );
  const [notes, setNotes] = useState(editingTx?.notes || '');
  const [quickText, setQuickText] = useState('');
  const userPrefs = useMemo(() => loadUserPreferences(), []);
  const [originalAmount, setOriginalAmount] = useState<number>(
    editingTx ? editingTx.original_amount : parentTx ? parentTx.original_amount : initialDraft?.originalAmount || 0,
  );
  const [originalCurrency, setOriginalCurrency] = useState<string>(
    sourceTx?.original_currency || userPrefs.defaultCurrency || workspace.base_currency || 'VND',
  );
  const [exchangeRate, setExchangeRate] = useState<number>(() => {
    if (sourceTx?.exchange_rate && sourceTx.exchange_rate > 0) return sourceTx.exchange_rate;
    const startCurr = sourceTx?.original_currency || userPrefs.defaultCurrency || workspace.base_currency || 'VND';
    if (startCurr === workspace.base_currency) return 1;
    if (startCurr === 'USD') return 25400;
    if (startCurr === 'EUR') return 27200;
    if (startCurr === 'SGD') return 18900;
    if (startCurr === 'JPY') return 168;
    return 1;
  });
  const [payerMemberId, setPayerMemberId] = useState<string>(
    editingTx
      ? editingTx.payer_member_id
      : parentTx?.tx_type === 'ADVANCE'
        ? parentTx.splits[0]?.member_id || actorMember?.id || SYSTEM_POOL_ID
        : parentTx?.payer_member_id || initialDraft?.payerMemberId || SYSTEM_POOL_ID,
  );
  const [fundId, setFundId] = useState<string>(
    editingTx
      ? editingTx.fund_id
      : parentTx?.tx_type === 'TRANSFER'
        ? parentTx.to_fund_id || parentTx.fund_id || funds[0]?.id || ''
        : parentTx?.fund_id || funds[0]?.id || '',
  );
  const [toFundId, setToFundId] = useState<string>(
    editingTx
      ? editingTx.to_fund_id || funds[1]?.id || funds[0]?.id || ''
      : parentTx?.tx_type === 'TRANSFER'
        ? parentTx.fund_id || funds[0]?.id || ''
        : funds[1]?.id || funds[0]?.id || '',
  );
  const [accountId, setAccountId] = useState<string>(
    editingTx
      ? editingTx.payment_account_id
      : parentTx?.tx_type === 'TRANSFER'
        ? parentTx.to_payment_account_id || parentTx.payment_account_id || accounts[0]?.id || ''
        : parentTx?.payment_account_id || accounts[0]?.id || '',
  );
  const [toAccountId, setToAccountId] = useState<string>(
    editingTx
      ? editingTx.to_payment_account_id || accounts[1]?.id || accounts[0]?.id || ''
      : parentTx?.tx_type === 'TRANSFER'
        ? parentTx.payment_account_id || accounts[0]?.id || ''
        : accounts[1]?.id || accounts[0]?.id || '',
  );
  const [splitMode, setSplitMode] = useState<SplitMode>(
    isPersonal
      ? 'EQUAL'
      : isOrg
        ? sourceTx?.split_mode && sourceTx.split_mode !== 'NONE' && (sourceTx.splits?.length ?? 0) > 0
          ? sourceTx.split_mode
          : 'NONE'
        : sourceTx?.split_mode && sourceTx.split_mode !== 'NONE'
          ? sourceTx.split_mode
          : userPrefs.defaultSplitMode || 'EQUAL',
  );
  const [selectedBeneficiaries, setSelectedBeneficiaries] = useState<string[]>(
    sourceTx?.splits?.length
      ? sourceTx.splits.map((s) => s.member_id)
      : initialDraft?.selectedSplitMemberIds?.length
        ? initialDraft.selectedSplitMemberIds
        : activeMembers.map((m) => m.id),
  );
  const [exactMap, setExactMap] = useState<Record<string, number>>(() => {
    const initial: Record<string, number> = {};
    if (sourceTx?.splits?.length) {
      for (const sp of sourceTx.splits) {
        initial[sp.member_id] = sp.amount;
      }
    }
    return initial;
  });
  const [pctMap, setPctMap] = useState<Record<string, number>>(() => {
    const initial: Record<string, number> = {};
    if (sourceTx?.splits?.length && sourceTx.split_mode === 'PERCENTAGE') {
      for (const sp of sourceTx.splits) {
        initial[sp.member_id] = sp.weight;
      }
    }
    return initial;
  });
  const [weightMap, setWeightMap] = useState<Record<string, string>>(() => {
    const initial: Record<string, string> = {};
    for (const m of activeMembers) {
      const existingSplit = sourceTx?.splits?.find((s) => s.member_id === m.id);
      initial[m.id] = String(existingSplit?.weight ?? m.default_weight ?? 1);
    }
    return initial;
  });
  const [taxCode, setTaxCode] = useState(editingTx?.e_invoice_tax_code || '');
  const [invoiceNo, setInvoiceNo] = useState(editingTx?.e_invoice_number || '');
  const [receiptFile, setReceiptFile] = useState(editingTx?.receipt_filename || '');
  const [occurredAt, setOccurredAt] = useState(() =>
    editingTx?.occurred_at ? toLocalDateKey(editingTx.occurred_at) : getLocalTodayIso(),
  );
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [showMoreFields, setShowMoreFields] = useState<boolean>(() =>
    Boolean(
      editingTx?.notes ||
        editingTx?.e_invoice_number ||
        editingTx?.e_invoice_tax_code ||
        parentTx ||
        (editingTx && editingTx.original_currency !== workspace.base_currency) ||
        (editingTx?.occurred_at && toLocalDateKey(editingTx.occurred_at) !== getLocalTodayIso()),
    ),
  );

  const baseAmount = useMemo(
    () => computeBaseAmount(originalAmount, exchangeRate),
    [originalAmount, exchangeRate],
  );

  const isContributionReversal =
    parentTx?.tx_type === 'CONTRIBUTION' ||
    (editingTx?.tx_type === 'REFUND' && editingTx.splits.length === 0 && Boolean(editingTx.parent_transaction_id));

  const isLegacyOrgSplitReversal =
    isOrg &&
    txType === 'REFUND' &&
    !isContributionReversal &&
    Boolean(sourceTx?.splits && sourceTx.splits.length > 0);

  const needsSplits =
    !isContributionReversal &&
    (isPersonal
      ? txType === 'EXPENSE' || txType === 'REFUND'
      : isOrg
        ? txType === 'ADVANCE' || isLegacyOrgSplitReversal
        : txType === 'EXPENSE' || txType === 'SETTLE_ADVANCE' || txType === 'REFUND' || txType === 'ADVANCE');

  const showSplitConfigurator =
    !isPersonal &&
    needsSplits &&
    activeMembers.length > 0 &&
    (!isOrg || txType === 'ADVANCE');

  const willRequireApproval = useMemo(
    () =>
      doesTransactionRequireApproval({
        workspace,
        actorMember,
        txType,
        parentTransactionId: editingTx?.parent_transaction_id || parentTx?.id || '',
      }),
    [workspace, actorMember, txType, editingTx?.parent_transaction_id, parentTx?.id],
  );

  const splitPreview = useMemo(() => {
    if (!needsSplits) {
      return { splits: [], remainderAssignedTo: null, remainderAmount: 0, error: null };
    }
    if (isPersonal) {
      const ownerId = actorMember?.id || activeMembers[0]?.id;
      if (!ownerId) return { splits: [], remainderAssignedTo: null, remainderAmount: 0, error: null };
      return {
        splits: [{ member_id: ownerId, weight: 1, amount: baseAmount }],
        remainderAssignedTo: null,
        remainderAmount: 0,
        error: null,
      };
    }
    if (txType === 'ADVANCE') {
      const targetEmp = selectedBeneficiaries[0] || actorMember?.id || activeMembers[0]?.id;
      if (!targetEmp) return { splits: [], remainderAssignedTo: null, remainderAmount: 0, error: null };
      return {
        splits: [{ member_id: targetEmp, weight: 1, amount: baseAmount }],
        remainderAssignedTo: null,
        remainderAmount: 0,
        error: null,
      };
    }
    const bens = activeMembers
      .filter((m) => selectedBeneficiaries.includes(m.id))
      .map((m) => {
        const rawW = weightMap[m.id];
        const parsedW = rawW !== undefined ? (rawW.trim() === '' ? 0 : Number(rawW)) : m.default_weight;
        return {
          member_id: m.id,
          weight: Number.isFinite(parsedW) ? Math.max(0, parsedW) : 0,
          exact_amount: exactMap[m.id] ?? 0,
          percentage: pctMap[m.id] ?? 0,
        };
      });
    return calculateSplits({
      baseAmount,
      mode: splitMode === 'NONE' ? 'EQUAL' : splitMode,
      payerMemberId,
      beneficiaries: bens,
    });
  }, [needsSplits, isPersonal, txType, selectedBeneficiaries, actorMember, activeMembers, baseAmount, exactMap, pctMap, weightMap, splitMode, payerMemberId]);

  const handleCurrencyChange = (curr: string) => {
    setOriginalCurrency(curr);
    if (curr === workspace.base_currency) setExchangeRate(1);
    else if (curr === 'USD') setExchangeRate(25400);
    else if (curr === 'EUR') setExchangeRate(27200);
    else if (curr === 'SGD') setExchangeRate(18900);
    else if (curr === 'JPY') setExchangeRate(168);
  };

  const handleXmlUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      setErrorMsg(lang === 'vi' ? 'Tệp chứng từ vượt quá giới hạn 5 MB.' : 'Receipt file exceeds 5 MB limit.');
      e.target.value = '';
      return;
    }
    setReceiptFile(file.name.slice(0, 200));
    if (file.name.toLowerCase().endsWith('.xml')) {
      try {
        const text = await file.text();
        const parsed = parseVietnameseEInvoiceXml(text);
        if (parsed.taxCode) setTaxCode(parsed.taxCode);
        if (parsed.invoiceNumber) setInvoiceNo(parsed.invoiceNumber);
        if (parsed.totalAmount > 0) setOriginalAmount(parsed.totalAmount);
        if (parsed.vendorName && !title) setTitle(`Hóa đơn ${parsed.vendorName}`);
        if (parsed.issueDate) setOccurredAt(parsed.issueDate.slice(0, 10));
      } catch (err) {
        setErrorMsg((err as Error).message);
      }
    }
  };

  const toggleBeneficiary = (id: string) => {
    setSelectedBeneficiaries((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const { subGroupBuckets, subGroupNameById } = useMemo(() => {
    const nameMap = new Map<string, string>();
    for (const sg of subGroups) {
      nameMap.set(sg.id, sg.name);
    }
    const buckets = subGroups
      .map((sg) => ({
        id: sg.id,
        name: sg.name,
        memberIds: activeMembers.filter((m) => m.sub_group_id === sg.id).map((m) => m.id),
      }))
      .filter((b) => b.memberIds.length > 0);
    const unassignedIds = activeMembers
      .filter((m) => !m.sub_group_id || !nameMap.has(m.sub_group_id))
      .map((m) => m.id);
    if (buckets.length > 0 && unassignedIds.length > 0) {
      buckets.push({
        id: '__unassigned__',
        name: lang === 'vi' ? 'Chưa vào nhóm' : 'Unassigned',
        memberIds: unassignedIds,
      });
    }
    return { subGroupBuckets: buckets, subGroupNameById: nameMap };
  }, [subGroups, activeMembers, lang]);

  const handleQuickSelectGroup = (groupMemberIds: string[]) => {
    setSelectedBeneficiaries((prev) => {
      const allActiveSelected =
        activeMembers.length > groupMemberIds.length &&
        activeMembers.every((m) => prev.includes(m.id));
      // When everyone starts selected by default, clicking a group pill isolates that group immediately
      if (allActiveSelected) {
        return groupMemberIds;
      }
      const allGroupSelected = groupMemberIds.every((id) => prev.includes(id));
      if (allGroupSelected) {
        return prev.filter((id) => !groupMemberIds.includes(id));
      }
      const nextSet = new Set(prev);
      for (const id of groupMemberIds) nextSet.add(id);
      return activeMembers.map((m) => m.id).filter((id) => nextSet.has(id));
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    if (!cycle || !actorMember) {
      setErrorMsg(lang === 'vi' ? 'Chưa chọn kỳ quỹ đang hoạt động.' : 'No active cycle selected.');
      return;
    }
    if (!title.trim()) {
      setErrorMsg(lang === 'vi' ? 'Vui lòng nhập diễn giải giao dịch.' : 'Please enter a title.');
      return;
    }
    if (baseAmount <= 0) {
      setErrorMsg(lang === 'vi' ? 'Số tiền phải lớn hơn 0.' : 'Amount must be greater than 0.');
      return;
    }
    if (needsSplits && splitPreview.error) {
      setErrorMsg(splitPreview.error);
      return;
    }

    setSubmitting(true);
    if (userPrefs.hapticFeedback) {
      await PlatformBridge.triggerHaptic();
    }

    const resolveEffectivePayer = (): string => {
      if (isPersonal) {
        if (txType === 'CONTRIBUTION') return actorMember.id;
        if (txType === 'REFUND' && parentTx?.payer_member_id) return parentTx.payer_member_id;
        return SYSTEM_POOL_ID;
      }
      if (isOrg) {
        if (txType === 'ADVANCE') return SYSTEM_POOL_ID;
        if (txType === 'SETTLE_ADVANCE' && payerMemberId === SYSTEM_POOL_ID) {
          return parentTx?.splits[0]?.member_id || actorMember.id;
        }
        // In ORGANIZATION, CONTRIBUTION may have payer = SYSTEM_POOL_ID (organization budget / revenue)
        return payerMemberId || SYSTEM_POOL_ID;
      }
      return txType === 'CONTRIBUTION' && payerMemberId === SYSTEM_POOL_ID ? actorMember.id : payerMemberId;
    };

    const effectivePayer = resolveEffectivePayer();
    const effectiveSplitMode: SplitMode = needsSplits
      ? isPersonal
        ? 'EQUAL'
        : txType === 'ADVANCE'
          ? 'EXACT_AMOUNT'
          : splitMode === 'NONE'
            ? 'EQUAL'
            : splitMode
      : 'NONE';
    const effectiveSplits = needsSplits ? splitPreview.splits : [];

    try {
      if (editingTx) {
        if (isOffline) {
          setErrorMsg(
            lang === 'vi'
              ? 'Cần kết nối mạng để chỉnh sửa phiếu đang chờ duyệt.'
              : 'Online connection required to edit a pending entry.',
          );
          return;
        }
        await updatePendingTransaction({
          workspace,
          tx: editingTx,
          actorMember,
          title: title.trim(),
          notes: notes.trim(),
          payerMemberId: effectivePayer,
          fundId,
          toFundId: txType === 'TRANSFER' ? toFundId : '',
          paymentAccountId: accountId,
          toPaymentAccountId: txType === 'TRANSFER' ? toAccountId : '',
          originalAmount: Math.round(originalAmount),
          originalCurrency,
          exchangeRate,
          baseAmount,
          splitMode: effectiveSplitMode,
          splits: effectiveSplits,
          eInvoiceTaxCode: taxCode.trim(),
          eInvoiceNumber: invoiceNo.trim(),
          receiptFilename: receiptFile,
          occurredAt,
        });
        onSuccess(
          lang === 'vi'
            ? `Đã cập nhật phiếu chờ duyệt #${editingTx.server_seq} · ${formatCurrency(baseAmount, workspace.base_currency)}`
            : `Updated pending entry #${editingTx.server_seq}`,
        );
        onClose();
        return;
      }

      // If offline or simulated offline: persist directly into real IndexedDB queue!
      if (isOffline) {
        const queued: OfflineQueuedTx = {
          client_tx_id: generateId('off'),
          owner_uid: actorMember.user_id || '',
          workspace_id: workspace.id,
          cycle_id: cycle.id,
          tx_type: txType,
          title: title.trim(),
          notes: notes.trim(),
          payer_member_id: effectivePayer,
          fund_id: fundId,
          payment_account_id: accountId,
          original_amount: Math.round(originalAmount),
          original_currency: originalCurrency,
          exchange_rate: exchangeRate,
          base_amount: baseAmount,
          split_mode: effectiveSplitMode,
          splits: effectiveSplits,
          e_invoice_tax_code: taxCode.trim(),
          e_invoice_number: invoiceNo.trim(),
          receipt_filename: receiptFile,
          occurred_at: occurredAt,
          queued_at: new Date().toISOString(),
        };
        await enqueueOfflineTx(queued);
        onOfflineQueued();
        onSuccess(
          lang === 'vi'
            ? 'Đã lưu tạm giao dịch trên thiết bị. Sẽ tự đồng bộ khi có mạng.'
            : 'Saved locally on device. Will sync when online.',
        );
        onClose();
        return;
      }

      const created = await postLedgerTransaction({
        workspace,
        cycle,
        actorMember,
        txType,
        title: title.trim(),
        notes: notes.trim(),
        payerMemberId: effectivePayer,
        fundId,
        toFundId: txType === 'TRANSFER' ? toFundId : '',
        paymentAccountId: accountId,
        toPaymentAccountId: txType === 'TRANSFER' ? toAccountId : '',
        originalAmount: Math.round(originalAmount),
        originalCurrency,
        exchangeRate,
        baseAmount,
        splitMode: effectiveSplitMode,
        splits: effectiveSplits,
        parentTransactionId: parentTx?.id || '',
        transferTag: txType === 'TRANSFER' ? 'INTERNAL' : '',
        eInvoiceTaxCode: taxCode.trim(),
        eInvoiceNumber: invoiceNo.trim(),
        receiptFilename: receiptFile,
        occurredAt,
      });

      onSuccess(
        created.status === 'PENDING'
          ? lang === 'vi'
            ? `Đã gửi ${getTxTypeLabel(txType)} (đang chờ duyệt) · ${formatCurrency(baseAmount, workspace.base_currency)}`
            : `Submitted ${getTxTypeLabel(txType)} for approval · ${formatCurrency(baseAmount, workspace.base_currency)}`
          : lang === 'vi'
            ? `Đã lưu ${getTxTypeLabel(txType)} · ${formatCurrency(baseAmount, workspace.base_currency)}`
            : `Saved ${getTxTypeLabel(txType)} · ${formatCurrency(baseAmount, workspace.base_currency)}`,
      );
      onClose();
    } catch (err) {
      setErrorMsg((err as Error).message || 'Không thể lưu giao dịch.');
    } finally {
      setSubmitting(false);
    }
  };

  if (!open) return null;

  const memberName = (id: string) =>
    id === SYSTEM_POOL_ID ? t.common.pool : members.find((m) => m.id === id)?.display_name ?? id;

  const advanceDelta =
    parentTx?.tx_type === 'ADVANCE' ? baseAmount - parentTx.base_amount : 0;

  return (
    <div className="fixed inset-0 z-50 flex items-end lg:items-stretch lg:justify-end">
      <motion.div
        aria-hidden="true"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.16, ease: 'easeOut' }}
        onClick={onClose}
        className="fixed inset-0 bg-slate-950/45 will-change-[opacity]"
      />
      <motion.form
        initial={{ opacity: 0, y: 28 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.22, ease: [0.32, 0.72, 0, 1] }}
        onSubmit={handleSubmit}
        style={{ contain: 'layout style paint' }}
        className="relative z-10 w-full lg:max-w-xl bg-white rounded-t-3xl lg:rounded-none lg:rounded-l-2xl border-t lg:border-t-0 lg:border-l border-slate-200 flex flex-col max-h-[92dvh] lg:max-h-screen shadow-2xl will-change-transform transform-gpu"
      >
        {/* Mobile grab handle */}
        <div className="pt-3 pb-1 lg:hidden">
          <div className="w-10 h-1.5 bg-slate-200 rounded-full mx-auto" />
        </div>

        {/* Header */}
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-base font-bold text-slate-900 truncate">
              {editingTx
                ? lang === 'vi'
                  ? `Chỉnh sửa phiếu Chờ duyệt #${editingTx.server_seq}`
                  : `Edit Pending Entry #${editingTx.server_seq}`
                : parentTx?.tx_type === 'ADVANCE'
                  ? lang === 'vi'
                    ? 'Hoàn ứng / Tất toán tạm ứng'
                    : 'Settle Cash Advance'
                  : parentTx?.tx_type === 'EXPENSE'
                    ? lang === 'vi'
                      ? 'Hoàn tác / Hoàn tiền khoản chi'
                      : 'Reverse / Refund Expense'
                    : parentTx?.tx_type === 'CONTRIBUTION'
                      ? lang === 'vi'
                        ? 'Hoàn tác khoản thu quỹ'
                        : 'Reverse Contribution'
                      : parentTx?.tx_type === 'TRANSFER'
                        ? lang === 'vi'
                          ? 'Hoàn tác chuyển quỹ nội bộ'
                          : 'Reverse Internal Transfer'
                        : lang === 'vi'
                          ? 'Ghi Thu / Chi'
                          : 'Record Transaction'}
            </h3>
            <p className="text-xs text-slate-500 truncate">
              {workspace.name} · {cycle?.name || '—'}
              {isOffline && (
                <span className="text-amber-700 font-semibold"> · {lang === 'vi' ? 'Đang mất mạng' : 'Offline'}</span>
              )}
            </p>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
              aria-label="Close"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Scrollable body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3.5">
          {isOffline && (
            <div className="flex items-center gap-2 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3.5 py-2.5">
              <WifiOff className="w-4 h-4 shrink-0" />
              <span>
                {lang === 'vi'
                  ? 'Đang mất mạng: giao dịch sẽ được lưu tạm an toàn trên máy và tự cập nhật khi có mạng lại.'
                  : 'Offline: entry will be saved locally on this device and synced when online.'}
              </span>
            </div>
          )}

          {/* Pending / Approval Notice (shown only when needed) */}
          {!isOffline && (editingTx || willRequireApproval) && (
            <div className="flex items-start gap-2 text-xs rounded-xl px-3.5 py-2 border bg-amber-50/70 border-amber-200 text-amber-900">
              <Clock className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span>
                {editingTx
                  ? lang === 'vi'
                    ? 'Phiếu đang chờ duyệt nên bạn có thể chỉnh sửa thoải mái.'
                    : 'This entry is Pending, so edits are allowed.'
                  : lang === 'vi'
                    ? 'Giao dịch này sẽ chuyển sang mục Chờ duyệt trước khi cộng vào số dư.'
                    : 'This entry will wait for approval before affecting balances.'}
              </span>
            </div>
          )}

          {/* Transaction Type Selector (Select on mobile when >2 types, symmetric grid on desktop) */}
          {(() => {
            const handleSelectTxType = (type: TxType) => {
              setTxType(type);
              if (
                isOrg &&
                (type === 'EXPENSE' || type === 'CONTRIBUTION' || type === 'ADVANCE' || type === 'TRANSFER')
              ) {
                setPayerMemberId(SYSTEM_POOL_ID);
              } else if (isOrg && type === 'SETTLE_ADVANCE' && payerMemberId === SYSTEM_POOL_ID) {
                setPayerMemberId(actorMember?.id || activeMembers[0]?.id || SYSTEM_POOL_ID);
              }
            };

            const useMobileSelect = allowedTxTypes.length > 2;

            return (
              <>
                {useMobileSelect && (
                  <div className="sm:hidden flex items-center gap-2.5">
                    <span className="text-xs font-semibold text-slate-600 whitespace-nowrap shrink-0">
                      {lang === 'vi' ? 'Loại phiếu' : 'Type'}
                    </span>
                    <AppSelect
                      value={txType}
                      onChange={(val) => handleSelectTxType(val as TxType)}
                      ariaLabel={lang === 'vi' ? 'Loại giao dịch' : 'Transaction type'}
                      className="flex-1 h-10 text-xs font-semibold"
                      options={allowedTxTypes.map((type) => ({
                        value: type,
                        label: getTxTypeLabel(type),
                      }))}
                    />
                  </div>
                )}

                <div
                  className={`${useMobileSelect ? 'hidden sm:grid' : 'grid'} gap-1 p-1 bg-slate-100 rounded-xl ${
                    allowedTxTypes.length <= 1
                      ? 'grid-cols-1'
                      : allowedTxTypes.length === 2
                        ? 'grid-cols-2'
                        : allowedTxTypes.length === 3
                          ? 'grid-cols-3'
                          : allowedTxTypes.length === 4
                            ? 'grid-cols-4'
                            : 'grid-cols-3'
                  }`}
                >
                  {allowedTxTypes.map((type) => (
                    <button
                      key={type}
                      type="button"
                      onClick={() => handleSelectTxType(type)}
                      className={`w-full min-w-0 min-h-[38px] px-2 py-1.5 rounded-lg text-xs font-semibold leading-tight text-center flex items-center justify-center transition-all ${
                        txType === type
                          ? 'bg-white text-slate-900 shadow-xs ring-1 ring-slate-200/80'
                          : 'text-slate-600 hover:text-slate-900 hover:bg-white/50'
                      }`}
                    >
                      {getTxTypeLabel(type)}
                    </button>
                  ))}
                </div>
              </>
            );
          })()}

          {/* Quick Natural-Language Entry */}
          {!editingTx && !parentTx && (
            <div className="relative flex items-center">
              <input
                type="text"
                autoFocus
                value={quickText}
                onChange={(e) => {
                  const val = e.target.value;
                  setQuickText(val);
                  const isContribPrefix = val.trim().startsWith('+');
                  const cleanVal = isContribPrefix ? val.trim().slice(1).trim() : val;
                  if (isContribPrefix && allowedTxTypes.includes('CONTRIBUTION')) {
                    setTxType('CONTRIBUTION');
                  }
                  const parsed = parseQuickEntry(cleanVal);
                  if (parsed.amount !== null) {
                    setOriginalAmount(parsed.amount);
                  }
                  if (parsed.title) {
                    setTitle(parsed.title);
                  }
                }}
                placeholder={
                  isPersonal
                    ? lang === 'vi'
                      ? 'Gõ nhanh: 50k cà phê · 1tr5 mua sắm · +15tr lương...'
                      : 'Quick entry: 50k coffee · +2000 salary...'
                    : isOrg
                      ? lang === 'vi'
                        ? 'Gõ nhanh: 500k văn phòng phẩm · +50tr nạp ngân sách...'
                        : 'Quick entry: 500k supplies · +50m budget top-up...'
                      : lang === 'vi'
                        ? 'Gõ nhanh: 50k trà đá · 1tr5 ăn nhậu · +200k đóng quỹ...'
                        : 'Quick entry: 50k coffee · +200k topup...'
                }
                className="w-full h-11 rounded-xl border-2 border-brand/35 bg-sky-50/40 px-3.5 pr-28 text-sm font-medium text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-brand focus:bg-white transition-all"
              />
              {originalAmount > 0 && quickText.trim() && (
                <span className="absolute right-2.5 px-2.5 py-1 rounded-lg bg-white border border-brand/25 text-xs font-mono font-semibold text-brand shadow-2xs pointer-events-none">
                  {formatCurrency(originalAmount, originalCurrency, false, { bypassPrivacy: true })}
                </span>
              )}
            </div>
          )}

          {/* Core Row 1: Amount + Title */}
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
            <div className="sm:col-span-5 space-y-1">
              <div className="flex items-center justify-between">
                <label className="text-xs font-medium text-slate-600">{t.common.amount}</label>
                {originalCurrency !== workspace.base_currency && (
                  <span className="text-[11px] font-mono text-slate-500">
                    = {formatCurrency(baseAmount, workspace.base_currency, false, { bypassPrivacy: true })}
                  </span>
                )}
              </div>
              <div className="relative flex items-center">
                <input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  step={1}
                  value={originalAmount || ''}
                  onChange={(e) => setOriginalAmount(Math.max(0, Math.round(Number(e.target.value) || 0)))}
                  placeholder="0"
                  className="w-full h-11 rounded-xl border border-slate-200 pl-3.5 pr-14 text-base font-mono font-bold tabular-nums text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand/30"
                />
                <button
                  type="button"
                  onClick={() => setShowMoreFields(true)}
                  title={lang === 'vi' ? 'Đổi đơn vị tiền tệ' : 'Change currency'}
                  className="absolute right-2 px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-[11px] font-mono font-semibold text-slate-700"
                >
                  {originalCurrency}
                </button>
              </div>
            </div>

            <div className="sm:col-span-7 space-y-1">
              <label className="text-xs font-medium text-slate-600">{t.common.title}</label>
              <input
                type="text"
                required
                maxLength={200}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={
                  isPersonal
                    ? lang === 'vi'
                      ? 'Ví dụ: Cà phê sáng, Tiền nhà, Lương tháng...'
                      : 'e.g. Coffee, Rent, Salary...'
                    : isOrg
                      ? lang === 'vi'
                        ? 'Ví dụ: Thuê văn phòng, Tiếp khách, Nạp ngân sách...'
                        : 'e.g. Office rent, Client dinner, Budget top-up...'
                      : lang === 'vi'
                        ? 'Ví dụ: Ăn tối hải sản, Đóng quỹ...'
                        : 'e.g. Dinner, Monthly quota...'
                }
                className="w-full h-11 rounded-xl border border-slate-200 px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand/30"
              />
            </div>
          </div>

          {parentTx?.tx_type === 'ADVANCE' && (
            <div className="border border-slate-200 rounded-xl p-3 bg-slate-50 text-xs space-y-1">
              <div className="flex justify-between">
                <span className="text-slate-600">{lang === 'vi' ? 'Số tiền đã tạm ứng:' : 'Original Advance:'}</span>
                <span className="font-mono font-semibold">{formatCurrency(parentTx.base_amount, workspace.base_currency, false, { bypassPrivacy: true })}</span>
              </div>
              <div className="flex justify-between font-semibold">
                <span className="text-slate-700">
                  {advanceDelta < 0
                    ? lang === 'vi'
                      ? 'Nhân viên hoàn trả lại Quỹ chung:'
                      : 'Return to Pool:'
                    : advanceDelta > 0
                      ? lang === 'vi'
                        ? 'Công ty chi bù thêm cho nhân viên:'
                        : 'Reimbursement Payout to Employee:'
                      : lang === 'vi'
                        ? 'Khớp hoàn toàn số tạm ứng:'
                        : 'Exact Advance Clearance:'}
                </span>
                <span className={`font-mono ${advanceDelta > 0 ? 'text-emerald-700' : 'text-amber-700'}`}>
                  {formatCurrency(Math.abs(advanceDelta), workspace.base_currency, false, { bypassPrivacy: true })}
                </span>
              </div>
            </div>
          )}

          {/* Core Row 2: Payer (Hidden in PERSONAL mode and for Org ADVANCE) */}
          {!isPersonal && !(isOrg && txType === 'ADVANCE') && (
            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-600">
                {txType === 'CONTRIBUTION'
                  ? isOrg
                    ? lang === 'vi'
                      ? 'Nguồn tiền / Người nộp'
                      : 'Funding Source / Contributor'
                    : lang === 'vi'
                      ? 'Thành viên đóng quỹ'
                      : 'Contributor'
                  : txType === 'SETTLE_ADVANCE'
                    ? lang === 'vi'
                      ? 'Nhân viên hoàn ứng'
                      : 'Employee Settling Advance'
                    : isOrg
                      ? lang === 'vi'
                        ? 'Nguồn chi (Quỹ chung hoặc Nhân viên chi hộ)'
                        : 'Payment Source (Org Pool or Staff Reimbursement)'
                      : t.common.payer}
              </label>
              <AppSelect
                value={payerMemberId}
                onChange={setPayerMemberId}
                className="w-full h-11 text-sm"
                options={[
                  ...(txType !== 'CONTRIBUTION' && txType !== 'SETTLE_ADVANCE'
                    ? [
                        {
                          value: SYSTEM_POOL_ID,
                          label: isOrg
                            ? lang === 'vi'
                              ? 'Quỹ chung tổ chức (chi trực tiếp)'
                              : 'Organization Pool (Direct)'
                            : t.common.pool,
                        },
                      ]
                    : []),
                  ...(isOrg && txType === 'CONTRIBUTION'
                    ? [
                        {
                          value: SYSTEM_POOL_ID,
                          label:
                            lang === 'vi'
                              ? 'Ngân sách / Doanh thu tổ chức'
                              : 'Organization Budget / Revenue',
                        },
                      ]
                    : []),
                  ...activeMembers.map((m) => ({
                    value: m.id,
                    label:
                      isOrg && txType === 'EXPENSE'
                        ? `${m.display_name} (${lang === 'vi' ? 'Chi hộ — cần hoàn lại' : 'Out-of-pocket — reimburse'})`
                        : m.display_name,
                  })),
                ]}
              />
            </div>
          )}

          {txType === 'TRANSFER' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 bg-slate-50 border border-slate-200 rounded-xl">
              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-600">
                  {lang === 'vi' ? 'Chuyển tới Quỹ mục đích' : 'Destination Fund'}
                </label>
                <AppSelect
                  value={toFundId}
                  onChange={setToFundId}
                  className="w-full rounded-lg text-sm"
                  options={funds.map((f) => ({ value: f.id, label: f.name }))}
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-600">
                  {lang === 'vi' ? 'Chuyển tới Tài khoản' : 'Destination Account'}
                </label>
                <AppSelect
                  value={toAccountId}
                  onChange={setToAccountId}
                  className="w-full rounded-lg text-sm"
                  options={accounts.map((a) => ({ value: a.id, label: a.name }))}
                />
              </div>
            </div>
          )}

          {/* Splits Configurator (GROUP expenses & ORGANIZATION advances only) */}
          {showSplitConfigurator && (
            <div className="border border-slate-200 rounded-xl p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-xs font-semibold text-slate-900">
                  {txType === 'ADVANCE'
                    ? lang === 'vi'
                      ? 'Nhân viên nhận tạm ứng'
                      : 'Advance Recipient'
                    : lang === 'vi'
                      ? 'Chia tiền cho thành viên'
                      : 'Split Among Members'}
                </span>
                {txType !== 'ADVANCE' && (
                  <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-lg">
                    {(['EQUAL', 'WEIGHTED', 'EXACT_AMOUNT', 'PERCENTAGE'] as SplitMode[]).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => setSplitMode(mode)}
                        className={`px-2 py-1 text-[11px] font-semibold rounded-md whitespace-nowrap ${
                          splitMode === mode ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600'
                        }`}
                      >
                        {mode === 'EQUAL'
                          ? lang === 'vi'
                            ? 'Chia đều'
                            : 'Equal'
                          : mode === 'WEIGHTED'
                            ? lang === 'vi'
                              ? 'Số suất'
                              : 'Shares'
                            : mode === 'EXACT_AMOUNT'
                              ? lang === 'vi'
                                ? 'Số tiền'
                                : 'Exact'
                              : '%'}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {txType !== 'ADVANCE' && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {(() => {
                    const isAllSelected =
                      activeMembers.length > 0 &&
                      selectedBeneficiaries.length === activeMembers.length;
                    return (
                      <>
                        <button
                          type="button"
                          onClick={() => setSelectedBeneficiaries(activeMembers.map((m) => m.id))}
                          className={`h-7 px-2.5 rounded-lg border text-[11px] font-semibold transition-colors ${
                            isAllSelected
                              ? 'border-brand bg-brand text-white'
                              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          {lang === 'vi'
                            ? `Tất cả (${activeMembers.length})`
                            : `All (${activeMembers.length})`}
                        </button>
                        {selectedBeneficiaries.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setSelectedBeneficiaries([])}
                            className="h-7 px-2.5 rounded-lg border border-slate-200 bg-white text-[11px] font-medium text-slate-600 hover:bg-slate-50 transition-colors"
                          >
                            {lang === 'vi' ? 'Bỏ chọn' : 'Clear'}
                          </button>
                        )}
                        {subGroupBuckets.map((sg) => {
                          const selectedCount = sg.memberIds.filter((id) =>
                            selectedBeneficiaries.includes(id),
                          ).length;
                          const allInGroup = selectedCount === sg.memberIds.length;
                          const isIsolatedGroupActive =
                            allInGroup && (!isAllSelected || subGroupBuckets.length === 1);
                          const partialInGroup = selectedCount > 0 && !allInGroup;
                          return (
                            <button
                              key={sg.id}
                              type="button"
                              onClick={() => handleQuickSelectGroup(sg.memberIds)}
                              title={
                                isAllSelected
                                  ? lang === 'vi'
                                    ? `Chỉ chọn nhóm ${sg.name}`
                                    : `Select only ${sg.name}`
                                  : undefined
                              }
                              className={`h-7 px-2.5 rounded-lg border text-[11px] font-semibold transition-colors inline-flex items-center gap-1 ${
                                isIsolatedGroupActive
                                  ? 'border-brand bg-brand text-white'
                                  : partialInGroup
                                    ? 'border-sky-300 bg-sky-50 text-brand'
                                    : 'border-slate-200 bg-slate-50/70 text-slate-700 hover:bg-slate-100 hover:border-slate-300'
                              }`}
                            >
                              <span>{sg.name}</span>
                              <span
                                className={`font-mono text-[11px] ${
                                  isIsolatedGroupActive ? 'text-sky-100' : 'text-slate-500'
                                }`}
                              >
                                {selectedCount > 0 && !allInGroup
                                  ? `${selectedCount}/${sg.memberIds.length}`
                                  : `(${sg.memberIds.length})`}
                              </span>
                            </button>
                          );
                        })}
                      </>
                    );
                  })()}
                </div>
              )}

              <div className="divide-y divide-slate-100">
                {activeMembers.map((m) => {
                  const checked = selectedBeneficiaries.includes(m.id);
                  const computed = splitPreview.splits.find((s) => s.member_id === m.id);
                  const sgName = m.sub_group_id ? subGroupNameById.get(m.sub_group_id) : undefined;
                  return (
                    <div key={m.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                      <label className="flex items-center gap-2.5 min-w-0 cursor-pointer">
                        <input
                          type={txType === 'ADVANCE' ? 'radio' : 'checkbox'}
                          name="beneficiary"
                          checked={checked}
                          onChange={() => {
                            if (txType === 'ADVANCE') setSelectedBeneficiaries([m.id]);
                            else toggleBeneficiary(m.id);
                          }}
                          className="w-4 h-4 rounded accent-slate-900"
                        />
                        <span className="truncate font-medium text-slate-800">{m.display_name}</span>
                        {sgName && (
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 text-[11px] font-medium text-slate-600 shrink-0">
                            {sgName}
                          </span>
                        )}
                        {m.default_weight !== 1 && splitMode !== 'WEIGHTED' && (
                          <span className="font-mono text-slate-400 shrink-0">×{m.default_weight}</span>
                        )}
                      </label>

                      {checked && splitMode === 'WEIGHTED' && txType !== 'ADVANCE' ? (
                        <div className="flex items-center gap-2 shrink-0">
                          <div className="flex items-center gap-1">
                            <span className="text-slate-400 font-mono">×</span>
                            <input
                              type="number"
                              inputMode="decimal"
                              min={0}
                              step="0.5"
                              value={weightMap[m.id] ?? String(m.default_weight ?? 1)}
                              onChange={(e) =>
                                setWeightMap((prev) => ({ ...prev, [m.id]: e.target.value }))
                              }
                              aria-label={lang === 'vi' ? `Số suất của ${m.display_name}` : `Shares for ${m.display_name}`}
                              className="w-16 h-8 rounded-lg border border-slate-200 px-2 text-right font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-brand/30"
                            />
                          </div>
                          <span className="font-mono tabular-nums font-semibold text-slate-900 min-w-[82px] text-right">
                            {formatCurrency(computed?.amount ?? 0, workspace.base_currency, false, { bypassPrivacy: true })}
                          </span>
                        </div>
                      ) : checked && splitMode === 'EXACT_AMOUNT' && txType !== 'ADVANCE' ? (
                        <input
                          type="number"
                          min={0}
                          value={exactMap[m.id] ?? ''}
                          onChange={(e) =>
                            setExactMap((prev) => ({ ...prev, [m.id]: Math.round(Number(e.target.value) || 0) }))
                          }
                          className="w-28 h-8 rounded-lg border border-slate-200 px-2 text-right font-mono tabular-nums"
                        />
                      ) : checked && splitMode === 'PERCENTAGE' && txType !== 'ADVANCE' ? (
                        <div className="flex items-center gap-1">
                          <input
                            type="number"
                            min={0}
                            max={100}
                            value={pctMap[m.id] ?? ''}
                            onChange={(e) =>
                              setPctMap((prev) => ({ ...prev, [m.id]: Number(e.target.value) || 0 }))
                            }
                            className="w-16 h-8 rounded-lg border border-slate-200 px-2 text-right font-mono tabular-nums"
                          />
                          <span className="text-slate-500">%</span>
                        </div>
                      ) : (
                        <span className="font-mono tabular-nums font-semibold text-slate-900 shrink-0">
                          {checked ? formatCurrency(computed?.amount ?? 0, workspace.base_currency, false, { bypassPrivacy: true }) : '—'}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>

              {splitMode === 'WEIGHTED' && txType !== 'ADVANCE' && (
                <div className="flex items-center justify-between gap-2 pt-1 text-[11px] text-slate-500">
                  <span className="font-mono tabular-nums">
                    {lang === 'vi' ? 'Tổng số suất:' : 'Total shares:'}{' '}
                    <strong className="text-slate-800">
                      {Math.round(
                        splitPreview.splits.reduce((acc, s) => acc + s.weight, 0) * 100,
                      ) / 100}
                    </strong>{' '}
                    {lang === 'vi' ? 'suất' : 'shares'}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const reset: Record<string, string> = {};
                      for (const m of activeMembers) reset[m.id] = String(m.default_weight ?? 1);
                      setWeightMap(reset);
                    }}
                    className="text-emerald-700 hover:underline font-medium"
                  >
                    {lang === 'vi' ? 'Dùng mặc định' : 'Reset defaults'}
                  </button>
                </div>
              )}

              {splitPreview.remainderAmount !== 0 && splitPreview.remainderAssignedTo && (
                <p className="text-[11px] text-emerald-700">
                  {splitPreview.remainderAssignedTo === SYSTEM_POOL_ID
                    ? lang === 'vi'
                      ? `Đã làm tròn lên đều cho mọi người; phần dư +${formatCurrency(splitPreview.remainderAmount, workspace.base_currency)} giữ vào Quỹ chung.`
                      : `Rounded up equally; +${formatCurrency(splitPreview.remainderAmount, workspace.base_currency)} surplus is kept in the Shared Pool.`
                    : lang === 'vi'
                      ? `Tiền lẻ +${formatCurrency(splitPreview.remainderAmount, workspace.base_currency)} đã tự cộng cho ${memberName(splitPreview.remainderAssignedTo)} để tổng chia vừa tròn.`
                      : `Rounding remainder +${formatCurrency(splitPreview.remainderAmount, workspace.base_currency)} added to ${memberName(splitPreview.remainderAssignedTo)} so the total matches evenly.`}
                </p>
              )}
              {splitPreview.error && <p className="text-xs text-red-600 font-medium">{splitPreview.error}</p>}
            </div>
          )}

          {/* Collapsible Optional / Secondary Details (Date, Currency, Fund, Account, E-Invoice, Notes) */}
          <div className="border border-slate-200/90 rounded-xl overflow-hidden bg-slate-50/50">
            <button
              type="button"
              onClick={() => setShowMoreFields((v) => !v)}
              className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs hover:bg-slate-100/70 transition-colors"
            >
              <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700 shrink-0">
                <SlidersHorizontal className="w-3.5 h-3.5 text-slate-500" />
                <span>{lang === 'vi' ? 'Tùy chọn thêm' : 'More details'}</span>
              </span>
              <span className="flex items-center gap-1.5 min-w-0 text-[11px] text-slate-500 font-mono truncate">
                <span className="truncate">
                  {occurredAt === getLocalTodayIso()
                    ? lang === 'vi'
                      ? 'Hôm nay'
                      : 'Today'
                    : occurredAt}
                  {funds.find((f) => f.id === fundId)?.name
                    ? ` · ${funds.find((f) => f.id === fundId)?.name}`
                    : ''}
                  {accounts.find((a) => a.id === accountId)?.name
                    ? ` · ${accounts.find((a) => a.id === accountId)?.name}`
                    : ''}
                </span>
                <ChevronDown
                  className={`w-3.5 h-3.5 shrink-0 transition-transform ${
                    showMoreFields ? 'rotate-180' : ''
                  }`}
                />
              </span>
            </button>

            {showMoreFields && (
              <div className="px-3.5 pb-3.5 pt-2.5 border-t border-slate-200/80 space-y-3 bg-white">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-slate-600">{t.common.date}</label>
                    <input
                      type="date"
                      value={occurredAt}
                      onChange={(e) => setOccurredAt(e.target.value)}
                      className="w-full h-10 rounded-xl border border-slate-200 px-3 text-sm font-mono text-slate-900"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-slate-600">
                      {lang === 'vi' ? 'Tiền tệ' : 'Currency'}
                    </label>
                    <AppSelect
                      value={originalCurrency}
                      onChange={handleCurrencyChange}
                      className="w-full h-10 font-mono font-semibold text-sm"
                      options={CURRENCIES.map((c) => ({ value: c, label: c }))}
                    />
                  </div>
                </div>

                {originalCurrency !== workspace.base_currency && (
                  <div className="flex items-center gap-3 text-xs bg-slate-50 border border-slate-200 rounded-xl px-3 py-2">
                    <span className="text-slate-600 whitespace-nowrap">
                      1 {originalCurrency} =
                    </span>
                    <input
                      type="number"
                      step="any"
                      value={exchangeRate}
                      onChange={(e) => setExchangeRate(Number(e.target.value) || 1)}
                      className="w-28 h-8 rounded-lg border border-slate-200 px-2 font-mono tabular-nums bg-white"
                    />
                    <span className="text-slate-600">{workspace.base_currency}</span>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-slate-600">{t.common.fund}</label>
                    <AppSelect
                      value={fundId}
                      onChange={setFundId}
                      className="w-full h-10 text-sm"
                      options={funds.map((f) => ({ value: f.id, label: f.name }))}
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-slate-600">{t.common.account}</label>
                    <AppSelect
                      value={accountId}
                      onChange={setAccountId}
                      className="w-full h-10 text-sm"
                      options={accounts.map((a) => ({ value: a.id, label: a.name }))}
                    />
                  </div>
                </div>

                {workspace.mode === 'ORGANIZATION' && (
                  <div className="border border-slate-200 rounded-xl p-3 space-y-2 bg-slate-50/60">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-900">
                        {lang === 'vi' ? 'Thông tin hóa đơn' : 'Invoice Details'}
                      </span>
                      <label className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 cursor-pointer hover:underline">
                        <FileCode2 className="w-3.5 h-3.5" />
                        <span>{lang === 'vi' ? 'Tải .XML / .PDF' : 'Upload .XML / .PDF'}</span>
                        <input type="file" accept=".xml,.pdf,.png,.jpg" onChange={handleXmlUpload} className="hidden" />
                      </label>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={taxCode}
                        onChange={(e) => setTaxCode(e.target.value)}
                        placeholder={lang === 'vi' ? 'Mã số thuế' : 'Vendor Tax Code'}
                        className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-mono"
                      />
                      <input
                        type="text"
                        value={invoiceNo}
                        onChange={(e) => setInvoiceNo(e.target.value)}
                        placeholder={lang === 'vi' ? 'Số hóa đơn' : 'Invoice Number'}
                        className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-mono"
                      />
                    </div>
                    {receiptFile && <p className="text-[11px] text-slate-500 font-mono">Đính kèm: {receiptFile}</p>}
                  </div>
                )}

                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-600">{t.common.notes}</label>
                  <input
                    type="text"
                    maxLength={500}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder={
                      parentTx
                        ? lang === 'vi'
                          ? 'Nhập lý do hoàn tác / điều chỉnh (khuyến nghị)...'
                          : 'Reason for reversal / adjustment (recommended)...'
                        : lang === 'vi'
                          ? 'Ghi chú bổ sung (tùy chọn)...'
                          : 'Optional note...'
                    }
                    className="w-full h-10 rounded-xl border border-slate-200 px-3 text-sm text-slate-900"
                  />
                </div>
              </div>
            )}
          </div>

          {errorMsg && (
            <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-xl px-3.5 py-2.5 font-medium">
              {errorMsg}
            </div>
          )}
        </div>

        {/* Sticky Bottom CTA (Thumb-Zone Ergonomics) */}
        <div className="p-4 border-t border-slate-200 bg-white pb-safe flex items-center gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="h-12 px-4 rounded-xl border border-slate-200 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            {t.common.cancel}
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="flex-1 h-12 rounded-xl bg-brand text-white text-sm font-semibold hover:bg-brand-hover disabled:opacity-50 transition-colors"
          >
            {submitting
              ? lang === 'vi'
                ? 'Đang lưu...'
                : 'Saving...'
              : editingTx
                ? lang === 'vi'
                  ? 'Lưu thay đổi phiếu chờ duyệt'
                  : 'Save Pending Changes'
                : isOffline
                  ? lang === 'vi'
                    ? 'Lưu tạm trên thiết bị'
                    : 'Save Offline'
                  : willRequireApproval
                    ? lang === 'vi'
                      ? 'Gửi chờ duyệt'
                      : 'Submit for Approval'
                    : parentTx
                      ? lang === 'vi'
                        ? 'Xác nhận hoàn tác'
                        : 'Confirm Reversal'
                      : t.common.save}
          </button>
        </div>
      </motion.form>
    </div>
  );
};
