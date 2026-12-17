import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  FileSpreadsheet,
  Plus,
  QrCode,
  Share2,
  Split,
  Trash2,
  Upload,
  Webhook,
  X,
} from 'lucide-react';
import {
  ContributionKind,
  ContributionRequest,
  Cycle,
  Fund,
  Lang,
  LedgerTransaction,
  PaymentAccount,
  UnmatchedIncoming,
  WebhookProvider,
  Workspace,
  WorkspaceMember,
} from '../types/ledger.ts';
import {
  formatCurrency,
  formatDate,
  getEffectiveWorkspaceRole,
  getLocalTodayIso,
  parseLocalizedAmount,
} from '../core/ledgerMath.ts';
import { parseStatementFile } from '../core/exportEngine.ts';
import {
  allocateUnmatchedIncoming,
  ingestBankWebhook,
  issueContributionCall,
  markContributionRequestStatus,
  resolveCsvRowExternalId,
  resolveHistoricalContributionRequests,
} from '../services/ledger/recurringAndCollectionService.ts';
import { VietQrCard } from '../components/VietQrCard.tsx';
import { AppSelect } from '../components/AppSelect.tsx';
import { useDict } from '../i18n/translations.ts';

interface CollectionsBankViewProps {
  workspace: Workspace;
  cycle: Cycle | undefined;
  cycles?: Cycle[];
  members: WorkspaceMember[];
  funds: Fund[];
  accounts: PaymentAccount[];
  transactions?: LedgerTransaction[];
  contributionRequests: ContributionRequest[];
  unmatchedIncoming: UnmatchedIncoming[];
  actorMember: WorkspaceMember | undefined;
  lang: Lang;
  advancedMode?: boolean;
  onToast: (msg: string) => void;
  onOpenShareSheet?: (opts?: { scenario?: 'summary' | 'reminder' | 'member'; memberId?: string }) => void;
  onRequestAllHistory?: (needAll: boolean) => void;
}

const MAPPING_STORAGE_KEY = 'cairn_csv_column_mapping_v1';
const REQ_PREVIEW = 8;
const HISTORY_PREVIEW = 6;
const UNMATCHED_PREVIEW = 8;

export const CollectionsBankView: React.FC<CollectionsBankViewProps> = ({
  workspace,
  cycle,
  cycles = [],
  members,
  funds,
  accounts,
  transactions = [],
  contributionRequests,
  unmatchedIncoming,
  actorMember,
  lang,
  advancedMode,
  onToast,
  onOpenShareSheet,
  onRequestAllHistory,
}) => {
  const t = useDict(lang);
  const [subTab, setSubTab] = useState<'calls' | 'reconcile' | 'webhook'>('calls');
  const [busy, setBusy] = useState(false);
  const effectiveRole = getEffectiveWorkspaceRole(workspace, actorMember);
  const isAdmin = effectiveRole === 'OWNER' || effectiveRole === 'ADMIN';
  const canWrite = effectiveRole !== 'VIEWER';
  const isArchived = Boolean(workspace.archived);
  const canAdminWrite = isAdmin && !isArchived;
  const canMemberWrite = canWrite && !isArchived;

  // Contribution call creation (collapsed by default for cleaner layout)
  const [showIssueForm, setShowIssueForm] = useState(false);
  const [callTitle, setCallTitle] = useState('');
  const [callKind, setCallKind] = useState<ContributionKind>('FIXED_QUOTA');
  const [callAmount, setCallAmount] = useState<number>(1000000);
  const [callWeighted, setCallWeighted] = useState(true);
  const [callFundId, setCallFundId] = useState(funds[0]?.id || '');
  const [qrReq, setQrReq] = useState<ContributionRequest | null>(null);

  // Compact filters & pagination
  const [reqFilter, setReqFilter] = useState<'all' | 'pending' | 'paid'>('all');
  const [reqLimit, setReqLimit] = useState(REQ_PREVIEW);
  const [showHistory, setShowHistory] = useState(true);
  const [historyLimit, setHistoryLimit] = useState(HISTORY_PREVIEW);
  const [unmatchedLimit, setUnmatchedLimit] = useState(UNMATCHED_PREVIEW);

  // Webhook simulator state (Advanced Mode Only)
  const [whProvider, setWhProvider] = useState<WebhookProvider>('SEPAY');
  const [whExtId, setWhExtId] = useState(() => `FT${Date.now().toString().slice(-8)}`);
  const [whAmount, setWhAmount] = useState<number>(1500000);
  const [whContent, setWhContent] = useState('');
  const [whSender, setWhSender] = useState('NGUYEN VAN B');
  const [whAccountId, setWhAccountId] = useState(accounts[0]?.id || '');
  const [whResult, setWhResult] = useState('');

  // Unmatched 1-to-Many Allocator
  const [allocItem, setAllocItem] = useState<UnmatchedIncoming | null>(null);
  const [allocRows, setAllocRows] = useState<Array<{ member_id: string; amount: number; request_id: string }>>([]);
  const [allocFundId, setAllocFundId] = useState(funds[0]?.id || '');

  // CSV / Excel Bank Statement Importer
  const [csvFileName, setCsvFileName] = useState('');
  const [csvHeaders, setCsvHeaders] = useState<string[]>([]);
  const [csvRows, setCsvRows] = useState<Record<string, string>[]>([]);
  const [showCsvMapping, setShowCsvMapping] = useState(false);
  const savedMapping = useMemo(() => {
    try {
      return JSON.parse(localStorage.getItem(MAPPING_STORAGE_KEY) || '{}') as Record<string, string>;
    } catch {
      return {};
    }
  }, []);
  const [colRef, setColRef] = useState(savedMapping.colRef || '');
  const [colDate, setColDate] = useState(savedMapping.colDate || '');
  const [colAmount, setColAmount] = useState(savedMapping.colAmount || '');
  const [colDesc, setColDesc] = useState(savedMapping.colDesc || '');
  const [colSender, setColSender] = useState(savedMapping.colSender || '');

  const [scope, setScope] = useState<'cycle' | 'all'>(() => {
    const inCurrent = contributionRequests.some((r) => cycle && r.cycle_id === cycle.id);
    if (!inCurrent && contributionRequests.length > 0) return 'all';
    return 'cycle';
  });

  useEffect(() => {
    onRequestAllHistory?.(scope === 'all');
  }, [scope, onRequestAllHistory]);

  useEffect(() => {
    return () => {
      onRequestAllHistory?.(false);
    };
  }, [onRequestAllHistory]);

  // Reset workspace-scoped forms, selections, and transient modals when switching workspaces
  useEffect(() => {
    setShowIssueForm(false);
    setCallTitle('');
    setQrReq(null);
    setAllocItem(null);
    setAllocRows([]);
    setWhResult('');
    setCsvFileName('');
    setCsvHeaders([]);
    setCsvRows([]);
    setShowCsvMapping(false);
  }, [workspace.id]);

  const prevWorkspaceIdRef = useRef(workspace.id);
  useEffect(() => {
    const switchedWorkspace = prevWorkspaceIdRef.current !== workspace.id;
    prevWorkspaceIdRef.current = workspace.id;
    const firstFundId = funds[0]?.id || '';
    const firstAccId = accounts[0]?.id || '';
    setCallFundId((prev) =>
      !switchedWorkspace && prev && funds.some((f) => f.id === prev) ? prev : firstFundId,
    );
    setAllocFundId((prev) =>
      !switchedWorkspace && prev && funds.some((f) => f.id === prev) ? prev : firstFundId,
    );
    setWhAccountId((prev) =>
      !switchedWorkspace && prev && accounts.some((a) => a.id === prev) ? prev : firstAccId,
    );
  }, [workspace.id, funds, accounts]);

  const cycleById = useMemo(() => new Map(cycles.map((c) => [c.id, c])), [cycles]);

  const cycleRequests = useMemo(
    () =>
      scope === 'all'
        ? contributionRequests
        : contributionRequests.filter((r) => !cycle || r.cycle_id === cycle.id),
    [contributionRequests, cycle, scope],
  );

  const reqCounts = useMemo(() => {
    let paid = 0;
    let verifying = 0;
    let unpaid = 0;
    for (const r of cycleRequests) {
      if (r.status === 'PAID') paid++;
      else {
        if (r.status === 'VERIFYING') verifying++;
        unpaid++;
      }
    }
    return { paid, verifying, unpaid };
  }, [cycleRequests]);

  const visibleRequests = useMemo(() => {
    if (reqFilter === 'paid') return cycleRequests.filter((r) => r.status === 'PAID');
    if (reqFilter === 'pending') return cycleRequests.filter((r) => r.status !== 'PAID');
    return cycleRequests;
  }, [cycleRequests, reqFilter]);

  const staleUnpaid = useMemo(
    () =>
      cycleRequests.filter((r) => {
        if (r.status === 'PAID') return false;
        return cycleById.get(r.cycle_id)?.status === 'CLOSED';
      }),
    [cycleRequests, cycleById],
  );

  const contributionHistory = useMemo(
    () =>
      transactions
        .filter(
          (tx) =>
            tx.tx_type === 'CONTRIBUTION' &&
            tx.status === 'APPROVED' &&
            (scope === 'all' || !cycle || tx.cycle_id === cycle.id),
        )
        .sort((a, b) => b.occurred_at.localeCompare(a.occurred_at)),
    [transactions, cycle, scope],
  );

  const totalContributionHistory = useMemo(
    () => contributionHistory.reduce((s, tx) => s + tx.base_amount, 0),
    [contributionHistory],
  );

  const activeUnmatched = useMemo(
    () => unmatchedIncoming.filter((u) => u.status === 'UNMATCHED'),
    [unmatchedIncoming],
  );

  const bankAcc =
    accounts.find((a) => a.account_type === 'BANK' && Boolean(a.bank_bin.trim()) && Boolean(a.account_number.trim())) ||
    accounts.find((a) => Boolean(a.bank_bin.trim()) && Boolean(a.account_number.trim()));
  const activeMembers = members.filter((m) => m.status === 'ACTIVE');
  const memberById = useMemo(() => new Map(members.map((m) => [m.id, m])), [members]);
  const memberName = (id: string) => memberById.get(id)?.display_name ?? id;

  const handleIssueCall = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !canAdminWrite || !actorMember || !cycle || !callTitle.trim()) return;
    setBusy(true);
    try {
      const count = await issueContributionCall({
        workspace,
        cycle,
        fundId: callFundId || funds[0]?.id || '',
        kind: callKind,
        title: callTitle,
        baseQuotaAmount: callAmount,
        multiplyByWeight: callWeighted,
        dueDate: getLocalTodayIso(7),
        members,
        existingRequests: contributionRequests,
        actor: actorMember,
      });
      setCallTitle('');
      setShowIssueForm(false);
      onToast(
        lang === 'vi'
          ? `Đã tạo ${count} yêu cầu thu quỹ kèm mã VietQR.`
          : `Created ${count} contribution request(s) with VietQR codes.`,
      );
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleSimulateWebhook = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !canAdminWrite || !actorMember || !cycle) return;
    setBusy(true);
    setWhResult('');
    try {
      const res = await ingestBankWebhook({
        workspace,
        cycle,
        provider: whProvider,
        externalTxId: whExtId,
        amount: whAmount,
        transferContent: whContent,
        senderName: whSender,
        paymentAccountId: whAccountId || accounts[0]?.id || '',
        contributionRequests,
        existingUnmatched: unmatchedIncoming,
        existingTransactions: transactions,
        actor: actorMember,
      });
      setWhResult(res.message);
      onToast(res.message);
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const openAllocator = (item: UnmatchedIncoming) => {
    if (!canAdminWrite) return;
    setAllocItem(item);
    const first = activeMembers[0]?.id || '';
    setAllocRows([{ member_id: first, amount: item.amount, request_id: '' }]);
  };

  const handleCommitAllocation = async () => {
    if (busy || !canAdminWrite || !allocItem || !actorMember || !cycle) return;
    setBusy(true);
    try {
      await allocateUnmatchedIncoming({
        workspace,
        cycle,
        item: allocItem,
        fundId: allocFundId || funds[0]?.id || '',
        allocations: allocRows,
        contributionRequests,
        actor: actorMember,
      });
      setAllocItem(null);
      onToast(
        lang === 'vi'
          ? 'Đã phân bổ khoản tiền và ghi nhận đóng quỹ.'
          : 'Allocated transfer and recorded contributions.',
      );
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleCsvUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!canAdminWrite) return;
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = await parseStatementFile(file);
      setCsvFileName(file.name);
      setCsvHeaders(parsed.headers);
      setCsvRows(parsed.rows);
      if (parsed.headers.length > 0) {
        setColRef(parsed.headers.find((h) => /ref|trace|ma.?gd|mã.?gd|ft|so.?gd|code|\bid\b/i.test(h)) || '');
        setColDate(parsed.headers.find((h) => /date|ngay|ngày|time|posted/i.test(h)) || '');
        setColAmount(parsed.headers.find((h) => /amount|tien|tiền|credit|so_tien/i.test(h)) || parsed.headers[1] || parsed.headers[0]);
        setColDesc(parsed.headers.find((h) => /desc|content|noi_dung|nội dung|dien_giai|diễn giải/i.test(h)) || parsed.headers[2] || parsed.headers[0]);
        setColSender(parsed.headers.find((h) => /sender|nguoi|người|name|ten|tên/i.test(h)) || '');
      }
      onToast(lang === 'vi' ? `Đã đọc ${parsed.rows.length} dòng sao kê.` : `Parsed ${parsed.rows.length} rows.`);
    } catch (err) {
      onToast((err as Error).message);
    }
  };

  const resolvedCsvExternalIds = useMemo(() => {
    const occMap = new Map<string, number>();
    return csvRows.map((r) => {
      const rawAmt = parseLocalizedAmount(String(r[colAmount] ?? '')) || 0;
      const desc = colDesc ? String(r[colDesc] || '') : '';
      const sender = colSender ? String(r[colSender] || '') : '';
      const dateStr = colDate ? String(r[colDate] || '') : '';
      return resolveCsvRowExternalId({
        rawRef: colRef ? String(r[colRef] || '') : '',
        date: dateStr,
        amount: Math.round(rawAmt),
        content: desc,
        sender,
        occurrenceMap: occMap,
      });
    });
  }, [csvRows, colRef, colDate, colAmount, colDesc, colSender]);

  const handleImportCsvRows = async () => {
    if (busy || !canAdminWrite || !actorMember || !cycle || csvRows.length === 0) return;
    localStorage.setItem(MAPPING_STORAGE_KEY, JSON.stringify({ colRef, colDate, colAmount, colDesc, colSender }));
    setBusy(true);
    let matchedCount = 0;
    let unmatchedCount = 0;
    let dupCount = 0;
    const workingRequests = contributionRequests.map((r) => ({ ...r }));
    const workingUnmatched = [...unmatchedIncoming];
    const seenExternalIds = new Set<string>(workingUnmatched.map((u) => u.external_tx_id));
    try {
      for (let i = 0; i < csvRows.length; i++) {
        const r = csvRows[i];
        const rawAmt = parseLocalizedAmount(String(r[colAmount] ?? ''));
        if (!rawAmt || rawAmt <= 0) continue;
        const extId = resolvedCsvExternalIds[i] || '';
        const desc = colDesc ? String(r[colDesc] || '') : '';
        const sender = colSender ? String(r[colSender] || '') : 'Sao kê CSV';
        const res = await ingestBankWebhook({
          workspace,
          cycle,
          provider: 'CSV',
          externalTxId: extId,
          amount: Math.round(rawAmt),
          transferContent: desc,
          senderName: sender,
          paymentAccountId: bankAcc?.id || '',
          contributionRequests: workingRequests,
          existingUnmatched: workingUnmatched,
          existingTransactions: transactions,
          seenExternalIds,
          actor: actorMember,
        });
        if (res.duplicate) {
          dupCount++;
        } else {
          seenExternalIds.add(extId);
          if (res.matched) {
            matchedCount++;
            if (res.updatedRequest) {
              const reqIdx = workingRequests.findIndex((item) => item.id === res.updatedRequest!.id);
              if (reqIdx >= 0) workingRequests[reqIdx] = res.updatedRequest;
            }
          } else {
            unmatchedCount++;
            if (res.createdUnmatched) {
              workingUnmatched.push(res.createdUnmatched);
            }
          }
        }
      }
      setCsvRows([]);
      setCsvHeaders([]);
      setCsvFileName('');
      onToast(
        lang === 'vi'
          ? `Nhập sao kê xong: ${matchedCount} tự khớp · ${unmatchedCount} chờ phân loại · ${dupCount} trùng lặp.`
          : `Imported: ${matchedCount} matched, ${unmatchedCount} need review, ${dupCount} duplicates.`,
      );
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const allocSum = allocRows.reduce((s, r) => s + Math.round(r.amount || 0), 0);

  const kindLabel = (kind: ContributionKind) => {
    if (kind === 'FIXED_QUOTA') return lang === 'vi' ? 'Định mức' : 'Quota';
    if (kind === 'TOP_UP') return lang === 'vi' ? 'Bổ sung' : 'Top-up';
    return lang === 'vi' ? 'Tự nguyện' : 'Voluntary';
  };

  const reqStatusLabel = (status: ContributionRequest['status']) => {
    if (status === 'PAID') return lang === 'vi' ? 'Đã đóng' : 'Paid';
    if (status === 'VERIFYING') return lang === 'vi' ? 'Chờ duyệt' : 'Verifying';
    if (status === 'PARTIAL') return lang === 'vi' ? 'Một phần' : 'Partial';
    return lang === 'vi' ? 'Chưa đóng' : 'Unpaid';
  };

  return (
    <div className="space-y-4">
      {isArchived && (
        <div
          role="status"
          className="px-4 py-3 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-900 font-medium"
        >
          {lang === 'vi'
            ? 'Quỹ này đã được lưu trữ (chỉ đọc). Không thể tạo đợt thu, xác nhận đóng quỹ hay đối soát sao kê.'
            : 'This workspace is archived (read-only). Contribution calls, confirmations, and bank reconciliation are disabled.'}
        </div>
      )}

      {/* Compact Header Strip: Tabs + Quick Stats */}
      <div className="bg-white border border-slate-200/95 rounded-2xl p-3 flex flex-wrap items-center justify-between gap-2.5 shadow-xs">
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl overflow-x-auto">
          {[
            {
              id: 'calls' as const,
              label: lang === 'vi' ? `Đợt thu (${cycleRequests.length})` : `Calls (${cycleRequests.length})`,
              badge: 0,
            },
            ...(isAdmin
              ? [
                  {
                    id: 'reconcile' as const,
                    label: lang === 'vi' ? 'Đối soát ngân hàng' : 'Bank Reconcile',
                    badge: activeUnmatched.length,
                  },
                  ...(advancedMode
                    ? [{ id: 'webhook' as const, label: lang === 'vi' ? 'Test Webhook' : 'Test Match', badge: 0 }]
                    : []),
                ]
              : []),
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`min-h-[38px] px-3 rounded-lg text-xs font-semibold whitespace-nowrap inline-flex items-center gap-1.5 transition-colors ${
                subTab === tab.id ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <span>{tab.label}</span>
              {tab.badge > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[11px] font-mono font-bold">
                  {tab.badge}
                </span>
              )}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs font-mono tabular-nums">
          <span className="px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 font-bold">
            {lang === 'vi' ? 'Đã thu' : 'Collected'}: {formatCurrency(totalContributionHistory, workspace.base_currency)}
          </span>
          {reqCounts.unpaid > 0 && (
            <span className="px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 font-semibold">
              {reqCounts.unpaid} {lang === 'vi' ? 'chưa xong' : 'open'}
            </span>
          )}
        </div>
      </div>

      {/* TAB 1: CONTRIBUTION CALLS */}
      {subTab === 'calls' && (
        <div className="space-y-4">
          <section className="bg-white border border-slate-200/95 rounded-2xl overflow-hidden shadow-xs">
            {/* Calls Header + Scope + Issue Toggle */}
            <div className="px-4 py-3 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm sm:text-base font-bold text-slate-900">
                  {lang === 'vi' ? 'Đợt thu quỹ' : 'Contribution Calls'}
                </h3>
                <div className="inline-flex bg-slate-100 p-0.5 rounded-lg gap-0.5 text-[11px] font-semibold">
                  {(
                    [
                      { id: 'all', label: `${lang === 'vi' ? 'Tất cả' : 'All'} (${cycleRequests.length})` },
                      { id: 'pending', label: `${lang === 'vi' ? 'Chưa xong' : 'Open'} (${reqCounts.unpaid})` },
                      { id: 'paid', label: `${lang === 'vi' ? 'Đã đóng' : 'Paid'} (${reqCounts.paid})` },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => {
                        setReqFilter(f.id);
                        setReqLimit(REQ_PREVIEW);
                      }}
                      className={`px-2 py-1 rounded-md transition-colors ${
                        reqFilter === f.id ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex bg-slate-100 p-0.5 rounded-lg gap-0.5 text-[11px] font-semibold">
                  <button
                    type="button"
                    onClick={() => setScope('cycle')}
                    className={`px-2 py-1 rounded-md ${
                      scope === 'cycle' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    {lang === 'vi' ? 'Kỳ này' : 'Cycle'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setScope('all')}
                    className={`px-2 py-1 rounded-md ${
                      scope === 'all' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    {lang === 'vi' ? 'Mọi kỳ' : 'All'}
                  </button>
                </div>

                {canAdminWrite && cycle?.status === 'OPEN' && (
                  <button
                    type="button"
                    onClick={() => setShowIssueForm((v) => !v)}
                    className={`h-8 px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1 transition-colors ${
                      showIssueForm
                        ? 'bg-slate-200 text-slate-800'
                        : 'bg-brand text-white hover:bg-brand-hover'
                    }`}
                  >
                    {showIssueForm ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                    <span>{lang === 'vi' ? 'Tạo đợt thu' : 'New Call'}</span>
                  </button>
                )}
              </div>
            </div>

            {/* Collapsible Create Contribution Call Form */}
            {showIssueForm && canAdminWrite && cycle?.status === 'OPEN' && (
              <form
                onSubmit={handleIssueCall}
                className="p-4 bg-slate-50/80 border-b border-slate-200/80 space-y-3"
              >
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                  <input
                    type="text"
                    required
                    value={callTitle}
                    onChange={(e) => setCallTitle(e.target.value)}
                    placeholder={lang === 'vi' ? 'VD: Thu quỹ tháng 12' : 'Call title'}
                    className="sm:col-span-5 h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs"
                  />
                  <div className="sm:col-span-3">
                    <AppSelect
                      value={callKind}
                      onChange={(val) => setCallKind(val as ContributionKind)}
                      className="w-full h-9 text-xs"
                      options={[
                        { value: 'FIXED_QUOTA', label: lang === 'vi' ? 'Định mức cố định' : 'Fixed Quota' },
                        { value: 'TOP_UP', label: lang === 'vi' ? 'Thu bổ sung' : 'Top-up' },
                        { value: 'VOLUNTARY', label: lang === 'vi' ? 'Đóng tự nguyện' : 'Voluntary' },
                      ]}
                    />
                  </div>
                  <input
                    type="number"
                    min={0}
                    value={callAmount || ''}
                    onChange={(e) => setCallAmount(Math.max(0, Math.round(Number(e.target.value) || 0)))}
                    placeholder={lang === 'vi' ? 'Số tiền' : 'Amount'}
                    className="sm:col-span-2 h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-mono text-right"
                  />
                  <div className="sm:col-span-2">
                    <AppSelect
                      value={callFundId}
                      onChange={setCallFundId}
                      className="w-full h-9 text-xs"
                      options={funds.map((f) => ({ value: f.id, label: f.name }))}
                    />
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={callWeighted}
                      onChange={(e) => setCallWeighted(e.target.checked)}
                      className="w-4 h-4 accent-slate-900"
                    />
                    <span>
                      {lang === 'vi' ? 'Nhân theo hệ số suất chia' : 'Multiply by member weight'}
                    </span>
                  </label>
                  <button
                    type="submit"
                    disabled={busy}
                    className="h-9 px-4 rounded-lg bg-brand text-white hover:bg-brand-hover text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-40"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{lang === 'vi' ? 'Phát hành ngay' : 'Issue Call'}</span>
                  </button>
                </div>
              </form>
            )}

            {/* Legacy Unpaid Cleanup Banner */}
            {staleUnpaid.length > 0 && canAdminWrite && (
              <div className="px-4 py-2.5 bg-amber-50/80 border-b border-amber-200/70 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-amber-900">
                  {lang === 'vi'
                    ? `${staleUnpaid.length} yêu cầu kỳ đã chốt chưa đóng trạng thái.`
                    : `${staleUnpaid.length} legacy requests from closed cycles are still open.`}
                </span>
                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      const count = await resolveHistoricalContributionRequests(
                        workspace.id,
                        staleUnpaid.map((r) => r.id),
                        workspace,
                      );
                      onToast(
                        lang === 'vi'
                          ? `Đã đóng ${count} yêu cầu kỳ cũ.`
                          : `Closed ${count} legacy requests.`,
                      );
                    } catch (err) {
                      onToast((err as Error).message);
                    } finally {
                      setBusy(false);
                    }
                  }}
                  className="px-2.5 py-1 rounded-lg bg-amber-600 text-white hover:bg-amber-700 font-semibold shrink-0 disabled:opacity-50"
                >
                  {lang === 'vi' ? 'Đóng tất cả kỳ cũ' : 'Close Legacy'}
                </button>
              </div>
            )}

            {/* Compact Request Rows */}
            <div className="divide-y divide-slate-100">
              {visibleRequests.slice(0, reqLimit).map((req) => {
                const remaining = Math.max(0, req.expected_amount - req.paid_amount);
                const reqCycle = cycleById.get(req.cycle_id) || cycle;
                const isReqCycleOpen = reqCycle?.status === 'OPEN';
                const isQrOpen = qrReq?.id === req.id;
                const statusDot =
                  req.status === 'PAID'
                    ? 'bg-emerald-500'
                    : req.status === 'VERIFYING' || req.status === 'PARTIAL'
                      ? 'bg-amber-500'
                      : 'bg-slate-300';

                return (
                  <div key={req.id}>
                    <div className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 hover:bg-slate-50/70 transition-colors">
                      <div className="flex items-start sm:items-center gap-2.5 min-w-0 flex-1">
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 mt-1.5 sm:mt-0 ${statusDot}`}
                          title={reqStatusLabel(req.status)}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-sm font-semibold text-slate-900 truncate">
                              {memberName(req.member_id)}
                            </span>
                            <span className="text-[11px] font-mono text-slate-500">{req.reference_code}</span>
                            {scope === 'all' && reqCycle && (
                              <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[11px] font-medium">
                                {reqCycle.name}
                              </span>
                            )}
                            {req.carried_from_cycle_id && req.carried_from_cycle_id !== req.cycle_id && (
                              <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 text-[11px] font-semibold">
                                {lang === 'vi'
                                  ? `Nợ từ ${cycleById.get(req.carried_from_cycle_id)?.name || 'kỳ trước'}`
                                  : `Carried from ${cycleById.get(req.carried_from_cycle_id)?.name || 'previous cycle'}`}
                              </span>
                            )}
                            {!isReqCycleOpen && req.status !== 'PAID' && (
                              <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 text-[11px] font-semibold">
                                {lang === 'vi' ? 'Kỳ đã chốt' : 'Closed'}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 truncate mt-0.5">
                            {req.title} · {kindLabel(req.kind)} · {reqStatusLabel(req.status)}
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2 shrink-0 pl-4 sm:pl-0">
                        <div className="sm:text-right font-mono tabular-nums">
                          <div
                            className={`text-xs font-bold whitespace-nowrap ${
                              req.status === 'PAID' ? 'text-emerald-700' : 'text-slate-900'
                            }`}
                          >
                            {formatCurrency(req.paid_amount, workspace.base_currency)}
                          </div>
                          {req.expected_amount !== req.paid_amount && (
                            <div className="text-[11px] text-slate-400 whitespace-nowrap">
                              / {formatCurrency(req.expected_amount, workspace.base_currency)}
                            </div>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5 flex-wrap justify-end">
                          {remaining > 0 && bankAcc && isReqCycleOpen && (
                            <button
                              type="button"
                              onClick={() => setQrReq(isQrOpen ? null : req)}
                              title="VietQR"
                              aria-label="VietQR"
                              className={`min-w-[38px] min-h-[38px] rounded-lg border inline-flex items-center justify-center transition-colors ${
                                isQrOpen
                                  ? 'border-brand bg-sky-50 text-brand'
                                  : 'border-slate-200 text-emerald-700 hover:bg-slate-50'
                              }`}
                            >
                              <QrCode className="w-4 h-4" />
                            </button>
                          )}
                          {remaining > 0 && isReqCycleOpen && onOpenShareSheet && (
                            <button
                              type="button"
                              onClick={() => onOpenShareSheet({ scenario: 'member', memberId: req.member_id })}
                              title={lang === 'vi' ? 'Nhắc đóng qua Zalo / VietQR' : 'Remind member'}
                              className="min-h-[38px] px-2.5 rounded-lg border border-sky-200 bg-sky-50 hover:bg-sky-100 text-brand text-xs font-semibold inline-flex items-center gap-1"
                            >
                              <Share2 className="w-3.5 h-3.5" />
                              <span>{lang === 'vi' ? 'Nhắc' : 'Remind'}</span>
                            </button>
                          )}
                          {!isAdmin &&
                            (req.status === 'UNPAID' || req.status === 'PARTIAL') &&
                            isReqCycleOpen &&
                            canMemberWrite &&
                            req.member_id === actorMember?.id && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={async () => {
                                  if (busy || !actorMember || !reqCycle) return;
                                  setBusy(true);
                                  try {
                                    await markContributionRequestStatus({
                                      workspace,
                                      cycle: reqCycle,
                                      req,
                                      newStatus: 'VERIFYING',
                                      paymentAccountId: bankAcc?.id || '',
                                      actor: actorMember,
                                    });
                                    onToast(
                                      lang === 'vi'
                                        ? 'Đã báo đã CK — chờ xác nhận.'
                                        : 'Marked as sent.',
                                    );
                                  } catch (err) {
                                    onToast((err as Error).message);
                                  } finally {
                                    setBusy(false);
                                  }
                                }}
                                className="min-h-[38px] px-3 rounded-lg border border-amber-200 bg-amber-50 text-xs font-semibold text-amber-800 hover:bg-amber-100"
                              >
                                {lang === 'vi' ? 'Đã CK' : 'Sent'}
                              </button>
                            )}
                          {req.status !== 'PAID' && isReqCycleOpen && canAdminWrite && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={async () => {
                                if (busy || !actorMember || !reqCycle) return;
                                setBusy(true);
                                try {
                                  await markContributionRequestStatus({
                                    workspace,
                                    cycle: reqCycle,
                                    req,
                                    newStatus: 'PAID',
                                    paymentAccountId: bankAcc?.id || '',
                                    actor: actorMember,
                                  });
                                  if (isQrOpen) setQrReq(null);
                                  onToast(
                                    lang === 'vi'
                                      ? 'Đã xác nhận thu quỹ và ghi vào sổ.'
                                      : 'Confirmed contribution as paid.',
                                  );
                                } catch (err) {
                                  onToast((err as Error).message);
                                } finally {
                                  setBusy(false);
                                }
                              }}
                              className="min-h-[38px] px-3 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 text-xs font-semibold inline-flex items-center gap-1"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>{lang === 'vi' ? 'Thu đủ' : 'Paid'}</span>
                            </button>
                          )}
                          {req.status !== 'PAID' && !isReqCycleOpen && canAdminWrite && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={async () => {
                                setBusy(true);
                                try {
                                  await resolveHistoricalContributionRequests(
                                    workspace.id,
                                    [req.id],
                                    workspace,
                                  );
                                  onToast(
                                    lang === 'vi'
                                      ? 'Đã đóng yêu cầu kỳ cũ.'
                                      : 'Closed legacy request.',
                                  );
                                } catch (err) {
                                  onToast((err as Error).message);
                                } finally {
                                  setBusy(false);
                                }
                              }}
                              className="min-h-[38px] px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
                            >
                              {lang === 'vi' ? 'Đóng cũ' : 'Close'}
                            </button>
                          )}
                        </div>
                      </div>
                    </div>

                    {isQrOpen && bankAcc && (
                      <div className="px-4 pb-3 bg-slate-50/70">
                        <VietQrCard
                          bankBin={bankAcc.bank_bin}
                          bankName={bankAcc.bank_name}
                          accountNumber={bankAcc.account_number}
                          accountHolder={bankAcc.account_holder}
                          amount={remaining}
                          purpose={req.reference_code}
                          cycleStatus={cycle?.status || 'OPEN'}
                          lang={lang}
                          compact
                          onClose={() => setQrReq(null)}
                        />
                      </div>
                    )}
                  </div>
                );
              })}

              {visibleRequests.length === 0 && (
                <div className="p-6 text-center text-xs text-slate-500">
                  {lang === 'vi' ? 'Không có yêu cầu thu quỹ nào phù hợp.' : 'No contribution calls found.'}
                </div>
              )}

              {visibleRequests.length > reqLimit && (
                <div className="p-2.5 text-center bg-slate-50/60">
                  <button
                    type="button"
                    onClick={() => setReqLimit((c) => c + 12)}
                    className="px-3 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
                  >
                    {lang === 'vi'
                      ? `Xem thêm (${visibleRequests.length - reqLimit})`
                      : `Load more (${visibleRequests.length - reqLimit})`}
                  </button>
                </div>
              )}
            </div>
          </section>

          {/* Compact Collapsible Contribution Payment History */}
          <section className="bg-white border border-slate-200/95 rounded-2xl overflow-hidden shadow-xs">
            <button
              type="button"
              onClick={() => setShowHistory((v) => !v)}
              className="w-full px-4 py-3 flex items-center justify-between gap-2 hover:bg-slate-50/70 transition-colors"
            >
              <div className="flex items-center gap-2">
                <h3 className="text-sm sm:text-base font-bold text-slate-900">
                  {lang === 'vi' ? 'Lịch sử đã đóng quỹ' : 'Contribution History'}
                </h3>
                <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[11px] font-mono">
                  {contributionHistory.length}
                </span>
              </div>
              <ChevronDown
                className={`w-4 h-4 text-slate-500 transition-transform ${showHistory ? 'rotate-180' : ''}`}
              />
            </button>

            {showHistory && (
              <div className="border-t border-slate-100 divide-y divide-slate-100">
                {contributionHistory.slice(0, historyLimit).map((tx) => {
                  const txCycle = cycleById.get(tx.cycle_id);
                  return (
                    <div key={tx.id} className="px-4 py-2.5 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900 truncate">
                          {memberName(tx.payer_member_id)}
                          <span className="font-normal text-slate-500"> · {tx.title}</span>
                        </div>
                        <div className="text-[11px] text-slate-400 font-mono tabular-nums mt-0.5 flex items-center gap-1.5">
                          <span>{formatDate(tx.occurred_at)}</span>
                          {scope === 'all' && txCycle && (
                            <span className="px-1.5 py-0.2 rounded bg-slate-100 text-slate-600 font-sans">
                              {txCycle.name}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="text-xs font-bold font-mono tabular-nums text-emerald-700 shrink-0">
                        +{formatCurrency(tx.base_amount, workspace.base_currency)}
                      </div>
                    </div>
                  );
                })}
                {contributionHistory.length === 0 && (
                  <div className="p-6 text-center text-xs text-slate-500">
                    {lang === 'vi' ? 'Chưa có giao dịch đóng quỹ nào.' : 'No contribution transactions yet.'}
                  </div>
                )}
                {contributionHistory.length > historyLimit && (
                  <div className="p-2.5 text-center bg-slate-50/60">
                    <button
                      type="button"
                      onClick={() => setHistoryLimit((c) => c + 12)}
                      className="px-3 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
                    >
                      {lang === 'vi'
                        ? `Xem thêm (${contributionHistory.length - historyLimit})`
                        : `Load more (${contributionHistory.length - historyLimit})`}
                    </button>
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 2: BANK RECONCILIATION (UNMATCHED TRANSFERS + STATEMENT IMPORT) */}
      {subTab === 'reconcile' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200/95 rounded-2xl overflow-hidden shadow-xs">
            <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-sm sm:text-base font-bold text-slate-900">
                  {lang === 'vi' ? 'Chuyển khoản chưa rõ nguồn' : 'Unmatched Incoming Transfers'}
                </h3>
                <p className="text-xs text-slate-500">
                  {lang === 'vi'
                    ? 'Phân bổ nhanh các khoản tiền vào chưa có mã đóng quỹ.'
                    : 'Assign unmatched bank transfers to one or more members.'}
                </p>
              </div>
              {activeUnmatched.length > 0 && (
                <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-xs font-mono font-bold shrink-0">
                  {activeUnmatched.length}
                </span>
              )}
            </div>
            <div className="divide-y divide-slate-100">
              {activeUnmatched.slice(0, unmatchedLimit).map((u) => (
                <div key={u.id} className="px-4 py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-2 text-xs flex-wrap">
                      <span className="font-semibold text-slate-900 truncate">{u.sender_name}</span>
                      <span className="font-mono font-bold text-emerald-700 shrink-0">
                        +{formatCurrency(u.amount, workspace.base_currency)}
                      </span>
                    </div>
                    <div className="text-[11px] font-mono text-slate-500 truncate">
                      {u.provider} · {formatDate(u.created_at)} · &ldquo;{u.transfer_content}&rdquo;
                    </div>
                  </div>
                  {canAdminWrite && (
                    <button
                      type="button"
                      onClick={() => openAllocator(u)}
                      className="min-h-[38px] px-3 rounded-lg bg-brand text-white hover:bg-brand-hover text-xs font-semibold inline-flex items-center gap-1.5 shrink-0"
                    >
                      <Split className="w-3.5 h-3.5" />
                      <span>{lang === 'vi' ? 'Phân bổ' : 'Assign'}</span>
                    </button>
                  )}
                </div>
              ))}
              {activeUnmatched.length === 0 && (
                <div className="p-6 text-center text-xs text-slate-500">
                  {lang === 'vi'
                    ? 'Không có khoản chuyển khoản nào chưa rõ người gửi.'
                    : 'No unmatched incoming bank transfers.'}
                </div>
              )}
              {activeUnmatched.length > unmatchedLimit && (
                <div className="p-2.5 text-center bg-slate-50/60">
                  <button
                    type="button"
                    onClick={() => setUnmatchedLimit((c) => c + 12)}
                    className="min-h-[38px] px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
                  >
                    {lang === 'vi'
                      ? `Xem thêm (${activeUnmatched.length - unmatchedLimit})`
                      : `Load more (${activeUnmatched.length - unmatchedLimit})`}
                  </button>
                </div>
              )}
            </div>
          </div>

          {allocItem && (
            <div
              onClick={(e) => {
                if (e.target === e.currentTarget) setAllocItem(null);
              }}
              className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4"
            >
              <div className="w-full max-w-2xl bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4 shadow-xl max-h-[90vh] overflow-y-auto">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h4 className="text-sm sm:text-base font-bold text-slate-900">
                      {lang === 'vi' ? 'Phân bổ khoản tiền' : 'Assign Transfer'}:{' '}
                      <span className="font-mono text-emerald-700">
                        {formatCurrency(allocItem.amount, workspace.base_currency)}
                      </span>
                    </h4>
                    <p className="text-[11px] text-slate-500 font-mono break-all mt-0.5">
                      {allocItem.transfer_content}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setAllocItem(null)}
                    aria-label={lang === 'vi' ? 'Đóng' : 'Close'}
                    className="min-w-[38px] min-h-[38px] rounded-xl border border-slate-200 text-slate-500 hover:text-slate-900 hover:bg-slate-50 inline-flex items-center justify-center shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-xs font-medium text-slate-600">
                    {lang === 'vi' ? 'Quỹ hạch toán' : 'Target Fund'}
                  </span>
                  <AppSelect
                    value={allocFundId}
                    onChange={setAllocFundId}
                    className="h-9 rounded-lg text-xs"
                    options={funds.map((f) => ({ value: f.id, label: f.name }))}
                  />
                </div>

                <div className="space-y-2">
                  {allocRows.map((row, idx) => (
                    <div key={idx} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                      <AppSelect
                        value={row.member_id}
                        onChange={(val) =>
                          setAllocRows((prev) => prev.map((x, i) => (i === idx ? { ...x, member_id: val } : x)))
                        }
                        className="sm:col-span-5 h-9 text-xs"
                        options={activeMembers.map((m) => ({ value: m.id, label: m.display_name }))}
                      />
                      <AppSelect
                        value={row.request_id}
                        onChange={(val) =>
                          setAllocRows((prev) => prev.map((x, i) => (i === idx ? { ...x, request_id: val } : x)))
                        }
                        className="sm:col-span-4 h-9 text-xs"
                        options={[
                          { value: '', label: lang === 'vi' ? 'Không gắn đợt thu' : 'No request' },
                          ...cycleRequests
                            .filter((r) => r.status !== 'PAID')
                            .map((r) => ({
                              value: r.id,
                              label: `${r.reference_code} (${memberName(r.member_id)})`,
                            })),
                        ]}
                      />
                      <div className="sm:col-span-3 flex items-center gap-1.5">
                        <input
                          type="number"
                          min={0}
                          value={row.amount || ''}
                          onChange={(e) =>
                            setAllocRows((prev) =>
                              prev.map((x, i) => (i === idx ? { ...x, amount: Math.round(Number(e.target.value) || 0) } : x)),
                            )
                          }
                          className="w-full h-9 rounded-lg border border-slate-200 px-2.5 text-xs font-mono text-right"
                        />
                        {allocRows.length > 1 && (
                          <button
                            type="button"
                            onClick={() => setAllocRows((prev) => prev.filter((_, i) => i !== idx))}
                            title={lang === 'vi' ? 'Xóa dòng' : 'Remove row'}
                            aria-label={lang === 'vi' ? 'Xóa dòng' : 'Remove row'}
                            className="min-w-[38px] min-h-[38px] rounded-lg border border-slate-200 text-slate-400 hover:text-rose-600 hover:border-rose-200 inline-flex items-center justify-center shrink-0"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() =>
                      setAllocRows((prev) => [...prev, { member_id: activeMembers[0]?.id || '', amount: 0, request_id: '' }])
                    }
                    className="min-h-[38px] px-2.5 rounded-lg text-xs font-semibold text-emerald-700 hover:bg-emerald-50 inline-flex items-center"
                  >
                    + {lang === 'vi' ? 'Thêm người' : 'Add row'}
                  </button>
                  <div className="flex items-center gap-2">
                    <span
                      className={`text-xs font-mono font-semibold ${
                        allocSum === allocItem.amount ? 'text-emerald-700' : 'text-red-600'
                      }`}
                    >
                      {formatCurrency(allocSum, workspace.base_currency)} / {formatCurrency(allocItem.amount, workspace.base_currency)}
                    </span>
                    <button
                      type="button"
                      onClick={() => setAllocItem(null)}
                      className="min-h-[38px] px-3 rounded-lg border border-slate-200 text-xs font-medium"
                    >
                      {lang === 'vi' ? 'Hủy' : 'Cancel'}
                    </button>
                    <button
                      type="button"
                      disabled={busy || allocSum !== allocItem.amount}
                      onClick={handleCommitAllocation}
                      className="min-h-[38px] px-3.5 rounded-lg bg-brand text-white hover:bg-brand-hover text-xs font-semibold disabled:opacity-40"
                    >
                      {lang === 'vi' ? 'Xác nhận' : 'Commit'}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          <div className="bg-white border border-slate-200/95 rounded-2xl p-4 space-y-3.5 shadow-xs">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2">
                <FileSpreadsheet className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>{lang === 'vi' ? 'Nhập sao kê ngân hàng (.CSV / .XLSX)' : 'Import Bank Statement (.CSV / .XLSX)'}</span>
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {csvFileName
                  ? `${csvFileName} · ${csvRows.length} ${lang === 'vi' ? 'dòng' : 'rows'}`
                  : lang === 'vi'
                    ? 'Tải file sao kê để tự động đối chiếu người đóng quỹ.'
                    : 'Upload bank statement to auto-match member transfers.'}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {csvHeaders.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowCsvMapping((v) => !v)}
                  className="h-9 px-3 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  {showCsvMapping
                    ? lang === 'vi'
                      ? 'Ẩn ghép cột'
                      : 'Hide Mapping'
                    : lang === 'vi'
                      ? 'Ghép cột'
                      : 'Map Columns'}
                </button>
              )}
              {canAdminWrite && (
                <label className="h-9 px-3.5 rounded-lg bg-brand text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer hover:bg-brand-hover">
                  <Upload className="w-3.5 h-3.5" />
                  <span>{csvFileName ? (lang === 'vi' ? 'Chọn file khác' : 'Replace') : lang === 'vi' ? 'Chọn file' : 'Upload'}</span>
                  <input type="file" accept=".csv,.xlsx" onChange={handleCsvUpload} className="hidden" />
                </label>
              )}
            </div>
          </div>

          {csvHeaders.length > 0 && (
            <div className="space-y-3">
              {showCsvMapping && (
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 p-3 rounded-xl bg-slate-50 border border-slate-200/80">
                  {[
                    { label: t.collectionsCsv.refCol, val: colRef, set: setColRef },
                    { label: t.collectionsCsv.dateCol, val: colDate, set: setColDate },
                    { label: t.collectionsCsv.amountCol, val: colAmount, set: setColAmount },
                    { label: t.collectionsCsv.descCol, val: colDesc, set: setColDesc },
                    { label: t.collectionsCsv.senderCol, val: colSender, set: setColSender },
                  ].map((m) => (
                    <div key={m.label} className="space-y-1">
                      <label className="text-[11px] font-medium text-slate-600">{m.label}</label>
                      <AppSelect
                        value={m.val}
                        onChange={m.set}
                        className="w-full h-8 rounded-lg text-xs"
                        options={[
                          { value: '', label: '—' },
                          ...csvHeaders.map((h) => ({ value: h, label: h })),
                        ]}
                      />
                    </div>
                  ))}
                </div>
              )}

              <div
                data-table="true"
                className="border border-slate-200 rounded-xl overflow-x-auto snap-x snap-mandatory"
              >
                <table className="w-full min-w-[440px] text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="py-2 px-3">{lang === 'vi' ? 'Mã GD' : 'Ref'}</th>
                      <th className="py-2 px-3 text-right">{lang === 'vi' ? 'Số tiền' : 'Amount'}</th>
                      <th className="py-2 px-3">{lang === 'vi' ? 'Nội dung' : 'Description'}</th>
                      <th className="py-2 px-3">{lang === 'vi' ? 'Dự kiến' : 'Match'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {csvRows.slice(0, 6).map((r, i) => {
                      const extId = resolvedCsvExternalIds[i] || '';
                      const desc = (r[colDesc] || '').toUpperCase();
                      const isDup =
                        Boolean(extId) &&
                        (unmatchedIncoming.some((u) => u.external_tx_id === extId) ||
                          transactions.some(
                            (tx) => tx.status !== 'REJECTED' && tx.notes.includes(`[BANK_EXT:${extId}]`),
                          ));
                      const willMatch = cycleRequests.some(
                        (req) => req.status !== 'PAID' && req.reference_code && desc.includes(req.reference_code.toUpperCase()),
                      );
                      return (
                        <tr key={i}>
                          <td className="py-2 px-3 font-mono whitespace-nowrap">{extId || `#${i + 1}`}</td>
                          <td className="py-2 px-3 text-right font-mono whitespace-nowrap">{r[colAmount]}</td>
                          <td className="py-2 px-3 truncate max-w-[220px]">{r[colDesc]}</td>
                          <td className="py-2 px-3 font-semibold whitespace-nowrap">
                            {isDup ? (
                              <span className="text-slate-400">{lang === 'vi' ? 'Trùng lặp' : 'Duplicate'}</span>
                            ) : willMatch ? (
                              <span className="text-emerald-700">{lang === 'vi' ? 'Tự khớp' : 'Auto-match'}</span>
                            ) : (
                              <span className="text-amber-700">{lang === 'vi' ? 'Chưa rõ' : 'Review'}</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={busy || isArchived}
                  onClick={handleImportCsvRows}
                  className="min-h-[38px] px-4 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 disabled:opacity-40"
                >
                  {busy
                    ? '...'
                    : lang === 'vi'
                      ? `Nhập ${csvRows.length} dòng`
                      : `Commit ${csvRows.length} Rows`}
                </button>
              </div>
            </div>
          )}
          </div>
        </div>
      )}

      {/* TAB 4: BANK WEBHOOK SIMULATOR (Advanced Mode Only) */}
      {subTab === 'webhook' && advancedMode && (
        <form onSubmit={handleSimulateWebhook} className="bg-white border border-slate-200/95 rounded-2xl p-4 space-y-3.5 shadow-xs">
          <div className="flex items-center gap-2">
            <Webhook className="w-4 h-4 text-emerald-600" />
            <h3 className="text-sm font-bold text-slate-900">
              {lang === 'vi' ? 'Thử tự động khớp chuyển khoản' : 'Test Bank Auto-Matching'}
            </h3>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {cycleRequests
              .filter((r) => r.status !== 'PAID')
              .slice(0, 4)
              .map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => {
                    setWhContent(`CK QUY ${r.reference_code}`);
                    setWhAmount(Math.max(0, r.expected_amount - r.paid_amount));
                    setWhSender(memberName(r.member_id).toUpperCase());
                    setWhExtId(`FT${Date.now().toString().slice(-8)}`);
                  }}
                  className="h-7 px-2.5 rounded-lg border border-slate-200 bg-slate-50 text-[11px] font-mono text-slate-700 hover:bg-slate-100"
                >
                  {r.reference_code}
                </button>
              ))}
            <button
              type="button"
              onClick={() => {
                setWhContent('CHUYEN TIEN DONG QUY HO GIA DINH');
                setWhAmount(3000000);
                setWhSender('TRAN THI LAN');
                setWhExtId(`FT${Date.now().toString().slice(-8)}`);
              }}
              className="h-7 px-2.5 rounded-lg border border-amber-200 bg-amber-50 text-[11px] font-medium text-amber-800"
            >
              {lang === 'vi' ? 'Mẫu thiếu mã' : 'Unmatched Sample'}
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            <AppSelect
              value={whProvider}
              onChange={(val) => setWhProvider(val as WebhookProvider)}
              className="w-full h-9 text-xs"
              options={[
                { value: 'SEPAY', label: 'SePay' },
                { value: 'CASSO', label: 'Casso' },
                { value: 'PAYOS', label: 'payOS' },
              ]}
            />
            <input
              type="text"
              required
              value={whExtId}
              onChange={(e) => setWhExtId(e.target.value)}
              placeholder={lang === 'vi' ? 'Mã GD ngân hàng' : 'Bank Ref ID'}
              className="w-full h-9 rounded-lg border border-slate-200 px-3 text-xs font-mono"
            />
            <input
              type="number"
              required
              min={1}
              value={whAmount || ''}
              onChange={(e) => setWhAmount(Math.max(0, Math.round(Number(e.target.value) || 0)))}
              placeholder={lang === 'vi' ? 'Số tiền' : 'Amount'}
              className="w-full h-9 rounded-lg border border-slate-200 px-3 text-xs font-mono"
            />
            <input
              type="text"
              required
              value={whContent}
              onChange={(e) => setWhContent(e.target.value)}
              placeholder="VD: NGUYEN VAN A CK DN26 M02"
              className="sm:col-span-2 w-full h-9 rounded-lg border border-slate-200 px-3 text-xs font-mono"
            />
            <AppSelect
              value={whAccountId}
              onChange={setWhAccountId}
              className="w-full h-9 text-xs"
              options={accounts.map((a) => ({ value: a.id, label: a.name }))}
            />
          </div>

          <button
            type="submit"
            disabled={busy || !canAdminWrite}
            className="h-9 px-4 rounded-lg bg-brand text-white text-xs font-semibold hover:bg-brand-hover disabled:opacity-40"
          >
            {busy ? '...' : lang === 'vi' ? 'Gửi thử giao dịch' : 'Send Test Transfer'}
          </button>

          {whResult && (
            <div className="text-xs bg-slate-50 border border-slate-200 rounded-xl p-2.5 text-slate-800 font-medium">
              {whResult}
            </div>
          )}
        </form>
      )}
    </div>
  );
};
