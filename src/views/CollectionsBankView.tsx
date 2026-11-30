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
  PaymentAccount,
  UnmatchedIncoming,
  WebhookProvider,
  Workspace,
  WorkspaceMember,
} from '../types/ledger.ts';
import { formatCurrency } from '../core/ledgerMath.ts';
import { parseStatementFile } from '../core/exportEngine.ts';
import {
  allocateUnmatchedIncoming,
  ingestBankWebhook,
  issueContributionCall,
  markContributionRequestStatus,
} from '../services/ledgerService.ts';
import { VietQrCard } from '../components/VietQrCard.tsx';

interface CollectionsBankViewProps {
  workspace: Workspace;
  cycle: Cycle | undefined;
  members: WorkspaceMember[];
  funds: Fund[];
  accounts: PaymentAccount[];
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
  members,
  funds,
  accounts,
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

  const cycleRequests = useMemo(
    () => contributionRequests.filter((r) => !cycle || r.cycle_id === cycle.id),
    [contributionRequests, cycle],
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
        dueDate: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
        members,
        actor: actorMember,
      });
      setCallTitle('');
      onToast(
        lang === 'vi'
          ? `Đã phát hành ${count} yêu cầu thu quỹ kèm mã đối soát VietQR.`
          : `Issued ${count} contribution request(s).`,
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
      onToast(lang === 'vi' ? 'Đã phân bổ 1-nhiều và ghi sổ CONTRIBUTION thành công.' : 'Allocated unmatched transfer.');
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
          ? `Nhập sao kê xong: ${matchedCount} khớp tự động · ${unmatchedCount} vào UNMATCHED · ${dupCount} trùng lặp bỏ qua.`
          : `Imported: ${matchedCount} matched, ${unmatchedCount} unmatched, ${dupCount} duplicates skipped.`,
      );
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const allocSum = allocRows.reduce((s, r) => s + Math.round(r.amount || 0), 0);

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
                ? `Tiền vào chưa đối soát (${activeUnmatched.length})`
                : `Unmatched (${activeUnmatched.length})`,
          },
          { id: 'csv', label: lang === 'vi' ? 'Nhập sao kê CSV / Excel' : 'CSV / Excel Import' },
          ...(advancedMode
            ? [{ id: 'webhook', label: lang === 'vi' ? 'Giả lập Webhook (Kiểm thử)' : 'Webhook Simulator' }]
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
              <select
                value={callKind}
                onChange={(e) => setCallKind(e.target.value as ContributionKind)}
                className="h-10 rounded-xl border border-slate-200 px-2.5 text-xs bg-white"
              >
                <option value="FIXED_QUOTA">{lang === 'vi' ? 'Định mức cố định' : 'Fixed Quota'}</option>
                <option value="TOP_UP">{lang === 'vi' ? 'Thu bổ sung' : 'Top-up'}</option>
                <option value="VOLUNTARY">{lang === 'vi' ? 'Đóng tự nguyện' : 'Voluntary'}</option>
              </select>
              <input
                type="number"
                min={0}
                value={callAmount || ''}
                onChange={(e) => setCallAmount(Math.max(0, Math.round(Number(e.target.value) || 0)))}
                className="h-10 rounded-xl border border-slate-200 px-3 text-xs font-mono"
              />
              <select
                value={callFundId}
                onChange={(e) => setCallFundId(e.target.value)}
                className="h-10 rounded-xl border border-slate-200 px-2.5 text-xs bg-white"
              >
                {funds.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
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

          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden divide-y divide-slate-100">
            {cycleRequests.map((req) => {
              const remaining = Math.max(0, req.expected_amount - req.paid_amount);
              return (
                <div key={req.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs text-slate-500">
                      <span className="font-mono font-semibold text-slate-800">{req.reference_code}</span> · {req.kind} ·{' '}
                      <span
                        className={
                          req.status === 'PAID'
                            ? 'text-emerald-700 font-semibold'
                            : req.status === 'VERIFYING'
                              ? 'text-amber-700 font-semibold'
                              : 'text-slate-700 font-semibold'
                        }
                      >
                        {req.status}
                      </span>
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
                    {remaining > 0 && bankAcc && (
                      <button
                        type="button"
                        onClick={() => setQrReq(qrReq?.id === req.id ? null : req)}
                        className="min-h-[38px] px-3 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1"
                      >
                        <QrCode className="w-3.5 h-3.5 text-emerald-600" />
                        <span>VietQR</span>
                      </button>
                    )}
                    {req.status === 'UNPAID' && (
                      <button
                        type="button"
                        onClick={async () => {
                          if (!actorMember || !cycle) return;
                          await markContributionRequestStatus({
                            workspace,
                            cycle,
                            req,
                            newStatus: 'VERIFYING',
                            paymentAccountId: bankAcc?.id || '',
                            actor: actorMember,
                          });
                          onToast(lang === 'vi' ? 'Đã báo đã chuyển khoản (VERIFYING).' : 'Marked VERIFYING.');
                        }}
                        className="min-h-[38px] px-3 rounded-lg border border-amber-200 bg-amber-50 text-xs font-semibold text-amber-800"
                      >
                        {lang === 'vi' ? 'Báo đã CK' : 'Mark Sent'}
                      </button>
                    )}
                    {req.status !== 'PAID' && cycle?.status === 'OPEN' && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={async () => {
                          if (!actorMember || !cycle) return;
                          setBusy(true);
                          try {
                            await markContributionRequestStatus({
                              workspace,
                              cycle,
                              req,
                              newStatus: 'PAID',
                              paymentAccountId: bankAcc?.id || '',
                              actor: actorMember,
                            });
                            onToast(lang === 'vi' ? 'Đã xác nhận thu quỹ và ghi sổ CONTRIBUTION.' : 'Confirmed PAID.');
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
                  </div>
                </div>
              );
            })}
            {cycleRequests.length === 0 && (
              <div className="p-8 text-center text-sm text-slate-500">
                {lang === 'vi' ? 'Chưa có yêu cầu thu quỹ trong kỳ này.' : 'No contribution calls yet.'}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: BANK WEBHOOK SIMULATOR (Advanced Mode Only) */}
      {subTab === 'webhook' && advancedMode && (
        <form onSubmit={handleSimulateWebhook} className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Webhook className="w-4 h-4 text-emerald-600" />
            <h3 className="text-base font-bold text-slate-900">
              {lang === 'vi' ? 'Giả lập Webhook Ngân hàng (SePay / Casso / payOS)' : 'Bank Webhook Reconciliation Simulator'}
            </h3>
          </div>
          <p className="text-xs text-slate-500">
            {lang === 'vi'
              ? 'Kiểm tra cơ chế chống trùng mã giao dịch (idempotency), tự động khớp mã đối soát (VD: "DN26 M02") hoặc đưa vào hàng đợi UNMATCHED_INCOMING nếu sai nội dung.'
              : 'Tests external_tx_id idempotency, auto-matches reference codes into CONTRIBUTION entries, or routes unknown transfers to UNMATCHED_INCOMING.'}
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
              {lang === 'vi' ? 'Mẫu sai cú pháp (→ UNMATCHED)' : 'Fill Unmatched Sample'}
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-600">Provider</label>
              <select
                value={whProvider}
                onChange={(e) => setWhProvider(e.target.value as WebhookProvider)}
                className="w-full h-10 rounded-xl border border-slate-200 px-3 text-xs bg-white"
              >
                <option value="SEPAY">SePay Webhook</option>
                <option value="CASSO">Casso Webhook</option>
                <option value="PAYOS">payOS Webhook</option>
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-600">External Tx ID (Idempotency Key)</label>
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
              <select
                value={whAccountId}
                onChange={(e) => setWhAccountId(e.target.value)}
                className="w-full h-10 rounded-xl border border-slate-200 px-3 text-xs bg-white"
              >
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <button
            type="submit"
            disabled={busy}
            className="min-h-[44px] px-5 rounded-xl bg-brand text-white text-xs font-semibold hover:bg-brand-hover"
          >
            {busy ? '...' : lang === 'vi' ? 'Bắn sự kiện Webhook đối soát' : 'Dispatch Bank Webhook'}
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
            {activeUnmatched.map((u) => (
              <div key={u.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="text-xs text-slate-500 font-mono">
                    {u.provider} · {u.external_tx_id} · {u.created_at.slice(0, 10)}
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
                  <span>{lang === 'vi' ? 'Phân bổ 1-Nhiều' : '1-to-Many Allocate'}</span>
                </button>
              </div>
            ))}
            {activeUnmatched.length === 0 && (
              <div className="p-8 text-center text-sm text-slate-500">
                {lang === 'vi'
                  ? 'Không có khoản chuyển khoản chưa định danh (UNMATCHED_INCOMING).'
                  : 'No unmatched incoming bank transfers.'}
              </div>
            )}
          </div>

          {allocItem && (
            <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h4 className="text-sm font-bold text-slate-900">
                    {lang === 'vi' ? 'Phân bổ khoản chuyển 1-Nhiều' : '1-to-Many Allocation'}:{' '}
                    <span className="font-mono text-emerald-700">{formatCurrency(allocItem.amount, workspace.base_currency)}</span>
                  </h4>
                  <p className="text-xs text-slate-500 font-mono">{allocItem.transfer_content}</p>
                </div>
                <select
                  value={allocFundId}
                  onChange={(e) => setAllocFundId(e.target.value)}
                  className="h-9 rounded-lg border border-slate-200 px-2.5 text-xs bg-white"
                >
                  {funds.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-2">
                {allocRows.map((row, idx) => (
                  <div key={idx} className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                    <select
                      value={row.member_id}
                      onChange={(e) =>
                        setAllocRows((prev) => prev.map((x, i) => (i === idx ? { ...x, member_id: e.target.value } : x)))
                      }
                      className="sm:col-span-5 h-10 rounded-xl border border-slate-200 px-2.5 text-xs bg-white"
                    >
                      {activeMembers.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.display_name}
                        </option>
                      ))}
                    </select>
                    <select
                      value={row.request_id}
                      onChange={(e) =>
                        setAllocRows((prev) => prev.map((x, i) => (i === idx ? { ...x, request_id: e.target.value } : x)))
                      }
                      className="sm:col-span-4 h-10 rounded-xl border border-slate-200 px-2.5 text-xs bg-white"
                    >
                      <option value="">{lang === 'vi' ? 'Không gắn đợt thu' : 'No request link'}</option>
                      {cycleRequests
                        .filter((r) => r.status !== 'PAID')
                        .map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.reference_code} ({memberName(r.member_id)})
                          </option>
                        ))}
                    </select>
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
                <span>{lang === 'vi' ? 'Nhập sao kê ngân hàng (CSV / .XLSX)' : 'Bank Statement CSV / Excel Importer'}</span>
              </h3>
              <p className="text-xs text-slate-500">
                {lang === 'vi'
                  ? 'Ánh xạ cột linh hoạt (tự lưu cấu hình), kiểm tra trùng lặp dry-run và tự khớp mã đối soát.'
                  : 'Flexible column mapping with saved presets, dry-run preview, and automatic reference matching.'}
              </p>
            </div>
            <label className="min-h-[44px] px-4 rounded-xl bg-brand text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer hover:bg-brand-hover">
              <Upload className="w-4 h-4" />
              <span>{lang === 'vi' ? 'Chọn file .CSV / .XLSX' : 'Upload .CSV / .XLSX'}</span>
              <input type="file" accept=".csv,.xlsx,.xls" onChange={handleCsvUpload} className="hidden" />
            </label>
          </div>

          {csvHeaders.length > 0 && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                {[
                  { label: 'Mã GD (Ref ID)', val: colRef, set: setColRef },
                  { label: 'Số tiền (Amount)', val: colAmount, set: setColAmount },
                  { label: 'Nội dung CK', val: colDesc, set: setColDesc },
                  { label: 'Người gửi (Tuỳ chọn)', val: colSender, set: setColSender },
                ].map((m) => (
                  <div key={m.label} className="space-y-1">
                    <label className="text-[11px] font-medium text-slate-600">{m.label}</label>
                    <select
                      value={m.val}
                      onChange={(e) => m.set(e.target.value)}
                      className="w-full h-9 rounded-lg border border-slate-200 px-2 text-xs bg-white"
                    >
                      <option value="">—</option>
                      {csvHeaders.map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>

              <div className="border border-slate-200 rounded-xl overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200">
                    <tr>
                      <th className="py-2 px-3">Ref</th>
                      <th className="py-2 px-3 text-right">Amount</th>
                      <th className="py-2 px-3">Description</th>
                      <th className="py-2 px-3">Dry-Run</th>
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
                          <td className="py-2 px-3 font-mono">{extId || `#${i + 1}`}</td>
                          <td className="py-2 px-3 text-right font-mono">{r[colAmount]}</td>
                          <td className="py-2 px-3 truncate max-w-[240px]">{r[colDesc]}</td>
                          <td className="py-2 px-3 font-semibold">
                            {isDup ? (
                              <span className="text-slate-400">DUPLICATE</span>
                            ) : willMatch ? (
                              <span className="text-emerald-700">AUTO-MATCH</span>
                            ) : (
                              <span className="text-amber-700">UNMATCHED</span>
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
