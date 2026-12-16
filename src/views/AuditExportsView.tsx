import { pickQrAccount } from '../core/qrAccount.ts';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock.ts';
import { useEscapeKey } from '../hooks/useEscapeKey.ts';
import {
  Archive,
  CheckCircle2,
  ChevronDown,
  Download,
  FileArchive,
  FileJson,
  FileSpreadsheet,
  FileText,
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
  classifyCashBookEntry,
  computeCycleMetrics,
  computeSettlementPlan,
  formatCurrency,
  formatDate,
  formatDateTime,
  getLocalTodayIso,
} from '../core/ledgerMath.ts';
import { AppSelect } from '../components/AppSelect.tsx';
import {
  buildAuditZipBundle,
  buildLedgerWorkbook,
  buildWorkspaceCsvExport,
  buildWorkspaceJsonExport,
  renderSettlementCardPng,
} from '../core/exportEngine.ts';
import { PlatformBridge } from '../core/platformBridge.ts';
import { WorkspaceHydratedData } from '../services/ledger/shared.ts';
import {
  fetchFullWorkspaceSnapshot,
  ImmutabilityProbeResult,
  registerExportBundle,
  runLiveDatabaseImmutabilityProbe,
  verifyPublicBundleHash,
} from '../services/ledger/offlineAndSharingService.ts';
import { useDict } from '../i18n/translations.ts';
import { getReceiptBackupState, ensureDriveAccessFromTap } from '../services/receiptBackup/receiptBackupService.ts';
import { buildReceiptZip } from '../services/receiptBackup/receiptZipExport.ts';

interface AuditExportsViewProps {
  workspace: Workspace;
  cycle: Cycle | undefined;
  members: WorkspaceMember[];
  funds: Fund[];
  accounts: PaymentAccount[];
  transactions: LedgerTransaction[];
  auditLogs: AuditLog[];
  exportBundles: ExportBundle[];
  workspaceData?: WorkspaceHydratedData;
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
  workspaceData,
  actorMember,
  lang,
  advancedMode,
  onToast,
}) => {
  const t = useDict(lang);
  const [todayIso] = useState(() => getLocalTodayIso());
  const [busyExport, setBusyExport] = useState('');
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);
  const [probeResult, setProbeResult] = useState<ImmutabilityProbeResult | null>(null);
  const [probing, setProbing] = useState(false);

  // SHA-256 verification lookup
  const [hashInput, setHashInput] = useState('');
  const [verifiedBundle, setVerifiedBundle] = useState<PublicBundleHash | null | 'NOT_FOUND'>(null);
  const [bundleScope, setBundleScope] = useState<'CYCLE' | 'ALL'>('CYCLE');
  const [visibleBundleCount, setVisibleBundleCount] = useState(5);

  // Vietnamese Accounting Voucher Modal
  const [voucherType, setVoucherType] = useState<'RECEIPT' | 'PAYMENT' | 'CASHBOOK' | null>(null);
  useBodyScrollLock(Boolean(voucherType));
  useEscapeKey(Boolean(voucherType), () => setVoucherType(null));
  const [voucherTxId, setVoucherTxId] = useState('');
  const [visibleAuditCount, setVisibleAuditCount] = useState(20);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const isOpen = Boolean(voucherType);
    document.body.classList.toggle('printing-voucher', isOpen);
    return () => {
      document.body.classList.remove('printing-voucher');
    };
  }, [voucherType]);

  useEffect(() => {
    if (!exportMenuOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setExportMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExportMenuOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [exportMenuOpen]);

  const metrics = useMemo(() => computeCycleMetrics(cycle, members, transactions), [cycle, members, transactions]);
  const transfers = useMemo(
    () =>
      computeSettlementPlan({
        positions: metrics.member_positions,
        poolBalance: metrics.pool_balance,
        algorithm:
          workspace.mode === 'ORGANIZATION' || cycle?.settlement_mode !== 'P2P_ONLY'
            ? 'POOL_SETTLEMENT'
            : 'P2P_MIN_TRANSFERS',
        billingMode: 'SEPARATE',
        members,
      }),
    [metrics, cycle, workspace.mode, members],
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

  const formatAuditAction = (action: string): string => {
    const map: Record<string, [string, string]> = {
      CREATE_WORKSPACE: ['Tạo quỹ mới', 'Created fund'],
      UPDATE_WORKSPACE: ['Cập nhật cài đặt quỹ', 'Updated fund settings'],
      UPDATE_WORKSPACE_SETTINGS: ['Cập nhật cài đặt quỹ', 'Updated fund settings'],
      TRANSFER_OWNERSHIP: ['Chuyển quyền Chủ quỹ', 'Transferred ownership'],
      POST_TRANSACTION: ['Ghi giao dịch mới', 'Recorded transaction'],
      TX_POSTED: ['Ghi giao dịch mới', 'Recorded transaction'],
      EDIT_PENDING_TRANSACTION: ['Chỉnh sửa phiếu chờ duyệt', 'Edited pending entry'],
      APPROVE_TRANSACTION: ['Phê duyệt giao dịch', 'Approved transaction'],
      REJECT_TRANSACTION: ['Từ chối giao dịch', 'Rejected transaction'],
      CREATE_CYCLE: ['Mở kỳ quỹ mới', 'Opened new cycle'],
      CYCLE_CREATED: ['Mở kỳ quỹ mới', 'Opened new cycle'],
      UPDATE_CYCLE: ['Cập nhật kỳ quỹ', 'Updated cycle'],
      CYCLE_TRANSITION: ['Đổi trạng thái kỳ quỹ', 'Changed cycle status'],
      INTER_CYCLE_ROLLOVER: ['Chốt kỳ & chuyển số dư', 'Closed cycle & rolled over'],
      ADD_MEMBER: ['Thêm thành viên', 'Added member'],
      QUICK_JOIN_QR: ['Tham gia nhanh qua mã QR', 'Quick-joined via QR'],
      ROTATE_JOIN_TOKEN: ['Tạo mã QR mời tham gia mới', 'Rotated Quick Join QR token'],
      UPDATE_MEMBER: ['Cập nhật thành viên', 'Updated member'],
      DELETE_MEMBER: ['Xóa thành viên', 'Removed member'],
      MERGE_MEMBERS: ['Gộp thành viên', 'Merged members'],
      ANONYMIZE_MEMBER: ['Ẩn danh thành viên', 'Anonymized member'],
      MEMBER_EXIT: ['Đánh dấu rời nhóm', 'Marked member left'],
      ISSUE_CONTRIBUTION_CALL: ['Phát hành đợt thu quỹ', 'Issued contribution call'],
      UPDATE_CONTRIBUTION_STATUS: ['Cập nhật trạng thái đóng quỹ', 'Updated contribution status'],
      WEBHOOK_AUTO_MATCH: ['Tự động khớp chuyển khoản', 'Auto-matched transfer'],
      INGEST_UNMATCHED_BANK_TX: ['Nhận chuyển khoản chưa rõ người gửi', 'Logged unmatched transfer'],
      ALLOCATE_UNMATCHED_TX: ['Chia khoản chuyển khoản cho thành viên', 'Allocated bank transfer'],
      SETTLEMENT_PAID: ['Xác nhận thanh toán quyết toán', 'Confirmed settlement paid'],
      SETTLE_OVERDUE_DEBT: ['Thu xong công nợ quá hạn', 'Settled overdue balance'],
      EXPORT_BUNDLE_REGISTERED: ['Xuất báo cáo & lưu mã xác thực', 'Exported verified report'],
      SYNC_CONFLICT_QUARANTINED: ['Tạm giữ giao dịch lệch kỳ', 'Held off-cycle entry'],
      RESOLVE_SYNC_QUARANTINE: ['Xử lý giao dịch lưu tạm', 'Resolved held entry'],
      CREATE_FUND: ['Tạo quỹ mục đích', 'Created sub-fund'],
      UPDATE_FUND: ['Cập nhật quỹ mục đích', 'Updated sub-fund'],
      CREATE_ACCOUNT: ['Thêm tài khoản / ví tiền', 'Added payment account'],
      UPDATE_ACCOUNT: ['Cập nhật tài khoản / ví tiền', 'Updated payment account'],
      CREATE_RECURRING_RULE: ['Tạo lịch thu chi định kỳ', 'Created recurring rule'],
      UPDATE_RECURRING_RULE: ['Cập nhật lịch thu chi định kỳ', 'Updated recurring rule'],
      ENABLE_RECURRING_RULE: ['Kích hoạt lịch định kỳ', 'Enabled recurring rule'],
      PAUSE_RECURRING_RULE: ['Tạm dừng lịch định kỳ', 'Paused recurring rule'],
      DELETE_RECURRING_RULE: ['Xóa lịch thu chi định kỳ', 'Deleted recurring rule'],
      TRIGGER_RECURRING_RULE: ['Chạy lịch thu chi định kỳ', 'Ran recurring rule'],
      RUN_RECURRING_CONTRIBUTION: ['Chạy thu quỹ định kỳ', 'Ran recurring contribution'],
      LEGACY_IMPORT: ['Khôi phục dữ liệu quỹ cũ', 'Restored backup fund'],
      WEBHOOK_CREATE: ['Thêm kênh thông báo Webhook', 'Added webhook channel'],
      WEBHOOK_UPDATE: ['Cập nhật kênh Webhook', 'Updated webhook channel'],
      WEBHOOK_DELETE: ['Xóa kênh Webhook', 'Deleted webhook channel'],
      WEBHOOK_SEND: ['Gửi thông báo qua Webhook', 'Sent webhook notification'],
    };
    const found = map[action];
    if (found) return lang === 'vi' ? found[0] : found[1];
    return action
      .toLowerCase()
      .split('_')
      .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : ''))
      .join(' ');
  };

  const formatEntityType = (entity: string): string => {
    const map: Record<string, [string, string]> = {
      WORKSPACE: ['Quỹ', 'Fund'],
      WORKSPACE_INVITE: ['Mã QR mời tham gia', 'Quick Join QR'],
      WEBHOOK: ['Kênh Webhook', 'Webhook'],
      TRANSACTION: ['Giao dịch', 'Transaction'],
      CYCLE: ['Kỳ quỹ', 'Cycle'],
      MEMBER: ['Thành viên', 'Member'],
      FUND: ['Quỹ con', 'Sub-fund'],
      PAYMENT_ACCOUNT: ['Tài khoản', 'Account'],
      CONTRIBUTION_REQUEST: ['Đợt thu quỹ', 'Contribution'],
      UNMATCHED_INCOMING: ['Chuyển khoản chờ phân loại', 'Unmatched transfer'],
      SETTLEMENT: ['Quyết toán', 'Settlement'],
      OVERDUE_DEBT: ['Công nợ quá hạn', 'Overdue balance'],
      EXPORT_BUNDLE: ['Báo cáo đã xuất', 'Exported file'],
      SYNC_QUARANTINE: ['Giao dịch lưu tạm', 'Offline entry'],
      RECURRING_RULE: ['Lịch định kỳ', 'Recurring rule'],
      SUB_GROUP: ['Nhóm nhỏ', 'Sub-group'],
    };
    const found = map[entity];
    return found ? (lang === 'vi' ? found[0] : found[1]) : '';
  };

  const handleExportXlsx = async () => {
    if (!cycle) return;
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
      PlatformBridge.triggerBlobDownload(wb.blob, wb.filename);
      onToast(lang === 'vi' ? `Đã tải xuống tệp Excel (${wb.filename}).` : `Downloaded ${wb.filename}`);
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
      const archiveKindVi = cycle.status === 'CLOSED' ? 'bản chốt sổ' : 'bản lưu tạm';
      const archiveKindEn = cycle.status === 'CLOSED' ? 'finalized archive' : 'interim archive';
      onToast(
        lang === 'vi'
          ? `Đã tải ${archiveKindVi} (.zip) và lưu mã xác thực (${res.sha256.slice(0, 12)}...).`
          : `Downloaded ${archiveKindEn} (.zip) & saved verification code (${res.sha256.slice(0, 12)}...).`,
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
      const bankAcc = pickQrAccount(accounts);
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
      onToast(lang === 'vi' ? 'Đã tạo ảnh tổng kết quyết toán.' : 'Generated settlement summary image.');
    } catch (err) {
      onToast((err as Error).message);
    } finally {
      setBusyExport('');
    }
  };

  const handleExportReceiptsZip = () => {
    setExportMenuOpen(false);
    setBusyExport('receipts');
    const backup = getReceiptBackupState();
    // Started inside the tap so Google can ask for Drive permission when it has expired.
    const access = ensureDriveAccessFromTap();
    void (async () => {
      try {
        await access;
        const result = await buildReceiptZip({
          uid: backup.uid,
          workspaceId: workspace.id,
          workspaceName: workspace.name,
          records: Object.values(getReceiptBackupState().records),
        });
        if (!result.blob) {
          onToast(lang === 'vi' ? 'Chưa có hóa đơn nào để tải.' : 'No receipts to download yet.');
          return;
        }
        const stamp = new Date().toISOString().slice(0, 10);
        PlatformBridge.triggerBlobDownload(result.blob, `FundHub_HoaDon_${stamp}.zip`);
        onToast(
          result.skippedCount > 0
            ? lang === 'vi'
              ? `Đã tải ${result.fileCount} hóa đơn. Còn ${result.skippedCount} hóa đơn trên Drive chưa tải được.`
              : `Downloaded ${result.fileCount} receipts. ${result.skippedCount} in Drive could not be fetched.`
            : lang === 'vi'
              ? `Đã tải ${result.fileCount} hóa đơn`
              : `Downloaded ${result.fileCount} receipts`,
        );
      } catch (err) {
        onToast((err as Error).message || (lang === 'vi' ? 'Chưa tải được hóa đơn.' : 'Could not download receipts.'));
      } finally {
        setBusyExport('');
      }
    })();
  };

  const handleExportLocalCopy = async (format: 'json' | 'csv') => {
    setExportMenuOpen(false);
    setBusyExport(format);
    try {
      let fullData: WorkspaceHydratedData;
      try {
        fullData = await fetchFullWorkspaceSnapshot(workspace.id);
      } catch {
        fullData = workspaceData ?? {
          subGroups: [],
          members,
          funds,
          fundPermissions: [],
          accounts,
          cycles: cycle ? [cycle] : [],
          transactions,
          recurringRules: [],
          contributionRequests: [],
          unmatchedIncoming: [],
          settlementItems: [],
          overdueDebts: [],
          syncQuarantine: [],
          auditLogs,
          exportBundles,
        };
      }

      if (format === 'json') {
        const isAdminActor = actorMember?.base_role === 'OWNER' || actorMember?.base_role === 'ADMIN';
        const res = buildWorkspaceJsonExport({ workspace, data: fullData, stripSecrets: !isAdminActor });
        PlatformBridge.triggerBlobDownload(res.blob, res.filename);
        onToast(
          lang === 'vi'
            ? `Đã tải bản sao lưu toàn bộ quỹ (${res.filename} · ${res.recordCount} bản ghi).`
            : `Downloaded full workspace backup (${res.filename} · ${res.recordCount} records).`,
        );
      } else {
        const res = buildWorkspaceCsvExport({ workspace, data: fullData });
        PlatformBridge.triggerBlobDownload(res.blob, res.filename);
        onToast(
          lang === 'vi'
            ? `Đã tải sổ giao dịch toàn quỹ (${res.filename} · ${res.rowCount} dòng).`
            : `Downloaded workspace CSV (${res.filename} · ${res.rowCount} rows).`,
        );
      }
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
          ? 'Đã hoàn tất kiểm tra khóa bảo vệ lịch sử giao dịch.'
          : 'Completed ledger protection check.',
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

  const { cashBookEntries, receiptTxs, paymentTxs, totalCashIn, totalCashOut } = useMemo(() => {
    const approvedById = new Map(
      transactions.filter((x) => x.status === 'APPROVED').map((x) => [x.id, x]),
    );
    const entries: Array<{ tx: LedgerTransaction; dir: 'IN' | 'OUT' }> = [];
    const receipts: LedgerTransaction[] = [];
    const payments: LedgerTransaction[] = [];
    let totalIn = 0;
    let totalOut = 0;

    for (const tx of cycleTxs) {
      const dir = classifyCashBookEntry(tx, approvedById);
      if (!dir) continue;
      entries.push({ tx, dir });
      if (dir === 'IN') {
        receipts.push(tx);
        totalIn += tx.base_amount;
      } else {
        payments.push(tx);
        totalOut += tx.base_amount;
      }
    }

    return {
      cashBookEntries: entries,
      receiptTxs: receipts,
      paymentTxs: payments,
      totalCashIn: totalIn,
      totalCashOut: totalOut,
    };
  }, [cycleTxs, transactions]);

  const voucherOptions = voucherType === 'RECEIPT' ? receiptTxs : paymentTxs;
  const selectedVoucherTx =
    voucherOptions.find((x) => x.id === voucherTxId) || voucherOptions[0];

  return (
    <div className="space-y-6">
      {/* Export Center */}
      <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div>
            <h3 className="text-sm sm:text-base font-bold text-slate-900">
              {lang === 'vi' ? 'Xuất báo cáo & Chứng từ' : 'Reports, Exports & Vouchers'}
            </h3>
            <p className="text-xs text-slate-500">
              {lang === 'vi'
                ? 'Tải ảnh tổng kết gửi Zalo, bảng tính Excel có sẵn công thức, bộ hồ sơ lưu trữ có mã xác thực, mẫu chứng từ TT 200 hoặc tải bản sao cục bộ JSON/CSV toàn quỹ.'
                : 'Download Zalo summary images, formula-ready Excel sheets, verifiable archive bundles, printable vouchers, or a full local JSON/CSV copy of your workspace.'}
            </p>
          </div>

          {/* Export to JSON/CSV Dropdown Button */}
          <div ref={exportMenuRef} className="relative shrink-0 self-start">
            <button
              type="button"
              disabled={busyExport !== ''}
              aria-expanded={exportMenuOpen}
              aria-haspopup="menu"
              onClick={() => setExportMenuOpen((v) => !v)}
              className="inline-flex items-center gap-2 min-h-[40px] px-3.5 py-2 rounded-xl bg-brand hover:bg-brand-hover text-white disabled:opacity-60 text-xs font-semibold transition-colors whitespace-nowrap shadow-xs"
            >
              <Download className="w-3.5 h-3.5" />
              <span>
                {busyExport === 'json' || busyExport === 'csv' || busyExport === 'receipts'
                  ? lang === 'vi'
                    ? 'Đang xuất dữ liệu...'
                    : 'Exporting...'
                  : lang === 'vi'
                    ? 'Xuất JSON / CSV'
                    : 'Export to JSON/CSV'}
              </span>
              <ChevronDown className={`w-3.5 h-3.5 transition-transform ${exportMenuOpen ? 'rotate-180' : ''}`} />
            </button>

            {exportMenuOpen && (
              <div
                role="menu"
                className="absolute left-0 sm:left-auto sm:right-0 mt-2 w-72 rounded-2xl border border-slate-200 bg-white shadow-xl p-1.5 z-30"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => void handleExportLocalCopy('json')}
                  className="w-full flex items-start gap-2.5 p-2.5 rounded-xl hover:bg-slate-50 text-left transition-colors"
                >
                  <FileJson className="w-4 h-4 text-brand shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900">
                      {lang === 'vi' ? 'Sao lưu toàn bộ quỹ (.json)' : 'Full Workspace Backup (.json)'}
                    </div>
                    <div className="text-[11px] text-slate-500 leading-snug mt-0.5">
                      {lang === 'vi'
                        ? 'Tất cả kỳ quỹ, thành viên, quỹ con, tài khoản, giao dịch & lịch sử.'
                        : 'All cycles, members, funds, accounts, transactions & audit logs.'}
                    </div>
                  </div>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => void handleExportLocalCopy('csv')}
                  className="w-full flex items-start gap-2.5 p-2.5 rounded-xl hover:bg-slate-50 text-left transition-colors"
                >
                  <FileText className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900">
                      {lang === 'vi' ? 'Toàn bộ sổ giao dịch (.csv)' : 'All Transactions (.csv)'}
                    </div>
                    <div className="text-[11px] text-slate-500 leading-snug mt-0.5">
                      {lang === 'vi'
                        ? 'Mọi giao dịch qua tất cả các kỳ, tương thích Excel & Google Sheets.'
                        : 'Every transaction across all cycles, ready for Excel & Sheets.'}
                    </div>
                  </div>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={handleExportReceiptsZip}
                  className="w-full flex items-start gap-2.5 p-2.5 rounded-xl hover:bg-slate-50 text-left transition-colors"
                >
                  <FileArchive className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900">
                      {lang === 'vi' ? 'Tải tất cả hóa đơn (ZIP)' : 'Download all receipts (ZIP)'}
                    </div>
                    <div className="text-[11px] text-slate-500 leading-snug mt-0.5">
                      {lang === 'vi'
                        ? 'Hóa đơn còn trên máy và hóa đơn bạn đã cất vào Drive.'
                        : 'Receipts on this device and the ones you saved to Drive.'}
                    </div>
                  </div>
                </button>
              </div>
            )}
          </div>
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
              {busyExport === 'png' ? '...' : lang === 'vi' ? 'Ảnh tổng kết gửi Zalo' : 'Summary Image'}
            </div>
            <div className="text-xs text-slate-500">
              {lang === 'vi' ? 'Ảnh khổ dọc kèm mã VietQR tiện gửi nhóm' : 'Vertical card with VietQR'}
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
              {busyExport === 'xlsx' ? '...' : lang === 'vi' ? 'Bảng tính Excel (.xlsx)' : 'Excel Workbook (.xlsx)'}
            </div>
            <div className="text-xs text-slate-500">
              {lang === 'vi'
                ? '4 trang tính có công thức để xem & đối chiếu nhanh'
                : '4 formula sheets for quick review & sharing'}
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
              {busyExport === 'zip' ? '...' : lang === 'vi' ? 'Bộ hồ sơ lưu trữ (.zip)' : 'Archive Bundle (.zip)'}
            </div>
            <div className="text-xs text-slate-500">
              {cycle?.status === 'CLOSED'
                ? lang === 'vi'
                  ? 'Chốt sổ · kèm Excel, lịch sử & mã xác thực SHA-256'
                  : 'Finalized · Excel, audit trail & SHA-256 seal'
                : lang === 'vi'
                  ? 'Bản tạm · kèm Excel, lịch sử & mã xác thực SHA-256'
                  : 'Interim · Excel, audit trail & SHA-256 seal'}
            </div>
          </button>

          <button
            type="button"
            onClick={() => setVoucherType('CASHBOOK')}
            className="p-4 rounded-xl border border-slate-200 hover:bg-slate-50 text-left space-y-1.5"
          >
            <Printer className="w-5 h-5 text-slate-900" />
            <div className="text-sm font-bold text-slate-900">
              {lang === 'vi' ? 'In Phiếu Thu / Phiếu Chi' : 'Printable Vouchers'}
            </div>
            <div className="text-xs text-slate-500">
              {lang === 'vi' ? 'Phiếu Thu, Phiếu Chi, Sổ Quỹ (TT 200)' : 'Receipt, Payment & Cash Book'}
            </div>
          </button>
        </div>

        {/* File Integrity Verifier */}
        <form onSubmit={handleVerifyHash} className="pt-3 border-t border-slate-100 space-y-2.5">
          <div className="text-xs font-semibold text-slate-700">
            {lang === 'vi' ? 'Kiểm tra tính nguyên vẹn của tệp đã xuất' : 'Verify an Exported File'}
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={hashInput}
                onChange={(e) => setHashInput(e.target.value)}
                placeholder={lang === 'vi' ? 'Dán mã xác thực tệp (64 ký tự)...' : 'Paste 64-character file verification code...'}
                className="w-full h-10 pl-9 pr-3 rounded-xl border border-slate-200 text-xs font-mono"
              />
            </div>
            <button
              type="submit"
              className="min-h-[40px] px-4 rounded-xl bg-brand text-white hover:bg-brand-hover text-xs font-semibold shrink-0"
            >
              {lang === 'vi' ? 'Kiểm tra mã' : 'Verify Code'}
            </button>
          </div>
          {verifiedBundle && verifiedBundle !== 'NOT_FOUND' && (
            <div className="text-xs bg-emerald-50 border border-emerald-200 rounded-xl p-3 text-emerald-900 space-y-0.5">
              <div className="font-bold flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                <span>{lang === 'vi' ? 'HỢP LỆ — Tệp đúng bản gốc đã xuất từ hệ thống' : 'VERIFIED — Authentic Export File'}</span>
              </div>
              <div className="font-mono">
                {verifiedBundle.workspace_name} · {verifiedBundle.cycle_name} · {verifiedBundle.filename} ·{' '}
                {verifiedBundle.tx_count} GD · {formatCurrency(verifiedBundle.total_volume, workspace.base_currency)}
              </div>
            </div>
          )}
          {verifiedBundle === 'NOT_FOUND' && (
            <div className="text-xs bg-red-50 border border-red-200 rounded-xl p-3 text-red-800 font-medium">
              {lang === 'vi' ? 'Không tìm thấy mã xác thực này trong hệ thống.' : 'No matching verification code found.'}
            </div>
          )}
        </form>

        {exportBundles.length > 0 && (() => {
          const cycleExportBundles = cycle
            ? exportBundles.filter((b) => b.cycle_id === cycle.id)
            : exportBundles;
          const hasOtherCycleBundles = Boolean(cycle) && exportBundles.length > cycleExportBundles.length;
          const displayedBundles =
            bundleScope === 'ALL' || !cycle ? exportBundles : cycleExportBundles;

          return (
            <div className="pt-3 border-t border-slate-100 space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-slate-700">
                  {lang === 'vi' ? 'Hồ sơ đã niêm phong mã xác thực' : 'Sealed Archive History'}
                </span>
                {hasOtherCycleBundles && (
                  <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-[11px] font-semibold">
                    <button
                      type="button"
                      onClick={() => {
                        setBundleScope('CYCLE');
                        setVisibleBundleCount(5);
                      }}
                      className={`px-2 py-1 rounded-md transition-colors ${
                        bundleScope === 'CYCLE'
                          ? 'bg-white text-slate-900 shadow-2xs'
                          : 'text-slate-500 hover:text-slate-700'
                      }`}
                    >
                      {lang === 'vi' ? `Kỳ này (${cycleExportBundles.length})` : `This cycle (${cycleExportBundles.length})`}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setBundleScope('ALL');
                        setVisibleBundleCount(5);
                      }}
                      className={`px-2 py-1 rounded-md transition-colors ${
                        bundleScope === 'ALL'
                          ? 'bg-white text-slate-900 shadow-2xs'
                          : 'text-slate-500 hover:text-slate-700'
                      }`}
                    >
                      {lang === 'vi' ? `Tất cả kỳ (${exportBundles.length})` : `All cycles (${exportBundles.length})`}
                    </button>
                  </div>
                )}
              </div>

              {displayedBundles.length === 0 ? (
                <div className="py-2 text-slate-500 flex flex-wrap items-center justify-between gap-2">
                  <span>
                    {lang === 'vi'
                      ? 'Kỳ này chưa xuất Bộ hồ sơ lưu trữ (.zip) nào.'
                      : 'No archive bundles exported in this cycle yet.'}
                  </span>
                  {hasOtherCycleBundles && (
                    <button
                      type="button"
                      onClick={() => {
                        setBundleScope('ALL');
                        setVisibleBundleCount(5);
                      }}
                      className="text-brand font-semibold hover:underline"
                    >
                      {lang === 'vi' ? `Xem ${exportBundles.length} hồ sơ kỳ trước` : `View ${exportBundles.length} prior archive(s)`}
                    </button>
                  )}
                </div>
              ) : (
                <>
                  <div className="divide-y divide-slate-100">
                    {displayedBundles.slice(0, visibleBundleCount).map((b) => (
                      <div key={b.id} className="py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                        <div className="min-w-0">
                          <span className="font-semibold text-slate-800">{b.filename}</span>{' '}
                          <span className="text-slate-500">
                            ({b.bundle_type === 'XLSX'
                              ? lang === 'vi'
                                ? 'Excel (cũ)'
                                : 'Excel (legacy)'
                              : lang === 'vi'
                                ? 'Hồ sơ .zip'
                                : 'Archive .zip'}{' '}
                            · {formatDateTime(b.created_at)}
                            {b.created_by_name ? ` · ${b.created_by_name}` : ''})
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setHashInput(b.sha256_hash)}
                          className="font-mono text-[11px] text-emerald-700 hover:underline text-left shrink-0"
                        >
                          {lang === 'vi' ? 'Mã xác thực:' : 'Code:'} {b.sha256_hash.slice(0, 20)}...
                        </button>
                      </div>
                    ))}
                  </div>
                  {displayedBundles.length > visibleBundleCount && (
                    <div className="pt-1">
                      <button
                        type="button"
                        onClick={() => setVisibleBundleCount((c) => c + 10)}
                        className="px-3 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-semibold text-slate-700"
                      >
                        {lang === 'vi'
                          ? `Xem thêm (${displayedBundles.length - visibleBundleCount} hồ sơ)`
                          : `Load more (${displayedBundles.length - visibleBundleCount} more)`}
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          );
        })()}
      </section>

      {/* Live Protection Verification (Advanced Mode Only) */}
      {advancedMode && (
        <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3.5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-600" />
                <span>{lang === 'vi' ? 'Kiểm tra khóa bảo vệ lịch sử' : 'Ledger Protection Check'}</span>
              </h3>
              <p className="text-xs text-slate-500">
                {lang === 'vi'
                  ? 'Thử sửa và xóa lịch sử giao dịch đã chốt để xác nhận hệ thống luôn chặn mọi thay đổi trái phép.'
                  : 'Runs safe read/write tests to confirm finalized transactions and history cannot be altered or deleted.'}
              </p>
            </div>
            <button
              type="button"
              disabled={probing}
              onClick={handleRunProbe}
              className="min-h-[42px] px-4 rounded-xl bg-brand text-white text-xs font-semibold hover:bg-brand-hover shrink-0"
            >
              {probing ? '...' : lang === 'vi' ? 'Chạy kiểm tra' : 'Run Check'}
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
          <h3 className="text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-slate-700" />
            <span>{lang === 'vi' ? 'Lịch sử hoạt động' : 'Activity History'}</span>
          </h3>
          <span className="font-mono text-xs text-slate-500">{auditLogs.length}</span>
        </div>

        <div className="divide-y divide-slate-100 max-h-[420px] overflow-y-auto">
          {auditLogs.slice(0, visibleAuditCount).map((log) => {
            const entityLabel = formatEntityType(log.entity_type);
            return (
              <div key={log.id} className="px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-xs">
                <div className="min-w-0">
                  <span className="font-semibold text-slate-900">{formatAuditAction(log.action)}</span>
                  <span className="text-slate-400"> · </span>
                  <span className="text-slate-700">{log.actor_name}</span>
                  {entityLabel && (
                    <>
                      <span className="text-slate-400"> · </span>
                      <span className="text-slate-500">{entityLabel}</span>
                    </>
                  )}
                  {log.new_summary && <div className="text-slate-600 mt-0.5 truncate">{log.new_summary}</div>}
                </div>
                <div className="font-mono text-[11px] text-slate-400 shrink-0 tabular-nums">
                  {formatDateTime(log.created_at)}
                </div>
              </div>
            );
          })}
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
      {voucherType &&
        typeof document !== 'undefined' &&
        createPortal(
          <div className="print-voucher-portal fixed inset-0 z-50 bg-slate-950/45 flex items-center justify-center p-4 overflow-y-auto animate-fade-in">
            <div
              role="dialog"
              aria-modal="true"
              aria-label={
                voucherType === 'RECEIPT'
                  ? t.vouchers.receiptTitle
                  : voucherType === 'PAYMENT'
                    ? t.vouchers.paymentTitle
                    : t.vouchers.cashBookTitle
              }
              className="print-voucher-dialog bg-white border border-slate-200 rounded-2xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden"
            >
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
                  {voucherType !== 'CASHBOOK' && voucherOptions.length > 0 && (
                    <AppSelect
                      value={selectedVoucherTx?.id || ''}
                      onChange={setVoucherTxId}
                      className="h-9 rounded-lg max-w-[220px]"
                      options={voucherOptions.map((tx) => ({
                        value: tx.id,
                        label: `#${tx.server_seq} · ${tx.title}`,
                      }))}
                    />
                  )}
                  <button
                    type="button"
                    disabled={voucherType !== 'CASHBOOK' && !selectedVoucherTx}
                    onClick={() => window.print()}
                    className="min-h-[36px] px-3 rounded-lg bg-emerald-600 text-white text-xs font-semibold inline-flex items-center gap-1 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>{lang === 'vi' ? 'In / Lưu PDF' : 'Print / PDF'}</span>
                  </button>
                  <button
                    type="button"
                    aria-label={lang === 'vi' ? 'Đóng' : 'Close'}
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
                    <div className="text-slate-600">
                      {lang === 'vi' ? 'Kỳ kế toán:' : 'Cycle:'} {cycle?.name} ({cycle?.code})
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="font-bold">
                      {voucherType === 'RECEIPT' ? 'Mẫu số 01-TT' : voucherType === 'PAYMENT' ? 'Mẫu số 02-TT' : 'Mẫu số S07-DN'}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {lang === 'vi'
                        ? '(Ban hành theo Thông tư 200/2014/TT-BTC)'
                        : '(Issued under Circular 200/2014/TT-BTC)'}
                    </div>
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
                    {lang === 'vi' ? 'Ngày xuất chứng từ:' : 'Issue date:'} {formatDate(todayIso)}
                  </div>
                </div>

                {voucherType !== 'CASHBOOK' ? (
                  selectedVoucherTx ? (
                    <div className="space-y-3 text-sm border border-slate-200 rounded-xl p-5">
                      <div className="grid grid-cols-3 gap-2">
                        <span className="text-slate-500">{lang === 'vi' ? 'Số phiếu:' : 'Voucher No.:'}</span>
                        <span className="col-span-2 font-mono font-bold">#{selectedVoucherTx.server_seq}</span>
                      </div>
                      <div className="grid grid-cols-3 gap-2">
                        <span className="text-slate-500">{lang === 'vi' ? 'Ngày phát sinh:' : 'Transaction date:'}</span>
                        <span className="col-span-2 font-mono tabular-nums">
                          {formatDate(selectedVoucherTx.occurred_at)}
                        </span>
                      </div>
                      <div className="grid grid-cols-3 gap-2">
                        <span className="text-slate-500">{t.vouchers.payerReceiver}:</span>
                        <span className="col-span-2 font-semibold">{memberName(selectedVoucherTx.payer_member_id)}</span>
                      </div>
                      <div className="grid grid-cols-3 gap-2">
                        <span className="text-slate-500">{lang === 'vi' ? 'Lý do thu / chi:' : 'Description:'}</span>
                        <span className="col-span-2">{selectedVoucherTx.title}</span>
                      </div>
                      <div className="grid grid-cols-3 gap-2">
                        <span className="text-slate-500">{lang === 'vi' ? 'Số tiền:' : 'Amount:'}</span>
                        <span className="col-span-2 font-mono font-bold text-base">
                          {formatCurrency(selectedVoucherTx.base_amount, workspace.base_currency)}
                        </span>
                      </div>
                      {selectedVoucherTx.notes && (
                        <div className="grid grid-cols-3 gap-2">
                          <span className="text-slate-500">{lang === 'vi' ? 'Ghi chú:' : 'Notes:'}</span>
                          <span className="col-span-2 text-slate-700 whitespace-pre-wrap">
                            {selectedVoucherTx.notes}
                          </span>
                        </div>
                      )}
                      {selectedVoucherTx.e_invoice_number && (
                        <div className="grid grid-cols-3 gap-2">
                          <span className="text-slate-500">{lang === 'vi' ? 'Kèm theo hóa đơn:' : 'Invoice:'}</span>
                          <span className="col-span-2 font-mono">
                            MST {selectedVoucherTx.e_invoice_tax_code} · Số {selectedVoucherTx.e_invoice_number}
                          </span>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="border border-slate-200 rounded-xl p-6 text-center text-xs text-slate-500">
                      {voucherType === 'RECEIPT'
                        ? lang === 'vi'
                          ? 'Chưa có giao dịch Thu quỹ đã duyệt hợp lệ để lập Phiếu Thu.'
                          : 'No approved cash receipt entries available.'
                        : lang === 'vi'
                          ? 'Chưa có giao dịch Chi quỹ đã duyệt hợp lệ để lập Phiếu Chi.'
                          : 'No approved cash payment entries available.'}
                    </div>
                  )
                ) : (
                  <div
                    data-table="true"
                    className="overflow-x-auto snap-x snap-mandatory -mx-1 px-1"
                  >
                    <table className="w-full min-w-[460px] text-xs border-collapse border border-slate-300">
                      <thead className="bg-slate-50">
                        <tr>
                          <th className="border border-slate-300 p-2 text-left snap-start">Số</th>
                          <th className="border border-slate-300 p-2 text-left snap-start">Ngày</th>
                          <th className="border border-slate-300 p-2 text-left snap-start">Diễn giải</th>
                          <th className="border border-slate-300 p-2 text-right snap-start">Thu</th>
                          <th className="border border-slate-300 p-2 text-right snap-start">Chi</th>
                        </tr>
                      </thead>
                      <tbody>
                        {cashBookEntries.map(({ tx, dir }) => (
                          <tr key={tx.id}>
                            <td className="border border-slate-300 p-2 font-mono snap-start whitespace-nowrap">#{tx.server_seq}</td>
                            <td className="border border-slate-300 p-2 font-mono tabular-nums snap-start whitespace-nowrap">{formatDate(tx.occurred_at)}</td>
                            <td className="border border-slate-300 p-2 snap-start">{tx.title}</td>
                            <td className="border border-slate-300 p-2 text-right font-mono snap-start whitespace-nowrap">
                              {dir === 'IN' ? formatCurrency(tx.base_amount, workspace.base_currency) : ''}
                            </td>
                            <td className="border border-slate-300 p-2 text-right font-mono snap-start whitespace-nowrap">
                              {dir === 'OUT' ? formatCurrency(tx.base_amount, workspace.base_currency) : ''}
                            </td>
                          </tr>
                        ))}
                        {cashBookEntries.length === 0 ? (
                          <tr>
                            <td colSpan={5} className="border border-slate-300 p-4 text-center text-slate-500">
                              {lang === 'vi'
                                ? 'Chưa có phát sinh tiền mặt / ngân hàng đã duyệt trong kỳ.'
                                : 'No approved cash movements in this cycle.'}
                            </td>
                          </tr>
                        ) : (
                          <tr className="bg-slate-50 font-bold">
                            <td colSpan={3} className="border border-slate-300 p-2 text-right">
                              {lang === 'vi' ? 'Tổng cộng phát sinh Thu / Chi:' : 'Total Inflow / Outflow:'}
                            </td>
                            <td className="border border-slate-300 p-2 text-right font-mono whitespace-nowrap">
                              {formatCurrency(totalCashIn, workspace.base_currency)}
                            </td>
                            <td className="border border-slate-300 p-2 text-right font-mono whitespace-nowrap">
                              {formatCurrency(totalCashOut, workspace.base_currency)}
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                )}

                {(() => {
                  const [yearStr = '', monthStr = '', dayStr = ''] = todayIso.split('-');
                  const footerDateText =
                    lang === 'vi'
                      ? dayStr && monthStr && yearStr
                        ? `Ngày ${dayStr} tháng ${monthStr} năm ${yearStr}`
                        : 'Ngày ..... tháng ..... năm .........'
                      : `Date: ${formatDate(todayIso)}`;
                  const signHint = lang === 'vi' ? '(Ký, họ tên)' : '(Sign, full name)';
                  const signStampHint = lang === 'vi' ? '(Ký, họ tên, đóng dấu)' : '(Sign, full name, stamp)';
                  const counterPartyName = selectedVoucherTx ? memberName(selectedVoucherTx.payer_member_id) : '';
                  const preparedByName = actorMember?.display_name || '';

                  const signatureSlots =
                    voucherType === 'RECEIPT'
                      ? [
                          { title: t.vouchers.director, hint: signStampHint, name: '' },
                          { title: t.vouchers.chiefAccountant, hint: signHint, name: '' },
                          {
                            title: lang === 'vi' ? 'Người nộp tiền' : 'Payer',
                            hint: signHint,
                            name: counterPartyName,
                          },
                          { title: t.vouchers.preparedBy, hint: signHint, name: preparedByName },
                          { title: t.vouchers.treasurer, hint: signHint, name: '' },
                        ]
                      : voucherType === 'PAYMENT'
                        ? [
                            { title: t.vouchers.director, hint: signStampHint, name: '' },
                            { title: t.vouchers.chiefAccountant, hint: signHint, name: '' },
                            { title: t.vouchers.treasurer, hint: signHint, name: '' },
                            { title: t.vouchers.preparedBy, hint: signHint, name: preparedByName },
                            {
                              title: lang === 'vi' ? 'Người nhận tiền' : 'Payee',
                              hint: signHint,
                              name: counterPartyName,
                            },
                          ]
                        : [
                            {
                              title: lang === 'vi' ? 'Người ghi sổ' : 'Bookkeeper',
                              hint: signHint,
                              name: preparedByName,
                            },
                            { title: t.vouchers.chiefAccountant, hint: signHint, name: '' },
                            { title: t.vouchers.director, hint: signStampHint, name: '' },
                          ];

                  const gridColsClass =
                    voucherType === 'CASHBOOK'
                      ? 'grid-cols-3 print:grid-cols-3 gap-x-4 gap-y-6'
                      : 'grid-cols-2 sm:grid-cols-5 print:grid-cols-5 gap-x-3 gap-y-6';

                  return (
                    <footer className="print-voucher-signatures pt-6 pb-4 print:pt-8 print:pb-2 space-y-5">
                      <div className="text-right text-xs italic text-slate-600">{footerDateText}</div>
                      <div className={`grid ${gridColsClass} text-center text-xs`}>
                        {signatureSlots.map((slot) => (
                          <div key={slot.title} className="flex flex-col items-center">
                            <div className="font-bold text-slate-900">{slot.title}</div>
                            <div className="text-[11px] text-slate-500 mt-0.5">{slot.hint}</div>
                            <div data-signature-space="true" className="h-20 sm:h-24 print:h-24 w-full" />
                            {slot.name ? (
                              <div className="text-xs font-semibold text-slate-800">{slot.name}</div>
                            ) : (
                              <div className="border-b border-dotted border-slate-300 w-4/5 mx-auto" />
                            )}
                          </div>
                        ))}
                      </div>
                    </footer>
                  );
                })()}
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
};
