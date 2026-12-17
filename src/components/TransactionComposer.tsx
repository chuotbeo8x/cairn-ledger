import React, { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { ChevronDown, Clock, FileCode2, SlidersHorizontal, WifiOff, X } from 'lucide-react';
import { MemberSplitGrid } from './composer/MemberSplitGrid.tsx';
import {
  Cycle,
  Fund,
  FundPermission,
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
  computeCycleMetrics,
  formatCurrency,
  generateId,
  getLocalTodayIso,
  getMemberSubGroupIds,
  toLocalDateKey,
} from '../core/ledgerMath.ts';
import { confirmPoolOverdraft } from '../core/poolOverdraft.ts';
import { coerceExpensePayer, getEffectiveSettlementMode, getExpenseSourcePolicy } from '../core/expenseSource.ts';
import { computeSha256Hex, parseVietnameseEInvoiceXml } from '../core/exportEngine.ts';
import { reportClientError } from '../core/errorTelemetry.ts';
import { getActiveUid } from '../services/ledger/shared.ts';
import {
  enqueueReceipt,
  ensureDriveAccessFromTap,
} from '../services/receiptBackup/receiptBackupService.ts';
import { useReceiptBackupState } from '../hooks/useReceiptBackup.ts';
import { enqueueOfflineTx } from '../core/offlineDb.ts';
import {
  doesTransactionRequireApproval,
  postLedgerTransaction,
  updatePendingTransaction,
} from '../services/ledger/transactionService.ts';
import { formatText, useDict } from '../i18n/translations.ts';
import { useOnlineStatus } from '../hooks/usePWAInstall.ts';
import { PlatformBridge } from '../core/platformBridge.ts';
import { loadUserPreferences } from '../core/userPreferences.ts';
import { parseQuickEntry } from '../core/quickEntryParser.ts';
import type { TransactionDraft } from './QuickTransactionSheet.tsx';
import { AppSelect } from './AppSelect.tsx';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock.ts';
import { useEscapeKey } from '../hooks/useEscapeKey.ts';
import {
  getBottomSheetOverlayStyle,
  getBottomSheetPanelMaxHeight,
  useVisualViewport,
} from '../hooks/useVisualViewport.ts';
import { isLocalStorageMode } from '../lib/localMode.ts';

interface TransactionComposerProps {
  open: boolean;
  onClose: () => void;
  workspace: Workspace;
  cycle: Cycle | undefined;
  actorMember: WorkspaceMember | undefined;
  members: WorkspaceMember[];
  /** Giao dịch của kỳ đang mở, để hỏi lại khi khoản chi làm Quỹ chung âm. */
  transactions?: LedgerTransaction[];
  subGroups?: SubGroup[];
  funds: Fund[];
  fundPermissions?: FundPermission[];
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
  transactions = [],
  subGroups = [],
  funds,
  fundPermissions = [],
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
  useBodyScrollLock(open);
  const vp = useVisualViewport(open);
  const browserOnline = useOnlineStatus();
  const isOffline = !isLocalStorageMode() && (!browserOnline || simulatedOffline);
  const [submitting, setSubmitting] = useState(false);
  useEscapeKey(open && !submitting, onClose);

  const activeMembers = useMemo(() => members.filter((m) => m.status === 'ACTIVE'), [members]);
  const sourceTx = editingTx || parentTx || null;

  const isPersonal = workspace.mode === 'PERSONAL';
  const isOrg = workspace.mode === 'ORGANIZATION';

  // Nguồn chi theo cơ chế quyết toán của quỹ (dùng chung với Ghi nhanh qua core/expenseSource).
  const poolBalance = useMemo(
    () => (cycle ? computeCycleMetrics(cycle, members, transactions).pool_balance : 0),
    [cycle, members, transactions],
  );
  const expenseSourcePolicy = useMemo(
    () =>
      getExpenseSourcePolicy({
        settlementMode: getEffectiveSettlementMode(workspace, cycle),
        poolBalance,
        recorderId: actorMember?.id || activeMembers[0]?.id || '',
        keepPayerId: editingTx?.tx_type === 'EXPENSE' ? editingTx.payer_member_id : undefined,
      }),
    [workspace, cycle, poolBalance, actorMember?.id, activeMembers, editingTx],
  );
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
  const [notes, setNotes] = useState(editingTx?.notes || initialDraft?.notes || '');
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
  const [payerMemberId, setPayerMemberId] = useState<string>(() => {
    if (editingTx) return editingTx.payer_member_id;
    if (parentTx?.tx_type === 'ADVANCE') {
      return parentTx.splits[0]?.member_id || actorMember?.id || SYSTEM_POOL_ID;
    }
    if (parentTx?.payer_member_id) return parentTx.payer_member_id;
    const startsAsExpense = (initialDraft?.txType || initialTxType || 'EXPENSE') === 'EXPENSE' && !isPersonal;
    if (initialDraft?.payerMemberId) {
      return startsAsExpense
        ? coerceExpensePayer(initialDraft.payerMemberId, expenseSourcePolicy)
        : initialDraft.payerMemberId;
    }
    if (initialDraft?.txType === 'CONTRIBUTION' && !isOrg) {
      return actorMember?.id || activeMembers[0]?.id || SYSTEM_POOL_ID;
    }
    if (startsAsExpense) return expenseSourcePolicy.defaultPayerId;
    return SYSTEM_POOL_ID;
  });
  const [fundId, setFundId] = useState<string>(() => {
    if (editingTx) return editingTx.fund_id;
    if (initialDraft?.fundId) return initialDraft.fundId;
    if (parentTx?.tx_type === 'TRANSFER') {
      return parentTx.to_fund_id || parentTx.fund_id || funds[0]?.id || '';
    }
    if (parentTx?.fund_id) return parentTx.fund_id;
    const isAdminActor = actorMember?.base_role === 'OWNER' || actorMember?.base_role === 'ADMIN';
    if (!isAdminActor && actorMember && fundPermissions.length > 0) {
      const firstWritable = funds.find((f) => {
        const fp = fundPermissions.find((p) => p.fund_id === f.id && p.member_id === actorMember.id);
        return !fp || fp.role !== 'VIEWER';
      });
      if (firstWritable) return firstWritable.id;
    }
    return funds[0]?.id || '';
  });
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
      : initialDraft?.accountId
        ? initialDraft.accountId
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
  // The picked file itself, kept so it can be backed up to Google Drive after saving.
  const [receiptBlob, setReceiptBlob] = useState<File | null>(null);
  const receiptBackup = useReceiptBackupState();
  const [occurredAt, setOccurredAt] = useState(() =>
    editingTx?.occurred_at
      ? toLocalDateKey(editingTx.occurred_at)
      : initialDraft?.occurredAt || getLocalTodayIso(),
  );
  const [errorMsg, setErrorMsg] = useState('');
  const [showMoreFields, setShowMoreFields] = useState<boolean>(() =>
    Boolean(
      editingTx?.notes ||
        initialDraft?.notes ||
        editingTx?.e_invoice_number ||
        editingTx?.e_invoice_tax_code ||
        parentTx ||
        (editingTx && editingTx.original_currency !== workspace.base_currency) ||
        (initialDraft?.occurredAt && initialDraft.occurredAt !== getLocalTodayIso()) ||
        (editingTx?.occurred_at && toLocalDateKey(editingTx.occurred_at) !== getLocalTodayIso()),
    ),
  );

  const activeFundPermission = useMemo(() => {
    if (!actorMember || actorMember.base_role === 'OWNER' || actorMember.base_role === 'ADMIN') return undefined;
    return fundPermissions.find((fp) => fp.fund_id === fundId && fp.member_id === actorMember.id);
  }, [actorMember, fundId, fundPermissions]);

  const selectableFunds = useMemo(() => {
    if (!actorMember || actorMember.base_role === 'OWNER' || actorMember.base_role === 'ADMIN') {
      return funds;
    }
    const filtered = funds.filter((f) => {
      const fp = fundPermissions.find((p) => p.fund_id === f.id && p.member_id === actorMember.id);
      return !fp || fp.role !== 'VIEWER';
    });
    return filtered.length > 0 ? filtered : funds;
  }, [actorMember, funds, fundPermissions]);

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
    setReceiptBlob(file);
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
        memberIds: activeMembers
          .filter((m) => getMemberSubGroupIds(m).includes(sg.id))
          .map((m) => m.id),
      }))
      .filter((b) => b.memberIds.length > 0);
    const unassignedIds = activeMembers
      .filter((m) => !getMemberSubGroupIds(m).some((gid) => nameMap.has(gid)))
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

  const queueReceiptBackup = async (params: {
    transactionId: string;
    awaitingTransaction: boolean;
    title: string;
    baseAmount: number;
    occurredAt: string;
  }) => {
    if (!receiptBlob || !actorMember) return;
    try {
      const data = await receiptBlob.arrayBuffer();
      const sha256 = await computeSha256Hex(data);
      await enqueueReceipt({
        data,
        fileName: receiptBlob.name.slice(0, 200),
        mimeType: receiptBlob.type,
        sha256,
        transactionId: params.transactionId,
        awaitingTransaction: params.awaitingTransaction,
        workspaceId: workspace.id,
        workspaceName: workspace.name,
        ownerUid: getActiveUid() || actorMember.user_id || '',
        uploaderName: actorMember.display_name,
        occurredAt: params.occurredAt,
        baseAmount: params.baseAmount,
        title: params.title,
        taxCode: taxCode.trim(),
        invoiceNumber: invoiceNo.trim(),
      });
    } catch (err) {
      // The transaction is already saved; only the backup copy is missing.
      reportClientError('Runtime', err, { operationType: 'receipt-backup-enqueue' });
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setErrorMsg('');
    if (workspace.archived) {
      setErrorMsg(
        lang === 'vi'
          ? 'Quỹ đã lưu trữ nên không thể ghi hoặc sửa giao dịch.'
          : 'This workspace is archived and read-only.',
      );
      return;
    }
    if (!cycle || !actorMember) {
      setErrorMsg(lang === 'vi' ? 'Chưa chọn kỳ quỹ đang hoạt động.' : 'No active cycle selected.');
      return;
    }
    if (!title.trim()) {
      setErrorMsg(lang === 'vi' ? 'Vui lòng nhập diễn giải giao dịch.' : 'Please enter a title.');
      return;
    }
    if (originalCurrency !== workspace.base_currency && (!Number.isFinite(exchangeRate) || exchangeRate <= 0)) {
      setErrorMsg(lang === 'vi' ? 'Tỷ giá quy đổi phải lớn hơn 0.' : 'Exchange rate must be greater than 0.');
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

    if (receiptBlob && !isOffline) {
      // Must start inside the tap: Google only opens its permission popup from a user action.
      void ensureDriveAccessFromTap();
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
    const poolCanCover = await confirmPoolOverdraft({
      cycle,
      members,
      transactions,
      txType,
      payerMemberId: effectivePayer,
      amount: baseAmount,
      currency: workspace.base_currency,
      lang,
    });
    if (!poolCanCover) {
      setSubmitting(false);
      return;
    }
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
          fundPermissions,
        });
        await queueReceiptBackup({
          transactionId: editingTx.id,
          awaitingTransaction: false,
          title: title.trim(),
          baseAmount,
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
        if (cycle.status !== 'OPEN') {
          setErrorMsg(
            lang === 'vi'
              ? `Kỳ quỹ "${cycle.name}" không còn ở trạng thái Đang mở nên không thể lưu ngoại tuyến.`
              : `Cycle "${cycle.name}" is no longer OPEN for offline queueing.`,
          );
          return;
        }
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
          ...(txType === 'TRANSFER' && toFundId ? { to_fund_id: toFundId } : {}),
          payment_account_id: accountId,
          ...(txType === 'TRANSFER' && toAccountId ? { to_payment_account_id: toAccountId } : {}),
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
        await queueReceiptBackup({
          transactionId: queued.client_tx_id,
          awaitingTransaction: true,
          title: queued.title,
          baseAmount,
          occurredAt,
        });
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
        fundPermissions,
      });
      await queueReceiptBackup({
        transactionId: created.id,
        awaitingTransaction: false,
        title: created.title,
        baseAmount: created.base_amount,
        occurredAt: created.occurred_at,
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

  const sheetMaxHeight = getBottomSheetPanelMaxHeight(vp, 12);

  return (
    <div
      style={getBottomSheetOverlayStyle(vp)}
      className="fixed inset-0 z-50 flex items-end lg:items-stretch lg:justify-end"
    >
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
        style={{
          contain: 'layout style paint',
          ...(sheetMaxHeight ? { maxHeight: sheetMaxHeight } : {}),
        }}
        className="relative z-10 w-full lg:max-w-xl bg-white rounded-t-3xl lg:rounded-none lg:rounded-l-2xl border-t lg:border-t-0 lg:border-l border-slate-200 flex flex-col max-h-[92dvh] lg:max-h-screen shadow-2xl will-change-transform transform-gpu"
      >
        {/* Mobile grab handle */}
        <div className="pt-3 pb-1 lg:hidden shrink-0">
          <div className="w-10 h-1.5 bg-slate-200 rounded-full mx-auto" />
        </div>

        {/* Header */}
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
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
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-5 py-4 space-y-3.5">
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
              } else if (type === 'CONTRIBUTION' && !isOrg && !isPersonal && payerMemberId === SYSTEM_POOL_ID) {
                setPayerMemberId(actorMember?.id || activeMembers[0]?.id || SYSTEM_POOL_ID);
              } else if (isOrg && type === 'SETTLE_ADVANCE' && payerMemberId === SYSTEM_POOL_ID) {
                setPayerMemberId(actorMember?.id || activeMembers[0]?.id || SYSTEM_POOL_ID);
              } else if (type === 'EXPENSE' && !isOrg && !isPersonal) {
                setPayerMemberId(coerceExpensePayer(payerMemberId, expenseSourcePolicy));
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
          {!editingTx && !parentTx && !initialDraft && (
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
                  ...(txType !== 'CONTRIBUTION' &&
                  txType !== 'SETTLE_ADVANCE' &&
                  (txType !== 'EXPENSE' || expenseSourcePolicy.showPool)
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
                      txType === 'EXPENSE' && expenseSourcePolicy.memberIsReimbursed
                        ? formatText(t.expenseSource.memberReimbursed, { name: m.display_name })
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
            <MemberSplitGrid
              txType={txType}
              lang={lang}
              baseCurrency={workspace.base_currency}
              baseAmount={baseAmount}
              activeMembers={activeMembers}
              splitMode={splitMode}
              onChangeSplitMode={setSplitMode}
              selectedBeneficiaries={selectedBeneficiaries}
              onChangeSelectedBeneficiaries={setSelectedBeneficiaries}
              onToggleBeneficiary={toggleBeneficiary}
              onQuickSelectGroup={handleQuickSelectGroup}
              subGroupBuckets={subGroupBuckets}
              subGroupNameById={subGroupNameById}
              weightMap={weightMap}
              onChangeWeightMap={setWeightMap}
              exactMap={exactMap}
              onChangeExactMap={setExactMap}
              pctMap={pctMap}
              onChangePctMap={setPctMap}
              splitPreview={splitPreview}
              memberName={memberName}
            />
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
                      options={selectableFunds.map((f) => ({ value: f.id, label: f.name }))}
                    />
                    {activeFundPermission?.role === 'VIEWER' && (
                      <p className="text-[11px] text-red-600 font-medium">
                        {lang === 'vi'
                          ? 'Bạn chỉ có quyền Xem trên quỹ này.'
                          : 'You only have Viewer access on this fund.'}
                      </p>
                    )}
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
                    {receiptBlob && receiptBackup.configured && !receiptBackup.connection && (
                      <p className="text-[11px] text-amber-800">
                        {lang === 'vi'
                          ? 'Kết nối Google Drive trong Cài đặt để cất hóa đơn an toàn.'
                          : 'Connect Google Drive in Settings to keep receipts safe.'}
                      </p>
                    )}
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
        <div className="p-4 border-t border-slate-200 bg-white pb-safe flex items-center gap-2.5 shrink-0">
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
