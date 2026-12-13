import React, { useCallback, useEffect, useRef, useState } from 'react';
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
  RotateCcw,
  Sparkles,
  Trash2,
  UploadCloud,
  UserCheck,
  X,
} from 'lucide-react';
import {
  deleteIncompleteRestoringWorkspace,
  ImportFundResult,
  ImportProgress,
  importFundToWorkspace,
  importNativeWorkspaceBundle,
  isFundHubNativeBackup,
  NativeBackupInspection,
  OldDatabaseInspection,
  parseFundHubBackup,
  parseOldDatabase,
  ResumeableRestoreError,
  syncLegacyGoogleMembersToWorkspace,
} from '../services/importService.ts';
import { formatCurrency, formatDate } from '../core/ledgerMath.ts';
import { Lang, UserProfile, Workspace, WorkspaceMember } from '../types/ledger.ts';
import { formatText, useDict } from '../i18n/translations.ts';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock.ts';
import { useEscapeKey } from '../hooks/useEscapeKey.ts';

interface DatabaseImportModalProps {
  isOpen: boolean;
  userUid: string;
  userEmail: string;
  userProfile: UserProfile | null;
  activeWorkspace?: Workspace;
  activeMembers?: WorkspaceMember[];
  isLocalMode?: boolean;
  allowLegacyImport?: boolean;
  lang: Lang;
  /** A backup already read elsewhere (e.g. downloaded from Google Drive): skips the file picker. */
  initialBackupData?: Record<string, unknown> | null;
  /** Interrupted restoring workspace selected from the directory banner. */
  resumeWorkspace?: Workspace | null;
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
  isLocalMode = false,
  allowLegacyImport = false,
  lang,
  initialBackupData = null,
  resumeWorkspace = null,
  onClose,
  onSelectWorkspace,
  onToast,
}) => {
  const t = useDict(lang);
  useBodyScrollLock(isOpen);

  const [step, setStep] = useState<'SOURCE' | 'SELECT' | 'IMPORTING' | 'SUCCESS'>('SOURCE');
  useEscapeKey(isOpen && step !== 'IMPORTING', onClose);
  const [loadingFile, setLoadingFile] = useState(false);
  const [syncingGoogle, setSyncingGoogle] = useState(false);
  const [inspection, setInspection] = useState<OldDatabaseInspection | null>(null);
  const [nativeInspection, setNativeInspection] = useState<NativeBackupInspection | null>(null);
  const [rawDbData, setRawDbData] = useState<Record<string, unknown> | null>(null);
  const [preserveArchived, setPreserveArchived] = useState(true);
  // Restores from a Drive backup get a dated suffix so they are easy to tell apart from the live workspace.
  const [restoredNameSuffix, setRestoredNameSuffix] = useState('');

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
  const [interruptedRestore, setInterruptedRestore] = useState<{
    kind: 'single' | 'bulk';
    workspaceId: string;
    workspaceName: string;
    entryIndex: number;
    bulkTotals?: {
      totalTx: number;
      totalMembers: number;
      totalCycles: number;
      totalExpense: number;
      lastResult: ImportFundResult | null;
    };
  } | null>(null);
  const [deletingDraft, setDeletingDraft] = useState(false);

  // Success result
  const [importResult, setImportResult] = useState<ImportFundResult | null>(null);

  // Auto-detect default owner mapping when selectedFundId changes
  useEffect(() => {
    if (nativeInspection && selectedFundId) {
      const wsEntry = nativeInspection.workspaces.find((w) => w.id === selectedFundId);
      if (wsEntry) setCustomWsName(`${wsEntry.name}${restoredNameSuffix}`);
      return;
    }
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
  }, [selectedFundId, inspection, nativeInspection, userEmail, restoredNameSuffix]);

  const applyBackupData = useCallback((data: Record<string, unknown>) => {
    setRawDbData(data);

    if (isFundHubNativeBackup(data)) {
      const parsedNative = parseFundHubBackup(data);
      setNativeInspection(parsedNative);
      setInspection(null);
      if (parsedNative.workspaces.length > 0) {
        setSelectedFundId(parsedNative.workspaces[0].id);
        setCustomWsName(parsedNative.workspaces[0].name);
      }
      setStep('SELECT');
      onToast(
        lang === 'vi'
          ? `Đã đọc bản sao lưu FundHub (${parsedNative.totalWorkspaces} quỹ)!`
          : `Loaded FundHub backup (${parsedNative.totalWorkspaces} workspaces)!`,
      );
    } else {
      if (!allowLegacyImport) {
        onToast(
          lang === 'vi'
            ? 'Tệp này không phải bản sao lưu chuẩn của FundHub (.json).'
            : 'This file is not a valid FundHub backup (.json).',
        );
        return;
      }
      const parsed = parseOldDatabase(data);
      setInspection(parsed);
      setNativeInspection(null);
      if (parsed.funds.length > 0) {
        setSelectedFundId(parsed.funds[0].id);
      }
      setStep('SELECT');
      onToast(`Đã đọc xong ${parsed.totalFunds} quỹ từ tệp sao lưu!`);
    }
  }, [allowLegacyImport, lang, onToast]);

  // A backup picked from Google Drive opens straight on the "choose what to restore" step.
  const appliedInitialRef = useRef<Record<string, unknown> | null>(null);
  useEffect(() => {
    if (!isOpen || !initialBackupData || appliedInitialRef.current === initialBackupData) return;
    appliedInitialRef.current = initialBackupData;
    const today = new Date();
    const dayMonth = `${String(today.getDate()).padStart(2, '0')}/${String(today.getMonth() + 1).padStart(2, '0')}`;
    setRestoredNameSuffix(lang === 'vi' ? ` (khôi phục ${dayMonth})` : ` (restored ${dayMonth})`);
    try {
      applyBackupData(initialBackupData);
    } catch (err) {
      onToast(`Tệp sao lưu không đúng định dạng: ${(err as Error).message}`);
    }
    // The ref guard keeps a re-run (e.g. a new onToast) from loading the same backup twice.
  }, [isOpen, initialBackupData, applyBackupData, onToast, lang]);

  if (!isOpen) return null;

  // Load from local file uploaded by user (strict 20 MB limit to prevent browser memory DoS)
  const MAX_IMPORT_BYTES = 20 * 1024 * 1024;
  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > MAX_IMPORT_BYTES) {
      onToast('Tệp sao lưu vượt quá giới hạn tối đa 20 MB.');
      e.target.value = '';
      return;
    }

    setLoadingFile(true);
    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const text = event.target?.result as string;
        const data = JSON.parse(text, (key, value) =>
          key === '__proto__' || key === 'constructor' || key === 'prototype' ? undefined : value,
        );
        applyBackupData(data);
      } catch (err) {
        onToast(`Tệp sao lưu không đúng định dạng: ${(err as Error).message}`);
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
        `Đã đồng bộ ${res.updatedMembers} thành viên (tài khoản Google & ngân hàng) và cấp quyền truy cập cho ${res.addedUids} tài khoản vào "${activeWorkspace.name}"!`,
      );
      onClose();
    } catch (err) {
      onToast(`Lỗi đồng bộ: ${(err as Error).message}`);
    } finally {
      setSyncingGoogle(false);
    }
  };

  const handleStartImport = async () => {
    if (step === 'IMPORTING') return;
    if (!rawDbData || !selectedFundId) {
      onToast('Vui lòng chọn quỹ cần khôi phục.');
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
      onToast(`Khôi phục hoàn tất! Đã lưu ${result.transactionsImported} khoản chi tiêu.`);
    } catch (err) {
      setProgress({
        phase: 'ERROR',
        message: (err as Error).message,
        percent: 0,
        itemsProcessed: 0,
        totalItems: 0,
      });
      onToast(`Lỗi khi khôi phục: ${(err as Error).message}`);
    }
  };

  // Bulk restore all funds in the JSON for their original members/emails
  const handleBulkImportAll = async () => {
    if (step === 'IMPORTING') return;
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

  const handleStartNativeImport = async (resumeWsIdOverride?: string) => {
    if (step === 'IMPORTING' && progress.phase !== 'ERROR') return;
    if (!nativeInspection || !selectedFundId) return;
    const entry = nativeInspection.workspaces.find((w) => w.id === selectedFundId);
    if (!entry) return;
    const resumeId =
      resumeWsIdOverride ||
      (interruptedRestore?.kind === 'single' ? interruptedRestore.workspaceId : undefined) ||
      resumeWorkspace?.id ||
      undefined;
    setStep('IMPORTING');
    setProgress({
      phase: 'PREPARING',
      message: '',
      percent: 8,
      itemsProcessed: 0,
      totalItems: 100,
    });
    try {
      const result = await importNativeWorkspaceBundle({
        entry,
        ownerUid: userUid,
        ownerEmail: userEmail,
        ownerDisplayName: userProfile?.display_name || 'Chủ quỹ',
        targetWorkspaceName: customWsName.trim() || entry.name,
        preserveArchived,
        resumeWorkspaceId: resumeId,
        onProgress: (p) => setProgress(p),
      });
      setInterruptedRestore(null);
      setImportResult(result);
      setStep('SUCCESS');
      onToast(
        lang === 'vi'
          ? `Đã khôi phục quỹ "${result.workspaceName}" (${result.transactionsImported} giao dịch)!`
          : `Restored "${result.workspaceName}" (${result.transactionsImported} transactions)!`,
      );
    } catch (err) {
      if (err instanceof ResumeableRestoreError) {
        setInterruptedRestore({
          kind: 'single',
          workspaceId: err.workspaceId,
          workspaceName: err.workspaceName,
          entryIndex: 0,
        });
      }
      setProgress({
        phase: 'ERROR',
        message: (err as Error).message,
        percent: 0,
        itemsProcessed: 0,
        totalItems: 0,
      });
      onToast(`Lỗi khi khôi phục: ${(err as Error).message}`);
    }
  };

  const handleBulkNativeImportAll = async (resumeState?: {
    startIndex: number;
    resumeWorkspaceId: string;
    totalTx: number;
    totalMembers: number;
    totalCycles: number;
    totalExpense: number;
    lastResult: ImportFundResult | null;
  }) => {
    if (step === 'IMPORTING' && progress.phase !== 'ERROR') return;
    if (!nativeInspection || nativeInspection.workspaces.length === 0) return;
    setStep('IMPORTING');
    setProgress({
      phase: 'PREPARING',
      message: '',
      percent: 8,
      itemsProcessed: 0,
      totalItems: 100,
    });
    const startIndex = resumeState?.startIndex ?? 0;
    let totalTx = resumeState?.totalTx ?? 0;
    let totalMembers = resumeState?.totalMembers ?? 0;
    let totalCycles = resumeState?.totalCycles ?? 0;
    let totalExpense = resumeState?.totalExpense ?? 0;
    let lastResult: ImportFundResult | null = resumeState?.lastResult ?? null;

    try {
      for (let i = startIndex; i < nativeInspection.workspaces.length; i++) {
        const entry = nativeInspection.workspaces[i];
        const res = await importNativeWorkspaceBundle({
          entry,
          ownerUid: userUid,
          ownerEmail: userEmail,
          ownerDisplayName: userProfile?.display_name || 'Chủ quỹ',
          targetWorkspaceName: entry.name,
          preserveArchived,
          resumeWorkspaceId: i === startIndex ? resumeState?.resumeWorkspaceId : undefined,
          onProgress: (p) =>
            setProgress({
              ...p,
              message: `[${i + 1}/${nativeInspection.workspaces.length}] ${entry.name}: ${p.message}`,
              percent: Math.round(((i + p.percent / 100) / nativeInspection.workspaces.length) * 100),
            }),
        });
        totalTx += res.transactionsImported;
        totalMembers += res.membersImported;
        totalCycles += res.cyclesImported;
        totalExpense += res.totalExpenseAmount;
        lastResult = res;
      }

      if (lastResult) {
        setImportResult({
          ...lastResult,
          workspaceName: `${nativeInspection.workspaces.length} Quỹ đã khôi phục`,
          transactionsImported: totalTx,
          membersImported: totalMembers,
          cyclesImported: totalCycles,
          totalExpenseAmount: totalExpense,
        });
      }
      setInterruptedRestore(null);
      setStep('SUCCESS');
      onToast(
        lang === 'vi'
          ? `Đã khôi phục toàn bộ ${nativeInspection.workspaces.length} Quỹ (${totalTx} giao dịch)!`
          : `Restored all ${nativeInspection.workspaces.length} workspaces (${totalTx} transactions)!`,
      );
    } catch (err) {
      if (err instanceof ResumeableRestoreError) {
        const failedIdx = Math.max(
          startIndex,
          nativeInspection.workspaces.findIndex((w) => w.name === err.workspaceName),
        );
        setInterruptedRestore({
          kind: 'bulk',
          workspaceId: err.workspaceId,
          workspaceName: err.workspaceName,
          entryIndex: failedIdx,
          bulkTotals: { totalTx, totalMembers, totalCycles, totalExpense, lastResult },
        });
      }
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

  const handleResumeInterruptedRestore = async () => {
    if (!interruptedRestore) return;
    if (interruptedRestore.kind === 'bulk') {
      await handleBulkNativeImportAll({
        startIndex: interruptedRestore.entryIndex,
        resumeWorkspaceId: interruptedRestore.workspaceId,
        totalTx: interruptedRestore.bulkTotals?.totalTx ?? 0,
        totalMembers: interruptedRestore.bulkTotals?.totalMembers ?? 0,
        totalCycles: interruptedRestore.bulkTotals?.totalCycles ?? 0,
        totalExpense: interruptedRestore.bulkTotals?.totalExpense ?? 0,
        lastResult: interruptedRestore.bulkTotals?.lastResult ?? null,
      });
      return;
    }
    await handleStartNativeImport(interruptedRestore.workspaceId);
  };

  const handleDeleteInterruptedRestore = async () => {
    if (!interruptedRestore || deletingDraft) return;
    setDeletingDraft(true);
    const target = interruptedRestore;
    try {
      await deleteIncompleteRestoringWorkspace(target.workspaceId);
      setInterruptedRestore(null);
      setProgress({
        phase: 'PREPARING',
        message: '',
        percent: 0,
        itemsProcessed: 0,
        totalItems: 0,
      });
      setStep(nativeInspection || inspection ? 'SELECT' : 'SOURCE');
      onToast(formatText(t.restore.deletedToast, { name: target.workspaceName }));
    } catch (err) {
      onToast(formatText(t.restore.deleteFailed, { msg: (err as Error).message }));
    } finally {
      setDeletingDraft(false);
    }
  };

  const selectedFund = inspection?.funds.find((f) => f.id === selectedFundId);
  const selectedNativeWs = nativeInspection?.workspaces.find((w) => w.id === selectedFundId);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50 animate-fade-in">
      <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 w-full max-w-4xl max-h-[92dvh] flex flex-col overflow-hidden animate-sheet-in">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/50">
          <div className="flex items-center space-x-3">
            <div className="p-2.5 bg-blue-600/10 text-blue-600 dark:text-blue-400 rounded-xl">
              <Database className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white flex flex-wrap items-center gap-2">
                <span>
                  {lang === 'vi' ? 'Nhập & Khôi phục dữ liệu (.json)' : 'Import & Restore Backup (.json)'}
                </span>
                <span className="text-xs px-2 py-0.5 rounded-full font-medium bg-blue-100 text-blue-800 dark:bg-blue-900/60 dark:text-blue-300 whitespace-nowrap shrink-0">
                  {isLocalMode
                    ? lang === 'vi'
                      ? 'Trên máy này'
                      : 'On this device'
                    : lang === 'vi'
                      ? 'Theo tài khoản'
                      : 'Account-scoped'}
                </span>
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {allowLegacyImport
                  ? lang === 'vi'
                    ? 'Chế độ quản trị: hỗ trợ bản sao lưu FundHub và tệp dump DB hệ thống cũ.'
                    : 'Admin mode: supports FundHub backups and legacy database dumps.'
                  : isLocalMode
                    ? lang === 'vi'
                      ? 'Chỉ nhập & khôi phục bản sao lưu FundHub (.json) vào bộ nhớ trên thiết bị này.'
                      : "Restores only FundHub backups (.json) into this device's local storage."
                    : lang === 'vi'
                      ? 'Chỉ nhập & khôi phục bản sao lưu FundHub (.json) vào tài khoản của bạn.'
                      : 'Restores only FundHub backups (.json) into your own account.'}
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
              {resumeWorkspace && (
                <div className="p-3 rounded-xl border border-amber-200 bg-amber-50 text-xs text-amber-950 text-left max-w-xl mx-auto">
                  {formatText(t.restore.resumeFromFileHint, { name: resumeWorkspace.name })}
                </div>
              )}
              <div className="text-center max-w-lg mx-auto py-2">
                <FileJson className="w-12 h-12 text-blue-500 mx-auto mb-3" />
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  {lang === 'vi' ? 'Chọn tệp sao lưu JSON cần khôi phục' : 'Choose a JSON backup file to restore'}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  {allowLegacyImport
                    ? lang === 'vi'
                      ? 'Tự nhận diện tệp sao lưu FundHub và bản dump hệ thống cũ để di trú hoặc khôi phục hộ chủ quỹ.'
                      : 'Automatically detects FundHub backups and legacy DB dumps for migration or recovery.'
                    : lang === 'vi'
                      ? 'Tự nhận diện tệp sao lưu tất cả quỹ của tài khoản hoặc bản xuất từng quỹ FundHub (.json). Quỹ khôi phục luôn được tạo mới trong phạm vi của riêng bạn.'
                      : 'Automatically detects multi-fund account backups and single-fund FundHub exports (.json). Restored workspaces are created under your own account.'}
                </p>
              </div>

              <div className="max-w-xl mx-auto">
                {/* Local File Upload */}
                <label className="group relative p-6 rounded-xl border-2 border-dashed border-blue-300 dark:border-blue-700/60 hover:border-blue-500 bg-blue-50/40 dark:bg-blue-950/20 hover:bg-blue-50 dark:hover:bg-blue-950/40 cursor-pointer transition-all flex flex-col justify-between">
                  <input
                    type="file"
                    accept=".json"
                    onChange={handleFileUpload}
                    className="hidden"
                    disabled={loadingFile}
                  />
                  <div>
                    <div className="flex items-center justify-between mb-3">
                      <div className="p-2.5 rounded-lg bg-blue-600 text-white shadow-sm">
                        <UploadCloud className="w-5 h-5" />
                      </div>
                      <span className="text-[11px] font-semibold tracking-wide uppercase px-2 py-0.5 rounded bg-blue-100 text-blue-700 dark:bg-blue-900 dark:text-blue-300">
                        {lang === 'vi' ? 'Tối đa 20 MB' : 'Max 20 MB'}
                      </span>
                    </div>
                    <h4 className="text-sm font-bold text-slate-900 dark:text-white group-hover:text-blue-600 transition-colors">
                      {lang === 'vi' ? 'Tải lên tệp sao lưu từ máy' : 'Upload backup file from device'}
                    </h4>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                      {lang === 'vi'
                        ? 'Chọn tệp sao lưu quỹ (.json) trên thiết bị của bạn'
                        : 'Select a fund backup file (.json) from your device'}
                    </p>
                    <p className="text-xs text-slate-600 dark:text-slate-300 mt-3 leading-relaxed">
                      {isLocalMode
                        ? lang === 'vi'
                          ? 'Dữ liệu được kiểm tra ngay trên thiết bị và tách rõ danh sách Quỹ, Khoản chi, Thành viên trước khi lưu vào bộ nhớ cục bộ trên máy này.'
                          : "Data is inspected locally on your device and broken down by Fund, Expense, and Member before saving to this device's storage."
                        : lang === 'vi'
                          ? 'Dữ liệu được kiểm tra ngay trên thiết bị và tách rõ danh sách Quỹ, Khoản chi, Thành viên trước khi lưu vào tài khoản của bạn.'
                          : 'Data is inspected locally on your device and broken down by Fund, Expense, and Member before saving to your own account.'}
                    </p>
                  </div>

                  <div className="mt-5 pt-3 border-t border-blue-200 dark:border-blue-800/40 flex items-center justify-between text-xs font-semibold text-blue-600 dark:text-blue-400">
                    <span>
                      {loadingFile
                        ? lang === 'vi'
                          ? 'Đang đọc dữ liệu...'
                          : 'Reading file...'
                        : lang === 'vi'
                          ? 'Chọn tệp sao lưu từ máy'
                          : 'Choose backup file'}
                    </span>
                    {loadingFile ? <Loader2 className="w-4 h-4 animate-spin" /> : <FolderOpen className="w-4 h-4" />}
                  </div>
                </label>
              </div>
            </div>
          )}

          {/* STEP 2A: NATIVE FUNDHUB BACKUP SELECTION */}
          {step === 'SELECT' && nativeInspection && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setStep('SOURCE');
                    setNativeInspection(null);
                  }}
                  className="inline-flex items-center text-xs font-medium text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 gap-1"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  {lang === 'vi' ? 'Chọn lại nguồn file' : 'Choose another file'}
                </button>
                <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                  {nativeInspection.schema === 'fundhub.system.backup.v1'
                    ? lang === 'vi'
                      ? `Tệp sao lưu nhiều quỹ · ${nativeInspection.totalWorkspaces} quỹ`
                      : `Multi-Fund Backup · ${nativeInspection.totalWorkspaces} workspaces`
                    : lang === 'vi'
                      ? 'Bản sao lưu quỹ FundHub'
                      : 'FundHub Workspace Backup'}
                </span>
              </div>

              {resumeWorkspace && (
                <div className="p-3 rounded-xl border border-amber-200 bg-amber-50 text-xs text-amber-950 text-left">
                  {formatText(t.restore.resumingLabel, { name: resumeWorkspace.name })}
                </div>
              )}

              <div className="space-y-2.5">
                <label className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {lang === 'vi' ? 'Chọn quỹ muốn khôi phục (hoặc khôi phục tất cả):' : 'Select a workspace to restore (or restore all):'}
                </label>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 max-h-60 overflow-y-auto pr-1">
                  {nativeInspection.workspaces.map((ws) => {
                    const isSelected = ws.id === selectedFundId;
                    return (
                      <div
                        key={ws.id}
                        onClick={() => setSelectedFundId(ws.id)}
                        className={`p-3.5 rounded-xl border text-left cursor-pointer transition-all ${
                          isSelected
                            ? 'border-blue-500 bg-blue-50/60 dark:bg-blue-950/40 ring-2 ring-blue-500/20'
                            : 'border-slate-200 dark:border-slate-700/80 hover:border-slate-300 bg-white dark:bg-slate-800/60'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <h4 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                                {ws.name}
                              </h4>
                              {ws.archived && (
                                <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded bg-slate-200 text-slate-700">
                                  {lang === 'vi' ? 'Lưu trữ' : 'Archived'}
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                              {t.modes[ws.mode]} · {ws.memberCount} {lang === 'vi' ? 'thành viên' : 'members'} · {ws.cycleCount}{' '}
                              {lang === 'vi' ? 'kỳ quỹ' : 'cycles'} · {ws.transactionCount} GD
                            </p>
                          </div>
                          <div
                            className={`w-5 h-5 rounded-full flex items-center justify-center border shrink-0 ${
                              isSelected ? 'bg-blue-600 border-blue-600 text-white' : 'border-slate-300'
                            }`}
                          >
                            {isSelected && <Check className="w-3 h-3 stroke-[3]" />}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {selectedNativeWs && (
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                        {lang === 'vi' ? 'Tên quỹ sau khi khôi phục:' : 'Restored workspace name:'}
                      </label>
                      <input
                        type="text"
                        value={customWsName}
                        onChange={(e) => setCustomWsName(e.target.value)}
                        className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 text-slate-900 dark:text-white"
                      />
                    </div>
                    <div className="flex items-end">
                      <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer pb-2">
                        <input
                          type="checkbox"
                          checked={preserveArchived}
                          onChange={(e) => setPreserveArchived(e.target.checked)}
                          className="rounded border-slate-300"
                        />
                        <span>
                          {lang === 'vi'
                            ? 'Giữ nguyên trạng thái Lưu trữ nếu quỹ đã lưu trữ'
                            : 'Preserve Archived status for archived workspaces'}
                        </span>
                      </label>
                    </div>
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-sm text-slate-600 hover:text-slate-800 font-medium"
                >
                  {lang === 'vi' ? 'Hủy' : 'Cancel'}
                </button>
                {nativeInspection.workspaces.length > 1 && (
                  <button
                    type="button"
                    onClick={() => void handleBulkNativeImportAll()}
                    className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg transition-all"
                  >
                    <Database className="w-4 h-4" />
                    <span>
                      {lang === 'vi'
                        ? `Khôi phục tất cả ${nativeInspection.workspaces.length} Quỹ`
                        : `Restore All ${nativeInspection.workspaces.length} Workspaces`}
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void handleStartNativeImport()}
                  disabled={!selectedFundId || !customWsName.trim()}
                  className="inline-flex items-center gap-2 px-5 py-2 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-lg shadow-sm transition-all"
                >
                  <Sparkles className="w-4 h-4" />
                  <span>{lang === 'vi' ? 'Khôi phục quỹ này' : 'Restore This Workspace'}</span>
                </button>
              </div>
            </div>
          )}

          {/* STEP 2B: CHỌN QUỸ & CẤU HÌNH THÀNH VIÊN (LEGACY) */}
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
                  Chọn quỹ muốn khôi phục:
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
                                <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                                  {f.expenseCount} khoản chi
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                              {f.memberCount} thành viên • {f.currency}
                              {f.dateRange.min && ` • Từ ${formatDate(f.dateRange.min)} đến ${formatDate(f.dateRange.max)}`}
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
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-300 flex items-center gap-2">
                    <UserCheck className="w-4 h-4 text-blue-500" />
                    Cấu hình Quỹ & Chủ quỹ
                  </h4>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Tên quỹ sau khi khôi phục:
                      </label>
                      <input
                        type="text"
                        value={customWsName}
                        onChange={(e) => setCustomWsName(e.target.value)}
                        className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 text-slate-900 dark:text-white"
                        placeholder="Nhập tên quỹ..."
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
                        Chọn "Khôi phục hộ" nếu bạn đang khôi phục giúp quỹ của người khác — toàn bộ thành viên gốc và email nhận quỹ sẽ được giữ nguyên.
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
                  Khôi phục quỹ này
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
                  Đang khôi phục dữ liệu quỹ...
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {progress.message || 'Đang chuẩn bị lưu dữ liệu...'}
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
                  <span>
                    {progress.phase === 'PREPARING'
                      ? 'Đang chuẩn bị'
                      : progress.phase === 'PARSING'
                        ? 'Đang đọc dữ liệu'
                        : progress.phase === 'WORKSPACE'
                          ? 'Tạo quỹ'
                          : progress.phase === 'MEMBERS'
                            ? 'Khôi phục thành viên'
                            : progress.phase === 'CYCLES'
                              ? 'Khôi phục kỳ quỹ'
                              : progress.phase === 'TRANSACTIONS'
                                ? 'Khôi phục giao dịch'
                                : progress.phase === 'SETTLEMENTS'
                                  ? 'Khôi phục quyết toán'
                                  : progress.phase === 'COMMITTING'
                                    ? 'Đang lưu dữ liệu'
                                    : progress.phase === 'COMPLETED'
                                      ? 'Hoàn tất'
                                      : 'Có lỗi xảy ra'}
                  </span>
                  <span>{progress.percent}%</span>
                </div>
              </div>

              {progress.phase === 'ERROR' && (
                <div className="space-y-3 text-left">
                  <div className="p-3 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 rounded-lg text-xs text-red-600 dark:text-red-400 flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 flex-shrink-0" />
                    <span>{progress.message}</span>
                  </div>
                  {interruptedRestore ? (
                    <div className="p-3.5 rounded-xl border border-amber-200 bg-amber-50 space-y-3">
                      <p className="text-xs text-amber-950 leading-relaxed">
                        {t.restore.interruptedHint}
                      </p>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={deletingDraft}
                          onClick={() => void handleResumeInterruptedRestore()}
                          className="min-h-[38px] px-3.5 rounded-lg bg-brand hover:bg-brand-hover text-white text-xs font-semibold inline-flex items-center gap-1.5"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>{t.restore.continueBtn}</span>
                        </button>
                        <button
                          type="button"
                          disabled={deletingDraft}
                          onClick={() => void handleDeleteInterruptedRestore()}
                          className="min-h-[38px] px-3.5 rounded-lg border border-rose-300 bg-white hover:bg-rose-50 text-rose-700 text-xs font-semibold inline-flex items-center gap-1.5"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>{deletingDraft ? t.restore.deletingBtn : t.restore.deleteBtn}</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setStep(nativeInspection || inspection ? 'SELECT' : 'SOURCE')}
                      className="min-h-[38px] px-3.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      <span>{t.restore.backBtn}</span>
                    </button>
                  )}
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
                  Khôi phục thành công quỹ "{importResult.workspaceName}"!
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
                  <div className="text-[11px] text-slate-400">Bảo toàn 100%</div>
                </div>

                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700">
                  <div className="text-[11px] text-slate-500">Tổng tiền chi</div>
                  <div className="text-base font-bold text-slate-900 dark:text-white truncate">
                    {formatCurrency(importResult.totalExpenseAmount, 'VND')}
                  </div>
                  <div className="text-[11px] text-slate-400">Đã cập nhật</div>
                </div>

                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700">
                  <div className="text-[11px] text-slate-500">Chu kỳ hàng tháng</div>
                  <div className="text-lg font-bold text-blue-600 dark:text-blue-400">
                    {importResult.cyclesImported}
                  </div>
                  <div className="text-[11px] text-slate-400">Theo mốc thời gian</div>
                </div>

                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700">
                  <div className="text-[11px] text-slate-500">Thành viên</div>
                  <div className="text-lg font-bold text-slate-900 dark:text-white">
                    {importResult.membersImported}
                  </div>
                  <div className="text-[11px] text-slate-400">Đầy đủ quyền hạn</div>
                </div>

                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700">
                  <div className="text-[11px] text-slate-500">Đợt đóng quỹ</div>
                  <div className="text-lg font-bold text-slate-900 dark:text-white">
                    {importResult.contributionRequestsImported}
                  </div>
                  <div className="text-[11px] text-slate-400">Đã phân bổ</div>
                </div>

                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700">
                  <div className="text-[11px] text-slate-500">Mục quyết toán</div>
                  <div className="text-lg font-bold text-purple-600 dark:text-purple-400">
                    {importResult.settlementsImported}
                  </div>
                  <div className="text-[11px] text-slate-400">Đã ghi nhận</div>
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
                  Khôi phục thêm quỹ khác
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onSelectWorkspace(importResult.workspaceId);
                    onClose();
                  }}
                  className="inline-flex items-center gap-2 px-5 py-2 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg shadow-sm transition-all"
                >
                  <span>Mở quỹ này ngay</span>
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
