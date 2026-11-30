import React, { useEffect, useState } from 'react';
import { AppSelect } from './AppSelect.tsx';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Database,
  FileJson,
  FolderOpen,
  Loader2,
  Receipt,
  RefreshCw,
  Sparkles,
  UploadCloud,
  UserCheck,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import {
  ImportFundResult,
  ImportProgress,
  importFundToWorkspace,
  OldDatabaseInspection,
  parseOldDatabase,
  syncLegacyGoogleMembersToWorkspace,
} from '../services/importService.ts';
import { formatCurrency } from '../core/ledgerMath.ts';
import { Lang, UserProfile, Workspace, WorkspaceMember } from '../types/ledger.ts';
import { useDict } from '../i18n/translations.ts';

interface DatabaseImportModalProps {
  isOpen: boolean;
  userUid: string;
  userEmail: string;
  userProfile: UserProfile | null;
  activeWorkspace?: Workspace;
  activeMembers?: WorkspaceMember[];
  lang: Lang;
  onClose: () => void;
  onSelectWorkspace: (workspaceId: string) => void;
  onToast: (msg: string) => void;
}

export const DatabaseImportModal: React.FC<DatabaseImportModalProps> = ({
  isOpen,
  userUid,
  userEmail,
  userProfile,
  activeWorkspace,
  activeMembers = [],
  lang,
  onClose,
  onSelectWorkspace,
  onToast,
}) => {
  const t = useDict(lang);

  const [step, setStep] = useState<'SOURCE' | 'SELECT' | 'IMPORTING' | 'SUCCESS'>('SOURCE');
  const [loadingFile, setLoadingFile] = useState(false);
  const [syncingGoogle, setSyncingGoogle] = useState(false);
  const [inspection, setInspection] = useState<OldDatabaseInspection | null>(null);
  const [rawDbData, setRawDbData] = useState<Record<string, unknown> | null>(null);

  // Selection state
  const [selectedFundId, setSelectedFundId] = useState<string>('');
  const [customWsName, setCustomWsName] = useState<string>('');
  const [selectedMemberForOwner, setSelectedMemberForOwner] = useState<string>('');

  // Progress state
  const [progress, setProgress] = useState<ImportProgress>({
    phase: 'PREPARING',
    message: '',
    percent: 0,
    itemsProcessed: 0,
    totalItems: 0,
  });

  // Success result
  const [importResult, setImportResult] = useState<ImportFundResult | null>(null);

  // Auto-detect default owner mapping when selectedFundId changes
  useEffect(() => {
    if (!inspection || !selectedFundId) return;
    const fund = inspection.funds.find((f) => f.id === selectedFundId);
    if (!fund) return;

    setCustomWsName(fund.name);

    const cleanEmail = (userEmail || '').trim().toLowerCase();
    const byEmail = cleanEmail
      ? fund.members.find((m) => (m.email || '').trim().toLowerCase() === cleanEmail)
      : undefined;

    if (byEmail) {
      setSelectedMemberForOwner(byEmail.id);
    } else {
      // Not a member of this fund -> restore for original members without hijacking anyone
      setSelectedMemberForOwner('__MIGRATOR__');
    }
  }, [selectedFundId, inspection, userEmail]);

  if (!isOpen) return null;

  // Load from static public asset
  const handleLoadDefaultAsset = async () => {
    setLoadingFile(true);
    try {
      const res = await fetch('/assets/aistudio/all-database_d81caac4.json');
      if (!res.ok) {
        throw new Error(`Không thể tải file all-database.json (HTTP ${res.status})`);
      }
      const data = await res.json();
      setRawDbData(data);
      const parsed = parseOldDatabase(data);
      setInspection(parsed);
      if (parsed.funds.length > 0) {
        setSelectedFundId(parsed.funds[0].id);
      }
      setStep('SELECT');
      onToast(`Đã nhận diện thành công ${parsed.totalFunds} Quỹ từ cơ sở dữ liệu cũ!`);
    } catch (err) {
      onToast(`Lỗi đọc file: ${(err as Error).message}`);
    } finally {
      setLoadingFile(false);
    }
  };

  // Load from local file uploaded by user
  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setLoadingFile(true);
    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const text = event.target?.result as string;
        const data = JSON.parse(text);
        setRawDbData(data);
        const parsed = parseOldDatabase(data);
        setInspection(parsed);
        if (parsed.funds.length > 0) {
          setSelectedFundId(parsed.funds[0].id);
        }
        setStep('SELECT');
        onToast(`Đã phân tích thành công ${parsed.totalFunds} Quỹ từ file tải lên!`);
      } catch (err) {
        onToast(`File JSON không đúng định dạng: ${(err as Error).message}`);
      } finally {
        setLoadingFile(false);
      }
    };
    reader.onerror = () => {
      onToast('Lỗi khi đọc file trên máy.');
      setLoadingFile(false);
    };
    reader.readAsText(file);
  };

  const handleSyncToActiveWorkspace = async () => {
    if (!rawDbData || !selectedFundId || !activeWorkspace) return;
    setSyncingGoogle(true);
    try {
      const res = await syncLegacyGoogleMembersToWorkspace({
        database: rawDbData,
        fundId: selectedFundId,
        targetWorkspace: activeWorkspace,
        targetMembers: activeMembers,
      });
      onToast(
        `Đã đồng bộ ${res.updatedMembers} thành viên (TK Google & Ngân hàng) và thêm ${res.addedUids} UID truy cập vào "${activeWorkspace.name}"!`,
      );
      onClose();
    } catch (err) {
      onToast(`Lỗi đồng bộ: ${(err as Error).message}`);
    } finally {
      setSyncingGoogle(false);
    }
  };

  const handleStartImport = async () => {
    if (!rawDbData || !selectedFundId) {
      onToast('Vui lòng chọn Quỹ cần import.');
      return;
    }

    setStep('IMPORTING');
    try {
      const result = await importFundToWorkspace({
        database: rawDbData,
        fundId: selectedFundId,
        ownerUid: userUid,
        ownerDisplayName: userProfile?.display_name || 'Chủ quỹ',
        selectedMemberIdForOwner: selectedMemberForOwner,
        targetWorkspaceName: customWsName.trim(),
        onProgress: (p) => setProgress(p),
      });

      setImportResult(result);
      setStep('SUCCESS');
      onToast(`Import hoàn tất! Đã lưu trữ ${result.transactionsImported} khoản chi tiêu.`);
    } catch (err) {
      setProgress({
        phase: 'ERROR',
        message: (err as Error).message,
        percent: 0,
        itemsProcessed: 0,
        totalItems: 0,
      });
      onToast(`Lỗi khi import: ${(err as Error).message}`);
    }
  };

  // Bulk restore all funds in the JSON for their original members/emails
  const handleBulkImportAll = async () => {
    if (!rawDbData || !inspection || inspection.funds.length === 0) return;
    setStep('IMPORTING');
    const cleanEmail = (userEmail || '').trim().toLowerCase();
    let totalTx = 0;
    let totalMembers = 0;
    let lastResult: ImportFundResult | null = null;

    try {
      for (let i = 0; i < inspection.funds.length; i++) {
        const fund = inspection.funds[i];
        const byEmail = cleanEmail
          ? fund.members.find((m) => (m.email || '').trim().toLowerCase() === cleanEmail)
          : undefined;

        const res = await importFundToWorkspace({
          database: rawDbData,
          fundId: fund.id,
          ownerUid: userUid,
          ownerDisplayName: userProfile?.display_name || 'Chủ quỹ',
          selectedMemberIdForOwner: byEmail ? byEmail.id : '__MIGRATOR__',
          targetWorkspaceName: fund.name,
          onProgress: (p) =>
            setProgress({
              ...p,
              message: `[${i + 1}/${inspection.funds.length}] ${fund.name}: ${p.message}`,
              percent: Math.round(((i + p.percent / 100) / inspection.funds.length) * 100),
            }),
        });
        totalTx += res.transactionsImported;
        totalMembers += res.membersImported;
        lastResult = res;
      }

      if (lastResult) {
        setImportResult({
          ...lastResult,
          workspaceName: `${inspection.funds.length} Quỹ đã khôi phục`,
          transactionsImported: totalTx,
          membersImported: totalMembers,
        });
      }
      setStep('SUCCESS');
      onToast(`Đã khôi phục toàn bộ ${inspection.funds.length} Quỹ (${totalTx} giao dịch)!`);
    } catch (err) {
      setProgress({
        phase: 'ERROR',
        message: (err as Error).message,
        percent: 0,
        itemsProcessed: 0,
        totalItems: 0,
      });
      onToast(`Lỗi khi khôi phục hàng loạt: ${(err as Error).message}`);
    }
  };

  const selectedFund = inspection?.funds.find((f) => f.id === selectedFundId);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-fade-in">
      <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/50">
          <div className="flex items-center space-x-3">
            <div className="p-2.5 bg-blue-600/10 text-blue-600 dark:text-blue-400 rounded-xl">
              <Database className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                Công cụ Import Cơ sở dữ liệu cũ
                <span className="text-xs px-2 py-0.5 rounded-full font-medium bg-blue-100 text-blue-800 dark:bg-blue-900/60 dark:text-blue-300">
                  Legacy Migration
                </span>
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Chuyển đổi dữ liệu tương thích, bảo toàn 100% lịch sử chi tiêu, thành viên và quyết toán
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body Content */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* STEP 1: CHỌN NGUỒN DỮ LIỆU */}
          {step === 'SOURCE' && (
            <div className="space-y-6">
              <div className="text-center max-w-lg mx-auto py-2">
                <FileJson className="w-12 h-12 text-blue-500 mx-auto mb-3" />
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  Chọn nguồn file Database cần Import
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Hệ thống hỗ trợ đọc trực tiếp tệp xuất dữ liệu Firestore/JSON cũ hoặc tệp tùy chọn từ thiết bị của bạn.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* Option A: Default System File */}
                <div
                  onClick={!loadingFile ? handleLoadDefaultAsset : undefined}
                  className="group relative p-6 rounded-xl border-2 border-dashed border-blue-300 dark:border-blue-700/60 hover:border-blue-500 bg-blue-50/40 dark:bg-blue-950/20 hover:bg-blue-50 dark:hover:bg-blue-950/40 cursor-pointer transition-all flex flex-col justify-between"
                >
                  <div>
                    <div className="flex items-center justify-between mb-3">
                      <div className="p-2.5 rounded-lg bg-blue-600 text-white shadow-sm">
                        <Sparkles className="w-5 h-5" />
                      </div>
                      <span className="text-[11px] font-semibold tracking-wide uppercase px-2 py-0.5 rounded bg-blue-100 text-blue-700 dark:bg-blue-900 dark:text-blue-300">
                        Khuyên dùng
                      </span>
                    </div>
                    <h4 className="text-sm font-bold text-slate-900 dark:text-white group-hover:text-blue-600 transition-colors">
                      File mẫu hệ thống sẵn có
                    </h4>
                    <p className="text-xs font-mono text-slate-500 dark:text-slate-400 mt-1 break-all">
                      all-database_d81caac4.json
                    </p>
                    <p className="text-xs text-slate-600 dark:text-slate-300 mt-3 leading-relaxed">
                      Chứa toàn bộ dữ liệu quỹ thực tế: <strong>Đồng Khói</strong> (240 khoản chi, 10 thành viên),{' '}
                      <strong>CRABBIKE</strong>, <strong>Ăn nhậu</strong> và các đợt quyết toán.
                    </p>
                  </div>

                  <div className="mt-5 pt-3 border-t border-blue-200 dark:border-blue-800/40 flex items-center justify-between text-xs font-semibold text-blue-600 dark:text-blue-400">
                    <span>{loadingFile ? 'Đang đọc dữ liệu...' : 'Nạp file này ngay'}</span>
                    {loadingFile ? <Loader2 className="w-4 h-4 animate-spin" /> : <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />}
                  </div>
                </div>

                {/* Option B: Local File Upload */}
                <label className="group relative p-6 rounded-xl border-2 border-dashed border-slate-300 dark:border-slate-700 hover:border-slate-400 dark:hover:border-slate-500 bg-slate-50/50 dark:bg-slate-800/30 hover:bg-slate-100/50 cursor-pointer transition-all flex flex-col justify-between">
                  <input
                    type="file"
                    accept=".json"
                    onChange={handleFileUpload}
                    className="hidden"
                    disabled={loadingFile}
                  />
                  <div>
                    <div className="flex items-center justify-between mb-3">
                      <div className="p-2.5 rounded-lg bg-slate-700 text-white shadow-sm">
                        <UploadCloud className="w-5 h-5" />
                      </div>
                      <span className="text-[11px] font-semibold tracking-wide uppercase px-2 py-0.5 rounded bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-300">
                        Tùy chọn
                      </span>
                    </div>
                    <h4 className="text-sm font-bold text-slate-900 dark:text-white group-hover:text-slate-700 transition-colors">
                      Tải lên file JSON từ máy tính
                    </h4>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                      Chọn tệp sao lưu database (.json) từ máy của bạn
                    </p>
                    <p className="text-xs text-slate-600 dark:text-slate-300 mt-3 leading-relaxed">
                      Tự động phân tích cấu trúc Firestore và tách danh sách Quỹ, Khoản chi, Thành viên tương thích.
                    </p>
                  </div>

                  <div className="mt-5 pt-3 border-t border-slate-200 dark:border-slate-700 flex items-center justify-between text-xs font-semibold text-slate-600 dark:text-slate-400">
                    <span>Chọn tệp JSON</span>
                    <FolderOpen className="w-4 h-4" />
                  </div>
                </label>
              </div>
            </div>
          )}

          {/* STEP 2: CHỌN QUỸ & CẤU HÌNH THÀNH VIÊN */}
          {step === 'SELECT' && inspection && (
            <div className="space-y-6">
              {/* Back button & overview */}
              <div className="flex items-center justify-between">
                <button
                  onClick={() => setStep('SOURCE')}
                  className="inline-flex items-center text-xs font-medium text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 gap-1"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Chọn lại nguồn file
                </button>
                <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Tìm thấy {inspection.totalFunds} Quỹ trong file
                </span>
              </div>

              {/* Fund Selector List */}
              <div className="space-y-3">
                <label className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Chọn Quỹ muốn import vào hệ thống:
                </label>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 max-h-60 overflow-y-auto pr-1">
                  {inspection.funds.map((f) => {
                    const isSelected = f.id === selectedFundId;
                    return (
                      <div
                        key={f.id}
                        onClick={() => setSelectedFundId(f.id)}
                        className={`p-3.5 rounded-xl border text-left cursor-pointer transition-all ${
                          isSelected
                            ? 'border-blue-500 bg-blue-50/60 dark:bg-blue-950/40 ring-2 ring-blue-500/20'
                            : 'border-slate-200 dark:border-slate-700/80 hover:border-slate-300 dark:hover:border-slate-600 bg-white dark:bg-slate-800/60'
                        }`}
                      >
                        <div className="flex items-start justify-between">
                          <div>
                            <div className="flex items-center gap-2">
                              <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                                {f.name}
                              </h4>
                              {f.expenseCount > 0 && (
                                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                                  {f.expenseCount} khoản chi
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                              {f.memberCount} thành viên • {f.currency}
                              {f.dateRange.min && ` • Từ ${f.dateRange.min} đến ${f.dateRange.max}`}
                            </p>
                          </div>
                          <div
                            className={`w-5 h-5 rounded-full flex items-center justify-center border ${
                              isSelected
                                ? 'bg-blue-600 border-blue-600 text-white'
                                : 'border-slate-300 dark:border-slate-600'
                            }`}
                          >
                            {isSelected && <Check className="w-3 h-3 stroke-[3]" />}
                          </div>
                        </div>

                        <div className="mt-2.5 pt-2 border-t border-slate-100 dark:border-slate-700/50 flex items-center justify-between text-[11px]">
                          <span className="text-slate-500">Tổng chi tiêu:</span>
                          <span className="font-semibold text-slate-900 dark:text-white">
                            {formatCurrency(f.totalExpenseAmount, f.currency)}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Selected Fund Configuration */}
              {selectedFund && (
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700 space-y-4">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 flex items-center gap-2">
                    <UserCheck className="w-4 h-4 text-blue-500" />
                    Cấu hình Workspace & Chủ sở hữu
                  </h4>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Tên Workspace mới:
                      </label>
                      <input
                        type="text"
                        value={customWsName}
                        onChange={(e) => setCustomWsName(e.target.value)}
                        className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 text-slate-900 dark:text-white"
                        placeholder="Nhập tên workspace..."
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Gán tài khoản của bạn ({userProfile?.display_name || 'Bạn'}) với:
                      </label>
                      <AppSelect
                        value={selectedMemberForOwner}
                        onChange={setSelectedMemberForOwner}
                        className="w-full"
                        options={[
                          {
                            value: '__MIGRATOR__',
                            label: 'Khôi phục hộ — Giữ nguyên thành viên gốc (tự nhận qua Email)',
                          },
                          ...selectedFund.members.map((m) => ({
                            value: m.id,
                            label: `${m.name} (${m.role})${m.email ? ` · ${m.email}` : ''}`,
                          })),
                        ]}
                      />
                      <p className="text-[11px] text-slate-500 mt-1">
                        Chọn "Khôi phục hộ" nếu bạn đang migrate giúp quỹ của người khác — toàn bộ thành viên gốc và email nhận quỹ sẽ được giữ nguyên.
                      </p>
                    </div>
                  </div>

                  {/* Summary preview of what will be imported */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-slate-200 dark:border-slate-700 text-center">
                    <div className="p-2 rounded-lg bg-white dark:bg-slate-900/60 border border-slate-200/60 dark:border-slate-800">
                      <div className="text-[11px] text-slate-500">Thành viên</div>
                      <div className="text-sm font-bold text-slate-900 dark:text-white">
                        {selectedFund.memberCount}
                      </div>
                    </div>
                    <div className="p-2 rounded-lg bg-white dark:bg-slate-900/60 border border-slate-200/60 dark:border-slate-800">
                      <div className="text-[11px] text-slate-500">Khoản chi tiêu</div>
                      <div className="text-sm font-bold text-emerald-600 dark:text-emerald-400">
                        {selectedFund.expenseCount}
                      </div>
                    </div>
                    <div className="p-2 rounded-lg bg-white dark:bg-slate-900/60 border border-slate-200/60 dark:border-slate-800">
                      <div className="text-[11px] text-slate-500">Đợt đóng quỹ</div>
                      <div className="text-sm font-bold text-blue-600 dark:text-blue-400">
                        {selectedFund.contributionCount}
                      </div>
                    </div>
                    <div className="p-2 rounded-lg bg-white dark:bg-slate-900/60 border border-slate-200/60 dark:border-slate-800">
                      <div className="text-[11px] text-slate-500">Đợt quyết toán</div>
                      <div className="text-sm font-bold text-purple-600 dark:text-purple-400">
                        {selectedFund.settlementCount}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Action buttons */}
              <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-sm text-slate-600 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 font-medium"
                >
                  Hủy
                </button>
                {activeWorkspace && (
                  <button
                    type="button"
                    onClick={handleSyncToActiveWorkspace}
                    disabled={!selectedFundId || syncingGoogle}
                    className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 disabled:opacity-50 rounded-lg transition-all"
                  >
                    {syncingGoogle ? <Loader2 className="w-4 h-4 animate-spin" /> : <UserCheck className="w-4 h-4" />}
                    <span>Đồng bộ TK Google vào "{activeWorkspace.name}"</span>
                  </button>
                )}
                {inspection.funds.length > 1 && (
                  <button
                    type="button"
                    onClick={handleBulkImportAll}
                    disabled={syncingGoogle}
                    className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 disabled:opacity-50 rounded-lg transition-all"
                  >
                    <Database className="w-4 h-4" />
                    <span>Khôi phục tất cả {inspection.funds.length} Quỹ</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleStartImport}
                  disabled={!selectedFundId || !customWsName.trim() || syncingGoogle}
                  className="inline-flex items-center gap-2 px-5 py-2 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed rounded-lg shadow-sm transition-all"
                >
                  <Sparkles className="w-4 h-4" />
                  Tiến hành Import Quỹ này
                </button>
              </div>
            </div>
          )}

          {/* STEP 3: TIẾN TRÌNH ĐANG IMPORT */}
          {step === 'IMPORTING' && (
            <div className="py-10 text-center space-y-6 max-w-md mx-auto">
              <div className="relative w-16 h-16 mx-auto">
                <Loader2 className="w-16 h-16 text-blue-600 animate-spin" />
                <Database className="w-7 h-7 text-blue-600 absolute inset-0 m-auto" />
              </div>

              <div className="space-y-2">
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Đang chuyển đổi & import dữ liệu...
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {progress.message || 'Đang chuẩn bị ghi vào Firestore...'}
                </p>
              </div>

              {/* Progress bar */}
              <div className="space-y-1">
                <div className="w-full bg-slate-200 dark:bg-slate-700 rounded-full h-2.5 overflow-hidden">
                  <div
                    className="bg-blue-600 h-2.5 rounded-full transition-all duration-300"
                    style={{ width: `${progress.percent}%` }}
                  />
                </div>
                <div className="flex justify-between text-[11px] text-slate-400">
                  <span>{progress.phase}</span>
                  <span>{progress.percent}%</span>
                </div>
              </div>

              {progress.phase === 'ERROR' && (
                <div className="p-3 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 rounded-lg text-xs text-red-600 dark:text-red-400 flex items-center gap-2 text-left">
                  <AlertCircle className="w-4 h-4 flex-shrink-0" />
                  <span>{progress.message}</span>
                </div>
              )}
            </div>
          )}

          {/* STEP 4: KẾT QUẢ THÀNH CÔNG */}
          {step === 'SUCCESS' && importResult && (
            <div className="py-6 space-y-6 text-center max-w-lg mx-auto">
              <div className="w-16 h-16 bg-emerald-100 dark:bg-emerald-950 text-emerald-600 dark:text-emerald-400 rounded-full flex items-center justify-center mx-auto shadow-sm">
                <CheckCircle2 className="w-10 h-10" />
              </div>

              <div>
                <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                  Import thành công Workspace "{importResult.workspaceName}"!
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Toàn bộ lịch sử chi tiêu và dữ liệu liên quan đã được đồng bộ hóa hoàn chỉnh.
                </p>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-left">
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700">
                  <div className="text-[11px] text-slate-500">Số khoản chi tiêu</div>
                  <div className="text-lg font-bold text-emerald-600 dark:text-emerald-400">
                    {importResult.transactionsImported}
                  </div>
                  <div className="text-[10px] text-slate-400">Bảo toàn 100%</div>
                </div>

                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700">
                  <div className="text-[11px] text-slate-500">Tổng tiền chi</div>
                  <div className="text-base font-bold text-slate-900 dark:text-white truncate">
                    {formatCurrency(importResult.totalExpenseAmount, 'VND')}
                  </div>
                  <div className="text-[10px] text-slate-400">Đã cập nhật</div>
                </div>

                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700">
                  <div className="text-[11px] text-slate-500">Chu kỳ hàng tháng</div>
                  <div className="text-lg font-bold text-blue-600 dark:text-blue-400">
                    {importResult.cyclesImported}
                  </div>
                  <div className="text-[10px] text-slate-400">Theo mốc thời gian</div>
                </div>

                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700">
                  <div className="text-[11px] text-slate-500">Thành viên</div>
                  <div className="text-lg font-bold text-slate-900 dark:text-white">
                    {importResult.membersImported}
                  </div>
                  <div className="text-[10px] text-slate-400">Đầy đủ quyền hạn</div>
                </div>

                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700">
                  <div className="text-[11px] text-slate-500">Đợt đóng quỹ</div>
                  <div className="text-lg font-bold text-slate-900 dark:text-white">
                    {importResult.contributionRequestsImported}
                  </div>
                  <div className="text-[10px] text-slate-400">Đã phân bổ</div>
                </div>

                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700">
                  <div className="text-[11px] text-slate-500">Mục quyết toán</div>
                  <div className="text-lg font-bold text-purple-600 dark:text-purple-400">
                    {importResult.settlementsImported}
                  </div>
                  <div className="text-[10px] text-slate-400">Đã ghi nhận</div>
                </div>
              </div>

              <div className="flex items-center justify-center gap-3 pt-3">
                <button
                  type="button"
                  onClick={() => {
                    setStep('SELECT');
                    setImportResult(null);
                  }}
                  className="px-4 py-2 text-sm text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors"
                >
                  Import thêm Quỹ khác
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onSelectWorkspace(importResult.workspaceId);
                    onClose();
                  }}
                  className="inline-flex items-center gap-2 px-5 py-2 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg shadow-sm transition-all"
                >
                  <span>Chuyển tới Workspace này ngay</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
