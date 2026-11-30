import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  FileSpreadsheet,
  Plus,
  QrCode,
  Split,
  Upload,
  Webhook,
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
import { formatCurrency, formatDate, getLocalTodayIso } from '../core/ledgerMath.ts';
import { parseStatementFile } from '../core/exportEngine.ts';
import {
  allocateUnmatchedIncoming,
  ingestBankWebhook,
  issueContributionCall,
  markContributionRequestStatus,
  resolveHistoricalContributionRequests,
} from '../services/ledgerService.ts';
import { VietQrCard } from '../components/VietQrCard.tsx';
import { AppSelect } from '../components/AppSelect.tsx';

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
}

const MAPPING_STORAGE_KEY = 'cairn_csv_column_mapping_v1';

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
}) => {
  const [subTab, setSubTab] = useState<'calls' | 'webhook' | 'unmatched' | 'csv'>('calls');
  const [busy, setBusy] = useState(false);

  // Contribution call creation
  const [callTitle, setCallTitle] = useState('');
  const [callKind, setCallKind] = useState<ContributionKind>('FIXED_QUOTA');
  const [callAmount, setCallAmount] = useState<number>(1000000);
  const [callWeighted, setCallWeighted] = useState(true);
  const [callFundId, setCallFundId] = useState(funds[0]?.id || '');
  const [qrReq, setQrReq] = useState<ContributionRequest | null>(null);

  // Webhook simulator state
  const [whProvider, setWhProvider] = useState<WebhookProvider>('SEPAY');
  const [whExtId, setWhExtId] = useState(`FT${Date.now().toString().slice(-8)}`);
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
  const [csvHeaders, setCsvHeaders] = useState<string[]>([]);
  const [csvRows, setCsvRows] = useState<Record<string, string>[]>([]);
  const savedMapping = useMemo(() => {
    try {
      return JSON.parse(localStorage.getItem(MAPPING_STORAGE_KEY) || '{}') as Record<string, string>;
    } catch {
      return {};
    }
  }, []);
  const [colRef, setColRef] = useState(savedMapping.colRef || '');
  const [colAmount, setColAmount] = useState(savedMapping.colAmount || '');
  const [colDesc, setColDesc] = useState(savedMapping.colDesc || '');
  const [colSender, setColSender] = useState(savedMapping.colSender || '');

  const [reqLimit, setReqLimit] = useState(15);
  const [historyLimit, setHistoryLimit] = useState(15);
  const [unmatchedLimit, setUnmatchedLimit] = useState(15);

  const [scope, setScope] = useState<'cycle' | 'all'>(() => {
    const inCurrent = contributionRequests.some((r) => cycle && r.cycle_id === cycle.id);
    if (!inCurrent && contributionRequests.length > 0) return 'all';
    const contribInCurrent = transactions.some(
      (tx) => tx.tx_type === 'CONTRIBUTION' && cycle && tx.cycle_id === cycle.id,
    );
    if (!contribInCurrent && transactions.some((tx) => tx.tx_type === 'CONTRIBUTION')) return 'all';
    return 'cycle';
  });

  const cycleNameById = useMemo(() => {
    const m = new Map<string, string>();
    for (const c of cycles) m.set(c.id, c.name);
    return m;
  }, [cycles]);

  const cycleRequests = useMemo(
    () =>
      scope === 'all'
        ? contributionRequests
        : contributionRequests.filter((r) => !cycle || r.cycle_id === cycle.id),
    [contributionRequests, cycle, scope],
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
  const bankAcc = accounts.find((a) => a.account_type === 'BANK') || accounts[0];
  const activeMembers = members.filter((m) => m.status === 'ACTIVE');
  const memberName = (id: string) => members.find((m) => m.id === id)?.display_name ?? id;

  const handleIssueCall = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actorMember || !cycle || !callTitle.trim()) return;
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
        actor: actorMember,
      });
      setCallTitle('');
      onToast(
        lang === 'vi'
          ? `Đã tạo ${count} yêu cầu thu quỹ kèm mã chuyển khoản VietQR.`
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
    if (!actorMember || !cycle) return;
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
    setAllocItem(item);
    const half = Math.floor(item.amount / 2);
    const first = activeMembers[0]?.id || '';
    const second = activeMembers[1]?.id || first;
    setAllocRows(
      activeMembers.length >= 2
        ? [
            { member_id: first, amount: half, request_id: '' },
            { member_id: second, amount: item.amount - half, request_id: '' },
          ]
        : [{ member_id: first, amount: item.amount, request_id: '' }],
    );
  };

  const handleCommitAllocation = async () => {
    if (!allocItem || !actorMember || !cycle) return;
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
          ? 'Đã chia khoản tiền cho thành viên và ghi nhận đóng quỹ.'
          : 'Allocated transfer and recorded contributions.',
      );
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleCsvUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = await parseStatementFile(file);
      setCsvHeaders(parsed.headers);
      setCsvRows(parsed.rows);
      if (parsed.headers.length > 0) {
        setColRef(parsed.headers.find((h) => /ref|id|ma|ft/i.test(h)) || parsed.headers[0]);
        setColAmount(parsed.headers.find((h) => /amount|tien|credit|so_tien/i.test(h)) || parsed.headers[1] || parsed.headers[0]);
        setColDesc(parsed.headers.find((h) => /desc|content|noi_dung|dien_giai/i.test(h)) || parsed.headers[2] || parsed.headers[0]);
        setColSender(parsed.headers.find((h) => /sender|nguoi|name/i.test(h)) || '');
      }
      onToast(lang === 'vi' ? `Đã đọc ${parsed.rows.length} dòng sao kê.` : `Parsed ${parsed.rows.length} rows.`);
    } catch (err) {
      onToast((err as Error).message);
    }
  };

  const handleImportCsvRows = async () => {
    if (!actorMember || !cycle || csvRows.length === 0) return;
    localStorage.setItem(MAPPING_STORAGE_KEY, JSON.stringify({ colRef, colAmount, colDesc, colSender }));
    setBusy(true);
    let matchedCount = 0;
    let unmatchedCount = 0;
    let dupCount = 0;
    try {
      for (let i = 0; i < Math.min(csvRows.length, 30); i++) {
        const r = csvRows[i];
        const rawAmt = Number(String(r[colAmount] || '0').replace(/[^\d.-]/g, ''));
        if (!rawAmt || rawAmt <= 0) continue;
        const extId = String(r[colRef] || `CSV_${Date.now()}_${i}`);
        const desc = String(r[colDesc] || '');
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
          contributionRequests,
          existingUnmatched: unmatchedIncoming,
          actor: actorMember,
        });
        if (res.duplicate) dupCount++;
        else if (res.matched) matchedCount++;
        else unmatchedCount++;
      }
      setCsvRows([]);
      setCsvHeaders([]);
      onToast(
        lang === 'vi'
          ? `Nhập sao kê xong: ${matchedCount} tự khớp · ${unmatchedCount} chờ phân loại · ${dupCount} trùng lặp bỏ qua.`
          : `Imported: ${matchedCount} matched, ${unmatchedCount} need review, ${dupCount} duplicates skipped.`,
      );
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const allocSum = allocRows.reduce((s, r) => s + Math.round(r.amount || 0), 0);

  const kindLabel = (kind: ContributionKind) => {
    if (kind === 'FIXED_QUOTA') return lang === 'vi' ? 'Định mức cố định' : 'Fixed Quota';
    if (kind === 'TOP_UP') return lang === 'vi' ? 'Thu bổ sung' : 'Top-up';
    return lang === 'vi' ? 'Đóng tự nguyện' : 'Voluntary';
  };

  const reqStatusLabel = (status: ContributionRequest['status']) => {
    if (status === 'PAID') return lang === 'vi' ? 'Đã đóng' : 'Paid';
    if (status === 'VERIFYING') return lang === 'vi' ? 'Chờ xác nhận' : 'Verifying';
    if (status === 'PARTIAL') return lang === 'vi' ? 'Đóng một phần' : 'Partial';
    return lang === 'vi' ? 'Chưa đóng' : 'Unpaid';
  };

  return (
    <div className="space-y-5">
      {/* Sub-navigation segmented bar */}
      <div className="flex items-center gap-1.5 p-1 bg-slate-100 rounded-xl overflow-x-auto">
        {[
          { id: 'calls', label: lang === 'vi' ? `Đợt thu quỹ (${cycleRequests.length})` : `Calls (${cycleRequests.length})` },
          {
            id: 'unmatched',
            label:
              lang === 'vi'
                ? `Chuyển khoản chưa rõ người gửi (${activeUnmatched.length})`
                : `Unmatched (${activeUnmatched.length})`,
          },
          { id: 'csv', label: lang === 'vi' ? 'Nhập sao kê ngân hàng' : 'Import Bank Statement' },
          ...(advancedMode
            ? [{ id: 'webhook', label: lang === 'vi' ? 'Thử nhận biến động số dư' : 'Test Auto-Match' }]
            : []),
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setSubTab(tab.id as typeof subTab)}
            className={`min-h-[40px] px-3.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
              subTab === tab.id ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* TAB 1: CONTRIBUTION CALLS */}
      {subTab === 'calls' && (
        <div className="space-y-5">
          <form onSubmit={handleIssueCall} className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3.5">
            <h3 className="text-sm font-bold text-slate-900">
              {lang === 'vi' ? 'Phát hành Đợt Thu Quỹ Mới' : 'Issue Contribution Call'}
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
              <input
                type="text"
                required
                value={callTitle}
                onChange={(e) => setCallTitle(e.target.value)}
                placeholder={lang === 'vi' ? 'VD: Thu quỹ chuyến đi đợt 2' : 'Call title'}
                className="lg:col-span-2 h-10 rounded-xl border border-slate-200 px-3 text-xs"
              />
              <AppSelect
                value={callKind}
                onChange={(val) => setCallKind(val as ContributionKind)}
                options={[
                  { value: 'FIXED_QUOTA', label: lang === 'vi' ? 'Định mức cố định' : 'Fixed Quota' },
                  { value: 'TOP_UP', label: lang === 'vi' ? 'Thu bổ sung' : 'Top-up' },
                  { value: 'VOLUNTARY', label: lang === 'vi' ? 'Đóng tự nguyện' : 'Voluntary' },
                ]}
              />
              <input
                type="number"
                min={0}
                value={callAmount || ''}
                onChange={(e) => setCallAmount(Math.max(0, Math.round(Number(e.target.value) || 0)))}
                className="h-10 rounded-xl border border-slate-200 px-3 text-xs font-mono"
              />
              <AppSelect
                value={callFundId}
                onChange={setCallFundId}
                options={funds.map((f) => ({ value: f.id, label: f.name }))}
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={callWeighted}
                  onChange={(e) => setCallWeighted(e.target.checked)}
                  className="w-4 h-4 accent-slate-900"
                />
                <span>
                  {lang === 'vi'
                    ? 'Nhân theo hệ số từng thành viên / hộ gia đình'
                    : 'Multiply quota by member weight'}
                </span>
              </label>
              <button
                type="submit"
                disabled={busy || cycle?.status !== 'OPEN'}
                className="min-h-[42px] px-4 rounded-xl bg-brand text-white hover:bg-brand-hover text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-40"
              >
                <Plus className="w-4 h-4" />
                <span>{lang === 'vi' ? 'Phát hành đợt thu' : 'Issue Call'}</span>
              </button>
            </div>
          </form>

          {qrReq && bankAcc && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs text-slate-600 px-1">
                <span>
                  VietQR: <strong>{memberName(qrReq.member_id)}</strong> · {qrReq.title}
                </span>
                <button
                  type="button"
                  onClick={() => setQrReq(null)}
                  className="font-semibold text-slate-700 hover:underline"
                >
                  {lang === 'vi' ? 'Đóng mã QR' : 'Hide QR'}
                </button>
              </div>
              <VietQrCard
                bankBin={bankAcc.bank_bin}
                bankName={bankAcc.bank_name}
                accountNumber={bankAcc.account_number}
                accountHolder={bankAcc.account_holder}
                amount={Math.max(0, qrReq.expected_amount - qrReq.paid_amount)}
                purpose={qrReq.reference_code}
                cycleStatus={cycle?.status || 'OPEN'}
                lang={lang}
              />
            </div>
          )}

          {/* Scope Toggle: Current Cycle vs All Cycles */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-slate-900">
              {lang === 'vi'
                ? `Danh sách đợt thu quỹ (${cycleRequests.length})`
                : `Contribution Calls (${cycleRequests.length})`}
            </h3>
            <div className="inline-flex bg-slate-100 p-1 rounded-xl gap-1">
              <button
                type="button"
                onClick={() => setScope('cycle')}
                className={`px-3 py-1 rounded-lg text-xs font-semibold transition-all ${
                  scope === 'cycle' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500 hover:text-slate-700'
                }`}
              >
                {lang === 'vi' ? 'Kỳ đang xem' : 'Current Cycle'}
              </button>
              <button
                type="button"
                onClick={() => setScope('all')}
                className={`px-3 py-1 rounded-lg text-xs font-semibold transition-all ${
                  scope === 'all' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500 hover:text-slate-700'
                }`}
              >
                {lang === 'vi' ? 'Tất cả các kỳ' : 'All Cycles'}
              </button>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden divide-y divide-slate-100">
            {(() => {
              const staleUnpaid = cycleRequests.filter((r) => {
                if (r.status === 'PAID') return false;
                const rc = cycles.find((c) => c.id === r.cycle_id);
                return rc?.status === 'CLOSED';
              });
              if (staleUnpaid.length === 0) return null;
              return (
                <div className="px-4 py-3 bg-amber-50/80 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-amber-900">
                    {lang === 'vi'
                      ? `Có ${staleUnpaid.length} yêu cầu từ các kỳ đã chốt chưa đóng trạng thái (không tự ghi thêm vào sổ kỳ hiện tại).`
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
                        );
                        onToast(
                          lang === 'vi'
                            ? `Đã đóng ${count} yêu cầu thu quỹ kỳ cũ (không làm lệch số dư hiện tại).`
                            : `Closed ${count} legacy requests.`,
                        );
                      } catch (err) {
                        onToast((err as Error).message);
                      } finally {
                        setBusy(false);
                      }
                    }}
                    className="px-3 py-1.5 rounded-lg bg-amber-600 text-white hover:bg-amber-700 font-semibold shrink-0 disabled:opacity-50"
                  >
                    {lang === 'vi' ? 'Đóng tất cả yêu cầu cũ' : 'Close All Legacy'}
                  </button>
                </div>
              );
            })()}
            {cycleRequests.slice(0, reqLimit).map((req) => {
              const remaining = Math.max(0, req.expected_amount - req.paid_amount);
              const reqCycle = cycles.find((c) => c.id === req.cycle_id) || cycle;
              const reqCycleName = cycleNameById.get(req.cycle_id);
              const isReqCycleOpen = reqCycle?.status === 'OPEN';
              return (
                <div key={req.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs text-slate-500 flex flex-wrap items-center gap-1.5">
                      <span className="font-mono font-semibold text-slate-800">{req.reference_code}</span>
                      <span>· {kindLabel(req.kind)} ·</span>
                      <span
                        className={
                          req.status === 'PAID'
                            ? 'text-emerald-700 font-semibold'
                            : req.status === 'VERIFYING'
                              ? 'text-amber-700 font-semibold'
                              : 'text-slate-700 font-semibold'
                        }
                      >
                        {reqStatusLabel(req.status)}
                      </span>
                      {scope === 'all' && reqCycleName && (
                        <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[10px] font-medium">
                          {reqCycleName}
                        </span>
                      )}
                      {!isReqCycleOpen && req.status !== 'PAID' && (
                        <span className="px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-700 text-[10px] font-semibold">
                          {lang === 'vi' ? 'Kỳ đã chốt' : 'Closed Cycle'}
                        </span>
                      )}
                    </div>
                    <div className="text-sm font-semibold text-slate-900">{memberName(req.member_id)}</div>
                    <div className="text-xs text-slate-500">
                      {req.title} · {lang === 'vi' ? 'Đã nộp' : 'Paid'}:{' '}
                      <span className="font-mono text-slate-800">
                        {formatCurrency(req.paid_amount, workspace.base_currency)} /{' '}
                        {formatCurrency(req.expected_amount, workspace.base_currency)}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    {remaining > 0 && bankAcc && isReqCycleOpen && (
                      <button
                        type="button"
                        onClick={() => setQrReq(qrReq?.id === req.id ? null : req)}
                        className="min-h-[38px] px-3 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1"
                      >
                        <QrCode className="w-3.5 h-3.5 text-emerald-600" />
                        <span>VietQR</span>
                      </button>
                    )}
                    {req.status === 'UNPAID' && isReqCycleOpen && (
                      <button
                        type="button"
                        onClick={async () => {
                          if (!actorMember || !reqCycle) return;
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
                              ? 'Đã báo đã chuyển khoản — đang chờ thủ quỹ xác nhận.'
                              : 'Marked as sent — waiting for confirmation.',
                          );
                        }}
                        className="min-h-[38px] px-3 rounded-lg border border-amber-200 bg-amber-50 text-xs font-semibold text-amber-800"
                      >
                        {lang === 'vi' ? 'Báo đã CK' : 'Mark Sent'}
                      </button>
                    )}
                    {req.status !== 'PAID' && isReqCycleOpen && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={async () => {
                          if (!actorMember || !reqCycle) return;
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
                            onToast(
                              lang === 'vi'
                                ? 'Đã xác nhận thu quỹ và cập nhật vào sổ.'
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
                        <span>{lang === 'vi' ? 'Xác nhận đã thu' : 'Confirm Paid'}</span>
                      </button>
                    )}
                    {req.status !== 'PAID' && !isReqCycleOpen && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={async () => {
                          setBusy(true);
                          try {
                            await resolveHistoricalContributionRequests(workspace.id, [req.id]);
                            onToast(
                              lang === 'vi'
                                ? 'Đã đóng yêu cầu kỳ cũ (không ghi thêm vào sổ).'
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
                        {lang === 'vi' ? 'Đóng yêu cầu cũ' : 'Close Legacy'}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
            {cycleRequests.length === 0 && (
              <div className="p-8 text-center text-sm text-slate-500">
                {lang === 'vi' ? 'Chưa có yêu cầu thu quỹ trong kỳ này.' : 'No contribution calls yet.'}
              </div>
            )}
            {cycleRequests.length > reqLimit && (
              <div className="p-3 text-center bg-slate-50/50">
                <button
                  type="button"
                  onClick={() => setReqLimit((c) => c + 15)}
                  className="px-3.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
                >
                  {lang === 'vi'
                    ? `Xem thêm (${cycleRequests.length - reqLimit} yêu cầu)`
                    : `Load more (${cycleRequests.length - reqLimit} remaining)`}
                </button>
              </div>
            )}
          </div>

          {/* Contribution Payment History */}
          <div className="space-y-3 pt-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900">
                {lang === 'vi'
                  ? `Lịch sử các lần đã đóng quỹ (${contributionHistory.length})`
                  : `Contribution Payment History (${contributionHistory.length})`}
              </h3>
              <span className="text-xs font-mono font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-full">
                {lang === 'vi' ? 'Tổng đã thu: ' : 'Total: '}
                {formatCurrency(totalContributionHistory, workspace.base_currency)}
              </span>
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden divide-y divide-slate-100">
              {contributionHistory.slice(0, historyLimit).map((tx) => {
                const txCycleName = cycleNameById.get(tx.cycle_id);
                return (
                  <div key={tx.id} className="p-3.5 sm:px-4 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-slate-900 truncate">
                        {memberName(tx.payer_member_id)}
                      </div>
                      <div className="text-xs text-slate-500 truncate mt-0.5">
                        {tx.title} · <span className="font-mono tabular-nums">{formatDate(tx.occurred_at)}</span>
                        {scope === 'all' && txCycleName && (
                          <span className="ml-1.5 px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[10px] font-medium">
                            {txCycleName}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="text-sm font-bold font-mono tabular-nums text-emerald-700 shrink-0">
                      +{formatCurrency(tx.base_amount, workspace.base_currency)}
                    </div>
                  </div>
                );
              })}
              {contributionHistory.length === 0 && (
                <div className="p-8 text-center text-sm text-slate-500">
                  {lang === 'vi' ? 'Chưa có giao dịch đóng quỹ nào.' : 'No contribution transactions yet.'}
                </div>
              )}
              {contributionHistory.length > historyLimit && (
                <div className="p-3 text-center bg-slate-50/50">
                  <button
                    type="button"
                    onClick={() => setHistoryLimit((c) => c + 15)}
                    className="px-3.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
                  >
                    {lang === 'vi'
                      ? `Xem thêm (${contributionHistory.length - historyLimit} giao dịch)`
                      : `Load more (${contributionHistory.length - historyLimit} remaining)`}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: BANK WEBHOOK SIMULATOR (Advanced Mode Only) */}
      {subTab === 'webhook' && advancedMode && (
        <form onSubmit={handleSimulateWebhook} className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Webhook className="w-4 h-4 text-emerald-600" />
            <h3 className="text-base font-bold text-slate-900">
              {lang === 'vi' ? 'Thử tự động khớp chuyển khoản (SePay / Casso / payOS)' : 'Test Bank Auto-Matching'}
            </h3>
          </div>
          <p className="text-xs text-slate-500">
            {lang === 'vi'
              ? 'Gửi thử một khoản tiền vào để xem hệ thống tự tránh trùng lặp, tự khớp mã người đóng (VD: "DN26 M02") hoặc đưa vào mục chờ phân loại nếu sai nội dung.'
              : 'Send a sample bank transfer to test duplicate prevention, automatic code matching, or routing to manual review.'}
          </p>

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
                  className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 bg-slate-50 text-xs font-mono text-slate-700 hover:bg-slate-100"
                >
                  {lang === 'vi' ? 'Điền nhanh' : 'Fill'}: {r.reference_code}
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
              className="min-h-[34px] px-2.5 rounded-lg border border-amber-200 bg-amber-50 text-xs font-medium text-amber-800"
            >
              {lang === 'vi' ? 'Mẫu thiếu mã chuyển khoản' : 'Fill Unmatched Sample'}
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-600">{lang === 'vi' ? 'Dịch vụ kết nối' : 'Service'}</label>
              <AppSelect
                value={whProvider}
                onChange={(val) => setWhProvider(val as WebhookProvider)}
                className="w-full"
                options={[
                  { value: 'SEPAY', label: 'SePay' },
                  { value: 'CASSO', label: 'Casso' },
                  { value: 'PAYOS', label: 'payOS' },
                ]}
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-600">
                {lang === 'vi' ? 'Mã giao dịch ngân hàng' : 'Bank Reference ID'}
              </label>
              <input
                type="text"
                required
                value={whExtId}
                onChange={(e) => setWhExtId(e.target.value)}
                className="w-full h-10 rounded-xl border border-slate-200 px-3 text-xs font-mono"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-600">{lang === 'vi' ? 'Số tiền chuyển' : 'Transfer Amount'}</label>
              <input
                type="number"
                required
                min={1}
                value={whAmount || ''}
                onChange={(e) => setWhAmount(Math.max(0, Math.round(Number(e.target.value) || 0)))}
                className="w-full h-10 rounded-xl border border-slate-200 px-3 text-xs font-mono"
              />
            </div>
            <div className="sm:col-span-2 space-y-1">
              <label className="text-xs font-medium text-slate-600">{lang === 'vi' ? 'Nội dung chuyển khoản' : 'Transfer Description'}</label>
              <input
                type="text"
                required
                value={whContent}
                onChange={(e) => setWhContent(e.target.value)}
                placeholder="VD: NGUYEN VAN A CK DN26 M02"
                className="w-full h-10 rounded-xl border border-slate-200 px-3 text-xs font-mono"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-600">{lang === 'vi' ? 'Tài khoản nhận' : 'Receiving Account'}</label>
              <AppSelect
                value={whAccountId}
                onChange={setWhAccountId}
                className="w-full"
                options={accounts.map((a) => ({ value: a.id, label: a.name }))}
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={busy}
            className="min-h-[44px] px-5 rounded-xl bg-brand text-white text-xs font-semibold hover:bg-brand-hover"
          >
            {busy ? '...' : lang === 'vi' ? 'Gửi thử giao dịch' : 'Send Test Transfer'}
          </button>

          {whResult && (
            <div className="text-xs bg-slate-50 border border-slate-200 rounded-xl p-3 text-slate-800 font-medium">
              {whResult}
            </div>
          )}
        </form>
      )}

      {/* TAB 3: UNMATCHED INCOMING 1-TO-MANY ALLOCATOR */}
      {subTab === 'unmatched' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden divide-y divide-slate-100">
            {activeUnmatched.slice(0, unmatchedLimit).map((u) => (
              <div key={u.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="text-xs text-slate-500 font-mono">
                    {u.provider} · {u.external_tx_id} · {formatDate(u.created_at)}
                  </div>
                  <div className="text-sm font-semibold text-slate-900">
                    {u.sender_name} ·{' '}
                    <span className="font-mono text-emerald-700">{formatCurrency(u.amount, workspace.base_currency)}</span>
                  </div>
                  <div className="text-xs font-mono text-slate-600">&ldquo;{u.transfer_content}&rdquo;</div>
                </div>
                <button
                  type="button"
                  onClick={() => openAllocator(u)}
                  className="min-h-[40px] px-3.5 rounded-xl bg-brand text-white hover:bg-brand-hover text-xs font-semibold inline-flex items-center gap-1.5 shrink-0"
                >
                  <Split className="w-3.5 h-3.5" />
                  <span>{lang === 'vi' ? 'Chia cho thành viên' : 'Assign to Members'}</span>
                </button>
              </div>
            ))}
            {activeUnmatched.length === 0 && (
              <div className="p-8 text-center text-sm text-slate-500">
                {lang === 'vi'
                  ? 'Không có khoản chuyển khoản nào chưa rõ người gửi.'
                  : 'No unmatched incoming bank transfers.'}
              </div>
            )}
            {activeUnmatched.length > unmatchedLimit && (
              <div className="p-3 text-center bg-slate-50/50">
                <button
                  type="button"
                  onClick={() => setUnmatchedLimit((c) => c + 15)}
                  className="px-3.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
                >
                  {lang === 'vi'
                    ? `Xem thêm (${activeUnmatched.length - unmatchedLimit} khoản)`
                    : `Load more (${activeUnmatched.length - unmatchedLimit} remaining)`}
                </button>
              </div>
            )}
          </div>

          {allocItem && (
            <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h4 className="text-sm font-bold text-slate-900">
                    {lang === 'vi' ? 'Chia khoản chuyển khoản cho thành viên' : 'Assign Transfer to Members'}:{' '}
                    <span className="font-mono text-emerald-700">{formatCurrency(allocItem.amount, workspace.base_currency)}</span>
                  </h4>
                  <p className="text-xs text-slate-500 font-mono">{allocItem.transfer_content}</p>
                </div>
                <AppSelect
                  value={allocFundId}
                  onChange={setAllocFundId}
                  className="h-9 rounded-lg"
                  options={funds.map((f) => ({ value: f.id, label: f.name }))}
                />
              </div>

              <div className="space-y-2">
                {allocRows.map((row, idx) => (
                  <div key={idx} className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                    <AppSelect
                      value={row.member_id}
                      onChange={(val) =>
                        setAllocRows((prev) => prev.map((x, i) => (i === idx ? { ...x, member_id: val } : x)))
                      }
                      className="sm:col-span-5"
                      options={activeMembers.map((m) => ({ value: m.id, label: m.display_name }))}
                    />
                    <AppSelect
                      value={row.request_id}
                      onChange={(val) =>
                        setAllocRows((prev) => prev.map((x, i) => (i === idx ? { ...x, request_id: val } : x)))
                      }
                      className="sm:col-span-4"
                      options={[
                        { value: '', label: lang === 'vi' ? 'Không gắn đợt thu' : 'No request link' },
                        ...cycleRequests
                          .filter((r) => r.status !== 'PAID')
                          .map((r) => ({
                            value: r.id,
                            label: `${r.reference_code} (${memberName(r.member_id)})`,
                          })),
                      ]}
                    />
                    <input
                      type="number"
                      min={0}
                      value={row.amount || ''}
                      onChange={(e) =>
                        setAllocRows((prev) =>
                          prev.map((x, i) => (i === idx ? { ...x, amount: Math.round(Number(e.target.value) || 0) } : x)),
                        )
                      }
                      className="sm:col-span-3 h-10 rounded-xl border border-slate-200 px-3 text-xs font-mono text-right"
                    />
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() =>
                    setAllocRows((prev) => [...prev, { member_id: activeMembers[0]?.id || '', amount: 0, request_id: '' }])
                  }
                  className="text-xs font-semibold text-emerald-700 hover:underline"
                >
                  + {lang === 'vi' ? 'Thêm dòng người nộp' : 'Add Split Row'}
                </button>
                <div className="flex items-center gap-3">
                  <span
                    className={`text-xs font-mono font-semibold ${
                      allocSum === allocItem.amount ? 'text-emerald-700' : 'text-red-600'
                    }`}
                  >
                    {formatCurrency(allocSum, workspace.base_currency)} /{' '}
                    {formatCurrency(allocItem.amount, workspace.base_currency)}
                  </span>
                  <button
                    type="button"
                    onClick={() => setAllocItem(null)}
                    className="h-10 px-3 rounded-xl border border-slate-200 text-xs font-medium"
                  >
                    {lang === 'vi' ? 'Hủy' : 'Cancel'}
                  </button>
                  <button
                    type="button"
                    disabled={busy || allocSum !== allocItem.amount}
                    onClick={handleCommitAllocation}
                    className="h-10 px-4 rounded-xl bg-brand text-white hover:bg-brand-hover text-xs font-semibold disabled:opacity-40"
                  >
                    {lang === 'vi' ? 'Xác nhận phân bổ' : 'Commit Allocation'}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 4: CSV / EXCEL STATEMENT IMPORTER */}
      {subTab === 'csv' && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div>
              <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
                <span>{lang === 'vi' ? 'Nhập file sao kê ngân hàng (.CSV / .XLSX)' : 'Import Bank Statement (.CSV / .XLSX)'}</span>
              </h3>
              <p className="text-xs text-slate-500">
                {lang === 'vi'
                  ? 'Chọn cột tương ứng với file ngân hàng, xem trước kết quả và tự động khớp người đóng quỹ.'
                  : 'Match columns to your bank file, preview results, and auto-match member payments.'}
              </p>
            </div>
            <label className="min-h-[44px] px-4 rounded-xl bg-brand text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer hover:bg-brand-hover">
              <Upload className="w-4 h-4" />
              <span>{lang === 'vi' ? 'Chọn file .CSV / .XLSX' : 'Upload .CSV / .XLSX'}</span>
              <input type="file" accept=".csv,.xlsx" onChange={handleCsvUpload} className="hidden" />
            </label>
          </div>

          {csvHeaders.length > 0 && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                {[
                  { label: lang === 'vi' ? 'Mã giao dịch' : 'Reference ID', val: colRef, set: setColRef },
                  { label: lang === 'vi' ? 'Số tiền' : 'Amount', val: colAmount, set: setColAmount },
                  { label: lang === 'vi' ? 'Nội dung chuyển khoản' : 'Description', val: colDesc, set: setColDesc },
                  { label: lang === 'vi' ? 'Người gửi (Tuỳ chọn)' : 'Sender (Optional)', val: colSender, set: setColSender },
                ].map((m) => (
                  <div key={m.label} className="space-y-1">
                    <label className="text-[11px] font-medium text-slate-600">{m.label}</label>
                    <AppSelect
                      value={m.val}
                      onChange={m.set}
                      className="w-full h-9 rounded-lg"
                      options={[
                        { value: '', label: '—' },
                        ...csvHeaders.map((h) => ({ value: h, label: h })),
                      ]}
                    />
                  </div>
                ))}
              </div>

              <div
                data-table="true"
                className="border border-slate-200 rounded-xl overflow-x-auto snap-x snap-mandatory"
              >
                <table className="w-full min-w-[460px] text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200">
                    <tr>
                      <th className="py-2 px-3 snap-start">{lang === 'vi' ? 'Mã GD' : 'Ref'}</th>
                      <th className="py-2 px-3 text-right snap-start">{lang === 'vi' ? 'Số tiền' : 'Amount'}</th>
                      <th className="py-2 px-3 snap-start">{lang === 'vi' ? 'Nội dung' : 'Description'}</th>
                      <th className="py-2 px-3 snap-start">{lang === 'vi' ? 'Dự kiến' : 'Preview'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {csvRows.slice(0, 8).map((r, i) => {
                      const extId = r[colRef] || '';
                      const desc = (r[colDesc] || '').toUpperCase();
                      const isDup = unmatchedIncoming.some((u) => u.external_tx_id === extId);
                      const willMatch = cycleRequests.some(
                        (req) => req.status !== 'PAID' && req.reference_code && desc.includes(req.reference_code.toUpperCase()),
                      );
                      return (
                        <tr key={i}>
                          <td className="py-2 px-3 font-mono snap-start whitespace-nowrap">{extId || `#${i + 1}`}</td>
                          <td className="py-2 px-3 text-right font-mono snap-start whitespace-nowrap">{r[colAmount]}</td>
                          <td className="py-2 px-3 truncate max-w-[240px] snap-start">{r[colDesc]}</td>
                          <td className="py-2 px-3 font-semibold whitespace-nowrap">
                            {isDup ? (
                              <span className="text-slate-400">{lang === 'vi' ? 'Đã có trước đó' : 'Duplicate'}</span>
                            ) : willMatch ? (
                              <span className="text-emerald-700">{lang === 'vi' ? 'Tự động khớp' : 'Auto-match'}</span>
                            ) : (
                              <span className="text-amber-700">{lang === 'vi' ? 'Chưa rõ người gửi' : 'Needs review'}</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <button
                type="button"
                disabled={busy}
                onClick={handleImportCsvRows}
                className="min-h-[44px] px-5 rounded-xl bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700"
              >
                {busy ? '...' : lang === 'vi' ? `Xác nhận nhập ${csvRows.length} dòng sao kê` : `Commit ${csvRows.length} Rows`}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
