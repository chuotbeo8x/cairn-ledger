import React, { useMemo, useState } from 'react';
import {
  Archive,
  CheckCircle2,
  FileSpreadsheet,
  Image as ImageIcon,
  Printer,
  Search,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  AuditLog,
  Cycle,
  ExportBundle,
  Fund,
  Lang,
  LedgerTransaction,
  PaymentAccount,
  PublicBundleHash,
  SYSTEM_POOL_ID,
  Workspace,
  WorkspaceMember,
} from '../types/ledger.ts';
import {
  computeCycleMetrics,
  computeSettlementPlan,
  formatCurrency,
} from '../core/ledgerMath.ts';
import { AppSelect } from '../components/AppSelect.tsx';
import {
  buildAuditZipBundle,
  buildLedgerWorkbook,
  computeSha256Hex,
  renderSettlementCardPng,
} from '../core/exportEngine.ts';
import { PlatformBridge } from '../core/platformBridge.ts';
import {
  ImmutabilityProbeResult,
  registerExportBundle,
  runLiveDatabaseImmutabilityProbe,
  verifyPublicBundleHash,
} from '../services/ledgerService.ts';
import { useDict } from '../i18n/translations.ts';

interface AuditExportsViewProps {
  workspace: Workspace;
  cycle: Cycle | undefined;
  members: WorkspaceMember[];
  funds: Fund[];
  accounts: PaymentAccount[];
  transactions: LedgerTransaction[];
  auditLogs: AuditLog[];
  exportBundles: ExportBundle[];
  actorMember: WorkspaceMember | undefined;
  lang: Lang;
  advancedMode?: boolean;
  onToast: (msg: string) => void;
}

export const AuditExportsView: React.FC<AuditExportsViewProps> = ({
  workspace,
  cycle,
  members,
  funds,
  accounts,
  transactions,
  auditLogs,
  exportBundles,
  actorMember,
  lang,
  advancedMode,
  onToast,
}) => {
  const t = useDict(lang);
  const [busyExport, setBusyExport] = useState('');
  const [probeResult, setProbeResult] = useState<ImmutabilityProbeResult | null>(null);
  const [probing, setProbing] = useState(false);

  // SHA-256 verification lookup
  const [hashInput, setHashInput] = useState('');
  const [verifiedBundle, setVerifiedBundle] = useState<PublicBundleHash | null | 'NOT_FOUND'>(null);

  // Vietnamese Accounting Voucher Modal
  const [voucherType, setVoucherType] = useState<'RECEIPT' | 'PAYMENT' | 'CASHBOOK' | null>(null);
  const [voucherTxId, setVoucherTxId] = useState('');
  const [visibleAuditCount, setVisibleAuditCount] = useState(20);

  const metrics = useMemo(() => computeCycleMetrics(cycle, members, transactions), [cycle, members, transactions]);
  const transfers = useMemo(
    () =>
      computeSettlementPlan({
        positions: metrics.member_positions,
        poolBalance: metrics.pool_balance,
        algorithm: cycle?.settlement_mode === 'P2P_ONLY' ? 'P2P_MIN_TRANSFERS' : 'POOL_SETTLEMENT',
        billingMode: 'SEPARATE',
      }),
    [metrics, cycle],
  );

  const cycleTxs = useMemo(
    () =>
      transactions
        .filter((tx) => !cycle || tx.cycle_id === cycle.id)
        .sort((a, b) => a.server_seq - b.server_seq),
    [transactions, cycle],
  );
  const memberName = (id: string) =>
    id === SYSTEM_POOL_ID ? t.common.pool : members.find((m) => m.id === id)?.display_name ?? id;

  const handleExportXlsx = async () => {
    if (!cycle || !actorMember) return;
    setBusyExport('xlsx');
    try {
      const wb = await buildLedgerWorkbook({
        workspace,
        cycle,
        members,
        funds,
        accounts,
        transactions,
        metrics,
        transfers,
        lang,
      });
      const hash = await computeSha256Hex(wb.uint8);
      PlatformBridge.triggerBlobDownload(wb.blob, wb.filename);
      await registerExportBundle({
        workspace,
        cycle,
        bundleType: 'XLSX',
        filename: wb.filename,
        sha256Hash: hash,
        txCount: cycleTxs.length,
        totalVolume: metrics.total_expenses + metrics.total_contributions,
        actor: actorMember,
      });
      setHashInput(hash);
      onToast(lang === 'vi' ? `Đã xuất Excel 4 sheet (${wb.filename}).` : `Exported ${wb.filename}`);
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setBusyExport('');
    }
  };

  const handleExportZip = async () => {
    if (!cycle || !actorMember) return;
    setBusyExport('zip');
    try {
      const res = await buildAuditZipBundle({
        workspace,
        cycle,
        members,
        funds,
        accounts,
        transactions,
        auditLogs,
        metrics,
        transfers,
        lang,
      });
      PlatformBridge.triggerBlobDownload(res.blob, res.filename);
      await registerExportBundle({
        workspace,
        cycle,
        bundleType: 'AUDIT_ZIP',
        filename: res.filename,
        sha256Hash: res.sha256,
        txCount: res.txCount,
        totalVolume: res.totalVolume,
        actor: actorMember,
      });
      setHashInput(res.sha256);
      onToast(
        lang === 'vi'
          ? `Đã xuất Gói Kiểm toán .ZIP & đăng ký SHA-256 (${res.sha256.slice(0, 12)}...).`
          : `Exported Audit Bundle & registered SHA-256.`,
      );
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setBusyExport('');
    }
  };

  const handleExportPng = async () => {
    if (!cycle) return;
    setBusyExport('png');
    try {
      const bankAcc = accounts.find((a) => a.account_type === 'BANK') || accounts[0];
      const blob = await renderSettlementCardPng({
        workspaceName: workspace.name,
        cycleName: cycle.name,
        cycleCode: cycle.code,
        cycleStatus: cycle.status,
        currency: workspace.base_currency,
        poolBalance: metrics.pool_balance,
        totalExpenses: metrics.total_expenses,
        members: metrics.member_positions.map((p) => ({ name: p.display_name, net: p.net_position })),
        transfers: transfers.map((tr) => ({
          from: memberName(tr.from_member_id),
          to: memberName(tr.to_member_id),
          amount: tr.amount,
        })),
        vietQr: bankAcc
          ? {
              bankBin: bankAcc.bank_bin,
              bankName: bankAcc.bank_name,
              accountNumber: bankAcc.account_number,
              accountHolder: bankAcc.account_holder,
              purpose: `${cycle.code} QUYETTOAN`,
            }
          : undefined,
      });
      await PlatformBridge.shareContent({
        title: `${workspace.name} — ${cycle.name}`,
        text: `Tổng kết ${workspace.name} (${cycle.name})`,
        fileBlob: blob,
        filename: `QuyetToan_${cycle.code}.png`,
      });
      onToast(lang === 'vi' ? 'Đã tạo & chia sẻ/tải ảnh PNG quyết toán.' : 'Generated PNG settlement card.');
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setBusyExport('');
    }
  };

  const handleRunProbe = async () => {
    setProbing(true);
    try {
      const approvedTx = transactions.find((tx) => tx.status === 'APPROVED');
      const res = await runLiveDatabaseImmutabilityProbe(workspace.id, auditLogs[0]?.id, approvedTx?.id);
      setProbeResult(res);
      onToast(
        lang === 'vi'
          ? 'Đã hoàn tất kiểm thử chặn UPDATE/DELETE trực tiếp trên tầng cơ sở dữ liệu.'
          : 'Completed live database immutability probe.',
      );
    } finally {
      setProbing(false);
    }
  };

  const handleVerifyHash = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hashInput.trim()) return;
    const found = await verifyPublicBundleHash(hashInput.trim());
    setVerifiedBundle(found ?? 'NOT_FOUND');
  };

  const selectedVoucherTx =
    cycleTxs.find((x) => x.id === voucherTxId) ||
    cycleTxs.find((x) => (voucherType === 'RECEIPT' ? x.tx_type === 'CONTRIBUTION' : x.tx_type === 'EXPENSE')) ||
    cycleTxs[0];

  return (
    <div className="space-y-6">
      {/* Export Center */}
      <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
        <div>
          <h3 className="text-base font-bold text-slate-900">
            {lang === 'vi' ? 'Trung tâm Xuất Chứng từ & Gói Kiểm toán SHA-256' : 'Exports, Accounting Vouchers & SHA-256 Bundles'}
          </h3>
          <p className="text-xs text-slate-500">
            {lang === 'vi'
              ? 'Xuất sổ Excel 4 sheet công thức động, gói kiểm toán .zip có mã băm SHA-256, ảnh quyết toán Zalo và mẫu Phiếu Thu / Phiếu Chi / Sổ Quỹ theo Thông tư 200.'
              : 'Export 4-sheet dynamic-formula Excel, SHA-256 verifiable .zip Audit Bundles, Zalo PNG cards, and Vietnamese Accounting Vouchers.'}
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <button
            type="button"
            disabled={busyExport !== ''}
            onClick={handleExportPng}
            className="p-4 rounded-xl border border-slate-200 hover:bg-slate-50 text-left space-y-1.5"
          >
            <ImageIcon className="w-5 h-5 text-emerald-600" />
            <div className="text-sm font-bold text-slate-900">
              {busyExport === 'png' ? '...' : lang === 'vi' ? 'Ảnh PNG Quyết toán' : 'PNG Summary Card'}
            </div>
            <div className="text-xs text-slate-500">
              {lang === 'vi' ? 'Khổ dọc kèm VietQR chia sẻ Zalo' : 'Vertical card with VietQR'}
            </div>
          </button>

          <button
            type="button"
            disabled={busyExport !== ''}
            onClick={handleExportXlsx}
            className="p-4 rounded-xl border border-slate-200 hover:bg-slate-50 text-left space-y-1.5"
          >
            <FileSpreadsheet className="w-5 h-5 text-emerald-600" />
            <div className="text-sm font-bold text-slate-900">
              {busyExport === 'xlsx' ? '...' : lang === 'vi' ? 'Sổ Excel 4 Sheet (.xlsx)' : '4-Sheet Excel (.xlsx)'}
            </div>
            <div className="text-xs text-slate-500">
              {lang === 'vi' ? 'Công thức động SUMIF & Net_i' : 'Live Excel SUMIF & Net formulas'}
            </div>
          </button>

          <button
            type="button"
            disabled={busyExport !== ''}
            onClick={handleExportZip}
            className="p-4 rounded-xl border border-slate-200 hover:bg-slate-50 text-left space-y-1.5"
          >
            <Archive className="w-5 h-5 text-slate-900" />
            <div className="text-sm font-bold text-slate-900">
              {busyExport === 'zip' ? '...' : lang === 'vi' ? 'Gói Kiểm toán (.zip)' : 'Audit Bundle (.zip)'}
            </div>
            <div className="text-xs text-slate-500">
              {lang === 'vi' ? 'Excel + Audit CSV + Chứng từ + SHA-256' : 'Excel + Audit CSV + Receipts + SHA-256'}
            </div>
          </button>

          <button
            type="button"
            onClick={() => setVoucherType('CASHBOOK')}
            className="p-4 rounded-xl border border-slate-200 hover:bg-slate-50 text-left space-y-1.5"
          >
            <Printer className="w-5 h-5 text-slate-900" />
            <div className="text-sm font-bold text-slate-900">
              {lang === 'vi' ? 'Chứng từ Kế toán VN' : 'VN Accounting Vouchers'}
            </div>
            <div className="text-xs text-slate-500">
              {lang === 'vi' ? 'Phiếu Thu, Phiếu Chi, Sổ Quỹ (TT 200)' : 'Receipt, Payment & Cash Book'}
            </div>
          </button>
        </div>

        {/* SHA-256 Verifier */}
        <form onSubmit={handleVerifyHash} className="pt-3 border-t border-slate-100 space-y-2.5">
          <div className="text-xs font-semibold text-slate-700">
            {lang === 'vi' ? 'Tra cứu & Xác thực toàn vẹn mã SHA-256 gói kiểm toán' : 'Verify Audit Bundle SHA-256 Digest'}
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={hashInput}
                onChange={(e) => setHashInput(e.target.value)}
                placeholder={lang === 'vi' ? 'Dán mã băm SHA-256 (64 ký tự hex)...' : 'Paste 64-char SHA-256 hex digest...'}
                className="w-full h-10 pl-9 pr-3 rounded-xl border border-slate-200 text-xs font-mono"
              />
            </div>
            <button
              type="submit"
              className="min-h-[40px] px-4 rounded-xl bg-brand text-white hover:bg-brand-hover text-xs font-semibold shrink-0"
            >
              {lang === 'vi' ? 'Xác thực SHA-256' : 'Verify Hash'}
            </button>
          </div>
          {verifiedBundle && verifiedBundle !== 'NOT_FOUND' && (
            <div className="text-xs bg-emerald-50 border border-emerald-200 rounded-xl p-3 text-emerald-900 space-y-0.5">
              <div className="font-bold flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                <span>{lang === 'vi' ? 'HỢP LỆ — Đã đối khớp trên Sổ đăng ký Kiểm toán' : 'VERIFIED — Authentic Export Bundle'}</span>
              </div>
              <div className="font-mono">
                {verifiedBundle.workspace_name} · {verifiedBundle.cycle_name} · {verifiedBundle.filename} ·{' '}
                {verifiedBundle.tx_count} GD · {formatCurrency(verifiedBundle.total_volume, workspace.base_currency)}
              </div>
            </div>
          )}
          {verifiedBundle === 'NOT_FOUND' && (
            <div className="text-xs bg-red-50 border border-red-200 rounded-xl p-3 text-red-800 font-medium">
              {lang === 'vi' ? 'Không tìm thấy mã SHA-256 này trong hệ thống.' : 'No matching SHA-256 bundle found.'}
            </div>
          )}
        </form>

        {exportBundles.length > 0 && (
          <div className="pt-2 border-t border-slate-100 divide-y divide-slate-100 text-xs">
            {exportBundles.slice(0, 5).map((b) => (
              <div key={b.id} className="py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                <div>
                  <span className="font-semibold text-slate-800">{b.filename}</span>{' '}
                  <span className="text-slate-500">({b.bundle_type} · {b.created_at.slice(0, 10)})</span>
                </div>
                <button
                  type="button"
                  onClick={() => setHashInput(b.sha256_hash)}
                  className="font-mono text-[11px] text-emerald-700 hover:underline text-left"
                >
                  SHA-256: {b.sha256_hash.slice(0, 20)}...
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Live Database-Layer Immutability Verification (Advanced Mode Only) */}
      {advancedMode && (
        <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3.5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-600" />
                <span>{lang === 'vi' ? 'Kiểm chứng Bất biến Tầng Cơ sở Dữ liệu (Kiểm thử)' : 'Live Database-Layer Immutability Probe'}</span>
              </h3>
              <p className="text-xs text-slate-500">
                {lang === 'vi'
                  ? 'Thực thi trực tiếp 4 lệnh tấn công giả lập (UPDATE/DELETE audit_logs & sửa số tiền/xóa giao dịch APPROVED) để chứng minh tầng DB chặn tuyệt đối.'
                  : 'Runs 4 real adversarial mutation probes against live database security rules to prove strict rejection.'}
              </p>
            </div>
            <button
              type="button"
              disabled={probing}
              onClick={handleRunProbe}
              className="min-h-[42px] px-4 rounded-xl bg-brand text-white text-xs font-semibold hover:bg-brand-hover shrink-0"
            >
              {probing ? '...' : lang === 'vi' ? 'Chạy kiểm thử tầng DB' : 'Run Live DB Probe'}
            </button>
          </div>

          {probeResult && (
            <div className="space-y-1.5 pt-2 border-t border-slate-100">
              {probeResult.details.map((line, i) => (
                <div
                  key={i}
                  className={`text-xs font-mono px-3 py-2 rounded-lg border ${
                    line.startsWith('PASS')
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : 'bg-amber-50 border-amber-200 text-amber-900'
                  }`}
                >
                  {line}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Append-Only Audit Trail */}
      <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-slate-700" />
            <span>{lang === 'vi' ? 'Lịch sử hoạt động & Kiểm toán' : 'Activity & Audit History'}</span>
          </h3>
          <span className="font-mono text-xs text-slate-500">{auditLogs.length}</span>
        </div>

        <div className="divide-y divide-slate-100 max-h-[420px] overflow-y-auto">
          {auditLogs.slice(0, visibleAuditCount).map((log) => (
            <div key={log.id} className="px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-xs">
              <div className="min-w-0">
                <span className="font-mono font-semibold text-slate-900">{log.action}</span>
                <span className="text-slate-400"> · </span>
                <span className="text-slate-700">{log.actor_name}</span>
                <span className="text-slate-400"> · </span>
                <span className="font-mono text-slate-500">{log.entity_type}</span>
                {log.new_summary && <div className="text-slate-600 mt-0.5 truncate">{log.new_summary}</div>}
              </div>
              <div className="font-mono text-[11px] text-slate-400 shrink-0">
                {log.created_at.slice(0, 19).replace('T', ' ')}
              </div>
            </div>
          ))}
          {auditLogs.length > visibleAuditCount && (
            <div className="p-3 text-center bg-slate-50/60">
              <button
                type="button"
                onClick={() => setVisibleAuditCount((c) => c + 20)}
                className="px-3.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
              >
                {lang === 'vi'
                  ? `Xem thêm (${auditLogs.length - visibleAuditCount} nhật ký)`
                  : `Load more (${auditLogs.length - visibleAuditCount} more)`}
              </button>
            </div>
          )}
        </div>
      </section>

      {/* Vietnamese Accounting Voucher Printable Modal (Phiếu Thu / Phiếu Chi / Sổ Quỹ TT 200) */}
      {voucherType && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 no-print">
              <div className="flex items-center gap-1.5">
                {(['RECEIPT', 'PAYMENT', 'CASHBOOK'] as const).map((vt) => (
                  <button
                    key={vt}
                    type="button"
                    onClick={() => setVoucherType(vt)}
                    className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold ${
                      voucherType === vt ? 'bg-brand text-white hover:bg-brand-hover' : 'bg-slate-100 text-slate-700'
                    }`}
                  >
                    {vt === 'RECEIPT' ? 'Phiếu Thu' : vt === 'PAYMENT' ? 'Phiếu Chi' : 'Sổ Quỹ Tiền Mặt'}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2">
                {voucherType !== 'CASHBOOK' && (
                  <AppSelect
                    value={voucherTxId || selectedVoucherTx?.id || ''}
                    onChange={setVoucherTxId}
                    className="h-9 rounded-lg max-w-[220px]"
                    options={cycleTxs.map((tx) => ({
                      value: tx.id,
                      label: `#${tx.server_seq} · ${tx.title}`,
                    }))}
                  />
                )}
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="min-h-[36px] px-3 rounded-lg bg-emerald-600 text-white text-xs font-semibold inline-flex items-center gap-1"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>{lang === 'vi' ? 'In / Lưu PDF' : 'Print / PDF'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setVoucherType(null)}
                  className="min-h-[36px] min-w-[36px] rounded-lg hover:bg-slate-100 flex items-center justify-center"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Printable Vietnamese Circular 200 Body */}
            <div className="flex-1 overflow-y-auto p-6 sm:p-8 print-voucher space-y-6 text-slate-900">
              <div className="flex justify-between items-start gap-4 text-xs">
                <div>
                  <div className="font-bold uppercase">{workspace.name}</div>
                  <div className="text-slate-600">Kỳ kế toán: {cycle?.name} ({cycle?.code})</div>
                </div>
                <div className="text-right">
                  <div className="font-bold">
                    {voucherType === 'RECEIPT' ? 'Mẫu số 01-TT' : voucherType === 'PAYMENT' ? 'Mẫu số 02-TT' : 'Mẫu số S07-DN'}
                  </div>
                  <div className="text-[11px] text-slate-500">{t.vouchers.circularNote}</div>
                </div>
              </div>

              <div className="text-center space-y-1">
                <h2 className="text-xl font-bold tracking-wide">
                  {voucherType === 'RECEIPT'
                    ? t.vouchers.receiptTitle
                    : voucherType === 'PAYMENT'
                      ? t.vouchers.paymentTitle
                      : t.vouchers.cashBookTitle}
                </h2>
                <div className="text-xs text-slate-600">
                  Ngày xuất chứng từ: {new Date().toLocaleDateString('vi-VN')}
                </div>
              </div>

              {voucherType !== 'CASHBOOK' && selectedVoucherTx ? (
                <div className="space-y-3 text-sm border border-slate-200 rounded-xl p-5">
                  <div className="grid grid-cols-3 gap-2">
                    <span className="text-slate-500">Số chứng từ (Seq):</span>
                    <span className="col-span-2 font-mono font-bold">#{selectedVoucherTx.server_seq} ({selectedVoucherTx.id})</span>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <span className="text-slate-500">{t.vouchers.payerReceiver}:</span>
                    <span className="col-span-2 font-semibold">{memberName(selectedVoucherTx.payer_member_id)}</span>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <span className="text-slate-500">Lý do thu / chi:</span>
                    <span className="col-span-2">{selectedVoucherTx.title}</span>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <span className="text-slate-500">Số tiền gốc:</span>
                    <span className="col-span-2 font-mono font-bold text-base">
                      {formatCurrency(selectedVoucherTx.base_amount, workspace.base_currency)}
                    </span>
                  </div>
                  {selectedVoucherTx.e_invoice_number && (
                    <div className="grid grid-cols-3 gap-2">
                      <span className="text-slate-500">Kèm theo HĐĐT:</span>
                      <span className="col-span-2 font-mono">
                        MST {selectedVoucherTx.e_invoice_tax_code} · Số {selectedVoucherTx.e_invoice_number}
                      </span>
                    </div>
                  )}
                </div>
              ) : (
                <table className="w-full text-xs border-collapse border border-slate-300">
                  <thead className="bg-slate-50">
                    <tr>
                      <th className="border border-slate-300 p-2 text-left">Seq</th>
                      <th className="border border-slate-300 p-2 text-left">Ngày</th>
                      <th className="border border-slate-300 p-2 text-left">Diễn giải</th>
                      <th className="border border-slate-300 p-2 text-right">Thu</th>
                      <th className="border border-slate-300 p-2 text-right">Chi</th>
                    </tr>
                  </thead>
                  <tbody>
                    {cycleTxs
                      .filter((x) => x.status === 'APPROVED')
                      .map((tx) => {
                        const isIn = tx.tx_type === 'CONTRIBUTION' || tx.tx_type === 'REFUND';
                        return (
                          <tr key={tx.id}>
                            <td className="border border-slate-300 p-2 font-mono">#{tx.server_seq}</td>
                            <td className="border border-slate-300 p-2 font-mono">{tx.occurred_at.slice(0, 10)}</td>
                            <td className="border border-slate-300 p-2">{tx.title}</td>
                            <td className="border border-slate-300 p-2 text-right font-mono">
                              {isIn ? formatCurrency(tx.base_amount, workspace.base_currency) : ''}
                            </td>
                            <td className="border border-slate-300 p-2 text-right font-mono">
                              {!isIn ? formatCurrency(tx.base_amount, workspace.base_currency) : ''}
                            </td>
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              )}

              <div className="grid grid-cols-4 gap-4 pt-6 text-center text-xs">
                <div>
                  <div className="font-bold">{t.vouchers.director}</div>
                  <div className="text-[11px] text-slate-400 mt-1">(Ký, họ tên)</div>
                </div>
                <div>
                  <div className="font-bold">{t.vouchers.chiefAccountant}</div>
                  <div className="text-[11px] text-slate-400 mt-1">(Ký, họ tên)</div>
                </div>
                <div>
                  <div className="font-bold">{t.vouchers.treasurer}</div>
                  <div className="text-[11px] text-slate-400 mt-1">(Ký, họ tên)</div>
                </div>
                <div>
                  <div className="font-bold">{t.vouchers.preparedBy}</div>
                  <div className="text-[11px] text-slate-400 mt-1">(Ký, họ tên)</div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
